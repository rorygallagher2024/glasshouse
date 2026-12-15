/**
 * test/test-signalinfo-move.js - the signal overlay's arrow-key move stays inside the 1920x1080
 * screen (clampBox, taken from the page's own script).
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');

console.log('Running test-signalinfo-move.js ...');

var page = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'signalinfo-app', 'index.html'), 'utf8');
var found = /var MOVE_STEP = (\d+), SCREEN_W = (\d+), SCREEN_H = (\d+)/.exec(page);
assert(found, 'the move constants are in the page');
var fn = /function clampBox\([^)]*\) \{[\s\S]*?\n  \}/.exec(page);
assert(fn, 'clampBox is in the page');
var clampBox = new Function('SCREEN_W', 'SCREEN_H', fn[0] + '; return clampBox;')(+found[2], +found[3]);

assert.strictEqual(+found[1], 40);
assert.deepStrictEqual(clampBox(100, 100, 500, 60), { x: 100, y: 100 });
assert.deepStrictEqual(clampBox(-40, -40, 500, 60), { x: 0, y: 0 });
assert.deepStrictEqual(clampBox(1900, 1070, 500, 60), { x: 1420, y: 1020 });
// A box wider than the screen sticks at the left edge rather than going negative.
assert.deepStrictEqual(clampBox(50, 0, 2000, 60), { x: 0, y: 0 });
console.log('test-signalinfo-move.js passed');
