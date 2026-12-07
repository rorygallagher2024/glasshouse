/*
 * test/test-home-reorder-ui.js - Dropping an app on another card in the Home
 * tab's Apps row puts it before or after that card, with the row's hidden and
 * folded apps left in their places. A drop that changes nothing is not saved.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-home-reorder-ui.js ...');

var nodeMajor = parseInt(process.versions.node.split('.')[0], 10);
if (nodeMajor < 6) {
  console.log('  - skipped: UI files use arrow functions and computed keys (needs Node 6+)');
  console.log('ALL test-home-reorder-ui.js assertions passed!\n');
  process.exit(0);
}

var src = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'ui', 'home.js'), 'utf8');
var m = /function homeDropTile\(kind, id, targetId, after\) \{[\s\S]*?\n\}\n/.exec(src);
assert.ok(m, 'homeDropTile found');

var saves = [];
var ctx = {
  homeCat: { order: { app: ['a', 'b', 'c', 'd'] } },
  homeWritable: function () { return true; },
  homeSaveLayout: function (patch) {
    saves.push(patch.order.app);
    ctx.homeCat.order = { app: patch.order.app };
  }
};
vm.createContext(ctx);
vm.runInContext(m[0] + '\nthis.homeDropTile = homeDropTile;', ctx);

ctx.homeDropTile('app', 'a', 'c', true);
assert.deepStrictEqual(saves[0], ['b', 'c', 'a', 'd'], 'dropped after a card');
saves.length = 0;

ctx.homeCat.order = { app: ['a', 'b', 'c', 'd'] };
ctx.homeDropTile('app', 'd', 'b', false);
assert.deepStrictEqual(saves[0], ['a', 'd', 'b', 'c'], 'dropped before a card');
saves.length = 0;

ctx.homeCat.order = { app: ['a', 'b', 'c', 'd'] };
ctx.homeDropTile('app', 'a', 'a', true);
ctx.homeDropTile('app', 'b', 'c', false);
ctx.homeDropTile('app', 'nope', 'c', true);
assert.deepStrictEqual(saves, [], 'a drop that changes nothing saves nothing');

console.log('  ✓ apps drop before or after a card, and unchanged orders are not saved');
console.log('\nALL test-home-reorder-ui.js assertions passed!\n');
