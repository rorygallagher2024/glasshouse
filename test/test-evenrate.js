/**
 * test/test-evenrate.js - whether the TV refreshes at 50 Hz (radio60Hz)
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var even = require('../server/lib/evenrate');

console.log('Running test-evenrate.js ...');

var file = '/interrupts-for-this-test';
var start = Date.now(), rate = 0, name = 'osd_irq';
// The count as the TV keeps it, over two processors, made as it is read: a busy computer cannot leave it behind.
var read = fs.readFileSync;
fs.readFileSync = function (f) {
  if (f !== file) return read.apply(fs, arguments);
  var n = Math.round((Date.now() - start) * rate / 1000);
  return '           CPU0       CPU1\n 33:      ' + n + '      1000     GIC-0  65 Level     ' + name + '\n 34:   5   5  GIC-0  66 Level  other\n';
};
// The rate for the Metrics tab, by a pretend clock.
function readings() {
  var at = 0, n = 0, line = 'osd_irq';
  fs.readFileSync = function (f) {
    return f === file ? ' 33:  ' + n + '  7   GIC-0  65 Level     ' + line + '\n' : read.apply(fs, arguments);
  };
  function after(ms, count) { at += ms; n += count; return even.rate(); }
  even.init({ file: file, now: function () { return at; } });
  assert.strictEqual(after(0, 5000), null, 'one count says nothing');
  assert.strictEqual(after(300, 36), null, 'nor does a moment later');
  assert.strictEqual(after(700, 84), 120);
  assert.strictEqual(after(200, 20), 120, 'the last reading stands until the next');
  assert.strictEqual(after(1800, 179), 100, 'a 50 Hz channel, a count short');
  assert.strictEqual(after(2000, 174), 87, 'a rate that is none of the usual ones is as read');
  assert.strictEqual(after(60000, 7200), null, 'a long gap starts again');
  assert.strictEqual(after(1000, 60), 60);
  assert.strictEqual(after(1000, 0), null, 'the layer is off');
  line = 'vsync';
  assert.strictEqual(after(1000, 60), null, 'a TV without the count');
  console.log('  ✓ the rate shown on the Metrics tab');
}
function feed(r, n) { start = Date.now(); rate = r; name = n || 'osd_irq'; }

var cases = [[100, true, 'a TV at 50 frames a second'], [50, true, 'and one with a refresh for each'], [120, false, 'a TV at 60'], [0, false, 'a layer that is off']];
(function next(i) {
  if (i === cases.length) {
    feed(100, 'vsync');
    return even.low(function (low) {
      assert.strictEqual(low, false, 'a TV without the count is left alone');
      feed(100);
      even.init({ setting: 'yes', file: file, sampleMs: 200 });
      assert.strictEqual(even.on(), false);
      even.low(function (off) {
        assert.strictEqual(off, false, 'nothing is read while it is off');
        readings();
        console.log('test-evenrate.js passed');
      });
    });
  }
  feed(cases[i][0]);
  even.init({ setting: true, file: file, sampleMs: 300 });
  even.low(function (low) {
    assert.strictEqual(low, cases[i][1], cases[i][2]);
    console.log('  ✓ ' + cases[i][2]);
    next(i + 1);
  });
})(0);
