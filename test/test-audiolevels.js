/**
 * test/test-audiolevels.js - The sound output turned into bands, a level and beats
 */

var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var waitFor = require('./wait-for').waitFor;
var audiolevels = require('../server/lib/audiolevels');

console.log('Running test-audiolevels.js ...');

var PCM_LIST = '00-08: Audio1 playback Game audio1-8 :  : playback 1\n00-10: Pcm8 capture App pcm1-10 :  : capture 1\n';
var clock = 1e6;
var spawned = [];
var fake = null;

function fakeSpawn(cmd, args) {
  spawned.push([cmd].concat(args));
  fake = new EventEmitter();
  fake.stdout = new EventEmitter();
  fake.stderr = new EventEmitter();
  fake.killed = false;
  fake.kill = function () { fake.killed = true; };
  return fake;
}

audiolevels.init({
  now: function () { return clock; },
  launch: function (fn) { fn(); },
  spawn: fakeSpawn,
  readPcmList: function () { return PCM_LIST; },
  idleMs: 20,
  retryMs: 10000
});

// 48 kHz stereo s16le: a tone of hz at amp, for seconds.
function tone(hz, amp, seconds, phaseFrom) {
  var frames = Math.round(48000 * seconds);
  var buf = new Buffer(frames * 4);
  for (var i = 0; i < frames; i++) {
    var v = Math.round(Math.sin(2 * Math.PI * hz * (phaseFrom + i) / 48000) * amp * 32767);
    buf.writeInt16LE(v, i * 4);
    buf.writeInt16LE(v, i * 4 + 2);
  }
  return buf;
}

// Sound arrives as it would: the clock moves on by each chunk's length.
function play(buf) {
  clock += buf.length / 192;
  fake.stdout.emit('data', buf);
}

var steps = [];
function test(name, fn) { steps.push({ name: name, fn: fn }); }
function run(i) {
  if (i >= steps.length) return console.log('ALL test-audiolevels.js assertions passed!');
  var step = steps[i];
  function done() { console.log('  ✓ ' + step.name); run(i + 1); }
  if (step.fn.length) step.fn(done);
  else { step.fn(); done(); }
}

test('the first read starts arecord on the App capture device', function () {
  audiolevels.read();
  assert.strictEqual(spawned.length, 1);
  assert.strictEqual(spawned[0][0], 'arecord');
  assert.ok(spawned[0].indexOf('hw:0,10') !== -1, 'reads hw:0,10: ' + spawned[0].join(' '));
});

test('a waveform is asked for by column, 5 ms each', function () {
  assert.strictEqual(audiolevels.wave(NaN).cols, undefined, 'none before any sound');
  play(tone(60, 0.5, 1, 0));
  var loud = audiolevels.wave(NaN);
  assert.strictEqual(loud.ms, 5);
  assert.ok(Math.abs(loud.cols.length / 2 - 200) <= 1, loud.cols.length / 2 + ' columns in a second');
  assert.ok(Math.abs(loud.at + loud.cols.length / 2 * 5 - clock) < 6, 'the last ends now');
  var tallest = function (r) { var most = 0; for (var i = 0; i < r.cols.length; i += 2) most = Math.max(most, parseInt(r.cols.substr(i, 2), 16)); return most; };
  assert.ok(tallest(loud) > 200, 'loud is tall: ' + tallest(loud));
  var since = loud.from + loud.cols.length / 2;
  assert.strictEqual(audiolevels.wave(since).cols, undefined, 'nothing new');
  play(tone(60, 0.1, 0.1, 0));
  var soft = audiolevels.wave(since);
  assert.strictEqual(soft.from, since);
  assert.ok(Math.abs(soft.cols.length / 2 - 20) <= 1);
  assert.ok(tallest({ cols: soft.cols.substr(4) }) < 60, 'and soft beside it is low: ' + soft.cols);
  play(tone(60, 0.5, 5, 0));
  assert.strictEqual(audiolevels.wave(since).cols.length / 2, 600, 'three seconds are kept');
  audiolevels.stop();
  audiolevels.read();
  spawned.pop();
});

