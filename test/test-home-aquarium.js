/* Aquarium prepares a frame while preloaded without starting a frame loop. */
'use strict';
var assert = require('assert');
var src = require('fs').readFileSync(require('path').join(__dirname, '../server/assets/home.html'), 'utf8');
var start = src.indexOf('  var ANIM_W ='), end = src.indexOf('\n  }', src.indexOf('  function syncAnim()'));
assert.ok(start > 0 && end > start);
var calls = 0, frames = 0, gradients = 0;
function noop() {}
var ctx = { createLinearGradient: function () { gradients++; return { addColorStop: noop }; } };
'save restore translate rotate scale clearRect fillRect beginPath moveTo lineTo closePath stroke fill arc drawImage quadraticCurveTo bezierCurveTo'.split(' ').forEach(function (key) {
  ctx[key] = noop;
});
function canvas() { calls++; return { style: {}, getContext: function () { return ctx; } }; }
var main = canvas(), layout = { wallAnim: 'aquarium' };
var run = new Function('document', 'window', 'layout', '$', 'applyDarkening',
  'var preloaded = true, iptvAppMode = false; function isUnseen() { return preloaded; }' +
  'function wallSlot() { return { key: "night" }; }' + src.slice(start, end + 4) +
  'return { sync: syncAnim, draw: animDraw, wake: function () { preloaded = false; animRun(); } };');
var home = run({ createElement: canvas, documentElement: { classList: { contains: noop } } },
  { requestAnimationFrame: function () { return ++frames; }, cancelAnimationFrame: noop },
  layout, function () { return main; }, noop);
home.sync();
assert.strictEqual(calls, 13, 'main canvas, floor and eleven fish');
assert.strictEqual(frames, 0);
home.wake();
assert.strictEqual(frames, 1);
var before = gradients;
home.draw(0);
assert.strictEqual(calls, 13);
assert.strictEqual(gradients, before);
layout.animTheme = 'custom';
layout.animSky = '#123456';
home.draw(0);
assert.ok(main.style.background.indexOf('#123456') >= 0);
layout.animSky = '#765432';
home.draw(0);
assert.ok(main.style.background.indexOf('#765432') >= 0);
layout.wallAnim = 'off';
home.sync();
assert.strictEqual(main.width, 0);
assert.strictEqual(main.style.background, '');
