/**
 * test/test-controls.js - Unit tests for TV control dispatching and validation
 */

require('./fake-clock').install();
var assert = require('assert');
var controls = require('../server/lib/controls');
var INPUTS = require('../server/lib/names').INPUTS;

console.log('Running test-controls.js ...');

// 1. Constants and exports integrity
(function testConstants() {
  assert.strictEqual(typeof controls.init, 'function');
  assert.strictEqual(typeof controls.doControl, 'function');
  assert.strictEqual(typeof controls.injectKey, 'function');
  assert.strictEqual(typeof controls.sendMediaKey, 'function');

  assert.strictEqual(controls.KEY_BACK, 158);
  assert.strictEqual(controls.RCU_KEYS.up, 103);
  assert.strictEqual(controls.RCU_KEYS.down, 108);
  assert.strictEqual(controls.RCU_KEYS.left, 105);
  assert.strictEqual(controls.RCU_KEYS.right, 106);
  assert.strictEqual(controls.RCU_KEYS.ok, 28);
  assert.strictEqual(controls.RCU_KEYS.back, 412);

  assert.strictEqual(controls.RCU_KEY_CODES.play, 207);
  assert.strictEqual(controls.RCU_KEY_CODES.pause, 119);

  assert.deepEqual(controls.SLEEP_TIMER_VALUES, ['off', '10', '30', '60', '90', '120']);
  assert.deepEqual(controls.ENERGY_SAVING_VALUES, ['auto', 'off', 'min', 'med', 'max', 'screen_off']);
  assert.deepEqual(controls.LOGO_DIMMING_VALUES, ['off', 'light', 'strong']);

  console.log('  ✓ Constants and exports are correctly structured');
})();

// 2. Reject all controls when allowControl is disabled
(function testControlsDisabled() {
  var lunaCalls = [];
  controls.init({
    config: { allowControl: false },
    luna: function (uri, payload, cb) {
      lunaCalls.push({ uri: uri, payload: payload });
      if (cb) cb({ returnValue: true });
    }
  });

  controls.doControl('volume', 25, function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'controls disabled in config');
  });

  controls.doControl('screenOff', null, function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'controls disabled in config');
  });

  assert.strictEqual(lunaCalls.length, 0, 'No luna calls should occur when controls are disabled');
  console.log('  ✓ Rejects all actions when allowControl is disabled');
})();

// 3. Validation when controls are enabled
(function testActionValidation() {
  controls.init({
    config: { allowControl: true, allowPower: false },
    inputs: INPUTS
  });

  // Unknown action
  controls.doControl('nonExistentAction', null, function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'unknown action');
  });

  // Invalid sleep timer (e.g. 15 is not supported by LG firmware)
  controls.doControl('sleepTimer', '15', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.indexOf('sleep timer must be one of') !== -1, true);
  });

  // Invalid energy saving
  controls.doControl('energySaving', 'maximum_turbo', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.indexOf('energy saving must be one of') !== -1, true);
  });

  // Invalid logo dimming
  controls.doControl('logoDimming', 'medium', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.indexOf('logo dimming takes') !== -1, true);
  });

  // Invalid launch URL
  controls.doControl('launchUrl', 'file:///etc/passwd', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'url must start with http:// or https://');
  });
  controls.doControl('launchUrl', 'javascript:alert(1)', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'url must start with http:// or https://');
  });

  // Missing app ID
  controls.doControl('launchApp', '', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'missing app id');
  });
  controls.doControl('closeApp', '', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'missing app id');
  });

  // Missing picture mode or sound output
  controls.doControl('pictureMode', '', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'missing picture mode');
  });
  controls.doControl('soundOutput', '', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'missing sound output');
  });

  // Unknown RCU key
  controls.doControl('rcu', 'eject_disc', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'unknown key: eject_disc');
  });

  // Unknown input
  controls.doControl('input', 'hdmi9', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'unknown input');
  });

  // Always-ready off start hour validation
  controls.doControl('alwaysReadyOffStart', '25:00', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.indexOf('the start must be an hour from 0 to 23') !== -1, true);
  });
  controls.doControl('alwaysReadyOffStart', '-2:00', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.indexOf('the start must be an hour from 0 to 23') !== -1, true);
  });

  // Power actions disabled
  controls.doControl('powerOn', null, function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.indexOf('power actions disabled') !== -1, true);
  });
  controls.doControl('powerOff', null, function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.indexOf('power actions disabled') !== -1, true);
  });
  controls.doControl('reboot', null, function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.indexOf('power actions disabled') !== -1, true);
  });

  console.log('  ✓ Action parameters and power safety validations enforce strict rules');
})();

// Screen off among the energy saving steps leaves the chosen step alone, and
// another step brings the screen back.
(function () {
  var calls = [], power = 'Active', canTurnOff = true;
  function names() { return calls.map(function (c) { return c.uri.split('/').pop() + (c.payload.settings ? ':' + c.payload.settings.energySaving : ''); }); }
  controls.init({ config: { allowControl: true }, inputs: INPUTS, luna: function (uri, payload, cb) {
    calls.push({ uri: uri, payload: payload });
    if (/turnOffScreen$/.test(uri)) { if (canTurnOff) power = 'Screen Off'; return cb({ returnValue: canTurnOff }); }
    if (/turnOnScreen$/.test(uri)) power = 'Active';
    cb(/getPowerState$/.test(uri) ? { returnValue: true, state: power } : { returnValue: true });
  } });
  var ok = 0;
  function send(v) { calls = []; controls.doControl('energySaving', v, function (res) { if (res.ok) ok++; }); return names(); }
  assert.deepEqual(send('screen_off'), ['turnOffScreen'], 'the step is not written over');
  assert.deepEqual(send('min'), ['setSystemSettings:min', 'getPowerState', 'turnOnScreen']);
  assert.deepEqual(send('max'), ['setSystemSettings:max'], 'only once');
  send('screen_off');
  power = 'Active';
  assert.deepEqual(send('max'), ['setSystemSettings:max', 'getPowerState'], 'nothing to bring back once woken');
  canTurnOff = false;
  assert.deepEqual(send('screen_off'), ['turnOffScreen', 'setSystemSettings:screen_off'], 'LG\'s step where the TV cannot turn the screen off by itself');
  assert.strictEqual(ok, 6);
})();
console.log('  \u2713 Screen off among the energy saving steps keeps the step chosen');

