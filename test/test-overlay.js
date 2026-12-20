'use strict';
/**
 * test/test-overlay.js - unified overlay app preloading, legacy cleanup and launch proxy
 *
 * Strict ES5: runs on node 0.12.
 */
require('./fake-clock').install();
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var overlay = require('../server/lib/overlay');
var barPress = require('../server/lib/barpress');

console.log('Running test-overlay.js ...');

var tmp = path.join(os.tmpdir(), 'gh-overlay-' + process.pid + '-' + Date.now());
fs.mkdirSync(tmp);
fs.mkdirSync(path.join(tmp, 'com.tvweb.homebar'));
fs.mkdirSync(path.join(tmp, 'com.tvweb.settingsbar'));

var calls = [];
var appActions = [];
var wanted = true;
var tvOn = true;

function fakeLuna(uri, payload, cb) {
  calls.push({ uri: uri, payload: payload });
  if (cb) cb({ returnValue: true });
}

barPress.init({ luna: fakeLuna, foreground: function () { return 'com.webos.app.hdmi1'; }, retryAtMs: [100, 200] });

overlay.init({
  luna: fakeLuna,
  app: function (action, cb) { appActions.push(action); cb({ ok: true }); },
  wanted: function () { return wanted; },
  on: function () { return tvOn; },
  defaultMode: function () { return 'habar'; },
  appsDir: tmp,
  delaysMs: 20
});

// 1. modeFor maps logical bar IDs
assert.strictEqual(overlay.modeFor('com.tvweb.homebar'), 'homebar');
assert.strictEqual(overlay.modeFor('com.tvweb.habar'), 'habar');
assert.strictEqual(overlay.modeFor('com.tvweb.settingsbar'), 'settingsbar');
assert.strictEqual(overlay.modeFor('com.tvweb.inputbar'), 'inputbar');
assert.strictEqual(overlay.modeFor('netflix'), null);
assert.strictEqual(overlay.defaultMode(), 'habar');
console.log('  ✓ modeFor maps all four logical bar IDs');

// 2. manageApp keeps the shared app while any bar still wants it, removes when none do
overlay.manageApp('remove', function (r) {
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.kept, true);
  assert.deepEqual(appActions, []);
});
wanted = false;
overlay.manageApp('remove', function (r) {
  assert.strictEqual(r.ok, true);
  assert.deepEqual(appActions, ['remove']);
});
wanted = true;
overlay.manageApp('install', function (r) {
  assert.strictEqual(r.ok, true);
  assert.deepEqual(appActions, ['remove', 'install']);
});
console.log('  ✓ manageApp keeps shared overlay while wanted and removes when unused');

// 3. cleanupLegacy removes only installed legacy per-bar apps
calls = [];
overlay.cleanupLegacy(function (removed) {
  assert.deepEqual(removed.sort(), ['com.tvweb.homebar', 'com.tvweb.settingsbar']);
  assert.strictEqual(calls.length, 2);
  console.log('  ✓ cleanupLegacy removes only installed legacy bar apps');

  // 4. launchTarget proxies app launch and AirPlay launch
  calls = [];
  overlay.launchTarget({ id: 'netflix', params: { a: 1 } }, function (r) {
    assert.strictEqual(r.ok, true);
    assert.deepEqual(calls[0], { uri: 'com.webos.applicationManager/launch', payload: { id: 'netflix', params: { a: 1 } } });
    calls = [];
    overlay.launchTarget({ airplay: true }, function (r2) {
      assert.strictEqual(r2.ok, true);
      assert.strictEqual(calls[0].uri, 'airplay.service/showAirplayPage');
      overlay.launchTarget({ id: 'bad id!' }, function (r3) {
        assert.strictEqual(r3.ok, false);
        console.log('  ✓ launchTarget proxies app and AirPlay launches and rejects bad IDs');

        // 5. runningChanged preloads com.tvweb.overlay once when not running
        calls = [];
        overlay.runningChanged({ running: [] });
        setTimeout(function () {
          assert.strictEqual(calls.length, 1);
          assert.deepEqual(calls[0], { uri: 'com.webos.applicationManager/launch', payload: { id: 'com.tvweb.overlay', preload: 'full' } });
          console.log('  ✓ runningChanged preloads com.tvweb.overlay when wanted and stopped');
          try {
            fs.rmdirSync(path.join(tmp, 'com.tvweb.homebar'));
            fs.rmdirSync(path.join(tmp, 'com.tvweb.settingsbar'));
            fs.rmdirSync(tmp);
          } catch (e) {}
          console.log('ALL test-overlay.js assertions passed!\n');
          process.exit(0);
        }, 50);
      });
    });
  });
});
