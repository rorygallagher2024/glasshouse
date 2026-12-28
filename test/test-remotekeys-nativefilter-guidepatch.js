/**
 * test/test-remotekeys-nativefilter-guidepatch.js - Checks that enabling the
 * webOS 11 native key filter removes active lib/guidepatch.js bind-mounts and
 * channel override files (deferring compositor restarts while Live TV or a VDEC
 * decoder is active, #2422) so fail-open presses go straight to LG.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var rk = require('../server/lib/remotekeys');
var nkf = require('../server/lib/nativekeyfilter');
var guidePatch = require('../server/lib/guidepatch');
var util = require('../server/lib/util');

console.log('Running test-remotekeys-nativefilter-guidepatch.js ...');

var dir = path.join('/tmp', 'gh-rknf-gp-' + process.pid + '-' + Date.now());
var stateDir = path.join(dir, 'state');
var profileDir = path.join(dir, 'profile');
fs.mkdirSync(dir);
fs.mkdirSync(stateDir);
fs.mkdirSync(profileDir);

var fakeSo = path.join(dir, 'libglasshouse-keys.so');
var cfgPath = path.join(dir, 'keyfilter.bin');
var sockPath = path.join(dir, 'kf.sock');
fs.writeFileSync(fakeSo, util.toBuffer('FAKE-NATIVE-SO-GP'));

var appLib = path.join(dir, 'libappLaunch.so.1');
var uiLib = path.join(dir, 'libsystemUI.so.1');
var preLib = path.join(dir, 'libpreProcess.so.1');
var picker = '{"id": "com.webos.app.quickinputpicker"}\0';

function sha(b) { return crypto.createHash('sha256').update(b).digest('hex'); }
function copy(v) { return JSON.parse(JSON.stringify(v)); }

function makeApp(guide, input, settings) {
  var b = util.allocBuffer(80);
  b.fill(7);
  if (guide) b.fill(0xaa, 8, 12);
  if (settings) b.fill(0xbb, 12, 16);
  var text = input ? '{"id": "' + input + '"}' : picker;
  while (text.length < picker.length) text += '\0';
  util.toBuffer(text, 'binary').copy(b, 20);
  return b;
}

function makeUi(bar) {
  var b = util.allocBuffer(64);
  b.fill(9);
  if (bar) b.fill(0xcc, 40, 44);
  return b;
}

function makePre(channel) {
  var b = util.allocBuffer(40);
  b.fill(5);
  util.toBuffer(channel ? 'tvwebBlocks' : 'blockedKeys', 'binary').copy(b, 4);
  util.toBuffer(channel ? 'tvwebBlocks' : 'blockedKeys', 'binary').copy(b, 20);
  return b;
}

var appPlain = makeApp(false, '');
var uiPlain = makeUi(false);
var prePlain = makePre(false);
var renamed = { was: '626c6f636b65644b657973', now: '7476776562426c6f636b73' };

guidePatch.LIBRARIES.appLaunch.builds[sha(appPlain)] = {
  tv: 'test TV',
  sets: {
    guide: [{ at: 8, was: '07070707', now: 'aaaaaaaa' }],
    settings: [{ at: 12, was: '07070707', now: 'bbbbbbbb' }]
  },
  picker: { at: 20, was: util.toBuffer(picker, 'binary').toString('hex') }
};
guidePatch.LIBRARIES.systemUI.builds[sha(uiPlain)] = {
  tv: 'test TV',
  sets: { bar: [{ at: 40, was: '09090909', now: 'cccccccc' }] }
};
guidePatch.LIBRARIES.preProcess.builds[sha(prePlain)] = {
  tv: 'test TV',
  sets: { channel: [{ at: 4, was: renamed.was, now: renamed.now }, { at: 20, was: renamed.was, now: renamed.now }] }
};

var tv;
var stacks;
var execs;
var inChainAtExec;
var restarts;

function writeLibraries(appBuf, uiBuf, preBuf) {
  fs.writeFileSync(appLib, appBuf);
  fs.writeFileSync(uiLib, uiBuf);
  fs.writeFileSync(preLib, preBuf);
}

var realApp, realUi, realPre;
writeLibraries(appPlain, uiPlain, prePlain);
realApp = fs.realpathSync(appLib);
realUi = fs.realpathSync(uiLib);
realPre = fs.realpathSync(preLib);

function stackOf(file) {
  var real = fs.realpathSync(file);
  if (real === realApp) return stacks.app;
  if (real === realUi) return stacks.ui;
  if (real === realPre) return stacks.pre;
  throw new Error('unexpected library ' + file);
}

function plainOf(file) {
  var real = fs.realpathSync(file);
  if (real === realApp) return appPlain;
  if (real === realUi) return uiPlain;
  return prePlain;
}

function resetState() {
  tv = {
    configs: {
      'com.webos.surfacemanager.keyFiltersCpp': [
        { handler: 'handleKeyBlockByApp', file: '/usr/lib/libpreProcess.so' },
        { handler: 'handleHotkeys', file: '/usr/lib/libappLaunch.so' }
      ],
      'com.webos.keyaction.tvGuide': { action: 'launch', id: 'com.webos.app.livemenu' }
    },
    mapping: [{ netflix: { launch_param: null, app_id: 'netflix', isActive: true } }],
    profile: {},
    foreground: '',
    video: [],
    allowNativeKf: false,
    homeOpensBar: true,
    failSetChain: false
  };
  stacks = { app: [], ui: [], pre: [] };
  execs = [];
  inChainAtExec = [];
  restarts = 0;
  writeLibraries(appPlain, uiPlain, prePlain);
  util.unlinkQuiet(path.join(profileDir, 'glasshouse_keys.json'));
  util.unlinkQuiet(path.join(stateDir, 'remotekeys.json'));
  util.unlinkQuiet(path.join(stateDir, 'remotekeys-lg.json'));
}

function luna(uri, params, cb) {
  var r = { returnValue: true };
  if (uri === 'com.webos.service.config/getConfigs') {
    r.configs = {};
    params.configNames.forEach(function (n) {
      if (tv.configs[n] !== undefined) r.configs[n] = copy(tv.configs[n]);
    });
  } else if (uri === 'com.webos.service.config/setConfigs') {
    if (tv.failSetChain && params.configs && params.configs['com.webos.surfacemanager.keyFiltersCpp'] !== undefined) {
      return cb({ returnValue: false, errorText: 'refused' });
    }
    Object.keys(params.configs).forEach(function (n) {
      tv.configs[n] = copy(params.configs[n]);
    });
  } else if (uri === 'com.webos.settingsservice/getSystemSettings') {
    r.settings = { mapping_info: copy(tv.mapping) };
  } else if (uri === 'com.webos.settingsservice/setSystemSettings') {
    if (params.settings && params.settings.mapping_info) tv.mapping = copy(params.settings.mapping_info);
  } else if (uri === 'com.webos.applicationManager/getForegroundAppInfo') {
    r.appId = tv.foreground;
  } else if (uri === 'com.webos.service.videooutput/getStatus') {
    r.video = copy(tv.video);
  } else if (uri === 'com.webos.service.systemprofile/debug/rescan') {
    try {
      var data = JSON.parse(fs.readFileSync(path.join(profileDir, 'glasshouse_keys.json'), 'utf8'));
      tv.profile = copy(data);
    } catch (e) {
      tv.profile = {};
    }
  } else if (uri === 'com.webos.service.systemprofile/getProfiles') {
    r.profiles = {};
    (params.names || []).forEach(function (n) {
      if (tv.profile[n] !== undefined) r.profiles[n] = copy(tv.profile[n]);
    });
  } else if (uri === 'com.webos.applicationManager/listApps') {
    r.apps = [{ id: 'youtube.leanback.v4', title: 'YouTube', visible: true }];
  } else if (uri === 'com.webos.applicationManager/getAppInfo') {
    r.returnValue = params.id === 'com.webos.app.quickinputpicker';
  }
  cb(r);
}

function initRk() {
  rk.init({
    luna: luna,
    stateDir: stateDir,
    filtersDir: path.join(dir, 'no-js-filters'),
    keyTablePath: path.join(dir, 'no-keytable'),
    guideLibrary: appLib,
    systemUiLibrary: uiLib,
    preProcessLibrary: preLib,
    profileOverrideDir: profileDir,
    profileWaitMs: 300,
    profilePollMs: 5,
    guideMounts: function (file) { return stackOf(file).length; },
    guideExec: function (file, args, o, cb) {
      execs.push(file);
      inChainAtExec.push(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']));
      if (file === 'mount') {
        var b = fs.readFileSync(args[1]);
        stackOf(args[2]).push(b);
        fs.writeFileSync(args[2], b);
      } else if (file === 'umount') {
        var left = stackOf(args[1]);
        left.pop();
        fs.writeFileSync(args[1], left.length ? left[left.length - 1] : plainOf(args[1]));
      }
      cb(null);
    },
    compositorRestarted: function () { restarts++; },
    nativeKeyFilterBin: fakeSo,
    nativeKeyFilterConfig: cfgPath,
    nativeKeyFilterSock: sockPath,
    nativeKeyFilterAllowed: function () { return tv.allowNativeKf === true; },
    webosVersion: '11.2.0',
    homeOpensBar: function () { return tv.homeOpensBar; },
    homeGuide: function () { return true; },
    homeGuideApp: function () { return 'com.tvweb.iptv'; },
    inputBarApp: function (action, cb) { cb({ ok: true }); },
    homeBarApp: function (action, cb) { cb({ ok: true }); },
    settingsBarApp: function (action, cb) { cb({ ok: true }); }
  });
}

function seedMountedGuidePatch() {
  fs.writeFileSync(path.join(stateDir, 'remotekeys.json'), JSON.stringify({
    keys: {
      guide: 'action:homeGuide',
      input: 'youtube.leanback.v4',
      settings: 'com.tvweb.settingsbar',
      channelup: 'nothing'
    }
  }));
  var appPatched = makeApp(true, 'youtube.leanback.v4', true);
  var uiPatched = makeUi(true);
  var prePatched = makePre(true);
  writeLibraries(appPatched, uiPatched, prePatched);
  stacks.app = [appPatched];
  stacks.ui = [uiPatched];
  stacks.pre = [prePatched];
  fs.writeFileSync(path.join(profileDir, 'glasshouse_keys.json'), JSON.stringify({ tvwebBlocks: [402] }));
  tv.profile = { tvwebBlocks: [402] };
}

function until(cond, limitMs, done) {
  var end = Date.now() + limitMs;
  (function poll() {
    if (cond()) return done();
    if (Date.now() >= end) return done(new Error('timed out waiting for condition'));
    setTimeout(poll, 10);
  })();
}

function cleanup(err) {
  nkf.stop();
  delete guidePatch.LIBRARIES.appLaunch.builds[sha(appPlain)];
  delete guidePatch.LIBRARIES.systemUI.builds[sha(uiPlain)];
  delete guidePatch.LIBRARIES.preProcess.builds[sha(prePlain)];
  try {
    [stateDir, profileDir, dir].forEach(function (d) {
      fs.readdirSync(d).forEach(function (f) { try { fs.unlinkSync(path.join(d, f)); } catch (e) {} });
      fs.rmdirSync(d);
    });
  } catch (e) {}
  if (err) throw err;
  console.log('test-remotekeys-nativefilter-guidepatch.js passed');
}

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }

step('no compositor restart when guidepatch is not mounted', function (next) {
  resetState();
  tv.allowNativeKf = true;
  initRk();
  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), true);
    assert.deepEqual(execs, []);
    assert.strictEqual(restarts, 0);
    next();
  });
});

step('enabling native key filter unmounts active guidepatch after installing the plugin', function (next) {
  resetState();
  seedMountedGuidePatch();
  tv.allowNativeKf = true;
  initRk();
  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), true);
    assert.deepEqual(execs, ['umount', 'umount', 'umount', 'systemctl']);
    assert.deepEqual(inChainAtExec, [true, true, true, true], 'plugin must be in chain before guidepatch is removed');
    assert.strictEqual(restarts, 1);
    assert.strictEqual(stacks.app.length, 0);
    assert.strictEqual(stacks.ui.length, 0);
    assert.strictEqual(stacks.pre.length, 0);
    assert.strictEqual(fs.existsSync(path.join(profileDir, 'glasshouse_keys.json')), false);
    assert.strictEqual(guidePatch.holdsKeys(), false);

    // Re-checking after cleanup does not restart again.
    execs = [];
    restarts = 0;
    rk.recheckNative(function (ok2) {
      assert.strictEqual(ok2, true);
      assert.deepEqual(execs, []);
      assert.strictEqual(restarts, 0);
      next();
    });
  });
});

step('disabling native key filter re-applies guidepatch for configured keys', function (next) {
  resetState();
  seedMountedGuidePatch();
  tv.allowNativeKf = true;
  initRk();
  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(stacks.app.length, 0);
    execs = [];
    restarts = 0;
    tv.allowNativeKf = false;
    rk.setNativeKeyFilterAllowed(false, function (r) {
      assert.strictEqual(r.ok, true);
      assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), false);
      assert.strictEqual(stacks.app.length, 1);
      assert.strictEqual(stacks.ui.length, 1);
      assert.strictEqual(stacks.pre.length, 1);
      assert.strictEqual(restarts, 1);
      assert.strictEqual(fs.existsSync(path.join(profileDir, 'glasshouse_keys.json')), true);
      next();
    });
  });
});

step('defers unmounting guidepatch while Live TV is in front and finishes after leaving (#2422)', function (next) {
  resetState();
  seedMountedGuidePatch();
  tv.foreground = 'com.webos.app.livetv';
  tv.allowNativeKf = true;
  initRk();
  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), true);
    assert.deepEqual(execs, [], 'no unmount or restart while Live TV is in front');
    assert.strictEqual(restarts, 0);
    rk.foregroundChanged('com.webos.app.livetv');
    setTimeout(function () {
      assert.deepEqual(execs, [], 'still deferred on Live TV');
      tv.foreground = 'com.webos.app.hdmi2';
      rk.foregroundChanged('com.webos.app.hdmi2');
      until(function () { return execs.length === 4; }, 2000, function (err) {
        if (err) return next(err);
        assert.deepEqual(execs, ['umount', 'umount', 'umount', 'systemctl']);
        assert.strictEqual(restarts, 1);
        assert.strictEqual(stacks.app.length, 0);
        assert.strictEqual(stacks.ui.length, 0);
        assert.strictEqual(stacks.pre.length, 0);
        next();
      });
    }, 30);
  });
});

step('defers unmounting guidepatch while VDEC decoder is active and finishes after playback stops (#2422)', function (next) {
  resetState();
  seedMountedGuidePatch();
  tv.foreground = 'ipla';
  tv.video = [{ connected: true, connectedSource: 'VDEC', appId: 'ipla', sink: 'MAIN' }];
  tv.allowNativeKf = true;
  initRk();
  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), true);
    assert.deepEqual(execs, [], 'no unmount or restart while VDEC is active');
    rk.foregroundChanged('ipla');
    setTimeout(function () {
      assert.deepEqual(execs, [], 'still deferred on playing app');
      tv.foreground = 'com.webos.app.hdmi2';
      tv.video = [{ connected: true, connectedSource: 'HDMI', appId: 'com.webos.app.hdmi2', sink: 'MAIN' }];
      rk.foregroundChanged('com.webos.app.hdmi2');
      until(function () { return execs.length === 4; }, 2000, function (err) {
        if (err) return next(err);
        assert.deepEqual(execs, ['umount', 'umount', 'umount', 'systemctl']);
        assert.strictEqual(restarts, 1);
        next();
      });
    }, 30);
  });
});

step('removes a leftover channel override file without restarting the compositor', function (next) {
  resetState();
  fs.writeFileSync(path.join(profileDir, 'glasshouse_keys.json'), JSON.stringify({ tvwebBlocks: [402] }));
  tv.profile = { tvwebBlocks: [402] };
  tv.allowNativeKf = true;
  initRk();
  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.deepEqual(execs, []);
    assert.strictEqual(restarts, 0);
    assert.strictEqual(fs.existsSync(path.join(profileDir, 'glasshouse_keys.json')), false);
    next();
  });
});

step('leaves guidepatch mounted when native key filter fails to install', function (next) {
  resetState();
  seedMountedGuidePatch();
  tv.failSetChain = true;
  tv.allowNativeKf = true;
  initRk();
  rk.ensure(function (ok) {
    assert.strictEqual(ok, false);
    assert.deepEqual(execs, []);
    assert.strictEqual(stacks.app.length, 1);
    assert.strictEqual(stacks.ui.length, 1);
    assert.strictEqual(stacks.pre.length, 1);
    next();
  });
});

(function run(i) {
  if (i === steps.length) return cleanup();
  var s = steps[i];
  s.fn(function (err) {
    if (err) return cleanup(err);
    console.log('  ✓ ' + s.name);
    run(i + 1);
  });
})(0);
