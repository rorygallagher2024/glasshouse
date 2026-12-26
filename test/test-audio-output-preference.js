'use strict';

var assert = require('assert');
var audio = require('../server/lib/audio');
var controls = require('../server/lib/controls');
var ha = require('../server/lib/ha');
var clock = require('./fake-clock');
clock.install();

var snapshot = { audio: { output: 'HDMI ARC' }, power: { systemOn: true } };
var config = { allowControl: true, audioOutputPreference: 'external_arc' };
var since = clock.now(), events = [], restores = [], listener;
audio.initOutputPreference({
  config: config,
  state: {
    state: {
      onChange: function (fn) { listener = fn; },
      snapshot: function () { return snapshot; }
    },
    startGroup: function (name) { assert.strictEqual(name, 'audio'); }
  },
  onRestored: function (event) { restores.push(event); },
  control: function (action, id, cb, verifyRouting) {
    assert.strictEqual(verifyRouting, true);
    events.push([clock.now() - since, action, id]);
    cb(events.length === 1 ? { ok: true, restored: true, fromOutput: 'Optical' } : { ok: false });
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
  assert.deepEqual(restores, [{ event_type: 'restored', from_output: 'Optical', to_output: 'HDMI ARC' }]);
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
  snapshot.power.systemOn = true;
  output('HDMI ARC');
  output('TV Speaker');
}, 9500);
setTimeout(function () {
  assert.strictEqual(events.length, 2);
  assert.strictEqual(restores.length, 1, 'an unconfirmed write emits no event');
  var entity = ha.buildEntities({ pfx: 'sample' }).filter(function (entry) {
    return entry.id === 'preferred_sound_output_restored';
  })[0];
  assert.strictEqual(entity.type, 'event');
  assert.strictEqual(entity.payload.state_topic, 'sample/events/soundOutputRestored');
  assert.deepEqual(entity.payload.event_types, ['restored']);

  var route = 'tv_speaker';
  var writes = 0;
  var change = true;
  controls.init({
    config: { allowControl: true },
    luna: function (uri, data, cb) {
      if (/setSystemSettings$/.test(uri)) {
        writes++;
        if (change) setTimeout(function () { route = 'ext_speaker_arc'; }, 600);
        return cb({ returnValue: true });
      }
      cb({ volumeStatus: { soundOutput: route } });
    }
  });
  var start = clock.now();
  controls.doControl('soundOutput', 'external_arc', function (result) {
    assert.strictEqual(clock.now() - start, 800);
    assert.deepEqual(result, { ok: true, restored: true, fromOutput: 'TV Speaker' });
    controls.doControl('soundOutput', 'external_arc', function (alreadyRouted) {
      assert.deepEqual(alreadyRouted, { ok: true });
      assert.strictEqual(writes, 1);
      route = 'tv_speaker';
      change = false;
      var failedAt = clock.now();
      controls.doControl('soundOutput', 'external_arc', function (unconfirmed) {
        assert.deepEqual(unconfirmed, { ok: false });
        assert.strictEqual(clock.now() - failedAt, 4000);
        assert.strictEqual(writes, 2);
        console.log('Preferred sound output emits an event after confirming the route.');
      }, true);
    }, true);
  }, true);
}, 11510);

// A paired device alone never suspends the preference. Only the route matters.
setTimeout(function () {
  events.length = 0;
  var start = clock.now();
  output('Bluetooth');
  setTimeout(function () {
    assert.deepEqual(events, [[start - since + 2000, 'soundOutput', 'external_arc']], 'off by default');
    config.audioPauseHeadphones = true;
    audio.refreshOutputPreference();
    output('TV Speaker');
  }, 2100);
  setTimeout(function () { output('bt_soundbar'); }, 3900);
  ['Bluetooth', 'Headphone / AUX', 'tv_speaker_headphone', 'TV Speaker + Bluetooth', 'tv_speaker_bt_surround'].forEach(function (name, i) {
    setTimeout(function () { output(name); }, 6100 + i * 2500);
  });
  setTimeout(function () {
    assert.strictEqual(events.length, 1);
    output('HDMI ARC');
  }, 18600);
  setTimeout(function () {
    assert.strictEqual(events.length, 1);
    output('TV Speaker');
  }, 21000);
  setTimeout(function () { assert.strictEqual(events.length, 1); }, 22999);
  setTimeout(function () {
    assert.strictEqual(events.length, 2);
    assert.strictEqual(events[1][0] + since - start, 23000);
    output('Bluetooth');
    config.audioPauseHeadphones = false;
    audio.refreshOutputPreference();
  }, 23001);
  setTimeout(function () {
    assert.strictEqual(events.length, 3);
    assert.strictEqual(events[2][0] + since - start, 25001);
    console.log('Headphone routes pause automatic restores only when enabled.');
  }, 25002);
  // An output a remote key chose stays, until the TV leaves it.
  setTimeout(function () {
    audio.chooseOutput('headphone');
    audio.refreshOutputPreference();
    output('Headphone / AUX');
  }, 25010);
  setTimeout(function () {
    assert.strictEqual(events.length, 3, 'the chosen output is left alone');
    output('TV Speaker');
  }, 27100);
  setTimeout(function () {
    assert.strictEqual(events.length, 4, 'the TV moving off it brings the preferred one back');
    output('HDMI ARC');
    output('Headphone / AUX');
  }, 29110);
  setTimeout(function () {
    assert.strictEqual(events.length, 5, 'and the choice is over');
    output('HDMI ARC');
    console.log('An output chosen with a remote key stays until the TV leaves it.');
  }, 31120);
}, 18000);

setTimeout(function () {
  var saved = {}, updates = 0, writes = 0, state = { allowControl: true };
  controls.init({
    config: state,
    writeSettings: function (patch, cb) { saved = patch; cb(null); },
    outputPreferenceChanged: function () { updates++; },
    luna: function (uri, data, cb) {
      if (/setSystemSettings$/.test(uri)) { writes++; return cb({ returnValue: true }); }
      cb({ volumeStatus: { soundOutput: writes ? 'ext_speaker_arc' : 'bt_soundbar' } });
    }
  });
  var backup = require('../server/lib/backup-parts');
  backup.init({ config: state, control: controls.doControl });
  var part = backup.PARTS.filter(function (item) { return item.id === 'audioPauseHeadphones'; })[0];
  assert.strictEqual(part.valid('true'), false);
  part.read(function (v) { assert.strictEqual(v, false); });
  controls.doControl('audioPauseHeadphones', 'false', function (r) { assert.strictEqual(r.ok, false); });
  assert.strictEqual(updates, 0);
  part.write(true, function (r) { assert.strictEqual(r.ok, true); });
  assert.strictEqual(updates, 1);
  assert.strictEqual(saved.audioPauseHeadphones, true);
  part.read(function (v) { assert.strictEqual(v, true); });
  // A late Bluetooth route between the timer and the final audio read wins.
  controls.doControl('soundOutput', 'external_arc', function (r) {
    assert.deepEqual(r, { ok: true });
    assert.strictEqual(writes, 0);
  }, true);
  controls.doControl('soundOutput', 'external_arc', function (r) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(writes, 1, 'manual changes remain available');
  });
}, 45000);

