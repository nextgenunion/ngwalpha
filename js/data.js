// NGWorship — Song loading/sync, personal storage, imports/exports and collection operations.
// Classic deferred script; functions share app.js state and existing helpers.
// Definitions only: app.js keeps initialization order and event registration.
// @begin/@end comments let source-based tests read the current implementations.

// ---------------------------------------------------------
// Song databases.
//
// The shipped-database metadata now lives in js/song-sources.js. That one
// registry owns each source's data folder, number behavior, picker group,
// display label, and IndexedDB store. Runtime source state is generated from
// the same registry at startup, so adding a database no longer requires
// parallel edits to state.sources and SONGDB_STORES.
//
// To add a shipped database: add its data/ folder + manifest/song files and
// one entry in js/song-sources.js. If the entry introduces a new IndexedDB
// store, increment indexedDbVersion there as part of the same schema change.
// The database picker reads the registry dynamically; the service worker
// handles /data/ requests generically.
// ---------------------------------------------------------
// The display name for a DB_SOURCES entry — its fixed `label`, or t() of
// its `labelKey` when the name itself should follow the interface
// language (see 'english' in DB_SOURCES above).
function dbSourceLabel(sourceKey) {
  const src = DB_SOURCES[sourceKey];
  if (!src) return '';
  return src.labelKey ? t(src.labelKey) : (src.label || sourceKey);
}

function isSelectedDbSource(sourceKey) {
  return state.selectedDbSources.includes(sourceKey);
}

function songbookSelectionKey() {
  return state.selectedDbSources.join('\u001f');
}

function songSourceKey(song, fallback) {
  return fallback === SONGBOOK_SOURCE ? songbookSongSources.get(song) : fallback;
}

function songHasVisibleNumber(song, sourceKey, hasNumbers) {
  return hasNumbers && sourceHasSongNumbers(songSourceKey(song, sourceKey))
    && song.number != null && String(song.number).trim() !== '' && Number.isFinite(Number(song.number));
}

function getSongbookSource() {
  const sources = state.selectedDbSources.map(key => state.sources[key]);
  const songs = [];
  state.selectedDbSources.forEach(key => {
    const source = state.sources[key];
    if (!source || source.loadFailed) return;
    source.songs.forEach(song => {
      songbookSongSources.set(song, key);
      songs.push(song);
    });
  });
  return {
    songs,
    loaded: sources.every(source => source && source.loaded),
    loadFailed: sources.every(source => !source || source.loadFailed),
    failedSources: state.selectedDbSources.filter(key => state.sources[key].loadFailed),
  };
}

function loadSelectedSongDatabases() {
  return Promise.all(state.selectedDbSources.map(key => loadSongDataFor(key)));
}

function songDataBaseUrl(sourceKey) {
  const dbSource = DB_SOURCES[sourceKey];
  if (!dbSource) throw new Error(`unknown song source "${sourceKey}"`);
  return `data/${dbSource.folder}`;
}

async function fetchSongBundleSnapshot(sourceKey, { forceRefresh = false, signal } = {}) {
  const base = songDataBaseUrl(sourceKey);
  const headers = forceRefresh ? { 'X-Force-Refresh': '1' } : {};
  // Versioned URL means a newly deployed app can ship a refreshed snapshot,
  // while an older snapshot can still remain perfectly useful as a bootstrap
  // between releases. The service worker treats this as cache-first.
  const url = `${base}/database.json?v=${encodeURIComponent(SONGBOOK_VERSION_NUMBER)}`;
  const res = await fetch(url, {
    headers,
    signal,
    cache: forceRefresh ? 'reload' : 'default',
  });
  if (!res.ok) throw new Error(`database.json responded ${res.status}`);
  const payload = await res.json();
  const songs = Array.isArray(payload)
    ? payload
    : payload && Array.isArray(payload.songs) ? payload.songs : null;
  if (!songs) throw new Error('database.json did not contain a song array');
  if (payload && !Array.isArray(payload) && Number.isFinite(payload.count) && payload.count !== songs.length) {
    throw new Error(`database.json count mismatch (${payload.count} declared, ${songs.length} loaded)`);
  }
  return songs.map(song => ({ ...song, _songbookOrigin: 'snapshot' }));
}

function openSongDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(SONGDB_NAME, SONGDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      Object.values(SONGDB_STORES).forEach((storeName) => {
        if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
      });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadSongsFromIndexedDb(sourceKey, key = 'all-songs') {
  const storeName = SONGDB_STORES[sourceKey];
  if (!storeName) return null;
  const db = await openSongDb();
  const songs = await new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return songs;
}

async function saveRefreshedSongBundle(sourceKey, songs) {
  const db = await openSongDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SONGDB_STORES[sourceKey], 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Song bundle save failed'));
      tx.objectStore(SONGDB_STORES[sourceKey]).put({ version: SONGBOOK_VERSION_NUMBER, songs }, 'manual-refresh');
    });
  } finally { db.close(); }
}