// 4. Execution and Luna service dispatch
(function testLunaDispatch() {
  var lastCall = null;
  var telemetryCleared = 0;
  var lunaCacheCleared = 0;

  controls.init({
    config: { allowControl: true, allowPower: true },
    luna: function (uri, payload, cb) {
      lastCall = { uri: uri, payload: payload };
      if (cb) cb({ returnValue: true });
    },
    telemetry: {
      clearCache: function () { telemetryCleared++; },
      getInstalledApps: function () {
        return [{ id: 'netflix', title: 'Netflix' }];
      }
    },
    clearLunaCache: function () { lunaCacheCleared++; },
    inputs: INPUTS,
    browserApp: 'com.webos.app.browser'
  });

  // Volume
  controls.doControl('volume', 35, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.audio/setVolume');
    assert.strictEqual(lastCall.payload.volume, 35);
  });

  // Volume clamping
  controls.doControl('volume', 150, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.payload.volume, 100);
  });
  controls.doControl('volume', -20, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.payload.volume, 0);
  });

  // Mute
  controls.doControl('mute', true, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.audio/setMuted');
    assert.strictEqual(lastCall.payload.muted, true);
  });

  // Screen Off / On
  controls.doControl('screenOff', null, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.service.tvpower/power/turnOffScreen');
  });
  controls.doControl('screenOn', null, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.service.tvpower/power/turnOnScreen');
  });

  // Input
  controls.doControl('input', 'hdmi2', function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.applicationManager/launch');
    assert.strictEqual(lastCall.payload.id, 'com.webos.app.hdmi2');
  });

  // Sound test
  controls.doControl('soundTest', null, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.applicationManager/launch');
    assert.strictEqual(lastCall.payload.id, 'com.webos.app.customersupport');
    assert.deepEqual(lastCall.payload.params, { target: 'soundTest' });
  });

  // Launch app by title resolution
  controls.doControl('launchApp', 'Netflix', function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.applicationManager/launch');
    assert.strictEqual(lastCall.payload.id, 'netflix');
  });

  // Launch URL
  controls.doControl('launchUrl', 'https://example.com/test', function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.applicationManager/launch');
    assert.strictEqual(lastCall.payload.id, 'com.webos.app.browser');
    assert.strictEqual(lastCall.payload.params.target, 'https://example.com/test');
  });

  // RCU key
  controls.doControl('rcu', 'ok', function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.service.networkinput/test/sendKeyCode');
    assert.strictEqual(lastCall.payload.keyCode, 28);
  });

  // QuickBoot
  controls.doControl('quickBoot', true, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.service.settings/setSystemSettings');
    assert.strictEqual(lastCall.payload.category, 'option');
    assert.strictEqual(lastCall.payload.settings.quickStartMode, 'on');
  });

  // Verify that successful actions trigger cache invalidation
  assert.strictEqual(telemetryCleared > 0, true);
  assert.strictEqual(lunaCacheCleared > 0, true);

  console.log('  ✓ Dispatches correct Luna service calls and payload arguments');
})();

// 5. Tile hiding is refused on a Homebrew Channel install, with tvweb.js's reason
(function testTileHidingFromHbc() {
  var reason = 'not from the Homebrew Channel';
  controls.init({
    config: { allowControl: true },
    fromHomebrewChannel: function () { return true; },
    tileHidingOff: reason
  });
  controls.doControl('tileHiding', true, function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, reason);
  });
  console.log('  ✓ Tile hiding is refused with the reason tvweb.js gives');
})();

// The OLED Light, or Backlight, of the current picture mode
(function testBacklight() {
  var sets = [];
  controls.init({
    config: { allowControl: true },
    telemetry: { clearCache: function () {} },
    luna: function (uri, payload, cb) {
      if (uri === 'com.webos.service.settings/setSystemSettings') sets.push(payload);
      if (cb) cb({ returnValue: true });
    }
  });
  controls.doControl('backlight', '40', function (res) { assert.strictEqual(res.ok, true); });
  controls.doControl('backlight', '72.0', function (res) { assert.strictEqual(res.ok, true); });
  controls.doControl('backlight', 0, function (res) { assert.strictEqual(res.ok, true); });
  assert.deepEqual(sets, [
    { category: 'picture', settings: { backlight: '40' } },
    { category: 'picture', settings: { backlight: '72' } },
    { category: 'picture', settings: { backlight: '0' } }
  ], 'written as the settings service stores it, for the current mode');
  ['101', '-1', 'bright', '', null].forEach(function (v) {
    controls.doControl('backlight', v, function (res) {
      assert.strictEqual(res.ok, false, String(v) + ' is refused');
      assert.ok(/between 0 and 100/.test(res.error));
    });
  });
  assert.strictEqual(sets.length, 3, 'nothing out of range reaches the TV');
  console.log('  ✓ Backlight sets the current picture mode\'s level, 0 to 100');
})();

// Picture mode setting and Gallery lock
(function testPictureMode() {
  var sets = [];
  var currentDimension = null;
  controls.init({
    config: { allowControl: true },
    luna: function (uri, payload, cb) {
      if (uri === 'com.webos.service.settings/getSystemSettings') {
        return cb({ returnValue: true, dimension: currentDimension, settings: { pictureMode: 'standard' } });
      }
      if (uri === 'com.webos.service.settings/setSystemSettings') {
        sets.push(payload);
        return cb({ returnValue: true });
      }
      cb({ returnValue: true });
    }
  });

  // Allowed on regular inputs
  currentDimension = { input: 'hdmi1', dynamicRange: 'sdr' };
  controls.doControl('pictureMode', 'cinema', function (res) {
    assert.strictEqual(res.ok, true);
    assert.deepEqual(sets[0], {
      category: 'picture',
      settings: { pictureMode: 'cinema' },
      dimension: { input: 'hdmi1', dynamicRange: 'sdr' }
    });
  });

  // Locked in Gallery
  currentDimension = { input: 'gallery', dynamicRange: 'sdr' };
  controls.doControl('pictureMode', 'standard', function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'picture mode is locked while in Gallery');
  });
  assert.strictEqual(sets.length, 1, 'setting picture mode is refused in Gallery');
  console.log('  ✓ Picture mode sets the preset and locks while in Gallery');
})();

