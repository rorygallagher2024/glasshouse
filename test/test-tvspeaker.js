'use strict';
// The TV's own sound (lib/tvspeaker): offered where mpg123 and PulseAudio's
// ptts sink are there, a reply played with mpg123 on that sink, and stopped.
// Glasshouse's own sounds play with paplay, and replies too where mpg123 is missing (webOS 4).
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
  var own = path.join(dir, 'chime.flac');
  fs.writeFileSync(own, 'chime');
  tvSpeaker.playSound(own, function (err) {
    assert.strictEqual(err, '');
    assert.ok(fs.existsSync(own), 'a file played is not deleted');
    tvSpeaker.playSound(own, function (err2) {
      assert.strictEqual(err2, '', 'stopped for a reply is not an error');
      console.log('  \u2713 a file plays without being deleted, and gives way to a reply');
    });
    tvSpeaker.play(new Buffer('reply'));
    assert.strictEqual(pending[1].killed, 'SIGTERM');
    assert.ok(tvSpeaker.isPlaying(), 'the reply plays on');
    fs.unlinkSync(own);
    done();
  });
  assert.deepEqual(calls[0], { file: paplay, args: ['--device=ptts', own] }, 'paplay plays it on the ptts sink');
  pending[0].cb(null, '', '');
});

// A WAV as Home Assistant streams it, its sizes left at their most.
function wav(format, bits) {
  var b = new Buffer(60);
  b.fill(0);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(0xFFFFFFFF, 4);
  b.write('WAVEfmt ', 8, 'ascii');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(format, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(24000, 24);
  b.writeUInt16LE(bits, 34);
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(0xFFFFFFFF, 40);
  return b;
}

step(function (done) {
  assert.strictEqual(tvSpeaker.wants(), 'mp3', 'an MP3 where the TV has mpg123');
  fs.unlinkSync(mpg123);
  assert.strictEqual(tvSpeaker.wants(), 'wav', 'a WAV where it has not');
  var refused = [];
  [wav(1, 24), wav(3, 32), new Buffer('ID3 an MP3'), new Buffer(0)].forEach(function (b) { tvSpeaker.play(b, function (err) { refused.push(err); }); });
  assert.deepEqual(refused, [1, 2, 3, 4].map(function () { return 'not a 16-bit WAV'; }), 'paplay would make white noise of a 24-bit one');
  assert.strictEqual(calls.length, 0);
  tvSpeaker.play(wav(1, 16), function (err) {
    assert.strictEqual(err, '');
    assert.ok(!fs.existsSync(clip), 'and its file deleted');
    fs.writeFileSync(mpg123, '');
    console.log('  \u2713 without mpg123 a reply is a 16-bit WAV, played with paplay');
    done();
  });
  assert.deepEqual(calls[0], { file: paplay, args: ['--device=ptts', clip] });
  pending[0].cb(null, '', '');
});

step(function (done) {
  // webOS 4 has no mpg123: paplay plays both there.
  sinks = '9\tptts\tmodule-alsa-sink.c\ts16le 2ch 44100Hz\tSUSPENDED\n';
  fs.unlinkSync(mpg123);
  tvSpeaker.soundAvailable(function (neither) {
    assert.strictEqual(neither, false, 'nothing plays without either');
    fs.writeFileSync(paplay, '');
    tvSpeaker.soundAvailable(function (sound) {
      tvSpeaker.available(function (reply) {
        assert.deepEqual([sound, reply], [true, true], 'sounds and replies');
        assert.strictEqual(calls.length, 1, 'PulseAudio is asked once for both');
        fs.unlinkSync(paplay);
        fs.writeFileSync(mpg123, '');
        console.log('  \u2713 without mpg123, Glasshouse\'s own sounds and replies play with paplay');
        done();
      });
    });
  });
});

next();
