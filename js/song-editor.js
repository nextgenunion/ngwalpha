// Song editor.

// ---------------------------------------------------------
// Song editor (v3): shared by both "New song" and "Edit song" (see
// state.editorSongId). Parses the same [Am]-before-syllable notation
// official songs use straight out of a plain textarea — no separate
// chord-entry UI — and previews it live through the real renderLyrics()
// engine, so what's shown while editing is exactly how the song will
// look once saved (see renderLyrics()'s containerId/song/transpose
// params, added specifically so this could reuse it as-is).
// ---------------------------------------------------------
function bindSongEditor() {
  window.addEventListener('beforeunload', e => {
    if (state.currentPage !== 'song-editor' || !editorHasChanges()) return;
    e.preventDefault();
    e.returnValue = '';
  });
  document.getElementById('editor-back-btn').addEventListener('click', () => history.back());
  document.getElementById('editor-save-btn').addEventListener('click', saveSongFromEditor);
  document.getElementById('editor-format-help-btn').addEventListener('click', openEditorFormattingHelp);
  // coalesceToNextFrame (same pattern as the search box in bindSongsPage
  // and the picker filter in openAddSongsModal) batches this to once per
  // animation frame instead of running on every single keystroke.
  // renderEditorPreview -> renderLyrics is not cheap: it re-tokenizes every
  // lyric line with regex, walks chord/word runs, and rebuilds a handful
  // of DOM nodes per word from scratch. Left un-batched (as this was), a
  // longer song made typing in the lyrics box visibly laggy — each
  // keystroke paid that full rebuild synchronously, even for someone who
  // just typed several characters in a fast burst.
  document.getElementById('editor-lyrics').addEventListener('input', coalesceToNextFrame(renderEditorPreview));
  document.getElementById('editor-delete-btn').addEventListener('click', () => {
    const song = findSongByRef('user', state.editorSongId);
    if (song) confirmDeleteUserSong(song, { fromEditor: true });
  });
}

// song: null opens a blank "New song" form; an existing user-song object
// opens it pre-filled for editing. Always navigates via showPage (pushing
// history), same as openSong/openPlaylist, so the hardware/gesture back
// button leaves the editor the same way it leaves anywhere else in the app.
function openSongEditor(song, opts = {}) {
  const { pushHistory = true } = opts;
  state.editorSongId = song ? song.id : null;

  document.getElementById('editor-page-title').textContent =
    song ? t('editSongTitle') : t('newSongTitle');
  document.getElementById('editor-title').value = song ? song.title || '' : '';
  document.getElementById('editor-artist').value = song ? song.artist || '' : '';
  document.getElementById('editor-key').value = song ? song.key || '' : '';
  // Prefer the new `links` field; fall back to a legacy `audio` entry so a
  // song saved before this field became a plain link (rather than an
  // embedded audio player) still shows its URL back in the editor.
  document.getElementById('editor-link').value =
    firstEditorLink(song);
  document.getElementById('editor-lyrics').value = song ? (song.lyrics || []).join('\n') : '';

  // Labels: a local draft, like every other field here — see this field's
  // markup comment in index.html and saveSongFromEditor() below for where
  // it actually gets committed. Existing user songs start from whatever's
  // currently stored (official-vs-user is a non-issue here: the editor is
  // only ever used for User Songs, so sourceKey is always 'user').
  state.editorLabelsDraft = song ? effectiveLabels('user', song.id, song) : [];
  const labelsContainer = document.getElementById('editor-labels-editor');
  labelsContainer.innerHTML = '';
  labelsContainer.appendChild(buildLabelEditor({
    getLabels: () => state.editorLabelsDraft,
    addLabel: (label) => {
      const value = label.trim();
      if (value && !state.editorLabelsDraft.some(l => l.toLowerCase() === value.toLowerCase())) {
        state.editorLabelsDraft = [...state.editorLabelsDraft, value];
      }
    },
    removeLabel: (label) => {
      state.editorLabelsDraft = state.editorLabelsDraft.filter(l => l !== label);
    },
    suggestionSourceKey: 'user',
  }));

  document.getElementById('editor-delete-btn').hidden = !song;
  document.getElementById('editor-delete-btn').textContent = t('deleteSongBtn');

  renderEditorPreview();
  editorBaseline = editorSnapshot();
  showPage('song-editor', { resetScroll: true });
  if (pushHistory) {
    pushNavState({ page: 'song-editor', editorSongId: state.editorSongId });
  }
}

