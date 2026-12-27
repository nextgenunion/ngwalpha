// Playlists ui.

// ---------------------------------------------------------
// Playlists page: list of playlists (Favorites pinned first)
// ---------------------------------------------------------
function bindPlaylistsPage() {
  document.getElementById('new-playlist-btn').addEventListener('click', () => {
    promptCreatePlaylist((id) => openPlaylist(id));
  });
}

// Builds one playlist row <li> from scratch (icon + title + song count +
// click handler). Used for every row on a plain rebuild, and for rows
// that are newly entering on a diffed (animate: true) render — see
// updatePlaylistRowContent() for the reused-row counterpart.
function buildPlaylistRow(id, pl) {
  const li = document.createElement('li');
  li.dataset.plId = id;
  const row = document.createElement('button');
  row.className = 'playlist-row' + (pl.isFavorites ? ' is-favorites' : '');
  row.innerHTML = `
    <span class="playlist-icon"><svg viewBox="0 0 24 24" data-icon="${pl.isFavorites ? 'heart-filled' : 'nav-playlist'}"></svg></span>
    <span class="playlist-row-text">
      <span class="playlist-row-title">${escapeHtml(playlistDisplayName(pl))}</span>
      <span class="playlist-row-sub">${t('playlistSongCount', playlistSongCount(pl))}</span>
    </span>
  `;
  row.addEventListener('click', () => openPlaylist(id));
  li.appendChild(row);
  initIcons(li);
  return li;
}

// Refreshes an existing row's text in place (name/song-count can change —
// e.g. a rename, or a song added elsewhere) without touching its icon or
// click handler. isFavorites never changes for a given id, so the icon
// never needs to be re-picked here.
function updatePlaylistRowContent(li, pl) {
  const row = li.firstElementChild;
  row.querySelector('.playlist-row-title').textContent = playlistDisplayName(pl);
  row.querySelector('.playlist-row-sub').textContent = t('playlistSongCount', playlistSongCount(pl));
}

// animate: true fades newly-created/newly-removed playlists in/out
// (see the song-row-enter/song-row-exit pair renderSongList's diffed
// render uses for the same purpose) instead of the whole list just
// popping to its new state — pass this from the specific action that
// added or removed a playlist (create/delete), not from routine
// re-renders like a tab visit or a language change, so the animation
// reads as a response to what the person just did rather than firing on
// every page visit.
function renderPlaylistsList(opts = {}) {
  const { animate = false } = opts;
  const listEl = document.getElementById('playlist-list');
  const emptyEl = document.getElementById('playlists-empty-state');
  emptyEl.textContent = t('playlistsEmptyState');

  const ids = state.playlists.order.filter(id => state.playlists.byId[id]);
  // Favorites is always pinned in (see loadPlaylists), so ids.length is
  // never actually 0 — only count the user's own playlists when deciding
  // whether to show the "no playlists yet" text below Favorites.
  const ownCount = ids.filter(id => !state.playlists.byId[id].isFavorites).length;
  const hasFavoritesPinned = ids.length > 0 && state.playlists.byId[ids[0]].isFavorites;
  emptyEl.hidden = ownCount !== 0;
  // When Favorites is the only playlist, the empty-state text sits right
  // below it — use the tighter, divider-attached spacing instead of the
  // large centered gap meant for a page with nothing in it at all.
  emptyEl.classList.toggle('playlists-empty-state--pinned', ownCount === 0 && hasFavoritesPinned);

  if (!animate || prefersReducedMotion()) {
    // Plain rebuild — used for routine re-renders (tab visits, language
    // change, import) where nothing is animating, so there's no reason to
    // pay for the diff below.
    listEl.innerHTML = '';
    ids.forEach((id, index) => {
      // Favorites is always pinned first (see loadPlaylists/createPlaylist),
      // so a divider right after it visually separates it from the user's
      // own playlists below — shown whether or not there are any yet, so it
      // also sits between Favorites and the "no playlists yet" text.
      if (index === 1 && hasFavoritesPinned) {
        const divider = document.createElement('li');
        divider.className = 'playlist-list-divider';
        listEl.appendChild(divider);
      }
      listEl.appendChild(buildPlaylistRow(id, state.playlists.byId[id]));
    });
    // Only Favorites exists — the index===1 divider above never runs
    // (there's no second item to trigger it), so add it here instead,
    // right before the "no playlists yet" text.
    if (ownCount === 0 && hasFavoritesPinned) {
      const divider = document.createElement('li');
      divider.className = 'playlist-list-divider';
      listEl.appendChild(divider);
    }
    return;
  }

  // Diffed render: only the playlist actually being added or removed
  // animates — every other row is reused in place (just its text
  // refreshed) so it never flickers. Same approach as renderSongList's
  // diffed render, keyed by playlist id instead of song id.
  const existingRows = new Map();
  Array.from(listEl.children).forEach(li => {
    if (li.dataset.plId) existingRows.set(li.dataset.plId, li);
  });

  const fragment = document.createDocumentFragment();
  const keptIds = new Set();

  ids.forEach((id, index) => {
    if (index === 1 && hasFavoritesPinned) {
      const divider = document.createElement('li');
      divider.className = 'playlist-list-divider';
      fragment.appendChild(divider);
    }
    keptIds.add(id);
    const pl = state.playlists.byId[id];
    let li = existingRows.get(id);
    if (li) {
      // Already on screen — bring back from a leave-animation if this
      // playlist reappears mid-fade (shouldn't normally happen, but
      // mirrors renderSongList's same safeguard), and refresh its text.
      cancelRowExit(li);
      updatePlaylistRowContent(li, pl);
    } else {
      li = buildPlaylistRow(id, pl);
      animateRowEnter(li);
    }
    fragment.appendChild(li); // detaches reused rows from listEl, leaving only dropped-out ones (and stale dividers) behind
  });

  if (ownCount === 0 && hasFavoritesPinned) {
    const divider = document.createElement('li');
    divider.className = 'playlist-list-divider';
    fragment.appendChild(divider);
  }

  // Whatever's left in listEl now got deleted — fade it out and remove it
  // once its animation finishes, instead of cutting it instantly.
  existingRows.forEach((li, id) => {
    if (keptIds.has(id) || li.dataset.state === 'exiting') return;
    animateRowExit(li);
  });

  // Old dividers are cheap to just drop and recreate fresh above (they
  // carry no content worth preserving), rather than diffing them too.
  Array.from(listEl.children).forEach(li => {
    if (!li.dataset.plId) li.remove();
  });

  // New order goes in ahead of anything still fading out, so the visible
  // list reads top-to-bottom correctly while leaving rows finish
  // underneath.
  listEl.insertBefore(fragment, listEl.firstChild);
}