async function loadSongDataFor(sourceKey, { forceRefresh = false } = {}) {
  const source = state.sources[sourceKey];
  if (!source || !DB_SOURCES[sourceKey]) throw new Error('Unknown songbook');
  if (source.loadPromise) return source.loadPromise;
  if (source.loaded && !source.loadFailed && !forceRefresh) return source.songs;
  source.loadPromise = (async () => {
    try {
      const refreshed = !forceRefresh
        ? await loadSongsFromIndexedDb(sourceKey, 'manual-refresh').catch(() => null) : null;
      const songs = refreshed?.version === SONGBOOK_VERSION_NUMBER && Array.isArray(refreshed.songs)
        ? refreshed.songs : await fetchSongBundleSnapshot(sourceKey, { forceRefresh });
      if (forceRefresh) await saveRefreshedSongBundle(sourceKey, songs);
      source.songs = songs;
      source.loaded = true;
      source.loadFailed = false;
      searchCacheWarmSources.delete(sourceKey);
      return songs;
    } catch (err) {
      if (forceRefresh) throw err;
      const saved = await loadSongsFromIndexedDb(sourceKey).catch(() => null);
      source.songs = saved || [];
      source.loaded = true;
      source.loadFailed = !saved;
      return source.songs;
    }
  })();
  try { return await source.loadPromise; }
  finally { source.loadPromise = null; }
}

function genUserSongId() {
  // IDs are the permanent identity playlists/Favorites use. Keep them
  // independent of the song title and explicitly avoid both live User Songs
  // and Trash so deleting/recreating a same-named song can never inherit an
  // old playlist reference through an id collision.
  const used = new Set([
    ...state.sources.user.songs.map(song => String(song.id)),
    ...state.trashSongs.map(song => String(song.id)),
  ]);
  let id = '';
  do {
    const randomPart = (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function')
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    id = 'u_' + randomPart;
  } while (used.has(id));
  return id;
}

// Older builds stored a derived __searchCache directly on song objects.
// Strip it whenever User Songs cross a persistence/export boundary so that
// implementation detail can never leak into backups or be re-imported as
// stale data. New builds use a WeakMap for search caches, so this is mainly
// cleanup for existing installs/files created by an older version.
function sanitizeUserSongRecord(song) {
  if (song && typeof song === 'object' && Object.prototype.hasOwnProperty.call(song, '__searchCache')) {
    delete song.__searchCache;
  }
  return song;
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Song links are opened in a new browser tab, so imported/user-authored data
// must not be able to turn href into a javascript:, data:, or other executable
// scheme. Official song links are HTTP(S) too, so the same allowlist can be
// applied at render time without a source-specific branch.
function safeExternalHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const parsed = new URL(value.trim());
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.href : '';
  } catch (_) {
    return '';
  }
}

function normalizeAudio(value) {
  if (!Array.isArray(value)) return [];
  return value.flatMap(track => {
    const url = typeof track === 'string' ? track : track?.url;
    if (typeof url !== 'string') return [];
    const local = /^audio\/[\w.-]+(?:\/[\w.-]+)*$/i.test(url) && !url.split('/').some(part => part === '.' || part === '..');
    if (!local && !safeExternalHttpUrl(url)) return [];
    return [{ url }];
  });
}

function normalizeImportedUserSongs(data) {
  if (!Array.isArray(data)) throw new Error('not a user songs export file');

  const seenIds = new Set();
  return data.map((raw, index) => {
    if (!isPlainObject(raw)) throw new Error(`invalid User Song at index ${index}`);

    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!id || !title) throw new Error(`User Song ${index + 1} is missing id/title`);
    if (seenIds.has(id)) throw new Error(`duplicate User Song id: ${id}`);
    seenIds.add(id);

    // Older/hand-edited backups may omit optional arrays. Normalize those to
    // the shape current rendering expects instead of rejecting a recoverable
    // backup. A present lyrics field, however, must still be an array of text.
    const lyrics = raw.lyrics == null ? [] : raw.lyrics;
    if (!Array.isArray(lyrics) || lyrics.some(line => typeof line !== 'string')) {
      throw new Error(`User Song ${index + 1} has invalid lyrics`);
    }

    const links = Array.isArray(raw.links) ? raw.links.reduce((out, link) => {
      const candidate = typeof link === 'string' ? link : (isPlainObject(link) ? link.url : '');
      const url = safeExternalHttpUrl(candidate);
      if (!url) return out;
      if (typeof link === 'string') out.push(url);
      else out.push({ ...link, url, label: typeof link.label === 'string' ? link.label : undefined });
      return out;
    }, []) : [];

    const clean = {
      ...raw,
      audio: normalizeAudio(raw.audio),
      id,
      title,
      lyrics: [...lyrics],
      links,
      labels: Array.isArray(raw.labels) ? raw.labels.filter(label => typeof label === 'string') : [],
      sheetMusic: Array.isArray(raw.sheetMusic) ? raw.sheetMusic : [],
    };
    if (raw.alternateTitles != null) {
      const titles = Array.isArray(raw.alternateTitles) ? raw.alternateTitles : [raw.alternateTitles];
      clean.alternateTitles = titles.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim());
    }
    if (raw.artist != null && typeof raw.artist !== 'string') delete clean.artist;
    if (raw.key != null && typeof raw.key !== 'string') delete clean.key;
    return sanitizeUserSongRecord(clean);
  });
}