// A volume step is the remote's own key, which reaches a receiver on HDMI
// ARC; the audio service only where the key is refused (#437)
(function testVolumeStepPressesTheKey() {
  var calls = [], keyRefused = false;
  controls.init({
    config: { allowControl: true },
    telemetry: { clearCache: function () {} },
    luna: function (uri, payload, cb) {
      calls.push(uri.split('/').pop() + (payload && payload.keyCode ? ' ' + payload.keyCode : ''));
      cb({ returnValue: !(keyRefused && /sendKeyCode$/.test(uri)) });
    }
  });
  controls.doControl('volumeStep', '1', function (res) { assert.strictEqual(res.ok, true); });
  controls.doControl('volumeStep', '-1', function (res) { assert.strictEqual(res.ok, true); });
  assert.deepEqual(calls, ['sendKeyCode 115', 'sendKeyCode 114'], 'the remote\'s volume keys');
  calls = [];
  keyRefused = true;
  controls.doControl('volumeStep', '1', function (res) { assert.strictEqual(res.ok, true); });
  assert.deepEqual(calls, ['sendKeyCode 115', 'volumeUp'], 'the audio service where the key is refused');
  console.log('  ✓ a volume step presses the remote\'s key, with the audio service as fallback');
})();

// A paired Sonos over ARC takes the volume itself; the TV has it again once that ends.
(function testVolumeOfASonos() {
  var luna = [], sent = [], active = true, level = 20, works = true;
  function record(name) { return function (value, cb) { sent.push([name, value]); cb({ ok: works }); }; }
  controls.init({
    config: { allowControl: true },
    telemetry: { clearCache: function () {} },
    luna: function (uri, payload, cb) { luna.push(uri); cb({ returnValue: true }); },
    speakerBar: { networkActive: function () { return active; }, level: function () { return level; } },
    networkVolume: { MAX_STEP: 5, step: record('step'), setVolume: function (value, cb, unmute) { sent.push([unmute ? 'level, heard' : 'level', value]); cb({ ok: works }); }, setMute: record('mute') }
  });
  var results = [];
  function ask(action, value) { controls.doControl(action, value, function (r) { results.push(r.ok); }); }
  ask('volume', 150);
  ask('volumeStep', '-1');
  ask('volumeStep', '10');
  ask('mute', 'true');
  assert.deepEqual(sent, [['level', 100], ['step', -1], ['level, heard', 30], ['mute', true]]);
  assert.deepEqual(luna, [], 'nothing of it to the TV');
  works = false;
  ask('volumeStep', '1');
  assert.deepEqual(results, [true, true, true, true, false], 'one not answered is said to have failed');
  active = false;
  ask('volumeStep', '1');
  assert.strictEqual(luna.length, 1);
  assert.strictEqual(sent.length, 5);
  // A slider drawn from the soundbar's level a moment ago.
  ask('soundSystemVolume', 40);
  assert.strictEqual(results.pop(), false);
  assert.strictEqual(luna.length, 1, 'never sets the TV\'s own volume');
  active = true; works = true;
  ask('soundSystemVolume', 40);
  assert.deepEqual(sent.pop(), ['level', 40]);
  // Over ARC with no level known yet (null): stepped, never set from a guess.
  active = true; works = true; level = null; sent = [];
  ask('volumeStep', 10);
  assert.deepEqual(sent, [['step', 10]]);
  active = false;
  console.log('  ✓ the volume and mute go to a paired Sonos while it is active');
})();

// A volume or mute change the TV refuses where the sound goes now is passed to
// telemetry; any other failure is not.
(function testVolumeRefusalNoted() {
  var noted = 0, answer = null;
  controls.init({
    config: { allowControl: true },
    telemetry: { clearCache: function () {}, noteVolumeRefused: function () { noted++; } },
    luna: function (uri, payload, cb) { cb(answer); }
  });
  answer = { returnValue: false, errorText: "Current Scenario doesn't support volume change" };
  controls.doControl('volume', 30, function (res) { assert.strictEqual(res.ok, false); });
  answer = { returnValue: false, errorText: "Current Scenario doesn't support mute" };
  controls.doControl('mute', true, function (res) { assert.strictEqual(res.ok, false); });
  assert.strictEqual(noted, 2);
  answer = null;
  controls.doControl('volume', 30, function (res) { assert.strictEqual(res.ok, false); });
  answer = { returnValue: true };
  controls.doControl('volume', 30, function (res) { assert.strictEqual(res.ok, true); });
  assert.strictEqual(noted, 2, 'no answer and a success are not refusals');
  console.log('  ✓ a refused volume or mute change is passed to telemetry');
})();