// ---------------------------------------------------------
// Playlist-view page: songs inside one playlist
// ---------------------------------------------------------
function bindPlaylistView() {
  document.getElementById('playlist-back-btn').addEventListener('click', () => history.back());

  document.getElementById('playlist-menu-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    togglePlaylistMenu();
  });

  document.getElementById('playlist-done-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    setPlaylistEditMode(false);
  });

  document.addEventListener('click', () => closePlaylistMenu());

  // Drag-to-reorder (pointer events cover touch + mouse). Only active
  // while playlistEditMode is on; see renderPlaylistView for handle setup.
  document.addEventListener('pointermove', onPlaylistDragMove);
  document.addEventListener('pointerup', onPlaylistDragEnd);
  document.addEventListener('pointercancel', onPlaylistDragEnd);
}

function togglePlaylistMenu() {
  playlistMenuOpen ? closePlaylistMenu() : openPlaylistMenu();
}

function openPlaylistMenu() {
  const pl = getPlaylist(state.activePlaylistId);
  if (!pl) return;
  closePlaylistMenu();
  const btn = document.getElementById('playlist-menu-btn');
  const wrap = document.createElement('div');
  wrap.className = 'kebab-dropdown';
  wrap.id = 'playlist-kebab-dropdown';
  wrap.innerHTML = `
    <button type="button" id="kebab-add-songs"><svg data-icon="plus" viewBox="0 0 24 24"></svg>${escapeHtml(t('addSongsTitle'))}</button>
    <button type="button" id="kebab-edit"><svg data-icon="${playlistEditMode ? 'check' : 'pencil'}" viewBox="0 0 24 24"></svg>${escapeHtml(playlistEditMode ? t('doneBtn') : t('editBtn'))}</button>
    ${pl.isFavorites ? '' : `
    <button type="button" id="kebab-delete" class="is-danger"><svg data-icon="trash" viewBox="0 0 24 24"></svg>${escapeHtml(t('menuDelete'))}</button>
    `}
  `;
  btn.parentElement.style.position = 'relative';
  btn.parentElement.appendChild(wrap);
  initIcons(wrap);
  playlistMenuOpen = true;

  wrap.querySelector('#kebab-add-songs').addEventListener('click', (e) => {
    e.stopPropagation();
    closePlaylistMenu();
    openAddSongsModal(state.activePlaylistId);
  });
  wrap.querySelector('#kebab-edit').addEventListener('click', (e) => {
    e.stopPropagation();
    closePlaylistMenu();
    setPlaylistEditMode(!playlistEditMode);
  });
  const deleteBtn = wrap.querySelector('#kebab-delete');
  if (deleteBtn) deleteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closePlaylistMenu();
    confirmDeletePlaylist(state.activePlaylistId);
  });
  wrap.addEventListener('click', (e) => e.stopPropagation());
}

