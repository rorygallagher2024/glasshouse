/**
 * test/test-remotekeys-nativefilter.js - End-to-end tests for webOS 11 remote
 * key remapping via lib/nativekeyfilter.js (native Weston key filter .so),
 * enabled by default with one-time legacy cleanup and standby mapping sync.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var net = require('net');
var path = require('path');
var rk = require('../server/lib/remotekeys');
var nkf = require('../server/lib/nativekeyfilter');
var controls = require('../server/lib/controls');
var routes = require('../server/lib/routes');
var util = require('../server/lib/util');

console.log('Running test-remotekeys-nativefilter.js ...');

var dir = path.join('/tmp', 'gh-rknf-' + process.pid + '-' + Date.now());
var stateDir = path.join(dir, 'state');
var overrideDir = path.join(dir, 'override');
var mountInfoPath = path.join(dir, 'mountinfo');
fs.mkdirSync(dir);
fs.mkdirSync(stateDir);
fs.mkdirSync(overrideDir);
var fakeSo = path.join(dir, 'libglasshouse-keys.so');
var cfgPath = path.join(dir, 'keyfilter.bin');
var sockPath = path.join(dir, 'kf.sock');
fs.writeFileSync(fakeSo, util.toBuffer('FAKE-NATIVE-SO'));

var APPS = [
  { id: 'youtube.leanback.v4', title: 'YouTube', visible: true },
  { id: 'netflix', title: 'Netflix', visible: true }
];
var MAPPING = [
  { netflix: { launch_param: null, app_id: 'netflix', isActive: true } },
  { amazon: { launch_param: null, app_id: 'amazon', isActive: true } }
];

var tv;
var subs = [];
function resetTv() {
  tv = {
    configs: {
      'com.webos.surfacemanager.keyFiltersCpp': [
        { handler: 'handleKeyBlockByApp', file: '/usr/lib/libpreProcess.so' },
        { handler: 'handleHotkeys', file: '/usr/lib/libappLaunch.so' }
      ],
      'com.webos.keyaction.tvGuide': { action: 'launch', id: 'com.webos.app.livemenu' }
    },
    chainWrites: 0,
    airplay: false,
    airplayPages: [],
    mapping: JSON.parse(JSON.stringify(MAPPING)),
    mappingHistory: [],
    launches: [],
    sentKeys: [],
    powerState: 'Active',
    powerOffCalls: 0,
    screenOffCalls: 0,
    backlight: 50,
    foreground: '',
    foregroundWindows: null,
    videoDecoder: [],
    haEvents: [],
    bars: [],
    readAhead: 0,
    releasedBlocks: [],
    launchPointUpdates: [],
    servicesTurnedOn: [],
    settingsWritten: [],
    notificationsEnabled: 0,
    profileRescans: 0,
    guideCmds: [],
    compRestarting: 0,
    compRestarted: 0,
    homeOpensBar: false,
    homeInFront: false,
    homeTv: false,
    failHomeBarOnce: false,
    failChainSet: false,
    asyncBacklight: false,
    screenshots: [],
    adjustCalls: []
  };
  subs = [];
}
resetTv();

function FakeSub(uri, payload, appId, handlers) {
  this.uri = uri;
  this.payload = payload;
  this.handlers = handlers;
  this.started = false;
  this.stopped = false;
  subs.push(this);
}
FakeSub.prototype.start = function () { this.started = true; };
FakeSub.prototype.stop = function () { this.stopped = true; };

function luna(uri, params, cb) {
  var r = { returnValue: true };
  if (uri === 'com.webos.service.config/getConfigs') {
    r.configs = {};
    params.configNames.forEach(function (n) {
      if (tv.configs[n] !== undefined) r.configs[n] = JSON.parse(JSON.stringify(tv.configs[n]));
    });
  } else if (uri === 'com.webos.service.config/setConfigs') {
    if (tv.failChainSet && params.configs && params.configs['com.webos.surfacemanager.keyFiltersCpp'] !== undefined) {
      return cb({ returnValue: false, errorText: 'refused' });
    }
    if (params.configs && params.configs['com.webos.surfacemanager.keyFiltersCpp'] !== undefined) tv.chainWrites++;
    Object.keys(params.configs).forEach(function (n) {
      tv.configs[n] = JSON.parse(JSON.stringify(params.configs[n]));
    });
  } else if (uri === 'com.webos.settingsservice/getSystemSettings') {
    r.settings = { mapping_info: JSON.parse(JSON.stringify(tv.mapping)) };
  } else if (uri === 'com.webos.settingsservice/setSystemSettings') {
    tv.settingsWritten.push(JSON.parse(JSON.stringify(params.settings)));
    if (params.settings.mapping_info) {
      tv.mapping = JSON.parse(JSON.stringify(params.settings.mapping_info));
      tv.mappingHistory.push(JSON.parse(JSON.stringify(params.settings.mapping_info)));
    }
  } else if (uri === 'com.webos.applicationManager/listApps') {
    r.apps = tv.airplay ? APPS.concat([{ id: 'airplay', title: 'AirPlay', visible: false }]) : APPS;
  } else if (uri === 'airplay.service/showAirplayPage') {
    tv.airplayPages.push(params);
  } else if (uri === 'com.webos.applicationManager/getAppInfo') {
    r.returnValue = params.id === 'com.webos.app.quickinputpicker';
  } else if (uri === 'com.webos.applicationManager/getForegroundAppInfo') {
    r.appId = tv.foreground;
    if (params && params.extraInfo && tv.foregroundWindows) r.foregroundAppInfo = tv.foregroundWindows;
  } else if (uri === 'com.webos.applicationManager/launch') {
    tv.launches.push(params);
    if (params.id === 'com.tvweb.homebar' && tv.failHomeBarOnce) {
      tv.failHomeBarOnce = false;
      r = { returnValue: false, errorText: 'not installed' };
    }
  } else if (uri === 'com.webos.applicationManager/updateLaunchPoint') {
    tv.launchPointUpdates.push(params);
  } else if (uri === 'com.webos.service.networkinput/test/sendKeyCode') {
    tv.sentKeys.push(params.keyCode);
  } else if (uri === 'com.webos.service.tvpower/power/getPowerState') {
    r.state = tv.powerState;
  } else if (uri === 'com.webos.service.tvpower/power/turnOffScreen') {
    tv.screenOffCalls++;
  } else if (uri === 'com.webos.service.tvpower/power/powerOff') {
    tv.powerOffCalls++;
  } else if (uri === 'com.webos.service.settings/getSystemSettings') {
    if (tv.asyncBacklight) {
      return setTimeout(function () { cb({ returnValue: true, settings: { backlight: String(tv.backlight) } }); }, 15);
    }
    r.settings = { backlight: String(tv.backlight) };
  } else if (uri === 'com.webos.service.settings/setSystemSettings') {
    if (tv.asyncBacklight) {
      return setTimeout(function () {
        tv.backlight = Number(params.settings.backlight);
        cb({ returnValue: true });
      }, 15);
    }
    tv.backlight = Number(params.settings.backlight);
  } else if (uri === 'com.webos.applicationManager/releaseBlockSystemApp') {
    tv.releasedBlocks.push(params.id);
  } else if (uri === 'com.webos.notification/enable') {
    tv.notificationsEnabled++;
  } else if (uri === 'com.webos.service.systemprofile/debug/rescan') {
    tv.profileRescans++;
  } else if (uri === 'com.webos.service.videooutput/getStatus') {
    r.video = JSON.parse(JSON.stringify(tv.videoDecoder));
  } else if (uri === 'com.webos.appInstallService/dev/remove') {
    tv.bars.push('remove:' + params.id);
  }
  cb(r);
}

function appStub(name) {
  return function (action, cb) { tv.bars.push(action + ':' + name); cb({ ok: true }); };
}

var holdTimers = [];
function fakeHoldSetTimeout(fn, ms) {
  var entry = { fn: fn, ms: ms, cleared: false, fired: false };
  holdTimers.push(entry);
  return entry;
}
function fakeHoldClearTimeout(entry) {
  if (entry) entry.cleared = true;
}
function activeHoldTimers() {
  return holdTimers.filter(function (t) { return !t.cleared && !t.fired; });
}
function fireHoldTimer(label, cb) {
  waitFor(function () { return activeHoldTimers().length > 0; }, 5000, label, function () {
    var t = activeHoldTimers()[0];
    t.fired = true;
    t.fn();
    cb(t);
  });
}
// Three setImmediate turns finish strictly after deferNativeHold's two turns.
function afterDefer(cb) {
  setImmediate(function () {
    setImmediate(function () {
      setImmediate(cb);
    });
  });
}
var heldSockets = {};

function waitFor(pred, timeoutMs, label, cb) {
  var deadline = Date.now() + timeoutMs;
  function check() {
    if (pred()) return cb();
    if (Date.now() >= deadline) throw new Error('timed out waiting for ' + label);
    setTimeout(check, 10);
  }
  check();
}

function configHasCode(code) {
  var buf;
  try { buf = fs.readFileSync(cfgPath); } catch (e) { return false; }
  if (buf.length < nkf.KF_HEADER_SIZE) return false;
  var count = buf.readUInt32LE(12);
  for (var i = 0; i < count; i++) {
    var off = nkf.KF_HEADER_SIZE + i * 4;
    if (off + 4 <= buf.length && buf.readUInt32LE(off) === code) return true;
  }
  return false;
}
function makeEventBuf(nonce, code, ev) {
  var pkt = util.allocBuffer(nkf.KF_EVENT_SIZE);
  pkt.writeUInt32LE(nkf.KF_MAGIC, 0);
  pkt.writeUInt32LE(nonce, 4);
  pkt.writeUInt32LE(code, 8);
  pkt.writeUInt32LE(ev, 12);
  return pkt;
}

function sendEv(code, ev, cb) {
  var cfg = fs.readFileSync(cfgPath);
  var nonce = cfg.readUInt32LE(8);
  var pkt = makeEventBuf(nonce, code, ev);
  if (ev === 1 && heldSockets[code]) {
    var hc = heldSockets[code];
    delete heldSockets[code];
    var relAck = null;
    hc.on('data', function (chunk) { if (chunk.length > 0 && relAck === null) relAck = chunk[0]; });
    hc.once('close', function () {
      assert.strictEqual(relAck, nkf.KF_ACK_ACCEPT, 'expected A ack for held release ' + code);
      setImmediate(cb);
    });
    hc.write(pkt);
    return;
  }
  var ack = null;
  var done = false;
  function finish() {
    if (done) return;
    done = true;
    assert.ok(ack === nkf.KF_ACK_ACCEPT || (ev === 0 && ack === nkf.KF_ACK_HOLD),
      'expected A or H ack for code ' + code + ' ev ' + ev + ', got ' + ack);
    setImmediate(cb);
  }
  var c = net.connect(sockPath, function () { c.write(pkt); });
  c.on('data', function (chunk) {
    if (chunk.length > 0 && ack === null) {
      ack = chunk[0];
      if (ack === nkf.KF_ACK_HOLD && ev === 0) {
        if (heldSockets[code]) { try { heldSockets[code].destroy(); } catch (e) {} }
        heldSockets[code] = c;
        finish();
      }
    }
  });
  c.on('error', function () {});
  c.on('close', function () { finish(); });
}

function sendExpectNext(code, ev, cb) {
  var cfg = fs.readFileSync(cfgPath);
  var nonce = cfg.readUInt32LE(8);
  var pkt = makeEventBuf(nonce, code, ev);
  var ack = null;
  var c = net.connect(sockPath, function () { c.write(pkt); });
  c.on('data', function (chunk) { if (chunk.length > 0 && ack === null) ack = chunk[0]; });
  c.on('error', function () {});
  c.on('close', function () {
    assert.strictEqual(ack, nkf.KF_ACK_NEXT, 'expected N ack for code ' + code + ' ev ' + ev);
    setImmediate(cb);
  });
}

function dropHeldSocket(code) {
  var c = heldSockets[code];
  if (c) {
    delete heldSockets[code];
    c.destroy();
  }
}

function initRk(opts) {
  opts = opts || {};
  rk.init({
    luna: luna,
    subscription: FakeSub,
    stateDir: stateDir,
    filtersDir: path.join(dir, 'no-js-filters'),
    keyTablePath: path.join(dir, 'no-keytable'),
    guideMountInfo: mountInfoPath,
    profileOverrideDir: overrideDir,
    guidePatchRetriesMs: [20, 20],
    guideExec: function (cmd, args, execOpts, cb) {
      tv.guideCmds.push([cmd].concat(args).join(' '));
      if (cmd === 'umount') {
        try { fs.unlinkSync(mountInfoPath); } catch (e) {}
      }
      cb(null);
    },
    compositorRestarting: function () { tv.compRestarting++; },
    compositorRestarted: function () { tv.compRestarted++; },
    nativeKeyFilterAllowed: function () { return savedCfg.allowNativeKeyFilter !== false; },
    nativeKeyFilterBin: opts.binPath || fakeSo,
    nativeKeyFilterConfig: cfgPath,
    nativeKeyFilterSock: sockPath,
    nativeKeyFilterPassMs: 40,
    nativeHoldSetTimeout: fakeHoldSetTimeout,
    nativeHoldClearTimeout: fakeHoldClearTimeout,
    reapplyDelayMs: 0,
    powerRechecksMs: [0],
    webosVersion: opts.webosVersion !== undefined ? opts.webosVersion : '11.2.0',
    inputNames: { hdmi1: 'HDMI 1' },
    inputBarApp: appStub('input'),
    homeBarApp: appStub('home'),
    haBarApp: appStub('ha'),
    settingsBarApp: appStub('settings'),
    settingsBarReadAhead: function () { tv.readAhead++; },
    homeOpensBar: function () { return tv.homeOpensBar; },
    homeInFront: function () { return tv.homeInFront; },
    homeTv: function () { return tv.homeTv; },
    homeAssistant: function () { return true; },
    soundbarPaired: opts.soundbarPaired || function () { return false; },
    onHomeAssistantButton: function (button, action) { tv.haEvents.push(button + ':' + action); },
    homeGuide: function () { return true; },
    homeGuideApp: function () { return 'com.tvweb.iptv'; },
    addons: {
      list: function () {
        return [{ id: 'demo', title: 'Demo', actions: [{ id: 'open', label: { en: 'Open' } }] }];
      }
    },
    services: {
      available: function () { return true; },
      isDisabled: function () { return false; },
      switchHidden: function (id, off, cb) { if (!off) tv.servicesTurnedOn.push(id); cb({ ok: true }); }
    },
    screenshots: function () { return true; },
    takeScreenshot: function (id) { tv.screenshots.push(id); },
    homeAdjustStep: function (id, dirStep, cb) { tv.adjustCalls.push({ id: id, dir: dirStep }); cb({ id: id }); }
  });
  holdTimers = [];
}

function removeDir(d) {
  if (!fs.existsSync(d)) return;
  fs.readdirSync(d).forEach(function (f) {
    var p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) removeDir(p);
    else try { fs.unlinkSync(p); } catch (e) {}
  });
  try { fs.rmdirSync(d); } catch (e) {}
}

function cleanup(err) {
  nkf.stop();
  removeDir(dir);
  if (err) throw err;
  console.log('test-remotekeys-nativefilter.js passed');
}

var savedCfg = { allowControl: true };
var savedWrites = [];
routes.init({
  config: savedCfg,
  updater: { updateSummary: function () { return { ok: true, writable: true }; } },
  privacy: { tvUpdatesBlocked: function () { return false; } },
  remoteKeys: rk
});
controls.init({
  config: savedCfg,
  remoteKeys: rk,
  updateSummary: routes.updateSummary,
  writeSettings: function (patch, cb) { savedWrites.push(patch); cb(null); }
});

var steps = [];
function step(fn) { steps.push(fn); }
function run(i) {
  if (i >= steps.length) return cleanup();
  try {
    steps[i](function () { run(i + 1); });
  } catch (e) {
    cleanup(e);
  }
}

// 1. No keys set: zero writes to keyFiltersCpp on ensure() and recheckNative(), with the switch on by default.
step(function (next) {
  initRk();
  assert.strictEqual(routes.updateSummary().allowNativeKeyFilter, true, 'the switch is there, and on');
  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(tv.chainWrites, 0, 'ensure writes nothing when no keys are set');
    assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), false);
    rk.recheckNative(function (ok2) {
      assert.strictEqual(ok2, true);
      assert.strictEqual(tv.chainWrites, 0, 'recheckNative writes nothing when no keys are set');
      console.log('  \u2713 on by default, with zero writes when unused');
      next();
    });
  });
});

// 2. Missing .so or missing keyFiltersCpp reports unsupported cleanly.
step(function (next) {
  initRk({ binPath: path.join(dir, 'missing.so') });
  rk.ensure(function (okMissing) {
    assert.strictEqual(okMissing, false);
    rk.getRemoteKeys(function (resMissing) {
      assert.strictEqual(resMissing.ok, true);
      assert.strictEqual(resMissing.supported, false);
      initRk();
      delete tv.configs['com.webos.surfacemanager.keyFiltersCpp'];
      rk.ensure(function (okNoKey) {
        assert.strictEqual(okNoKey, false);
        rk.getRemoteKeys(function (resNoKey) {
          assert.strictEqual(resNoKey.ok, true);
          assert.strictEqual(resNoKey.supported, false);
          resetTv();
          console.log('  ✓ missing .so or missing keyFiltersCpp reports supported: false');
          next();
        });
      });
    });
  });
});

// 3. cleanupLegacyGuidePatch with nothing mounted deletes stale override without restarting compositor.
step(function (next) {
  fs.writeFileSync(path.join(overrideDir, 'glasshouse_keys.json'), '{"tvwebBlocks":[402]}');
  fs.writeFileSync(path.join(stateDir, 'libguidepatch-old.so'), 'old');
  initRk();
  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(fs.existsSync(path.join(overrideDir, 'glasshouse_keys.json')), false, 'override deleted');
    assert.strictEqual(fs.existsSync(path.join(stateDir, 'libguidepatch-old.so')), false, 'stale .so deleted');
    assert.strictEqual(tv.profileRescans, 1, 'profile rescanned after deleting override');
    assert.deepEqual(tv.guideCmds, [], 'no unmount or compositor restart when nothing mounted');
    console.log('  ✓ stale guidepatch override removed with no compositor restart');
    next();
  });
});

// 4. Migration (ai->voice; unsupported multikeyhold cleared), legacy remotekeys-lg.json + toasts cleanup,
//    and legacy guidepatch unmount deferred on Live TV and VDEC.
step(function (next) {
  resetTv();
  fs.writeFileSync(path.join(stateDir, 'remotekeys.json'), JSON.stringify({
    keys: { ai: 'youtube.leanback.v4', multikeyhold: 'netflix' }
  }));
  fs.writeFileSync(path.join(stateDir, 'remotekeys-lg.json'), JSON.stringify({
    services: { voiceconductor: true },
    blocks: { 'amazon.alexa.view': { forced: true, hidden: true } },
    actions: { tvGuide: { action: 'launch', id: 'com.webos.app.livemenu' } },
    settings: { customShortPress: { id: 'old', type: 'app', params: {} } }
  }));
  fs.writeFileSync(path.join(stateDir, 'remotekeys-toasts-off'), '1');
  fs.writeFileSync(path.join(stateDir, 'libguidepatch-live.so'), 'live');
  fs.writeFileSync(path.join(overrideDir, 'glasshouse_keys.json'), '{"tvwebBlocks":[402]}');
  fs.writeFileSync(mountInfoPath, '1 2 0:1 /var/lib/tvweb/libguidepatch-live.so /usr/lib/libappLaunch.so.1 rw - ext4 /dev/root rw\n');
  tv.foreground = 'com.webos.app.livetv';

  initRk();
  assert.strictEqual(tv.notificationsEnabled, 1, 'remotekeys-toasts-off re-enables notifications at init');
  assert.strictEqual(fs.existsSync(path.join(stateDir, 'remotekeys-toasts-off')), false, 'toasts marker removed');

  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), true, 'plugin installed before unmount');
    assert.deepEqual(tv.servicesTurnedOn, ['voiceconductor'], 'legacy voiceconductor service restored');
    assert.deepEqual(tv.releasedBlocks, ['amazon.alexa.view'], 'legacy alexa block released');
    assert.deepEqual(tv.launchPointUpdates, [{ launchPointId: 'amazon.alexa.view_default', hidden: true }], 'hidden launch point re-hidden');
    assert.ok(tv.settingsWritten.some(function (s) { return s.customShortPress && s.customShortPress.id === 'old'; }), 'legacy setting restored');
    var savedAfterMigrate = JSON.parse(fs.readFileSync(path.join(stateDir, 'remotekeys.json'), 'utf8'));
    assert.strictEqual(savedAfterMigrate.keys.voice, 'youtube.leanback.v4', 'ai migrated to voice');
    assert.strictEqual(savedAfterMigrate.keys.ai, undefined);
    assert.strictEqual(savedAfterMigrate.holds, undefined, 'unsupported multikeyhold is not kept as a hold-only assignment');
    assert.strictEqual(savedAfterMigrate.keys.multikeyhold, undefined);
    assert.deepEqual(tv.guideCmds, [], 'unmount deferred while Live TV is in front');

    // Leaving Live TV while VDEC is active still defers unmount.
    tv.foreground = 'com.tvweb.iptv';
    tv.videoDecoder = [{ connected: true, connectedSource: 'VDEC', appId: 'com.tvweb.iptv' }];
    rk.foregroundChanged('com.tvweb.iptv');
    setTimeout(function () {
      assert.deepEqual(tv.guideCmds, [], 'unmount deferred while VDEC is active');

      // Stopping VDEC and leaving app completes unmount + compositor restart.
      tv.foreground = 'youtube.leanback.v4';
      tv.videoDecoder = [];
      rk.foregroundChanged('youtube.leanback.v4');
      setTimeout(function () {
        assert.deepEqual(tv.guideCmds, [
          'umount -l /usr/lib/libappLaunch.so.1',
          'systemctl restart surface-manager-daemon.service'
        ], 'unmounted and restarted once playback stopped');
        assert.strictEqual(tv.compRestarting, 1);
        assert.strictEqual(tv.compRestarted, 1);
        assert.strictEqual(fs.existsSync(path.join(stateDir, 'libguidepatch-live.so')), false, 'mounted copy deleted after unmount');
        console.log('  ✓ migrates ai, clears unsupported multikeyhold, cleans legacy LG state & toasts, and defers guidepatch unmount on Live TV/VDEC');
        next();
      }, 30);
    }, 30);
  });
});

// 5. getRemoteKeys exposes full key set, bars, actions, media, add-ons, and holds.
step(function (next) {
  rk.getRemoteKeys(function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.supported, true);
    assert.strictEqual(res.native, false, 'full filter capabilities');
    assert.strictEqual(res.inChain, true);
    var keys = {};
    res.keys.forEach(function (k) { keys[k.key] = k; });
    ['netflix', 'amazon', 'guide', 'input', 'settings', 'channelup', 'red', 'num1', 'kbdF1', 'voice'].forEach(function (n) {
      assert.ok(keys[n], 'offers ' + n);
    });
    assert.strictEqual(keys.ai, undefined, 'no duplicate ai key');
    assert.strictEqual(keys.multikeyhold, undefined, 'no separate multikeyhold key');
    assert.strictEqual(keys.red.observedColor, undefined);
    assert.strictEqual(keys.channelup.observedChannel, undefined);
    assert.strictEqual(keys.input.nativeInput, undefined);
    assert.strictEqual(keys.guide.noScreenOff, undefined);
    assert.ok(keys.guide.hold !== undefined, 'guide <=511 supports hold-only');
    assert.strictEqual(keys.netflix.hold, undefined, 'netflix >511 refuses hold-only');
    var choiceIds = res.choices.map(function (c) { return c.id; });
    ['com.tvweb.inputbar', 'action:appSwitcher', 'com.tvweb.homebar', 'com.tvweb.settingsbar', 'com.tvweb.habar',
      'action:screenOff', 'action:powerOff', 'action:homeAssistant', 'media:playpause', 'addon:demo:open'].forEach(function (id) {
      assert.ok(choiceIds.indexOf(id) !== -1, 'offers choice ' + id);
    });
    console.log('  ✓ getRemoteKeys exposes full key set, bars, actions, media, add-ons, and holds');
    next();
  });
});

// 6. Dispatch across apps, nothing, screenOff, powerOff, settingsBar, add-on, hold-only,
//    brightness + repeat pacing + homeAdjustPress, HA press/hold, and Home Bar.
step(function (next) {
  // Voice (428) migrated from ai launches YouTube over socket.
  sendEv(428, 0, function () {
    assert.strictEqual(tv.launches[0].id, 'youtube.leanback.v4');
    rk.setRemoteKey('netflix', 'nothing', '', function (r1) {
      assert.strictEqual(r1.ok, true);
      var beforeNothing = tv.launches.length;
      sendEv(1037, 0, function () {
        assert.strictEqual(tv.launches.length, beforeNothing);
        rk.setRemoteKey('blue', 'open', 'action:screenOff', function (r2) {
          assert.strictEqual(r2.ok, true);
          sendEv(401, 0, function () {
            assert.strictEqual(tv.screenOffCalls, 0, 'not blanked on press');
            sendEv(401, 1, function () {
              assert.strictEqual(tv.screenOffCalls, 1, 'blanked on release');
              tv.powerState = 'Screen Off';
              sendEv(401, 0, function () {
                sendEv(401, 1, function () {
                  assert.strictEqual(tv.screenOffCalls, 1, 'ignored when already off');
                  tv.powerState = 'Active';
                  rk.setRemoteKey('yellow', 'open', 'action:powerOff', function (r3) {
                    assert.strictEqual(r3.ok, true);
                    sendEv(400, 0, function () {
                      assert.strictEqual(tv.powerOffCalls, 0);
                      sendEv(400, 1, function () {
                        assert.strictEqual(tv.powerOffCalls, 1);
                        rk.setRemoteKey('settings', 'open', 'com.tvweb.settingsbar', function (r4) {
                          assert.strictEqual(r4.ok, true);
                          sendEv(139, 0, function () {
                            assert.strictEqual(tv.readAhead, 1);
                            assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.tvweb.settingsbar');
                            rk.setRemoteKey('green', 'open', 'addon:demo:open', function (r5) {
                              assert.strictEqual(r5.ok, true);
                              sendEv(399, 0, function () {
                                var last = tv.launches[tv.launches.length - 1];
                                assert.strictEqual(last.id, 'com.tvweb.addon.demo');
                                assert.deepEqual(last.params, { action: 'open' });
                                next();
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
          });
        });
      });
    });
  });
});

step(function (next) {
  // Hold-only on Guide (362): short press hands back via sendKeyCode; hold opens YouTube.
  rk.setRemoteKey('guide', 'open', 'youtube.leanback.v4', function (r6) {
    assert.strictEqual(r6.ok, true);
    rk.setRemoteKey('amazon', 'open', 'youtube.leanback.v4', function (rBad) {
      assert.strictEqual(rBad.ok, false, 'hold-only on >511 refused');
      sendEv(362, 0, function () {
        sendEv(362, 1, function () {
          assert.deepEqual(tv.sentKeys, [362], 'short press handed back');
          waitFor(function () { return configHasCode(362); }, 5000, "Guide bypass expired", function () {
            sendEv(362, 0, function () {
              fireHoldTimer('Guide hold timer armed', function (timer) {
                assert.strictEqual(timer.ms, 600);
                afterDefer(function () {
                sendEv(362, 1, function () {
                  assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'youtube.leanback.v4');
                  next();
                });
                });
              });
            });
          });
        });
      });
    }, true);
  }, true);
});

step(function (next) {
  // Brightness up + repeat pacing + homeAdjustPress forwarding on CH+ (402).
  rk.setRemoteKey('channelup', 'open', 'action:brightnessUp', function (r7) {
    assert.strictEqual(r7.ok, true);
    sendEv(402, 0, function () {
      assert.strictEqual(tv.backlight, 60);
      sendEv(402, 2, function () {
        assert.strictEqual(tv.backlight, 70, '1st repeat steps');
        sendEv(402, 2, function () {
          assert.strictEqual(tv.backlight, 70, '2nd repeat skipped');
          rk.setHomeAdjust(true, function () {
            assert.strictEqual(tv.configs[rk.MAP_KEY], undefined, 'setHomeAdjust must not write JS glasshouseKeys config on webOS 11');
            sendEv(402, 0, function () {
              assert.deepEqual(tv.adjustCalls, [{ id: 'light.desk', dir: 1 }], 'channel brightness forwards to homeAdjustPress');
              rk.setHomeAdjust(false, function () {
                assert.strictEqual(tv.configs[rk.MAP_KEY], undefined, 'setHomeAdjust must not write JS glasshouseKeys config on webOS 11');
                next();
              });
            });
          }, 'light.desk');
        });
      });
    });
  });
});

step(function (next) {
  // Home Assistant press and hold_start/hold_stop on Red (398), plus Home Bar short/hold.
  rk.setRemoteKey('red', 'open', 'action:homeAssistant', function (r8) {
    assert.strictEqual(r8.ok, true);
    sendEv(398, 0, function () {
      sendEv(398, 1, function () {
        assert.deepEqual(tv.haEvents, ['red:press']);
        sendEv(398, 0, function () {
          fireHoldTimer('HA hold timer armed', function (timer) {
            assert.strictEqual(timer.ms, 600);
            afterDefer(function () {
            sendEv(398, 1, function () {
              assert.deepEqual(tv.haEvents, ['red:press', 'red:hold_start', 'red:hold_stop']);
              tv.homeOpensBar = true;
              rk.homeOpensBarChanged();
              waitFor(function () { return rk.nativeHomeBarOn(); }, 5000, 'home bar enabled', function () {
                assert.strictEqual(rk.nativeHomeBar(), true);
                assert.strictEqual(rk.nativeHomeBarOn(), true);
                sendEv(773, 0, function () {
                  var homeBarLaunch = tv.launches[tv.launches.length - 1];
                  assert.strictEqual(homeBarLaunch.id, 'com.tvweb.homebar');
                  assert.strictEqual(homeBarLaunch.params.home, 'com.webos.app.home');
                  fireHoldTimer('Home hold timer armed', function (timer) {
                    assert.strictEqual(timer.ms, 800);
                    afterDefer(function () {
                    sendEv(773, 1, function () {
                      assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.webos.app.home');
                      tv.failHomeBarOnce = true;
                      var barsBefore = tv.bars.length;
                      sendEv(773, 0, function () {
                        assert.ok(tv.bars.slice(barsBefore).indexOf('install:home') !== -1, 'reinstalls missing homebar');
                        assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.tvweb.homebar');
                        sendEv(773, 1, function () {
                          tv.homeInFront = true;
                          tv.homeTv = false;
                          sendEv(773, 0, function () {
                            assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.webos.app.home', 'Home over Home stays on Home');
                            sendEv(773, 1, function () {
                              tv.homeTv = true;
                              sendEv(773, 0, function () {
                                assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.tvweb.homebar', 'Home over TV & Radio opens Bar');
                                sendEv(773, 1, function () {
                                  tv.homeInFront = false;
                                  tv.homeTv = false;
                                  tv.foreground = '';
                                  tv.foregroundWindows = [
                                    { order: 0, displayId: 0, windowType: '_WEBOS_WINDOW_TYPE_CARD', appId: 'com.webos.app.home' },
                                    { displayId: 0, windowType: '_WEBOS_WINDOW_TYPE_SYSTEM_UI', appId: 'com.webos.app.starfish_flutter_systemui' }
                                  ];
                                  sendEv(773, 0, function () {
                                    assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.webos.app.home', 'extraInfo Home card stays on Home');
                                    sendEv(773, 1, function () {
                                      tv.foregroundWindows.push({ displayId: 0, windowType: '_WEBOS_WINDOW_TYPE_OVERLAY', appId: 'com.tvweb.homebar' });
                                      sendEv(773, 0, function () {
                                        var barClose = tv.launches[tv.launches.length - 1];
                                        assert.strictEqual(barClose.id, 'com.tvweb.homebar', 'Home over open Bar launches Bar to transition');
                                        assert.strictEqual(barClose.params.home, 'com.webos.app.home');
                                        sendEv(773, 1, function () {
                                          tv.foregroundWindows = null;
                                          console.log('  ✓ dispatch works for apps, add-ons, nothing, screenOff, powerOff, bars, brightness, holds, HA, and Home Bar');
                                          next();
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
    });
  });
});

// 7. Orphan releases return N, orphan repeats ignored, lost releases cancel pending/overdue holds.
step(function (next) {
  var sentBeforeOrphan = tv.sentKeys.length;
  var haBeforeOrphan = tv.haEvents.length;
  var screenOffBeforeOrphan = tv.screenOffCalls;
  var blBeforeOrphan = tv.backlight;
  sendEv(402, 1, function () {
    sendExpectNext(362, 1, function () {
      assert.strictEqual(tv.sentKeys.length, sentBeforeOrphan, 'orphan Guide release must not sendKeyCode');
      sendExpectNext(398, 1, function () {
        assert.strictEqual(tv.haEvents.length, haBeforeOrphan, 'orphan HA release must not send press');
        sendExpectNext(401, 1, function () {
          assert.strictEqual(tv.screenOffCalls, screenOffBeforeOrphan, 'orphan Screen off release must not blank');
          sendEv(402, 2, function () {
            assert.strictEqual(tv.backlight, blBeforeOrphan, 'orphan Brightness repeat must not step');
            console.log('  ✓ orphan releases return N and orphan repeats are ignored');

            // Lost release cancels pending Guide hold (even when timer fires before poll reads EOF)
            var launchesBeforeLost = tv.launches.length;
            sendEv(362, 0, function () {
              waitFor(function () { return activeHoldTimers().length > 0; }, 5000, 'Guide hold timer armed', function () {
                var overdueTimer = activeHoldTimers()[0];
                overdueTimer.fired = true;
                dropHeldSocket(362);
                overdueTimer.fn();
                afterDefer(function () {
                  assert.strictEqual(tv.launches.length, launchesBeforeLost, 'lost Guide release must not fire overdue hold');
                  assert.strictEqual(tv.sentKeys.length, sentBeforeOrphan, 'lost Guide release must not fire short press');
                  // Lost release cancels Home 800 ms hold
                  sendEv(773, 0, function () {
                    var launchesAfterHomeDown = tv.launches.length;
                    waitFor(function () { return activeHoldTimers().length > 0; }, 5000, 'Home hold timer armed before drop', function () {
                      assert.strictEqual(activeHoldTimers()[0].ms, 800);
                      dropHeldSocket(773);
                      waitFor(function () { return activeHoldTimers().length === 0; }, 5000, 'Home hold timer cleared on drop', function () {
                        afterDefer(function () {
                          assert.strictEqual(tv.launches.length, launchesAfterHomeDown, 'lost Home release must not launch Home hold');
                          // Lost release after HA hold_start emits hold_stop
                          var haBeforeHoldDrop = tv.haEvents.length;
                          sendEv(398, 0, function () {
                            fireHoldTimer('HA hold timer armed before drop', function () {
                              waitFor(function () { return tv.haEvents.length > haBeforeHoldDrop; }, 5000, 'HA hold_start before drop', function () {
                                assert.strictEqual(tv.haEvents[haBeforeHoldDrop], 'red:hold_start');
                                dropHeldSocket(398);
                                waitFor(function () { return tv.haEvents.length > haBeforeHoldDrop + 1; }, 5000, 'HA hold_stop after drop', function () {
                                  assert.strictEqual(tv.haEvents[haBeforeHoldDrop + 1], 'red:hold_stop', 'dropped HA hold sends hold_stop');
                                  // Stale socket close after a second press must not cancel the second press
                                  sendEv(362, 0, function () {
                                    var staleConn = heldSockets[362];
                                    delete heldSockets[362];
                                    sendEv(362, 0, function () {
                                      staleConn.once('close', function () {
                                        afterDefer(function () {
                                          sendEv(362, 1, function () {
                                            assert.strictEqual(tv.sentKeys.length, sentBeforeOrphan + 1, 'second press survives stale close');
                                            console.log('  ✓ lost releases cancel pending/overdue holds, Home hold, emit HA hold_stop, and ignore stale closes');
                                            next();
                                          });
                                        });
                                      });

                                      staleConn.destroy();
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
                });
              });
            });
          });
        });
      });
    });
  });
});

// 8. Fallback screenshot disables wake mapping, recheckNative repairs chain, wake sync double-writes mapping_info,
//    active hold survives recheckNative, and queued async brightness steps sum cleanly.
step(function (next) {
  rk.setRemoteKey('netflix', 'open', 'capture:DISPLAY:1920x1080', function (rShot) {
    assert.strictEqual(rShot.ok, true);
    var nfMap = tv.mapping.filter(function (e) { return e && e.netflix; })[0].netflix;
    assert.strictEqual(nfMap.isActive, false, 'screenshot disables streaming button wake mapping');
    assert.notStrictEqual(nfMap.app_id, 'capture:DISPLAY:1920x1080', 'capture id never written as app_id');
    sendEv(1037, 0, function () {
      assert.deepEqual(tv.screenshots, ['capture:DISPLAY:1920x1080'], 'fallback code captures screenshot');

      // Standby wake mapping_info sync: watchLg re-applies, and wake writes twice (nudgedList).
      var mapSubs = subs.filter(function (s) { return s.uri === 'com.webos.settingsservice/getSystemSettings' && s.started && !s.stopped; });
      assert.ok(mapSubs.length > 0, 'watchLg subscribed to mapping_info');
      tv.mapping[0].netflix.isActive = true;
      mapSubs[mapSubs.length - 1].handlers.message({ settings: { mapping_info: tv.mapping } });
      setTimeout(function () {
        assert.strictEqual(tv.mapping[0].netflix.isActive, false, 'watchLg re-applies disabled netflix wake mapping');

        // Rate limit: 12 quick re-applies allowed, 13th stopped until window expires.
        function flood(count, doneFlood) {
          if (count === 0) return doneFlood();
          tv.mapping[0].netflix.isActive = true;
          mapSubs[mapSubs.length - 1].handlers.message({ settings: { mapping_info: tv.mapping } });
          setTimeout(function () { flood(count - 1, doneFlood); }, 5);
        }
        var writesBeforeFlood = tv.mappingHistory.length;
        flood(15, function () {
          var floodWrites = tv.mappingHistory.length - writesBeforeFlood;
          assert.ok(floodWrites <= 12, 'watchLg rate-limited writes to <= 12 (got ' + floodWrites + ')');

          // Wake from standby writes twice, first toggling launch_param then restoring it.
          tv.mappingHistory = [];
          rk.powerChanged('Standby');
          setTimeout(function () {
            tv.mappingHistory = [];
            rk.powerChanged('Active');
            setTimeout(function () {
              assert.ok(tv.mappingHistory.length >= 2, 'wake double-writes mapping_info');
              assert.strictEqual(tv.mappingHistory[0][0].netflix.launch_param, '', 'first wake write toggles launch_param');
              assert.strictEqual(tv.mappingHistory[1][0].netflix.launch_param, null, 'second wake write restores launch_param');
              console.log('  ✓ fallback screenshots, watchLg re-apply, rate limit, and wake mapping_info double-write work');
              next();
            }, 40);
          }, 20);
        });
      }, 20);
    });
  });
});

step(function (next) {
  tv.configs['com.webos.surfacemanager.keyFiltersCpp'] = [
    { handler: 'handleKeyBlockByApp', file: '/usr/lib/libpreProcess.so' }
  ];
  rk.recheckNative(function (okRecheck) {
    assert.strictEqual(okRecheck, true);
    assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), true, 'recheckNative repairs chain');
    var haHoldIdx = tv.haEvents.length;
    sendEv(398, 0, function () {
      fireHoldTimer('HA hold timer armed', function (timer) {
        assert.strictEqual(timer.ms, 600);
        afterDefer(function () {
        assert.strictEqual(tv.haEvents[haHoldIdx], 'red:hold_start');
        rk.recheckNative(function () {
          sendEv(398, 1, function () {
            assert.strictEqual(tv.haEvents[haHoldIdx + 1], 'red:hold_stop', 'hold survives recheckNative');
            tv.asyncBacklight = true;
            tv.backlight = 50;
            sendEv(402, 0, function () {
              sendEv(402, 2, function () {
                waitFor(function () { return tv.backlight === 70; }, 5000, 'queued brightness', function () {
                  tv.asyncBacklight = false;
                  assert.strictEqual(tv.backlight, 70, 'queued async brightness steps sum cleanly');
                  console.log('  ✓ recheckNative repairs chain, preserves active hold, and brightness queues cleanly');
                  rk.restore(function (okR) {
                    assert.strictEqual(okR, true);
                    assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), false);
                    assert.strictEqual(nkf.hasRuntimeFiles(), false);
                    assert.strictEqual(fs.existsSync(cfgPath), false);
                    assert.strictEqual(fs.existsSync(path.join(stateDir, 'remotekeys.json')), false);
                    next();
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
});

// Regression: setStarting() and setHome('') on webOS 11 (e.g. home-takeover.js --release during tvwebctl stop)
// must not start a transient native key filter socket or rewrite config.bin.
step(function (next) {
  var mapFile = path.join(stateDir, 'remotekeys.json');
  fs.writeFileSync(mapFile, JSON.stringify({ keys: { netflix: '' }, home: 'com.tvweb.homebar', starting: 'Glasshouse Home is starting.' }));
  initRk({ webosVersion: '' });
  assert.strictEqual(fs.existsSync(cfgPath), false);
  assert.strictEqual(fs.existsSync(sockPath), false);
  rk.setStarting('Glasshouse Home is starting.', function (r1) {
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(fs.existsSync(cfgPath), false, 'setStarting must not write native config');
    assert.strictEqual(fs.existsSync(sockPath), false, 'setStarting must not open native socket');
    assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), false);
    rk.setStarting('', function (r2) {
      assert.strictEqual(r2.ok, true);
      assert.strictEqual(fs.existsSync(cfgPath), false, 'clearing starting must not write native config');
      assert.strictEqual(fs.existsSync(sockPath), false, 'clearing starting must not open native socket');
      assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), false);
      rk.setHome('com.tvweb.homebar', function (r3) {
        assert.strictEqual(r3.ok, false, 'setHome with target refused on webOS 11');
        assert.strictEqual(fs.existsSync(cfgPath), false, 'setHome target must not write native config');
        assert.strictEqual(fs.existsSync(sockPath), false, 'setHome target must not open native socket');
        assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), false);
        rk.setHome('', function (r4) {
          assert.strictEqual(r4.ok, true);
          assert.strictEqual(fs.existsSync(cfgPath), false, 'setHome clear must not write native config');
          assert.strictEqual(fs.existsSync(sockPath), false, 'setHome clear must not open native socket');
          assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), false);
          assert.strictEqual(JSON.parse(fs.readFileSync(mapFile, 'utf8')).home, undefined, 'legacy home target cleared');
          try { fs.unlinkSync(mapFile); } catch (e) {}
          console.log('  ✓ setStarting and setHome leave native key filter config/socket untouched on webOS 11');
          next();
        });
      });
    });
  });
});

// AirPlay is offered where the TV has it, and a press opens its page once.
step(function (next) {
  resetTv();
  initRk();
  rk.setRemoteKey('red', 'open', 'action:airplay', function (no) {
    assert.strictEqual(no.ok, false, 'not offered on a TV without AirPlay');
    tv.airplay = true;
    rk.setRemoteKey('red', 'open', 'action:airplay', function (yes) {
      assert.strictEqual(yes.ok, true, yes.error);
      sendEv(398, 0, function () {
        sendEv(398, 1, function () {
          assert.deepEqual(tv.airplayPages, [{}]);
          assert.strictEqual(tv.launches.length, 0, 'its app is not launched as well');
          console.log('  \u2713 AirPlay opens its page from a button');
          rk.restore(function () { next(); });
        });
      });
    });
  });
});

// The switch on the Server tab: off, LG has the remote back but for the streaming buttons that open an app,
// and every choice is kept for when it is on again. The same buttons work where the filter does not start.
step(function (next) {
  var mapFile = path.join(stateDir, 'remotekeys.json');
  var CHAIN = 'com.webos.surfacemanager.keyFiltersCpp';
  var saved = { keys: { netflix: 'com.webos.app.hdmi1', amazon: 'action:screenoff', guide: 'com.webos.app.hdmi1' }, holds: { red: 'action:screenoff' }, numberPad: true };
  function entry(name) { return tv.mapping.filter(function (e) { return e && e[name]; })[0][name]; }
  function choices() { var m = JSON.parse(fs.readFileSync(mapFile, 'utf8')); return { keys: m.keys, holds: m.holds }; }
  resetTv();
  var lgAmazon = JSON.parse(JSON.stringify(entry('amazon')));
  fs.writeFileSync(mapFile, JSON.stringify(saved));
  initRk({ soundbarPaired: function () { return true; } });
  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(nkf.inChain(tv.configs[CHAIN]), true);
    assert.strictEqual(entry('amazon').isActive, false, 'the filter has Screen off, so LG does not open an app as well');
    controls.doControl('setNativeKeyFilterAllowed', false, function (off) {
      assert.strictEqual(off.ok, true);
      assert.strictEqual(off.allowNativeKeyFilter, false);
      assert.deepEqual(savedWrites.pop(), { allowNativeKeyFilter: false });
      assert.strictEqual(nkf.inChain(tv.configs[CHAIN]), false, 'out of the TV\'s list of filters');
      assert.strictEqual(fs.existsSync(cfgPath), false);
      assert.strictEqual(fs.existsSync(sockPath), false);
      assert.strictEqual(nkf.hasRuntimeFiles(), false);
      assert.strictEqual(entry('netflix').app_id, 'com.webos.app.hdmi1', 'a streaming button that opens an app still does');
      assert.deepEqual(entry('amazon'), lgAmazon, 'one that did something else is LG\'s again');
      assert.deepEqual(choices(), { keys: saved.keys, holds: saved.holds }, 'every choice is kept');
      assert.strictEqual(rk.nativeHomeBar(), false);
      rk.getRemoteKeys(function (shown) {
        assert.strictEqual(shown.supported, false, 'no buttons are offered while it is off');
        rk.getRemoteKeys(function (backup) {
          var guide = backup.keys.filter(function (k) { return k.key === 'guide'; })[0];
          assert.strictEqual(guide.id, 'com.webos.app.hdmi1', 'a backup still has the choices');
          rk.setRemoteKey('guide', 'nothing', '', function (put) {
            assert.strictEqual(put.ok, true, 'and one can be restored: ' + put.error);
            assert.strictEqual(choices().keys.guide, '');
            assert.strictEqual(JSON.parse(fs.readFileSync(mapFile, 'utf8')).numberPad, true, 'numberPad is kept when writeMap runs while switched off');
            rk.getVolumeSettings(function (vol) {
              assert.strictEqual(vol.speakerBarOffered, true, 'soundbar volume overlay stays offered while switched off');
              assert.strictEqual(vol.overlayStyleOffered, true, 'soundbar overlay style stays offered while switched off');
              var writes = tv.chainWrites;
              initRk({ soundbarPaired: function () { return true; } }); // The server starts again.
              rk.ensure(function (okOff) {
                assert.strictEqual(okOff, true);
                rk.recheckNative(function () {
                  assert.strictEqual(tv.chainWrites, writes, 'nothing goes back while it is off');
                  assert.strictEqual(fs.existsSync(cfgPath), false);
                  assert.strictEqual(entry('netflix').app_id, 'com.webos.app.hdmi1');
                  controls.doControl('setNativeKeyFilterAllowed', true, function (on) {
                    assert.strictEqual(on.allowNativeKeyFilter, true);
                    assert.deepEqual(savedWrites.pop(), { allowNativeKeyFilter: true });
                    assert.strictEqual(nkf.inChain(tv.configs[CHAIN]), true);
                    assert.strictEqual(entry('amazon').isActive, false);
                    assert.deepEqual(choices().holds, saved.holds);
                    assert.strictEqual(JSON.parse(fs.readFileSync(mapFile, 'utf8')).numberPad, true, 'numberPad is still on after switching back on');
                    console.log('  \u2713 switched off, LG has the remote back but for streaming buttons that open an app; on again, every choice returns');
                    rk.restore(function () {
                      // 14. configd refuses the filter: the same streaming buttons work without it.
                      resetTv();
                      tv.failChainSet = true;
                      fs.writeFileSync(mapFile, JSON.stringify(saved));
                      initRk();
                      rk.ensure(function (okFail) {
                        assert.strictEqual(okFail, false, 'and it is not said to have worked');
                        assert.strictEqual(entry('netflix').app_id, 'com.webos.app.hdmi1');
                        assert.deepEqual(entry('amazon'), lgAmazon);
                        tv.failChainSet = false;
                        rk.ensure(function (okLater) {
                          assert.strictEqual(okLater, true, 'taken later, every choice applies');
                          assert.strictEqual(entry('amazon').isActive, false);
                          console.log('  \u2713 where the TV refuses the filter, streaming buttons that open an app still work');
                          // A TV without native filters has no switch.
                          initRk({ binPath: path.join(dir, 'missing.so') });
                          assert.strictEqual(routes.updateSummary().allowNativeKeyFilter, undefined);
                          controls.doControl('setNativeKeyFilterAllowed', false, function (no) {
                            assert.strictEqual(no.ok, false);
                            assert.strictEqual(savedCfg.allowNativeKeyFilter, true);
                            initRk();
                            rk.restore(function () { next(); });
                          });
                        });
                      });
                    });
                  });
                });
              });
            });
          }, false, 'backup');
        }, null, true);
      });
    });
  });
});

run(0);
