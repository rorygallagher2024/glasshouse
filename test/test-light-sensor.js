/**
 * test/test-light-sensor.js - Ambient Light stays in Home Assistant once the
 * TV has given a light sensor reading, across a restart whose first reads fail
 *
 * Its own suite: telemetry is loaded twice, as a restart would.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var mockEnv = require('./mocks/mock-env').createMockEnv();
mockEnv.install();

console.log('Running test-light-sensor.js ...');

var SEEN = '/var/lib/tvweb/light_sensor_seen';
var URI = 'com.webos.service.tv.display/getLightSensorData';
var PICTURE = 'com.webos.service.settings/getSystemSettings';
var answering = false;
mockEnv.files[SEEN] = null;
mockEnv.luna[URI] = function () {
  // As a 75SM8670 (webOS 4.10) answered once on, and as it fails from standby
  return answering
    ? { returnValue: true, backlightValue: 80, sensorData: [{ property: 'visibleLuminance', value: 587 }] }
    : { returnValue: false, errorText: 'not ready' };
};

function load() {
  delete require.cache[require.resolve('../server/lib/telemetry')];
  var telemetry = require('../server/lib/telemetry');
  telemetry.init({
    luna: mockEnv.mockLuna,
    lunaCached: mockEnv.mockLunaCached,
    config: { port: 8080, allowControl: true },
    oled: { detectOled: function (cb) { cb(true); }, getIsOled: function () { return true; },
            refreshOledStats: function (s, p, cb) { cb({}); } },
    privacy: { isAdBlockActive: function () { return false; }, collectPrivacy: function (cb) { cb({}); } },
    screensavers: { screensaverMode: function () { return 'stock'; }, screensaverLevel: function () { return 'dim'; }, launchedShowing: function () { return false; } },
    tvwebVersion: '0.0.0'
  });
  return telemetry;
}

// collectStats swallows what its callbacks throw, so a failure exits here.
function checked(fn) {
  return function () {
    try { fn.apply(null, arguments); } catch (e) {
      console.error('  ✗ ' + e.message);
      process.exit(1);
    }
  };
}

/*
 * 4. A B8 reads its sensor only with Energy saving on Auto, and leaves the
 * last value standing on any other step: that is not shown as the room now.
 */
function steps() {
  var step = 'max', value = 132, picture = mockEnv.luna[PICTURE];
  mockEnv.luna[URI] = function () { return { returnValue: true, sensorData: [{ property: 'visibleLuminance', value: value }] }; };
  mockEnv.luna[PICTURE] = function (payload) {
    if (payload.category !== 'picture') return typeof picture === 'function' ? picture.apply(null, arguments) : picture;
    return step ? { returnValue: true, settings: { energySaving: step } } : { returnValue: false };
  };
  var t = load();
  // [step, value, what is shown]; no step is a read that failed
  var plan = [['max', 132, null], ['max', 132, null], [null, 132, null],
    ['auto', 132, null], ['auto', 125, 125], [null, 124, 124], ['auto', 124, 124],
    // Leaving Auto: one last change, then it stands still
    ['off', 124, null], ['off', 123, null], ['off', 123, null],
    // A TV whose sensor keeps going on another step
    ['off', 120, 120], ['off', 118, 118]];
  (function next(i) {
    if (i === plan.length) {
      console.log('  ✓ a reading left standing off Auto is not shown, and one that moves is');
      mockEnv.restore();
      console.log('ALL test-light-sensor.js assertions passed!\n');
      return process.exit(0);
    }
    step = plan[i][0]; value = plan[i][1];
    t.expireStats();
    t.collectStats(checked(function (s) {
      assert.strictEqual(s.lightSensor && s.lightSensor.lux, plan[i][2], 'step ' + i + ' ' + JSON.stringify(plan[i]));
      assert.ok(hasSensor(t), 'the entity stays, with no value');
      setTimeout(function () { next(i + 1); }, 0);
    }));
  })(0);
}

function hasSensor(t) {
  return t.getCapabilities().hasLightSensor === true;
}

// 1. No reading yet: withheld
var t1 = load();
t1.collectStats(checked(function (s) {
  assert.strictEqual(s.lightSensor, null);
  assert.ok(!hasSensor(t1), 'withheld until the TV gives a reading');
  assert.ok(!/light_sensor/.test(t1.getCapabilitySignature()));

  // 2. A reading: published, and remembered on disk
  answering = true;
  t1.clearCache();
  t1.expireStats();
  t1.collectStats(checked(function (s2) {
    assert.strictEqual(s2.lightSensor.lux, 587);
    assert.ok(hasSensor(t1));
    assert.ok(/light_sensor/.test(t1.getCapabilitySignature()), 'discovery is sent again');
    assert.ok(mockEnv.files[SEEN], 'remembered across restarts');
    console.log('  ✓ Ambient Light is published once the TV gives a reading, and remembered');

    // 3. A restart whose reads fail: still published, with no value
    answering = false;
    var t2 = load();
    t2.clearCache();
    t2.collectStats(checked(function (s3) {
      assert.ok(hasSensor(t2), 'not withdrawn by a restart');
      assert.strictEqual(s3.lightSensor, null, 'no value while the sensor does not answer');
      console.log('  ✓ after a restart whose reads fail it stays');
      steps();
    }));
  }));
}));
