'use strict';
/*
 * Tests preloading of Glasshouse Home's standalone app (com.tvweb.home) on
 * webOS 2-6 and webOS 7/10 TVs that run Home as its own app (#1698).
 */
require('./fake-clock').install();
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var home = require('../server/lib/home');
var runningApps = require('../server/lib/running');

function rmrf(p) {
  if (!fs.existsSync(p)) return;
  if (fs.statSync(p).isDirectory()) {
    fs.readdirSync(p).forEach(function (f) { rmrf(path.join(p, f)); });
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}

var tmp = path.join(os.tmpdir(), 'gh-home-preload-' + process.pid + '-' + Date.now());
fs.mkdirSync(tmp);
var launched = [];
var subs = [];

function FakeSub(uri) {
  this.uri = uri;
  this.handlers = {};
  subs.push(this);
}
FakeSub.prototype.start = function () {};
FakeSub.prototype.stop = function () {};
FakeSub.prototype.emit = function (msg) {
  if (this.handlers.message) this.handlers.message(msg);
};

function emitRunning(ids) {
  var list = ids.map(function (id) { return { id: id }; });
  subs.forEach(function (s) {
    if (s.uri === runningApps.URI) s.emit({ running: list });
  });
}

function luna(uri, params, cb) {
  if (uri === 'com.webos.applicationManager/launch') {
    launched.push(params);
    return cb({ returnValue: true });
  }
  if (uri === 'com.webos.applicationManager/getAppInfo') {
    return cb({ returnValue: true, appInfo: { id: params.id } });
  }
  if (uri === 'com.webos.service.settings/getSystemSettings') {
    return cb({ returnValue: true, settings: {} });
  }
  if (uri === 'com.webos.service.settings/setSystemSettings') {
    return cb({ returnValue: true });
  }
  if (uri === 'com.webos.applicationManager/getForegroundAppInfo') {
    return cb({ returnValue: true, appId: 'com.webos.app.livetv' });
  }
  cb({ returnValue: true });
}

function until(cond, ms, done) {
  var end = Date.now() + ms;
  (function poll() {
    if (cond()) return done();
    if (Date.now() > end) throw new Error('timed out waiting for condition');
    setTimeout(poll, 10);
  })();
}

// 1. Standalone TV (webOS 4.4.3): preloads com.tvweb.home when not running,
//    does not preload while running, and re-preloads after it closes.
runningApps.reset();
subs = [];
launched = [];
var stateListeners = [];
var liveState = {
  state: {
    onChange: function (fn) { stateListeners.push(fn); }
  }
};
function emitPower(on) {
  stateListeners.slice().forEach(function (fn) { fn({ group: 'power', key: 'screenOn', value: on }); });
}
function emitPowerState(state) {
  stateListeners.slice().forEach(function (fn) { fn({ group: 'power', key: 'state', value: state }); });
}
var saverLaunched = false;
fs.writeFileSync(path.join(tmp, 'home.json'), JSON.stringify({ enabled: true }));

home.init({
  stateDir: tmp,
  luna: luna,
  webosVersion: '4.4.3',
  liveState: liveState,
  Subscription: FakeSub,
  preloadDelayMs: 15,
  screensavers: { launchedShowing: function () { return saverLaunched; } },
  install: function (action, cb) { cb({ ok: true }); },
  setHomeKey: function (id, cb) { cb({ ok: true }); }
});
emitPower(true);

home.start(function () {
  // Running subscription reports com.tvweb.home is not running -> preloads it.
  emitRunning(['com.webos.app.livetv']);
  until(function () { return launched.length === 1; }, 1000, function () {
    assert.deepEqual(launched[0], { id: 'com.tvweb.home', preload: 'full', params: { preload: true } });
    console.log('  ✓ standalone Home preloads com.tvweb.home on start when not running');

    // While running, no extra preload fires.
    emitRunning(['com.webos.app.livetv', 'com.tvweb.home']);
    // When it closes, it preloads again.
    emitRunning(['com.webos.app.livetv']);
    until(function () { return launched.length === 2; }, 1000, function () {
      assert.deepEqual(launched[1], { id: 'com.tvweb.home', preload: 'full', params: { preload: true } });
      console.log('  ✓ standalone Home re-preloads com.tvweb.home after it closes');

      // Switching off, the TV closes Home while its state is still Active (a C1, webOS 6.5.3):
      // nothing is started then, and a switch-off that comes to nothing has Home loaded again.
      home.powerReply({ state: 'Active', processing: 'Request Power Off', onOff: 'off', reason: 'remoteKey' });
      emitRunning(['com.webos.app.livetv', 'com.tvweb.home']);
      emitRunning(['com.webos.app.livetv']);
      setTimeout(function () {
        assert.strictEqual(launched.length, 2, 'no preload while the TV is switching off');
        home.powerReply({ state: 'Active' });
        until(function () { return launched.length === 3; }, 1000, function () {
          console.log('  \u2713 standalone Home is not preloaded while the TV switches off, and is again if it stays on');
          launched.pop();
          afterSwitchOff();
        });
      }, 100);

      function afterSwitchOff() {
      // Starting or showing a screen saver defers preload until the TV is Active again (#3017).
      home.powerReply({ state: 'Active', processing: 'Request Screen Saver' });
      emitRunning(['com.webos.app.livetv', 'com.tvweb.home']);
      emitRunning(['com.webos.app.livetv']);
      setTimeout(function () {
        assert.strictEqual(launched.length, 2, 'no preload while a screen saver is starting');
        emitPowerState('Screen Saver');
        home.powerReply({ state: 'Screen Saver' });
        setTimeout(function () {
          assert.strictEqual(launched.length, 2, 'no preload while a screen saver is showing');
          emitPowerState('Active');
          home.powerReply({ state: 'Active' });
          until(function () { return launched.length === 3; }, 1000, function () {
            console.log('  ✓ standalone Home skips preload while a screen saver starts or shows, and resumes after');
            launched.pop();

            // Directly launched screen saver (tvpower stays Active) also defers preload.
            saverLaunched = true;
            emitRunning(['com.webos.app.livetv', 'com.tvweb.home']);
            emitRunning(['com.webos.app.livetv']);
            setTimeout(function () {
              assert.strictEqual(launched.length, 2, 'no preload while a directly launched screen saver shows');
              saverLaunched = false;
              until(function () { return launched.length === 3; }, 1000, function () {
                console.log('  ✓ standalone Home defers preload while a directly launched screen saver shows');
                launched.pop();
                afterSaver();
              });
            }, 60);
          });
        }, 60);
      }, 60);
      }

      function afterSaver() {
      // Power off stops preloading; power back on resumes.
      emitPower(false);
      emitRunning(['com.webos.app.livetv', 'com.tvweb.home']);
      emitRunning(['com.webos.app.livetv']);
      setTimeout(function () {
        assert.strictEqual(launched.length, 2, 'no preload while TV is off');
        emitPower(true);
        until(function () { return launched.length === 3; }, 1000, function () {
          assert.deepEqual(launched[2], { id: 'com.tvweb.home', preload: 'full', params: { preload: true } });
          console.log('  ✓ standalone Home skips preload while off and resumes on power-on');

          // 2. Non-standalone TV (webOS 9.2.2): never preloads com.tvweb.home.
          runningApps.reset();
          subs = [];
          launched = [];
          stateListeners = [];
          home.init({
            stateDir: tmp,
            luna: luna,
            webosVersion: '9.2.2',
            liveState: liveState,
            Subscription: FakeSub,
            preloadDelayMs: 15
          });
          emitPower(true);
          emitRunning(['com.webos.app.livetv']);
          setTimeout(function () {
            assert.strictEqual(launched.length, 0, 'non-standalone TV must not preload com.tvweb.home');
            console.log('  ✓ non-standalone TVs do not preload com.tvweb.home');

            // 3. home-app/index.html passes &preload=1 and home.html honours it.
            var appHtml = fs.readFileSync(path.join(__dirname, '../server/assets/home-app/index.html'), 'utf8');
            assert.ok(appHtml.indexOf("if (p.preload) out += '&preload=1';") !== -1, 'home-app passes preload=1');
            var homeHtml = fs.readFileSync(path.join(__dirname, '../server/assets/home.html'), 'utf8');
            assert.ok(homeHtml.indexOf('/[?&]preload=1/.test(location.search)') !== -1, 'home.html reads preload=1');
            assert.ok(homeHtml.indexOf('if (detail.preload) return;') !== -1, 'home.html ignores preload relaunch');
            console.log('  ✓ home-app/index.html forwards preload=1 and home.html stays idle until shown');

            playback();
          }, 60);
        });
      }, 60);
      }
    });
  });
});

// A B7 (#3034): successful background launches repeatedly disappear during
// playback. Drive the real timers on a fake clock, including the 10 min cap.
function playback() {
  runningApps.reset();
  subs = [];
  launched = [];
  stateListeners = [];
  var app = 'com.tvweb.home';
  function front(id) {
    stateListeners.forEach(function (fn) { fn({ group: 'application', key: 'app_id', value: id }); });
  }
  var delays = [1200, 1200, 5000, 30000, 120000, 600000, 600000, 1200];
  var start, guard;
  function launch(uri, params, cb) {
    if (uri !== 'com.webos.applicationManager/launch') return luna(uri, params, cb);
    assert.strictEqual(params.id, app);
    assert.strictEqual(params.preload, 'full');
    assert.strictEqual(Date.now() - start, delays.shift());
    cb({ returnValue: true });
    emitRunning(['netflix', app]);
    if (!delays.length) {
      clearTimeout(guard);
      rmrf(tmp);
      console.log('test-home-preload.js passed');
      return;
    }
    if (delays.length === 1) {
      // Home used normally: the next close should preload at the usual speed.
      front(app);
      front('netflix');
    }
    setTimeout(disappear, 25000);
  }
  function disappear() {
    start = Date.now();
    emitRunning(['netflix']);
    emitRunning(['netflix']);
  }
  home.init({
    stateDir: tmp, webosVersion: '3.9.0', readsHomeKey: function () { return true; },
    luna: launch, liveState: liveState, Subscription: FakeSub,
    install: function (action, cb) { cb({ ok: true }); }
  });
  emitPower(true);
  home.start(function () {
    front('netflix');
    guard = setTimeout(function () { assert.fail('preload probes must resume'); }, 1800000);
    disappear();
  });
}
