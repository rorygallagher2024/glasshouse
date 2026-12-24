/**
 * test/test-evenrate.js - whether the TV refreshes at 50 Hz (radio60Hz)
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var even = require('../server/lib/evenrate');

console.log('Running test-evenrate.js ...');

var file = path.join(os.tmpdir(), 'evenrate-' + process.pid + '-' + Date.now());
var start = Date.now(), rate = 0, name = 'osd_irq';
// The count as the TV keeps it, over two processors.
function write() {
  var n = Math.round((Date.now() - start) * rate / 1000);
  fs.writeFileSync(file, '           CPU0       CPU1\n 33:      ' + n + '      1000     GIC-0  65 Level     ' + name + '\n 34:   5   5  GIC-0  66 Level  other\n');
}
var writer = null;
function feed(r, n) { clearInterval(writer); start = Date.now(); rate = r; name = n || 'osd_irq'; write(); writer = setInterval(write, 2); }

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
        clearInterval(writer);
        assert.strictEqual(off, false, 'nothing is read while it is off');
        fs.unlinkSync(file);
        console.log('test-evenrate.js passed');
      });
    });
  }
  feed(cases[i][0]);
  even.init({ setting: true, file: file, sampleMs: 600 });
  even.low(function (low) {
    assert.strictEqual(low, cases[i][1], cases[i][2]);
    console.log('  ✓ ' + cases[i][2]);
    next(i + 1);
  });
})(0);
