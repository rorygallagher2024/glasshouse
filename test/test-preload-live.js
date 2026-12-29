/**
 * test/test-preload-live.js - Where configd has an app off and the preload
 * manager has it on (OLED55B46LA, webOS 11.2.0), the app is offered, and can
 * be switched off and back.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var preload = require('../server/lib/preload');

console.log('Running test-preload-live.js ...');

var config = [
  { id: 'youtube.leanback.v4', isEnabled: false, requiredMemory: 135 },
  { id: 'netflix', isEnabled: false, requiredMemory: 100 },
  { id: 'airplay', isEnabled: false, requiredMemory: 50 },
  { id: 'yandex.alice', isEnabled: false, requiredMemory: 50 },
  { id: 'com.webos.app.hdmi1', isEnabled: true, requiredMemory: 40 }
];
var policy = { 'youtube.leanback.v4': true, netflix: true, airplay: false, 'yandex.alice': true, 'com.webos.app.hdmi1': true };

function luna(uri, params, cb) {
  var r = { returnValue: true };
  if (uri === 'com.webos.service.config/getConfigs') {
    r.configs = {};
    r.configs[preload.KEY] = JSON.parse(JSON.stringify(config));
  } else if (uri === 'com.webos.service.config/setConfigs') {
    config = JSON.parse(JSON.stringify(params.configs[preload.KEY]));
  } else if (uri === 'com.webos.service.preloadmanager/getPreloadPolicy') {
    r.applications = Object.keys(policy).map(function (id) {
      return { id: id, isEnabled: policy[id], isAllowed: id !== 'yandex.alice' };
    });
  } else if (uri === 'com.webos.service.preloadmanager/setPreloadPolicy') {
    policy[params.application.id] = params.application.isEnabled;
  } else if (uri === 'com.webos.applicationManager/listApps') {
    r.apps = config.map(function (e) { return { id: e.id, title: e.id }; });
  }
  process.nextTick(function () { cb(r); });
}

var dir = path.join(os.tmpdir(), 'preload-live-' + process.pid);
fs.mkdirSync(dir);
preload.init({ luna: luna, stateDir: dir });
var before = JSON.stringify(config);
var finished = false;

function ids(r) { return r.apps.map(function (a) { return a.id + (a.off ? ':off' : ''); }); }

preload.getPreload(function (r) {
  assert.deepEqual(ids(r), ['netflix', 'youtube.leanback.v4']);
  console.log('  ✓ apps only the preload manager has on are offered, not AirPlay, inputs or ones it does not allow');
  preload.setPreloadOff('youtube.leanback.v4', true, function (r2) {
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(policy['youtube.leanback.v4'], false);
    // The next switch-on enables it again, and the server sends it off again.
    policy['youtube.leanback.v4'] = true;
    preload.reapply(function () {
      assert.strictEqual(policy['youtube.leanback.v4'], false);
      preload.getPreload(function (r3) {
        assert.deepEqual(ids(r3), ['netflix', 'youtube.leanback.v4:off']);
        console.log('  ✓ switched off, it is off in the preload manager, and again at the next start');
        preload.setPreloadOff('youtube.leanback.v4', false, function (r4) {
          assert.strictEqual(r4.ok, true);
          assert.strictEqual(policy['youtube.leanback.v4'], true);
          assert.strictEqual(JSON.stringify(config), before, 'configd is as it was');
          preload.getPreload(function (r5) {
            assert.deepEqual(ids(r5), ['netflix', 'youtube.leanback.v4']);
            finished = true;
            fs.unlinkSync(path.join(dir, 'preload.json'));
            fs.rmdirSync(dir);
            console.log('  ✓ switched back, the preload manager has it on again and configd is as it was');
            console.log('ALL test-preload-live.js assertions passed!\n');
          });
        });
      });
    });
  });
});
process.on('exit', function (code) { if (!code) assert.ok(finished, 'the test did not finish'); });
