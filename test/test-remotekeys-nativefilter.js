/**
 * test/test-remotekeys-nativefilter.js - End-to-end tests for webOS 11 remote
 * key remapping via lib/nativekeyfilter.js (native Weston key filter .so).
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
fs.mkdirSync(dir);
fs.mkdirSync(stateDir);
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
function resetTv() {
  tv = {
    configs: {
      'com.webos.surfacemanager.keyFiltersCpp': [
        { handler: 'handleKeyBlockByApp', file: '/usr/lib/libpreProcess.so' },
        { handler: 'handleHotkeys', file: '/usr/lib/libappLaunch.so' }
      ],
      'com.webos.keyaction.tvGuide': { action: 'launch', id: 'com.webos.app.livemenu' }
    },
    mapping: JSON.parse(JSON.stringify(MAPPING)),
    launches: [],
    sentKeys: [],
    powerState: 'Active',
    powerOffCalls: 0,
    screenOffCalls: 0,
    backlight: 50,
    foreground: '',
    foregroundWindows: null,
    haEvents: [],
    bars: [],
    readAhead: 0,
    releasedBlocks: [],
    servicesTurnedOn: [],
    guideRestarts: 0,
    homeOpensBar: false,
    homeInFront: false,
    homeTv: false,
    failHomeBarOnce: false,
    failChainSet: false,
    asyncBacklight: false,
    screenshots: [],
    adjustCalls: [],
    allowNativeKf: false
  };
}
resetTv();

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
    Object.keys(params.configs).forEach(function (n) {
      tv.configs[n] = JSON.parse(JSON.stringify(params.configs[n]));
    });
  } else if (uri === 'com.webos.settingsservice/getSystemSettings') {
    r.settings = { mapping_info: JSON.parse(JSON.stringify(tv.mapping)) };
  } else if (uri === 'com.webos.settingsservice/setSystemSettings') {
    if (params.settings.mapping_info) tv.mapping = JSON.parse(JSON.stringify(params.settings.mapping_info));
  } else if (uri === 'com.webos.applicationManager/listApps') {
    r.apps = APPS;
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
    stateDir: stateDir,
    filtersDir: path.join(dir, 'no-js-filters'),
    keyTablePath: path.join(dir, 'no-keytable'),
    guideLibrary: path.join(dir, 'no-libappLaunch'),
    systemUiLibrary: path.join(dir, 'no-libsystemUI'),
    preProcessLibrary: path.join(dir, 'no-libpreProcess'),
    guideExec: function () { tv.guideRestarts++; throw new Error('guidepatch must not run'); },
    nativeKeyFilterBin: opts.binPath || fakeSo,
    nativeKeyFilterConfig: cfgPath,
    nativeKeyFilterSock: sockPath,
    nativeKeyFilterPassMs: 40,
    nativeKeyFilterAllowed: opts.omitAllowed ? undefined : function () { return tv.allowNativeKf === true; },
    nativeHoldSetTimeout: fakeHoldSetTimeout,
    nativeHoldClearTimeout: fakeHoldClearTimeout,
    webosVersion: '11.2.0',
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

function cleanup(err) {
  nkf.stop();
  try {
    [dir, stateDir].reverse().forEach(function (d) {
      fs.readdirSync(d).forEach(function (f) { try { fs.unlinkSync(path.join(d, f)); } catch (e) {} });
      fs.rmdirSync(d);
    });
  } catch (e) {}
  if (err) throw err;
  console.log('test-remotekeys-nativefilter.js passed');
}

// Seed legacy ai mapping and legacy remotekeys-lg.json overrides to verify migration + cleanup.
fs.writeFileSync(path.join(stateDir, 'remotekeys.json'), JSON.stringify({ keys: { ai: 'youtube.leanback.v4' } }));
fs.writeFileSync(path.join(stateDir, 'remotekeys-lg.json'), JSON.stringify({
  services: { voiceconductor: true },
  blocks: { 'amazon.alexa.view': true },
  actions: { tvGuide: { action: 'launch', id: 'com.webos.app.livemenu' } }
}));

var savedCfg = { allowControl: true, allowNativeKeyFilter: false };
var writtenSettings = [];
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
  writeSettings: function (patch, cb) {
    writtenSettings.push(patch);
    Object.keys(patch).forEach(function (k) { savedCfg[k] = patch[k]; });
    cb(null);
  }
});

// 0. Default-off gate: omitted nativeKeyFilterAllowed leaves keyFiltersCpp untouched
initRk({ omitAllowed: true });
rk.ensure(function (offOk) {
  assert.strictEqual(offOk, true);
  assert.strictEqual(rk.nativeFilterPossible(), true, 'nativeFilterPossible is true when .so is installed');
  assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), false, 'default-off leaves keyFiltersCpp untouched');
  assert.strictEqual(routes.updateSummary().allowNativeKeyFilter, false, 'updateSummary reports false while off');
  rk.getRemoteKeys(function (offRes) {
    assert.strictEqual(offRes.native, true, 'reports native: true while experimental switch is off');
    console.log('  ✓ default-off leaves keyFiltersCpp untouched and reports allowNativeKeyFilter=false');

    // Unavailable .so -> updateSummary().allowNativeKeyFilter === null and control refuses enable
    initRk({ binPath: path.join(dir, 'missing.so') });
    assert.strictEqual(rk.nativeFilterPossible(), false);
    assert.strictEqual(routes.updateSummary().allowNativeKeyFilter, null, 'updateSummary reports null when .so missing');
    var refusedMissing = null;
    controls.doControl('setNativeKeyFilterAllowed', true, function (rMissing) { refusedMissing = rMissing; });
    assert.strictEqual(refusedMissing && refusedMissing.ok, false, 'control refuses enable when .so missing');
    assert.strictEqual(savedCfg.allowNativeKeyFilter, false);

    // Enable live through controls.doControl('setNativeKeyFilterAllowed', true)
    initRk();
    controls.init({
      config: savedCfg,
      remoteKeys: rk,
      updateSummary: routes.updateSummary,
      writeSettings: function (patch, cb) {
        writtenSettings.push(patch);
        Object.keys(patch).forEach(function (k) {
          savedCfg[k] = patch[k];
          if (k === 'allowNativeKeyFilter') tv.allowNativeKf = patch[k];
        });
        cb(null);
      }
    });
    controls.doControl('setNativeKeyFilterAllowed', true, function (sumOn) {
      assert.strictEqual(sumOn.ok, true);
      assert.strictEqual(savedCfg.allowNativeKeyFilter, true);
      assert.strictEqual(sumOn.allowNativeKeyFilter, true);
      assert.strictEqual(tv.guideRestarts, 0, 'guidepatch never runs');
      assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), true);
      assert.deepEqual(tv.servicesTurnedOn, ['voiceconductor'], 'legacy voiceconductor service restored');
      assert.deepEqual(tv.releasedBlocks, ['amazon.alexa.view'], 'legacy alexa block released');
      var savedAfterMigrate = JSON.parse(fs.readFileSync(path.join(stateDir, 'remotekeys.json'), 'utf8'));
      assert.strictEqual(savedAfterMigrate.keys.voice, 'youtube.leanback.v4', 'ai migrated to voice');
      assert.strictEqual(savedAfterMigrate.keys.ai, undefined);
      console.log('  ✓ setNativeKeyFilterAllowed enables live, migrates ai->voice, cleans legacy LG overrides, and skips guidepatch');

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

    // Voice (428) migrated from ai launches YouTube over socket
    sendEv(428, 0, function () {
      assert.strictEqual(tv.launches[0].id, 'youtube.leanback.v4');

      // Nothing on Netflix (1037)
      rk.setRemoteKey('netflix', 'nothing', '', function (r1) {
        assert.strictEqual(r1.ok, true);
        var beforeNothing = tv.launches.length;
        sendEv(1037, 0, function () {
          assert.strictEqual(tv.launches.length, beforeNothing);

          // Screen off on Blue (401): fires on release only if Active
          rk.setRemoteKey('blue', 'open', 'action:screenOff', function (r2) {
            assert.strictEqual(r2.ok, true);
            sendEv(401, 0, function () {
              assert.strictEqual(tv.screenOffCalls, 0, 'not blanked on press');
              sendEv(401, 1, function () {
                assert.strictEqual(tv.screenOffCalls, 1, 'blanked on release');
                // When already off, press+release does nothing
                tv.powerState = 'Screen Off';
                sendEv(401, 0, function () {
                  sendEv(401, 1, function () {
                    assert.strictEqual(tv.screenOffCalls, 1, 'ignored when already off');
                    tv.powerState = 'Active';

                    // Power off on Yellow (400): fires on release
                    rk.setRemoteKey('yellow', 'open', 'action:powerOff', function (r3) {
                      assert.strictEqual(r3.ok, true);
                      sendEv(400, 0, function () {
                        assert.strictEqual(tv.powerOffCalls, 0);
                        sendEv(400, 1, function () {
                          assert.strictEqual(tv.powerOffCalls, 1);

                          // Settings Bar on Settings (139) triggers readAhead
                          rk.setRemoteKey('settings', 'open', 'com.tvweb.settingsbar', function (r4) {
                            assert.strictEqual(r4.ok, true);
                            sendEv(139, 0, function () {
                              assert.strictEqual(tv.readAhead, 1);
                              assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.tvweb.settingsbar');

                              // Add-on action on Green (399)
                              rk.setRemoteKey('green', 'open', 'addon:demo:open', function (r5) {
                                assert.strictEqual(r5.ok, true);
                                sendEv(399, 0, function () {
                                  var last = tv.launches[tv.launches.length - 1];
                                  assert.strictEqual(last.id, 'com.tvweb.addon.demo');
                                  assert.deepEqual(last.params, { action: 'open' });

                                  // Hold-only on Guide (362): short press hands back via sendKeyCode; hold opens YouTube
                                  rk.setRemoteKey('guide', 'open', 'youtube.leanback.v4', function (r6) {
                                    assert.strictEqual(r6.ok, true);
                                    // Hold-only on Amazon (>511, press still Default) must be refused
                                    rk.setRemoteKey('amazon', 'open', 'youtube.leanback.v4', function (rBad) {
                                      assert.strictEqual(rBad.ok, false);
                                      sendEv(362, 0, function () {
                                        sendEv(362, 1, function () {
                                          assert.deepEqual(tv.sentKeys, [362], 'short press handed back');
                                          // Wait for nativeKeyFilterPassMs (40 ms) bypass to end before sending hold press.
                                          waitFor(function () { return configHasCode(362); }, 5000, 'Guide passThrough bypass expiry', function () {
                                          var launchesBeforeGuideHold = tv.launches.length;
                                          sendEv(362, 0, function () {
                                            fireHoldTimer('Guide hold timer armed', function (tGuide) {
                                            assert.strictEqual(tGuide.ms, 600);
                                            waitFor(function () { return tv.launches.length > launchesBeforeGuideHold; }, 5000, 'Guide hold launch', function () {
                                              sendEv(362, 1, function () {
                                                assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'youtube.leanback.v4');

                                                // Brightness up + repeat pacing + homeAdjust on CH+ (402)
                                                rk.setRemoteKey('channelup', 'open', 'action:brightnessUp', function (r7) {
                                                  assert.strictEqual(r7.ok, true);
                                                  sendEv(402, 0, function () {
                                                    assert.strictEqual(tv.backlight, 60);
                                                    sendEv(402, 2, function () {
                                                      assert.strictEqual(tv.backlight, 70, '1st repeat steps');
                                                      sendEv(402, 2, function () {
                                                        assert.strictEqual(tv.backlight, 70, '2nd repeat skipped');

                                                        // Home Assistant press and hold_start/hold_stop on Red (398)
                                                        rk.setRemoteKey('red', 'open', 'action:homeAssistant', function (r8) {
                                                          assert.strictEqual(r8.ok, true);
                                                          sendEv(398, 0, function () {
                                                            sendEv(398, 1, function () {
                                                              assert.deepEqual(tv.haEvents, ['red:press']);
                                                              sendEv(398, 0, function () {
                                                                fireHoldTimer('HA hold timer armed', function (tHa) {
                                                                assert.strictEqual(tHa.ms, 600);
                                                                waitFor(function () { return tv.haEvents.length >= 2; }, 5000, 'HA hold_start', function () {
                                                                  sendEv(398, 1, function () {
                                                                    assert.deepEqual(tv.haEvents, ['red:press', 'red:hold_start', 'red:hold_stop']);

                                                                    // Home key (773) opens Glasshouse Bar and hold opens Home
                                                                    tv.homeOpensBar = true;
                                                                    rk.homeOpensBarChanged();
                                                                    waitFor(function () { return rk.nativeHomeBar() && rk.nativeHomeBarOn(); }, 5000, 'native Home Bar enabled', function () {
                                                                      assert.strictEqual(rk.nativeHomeBar(), true);
                                                                      assert.strictEqual(rk.nativeHomeBarOn(), true);
                                                                      sendEv(773, 0, function () {
                                                                        var homeBarLaunch = tv.launches[tv.launches.length - 1];
                                                                        assert.strictEqual(homeBarLaunch.id, 'com.tvweb.homebar');
                                                                        assert.strictEqual(homeBarLaunch.params.home, 'com.webos.app.home');
                                                                        var launchesBeforeHomeHold = tv.launches.length;
                                                                        fireHoldTimer('Home hold timer armed', function (tHome) {
                                                                        assert.strictEqual(tHome.ms, 800);
                                                                        waitFor(function () { return tv.launches.length > launchesBeforeHomeHold; }, 5000, 'Home hold launch', function () {
                                                                          sendEv(773, 1, function () {
                                                                            assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.webos.app.home');

                                                                            // Self-heal reinstalls com.tvweb.homebar if launch fails after restore-keys
                                                                            tv.failHomeBarOnce = true;
                                                                            var barsBefore = tv.bars.length;
                                                                            sendEv(773, 0, function () {
                                                                              assert.ok(tv.bars.slice(barsBefore).indexOf('install:home') !== -1, 'reinstalls missing homebar');
                                                                              assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.tvweb.homebar');
                                                                              sendEv(773, 1, function () {
                                                                                // Over Glasshouse Home itself, short Home stays on Home instead of opening the Bar
                                                                                tv.homeInFront = true;
                                                                                tv.homeTv = false;
                                                                                sendEv(773, 0, function () {
                                                                                  assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.webos.app.home', 'Home over Home stays on Home');
                                                                                  sendEv(773, 1, function () {
                                                                                    // Over TV & Radio on Home, short Home opens the Bar
                                                                                    tv.homeTv = true;
                                                                                    sendEv(773, 0, function () {
                                                                                      assert.strictEqual(tv.launches[tv.launches.length - 1].id, 'com.tvweb.homebar', 'Home over TV & Radio opens Bar');
                                                                                      sendEv(773, 1, function () {
                                                                                        // C4 with MQTT off: homeInFront/foreground stale, extraInfo shows Home card on top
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
                                                                                            // With Home Bar overlay open over Home, short Home sends transition launch to Home Bar
                                                                                            tv.foregroundWindows.push({ displayId: 0, windowType: '_WEBOS_WINDOW_TYPE_OVERLAY', appId: 'com.tvweb.homebar' });
                                                                                            sendEv(773, 0, function () {
                                                                                              var barClose = tv.launches[tv.launches.length - 1];
                                                                                              assert.strictEqual(barClose.id, 'com.tvweb.homebar', 'Home over open Bar launches Bar to transition');
                                                                                              assert.strictEqual(barClose.params.home, 'com.webos.app.home');
                                                                                              sendEv(773, 1, function () {
                                                                                                tv.foregroundWindows = null;
                                                                                                console.log('  ✓ dispatch works for apps, add-ons, nothing, screenOff, powerOff, bars, brightness, holds, HA, and Home Bar');

                                                                                                // Orphan releases/repeats (press went to LG) must return 'N' / be ignored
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

                                                                                                                                // Disable live through controls.doControl('setNativeKeyFilterAllowed', false)
                                                                                                                                controls.doControl('setNativeKeyFilterAllowed', false, function (sumOff) {
                                                                                                                                  assert.strictEqual(sumOff.ok, true);
                                                                                                                                  assert.strictEqual(savedCfg.allowNativeKeyFilter, false);
                                                                                                                                  assert.strictEqual(sumOff.allowNativeKeyFilter, false);
                                                                                                                                  assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), false, 'disabled removes from chain');
                                                                                                                                  assert.strictEqual(nkf.hasRuntimeFiles(), false, 'disabled removes runtime .so');
                                                                                                                                  assert.strictEqual(fs.existsSync(cfgPath), false, 'disabled removes config.bin');

                                                                                                                                  // Failed enable reverts allowNativeKeyFilter to false and returns ok: false
                                                                                                                                  tv.failChainSet = true;
                                                                                                                                  controls.doControl('setNativeKeyFilterAllowed', true, function (sumFail) {
                                                                                                                                    tv.failChainSet = false;
                                                                                                                                    assert.strictEqual(sumFail.ok, false, 'failed chain install fails control');
                                                                                                                                    assert.strictEqual(savedCfg.allowNativeKeyFilter, false, 'config reverted on failed install');
                                                                                                                                    assert.strictEqual(tv.allowNativeKf, false);

                                                                                                                                    // Re-enable and verify fallback screenshot, recheckNative chain repair, active hold preservation, and brightness queue
                                                                                                                                    controls.doControl('setNativeKeyFilterAllowed', true, function (sumReOn) {
                                                                                                                                      assert.strictEqual(sumReOn.ok, true);
                                                                                                                                      assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), true);

                                                                                                                                      // Fallback-only key (netflix, 1037) captures screenshots even without xkb table, and disables LG wake mapping
                                                                                                                                      rk.setRemoteKey('netflix', 'open', 'capture:DISPLAY:1920x1080', function (rShot) {
                                                                                                                                        assert.strictEqual(rShot.ok, true);
                                                                                                                                        var nfMap = tv.mapping.filter(function (e) { return e && e.netflix; })[0].netflix;
                                                                                                                                        assert.strictEqual(nfMap.isActive, false, 'screenshot disables streaming button wake mapping');
                                                                                                                                        assert.notStrictEqual(nfMap.app_id, 'capture:DISPLAY:1920x1080', 'capture id never written as app_id');
                                                                                                                                        sendEv(1037, 0, function () {
                                                                                                                                          assert.deepEqual(tv.screenshots, ['capture:DISPLAY:1920x1080'], 'fallback code captures screenshot');

                                                                                                                                          // recheckNative restores keyFiltersCpp if cleared externally
                                                                                                                                          tv.configs['com.webos.surfacemanager.keyFiltersCpp'] = [
                                                                                                                                            { handler: 'handleKeyBlockByApp', file: '/usr/lib/libpreProcess.so' }
                                                                                                                                          ];
                                                                                                                                          rk.recheckNative(function (okRecheck) {
                                                                                                                                            assert.strictEqual(okRecheck, true);
                                                                                                                                            assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), true, 'recheckNative repairs chain');

                                                                                                                                            // Unchanged HA hold survives recheckNative
                                                                                                                                            var haHoldIdx = tv.haEvents.length;
                                                                                                                                            sendEv(398, 0, function () {
                                                                                                                                              fireHoldTimer('HA hold timer armed before recheckNative', function () {
                                                                                                                                              waitFor(function () { return tv.haEvents.length > haHoldIdx; }, 5000, 'HA hold_start before recheckNative', function () {
                                                                                                                                                assert.strictEqual(tv.haEvents[haHoldIdx], 'red:hold_start');
                                                                                                                                                rk.recheckNative(function () {
                                                                                                                                                  sendEv(398, 1, function () {
                                                                                                                                                    assert.strictEqual(tv.haEvents[haHoldIdx + 1], 'red:hold_stop', 'hold survives recheckNative');

                                                                                                                                                    // Queued native brightness steps do not overwrite each other
                                                                                                                                                    tv.asyncBacklight = true;
                                                                                                                                                    tv.backlight = 50;
                                                                                                                                                    sendEv(402, 0, function () {
                                                                                                                                                      sendEv(402, 2, function () {
                                                                                                                                                        waitFor(function () { return tv.backlight === 70; }, 5000, 'queued async brightness steps', function () {
                                                                                                                                                          tv.asyncBacklight = false;
                                                                                                                                                          assert.strictEqual(tv.backlight, 70, 'queued async brightness steps sum cleanly');
                                                                                                                                                          console.log('  ✓ failed enable reverts, fallback screenshots work, recheckNative repairs chain, and brightness queues');

                                                                                                                                                          // Restore cleans up keyFiltersCpp, config, runtime .so, and remotekeys.json
                                                                                                                                                          rk.restore(function (okR) {
                                                                                                                                                            assert.strictEqual(okR, true);
                                                                                                                                                            assert.strictEqual(nkf.inChain(tv.configs['com.webos.surfacemanager.keyFiltersCpp']), false);
                                                                                                                                                            assert.strictEqual(nkf.hasRuntimeFiles(), false);
                                                                                                                                                            assert.strictEqual(fs.existsSync(cfgPath), false);
                                                                                                                                                            assert.strictEqual(fs.existsSync(path.join(stateDir, 'remotekeys.json')), false);
                                                                                                                                                            cleanup();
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
                                                  });
                                                });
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
