/* webOS 11 color shortcuts observe physical presses without changing LG's filters. */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var rk = require('../server/lib/remotekeys');
var dir = path.join(os.tmpdir(), 'glasshouse-colors-' + process.pid);
fs.mkdirSync(dir);
var watched = false, supported = true, launches = [], writes = [];
var native = true, shots = false, shotsWatched = false, taken = [];
var colors = ['red', 'green', 'yellow', 'blue'];
function luna(uri, payload, cb) {
  var reply = { returnValue: true };
  if (uri === 'com.webos.service.config/getConfigs') {
    reply.configs = {};
    if (native) reply.configs['com.webos.surfacemanager.keyFiltersCpp'] = [{ file: '/usr/lib/libappLaunch.so' }];
  } else if (uri === 'com.webos.settingsservice/getSystemSettings') {
    reply.settings = { mapping_info: [] };
  } else if (uri === 'com.webos.applicationManager/listApps') {
    reply.apps = [{ id: 'youtube.leanback.v4', title: 'YouTube', visible: true }];
  } else if (uri === 'com.webos.applicationManager/getAppInfo') {
    reply.returnValue = false;
  } else if (uri === 'com.webos.applicationManager/launch') {
    launches.push(payload.id + (payload.params ? ' ' + JSON.stringify(payload.params) : ''));
  } else {
    writes.push(uri);
    throw new Error('Unexpected write: ' + uri);
  }
  cb(reply);
}
function init() {
  rk.init({ luna: luna, stateDir: dir, filtersDir: path.join(dir, 'absent'),
    inputNames: { hdmi1: 'HDMI 1', hdmi2: 'HDMI 2', hdmi3: 'PS5', hdmi4: 'HDMI 4' },
    colorButtonsSupported: function () { return supported; },
    watchColorButtons: function (on) { watched = on; },
    screenshots: function () { return shots; }, takeScreenshot: function (id) { taken.push(id); },
    watchScreenshotKeys: function (on) { shotsWatched = on; },
    addons: { list: function () { return [{ id: 'board', title: 'Board', actions: [{ id: 'compact', label: { en: 'Compact' } }] }]; } } });
}
function set(key, action, id, cb) {
  rk.setRemoteKey(key, action, id, function (r) { assert.ok(r.ok, r.error); cb(); });
}
function configure(index, cb) {
  if (index === colors.length) return cb();
  set(colors[index], 'open', 'com.webos.app.hdmi' + (index + 1), function () { configure(index + 1, cb); });
}
// A screenshot is taken from the remote's own press (handleScreenshotKey), only while they are switched on.
function screenshots(cb) {
  var shot = 'capture:DISPLAY:1920x1080';
  rk.setRemoteKey('blue', 'open', shot, function (r) {
    assert.strictEqual(r.ok, false, 'not while screenshots are off');
    shots = true;
    rk.getRemoteKeys(function (keys) {
      assert.ok(keys.choices.some(function (c) { return c.id === shot; }), 'offered once they are on');
      assert.ok(!keys.keys[0].noCapture);
      set('blue', 'open', shot, function () {
        assert.strictEqual(shotsWatched, true);
        rk.handleColorButton('blue', 401);
        rk.handleScreenshotKey(400);
        assert.deepEqual(taken, []);
        rk.handleScreenshotKey(401);
        assert.deepEqual(taken, [shot]);
        assert.strictEqual(launches.length, 3, 'nothing is opened');
        init();
        rk.startColorButtons();
        assert.strictEqual(shotsWatched, true, 'followed again after a restart of the server');
        shots = false;
        rk.screenshotsChanged(false, function (off) {
          assert.ok(off.ok, off.error);
          assert.strictEqual(shotsWatched, false);
          rk.handleScreenshotKey(401);
          assert.strictEqual(taken.length, 1);
          assert.strictEqual(fs.existsSync(path.join(dir, 'remotekeys.json')), false, 'the key is LG\'s again');
          cb();
        });
      });
    });
  });
}

init();
rk.getRemoteKeys(function (r) {
  assert.deepEqual(r.keys.map(function (k) { return k.key; }), colors);
  r.keys.forEach(function (k) {
    assert.strictEqual(k.observedColor, true);
    assert.strictEqual(k.noNothing, true);
    assert.strictEqual(k.noScreenOff, true);
  });
  configure(0, function () {
    assert.strictEqual(watched, true, 'worker runs independently of MQTT');
    colors.forEach(function (key, i) {
      rk.handleColorButton(key, 398 + i);
      rk.handleColorButton(key, 18874385 + i);
    });
    rk.handleColorButton('netflix', 1037);
    rk.handleColorButton('red', 401);
    assert.deepEqual(launches, colors.map(function (_, i) { return 'com.webos.app.hdmi' + (i + 1); }));
    assert.deepEqual(writes, [], 'no native library, LG mapping or filter chain is changed');
    rk.setRemoteKey('red', 'nothing', '', function (r) {
      assert.strictEqual(r.ok, false, 'observation cannot suppress LG handling');
      rk.setRemoteKey('red', 'open', 'action:screenOff', function (r) {
        assert.strictEqual(r.ok, false, 'only offered launch targets are allowed');
        init();
        assert.strictEqual(watched, false);
        rk.startColorButtons();
        assert.strictEqual(watched, true, 'persisted assignments restart the worker');
        launches = [];
        rk.handleColorButton('yellow', 400);
        assert.deepEqual(launches, ['com.webos.app.hdmi3']);
        set('red', 'open', 'youtube.leanback.v4', function () {
          rk.handleColorButton('red', 398);
          assert.strictEqual(launches[1], 'youtube.leanback.v4');
          set('red', 'open', 'addon:board:compact', function () {
          rk.handleColorButton('red', 398);
          assert.strictEqual(launches[2], 'com.tvweb.addon.board {"action":"compact"}', 'an add-on opens with its action');
          set('red', 'lg', '', function () {
            rk.handleColorButton('red', 398);
            assert.strictEqual(launches.length, 3, 'As LG has it stops the shortcut immediately');
            rk.restore(function (ok) {
              assert.strictEqual(ok, true);
              assert.strictEqual(watched, false);
              assert.strictEqual(fs.existsSync(path.join(dir, 'remotekeys.json')), false);
              rk.handleColorButton('green', 399);
              assert.strictEqual(launches.length, 3);
              screenshots(function () {
              supported = false;
              init();
              rk.getRemoteKeys(function (r) {
                assert.strictEqual(r.supported, false, 'no colors without an input reader');
                supported = true; native = false;
                init(); rk.startColorButtons();
                assert.strictEqual(watched, false, 'older TVs keep their existing filter strategy');
                fs.readdirSync(dir).forEach(function (file) { fs.unlinkSync(path.join(dir, file)); });
                fs.rmdirSync(dir);
                console.log('test-remotekeys-colors.js passed');
              });
              });
            });
          });
          });
        });
      });
    });
  });
});