// Loaded once at startup (see init()) alongside the selected database/
// loadPlaylists() — a failure here just leaves User Songs empty (with
// state.sources.user.loadFailed set so renderSongList() shows the same
// "couldn't load" row it already knows how to show for official/English),
// never blocks the rest of the app from starting.
async function loadUserSongs() {
  try {
    const loaded = await UserSongStorage.loadAll();
    let cleanedLegacyCache = false;
    loaded.forEach(song => {
      if (song && Object.prototype.hasOwnProperty.call(song, '__searchCache')) cleanedLegacyCache = true;
      sanitizeUserSongRecord(song);
    });
    state.sources.user.songs = loaded;
    state.sources.user.loadFailed = false;
    state.sources.user.loaded = true;
    // Clean old persisted records once, without making startup wait on it.
    if (cleanedLegacyCache) loaded.forEach(song => UserSongStorage.put(song).catch(() => {}));
  } catch (err) {
    console.error('Songbook: failed to load user songs from IndexedDB —', err);
    state.sources.user.songs = [];
    state.sources.user.loadFailed = true;
    state.sources.user.loaded = true;
  }
}

// Inserts or updates one song (id decides which — an id already present in
// state.sources.user.songs is an update, otherwise it's an insert) in both
// IndexedDB and the in-memory list, keeping them in lockstep.
async function saveUserSong(song) {
  sanitizeUserSongRecord(song);
  // Persist first. If IndexedDB rejects the write, the in-memory UI stays
  // aligned with what will still be present after a reload.
  await UserSongStorage.put(song);
  const list = state.sources.user.songs;
  const idx = list.findIndex(s => s.id === song.id);
  if (idx === -1) list.push(song);
  else list[idx] = song;
}

// Moves a User Song to the trash instead of wiping it outright — see the
// "User Songs trash bin" section below for TrashStorage/purgeExpiredTrash/
// restoreTrashedSong, which is where the rest of the trash lifecycle lives.
// Kept as its own function so every existing call site (song-view kebab,
// editor, confirmDeleteUserSong)
// keeps working unchanged — "delete" now means "move to trash" everywhere
// in the app; a separate, explicit action inside the trash bin itself is
// what actually removes a song for good (see permanentlyDeleteTrashSongs).
async function deleteUserSong(id) {
  const song = state.sources.user.songs.find(s => s.id === id);
  if (!song) return;

  // A deleted User Song must immediately stop counting as a playlist song.
  // Remember its memberships inside the Trash entry first so Recover can put
  // it back exactly where it belonged, then remove the live references after
  // the User Song -> Trash transaction succeeds.
  const trashPlaylistIds = getUserSongPlaylistMemberships(id);
  const entry = { ...song, deletedAt: Date.now(), trashPlaylistIds };

  // Commit both song stores before changing either in-memory mirror. A failed
  // transaction therefore leaves the visible state and persisted state as
  // they were, instead of making the song disappear from only one side.
  await UserSongStorage.moveToTrash(song, entry);
  state.sources.user.songs = state.sources.user.songs.filter(s => s.id !== id);
  state.trashSongs = state.trashSongs.filter(s => s.id !== id);
  state.trashSongs.push(entry);
  removeUserSongFromAllPlaylists(id);
}

// Loaded once at startup (see init()) alongside loadUserSongs() — a
// failure here just leaves the trash bin empty for this session (nothing
// else in the app depends on trash having loaded), same fail-soft
// treatment as loadUserSongs() itself.
async function loadTrash() {
  try {
    state.trashSongs = await TrashStorage.loadAll();
  } catch (err) {
    console.error('Songbook: failed to load trash from IndexedDB —', err);
    state.trashSongs = [];
  }
}

// Restores one trashed song back into User Songs. The two IndexedDB writes
// happen atomically (see UserSongStorage.restoreFromTrash), and the in-memory
// mirrors are only updated after that transaction commits successfully.
async function restoreTrashedSong(id) {
  const entry = state.trashSongs.find(s => s.id === id);
  if (!entry) return;
  const { deletedAt, trashPlaylistIds = [], ...song } = entry;
  sanitizeUserSongRecord(song);

  if (state.sources.user.songs.some(live => live.id === id)) {
    song.id = genUserSongId();
  }
  await UserSongStorage.restoreFromTrash(song, id);
  state.trashSongs = state.trashSongs.filter(s => s.id !== id);
  state.sources.user.songs.push(song);
  restoreUserSongPlaylistMemberships(song.id, trashPlaylistIds);
}

// Restores several trashed songs at once — the trash bin's multi-select
// "Recover" action. Sequential (not Promise.all) so a mid-batch IndexedDB
// hiccup can't leave User Songs and the trash store disagreeing about
// which songs made it across; a failure here still leaves whatever
// completed before it fully recovered rather than none of it.
async function restoreTrashedSongs(ids) {
  for (const id of ids) {
    await restoreTrashedSong(id);
  }
}

// Removes one or more trashed songs for good — the trash bin's own
// "Delete" action (permanent, unlike deleteUserSong() above which only
// moves a song here in the first place) and the multi-select bulk
// equivalent. No confirmation lives inside this function itself — see
// confirmPermanentlyDeleteTrashSongs() in the "Trash Bin page" section,
// which is what every call site actually goes through.
async function permanentlyDeleteTrashSongs(ids) {
  await TrashStorage.removeMany(ids);
  const idSet = new Set(ids);
  state.trashSongs = state.trashSongs.filter(s => !idSet.has(s.id));
}

