'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const handlers = {};
let resize;
let columns = 1;
const casing = { top: 0 };
const scroller = {
  scrollTop: 0,
  clientHeight: 720,
  getBoundingClientRect: () => casing,
  addEventListener: (event, callback) => { handlers[event] = callback; },
};
const nodes = [];
const list = {
  style: {},
  getBoundingClientRect: () => ({ top: 88 - scroller.scrollTop }),
  classList: { add() {}, remove() {} },
  replaceChildren: () => { nodes.length = 0; },
  insertBefore: (node, next) => { nodes.splice(next ? nodes.indexOf(next) : nodes.length, 0, node); },
  addEventListener: (event, callback) => { handlers[event] = callback; },
};
let focused;
function makeRow(song) {
  return {
    song,
    dataset: {},
    setAttribute() {},
    remove() { nodes.splice(nodes.indexOf(this), 1); },
    closest() { return this; },
    querySelector() { return { focus: () => { focused = song; } }; },
  };
}
const context = {
  AbortController,
  ResizeObserver: class { constructor(callback) { resize = callback; } observe() {} disconnect() {} },
  getComputedStyle: () => ({
    display: columns > 1 ? 'grid' : 'block',
    gridTemplateColumns: Array(columns).fill('90px').join(' '),
    rowGap: '8px',
    getPropertyValue: () => columns > 1 ? '64px' : '72px',
  }),
};
runInNewContext(readFileSync(join(__dirname, '../js/windowed-list.js'), 'utf8'), context);
for (const count of [5631, 132]) {
  const songs = Array.from({ length: count }, (_, index) => index);
  scroller.scrollTop = 0;
  context.mountSongWindow(list, scroller, songs, makeRow);
  assert.equal(nodes[0].song, 0);
  assert(nodes.length < count);
  const lastRendered = nodes.at(-1);
  handlers.keydown({ target: lastRendered, key: 'Tab', preventDefault() {} });
  assert.equal(focused, lastRendered.song + 1);
  scroller.scrollTop = count * 72 + 88 - scroller.clientHeight;
  handlers.scroll();
  assert.equal(nodes.at(-1).song, count - 1);
  assert.equal(list.songWindow.indexAt(719, 1), count - 1);
  columns = 4;
  scroller.scrollTop = Math.ceil(count / 4) * 72 + 88 - scroller.clientHeight - 8;
  resize();
  assert.equal(nodes.at(-1).song, count - 1);
  assert.equal(list.songWindow.indexAt(719, 1), count - 1);
  list.songWindow.close();
  columns = 1;
}
console.log('Song windows bound mounted rows, preserve keyboard traversal, and reach the last row in list and grid views.');
