'use strict';
/*
 * The TV's own sound, for Home Assistant voice's spoken reply (lib/havoice):
 * an MP3 from Home Assistant's text-to-speech, played with mpg123, or a WAV
 * played with paplay where the TV has no mpg123 (webOS 4), on PulseAudio's
 * ptts sink, the one LG's own spoken guidance uses. That sink has
 * its own output, so the reply plays over whatever is showing, and LG lowers
 * the programme's sound under it a little (a QNED85, webOS 11.2, sound out
 * over HDMI ARC). It follows the TV's volume.
 * lib/chime plays its sounds here too, in FLAC with paplay, which comes with
 * pactl.
 * 16-bit only: paplay plays a 24-bit file as white noise, on an OLED65B8SLC
 * (webOS 4.4.3) and on 9.2.2.
 * Strict ES5 for Node 0.12.2 on webOS 4.
 */
var fs = require('fs');
var children = require('./children');

var MPG123 = '/usr/bin/mpg123';
var PAPLAY = '/usr/bin/paplay';
var PACTL = '/usr/bin/pactl';
var SINK = 'ptts';
var CLIP = '/tmp/glasshouse-reply';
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

// cb(true) where the TV can play a reply, in the format wants() names.
function available(cb) {
  hasSink(function (yes) { cb(yes && (fs.existsSync(mpg123Bin) || fs.existsSync(paplayBin))); });
}

// What play takes: 'mp3', as Home Assistant makes a reply, or 'wav' on a TV with no mpg123.
function wants() { return fs.existsSync(mpg123Bin) ? 'mp3' : 'wav'; }

/*
 * Whether a file is a WAV of 16-bit PCM, by its fmt chunk. Its sizes are not
 * looked at: Home Assistant streams the file and leaves them at 0xFFFFFFFF,
 * which paplay takes as well.
 */
function isWav16(b) {
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 16) !== 'WAVEfmt ') return false;
  return b.readUInt16LE(20) === 1 && b.readUInt16LE(34) === 16;
}

// cb(true) where it can play one of Glasshouse's own sounds.
function soundAvailable(cb) {
  hasSink(function (yes) { cb(yes && fs.existsSync(paplayBin)); });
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

// Plays one of Glasshouse's own sounds, a FLAC.
function playSound(file, cb) { run(paplayBin, ['--device=' + SINK, file], cb); }

// Runs a player, stopping one already playing. cb(error) once it has ended,
// with '' when it played to the end or was stopped.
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

// Plays a reply (a Buffer, in the format wants() names), from a file removed once it has ended.
function play(clip, cb) {
  cb = cb || function () {};
  stop();
  var wav = wants() === 'wav';
  if (wav && !isWav16(clip)) return cb('not a 16-bit WAV');
  try { fs.writeFileSync(clipFile, clip); } catch (e) { return cb(e.message); }
  run(wav ? paplayBin : mpg123Bin, wav ? ['--device=' + SINK, clipFile] : ['-q', '-o', 'pulse', '-a', SINK, clipFile], function (err, last) {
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
  wants: wants,
  play: play,
  playSound: playSound,
  stop: stop,
  isPlaying: isPlaying,
  SINK: SINK
};