function closePlaylistMenu() {
  const wrap = document.getElementById('playlist-kebab-dropdown');
  playlistMenuOpen = false;
  if (!wrap) return;
  if (prefersReducedMotion()) { wrap.remove(); return; }
  // Free the id immediately (rather than waiting for the exit animation to
  // finish) so a fast re-open — which looks up this same id — never
  // collides with the copy that's still fading out underneath it.
  wrap.removeAttribute('id');
  wrap.inert = true;
  wrap.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
  wrap.classList.add('kebab-dropdown-exit');
  wrap.addEventListener('animationend', () => wrap.remove(), { once: true });
}

function setPlaylistEditMode(on) {
  // Already in the requested state — nothing to actually change. Without
  // this, openPlaylist()'s unconditional setPlaylistEditMode(false) (to
  // guarantee every playlist opens fresh, not mid-edit) would replay the
  // Finish-pill/title-swap/row-handle animations on every single ordinary
  // open, not just the ones actually leaving edit mode.
  if (playlistEditMode === on) return;

  // Leaving edit mode commits any pending title edit first, so Done
  // (or backing out) always saves rather than silently discarding it.
  if (playlistEditMode && !on) commitPlaylistTitleEdit();

  playlistEditMode = on;
  const listEl = document.getElementById('playlist-song-list');
  listEl.classList.toggle('is-editing', on);

  // The drag-handle/remove-button (entering) and queue-index (leaving)
  // swap via a plain CSS display toggle above — necessary to keep the
  // row width/alignment stable (see the big comment on .song-row-with-
  // remove in style.css), but on its own that reads as an abrupt pop
  // rather than a transition. Reuse the same fade-in the song list
  // already uses for newly-appeared rows on whichever set just became
  // visible, so entering/exiting edit mode reads as one smooth change
  // instead of a hard cut.
  if (!prefersReducedMotion()) {
    const justShown = on
      ? listEl.querySelectorAll('.drag-handle, .song-row-remove')
      : listEl.querySelectorAll('.queue-index');
    justShown.forEach(el => {
      el.classList.remove('song-row-enter');
      void el.offsetWidth; // restart the animation even if it's mid-run from a fast toggle
      el.classList.add('song-row-enter');
      el.addEventListener('animationend', function onEnd() {
        el.classList.remove('song-row-enter');
        el.removeEventListener('animationend', onEnd);
      }, { once: true });
    });
  }

  const doneBtn = document.getElementById('playlist-done-btn');
  doneBtn.textContent = t('doneBtn');
  showOrHidePillDone(doneBtn, on);

  // If the three-dot menu happens to be open while edit mode changes out
  // from under it (e.g. the person hits the top "Finish" button without
  // closing the still-open kebab menu first), its "Edit"/"Done" row was
  // built from playlistEditMode at open time and is now stale — both its
  // label and icon would keep showing the old state, AND worse, tapping
  // it reads the (already-updated) live playlistEditMode variable, so it
  // would silently do the opposite of what it displays (e.g. show "Done"
  // but actually re-enter edit mode). Refresh it in place so it always
  // matches reality.
  const kebabEditBtn = document.getElementById('kebab-edit');
  if (kebabEditBtn) {
    kebabEditBtn.innerHTML = `<svg data-icon="${on ? 'check' : 'pencil'}" viewBox="0 0 24 24"></svg>${escapeHtml(on ? t('doneBtn') : t('editBtn'))}`;
    initIcons(kebabEditBtn);
  }

  renderPlaylistTitle({ animateSwap: true });
}

// The [hidden] attribute maps straight to display:none, which can't be
// transitioned — so on its own, toggling `.hidden` makes the Finish pill
// just pop in/out instead of appearing/disappearing smoothly. This
// animates the button in on show, and defers actually hiding it on the
// way out until the fade-out animation has finished playing.
function showOrHidePillDone(btn, show) {
  btn.classList.remove('is-entering', 'is-exiting');
  if (prefersReducedMotion()) {
    btn.hidden = !show;
    return;
  }
  if (show) {
    btn.hidden = false;
    void btn.offsetWidth; // restart the animation even if a previous run is still settling
    btn.classList.add('is-entering');
    btn.addEventListener('animationend', function onEnd() {
      btn.classList.remove('is-entering');
      btn.removeEventListener('animationend', onEnd);
    }, { once: true });
  } else {
    btn.classList.add('is-exiting');
    btn.addEventListener('animationend', function onEnd() {
      btn.classList.remove('is-exiting');
      btn.hidden = true;
      btn.removeEventListener('animationend', onEnd);
    }, { once: true });
  }
}

