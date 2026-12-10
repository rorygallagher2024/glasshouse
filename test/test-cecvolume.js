/**
 * test/test-cecvolume.js - an external speaker's volume from LG's CEC message
 * log: which lines are a <Report Audio Status> to the TV, only what is written
 * after the start is read, and a rotated log is read from its start
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var cecVolume = require('../server/lib/cecvolume');
var waitFor = require('./wait-for').waitFor;

console.log('Running test-cecvolume.js ...');

var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'cecvolume-')) : os.tmpdir();
var log = path.join(dir, 'cecmessages');

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
function next() {
  var s = steps.shift();
  if (!s) {
    cecVolume.stop();
    try { fs.unlinkSync(log); fs.unlinkSync(log + '.1'); } catch (e) {}
    console.log('test-cecvolume.js passed');
    return process.exit(0);
  }
  s.fn(function () { console.log('  ✓ ' + s.name); next(); });
}
// Until the module has handed on n levels; a read each poll stands in for a watch that may be slow to fire.
function until(got, n, cb) {
  waitFor(function () { cecVolume.read(); return got.length >= n; }, cb, n + ' levels handed on', 1000);
}

step('a received <Report Audio Status> to the TV gives the level and mute; anything else is not one', function (done) {
  assert.deepEqual(cecVolume.parseLine('2026-12-05T10:38:34.393691Z [CECMSG] TM403901 RX507A1B'), { level: 27, muted: false });
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 RX507A9C'), { level: 28, muted: true }, 'the top bit is mute');
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 rx5f7a64'), { level: 100, muted: false }, 'to all, in any case');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM14005516 TX0F8700E091'), null, 'what the TV sends');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 TX057A1B'), null, 'a report the TV sends');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 RX5B7A1B'), null, 'a report to another device');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 RX507D01'), null, 'another opcode');
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 RX507A7F'), { level: null, muted: false }, '0x7F is an unknown level, not zero');
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 RX507AFF'), { level: null, muted: true }, 'a mute bit does not require a known level');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 RX507A65'), null, '101 to 126 are reserved');
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 RX507A00'), { level: 0, muted: false });
  assert.strictEqual(cecVolume.parseLine('2026-12-05T20:30:40.133280Z [CECMSG] TM178906 TX054441'), null, 'Volume Up does not reveal the resulting level');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 TX054442'), null, 'nor Volume Down');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 TX054443'), null, 'nor an outgoing mute command');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 TX0545'), null, 'nor the release');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 TX0B4441'), null, 'nor a key sent to another device');
  assert.strictEqual(cecVolume.parseLine('[INFO] [DisplayAudio:852] Flag(0x1 / F:0x2F)'), null);
  done();
});

step('only what is written after the start is read, a line at a time, even split across writes', function (done) {
  fs.writeFileSync(log, '[CECMSG] TM1 RX507A10\n');
  var got = [];
  assert.strictEqual(cecVolume.start({ path: log, pollMs: 20, onLevel: function (r) { got.push(r.level); } }), true);
  fs.appendFileSync(log, '[CECMSG] TM2 RX507A11\n[CECMSG] TM3 TX0F8700E091\n[CECMSG] TM4 RX5');
  until(got, 1, function () {
    fs.appendFileSync(log, '07A12\n');
    until(got, 2, function () {
      assert.deepEqual(got, [17, 18], 'not the 16 there before the start');
      done();
    });
  });
});

step('fresh System Audio Mode On from the AVR is distinct from a volume report', function (done) {
  fs.writeFileSync(log, '[CECMSG] TM1 RX5F7201\n');
  var got = [], ready = 0;
  cecVolume.start({ path: log, pollMs: 20, onLevel: function(r) { got.push(r.level); }, onSystemAudioReady: function() { ready++; } });
  fs.appendFileSync(log, '[CECMSG] TM2 TX5F7201\n[CECMSG] TM3 RX5F7200\n[CECMSG] TM4 RX4F7201\n' +
    '[CECMSG] TM5 RX5F7201\n[CECMSG] TM6 RX507A12\n');
  until(got, 1, function () {
    assert.strictEqual(ready, 1, 'one received readiness signal, not old or outgoing packets');
    assert.deepEqual(got, [18]);
    done();
  });
});

step('fast presses on a receiver with 2-unit steps emit only its confirmed levels and mute status', function (done) {
  fs.writeFileSync(log, '');
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, onLevel: function (r) { got.push([r.level, r.muted]); } });
  fs.appendFileSync(log, '[CECMSG] TM1 RX507A14\n[CECMSG] TM2 TX054441\n[CECMSG] TM3 RX507A16\n' +
    '[CECMSG] TM4 TX054441\n[CECMSG] TM5 TX054441\n[CECMSG] TM6 RX507A1A\n[CECMSG] TM7 TX054443\n' +
    '[CECMSG] TM8 RX507AFF\n[CECMSG] TM9 TX054443\n[CECMSG] TM10 RX507A1A\n[CECMSG] TM11 TX054442\n[CECMSG] TM12 RX507A18\n');
  until(got, 6, function () {
    assert.deepEqual(got, [[20, false], [22, false], [26, false], [null, true], [26, false], [24, false]]);
    done();
  });
});

step('a rotated log is read from its start, and the old one is let go', function (done) {
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, onLevel: function (r) { got.push(r.level); } });
  fs.renameSync(log, log + '.1');
  fs.writeFileSync(log, '[CECMSG] TM5 RX507A1C\n');
  until(got, 1, function () {
    fs.appendFileSync(log + '.1', '[CECMSG] TM6 RX507A63\n');
    fs.appendFileSync(log, '[CECMSG] TM7 RX507A1D\n');
    until(got, 2, function () {
      assert.deepEqual(got, [28, 29], 'the new file from its start, nothing more from the old one');
      done();
    });
  });
});

step('a log cut shorter in place is read from its start, once', function (done) {
  var got = [];
  fs.writeFileSync(log, new Array(200).join('[CECMSG] TM0 TX0F8700E091\n'));
  cecVolume.start({ path: log, pollMs: 20, onLevel: function (r) { got.push(r.level); } });
  fs.writeFileSync(log, '[CECMSG] TM8 RX507A05\n');
  until(got, 1, function () {
    setTimeout(function () {
      cecVolume.read();
      setTimeout(function () {
        assert.deepEqual(got, [5], 'not read again and again');
        done();
      }, 50);
    }, 50);
  });
});

step('a log given by path is followed even before it is there, from its start', function (done) {
  assert.strictEqual(cecVolume.start({ path: path.join(dir, 'missing'), onLevel: function () {} }), true);
  cecVolume.stop();
  done();
});

step('the TV\'s own log, not there yet at the start, is followed from its start once it is', function (done) {
  var saved = cecVolume.LOG_PATHS.slice();
  var late = path.join(dir, 'late');
  cecVolume.LOG_PATHS[0] = late;
  cecVolume.LOG_PATHS[1] = path.join(dir, 'never');
  var got = [];
  assert.strictEqual(cecVolume.start({ pollMs: 20, onLevel: function (r) { got.push(r.level); } }), false, 'no log yet');
  setTimeout(function () {
    fs.writeFileSync(late, '[CECMSG] TM1 RX507A0C\n');
    until(got, 1, function () {
      assert.deepEqual(got, [12]);
      cecVolume.stop();
      cecVolume.LOG_PATHS[0] = saved[0];
      cecVolume.LOG_PATHS[1] = saved[1];
      done();
    });
  }, 60);
});

next();