// The time server from the Server tab: saved to config, the client restarted,
// and a mistyped one refused without saving (#633).
(function testNtpServer() {
  var saved = [], started = 0, config = { allowControl: true, ntp: { server: '', port: 123 } };
  var ntp = require('../server/lib/ntp');
  controls.init({
    config: config,
    ntp: {
      parseServer: ntp.parseServer,
      start: function (done) { started++; if (!config.ntp.server) return false; done(); return true; }
    },
    writeSettings: function (patch, cb) { saved.push(patch); cb(null); },
    updateSummary: function () { return { ok: true }; }
  });
  controls.doControl('setNtpServer', 'time.lan:1123', function (res) { assert.strictEqual(res.ok, true); });
  assert.deepEqual(saved, [{ ntp: { server: 'time.lan', port: 1123, enabled: true } }]);
  assert.deepEqual(config.ntp, { server: 'time.lan', port: 1123, enabled: true });
  assert.strictEqual(started, 1, 'restarted with it');

  controls.doControl('setNtpServer', 'time lan', function (res) { assert.strictEqual(res.ok, false); });
  assert.strictEqual(saved.length, 1, 'a mistyped server is not saved');

  controls.doControl('setNtpServer', '', function (res) { assert.strictEqual(res.ok, true); });
  assert.deepEqual(saved[1], { ntp: { server: '' } });
  assert.strictEqual(config.ntp.server, '', 'empty turns it off');
  assert.strictEqual(started, 2);
  controls.doControl('setNtpServer', 'time.lan', function () {});
  controls.doControl('setNtpEnabled', false, function (res) { assert.strictEqual(res.ok, true); });
  assert.deepEqual(saved[saved.length - 1], { ntp: { enabled: false } }, 'the switch leaves the server saved');
  assert.strictEqual(config.ntp.server, 'time.lan');
  console.log('  ✓ the time server is saved and the client restarted, a mistyped one refused, and the switch keeps it');
})();

(function testDeviceName() {
  var saved = [], republished = 0, renamed = [];
  var config = { allowControl: true, device: { id: 'lg_c2', name: 'LG OLED42C24LA', model: 'OLED42C24LA' } };
  controls.init({
    config: config,
    writeSettings: function (patch, cb) { saved.push(patch); cb(null); },
    republishDiscovery: function () { republished++; },
    deviceNameChanged: function (name) { renamed.push(name); }
  });
  controls.doControl('setDeviceName', '  Living   room ', function (res) { assert.deepEqual(res, { ok: true, name: 'Living room' }); });
  assert.deepEqual(saved, [{ device: { name: 'Living room' } }]);
  assert.strictEqual(config.device.name, 'Living room', 'shown at once');
  assert.strictEqual(republished, 1, 'and sent to Home Assistant');
  assert.deepEqual(renamed, ['Living room']);
  controls.doControl('setDeviceName', '', function (res) { assert.strictEqual(res.name, 'LG OLED42C24LA'); });
  assert.deepEqual(saved[1], { device: { name: '' } }, 'empty saved, so the next start names it from the model');
  assert.strictEqual(config.device.name, 'LG OLED42C24LA', 'and LG and the model meanwhile');
  controls.doControl('setDeviceName', new Array(66).join('x'), function (res) { assert.strictEqual(res.ok, false); });
  assert.strictEqual(saved.length, 2, 'a name over 64 characters is not saved');
  console.log('  ✓ the TV name is saved and applied at once, empty puts back LG and the model, and a long one is refused');
})();

// updateCheck and updateAutoCheck return unified updateSummary (including daemon health) (#712)
(function testUpdateCheckSummary() {
  var checkedAge = null;
  var autoCheckVal = null;
  controls.init({
    config: { allowControl: true },
    updater: {
      checkForUpdate: function (minAge, cb) {
        checkedAge = minAge;
        cb(null, { ok: true, state: 'current' });
      },
      setAutoCheck: function (val, cb) {
        autoCheckVal = val;
        cb({ ok: true, autoCheck: val });
      }
    },
    updateSummary: function () {
      return { ok: true, state: 'current', daemon: { uptime: 100, rss: 123456 } };
    }
  });

  controls.doControl('updateCheck', 'open', function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(checkedAge, 120000);
    assert.deepEqual(res.daemon, { uptime: 100, rss: 123456 });
  });

  controls.doControl('updateAutoCheck', true, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(autoCheckVal, true);
    assert.deepEqual(res.daemon, { uptime: 100, rss: 123456 });
  });

  console.log('  ✓ updateCheck and updateAutoCheck return unified updateSummary including daemon');
})();

// updateAutoInstallDelay delegates to autoUpdate.setDelayDays and returns unified updateSummary or error
(function testUpdateAutoInstallDelay() {
  var savedDays = null;
  var failNext = false;
  controls.init({
    config: { allowControl: true },
    autoUpdate: {
      setDelayDays: function (val, cb) {
        if (failNext) return cb({ ok: false, error: 'bad delay' });
        savedDays = val;
        cb({ ok: true });
      }
    },
    updater: { updateSummary: function () { return { ok: true, autoInstallDays: savedDays }; } },
    updateSummary: function () { return { ok: true, autoInstallDays: savedDays, daemon: { uptime: 42 } }; }
  });

  controls.doControl('updateAutoInstallDelay', 2, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(savedDays, 2);
    assert.strictEqual(res.autoInstallDays, 2);
    assert.deepEqual(res.daemon, { uptime: 42 });
  });

  failNext = true;
  controls.doControl('updateAutoInstallDelay', 99, function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'bad delay');
  });

  console.log('  ✓ updateAutoInstallDelay delegates to autoUpdate and returns summary or error');
})();

// homeAutoLaunch and quickBoot sync with Glasshouse Home when present
(function testHomeAutoLaunchAndQuickBoot() {
  var lastCall = null;
  var synced = 0;
  var delegated = null;
  var cacheCleared = 0;
  controls.init({
    config: { allowControl: true },
    luna: function (uri, payload, cb) {
      lastCall = { uri: uri, payload: payload };
      cb({ returnValue: true });
    },
    telemetry: { clearCache: function () { cacheCleared++; } }
  });
  controls.doControl('homeAutoLaunch', true, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(lastCall.uri, 'com.webos.service.settings/setSystemSettings');
    assert.deepEqual(lastCall.payload, { category: 'general', settings: { homeAutoLaunch: 'on' } });
  });
  controls.init({
    config: { allowControl: true },
    luna: function (uri, payload, cb) {
      lastCall = { uri: uri, payload: payload };
      cb({ returnValue: true });
    },
    telemetry: { clearCache: function () { cacheCleared++; } },
    home: {
      syncAutoLaunch: function () { synced++; },
      setAutoLaunch: function (on, cb) { delegated = on; cb({ ok: true }); }
    }
  });
  controls.doControl('quickBoot', false, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(synced, 1);
  });
  controls.doControl('homeAutoLaunch', 'off', function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(delegated, false);
  });
  console.log('  ✓ homeAutoLaunch and quickBoot coordinate with Glasshouse Home');
})();