// Renders pv-title as either a static heading (normal browsing) or an
// inline text input (edit mode) — the "rename" affordance IS the title
// itself while editing, rather than a separate menu item + popup.
// animateSwap: true fades the swap between the two (including the
// input's edit-mode underline appearing/disappearing) instead of it
// popping instantly — pass this only from the actual edit-mode toggle
// (setPlaylistEditMode), not from routine re-renders (adding a song,
// reopening the playlist, a language change) where the mode itself
// isn't changing and nothing should animate.
function renderPlaylistTitle(opts = {}) {
  const { animateSwap = false } = opts;
  const pl = getPlaylist(state.activePlaylistId);
  if (!pl) return;
  const titleEl = document.getElementById('pv-title');

  if (playlistEditMode && !pl.isFavorites) {
    titleEl.innerHTML = '';
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'pv-title-input';
    input.className = 'pv-title-input';
    input.maxLength = 60;
    input.autocomplete = 'off';
    input.value = pl.name;
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    });
    input.addEventListener('blur', () => commitPlaylistTitleEdit());
    titleEl.appendChild(input);
  } else {
    titleEl.textContent = playlistDisplayName(pl);
  }

  if (animateSwap && !prefersReducedMotion()) {
    titleEl.classList.remove('pv-title-swap');
    void titleEl.offsetWidth;
    titleEl.classList.add('pv-title-swap');
    titleEl.addEventListener('animationend', function onEnd() {
      titleEl.classList.remove('pv-title-swap');
      titleEl.removeEventListener('animationend', onEnd);
    }, { once: true });
  }
}

function commitPlaylistTitleEdit() {
  const pl = getPlaylist(state.activePlaylistId);
  const input = document.getElementById('pv-title-input');
  if (!pl || !input || pl.isFavorites) return;
  const name = input.value.trim();
  if (name && name !== pl.name) {
    renamePlaylist(pl.id, name);
    if (state.currentPage === 'playlists') renderPlaylistsList();
  }
}

function openPlaylist(id, opts = {}) {
  const { pushHistory = true } = opts;
  const pl = getPlaylist(id);
  if (!pl) return;
  state.activePlaylistId = id;
  setPlaylistEditMode(false); // always open a playlist fresh, not mid-edit
  renderPlaylistView();
  showPage('playlist-view', { resetScroll: true });
  if (pushHistory) {
    pushNavState({ page: 'playlist-view', playlistId: id });
  }

  // Startup only loads the selected song database. A playlist can still
  // contain references to databases used on an earlier session, so hydrate
  // those sources only when this playlist actually needs them. This keeps
  // startup lean without making cross-database Favorites/playlists lose
  // rows after a reload.
  hydratePlaylistSources(pl).then(() => {
    if (state.activePlaylistId === id && state.currentPage === 'playlist-view') renderPlaylistView();
  });
}

async function hydratePlaylistSources(pl) {
  const missingSourceKeys = Array.from(new Set(pl.songs.map(ref => ref.sourceKey)
    .filter(key => DB_SOURCES[key] && state.sources[key]
      && (!state.sources[key].loaded || state.sources[key].loadFailed))));
  await Promise.allSettled(missingSourceKeys.map(key => loadSongDataFor(key)));
}

function resolvePlaylistSongs(pl) {
  return pl.songs.map(ref => ({ ref, song: findSongByRef(ref.sourceKey, ref.songId) }));
}

