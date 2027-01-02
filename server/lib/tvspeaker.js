'use strict';
/*
 * The TV's own sound, for Home Assistant voice's spoken reply (lib/havoice):
 * an MP3 from Home Assistant's text-to-speech, played with mpg123 on
 * PulseAudio's ptts sink, the one LG's own spoken guidance uses. That sink has
 * its own output, so the reply plays over whatever is showing, and LG lowers
 * the programme's sound under it a little (a QNED85, webOS 11.2, sound out
 * over HDMI ARC). It follows the TV's volume.
 * lib/chime plays its sounds here too. An OLED65B8SLC (webOS 4.4.3) has the
 * sink but no mpg123, so those come in FLAC as well, which paplay plays there.
 * Strict ES5 for Node 0.12.2 on webOS 4.
 */
var fs = require('fs');
var children = require('./children');

var MPG123 = '/usr/bin/mpg123';
var PAPLAY = '/usr/bin/paplay';
var PACTL = '/usr/bin/pactl';
var SINK = 'ptts';
var CLIP = '/tmp/glasshouse-reply.mp3';
// A reply is a sentence or two; the limit only stops one that never ends.
var MAX_PLAY_MS = 60000;

var mpg123Bin = MPG123;
var paplayBin = PAPLAY;
var pactlBin = PACTL;
var clipFile = CLIP;
var execFileFn = children.execFile;
// null until asked: whether the TV has the ptts sink.
var known = null;
var asking = [];
var playing = null;

function init(opts) {
  opts = opts || {};
  stop();
  mpg123Bin = opts.mpg123Bin || MPG123;
  paplayBin = opts.paplayBin || PAPLAY;
  pactlBin = opts.pactlBin || PACTL;
  clipFile = opts.clipFile || CLIP;
  execFileFn = opts.execFile || children.execFile;
  known = null;
  asking = [];
}

// cb(true) where the TV can play a reply, an MP3.
function available(cb) {
  hasSink(function (yes) { cb(yes && fs.existsSync(mpg123Bin)); });
}

// cb(true) where it can play one of Glasshouse's own sounds.
function soundAvailable(cb) {
  hasSink(function (yes) { cb(yes && (fs.existsSync(mpg123Bin) || fs.existsSync(paplayBin))); });
}

/*
 * cb(true) where PulseAudio lists the ptts sink. Asked once; a pactl that
 * fails is asked again next time, as PulseAudio may not be up yet at boot.
 */
function hasSink(cb) {
  if (known !== null) return setTimeout(function () { cb(known); }, 0);
  asking.push(cb);
  if (asking.length > 1) return;
  function answer(v, keep) {
    if (keep) known = v;
    var waiting = asking;
    asking = [];
    waiting.forEach(function (fn) { fn(v); });
  }
  if (!fs.existsSync(pactlBin)) return answer(false, true);
  execFileFn(pactlBin, ['list', 'short', 'sinks'], { timeout: 5000 }, function (err, stdout) {
    if (err) return answer(false, false);
    var has = String(stdout || '').split('\n').some(function (line) { return line.split('\t')[1] === SINK; });
    answer(has, true);
  });
}

// Plays an MP3 file, stopping one already playing. cb(error) once it has
// ended, with '' when it played to the end or was stopped.
function playFile(file, cb) { run(mpg123Bin, ['-q', '-o', 'pulse', '-a', SINK, file], cb); }

// One of Glasshouse's own sounds, kept as base.mp3 and base.flac.
function playSound(base, cb) {
  if (fs.existsSync(mpg123Bin)) return playFile(base + '.mp3', cb);
  run(paplayBin, ['--device=' + SINK, base + '.flac'], cb);
}

function run(bin, args, cb) {
  cb = cb || function () {};
  stop();
  var me = {};
  playing = me;
  me.child = execFileFn(bin, args, { timeout: MAX_PLAY_MS }, function (err, stdout, stderr) {
    var stopped = me.stopped, last = playing === me;
    if (last) playing = null;
    if (err && !stopped) return cb(String(stderr || err.message || err).split('\n')[0], last);
    cb('', last);
  });
}

// Plays an MP3 (a Buffer) as playFile does, from a file removed once it has ended.
function play(mp3, cb) {
  cb = cb || function () {};
  stop();
  try { fs.writeFileSync(clipFile, mp3); } catch (e) { return cb(e.message); }
  playFile(clipFile, function (err, last) {
    // A newer reply has written its own over it.
    if (last) {
      try { fs.unlinkSync(clipFile); } catch (e) { /* gone already */ }
    }
    cb(err);
  });
}

// Stops what is playing; nothing otherwise.
function stop() {
  if (!playing) return;
  var p = playing;
  playing = null;
  p.stopped = true;
  if (p.child) p.child.kill('SIGTERM');
}

function isPlaying() { return !!playing; }

module.exports = {
  init: init,
  available: available,
  soundAvailable: soundAvailable,
  play: play,
  playSound: playSound,
  stop: stop,
  isPlaying: isPlaying,
  SINK: SINK
};
