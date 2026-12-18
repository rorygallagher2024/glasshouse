#!/usr/bin/env node
/*
 * test-audio-now.js - GET /api/audio/now (add-on API level 1): audio.summary
 * keeps the output, the receiver link and format, and the incoming format,
 * and leaves out names, ports, model and firmware.
 */
var assert = require('assert');
var audio = require('../server/lib/audio');

// Node 0.10 has no deepStrictEqual, and deepEqual takes null for undefined.
function same(a, b) { assert.strictEqual(JSON.stringify(a), JSON.stringify(b)); }

var passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  \u2713 ' + name);
}

var full = {
  ok: true, capturedAt: 1,
  identity: { model: 'OLED42C24LA', firmware: '33.20.70', webos: '9.2.2', kernel: '5.4' },
  tv: { edidType: 'Atmos', input: 3, formats: [] },
  receiver: { name: 'LG SN11RG', detected: true, connected: true, link: 'eARC', port: 2, formatsKnown: true },
  settings: { soundOutput: 'external_arc', soundOutputDigital: 'passThrough' },
  outputName: 'HDMI ARC',
  live: {
    input: { codec: 'Dolby TrueHD / MAT', immersive: 'Dolby Atmos' },
    inputActive: false, inputReadable: true,
    signal: { sampleRate: 48000, channels: 8, speakers: ['FL', 'FR'] },
    hdmi: { channels: 8 }, output: 'MAT', tvDelayMs: 45
  }
};

test('a soundbar on eARC: output, link, the format sent to it, and the source', function () {
  same(audio.summary(full), {
    ok: true,
    output: { id: 'external_arc', name: 'HDMI ARC' },
    receiver: { link: 'eARC', format: 'MAT' },
    source: { codec: 'Dolby TrueHD / MAT', immersive: 'Dolby Atmos', sampleRate: 48000, channels: 8 }
  });
});

test('names, ports, model and firmware are left out', function () {
  var text = JSON.stringify(audio.summary(full));
  ['LG SN11RG', 'OLED42C24LA', '33.20.70', 'port', 'kernel', 'passThrough'].forEach(function (s) {
    assert.strictEqual(text.indexOf(s), -1, s + ' is not given to add-ons');
  });
});

test('TV speakers with nothing playing', function () {
  same(audio.summary({
    ok: true, settings: { soundOutput: 'tv_speaker' }, outputName: 'TV Speaker',
    receiver: { link: 'unknown' }, live: { input: null, signal: null, output: null }
  }), {
    ok: true,
    output: { id: 'tv_speaker', name: 'TV Speaker' },
    receiver: { link: 'unknown', format: null },
    source: null
  });
});

test('a B8 reading: the rate on the input, and unknowns as null', function () {
  same(audio.summary({
    ok: true, settings: { soundOutput: 'headphone' }, outputName: 'Headphone / AUX',
    receiver: { link: 'unknown' },
    live: { input: { codec: 'PCM', sampleRate: 44100 }, signal: { channels: 2 }, output: null }
  }).source, { codec: 'PCM', immersive: null, sampleRate: 44100, channels: 2 });
});

test('a failed read', function () {
  same(audio.summary({ ok: false, error: 'busy' }), { ok: false, output: null, receiver: null, source: null });
  same(audio.summary(null), { ok: false, output: null, receiver: null, source: null });
});

console.log('ALL test-audio-now.js assertions passed! (' + passed + ' tests)');
