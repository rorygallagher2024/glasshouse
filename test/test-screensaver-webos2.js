/**
 * test/test-screensaver-webos2.js - webOS 2 (a 49UF850V on 2.2.3), whose
 * stock screen saver is a native program: custom screen savers are not held
 * back, sam is restarted to take a change of runner (it has no block and
 * release, and no nudge), and QtQuick imports newer than Qt 5.2's 2.2 are
 * put down to it.
 *
 * Its own suite: the restarts seen are module state.
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var path = require('path');
var child = require('child_process');
var mockEnv = require('./mocks/mock-env');

var APP = '/usr/palm/applications/com.webos.app.screensaver';
var STOCK_TYPE_FILE = '/var/lib/tvweb/screensaver-stock-type';
var STAGED_MAIN = '/var/lib/tvweb/screensaver/qml/main.qml';
var STAGED_SAVER = '/var/lib/tvweb/screensaver/qml/glasshouse-saver.qml';
var STOCK = '{"id":"com.webos.app.screensaver","type":"native_builtin","main":"screensaver"}';

var restarts = 0;
var mounted = false;
var samType = 'native_builtin';
child.execFile = function (file, args, opts, cb) {
  if (typeof opts === 'function') cb = opts;
  if (file === '/bin/mount') {
    mounted = true;
    env.files[path.join(APP, 'appinfo.json')] = '{"id":"com.webos.app.screensaver","type":"qml","main":"qml/main.qml"}';
    env.files[path.join(APP, '.tvweb-screensaver')] = 'clock';
  }
  if (file === '/bin/umount') {
    mounted = false;
    env.files[path.join(APP, 'appinfo.json')] = STOCK;
    env.files[path.join(APP, '.tvweb-screensaver')] = null;
  }
  // samrescan.restart: sam reads every manifest again.
  if (file === '/bin/sh' && /initctl restart sam/.test(String(args && args[1]))) {
    restarts++;
    samType = JSON.parse(env.files[path.join(APP, 'appinfo.json')]).type;
  }
  process.nextTick(function () { cb(null, '', ''); });
};

global.setTimeout = function (fn) { process.nextTick(fn); return 0; };

// webOS 2's sam: no blockSystemApp, and no configd to nudge it through.
var env = mockEnv.createMockEnv({
  files: {},
  luna: {
    'com.webos.applicationManager/getAppInfo': function () {
      return { returnValue: true, appInfo: { type: samType } };
    },
    'com.webos.applicationManager/blockSystemApp': { returnValue: false, errorText: 'Unknown method "blockSystemApp" for category "/"' },
    'com.webos.applicationManager/releaseBlockSystemApp': { returnValue: false, errorText: 'Unknown method "releaseBlockSystemApp" for category "/"' },
    'com.webos.service.config/getConfigs': { returnValue: false, errorText: 'Service does not exist: com.webos.service.config.' },
    'com.webos.service.tvpower/power/getPowerState': { returnValue: true, state: 'Active' },
    'com.webos.applicationManager/getForegroundAppInfo': { returnValue: true, appId: 'com.webos.app.hdmi1' },
    'com.webos.applicationManager/closeByAppId': { returnValue: true }
  }
});
env.files[STOCK_TYPE_FILE] = 'native_builtin';
env.files[path.join(APP, 'appinfo.json')] = STOCK;
env.install();

var screensavers = require('../server/lib/screensavers');
var samrescan = require('../server/lib/samrescan');

console.log('Running test-screensaver-webos2.js ...');

var config = { port: 8080, allowControl: true, allowExperimentalScreensavers: false };
samrescan.init({ luna: env.mockLuna, nudgeMs: 1, pollMs: 1 });
screensavers.init({ luna: env.mockLuna, config: config, webosVersion: '2.2.3' });

// Those that need a newer webOS than the TV has
function unavailable() {
  return screensavers.catalog().filter(function (e) {
    return e.problem && /needs webOS/.test(e.problem.en || String(e.problem));
  }).map(function (e) { return e.id; }).filter(function (id) { return id !== 'video'; }).sort();
}

process.nextTick(function () {
  assert.strictEqual(screensavers.experimental(), false, 'not experimental on webOS 2');
  assert.strictEqual(screensavers.heldBack(), false, 'offered without the experimental switch');
  console.log('  ✓ custom screen savers on webOS 2 are offered without the experimental switch');

  // The three drawn in 3D are too much for these TVs
  assert.deepEqual(unavailable(), ['fireworks', 'pelagia', 'tesseract']);
  console.log('  ✓ Pelagia, Fireworks and Tesseract cannot be picked on webOS 2');

  screensavers.setScreensaver('clock', 'dim', function (r) {
    assert.strictEqual(r.ok, true, r.error);
    assert.ok(mounted, 'ours is mounted over the app');
    assert.strictEqual(restarts, 1, 'sam restarted once');
    assert.strictEqual(samType, 'qml', 'sam took the QML runner');
    var staged = String(env.files[STAGED_SAVER]);
    var wrapper = String(env.files[STAGED_MAIN]);
    assert.ok(/Qt\.createComponent\("glasshouse-saver\.qml"\)/.test(wrapper), 'main.qml is the wrapper that loads the saver');
    assert.ok(/^import QtQuick 2\.0$/m.test(wrapper), 'the wrapper loads on Qt 5.2');
    assert.ok(/^import QtQuick 2\.2$/m.test(staged), 'QtQuick put down to 2.2');
    assert.ok(!/^import QtQuick 2\.[3-9]/m.test(staged), 'no newer QtQuick left');
    assert.ok(/^import Eos\.Window 0\.1$/m.test(staged), 'other imports left alone');
    console.log('  ✓ switching to one restarts sam and stages it, at QtQuick 2.2, under a wrapper with a fallback');

    screensavers.setScreensaver('stock', 'dim', function (s) {
      assert.strictEqual(s.ok, true, s.error);
      assert.ok(!mounted);
      assert.strictEqual(samType, 'native_builtin', 'sam back on LG\'s');
      assert.strictEqual(restarts, 2);
      console.log('  ✓ switching back to LG\'s restarts sam again');

      screensavers.init({ luna: env.mockLuna, config: config, webosVersion: '4.4.3' });
      env.files[STOCK_TYPE_FILE] = 'native_builtin';
      assert.strictEqual(screensavers.onByDefault(), false, 'non-QML stock savers before 10 are experimental');
      console.log('  ✓ other versions with a non-QML stock saver are left as they were');
      ['3.4.0', '4.4.3', '5.6.2', '9.2.2', '11.2.0'].forEach(function (v) {
        screensavers.init({ luna: env.mockLuna, config: config, webosVersion: v });
        assert.deepEqual(unavailable(), [], 'all offered on webOS ' + v);
      });
      console.log('  ✓ the 3D ones are still offered from webOS 3');
      env.restore();
    });
  });
});
