/*
 * Runs fitClockGap from home.html on rows of given heights: the space under the
 * clock must not push a row that fits off the screen.
 */
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');

var src = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home.html'), 'utf8');
var start = src.indexOf('  var CLOCK_GAP = '), end = src.indexOf('  function keepRowInView(');
assert.ok(start !== -1 && end > start, 'fitClockGap is in home.html');

function gapFor(heights, layout) {
  var stack = { className: '', querySelectorAll: function () {
    return heights.map(function (h) { return { offsetHeight: h }; });
  } };
  var find = function (id) { return id === 'rows' ? { clientHeight: 744 } : stack; };
  new Function('$', 'layout', 'rowsAtBottom', 'setClass', 'getComputedStyle', src.slice(start, end) + 'fitClockGap();')(
    find, layout, function () { return layout.rowsBottom === true; },
    function (el, name) { el.className = name; }, function () { return { marginBottom: '22px' }; });
  return stack.className;
}

var on = { clockGap: true };
assert.strictEqual(gapFor([180, 180, 180, 180], { clockGap: false }), '', 'off');
assert.strictEqual(gapFor([180, 180], on), '', 'centred rows leave more than the gap');
assert.strictEqual(gapFor([200, 200, 200], on), 'gap-fit', 'rows that just fit take the space there is');
assert.strictEqual(gapFor([230, 230, 230], on), 'gap-fit', 'only the last margin falls outside');
assert.strictEqual(gapFor([200, 200, 200, 0], on), 'gap-fit', 'a hidden row takes no space');
assert.strictEqual(gapFor([180, 180, 180, 180], on), 'gap-full', 'more rows than fit');
assert.strictEqual(gapFor([180, 180, 180, 180], { clockGap: true, rowsBottom: true }), '', 'not along the bottom');
console.log('test-home-clock-gap: ok');
