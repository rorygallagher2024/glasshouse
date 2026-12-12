'use strict';

var assert = require('assert');
var audio = require('../server/lib/audio');
var clock = require('./fake-clock');
clock.install();

var snapshot = { audio: { output: 'HDMI ARC' }, power: { systemOn: true } };
var config = { allowControl: true, audioOutputPreference: 'external_arc' };
var since = clock.now(), events = [], listener;
audio.initOutputPreference({
  config: config,
  state: {
    state: {
      onChange: function (fn) { listener = fn; },
      snapshot: function () { return snapshot; }
    },
    startGroup: function (name) { assert.strictEqual(name, 'audio'); }
  },
  control: function (action, id, cb) {
    events.push([clock.now() - since, action, id]);
    cb({ ok: true });
  }
});

function output(value) {
  snapshot.audio.output = value;
  listener({ group: 'audio', key: 'output' });
}

// A momentary fallback from ARC must never cause a write.
output('TV Speaker');
setTimeout(function () { output('HDMI ARC'); }, 250);
setTimeout(function () {
  assert.deepEqual(events, []);
  output('TV Speaker');
}, 2500);
setTimeout(function () { output('Optical'); }, 2800);
setTimeout(function () { assert.deepEqual(events, []); }, 4550);
setTimeout(function () {
  assert.deepEqual(events, [[4800, 'soundOutput', 'external_arc']]);
  output('Unknown');
}, 4810);
setTimeout(function () {
  assert.strictEqual(events.length, 1);
  output('TV Speaker');
}, 7000);
setTimeout(function () {
  snapshot.power.systemOn = false;
  listener({ group: 'power', key: 'systemOn' });
}, 7250);
setTimeout(function () {
  assert.strictEqual(events.length, 1);
  console.log('Preferred sound output waits for a stable mismatch and ignores unknown output and standby.');
}, 9500);