// Hard-deletes anything that's been sitting in the trash for more than
// TRASH_RETENTION_DAYS. Run once at startup (see init()) rather than on a
// timer — this is a PWA with no background process, so "once per app
// open" is the only reliable cadence available; a song that ages out
// while the app isn't running simply gets swept the next time it is.
async function purgeExpiredTrash() {
  try {
    const cutoff = Date.now() - TRASH_RETENTION_MS;
    const expired = state.trashSongs.filter(s => s.deletedAt <= cutoff).map(s => s.id);
    if (!expired.length) return;
    await permanentlyDeleteTrashSongs(expired);
  } catch (err) {
    // Non-fatal — worst case a handful of expired songs linger one extra
    // session and get swept next time instead of this one.
    console.error('Songbook: purgeExpiredTrash failed —', err);
  }
}

// Manual export/import: mirrors exportPlaylists/importPlaylistsFromFile
// (see the "Playlists" section below) for exactly the same reason — User
// Songs live in IndexedDB, which is scoped to one browser on the device,
// so this is the honest way to carry hand-authored songs to a different
// browser on the same phone (or as a manual backup) without a server.
async function exportUserSongs() {
  const exportSongs = state.sources.user.songs.map(song => sanitizeUserSongRecord({ ...song }));
  const personalLabels = {};
  exportSongs.forEach(song => {
    const labels = state.personalLabels.bySongRef[songRefKey('user', song.id)];
    if (Array.isArray(labels) && labels.length) personalLabels[song.id] = [...labels];
  });
  // Versioned wrapper keeps the separate, editable personal-label layer in
  // the same backup without changing the meaning of each song's own labels.
  const catalogLabels = Object.fromEntries(Object.entries(state.personalLabels.bySongRef)
    .filter(([key, labels]) => Object.keys(DB_SOURCES).some(source => key.startsWith(source + ':'))
      && Array.isArray(labels) && labels.length));
  const backup = { format: 'ngworship-user-songs', version: 2, songs: exportSongs, personalLabels, catalogLabels };
  // NGPlatform.saveFile: download link on web/PWA, share sheet in a wrapper.
  const result = await NGPlatform.saveFile({ filename: 'ngworship-user-songs.json', mime: 'application/json', text: JSON.stringify(backup, null, 2) });
  if (result !== 'cancelled') showToast(t('toastUserSongsExported'));
}

async function importUserSongsFromFile(file) {
  try {
    if (file.size > 32 * 1024 * 1024) throw new Error('Backup exceeds 32 MiB');
    const text = await file.text();
    const backup = JSON.parse(text);
    const wrapped = isPlainObject(backup) && backup.format === 'ngworship-user-songs' && backup.version === 2;
    if (!Array.isArray(backup) && !wrapped) throw new Error('unsupported User Songs backup');
    const cleanData = normalizeImportedUserSongs(wrapped ? backup.songs : backup);
    const importedLabels = {};
    if (wrapped) {
      if (!isPlainObject(backup.personalLabels)) throw new Error('invalid personal labels in backup');
      if (backup.catalogLabels !== undefined) {
        if (!isPlainObject(backup.catalogLabels)) throw new Error('invalid catalog labels in backup');
        Object.entries(backup.catalogLabels).forEach(([key, labels]) => {
          if (!Object.keys(DB_SOURCES).some(source => key.startsWith(source + ':'))
              || !Array.isArray(labels) || labels.some(label => typeof label !== 'string')) {
            throw new Error('invalid catalog label');
          }
          importedLabels[key] = [...labels];
        });
      }
      cleanData.forEach(song => {
        const labels = backup.personalLabels[song.id];
        if (labels == null) return;
        if (!Array.isArray(labels) || labels.some(label => typeof label !== 'string')) {
          throw new Error(`invalid personal labels for ${song.id}`);
        }
        importedLabels[songRefKey('user', song.id)] = [...labels];
      });
    }

    // Full replacement is intentional for backup/device transfer, but the
    // clear + all puts now share one transaction. A failed import therefore
    // leaves the previous User Songs library untouched.
    const currentCount = state.sources.user.songs.length;
    if (!window.confirm(t('replaceUserSongsConfirm', currentCount, cleanData.length))) return;

    await UserSongStorage.replaceAll(cleanData);
    const importedIds = new Set(cleanData.map(song => song.id));
    state.trashSongs = state.trashSongs.filter(song => !importedIds.has(song.id));
    state.sources.user.loadFailed = false;
    state.sources.user.songs = cleanData;
    state.sources.user.loaded = true;
    // Remove stale User Song overrides on the receiving browser, then
    // restore the separate layer from a v2 backup. Legacy array backups
    // did not contain this layer, so they cannot restore personal labels.
    const bySongRef = { ...state.personalLabels.bySongRef };
    Object.keys(bySongRef).forEach(key => {
      if (key.startsWith('user:')) delete bySongRef[key];
    });
    Object.assign(bySongRef, importedLabels);
    state.personalLabels = { ...state.personalLabels, bySongRef };
    await LabelStorage.save(state.personalLabels);
    if (state.currentPage === 'user-songs') renderUserSongList();
    if (state.currentPage === 'playlists') renderPlaylistsList();
    if (state.currentPage === 'playlist-view') renderPlaylistView();
    if (state.activeSong) updateFavoriteButtonUI();
    showToast(t('toastUserSongsImported'));
  } catch (err) {
    console.error('Songbook: user songs import failed —', err);
    showToast(t('toastUserSongsImportFailed'));
  }
}

