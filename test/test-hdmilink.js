/**
 * test/test-hdmilink.js - The HDMI view's link detail: the mode, the rate it
 * takes against the link's rated speed (HDMI's own table figures), whether
 * more colour depth fits, the times as clock times, a sleeping source's stale
 * fields cleared, and the error counts tallied across readings.
 *
 * Strict ES5: runs on node 0.12.
 */

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var link = require('../server/lib/hdmilink');
var telemetry = require('../server/lib/telemetry');

console.log('Running test-hdmilink.js ...');

function fixture(name) {
  return fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
}
function read(name, extra) {
  var raw = fixture(name);
  var o = { timing: telemetry.parseTiming(raw) };
  for (var k in extra || {}) o[k] = extra[k];
  return link.detail(raw, o);
}

// A Mac at 4K 120 Hz on a C2, over FRL at 48 Gbps.
var c2 = read('hdmi20-c2/port2-4k120-frl.status', { now: 40000000, uptimeMs: 30800000 });
assert.strictEqual(c2.width, 3840);
assert.strictEqual(c2.height, 2160);
assert.strictEqual(c2.refreshHz, 120);
assert.strictEqual(c2.chromaKey, 'R444');
assert.strictEqual(c2.bpc, 8);
assert.strictEqual(c2.phyMode, 'FRL 48 Gbps');
assert.deepEqual(c2.link, { kind: 'frl', lanes: 4, laneGbps: 12, rawGbps: 48 });
assert.strictEqual(c2.payloadGbps, 32.08, '4K 120 Hz RGB 8-bit, as HDMI tables give it');
assert.strictEqual(c2.at10Gbps, 40.1);
assert.strictEqual(c2.at12Gbps, 48.11);
assert.strictEqual(c2.fits10, true);
assert.strictEqual(c2.fits12, true, '12-bit 4K 120 Hz is what a 48 Gbps link is rated for');
assert.strictEqual(c2.hdcp, 'HDCP 2.3');
assert.strictEqual(c2.vic, 118);
assert.strictEqual(c2.modeChanges, 2);
assert.strictEqual(c2.errors, 0);
// Cable Connected Time[11789908] ms after boot, 30800 s up.
assert.strictEqual(c2.connectedAt, 40000000 - (30800000 - 11789908));

// A C4 at 4K 60 Hz 4:2:2 over TMDS 6G: the driver's height is a line out,
// and the video code's is kept.
var c4 = read('hdmi20-c4/port3-2160p.status');
assert.strictEqual(c4.height, 2160);
assert.strictEqual(c4.phyMode, 'TMDS (6G)');
assert.strictEqual(c4.payloadGbps, 17.82, '594 MHz in 24 bits, coded 8 in 10');
assert.strictEqual(c4.fits10, null, '4:2:2 carries up to 12 bits in the same 24');

// 1080p 10-bit: deep colour inflates the driver's totals, not the clock.
var deep = read('hdmi20-c4/port0-1080p-10bit.status');
assert.strictEqual(deep.pixelClockMhz, 148.5);
assert.strictEqual(deep.bpc, 10);
assert.strictEqual(deep.payloadGbps, 5.57);
assert.strictEqual(deep.vrr, true);

// A source asleep keeps its last mode in the file, with no lock.
var asleep = read('hdmi20-c4/port3-asleep.status');
assert.strictEqual(asleep.powered, true);
assert.strictEqual(asleep.locked, false);
assert.strictEqual(asleep.width, null, 'the last mode is not shown as current');
assert.strictEqual(asleep.errors, null);

// Nothing on the cable.
assert.strictEqual(read('hdmi20-c4/port1.status'), null);

