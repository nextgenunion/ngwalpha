/* Playlist drag-to-reorder: the dragged row must stay under the finger when the order changes,
   rows that slide out of the way must not jump, and dropping must not rebuild the list. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ui = fs.readFileSync(path.resolve(__dirname, '../js/playlists-ui.js'), 'utf8');
const a = ui.indexOf('function onPlaylistDragStart(');
const b = ui.indexOf('function promptCreatePlaylist(');
assert.ok(a > 0 && b > a, 'drag code found');
const code = ui.slice(a, b);

const ROW = 60;
const ty = (t) => { const m = /translateY\((-?[\d.]+)px\)/.exec(t || ''); return m ? parseFloat(m[1]) : 0; };

function makeEnv(count) {
  const list = {
    children: [],
    insertBefore(node, ref) {
      const from = this.children.indexOf(node);
      if (from >= 0) this.children.splice(from, 1);
      const at = ref ? this.children.indexOf(ref) : this.children.length;
      this.children.splice(at, 0, node);
    },
  };
  const rafQueue = [];
  const classes = () => ({ add() {}, remove() {}, toggle() {}, contains: () => false });
  for (let i = 0; i < count; i++) {
    const li = {
      id: i, style: {}, dataset: { sourceKey: 's', songId: String(i) }, classList: classes(), parent: list,
      getBoundingClientRect() { const idx = list.children.indexOf(this); return { top: idx * ROW + ty(this.style.transform), height: ROW }; },
      get offsetWidth() { return 1; },
      get nextSibling() { return list.children[list.children.indexOf(this) + 1] || null; },
      addEventListener() {}, removeEventListener() {},
      compareDocumentPosition(o) { return list.children.indexOf(o) > list.children.indexOf(this) ? 4 : 2; },
      querySelector: () => null,
    };
    list.children.push(li);
  }
  const playlist = { songs: list.children.map(li => ({ sourceKey: 's', songId: li.dataset.songId })) };
  const calls = { render: 0, persist: 0 };
  const ctx = vm.createContext({
    Array, Map, Math, String, Number,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    document: { getElementById: () => list },
    requestAnimationFrame: (f) => rafQueue.push(f),
    state: { activePlaylistId: 'p' }, getPlaylist: () => playlist,
    persistPlaylists: () => { calls.persist++; },
    songRefKey: (sourceKey, songId) => sourceKey + ":" + songId,
    renderPlaylistView: () => { calls.render++; },
    out: null,
  });
  vm.runInContext('let playlistEditMode = true, dragLi = null, dragStartY = 0;\n' + code +
    '\nout = { start: onPlaylistDragStart, move: onPlaylistDragMove, end: onPlaylistDragEnd };', ctx);
  return { list, ctx, rafQueue, calls, playlist, ...ctx.out };
}
const visualTop = (li) => li.getBoundingClientRect().top;
const order = (env) => env.list.children.map(li => li.id).join(',');
const target = { setPointerCapture() {} };
const down = (y) => ({ clientY: y, target, pointerId: 1, preventDefault() {} });

// ---- 1. Drag row 0 down across the whole list, finger moving 5px at a time. ----
// The row grabbed at its centre (y = 30) must stay centred on the finger at every step, including
// right after the order changes.
{
  const env = makeEnv(6);
  const row = env.list.children[0];
  env.start(down(30), row);
  let worst = 0, reorders = 0, last = order(env);
  for (let y = 30; y <= 345; y += 5) {
    env.move({ clientY: y });
    const centre = visualTop(row) + ROW / 2;
    worst = Math.max(worst, Math.abs(centre - y));
    if (order(env) !== last) { reorders++; last = order(env); }
  }
  assert.ok(reorders >= 4, 'the row passed several others (' + reorders + ')');
  assert.ok(worst <= 2, 'dragged row stays under the finger, worst offset was ' + worst + 'px');
  assert.equal(order(env), '1,2,3,4,5,0');
}

// ---- 2. And upward from the bottom. ----
{
  const env = makeEnv(6);
  const row = env.list.children[5];
  env.start(down(5 * ROW + 30), row);
  let worst = 0;
  for (let y = 5 * ROW + 30; y >= 15; y -= 5) {
    env.move({ clientY: y });
    worst = Math.max(worst, Math.abs(visualTop(row) + ROW / 2 - y));
  }
  assert.ok(worst <= 2, 'dragging up: worst offset was ' + worst + 'px');
  assert.equal(order(env), '5,0,1,2,3,4');
}

// ---- 3. Rows sliding out of the way must not jump, even when the drag is fast and an earlier slide is still running. ----
{
  const env = makeEnv(6);
  const row = env.list.children[0];
  env.start(down(30), row);
  let worstJump = 0;
  for (let y = 30; y <= 345; y += 12) {
    const before = new Map(env.list.children.filter(li => li !== row).map(li => [li, visualTop(li)]));
    env.move({ clientY: y });
    for (const [li, top] of before) worstJump = Math.max(worstJump, Math.abs(visualTop(li) - top));
    // animation frames are deliberately NOT run here: every slide is still in progress at the next reorder
  }
  assert.ok(worstJump <= 1, 'other rows never jump, worst jump was ' + worstJump + 'px');
}

// ---- 3b. Reversing direction while a row is still sliding: that row is moved again mid-slide and must not jump. ----
{
  const env = makeEnv(6);
  const row = env.list.children[0];
  env.start(down(30), row);
  const path = [];
  for (let y = 30; y <= 100; y += 10) path.push(y);   // down past row 1 ...
  for (let y = 100; y >= 20; y -= 10) path.push(y);   // ... and straight back up
  let worstJump = 0;
  for (const y of path) {
    const before = new Map(env.list.children.filter(li => li !== row).map(li => [li, visualTop(li)]));
    env.move({ clientY: y });
    for (const [li, top] of before) worstJump = Math.max(worstJump, Math.abs(visualTop(li) - top));
  }
  assert.ok(worstJump <= 1, 'a row moved again mid-slide must not jump, worst jump was ' + worstJump + 'px');
}

// ---- 4. Dropping saves the new order and does not rebuild the list (the rebuild threw away the drop animation). ----
{
  const env = makeEnv(4);
  const row = env.list.children[0];
  env.start(down(30), row);
  for (let y = 30; y <= 150; y += 10) env.move({ clientY: y });
  env.end();
  assert.equal(env.calls.render, 0, 'drop must not call renderPlaylistView');
  assert.equal(env.calls.persist, 1);
  assert.deepEqual(env.playlist.songs.map(s => s.songId), env.list.children.map(li => li.dataset.songId));
}
console.log('Playlist drag PASS: row follows the finger, siblings slide without jumping, drop keeps its animation');