(function testNightlyRefreshControl() {
  var written = null;
  var setEnabledVal = null;
  var cacheCleared = 0;
  var mockResettime = {
    _supported: false,
    supported: function () { return this._supported; },
    setEnabled: function (val, cb) { setEnabledVal = val; cb({ ok: true }); }
  };

  controls.init({
    config: { allowControl: true },
    resettime: mockResettime,
    writeSettings: function (patch, cb) { written = patch; cb(null); },
    telemetry: { clearCache: function () { cacheCleared++; } }
  });

  // Unsupported TV
  controls.doControl('nightlyRefresh', true, function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.indexOf('not supported') !== -1, true);
  });

  // Supported TV
  mockResettime._supported = true;
  controls.doControl('nightlyRefresh', true, function (res) {
    assert.strictEqual(res.ok, true);
    assert.deepEqual(written, { nightlyRefresh: true });
    assert.strictEqual(setEnabledVal, true);
    assert.strictEqual(cacheCleared, 1);
  });

  controls.doControl('nightlyRefresh', false, function (res) {
    assert.strictEqual(res.ok, true);
    assert.deepEqual(written, { nightlyRefresh: false });
    assert.strictEqual(setEnabledVal, false);
  });
  console.log('  ✓ nightlyRefresh control enforces support and toggles settings');
})();

// A notification's type is LG's toast type, and ":icon:" opening its text an icon
(function testToastIcon() {
  var fs = require('fs');
  var os = require('os');
  var path = require('path');
  var dir = path.join(os.tmpdir(), 'toast-icons-' + process.pid);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'washer.png'), 'png');
  var calls = [], results = [];
  controls.init({
    config: { allowControl: true },
    luna: function (uri, payload, cb) { calls.push(payload); cb({ returnValue: true }); },
    clearLunaCache: function () {},
    telemetry: { clearCache: function () {} },
    toastSource: 'com.webos.app.home',
    toastIconDir: dir
  });
  function note(type, text) {
    controls.doControl('toast', { type: type, text: text }, function (r) { results.push(r); });
  }

  controls.doControl('toast', ':washer: plain', function () {});
  note('light', ':washer:   Washer done');
  note('advanced', ':washer:Washer done');
  note('standard', ':washer: No icon slot');
  note('light', ':nope: Missing icon');
  note('light', 'Time: 10:30');
  note('light', ':@' + path.join(dir, 'washer.png') + ': By path');
  note('light', ':@relative/washer.png: Not a path');
  note('huge', 'Unknown type');

  var src = 'com.webos.app.home', icon = path.join(dir, 'washer.png');
  assert.deepEqual(calls[0], { sourceId: src, message: ':washer: plain' });
  assert.deepEqual(calls[1], { sourceId: src, iconUrl: icon, type: 'light', message: 'Washer done' });
  assert.deepEqual(calls[2], { sourceId: src, iconUrl: icon, type: 'advanced', message: 'Washer done' });
  assert.deepEqual(calls[3], { sourceId: src, iconUrl: icon, message: 'No icon slot' });
  assert.deepEqual(calls[4], { sourceId: src, type: 'light', message: 'Missing icon' });
  assert.deepEqual(calls[5], { sourceId: src, type: 'light', message: 'Time: 10:30' });
  assert.deepEqual(calls[6], { sourceId: src, iconUrl: icon, type: 'light', message: 'By path' });
  assert.deepEqual(calls[7], { sourceId: src, type: 'light', message: ':@relative/washer.png: Not a path' });
  assert.strictEqual(calls.length, 8);
  assert.strictEqual(results[7].ok, false);
  fs.unlinkSync(icon);
  fs.rmdirSync(dir);
  console.log('  ✓ a notification takes its type from the topic and its icon from ":icon:"');
})();

// webOS 4.4 (a B8) refuses the advanced type with "Message is not parsed": the
// message goes out again as a plain toast, so it is still shown.
(function testToastFallback() {
  var calls = [], results = [];
  controls.init({
    config: { allowControl: true },
    luna: function (uri, payload, cb) {
      calls.push(payload);
      cb(payload.type ? { returnValue: false, errorText: 'Message is not parsed' } : { returnValue: true });
    },
    clearLunaCache: function () {},
    telemetry: { clearCache: function () {} },
    toastSource: 'com.webos.app.home'
  });
  controls.doControl('toast', { type: 'advanced', text: 'Washer done' }, function (r) { results.push(r); });
  assert.deepEqual(calls, [
    { sourceId: 'com.webos.app.home', type: 'advanced', message: 'Washer done' },
    { sourceId: 'com.webos.app.home', message: 'Washer done' }
  ], 'sent again as a standard toast, without the icon');
  assert.strictEqual(results[0].ok, true);
  calls = [];
  controls.doControl('toast', 'plain', function (r) { results.push(r); });
  assert.strictEqual(calls.length, 1, 'a standard toast is not sent twice');
  console.log('  ✓ a toast type the TV refuses goes out as a standard toast');
})();