// Counters that cover a short interval and start again: the readings are added up.
var frl = fixture('hdmi20-c2/port2-4k120-frl.status');
var tmds = fixture('hdmi20-c4/port3-2160p.status');
var files = {}, clock = 1000;
function start() { link.stopTally(); files = {}; link.startTally(function (r) { return files[r] || ''; }, function () { return clock; }); }
function sample(r, text) { files[r] = text; clock += 5000; link.tallySample(); return link.tally(r); }
function interval(n) { return sample(2, frl.replace(/L1 \[1\]\[0x0\]/, 'L1 [1][0x' + n.toString(16) + ']')); }
start();
interval(0);
assert.strictEqual(link.tally(2).since, 6000);
assert.strictEqual(interval(500).errors, 500);
assert.strictEqual(interval(0).errors, 500, 'a burst is kept');
assert.strictEqual(interval(3).errors, 503);
assert.strictEqual(interval(3).errors, 503, 'not known yet to start again');
var tl = interval(0);
assert.strictEqual(tl.errors, 506, 'fallen twice: every reading counts');
assert.strictEqual(tl.atLeast, false);
interval(3);
assert.strictEqual(interval(3).errors, 512);
assert.strictEqual(sample(2, files[2].replace(/Cable Connected Time\[\d+\]/, 'Cable Connected Time[99]')).errors, 3, 'a new connection starts again');
assert.strictEqual(sample(2, ''), null, 'no link, no count');

// A C1 (webOS 6.5.3): the counters run on, stay at 0x7fff, and are cleared by a new mode.
var FULL = 0x7fff;
function c1(a, b, c, mode) {
  return sample(3, tmds.replace(/TMDS CED Valid\/Error.*/, 'TMDS CED Valid/Error : Ch0[1][0x' + a.toString(16) + '] Ch1[1][0x' + b.toString(16) + '] Ch2[1][0x' + c.toString(16) + ']')
    .replace(/Stable Time Updated\[\d+\]/, 'Stable Time Updated[' + mode + ']'));
}
start();
assert.strictEqual(c1(0, 0, 0, 1).errors, 0);
assert.strictEqual(c1(426, 500, 410, 1).errors, 1336);
assert.strictEqual(c1(1000, 500, 900, 1).errors, 2400, 'not added to the reading before');
assert.strictEqual(link.tally(3).atLeast, false);
c1(FULL, FULL, FULL, 1);
tl = c1(FULL, FULL, FULL, 1);
assert.strictEqual(tl.errors, 3 * FULL, 'a full counter does not climb');
assert.strictEqual(tl.atLeast, true);
// The new mode noted with the clearing, a reading after it, and a reading before it.
[[[0, 2]], [[0, 1], [0, 2]], [[FULL, 2], [0, 2]]].forEach(function (steps) {
  start();
  c1(FULL, FULL, FULL, 1);
  c1(FULL, FULL, FULL, 1);
  steps.forEach(function (s) { tl = c1(s[0], s[0], s[0], s[1]); });
  assert.strictEqual(tl.errors, 0, 'the count starts again with the mode');
  assert.strictEqual(tl.atLeast, false);
  assert.strictEqual(tl.readings, 1);
});
// Cleared again and again with no mode noted: never every reading added up.
start();
[FULL, FULL, 0, FULL, 0, FULL, FULL, FULL, FULL].forEach(function (n) { tl = c1(n, n, n, 1); });
assert.strictEqual(tl.errors, 9 * FULL, 'three fills of three counters');
start();
[100, 0, 100, 0, 2000, FULL, FULL].forEach(function (n) { tl = c1(n, n, n, 1); });
assert.strictEqual(tl.errors, 3 * (200 + FULL), 'taken for the other kind until full twice running');
assert.strictEqual(c1(FULL, FULL, FULL, 1).errors, tl.errors);
// No errors before a new mode: the time is the new mode's.
start();
c1(0, 0, 0, 1);
c1(0, 0, 0, 2);
assert.strictEqual(c1(100, 0, 0, 2).since, clock - 5000);
// Counted before Glasshouse started: no time to give a rate over.
link.stopTally();
files = { 3: files[3] };
link.startTally(function (r) { return files[r] || ''; }, function () { return clock; });
assert.strictEqual(link.tally(3).since, null);
link.stopTally();

console.log('  ✓ mode, bandwidth, colour depth headroom, times, a sleeping source and the error tally');
console.log('ALL test-hdmilink.js assertions passed!');
