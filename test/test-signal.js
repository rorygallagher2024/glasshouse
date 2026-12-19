#!/usr/bin/env node
/*
 * test-signal.js - GET /api/signal (add-on API level 2): lib/signal.js turns
 * the stats and an HDMI input's picture details into fixed fields, each null
 * where the TV cannot say.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var signal = require('../server/lib/signal');

var FIELDS = ['input', 'hdmi', 'width', 'height', 'hz', 'hdr', 'colorimetry', 'chroma', 'bits',
  'masteringMax', 'masteringMin', 'maxCll', 'maxFall', 'hdcp', 'allm', 'vrr', 'vrrMin', 'vrrMax', 'pictureMode'];

// Nothing known: every field, all null.
var empty = signal.build({}, null);
assert.deepEqual(Object.keys(empty).sort(), FIELDS.slice().sort());
FIELDS.forEach(function (f) { assert.strictEqual(empty[f], null, f); });

var stats = {
  app_id: 'com.webos.app.hdmi2',
  inputs: { hdmi2: 'Apple TV' },
  signal_timing: { width: 3840, height: 2160, refresh_hz: 60 },
  signal_format: { type_display: 'HDR10', colorimetry: 'BT.2020', max_luminance: 1000, min_luminance: 0.005, max_cll: 0, max_fall: 400 },
  hdmi_diag: { chroma: '4:2:2', hdcp: '2.3', vrr: false },
  source_frame_rate: { hz: 23.976 }
};
var pic = { ok: true, signal: { bits: 12, allm: false }, mode: { display: 'Filmmaker Mode' } };

var calls = [];
signal.init({
  stats: function (cb) { cb(stats); },
  picture: function (kind, port, cb) { calls.push([kind, port]); cb(pic); }
});
signal.read(function (r) {
  assert.strictEqual(r.ok, true);
  assert.deepEqual(calls, [['input', 2]], 'the picture details are asked for HDMI 2');
  var s = r.signal;
  assert.strictEqual(s.input, 'Apple TV');
  assert.strictEqual(s.hdmi, 2);
  assert.strictEqual(s.width, 3840);
  assert.strictEqual(s.hz, 23.98, 'the source frame rate, to two places');
  assert.strictEqual(s.hdr, 'HDR10');
  assert.strictEqual(s.colorimetry, 'BT.2020');
  assert.strictEqual(s.chroma, '4:2:2');
  assert.strictEqual(s.bits, 12);
  assert.strictEqual(s.maxCll, null, 'a MaxCLL of 0 is none');
  assert.strictEqual(s.maxFall, 400);
  assert.strictEqual(s.vrr, false);
  assert.strictEqual(s.allm, false);
  assert.strictEqual(s.pictureMode, 'Filmmaker Mode');

  // webOS 4: no signal format, so the range the picture is shown in.
  assert.strictEqual(signal.build({ picture: { dynamicRange_raw: 'dolbyHdr' } }, null).hdr, 'Dolby Vision');
  assert.strictEqual(signal.build({ picture: { dynamicRange_raw: 'mystery' } }, null).hdr, null);

  // An app: no picture details asked for.
  calls = [];
  stats = { app_id: 'com.netflix.app', app_name: 'Netflix' };
  signal.read(function (r2) {
    assert.deepEqual(calls, []);
    assert.strictEqual(r2.signal.input, 'Netflix');
    assert.strictEqual(r2.signal.hdmi, null);

    signal.init({ stats: function (cb) { cb(null); } });
    signal.read(function (r3) {
      assert.strictEqual(r3.ok, false);
      assert.ok(r3.error);
      console.log('test-signal.js: all passed');
    });
  });
});