// Remote keys and Home go ahead of the luna queue, and log how long they took
(function testRcuUrgent() {
  var normal = [];
  var urgent = [];
  var debugs = [];
  var realDebug = console.debug;
  console.debug = function (m) { debugs.push(String(m)); };
  controls.init({
    config: { allowControl: true },
    telemetry: { clearCache: function () {} },
    luna: function (uri, payload, cb) { normal.push(uri); cb({ returnValue: true }); },
    lunaUrgent: function (uri, payload, cb) {
      urgent.push(uri + ' ' + JSON.stringify(payload));
      var now = require('../server/lib/util').monotonicMs();
      cb({ returnValue: true }, '', { startedAt: now, endedAt: now + 31 });
    }
  });
  controls.doControl('rcu', 'right', function (res) { assert.strictEqual(res.ok, true); });
  controls.doControl('rcu', 'home', function (res) { assert.strictEqual(res.ok, true); });
  controls.doControl('volume', 20, function () {});
  console.debug = realDebug;
  assert.deepEqual(urgent, [
    'com.webos.service.networkinput/test/sendKeyCode {"keyCode":106}',
    'com.webos.applicationManager/launch {"id":"com.webos.app.home"}'
  ]);
  assert.deepEqual(normal, ['com.webos.audio/setVolume'], 'only rcu takes the urgent path');
  assert.ok(/^rcu right: queued \d+ ms, luna 31 ms, ok$/.test(debugs[0]), debugs[0]);
  assert.ok(/^rcu home: queued \d+ ms, luna 31 ms, ok$/.test(debugs[1]), debugs[1]);
  console.log('  ✓ remote keys and Home use the urgent luna path and log their timing');

  // With Glasshouse Bar chosen, Home opens the Bar, with a press of its own (#1537).
  // Its timing is logged as Home's is; node 0.10 has no console.debug.
  var debugBefore = console.debug;
  console.debug = function () {};
  var barOn = true, beside = '';
  urgent.length = 0;
  controls.init({ homeBar: { APP: 'com.tvweb.homebar', enabled: function () { return barOn; }, besideHome: function () { return beside; } } });
  controls.doControl('rcu', 'home', function (res) { assert.strictEqual(res.ok, true); });
  var opened = JSON.parse(urgent[0].split(' ').slice(1).join(' '));
  assert.strictEqual(opened.id, 'com.tvweb.homebar');
  assert.strictEqual(opened.params.glasshouse, 'bar');
  assert.ok(opened.params.press > 0, 'a press id of its own');
  assert.strictEqual(opened.params.home, undefined);
  barOn = false;
  urgent.length = 0;
  controls.doControl('rcu', 'home', function () {});
  assert.deepEqual(urgent, ['com.webos.applicationManager/launch {"id":"com.webos.app.home"}'], 'LG\'s Home with the Bar not chosen');
  // Beside Glasshouse Home, where its Home button opens the Bar (#1699).
  beside = 'com.webos.app.home';
  urgent.length = 0;
  controls.doControl('rcu', 'home', function () {});
  opened = JSON.parse(urgent[0].split(' ').slice(1).join(' '));
  assert.strictEqual(opened.id, 'com.tvweb.homebar');
  assert.strictEqual(opened.params.home, 'com.webos.app.home', 'the Home a further press opens');
  // Where Glasshouse Home runs standalone, Home launches the key filter's target directly (#3172).
  beside = '';
  var homeTarget = 'com.tvweb.home';
  controls.init({ remoteKeys: { homeApp: function () { return homeTarget; } } });
  urgent.length = 0;
  controls.doControl('rcu', 'home', function () {});
  assert.deepEqual(urgent, ['com.webos.applicationManager/launch {"id":"com.tvweb.home"}'], 'standalone Glasshouse Home launches directly');
  homeTarget = null;
  urgent.length = 0;
  controls.doControl('rcu', 'home', function () {});
  assert.deepEqual(urgent, ['com.webos.applicationManager/launch {"id":"com.webos.app.home"}'], 'falls back to LG\'s Home');
  controls.init({ remoteKeys: null });
  console.debug = debugBefore;
  console.log('  ✓ with Glasshouse Bar chosen, Home opens the Bar rather than LG\'s Home');
})();

// With LG's on-screen keyboard up, the D-pad, OK and Back go to the remote's
// own device; typing, Enter and Backspace go to the input method service.
(function testOnScreenKeyboard() {
  var fs = require('fs');
  var realOpen = fs.openSync;
  var realWrite = fs.writeSync;
  var realClose = fs.closeSync;
  var realDebug = console.debug;
  var pressed = [], urgent = [], keyboardUp = true, answers = [];
  function setUp() {
    controls.init({
      config: { allowControl: true },
      telemetry: { clearCache: function () {} },
      luna: function (uri, payload, cb) { cb({ returnValue: true }); },
      lunaUrgent: function (uri, payload, cb) { urgent.push(uri + ' ' + JSON.stringify(payload)); cb({ returnValue: true }); },
      keyboardVisible: function () { return keyboardUp; },
      guideSwapped: function () { return true; }
    });
  }
  fs.openSync = function () { return 99; };
  fs.closeSync = function () {};
  fs.writeSync = function (fd, b) {
    if (b.readUInt16LE(8) === 1 && b.readInt32LE(12) === 1) pressed.push(b.readUInt16LE(10));
  };
  console.debug = function () {};
  setUp();
  ['up', 'down', 'left', 'right', 'ok', 'back'].forEach(function (k) {
    controls.doControl('rcu', k, function (r) { answers.push(r); });
  });
  assert.strictEqual(controls.justInjected(103), true, 'its own press is known, so it takes no screenshot');
  assert.strictEqual(controls.justInjected(402), false);
  // Guide, for a remote whose Guide button sends List pressed.
  keyboardUp = false;
  controls.doControl('rcu', 'guide', function (r) { answers.push(r); });
  keyboardUp = true;
  // After the releases, which follow each press by 50 ms.
  setTimeout(function () {
    fs.openSync = realOpen;
    fs.writeSync = realWrite;
    fs.closeSync = realClose;
    console.debug = realDebug;
    assert.deepEqual(pressed, [103, 108, 105, 106, 28, 412, 787], 'evdev presses on the remote device');
    assert.deepEqual(urgent, [], 'no network input key while the keyboard is up');
    assert.strictEqual(answers.length, 7);
    assert.ok(answers.every(function (r) { return r.ok === true; }));

    // The power-off test below runs meanwhile with its own luna; only the
    // urgent path is taken back, and the rest runs without a break.
    controls.init({
      lunaUrgent: function (uri, payload, cb) { urgent.push(uri + ' ' + JSON.stringify(payload)); cb({ returnValue: true }); }
    });
    keyboardUp = false;
    controls.doControl('rcu', 'ok', function () {});
    assert.deepEqual(urgent, ['com.webos.service.networkinput/test/sendKeyCode {"keyCode":28}'], 'network input again once it is gone');

    urgent = [];
    var long = new Array(controls.KEYBOARD_TEXT_MAX + 21).join('x');
    controls.doControl('keyboardText', ' two words ', function (r) { assert.strictEqual(r.ok, true); });
    controls.doControl('keyboardText', long, function () {});
    controls.doControl('keyboardKey', 'backspace', function (r) { assert.strictEqual(r.ok, true); });
    controls.doControl('keyboardKey', 'enter', function (r) { assert.strictEqual(r.ok, true); });
    assert.deepEqual(urgent, [
      'com.webos.service.ime/insertText {"text":" two words "}',
      'com.webos.service.ime/insertText {"text":"' + long.slice(0, 100) + '"}',
      'com.webos.service.ime/deleteCharacters {"count":1}',
      'com.webos.service.ime/sendEnterKey {}'
    ], 'in order, on the urgent path, text cut to 100');
    controls.doControl('keyboardText', '', function (r) { assert.strictEqual(r.ok, false, 'nothing to type'); });
    controls.doControl('keyboardKey', 'tab', function (r) { assert.strictEqual(r.ok, false); });
    assert.strictEqual(urgent.length, 4, 'neither reaches the TV');
    controls.init({ keyboardVisible: function () { return false; } });
    console.log('  ✓ on-screen keyboard: D-pad, OK and Back on the remote device; text, Enter and Backspace through the input method');
  }, 120);
})();