// Renders the textarea's CURRENT (unsaved) content through the same
// renderLyrics() engine a real song view uses, into #editor-preview
// instead of #lyrics-container — see renderLyrics()'s containerId param.
// Runs on every keystroke (see bindSongEditor's input listener), so chord
// placement is visibly correct before the person ever taps Save.
function renderEditorPreview() {
  const raw = document.getElementById('editor-lyrics').value;
  const lyrics = raw.split('\n');
  const hasContent = raw.trim() !== '';
  const previewEl = document.getElementById('editor-preview');

  if (!hasContent) {
    previewEl.innerHTML = `<p class="editor-preview-empty">${escapeHtml(t('editorPreviewEmpty'))}</p>`;
    return;
  }

  renderLyrics({
    containerId: 'editor-preview',
    song: { lyrics },
    transpose: 0, // preview always shows the song's own written key — transposing is a song-view-only control
  });
}

function openEditorFormattingHelp() {
  const wrap = document.createElement('div');
  wrap.className = 'editor-format-help';

  const intro = document.createElement('p');
  intro.className = 'editor-format-help-intro';
  intro.textContent = t('editorFormatHelpIntro');
  wrap.appendChild(intro);

  const rules = document.createElement('div');
  rules.className = 'editor-format-rules';
  [
    ['editorFormatHelpChordTitle', 'editorFormatHelpChordBody'],
    ['editorFormatHelpSectionsTitle', 'editorFormatHelpSectionsBody'],
    ['editorFormatHelpLabelTitle', 'editorFormatHelpLabelBody'],
  ].forEach(([titleKey, bodyKey], index) => {
    const row = document.createElement('div');
    row.className = 'editor-format-rule';

    const step = document.createElement('span');
    step.className = 'editor-format-step';
    step.textContent = String(index + 1);

    const copy = document.createElement('div');
    copy.className = 'editor-format-rule-copy';
    const title = document.createElement('strong');
    title.textContent = t(titleKey);
    const body = document.createElement('p');
    body.textContent = t(bodyKey);
    copy.append(title, body);

    row.append(step, copy);
    rules.appendChild(row);
  });
  wrap.appendChild(rules);

  const source = t('editorFormatHelpExampleSource');
  const example = document.createElement('div');
  example.className = 'editor-format-example';

  const typeLabel = document.createElement('span');
  typeLabel.className = 'editor-format-example-label';
  typeLabel.textContent = t('editorFormatHelpTypeLabel');
  const sourceBox = document.createElement('pre');
  sourceBox.className = 'editor-format-source';
  sourceBox.textContent = source;

  const previewLabel = document.createElement('span');
  previewLabel.className = 'editor-format-example-label editor-format-preview-label';
  previewLabel.textContent = t('editorFormatHelpPreviewLabel');
  const preview = document.createElement('div');
  preview.id = 'editor-format-help-preview';
  preview.className = 'lyrics-container editor-format-preview';

  example.append(typeLabel, sourceBox, previewLabel, preview);
  wrap.appendChild(example);

  openModal(t('editorFormatHelpTitle'), wrap);
  renderLyrics({
    containerId: 'editor-format-help-preview',
    song: { lyrics: source.split('\n') },
    transpose: 0,
  });
}

function firstEditorLink(song) {
  const first = song?.links?.[0] ?? song?.audio?.[0];
  return typeof first === 'string' ? first : first?.url || '';
}