function applyDbSource(sourceKey) {
  applyDbSelection([sourceKey], { primary: sourceKey });
}

// ---------------------------------------------------------
// Playlists (v2): a permanent "Favorites" playlist plus any number of
// user-created playlists. Each playlist just holds a list of song
// references — {sourceKey, songId} — rather than copies of the song data
// itself, so a playlist always reflects the current song content and
// works against any source (state.sources.official and state.sources.english
// today, a future state.sources.user tomorrow) without extra plumbing.
//
// Storage: playlists are saved on-device via IndexedDB (primary) with a
// localStorage mirror as a fallback for browsers/contexts where
// IndexedDB isn't available. This is intentionally isolated behind the
// small load/persist functions below (PlaylistStorage) so it can be
// swapped later — e.g. for a real on-disk file via the File System
// Access API — without touching any of the playlist logic that calls it.
// Note: browser storage (IndexedDB/localStorage) is scoped per-browser,
// not shared between different browsers on the same phone. Use
// Settings → Export/Import playlists to carry playlists from one browser
// to another on the same device.
// ---------------------------------------------------------
function createMirroredKeyValueStorage({ dbName, dbVersion = 1, storeName = 'kv', key, localStorageKey, logName }) {
  function openDb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB unavailable')); return; }
      const req = indexedDB.open(dbName, dbVersion);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  let lastRevision = 0;
  let queued = Promise.resolve();
  function mirror() {
    try { return JSON.parse(localStorage.getItem(localStorageKey)); }
    catch (_) { return null; }
  }
  async function write(record) {
    let mirrored = false;
    try {
      localStorage.setItem(localStorageKey, JSON.stringify(record));
      mirrored = true;
    } catch (_) {}
    try {
      const db = await openDb();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put(record, key);
          tx.oncomplete = resolve;
          tx.onabort = tx.onerror = () => reject(tx.error || new Error('Storage transaction failed'));
        });
      } finally { db.close(); }
    } catch (err) { if (!mirrored) throw err; }
  }
  return {
    async load() {
      let stored;
      try {
        const db = await openDb();
        try {
          stored = await new Promise((resolve, reject) => {
            const req = db.transaction(storeName).objectStore(storeName).get(key);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
        } finally { db.close(); }
      } catch (_) {}
      const local = mirror();
      const record = !stored || (local?._revision || 0) > (stored._revision || 0) ? local : stored;
      if (!record) return null;
      const { _revision, ...value } = record;
      lastRevision = Math.max(lastRevision, Number(_revision) || 0);
      return value;
    },
    save(value) {
      lastRevision = Math.max(Date.now(), lastRevision + 1, (Number(mirror()?._revision) || 0) + 1);
      const record = JSON.parse(JSON.stringify({ ...value, _revision: lastRevision }));
      const pending = queued.then(() => write(record));
      queued = pending.catch(() => {});
      return pending;
    },
  };
}

function genPlaylistId() {
  return 'pl_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function normalizePlaylistData(data) {
  if (!isPlainObject(data) || !isPlainObject(data.byId) || !isPlainObject(data.byId.favorites)) {
    throw new Error('not a playlists export file');
  }

  const byId = {};
  for (const [key, raw] of Object.entries(data.byId)) {
    if (!isPlainObject(raw)) continue;
    // Avoid special object-property names when rebuilding byId from imported
    // JSON. Normal app-generated ids are "favorites" or "pl_...".
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;

    const id = (typeof raw.id === 'string' && raw.id.trim()) ? raw.id.trim() : key;
    if (!id || id === '__proto__' || id === 'prototype' || id === 'constructor') continue;

    const refs = Array.isArray(raw.songs) ? raw.songs : [];
    const seenRefs = new Set();
    const songs = [];
    refs.forEach(ref => {
      if (!isPlainObject(ref) || typeof ref.sourceKey !== 'string' || !ref.sourceKey.trim()) return;
      if (typeof ref.songId !== 'string' && typeof ref.songId !== 'number') return;
      const sourceKey = ref.sourceKey.trim();
      const songId = String(ref.songId);
      if (!songId) return;
      const refKey = `${sourceKey}:${songId}`;
      if (seenRefs.has(refKey)) return;
      seenRefs.add(refKey);
      songs.push({ sourceKey, songId });
    });

    const isFavorites = key === 'favorites';
    if (!isFavorites && id === 'favorites') continue;
    byId[isFavorites ? 'favorites' : id] = {
      ...raw,
      id: isFavorites ? 'favorites' : id,
      name: isFavorites ? '' : (typeof raw.name === 'string' ? raw.name : ''),
      isFavorites,
      songs,
    };
  }

  if (!byId.favorites) {
    throw new Error('playlists export is missing Favorites');
  }

  // Keep the exported order when valid, then append any otherwise-valid
  // playlists that were omitted from it so they cannot become orphaned.
  const order = ['favorites'];
  const seenIds = new Set(order);
  if (Array.isArray(data.order)) {
    data.order.forEach(rawId => {
      const id = String(rawId);
      if (id !== 'favorites' && byId[id] && !seenIds.has(id)) {
        order.push(id);
        seenIds.add(id);
      }
    });
  }
  Object.keys(byId).forEach(id => {
    if (!seenIds.has(id)) {
      order.push(id);
      seenIds.add(id);
    }
  });

  return { ...data, order, byId };
}

async function loadPlaylists() {
  const saved = await PlaylistStorage.load();
  if (saved) {
    try {
      state.playlists = normalizePlaylistData(saved);
      return;
    } catch (err) {
      console.warn('Songbook: saved playlists were invalid; using a clean Favorites list —', err);
    }
  }
  state.playlists = {
    order: ['favorites'],
    byId: { favorites: { id: 'favorites', name: '', isFavorites: true, songs: [] } },
  };
}

// Playlists and labels live only on this device. If neither storage accepted
// a save, say so instead of letting the change look saved and vanish later.
// Shown at most once every 8 s so a burst of edits doesn't stack messages.
function reportSaveResult(saved) {
  if (saved) return true;
  const now = Date.now();
  if (!reportSaveResult._last || now - reportSaveResult._last > 8000) {
    reportSaveResult._last = now;
    showToast(t('toastSaveFailed'), null, 4500);
  }
  return false;
}

function persistPlaylists() {
  PlaylistStorage.save(state.playlists).catch(() => reportSaveResult(false)); // the UI never waits on this
}

// Manual export/import: browser storage (IndexedDB/localStorage) is
// scoped to one browser on the device, so it's the honest way to carry
// playlists to a different browser on the same phone (or as a manual
// backup) without needing a server.
async function exportPlaylists() {
  // NGPlatform.saveFile: download link on web/PWA, share sheet in a wrapper.
  const result = await NGPlatform.saveFile({ filename: 'ngworship-playlists.json', mime: 'application/json', text: JSON.stringify(state.playlists, null, 2) });
  if (result !== 'cancelled') showToast(t('toastPlaylistsExported'));
}

async function importPlaylistsFromFile(file) {
  try {
    if (file.size > 32 * 1024 * 1024) throw new Error('Backup exceeds 32 MiB');
    const text = await file.text();
    const cleanData = normalizePlaylistData(JSON.parse(text));
    if (!window.confirm(t('replacePlaylistsConfirm', state.playlists.order.length, cleanData.order.length))) return;

    await PlaylistStorage.save(cleanData);
    state.playlists = cleanData;
    if (state.currentPage === 'playlists') renderPlaylistsList();
    if (state.currentPage === 'playlist-view') renderPlaylistView();
    if (state.activeSong) updateFavoriteButtonUI();
    showToast(t('toastPlaylistsImported'));
  } catch (err) {
    console.error('Songbook: playlist import failed —', err);
    showToast(t('toastPlaylistsImportFailed'));
  }
}

function getPlaylist(id) {
  return state.playlists.byId[id] || null;
}

function playlistDisplayName(pl) {
  return pl.isFavorites ? t('favoritesName') : pl.name;
}

function findSongByRef(sourceKey, songId) {
  const source = state.sources[sourceKey];
  if (!source) return null;
  return source.songs.find(s => s.id === songId) || null;
}

function sourceHasSongNumbers(sourceKey) {
  // User Songs never have songbook numbers. DB_SOURCES only contains the
  // packaged databases, so falling back to {} used to make `user` look like
  // a numbered source and rendered a literal "undefined" badge in playlists.
  if (sourceKey === SONGBOOK_SOURCE) return SOURCE_REGISTRY.selectionHasNumbers(state.selectedDbSources);
  return !!(DB_SOURCES[sourceKey] && DB_SOURCES[sourceKey].hasNumbers === true);
}

function getUserSongPlaylistMemberships(songId) {
  const ids = [];
  Object.values(state.playlists.byId || {}).forEach(pl => {
    if (!pl || !Array.isArray(pl.songs)) return;
    if (pl.songs.some(ref => ref.sourceKey === 'user' && ref.songId === songId)) ids.push(pl.id);
  });
  return ids;
}

function removeUserSongFromAllPlaylists(songId) {
  let changed = false;
  Object.values(state.playlists.byId || {}).forEach(pl => {
    if (!pl || !Array.isArray(pl.songs)) return;
    const next = pl.songs.filter(ref => !(ref.sourceKey === 'user' && ref.songId === songId));
    if (next.length !== pl.songs.length) {
      pl.songs = next;
      changed = true;
    }
  });
  if (changed) persistPlaylists();
  return changed;
}

function restoreUserSongPlaylistMemberships(songId, playlistIds) {
  if (!Array.isArray(playlistIds) || !playlistIds.length) return false;
  let changed = false;
  playlistIds.forEach(playlistId => {
    const pl = getPlaylist(playlistId);
    if (!pl || isSongInPlaylist(playlistId, 'user', songId)) return;
    pl.songs.push({ sourceKey: 'user', songId });
    changed = true;
  });
  if (changed) persistPlaylists();
  return changed;
}

// v4.2.41 intentionally kept playlist references while a User Song sat in
// Trash. v4.2.42 changes that contract: deleted songs no longer count or
// appear as members, while Recover restores the previous memberships. This
// one-time-safe repair migrates already-deleted songs by recording those
// old memberships on each Trash entry before removing the dangling refs.
async function repairTrashedUserSongPlaylistRefs() {
  const liveIds = new Set(state.sources.user.songs.map(song => song.id));
  const trashById = new Map(state.trashSongs.filter(entry => !liveIds.has(entry.id)).map(entry => [entry.id, entry]));
  if (!trashById.size) return;

  const changedEntries = new Map();
  let playlistsChanged = false;

  Object.values(state.playlists.byId || {}).forEach(pl => {
    if (!pl || !Array.isArray(pl.songs)) return;
    const kept = [];
    pl.songs.forEach(ref => {
      if (ref.sourceKey !== 'user' || !trashById.has(ref.songId)) {
        kept.push(ref);
        return;
      }

      const entry = trashById.get(ref.songId);
      const membership = Array.isArray(entry.trashPlaylistIds) ? [...entry.trashPlaylistIds] : [];
      if (!membership.includes(pl.id)) membership.push(pl.id);
      entry.trashPlaylistIds = membership;
      changedEntries.set(entry.id, entry);
      playlistsChanged = true;
      // Deliberately do not keep this live playlist ref: a song in Trash is
      // no longer a member until it is recovered.
    });
    if (kept.length !== pl.songs.length) pl.songs = kept;
  });

  if (changedEntries.size) {
    try {
      await TrashStorage.putMany(Array.from(changedEntries.values()));
    } catch (err) {
      // The count/membership bug is worse than losing the optional restore
      // convenience, so still clean the live playlist refs this session.
      console.warn('Songbook: failed to persist Trash playlist-membership repair —', err);
    }
  }
  if (playlistsChanged) persistPlaylists();
}

function playlistSongCount(pl) {
  if (!pl || !Array.isArray(pl.songs)) return 0;
  const liveIds = new Set(state.sources.user.songs.map(song => song.id));
  const trashedIds = new Set(state.trashSongs.filter(song => !liveIds.has(song.id)).map(song => song.id));
  return pl.songs.reduce((count, ref) => {
    // Defensive display-layer guard for installs upgrading from an older
    // build before its repair write has completed. Official/lazy sources
    // still count normally even if their database is not loaded yet.
    if (ref.sourceKey === 'user' && trashedIds.has(ref.songId)) return count;
    return count + 1;
  }, 0);
}

function isSongInPlaylist(playlistId, sourceKey, songId) {
  const pl = getPlaylist(playlistId);
  if (!pl) return false;
  return pl.songs.some(ref => ref.sourceKey === sourceKey && ref.songId === songId);
}

function addSongToPlaylist(playlistId, sourceKey, songId) {
  const pl = getPlaylist(playlistId);
  if (!pl || isSongInPlaylist(playlistId, sourceKey, songId)) return;
  pl.songs.push({ sourceKey, songId });
  persistPlaylists();
}

function removeSongFromPlaylist(playlistId, sourceKey, songId) {
  const pl = getPlaylist(playlistId);
  if (!pl) return;
  pl.songs = pl.songs.filter(ref => !(ref.sourceKey === sourceKey && ref.songId === songId));
  persistPlaylists();
}

function toggleSongInPlaylist(playlistId, sourceKey, songId) {
  const nowIn = !isSongInPlaylist(playlistId, sourceKey, songId);
  if (nowIn) addSongToPlaylist(playlistId, sourceKey, songId);
  else removeSongFromPlaylist(playlistId, sourceKey, songId);
  return nowIn;
}

function toggleFavorite(sourceKey, songId) {
  const nowFav = toggleSongInPlaylist('favorites', sourceKey, songId);
  return nowFav;
}

function createPlaylist(name) {
  const id = genPlaylistId();
  state.playlists.byId[id] = { id, name, isFavorites: false, songs: [], createdAt: Date.now() };
  state.playlists.order.push(id);
  persistPlaylists();
  return id;
}

function renamePlaylist(id, name) {
  const pl = getPlaylist(id);
  if (!pl || pl.isFavorites) return;
  pl.name = name;
  persistPlaylists();
}

function deletePlaylist(id) {
  const pl = getPlaylist(id);
  if (!pl || pl.isFavorites) return;
  delete state.playlists.byId[id];
  state.playlists.order = state.playlists.order.filter(pid => pid !== id);
  persistPlaylists();
}

async function loadPersonalLabels() {
  const saved = await LabelStorage.load();
  state.personalLabels = (saved && saved.bySongRef) ? saved : { bySongRef: {} };
}

// Fire-and-forget, like persistPlaylists() — every call site already
// updates state.personalLabels synchronously first, so the UI never
// waits on this.
function persistPersonalLabels() {
  LabelStorage.save(state.personalLabels).catch(() => reportSaveResult(false));
}

function songRefKey(sourceKey, songId) {
  return `${sourceKey}:${songId}`;
}

// Display text for a label value — a preset's stable key gets translated;
// anything else is a person's own free-typed text, shown exactly as they
// wrote it (translating that would be putting words in their mouth).
function labelDisplayText(label) {
  const key = LABEL_PRESET_TRANSLATION_KEYS[label];
  return key ? t(key) : label;
}

// The label chips actually shown for a song: whatever's personally
// assigned, plus anything already baked into the song's own (currently
// always-empty) `labels` field — see this section's intro comment.
function effectiveLabels(sourceKey, songId, song) {
  const personal = state.personalLabels.bySongRef[songRefKey(sourceKey, songId)] || [];
  const builtIn = (song && song.labels) || [];
  return Array.from(new Set([...builtIn, ...personal]));
}

// Label edits can happen while the Songbook page is hidden behind a song
// view. Mark its DOM snapshot stale so returning to the list re-evaluates an
// active label filter instead of reusing rows whose label membership changed.
function markSongListLabelsStale(sourceKey) {
  if (!isSelectedDbSource(sourceKey)) return;
  const listEl = document.getElementById('song-list');
  if (listEl) listEl.dataset.renderLabelFilter = '__stale__';
}

// Adds/removes one label at a time, applied immediately — used by the
// song-view "Edit labels" modal (openEditLabelsModal), matching how
// "Add to playlist" also commits each tap straight through rather than
// waiting on a separate save step.
function addPersonalLabel(sourceKey, songId, label) {
  const value = label.trim();
  if (!value) return;
  const key = songRefKey(sourceKey, songId);
  const current = state.personalLabels.bySongRef[key] || [];
  if (current.some(l => l.toLowerCase() === value.toLowerCase())) return;
  state.personalLabels.bySongRef[key] = [...current, value];
  persistPersonalLabels();
  markSongListLabelsStale(sourceKey);
}

function removePersonalLabel(sourceKey, songId, label) {
  const key = songRefKey(sourceKey, songId);
  const current = state.personalLabels.bySongRef[key];
  if (!current) return;
  const next = current.filter(l => l !== label);
  if (next.length) state.personalLabels.bySongRef[key] = next;
  else delete state.personalLabels.bySongRef[key];
  persistPersonalLabels();
  markSongListLabelsStale(sourceKey);
}

// Replaces a song's whole personal-label set in one go — used by the Song
// Editor (see openSongEditor/saveSongFromEditor), which holds label edits
// as a local draft like every other field on that page and only commits
// them here once Save actually succeeds.
function setPersonalLabels(sourceKey, songId, labels) {
  const key = songRefKey(sourceKey, songId);
  if (labels && labels.length) state.personalLabels.bySongRef[key] = [...labels];
  else delete state.personalLabels.bySongRef[key];
  persistPersonalLabels();
  markSongListLabelsStale(sourceKey);
}

// Every label personally assigned to ANY song, official or user — feeds
// the label picker's "previously used" suggestions so a person's own
// custom tags stay reusable/consistent instead of retyping "Youth
// Service" slightly differently each time.
function allPersonalLabelValues() {
  const set = new Set();
  Object.values(state.personalLabels.bySongRef).forEach(arr => arr.forEach(l => set.add(l)));
  return set;
}

// Main Songbook label filter. A song passes when no filter is active or
// when it carries at least one selected label (OR semantics). Search text is
// evaluated separately in renderSongList(), so using both naturally narrows
// to songs that satisfy the search AND one of the chosen labels.
function matchesSongLabelFilter(song, sourceKey) {
  if (!state.songLabelFilters.length) return true;
  const labels = effectiveLabels(sourceKey, song.id, song);
  return state.songLabelFilters.some(selected => labels.includes(selected));
}

// When each library was last refreshed from the network by the Refresh button.
// Only a manual refresh counts: background sync reads the installed copy.
const SONGS_REFRESHED_KEY = 'ngw_songs_refreshed';
function readSongsRefreshed() {
  try {
    const saved = JSON.parse(localStorage.getItem(SONGS_REFRESHED_KEY) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch (_) { return {}; }
}

function markSongsRefreshed(sourceKey) {
  const saved = readSongsRefreshed();
  saved[sourceKey] = Date.now();
  try { localStorage.setItem(SONGS_REFRESHED_KEY, JSON.stringify(saved)); } catch (_) {}
  updateReloadRowSub();
}

// Live notices are completely optional: no startup dependency, no app cache.
const ANNOUNCEMENT_CHECK_MS = 5 * 60 * 1000;
const ANNOUNCEMENT_TIMEOUT_MS = 5000;
let lastAnnouncementCheckAt = 0;
let announcementCheckPending = false;
async function loadAnnouncements({ force = false } = {}) {
  if (document.hidden || announcementCheckPending) return;
  if (!force && Date.now() - lastAnnouncementCheckAt < ANNOUNCEMENT_CHECK_MS) return;
  lastAnnouncementCheckAt = Date.now();
  announcementCheckPending = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ANNOUNCEMENT_TIMEOUT_MS);
  try {
    const response = await fetch('announcements.json', { cache: 'no-store', signal: controller.signal });
    const items = response.ok ? await response.json() : [];
    announcements = Array.isArray(items) ? items : [];
  } catch (_) {
    // Network failures and offline operation must not resurrect expired notices.
    announcements = [];
  } finally {
    clearTimeout(timeout);
    announcementCheckPending = false;
    renderAnnouncements();
  }
}