// animate: true fades newly-added songs in (see the song-row-enter/exit
// pair renderSongList's and renderPlaylistsList's diffed renders use for
// the same purpose) instead of the new row just popping straight into
// place. Pass this from the specific action that added a song (the Add
// Songs modal), not from routine re-renders (opening the playlist, a
// drag reorder finishing, a language change) where nothing new actually
// entered the list.
function renderPlaylistView(opts = {}) {
  const { animate = false } = opts;
  const pl = getPlaylist(state.activePlaylistId);
  const listEl = document.getElementById('playlist-song-list');
  const emptyEl = document.getElementById('playlist-view-empty-state');
  if (!pl) return;

  document.getElementById('pv-count').textContent = t('playlistSongCount', playlistSongCount(pl));
  emptyEl.textContent = pl.isFavorites ? t('playlistViewEmptyStateFavorites') : t('playlistViewEmptyState');
  emptyEl.classList.toggle('empty-state--favorites', pl.isFavorites);

  // Snapshot which songs were already on screen before the rebuild below,
  // so a song that's actually new to the list can be told apart from one
  // that was already there (which should just re-settle with no fade).
  const prevKeys = animate
    ? new Set(Array.from(listEl.children)
        .filter(li => li.dataset && li.dataset.sourceKey)
        .map(li => `${li.dataset.sourceKey}:${li.dataset.songId}`))
    : null;

  listEl.innerHTML = '';
  const resolved = resolvePlaylistSongs(pl);
  // Every stored reference retains its original queue position, even if a
  // song is being loaded or a personal song needs restoring from backup.
  emptyEl.hidden = pl.songs.length !== 0;

  resolved.forEach(({ ref, song }, index) => {
    const li = document.createElement('li');
    li.className = 'song-row-with-remove';
    li.dataset.sourceKey = ref.sourceKey;
    li.dataset.songId = ref.songId;

    const queueIndex = document.createElement('span');
    queueIndex.className = 'queue-index';
    queueIndex.textContent = String(index + 1);
    queueIndex.setAttribute('aria-hidden', 'true');
    li.appendChild(queueIndex);

    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'drag-handle';
    handle.setAttribute('aria-label', t('reorderHandle') + ' — ' + t('playlistReorderKeyboard'));
    handle.innerHTML = '<svg data-icon="menu-kebab" viewBox="0 0 24 24" style="transform:rotate(90deg)"></svg>';
    handle.addEventListener('pointerdown', (e) => onPlaylistDragStart(e, li));
    handle.addEventListener('keydown', e => {
      if (!playlistEditMode || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const index = Array.from(listEl.children).indexOf(li);
      const next = index + (e.key === 'ArrowUp' ? -1 : 1);
      if (next < 0 || next >= listEl.children.length) return;
      listEl.insertBefore(li, e.key === 'ArrowUp' ? listEl.children[next] : listEl.children[next + 1] || null);
      commitPlaylistOrderFromDom();
      Array.from(listEl.children).forEach((item, i) => { item.querySelector('.queue-index').textContent = String(i + 1); });
      handle.focus();
      showToast(t('playlistMoved', next + 1));
    });

    const row = document.createElement('button');
    row.className = 'song-row';
    // Some sources' songs have no number (see DB_SOURCES' hasNumbers) —
    // drop the badge entirely for those rather than show "undefined".
    const hasNumbers = song && sourceHasSongNumbers(ref.sourceKey);
    const subtitle = song ? getSongListSubtitle(song) : (state.sources[ref.sourceKey]?.loaded === false
      ? t('playlistSongLoading') : t('playlistSongUnavailableHelp'));
    row.disabled = !song;
    row.innerHTML = `
      ${hasNumbers ? `<span class="song-badge">${escapeHtml(String(song.number))}</span>` : ''}
      <span class="song-row-text">
        <span class="song-row-title">${escapeHtml(song ? song.title : t('playlistSongUnavailable'))}</span>
        ${subtitle ? `<span class="song-row-sub">${escapeHtml(subtitle)}</span>` : ''}
      </span>
    `;
    row.addEventListener('click', () => { if (song && !playlistEditMode) openSong(song, { sourceKey: ref.sourceKey, playlistId: pl.id }); });

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'song-row-remove';
    removeBtn.setAttribute('aria-label', t('removeFromPlaylist'));
    removeBtn.innerHTML = '<svg data-icon="close" viewBox="0 0 24 24"></svg>';
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      // Optimistically remove from the UI right away, but hold off on
      // persisting it — a mistaken tap here (no confirm dialog, on
      // purpose, since this happens often) is only one "Undo" tap away
      // from being fixed for the next few seconds.
      const originalIndex = pl.songs.findIndex(r => r.sourceKey === ref.sourceKey && r.songId === ref.songId);
      pl.songs = pl.songs.filter(r => !(r.sourceKey === ref.sourceKey && r.songId === ref.songId));
      persistPlaylists();
      renderPlaylistView();
      if (pl.isFavorites && state.activeSong && state.activeSong.id === ref.songId) updateFavoriteButtonUI();

      showToast(t('toastSongRemoved'), {
        label: t('undoBtn'),
        onAction: () => {
          // Put it back where it was, not just at the end.
          const idx = Math.min(originalIndex, pl.songs.length);
          if (isSongInPlaylist(pl.id, ref.sourceKey, ref.songId)) return;
          pl.songs.splice(idx, 0, ref);
          persistPlaylists();
          renderPlaylistView();
          if (pl.isFavorites && state.activeSong && state.activeSong.id === ref.songId) updateFavoriteButtonUI();
        },
      }, 4000);
    });

    li.appendChild(handle);
    li.appendChild(row);
    li.appendChild(removeBtn);

    if (animate && !prefersReducedMotion() && !prevKeys.has(`${ref.sourceKey}:${ref.songId}`)) {
      animateRowEnter(li);
    }

    listEl.appendChild(li);
    initIcons(li);
  });

  // Re-apply edit-mode class/label (keeps Edit/Done in sync with language
  // changes) without re-running the commit-on-exit logic in
  // setPlaylistEditMode, since we're not actually toggling anything here.
  document.getElementById('playlist-song-list').classList.toggle('is-editing', playlistEditMode);
  const doneBtn = document.getElementById('playlist-done-btn');
  doneBtn.hidden = !playlistEditMode;
  doneBtn.textContent = t('doneBtn');
  renderPlaylistTitle();
}