// The Audio API and the preference writer use the wireless choices LG offers.
(function () {
  var media = require('../server/lib/routes-media');
  var state = { allowControl: true };
  var choices = [], settingsWrites = [], outputWrites = [];
  var route = 'tv_speaker';
  var blocker = 'Wi-Fi is connected to 5Ghz DFS';
  var telemetry = {
    getSoundOutputs: function () { return ['tv_speaker', 'wow_cast']; },
    clearCache: function () {}
  };
  var lgSettings = {
    collect: function (sections, cb) { cb({ rows: [{ id: 'soundOutput', choices: choices }] }); },
    checkWowcastOutput: function (id, cb) {
      var choice = choices.filter(function (entry) { return entry.value === id; })[0];
      cb(!choice ? 'Pair a soundbar' : choice.reason || '');
    },
    set: function (id, value, cb) {
      assert.strictEqual(id, 'soundOutput');
      outputWrites.push(value);
      route = value;
      cb({ ok: true });
    }
  };
  media.init({ config: state, lgSettingsModule: lgSettings, telemetryModule: telemetry,
    audioModule: { soundTestAvailable: function () { return false; } },
    send: function (res, code, body) { assert.strictEqual(code, 200); res.options = JSON.parse(body).outputPreferenceChoices; }
  });
  controls.init({ config: state, lgSettings: lgSettings, telemetry: telemetry,
    writeSettings: function (patch, cb) { settingsWrites.push(patch); cb(null); },
    luna: function (uri, data, cb) {
      assert.ok(/master\/getVolume$/.test(uri), 'WOWCAST restores use LG settings');
      cb({ volumeStatus: { soundOutput: route } });
    }
  });
  function options() {
    var response = {};
    media.handleAudioAndMediaRoute({ method: 'GET' }, response, { query: { with: 'settings-only' } }, '/api/audio', false);
    return response.options;
  }
  var speaker = { id: 'tv_speaker', title: 'TV Speaker' };
  assert.deepEqual(options(), [speaker], 'an unpaired WOWCAST is absent despite the raw capability');
  state.audioOutputPreference = 'wow_cast';
  assert.deepEqual(options(), [speaker, { id: 'wow_cast', title: 'LG WOWCAST', active: false }], 'a saved preference can be cleared after unpairing');
  controls.doControl('audioOutputPreference', '', function (r) { assert.strictEqual(r.ok, true); });

  choices = [{ value: 'wow_cast', label: 'LG WOWCAST', active: false, reason: blocker }];
  assert.deepEqual(options(), [speaker, { id: 'wow_cast', title: 'LG WOWCAST', active: false, reason: blocker }]);
  controls.doControl('audioOutputPreference', 'wow_cast', function (r) {
    assert.deepEqual(r, { ok: false, error: blocker });
  });
  assert.deepEqual(settingsWrites, [{ audioOutputPreference: '' }]);

  choices = [
    { value: 'wow_cast', label: 'LG WOWCAST' },
    { value: 'tv_speaker_wow_cast', label: 'TV Speaker + WOWCAST' }
  ];
  assert.deepEqual(options()[2], { id: 'tv_speaker_wow_cast', title: 'TV Speaker + WOWCAST' },
    'an available combined route is offered even if telemetry omits it');
  controls.doControl('audioOutputPreference', 'tv_speaker_wow_cast', function (r) { assert.strictEqual(r.ok, true); });
  assert.strictEqual(state.audioOutputPreference, 'tv_speaker_wow_cast');
  controls.doControl('soundOutput', 'tv_speaker_wow_cast', function (r) {
    assert.deepEqual(r, { ok: true, restored: true, fromOutput: 'TV Speaker' });
  }, true);
  assert.deepEqual(outputWrites, ['tv_speaker_wow_cast']);
  console.log('Preferred sound output follows the WOWCAST choices and restores through LG settings.');
})();

// Repeated rapid ARC flaps back off for 60 s instead of retrying every 2 s.
setTimeout(function () {
  events.length = 0;
  config.audioPauseHeadphones = false;
  snapshot.audio.output = 'HDMI ARC';
  audio.refreshOutputPreference();
  output('TV Speaker');
  setTimeout(function () {
    assert.strictEqual(events.length, 1, 'first attempt fires after 2 s');
    output('HDMI ARC');
    output('TV Speaker');
  }, 2100);
  setTimeout(function () {
    assert.strictEqual(events.length, 2, 'second rapid attempt fires after 2 s');
    output('HDMI ARC');
    output('TV Speaker');
  }, 4200);
  setTimeout(function () {
    assert.strictEqual(events.length, 2, 'third rapid attempt held back during 60 s cooldown');
  }, 15000);
  setTimeout(function () {
    assert.strictEqual(events.length, 3, 'retries again once the 60 s cooldown ends');
    console.log('Repeated rapid output bounces back off during cooldown.');
  }, 64500);
}, 50000);