function saveSongFromEditor() {
  const saveButton = document.getElementById('editor-save-btn');
  if (saveButton.disabled) return;
  const title = document.getElementById('editor-title').value.trim();
  if (!title) {
    showToast(t('toastSongTitleRequired'));
    document.getElementById('editor-title').focus();
    return;
  }

  const artist = document.getElementById('editor-artist').value.trim();
  const key = document.getElementById('editor-key').value.trim();
  const linkUrl = document.getElementById('editor-link').value.trim();
  const lyrics = document.getElementById('editor-lyrics').value.split('\n');

  const existing = state.editorSongId ? findSongByRef('user', state.editorSongId) : null;
  const song = {
    ...existing,
    id: existing ? existing.id : genUserSongId(),
    title,
    artist: artist || undefined,
    key: key || undefined,
    lyrics,
    // A plain, clickable link (YouTube, a streaming page, anything) — not
    // an embedded audio player, since the URL isn't guaranteed to be a
    // playable audio file. Rendered via the same sv-link-btn list as the
    // official songbook's own links (see renderSongView()).
    links: existing && firstEditorLink(existing) === linkUrl ? existing.links || [] : [
      ...(linkUrl ? [{ url: linkUrl, label: t('songLinkLabel') }] : []),
      ...(existing?.links || []).slice(1),
    ],
    // labels/sheetMusic are wired into the data model now (matching how
    // official songs already carry these fields — see README's "Song data
    // structure") so v3.5's label UI can start writing here without any
    // schema change to songs saved today.
    labels: existing ? existing.labels || [] : [],
    sheetMusic: existing ? existing.sheetMusic || [] : [],
    // The editor does not expose alternate titles. Keep imported aliases
    // when a person edits the visible title, lyrics, or chords.
    ...(existing && existing.alternateTitles ? { alternateTitles: existing.alternateTitles } : {}),
  };

  const labels = [...state.editorLabelsDraft];
  saveButton.disabled = true;
  saveUserSong(song).then(() => {
    editorBaseline = null;
    // Commit the label draft now that the song itself is confirmed saved
    // — see openSongEditor()'s comment on why labels are held as a local
    // draft rather than writing straight through like the song-view
    // modal does. song.id is stable across create/update (genUserSongId()
    // only runs above when there's no existing song), so this is correct
    // for both cases.
    setPersonalLabels('user', song.id, labels);
    showToast(existing ? t('toastSongUpdated') : t('toastSongCreated'));
    if (state.currentPage === 'user-songs') renderUserSongList({ animate: true });
    // Whatever page this editor was opened from (the User Songs list, or
    // song-view via the kebab menu) is one history entry back — its
    // popstate handler re-resolves the song by id from
    // state.sources.user.songs (see initHistoryNav's song-view branch),
    // which saveUserSong() above already updated in place, so backing out
    // shows the edit immediately with no separate refresh call needed here.
    if (state.currentPage === 'song-editor') history.back();
  }).catch(err => {
    console.error('Songbook: failed to save user song —', err);
    showToast(t('toastSongSaveFailed'));
  }).finally(() => { saveButton.disabled = false; });
}

// The app's own "discard unsaved changes?" dialog, replacing window.confirm():
// a native confirm looks like a browser alert on the website, and wrapped web
// views often show it wrongly or not at all. Same modal pattern as
// confirmDeleteUserSong(). Closing it any other way (backdrop, Escape) keeps
// the person in the editor. Discarding clears the editor baseline and then
// runs onDiscard() to repeat the navigation that was interrupted.
function confirmDiscardEditorChanges(onDiscard) {
  const wrap = document.createElement('div');
  const p = document.createElement('p');
  p.className = 'modal-hint';
  p.style.marginTop = '0';
  p.textContent = t('discardEditorChanges');
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  actions.innerHTML = `
    <button type="button" class="btn-secondary" id="discard-editor-cancel"></button>
    <button type="button" class="btn-primary btn-danger" id="discard-editor-confirm"></button>
  `;
  wrap.appendChild(p);
  wrap.appendChild(actions);
  actions.querySelector('#discard-editor-cancel').textContent = t('cancelBtn');
  actions.querySelector('#discard-editor-confirm').textContent = t('discardBtn');
  actions.querySelector('#discard-editor-cancel').addEventListener('click', closeModal);
  actions.querySelector('#discard-editor-confirm').addEventListener('click', () => {
    closeModal();
    editorBaseline = null;
    onDiscard();
  });
  openModal(t('discardBtn'), wrap);
}

function editorSnapshot() {
  return JSON.stringify({
    fields: ['title', 'artist', 'key', 'lyrics', 'link'].map(name => document.getElementById('editor-' + name).value),
    labels: [...state.editorLabelsDraft].sort(),
  });
}

function editorHasChanges() {
  return editorBaseline !== null && editorSnapshot() !== editorBaseline;
}