test('a 100 Hz tone fills the 80-160 Hz band and is not silent', function () {
  play(tone(100, 0.5, 1.5, 0));
  var s = audiolevels.read();
  assert.strictEqual(s.silent, false);
  assert.ok(s.level > 0.5, 'level ' + s.level);
  assert.ok(s.bands[1] > 0.8, 'band 1 ' + s.bands[1]);
  assert.ok(s.bands[6] < 0.3, 'band 6 ' + s.bands[6]);
});

test('bass that comes and goes counts beats', function () {
  var before = audiolevels.read().beats;
  for (var k = 0; k < 6; k++) {
    for (var q = 0; q < 20; q++) play(tone(1000, 0.05, 0.02133, q * 1024));
    for (var p = 0; p < 6; p++) play(tone(60, 0.8, 0.02133, p * 1024));
  }
  var beats = audiolevels.read().beats - before;
  assert.ok(beats >= 4, 'beats ' + beats);
});

test('silence is reported after a second of quiet', function () {
  // Filled by hand: node 0.10 and 0.12 hand out new buffers unzeroed.
  var quiet = new Buffer(48000 * 4 * 1.2);
  quiet.fill(0);
  play(quiet);
  assert.strictEqual(audiolevels.read().silent, true);
});

test('capture stops once nobody asks', function (done) {
  audiolevels.read();
  waitFor(function () { return fake.killed; }, done, 'capture to stop');
});

test('a start that failed is not tried again until the wait is over', function () {
  audiolevels.read();
  var tries = spawned.length;
  fake.stderr.emit('data', new Buffer('busy'));
  fake.emit('exit', 1);
  var s = audiolevels.read();
  assert.strictEqual(s.ok, false);
  assert.ok(/busy/.test(s.error), s.error);
  clock += 5000;
  audiolevels.read();
  assert.strictEqual(spawned.length, tries, 'not again after 5 s');
  clock += 6000;
  audiolevels.read();
  assert.strictEqual(spawned.length, tries + 1, 'again after 11 s');
  audiolevels.stop();
});

test('a TV whose devices are named only by number reads the first lg115x capture device (#1804)', function () {
  // /proc/asound/pcm on an OLED65C49LA, webOS 25 (an OLED42C24LA, webOS 9.2, lists the same).
  var list = [
    '00-09: lg115x.9 lg115x-codec-dai.9-9 :  : playback 1',
    '00-10: lg115x.10 lg115x-codec-dai.10-10 :  : capture 1',
    '00-11: lg115x.11 lg115x-codec-dai.11-11 :  : capture 1',
    '01-00: WoV PDM Mic snd-soc-dummy-dai-0 :  : capture 1',
    '01-03: SoundEngineCapture snd-soc-dummy-dai-3 :  : capture 1'
  ].join('\n') + '\n';
  audiolevels.init({ readPcmList: function () { return list; } });
  clock += 20000;
  var before = spawned.length;
  audiolevels.read();
  assert.strictEqual(spawned.length, before + 1);
  assert.ok(spawned[before].indexOf('hw:0,10') !== -1, 'reads hw:0,10: ' + spawned[before].join(' '));
  audiolevels.stop();
  // Only the microphone card's devices: nothing is taken.
  audiolevels.init({ readPcmList: function () { return '01-00: WoV PDM Mic snd-soc-dummy-dai-0 :  : capture 1\n'; } });
  clock += 20000;
  var s = audiolevels.read();
  assert.strictEqual(s.ok, false);
  assert.ok(/no capture device/.test(s.error), s.error);
  audiolevels.stop();
});

test('a MARS card reads its first PCM capture device (43NANO793NE, webOS 5.6.2)', function () {
  // /proc/asound/pcm on a 43NANO793NE. The DSNOOP and ES capture devices were not taken.
  var list = [
    '00-00: MARS PCM : MARS PCM : playback 1',
    '00-08: MARS ES : MARS ES : playback 1',
    '00-10: MARS PCM : MARS PCM : capture 1',
    '00-11: MARS ES : MARS ES : capture 1',
    '00-12: MARS DSNOOP : MARS DSNOOP : capture 1'
  ].join('\n') + '\n';
  audiolevels.init({ readPcmList: function () { return list; }, webos: '5.6.2' });
  assert.strictEqual(audiolevels.available(), true);
  clock += 20000;
  var before = spawned.length;
  audiolevels.read();
  assert.strictEqual(spawned.length, before + 1);
  assert.ok(spawned[before].indexOf('hw:0,10') !== -1, 'reads hw:0,10: ' + spawned[before].join(' '));
  audiolevels.stop();
});

