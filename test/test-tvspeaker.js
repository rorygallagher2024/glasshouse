'use strict';
// The TV's own sound (lib/tvspeaker): offered where mpg123 and PulseAudio's
// ptts sink are there, a reply played with mpg123 on that sink, and stopped.
// Glasshouse's own sounds also play where there is only paplay (webOS 4).
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var tvSpeaker = require('../server/lib/tvspeaker');

console.log('Running test-tvspeaker.js ...');

var dir = path.join(os.tmpdir(), 'tvweb-tvspeaker-' + process.pid);
fs.mkdirSync(dir);
var mpg123 = path.join(dir, 'mpg123');
var pactl = path.join(dir, 'pactl');
var paplay = path.join(dir, 'paplay');
var clip = path.join(dir, 'reply.mp3');
fs.writeFileSync(mpg123, '');
fs.writeFileSync(pactl, '');

var calls, pending, sinks;
function execFile(file, args, opts, cb) {
  calls.push({ file: file, args: args });
  if (file === pactl) {
    setTimeout(function () { if (sinks === null) cb(new Error('no server'), '', ''); else cb(null, sinks, ''); }, 0);
    return { kill: function () {} };
  }
  var call = { cb: cb, killed: '' };
  pending.push(call);
  return { kill: function (sig) { call.killed = sig || 'SIGTERM'; cb(new Error('killed'), '', ''); } };
}
function init() {
  calls = []; pending = [];
  tvSpeaker.init({ mpg123Bin: mpg123, paplayBin: paplay, pactlBin: pactl, clipFile: clip, execFile: execFile });
}

var steps = [];
function step(fn) { steps.push(fn); }
function next() {
  var fn = steps.shift();
  if (!fn) {
    tvSpeaker.stop();
    fs.unlinkSync(mpg123);
    if (fs.existsSync(pactl)) fs.unlinkSync(pactl);
    if (fs.existsSync(clip)) fs.unlinkSync(clip);
    fs.rmdirSync(dir);
    return console.log('ALL test-tvspeaker.js assertions passed!');
  }
  init();
  fn(next);
}

step(function (done) {
  sinks = '1\tpcm_output\tmodule-alsa-sink.c\ts16le 2ch 44100Hz\tSUSPENDED\n11\tptts\tmodule-alsa-sink.c\ts16le 2ch 44100Hz\tSUSPENDED\n';
  tvSpeaker.available(function (a) {
    tvSpeaker.available(function (b) {
      assert.strictEqual(a, true, 'offered with the ptts sink');
      assert.strictEqual(b, true);
      assert.strictEqual(calls.length, 1, 'PulseAudio is asked once');
      console.log('  \u2713 the TV can speak where PulseAudio has the ptts sink, asked once');
      done();
    });
  });
});

step(function (done) {
  sinks = '1\tpcm_output\tmodule-alsa-sink.c\ts16le 2ch 44100Hz\tSUSPENDED\n';
  tvSpeaker.available(function (a) {
    assert.strictEqual(a, false, 'not without the ptts sink');
    sinks = null;
    init();
    tvSpeaker.available(function (b) {
      assert.strictEqual(b, false, 'nor while PulseAudio does not answer');
      sinks = '11\tptts\tmodule-alsa-sink.c\ts16le 2ch 44100Hz\tIDLE\n';
      tvSpeaker.available(function (c) {
        assert.strictEqual(c, true, 'which is asked again later');
        fs.unlinkSync(pactl);
        init();
        tvSpeaker.available(function (d) {
          assert.strictEqual(d, false, 'and not without pactl');
          fs.writeFileSync(pactl, '');
          console.log('  \u2713 no ptts sink, no PulseAudio or no pactl: not offered');
          done();
        });
      });
    });
  });
});

step(function (done) {
  tvSpeaker.play(new Buffer('first'), function (err) {
    assert.strictEqual(err, '', 'a reply stopped for another is not an error');
  });
  assert.deepEqual(calls[0].args, ['-q', '-o', 'pulse', '-a', 'ptts', clip], 'mpg123 plays it on the ptts sink');
  assert.strictEqual(fs.readFileSync(clip, 'utf8'), 'first');
  assert.ok(tvSpeaker.isPlaying());
  tvSpeaker.play(new Buffer('second'), function (err) {
    assert.strictEqual(err, '', 'played to the end');
    assert.ok(!fs.existsSync(clip), 'and its file deleted');
    assert.ok(!tvSpeaker.isPlaying());
    tvSpeaker.play(new Buffer('third'), function (err2) {
      assert.ok(/no device/.test(err2), 'mpg123\'s complaint is passed on');
      console.log('  \u2713 a reply plays with mpg123 on ptts, a new one stops it, and its file goes afterwards');
      done();
    });
    pending[2].cb(new Error('exit 1'), '', 'no device\nmore');
  });
  assert.strictEqual(pending[0].killed, 'SIGTERM', 'the reply playing is stopped');
  assert.strictEqual(fs.readFileSync(clip, 'utf8'), 'second');
  pending[1].cb(null, '', '');
});

step(function (done) {
  // lib/chime's sounds are kept, and a reply stops one.
  var base = path.join(dir, 'chime'), own = base + '.mp3';
  fs.writeFileSync(own, 'chime');
  tvSpeaker.playSound(base, function (err) {
    assert.strictEqual(err, '');
    assert.ok(fs.existsSync(own), 'a file played is not deleted');
    tvSpeaker.playSound(base, function (err2) {
      assert.strictEqual(err2, '', 'stopped for a reply is not an error');
      console.log('  \u2713 a file plays without being deleted, and gives way to a reply');
    });
    tvSpeaker.play(new Buffer('reply'));
    assert.strictEqual(pending[1].killed, 'SIGTERM');
    assert.ok(tvSpeaker.isPlaying(), 'the reply plays on');
    fs.unlinkSync(own);
    done();
  });
  assert.strictEqual(calls[0].args[5], own);
  pending[0].cb(null, '', '');
});

step(function (done) {
  // webOS 4 has no mpg123: a sound plays there from its FLAC, a reply does not.
  sinks = '9\tptts\tmodule-alsa-sink.c\ts16le 2ch 44100Hz\tSUSPENDED\n';
  fs.unlinkSync(mpg123);
  tvSpeaker.soundAvailable(function (neither) {
    assert.strictEqual(neither, false, 'nothing plays with neither player');
    fs.writeFileSync(paplay, '');
    tvSpeaker.soundAvailable(function (sound) {
      tvSpeaker.available(function (reply) {
        assert.deepEqual([sound, reply], [true, false], 'sounds, but no replies');
        calls = [];
        tvSpeaker.playSound('/sounds/ping', function (err) { assert.strictEqual(err, ''); });
        assert.deepEqual(calls, [{ file: paplay, args: ['--device=ptts', '/sounds/ping.flac'] }]);
        pending[0].cb(null, '', '');
        assert.ok(!tvSpeaker.isPlaying());
        fs.unlinkSync(paplay);
        fs.writeFileSync(mpg123, '');
        console.log('  \u2713 without mpg123, Glasshouse\'s own sounds play with paplay');
        done();
      });
    });
  });
});

next();
