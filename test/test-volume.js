/**
 * test/test-volume.js - Volume is read from the newer audio service where the
 * TV has it, so an eARC soundbar's volume is reported (#406), and from the
 * older one on a TV without it
 *
 * Its own suite: telemetry remembers for good that a TV lacks the newer
 * service.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var mockEnv = require('./mocks/mock-env').createMockEnv();
mockEnv.install();

var state = require('../server/lib/state');
var telemetry = require('../server/lib/telemetry');

console.log('Running test-volume.js ...');

// 1. Both reply shapes
var fmt = function (v) { return 'fmt:' + v; };
assert.deepEqual(state.audioValues({ returnValue: true, volumeStatus: { volume: 23, muteStatus: true, soundOutput: 'external_arc' } }, fmt),
  { volume: 23, muted: true, output: 'fmt:external_arc' });
assert.deepEqual(state.audioValues({ returnValue: true, volume: 4, muted: false, scenario: 'mastervolume_headphone' }, fmt),
  { volume: 4, muted: false, output: 'fmt:headphone' });
assert.strictEqual(state.audioValues({ returnValue: true, volume: -1, muted: false, scenario: 'mastervolume_ext_speaker_optical' }, fmt).volume, null);
assert.deepEqual(state.audioValues({ returnValue: true, volume: 10, muted: false, scenario: 'mastervolume_ext_speaker_bt' },
  telemetry.formatSoundOutput), { volume: 10, muted: false, output: 'Bluetooth' });
console.log('  ✓ the newer volumeStatus reply and the older flat one are both read, and -1 is no level');

var systemLevel = 24, direct = null;
telemetry.init({
  directVolume: function () { return direct; },
  soundSystemLevel: function () { return systemLevel; },
  luna: mockEnv.mockLuna,
  lunaCached: mockEnv.mockLunaCached,
  config: { port: 8080, allowControl: true },
  oled: { detectOled: function (cb) { cb(true); }, getIsOled: function () { return true; },
          refreshOledStats: function (s, p, cb) { cb({}); } },
  privacy: { isAdBlockActive: function () { return false; }, collectPrivacy: function (cb) { cb({}); } },
  screensavers: { screensaverMode: function () { return 'stock'; }, screensaverLevel: function () { return 'dim'; }, launchedShowing: function () { return false; } },
  tvwebVersion: '0.0.0'
});

// 2. With a soundbar holding the volume, the older service reads 0
mockEnv.luna['com.webos.audio/getSoundOut'] = { returnValue: true, volume: 0, muted: false, scenario: 'mastervolume_external_arc' };
var asked = 0, refuse = false;
mockEnv.luna['com.webos.service.audio/master/getVolume'] = function () {
  asked++;
  return refuse
    ? { returnValue: false, errorCode: -1, errorText: 'Unknown method "getVolume" for category "/master"' }
    : { returnValue: true, volumeStatus: { volume: 23, volumeSyncable: true, muteStatus: false, soundOutput: 'external_arc' } };
};
// collectStats swallows what its callbacks throw, so a failure exits here.
function checked(fn) {
  return function (arg) {
    try { fn(arg); } catch (e) {
      console.error('  ✗ ' + e.message);
      process.exit(1);
    }
  };
}

telemetry.clearCache();
telemetry.collectStats(checked(function (s) {
  assert.strictEqual(s.volume, 23, 'the soundbar\'s volume, not the 0 the older service reads');

  assert.strictEqual(s.volume_syncable, true);
  assert.strictEqual(s.volume_control, 'level');
  assert.strictEqual(s.sound_system_volume, 24);
  var calls = asked;
  [23, 22, null, 0, -1, 24].forEach(function (level) {
    systemLevel = level;
    var cached;
    telemetry.collectStats(function (stats) { cached = stats; });
    assert.strictEqual(cached.sound_system_volume, level === -1 ? undefined : level,
      'a cached response follows the current sound system level');
    assert.strictEqual('sound_system_volume' in cached, level !== -1);
    assert.strictEqual(cached.volume, 23, 'the TV counter stays separate');
    assert.strictEqual(cached.time, s.time);
    assert.strictEqual(s.sound_system_volume, 24, 'a previous response stays unchanged');
    assert.strictEqual(asked, calls, 'no additional master volume requests');
  });
  [[{ level: 24, muted: true }, true], [{ level: null, muted: false }, s.muted], [null, s.muted]].forEach(function (c) {
    direct = c[0];
    telemetry.collectStats(function (stats) { assert.strictEqual(stats.muted, c[1], 'a Sonos\'s own mute while it is what is set');
      assert.strictEqual(stats.sound_system_direct, c[0] && c[0].level !== null ? true : undefined, 'a slider only once its level is known'); });
  });
  systemLevel = -1;

  // 3. A TV without the newer service is asked once, then left alone
  refuse = true;
  asked = 0;
  mockEnv.luna['com.webos.audio/getSoundOut'] = { returnValue: true, volume: 4, muted: false, scenario: 'mastervolume_headphone' };
  telemetry.expireStats();
  telemetry.collectStats(checked(function (s2) {
    assert.strictEqual(s2.volume, 4, 'the older service where the newer is missing');
    telemetry.expireStats();
    telemetry.collectStats(checked(function (s3) {
      assert.strictEqual(s3.volume, 4);
      assert.strictEqual(asked, 1, 'asked once, not on every collection');
      console.log('  ✓ stats report a soundbar\'s volume, and a TV without the newer service is asked once');

      // 4. Optical on webOS 3.x: the device on the other end sets the level
      mockEnv.luna['com.webos.audio/getSoundOut'] = { returnValue: true, volume: -1, muted: false, scenario: 'mastervolume_ext_speaker_optical' };
      telemetry.expireStats();
      telemetry.clearCache();
      telemetry.collectStats(checked(function (s4) {
        assert.strictEqual(s4.volume, null, 'no level rather than -1');
        assert.strictEqual(s4.audio_output, 'Optical');
        console.log('  ✓ an optical output reports no level and a readable name');
        mockEnv.restore();
        console.log('ALL test-volume.js assertions passed!\n');
        process.exit(0);
      }));
    }));
  }));
}));