test('a TV without the capture device says so and starts nothing', function () {
  audiolevels.init({ readPcmList: function () { return '00-08: Audio1 playback Game audio1-8 :  : playback 1\n'; } });
  clock += 20000;
  var before = spawned.length;
  var s = audiolevels.read();
  assert.strictEqual(s.ok, false);
  assert.ok(/no capture device/.test(s.error), s.error);
  assert.strictEqual(spawned.length, before);
  audiolevels.stop();
});

test('webOS 4 is read through soundcapture.py, at the rate it reports', function () {
  audiolevels.init({
    webos: '4.4.3',
    exists: function (p) { return p === '/dev/lg/acap0'; },
    readPcmList: function () { return '00-00: lg115x.0 lg115x-codec-dai.0-0 :  : playback 1\n'; }
  });
  assert.strictEqual(audiolevels.available(), true);
  clock += 20000;
  var before = spawned.length;
  audiolevels.read();
  assert.ok(/soundcapture\.py/.test(spawned[before].join(' ')), spawned[before].join(' '));
  fake.stderr.emit('data', new Buffer('rate 44100\n'));
  // 440 Hz as a 44.1 kHz decoder gives it: read as 48 kHz it would be 479 Hz.
  play(tone(440 * 48000 / 44100, 0.5, 2, 0));
  var s = audiolevels.read();
  assert.strictEqual(s.ok, true);
  assert.strictEqual(s.silent, false);
  audiolevels.stop();
});

// As webOS 4's reader gives it, EARLY_MS before it is heard.
function on(buf) { for (var at = 0; at < buf.length; at += 1920) play(buf.slice(at, at + 1920)); }

test('webOS 4 sound is told when it is heard, with what comes next for a page that asks', function () {
  clock += 20000;
  audiolevels.read();
  on(tone(100, 0, 1, 0));
  on(tone(440, 0.5, 0.1, 0));
  var s = audiolevels.read(true);
  assert.strictEqual(s.level, 0, 'not heard yet');
  assert.ok(s.next.length > 6 && s.next.length < 12, s.next.length + ' to come');
  assert.strictEqual(s.next[0].length, 11);
  assert.ok(s.next[0][0] > clock && s.next[s.next.length - 1][0] <= clock + 200, 'all of them later than now');
  assert.strictEqual(s.next[0][1], 0);
  assert.ok(s.next[s.next.length - 1][1] > 0.9);
  assert.strictEqual(audiolevels.read().next, undefined);
  on(tone(440, 0.5, 0.3, 0));
  assert.ok(audiolevels.read().level > 0.9);
  audiolevels.stop();
});

test('a beat on webOS 4 is told for when it is heard', function () {
  clock += 20000;
  audiolevels.read();
  var started = clock, quiet = tone(100, 0, 0.42, 0), kick = tone(60, 0.8, 0.08, 0);
  // Dying away, as a drum does: cut off, its end would be a click of its own.
  for (var at = 0; at < kick.length; at += 2) kick.writeInt16LE(Math.round(kick.readInt16LE(at) * (1 - at / kick.length)), at);
  for (var i = 0; i < 40; i++) { on(kick); on(quiet); }
  var m = audiolevels.read().music;
  assert.strictEqual(m.locked, true);
  assert.ok(m.beatAt <= clock, 'never one to come');
  var off = ((m.beatAt - started - 200) % m.periodMs + m.periodMs) % m.periodMs;
  off = Math.min(off, m.periodMs - off);
  assert.ok(off < 60, 'beats ' + Math.round(off) + ' ms from where they are heard');
  audiolevels.stop();
});

test('a webOS 4 driver that refuses the calls is not asked again', function () {
  clock += 20000;
  audiolevels.read();
  fake.stderr.emit('data', new Buffer('the audio driver refused: [Errno 25]\n'));
  fake.emit('exit', 1);
  assert.strictEqual(audiolevels.available(), false);
  clock += 20000;
  var before = spawned.length;
  assert.strictEqual(audiolevels.read().ok, false);
  assert.strictEqual(spawned.length, before);
});

test('the same driver on another webOS is left alone', function () {
  audiolevels.init({ webos: '5.6.0' });
  assert.strictEqual(audiolevels.available(), false);
});

run(0);