function onPlaylistDragStart(e, li) {
  if (!playlistEditMode) return;
  dragLi = li;
  dragStartY = e.clientY;
  li.classList.add('is-dragging');
  // Lift off the list with a small spring pop (same overshoot curve as
  // every other press interaction) rather than the row just starting to
  // track the finger flat — this is what sells "picking it up" before
  // the drag itself takes over.
  li.style.transition = 'transform .18s var(--press-ease)';
  li.style.transform = 'scale(1.035)';
  try { e.target.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  e.preventDefault();
}

// FLIP-animates every sibling row that just shifted position (because the
// dragged row was inserted before/after it) from where it visually was to
// where it now sits, on the same overshoot spring used for a picked-up
// item settling into place — instead of the reorder just cutting straight
// to the new layout, which is what made this feel like rows snapping
// rather than sliding out of the way. beforeRects is a Map<element,
// DOMRect> captured immediately before the DOM reorder that triggered
// this call; dragLi is excluded since its own motion is driven directly
// by the pointer, not this spring.
// A row may still be part-way through an earlier slide when the next
// reorder happens (a fast drag). Its slide is cleared first so its natural
// position can be measured, then the new slide starts from where the row
// visually was; otherwise it would jump.
function flipReorderedSiblings(listEl, dragLi, beforeRects) {
  Array.from(listEl.children).forEach(child => {
    if (child === dragLi) return;
    const before = beforeRects.get(child);
    if (!before) return;
    if (child._reorderCleanup) {
      child.removeEventListener('transitionend', child._reorderCleanup);
      child._reorderCleanup = null;
    }
    child.style.transition = 'none';
    child.style.transform = '';
    const after = child.getBoundingClientRect(); // natural position, no slide applied
    const deltaY = before.top - after.top;
    if (Math.abs(deltaY) < 1) { child.style.transition = ''; return; } // didn't actually move — nothing to animate
    child.style.transform = `translateY(${deltaY}px)`;
    void child.offsetWidth; // force the browser to register the start position before animating away from it
    child.style.transition = 'transform .38s var(--press-ease)';
    requestAnimationFrame(() => { child.style.transform = ''; });
    const cleanup = (ev) => {
      if (ev && ev.propertyName && ev.propertyName !== 'transform') return;
      child.style.transition = '';
      child.removeEventListener('transitionend', cleanup);
      child._reorderCleanup = null;
    };
    child._reorderCleanup = cleanup;
    child.addEventListener('transitionend', cleanup);
  });
}

// Moves the dragged row to a new place in the list without it moving on
// screen: its slot changes, so the translate that follows the finger is
// recomputed from where the row visually is. (It used to be reset to 0,
// which made the row jump by up to half a row at every reorder.)
function moveDraggedRow(listEl, referenceNode, pointerY) {
  const rect = dragLi.getBoundingClientRect();
  const visualCenter = rect.top + rect.height / 2; // scale grows around the centre, so the centre is stable
  const beforeRects = new Map();
  Array.from(listEl.children).forEach(c => { if (c !== dragLi) beforeRects.set(c, c.getBoundingClientRect()); });
  listEl.insertBefore(dragLi, referenceNode);
  dragLi.style.transition = 'none';
  dragLi.style.transform = 'none';
  const natural = dragLi.getBoundingClientRect(); // its new slot, no offset applied
  const dy = visualCenter - (natural.top + natural.height / 2);
  dragLi.style.transform = `translateY(${dy}px) scale(1.035)`;
  dragStartY = pointerY - dy; // later moves keep tracking the finger from here
  flipReorderedSiblings(listEl, dragLi, beforeRects);
}

function onPlaylistDragMove(e) {
  if (!dragLi) return;
  const dy = e.clientY - dragStartY;
  dragLi.style.transition = 'none'; // direct 1:1 finger tracking — no lag while actually dragging
  dragLi.style.transform = `translateY(${dy}px) scale(1.035)`;

  const listEl = document.getElementById('playlist-song-list');
  const dragRect = dragLi.getBoundingClientRect();
  const dragCenter = dragRect.top + dragRect.height / 2;

  for (const sib of Array.from(listEl.children)) {
    if (sib === dragLi) continue;
    const sRect = sib.getBoundingClientRect();
    const sCenter = sRect.top + sRect.height / 2;
    const dragIsBeforeSib = !!(dragLi.compareDocumentPosition(sib) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (dragIsBeforeSib && dragCenter > sCenter) {
      moveDraggedRow(listEl, sib.nextSibling, e.clientY);
      break;
    }
    if (!dragIsBeforeSib && dragCenter < sCenter) {
      moveDraggedRow(listEl, sib, e.clientY);
      break;
    }
  }
}

function onPlaylistDragEnd() {
  if (!dragLi) return;
  const li = dragLi;
  dragLi = null;
  // Drop with the same overshoot spring the pickup used, instead of
  // snapping straight to rest — the lift scale eases back to 1 at the
  // same time as any residual translateY resolves to 0.
  li.style.transition = 'transform .32s var(--press-ease)';
  li.style.transform = 'translateY(0) scale(1)';
  const cleanup = (ev) => {
    if (ev && ev.propertyName !== 'transform') return;
    li.style.transition = '';
    li.style.transform = '';
    li.removeEventListener('transitionend', cleanup);
    li._dropCleanup = null;
  };
  if (li._dropCleanup) li.removeEventListener('transitionend', li._dropCleanup);
  li._dropCleanup = cleanup;
  li.addEventListener('transitionend', cleanup);
  li.classList.remove('is-dragging');
  commitPlaylistOrderFromDom();
  // Refresh the small queue-position numbers in place. Rebuilding the whole
  // list here (as this used to) threw away the row that was playing its drop
  // animation, so it flickered instead of settling.
  Array.from(document.getElementById('playlist-song-list').children).forEach((row, i) => {
    const queueIndex = row.querySelector('.queue-index');
    if (queueIndex) queueIndex.textContent = String(i + 1);
  });
}

function commitPlaylistOrderFromDom() {
  const pl = getPlaylist(state.activePlaylistId);
  if (!pl) return;
  const listEl = document.getElementById('playlist-song-list');
  const newOrder = Array.from(listEl.children).map(li => ({
    sourceKey: li.dataset.sourceKey,
    songId: li.dataset.songId,
  }));
  // songId in the dataset is always a string; match loosely so numeric ids still line up.
  const visible = new Set(newOrder.map(ref => songRefKey(ref.sourceKey, ref.songId)));
  let offset = 0;
  pl.songs = pl.songs.map(ref => visible.has(songRefKey(ref.sourceKey, ref.songId))
    ? newOrder[offset++] : ref);
  persistPlaylists();
}

function promptCreatePlaylist(onCreated) {
  const form = playlistNameForm('', (name) => {
    const id = createPlaylist(name);
    closeModal();
    showToast(t('toastPlaylistCreated'));
    if (state.currentPage === 'playlists') renderPlaylistsList({ animate: true });
    if (onCreated) onCreated(id);
  });
  openModal(t('newPlaylistTitle'), form);
}

function confirmDeletePlaylist(id) {
  const pl = getPlaylist(id);
  if (!pl) return;
  const wrap = document.createElement('div');
  const p = document.createElement('p');
  p.className = 'modal-hint';
  p.style.marginTop = '0';
  p.textContent = t('deletePlaylistConfirm', playlistDisplayName(pl));
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  actions.innerHTML = `
    <button type="button" class="btn-secondary" id="delete-cancel"></button>
    <button type="button" class="btn-primary btn-danger" id="delete-confirm"></button>
  `;
  wrap.appendChild(p);
  wrap.appendChild(actions);
  actions.querySelector('#delete-cancel').textContent = t('cancelBtn');
  actions.querySelector('#delete-confirm').textContent = t('deleteBtn');

  actions.querySelector('#delete-cancel').addEventListener('click', closeModal);
  actions.querySelector('#delete-confirm').addEventListener('click', () => {
    deletePlaylist(id);
    closeModal();
    showToast(t('toastPlaylistDeleted'));
    if (state.activePlaylistId === id) {
      state.activePlaylistId = null;
      history.back();
    }
    if (state.currentPage === 'playlists') renderPlaylistsList({ animate: true });
  });

  openModal(t('deletePlaylistTitle'), wrap);
}

// ---------------------------------------------------------
// "Add to playlist" modal — opened from inside a song. Lists every
// playlist (Favorites first) as a toggleable checklist, plus a row to
// create a brand-new playlist and add the song to it in one step.
// ---------------------------------------------------------
function openAddToPlaylistModal(sourceKey, songId) {
  const wrap = document.createElement('div');
  const list = document.createElement('ul');
  list.className = 'checklist';
  wrap.appendChild(list);

  const renderItems = () => {
    list.innerHTML = '';
    // Favorites is deliberately excluded here: it already has its own
    // dedicated heart button right on this same song page (see
    // #sv-favorite-btn), so offering a second way to do the same thing
    // from inside this "add to a playlist" picker is redundant — and
    // worse, easy to mix up with an actual playlist since it renders in
    // the same list. This modal is only ever opened from that song-page
    // "+" button (see openAddToPlaylistModal's call sites), so filtering
    // it out here doesn't affect Favorites anywhere else in the app.
    state.playlists.order.filter(id => state.playlists.byId[id] && !state.playlists.byId[id].isFavorites).forEach(id => {
      const pl = state.playlists.byId[id];
      const inIt = isSongInPlaylist(id, sourceKey, songId);
      const li = document.createElement('li');
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'checklist-item' + (pl.isFavorites ? ' is-favorites' : '');
      item.setAttribute('aria-pressed', String(inIt));
      item.innerHTML = `
        <span class="checklist-item-icon"><svg data-icon="${pl.isFavorites ? 'heart-filled' : 'nav-playlist'}" viewBox="0 0 24 24"></svg></span>
        <span style="flex:1">${escapeHtml(playlistDisplayName(pl))}</span>
        <span class="checklist-check"><svg data-icon="check" viewBox="0 0 24 24"></svg></span>
      `;
      item.addEventListener('click', () => {
        toggleSongInPlaylist(id, sourceKey, songId);
        if (id === 'favorites') updateFavoriteButtonUI();
        renderItems();
      });
      li.appendChild(item);
      list.appendChild(li);
    });
    initIcons(list);
  };
  renderItems();

  const newRow = document.createElement('button');
  newRow.type = 'button';
  newRow.className = 'modal-new-playlist-row';
  newRow.innerHTML = `<svg data-icon="plus" viewBox="0 0 24 24"></svg><span>${escapeHtml(t('newPlaylistTitle'))}</span>`;
  newRow.addEventListener('click', () => {
    promptCreatePlaylist((id) => {
      addSongToPlaylist(id, sourceKey, songId);
      openAddToPlaylistModal(sourceKey, songId); // reopen this modal with the new playlist checked
    });
  });
  wrap.appendChild(newRow);

  openModal(t('addToPlaylistTitle'), wrap);
}

function openAddSongsModal(playlistId) {
  const wrap = document.createElement('div');
  const searchWrap = document.createElement('div');
  searchWrap.className = 'search-bar modal-search';
  searchWrap.innerHTML = `
    <svg class="search-icon" data-icon="search" viewBox="0 0 24 24" aria-hidden="true"></svg>
    <input type="search" id="add-songs-search" class="search-field" inputmode="search" autocomplete="off">
  `;
  // listWrap clips and height-animates around the list (see
  // animateWrapHeightTo) — the list itself is left free to just hold rows,
  // same as every other checklist/song list in the app.
  const listWrap = document.createElement('div');
  listWrap.className = 'add-songs-list-wrap';
  const list = document.createElement('ul');
  list.className = 'checklist';
  listWrap.appendChild(list);
  wrap.appendChild(searchWrap);
  wrap.appendChild(listWrap);

  const input = searchWrap.querySelector('#add-songs-search');
  input.placeholder = t('searchPlaceholder');

  const check = document.createElement('template');
  check.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>';
  const buildChecklistItem = (song, sourceKey, hasNumbers) => {
    const li = document.createElement('li');
    li.dataset.songKey = `${sourceKey}:${song.id}`;
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'checklist-item';
    item.setAttribute('aria-pressed', String(isSongInPlaylist(playlistId, songSourceKey(song, sourceKey), song.id)));
    const subtitle = getSongListSubtitle(song);
    item.innerHTML = `
      ${hasNumbers ? `<span class="checklist-badge">${escapeHtml(String(song.number))}</span>` : ''}
      <span style="flex:1">
        ${escapeHtml(song.title)}
        ${subtitle ? `<div class="checklist-item-sub">${escapeHtml(subtitle)}</div>` : ''}
      </span>
      <span class="checklist-check"></span>
    `;
    item.querySelector('.checklist-check').append(check.content.cloneNode(true));
    item.addEventListener('click', () => {
      const nowIn = toggleSongInPlaylist(playlistId, sourceKey, song.id);
      item.setAttribute('aria-pressed', String(nowIn));
      if (state.activeSong && state.activeSong.id === song.id) updateFavoriteButtonUI();
      renderPlaylistView({ animate: true });
      document.getElementById('pv-count').textContent = t('playlistSongCount', playlistSongCount(getPlaylist(playlistId)));
    });
    li.appendChild(item);
    return li;
  };

  function renderItems() {
    list.songWindow?.close();
    const songs = filterAndSortSongs(getSongbookSource().songs, input.value, SONGBOOK_SOURCE);
    const numbered = sourceHasSongNumbers(SONGBOOK_SOURCE);
    const row = song => buildChecklistItem(song, songSourceKey(song, SONGBOOK_SOURCE),
      songHasVisibleNumber(song, SONGBOOK_SOURCE, numbered));
    if (songs.length > 120) mountSongWindow(list, document.getElementById('modal-body'), songs, row);
    else list.replaceChildren(...songs.map(row));
  }
  input.addEventListener('input', coalesceToNextFrame(renderItems));
  openModal(t('addSongsTitle'), wrap);
  renderItems();
  focusModalInput(input);
}