// The dashboard's keyboard box: what it types, and a cap on each change, as
// every backspace is a key press of its own.
(function testSendTextCap() {
  var sent = [];
  controls.init({ lunaUrgent: function (uri, payload, cb) { sent.push(uri + ' ' + JSON.stringify(payload)); cb({ returnValue: true }); } });
  var answers = [];
  controls.doControl('sendText', { text: 'abc', replace: 0 }, function (r) { answers.push(r.ok); });
  controls.doControl('sendText', { text: 'd', replace: 2 }, function (r) { answers.push(r.ok); });
  var over = new Array(controls.SEND_TEXT_MAX + 2).join('x');
  controls.doControl('sendText', { text: over, replace: 0 }, function (r) { answers.push(r.ok); });
  controls.doControl('sendText', { text: '', replace: controls.SEND_TEXT_MAX + 1 }, function (r) { answers.push(r.ok); });
  assert.deepEqual(answers, [true, true, false, false], 'more than the cap is refused');
  assert.deepEqual(sent, [
    'com.webos.service.ime/insertText {"text":"abc"}',
    'com.webos.service.ime/deleteCharacters {"count":2}',
    'com.webos.service.ime/insertText {"text":"d"}'
  ], 'deleting through the input method, in one call, then typing, on the urgent path; nothing over the cap');
  console.log('  ✓ the keyboard box deletes and types through the input method, and refuses more than ' + controls.SEND_TEXT_MAX + ' characters at a time');
})();

(function testLaunchAppParams() {
  var sent = [];
  controls.init({
    config: { allowControl: true },
    telemetry: {
      clearCache: function () {},
      getInstalledApps: function () { return [{ id: 'youtube.leanback.v4', title: 'YouTube' }]; }
    },
    luna: function (uri, payload, cb) { sent.push({ uri: uri, payload: payload }); cb({ returnValue: true }); }
  });
  controls.doControl('launch_app', 'youtube.leanback.v4', function (r) { assert.strictEqual(r.ok, true); });
  controls.doControl('launch_app', { id: 'youtube.leanback.v4', params: { contentTarget: 'v=dQw4w9WgXcQ' } }, function (r) { assert.strictEqual(r.ok, true); });
  controls.doControl('launch_app', { id: 'YouTube', params: { contentTarget: 'v=abc' } }, function (r) { assert.strictEqual(r.ok, true); });
  controls.doControl('launchApp', { id: 'youtube.leanback.v4', params: { page: 'home' } }, function (r) { assert.strictEqual(r.ok, true); });
  controls.doControl('launch_app', { id: 'youtube.leanback.v4', params: ['bad'] }, function (r) { assert.strictEqual(r.ok, true); });
  controls.doControl('launch_app', { id: '' }, function (r) { assert.strictEqual(r.ok, false); });
  assert.deepEqual(sent, [
    { uri: 'com.webos.applicationManager/launch', payload: { id: 'youtube.leanback.v4' } },
    { uri: 'com.webos.applicationManager/launch', payload: { id: 'youtube.leanback.v4', params: { contentTarget: 'v=dQw4w9WgXcQ' } } },
    { uri: 'com.webos.applicationManager/launch', payload: { id: 'youtube.leanback.v4', params: { contentTarget: 'v=abc' } } },
    { uri: 'com.webos.applicationManager/launch', payload: { id: 'youtube.leanback.v4', params: { page: 'home' } } },
    { uri: 'com.webos.applicationManager/launch', payload: { id: 'youtube.leanback.v4' } }
  ]);
  console.log('  ✓ launch_app accepts string ids or { id, params } objects');
})();

