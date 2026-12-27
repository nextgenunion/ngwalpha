// Complete offline installation. The active worker/cache remain usable
// until every required asset and the complete shipped songbooks are saved.
// No optional network/font warmup is allowed to hold activation open.
importScripts('./version.js', './offline-assets.js');
const scopeUrl = new URL('./', self.location.href);
const cachePrefix = 'ngworship:' + scopeUrl.pathname + ':';
const CACHE_VERSION = cachePrefix + self.SONGBOOK_CACHE_VERSION;
const revisionKey = new URL('./offline-assets-revisions', scopeUrl).href;

const REQUIRED_OFFLINE = [
  './',
  './index.html',
  './offline.html',
  './manifest.json',
  './config.js',
  './css/style.css',
  './css/00-foundation.css',
  './css/01-shell.css',
  './css/02-songbook.css',
  './css/03-song-view.css',
  './css/04-lyrics.css',
  './css/05-settings.css',
  './css/06-navigation-feedback.css',
  './css/07-playlists-menus.css',
  './css/08-trash-modals.css',
  './css/09-chord-finder.css',
  './css/10-chord-dialogs.css',
  './css/11-piano.css',
  './css/12-sheet-music.css',
  './css/13-final-overrides.css',
  './css/14-presentation.css',
  './version.js',
  './js/app.js',
  './js/optional-scripts.js',
  './js/windowed-list.js',
  './js/platform.js',
  './js/song-engine.js',
  './js/data.js',
  './js/app-updates.js',
  './js/settings.js',
  './js/song-editor.js',
  './js/playlists-ui.js',
  './js/ui.js',
  './js/chord-core.js',
  './js/chord-finder.js',
  './js/chord-overhang.js',
  './js/chord-viewer.js',
  './js/presentation.js',
  './js/guitar-voicings.js',
  './js/piano-chords.js',
  './js/sheet-music.js',
  './js/song-sources.js',
  './lang/config.js',
  './lang/eng.js',
  './lang/kr.js',
  './lang/mn.js',
  './lang/mn2.js',
  './icons/app-icon-192.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './icons/app-icon-512.png',
  './icons/app-icon-maskable.png',
  './icons/splash-logo.webp',
  './icons/svg/back-arrow.svg',
  './icons/svg/brand-music-note.svg',
  './icons/svg/check.svg',
  './icons/svg/chord-finder.svg',
  './icons/svg/close.svg',
  './icons/svg/copy.svg',
  './icons/svg/dark-mode.svg',
  './icons/svg/presentation.svg',
  './icons/svg/fullscreen.svg',
  './icons/svg/fullscreen-exit.svg',
  './icons/svg/reading-mode.svg',
  './icons/svg/download.svg',
  './icons/svg/filter-tune.svg',
  './icons/svg/format-bold.svg',
  './icons/svg/heart-filled.svg',
  './icons/svg/heart-outline.svg',
  './icons/svg/info-outline.svg',
  './icons/svg/install-mobile.svg',
  './icons/svg/library-music.svg',
  './icons/svg/line-spacing.svg',
  './icons/svg/mail-contact.svg',
  './icons/svg/mascot-sabbath.svg',
  './icons/svg/menu-kebab.svg',
  './icons/svg/music-note.svg',
  './icons/svg/music.svg',
  './icons/svg/nav-playlist.svg',
  './icons/svg/nav-settings-gear.svg',
  './icons/svg/nav-songs-bookmark.svg',
  './icons/svg/nav-user-songs.svg',
  './icons/svg/palette.svg',
  './icons/svg/pencil.svg',
  './icons/svg/plus.svg',
  './icons/svg/refresh.svg',
  './icons/svg/restart-alt.svg',
  './icons/svg/search.svg',
  './icons/svg/social-facebook.svg',
  './icons/svg/social-instagram.svg',
  './icons/svg/social-website.svg',
  './icons/svg/social-youtube.svg',
  './icons/svg/tag.svg',
  './icons/svg/translate.svg',
  './icons/svg/trash.svg',
  './icons/svg/upload.svg',
  './icons/svg/view-list.svg',
  './icons/svg/visibility-off.svg',
  './fonts/inter_latin-wght-normal.woff2',
  './fonts/inter_latin-ext-wght-normal.woff2',
  './fonts/noto-sans_latin-wght-normal.woff2',
  './fonts/noto-sans_latin-ext-wght-normal.woff2',
  './fonts/noto-sans_latin-wght-italic.woff2',
  './fonts/noto-sans_latin-ext-wght-italic.woff2',
  './fonts/noto-sans_cyrillic-wght-italic.woff2',
  './fonts/noto-sans_cyrillic-ext-wght-italic.woff2',
  './fonts/ibm-plex-mono_latin-500-normal.woff2',
  './fonts/ibm-plex-mono_latin-600-normal.woff2',
  './fonts/fraunces_latin-wght-normal.woff2',
  './fonts/inter_cyrillic-wght-normal.woff2',
  './fonts/noto-sans_cyrillic-ext-wght-normal.woff2',
  './fonts/noto-sans_cyrillic-wght-normal.woff2',
  './audio/001-esus-ta-mongold-aldarshaach.mp3',
  './data/sheet-music/catalog.js',
  './data/sheet-music/assets/sda/h108-amazing-grace.svg',
];

