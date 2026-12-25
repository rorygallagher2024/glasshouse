/**
 * test/test-remotekeys-relay.js - The Magic Remote's buttons on webOS 2, which
 * has no key filters: those that are set are held back by lib/homerelay, and
 * the server does what each was set to.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var rk = require('../server/lib/remotekeys');

console.log('Running test-remotekeys-relay.js ...');

var dir = path.join(os.tmpdir(), 'glasshouse-relaykeys-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
var reads = 0;
var held = [], launches = [], installed = [], settings = [], offered = true, pressCloses = false, guideApp = '';

function luna(uri, payload, cb) {
  var reply = { returnValue: true };
  if (uri === 'com.webos.applicationManager/listApps') {
    reply.apps = [{ id: 'youtube.leanback.v4', title: 'YouTube', visible: true }];
  } else if (uri === 'com.webos.applicationManager/getAppInfo') {
    reply.returnValue = false;
  } else if (uri === 'com.webos.applicationManager/launch') {
    launches.push(payload);
  } else if (uri === 'com.webos.service.tvpower/power/getPowerState') {
    reply.state = 'Active';
  } else if (uri === 'com.webos.service.tvpower/power/turnOffScreen') {
    settings.push('off');
  } else if (uri === 'com.webos.service.settings/getSystemSettings') {
    reply.settings = { backlight: '50' };
  } else if (uri === 'com.webos.service.settings/setSystemSettings') {
    settings.push(payload.settings.backlight);
  } else if (uri === 'com.webos.appInstallService/dev/remove') {
    installed.push('uninstall ' + payload.id);
  } else {
    throw new Error('Unexpected call: ' + uri);
  }
  cb(reply);
}
function app(name) {
  return function (action, cb) { installed.push(action + ' ' + name); cb({ ok: true }); };
}
function init() {
  rk.init({ luna: luna, stateDir: dir, filtersDir: path.join(dir, 'absent'), inputNames: { hdmi1: 'HDMI 1' },
    relay: { offered: function () { return offered; }, hold: function (codes) { held = codes; }, opensSettings: function () { reads++; } },
    inputBarApp: app('input'), settingsBarApp: app('settings'), haBarApp: app('ha'), homeBarApp: app('home'),
    haBarAllowed: function () { return true; }, settingsBarAllowed: function () { return true; },
    inputBarPressCloses: function () { return pressCloses; },
    homeGuide: function () { return !!guideApp; }, homeGuideApp: function () { return guideApp; } });
}
function set(key, action, id, cb) {
  rk.setRemoteKey(key, action, id, function (r) { assert.ok(r.ok, key + ': ' + r.error); cb(); });
}
function press(code) { rk.relayKey(code, true); rk.relayKey(code, false); }

function offeredToo(next) {
  rk.getRemoteKeys(function (r) {
    assert.ok(r.supported && r.magicOnly && r.native, 'offered, for the Magic Remote only');
    var keys = r.keys.map(function (k) { return k.key; });
    ['guide', 'input', 'settings', 'red', 'channelup', 'voice'].forEach(function (k) {
      assert.ok(keys.indexOf(k) !== -1, k + ' is offered');
    });
    ['netflix', 'num1', 'kbdF1'].forEach(function (k) { assert.strictEqual(keys.indexOf(k), -1, k + ' is not'); });
    r.keys.forEach(function (k) {
      ['noNothing', 'noScreenOff', 'observedColor', 'observedChannel', 'guideInputs', 'nativeInput', 'hold'].forEach(function (f) {
        assert.strictEqual(k[f], undefined, k.key + ' has no webOS 11 limit: ' + f);
      });
    });
    var ids = r.choices.map(function (c) { return c.id; });
    ['com.tvweb.inputbar', 'com.tvweb.settingsbar', 'com.tvweb.habar', 'com.tvweb.homebar', 'com.webos.app.hdmi1',
      'youtube.leanback.v4', 'action:screenOff'].forEach(function (id) { assert.ok(ids.indexOf(id) !== -1, id + ' can be chosen'); });
    assert.strictEqual(ids.indexOf('action:appSwitcher'), -1, 'no app switcher');
    assert.strictEqual(ids.indexOf('action:homeGuide'), -1, 'no guide without a playlist');
    next();
  });
}

function bars(next) {
  set('input', 'open', 'com.tvweb.inputbar', function () {
    set('settings', 'open', 'com.tvweb.settingsbar', function () {
      assert.deepEqual(installed, ['install input', 'install settings'], 'each bar\'s app is put on the TV');
      assert.deepEqual(held.slice().sort(), [139, 241], 'and only those buttons are held back');
      assert.ok(rk.opensInputBar() && rk.opensSettingsBar());
      press(241);
      press(139);
      assert.strictEqual(launches.length, 2, 'one launch for each press, none for the release');
      assert.strictEqual(launches[0].id, 'com.tvweb.inputbar');
      assert.ok(launches[0].params.press > 0 && launches[0].params.pressCloses === undefined);
      assert.strictEqual(launches[1].id, 'com.tvweb.settingsbar');
      assert.strictEqual(launches[1].params.glasshouse, 'bar');
      assert.strictEqual(reads, 1, 'the settings are read from that press on');
      assert.ok(launches[1].params.press > 0, 'numbered, so the page can tell a new press');
      rk.relayKey(362, true);
      assert.strictEqual(launches.length, 2, 'a button not set opens nothing');
      pressCloses = true;
      press(241);
      assert.strictEqual(launches[2].params.pressCloses, true, 'a further press closes it where that is chosen');
      next();
    });
  });
}

function others(next) {
  launches = [];
  set('red', 'nothing', '', function () {
    press(398);
    assert.deepEqual(launches, [], 'nothing does nothing');
    assert.ok(held.indexOf(398) !== -1, 'but LG does not have it either');
    set('blue', 'open', 'youtube.leanback.v4', function () {
      press(401);
      assert.deepEqual(launches, [{ id: 'youtube.leanback.v4' }]);
      set('green', 'open', 'action:screenOff', function () {
        press(399);
        assert.deepEqual(settings, ['off']);
        set('channelup', 'open', 'action:brightnessUp', function () {
          press(402);
          press(402);
          assert.strictEqual(settings.length, 3, 'quick presses each count');
          rk.setRemoteKey('netflix', 'open', 'youtube.leanback.v4', function (r) {
            assert.ok(!r.ok, 'a button that is not offered is refused');
            next();
          });
        });
      });
    });
  });
}

function guide(next) {
  guideApp = 'com.tvweb.iptv';
  launches = [];
  set('guide', 'open', 'action:homeGuide', function () {
    press(362);
    assert.strictEqual(launches[0].id, 'com.tvweb.iptv');
    assert.strictEqual(launches[0].params.glasshouse, 'guide');
    next();
  });
}

function back(next) {
  installed = [];
  set('input', 'lg', '', function () {
    assert.deepEqual(installed, ['remove input'], 'its app goes with the last button that opens it');
    assert.strictEqual(held.indexOf(241), -1, 'and LG has the button again');
    // A restart takes the same buttons.
    var before = held.slice().sort();
    held = [];
    init();
    rk.startRelayKeys();
    assert.deepEqual(held.slice().sort(), before);
    // Uninstalled: every button back, and nothing kept.
    rk.restore(function (ok) {
      assert.strictEqual(ok, true);
      assert.deepEqual(held, []);
      assert.deepEqual(installed.slice(1), ['uninstall com.tvweb.settingsbar'], 'the bar a button still opened goes too');
      assert.ok(!fs.existsSync(path.join(dir, 'remotekeys.json')));
      next();
    });
  });
}

function elsewhere() {
  offered = false;
  init();
  held = null;
  rk.startRelayKeys();
  assert.strictEqual(held, null, 'not used on any other TV');
  console.log('All remote relay key tests passed!');
}

init();
offeredToo(function () { bars(function () { others(function () { guide(function () { back(elsewhere); }); }); }); });
