/*
 * test/test-iptv-timeshift-mirror.js - the parent's side of the timeshift
 * subtitle tap: what the worker reports of the stream it pumps becomes a
 * reader in lib/iptv.js exactly like a relay's, so Home's existing
 * /api/iptv/tracks and /api/iptv/subs answers work for a paused channel.
 *
 * The real worker is not started here: lib/iptv-timeshift's recording and
 * subs stand in for it, and the worker's messages are given to the sink the
 * same shape they have on stdout.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var os = require('os');
var path = require('path');
var fs = require('fs');
var allocBuffer = require('../server/lib/util').allocBuffer;
var iptv = require('../server/lib/iptv');
var timeshift = require('../server/lib/iptv-timeshift');

console.log('Running test-iptv-timeshift-mirror.js ...');

var stateDir = path.join(os.tmpdir(), 'iptv-mirror-' + process.pid + '-' + Date.now());
fs.mkdirSync(stateDir);
iptv.init({ stateDir: stateDir, version: 'test', relayRetryMs: [], catchupMs: 0,
  mountsFile: path.join(stateDir, 'no-mounts'), onChange: function () {} });

var PL = 'pl1', KEY = 'chan1', AT = PL + ':' + KEY;

// What the worker was asked, and the sink lib/iptv.js installed.
var asked = [];
var realSubs = timeshift.subs, realRecording = timeshift.recording;
timeshift.subs = function (id, on, fwd) { asked.push([id, !!on, !!fwd]); return true; };
timeshift.recording = function () { return AT; };

// The sink is module-private; reach it the way the worker's lines do, through
// a session's onLine, by faking one session's message stream.
function workerSays(sub) { timeshift._sinkForTest(AT, sub); }

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
function run(i) {
  if (i === steps.length) {
    timeshift.subs = realSubs; timeshift.recording = realRecording;
    try { fs.unlinkSync(path.join(stateDir, 'config.json')); } catch (e) {}
    try { fs.rmdirSync(stateDir); } catch (e) {}
    console.log('ALL test-iptv-timeshift-mirror.js assertions passed!\n');
    process.exit(0);
  }
  steps[i].fn(function () { console.log('  \u2713 ' + steps[i].name); run(i + 1); });
}

// A DVB subtitle packet of the stream's own, as the worker forwards them.
var SUBPID = 2401;
function subPacket() {
  var p = allocBuffer(188); p.fill(0xff);
  p[0] = 0x47; p[1] = 0x40 | (SUBPID >> 8); p[2] = SUBPID & 255; p[3] = 0x10;
  var seg = [0, 0, 1, 0xbd, 0, 10, 0x80, 0x80, 5, 0x21, 0x00, 0x01, 0x60, 0x01, 0,
    0x20, 0, 0x0f, 0x10, 0x00, 0x01, 0x00, 11, 0x00, 0x00, 0x03, 0xfc, 0, 0, 0, 0, 0, 0, 0x03, 0xff, 0xf0, 0, 0, 0, 0, 0xff];
  for (var i = 0; i < seg.length; i++) p[4 + i] = seg[i];
  return p;
}

step('Home asking a recorded channel\'s tracks wakes the tap', function (done) {
  assert.strictEqual(iptv.tracks(PL, KEY), null, 'nothing read yet');
  assert.deepEqual(asked, [[AT, true, false]], 'the list woke the reading, without packets: the table only');
  done();
});

step('the worker\'s tracks become Home\'s list, as a relay\'s', function (done) {
  workerSays({ t: [{ dvb: true, pid: SUBPID, page: 1, extra: 0, lang: 'eng', hoh: false, id: 'D2401-1' }] });
  var t = iptv.tracks(PL, KEY);
  assert.ok(t && t.text && t.text.length === 1, 'the picture page listed');
  assert.equal(t.text[0].page, 'D2401-1');
  assert.equal(t.text[0].dvb, true);
  assert.deepEqual(t.audio, [], 'a recording has no sound-track list of its own');
  done();
});

step('forwarded packets answer a page\'s cues with the worker\'s clock', function (done) {
  workerSays({ v: [1000, 90000] });
  workerSays({ p: [[SUBPID, subPacket().toString('base64')]] });
  workerSays({ v: [1000, 180000] });
  var s = iptv.subtitles(PL, KEY, 'D2401-1', 0);
  assert.ok(s, 'the page answers');
  assert.equal(s.base, 1000, 'the video clock came through');
  assert.equal(s.latest, 180000);
  done();
});

step('asking again keeps forwarding without waking a second tap', function (done) {
  var before = asked.length;
  iptv.subtitles(PL, KEY, 'D2401-1', 0);
  var fresh = asked.slice(before);
  assert.ok(!fresh.some(function (a) { return !a[2]; }), 'no tables-only ask after a page was chosen');
  done();
});

step('the connection clock replaces the one the pump woke to', function (done) {
  workerSays({ a: 100 });
  var s = iptv.subtitles(PL, KEY, 'D2401-1', 0);
  assert.equal(s.base, 100, 'Home will line cues up against where the player began');
  done();
});

step('a seek clears the run, so Home shows nothing of the jumped place', function (done) {
  var before = iptv.subtitles(PL, KEY, 'D2401-1', 0);
  assert.ok(before, 'the page answers before the jump');
  workerSays({ c: 1 });
  assert.strictEqual(iptv.subtitles(PL, KEY, 'D2401-1', 0), null, 'what was composed there is forgotten at once');
  assert.ok(iptv.tracks(PL, KEY), 'while the list, the channel\'s own, stays to be chosen from');
  workerSays({ t: [{ dvb: true, pid: SUBPID, page: 1, extra: 0, lang: 'eng', hoh: false, id: 'D2401-1' }] });
  var after = iptv.subtitles(PL, KEY, 'D2401-1', 0);
  assert.ok(after, 'and the search from the new place answers again');
  assert.ok(after.run !== before.run, 'on a run that counts its cues from the first');
  done();
});

step('a page in use is asked with packets, and the timers retimed', function (done) {
  asked = [];
  iptv.subtitles(PL, KEY, 'D2401-1', 0);
  assert.deepEqual(asked, [[AT, true, true]], 'the cue ask forwards');
  asked = [];
  var at2 = Date.now();
  iptv.subtitles(PL, KEY, 'D2401-1', 5);
  assert.deepEqual(asked, [[AT, true, true]], 'and asks again while it runs');
  // The first wake's off-timer must have died here: an older chain firing
  // within the wait would switch a page's reading off mid-caption.
  setTimeout(function () {
    iptv.subtitles(PL, KEY, 'D2401-1', 9);
    var s = iptv.subtitles(PL, KEY, 'D2401-1', 9);
    assert.ok(s && s.latest === 180000, 'the reading answered throughout, its clock intact');
    assert.ok(Date.now() - at2 < 24000, 'kept well inside the old off timer');
    done();
  }, 7000);
});

step('asking stops: tables first, then the reading altogether', function (done) {
  asked = [];
  setTimeout(function () {            // SUBS_IDLE_MS after the last ask in use
    assert.ok(asked.some(function (a) { return a[2] === false; }), 'the fall to tables-only came');
  }, 6400);
  setTimeout(function () {            // and SUBS_IDLE_MS*2 after that fall
    assert.ok(asked.some(function (a) { return a[1] === false; }), 'then the reading stopped');
    asked = [];
    iptv.tracks(PL, KEY);
    assert.deepEqual(asked, [], 'the list, cached, asks nothing more');
    done();
  }, 19500);
});

step('an ended recording drops the mirror and the list', function (done) {
  workerSays(null);
  assert.strictEqual(iptv.tracks(PL, KEY), null, 'the tracks went with the recording');
  done();
});

step('a list asked, and unused, stops reading on its own', function (done) {
  asked = [];
  iptv.tracks(PL, KEY);
  assert.deepEqual(asked, [[AT, true, false]], 'the tables were woken, and nothing forwarded');
  workerSays({ t: [{ dvb: true, pid: SUBPID, page: 1, extra: 0, lang: 'eng', hoh: false, id: 'D2401-1' }] });
  setTimeout(function () {
    assert.ok(asked.some(function (a) { return a[1] === false; }), 'unread, the reading stopped by itself');
    workerSays(null);
    done();
  }, 19500);
});

step('a channel that is not recording is left alone', function (done) {
  timeshift.recording = function () { return null; };
  asked = [];
  assert.strictEqual(iptv.tracks(PL, KEY), null);
  assert.deepEqual(asked, [], 'no tap asked for a channel not recorded');
  done();
});

run(0);