const freshRequest = path => new Request(new URL(path, scopeUrl), { cache: 'reload' });

async function precacheAll() {
  const cache = await caches.open(CACHE_VERSION);
  const revisions = self.NGW_ASSET_REVISIONS;
  const previousKey = (await caches.keys()).filter(key => key.startsWith(cachePrefix) && key !== CACHE_VERSION).at(-1);
  const previous = previousKey ? await caches.open(previousKey) : null;
  const previousRevisions = previous
    ? await previous.match(revisionKey).then(response => response?.json()).catch(() => null)
    : null;
  const pending = [];
  for (const [path, hash] of Object.entries(revisions)) {
    const request = freshRequest(path);
    const cached = previousRevisions?.[path] === hash ? await previous.match(request) : null;
    if (cached) await cache.put(request, cached);
    else pending.push(request);
  }
  if (pending.length) await cache.addAll(pending);
  // Only a complete release can be reused by a later worker.
  await cache.put(revisionKey, new Response(JSON.stringify(revisions)));
}

self.addEventListener('install', event => {
  // A failed precache rejects installation and leaves the active release in
  // place. A successful update waits for the old app's tabs/windows to close.
  event.waitUntil(precacheAll());
});

self.addEventListener('message', event => {
  const reply = event.ports[0];
  const requester = event.source;
  if (!reply || requester?.type !== 'window' || !requester.url.startsWith(scopeUrl.href)) return;
  if (event.data?.type === 'NGW_GET_APP_VERSION') {
    reply.postMessage({ type: 'NGW_APP_VERSION', version: self.SONGBOOK_APP_VERSION });
    return;
  }
  if (event.data?.type !== 'NGW_RESTART_TO_UPDATE') return;
  event.waitUntil((async () => {
    try {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (windows.some(client => client.id !== requester.id && client.url.startsWith(scopeUrl.href))) {
        reply.postMessage('other-windows');
        return;
      }
      await self.skipWaiting();
    } catch (_) {
      reply.postMessage('failed');
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(cachePrefix) && key !== CACHE_VERSION)
      .map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

// Last resort, only when the saved copy is gone AND there is no connection.
const LAST_RESORT_HTML = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<title>Offline</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:30em;margin:15vh auto;padding:0 1.2em">'
  + '<h2>Офлайн · Offline</h2>'
  + '<p>Аппын хадгалсан хуулбар олдсонгүй. Интернэтэд холбогдоод дахин нээнэ үү.</p>'
  + '<p>The saved copy of the app is missing. Connect to the internet and open it again.</p>';

// If this worker is alive but its cache has gone missing (storage cleaned by
// the browser or a phone cleaner), rebuild it the next time there is a
// connection instead of leaving the app broken until the site data is cleared.
let repairing = null;
function repairCache() {
  if (!repairing) {
    repairing = (async () => {
      try { await precacheAll(); }
      catch (_) { /* best effort: it is retried on the next navigation */ }
      finally { repairing = null; }
    })();
  }
  return repairing;
}

// A Pages host can redirect index.html to its canonical directory. Returning
// the raw redirected response for a navigation may fail in Chrome.
function safeNavigationHtml(response) {
  if (!response || !response.ok) return null;
  if (!response.redirected) return response;
  if (!response.url || new URL(response.url).origin !== self.location.origin) return null;
  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

// Must never reject: a rejected navigation shows Chrome's own error page.
async function installedNavigation(event) {
  try {
    const cache = await caches.open(CACHE_VERSION);
    const hit = safeNavigationHtml(await cache.match('./')) || safeNavigationHtml(await cache.match('./index.html'));
    if (hit) return hit;
    // The saved copy is missing. With a connection, serve the live app and
    // rebuild the cache in the background.
    try {
      const live = safeNavigationHtml(await fetch(freshRequest('./')));
      if (live) {
        const repair = repairCache();
        try { event.waitUntil(repair); } catch (_) { /* repair still runs */ }
        return live;
      }
    } catch (_) { /* offline: fall through */ }
    const offline = safeNavigationHtml(await cache.match('./offline.html'));
    if (offline) return offline;
  } catch (_) { /* Cache Storage unusable: fall through to the last resort. */ }
  return new Response(LAST_RESORT_HTML, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

// Bundled audio must support seeking while offline, including suffix ranges.
async function cachedResponse(request, cached) {
  const range = request.headers.get('Range');
  if (!range) return cached;
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || (!match[1] && !match[2])) return cached;
  const bytes = await cached.arrayBuffer(), size = bytes.byteLength;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] ? (match[2] ? Math.min(size - 1, Number(match[2])) : size - 1) : size - 1;
  if (start >= size || end < start || !size) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  const headers = new Headers(cached.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(bytes.slice(start, end + 1), { status: 206, headers });
}

async function installedAssetOrNetwork(request) {
  let cache = null, cached = null;
  // Broken Cache Storage must not reject the request: use the network instead.
  try {
    cache = await caches.open(CACHE_VERSION);
    cached = await cache.match(request, { ignoreSearch: true });
  } catch (_) { /* fall back to the network below */ }
  const url = new URL(request.url);
  // An explicit refresh must report a network failure, while the installed
  // bundle remains available to the ordinary offline load path.
  if (url.origin === self.location.origin && url.pathname.includes('/data/') && request.headers.get('X-Force-Refresh') === '1') {
    try { return await fetch(request); }
    catch (_) { return Response.error(); }
  }
  if (cached) return cachedResponse(request, cached);
  return fetch(request);
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  // Optional notices are live content, never part of the offline app cache.
  // A removed file or offline launch must not resurrect an old notice.
  const url = new URL(event.request.url);
  if (url.origin === self.location.origin && url.pathname === new URL('./announcements.json', self.location.href).pathname) {
    event.respondWith(fetch(event.request).catch(() => new Response('[]', { headers: { 'Content-Type': 'application/json' } })));
    return;
  }
  if (url.origin !== scopeUrl.origin) return;
  const navigation = event.request.mode === 'navigate' || event.request.destination === 'document';
  if (navigation && ![scopeUrl.pathname, scopeUrl.pathname + 'index.html', scopeUrl.pathname + 'index'].includes(url.pathname)) {
    event.respondWith(fetch(event.request).catch(() => installedNavigation(event)));
    return;
  }
  event.respondWith(navigation ? installedNavigation(event) : installedAssetOrNetwork(event.request));
});
