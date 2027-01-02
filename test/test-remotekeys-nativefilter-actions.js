/**
 * test/test-remotekeys-nativefilter-actions.js - Unit tests for webOS 11 native
 * key filter action fixes: brightness bar reinstall on webOS 11, PROGRAMME_INFO
 * foreground gating, media:playpause state lookup, Screen off reapply/lastPress,
 * applyFilterTable error propagation, and restore() handling when setConfigs
 * fails or when the runtime .so file is already missing.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var net = require('net');
var path = require('path');
var rk = require('../server/lib/remotekeys');
var nkf = require('../server/lib/nativekeyfilter');
var util = require('../server/lib/util');
var waitFor = require('./wait-for').waitFor;

console.log('Running test-remotekeys-nativefilter-actions.js ...');

var dir = path.join('/tmp', 'gh-rknfa-' + process.pid + '-' + Date.now());
var stateDir = path.join(dir, 'state');
fs.mkdirSync(dir);
fs.mkdirSync(stateDir);
var fakeSo = path.join(dir, 'libglasshouse-keys.so');
var cfgPath = path.join(dir, 'keyfilter.bin');
var sockPath = path.join(dir, 'kf.sock');
fs.writeFileSync(fakeSo, util.toBuffer('FAKE-NATIVE-SO-ACTIONS'));

var tv;
function resetTv() {
  tv = {
    configs: {
      'com.webos.surfacemanager.keyFiltersCpp': [
        { handler: 'handleKeyBlockByApp', file: '/usr/lib/libpreProcess.so' },
        { handler: 'handleHotkeys', file: '/usr/lib/libappLaunch.so' }
      ]
    },
    mapping: [
      { netflix: { launch_param: null, app_id: 'netflix', isActive: true } },
      { amazon: { launch_param: null, app_id: 'amazon', isActive: true } }
    ],
    launches: [],
    sentKeys: [],
    bars: [],
    inputBarKeyCalls: 0,
    foreground: 'com.webos.app.hdmi2',
    playState: '',
    powerState: 'Active',
    screenOffCalls: 0,
    failSetMapping: false,
    failRemoveChain: false,
    onTurnOffScreen: null,
    homeIsGlasshouse: false,
    homeInFront: false,
    guideApp: 'com.tvweb.iptv',
    heldSockets: {}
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
    if (tv.failRemoveChain && params.configs && params.configs[nkf.CHAIN_KEY] &&
        !nkf.inChain(params.configs[nkf.CHAIN_KEY])) {
      return cb({ returnValue: false, errorText: 'refused' });
    }
    Object.keys(params.configs).forEach(function (n) {
      tv.configs[n] = JSON.parse(JSON.stringify(params.configs[n]));
    });
  } else if (uri === 'com.webos.settingsservice/getSystemSettings') {
    r.settings = { mapping_info: JSON.parse(JSON.stringify(tv.mapping)) };
  } else if (uri === 'com.webos.settingsservice/setSystemSettings') {
    if (tv.failSetMapping && params.settings && params.settings.mapping_info) {
      return cb({ returnValue: false, errorText: 'mapping refused' });
    }
    if (params.settings && params.settings.mapping_info) {
      tv.mapping = JSON.parse(JSON.stringify(params.settings.mapping_info));
    }
  } else if (uri === 'com.webos.applicationManager/listApps') {
    r.apps = [{ id: 'youtube.leanback.v4', title: 'YouTube', visible: true }];
  } else if (uri === 'com.webos.applicationManager/getAppInfo') {
    r.returnValue = false;
  } else if (uri === 'com.webos.applicationManager/getForegroundAppInfo') {
    r.appId = tv.foreground;
  } else if (uri === 'com.webos.media/getForegroundAppInfo') {
    r.foregroundAppInfo = tv.players || (tv.playState ? [{ playState: tv.playState }] : []);
  } else if (uri === 'com.webos.applicationManager/launch') {
    tv.launches.push(params);
  } else if (uri === 'com.webos.service.networkinput/test/sendKeyCode') {
    tv.sentKeys.push(params.keyCode);
  } else if (uri === 'com.webos.service.tvpower/power/getPowerState') {
    r.state = tv.powerState;
  } else if (uri === 'com.webos.service.tvpower/power/turnOffScreen') {
    tv.screenOffCalls++;
    if (tv.onTurnOffScreen) tv.onTurnOffScreen();
  } else if (uri === 'com.webos.appInstallService/dev/remove') {
    tv.bars.push('devremove:' + params.id);
  }
  cb(r);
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
  if (ev === 1 && tv.heldSockets[code]) {
    var hc = tv.heldSockets[code];
    delete tv.heldSockets[code];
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
        tv.heldSockets[code] = c;
        finish();
      }
    }
  });
  c.on('error', function () {});
  c.on('close', function () { finish(); });
}

function initRk() {
  rk.init({
    luna: luna,
    stateDir: stateDir,
    filtersDir: path.join(dir, 'no-js-filters'),
    keyTablePath: path.join(dir, 'no-keytable'),
    guideMountInfo: path.join(dir, 'no-mountinfo'),
    profileOverrideDir: path.join(dir, 'no-override'),
    guideExec: function () { throw new Error('guidepatch must not run'); },
    nativeKeyFilterBin: fakeSo,
    nativeKeyFilterConfig: cfgPath,
    nativeKeyFilterSock: sockPath,
    nativeKeyFilterPassMs: 25,
    nativeHoldMs: 30,
    nativeHomeHoldMs: 5000,
    screenOffReapplyMs: [10],
    webosVersion: '11.2.0',
    inputNames: { hdmi2: 'HDMI 2' },
    inputBarAllowed: function () { return false; },
    inputBarApp: function (action, cb) { tv.bars.push(action + ':input'); cb({ ok: true }); },
    onInputBarKey: function () { tv.inputBarKeyCalls++; },
    homeBarApp: function (action, cb) { tv.bars.push(action + ':home'); cb({ ok: true }); },
    homeGuide: function () { return true; },
    homeGuideApp: function () { return tv.guideApp; },
    homeIsGlasshouse: function () { return tv.homeIsGlasshouse; },
    homeInFront: function () { return tv.homeInFront; }
  });
}

function cleanup(err) {
  nkf.stop();
  try {
    [stateDir, dir].forEach(function (d) {
      fs.readdirSync(d).forEach(function (f) { try { fs.unlinkSync(path.join(d, f)); } catch (e) {} });
      fs.rmdirSync(d);
    });
  } catch (e) {}
  if (err) throw err;
  console.log('test-remotekeys-nativefilter-actions.js passed');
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

function netflixEntry() {
  for (var i = 0; i < tv.mapping.length; i++) {
    if (tv.mapping[i] && tv.mapping[i].netflix) return tv.mapping[i].netflix;
  }
  return null;
}

// A previous build could save Programme info on a key LG cannot replay.
function checkProgrammeInfo(next) {
  var file = path.join(stateDir, 'remotekeys.json');
  var info = 'action:programmeInfo';
  fs.writeFileSync(file, JSON.stringify({ keys: { netflix: info } }));
  rk.ensure(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(nkf.inChain(tv.configs[nkf.CHAIN_KEY]), false, 'no intercept for a saved Netflix shortcut');
    assert.strictEqual(netflixEntry().isActive, true, 'Netflix still wakes its app');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).keys.netflix, info);
    rk.getRemoteKeys(function (res) {
      var keys = {};
      res.keys.forEach(function (k) { keys[k.key] = k; });
      assert.strictEqual(keys.netflix.noProgrammeInfo, true);
      assert.strictEqual(keys.netflix.action, 'lg');
      assert.strictEqual(keys.info.noProgrammeInfo, undefined);
      rk.setRemoteKey('netflix', 'open', info, function (press) {
        assert.strictEqual(press.ok, false);
        rk.setRemoteKey('netflix', 'open', info, function (hold) {
          assert.strictEqual(hold.ok, false);
          fs.unlinkSync(file);
          next();
        }, true);
      });
    });
  });
}

// Home needs the press's ID to close the guide at the next one, and the source to return to.
function checkGuide(next) {
  var presses = [];
  function pressOver(foreground, app, from, cb) {
    tv.foreground = foreground;
    tv.launches = [];
    sendEv(362, 0, function () {
      waitFor(function () { return tv.launches.length === 1; }, function () {
        var launch = tv.launches[0];
        assert.strictEqual(launch.id, app);
        assert.strictEqual(launch.params.glasshouse, 'guide');
        assert.strictEqual(typeof launch.params.press, 'string');
        assert.strictEqual(presses.indexOf(launch.params.press), -1, 'each press has its own ID');
        presses.push(launch.params.press);
        assert.strictEqual(launch.params.from, from, 'pressed over ' + (foreground || 'Home'));
        cb();
      }, 'guide launch');
    });
  }
  tv.guideApp = 'com.webos.app.home';
  rk.setRemoteKey('guide', 'open', 'action:homeGuide', function (set) {
    assert.strictEqual(set.ok, true);
    pressOver('com.webos.app.hdmi2', 'com.webos.app.home', 'com.webos.app.hdmi2', function () {
      pressOver('', 'com.webos.app.home', undefined, function () {
        pressOver('com.example.app', 'com.webos.app.home', undefined, function () {
          pressOver('com.tvweb.iptv', 'com.tvweb.iptv', undefined, function () {
            rk.setRemoteKey('guide', 'lg', '', function (unset) {
              assert.strictEqual(unset.ok, true);
              resetTv();
              console.log('  ✓ the guide launch carries a press ID and the input or app to return to');
              next();
            });
          });
        });
      });
    });
  });
}

function restoreWithBar(cb) {
  rk.setRemoteKey('input', 'open', 'com.tvweb.inputbar', function (result) {
    assert.strictEqual(result.ok, true);
    tv.bars = [];
    tv.failRemoveChain = true;
    rk.restore(cb);
  });
}

initRk();
checkProgrammeInfo(function () { checkGuide(function () { rk.ensure(afterEnsure); }); });
function afterEnsure(ok) {
  assert.strictEqual(ok, true);
  assert.strictEqual(nkf.inChain(tv.configs[nkf.CHAIN_KEY]), false, 'no key set yet, so plugin stays out of chain');

  // 1. setBrightnessBarStyle on webOS 11 removes and reinstalls com.tvweb.inputbar
  rk.setRemoteKey('channelup', 'open', 'action:brightnessUp', function (rBr) {
    assert.strictEqual(rBr.ok, true);
    assert.strictEqual(nkf.inChain(tv.configs[nkf.CHAIN_KEY]), true, 'plugin enters chain once a key is set');
    rk.setBrightnessBarStyle('horizontal', function (rH1) {
      assert.strictEqual(rH1.ok, true);
      tv.bars = [];
      tv.inputBarKeyCalls = 0;
      rk.setBrightnessBarStyle('none', function (rNone) {
        assert.strictEqual(rNone.ok, true);
        assert.deepEqual(tv.bars, ['remove:input'], 'switching brightness bar to none removes input bar');
        tv.bars = [];
        rk.setBrightnessBarStyle('horizontal', function (rH2) {
          assert.strictEqual(rH2.ok, true);
          assert.deepEqual(tv.bars, ['install:input'], 'switching brightness bar back on reinstalls input bar on webOS 11');
          assert.strictEqual(tv.inputBarKeyCalls, 1, 'onInputBarKey called when reinstalling brightness bar on webOS 11');
          console.log('  ✓ setBrightnessBarStyle reinstalls input bar on webOS 11');

          // 2. PROGRAMME_INFO gates on foreground app (HDMI hands back, IPTV / Glasshouse Home launch info)
          rk.setRemoteKey('info', 'open', 'action:programmeInfo', function (rInfo) {
            assert.strictEqual(rInfo.ok, true);
            tv.foreground = 'com.webos.app.hdmi2';
            sendEv(358, 0, function () {
              waitFor(function () { return tv.sentKeys.indexOf(358) !== -1; }, function () {
                assert.strictEqual(tv.launches.length, 0, 'PROGRAMME_INFO over HDMI must not launch IPTV');
                waitFor(function () { return configHasCode(358); }, function () {
                tv.foreground = 'com.tvweb.iptv';
                sendEv(358, 0, function () {
                  waitFor(function () { return tv.launches.length === 1; }, function () {
                    assert.strictEqual(tv.launches[0].id, 'com.tvweb.iptv');
                    assert.strictEqual(tv.launches[0].params.glasshouse, 'info');
                    tv.foreground = 'com.webos.app.home';
                    tv.homeIsGlasshouse = true;
                    sendEv(358, 0, function () {
                      waitFor(function () { return tv.launches.length === 2; }, function () {
                        assert.strictEqual(tv.launches[1].id, 'com.webos.app.home');
                        assert.strictEqual(tv.launches[1].params.glasshouse, 'info');
                        tv.homeIsGlasshouse = false;
                        console.log('  ✓ PROGRAMME_INFO hands back on HDMI and opens info on IPTV / Glasshouse Home');

                        // 3. media:playpause sends OK on HDMI, pause while playing, play while paused
                        rk.setRemoteKey('green', 'open', 'media:playpause', function (rPp) {
                          assert.strictEqual(rPp.ok, true);
                          tv.sentKeys = [];
                          tv.foreground = 'com.webos.app.hdmi2';
                          tv.playState = 'playing';
                          sendEv(399, 0, function () {
                            waitFor(function () { return tv.sentKeys.length === 1; }, function () {
                              assert.strictEqual(tv.sentKeys[0], 28, 'playpause sends OK on HDMI');
                              tv.foreground = 'youtube.leanback.v4';
                              tv.players = [{ playState: 'paused' }, { playState: 'playing' }];
                              sendEv(399, 0, function () {
                                waitFor(function () { return tv.sentKeys.length === 2; }, function () {
                                  assert.strictEqual(tv.sentKeys[1], 119, 'playpause sends pause when the second session is playing');
                                  tv.players = [{ playState: 'paused' }];
                                  sendEv(399, 0, function () {
                                    waitFor(function () { return tv.sentKeys.length === 3; }, function () {
                                      assert.strictEqual(tv.sentKeys[2], 207, 'playpause sends play when player is paused');
                                      console.log('  ✓ media:playpause sends OK on HDMI, pause while playing, play while paused');

                                      // 4. action:screenOff release reapplies mapping_info and cancels re-blank on follow-up press
                                      rk.setRemoteKey('netflix', 'nothing', '', function (rNf) {
                                        assert.strictEqual(rNf.ok, true);
                                        assert.strictEqual(netflixEntry().isActive, false);
                                        rk.setRemoteKey('blue', 'open', 'action:screenOff', function (rSo) {
                                          assert.strictEqual(rSo.ok, true);
                                          tv.onTurnOffScreen = function () {
                                            tv.mapping[0].netflix.isActive = true;
                                            tv.onTurnOffScreen = null;
                                          };
                                          sendEv(401, 0, function () {
                                            sendEv(401, 1, function () {
                                              waitFor(function () { return tv.screenOffCalls === 1 && netflixEntry().isActive === false; }, function () {
                                                // Hold action:screenOff on Red (398): triggers screenOff(), starts a re-blank check, and reapplies mapping_info
                                                rk.setRemoteKey('red', 'open', 'action:screenOff', function (rRed) {
                                                  assert.strictEqual(rRed.ok, true);
                                                  tv.powerState = 'Active';
                                                  tv.onTurnOffScreen = function () {
                                                    tv.mapping[0].netflix.isActive = true;
                                                    tv.onTurnOffScreen = null;
                                                  };
                                                  sendEv(398, 0, function () {
                                                    waitFor(function () { return tv.screenOffCalls === 2 && netflixEntry().isActive === false; }, function () {
                                                      // Follow-up press changes the press sequence, cancelling screenOff()'s 500 ms re-blank check.
                                                      sendEv(398, 1, function () {
                                                        sendEv(398, 0, function () {
                                                          sendEv(398, 1, function () {
                                                            setTimeout(function () {
                                                              assert.strictEqual(tv.screenOffCalls, 2, 'follow-up press cancels screenOff re-blank check');
                                                              console.log('  ✓ action:screenOff reapplies mapping_info and cancels re-blank on follow-up press');

                                                              // 5. applyNativeFilter propagates applyFilterTable failure
                                                              tv.failSetMapping = true;
                                                              rk.setRemoteKey('amazon', 'nothing', '', function (rFail) {
                                                                tv.failSetMapping = false;
                                                                assert.strictEqual(rFail.ok, false, 'mapping_info write failure must fail setRemoteKey');
                                                                console.log('  ✓ applyNativeFilter propagates applyFilterTable failure');

                                                                // 6a. restore() preserves remotekeys.json when setConfigs fails
                                                                restoreWithBar(function (okFail) {
                                                                  tv.failRemoveChain = false;
                                                                  assert.strictEqual(okFail, false, 'failed chain removal reports false');
                                                                  assert.deepEqual(tv.bars, [], 'failed restore leaves the Input Bar installed');
                                                                  assert.strictEqual(fs.existsSync(path.join(stateDir, 'remotekeys.json')), true, 'remotekeys.json preserved when restore fails');

                                                                  // 6b. restore() still strips keyFiltersCpp if runtime .so vanished while nativeFilterInChain is true
                                                                  fs.readdirSync(stateDir).forEach(function (f) {
                                                                    if (f.indexOf('libglasshouse-keys-') === 0) fs.unlinkSync(path.join(stateDir, f));
                                                                  });
                                                                  assert.strictEqual(nkf.hasRuntimeFiles(), false);
                                                                  assert.strictEqual(nkf.inChain(tv.configs[nkf.CHAIN_KEY]), true);
                                                                  // Fresh init simulates CLI restore-keys where nativeFilterAllowed is false
                                                                  rk.init({
                                                                    luna: luna,
                                                                    stateDir: stateDir,
                                                                    filtersDir: path.join(dir, 'no-js-filters'),
                                                                    keyTablePath: path.join(dir, 'no-keytable'),
                                                                    guideLibrary: path.join(dir, 'no-libappLaunch'),
                                                                    systemUiLibrary: path.join(dir, 'no-libsystemUI'),
                                                                    preProcessLibrary: path.join(dir, 'no-libpreProcess'),
                                                                    nativeKeyFilterBin: fakeSo,
                                                                    nativeKeyFilterConfig: cfgPath,
                                                                    nativeKeyFilterSock: sockPath,
                                                                    webosVersion: '11.2.0'
                                                                  });
                                                                  rk.restore(function (okClean) {
                                                                    assert.strictEqual(okClean, true);
                                                                    assert.ok(tv.bars.indexOf('devremove:com.tvweb.inputbar') !== -1, 'successful restore removes the bar');
                                                                    assert.strictEqual(nkf.inChain(tv.configs[nkf.CHAIN_KEY]), false, 'restore strips keyFiltersCpp even without runtime .so on disk');
                                                                    assert.strictEqual(fs.existsSync(path.join(stateDir, 'remotekeys.json')), false);
                                                                    console.log('  ✓ restore() preserves map on failure and strips keyFiltersCpp without runtime .so');
                                                                    cleanup();
                                                                  });
                                                                });
                                                              });
                                                            }, 560);
                                                          });
                                                        });
                                                      });
                                                    }, 'hold screenOff call and reapply');
                                                  });
                                                }, true);
                                              }, 'screenOff reapply of mapping_info');
                                            });
                                          });
                                        });
                                      });
                                    }, 'playpause play');
                                  });
                                }, 'playpause pause');
                              });
                            }, 'playpause OK on HDMI');
                          });
                        });
                      }, 'PROGRAMME_INFO Glasshouse Home launch');
                    });
                  }, 'PROGRAMME_INFO IPTV launch');
                });
                }, 'PROGRAMME_INFO passThrough bypass expiry');
              }, 'PROGRAMME_INFO HDMI hand-back');
            });
          });
        });
      });
    });
  });
}