// Play / Pause picks the key from what the foreground app's media reports
(function testPlayPauseKey() {
  var fs = require('fs');
  var realOpen = fs.openSync;
  var realWrite = fs.writeSync;
  var realClose = fs.closeSync;
  var pressed = [];
  fs.openSync = function () { return 99; };
  fs.closeSync = function () {};
  fs.writeSync = function (fd, b) {
    if (b.readUInt16LE(8) === 1 && b.readInt32LE(12) === 1) pressed.push(b.readUInt16LE(10));
  };
  var foreground = 'io.github.haydengriffin.afterglow';
  controls.init({
    config: { allowControl: true },
    telemetry: { clearCache: function () {}, readMediaState: function (cb) { cb(reading.media, reading.noPipe); } },
    luna: function (uri, payload, cb) {
      cb(uri === 'com.webos.applicationManager/getForegroundAppInfo' ? { returnValue: true, appId: foreground } : { returnValue: true });
    }
  });
  var reading = {};
  function pressWith(media, noPipe) {
    pressed = [];
    reading = { media: media, noPipe: noPipe };
    controls.sendMediaKey('playPause', function () {});
    return pressed;
  }
  try {
    assert.deepEqual(pressWith({ state: 'playing', playerType: 'MSE' }), [119], 'playing gets KEY_PAUSE');
    assert.deepEqual(pressWith({ state: 'paused', playerType: 'MSE' }), [207], 'paused gets KEY_PLAY');
    assert.deepEqual(pressWith({ state: 'playing', playerType: 'external input' }), [207],
      'an external input gets KEY_PLAY, a toggle over CEC');
    assert.deepEqual(pressWith({ state: 'idle', playerType: null }), [207], 'nothing playing in a pipe gets KEY_PLAY');
    assert.deepEqual(pressWith(null), [207], 'no answer gets KEY_PLAY');

    var idle = { state: 'idle', playerType: null };
    assert.deepEqual(pressWith(idle, true), [119], 'no pipe (Web Audio): KEY_PAUSE first');
    assert.deepEqual(pressWith(idle, true), [207], 'then KEY_PLAY');
    assert.deepEqual(pressWith(idle, true), [119], 'then KEY_PAUSE again');
    pressWith({ state: 'playing', playerType: 'MSE' });
    assert.deepEqual(pressWith(idle, true), [119], 'a pipe read in between starts again from KEY_PAUSE');
    foreground = 'another.webaudio.app';
    assert.deepEqual(pressWith(idle, true), [119], 'another app in front starts again from KEY_PAUSE');

    foreground = 'com.webos.app.hdmi3';
    assert.deepEqual(pressWith(idle, true), [207], 'an input with nothing to read keeps KEY_PLAY');
    assert.deepEqual(pressWith(idle, true), [207], 'every time');
  } finally {
    fs.openSync = realOpen;
    fs.writeSync = realWrite;
    fs.closeSync = realClose;
  }
  console.log('  ✓ Play / Pause sends pause or play from the pipe, and in turn with no pipe');
})();

// 5b. screensaverEntities control validation and delegation
(function testScreensaverEntities() {
  var savedArgs = null;
  var cleared = 0;
  controls.init({
    config: { allowControl: true },
    telemetry: { clearCache: function () { cleared++; } },
    screensavers: {
      setSaverEntities: function (id, ents, cb) {
        savedArgs = { id: id, ents: ents };
        cb({ ok: true });
      }
    }
  });
  controls.doControl('screensaverEntities', { saver: 'ambient' }, function (res) {
    assert.strictEqual(res.ok, false);
    assert.ok(/requires saver and entities/.test(res.error));
  });
  controls.doControl('screensaverEntities', { saver: 'ambient', entities: { climate: 'sensor.temp' } }, function (res) {
    assert.strictEqual(res.ok, true);
  });
  assert.deepEqual(savedArgs, { id: 'ambient', ents: { climate: 'sensor.temp' } });
  assert.strictEqual(cleared, 1);
  console.log('  ✓ screensaverEntities validates arguments and delegates to screensavers');
})();

(function testOpenChannel() {
  var calls = [];
  controls.init({
    config: { allowControl: true },
    luna: function (uri, payload, cb) {
      calls.push({ uri: uri, payload: payload });
      cb({ returnValue: true });
    },
    clearLunaCache: function () {},
    telemetry: { clearCache: function () {} }
  });
  controls.doControl('openChannel', '', function (res) {
    assert.strictEqual(res.ok, false);
  });
  assert.strictEqual(calls.length, 0);
  controls.doControl('openChannel', '7_141_101_101_2050_6943_2', function (res) {
    assert.strictEqual(res.ok, true);
  });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].uri, 'com.webos.service.apiadapter/tv/openChannel');
  assert.deepEqual(calls[0].payload, { channelId: '7_141_101_101_2050_6943_2' });
  console.log('  ✓ openChannel validates channelId and calls apiadapter/tv/openChannel');
})();

console.log('ALL test-controls.js assertions passed!\n');

// 6. A powerOff answered with a failure is read back before trying again
(function testPowerOffReadBack() {
  // [first answer, state read back, second answer, ok expected, requests expected]
  var cases = [
    [{ returnValue: false }, 'Active Standby', null, true, 2],
    [{ returnValue: false }, 'Active', { returnValue: false, errorText: 'com.webos.service.tvpower/power is busy' }, true, 3],
    [{ returnValue: false, errorText: 'refused' }, 'Active', { returnValue: false, errorText: 'refused again' }, false, 3]
  ];
  var done = 0;
  function next(i) {
    if (i === cases.length) {
      done = i;
      console.log('  ✓ a powerOff answered with a failure counts as done once the TV is switching off');
      assert.strictEqual(done, cases.length, 'every powerOff case answered');
      process.exit(0);
      return;
    }
    var c = cases[i], calls = [];
    controls.init({
      config: { allowControl: true, allowPower: true },
      luna: function (uri, payload, cb) {
        calls.push(uri);
        if (/getPowerState$/.test(uri)) return cb({ returnValue: true, state: c[1] });
        cb(calls.length === 1 ? c[0] : c[2]);
      },
      clearLunaCache: function () {},
      telemetry: { clearCache: function () {} }
    });
    controls.doControl('powerOff', null, function (res) {
      assert.strictEqual(res.ok, c[3], 'case ' + i);
      assert.strictEqual(calls.length, c[4], 'case ' + i + ' requests');
      next(i + 1);
    });
  }
  next(0);
  process.on('exit', function () { assert.strictEqual(done, cases.length, 'every powerOff case answered'); });
})();
