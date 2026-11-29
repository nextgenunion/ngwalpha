/* Dialog height: a dialog opened while the keyboard is up must use the keyboard-free height. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ui = fs.readFileSync(path.resolve(__dirname, '../js/ui.js'), 'utf8');
const a = ui.indexOf('/* @begin:modalBaseViewportHeight */');
const b = ui.indexOf('/* @end:anchorModalOverlay */');
assert.ok(a > 0 && b > a, 'helpers found');
const win = { visualViewport: { height: 2245, scale: 1, offsetTop: 0 }, innerHeight: 2245 };
const ctx = vm.createContext({ window: win, Math, out: null });
vm.runInContext(ui.slice(a, b) + '\nout = { base: modalBaseViewportHeight, anchor: anchorModalOverlay, setNormal: (v) => { ngwNormalViewportHeight = v; } };', ctx);
const { base, anchor, setNormal } = ctx.out;

setNormal(2245);
assert.deepEqual({ ...base() }, { height: 2245, top: 0 }, 'no keyboard: current height');
// The screenshot case: keyboard up (visible height 1310 of 2245) when the dialog opens.
win.visualViewport.height = 1310;
assert.deepEqual({ ...base() }, { height: 2245, top: 0 }, 'keyboard up: use the keyboard-free height');
// Small differences (browser toolbars) are not treated as a keyboard.
win.visualViewport.height = 2190;
assert.deepEqual({ ...base() }, { height: 2190, top: 0 });
// Pinch-zoom shrinks the visual viewport too, but it is not a keyboard.
win.visualViewport.height = 1310; win.visualViewport.scale = 2;
assert.deepEqual({ ...base() }, { height: 1310, top: 0 });
// Without visualViewport the window height is used.
const noVv = vm.createContext({ window: { innerHeight: 800 }, Math, out: null });
vm.runInContext(ui.slice(a, b) + '\nout = modalBaseViewportHeight();', noVv);
assert.equal(noVv.out.height, 800);

// anchorModalOverlay fixes the overlay and the card's height limit to that height.
const style = { props: {}, setProperty(k, v) { this.props[k] = v; } };
const overlay = { style };
anchor(overlay, { height: 2245, top: 0 });
assert.equal(overlay._baseViewportHeight, 2245);
assert.equal(style.height, '2245px');
assert.equal(style.props['--modal-height-limit'], '1751px');
assert.equal(style.top, '0px');

// openModal uses it, and the sync re-anchors once the keyboard is gone.
assert.match(ui, /anchorModalOverlay\(overlay, modalBaseViewportHeight\(\)\);/);
assert.match(ui, /anchorModalOverlay\(overlay, \{ height: vv\.height, top: vv\.offsetTop \}\);/);
console.log('Modal viewport height PASS: keyboard-up open uses the full height and re-anchors after');
