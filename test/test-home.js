/**
 * test/test-home.js - Glasshouse Home: the saved layout merges with what the
 * TV has; switching on puts the app's files in LG's Home's place and sam is
 * made to read them before LG's Home is stopped, and switching off the
 * reverse; LG's Home starts on an empty layout while it is taken where that
 * is chosen, and on its own otherwise and whenever it has its place back;
 * LG's Home auto launch is off while it is on, and put back after;
 * LG's notifications and search are on the Apps row; the ways back to LG's Home give its
 * place back until something else is in front; what earlier builds changed is undone once; and a view
 * that sends no heartbeat, or none after a Home press, gets WebAppMgr started
 * again where it is not running, and is otherwise replaced by LG's Home
 *
 * The mount is a symlink here: lib/home-takeover tells a mounted directory by
 * its inode, which a symlink shares. sam is a reader of whatever appinfo.json
 * the directory holds when it is told to scan.
 *
 * Strict ES5: runs on node 0.12.
 */
// Timers run on the suite's own clock (test/fake-clock.js): a step waiting out
// a grace period takes no real time, and cannot fire short of it on a slow runner.
require('./fake-clock').install();
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var compat = require('../server/lib/compat');
var names = require('../server/lib/names');
var home = require('../server/lib/home');

console.log('Running test-home.js ...');

var OLD_APP = 'com.tvweb.home';
var LG_HOME = 'com.webos.app.home';
var LG_PID = 2452;
var dir = path.join(os.tmpdir(), 'tvweb-home-' + process.pid);
var appDir = path.join(dir, 'lg-home');
var lgFiles = path.join(dir, 'lg-home-files');
var stageDir = path.join(dir, 'home-takeover');
var procDir = path.join(dir, 'proc');
var layoutDir = path.join(dir, 'manifest');
var checkpointDir = path.join(dir, 'checkpoint');
var CUSTOM_LAYOUT = '<home><!-- glasshouse --><layout/></home>';

function rmrf(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory()) {
    fs.readdirSync(p).forEach(function (f) { rmrf(path.join(p, f)); });
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}
process.on('exit', function () { rmrf(dir); });

function copy(o) { return JSON.parse(JSON.stringify(o)); }

// The TV: its general settings, sam's view of LG's Home, its processes, and what was done to it.
var ORIGINAL = {
  defaultApps: { MembershipApp: 'com.webos.app.overlaymembership' },
  lastInputApp: 'com.webos.app.hdmi2', physicalLastInputApp: 'com.webos.app.hdmi2'
};
var tv;

function lgRunning(on) {
  var p = path.join(procDir, String(LG_PID));
  if (on) {
    if (!fs.existsSync(p)) fs.mkdirSync(p);
    fs.writeFileSync(path.join(p, 'cmdline'), '/usr/bin/' + LG_HOME + '\0{"@system_native_app":true}');
  } else {
    rmrf(p);
  }
}

// WebAppMgr, which runs the view: started by systemctl unless the TV refuses.
var WAM_PID = 4540;
function wamRunning(on) {
  var p = path.join(procDir, String(WAM_PID));
  if (on) {
    if (!fs.existsSync(p)) fs.mkdirSync(p);
    fs.writeFileSync(path.join(p, 'cmdline'), '/usr/bin/WebAppMgr\0--webos-js-flags=');
  } else {
    rmrf(p);
  }
}

function freshTv() {
  rmrf(dir);
  fs.mkdirSync(dir);
  fs.mkdirSync(lgFiles);
  fs.writeFileSync(path.join(lgFiles, 'appinfo.json'), JSON.stringify({ id: LG_HOME, type: 'native' }));
  fs.symlinkSync(lgFiles, appDir);
  fs.mkdirSync(procDir);
  // The Home screen layout feature's file, and LG's Home's checkpoint from its start.
  fs.mkdirSync(layoutDir);
  fs.writeFileSync(path.join(layoutDir, 'home_layoutShelfView.xml'), CUSTOM_LAYOUT);
  fs.mkdirSync(checkpointDir);
  fs.mkdirSync(path.join(checkpointDir, LG_HOME));
  tv = { settings: copy(ORIGINAL), events: [], order: [], preload: [], launched: [], launches: [], tuned: [], samType: 'native', samCategory: null, samRefuses: false,
         oldAppInstalled: false, mountFails: false };
  lgRunning(true);
  wamRunning(true);
}

// sam reads LG's Home's directory when told to, as it does on a scan.
function samScan() {
  if (tv.samRefuses) return;
  var info = JSON.parse(fs.readFileSync(path.join(appDir, 'appinfo.json'), 'utf8'));
  if (tv.samRefusesWeb && info.type === 'web') return;
  tv.samType = info.type;
  tv.samCategory = info.appCategory || null;
  // Reread, sam opens the app from its own folder, not a start copy.
  tv.samFolder = null;
}

// webOS 10 ignores the nudge and rereads one app on a block and release;
// webOS 5 has neither, and there a restart of sam reads the files again.
var samrescan = {
  refresh: function (check, cb) {
    tv.events.push('reread');
    if (tv.rescanAbsent) return cb(false);
    if (!tv.nudgeIgnored) samScan();
    check(function (ok) { cb(ok); });
  },
  rereadApp: function (id, check, cb) {
    if (tv.rescanAbsent || !tv.nudgeIgnored) return cb(false);
    tv.events.push('block and release');
    samScan();
    check(function (ok) { cb(ok); });
  },
  restart: function (check, cb) {
    tv.events.push('restart');
    samScan();
    check(function (ok) { cb(ok); });
  }
};

function exec(file, args, opts, cb) {
  if (file === '/bin/mount') {
    tv.events.push('mount');
    if (!tv.mountFails) {
      fs.unlinkSync(appDir);
      fs.symlinkSync(args[1], appDir);
    }
  } else if (file === '/bin/systemctl') {
    tv.events.push('systemctl ' + args.join(' '));
    if (!tv.wamStartFails) wamRunning(true);
  } else if (file === '/bin/umount') {
    tv.events.push('umount');
    fs.unlinkSync(appDir);
    fs.symlinkSync(lgFiles, appDir);
  }
  process.nextTick(function () { cb(null); });
}

function kill(pid) {
  tv.events.push('stop LG ' + pid);
  rmrf(path.join(procDir, String(pid)));
}

function luna(uri, p, cb) {
  var r = { returnValue: true };
  // Kept apart from tv.events, which other steps compare whole.
  if (uri === 'com.webos.service.preloadmanager/setPreloadPolicy') {
    tv.preload.push(p.application.id + ' ' + p.application.isEnabled);
    if (tv.preloadReplies && tv.preloadReplies.length) {
      var reply = tv.preloadReplies.shift();
      return process.nextTick(function () { cb(reply); });
    }
  }
  if (uri === 'com.webos.service.settings/getSystemSettings') {
    if (tv.settingsReadFails) return process.nextTick(function () { cb({ returnValue: false }); });
    // As a C1 on webOS 6.4.0 answers for defaultApps, which it does not keep at all.
    if (tv.noMatchedSettings && p.keys.join() === 'defaultApps') return process.nextTick(function () { cb({ returnValue: false, errorText: 'There is no matched result from DB' }); });
    r.settings = {};
    // As webOS 7.6.0 and 6.5.3 answer for a key they do not have: the rest, and a failure naming it.
    var absent = p.keys.filter(function (k) { return (tv.missingSettings || []).indexOf(k) !== -1; });
    p.keys.forEach(function (k) { if (absent.indexOf(k) === -1 && tv.settings[k] !== undefined) r.settings[k] = copy(tv.settings[k]); });
    if (absent.length) { r.returnValue = false; r.errorKey = absent; }
  } else if (uri === 'com.webos.service.settings/setSystemSettings') {
    if ((tv.settingsWriteFails && p.settings.screenSaverEnabled === undefined) ||
        (tv.saverWriteFails && p.settings.screenSaverEnabled !== undefined)) {
      return process.nextTick(function () { cb({ returnValue: false }); });
    }
    tv.events.push('settings ' + Object.keys(p.settings).join(','));
    for (var k in p.settings) tv.settings[k] = copy(p.settings[k]);
  } else if (uri === 'com.webos.applicationManager/getAppInfo') {
    if (p.id === LG_HOME) {
      r.appInfo = { id: LG_HOME, type: tv.samType };
      if (tv.samCategory) r.appInfo.appCategory = copy(tv.samCategory);
      if (tv.samFolder) r.appInfo.folderPath = tv.samFolder;
    }
    else if (p.id === 'com.tvweb.iptv' && tv.iptvAppInstalled !== undefined) {
      if (tv.iptvAppInstalled) r.appInfo = { id: p.id }; else r.returnValue = false;
    }
    else if (p.id === 'com.webos.app.notificationcenter' && tv.sidebarApps) {
      r.appInfo = { id: p.id, title: 'Notifications', icon: 'icon_notification.png', folderPath: '/usr/palm/applications/' + p.id };
    } else if (p.id === 'com.webos.app.voice' && tv.sidebarApps) {
      r.appInfo = { id: p.id, title: 'Search', icon: 'icon.png', folderPath: '/usr/palm/applications/' + p.id };
    } else if (p.id === 'airplay' && tv.airplay) {
      // As a C2 (webOS 9.2.2) has it: no launch point, visible false.
      r.appInfo = { id: p.id, title: 'AirPlay', icon: 'AirPlay_Icon-77x77.png', mediumLargeIcon: 'AirPlay_Icon-115x115.png',
                    visible: false, folderPath: '/usr/palm/applications/airplay' };
    } else if (tv.extraInputApps && tv.extraInputApps[p.id]) {
      r.appInfo = tv.extraInputApps[p.id];
    }
    else if (!tv.oldAppInstalled) r = { returnValue: false, errorText: 'Invalid appId specified' };
  } else if (uri === 'com.palm.webappmanager/listRunningApps') {
    r = { returnValue: true, running: tv.pages || [] };
  } else if (uri === 'com.palm.webappmanager/killApp') {
    tv.order.push('kill ' + p.appId);
    if (p.appId === OLD_APP) {
      tv.events.push('close old app');
      tv.oldAppRunning = !!tv.oldAppStuck;
    } else tv.events.push('close page');
  } else if (uri === 'com.webos.applicationManager/running') {
    r.running = (tv.oldAppRunning ? [{ id: OLD_APP }] : []).concat(tv.running || []);
  } else if (uri === 'com.webos.service.tvpower/power/getPowerOnReason') {
    r.reason = tv.powerOnReason || 'remoteKey';
  } else if (uri === 'com.webos.applicationManager/closeByAppId') {
    tv.events.push('close ' + p.id);
    if (tv.closeRefused) r = { returnValue: false, errorText: 'app is not running' };
  } else if (uri === 'airplay.service/showAirplayPage') {
    tv.order.push('airplay page');
    if (tv.airplayPageRefused) r = { returnValue: false, errorText: 'Denied method call' };
  } else if (uri === 'com.webos.service.pkgUpdate/statusAll') {
    r.status = { apps: tv.updates || [] };
  } else if (uri === 'com.webos.service.apiadapter/tv/openChannel') {
    tv.tuned.push(p.channelId);
  } else if (uri === 'com.webos.service.videooutput/getStatus') {
    if (tv.video) r.video = copy(tv.video);
  } else if (uri === 'com.webos.applicationManager/launch') {
    tv.order.push('launch ' + p.id);
    tv.launched.push(p.id);
    tv.launches.push(copy(p));
    if (tv.launchFails) r.returnValue = false;
    if (tv.refuseApp === p.id) r.returnValue = false;
    // As a B4 (webOS 10.3.2) answers while an install over the app runs.
    if (tv.lockedApp === p.id) { r.returnValue = false; r.errorCode = -102; r.errorText = 'app is locked'; }
    // As the same B4 answers a second press while the app starts.
    if (tv.launchingApp === p.id) { r.returnValue = false; r.errorCode = -203; r.errorText = p.id + ' is already launching'; }
    // As lib/luna gives a call whose wait ran out.
    if (tv.silentApp === p.id) r = null;
  } else if (uri === 'com.webos.applicationManager/listLaunchPoints') {
    r.launchPoints = [
      { id: 'netflix', title: 'Netflix', icon: '/x/netflix.png' },
      { id: 'youtube.leanback.v4', title: 'YouTube', icon: '/x/yt.png' },
      { id: 'cdp-30', title: 'Plex', icon: '/x/plex.png' },
      // Hidden on the Apps tab: visible false in its appinfo.
      { id: 'com.webos.app.music', title: 'Music', icon: '/x/music.png', visible: false },
      { id: 'com.webos.app.hdmi1', title: 'HDMI 1', lptype: 'bookmark' }
    ];
    if (tv.newApp) r.launchPoints.push({ id: 'new.app', title: 'New', icon: '/x/new.png' });
    if (tv.colours) r.launchPoints.push(
      { id: 'icon.colour', title: 'Icon', icon: '/x/a.png', iconColor: '#E50914', bgColor: '#000000' },
      { id: 'bg.colour', title: 'Background', icon: '/x/b.png', iconColor: '', bgColor: '#fff' },
      { id: 'bad.colour', title: 'Bad', icon: '/x/c.png', iconColor: 'red' });
    if (tv.haBarApp) r.launchPoints.push({ id: 'com.tvweb.habar', title: 'Home Assistant Bar', icon: '/x/habar.png' });
    // As a B8 (webOS 4.4.3) lists AirPlay's tile: a bookmark of its app.
    if (tv.airplayBookmark) r.launchPoints.push({ id: 'airplay', launchPointId: '1001', lptype: 'bookmark', title: 'AirPlay', icon: '/x/airplay.png' });
    // Saved web pages as a C2 (webOS 9.2.2) lists them: bookmarks of the browser.
    if (tv.savedPages) r.launchPoints.push(
      { id: 'com.webos.app.browser', launchPointId: '576150', lptype: 'bookmark', title: 'home assistant',
        largeIcon: '/x/browser.png', params: { target: 'http://192.168.1.125:8123' } },
      { id: 'com.webos.app.browser', launchPointId: '576151', lptype: 'bookmark', title: 'Weather',
        largeIcon: '/x/browser.png', params: { target: 'https://example.com/weather' } });
    // One saved for the Chromium port, which reads target as LG's browser does.
    if (tv.chromiumPage) r.launchPoints.push(
      { id: 'io.github.sarahahzub.chromium', launchPointId: '576152', lptype: 'bookmark', title: 'Live Sports',
        largeIcon: '/x/chromium.png', params: { target: 'https://example.com/sports' } });
  } else if (uri === 'com.webos.service.eim/addDevice') {
    tv.homeInput = p.appId;
    tv.homeInputLabel = 'Glasshouse Home';
  } else if (uri === 'com.webos.service.eim/setDeviceInfo') {
    tv.homeInputLabel = p.label;
  } else if (uri === 'com.webos.service.eim/deleteDevice') {
    tv.homeInput = null;
  } else if (uri === 'com.webos.service.eim/getLastInput') {
    tv.lastInput = tv.lastInput || { lastSourceId: 'HDMI_2', lastSourceAppId: 'com.webos.app.hdmi2', physicalLastSourceId: 'HDMI_2', physicalLastSourceAppId: 'com.webos.app.hdmi2' };
    Object.keys(tv.lastInput).forEach(function (k) { r[k] = tv.lastInput[k]; });
  } else if (uri === 'com.webos.service.eim/setLastInput') {
    tv.lastInput = tv.lastInput || {};
    tv.lastInput.lastSourceId = p.type;
    tv.lastInput.lastSourceAppId = p.appId;
  } else if (uri === 'com.webos.service.eim/getAllInputStatus' && tv.homeInput && !tv.devices) {
    r.devices = [{ id: 'HDMI_1', label: 'HDMI 1', connected: true, hdmiPlugIn: false }, { id: 'MVPD_IP-' + tv.homeInput, appId: tv.homeInput, label: tv.homeInputLabel }];
  } else if (uri === 'com.webos.service.eim/getAllInputStatus') {
    // As a G3 reports them: a receiver with a console behind it on HDMI 2, HDMI 1 empty.
    r.devices = tv.devices || [
      { id: 'HDMI_1', label: 'HDMI 1', connected: true, hdmiPlugIn: false },
      { id: 'HDMI_2', label: 'STEREO 70s', connected: true, hdmiPlugIn: true, subList: [
        { id: 'SIMPLINK', depth: 1, physicalAddress: 8192, uniqueId: 5, osdName: 'STEREO 70s' },
        { id: 'SIMPLINK', depth: 2, physicalAddress: 9216, uniqueId: 8, osdName: 'PlayStation 5' }
      ] }
    ];
  } else if (uri === 'com.webos.service.apiadapter/tv/getChannelList') {
    r.channelList = (tv.channels || []).map(function (id) { return { channelId: id, channelNumber: id, channelName: id }; });
  } else if (uri === 'com.webos.service.iepg/getChannelList') {
    // As a NANO81 (webOS 6.5.3) lists its IP channels: only here, and only when asked for them.
    tv.ipAsked = (tv.ipAsked || 0) + 1;
    if (p.channelMode === 'IP') r.channelList = copy(tv.ipChannels || []);
  } else if (uri === 'com.webos.applicationManager/getForegroundAppInfo') {
    r.appId = tv.front || '';
  } else if (uri === 'com.webos.surfacemanager/getForegroundWindowInfo') {
    if (tv.windows) r.windows = copy(tv.windows);
  } else if (uri === 'com.webos.surfacemanager/getFocusedWindowInfo') {
    if (tv.focusedReply) return tv.focusedReply(cb);
    if (tv.focusedWindows) r.focusedWindowInfo = copy(tv.focusedWindows);
  } else if (uri === 'com.webos.service.utp.boot/getLastChannelId') {
    r.channelId = tv.lastChannel;
  } else if (uri === 'com.webos.service.apiadapter/tv/getChannelCurrentProgramInfo') {
    tv.guideReads = (tv.guideReads || 0) + 1;
    var show = tv.programmes && tv.programmes[p.channelId];
    if (show) { r.programName = show.title; r.startTime = show.start; r.endTime = show.end; }
  } else if (uri === 'com.webos.service.attachedstoragemanager/listDevices') {
    if (tv.attachedDevices) r.devices = copy(tv.attachedDevices);
  } else if (uri === 'com.webos.service.attachedstoragemanager/ejectDevice') {
    (tv.ejected = tv.ejected || []).push(p.deviceId);
    if (tv.ejectRefused) r = { returnValue: false, errorText: 'device is in use' };
  }
  process.nextTick(function () { cb(r); });
}

// The live state as the server keeps it.
var listeners = [];
var liveState = { state: { onChange: function (fn) { listeners.push(fn); } } };
function foreground(id) {
  listeners.forEach(function (fn) { fn({ group: 'application', key: 'app_id', value: id }); });
}
function powerState(state) {
  listeners.forEach(function (fn) { fn({ group: 'power', key: 'state', value: state }); });
}
function power(on) {
  listeners.forEach(function (fn) { fn({ group: 'power', key: 'screenOn', value: on }); });
}

function system(on) {
  listeners.forEach(function (fn) { fn({ group: 'power', key: 'systemOn', value: on }); });
}

function start(file, opts) {
  listeners = [];
  home.stop();
  freshTv();
  if (file) fs.writeFileSync(path.join(dir, 'home.json'), JSON.stringify(file));
  var o = { luna: luna, liveState: liveState, stateDir: dir, webosVersion: '9.2.2', samrescan: samrescan,
            wakeSettleMs: 1500, revalidateDelayMs: 0, takeoverDir: stageDir, lgHomeDir: appDir, procDir: procDir, exec: exec, kill: kill,
            lgLayoutDir: layoutDir, checkpointDirs: [checkpointDir],
            installApp: function (action, cb) {
              if (action === 'install') tv.oldAppInstalled = true;
              if (action === 'remove') tv.oldAppInstalled = false;
              cb({ ok: true });
            },
            setHomeKey: function (id, cb) {
              tv.homeKey = id;
              cb({ ok: true });
            },
            injectKey: function (code, cb) {
              tv.injected = tv.injected || [];
              tv.injected.push(code);
              if (cb) cb(true);
            },
            setStarting: function (text, cb) { tv.starting = text; cb({ ok: true }); } };
  for (var k in opts || {}) o[k] = opts[k];
  lastInit = o;
  home.init(o);
}
// The options start() gave init, for a restart that keeps the TV's files.
var lastInit = null;

function taken() { return tv.samType === 'web' && fs.realpathSync(appDir) === fs.realpathSync(stageDir); }

function wait(ms, fn) { setTimeout(fn, ms); }
// Until check() holds or ms have passed: for a step a slow runner takes
// longer over, such as node 0.12 on CI.
function until(check, ms, fn) {
  var end = Date.now() + ms;
  (function poll() {
    if (check() || Date.now() >= end) return fn();
    setTimeout(poll, 10);
  })();
}

var steps = [];
var shard = require('./shard');
function step(name, fn) { steps.push({ name: name, fn: fn }); }

// A list past its time to live is answered as it was and read again behind
// the reply; the stub TV answers on the next tick, so by setImmediate the
// read is in and the next catalogue has it.
function catalogueAfterRead(cb) {
  home.catalogue(function () { setImmediate(function () { home.catalogue(cb); }); });
}
function next() {
  if (!next.picked) { steps = shard.pick(steps); next.picked = true; }
  var s = steps.shift();
  if (!s) { console.log('All home tests passed.'); return process.exit(0); }
  s.fn(function () { console.log('  ✓ ' + s.name); next(); });
}

step('Whole rows and the LG Home tile can be hidden, and Reset shows them again', function (done) {
  start({ hiddenRows: ['app', 'app', 'bogus', 7] });
  assert.deepEqual(home.layout().hiddenRows, ['app'], 'known rows, once each');
  home.setLayout({ hiddenRows: ['dev', 'app'], hidden: { app: ['lg-home'] } }, function (r) {
    assert.deepEqual(r.layout.hiddenRows, ['dev', 'app']);
    assert.deepEqual(r.layout.hidden.app, ['lg-home']);
    home.setLayout({ picture: false }, function (r2) {
      assert.deepEqual(r2.layout.hiddenRows, ['dev', 'app'], 'kept by a save that does not name it');
      var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
      assert.deepEqual(saved.hiddenRows, ['dev', 'app']);
      assert.deepEqual(saved.hidden.app, ['lg-home']);
      home.setLayout({ reset: true }, function (r3) {
        assert.deepEqual(r3.layout.hiddenRows, []);
        done();
      });
    });
  });
});

step('Recents exclusions are normalised, saved, preserved and reloaded', function (done) {
  start({ excludedRecents: ['private.app', 'private.app', 7, ''] });
  home.setLayout({ excludedRecents: ['other.app', 'other.app', null] }, function (r) {
    assert.deepEqual(r.layout.excludedRecents, ['other.app']);
    home.setLayout({ picture: false }, function (r2) {
      assert.deepEqual(r2.layout.excludedRecents, ['other.app']);
      var saved = JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8'));
      assert.deepEqual(saved.excludedRecents, ['other.app']);
      start(saved);
      home.setLayout({}, function (r3) {
        assert.deepEqual(r3.layout.excludedRecents, ['other.app']);
        done();
      });
    });
  });
});

step('a layout saved from a dashboard changes the version the view\'s heartbeat brings', function (done) {
  start(null);
  var before = home.beat().layoutVersion;
  assert.ok(before, 'the heartbeat names a version');
  wait(15, function () {
    home.setLayout({ hidden: { dev: ['HDMI_1'] } }, function (r) {
      assert.ok(r.ok, r.error);
      var after = home.beat().layoutVersion;
      assert.notStrictEqual(after, before, 'so the view reloads its layout');
      assert.strictEqual(home.beat().layoutVersion, after, 'and stays put until the next change');
      done();
    });
  });
});

step('the heartbeat brings the remote\'s battery as the layout\'s choice shows it', function (done) {
  var level = 55;
  start(null, { remoteBattery: function () { return { level: level, step: null, status: 'available' }; } });
  assert.strictEqual(home.normalise({}).remoteBattery, 'low', 'shown once low unless chosen otherwise');
  assert.strictEqual(home.normalise({ remoteBattery: 'sometimes' }).remoteBattery, 'low', 'and only one of the choices offered');
  assert.strictEqual(home.beat().remoteBattery, null, 'above the low mark, When low hides it');
  level = 20;
  assert.deepEqual(home.beat().remoteBattery, { level: 20, step: null, low: true }, 'at the mark it shows, drawn as low');
  level = null;
  assert.strictEqual(home.beat().remoteBattery, null, 'and not before a level is read');
  home.setLayout({ remoteBattery: 'always' }, function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.layout.remoteBattery, 'always');
    level = 87.4;
    assert.deepEqual(home.beat().remoteBattery, { level: 87, step: null, low: false }, 'Always shows it at any level');
    home.setLayout({ remoteBattery: 'off' }, function (r2) {
      assert.ok(r2.ok, r2.error);
      level = 5;
      assert.strictEqual(home.beat().remoteBattery, null, 'and Off never does');
      done();
    });
  });
});

step('a remote that reports only High, Medium or Low is shown by that step, not a percentage', function (done) {
  var b = { level: 50, step: 'mid', status: 'available' };
  start(null, { remoteBattery: function () { return b; } });
  assert.strictEqual(home.beat().remoteBattery, null, 'Medium is not low');
  b = { level: 10, step: 'low', status: 'available' };
  assert.deepEqual(home.beat().remoteBattery, { level: null, step: 'low', low: true }, 'Low shows in When low, as Low');
  home.setLayout({ remoteBattery: 'always' }, function (r) {
    assert.ok(r.ok, r.error);
    b = { level: 100, step: 'high', status: 'available' };
    assert.deepEqual(home.beat().remoteBattery, { level: null, step: 'high', low: false }, 'High, never 100%');
    done();
  });
});

step('the Remote battery setting is offered only where the badge could show', function (done) {
  var b = null;
  start(null, { webosVersion: '11.2.0', remoteBattery: function () { return b; } });
  home.status(function (none) {
    assert.strictEqual(none.remoteBatteryAvailable, false, 'not with no remote paired');
    b = { level: null, step: null, status: 'unsupported' };
    home.status(function (unsupported) {
      assert.strictEqual(unsupported.remoteBatteryAvailable, false, 'nor once the read gives up as unsupported');
      b = { level: null, step: null, status: 'waiting' };
      home.status(function (waiting) {
        assert.strictEqual(waiting.remoteBatteryAvailable, true, 'but while a first read is awaited');
        done();
      });
    });
  });
});

step('the heartbeat asks the view to measure its frames only while the trace file is there, and logs what it sends', function (done) {
  start(null);
  var flag = path.join(dir, 'home-trace');
  try { fs.unlinkSync(flag); } catch (e) {}
  assert.strictEqual(home.beat({ focused: true }).trace, false);
  fs.writeFileSync(flag, '');
  var logged = [], log = console.log;
  console.log = function (line) { logged.push(String(line)); };
  try {
    assert.strictEqual(home.beat({ focused: true, perf: { frames: 300, over33: 1, worst: 40 } }).trace, true);
  } finally { console.log = log; }
  assert.ok(logged.some(function (l) { return l.indexOf('home: frames {"frames":300') === 0; }), logged.join(' | '));
  fs.unlinkSync(flag);
  assert.strictEqual(home.beat({ focused: true }).trace, false, 'and stops when it is removed');
  done();
});

step('after a start the rows come from the lists last read, and a change read behind them reloads the view', function (done) {
  start(null);
  home.catalogue(function (c) {
    assert.deepEqual(c.order.app, ['netflix', 'youtube.leanback.v4', 'cdp-30', 'lg-home']);
    var held = [];
    var slowLuna = function (uri, p, cb) {
      if (uri === 'com.webos.applicationManager/listLaunchPoints') return held.push(function () { luna(uri, p, cb); });
      luna(uri, p, cb);
    };
    var lists = fs.readFileSync(path.join(dir, 'home-lists.json'));
    start(null, { luna: slowLuna });
    fs.writeFileSync(path.join(dir, 'home-lists.json'), lists);
    tv.newApp = true;
    var before = home.beat().layoutVersion;
    home.catalogue(function (c2) {
      assert.deepEqual(c2.order.app, c.order.app, 'answered from the saved list while the TV is still asked');
      until(function () { return held.length > 0; }, 2000, function () {
        assert.strictEqual(held.length, 1, 'and the list read again behind it');
        held.shift()();
        until(function () { return home.beat().layoutVersion !== before; }, 2000, function () {
          assert.notStrictEqual(home.beat().layoutVersion, before, 'a list that changed has the view reload');
          home.catalogue(function (c3) {
            assert.ok(c3.order.app.indexOf('new.app') !== -1, 'with the list just read');
            done();
          });
        });
      });
    });
  });
});

step('Glasshouse Bar follows the apps and inputs until it has an order of its own, and a new tile goes after its neighbour', function (done) {
  start({ hideUnused: true, folder: ['youtube.leanback.v4'] });
  home.catalogue(function (c) {
    assert.deepEqual(c.bar, ['netflix', 'cdp-30', 'lg-home', 'more-apps', 'hdmi2:stereo-70s', 'hdmi2:playstation-5'], 'apps, More apps, then inputs in use');
    home.setLayout({ barOrder: ['hdmi2:playstation-5', 'netflix', 'gone.app', 'hdmi2:stereo-70s'], barHidden: ['cdp-30'] }, function (r) {
      assert.strictEqual(r.ok, true);
      assert.deepEqual(r.layout.barHidden, ['cdp-30']);
      home.catalogue(function (own) {
        assert.deepEqual(own.bar, ['hdmi2:playstation-5', 'netflix', 'cdp-30', 'lg-home', 'more-apps', 'hdmi2:stereo-70s'],
          'inputs and apps mixed; those not moved stay after the tile they follow');
        assert.deepEqual(own.order.app, c.order.app, 'Glasshouse Home keeps its own');
        assert.deepEqual(own.order.dev, c.order.dev, 'and so do the inputs');
        home.setLayout({ homeBarInputs: false }, function () {
          home.catalogue(function (apps) {
            assert.deepEqual(apps.bar, ['netflix', 'cdp-30', 'lg-home', 'more-apps'], 'no inputs with those off');
            home.setLayout({ reset: true }, function (back) {
              assert.deepEqual([back.layout.barOrder, back.layout.barHidden], [[], []], 'a reset layout takes them with it');
              done();
            });
          });
        });
      });
    });
  });
});

step('an app has the colour it gives for behind its icon', function (done) {
  start(null);
  tv.colours = true;
  home.catalogue(function (c) {
    var color = function (id) { return c.apps.filter(function (a) { return a.id === id; })[0].color; };
    assert.strictEqual(color('icon.colour'), '#e50914', 'iconColor before bgColor');
    assert.strictEqual(color('bg.colour'), '#ffffff', 'bgColor where iconColor is empty');
    assert.strictEqual(color('bad.colour'), undefined, 'not a colour');
    assert.strictEqual(color('netflix'), undefined, 'none given');
    done();
  });
});

step('saved web pages are apps of their own, opened in the browser at their address', function (done) {
  start(null);
  tv.savedPages = true;
  home.catalogue(function (c) {
    assert.deepEqual(c.order.app, ['netflix', 'youtube.leanback.v4', 'cdp-30', 'page:576150', 'page:576151', 'lg-home']);
    var page = c.apps.filter(function (a) { return a.id === 'page:576150'; })[0];
    assert.strictEqual(page.title, 'home assistant');
    assert.strictEqual(page.icon, '/api/home/icon?id=page%3A576150', 'the browser\'s icon, served as an app\'s');
    assert.strictEqual(page.page, undefined, 'the address is not sent to the view');
    assert.ok(!c.apps.some(function (a) { return a.id === 'com.webos.app.hdmi1'; }), 'input tiles stay out');
    home.iconPath('page:576150', function (icon) {
      assert.strictEqual(icon, '/x/browser.png');
      home.open({ kind: 'app', id: 'page:576151' }, function (r) {
        assert.ok(r.ok, JSON.stringify(r));
        assert.deepEqual(tv.launches.pop(), { id: 'com.webos.app.browser', params: { target: 'https://example.com/weather' } });
        home.open({ kind: 'app', id: 'page:999' }, function (gone) {
          assert.strictEqual(gone.ok, false, 'a page no longer saved does not open');
          done();
        });
      });
    });
  });
});

step('a saved page is left unopened while the chosen browser updates, not opened in the other', function (done) {
  var chosen = 'io.github.sarahahzub.chromium';
  start(null, { pageBrowser: function () { return chosen; } });
  tv.savedPages = true;
  tv.lockedApp = chosen;
  home.open({ kind: 'app', id: 'page:576151' }, function (r) {
    assert.strictEqual(r.ok, false, JSON.stringify(r));
    assert.strictEqual(r.error, 'The browser is updating. Try again in a moment.');
    assert.deepEqual(tv.launched, [chosen], 'LG\'s browser not opened');
    tv.lockedApp = null;
    done();
  });
});

[
  { name: 'is slow to answer its launch', set: 'silentApp' },
  { name: 'is already launching', set: 'launchingApp' }
].forEach(function (c) {
  step('a saved page is not opened in a second browser while the chosen one ' + c.name, function (done) {
    var chosen = 'io.github.sarahahzub.chromium';
    start({ enabled: true }, { pageBrowser: function () { return chosen; } });
    tv.savedPages = true;
    home.start(function () {
      foreground(LG_HOME);
      home.beat();
      tv.windows = [];   // the browser's loading screen: no card window yet
      tv.launched = [];
      tv[c.set] = chosen;
      home.open({ kind: 'app', id: 'page:576151' }, function (r) {
        assert.ok(r.ok, JSON.stringify(r));
        assert.deepEqual(tv.launched, [chosen], 'LG\'s browser not opened');
        wait(12000, function () {
          assert.deepEqual(tv.launched, [chosen], 'nor Home opened over it while it starts');
          // The tile's own browser, chosen: slow the same way, and no failure either.
          tv[c.set] = chosen = 'com.webos.app.browser';
          tv.launched = [];
          home.open({ kind: 'app', id: 'page:576151' }, function (r2) {
            assert.ok(r2.ok, JSON.stringify(r2));
            assert.deepEqual(tv.launched, [chosen], 'launched once');
            tv[c.set] = null;
            home.disable(function () { done(); });
          });
        });
      });
    });
  });
});

step('saved pages open in the browser chosen on the Apps tab, or their own where it will not open', function (done) {
  var chosen = 'io.github.sarahahzub.chromium';
  start(null, { pageBrowser: function () { return chosen; } });
  tv.savedPages = true;
  tv.chromiumPage = true;
  home.catalogue(function (c) {
    assert.ok(c.order.app.indexOf('page:576152') !== -1, 'a tile of Chromium\'s is a page too');
    home.open({ kind: 'app', id: 'page:576151' }, function (r) {
      assert.ok(r.ok, JSON.stringify(r));
      assert.deepEqual(tv.launches.pop(), { id: chosen, params: { target: 'https://example.com/weather' } });
      tv.refuseApp = chosen;
      home.open({ kind: 'app', id: 'page:576151' }, function (r2) {
        assert.ok(r2.ok, JSON.stringify(r2));
        assert.deepEqual(tv.launches.pop(), { id: 'com.webos.app.browser', params: { target: 'https://example.com/weather' } },
          'Chromium uninstalled: LG\'s browser, as the tile would open');
        chosen = 'com.webos.app.browser';
        tv.refuseApp = null;
        home.open({ kind: 'app', id: 'page:576152' }, function (r3) {
          assert.ok(r3.ok, JSON.stringify(r3));
          assert.deepEqual(tv.launches.pop(), { id: 'com.webos.app.browser', params: { target: 'https://example.com/sports' } });
          done();
        });
      });
    });
  });
});

step('the saved layout keeps its order, drops what has gone and appends what is new', function (done) {
  start({ order: { app: ['cdp-30', 'gone.app', 'netflix'], dev: [], ch: [] }, hidden: { app: [], dev: [], ch: [] } });
  home.catalogue(function (c) {
    assert.deepEqual(c.order.app, ['cdp-30', 'netflix', 'youtube.leanback.v4', 'lg-home'], 'an app hidden on the Apps tab is left out');
    assert.deepEqual(c.order.dev, ['hdmi1', 'hdmi2:stereo-70s', 'hdmi2:playstation-5']);
    assert.strictEqual(c.devices[0].unused, true, 'an empty input is listed, marked unused');
    assert.strictEqual(c.devices[2].via, 'STEREO 70s');
    assert.strictEqual(c.devices[2].address, '2.4.0.0');
    done();
  });
});

step('the heartbeat brings the TV\'s screen saver time, and the view at its end starts the screen saver', function (done) {
  var triggers = 0;
  start(null, { screensavers: { launchedShowing: function () { return false; }, trigger: function (cb) { triggers++; cb({ ok: true }); } } });
  tv.settings.screenSaverTimer = '10';
  assert.strictEqual(home.beat().saverIdleMs, null, 'not known until read');
  wait(10, function () {
    assert.strictEqual(home.beat().saverIdleMs, 600000, 'LG\'s minutes, in ms');
    home.startIdleSaver(function (r) {
      assert.strictEqual(r.ok, false, 'not while the view is not in front');
      assert.strictEqual(triggers, 0);
      home.enable(function (e) {
        assert.ok(e.ok, e.error);
        foreground('com.webos.app.home');
        powerState('Screen Saver');
        home.startIdleSaver(function (r2) {
          assert.strictEqual(r2.ok, false, 'not over a screen saver already up, which the trigger would close');
          powerState('Active');
          home.startIdleSaver(function (r3) {
            assert.strictEqual(r3.ok, true);
            assert.strictEqual(triggers, 1, 'started as Start screen saver does');
            delete tv.settings.screenSaverTimer;
            home.disable(function () { done(); });
          });
        });
      });
    });
  });
});

step('the heartbeat says when the view is covered: by the screen saver, or on webOS 4 by what is in front', function (done) {
  start(null, { webosVersion: '4.4.3' });
  foreground(OLD_APP);
  assert.strictEqual(home.beat().covered, false, 'in front');
  powerState('Screen Saver');
  var b = home.beat();
  assert.strictEqual(b.covered, true, 'under the screen saver');
  assert.strictEqual(b.saver, true);
  powerState('Active');
  foreground('com.webos.app.hdmi2');
  b = home.beat();
  assert.strictEqual(b.covered, true, 'behind an input');
  assert.strictEqual(b.saver, false);
  start(null);
  foreground('com.webos.app.hdmi2');
  assert.strictEqual(home.beat().covered, false, 'on webOS 9 the view is LG\'s Home and the screen saver alone covers it');
  var manuallyLaunched = true;
  start(null, { screensavers: { launchedShowing: function () { return manuallyLaunched; } } });
  b = home.beat();
  assert.strictEqual(b.covered, true, 'a saver launched directly from the dashboard covers Home even while tvpower says Active');
  assert.strictEqual(b.saver, true, 'the direct app launch is reported as a saver');
  manuallyLaunched = false;
  b = home.beat();
  assert.strictEqual(b.covered, false, 'Home is uncovered when the manually launched saver closes');
  assert.strictEqual(b.saver, false);
  done();
});

step('where eim does not say which ports are plugged in, as on a B8, the HDMI reading does', function (done) {
  start(null, {
    webosVersion: '4.4.3',
    hdmiInputs: function (cb) {
      cb({ ok: true, inputs: [
        { id: 'HDMI_1', deviceSeen: false, signal: null },
        { id: 'HDMI_2', deviceSeen: true, signal: { port: 3 } },
        { id: 'HDMI_3', deviceSeen: false, signal: null }
      ] });
    }
  });
  // As a B8 (webOS 4.4.3) answers: no hdmiPlugIn, no connected.
  tv.devices = [
    { id: 'HDMI_1', label: 'HDMI 1', activate: false, subList: [], lastUniqueId: 255 },
    { id: 'HDMI_2', label: 'Apple TV', activate: true, subList: [{ id: 'SIMPLINK', osdName: 'Apple TV', uniqueId: 4 }] },
    { id: 'HDMI_3', label: 'HDMI 3', activate: false, subList: [], lastUniqueId: 255 }
  ];
  home.catalogue(function (c) {
    var by = {};
    c.devices.forEach(function (d) { by[d.input] = d; });
    assert.strictEqual(by.hdmi1.unused, true, 'nothing on HDMI 1');
    assert.strictEqual(by.hdmi3.unused, true, 'nothing on HDMI 3');
    assert.ok(!by.hdmi2.unused, 'the Apple TV on HDMI 2');
    done();
  });
});

step('a layout naming one row leaves the other rows as they were saved', function (done) {
  start({ order: { app: ['netflix', 'cdp-30'], dev: [], ch: [] } });
  home.setLayout({ order: { dev: ['hdmi2:playstation-5'] } }, function (r) {
    assert.ok(r.ok);
    assert.deepEqual(r.layout.order.app, ['netflix', 'cdp-30']);
    assert.deepEqual(r.layout.order.dev, ['hdmi2:playstation-5']);
    done();
  });
});

step('device tiles use LG\'s CEC selection contract, or open the port without a usable device ID', function (done) {
  var cases = [
    { id: 'hdmi2:stereo-70s', app: 'com.webos.app.hdmi2', selected: '5' },
    { id: 'hdmi2:playstation-5', app: 'com.webos.app.hdmi2', selected: '8' },
    { uniqueId: 4, selected: '4' },
    { uniqueId: undefined },
    { uniqueId: -1 },
    { uniqueId: 0 },
    { uniqueId: 15 },
    { uniqueId: 255 },
    { plain: true }
  ];
  (function nextCase() {
    var c = cases.shift();
    if (!c) return done();
    start(null);
    if (!c.id) {
      tv.devices = [{ id: 'HDMI_4', hdmiPlugIn: true, subList: c.plain ? [] :
        [{ id: 'SIMPLINK', depth: 1, osdName: 'Player', uniqueId: c.uniqueId }] }];
      c.id = c.plain ? 'hdmi4' : 'hdmi4:player';
      c.app = 'com.webos.app.hdmi4';
    }
    home.open({ kind: 'dev', id: c.id }, function (r) {
      assert.ok(r.ok, c.id);
      // As the G3's native InputPicker launches a selected CEC source.
      var expected = { id: c.app };
      if (c.selected) expected.params = { id: 'uniqueId', value: c.selected };
      assert.deepEqual(tv.launches, [expected], c.id + ', CEC ID ' + c.uniqueId);
      nextCase();
    });
  })();
});

step('the catalogue\'s rev holds for the same rows, moves with the layout, and not with a programme boundary', function (done) {
  var tvRevision = 1;
  start(null, { iptv: {
    rowItems: function () { return []; }, rowStatus: function () { return null; },
    hasPlaylists: function () { return false; }, onHome: function () { return false; }, revision: function () { return tvRevision; }
  } });
  home.catalogueReply(function (first) {
    assert.ok(first.ok && first.rev, 'a rev is given');
    home.catalogueReply(function (again) {
      assert.strictEqual(again.rev, first.rev, 'the same rows, the same rev');
      tvRevision++;
      home.catalogueReply(function (boundary) {
        assert.strictEqual(boundary.rev, first.rev, 'an IPTV programme boundary leaves the rev');
        assert.notStrictEqual(boundary.layoutVersion, first.layoutVersion, 'though the view is told to look');
        home.setLayout({ order: { app: ['cdp-30', 'netflix'] } }, function (r) {
          assert.ok(r.ok, r.error);
          home.catalogueReply(function (moved) {
            assert.notStrictEqual(moved.rev, first.rev, 'a new order is a new rev');
            done();
          });
        });
      });
    });
  });
});

step('a list past its time is answered at once and read behind; a failed read keeps it', function (done) {
  var now = 1000, failing = false, calls = [];
  start(null, { now: function () { return now; }, luna: function (uri, p, cb) {
    calls.push(uri);
    if (failing && uri === 'com.webos.applicationManager/listLaunchPoints') return process.nextTick(function () { cb(null); });
    luna(uri, p, cb);
  } });
  home.catalogue(function (first) {
    assert.ok(first.apps.length, 'the first read is waited for');
    calls = [];
    home.catalogue(function () {
      assert.deepEqual(calls, [], 'inside its time, nothing is read');
      failing = true;
      now += 60000;
      home.catalogue(function (stale) {
        assert.deepEqual(stale.apps, first.apps, 'past it, the list as it was, at once');
        setImmediate(function () {
          assert.ok(calls.indexOf('com.webos.applicationManager/listLaunchPoints') !== -1, 'and read again behind');
          home.catalogue(function (kept) {
            assert.deepEqual(kept.apps, first.apps, 'a failed read keeps the list');
            done();
          });
        });
      });
    });
  });
});

step('an input with no signal is marked on a copy, so the saved list does not change at each read', function (done) {
  var now = 1000;
  start(null, { now: function () { return now; }, hdmiSignal: function (cb) { cb({ 3: { powered: false, locked: false } }); } });
  tv.devices = [{ id: 'HDMI_3', label: 'HDMI 3', hdmiPlugIn: true, subList: [] }];
  home.catalogueReply(function (first) {
    assert.strictEqual(first.devices.filter(function (d) { return d.id === 'hdmi3'; })[0].noSignal, true);
    var version = first.layoutVersion;
    now += 60000;
    home.catalogueReply(function () {
      setImmediate(function () {
        home.catalogueReply(function (later) {
          assert.strictEqual(later.layoutVersion, version, 'the view is not reloaded');
          assert.strictEqual(later.rev, first.rev);
          var saved = fs.readFileSync(path.join(dir, 'home-lists.json'), 'utf8');
          assert.strictEqual(saved.indexOf('noSignal'), -1, 'nothing of it is saved');
          done();
        });
      });
    });
  });
});

step('an input whose source is powered but sends no picture has no signal; one with a link is connected', function (done) {
  // A MacBook asleep on a C2: +5V on the cable, no link, as with the TV off.
  var sig = { 2: { powered: true, locked: false }, 3: { powered: true, locked: true } };
  start(null, { hdmiSignal: function (cb) { cb(sig); } });
  tv.devices = [{ id: 'HDMI_2', label: 'HDMI 2', hdmiPlugIn: true, subList: [] },
    { id: 'HDMI_3', label: 'HDMI 3', hdmiPlugIn: true, subList: [] }];
  home.catalogueReply(function (c) {
    function dev(id) { return c.devices.filter(function (d) { return d.id === id; })[0]; }
    assert.strictEqual(dev('hdmi2').noSignal, true, 'powered with no link is no signal');
    assert.strictEqual(dev('hdmi3').noSignal, undefined, 'a link is connected');
    done();
  });
});

step('media servers listed in a new order are the same list, and do not reload the view', function (done) {
  var now = 1000;
  start(null, { now: function () { return now; } });
  var a = { deviceType: 'dms', deviceId: 'RINCON_A', deviceName: 'Sonos A' };
  var b = { deviceType: 'dms', deviceId: 'RINCON_B', deviceName: 'Sonos B' };
  tv.attachedDevices = [a, b];
  home.catalogue(function () {
    var version = home.layoutVersion();
    tv.attachedDevices = [b, a];
    now += 60000;
    catalogueAfterRead(function () {
      assert.strictEqual(home.layoutVersion(), version);
      done();
    });
  });
});

step('the guide is answered from its last read until a programme in it ends', function (done) {
  // 13:00 to 13:30 and 13:30 to 14:00 UTC, as getChannelCurrentProgramInfo writes them.
  var now = Date.UTC(2026, 10, 26, 13, 10);
  start({ channels: ['1_1'] }, { now: function () { return now; } });
  tv.programmes = { '1_1': { title: 'News', start: '2026,11,26,13,00,00', end: '2026,11,26,13,30,00' } };
  home.guide(function (first) {
    assert.strictEqual(first['1_1'][0].title, 'News');
    var reads = tv.guideReads;
    now += 61000;
    tv.programmes['1_1'].title = 'News at One';
    home.guide(function (stale) {
      assert.strictEqual(stale['1_1'][0].title, 'News', 'past its minute, the last read at once');
      setImmediate(function () {
        assert.strictEqual(tv.guideReads, reads + 1, 'and read again behind it');
        // Past 13:30 with the last read's programme over: waited for, not answered empty.
        tv.programmes['1_1'] = { title: 'Quiz', start: '2026,11,26,13,30,00', end: '2026,11,26,14,00,00' };
        now = Date.UTC(2026, 10, 26, 13, 31);
        home.guide(function (after) {
          assert.ok(after['1_1'] && after['1_1'][0].title === 'Quiz', 'a programme that ended is read again before the reply');
          done();
        });
      });
    });
  });
});

step('a guide read with a channel showing nothing is read again before the next reply', function (done) {
  var now = Date.UTC(2026, 10, 26, 13, 10);
  start({ channels: ['1_1', '1_2'] }, { now: function () { return now; } });
  tv.programmes = { '1_1': { title: 'News', start: '2026,11,26,13,00,00', end: '2026,11,26,13,30,00' } };
  home.guide(function (first) {
    assert.ok(!first['1_2'], 'LG had nothing on for 1_2');
    tv.programmes['1_2'] = { title: 'Film', start: '2026,11,26,13,00,00', end: '2026,11,26,15,00,00' };
    now += 61000;
    home.guide(function (next) {
      assert.ok(next['1_2'] && next['1_2'][0].title === 'Film', 'waited for, as LG has it now');
      done();
    });
  });
});

step('a list that changed in a read behind a reply has the view reload, the channels too', function (done) {
  var now = 1000;
  start(null, { now: function () { return now; } });
  tv.channels = ['1_1'];
  home.catalogue(function () {
    var before = home.beat().layoutVersion;
    tv.channels = ['1_1', '1_2'];
    now += 600001;
    home.catalogue(function () {
      until(function () { return home.beat().layoutVersion !== before; }, 2000, function () {
        assert.notStrictEqual(home.beat().layoutVersion, before, 'the view is told to look');
        done();
      });
    });
  });
});

step('a refused read of the last channel is not kept as no channel', function (done) {
  var refuse = true, reads = 0;
  start(null, { luna: function (uri, p, cb) {
    if (uri !== 'com.webos.service.utp.boot/getLastChannelId') return luna(uri, p, cb);
    reads++;
    if (refuse) return process.nextTick(function () { cb({ returnValue: false }); });
    luna(uri, p, cb);
  } });
  tv.channels = ['1_1'];
  tv.lastChannel = '1_1';
  home.catalogue(function () {
    refuse = false;
    home.catalogue(function (second) {
      assert.strictEqual(reads, 2, 'read again');
      assert.strictEqual(second.devices.filter(function (d) { return d.tuner; })[0].channel.id, '1_1');
      done();
    });
  });
});

step('a guide read started before channels changed does not answer or overwrite the new channel list', function (done) {
  var now = Date.UTC(2026, 10, 26, 13, 10), held = null;
  start({ channels: ['1_1'] }, { now: function () { return now; }, luna: function (uri, p, cb) {
    if (uri === 'com.webos.service.apiadapter/tv/getChannelCurrentProgramInfo' && p.channelId === '1_1' && held === 'hold') {
      held = function () { luna(uri, p, cb); };
      return;
    }
    luna(uri, p, cb);
  } });
  tv.programmes = {
    '1_1': { title: 'News', start: '2026,11,26,13,00,00', end: '2026,11,26,13,30,00' },
    '1_2': { title: 'Film', start: '2026,11,26,13,00,00', end: '2026,11,26,15,00,00' }
  };
  held = 'hold';
  home.guide(function () {});
  home.setLayout({ channels: ['1_1', '1_2'] }, function (r) {
    assert.ok(r.ok, r.error);
    home.guide(function (g) {
      assert.ok(g['1_1'] && g['1_2'] && g['1_2'][0].title === 'Film', 'new channel is included, not coalesced onto the old read');
      var finish = held;
      held = null;
      finish();
      setImmediate(function () {
        home.guide(function (after) {
          assert.ok(after['1_2'] && after['1_2'][0].title === 'Film', 'finishing the old read did not overwrite the new cache');
          done();
        });
      });
    });
  });
});

step('a last-channel read started before Live TV left does not stand for the channel left on', function (done) {
  var held = null;
  start(null, { luna: function (uri, p, cb) {
    if (uri === 'com.webos.service.utp.boot/getLastChannelId' && held === 'hold') {
      held = function () { cb({ returnValue: true, channelId: '1_1' }); };
      return;
    }
    luna(uri, p, cb);
  } });
  tv.channels = ['1_1', '1_2'];
  tv.lastChannel = '1_1';
  foreground('com.webos.app.livetv');
  held = 'hold';
  home.catalogue(function () {});
  until(function () { return typeof held === 'function'; }, 1000, function () {
    tv.lastChannel = '1_2';
    foreground('com.webos.app.home');
    var finishStale = held;
    held = null;
    finishStale();
    home.catalogue(function (after) {
      assert.strictEqual(after.devices.filter(function (d) { return d.tuner; })[0].channel.id, '1_2', 'stale read did not poison the cache');
      done();
    });
  });
});

step('the channel Live TV was on is read once, and afresh while Live TV is in front', function (done) {
  var reads = 0;
  start(null, { luna: function (uri, p, cb) {
    if (uri === 'com.webos.service.utp.boot/getLastChannelId') reads++;
    luna(uri, p, cb);
  } });
  tv.channels = ['1_1', '1_2'];
  tv.lastChannel = '1_2';
  home.catalogue(function (first) {
    var tuner = first.devices.filter(function (d) { return d.tuner; })[0];
    assert.strictEqual(tuner.channel.id, '1_2');
    home.catalogue(function () {
      assert.strictEqual(reads, 1, 'behind Home, the last read stands');
      foreground('com.webos.app.livetv');
      tv.lastChannel = '1_1';
      home.catalogue(function (inLive) {
        assert.strictEqual(inLive.devices.filter(function (d) { return d.tuner; })[0].channel.id, '1_1', 'in Live TV, read afresh');
        done();
      });
    });
  });
});

// An Xbox's tile drawn as the port, before eim listed the console on it (#1462).
step('a port that gains a CEC device redraws the view, and its old tile still opens the port', function (done) {
  var now = 1000;
  start(null, { now: function () { return now; } });
  tv.devices = [{ id: 'HDMI_4', label: 'XBOX Game Console', hdmiPlugIn: true, subList: [] }];
  home.catalogue(function (before) {
    assert.deepEqual(before.devices.map(function (d) { return d.id; }), ['hdmi4']);
    var version = home.layoutVersion();
    // The console appears on the port, and the list is read again.
    tv.devices = [{ id: 'HDMI_4', label: 'XBOX Game Console', hdmiPlugIn: true,
                    subList: [{ id: 'SIMPLINK', depth: 1, osdName: 'XBOX', uniqueId: 4 }] }];
    now += 60000;
    catalogueAfterRead(function (after) {
      assert.deepEqual(after.devices.map(function (d) { return d.id; }), ['hdmi4:xbox']);
      assert.notStrictEqual(home.layoutVersion(), version, 'the view is told to draw its tiles again');
      // The tile still on screen opens the port, with the console chosen.
      tv.launches = [];
      home.open({ kind: 'dev', id: 'hdmi4' }, function (r) {
        assert.ok(r.ok, r.error);
        assert.deepEqual(tv.launches, [{ id: 'com.webos.app.hdmi4', params: { id: 'uniqueId', value: '4' } }]);
        // Another port's, or something not a port, is still refused.
        home.open({ kind: 'dev', id: 'hdmi3' }, function (other) {
          assert.strictEqual(other.ok, false);
          home.open({ kind: 'dev', id: 'netflix' }, function (notPort) {
            assert.strictEqual(notPort.ok, false);
            done();
          });
        });
      });
    });
  });
});

step('a tile opens from the list in memory however old, and reads the inputs first only for a device behind a receiver', function (done) {
  var order = [];
  var now = 1000;
  start(null, { now: function () { return now; }, luna: function (uri, params, cb) {
    if (/getAllInputStatus$/.test(uri)) order.push('read');
    if (/applicationManager\/launch$/.test(uri)) order.push('launch');
    luna(uri, params, cb);
  } });
  tv.devices = [{ id: 'HDMI_1', label: 'HDMI 1', hdmiPlugIn: true },
    { id: 'HDMI_2', label: 'HDMI 2', hdmiPlugIn: true, subList: [
      { id: 'SIMPLINK', depth: 1, osdName: 'Receiver', uniqueId: 5 }, { id: 'SIMPLINK', depth: 2, osdName: 'PlayStation 5', uniqueId: 8 }] }];
  now += 600000;
  catalogueAfterRead(function (cat) {
    var behind = cat.devices.filter(function (d) { return d.port === 2; });
    assert.strictEqual(behind.length, 2, JSON.stringify(cat.devices));
    now += 600000;
    order = [];
    home.open({ kind: 'dev', id: behind[1].id }, function (r) {
      assert.ok(r.ok, r.error);
      assert.deepEqual(order, ['read', 'launch']);
      now += 600000;
      order = [];
      home.open({ kind: 'dev', id: 'hdmi1' }, function (r2) {
        assert.ok(r2.ok, r2.error);
        assert.strictEqual(order[0], 'launch', 'the switch comes before any read');
        catalogueAfterRead(function () { done(); });
      });
    });
  });
});

// A console that drops off the TV's CEC list when off is hdmi4 one moment and
// hdmi4:xbox the next: its hiding, place and name go with it (#1462).
step('an input keeps its hiding, place and name whether the TV lists its device or not', function (done) {
  var now = 1000;
  var plain = [{ id: 'HDMI_1', label: 'HDMI 1', hdmiPlugIn: true, subList: [] },
               { id: 'HDMI_4', label: 'XBOX Game Console', hdmiPlugIn: true, subList: [] }];
  var listed = [{ id: 'HDMI_1', label: 'HDMI 1', hdmiPlugIn: true, subList: [] },
                { id: 'HDMI_4', label: 'XBOX Game Console', hdmiPlugIn: true,
                  subList: [{ id: 'SIMPLINK', depth: 1, osdName: 'XBOX', uniqueId: 4 }] }];
  // Saved while the console was not listed.
  start({ order: { app: [], dev: ['hdmi4', 'hdmi1'], ch: [] }, hidden: { app: [], dev: ['hdmi4'], ch: [] },
          deviceNames: { hdmi4: 'Games' } }, { now: function () { return now; } });
  tv.devices = listed;
  home.catalogue(function (c) {
    assert.deepEqual(c.order.dev, ['hdmi4:xbox', 'hdmi1'], 'it keeps its place');
    var xbox = c.devices.filter(function (d) { return d.id === 'hdmi4:xbox'; })[0];
    assert.strictEqual(xbox.name, 'Games', 'and its name');
    var layout = home.layout();
    assert.deepEqual(layout.hidden.dev, ['hdmi4:xbox'], 'and stays hidden');
    // Renamed while listed: the new name, not the old, once it drops off again.
    home.setLayout({ deviceNames: { 'hdmi4:xbox': 'Xbox One' } }, function (saved) {
      assert.ok(saved.ok, saved.error);
      assert.deepEqual(home.layout().deviceNames, { 'hdmi4:xbox': 'Xbox One' }, 'the port\'s old name is replaced');
    assert.deepEqual(layout.order.dev, ['hdmi4:xbox', 'hdmi1']);
    // Off the list again, the port's tile has them back.
    tv.devices = plain;
    now += 60000;
    catalogueAfterRead(function (back) {
      assert.deepEqual(back.order.dev, ['hdmi4', 'hdmi1']);
      assert.deepEqual(home.layout().hidden.dev, ['hdmi4']);
      assert.strictEqual(back.devices.filter(function (d) { return d.id === 'hdmi4'; })[0].name, 'Xbox One', 'with its new name');
      // With two devices on the port, each keeps only its own.
      tv.devices = [{ id: 'HDMI_4', label: 'AV', hdmiPlugIn: true, subList: [
        { id: 'SIMPLINK', depth: 1, osdName: 'Receiver', uniqueId: 5 },
        { id: 'SIMPLINK', depth: 2, osdName: 'XBOX', uniqueId: 4 }] }];
      now += 60000;
      catalogueAfterRead(function () {
        assert.deepEqual(home.layout().hidden.dev, ['hdmi4'], 'neither device takes the port\'s hiding');
        done();
      });
    });
    });
  });
});

step('opening an unstarred IPTV channel accepts the lineup and refuses an unknown channel', function (done) {
  start(null, { iptv: {
    rowItems: function () { return []; },
    lineup: function () { return { channels: [{ id: 'p0a1b2c3d:x1' }] }; }
  } });
  home.open({ kind: 'iptv', id: 'p0a1b2c3d:x1' }, function (r) {
    assert.equal(r.ok, true);
    home.open({ kind: 'iptv', id: 'p0a1b2c3d:x2' }, function (unknown) {
      assert.equal(unknown.ok, false);
      done();
    });
  });
});

step('a C1 lists a Sony receiver as both a tuner and an audio system on HDMI 2', function (done) {
  start({ deviceNames: { 'hdmi2:str-an1000': 'Receiver' } });
  var port = { id: 'HDMI_2', hdmiPlugIn: true, lastUniqueId: -1, subList: [
    { id: 'SIMPLINK', depth: 1, physicalAddress: 8192, uniqueId: 3, osdName: 'STR-AN1000' },
    { id: 'SIMPLINK', depth: 1, physicalAddress: 8192, uniqueId: 5, osdName: 'STR-AN1000' }
  ] };
  tv.devices = [port];
  foreground('com.webos.app.hdmi2');
  home.catalogue(function (c) {
    var on = c.devices.filter(function (d) { return d.port === 2; });
    assert.equal(on.length, 1, 'one tile for both CEC roles');
    assert.equal(on[0].id, 'hdmi2:str-an1000');
    assert.equal(home.portName('hdmi2', port), 'Receiver');
    home.now(function (r) {
      assert.equal(r.title, 'Receiver');
      home.open({ kind: 'dev', id: on[0].id }, function (result) {
        assert.ok(result.ok);
        assert.deepEqual(tv.launches, [{ id: 'com.webos.app.hdmi2', params: { id: 'uniqueId', value: '5' } }]);
        done();
      });
    });
  });
});

step('either CEC role selects the receiver, leaving the player behind it separate', function (done) {
  start({ deviceNames: { 'hdmi2:str-an1000': 'Receiver' } });
  var port = { id: 'HDMI_2', hdmiPlugIn: true, lastUniqueId: 3, subList: [
    { id: 'SIMPLINK', depth: 1, physicalAddress: 8192, uniqueId: 5, osdName: 'STR-AN1000' },
    { id: 'SIMPLINK', depth: 1, physicalAddress: 8192, uniqueId: 3, osdName: ' STR-AN1000 ' },
    { id: 'SIMPLINK', depth: 2, physicalAddress: 9216, uniqueId: 8, osdName: 'Player' }
  ] };
  tv.devices = [port];
  foreground('com.webos.app.hdmi2');
  var cases = [[3, 'Receiver', null], [5, 'Receiver', null], [8, 'Player', 'Receiver'], [-1, 'Receiver / Player', null]];
  (function nextCase() {
    var c = cases.shift();
    if (!c) return done();
    port.lastUniqueId = c[0];
    home.now(function (r) {
      assert.deepEqual([r.title, r.via], c.slice(1), 'selection ' + c[0]);
      nextCase();
    });
  })();
});

step('a matching name alone does not identify a CEC device', function (done) {
  start(null);
  tv.devices = [{ id: 'HDMI_2', hdmiPlugIn: true, subList: [
    { id: 'SIMPLINK', depth: 2, physicalAddress: 8704, uniqueId: 4, osdName: 'Player' },
    { id: 'SIMPLINK', depth: 2, physicalAddress: 9216, uniqueId: 8, osdName: 'Player' },
    { id: 'SIMPLINK', depth: 2, uniqueId: 3, osdName: 'Box' },
    { id: 'SIMPLINK', depth: 2, uniqueId: 5, osdName: 'Box' },
    { id: 'SIMPLINK', depth: 1, physicalAddress: 65535, uniqueId: 1, osdName: 'TV' },
    { id: 'SIMPLINK', depth: 1, physicalAddress: 65535, uniqueId: 2, osdName: 'TV' },
    { id: 'SIMPLINK', depth: 2, physicalAddress: 9216, uniqueId: 11, osdName: 'Player+' }
  ] }];
  home.catalogue(function (c) {
    var on = c.devices.filter(function (d) { return d.port === 2; });
    assert.deepEqual(on.map(function (d) { return d.uniqueId; }), [4, 8, 3, 5, 1, 2, 11]);
    done();
  });
});

step('last watched on a receiver\'s port is the device the TV last selected there', function (done) {
  start(null);
  var hdmi2 = { id: 'HDMI_2', hdmiPlugIn: true, subList: [
    { id: 'SIMPLINK', depth: 1, physicalAddress: 8192, uniqueId: 5, osdName: 'STEREO 70s' },
    { id: 'SIMPLINK', depth: 2, physicalAddress: 9216, uniqueId: 8, osdName: 'PlayStation 5' }
  ] };
  tv.devices = [hdmi2];
  foreground('com.webos.app.hdmi2');
  // The device list stays cached between reads; the selection must not.
  var cases = [
    { last: 8, title: 'PlayStation 5', via: 'STEREO 70s', devices: ['hdmi2:playstation-5'] },
    { last: 5, title: 'STEREO 70s', via: null, devices: ['hdmi2:stereo-70s'] },
    { last: -1, title: 'STEREO 70s / PlayStation 5', via: null, devices: ['hdmi2:stereo-70s', 'hdmi2:playstation-5'] },
    { last: 3, title: 'STEREO 70s / PlayStation 5', via: null, devices: ['hdmi2:stereo-70s', 'hdmi2:playstation-5'] }
  ];
  (function nextCase() {
    var c = cases.shift();
    if (!c) {
      // Under a Home screen the input is still what was on, but not on screen.
      foreground('com.webos.app.home');
      return home.now(function (r) {
        assert.deepEqual([r.kind, r.port, r.behindHome], ['input', 2, true], 'an input under Home is said to be behind it');
        done();
      });
    }
    hdmi2.lastUniqueId = c.last;
    home.now(function (r) {
      assert.deepEqual([r.kind, r.port, r.title, r.via, r.devices, r.behindHome], ['input', 2, c.title, c.via, c.devices, false], 'lastUniqueId ' + c.last);
      nextCase();
    });
  })();
});

step('channels are added and removed, never hidden, and their list is their order', function (done) {
  // A file from before: a moved Channels row and a hidden channel.
  start({ channels: ['a', 'b', 'c'], order: { app: [], dev: [], ch: ['c', 'a', 'b'] }, hidden: { app: [], dev: [], ch: ['b'] } });
  home.setLayout({}, function (r) {
    assert.deepEqual(r.layout.channels, ['c', 'a'], 'the hidden channel is removed, the moved order kept');
    assert.deepEqual(r.layout.order.ch, []);
    assert.deepEqual(r.layout.hidden.ch, []);
    home.setLayout({ order: { ch: ['a', 'c'] } }, function (r2) {
      assert.deepEqual(r2.layout.channels, ['a', 'c'], 'moving the Channels row reorders the channels');
      home.setLayout({ channels: ['a', 'c', 'd'], order: { ch: ['c', 'a'] } }, function (r3) {
        assert.deepEqual(r3.layout.channels, ['c', 'a', 'd'], 'a moved row and an added channel in one save');
        done();
      });
    });
  });
});

step('the LG Home tile can be hidden, and unknown rows are dropped', function (done) {
  start(null);
  home.setLayout({ hidden: { app: ['lg-home', 'netflix'] }, rows: ['ch', 'bogus'] }, function (r) {
    assert.deepEqual(r.layout.hidden.app, ['lg-home', 'netflix']);
    assert.deepEqual(r.layout.rows, ['ch', 'app', 'rec', 'dev', 'sport', 'iptv', 'radio', 'ha']);
    done();
  });
});

step('a layout saved before the Recommended row gets it under Apps', function (done) {
  start({ rows: ['dev', 'app', 'ch'] });
  assert.deepEqual(home.layout().rows, ['dev', 'app', 'rec', 'ch', 'sport', 'iptv', 'radio', 'ha']);
  done();
});

step('radio stations have a row of their own, which follows IPTV\u2019s place, order and switch at first', function (done) {
  start({ rows: ['iptv', 'app', 'dev', 'ch'], hiddenRows: ['iptv'], sort: { iptv: 'recent' } });
  assert.deepEqual(home.layout().rows.slice(0, 3), ['sport', 'iptv', 'radio']);
  assert.deepEqual(home.layout().hiddenRows, ['iptv', 'radio']);
  assert.equal(home.layout().sort.radio, 'recent');
  var row = [{ id: 't1' }, { id: 'r1', radio: true }, { id: 't2' }, { id: 'r2', radio: true }], sent = null;
  start({ rows: ['iptv', 'app', 'dev', 'ch'] }, { iptv: {
    rowItems: function () { return row; }, rowStatus: function () { return null; }, onHome: function () { return true; },
    hasPlaylists: function () { return true; }, setOrder: function (ids) { sent = ids; }, revision: function () { return 1; }
  } });
  home.catalogue(function (c) {
    assert.deepEqual(c.order.iptv, ['t1', 't2']);
    assert.deepEqual(c.order.radio, ['r1', 'r2']);
    home.setLayout({ hiddenRows: ['iptv'], order: { radio: ['r2', 'r1'] } }, function (r) {
      assert.deepEqual(r.layout.hiddenRows, ['iptv'], 'the Radio row stayed on');
      assert.deepEqual(sent, ['t1', 'r2', 't2', 'r1'], 'the other row kept its places');
      home.setLayout({ order: { iptv: ['t2'] } }, function () {
        assert.deepEqual(sent, ['t2', 'r1', 'r2'], 'one left out is taken off, and no station with it');
        done();
      });
    });
  });
});

step('the Radio row alone set to Last opened puts the station opened last first', function (done) {
  var row = [{ id: 't1' }, { id: 't2' }, { id: 'r1', radio: true }, { id: 'r2', radio: true }];
  start({ enabled: true, sort: { iptv: 'custom', radio: 'recent' } }, { iptv: {
    rowItems: function () { return row; }, rowStatus: function () { return null; }, onHome: function () { return true; },
    hasPlaylists: function () { return true; }, revision: function () { return 1; }, lineup: function () { return { channels: row }; }
  } });
  home.open({ kind: 'iptv', id: 'r2' }, function (o) {
    assert.ok(o.ok);
    home.open({ kind: 'iptv', id: 't2' }, function () {
      home.setLayout({ hidden: { dev: [] } }, function () {
        home.catalogue(function (c) {
          assert.deepEqual(c.order.radio, ['r2', 'r1'], 'and a save keeps it');
          assert.deepEqual(c.order.iptv, ['t1', 't2'], 'the IPTV row stays in its own order');
          done();
        });
      });
    });
  });
});

step('apps in More apps are saved, kept by a layout that does not name them, and never also hidden', function (done) {
  start(null);
  home.setLayout({ folder: ['netflix', 'lg-home', 'netflix', 7] }, function (r) {
    assert.ok(r.ok);
    assert.deepEqual(r.layout.folder, ['netflix', 'lg-home'], 'the LG Home tile may go in; repeats and non-strings are dropped');
    // A dashboard's save sends no folder.
    home.setLayout({ hidden: { dev: ['HDMI_1'] } }, function (r2) {
      assert.deepEqual(r2.layout.folder, ['netflix', 'lg-home']);
      home.setLayout({ hidden: { app: ['netflix'] } }, function (r3) {
        assert.deepEqual(r3.layout.folder, ['lg-home'], 'a hidden app leaves the folder');
        home.setLayout({ reset: true }, function (r4) {
          assert.deepEqual(r4.layout.folder, [], 'a reset empties it');
          done();
        });
      });
    });
  });
});

var clock = 0;
function at(id) { clock += 1000; foreground(id); }

step('the TV\'s tuner is the first tile in the Inputs row, on the channel it was last on, and opens Live TV', function (done) {
  start({ order: { app: [], dev: ['hdmi1', 'hdmi2:stereo-70s'], ch: [] } });
  tv.channels = ['c1', 'c2'];
  tv.lastChannel = 'c2';
  home.catalogue(function (c) {
    assert.deepEqual(c.order.dev, ['tv', 'hdmi1', 'hdmi2:stereo-70s', 'hdmi2:playstation-5'], 'first in a row arranged before it was there');
    assert.deepEqual(c.devices[0], { id: 'tv', name: 'TV', input: 'tv', tuner: true, port: 0, via: null, address: null,
                                     channel: { id: 'c2', number: 'c2', name: 'c2' } });
    home.open({ kind: 'dev', id: 'tv' }, function (r) {
      assert.ok(r.ok);
      assert.deepEqual(tv.launches, [{ id: 'com.webos.app.livetv' }]);
      home.setLayout({ order: { dev: ['hdmi1', 'tv'] }, previewAlways: true, previewInTile: true, previewSound: true, previewSize: 'large' }, function (r2) {
        assert.ok(r2.ok);
        assert.strictEqual(r2.layout.previewAlways, true, 'the live preview can be kept on');
        assert.strictEqual(r2.layout.previewInTile, true, 'and shown in its tile');
        assert.strictEqual(r2.layout.previewSound, true, 'and given its sound');
        assert.strictEqual(r2.layout.previewSize, 'large', 'and made larger');
        home.catalogue(function (c2) {
          assert.deepEqual(c2.order.dev.slice(0, 2), ['hdmi1', 'tv'], 'and once placed, it stays where it was put');
          done();
        });
      });
    });
  });
});

step('the guide is told the channel LG\'s Live TV shows behind it, and nothing after anything else', function (done) {
  var played = 0, silent = false;
  start({ enabled: false }, { iptv: {
    rowItems: function () { return []; }, rowStatus: function () { return { tuner: true }; }, front: function () {},
    hasPlaylists: function () { return true; }, onHome: function () { return false; }, revision: function () { return 1; },
    tunerItem: function (id) { return 'p0000000000:' + id; }, playedAt: function () { return played; }
  }, luna: function (uri, p, cb) {
    if (silent && uri === 'com.webos.service.utp.boot/getLastChannelId') return;
    luna(uri, p, cb);
  } });
  tv.lastChannel = '1_1';
  function onTv(cb) { home.catalogueReply(function (c) { cb(c.onTv, c.rev); }, { iptvOnly: true }); }
  onTv(function (before, rev) {
    assert.strictEqual(before, null, 'Live TV was not in front');
    at('com.webos.app.livetv');
    onTv(function (inLive, rev2) {
      assert.strictEqual(inLive, 'p0000000000:1_1');
      assert.strictEqual(rev2, rev, 'which gives the view nothing to draw again');
      tv.lastChannel = '1_2';
      at('com.tvweb.iptv');
      onTv(function (over) {
        assert.strictEqual(over, 'p0000000000:1_2', 'the guide over it, the channel changed there');
        at('com.webos.app.hdmi1');
        at('com.tvweb.iptv');
        onTv(function (hdmi) {
          assert.strictEqual(hdmi, null, 'an input since');
          at('com.webos.app.livetv');
          at('com.tvweb.home');
          played = Infinity;
          onTv(function (after) {
            assert.strictEqual(after, null, 'a channel played in Glasshouse since');
            played = 0;
            silent = true;
            at('com.webos.app.livetv');
            onTv(function (none) {
              assert.strictEqual(none, null, 'a TV that does not say keeps the guide waiting no longer');
              done();
            });
          });
        });
      });
    });
  });
});

step('with Home off, Live TV\'s channel is followed for a guide with the TV\'s own channels, and otherwise not', function (done) {
  var on = false, subs = [];
  function FakeSub(uri, payload) { this.uri = uri; this.payload = payload; this.handlers = {}; subs.push(this); }
  FakeSub.prototype.start = function () { this.started = true; };
  FakeSub.prototype.stop = function () { this.started = false; };
  start({ enabled: false }, { Subscription: FakeSub, iptv: {
    rowItems: function () { return []; }, rowStatus: function () { return {}; }, front: function () {},
    hasPlaylists: function () { return true; }, onHome: function () { return false; }, revision: function () { return 1; },
    tunerOn: function () { return on; }, tunerItem: function (id) { return 'p0000000000:' + id; }, playedAt: function () { return 0; }
  }, luna: function (uri, p, cb) {
    // As an OLED65B8SLC (webOS 4.4.3).
    if (uri === 'com.webos.service.utp.boot/getLastChannelId') return cb({ returnValue: false, errorText: 'Service does not exist' });
    luna(uri, p, cb);
  } });
  function follower() { return subs.filter(function (s) { return s.uri === 'com.webos.service.apiadapter/tv/getCurrentChannel'; })[0]; }
  at('com.webos.app.livetv');
  assert.ok(!follower(), 'no channels of its own in the guide');
  at('com.webos.app.hdmi1');
  on = true;
  at('com.webos.app.livetv');
  var sub = follower();
  assert.ok(sub && sub.started);
  sub.handlers.message({ returnValue: true, channelId: '7_101' });
  sub.handlers.message({ returnValue: true, channelId: '7_102' });
  at('com.tvweb.iptv');
  assert.strictEqual(sub.started, false, 'only while Live TV is in front');
  home.catalogueReply(function (c) {
    assert.strictEqual(c.onTv, 'p0000000000:7_102');
    done();
  }, { iptvOnly: true });
});

step('Home Assistant hears which channel Live TV is on, with Home off and no channels in the guide', function (done) {
  var wanted = false, heard = [], subs = [];
  function FakeSub(uri, payload) { this.uri = uri; this.payload = payload; this.handlers = {}; subs.push(this); }
  FakeSub.prototype.start = function () { this.started = true; };
  FakeSub.prototype.stop = function () { this.started = false; };
  start({ enabled: false }, { Subscription: FakeSub, channelWanted: function () { return wanted; }, channelChanged: function () { heard.push(home.liveChannel()); } });
  function follower() { return subs.filter(function (s) { return s.uri === 'com.webos.service.apiadapter/tv/getCurrentChannel'; })[0]; }
  at('com.webos.app.livetv');
  assert.ok(!follower(), 'nobody asks');
  wanted = true;
  home.followChannel();
  var sub = follower();
  assert.ok(sub && sub.started, 'followed where Live TV was in front already');
  sub.handlers.message({ returnValue: true, channelId: '7_101' });
  sub.handlers.message({ returnValue: true, channelId: '7_101' });
  sub.handlers.message({ returnValue: true, channelId: '7_102' });
  at('com.webos.app.hdmi1');
  assert.deepEqual(heard, ['7_101', '7_102', null], 'each change once, and none once it is left');
  home.followChannel();
  assert.strictEqual(sub.started, false);
  done();
});

step('the TV\'s tile names Glasshouse for the bars to open where the TV\'s own channels play there', function (done) {
  var here = true;
  start(null, { iptvApp: function (action, cb) { cb({ ok: true }); }, iptv: {
    rowItems: function () { return []; }, rowStatus: function () { return { tuner: true }; }, tunerHere: function () { return here; },
    tunerHereItem: function () { return null; }, lastTv: function () { return { id: null, at: 0 }; },
    hasPlaylists: function () { return true; }, onHome: function () { return false; }, revision: function () { return here ? 1 : 2; }
  } });
  tv.channels = ['c1'];
  home.catalogue(function (c) {
    assert.strictEqual(c.devices[0].opens, 'com.tvweb.iptv');
    here = false;
    home.catalogue(function (c2) {
      assert.strictEqual(c2.devices[0].opens, undefined, 'LG\'s Live TV otherwise');
      done();
    });
  });
});

step('where the TV\'s channels play in Glasshouse, its tile has the last one watched there, or LG\'s where its Live TV was on since', function (done) {
  var last = { id: 'c2', at: 0 }, only = { c1: 1, c2: 1 };
  start(null, { iptv: {
    rowItems: function () { return []; }, rowStatus: function () { return { tuner: true, tunerHere: true }; }, tunerHere: function () { return true; },
    tunerHereItem: function (id) { return only[id] ? 'p:' + id : null; }, tunerItem: function (id) { return 'p:' + id; }, playedAt: function () { return last.at; },
    lastTv: function () { return { id: last.id, at: last.at }; },
    watchedTv: function (id) { if (id !== 'p:c1' && id !== 'p:c2') return false; last = { id: id.slice(2), at: Date.now() + 60000 }; return true; },
    hasPlaylists: function () { return true; }, onHome: function () { return false; }, revision: function () { return 1; }
  } });
  tv.channels = ['c1', 'c2'];
  tv.lastChannel = 'c1';
  function plays(cb) { home.catalogue(function (c) { cb(c.devices[0].channel && c.devices[0].channel.plays); }); }
  plays(function (a) {
    assert.strictEqual(a, 'p:c2', 'not the one LG\'s Live TV was last on');
    at('com.webos.app.livetv');
    at('com.webos.app.home');
    plays(function (b) {
      assert.strictEqual(b, 'p:c1', 'LG\'s, watched since');
      home.watched('p:c2', function (r) {
        assert.strictEqual(r.channel.plays, 'p:c2');
        assert.strictEqual(r.channel.id, 'c2');
        home.watched('p1:x1', function (no) {
          assert.strictEqual(no.ok, false);
          last.id = null;
          delete only.c1;
          plays(function (d) {
            assert.strictEqual(d, null, 'none where LG\'s last one cannot play here: the guide opens');
            done();
          });
        });
      });
    });
  });
});

step('the TV\'s tile opens Live TV, and is only recorded where the view opened the guide for it', function (done) {
  start({ sort: { dev: 'recent' } }, {});
  tv.channels = ['c1'];
  home.open({ kind: 'dev', id: 'tv', here: true }, function (r) {
    assert.ok(r.ok);
    assert.deepEqual(tv.launches, []);
    home.open({ kind: 'dev', id: 'tv' }, function (r2) {
      assert.ok(r2.ok);
      assert.strictEqual(tv.launches.length, 1);
      assert.strictEqual(tv.launches[0].id || tv.launches[0], 'com.webos.app.livetv');
      done();
    });
  });
});

step('a channel that plays in Glasshouse says so, and is only recorded where the view plays it', function (done) {
  var here = true;
  start({ channels: ['c1', 'c2'] }, { iptv: {
    rowItems: function () { return []; }, rowStatus: function () { return { tuner: true, tunerHere: here }; },
    tunerHereItem: function (id) { return here && id === 'c1' ? 'p0000000000:t1' : null; },
    hasPlaylists: function () { return true; }, onHome: function () { return false; }, revision: function () { return here ? 1 : 2; }
  } });
  tv.channels = ['c1', 'c2'];
  home.catalogue(function (c) {
    assert.deepEqual(c.channels.map(function (ch) { return ch.plays; }), ['p0000000000:t1', undefined], 'one only LG\'s Live TV can show says nothing');
    here = false;
    home.catalogue(function (c2) {
      assert.deepEqual(c2.channels.map(function (ch) { return ch.plays; }), [undefined, undefined], 'and none once LG\'s Live TV is chosen');
      home.open({ kind: 'ch', id: 'c1', here: true }, function (r) {
        assert.ok(r.ok);
        assert.deepEqual(tv.tuned, []);
        home.open({ kind: 'ch', id: 'c1' }, function (r2) {
          assert.ok(r2.ok);
          assert.deepEqual(tv.tuned, ['c1']);
          done();
        });
      });
    });
  });
});

step('the Channels row has the logos the TV or the collection has for its channels', function (done) {
  start({}, { iptv: {
    rowItems: function () { return []; }, rowStatus: function () { return {}; }, hasPlaylists: function () { return true; }, onHome: function () { return false; },
    revision: function () { return 1; }, tunerLogo: function (id) { return id === 'c1' ? '/api/iptv/logo?id=1' : null; }
  } });
  tv.channels = ['c1', 'c2'];
  home.setLayout({ channels: ['c1', 'c2'] }, function () {
    home.catalogue(function (c) {
      assert.deepEqual(c.channels.map(function (ch) { return [ch.id, ch.logo]; }), [['c1', '/api/iptv/logo?id=1'], ['c2', undefined]]);
      done();
    });
  });
});

step('the TV\'s own channels alone put a TV Guide tile beside the TV\'s, sent apart from the inputs', function (done) {
  var onHome = false, own = true;
  start({ order: { app: [], dev: ['hdmi1'], ch: [] } }, { iptv: {
    rowItems: function () { return []; }, rowStatus: function () { return { tuner: own }; },
    hasPlaylists: function () { return true; }, onHome: function () { return onHome; }, revision: function () { return 1; }
  } });
  tv.channels = ['c1'];
  home.catalogue(function (c) {
    assert.deepEqual(c.order.dev.slice(0, 3), ['tv', 'tv-guide', 'hdmi1'], 'beside the TV\'s own tile');
    assert.deepEqual(c.guideTile, { id: 'tv-guide', name: 'TV Guide', kind: 'guide' });
    assert.ok(!c.devices.some(function (d) { return d.id === 'tv-guide'; }), 'the bars and launchers, which open the devices, are not given it');
    home.open({ kind: 'dev', id: 'tv-guide' }, function (r) {
      assert.ok(r.ok);
      assert.deepEqual(tv.launches, [], 'the view opens the guide itself');
      home.setLayout({ order: { dev: ['tv', 'hdmi1', 'tv-guide'] }, hidden: { dev: ['tv-guide'] } }, function (saved) {
        assert.deepEqual(saved.layout.hidden.dev, ['tv-guide'], 'it can be hidden');
        home.catalogue(function (c2) {
          assert.deepEqual(c2.order.dev.slice(0, 3), ['tv', 'hdmi1', 'tv-guide'], 'and moved');
          onHome = true;
          home.catalogue(function (c3) {
            assert.strictEqual(c3.guideTile, null, 'IPTV\'s row has a guide tile of its own');
            assert.strictEqual(c3.order.dev.indexOf('tv-guide'), -1);
            onHome = false;
            own = false;
            home.catalogue(function (c4) {
              assert.strictEqual(c4.guideTile, null, 'none once the channels are switched off');
              home.open({ kind: 'dev', id: 'tv-guide' }, function (r2) {
                assert.strictEqual(r2.ok, false);
                done();
              });
            });
          });
        });
      });
    });
  });
});

step('an animated background is off unless chosen, and its colours follow the part of the day, a preset or #rrggbb of one\'s own', function (done) {
  assert.strictEqual(home.normalise({}).wallAnim, 'off', 'no animated background unless chosen');
  assert.strictEqual(home.normalise({ wallAnim: 'aquarium' }).wallAnim, 'aquarium');
  ['aurora', 'glow', 'stars', 'ripples'].forEach(function (style) { assert.strictEqual(home.normalise({ wallAnim: style }).wallAnim, style); });
  assert.strictEqual(home.normalise({ wallAnim: 'fireworks' }).wallAnim, 'off', 'and only one of those offered');
  assert.strictEqual(home.normalise({}).animTheme, 'auto', 'its colours follow the part of the day unless chosen');
  assert.strictEqual(home.normalise({ animTheme: 'sunset' }).animTheme, 'sunset');
  assert.strictEqual(home.normalise({ animTheme: 'neon' }).animTheme, 'auto', 'only a preset or custom');
  var own = home.normalise({ animTheme: 'custom', animSky: '#ABCDEF', animLight: 'red' });
  assert.deepEqual([own.animTheme, own.animSky, own.animLight], ['custom', '#abcdef', '#4f8dff'], 'colours of one\'s own are #rrggbb');
  start(null);
  home.setLayout({ wallAnim: 'stars', animTheme: 'ember' }, function (r) {
    assert.ok(r.ok);
    assert.deepEqual([r.layout.wallAnim, r.layout.animTheme], ['stars', 'ember']);
    assert.ok(r.layout.animThemes.some(function (th) { return th.id === 'ember' && th.sky && th.light; }), 'the presets go with the layout');
    done();
  });
});

step('shuffled pictures change every ten minutes unless another of the offered intervals is chosen', function (done) {
  assert.strictEqual(home.normalise({}).wallShuffleMinutes, 10);
  assert.strictEqual(home.normalise({ wallShuffleMinutes: 30 }).wallShuffleMinutes, 30);
  [0, 7, '5', -1, 1e9].forEach(function (m) { assert.strictEqual(home.normalise({ wallShuffleMinutes: m }).wallShuffleMinutes, 10, String(m)); });
  start(null);
  home.setLayout({ wallShuffleMinutes: 1 }, function (r) {
    assert.ok(r.ok);
    assert.strictEqual(r.layout.wallShuffleMinutes, 1);
    assert.deepEqual(r.layout.shuffleMinutes, [1, 5, 10, 15, 30, 60], 'the choices go with the layout');
    done();
  });
});

step('a TV with no channels tuned has no tuner tile, and the tile will not open', function (done) {
  start(null);
  home.catalogue(function (c) {
    assert.strictEqual(c.order.dev.indexOf('tv'), -1);
    assert.strictEqual(c.devices.filter(function (d) { return d.tuner; }).length, 0);
    assert.strictEqual(home.normalise({}).previewAlways, false, 'the live preview is kept on only once switched on');
    assert.strictEqual(home.normalise({}).previewInTile, false, 'and beside the clock unless put in the tile');
    assert.strictEqual(home.normalise({ previewAlways: true, previewInTile: 'yes' }).previewInTile, false);
    assert.strictEqual(home.normalise({}).previewSound, false, 'and silent unless its sound is switched on');
    assert.strictEqual(home.normalise({ previewSound: 'yes' }).previewSound, false);
    assert.strictEqual(home.normalise({}).previewSize, 'small', 'and small unless made larger');
    assert.strictEqual(home.normalise({ previewSize: 'medium' }).previewSize, 'medium');
    assert.strictEqual(home.normalise({ previewSize: 'huge' }).previewSize, 'small', 'and only one of the sizes offered');
    home.open({ kind: 'dev', id: 'tv' }, function (r) {
      assert.strictEqual(r.ok, false);
      assert.deepEqual(tv.launches, []);
      done();
    });
  });
});

function startRecent(cb) {
  clock = 1000;
  start({ enabled: true, channels: ['c1', 'c2', 'c3'], order: { app: ['cdp-30', 'youtube.leanback.v4', 'netflix'] } },
        { now: function () { return clock; } });
  tv.channels = ['c1', 'c2', 'c3'];
  // Opened while the rows are in their own order: nothing is recorded.
  at('netflix');
  home.setLayout({ sort: { app: 'recent', dev: 'recent', ch: 'recent', bogus: 'recent' } }, function (r) {
    assert.deepEqual(r.layout.sort, { app: 'recent', dev: 'recent', ch: 'recent', rec: 'custom', iptv: 'custom', radio: 'custom', ha: 'custom', sport: 'custom' });
    cb();
  });
}

step('a row set to Last opened puts what was opened last first, from the view or not', function (done) {
  startRecent(function () {
    home.catalogue(function (c) {
      assert.deepEqual(c.order.app, ['cdp-30', 'youtube.leanback.v4', 'netflix', 'lg-home'], 'nothing opened yet: the row\'s own order');
      at('netflix');
      at(LG_HOME);
      // HDMI 2 from the remote counts for both devices on it.
      at('com.webos.app.hdmi2');
      tv.lastChannel = 'c3';
      at('com.webos.app.livetv');
      // A G3 asks for the rows before sam names the view in front: Live TV still is.
      home.catalogue(function (c2) {
        assert.deepEqual(c2.order.app, ['netflix', 'cdp-30', 'youtube.leanback.v4', 'lg-home'], 'the LG Home tile stays last');
        assert.deepEqual(c2.order.dev, ['tv', 'hdmi2:stereo-70s', 'hdmi2:playstation-5', 'hdmi1'], 'Live TV, opened last, puts the TV\'s tile first');
        assert.deepEqual(c2.order.ch, ['c3', 'c1', 'c2'], 'the channel Live TV is on');
        at(LG_HOME);
        setImmediate(function () {
          tv.lastChannel = 'c2';
          at('com.webos.app.livetv');
          at(LG_HOME);
          // Asked once Live TV has left, before the channel it was on has been read.
          home.catalogue(function (c3) {
            assert.deepEqual(c3.order.ch, ['c2', 'c3', 'c1'], 'the channel Live TV was left on');
            done();
          });
        });
      });
    });
  });
});

step('IP channels, which only the guide service lists on webOS 6.5, join the tuner\'s in the Channels list', function (done) {
  start({ channels: ['11_686', '1_1'] });
  tv.channels = ['1_1'];
  tv.ipChannels = [
    { channelId: '1_1', channelNumber: '1', channelName: 'Twice' },
    { channelId: '11_686', channelNumber: '686', channelName: 'Pluto TV Space ' },
    { channelId: '11_700', channelNumber: '700', channelName: 'Skipped', skipped: true },
    { channelId: '11_701', channelNumber: '701', channelName: 'Hidden', Invisible: true },
    { channelId: '11_900', channelNumber: '900', channelName: 'Radio', Radio: true }
  ];
  home.catalogue(function (c) {
    assert.strictEqual(c.sources.channels, 3, 'each channel once, none skipped or hidden');
    assert.deepEqual(c.channels, [
      { id: '11_686', number: '686', name: 'Pluto TV Space', radio: false, ip: true },
      { id: '1_1', number: '1_1', name: '1_1', radio: false }
    ]);
    done();
  });
});

step('IP channels are left out, and not asked for, while the Privacy tab blocks LG Channels', function (done) {
  var blocked = { 'lgechannel.com': 'level' };
  start({ channels: ['11_686', '1_1'], sort: { ch: 'shuffle' } },
        { blockedBy: function (name) { return blocked[name] || null; } });
  tv.channels = ['1_1'];
  tv.ipChannels = [{ channelId: '11_686', channelNumber: '686', channelName: 'Pluto TV Space' }];
  home.channelList(function (list) {
    assert.deepEqual(list.map(function (c) { return c.id; }), ['1_1'], 'the tuner\'s channels only');
    assert.ok(!tv.ipAsked, 'the guide service is not asked');
    home.catalogue(function (c) {
      assert.deepEqual(c.channels.map(function (ch) { return ch.id; }), ['1_1'], 'none on the row, added or not');
      // Unblocked, the next read asks for them; blocked again, they go at once, before the list is read again.
      blocked = {};
      start({ channels: ['11_686', '1_1'] }, { blockedBy: function (name) { return blocked[name] || null; } });
      tv.channels = ['1_1'];
      tv.ipChannels = [{ channelId: '11_686', channelNumber: '686', channelName: 'Pluto TV Space' }];
      home.channelList(function (open) {
        assert.strictEqual(open.length, 2, 'both while unblocked');
        blocked = { 'bss.lgechannel.com': 'list' };
        home.channelList(function (again) {
          assert.deepEqual(again.map(function (c) { return c.id; }), ['1_1'], 'gone from the cached list');
          done();
        });
      });
    });
  });
});

step('the channel Live TV is on is followed while it is in front, where utp names another', function (done) {
  var subs = [];
  function FakeSub(uri, payload) { this.uri = uri; this.payload = payload; this.handlers = {}; subs.push(this); }
  FakeSub.prototype.start = function () { this.started = true; };
  FakeSub.prototype.stop = function () { this.started = false; };
  clock = 1000;
  start({ enabled: true, channels: ['11_686', '11_910'], sort: { ch: 'recent' } },
        { now: function () { return clock; }, Subscription: FakeSub, channelRetryMs: 10 });
  tv.ipChannels = [{ channelId: '11_686', channelNumber: '686', channelName: 'Space' },
                   { channelId: '11_910', channelNumber: '910', channelName: 'Cartoons' }];
  // As a NANO81 (webOS 6.5.3) answers while an IP channel plays: cable channel 1.
  tv.lastChannel = '3_0_1';
  at('com.webos.app.livetv');
  var sub = subs.filter(function (s) { return s.uri === 'com.webos.service.apiadapter/tv/getCurrentChannel'; })[0];
  assert.ok(sub && sub.started && sub.payload.subscribe === true, 'followed while Live TV is in front');
  // As the NANO81 answers while Live TV has only just opened, and then sends nothing more.
  sub.handlers.message({ returnValue: false, errorCode: -1000, errorText: 'com.webos.service.utp/bind returns invalid result(response error)' });
  until(function () { return subs.length > 1; }, 1000, function () {
    assert.strictEqual(sub.started, false, 'a refused subscription is dropped');
    sub = subs[1];
    assert.ok(sub.started, 'and made again');
    sub.handlers.message({ returnValue: true, channelId: '11_686' });
    clock += 1000;
    sub.handlers.message({ returnValue: true, channelId: '11_910' });
    at(LG_HOME);
    assert.strictEqual(sub.started, false, 'and no longer once it has left');
    setImmediate(function () {
      home.catalogue(function (c) {
        assert.deepEqual(c.order.ch, ['11_910', '11_686'], 'the channel watched last first');
        assert.strictEqual(c.devices.filter(function (d) { return d.tuner; })[0].channel.id, '11_910', 'and on the TV\'s tile');
        done();
      });
    });
  });
});

step('a Channels row set to Last watched, then random has the channels watched last first and the rest shuffled once a day', function (done) {
  assert.strictEqual(home.normalise({ sort: { ch: 'shuffle' } }).sort.ch, 'shuffle');
  assert.strictEqual(home.normalise({ sort: { app: 'shuffle' } }).sort.app, 'custom', 'only for channels');
  var ids = [];
  for (var i = 1; i <= 50; i++) ids.push('11_' + i);
  clock = Date.UTC(2026, 10, 30, 12, 0);
  start({ enabled: true, sort: { ch: 'shuffle' } }, { now: function () { return clock; } });
  tv.ipChannels = ids.map(function (id) { return { channelId: id, channelNumber: id.slice(3), channelName: 'Ch ' + id }; })
    .concat([{ channelId: '11_99', channelNumber: '99', channelName: 'Radio', Radio: true }]);
  function watch(id, cb) {
    tv.lastChannel = id;
    at('com.webos.app.livetv');
    at(LG_HOME);
    setImmediate(cb);
  }
  function tileIds(c) { return c.channels.map(function (ch) { return ch.id; }); }
  watch('11_7', function () {
    watch('11_3', function () {
      home.catalogue(function (c) {
        assert.deepEqual(c.order.ch.slice(0, 2), ['11_3', '11_7'], 'watched last first');
        assert.strictEqual(c.order.ch.length, 40, 'with no channel picked, as many of all as a row holds');
        assert.strictEqual(c.order.ch.indexOf('11_99'), -1, 'radio left out');
        assert.deepEqual(tileIds(c), c.order.ch, 'the tiles are the row\'s');
        home.catalogue(function (same) {
          assert.deepEqual(same.order.ch, c.order.ch, 'the same order through the day');
          clock += 86400000;
          home.catalogue(function (next) {
            assert.deepEqual(next.order.ch.slice(0, 2), ['11_3', '11_7']);
            assert.notDeepEqual(next.order.ch, c.order.ch, 'another the next day');
            home.setLayout({ channels: ['11_5', '11_6', '11_7'] }, function (r) {
              assert.ok(r.ok, r.error);
              home.catalogue(function (picked) {
                assert.strictEqual(picked.order.ch[0], '11_7', 'what was watched is kept');
                assert.deepEqual(picked.order.ch.slice().sort(), ['11_5', '11_6', '11_7'], 'with channels picked, only those');
                done();
              });
            });
          });
        });
      });
    });
  });
});

step('a device\'s own tile counts for that device, and a row back in its own order is forgotten', function (done) {
  startRecent(function () {
    at('com.webos.app.hdmi1');
    at(LG_HOME);
    clock += 1000;
    home.open({ kind: 'dev', id: 'hdmi2:playstation-5' }, function (o) {
      assert.ok(o.ok);
      at('com.webos.app.hdmi2');
      home.catalogue(function (c) {
        assert.deepEqual(c.order.dev, ['hdmi2:playstation-5', 'hdmi1', 'tv', 'hdmi2:stereo-70s'], 'not the receiver on the same input');
        home.flush();
        var kept = JSON.parse(fs.readFileSync(path.join(dir, 'home-recent.json'), 'utf8'));
        assert.ok(kept.dev['hdmi2:playstation-5'] && kept.dev.hdmi1);
        assert.deepEqual(kept.app, {}, 'nothing opened while the rows were in their own order');
        home.setLayout({ sort: { dev: 'custom' } }, function () {
          // Inputs held the only records, so the file goes with them.
          assert.ok(!fs.existsSync(path.join(dir, 'home-recent.json')), 'a row back in its own order forgets what was opened');
          home.setLayout({ reset: true }, function (r) {
            assert.deepEqual(r.layout.sort, { app: 'custom', dev: 'custom', ch: 'custom', rec: 'custom', iptv: 'custom', radio: 'custom', ha: 'custom', sport: 'custom' });
            done();
          });
        });
      });
    });
  });
});

step('a refused device tile leaves the next remote input switch recorded', function (done) {
  startRecent(function () {
    at('com.webos.app.hdmi1');
    at(LG_HOME);
    tv.launchFails = true;
    home.open({ kind: 'dev', id: 'hdmi2:playstation-5' }, function (r) {
      assert.strictEqual(r.ok, false);
      tv.launchFails = false;
      at('com.webos.app.hdmi2');
      home.catalogue(function (c) {
        assert.deepEqual(c.order.dev, ['hdmi2:stereo-70s', 'hdmi2:playstation-5', 'hdmi1', 'tv'], 'the remote opens the whole input after a refused tile');
        done();
      });
    });
  });
});

step('Last opened records nothing while Glasshouse Home is off', function (done) {
  start({ enabled: false, sort: { app: 'recent' } });
  foreground('netflix');
  home.flush();
  assert.ok(!fs.existsSync(path.join(dir, 'home-recent.json')));
  done();
});

/*
 * The order is what the TV needs: sam switched while the old instance runs
 * can neither close it nor start the new one, and the screen stays black.
 */
step('a starting notice the TV will not take leaves the switch on and off standing (#1498)', function (done) {
  start(null, { setStarting: function (text, cb) { cb({ ok: false }); } });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.ok(taken(), 'Glasshouse Home has LG\'s Home\'s place');
    assert.strictEqual(home.enabled(), true);
    home.disable(function (r2) {
      assert.ok(r2.ok, r2.error);
      assert.strictEqual(home.enabled(), false);
      done();
    });
  });
});

step('switching on reads the new files into sam before stopping LG\'s Home, and switching off the reverse', function (done) {
  start(null);
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.deepEqual(tv.events, ['mount', 'reread', 'stop LG ' + LG_PID]);
    assert.ok(taken());
    var staged = JSON.parse(fs.readFileSync(path.join(stageDir, 'appinfo.json'), 'utf8'));
    assert.strictEqual(staged.id, LG_HOME);
    assert.strictEqual(staged.visible, false, 'kept off LG\'s app list, as LG\'s own is');
    assert.ok(fs.existsSync(path.join(stageDir, 'index.html')));
    assert.deepEqual(tv.settings, ORIGINAL, 'no TV setting is changed');
    assert.ok(/starting/.test(tv.starting), 'the Home key says it is starting until the place is taken');
    assert.strictEqual(fs.readFileSync(path.join(layoutDir, 'home_layoutShelfView.xml'), 'utf8'), CUSTOM_LAYOUT, 'LG\'s layout is left alone unless chosen');
    assert.ok(!fs.existsSync(path.join(layoutDir, 'home_layout.xml')));
    assert.ok(!fs.existsSync(path.join(dir, 'home-takeover-lg-layout')));
    tv.events = [];
    home.disable(function (r2) {
      assert.ok(r2.ok, r2.error);
      assert.deepEqual(tv.events, ['umount', 'reread', 'close page']);
      assert.strictEqual(tv.samType, 'native');
      assert.strictEqual(home.enabled(), false);
      assert.strictEqual(tv.starting, '', 'and Home is LG\'s again');
      assert.strictEqual(fs.readFileSync(path.join(layoutDir, 'home_layoutShelfView.xml'), 'utf8'), CUSTOM_LAYOUT);
      assert.ok(fs.existsSync(path.join(checkpointDir, LG_HOME)), 'a layout never changed leaves LG\'s checkpoint alone');
      done();
    });
  });
});

// Start on Glasshouse IPTV (lib/iptvstart): the same input, with Home on or off.
step('Start on Glasshouse IPTV has the input open IPTV with Home on or off, and goes with the IPTV app and an uninstall', function (done) {
  var installed = { input: false, iptv: false };
  function installer(which) {
    return function (action, cb) {
      if (action === 'status') return cb({ ok: true, supported: true, installed: installed[which] });
      if (action === 'install' || action === 'refresh') installed[which] = true;
      if (action === 'remove') installed[which] = false;
      if (which === 'iptv') tv.iptvAppInstalled = installed[which];
      cb({ ok: true });
    };
  }
  var opts = { homeInputApp: installer('input'), iptvApp: installer('iptv'), iptvStartOpeningMs: 0 };
  start(null, opts);
  home.iptvAppStatus(function (st) {
    assert.strictEqual(st.startOnIptv, false, 'off unless chosen');
    assert.strictEqual(st.startOnIptvAvailable, true);
    home.setStartOnIptv({ startOnIptv: true }, function (s) {
      assert.ok(s.ok, s.error);
      assert.strictEqual(installed.iptv, true, 'the IPTV app put on the TV for it');
      assert.strictEqual(tv.homeInputLabel, 'Glasshouse IPTV');
      assert.notStrictEqual((tv.lastInput || {}).lastSourceAppId, 'com.tvweb.homeinput', 'not the last input while the TV is on');
      // The picture alone switched off is no switch-off: IPTV can be in front under it.
      power(false);
      power(true);
      assert.notStrictEqual((tv.lastInput || {}).lastSourceAppId, 'com.tvweb.homeinput');
      system(false);
      until(function () { return tv.lastInput.lastSourceAppId === 'com.tvweb.homeinput'; }, 500, function () {
        system(true);
        tv.launched = [];
        home.openFromInput(function (o) {
          assert.deepEqual(o, { ok: true, opened: true });
          assert.deepEqual(tv.launched, ['com.tvweb.iptv']);
          until(function () { return tv.lastInput.lastSourceAppId === 'com.webos.app.hdmi2'; }, 500, function () {
          assert.strictEqual(tv.lastInput.lastSourceAppId, 'com.webos.app.hdmi2', 'the last physical input again');
          home.enable(function (e) {
            assert.ok(e.ok, e.error);
            wait(20, function () {
              assert.strictEqual(tv.homeInputLabel, 'Glasshouse IPTV', 'kept with Glasshouse Home on');
              home.disable(function (d) {
                assert.ok(d.ok, d.error);
                wait(20, function () {
                  assert.strictEqual(tv.homeInput, 'com.tvweb.homeinput', 'and with it off again');
                  home.iptvAppAction('remove', function (gone) {
                    assert.strictEqual(gone.startOnIptv, false, 'off with the IPTV app removed');
                    assert.strictEqual(tv.homeInput, null);
                    home.setStartOnIptv({ startOnIptv: true }, function (on) {
                      assert.ok(on.ok, on.error);
                      home.uninstall(function (u) {
                        assert.ok(u.ok, u.error);
                        assert.strictEqual(tv.homeInput, null, 'an uninstall leaves no input');
                        assert.strictEqual(installed.input, false);
                        start(null, { homeInputApp: opts.homeInputApp, iptvApp: opts.iptvApp, webosVersion: '11.2.0' });
                        home.setStartOnIptv({ startOnIptv: true }, function (w11On) {
                          assert.ok(w11On.ok, 'offered on webOS 11');
                          home.setStartOnIptv({ startOnIptv: false }, function () {
                            start(null, { homeInputApp: opts.homeInputApp, iptvApp: opts.iptvApp, webosVersion: '12.0.0' });
                            home.setStartOnIptv({ startOnIptv: true }, function (refused) {
                              assert.strictEqual(refused.ok, false, 'not offered on webOS 12');
                              done();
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

step('with Glasshouse Home on, Start on Glasshouse IPTV keeps Home from opening at a start, and takes turns with Start on Glasshouse Home', function (done) {
  var refuses = false;
  function installer(action, cb) { cb({ ok: !refuses, supported: true, installed: !refuses, error: 'refused' }); }
  function saved() { return JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')); }
  start(null, { homeInputApp: installer, iptvApp: function (action, cb) { cb({ ok: true, supported: true, installed: true }); }, wakeSettleMs: 20 });
  tv.iptvAppInstalled = true;
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'on';
  function wake(cb) {
    foreground('com.webos.app.hdmi4');
    tv.launched = [];
    powerState('Active Standby');
    powerState('Active');
    wait(80, function () { cb(tv.launched); });
  }
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    home.setStartOnHome({ startOnHome: true }, function (h) {
      assert.ok(h.ok, h.error);
      wake(function (opened) {
        assert.deepEqual(opened, ['com.webos.app.home'], 'Glasshouse Home over the input at a wake, as before');
        home.setStartOnIptv({ startOnIptv: true }, function (s) {
          assert.ok(s.ok, s.error);
          assert.strictEqual(saved().startOnHome, false);
          assert.strictEqual(tv.homeInputLabel, 'Glasshouse IPTV');
          until(function () { return tv.settings.homeAutoLaunch === 'off'; }, 500, function () {
            assert.strictEqual(tv.settings.homeAutoLaunch, 'off', 'bootd opens the last input, not Home');
            assert.strictEqual(saved().lgAutoLaunch, 'on', 'the owner\'s value kept');
            wake(function (none) {
              assert.deepEqual(none, [], 'nothing opened over what the TV starts on');
              home.setStartOnHome({ startOnHome: false }, function (stale) {
              assert.ok(stale.ok, stale.error);
              assert.strictEqual(saved().startOnIptv, true, 'off already: Glasshouse IPTV is left on');
              refuses = true;
              home.setStartOnHome({ startOnHome: true }, function (no) {
              refuses = false;
              assert.strictEqual(no.ok, false);
              assert.strictEqual(saved().startOnHome, false);
              assert.strictEqual(saved().startOnIptv, true, 'refused, the choice before stays');
              home.setStartOnHome({ startOnHome: true }, function (back) {
                assert.ok(back.ok, back.error);
                assert.strictEqual(saved().startOnIptv, false);
                until(function () { return tv.settings.homeAutoLaunch === 'on'; }, 500, function () {
                  assert.strictEqual(tv.settings.homeAutoLaunch, 'on', 'put back');
                  start({ enabled: true, startOnHome: true, startOnIptv: true }, { homeInputApp: installer, iptvApp: installer });
                  home.iptvAppStatus(function (both) {
                    assert.strictEqual(both.startOnIptv, false, 'both on from before: Glasshouse Home');
                    done();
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

// Start on Glasshouse Home (lib/homeinput): Home's input, opened from it, and gone with Home.
step('Start on Glasshouse Home adds Home as the last input, the input opens Home, and switching Home off takes it away', function (done) {
  var appCalls = [];
  var inputApp = function (action, cb) {
    appCalls.push(action);
    if (action === 'status') return cb({ ok: true, supported: true, installed: tv.inputAppInstalled === true });
    if (action === 'install' || action === 'refresh') tv.inputAppInstalled = true;
    if (action === 'remove') tv.inputAppInstalled = false;
    cb({ ok: true });
  };
  start(null, { homeInputApp: inputApp, launcherTitle: function () { return tv.launcherTitle || null; } });
  home.status(function (off) {
    assert.strictEqual(off.startOnHome, false, 'off unless chosen');
    assert.strictEqual(off.startOnHomeAvailable, true, 'offered on webOS 9 with the app at hand');
    home.openFromInput(function (none) {
      assert.deepEqual(none, { ok: false, off: true }, 'nothing opened while it is off');
      home.enable(function (r) {
        assert.ok(r.ok, r.error);
        home.setStartOnHome({ startOnHome: true }, function (s) {
          assert.ok(s.ok, s.error);
          assert.strictEqual(tv.homeInput, 'com.tvweb.homeinput', 'Home added as an input');
          assert.strictEqual(tv.lastInput.lastSourceAppId, 'com.tvweb.homeinput', 'and made the last one');
          assert.ok(fs.existsSync(path.join(dir, 'home-input-on')), 'the marker for the watchdog');
          assert.strictEqual(tv.homeInputLabel, 'Glasshouse Home', 'named Glasshouse Home');
          tv.launcherTitle = 'Glasshouse Minimal';
          home.launcherChanged();
          until(function () { return tv.homeInputLabel === 'Glasshouse Minimal'; }, 500, function () {
          assert.strictEqual(tv.homeInputLabel, 'Glasshouse Minimal', 'renamed after the launcher chosen in its place');
          assert.strictEqual(tv.lastInput.lastSourceAppId, 'com.tvweb.homeinput', 'still the last input');
          // An HDMI input used, then the TV goes to standby.
          tv.lastInput.lastSourceId = 'HDMI_1';
          tv.lastInput.lastSourceAppId = 'com.webos.app.hdmi1';
          power(false);
          until(function () { return tv.lastInput.lastSourceAppId === 'com.tvweb.homeinput'; }, 500, function () {
            assert.strictEqual(tv.lastInput.lastSourceAppId, 'com.tvweb.homeinput', 'Home\'s input is the last one again at standby');
            power(true);
            // An HDMI input in front, then the dashboard's Restart: no switch-off on the way.
            tv.lastInput.lastSourceId = 'HDMI_1';
            tv.lastInput.lastSourceAppId = 'com.webos.app.hdmi1';
            home.beforeRestart(function () {
            assert.strictEqual(tv.lastInput.lastSourceAppId, 'com.tvweb.homeinput', 'and before a restart');
            tv.launched = [];
            home.openFromInput(function (o) {
              assert.deepEqual(o, { ok: true, opened: true });
              assert.deepEqual(tv.launched, ['com.webos.app.home'], 'Glasshouse Home opened, in LG\'s Home\'s place');
              home.disable(function (d) {
                assert.ok(d.ok, d.error);
                until(function () { return !tv.homeInput; }, 500, function () {
                  assert.strictEqual(tv.homeInput, null, 'switched off, Home is no longer an input');
                  assert.strictEqual(tv.lastInput.lastSourceAppId, 'com.webos.app.hdmi2', 'the last physical input is back');
                  assert.ok(!fs.existsSync(path.join(dir, 'home-input-on')));
                  start(null, { homeInputApp: inputApp, webosVersion: '11.2.0' });
                  home.status(function (w11) {
                    assert.strictEqual(w11.startOnHomeAvailable, true, 'offered on webOS 11');
                    start(null, { homeInputApp: inputApp, webosVersion: '12.0.0' });
                    home.status(function (w12) {
                      assert.strictEqual(w12.startOnHomeAvailable, false, 'not offered on webOS 12');
                      home.setStartOnHome({ startOnHome: true }, function (refused) {
                        assert.strictEqual(refused.ok, false);
                        done();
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

/*
 * With LG's Home auto launch on, bootd opens LG's Home at power-on and it is in
 * front until the boot hook takes its place; the boot hook reads lgAutoLaunch.
 */
step('Let LG\'s Home open at power-on puts LG\'s value back and keeps it, and off holds it again (#895)', function (done) {
  start(null);
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.checkHomeAutoLaunchValue = 'default';
  tv.settings.quickStartMode = 'off';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    wait(20, function () {
      assert.strictEqual(tv.settings.homeAutoLaunch, 'off', 'held by default');
      home.setKeepLgAutoLaunch({ keepLgAutoLaunch: true }, function (k) {
        assert.ok(k.ok, k.error);
        assert.strictEqual(tv.settings.homeAutoLaunch, 'on', 'the owner\'s value is back in LG\'s menu');
        assert.strictEqual(tv.settings.checkHomeAutoLaunchValue, 'default');
        var saved = JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8'));
        assert.strictEqual(saved.keepLgAutoLaunch, true);
        assert.strictEqual(saved.lgAutoLaunch, null, 'nothing held');
        home.status(function (st) {
          assert.strictEqual(st.keepLgAutoLaunch, true);
          assert.strictEqual(st.keepLgAutoLaunchAvailable, true, 'offered with Quick Start+ off');
          assert.strictEqual(st.homeAutoLaunch, true);
          tv.settings.quickStartMode = 'on';
          home.status(function (stOn) {
            assert.strictEqual(stOn.keepLgAutoLaunchAvailable, false, 'not offered with Quick Start+ on, where it changes nothing');
            tv.settings.quickStartMode = 'off';
            // A wake or restart leaves it as it is, and so does a change made to it.
            power(false); power(true);
            wait(20, function () {
              assert.strictEqual(tv.settings.homeAutoLaunch, 'on', 'not held at a wake');
              home.setAutoLaunch(false, function (a) {
                assert.ok(a.ok);
                assert.strictEqual(tv.settings.homeAutoLaunch, 'off', 'written to LG\'s setting');
                home.setAutoLaunch(true, function () {
                  assert.strictEqual(tv.settings.homeAutoLaunch, 'on');
                  home.setKeepLgAutoLaunch({ keepLgAutoLaunch: false }, function (k2) {
                    assert.ok(k2.ok, k2.error);
                    assert.strictEqual(tv.settings.homeAutoLaunch, 'off', 'held again');
                    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).lgAutoLaunch, 'on');
                    home.setKeepLgAutoLaunch({}, function (bad) {
                      assert.strictEqual(bad.ok, false);
                      done();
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

step('switching on turns LG\'s Home auto launch off, and switching off puts it back as it was', function (done) {
  start(null);
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.checkHomeAutoLaunchValue = 'default';
  tv.settings.quickStartMode = 'off';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    wait(20, function () {
      assert.strictEqual(tv.settings.homeAutoLaunch, 'off');
      var saved = JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8'));
      assert.strictEqual(saved.lgAutoLaunch, 'on', 'kept for the boot hook and for switching off');
      assert.strictEqual(saved.lgAutoLaunchCheck, 'default');
      // Writing the setting marks it as the owner's on the TV.
      tv.settings.checkHomeAutoLaunchValue = 'user';
      home.disable(function (r2) {
        assert.ok(r2.ok, r2.error);
        assert.strictEqual(tv.settings.homeAutoLaunch, 'on');
        assert.strictEqual(tv.settings.checkHomeAutoLaunchValue, 'default');
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).lgAutoLaunch, null);
        done();
      });
    });
  });
});

/*
 * A CX (webOS 5.6.2) has defaultApps.home at com.webos.app.fullhome. Standalone mode
 * leaves defaultApps.home untouched so Widevine DRM and ESN remain valid. An earlier
 * takeover release that changed defaultApps.home is restored at start.
 */
step('the switcher offers the channel watched last, sorted in by when it was watched', function (done) {
  var on = null, clock = 100000, IPTV = 'com.tvweb.iptv', HDMI = 'com.webos.app.hdmi1';
  var iptv = { lastOnScreen: function () { return on && { id: on.id, shownAgo: clock - on.since, stoppedAgo: clock - on.until }; },
    channelCard: function (id) { return { id: id, name: 'News', logo: '' }; },
    front: function () {}, revision: function () { return 0; }, rowItems: function () { return []; }, pageLayout: function () { return {}; } };
  start(null, { webosVersion: '5.6.2', now: function () { return clock; }, iptv: iptv });
  function front(id) { clock += 1000; foreground(id); }
  function watch() { clock += 1000; on = { id: 'pl:c1', since: clock, until: clock + 1000 }; clock += 1000; }
  function first(fromHome, then) {
    clock += 1000;
    home.switcher(function (r) {
      var ids = r.cards.map(function (c) { return c.id; });
      then(ids[0], ids.indexOf('channel'));
    }, fromHome);
  }
  home.start(function () {
    home.setLayout({ switcherChannel: true }, function (set) { assert.ok(set.ok, set.error); check(); });
  });
  function check() {
    front(HDMI); front(LG_HOME); watch();
    first(true, function (id) {
      assert.strictEqual(id, 'channel', 'a channel played on Home after an input');
      first(false, function (id2) {
        assert.notStrictEqual(id2, 'channel', 'the remote button offers no channel');
        front(HDMI); front(LG_HOME);
        first(true, function (id3, at) {
          assert.strictEqual(id3, HDMI, 'an input since the channel');
          assert.strictEqual(at, 1, 'the channel behind it');
          front(IPTV); watch(); front(LG_HOME);
          first(true, function (id4) {
            assert.strictEqual(id4, 'channel', 'watched in Glasshouse IPTV');
            // Back in the IPTV app for its guide alone, the channel long stopped.
            front(HDMI); front(IPTV); front(LG_HOME);
            first(true, function (id5, at5) {
              assert.notStrictEqual(id5, 'channel');
              assert.ok(at5 > 0, 'still offered');
              done();
            });
          });
        });
      });
    });
  }
});

step('the app switcher settings have defaults and only accept valid values', function (done) {
  start({});
  function check(layout, action, ask, inputs, channel) {
    assert.strictEqual(layout.backAction, action);
    assert.strictEqual(layout.backAsk, ask);
    assert.strictEqual(layout.switcherInputs, inputs);
    assert.strictEqual(layout.switcherChannel, channel);
  }
  check(home.layout(), 'switcher', false, true, false);
  home.setLayout({ backAction: 'last', backAsk: true, switcherInputs: false, switcherChannel: false }, function (r) {
    assert.ok(r.ok, r.error);
    check(r.layout, 'last', true, false, false);
    home.setLayout({ backAction: 'recent', backAsk: 0, switcherInputs: 'true', switcherChannel: null }, function (r2) {
      assert.ok(r2.ok, r2.error);
      check(r2.layout, 'last', true, false, false);
      home.setLayout({ backAction: 'none', backAsk: false, switcherInputs: true, switcherChannel: true }, function (r3) {
        assert.ok(r3.ok, r3.error);
        check(r3.layout, 'none', false, true, true);
        home.setLayout({ backAction: 'switcher' }, function (r4) {
          assert.ok(r4.ok, r4.error);
          check(r4.layout, 'switcher', false, true, true);
          done();
        });
      });
    });
  });
});

step('on webOS 5 defaultApps.home is left alone, preserving Widevine DRM and ESN, and earlier takeover is restored at start', function (done) {
  start({ enabled: false, lgDefaultHome: 'com.webos.app.fullhome' }, { webosVersion: '5.6.2', allowExperimental: function () { return true; } });
  tv.rescanAbsent = true;
  tv.settings.defaultApps = { MembershipApp: 'com.webos.app.overlaymembership', home: LG_HOME };
  home.start(function () {
    assert.strictEqual(tv.settings.defaultApps.home, 'com.webos.app.fullhome', 'restored earlier takeover setting');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).lgDefaultHome, null);
    home.enable(function (r) {
      assert.ok(r.ok, r.error);
      wait(20, function () {
        assert.strictEqual(tv.settings.defaultApps.home, 'com.webos.app.fullhome', 'left untouched when enabled');
        assert.strictEqual(tv.settings.defaultApps.MembershipApp, 'com.webos.app.overlaymembership', 'the rest of the setting is kept');
        assert.strictEqual(tv.homeKey, OLD_APP, 'Home key filter pointed to standalone app');
        home.disable(function (r2) {
          assert.ok(r2.ok, r2.error);
          assert.strictEqual(tv.settings.defaultApps.home, 'com.webos.app.fullhome');
          assert.strictEqual(tv.homeKey, '', 'Home key filter cleared');
          done();
        });
      });
    });
  });
});

step('the Home key\'s target is left alone on other versions, and when the owner has chosen another', function (done) {
  start(null);
  tv.settings.defaultApps = { home: 'com.webos.app.fullhome' };
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    wait(20, function () {
      assert.strictEqual(tv.settings.defaultApps.home, 'com.webos.app.fullhome', 'webOS 9 already reaches the view');
      start(null, { webosVersion: '5.6.2', allowExperimental: function () { return true; } });
      tv.rescanAbsent = true;
      tv.settings.defaultApps = { home: 'some.other.home' };
      home.enable(function (r2) {
        assert.ok(r2.ok, r2.error);
        wait(20, function () {
          assert.strictEqual(tv.settings.defaultApps.home, 'some.other.home');
          done();
        });
      });
    });
  });
});

step('a switch-off cut short is finished at the next start: the Home key\'s target is put back', function (done) {
  start({ enabled: false, lgDefaultHome: 'com.webos.app.fullhome' }, { webosVersion: '5.6.2', allowExperimental: function () { return true; } });
  tv.settings.defaultApps = { home: LG_HOME };
  home.start(function () {
    assert.strictEqual(tv.settings.defaultApps.home, 'com.webos.app.fullhome');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).lgDefaultHome, null);
    done();
  });
});

/*
 * With Quick Start+ on, a power-on resumes the TV with Glasshouse Home in place,
 * and bootd opens it as Home only while auto launch is on.
 */
step('with Quick Start+ on, LG\'s Home auto launch is left as the owner had it, and followed when it changes', function (done) {
  start(null);
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'on';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    wait(20, function () {
      assert.strictEqual(tv.settings.homeAutoLaunch, 'on');
      tv.settings.quickStartMode = 'off';
      power(false);
      wait(20, function () {
        assert.strictEqual(tv.settings.homeAutoLaunch, 'off', 'Quick Start+ switched off: every power-on is a cold start');
        // Unreadable, as just after a wake: nothing changes.
        delete tv.settings.quickStartMode;
        tv.settings.homeAutoLaunch = 'off';
        power(true);
        wait(20, function () {
        assert.strictEqual(tv.settings.homeAutoLaunch, 'off', 'an unread Quick Start+ changes nothing');
        tv.settings.quickStartMode = 'on';
        power(false);
        wait(20, function () {
          assert.strictEqual(tv.settings.homeAutoLaunch, 'on', 'and on again: the owner\'s value is back');
          assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).lgAutoLaunch, null);
          home.disable(function () { done(); });
        });
        });
      });
    });
  });
});

step('a webOS 3 wake logs a missing input once, even after a screen saver', function (done) {
  start(null, { webosVersion: '3.5.0', allowExperimental: function () { return true; },
    readsHomeKey: function () { return true; }, wakeSettleMs: 40 });
  tv.settings.quickStartMode = 'on';
  tv.settings.homeAutoLaunch = 'on';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    powerState('Active');
    powerState('Screen Saver');
    powerState('Active');
    powerState('Suspend');
    power(false);
    foreground('');
    var log = console.log, prefix = 'home: wake skipped ', lines = [];
    console.log = function (line) {
      if (line.indexOf(prefix) === 0) lines.push(JSON.parse(line.slice(prefix.length)));
    };
    powerState('Active');
    power(true);
    until(function () { return lines.length; }, 500, function () {
      foreground('com.webos.app.hdmi1');
      console.log = log;
      assert.strictEqual(lines.length, 1);
      assert.strictEqual(lines[0].why, 'no input');
      assert.strictEqual(typeof lines[0].saverEndedAgoMs, 'number');
      assert.strictEqual(lines[0].reason, null);
      assert.strictEqual(tv.launched.indexOf(OLD_APP), -1);
      home.disable(function () { done(); });
    });
  });
});

step('a webOS 3 wake with Home named in front from before the switch-off opens Home over the input the TV puts back (#2138)', function (done) {
  start(null, { webosVersion: '3.5.0', allowExperimental: function () { return true; },
    readsHomeKey: function () { return true; }, wakeSettleMs: 40 });
  tv.settings.quickStartMode = 'on';
  tv.settings.homeAutoLaunch = 'on';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    powerState('Active');
    foreground(OLD_APP);
    powerState('Suspend');
    power(false);
    tv.launched = [];
    powerState('Active');
    power(true);
    foreground('com.webos.app.hdmi1');
    wait(120, function () {
      assert.deepEqual(tv.launched, [OLD_APP], 'opened over HDMI 1, which the B7 put back');
      // Home really in front after the wake: nothing is opened, and the skip says why.
      foreground(OLD_APP);
      powerState('Suspend');
      power(false);
      tv.launched = [];
      var log = console.log, prefix = 'home: wake skipped ', lines = [];
      console.log = function (line) {
        if (line.indexOf(prefix) === 0) lines.push(JSON.parse(line.slice(prefix.length)));
      };
      powerState('Active');
      power(true);
      wait(120, function () {
        console.log = log;
        assert.deepEqual(tv.launched, [], 'Home stayed in front');
        assert.strictEqual(lines.length, 1);
        assert.strictEqual(lines[0].why, 'Home already in front');
        home.disable(function () { done(); });
      });
    });
  });
});

step('on webOS 9, Home in front at a wake is skipped at once, and leaving it is the owner\'s move', function (done) {
  start(null, { wakeSettleMs: 40 });
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'on';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground(LG_HOME);
    powerState('Active');
    powerState('Active Standby');
    tv.launched = [];
    powerState('Active');
    foreground('com.webos.app.hdmi1');
    wait(120, function () {
      assert.deepEqual(tv.launched, [], 'not reopened over the input the owner chose');
      home.disable(function () { done(); });
    });
  });
});

step('woken from Active Standby with auto launch held off, Glasshouse Home opens over the input, as LG would have', function (done) {
  start(null);
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'off';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('com.webos.app.hdmi4');
    powerState('Active');
    powerState('Active Standby');
    tv.launched = [];
    // Once auto launch is held off.
    wait(20, function () {
    powerState('Active');
    wait(1700, function () {
      assert.deepEqual(tv.launched, [LG_HOME]);
      // A wake LG does not open Home for, such as Wake-on-LAN, stays on the input.
      tv.powerOnReason = 'wakeOnLan';
      tv.launched = [];
      powerState('Active Standby');
      powerState('Active');
      wait(1700, function () {
        assert.deepEqual(tv.launched, []);
        home.disable(function () { done(); });
      });
    });
    });
  });
});

step('a wake on webOS 7 to 10 closes the resident Home page before opening it', function (done) {
  var versions = ['7.6.0', '9.2.2', '10.3.1'];
  (function run() {
    if (!versions.length) return done();
    var version = versions.shift();
    start(null, { webosVersion: version, allowExperimental: function () { return true; } });
    tv.settings.homeAutoLaunch = 'on';
    tv.settings.quickStartMode = 'off';
    home.enable(function (r) {
      assert.ok(r.ok, r.error);
      foreground('com.webos.app.hdmi4');
      powerState('Active');
      powerState('Active Standby');
      wait(20, function () {
        tv.order = [];
        powerState('Active');
        wait(1700, function () {
          assert.deepEqual(tv.order, ['kill ' + LG_HOME, 'launch ' + LG_HOME], version);
          run();
        });
      });
    });
  })();
});

step('a wake on webOS 3-6 or 11 opens Home without closing the page first', function (done) {
  // webOS 4 and 5's standalone apps are already on; installing it is another test.
  var cases = [
    { version: '4.4.3', id: OLD_APP, enabled: true },
    { version: '5.6.2', id: OLD_APP, enabled: true },
    { version: '11.2.0', id: LG_HOME, enabled: false }
  ];
  (function run() {
    if (!cases.length) return done();
    var c = cases.shift();
    start(c.enabled ? { enabled: true } : null, { webosVersion: c.version, allowExperimental: function () { return true; } });
    tv.settings.homeAutoLaunch = 'on';
    tv.settings.quickStartMode = 'off';
    function wake() {
      foreground('com.webos.app.hdmi4');
      powerState('Active');
      powerState('Active Standby');
      wait(20, function () {
        tv.order = [];
        powerState('Active');
        wait(1700, function () {
          assert.deepEqual(tv.order, ['launch ' + c.id], c.version);
          run();
        });
      });
    }
    if (c.enabled) return wake();
    home.enable(function (r) {
      assert.ok(r.ok, r.error);
      wake();
    });
  })();
});

step('a wake cancelled while Home is closing does not open it', function (done) {
  var arm = false;
  start(null, { luna: function (uri, payload, cb) {
    luna(uri, payload, function (r) {
      if (arm && uri === 'com.palm.webappmanager/killApp') {
        arm = false;
        powerState('Active Standby');
      }
      cb(r);
    });
  } });
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'off';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('com.webos.app.hdmi4');
    powerState('Active');
    powerState('Active Standby');
    wait(20, function () {
      tv.order = [];
      tv.launched = [];
      arm = true;
      powerState('Active');
      wait(1700, function () {
        assert.deepEqual(tv.order, ['kill ' + LG_HOME], 'closed, and not opened after standby');
        assert.deepEqual(tv.launched, []);
        home.disable(function () { done(); });
      });
    });
  });
});

step('Home opened over the input after a wake is opened once more if the input takes the screen back', function (done) {
  start(null);
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'off';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('com.webos.app.hdmi4');
    powerState('Active');
    powerState('Active Standby');
    wait(20, function () {
      tv.launched = [];
      powerState('Active');
      wait(1700, function () {
        assert.deepEqual(tv.launched, [LG_HOME]);
        foreground(LG_HOME);
        // eim puts the input back in front a moment later.
        foreground('com.webos.app.hdmi4');
        wait(20, function () {
          assert.deepEqual(tv.launched, [LG_HOME, LG_HOME], 'Home is opened again');
          foreground(LG_HOME);
          foreground('com.webos.app.hdmi4');
          wait(20, function () {
            assert.deepEqual(tv.launched, [LG_HOME, LG_HOME], 'but only once');
            home.disable(function () { done(); });
          });
        });
      });
    });
  });
});

step('Home opened after a wake is not opened again once something else is in front', function (done) {
  start(null);
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'off';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('com.webos.app.hdmi4');
    powerState('Active');
    powerState('Active Standby');
    wait(20, function () {
      tv.launched = [];
      powerState('Active');
      wait(1700, function () {
        assert.deepEqual(tv.launched, [LG_HOME]);
        foreground(LG_HOME);
        foreground('netflix');
        foreground('com.webos.app.hdmi4');
        wait(20, function () {
          assert.deepEqual(tv.launched, [LG_HOME], 'the owner went elsewhere');
          home.disable(function () { done(); });
        });
      });
    });
  });
});

/*
 * With Quick Start+ on, auto launch is left on, yet a C4 (webOS 10.3.1) woke
 * on its last input: LG's own value is read there. Where bootd opens Home
 * itself, as a G3 does, Home coming to the front cancels the open.
 */
step('woken with Quick Start+ on and the TV still on its input, Glasshouse Home opens where LG\'s auto launch is on', function (done) {
  start(null);
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'on';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('com.webos.app.hdmi3');
    powerState('Active');
    powerState('Active Standby');
    tv.launched = [];
    wait(20, function () {
    assert.strictEqual(tv.settings.homeAutoLaunch, 'on', 'left as the owner had it');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).lgAutoLaunch, null);
    powerState('Active');
    wait(1700, function () {
      assert.deepEqual(tv.launched, [LG_HOME]);
      // bootd opened Home itself.
      tv.launched = [];
      powerState('Active Standby');
      powerState('Active');
      foreground(LG_HOME);
      wait(1700, function () {
        assert.deepEqual(tv.launched, [], 'Home already in front');
        // The owner has auto launch off.
        tv.settings.homeAutoLaunch = 'off';
        foreground('com.webos.app.hdmi3');
        powerState('Active Standby');
        powerState('Active');
        wait(1700, function () {
          assert.deepEqual(tv.launched, [], 'auto launch off');
          // LG's value unread: nothing is opened.
          tv.settings.homeAutoLaunch = 'on';
          tv.settingsReadFails = true;
          powerState('Active Standby');
          powerState('Active');
          wait(1700, function () {
            assert.deepEqual(tv.launched, [], 'an unread auto launch opens nothing');
            tv.settingsReadFails = false;
            home.disable(function () { done(); });
          });
        });
      });
    });
    });
  });
});

step('leaving Home for Live TV right after a wake does not reopen Home over it (#2004)', function (done) {
  start(null, { webosVersion: '10.3.1', wakeSettleMs: 40 });
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'on';
  tv.channels = ['c1'];
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    // Case 1: Home is already in front when Active arrives; owner switches to Live TV via remote.
    foreground(LG_HOME);
    powerState('Active');
    powerState('Active Standby');
    tv.launched = [];
    powerState('Active');
    foreground('com.webos.app.livetv');
    wait(80, function () {
      assert.deepEqual(tv.launched, [], 'Home already in front must not reopen over Live TV');
      // Case 2: owner picks Live TV from Home during wake before Active arrives.
      foreground(LG_HOME);
      powerState('Active Standby');
      tv.launched = [];
      home.open({ kind: 'dev', id: 'tv' }, function (openRes) {
        assert.ok(openRes.ok, openRes.error);
        foreground('com.webos.app.livetv');
        powerState('Active');
        wait(80, function () {
          assert.deepEqual(tv.launched, ['com.webos.app.livetv'], 'a tile picked while waking must not be covered');
          // Case 3: next standby clears the guard; a normal wake on Live TV still opens Home.
          powerState('Active Standby');
          tv.launched = [];
          powerState('Active');
          wait(80, function () {
            assert.deepEqual(tv.launched, [LG_HOME], 'normal wake on Live TV still opens Home');
            home.disable(function () { done(); });
          });
        });
      });
    });
  });
});

step('a layout saved from a dashboard keeps LG\'s Home auto launch as it was', function (done) {
  start({ enabled: true, lgAutoLaunch: 'on', lgAutoLaunchCheck: 'default' });
  home.setLayout({ reset: true, colours: null }, function (r) {
    assert.ok(r.ok, r.error);
    var saved = JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8'));
    assert.strictEqual(saved.lgAutoLaunch, 'on', 'or switching off could not put it back');
    assert.strictEqual(saved.lgAutoLaunchCheck, 'default');
    done();
  });
});

step('disabling during an auto-launch read leaves LG\'s setting restored', function (done) {
  var releaseRead;
  start(null, { luna: function (uri, payload, cb) {
    luna(uri, payload, function (r) {
      if (payload.keys && payload.keys.indexOf('homeAutoLaunch') !== -1) {
        releaseRead = function () { cb(r); };
      } else cb(r);
    });
  } });
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'off';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    wait(20, function () {
      var result = null;
      home.disable(function (r2) { result = r2; });
      wait(20, function () {
        releaseRead();
        wait(20, function () {
          assert.ok(result && result.ok, 'switch-off finishes after the pending read');
          assert.strictEqual(tv.settings.homeAutoLaunch, 'on');
          assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).lgAutoLaunch, null);
          done();
        });
      });
    });
  });
});

step('auto launch already off is never rewritten on switching off', function (done) {
  start(null);
  tv.settings.homeAutoLaunch = 'off';
  tv.settings.checkHomeAutoLaunchValue = 'default';
  tv.settings.quickStartMode = 'off';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    wait(20, function () {
      tv.events = [];
      home.disable(function (r2) {
        assert.ok(r2.ok, r2.error);
        assert.strictEqual(tv.settings.homeAutoLaunch, 'off');
        assert.ok(!tv.events.some(function (event) { return event.indexOf('settings homeAutoLaunch') === 0; }),
          'writing even the same value marks it as user on a G5');
        done();
      });
    });
  });
});

step('a refused takeover at start leaves LG\'s auto launch available', function (done) {
  var cases = [false, true];
  (function run() {
    if (!cases.length) return done();
    var held = cases.shift();
    start({ enabled: true, lgAutoLaunch: held ? 'on' : null, lgAutoLaunchCheck: held ? 'default' : null });
    tv.settings.homeAutoLaunch = held ? 'off' : 'on';
    tv.settings.quickStartMode = 'off';
    tv.samRefusesWeb = true;
    home.start();
    // 50 ms was not always enough for the restore on node 0.12 on CI.
    var settled = held ? function () { return tv.settings.homeAutoLaunch === 'on'; } : function () { return false; };
    until(settled, held ? 2000 : 50, function () {
      assert.ok(!taken());
      assert.strictEqual(tv.settings.homeAutoLaunch, 'on', held ? 'restore a previous hold' : 'do not start a hold');
      run();
    });
  })();
});

step('a delayed wake never overrides a source choice or outlives its wake', function (done) {
  var cases = ['input', 'app and back', 'standby', 'stop', 'input during reason', 'disable during reason'];
  (function run() {
    if (!cases.length) return done();
    var scenario = cases.shift();
    var releaseReason;
    start(null, { luna: function (uri, payload, cb) {
      luna(uri, payload, function (r) {
        if (uri === 'com.webos.service.tvpower/power/getPowerOnReason' && scenario.indexOf('during reason') !== -1) {
          releaseReason = function () { cb(r); };
        } else cb(r);
      });
    } });
    tv.settings.homeAutoLaunch = 'on';
    tv.settings.quickStartMode = 'off';
    home.enable(function (r) {
      assert.ok(r.ok, r.error);
      wait(20, function () {
        foreground('com.webos.app.hdmi4');
        powerState('Active');
        powerState('Active Standby');
        powerState('Active');
        wait(scenario.indexOf('during reason') !== -1 ? 1600 : 50, function () {
          if (scenario.indexOf('input') === 0) foreground('com.webos.app.hdmi2');
          if (scenario === 'app and back') { foreground('netflix'); foreground('com.webos.app.hdmi4'); }
          if (scenario === 'standby') { powerState('Active Standby'); power(false); }
          if (scenario === 'stop') home.stop();
          function check() {
            if (releaseReason) releaseReason();
            wait(scenario.indexOf('during reason') !== -1 ? 20 : 1600, function () {
              assert.deepEqual(tv.launched, [], scenario);
              home.disable(function (r2) { assert.ok(r2.ok, r2.error); run(); });
            });
          }
          if (scenario === 'disable during reason') return home.disable(function (r2) { assert.ok(r2.ok, r2.error); check(); });
          check();
        });
      });
    });
  })();
});

step('switched on in LG\'s settings while Glasshouse Home is on, auto launch is kept as on and off again at start', function (done) {
  start({ enabled: true });
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'off';
  home.start(function () {
    assert.strictEqual(tv.settings.homeAutoLaunch, 'off');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).lgAutoLaunch, 'on');
    home.disable(function () { done(); });
  });
});

// A CX (webOS 5.6.2) read LG's setting as on again at each start (#2048).
step('Open Home at power-on chosen off stays off when LG\'s setting reads on at the next start', function (done) {
  start({ enabled: true, lgAutoLaunch: 'off' });
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'off';
  home.start(function () {
    assert.strictEqual(tv.settings.homeAutoLaunch, 'off', 'held off');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).lgAutoLaunch, 'off', 'the choice kept');
    home.status(function (st) {
      assert.strictEqual(st.homeAutoLaunch, false);
      home.disable(function (r) {
        assert.ok(r.ok, r.error);
        assert.strictEqual(tv.settings.homeAutoLaunch, 'off', 'put back as chosen');
        done();
      });
    });
  });
});

step('Open Home at power-on updates LG\'s setting or the held preference, and status reports the effective state', function (done) {
  start(null);
  tv.settings.homeAutoLaunch = 'off';
  tv.settings.quickStartMode = 'off';
  home.setAutoLaunch(true, function (r1) {
    assert.ok(r1.ok);
    assert.strictEqual(tv.settings.homeAutoLaunch, 'on');
    assert.strictEqual(home.autoLaunchHeld(), false);
    home.status(function (st1) {
      assert.strictEqual(st1.homeAutoLaunch, true);
      home.enable(function (re) {
        assert.ok(re.ok, re.error);
        wait(20, function () {
          assert.strictEqual(tv.settings.homeAutoLaunch, 'off', 'held off while Quick Start+ is off');
          assert.strictEqual(home.autoLaunchHeld(), true);
          home.status(function (st2) {
            assert.strictEqual(st2.homeAutoLaunch, true, 'effective preference stays on');
            home.setAutoLaunch(false, function (r2) {
              assert.ok(r2.ok);
              assert.strictEqual(tv.settings.homeAutoLaunch, 'off');
              assert.strictEqual(home.autoLaunchHeld(), false);
              assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).lgAutoLaunch, 'off');
              home.status(function (st3) {
                assert.strictEqual(st3.homeAutoLaunch, false);
                home.setAutoLaunch(true, function (r3) {
                  assert.ok(r3.ok);
                  assert.strictEqual(tv.settings.homeAutoLaunch, 'off');
                  assert.strictEqual(home.autoLaunchHeld(), true);
                  tv.settings.quickStartMode = 'on';
                  home.setAutoLaunch(false, function (r4) {
                    assert.ok(r4.ok);
                    assert.strictEqual(tv.settings.homeAutoLaunch, 'off');
                    assert.strictEqual(home.autoLaunchHeld(), false);
                    home.setAutoLaunch(true, function (r5) {
                      assert.ok(r5.ok);
                      assert.strictEqual(tv.settings.homeAutoLaunch, 'on', 'written directly when Quick Start+ is on');
                      home.disable(function () { done(); });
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

step('webOS 7, which has no defaultApps setting, still starts: it takes the place and watches the Home key', function (done) {
  var keys = [];
  start({ enabled: true }, { webosVersion: '7.6.0', homeKeys: function (on) { keys.push(on); } });
  tv.missingSettings = ['defaultApps'];
  tv.settings.quickStartMode = 'off';
  home.start(function () {
    assert.ok(taken(), 'Glasshouse Home has LG\'s Home\'s place');
    assert.deepEqual(keys, [true], 'the Home key is watched, for holding Home');
    home.disable(function () { done(); });
  });
});

// No version is known not to run Glasshouse Home; these give lib/compat a
// limit for the steps that need one, and take it away again.
function homeLimit(from) {
  compat.FEATURES.home.from = from;
  compat.FEATURES.home.tooOld = function () { return 'Glasshouse Home needs webOS ' + from + ' or later.'; };
}
function noHomeLimit() { delete compat.FEATURES.home.from; delete compat.FEATURES.home.tooOld; }

step('switched on where it is not offered, it is switched off at start', function (done) {
  homeLimit(3);
  start({ enabled: true }, { webosVersion: '2.2.3' });
  home.start(function () {
    noHomeLimit();
    assert.strictEqual(home.enabled(), false);
    assert.ok(tv.events.indexOf('mount') === -1, 'LG\'s Home is not touched');
    assert.ok(!taken());
    done();
  });
});

step('webOS 11 is offered as tried; webOS 12, untried, is offered with the links to report how it went', function (done) {
  start(null, { webosVersion: '11.2.0' });
  home.status(function (st11) {
    assert.strictEqual(st11.supported.ok, true);
    assert.strictEqual(st11.supported.experimental, true);
    assert.strictEqual(st11.supported.untried, undefined);
    start(null, { webosVersion: '12.0.0' });
    home.status(function (st) {
      assert.strictEqual(st.supported.ok, true, 'offered, untried');
      assert.strictEqual(st.supported.untried, true);
      assert.ok(/issues\/new/.test(st.supported.report.problem) && /issues\/new/.test(st.supported.report.works));
      done();
    });
  });
});

// How Glasshouse Home runs, by version and whether the build is webOS TV Lite.
function homeModes(cases, done) {
  (function next(i) {
    if (i === cases.length) return done();
    var c = cases[i];
    start(null, { webosVersion: c.version, webosLite: c.lite });
    home.status(function (st) {
      var name = c.version + (c.lite ? ' Lite' : '');
      assert.strictEqual(st.supported.standalone, c.standalone ? true : undefined, name + ': ' + c.why);
      assert.strictEqual(st.supported.lgHomeOnClose, c.lgHomeOnClose ? true : undefined, name + ': LG\'s Home after an app closes');
      next(i + 1);
    });
  })(0);
}

step('webOS 7 and 10 use takeover, but their webOS TV Lite builds run standalone and keep Home open on close', function (done) {
  homeModes([
    { version: '7.6.0', lite: false, why: 'a full webOS 7 build takes LG\'s Home\'s place' },
    { version: '7.6.0', lite: true, standalone: true, lgHomeOnClose: true, why: 'the Lite compositor closes a web app under LG\'s Home\'s id' },
    { version: '10.3.2', lite: false, why: 'a full webOS 10 build takes LG\'s Home\'s place' },
    { version: '10.3.0', lite: true, standalone: true, lgHomeOnClose: true, why: 'the takeover view never opened on a 43UT80006LA' },
    { version: '10.3.2', lite: true, standalone: true, lgHomeOnClose: true, why: 'every webOS 10 Lite build runs standalone' }
  ], done);
});

step('Lite builds of other versions keep how their version runs Glasshouse Home', function (done) {
  homeModes([
    { version: '9.2.2', lite: true, why: 'only webOS 7 and 10 Lite have been seen to refuse the takeover' },
    { version: '11.2.0', lite: true, why: 'only webOS 7 and 10 Lite have been seen to refuse the takeover' },
    { version: '8.3.1', lite: true, why: 'only webOS 7 and 10 Lite have been seen to refuse the takeover' },
    { version: '4.10.2', lite: true, standalone: true, why: 'webOS 4 runs standalone, Lite or not (a 43UM7100PLB)' },
    { version: '4.4.3', lite: false, standalone: true, why: 'webOS 4 runs standalone' },
    { version: '6.5.3', lite: false, standalone: true, lgHomeOnClose: true, why: 'webOS 6 runs standalone' }
  ], done);
});

step('on webOS 10 Lite, switching on points the Home key at the standalone app, mounts nothing and leaves the preload manager alone', function (done) {
  start(null, { webosVersion: '10.3.0', webosLite: true, lgHomeWatchMs: 10 });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(tv.homeKey, OLD_APP, 'Home key filter pointed to the standalone app');
    assert.ok(tv.events.indexOf('mount') === -1, 'LG\'s Home is not touched');
    assert.ok(!taken());
    wait(40, function () {
      assert.deepEqual(tv.preload, [], 'LG\'s Home stays preloaded, as it keeps its place');
      home.disable(function (d) {
        assert.ok(d.ok, d.error);
        assert.strictEqual(tv.homeKey, '', 'Home key filter cleared');
        assert.deepEqual(tv.preload, []);
        done();
      });
    });
  });
});

step('webOS 7 runs standalone where sam can be made to reread only by a restart (#1698)', function (done) {
  function rescan(reads, schema) {
    var r = {};
    for (var k in samrescan) r[k] = samrescan[k];
    r.readsList = function () { return reads; };
    r.canRereadApp = function () { return schema; };
    return r;
  }
  start(null, { webosVersion: '7.3.0', samrescan: rescan(false, false) });
  home.status(function (a2) {
    assert.strictEqual(a2.supported.standalone, true, 'an A2 (7.3.0) has neither the nudge nor the block and release');
    assert.strictEqual(a2.supported.lgHomeOnClose, true, 'closing an app opens LG\'s Home, so Glasshouse Home comes back over it');
    start(null, { webosVersion: '7.6.0', samrescan: rescan(true, false) });
    home.status(function (uq) {
      assert.strictEqual(uq.supported.standalone, undefined, 'sam watches the list on 7.6.0, so takeover without a restart');
      start(null, { webosVersion: '7.3.0', samrescan: rescan(null, false) });
      home.status(function (unread) {
        assert.strictEqual(unread.supported.standalone, undefined, 'sam\'s binary unread: takeover as before');
        start(null, { webosVersion: '9.2.2', samrescan: rescan(false, false) });
        home.status(function (nine) {
          assert.strictEqual(nine.supported.standalone, undefined, 'only webOS 7 restarts sam for the takeover');
          done();
        });
      });
    });
  });
});

step('webOS 8, untried, is offered and uses takeover', function (done) {
  start(null, { webosVersion: '8.3.1' });
  home.status(function (st) {
    assert.strictEqual(st.supported.ok, true);
    assert.strictEqual(st.supported.untried, true);
    assert.strictEqual(st.supported.standalone, undefined, 'uses takeover rather than standalone');
    done();
  });
});

// #1493: a G3 on 8.4.0 could block LG's Home and not release it. A C3 on 8.3.1 took the takeover (#1368).
step('webOS 8 runs standalone from 8.4', function (done) {
  homeModes([
    { version: '8.3.1', why: 'a C3 took the takeover there' },
    { version: '8.4.0', standalone: true, lgHomeOnClose: true, why: 'sam cannot let LG\'s Home go again' },
    { version: '8.10.0', standalone: true, lgHomeOnClose: true, why: 'nor later' }
  ], done);
});

step('on webOS 8.4, switching on points the Home key at the standalone app and leaves LG\'s Home alone, and off undoes it', function (done) {
  start(null, { webosVersion: '8.4.0', lgHomeWatchMs: 10 });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(tv.homeKey, OLD_APP);
    assert.ok(tv.events.indexOf('mount') === -1 && !taken(), 'nothing is laid over LG\'s Home');
    home.disable(function (d) {
      assert.ok(d.ok, d.error);
      assert.strictEqual(tv.homeKey, '');
      done();
    });
  });
});

step('webOS 5 and 6 are offered, experimental, standalone, without restarting sam; webOS 3, tried, standalone', function (done) {
  start(null, { webosVersion: '5.5.0' });
  home.status(function (st5) {
    assert.strictEqual(st5.supported.ok, true, 'no setting needed on a CX');
    assert.strictEqual(st5.supported.experimental, true);
    assert.strictEqual(st5.supported.standalone, true, 'runs standalone to protect Widevine DRM and ESN');
    assert.strictEqual(st5.supported.previewOptions, undefined, 'webOS 5 keeps live preview options');
    assert.strictEqual(st5.supported.restartsApps, undefined);
    start(null, { webosVersion: '6.5.3' });
    home.status(function (st6) {
      assert.strictEqual(st6.supported.ok, true, 'same on a C1');
      assert.strictEqual(st6.supported.experimental, true);
      assert.strictEqual(st6.supported.standalone, true);
      assert.strictEqual(st6.supported.previewOptions, undefined, 'webOS 6 keeps live preview options');
      assert.strictEqual(st6.supported.restartsApps, undefined);
      assert.strictEqual(st6.supported.lgHomeOnClose, true, 'closing the view opens LG\'s Home, so Back keeps it open');
      assert.strictEqual(st5.supported.lgHomeOnClose, true);
      home.backLeaves(function (leaves) { assert.strictEqual(leaves, false, 'Back never closes the view there'); });
      assert.strictEqual(home.guideWithoutHome(), false, 'Home\'s guide needs Home on where closing opens LG\'s Home');
      start(null, { webosVersion: '9.2.2' });
      home.status(function (st9) {
        assert.strictEqual(st9.supported.restartsApps, undefined, 'not where sam reads the files without a restart');
        start(null, { webosVersion: '11.2.0' });
        home.status(function (st11) {
          assert.strictEqual(st11.supported.restartsApps, undefined, 'nor on webOS 11');
          assert.strictEqual(home.guideWithoutHome(), false, 'Home\'s guide follows Home where Home takes LG\'s place');
          start(null, { webosVersion: '4.4.3' });
          home.status(function (st4) {
            assert.strictEqual(st4.supported.ok, true, 'offered on webOS 4 without the setting');
            assert.strictEqual(st4.supported.experimental, true);
            assert.strictEqual(st4.supported.standalone, true);
            assert.strictEqual(st4.supported.previewOptions, false, 'webOS 4 omits live preview options');
            assert.ok(st4.supported.previewSound && st4.supported.streamMute, 'but for Preview sound, muted by the TV');
            assert.strictEqual(st4.supported.restartsApps, undefined);
            assert.strictEqual(st4.supported.lgHomeOnClose, undefined, 'webOS 4 shows the input behind, so Back closes the view');
            assert.strictEqual(home.guideWithoutHome(), true, 'so Guide can open Home\'s guide with Home off');
            home.backLeaves(function (leaves) { assert.strictEqual(leaves, true, 'no Home input, so Back closes the view'); });
            start(null, { webosVersion: '3.9.3' });
            home.status(function (st3on) {
              assert.strictEqual(st3on.supported.ok, true, 'offered on webOS 3, reported working (#1573)');
              assert.strictEqual(st3on.supported.untried, undefined);
              assert.strictEqual(st3on.supported.standalone, true, 'run as on webOS 4');
              assert.strictEqual(st3on.supported.previewOptions, false, 'webOS 3 omits live preview options');
              assert.ok(!st3on.supported.previewSound && !st3on.supported.streamMute, 'neither of which webOS 3 has');
              done();
            });
          });
        });
      });
    });
  });
});

step('a second Guide press returns by app ID only to a known app', function (done) {
  start();
  var ids = ['com.webos.app.hdmi1', 'com.webos.app.hdmi2', 'com.webos.app.hdmi3', 'com.webos.app.hdmi4',
    'com.webos.app.livetv', 'netflix', 'youtube.leanback.v4', 'amazon', 'com.disney.disneyplus-prod'];
  function check(index) {
    if (index === ids.length) {
      ['com.webos.app.settings', 'com.webos.app.hdmi5', 'cdp-30', 'netflix\n', ''].forEach(function (id) {
        home.open({ kind: 'back', id: id }, function (refused) { assert.strictEqual(refused.ok, false); });
      });
      assert.deepEqual(tv.launches, ids.map(function (id) { return { id: id }; }), 'only known app IDs, without launch parameters');
      return done();
    }
    home.open({ kind: 'back', id: ids[index] }, function (r) {
      assert.ok(r.ok, r.error);
      check(index + 1);
    });
  }
  check(0);
});

step('the native Guide launch can read the foreground on either side of the change to Home', function (done) {
  start(null, { webosVersion: '11.2.0' });
  foreground('netflix');
  assert.strictEqual(home.beat({ nativeGuide: true }).guideFrom, 'netflix');
  foreground(LG_HOME);
  assert.strictEqual(home.beat({ nativeGuide: true }).guideFrom, undefined, 'an early read also consumes the transition');
  foreground('com.webos.app.hdmi4');
  foreground(LG_HOME);
  assert.strictEqual(home.beat({ nativeGuide: true }).guideFrom, 'com.webos.app.hdmi4');
  assert.strictEqual(home.beat({ nativeGuide: true }).guideFrom, undefined, 'the transition is consumed once');
  foreground('com.webos.app.settings');
  foreground(LG_HOME);
  assert.strictEqual(home.beat({ nativeGuide: true }).guideFrom, undefined);
  done();
});

step('only a dashboard guide launch on a known C2 timer asks for one reset', function (done) {
  var timer = { type: '[TIMER]ScreenSaver:180', interval: 180, repeat: true };
  function check(version, dashboard, reply, expected) {
    var events = [];
    start(null, {
      webosVersion: version,
      lunaHeld: function (uri, payload, timeout, cb) {
        if (uri === 'com.webos.service.nop/getTimerInfo') {
          assert.deepEqual(payload, { subscribe: true });
          events.push('read');
          return cb(reply);
        }
        assert.strictEqual(uri, 'com.webos.service.nop/removeNopTimer');
        assert.deepEqual(payload, { timerId: timer.type, option: 'reset' });
        events.push('reset');
        cb(null);
      },
      luna: function (uri, payload, cb) {
        if (uri === 'com.webos.applicationManager/launch') events.push('open');
        if (uri === 'com.webos.applicationManager/getAppInfo') return cb({ returnValue: true, appInfo: { id: 'com.tvweb.iptv' } });
        cb({ returnValue: true });
      },
      iptvApp: function (action, cb) { cb({ ok: true, supported: true, installed: true }); }
    });
    powerState('Active');
    home.openInternetTv(function (r) { assert.strictEqual(r.ok, true); }, { dashboard: dashboard });
    assert.deepEqual(events, expected);
  }
  var known = { returnValue: true, timers: [timer] };
  check('9.2.2', true, known, ['read', 'reset', 'open']);
  check('9.2.2', false, known, ['open']);
  check('4.4.3', true, known, ['open']);
  check('9.2.2', true, null, ['read', 'open']);
  timer.repeat = false;
  check('9.2.2', true, known, ['read', 'open']);
  done();
});

step('openInternetTv and playChannel launch com.tvweb.iptv when Glasshouse Home is off', function (done) {
  var launched = [];
  var installed = false;
  start(null, {
    webosVersion: '9.2.2',
    luna: function (uri, payload, cb) {
      if (uri === 'com.webos.applicationManager/launch') { launched.push(payload); return cb({ returnValue: true }); }
      if (uri === 'com.webos.applicationManager/getAppInfo') return cb(installed ? { returnValue: true, appInfo: { id: 'com.tvweb.iptv' } } : { returnValue: false });
      cb({ returnValue: true });
    },
    iptvApp: function (action, cb) {
      if (action === 'install') installed = true;
      if (action === 'remove') installed = false;
      cb({ ok: true, supported: true, installed: installed });
    }
  });
  assert.strictEqual(home.canOpenInternetTv(), true, 'webOS 9 can open IPTV via com.tvweb.iptv with Home off');
  home.openInternetTv(function (r) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(installed, true, 'installs com.tvweb.iptv on demand');
    assert.strictEqual(launched.length, 1);
    assert.strictEqual(launched[0].id, 'com.tvweb.iptv');
    assert.strictEqual(launched[0].params.glasshouse, 'guide');
    home.playChannel('p1', 'c1', function (rp) {
      assert.strictEqual(rp.ok, true);
      assert.strictEqual(launched.length, 2);
      assert.strictEqual(launched[1].id, 'com.tvweb.iptv');
      assert.strictEqual(launched[1].params.glasshouse, 'play');
      assert.strictEqual(launched[1].params.pl, 'p1');
      assert.strictEqual(launched[1].params.key, 'c1');
      foreground('com.tvweb.iptv');
      var b1 = home.beat({ iptvApp: true, iptv: true });
      assert.strictEqual(b1.covered, false, 'not covered while com.tvweb.iptv is in front');
      assert.strictEqual(b1.front, true, 'the page hears it has been in front, so covered may close it later');
      foreground('com.webos.app.hdmi2');
      var b2 = home.beat({ iptvApp: true, iptv: true });
      assert.strictEqual(b2.covered, true, 'covered once another app takes the foreground');
      assert.strictEqual(b2.front, false);
      powerState('Active Standby');
      assert.strictEqual(home.tvAwake(), false, 'standby blocks IPTV launch');
      home.playChannel('p1', 'c1', function (rs) {
        assert.strictEqual(rs.ok, false, 'playChannel refuses in standby');
        home.openInternetTv(function (ro) {
          assert.strictEqual(ro.ok, false, 'openInternetTv refuses in standby');
          // Without iptvApp wired, webOS 9 refuses while Home is off, while webOS 4 falls back to com.tvweb.home.
          launched = [];
          installed = false;
          start(null, {
            webosVersion: '4.4.3',
            luna: function (uri, payload, cb) {
              if (uri === 'com.webos.applicationManager/launch') { launched.push(payload); return cb({ returnValue: true }); }
              if (uri === 'com.webos.applicationManager/getAppInfo') return cb(installed ? { returnValue: true, appInfo: { id: 'com.tvweb.home' } } : { returnValue: false });
              cb({ returnValue: true });
            },
            installApp: function (action, cb) { if (action === 'install') installed = true; cb({ ok: true }); }
          });
          assert.strictEqual(home.canOpenInternetTv(), true, 'webOS 4 falls back to standalone com.tvweb.home');
          home.openInternetTv(function (r4) {
            assert.strictEqual(r4.ok, true);
            assert.strictEqual(launched[0].id, 'com.tvweb.home');
            done();
          });
        });
      });
    });
  });
});

step('on webOS 2 a covered IPTV app is closed after a while; elsewhere it closes itself', function (done) {
  var closed = [];
  function go(version, next) {
    closed = [];
    start(null, {
      webosVersion: version, iptvCloseMs: 40,
      luna: function (uri, payload, cb) {
        if (uri === 'com.webos.applicationManager/closeByAppId') closed.push(payload.id);
        cb({ returnValue: true });
      }
    });
    foreground('com.tvweb.iptv');
    foreground('com.webos.app.livetv');
    foreground('com.tvweb.iptv');
    setTimeout(function () {
      assert.deepEqual(closed, [], 'opened again in time, it stays');
      foreground('com.webos.app.livetv');
      setTimeout(function () { next(closed.slice()); }, 120);
    }, 120);
  }
  go('2.2.3', function (two) {
    assert.deepEqual(two, ['com.tvweb.iptv']);
    go('4.4.3', function (four) {
      assert.deepEqual(four, []);
      done();
    });
  });
});

step('with Minimal or a custom launcher chosen in Home\'s place, IPTV opens in com.tvweb.iptv, not Home\'s app', function (done) {
  var launched = [];
  var chosen = true;
  start({ enabled: true }, {
    webosVersion: '9.2.2',
    luna: function (uri, payload, cb) {
      if (uri === 'com.webos.applicationManager/launch') { launched.push(payload); return cb({ returnValue: true }); }
      if (uri === 'com.webos.applicationManager/getAppInfo') return cb({ returnValue: true, appInfo: { id: 'com.tvweb.iptv' } });
      cb({ returnValue: true });
    },
    iptvApp: function (action, cb) { cb({ ok: true, supported: true, installed: true }); },
    launcherChosen: function () { return chosen; }
  });
  assert.strictEqual(home.layout().guideHome, false);
  assert.strictEqual(home.layout().guidePreview, 'off');
  assert.strictEqual(home.layout().guideView, 'compact');
  assert.strictEqual(home.homeViewInUse(), false, 'a chosen launcher holds Home\'s place');
  home.openInternetTv(function (r) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(launched[0].id, 'com.tvweb.iptv', 'the guide opens in the IPTV app');
    home.playChannel('p1', 'c1', function (rp) {
      assert.strictEqual(rp.ok, true);
      assert.strictEqual(launched[1].id, 'com.tvweb.iptv', 'a channel plays in the IPTV app');
      chosen = false;
      assert.strictEqual(home.layout().guideHome, true);
      assert.strictEqual(home.layout().guidePreview, 'home');
      assert.strictEqual(home.layout().guideView, 'compact');
      assert.strictEqual(home.homeViewInUse(), true, 'Glasshouse Home\'s own view is back in its place');
      home.openInternetTv(function (r2) {
        assert.strictEqual(r2.ok, true);
        assert.strictEqual(launched[2].id, 'com.webos.app.home', 'the guide opens on Glasshouse Home');
        done();
      });
    });
  });
});

step('on webOS 4, enabling installs the standalone app and sets the Home key filter, without mounting', function (done) {
  var installed = false;
  var homeKey = '';
  var injected = [];
  start(null, {
    webosVersion: '4.4.3',
    allowExperimental: function () { return true; },
    installApp: function (action, cb) {
      if (action === 'install') { installed = true; tv.oldAppInstalled = true; }
      if (action === 'remove') { installed = false; tv.oldAppInstalled = false; }
      cb({ ok: true });
    },
    setHomeKey: function (id, cb) {
      homeKey = id;
      cb({ ok: true });
    },
    injectKey: function (code, cb) {
      injected.push(code);
      if (cb) cb(true);
    }
  });
  tv.oldAppInstalled = false;
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(installed, true, 'installed standalone app');
    assert.strictEqual(homeKey, OLD_APP, 'pointed Home key at com.tvweb.home');
    assert.strictEqual(tv.starting || '', '', 'no starting notice, which would hold the Home key for 90 s');
    assert.strictEqual(tv.events.indexOf('mount'), -1, 'did not mount takeover');
    home.status(function (st) {
      assert.strictEqual(st.enabled, true);
      assert.strictEqual(st.active, true);
      foreground(OLD_APP);
      home.open({ kind: 'lg' }, function (r2) {
        assert.ok(r2.ok);
        assert.deepEqual(injected, [125], 'injected key 125 for LG ribbon');
        assert.strictEqual(tv.events.indexOf('close old app'), -1, 'the view is left under LG\'s ribbon, not closed from outside');
        assert.strictEqual(homeKey, '', 'cleared Home key filter so 125 reaches LG ribbon');
        assert.strictEqual(homeKey, '', 'the Home key is LG\'s while its ribbon is open');
        foreground('com.webos.app.hdmi2');
        assert.strictEqual(homeKey, OLD_APP, 'an input opened from LG\'s ribbon rearms Glasshouse Home');
        home.disable(function (r3) {
          assert.ok(r3.ok);
          assert.strictEqual(homeKey, '', 'restored Home key filter');
          assert.strictEqual(tv.events.indexOf('close old app'), -1, 'the view closes itself, from its heartbeat');
          assert.strictEqual(installed, true, 'standalone app was not uninstalled');
          home.status(function (stOff) {
            assert.strictEqual(stOff.enabled, false);
            assert.strictEqual(stOff.active, false);
            done();
          });
        });
      });
    });
  });
});

step('on webOS 4, a Home press the view does not answer closes it and opens it afresh before giving LG\'s ribbon the key', function (done) {
  var homeKey = '', injected = [];
  start(null, {
    webosVersion: '4.4.3',
    allowExperimental: function () { return true; },
    slowOpenMs: 5000,
    installApp: function (action, cb) { tv.oldAppInstalled = true; cb({ ok: true }); },
    setHomeKey: function (id, cb) { homeKey = id; cb({ ok: true }); },
    injectKey: function (code, cb) { injected.push(code); if (cb) cb(true); }
  });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('com.webos.app.hdmi2');
    tv.launched = [];
    tv.events = [];
    home.homeKey(true);
    home.homeKey(false);
    // No systemctl on webOS 4, so no WebAppMgr unit to start.
    wait(5100, function () {
      assert.deepEqual(tv.launched, [OLD_APP], 'opened once more');
      // Its page loads afresh, rather than one that has gone to another site coming to the front.
      assert.ok(tv.events.indexOf('close old app') !== -1, 'closed first: ' + tv.events.join(', '));
      assert.deepEqual(injected, [], 'LG\'s ribbon not opened yet');
      assert.strictEqual(homeKey, OLD_APP, 'Home still opens Glasshouse Home');
      home.disable(function () { done(); });
    });
  });
});

// A C1 (webOS 6.5.3) showed LG's Home after every app closed (#1454).
step('on webOS 5 and 6, LG\'s Home opened by the TV is covered by Glasshouse Home, and one asked for is left', function (done) {
  var homeKey = '';
  start(null, {
    webosVersion: '6.5.3',
    lgHomeSettleMs: 20,
    allowExperimental: function () { return true; },
    installApp: function (action, cb) { tv.oldAppInstalled = true; cb({ ok: true }); },
    setHomeKey: function (id, cb) { homeKey = id; cb({ ok: true }); },
    injectKey: function (code, cb) { if (cb) cb(true); }
  });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('netflix');
    tv.launched = [];
    // The app closes, and the TV opens LG's Home.
    foreground(LG_HOME);
    wait(60, function () {
    assert.deepEqual(tv.launched, [OLD_APP], 'Glasshouse Home opened over it');
    foreground(OLD_APP);
    // The LG Home tile: LG's Home asked for, and left.
    home.open({ kind: 'lg' }, function () {
      tv.launched = [];
      foreground(LG_HOME);
      wait(60, function () {
      assert.deepEqual(tv.launched, [], 'not covered when asked for');
      assert.strictEqual(homeKey, '', 'and the Home key is LG\'s while it is open');
      // An app opened from it: the Home key is Glasshouse Home's again, and
      // LG's Home opened when that app closes is covered once more.
      foreground('netflix');
      assert.strictEqual(homeKey, OLD_APP);
      foreground(LG_HOME);
      wait(60, function () {
      assert.deepEqual(tv.launched, [OLD_APP]);
      home.disable(function () {
        // webOS 4 shows LG's ribbon over the input: nothing to cover.
        start(null, {
          webosVersion: '4.4.3',
          allowExperimental: function () { return true; },
          installApp: function (action, cb) { tv.oldAppInstalled = true; cb({ ok: true }); },
          setHomeKey: function (id, cb) { cb({ ok: true }); }
        });
        home.enable(function (r2) {
          assert.ok(r2.ok, r2.error);
          foreground('netflix');
          tv.launched = [];
          foreground(LG_HOME);
          assert.deepEqual(tv.launched, [], 'webOS 4 left as it was');
          home.disable(function () { done(); });
        });
      });
      });
      });
    });
    });
  });
});

/*
 * With Quick Start+ and auto launch on, a C1 (webOS 6.5.3) and a 50NANO776PA
 * (webOS 6.4.0) woke on LG's Home, put in front by bootd before the screen was
 * reported on, and it stayed until Home was pressed (#1592). On the
 * 50NANO776PA only sam's life events named it; on the C1 getForegroundAppInfo
 * did too.
 */
step('on webOS 5 and 6, LG\'s Home that bootd opens at a wake is covered by Glasshouse Home', function (done) {
  var subs = [];
  function FakeSub(uri, payload, appId, handlers) { this.uri = uri; this.handlers = handlers || {}; subs.push(this); }
  FakeSub.prototype.start = function () { this.started = true; };
  FakeSub.prototype.stop = function () { this.started = false; };
  function life(id, windowType) {
    subs.filter(function (s) { return s.started && /getAppLifeEvents/.test(s.uri); }).forEach(function (s) {
      s.handlers.message({ appId: id, event: 'foreground', windowType: windowType || '_WEBOS_WINDOW_TYPE_CARD' });
    });
  }
  function startOn(version) {
    subs = [];
    start(null, {
      webosVersion: version,
      lgHomeWakeMs: 50,
      lgHomeSettleMs: 20,
      Subscription: FakeSub,
      allowExperimental: function () { return true; },
      installApp: function (action, cb) { tv.oldAppInstalled = true; cb({ ok: true }); },
      setHomeKey: function (id, cb) { cb({ ok: true }); },
      injectKey: function (code, cb) { if (cb) cb(true); }
    });
    tv.settings.homeAutoLaunch = 'on';
    tv.settings.quickStartMode = 'on';
  }
  // Switched off on an app and woken by the remote: LG's Home comes to the
  // front, named by getForegroundAppInfo only where named is set.
  function wake(screenOnAfter, named) {
    foreground('netflix');
    life('netflix');
    powerState('Active');
    power(true);
    power(false);
    powerState('Suspend');
    tv.launched = [];
    life(LG_HOME, '_WEBOS_WINDOW_TYPE_HOME');
    if (named) foreground(LG_HOME);
    powerState('Active');
    wait(screenOnAfter, function () { power(true); });
  }
  function homeOpened() {
    foreground(OLD_APP);
    life(OLD_APP);
  }
  startOn('6.4.0');
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    wake(10);
    wait(200, function () {
      assert.deepEqual(tv.launched, [OLD_APP], 'covered well inside the wait for an input');
      homeOpened();
      // The screen reported on only after the shorter wait: the rest is waited.
      wake(300);
      wait(200, function () {
        assert.deepEqual(tv.launched, [], 'not while the screen is off');
        wait(1500, function () {
          assert.deepEqual(tv.launched, [OLD_APP], 'opened once the wait for an input is over');
          homeOpened();
          // Switched off while on Glasshouse Home (stale foreground stays OLD_APP):
          // LG's Home at wake is still covered (#1858, #2004).
          power(false);
          powerState('Suspend');
          tv.launched = [];
          life(LG_HOME, '_WEBOS_WINDOW_TYPE_HOME');
          powerState('Active');
          wait(10, function () { power(true); });
          wait(200, function () {
            assert.deepEqual(tv.launched, [OLD_APP], 'covered even when foreground stayed OLD_APP');
            homeOpened();
            // bootd or eim putting an input in front after LG's Home: Home is
          // opened over the input, after the full wait.
          wake(10);
          life('com.webos.app.hdmi3');
          foreground('com.webos.app.hdmi3');
          wait(200, function () {
            assert.deepEqual(tv.launched, [], 'the input is given the full wait');
            wait(1500, function () {
              assert.deepEqual(tv.launched, [OLD_APP], 'opened over the input');
              homeOpened();
              // An app chosen on LG's Home before the wait is over stays,
              // although getForegroundAppInfo still names it from before.
              wake(10);
              life('netflix');
              wait(200, function () {
                assert.deepEqual(tv.launched, [], 'the app chosen is left');
                // Auto launch off: the owner does not have Home at power-on.
                tv.settings.homeAutoLaunch = 'off';
                wake(10);
                wait(200, function () {
                  assert.deepEqual(tv.launched, [], 'nothing opened with auto launch off');
                  home.disable(function () {
                    // Named by getForegroundAppInfo, as on the C1.
                    startOn('6.5.3');
                    home.enable(function (r2) {
                      assert.ok(r2.ok, r2.error);
                      wake(10, true);
                      wait(200, function () {
                        assert.deepEqual(tv.launched, [OLD_APP], 'covered on the C1 too');
                        home.disable(function () {
                          // webOS 4 shows LG's ribbon over the input, which is not covered.
                          startOn('4.4.3');
                          home.enable(function (r3) {
                            assert.ok(r3.ok, r3.error);
                            wake(10, true);
                            wait(200, function () {
                              assert.deepEqual(tv.launched, [], 'webOS 4 left as it was');
                              home.disable(function () { done(); });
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

/*
 * A C1 (webOS 6.5.3) brought LG's Home back over Glasshouse Home within about
 * 0.5 s of each launch while LG's Home was still starting, and each launch in
 * answer drew another: up to seven swaps after one app closed (#1454).
 */
step('on webOS 5 and 6, LG\'s Home is covered once it has stayed in front, so its own returns draw no more launches', function (done) {
  start(null, {
    webosVersion: '6.5.3',
    lgHomeSettleMs: 40,
    allowExperimental: function () { return true; },
    installApp: function (action, cb) { tv.oldAppInstalled = true; cb({ ok: true }); },
    setHomeKey: function (id, cb) { cb({ ok: true }); },
    injectKey: function (code, cb) { if (cb) cb(true); }
  });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('netflix');
    tv.launched = [];
    foreground(LG_HOME);
    assert.deepEqual(tv.launched, [], 'not launched while LG\'s Home may still take the screen back');
    wait(80, function () {
      assert.deepEqual(tv.launched, [OLD_APP], 'launched once LG\'s Home stayed in front');
      foreground(OLD_APP);
      // LG's Home back, then gone again before the wait ends: nothing launched.
      tv.launched = [];
      foreground(LG_HOME);
      foreground(OLD_APP);
      wait(80, function () {
        assert.deepEqual(tv.launched, [], 'no launch for LG\'s Home that left on its own');
        // An app opened while LG's Home waits: left in front.
        foreground('netflix');
        foreground(LG_HOME);
        foreground('com.webos.app.hdmi1');
        wait(80, function () {
          assert.deepEqual(tv.launched, [], 'the input opened from LG\'s Home is not covered');
          home.disable(function () { done(); });
        });
      });
    });
  });
});

/*
 * sam opens LG's Home about 1 s after the app in front closes, and skips it
 * when another full-screen app is starting by then. On a C1 (webOS 6.5.3)
 * Glasshouse Home opened on the close event was in front 0.12 s later, and LG's
 * Home did not start in 5 of 5 (#1454).
 */
step('on webOS 5 and 6, Glasshouse Home opens when the app in front closes, before LG\'s Home can', function (done) {
  var subs = [];
  function FakeSub(uri, payload, appId, handlers) { this.uri = uri; this.handlers = handlers || {}; subs.push(this); }
  FakeSub.prototype.start = function () { this.started = true; };
  FakeSub.prototype.stop = function () { this.started = false; };
  function life(id, ev) {
    subs.filter(function (s) { return s.started && /getAppLifeEvents/.test(s.uri); })
      .forEach(function (s) { s.handlers.message({ appId: id, event: ev }); });
  }
  start(null, {
    webosVersion: '6.5.3',
    lgHomeSettleMs: 40,
    Subscription: FakeSub,
    allowExperimental: function () { return true; },
    installApp: function (action, cb) { tv.oldAppInstalled = true; cb({ ok: true }); },
    setHomeKey: function (id, cb) { cb({ ok: true }); },
    injectKey: function (code, cb) { if (cb) cb(true); }
  });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('netflix');
    tv.launched = [];
    life('netflix', 'close');
    assert.deepEqual(tv.launched, [OLD_APP], 'opened on the close of the app in front');
    // An app in the background closing, and one left for another: nothing opened.
    foreground(OLD_APP);
    foreground('npo');
    tv.launched = [];
    life('netflix', 'close');
    life('npo', 'background');
    assert.deepEqual(tv.launched, [], 'not for an app that is not in front, nor for one sent to the background');
    // Switched off: nothing opened.
    power(false);
    life('npo', 'close');
    assert.deepEqual(tv.launched, [], 'not while the screen is off');
    power(true);
    home.disable(function () {
      foreground('npo');
      life('npo', 'close');
      assert.deepEqual(tv.launched, [], 'not while Glasshouse Home is off');
      done();
    });
  });
});

/*
 * A C1 (webOS 6.5.3): an app opening another and closing sent "launch" for
 * the new one before its own "close"; switching off, tvpower's "Request Power
 * Off" came 0.2 s before the first close, with state still Active.
 */
step('on webOS 5 and 6, a close while another app starts, the TV switches off or the screen saver ends opens nothing', function (done) {
  var subs = [];
  var now = 1000;
  function FakeSub(uri, payload, appId, handlers) { this.uri = uri; this.handlers = handlers || {}; subs.push(this); }
  FakeSub.prototype.start = function () { this.started = true; };
  FakeSub.prototype.stop = function () { this.started = false; };
  function life(id, ev, reason) {
    subs.filter(function (s) { return s.started && /getAppLifeEvents/.test(s.uri); })
      .forEach(function (s) { s.handlers.message({ appId: id, event: ev, reason: reason }); });
  }
  function front(id) { foreground(id); life(id, 'foreground'); }
  function closeOpens(id, reason) {
    tv.launched = [];
    life(id, 'close', reason);
    var opened = tv.launched.length > 0;
    if (opened) front(OLD_APP);
    return opened;
  }
  start(null, {
    webosVersion: '6.5.3',
    lgHomeSettleMs: 40,
    Subscription: FakeSub,
    now: function () { return now; },
    allowExperimental: function () { return true; },
    installApp: function (action, cb) { tv.oldAppInstalled = true; cb({ ok: true }); },
    setHomeKey: function (id, cb) { cb({ ok: true }); },
    injectKey: function (code, cb) { if (cb) cb(true); }
  });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    front('youtube.leanback.v4');
    life('netflix', 'launch');
    assert.ok(!closeOpens('youtube.leanback.v4'), 'not while another app starts');
    // In front by sam's events before getForegroundAppInfo says so.
    life('netflix', 'foreground');
    assert.ok(!closeOpens('youtube.leanback.v4'), 'not for the app before the one sam put in front');
    front('netflix');
    life('npo', 'launch');
    life('npo', 'stop');
    life('ui30', 'splash');
    life('ui30', 'background');
    life('airplay', 'preload');
    life('airplay', 'background');
    assert.ok(closeOpens('netflix'), 'an app that stopped, went to the background or preloaded does not hold it');
    front('netflix');
    life('npo', 'launch');
    now += 6000;
    assert.ok(closeOpens('netflix'), 'a start never seen to end holds it for 5 s');

    front('netflix');
    home.powerReply({ state: 'Active', processing: 'Request Power Off', onOff: 'off', reason: 'remoteKey' });
    assert.ok(!closeOpens('netflix'), 'not while the TV switches off');
    home.powerReply({ state: 'Suspend' });
    home.powerReply({ state: 'Suspend', processing: 'Screen On', onOff: 'on' });
    home.powerReply({ state: 'Active' });
    assert.ok(closeOpens('netflix'), 'again once Active');
    front('netflix');
    home.powerReply({ state: 'Active', processing: 'Prepare Suspend' });
    assert.ok(!closeOpens('netflix'), 'a switch-off step without onOff, as webOS 5 may send');
    now += 11000;
    assert.ok(closeOpens('netflix'), 'a switch-off that never went on is let go after 10 s');
    front('netflix');
    assert.ok(!closeOpens('netflix', 'powerOff'), 'not for a close sam gives for switching off');

    front('com.webos.app.screensaver');
    assert.ok(!closeOpens('com.webos.app.screensaver'), 'not for the screen saver ending');
    front('com.webos.app.livetv');
    front('com.webos.app.livehbbtv');
    assert.ok(!closeOpens('com.webos.app.livehbbtv'), 'not for LG\'s HbbTV layer, which closes back to Live TV (#2224)');
    front('netflix');
    powerState('Screen Saver');
    assert.ok(!closeOpens('netflix'), 'not while the screen saver is up');
    powerState('Active');
    home.disable(function () { done(); });
  });
});

// Return to the last input when an app closes (#2720): sam opens the input, with its setting changed by lib/homebar.
step('on webOS 5 and 6, an app that closes can be left to go back to the last input', function (done) {
  var subs = [], asked = [], takes = true, has = true, set = false;
  function FakeSub(uri, payload, appId, handlers) { this.uri = uri; this.handlers = handlers || {}; subs.push(this); }
  FakeSub.prototype.start = function () { this.started = true; };
  FakeSub.prototype.stop = function () { this.started = false; };
  function closeOpens(id) {
    foreground(id);
    tv.launched = [];
    subs.filter(function (s) { return s.started && /getAppLifeEvents/.test(s.uri); }).forEach(function (s) {
      s.handlers.message({ appId: id, event: 'foreground' });
      s.handlers.message({ appId: id, event: 'close' });
    });
    return tv.launched.length > 0;
  }
  function saved() { return JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).closeToLastInput; }
  var opts = {
    webosVersion: '6.5.3',
    lgHomeSettleMs: 20,
    Subscription: FakeSub,
    allowExperimental: function () { return true; },
    syncLastApp: function (cb) {
      asked.push(home.closesToLastInput());
      set = takes && has && home.closesToLastInput();
      cb(takes, set);
    },
    lastInputSet: function () { return set; }
  };
  start(null, opts);
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.deepEqual(asked, [false], 'off unless chosen');
    assert.ok(closeOpens('netflix'), 'Glasshouse Home opened, as before');
    home.setCloseToLastInput({ closeToLastInput: true }, function (on) {
      assert.ok(on.ok, on.error);
      assert.strictEqual(saved(), true);
      assert.strictEqual(asked.pop(), true);
      assert.ok(!closeOpens('netflix'), 'left to sam');
      set = false;
      assert.ok(closeOpens('netflix'), 'not before the TV has taken the setting, as just after a start');
      set = true;
      // The setting not followed: LG's Home is still covered.
      foreground('netflix');
      tv.launched = [];
      foreground(LG_HOME);
      until(function () { return tv.launched.length > 0; }, 500, function () {
        assert.deepEqual(tv.launched, [OLD_APP], 'opened over LG\'s Home');
        home.setLayout({ rows: ['app', 'input'] }, function (l) {
          assert.ok(l.ok, l.error);
          assert.strictEqual(saved(), true, 'kept when the layout is saved');
          home.disable(function () {
            assert.strictEqual(asked.pop(), false, 'put back with Glasshouse Home off');
            home.enable(function () {
              assert.strictEqual(asked.pop(), true, 'and changed again with it on');
              home.setCloseToLastInput({ closeToLastInput: false }, function (off) {
                assert.ok(off.ok, off.error);
                assert.strictEqual(asked.pop(), false);
                assert.ok(closeOpens('netflix'), 'Glasshouse Home opened again');
                has = false;
                home.setCloseToLastInput({ closeToLastInput: true }, function (without) {
                  assert.strictEqual(without.ok, false, 'a TV without the setting');
                  assert.strictEqual(saved(), false);
                  takes = false;
                  home.setCloseToLastInput({ closeToLastInput: true }, function (refused) {
                    assert.strictEqual(refused.ok, false, 'a TV that refuses it');
                    assert.strictEqual(saved(), false);
                    home.setCloseToLastInput({}, function (bad) {
                      assert.strictEqual(bad.ok, false);
                      home.status(function (st) {
                        assert.strictEqual(st.closeToLastInputAvailable, true);
                        assert.strictEqual(st.closeToLastInput, false);
                        start(null, { webosVersion: '10.3.0', webosLite: true });
                        home.status(function (lite) {
                          assert.strictEqual(lite.closeToLastInputAvailable, false, 'not where it has not been tried');
                        });
                        start(null, { webosVersion: '4.4.3' });
                        home.status(function (w4) {
                          assert.strictEqual(w4.closeToLastInputAvailable, false, 'webOS 4 goes to the last input by itself');
                          home.setCloseToLastInput({ closeToLastInput: true }, function (no) {
                            assert.strictEqual(no.ok, false);
                            done();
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

step('on webOS 5 and 6, an app opened over an IPTV channel goes back to it', function (done) {
  var subs = [], goesBack = true, closesFirst = false, on = null, launches, clock = 1e6;
  var samLog = path.join(os.tmpdir(), 'tvweb-samlog-' + process.pid + '.log');
  function FakeSub(uri, payload, appId, handlers) { this.uri = uri; this.handlers = handlers || {}; subs.push(this); }
  FakeSub.prototype.start = function () { this.started = true; };
  FakeSub.prototype.stop = function () { this.started = false; };
  function life(r) {
    subs.filter(function (s) { return s.started && /getAppLifeEvents/.test(s.uri); }).forEach(function (s) { s.handlers.message(r); });
  }
  function closeOver(reason) {
    life({ appId: 'com.tvweb.iptv', event: 'foreground' });
    life({ appId: 'netflix', event: 'launch' });
    // As a C1 (webOS 6.5.3) had it, and its splash after that; the start is still the launch.
    if (closesFirst) {
      clock += 200;
      life({ appId: 'com.tvweb.iptv', event: 'close' });
      life({ appId: 'netflix', event: 'splash' });
      clock += 4000;
    }
    on = { id: 'p1:c7', stoppedAgo: closesFirst ? 4100 : 0 };
    life({ appId: 'netflix', event: 'foreground' });
    foreground('netflix');
    launches = [];
    life({ appId: 'netflix', event: 'close', reason: reason });
    return launches;
  }
  function begin(version) {
    subs = [];
    // Glasshouse Home off, as with Glasshouse Bar as the launcher.
    start({ enabled: false }, {
      webosVersion: version, Subscription: FakeSub,
      luna: function (uri, payload, cb) {
        if (/\/launch$/.test(uri)) launches.push(payload);
        return luna.apply(null, arguments);
      },
      now: function () { return clock; },
      iptvReopenMs: 5,
      iptvReleaseMs: 5,
      systemLog: samLog,
      closesToInput: function () { return goesBack; },
      iptv: {
        lastOnScreen: function () { return on; }, revision: function () { return 0; }, rowItems: function () { return []; },
        rowStatus: function () { return null; }, hasPlaylists: function () { return true; }
      }
    });
  }
  begin('6.5.3');
  assert.deepEqual(closeOver().map(function (p) { return [p.id, p.params]; }),
    [['com.tvweb.iptv', { glasshouse: 'play', pl: 'p1', key: 'c7' }]], 'opened as the app closes');
  closesFirst = true;
  assert.deepEqual(closeOver().length, 1, 'and where Glasshouse IPTV closes before the app is in front');
  closesFirst = false;
  life({ appId: 'com.tvweb.iptv', event: 'foreground' });
  life({ appId: 'com.webos.app.screensaver', event: 'foreground' });
  life({ appId: 'com.webos.app.screensaver', event: 'close' });
  on = { id: 'p1:c7', stoppedAgo: 0 };
  life({ appId: 'netflix', event: 'foreground' });
  launches = [];
  life({ appId: 'netflix', event: 'close' });
  assert.strictEqual(launches.length, 1, 'the screen saver over the channel changes nothing');
  // To LG's Home, then standby: the channel is no longer what the next app is opened over.
  [false, true].forEach(function (standby) {
    life({ appId: 'com.tvweb.iptv', event: 'foreground' });
    life({ appId: LG_HOME, event: 'launch' });
    life({ appId: 'com.tvweb.iptv', event: 'close' });
    life({ appId: LG_HOME, event: 'foreground' });
    if (standby) { powerState('Active Standby'); powerState('Active'); }
    life({ appId: 'netflix', event: 'foreground' });
    launches = [];
    life({ appId: 'netflix', event: 'close' });
    assert.strictEqual(launches.length, standby ? 0 : 1, standby ? 'not after standby' : 'through LG\'s Home');
  });
  life({ appId: 'com.tvweb.iptv', event: 'foreground' });
  life({ appId: 'com.tvweb.iptv', event: 'close' });
  foreground('com.webos.app.hdmi2');
  launches = [];
  life({ appId: 'netflix', event: 'launch' });
  life({ appId: 'netflix', event: 'foreground' });
  life({ appId: 'netflix', event: 'close' });
  assert.deepEqual(launches, [], 'not once Glasshouse IPTV was closed by its viewer');
  assert.deepEqual(closeOver('powerOff'), [], 'not as the TV turns off');
  goesBack = false;
  assert.deepEqual(closeOver(), [], 'not where an app does not close to the last input');
  goesBack = true;
  // RetroArch quits without a close.
  begin('6.5.3');
  closeOver();
  life({ appId: 'com.tvweb.iptv', event: 'foreground' });
  on = { id: 'p1:c7', stoppedAgo: 0 };
  launches = [];
  ['launch', 'foreground', 'background'].forEach(function (ev) { life({ appId: 'com.retroarch', event: ev }); });
  assert.deepEqual(launches, []);
  life({ appId: 'com.retroarch', event: 'stop' });
  assert.strictEqual(launches.length, 1, 'an app that only stops goes back as well');
  closeOver();
  life({ appId: 'netflix', event: 'stop' });
  assert.strictEqual(launches.length, 1, 'and one that closes and stops goes back once');
  // A stop long after, or of an app being started again, is not it leaving.
  closeOver();
  life({ appId: 'com.tvweb.iptv', event: 'foreground' });
  on = { id: 'p1:c7', stoppedAgo: 0 };
  life({ appId: 'com.retroarch', event: 'foreground' });
  launches = [];
  life({ appId: 'com.retroarch', event: 'background' });
  clock += 5000;
  life({ appId: 'com.retroarch', event: 'stop' });
  life({ appId: 'com.retroarch', event: 'background' });
  life({ appId: 'com.retroarch', event: 'launch' });
  life({ appId: 'com.retroarch', event: 'stop' });
  assert.deepEqual(launches, [], 'nothing opened over it');
  // YouTube on Back stays running, and sam opens the last input.
  // On a CX (webOS 5.6.2) it opens the input itself.
  [[{ caller_app_id: 'last_input_handler' }, 1], [{ caller_id: 'com.tvweb.inputbar' }, 0], [{ caller_id: 'youtube.leanback.v4' }, 1]].forEach(function (c) {
    life({ appId: 'com.tvweb.iptv', event: 'foreground' });
    on = { id: 'p1:c7', stoppedAgo: 0 };
    life({ appId: 'youtube.leanback.v4', event: 'foreground' });
    fs.writeFileSync(samLog, new Date(clock).toISOString() + ' [1.5] user.info sam [] SAM NL_APP_LAUNCH_BEGIN ' +
      JSON.stringify({ app_id: 'com.webos.app.hdmi1', caller_app_id: c[0].caller_app_id, caller_id: c[0].caller_id }) + '\n');
    launches = [];
    life({ appId: 'com.webos.app.hdmi1', event: 'launch' });
    life({ appId: 'youtube.leanback.v4', event: 'background' });
    life({ appId: 'com.webos.app.hdmi1', event: 'foreground' });
    assert.strictEqual(launches.length, c[1], 'HDMI 1 launched by ' + JSON.stringify(c[0]));
  });
  // sam can put that input in front after the channel's app all the same.
  [[['fg', 'ch'], ['fg', 'in'], 2], [['fg', 'in'], ['fg', 'ch'], 1], [['fg', 'ch'], ['launch', 'in'], ['fg', 'in'], 1],
    [['fg', 'ch'], ['late'], ['fg', 'in'], 1], [['fg', 'ch'], ['fg', 'in'], ['fg', 'ch'], ['fg', 'in'], 2],
    [['fg', 'in'], ['fg', 'ch'], ['close', 'ch'], ['fg', 'in'], 1]].forEach(function (path) {
    life({ appId: 'com.tvweb.iptv', event: 'foreground' });
    on = { id: 'p1:c7', stoppedAgo: 0 };
    life({ appId: 'youtube.leanback.v4', event: 'foreground' });
    fs.writeFileSync(samLog, new Date(clock).toISOString() + ' [1.5] user.info sam [] SAM NL_APP_LAUNCH_BEGIN ' +
      JSON.stringify({ app_id: 'com.webos.app.hdmi1', caller_app_id: 'last_input_handler' }) + '\n');
    launches = [];
    life({ appId: 'com.webos.app.hdmi1', event: 'launch' });
    life({ appId: 'com.tvweb.iptv', event: 'launch' });
    path.slice(0, -1).forEach(function (s) {
      if (s[0] === 'late') { clock += 4000; return; }
      life({ appId: s[1] === 'ch' ? 'com.tvweb.iptv' : 'com.webos.app.hdmi1', event: s[0] === 'fg' ? 'foreground' : s[0] });
    });
    assert.strictEqual(launches.length, path[path.length - 1], JSON.stringify(path));
    assert.strictEqual(launches[launches.length - 1].params.key, 'c7');
  });
  // Glasshouse IPTV is the last input meanwhile, so sam opens it itself, with nothing for the server to open.
  function leftToIptv() {
    life({ appId: 'com.tvweb.iptv', event: 'foreground' });
    on = { id: 'p1:c7', stoppedAgo: 0 };
    life({ appId: 'youtube.leanback.v4', event: 'foreground' });
    fs.writeFileSync(samLog, new Date(clock).toISOString() + ' [1.5] user.info sam [] SAM NL_APP_LAUNCH_BEGIN ' +
      JSON.stringify({ app_id: 'com.tvweb.iptv', caller_app_id: 'last_input_handler', mode: 'last_input' }) + '\n');
    launches = [];
    life({ appId: 'com.tvweb.iptv', event: 'launch' });
  }
  leftToIptv();
  assert.deepEqual(launches, []);
  home.catalogueReply(function (c) { assert.strictEqual(c.layout.iptvOpenLast, true, 'on the channel, not the guide'); }, { iptvOnly: true });
  clock += 30000;
  home.catalogueReply(function (c) { assert.strictEqual(c.layout.iptvOpenLast, false, 'for that opening only'); }, { iptvOnly: true });
  life({ appId: 'com.tvweb.iptv', event: 'foreground' });
  // The server started with the channel already on.
  begin('6.5.3');
  foreground('com.tvweb.iptv');
  on = { id: 'p1:c7', stoppedAgo: 0 };
  launches = [];
  ['launch', 'foreground', 'close'].forEach(function (ev) { life({ appId: 'netflix', event: ev }); });
  assert.strictEqual(launches.length, 1, 'with no event of Glasshouse IPTV seen before');
  begin('10.3.0');
  assert.deepEqual(closeOver(), [], 'not where it has not been tried');
  // Still running behind the app, Glasshouse IPTV closes itself as it is opened again (a C1, webOS 6.5.3).
  begin('6.5.3');
  closeOver();
  life({ appId: 'com.tvweb.iptv', event: 'launch' });
  life({ appId: 'com.tvweb.iptv', event: 'close' });
  life({ appId: 'com.tvweb.iptv', event: 'foreground' });
  until(function () { return launches.length > 1; }, 500, function () {
    assert.deepEqual(launches.map(function (p) { return p.params.key; }), ['c7', 'c7'], 'opened once more');
    closeOver();
    life({ appId: 'com.tvweb.iptv', event: 'launch' });
    life({ appId: 'com.tvweb.iptv', event: 'foreground' });
    life({ appId: 'com.tvweb.iptv', event: 'close' });
    closeOver();
    life({ appId: 'com.tvweb.iptv', event: 'close' });
    life({ appId: 'com.tvweb.iptv', event: 'launch' });
    life({ appId: 'com.tvweb.iptv', event: 'foreground' });
    wait(20, function () {
      assert.strictEqual(launches.length, 1, 'not where its viewer closed it, nor where it had closed before the launch');
      closeOver();
      life({ appId: 'com.tvweb.iptv', event: 'launch' });
      life({ appId: 'com.tvweb.iptv', event: 'close' });
      life({ appId: 'netflix', event: 'launch' });
      life({ appId: 'netflix', event: 'foreground' });
      wait(20, function () {
        assert.strictEqual(launches.length, 1, 'nor over the app opened again meanwhile');
        closeOver();
        life({ appId: 'com.tvweb.iptv', event: 'launch' });
        home.powerReply({ state: 'Active', processing: 'Request Power Off', onOff: 'off' });
        life({ appId: 'com.tvweb.iptv', event: 'close', reason: 'powerOff' });
        wait(20, function () {
          assert.strictEqual(launches.length, 1, 'nor as the TV turns off');
          // Closing itself just as sam opens it, with the app back in front (a C1, webOS 6.5.3).
          begin('6.5.3');
          leftToIptv();
          var held = '';
          setTimeout(function () { held = tv.lastInput.lastSourceAppId; }, 1);
          ['close', 'stop', 'foreground'].forEach(function (ev) { life({ appId: 'com.tvweb.iptv', event: ev }); });
          life({ appId: 'youtube.leanback.v4', event: 'foreground' });
          wait(20, function () {
            assert.strictEqual(held, 'com.tvweb.iptv');
            fs.unlinkSync(samLog);
            assert.deepEqual(launches.map(function (p) { return p.params.key; }), ['c7'], 'opened again on the channel');
            life({ appId: 'com.tvweb.iptv', event: 'foreground' });
            wait(20, function () {
              assert.strictEqual(tv.lastInput.lastSourceAppId, 'com.webos.app.hdmi2', 'the last input put back');
              // Closing itself as it is opened over an input that came late.
              life({ appId: 'youtube.leanback.v4', event: 'foreground' });
              fs.writeFileSync(samLog, new Date(clock).toISOString() + ' [1.5] user.info sam [] SAM NL_APP_LAUNCH_BEGIN ' +
                JSON.stringify({ app_id: 'com.webos.app.hdmi1', caller_app_id: 'last_input_handler' }) + '\n');
              launches = [];
              life({ appId: 'com.webos.app.hdmi1', event: 'launch' });
              [['com.tvweb.iptv', 'launch'], ['com.tvweb.iptv', 'foreground'], ['com.webos.app.hdmi1', 'foreground'],
                ['com.webos.app.hdmi1', 'foreground'], ['com.tvweb.iptv', 'launch'], ['com.tvweb.iptv', 'close']].forEach(function (e) { life({ appId: e[0], event: e[1] }); });
              fs.unlinkSync(samLog);
              wait(20, function () {
                assert.strictEqual(launches.length, 3, 'opened again once its old page has gone');
                // Glasshouse IPTV never came, and what is left of it closes long after.
                leftToIptv();
                fs.unlinkSync(samLog);
                life({ appId: 'youtube.leanback.v4', event: 'foreground' });
                clock += 3600000;
                life({ appId: 'com.tvweb.iptv', event: 'close' });
                wait(20, function () {
                  assert.deepEqual(launches, [], 'not over YouTube an hour later');
                  // Closing itself at the first opening, with the input in front before or after that.
                  var orders = [['foreground', 'launch', 'close'], ['launch', 'foreground', 'close'], ['launch', 'close', 'foreground'],
                    // Its old page in front between: the input after it has the channel opened at once, and only then.
                    ['launch', 'close', 'page', 'foreground']];
                  (function next() {
                    var order = orders.shift();
                    if (!order) return done();
                    life({ appId: 'com.tvweb.iptv', event: 'foreground' });
                    on = { id: 'p1:c7', stoppedAgo: 0 };
                    life({ appId: 'netflix', event: 'foreground' });
                    fs.writeFileSync(samLog, new Date(clock).toISOString() + ' [1.5] user.info sam [] SAM NL_APP_LAUNCH_BEGIN ' +
                      JSON.stringify({ app_id: 'com.webos.app.hdmi1', caller_app_id: 'last_input_handler' }) + '\n');
                    launches = [];
                    life({ appId: 'com.webos.app.hdmi1', event: 'launch' });
                    order.forEach(function (ev) {
                      life({ appId: ev === 'foreground' ? 'com.webos.app.hdmi1' : 'com.tvweb.iptv', event: ev === 'page' ? 'foreground' : ev });
                    });
                    fs.unlinkSync(samLog);
                    wait(20, function () {
                      assert.strictEqual(launches.length, 2, 'opened again: ' + order);
                      next();
                    });
                  })();
                });
              });
            });
          });
        });
      });
    });
  });
});

step('Glasshouse IPTV is the last input only while an app opened over its channel is in front', function (done) {
  var IPTV = 'com.tvweb.iptv', TUBE = 'youtube.leanback.v4';
  var subs = [], samLog = path.join(os.tmpdir(), 'tvweb-samlog2-' + process.pid + '.log'), launches = [];
  function FakeSub(uri, payload, appId, handlers) { this.uri = uri; this.handlers = handlers || {}; subs.push(this); }
  FakeSub.prototype.start = FakeSub.prototype.stop = function () {};
  function life(id, ev) {
    subs.filter(function (s) { return /getAppLifeEvents/.test(s.uri); }).forEach(function (s) { s.handlers.message({ appId: id, event: ev }); });
  }
  function last() { return tv.lastInput ? tv.lastInput.lastSourceAppId : ''; }
  function openOver() { life(IPTV, 'foreground'); life(TUBE, 'foreground'); }
  function begin(file, opts) {
    subs = [];
    var o = {
      webosVersion: '6.5.3', Subscription: FakeSub, systemLog: samLog, iptvReleaseMs: 5,
      closesToInput: function () { return true; },
      luna: function (uri, payload) {
        if (/\/launch$/.test(uri)) launches.push(payload.id);
        return luna.apply(null, arguments);
      },
      iptv: { lastOnScreen: function () { return { id: 'p1:c7', stoppedAgo: 0 }; } }
    };
    for (var k in opts || {}) o[k] = opts[k];
    start(file, o);
    powerState('Active');
  }
  function run(list) {
    if (!list.length) return done();
    list[0]();
    wait(30, function () { list[1](); run(list.slice(2)); });
  }
  function app(action, cb) { cb({ ok: true, installed: true }); }
  run([
    function () { begin({ enabled: false }); openOver(); },
    function () { assert.strictEqual(last(), IPTV); },
    // The picture off and on again: state comes before screenOn (lib/state).
    function () { powerState('Screen Off'); power(false); },
    function () { assert.strictEqual(last(), 'com.webos.app.hdmi2', 'put back with the picture off'); },
    function () { powerState('Active'); power(true); },
    function () { assert.strictEqual(last(), IPTV, 'and held again with it on'); },
    function () { powerState('Active Standby'); power(false); },
    function () { assert.strictEqual(last(), 'com.webos.app.hdmi2', 'put back at standby'); },
    // sam's line can come after its event.
    function () {
      try { fs.unlinkSync(samLog); } catch (e) {}
      begin({ enabled: false });
      openOver();
      launches = [];
      life('com.webos.app.hdmi1', 'launch');
      setTimeout(function () {
        fs.writeFileSync(samLog, new Date(Date.now()).toISOString() + ' [1.5] user.info sam [] SAM NL_APP_LAUNCH_BEGIN ' +
          JSON.stringify({ app_id: 'com.webos.app.hdmi1', caller_app_id: 'last_input_handler', mode: 'last_input' }) + '\n');
      }, 20);
    },
    function () {},
    function () {},
    function () {},
    function () {},
    function () { assert.deepEqual(launches, [IPTV], 'the log looked at once more'); fs.unlinkSync(samLog); },
    // The server stopped meanwhile.
    function () {
      begin({ enabled: false });
      openOver();
    },
    function () {
      assert.strictEqual(last(), IPTV);
      home.stop();
      subs = [];
      home.init(lastInit);
    },
    function () {},
    function () { assert.strictEqual(last(), 'com.webos.app.hdmi2', 'put back by the next start'); },
    // Start on Glasshouse IPTV: standby makes the start input the last one, and nothing is written over it.
    function () {
      begin({ enabled: false, startOnIptv: true }, { homeInputApp: app, iptvApp: app });
      fs.writeFileSync(path.join(dir, 'home-input-on'), 'MVPD_IP-com.tvweb.homeinput\n');
      tv.homeInput = 'com.tvweb.homeinput';
      openOver();
    },
    function () { assert.strictEqual(last(), IPTV); },
    function () { life(TUBE, 'close'); powerState('Active Standby'); power(false); system(false); },
    function () { assert.strictEqual(last(), 'com.tvweb.homeinput'); try { fs.unlinkSync(path.join(dir, 'home-input-on')); } catch (e) {} },
    function () { begin({ enabled: false }); openOver(); },
    function () { assert.strictEqual(last(), IPTV); },
    function () { home.beforeRestart(function () { assert.strictEqual(last(), 'com.webos.app.hdmi2', 'put back before the TV restarts'); launches = ['restart']; }); },
    function () { assert.deepEqual(launches, ['restart']); },
    function () { begin({ enabled: false }); openOver(); },
    function () { assert.strictEqual(last(), IPTV); },
    function () { home.uninstall(function (r) { assert.ok(r.ok, r.error); }); },
    function () { assert.strictEqual(last(), 'com.webos.app.hdmi2', 'put back as Glasshouse is uninstalled'); }
  ]);
});

/*
 * A C1 (webOS 6.5.3) with the eARC Volume Overlay: a transparent app whose
 * window is _WEBOS_WINDOW_TYPE_OVERLAY, launched over the app in front on each
 * volume key. sam sent "foreground" for it with that window type, then
 * "close" when it timed out, and left the app underneath on screen.
 */
step('on webOS 5 and 6, an overlay closing over the app in front opens nothing', function (done) {
  var subs = [];
  function FakeSub(uri, payload, appId, handlers) { this.uri = uri; this.handlers = handlers || {}; subs.push(this); }
  FakeSub.prototype.start = function () { this.started = true; };
  FakeSub.prototype.stop = function () { this.started = false; };
  function life(id, ev, windowType) {
    subs.filter(function (s) { return s.started && /getAppLifeEvents/.test(s.uri); })
      .forEach(function (s) { s.handlers.message({ appId: id, event: ev, reason: 'undefined', windowType: windowType }); });
  }
  start(null, {
    webosVersion: '6.5.3',
    lgHomeSettleMs: 40,
    Subscription: FakeSub,
    allowExperimental: function () { return true; },
    installApp: function (action, cb) { tv.oldAppInstalled = true; cb({ ok: true }); },
    setHomeKey: function (id, cb) { cb({ ok: true }); },
    injectKey: function (code, cb) { if (cb) cb(true); }
  });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('netflix');
    life('netflix', 'foreground', '_WEBOS_WINDOW_TYPE_CARD');
    tv.launched = [];
    life('volume.overlay', 'launch');
    life('volume.overlay', 'foreground', '_WEBOS_WINDOW_TYPE_OVERLAY');
    life('volume.overlay', 'close');
    life('volume.overlay', 'stop');
    assert.deepEqual(tv.launched, [], 'the app under the overlay stays in front');
    life('netflix', 'close');
    assert.ok(tv.launched.length > 0, 'the app under it closing still opens Glasshouse Home');
    home.disable(function () { done(); });
  });
});

step('a switch-on that cannot give the Home key to the app removes the app it installed', function (done) {
  var actions = [];
  start(null, {
    webosVersion: '4.4.3',
    allowExperimental: function () { return true; },
    installApp: function (action, cb) { actions.push(action); tv.oldAppInstalled = action === 'install'; cb({ ok: true }); },
    setHomeKey: function (id, cb) { cb({ ok: false }); }
  });
  home.enable(function (r) {
    assert.strictEqual(r.ok, false, 'not switched on');
    assert.ok(/Home key/.test(r.error), r.error);
    assert.deepEqual(actions, ['install', 'remove']);
    assert.strictEqual(tv.oldAppInstalled, false, 'no tile left behind');
    assert.strictEqual(home.enabled(), false);
    done();
  });
});

// A 60UJ6519 (webOS 3.9.3) has no key filters (#1222): the Home button is read from the remote.
step('on webOS 3, a short Home press opens Glasshouse Home and a held one leaves LG\'s ribbon, with no key filter written', function (done) {
  var filter = [], injected = [];
  start(null, {
    webosVersion: '3.9.3',
    allowExperimental: function () { return true; },
    readsHomeKey: function () { return true; },
    holdMs: 40,
    installApp: function (action, cb) { tv.oldAppInstalled = action === 'install'; cb({ ok: true }); },
    setHomeKey: function (id, cb) { filter.push('home ' + id); cb({ ok: false }); },
    setStarting: function (text, cb) { filter.push('starting ' + text); cb({ ok: false }); },
    injectKey: function (code, cb) { injected.push(code); if (cb) cb(true); }
  });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('com.webos.app.hdmi1');
    tv.launched = [];
    home.homeKey(true);
    home.homeKey(false);
    assert.deepEqual(tv.launched, [OLD_APP], 'a short press opens it');
    tv.launched = [];
    home.homeKey(true);
    wait(80, function () {
      home.homeKey(false);
      assert.deepEqual(tv.launched, [], 'held, LG\'s ribbon the press opened is left');
      assert.deepEqual(injected, [], 'and no key sent to open it again');
      home.disable(function (d) {
        assert.ok(d.ok, d.error);
        assert.deepEqual(filter, [], 'the TV has no key filter to write');
        done();
      });
    });
  });
});

// The Magic Remote's Home taken by lib/homerelay (#1522): LG's ribbon never opened for it.
step('on webOS 3, the Magic Remote Home relay runs while Glasshouse Home is on, and a held press it took opens LG\'s ribbon', function (done) {
  var injected = [], wants = [];
  var relay = {
    want: function (on) { wants.push(on); },
    running: function () { return wants[wants.length - 1] === true; },
    available: function () { return true; },
    status: function () { return { state: 'running' }; }
  };
  start(null, {
    webosVersion: '3.9.3',
    allowExperimental: function () { return true; },
    readsHomeKey: function () { return true; },
    homeRelay: relay,
    holdMs: 40,
    installApp: function (action, cb) { tv.oldAppInstalled = action === 'install'; cb({ ok: true }); },
    injectKey: function (code, cb) { injected.push(code); if (cb) cb(true); }
  });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(wants[wants.length - 1], true, 'Glasshouse Home on: the relay runs, with nothing to switch on');
    home.status(function (st) {
      assert.strictEqual(st.magicRemoteRelay, 'running');
      foreground('com.webos.app.hdmi1');
      tv.launched = [];
      home.homeKey(true, 'relay');
      home.homeKey(false, 'relay');
      assert.deepEqual(tv.launched, [OLD_APP], 'a short press opens Glasshouse Home');
      tv.launched = [];
      home.homeKey(true, 'relay');
      wait(500, function () {
        home.homeKey(false, 'relay');
        assert.deepEqual(injected, [125], 'held, LG\'s ribbon is opened, as the press did not');
        injected = [];
        home.homeKey(true);
        wait(500, function () {
          home.homeKey(false);
          assert.deepEqual(injected, [], 'a held press read from the IR remote opened the ribbon itself');
          home.disable(function (d) {
            assert.ok(d.ok, d.error);
            assert.strictEqual(wants[wants.length - 1], false, 'Glasshouse Home off: the relay stops');
            done();
          });
        });
      });
    });
  });
});

// A server busy as it starts reads the release after the timer for a held button has come round.
step('on webOS 2, a short press opens Glasshouse Home where the server was too busy to read its release in time', function (done) {
  var injected = [];
  start({ enabled: true }, {
    webosVersion: '2.2.3',
    allowExperimental: function () { return true; },
    readsHomeKey: function () { return true; },
    holdMs: 40,
    injectKey: function (code, cb) { injected.push(code); if (cb) cb(true); }
  });
  tv.oldAppInstalled = true;
  wait(500, function () {
    foreground('com.webos.app.livetv');
    tv.launched = [];
    home.homeKey(true, 'relay');
    wait(90, function () {
      home.homeKey(false, 'relay');
      assert.deepEqual(tv.launched, [OLD_APP]);
      wait(200, function () {
        assert.deepEqual(injected, [], 'and not LG\'s, as if it were held');
        done();
      });
    });
  });
});

step('a press before Glasshouse Home has started opens it once it has', function (done) {
  var file = require.resolve('../server/lib/home'), kept = require.cache[file];
  delete require.cache[file];
  var early = require('../server/lib/home');
  require.cache[file] = kept;
  freshTv();
  fs.writeFileSync(path.join(dir, 'home.json'), JSON.stringify({ enabled: true }));
  tv.oldAppInstalled = true;
  var o = {};
  for (var k in lastInit) o[k] = lastInit[k];
  o.webosVersion = '2.2.3';
  early.homeKey(true, 'relay');
  early.homeKey(false, 'relay');
  early.init(o);
  early.start(function () {});
  wait(500, function () {
    assert.ok(tv.launched.indexOf(OLD_APP) !== -1, 'opened: ' + tv.launched);
    early.stop();
    done();
  });
});

// A B6 (webOS 3.4.3): the LG Home tile has no Home press behind it, so it opens LG's ribbon itself (#2252).
step('on webOS 3, the LG Home tile opens LG\'s ribbon', function (done) {
  var injected = [];
  start(null, {
    webosVersion: '3.4.3',
    allowExperimental: function () { return true; },
    readsHomeKey: function () { return true; },
    installApp: function (action, cb) { tv.oldAppInstalled = action === 'install'; cb({ ok: true }); },
    injectKey: function (code, cb) { injected.push(code); if (cb) cb(true); }
  });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    home.open({ kind: 'lg' }, function (o) {
      assert.ok(o && o.ok, 'opened');
      wait(400, function () {
        assert.deepEqual(injected, [125], 'Home sent, as no press opened the ribbon');
        home.disable(function (d) { assert.ok(d.ok, d.error); done(); });
      });
    });
  });
});

step('on webOS 2, Glasshouse Home is offered with a word that it can be slow, and nowhere else', function (done) {
  start(null, { webosVersion: '2.2.3' });
  home.status(function (st) {
    assert.strictEqual(st.supported.ok, true);
    assert.ok(/slow on webOS 2/.test(st.supported.slow), st.supported.slow);
    start(null, { webosVersion: '3.9.3' });
    home.status(function (three) {
      assert.strictEqual(three.supported.slow, undefined);
      done();
    });
  });
});

step('on webOS 3, Glasshouse Home is not switched on where the remote cannot be read', function (done) {
  var actions = [];
  start(null, {
    webosVersion: '3.9.3',
    allowExperimental: function () { return true; },
    readsHomeKey: function () { return false; },
    installApp: function (action, cb) { actions.push(action); cb({ ok: true }); }
  });
  home.enable(function (r) {
    assert.strictEqual(r.ok, false);
    assert.ok(/Home button/.test(r.error), r.error);
    assert.deepEqual(actions, [], 'nothing installed');
    assert.strictEqual(home.enabled(), false);
    done();
  });
});

step('on webOS 4 the Magic Remote Home relay never runs: LG\'s key filter has the Home key', function (done) {
  var wants = [];
  start(null, {
    webosVersion: '4.4.3',
    allowExperimental: function () { return true; },
    homeRelay: { want: function (on) { wants.push(on); }, running: function () { return false; }, available: function () { return true; }, status: function () { return { state: 'off' }; } },
    installApp: function (action, cb) { tv.oldAppInstalled = true; cb({ ok: true }); },
    setHomeKey: function (id, cb) { cb({ ok: true }); }
  });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.ok(wants.indexOf(true) === -1, 'never wanted');
    home.status(function (st) {
      assert.strictEqual(st.magicRemoteRelay, null);
      home.disable(function () { done(); });
    });
  });
});

step('on webOS 4, the page\'s escape when its first load fails is ignored', function (done) {
  var injected = [];
  start(null, {
    webosVersion: '4.4.3',
    allowExperimental: function () { return true; },
    installApp: function (action, cb) { tv.oldAppInstalled = true; cb({ ok: true }); },
    setHomeKey: function (id, cb) { cb({ ok: true }); },
    injectKey: function (code, cb) { injected.push(code); if (cb) cb(true); }
  });
  home.enable(function () {
    foreground(OLD_APP);
    home.open({ kind: 'lg', recovery: true }, function (r) {
      assert.strictEqual(r.done, false, 'left to the page, which tries again');
      wait(400, function () {
        assert.deepEqual(injected, [], 'LG\'s ribbon not opened');
        home.disable(function () { done(); });
      });
    });
  });
});

step('webOS 5 and 6 run standalone, installing com.tvweb.home without restarting sam or mounting', function (done) {
  start(null, { webosVersion: '5.5.0', allowExperimental: function () { return true; } });
  home.status(function (st) {
    assert.strictEqual(st.supported.ok, true, 'offered on a CX');
    assert.strictEqual(st.supported.experimental, true);
    assert.strictEqual(st.supported.standalone, true);
    tv.rescanAbsent = true;
    home.enable(function (r) {
      assert.ok(r.ok, r.error);
      assert.strictEqual(tv.events.indexOf('mount'), -1, 'did not mount takeover');
      assert.strictEqual(tv.events.indexOf('restart'), -1, 'did not restart sam');
      assert.strictEqual(tv.oldAppInstalled, true, 'installed standalone app');
      assert.strictEqual(tv.homeKey, OLD_APP, 'pointed Home key at com.tvweb.home');
      home.disable(function (r2) {
        assert.ok(r2.ok, r2.error);
        assert.strictEqual(tv.events.indexOf('umount'), -1);
        assert.strictEqual(tv.events.indexOf('restart'), -1);
        assert.strictEqual(tv.homeKey, '', 'cleared Home key filter');
        start(null, { webosVersion: '6.5.3', allowExperimental: function () { return true; } });
        home.enable(function (r3) {
          assert.ok(r3.ok, r3.error);
          assert.strictEqual(tv.events.indexOf('mount'), -1);
          assert.strictEqual(tv.events.indexOf('restart'), -1);
          assert.strictEqual(tv.homeKey, OLD_APP);
          home.disable(function (r4) {
            assert.ok(r4.ok, r4.error);
            assert.strictEqual(tv.homeKey, '');
            done();
          });
        });
      });
    });
  });
});

step('on webOS 5 and 6, opening LG Home launches defaultApps.home (fullhome) or injects key 125', function (done) {
  start(null, { webosVersion: '5.5.0', allowExperimental: function () { return true; } });
  tv.settings.defaultApps = { home: 'com.webos.app.fullhome' };
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground(OLD_APP);
    tv.launched = [];
    home.open({ kind: 'lg' }, function (r2) {
      assert.ok(r2.ok);
      assert.deepEqual(tv.launched, ['com.webos.app.fullhome'], 'launched com.webos.app.fullhome');
      assert.strictEqual(tv.homeKey, '', 'cleared Home key filter while LG ribbon/home is open');
      foreground('com.webos.app.hdmi1');
      assert.strictEqual(tv.homeKey, OLD_APP, 're-armed Home key filter once input is back');
      home.disable(function () { done(); });
    });
  });
});

step('on webOS 6.4.0, which keeps no defaultApps, switching on reads that as unset', function (done) {
  start(null, { webosVersion: '6.4.0', allowExperimental: function () { return true; } });
  tv.rescanAbsent = true;
  tv.noMatchedSettings = true;
  var errors = [];
  var error = console.error;
  console.error = function (m) { if (/Home key/.test(String(m))) errors.push(String(m)); };
  home.enable(function (r) {
    wait(50, function () {
      console.error = error;
      assert.ok(r.ok, r.error);
      assert.deepEqual(errors, [], 'the Home key\'s target read without an error');
      home.disable(function () { done(); });
    });
  });
});

// #1042: on a G3 (webOS 11.2.0) the preload manager started LG's Flutter Home
// again behind Glasshouse Home, and Home presses then opened nothing.
step('on webOS 11 LG\'s Flutter Home is kept from coming back while Glasshouse Home holds its place, and let back after', function (done) {
  start(null, { webosVersion: '11.2.0', allowExperimental: function () { return true; }, lgHomeWatchMs: 40 });
  tv.nudgeIgnored = true;
  lgRunning(false);
  function flutterHome(pid) {
    var dir = path.join(procDir, String(pid));
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'cmdline'), '/usr/bin/flutter-client\0-i\0' + LG_HOME + '\0');
  }
  flutterHome(4401);
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.deepEqual(tv.preload, [LG_HOME + ' false'], 'the preload manager told not to keep LG\'s Home');
    assert.ok(tv.events.indexOf('stop LG 4401') !== -1);
    // The preload manager starts it again.
    flutterHome(4402);
    wait(120, function () {
      assert.ok(tv.events.indexOf('stop LG 4402') !== -1, 'stopped again');
      home.disable(function (r2) {
        assert.ok(r2.ok, r2.error);
        assert.strictEqual(tv.preload[tv.preload.length - 1], LG_HOME + ' true', 'let back with the place');
        tv.events = [];
        flutterHome(4403);
        wait(120, function () {
          assert.ok(tv.events.indexOf('stop LG 4403') === -1, 'LG\'s Home left alone once it has its place');
          done();
        });
      });
    });
  });
});

// #1372: on a B4 (webOS 10.3.2) the preload manager launched Home during
// playback, and Glasshouse Home came in front of the app.
step('on webOS 10 the preload manager is told not to keep Home loaded, without stopping LG\'s Home; webOS 9 is left as it is', function (done) {
  start(null, {});
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.deepEqual(tv.preload, [], 'webOS 9 is left as it is');
    home.disable(function () {
      start(null, { webosVersion: '10.3.2', lgHomeWatchMs: 10 });
      tv.nudgeIgnored = true;
      home.enable(function (r10) {
        assert.ok(r10.ok, r10.error);
        assert.deepEqual(tv.preload, [LG_HOME + ' false'], 'webOS 10: the preload manager told not to keep it');
        tv.events = [];
        wait(80, function () {
          assert.ok(tv.preload.length >= 2, 'told again, as the preload manager forgets it when it restarts');
          assert.strictEqual(tv.events.filter(function (e) { return /^stop LG/.test(e); }).length, 0,
            'the watch does not stop LG\'s Home on webOS 10');
          home.disable(function (d) {
            assert.ok(d.ok, d.error);
            assert.strictEqual(tv.preload[tv.preload.length - 1], LG_HOME + ' true', 'let back with the place');
            done();
          });
        });
      });
    });
  });
});

// #2018: the preload manager can leave each refresh request pending in standby.
step('LG Home preload is not refreshed in standby and is reapplied on wake', function (done) {
  start(null, { webosVersion: '10.3.1', lgHomeWatchMs: 10 });
  tv.nudgeIgnored = true;
  powerState('Active');
  power(true);
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    var calls = tv.preload.length;
    powerState('Active Standby');
    power(false);
    // Three policy intervals on the fixture's fake clock.
    wait(180, function () {
      assert.strictEqual(tv.preload.length, calls, 'no periodic policy calls while the screen is off');
      powerState('Active');
      power(true);
      assert.strictEqual(tv.preload.length, calls + 1, 'reapplied once immediately on wake');
      assert.strictEqual(tv.preload[calls], LG_HOME + ' false');
      home.disable(function (d) {
        assert.ok(d.ok, d.error);
        assert.strictEqual(tv.preload[tv.preload.length - 1], LG_HOME + ' true');
        done();
      });
    });
  });
});

step('LG Home preload skips calls in standby from initial liveState and defers disable until wake', function (done) {
  var standbyLive = {
    state: {
      snapshot: function () { return { power: { screenOn: false, state: 'Active Standby' } }; },
      onChange: function (fn) { listeners.push(fn); }
    }
  };
  start(null, { webosVersion: '11.2.0', lgHomeWatchMs: 10, preloadRetryMs: 20, liveState: standbyLive });
  tv.nudgeIgnored = true;
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.deepEqual(tv.preload, [], 'initial enable in standby does not call setPreloadPolicy');
    power(true);
    assert.deepEqual(tv.preload, [LG_HOME + ' false'], 'wake applies held preload policy');
    power(false);
    home.disable(function (d) {
      assert.ok(d.ok, d.error);
      assert.deepEqual(tv.preload, [LG_HOME + ' false'], 'disable in standby defers re-enabling LG Home');
      power(true);
      assert.deepEqual(tv.preload, [LG_HOME + ' false', LG_HOME + ' true'], 'next wake restores LG Home preload');
      done();
    });
  });
});

step('LG Home preload retries once on timeout before logging, logs refusals at once, and pauses during compositor restart', function (done) {
  var errs = [];
  var origErr = console.error;
  console.error = function () {
    var line = [].slice.call(arguments).join(' ');
    if (line.indexOf('preload manager') !== -1) errs.push(line);
  };
  function restore() { console.error = origErr; }

  start(null, { webosVersion: '11.2.0', lgHomeWatchMs: 10, preloadRetryMs: 25, compositorUpMs: 80 });
  tv.nudgeIgnored = true;
  // 1. Single timeout (e.g. preload-manager not yet ACTIVE at boot), then success on retry: no error logged.
  tv.preloadReplies = [null, { returnValue: true }];
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    wait(40, function () {
      try {
        assert.deepEqual(tv.preload, [LG_HOME + ' false', LG_HOME + ' false'], 'retried once after timeout');
        assert.deepEqual(errs, [], 'transient timeout that succeeds on retry logs no error');

        // 2. While compositor restart is underway, watchLgHome skips setPreloadPolicy; settle reapplies it once.
        tv.preload = [];
        home.compositorRestarting();
        home.reopenAfterCompositor();
        wait(65, function () {
          try {
            assert.deepEqual(tv.preload, [], 'no periodic setPreloadPolicy while compositor is restarting');
          } catch (e) { restore(); throw e; }
          wait(30, function () {
            try {
              assert.deepEqual(tv.preload, [LG_HOME + ' false'], 'reapplied once compositor settles');

              // 3. Explicit refusal logs immediately without retrying.
              tv.preload = [];
              errs = [];
              tv.preloadReplies = [{ returnValue: false, errorText: 'Denied' }];
              home.disable(function (d) {
                try {
                  assert.ok(d.ok, d.error);
                } catch (e) { restore(); throw e; }
                wait(40, function () {
                  try {
                    assert.deepEqual(tv.preload, [LG_HOME + ' true'], 'explicit refusal is not retried');
                    assert.strictEqual(errs.length, 1, 'explicit refusal logs once');
                    assert.ok(errs[0].indexOf('Denied') !== -1, 'error includes errorText');

                    // 4. Two timeouts while active log once.
                    tv.preload = [];
                    errs = [];
                    tv.preloadReplies = [null, null];
                    home.enable(function (r2) {
                      try {
                        assert.ok(r2.ok, r2.error);
                      } catch (e) { restore(); throw e; }
                      wait(45, function () {
                        restore();
                        assert.deepEqual(tv.preload, [LG_HOME + ' false', LG_HOME + ' false'], 'retried once before giving up');
                        assert.strictEqual(errs.length, 1, 'persistent timeout logs once');
                        assert.ok(errs[0].indexOf('did not take LG\'s Home off') !== -1);
                        done();
                      });
                    });
                  } catch (e) { restore(); throw e; }
                });
              });
            } catch (e) { restore(); throw e; }
          });
        });
      } catch (e) { restore(); throw e; }
    });
  });
});

step('webOS 10 is offered without the setting, with LG\'s Flutter Home stopped and no start-up layout', function (done) {
  start(null, { webosVersion: '10.3.1' });
  home.status(function (st0) {
  assert.strictEqual(st0.supported.ok, true, 'tried there, on a G5');
  assert.strictEqual(st0.supported.experimental, true);
  start({ hideLgHomeAtStart: true }, { webosVersion: '10.3.1' });
  tv.nudgeIgnored = true;
  // LG's Home as a C2 (webOS 10.3.1) runs it: the Flutter runner given its id.
  lgRunning(false);
  var flutter = path.join(procDir, '3301');
  fs.mkdirSync(flutter);
  fs.writeFileSync(path.join(flutter, 'cmdline'), '/usr/bin/flutter-client\0-i\0' + LG_HOME + '\0');
  var other = path.join(procDir, '3302');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'cmdline'), '/usr/bin/flutter-client\0-i\0com.webos.app.screensaver\0');
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.deepEqual(tv.events, ['mount', 'block and release', 'stop LG 3301'],
                     'sam rereads it on a block and release, with no nudge first, then LG\'s Home is stopped, and no other Flutter app');
    assert.deepEqual(tv.samCategory, ['home'], 'sam has it as the home category\'s app, which the Home key opens');
    assert.strictEqual(fs.readFileSync(path.join(layoutDir, 'home_layoutShelfView.xml'), 'utf8'), CUSTOM_LAYOUT,
                       'no empty layout: webOS 10 does not read one');
    home.status(function (st) {
      assert.strictEqual(st.supported.ok, true);
      assert.strictEqual(st.hideLgHomeAtStartAvailable, false);
      home.setHideLgHomeAtStart({ hideLgHomeAtStart: true }, function (r2) {
        assert.strictEqual(r2.ok, false, 'not offered where it does nothing');
        assert.ok(/webOS 9 and 11/.test(r2.error), r2.error);
        home.disable(function (r3) {
          assert.ok(r3.ok, r3.error);
          done();
        });
      });
    });
  });
  });
});

step('an upgrade rereads sam\'s old manifest, including after a restart between staging and rereading', function (done) {
  var stagedBeforeStart = [false, true];
  function run() {
    if (!stagedBeforeStart.length) return done();
    var alreadyStaged = stagedBeforeStart.shift();
    start({ enabled: true }, { webosVersion: '10.3.1' });
    tv.nudgeIgnored = true;
    // As the earlier release left it: its manifest staged, mounted and read.
    fs.mkdirSync(stageDir);
    fs.writeFileSync(path.join(stageDir, 'appinfo.json'), JSON.stringify({ id: LG_HOME, type: 'web' }));
    fs.unlinkSync(appDir);
    fs.symlinkSync(stageDir, appDir);
    samScan();
    if (alreadyStaged) require('../server/lib/home-takeover').stage();
    lgRunning(false);
    home.start(function () {
      assert.deepEqual(tv.events, ['block and release']);
      assert.deepEqual(tv.samCategory, ['home']);
      assert.ok(taken());
      tv.events = [];
      home.stop();
      home.start(function () {
        assert.deepEqual(tv.events, [], 'a manifest sam already has is not read again');
        run();
      });
    });
  }
  run();
});

step('an upgrade sam refuses restores LG\'s Home and reports failure', function (done) {
  start({ enabled: true }, { webosVersion: '10.3.1' });
  tv.nudgeIgnored = true;
  fs.mkdirSync(stageDir);
  fs.writeFileSync(path.join(stageDir, 'appinfo.json'), JSON.stringify({ id: LG_HOME, type: 'web' }));
  fs.unlinkSync(appDir);
  fs.symlinkSync(stageDir, appDir);
  samScan();
  lgRunning(false);
  tv.samRefusesWeb = true;
  home.enable(function (r) {
    assert.strictEqual(r.ok, false, 'the Home key cannot work without the home category');
    assert.strictEqual(tv.samType, 'native', 'sam has LG\'s original manifest again');
    assert.strictEqual(fs.realpathSync(appDir), fs.realpathSync(lgFiles), 'LG\'s files are back');
    done();
  });
});

step('chosen, LG\'s Home starts on an empty layout while Glasshouse Home has its place', function (done) {
  start({ hideLgHomeAtStart: true });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    ['home_layoutShelfView.xml', 'home_layout.xml'].forEach(function (f) {
      assert.ok(/<firstPage>\s*<\/firstPage>/.test(fs.readFileSync(path.join(layoutDir, f), 'utf8')), f + ' is empty');
    });
    home.disable(function (r2) {
      assert.ok(r2.ok, r2.error);
      assert.strictEqual(fs.readFileSync(path.join(layoutDir, 'home_layoutShelfView.xml'), 'utf8'), CUSTOM_LAYOUT, 'the layout before is back');
      assert.ok(!fs.existsSync(path.join(layoutDir, 'home_layout.xml')), 'a file there was not before is gone');
      assert.ok(!fs.existsSync(path.join(checkpointDir, LG_HOME)), 'so LG\'s Home starts fresh on it');
      done();
    });
  });
});

step('the choice applies at once while Glasshouse Home has the place, and at the next take otherwise', function (done) {
  start(null);
  home.setHideLgHomeAtStart({ hideLgHomeAtStart: true }, function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(fs.readFileSync(path.join(layoutDir, 'home_layoutShelfView.xml'), 'utf8'), CUSTOM_LAYOUT, 'switched off, nothing is written yet');
    home.enable(function (r2) {
      assert.ok(r2.ok, r2.error);
      assert.ok(/<firstPage>\s*<\/firstPage>/.test(fs.readFileSync(path.join(layoutDir, 'home_layout.xml'), 'utf8')));
      home.setHideLgHomeAtStart({ hideLgHomeAtStart: false }, function (r3) {
        assert.ok(r3.ok, r3.error);
        assert.strictEqual(fs.readFileSync(path.join(layoutDir, 'home_layoutShelfView.xml'), 'utf8'), CUSTOM_LAYOUT);
        assert.ok(!fs.existsSync(path.join(layoutDir, 'home_layout.xml')));
        assert.ok(taken(), 'Glasshouse Home keeps its place');
        home.status(function (st) {
          assert.strictEqual(st.hideLgHomeAtStart, false);
          home.setHideLgHomeAtStart({}, function (bad) {
            assert.strictEqual(bad.ok, false);
            done();
          });
        });
      });
    });
  });
});

/*
 * webOS 11: sam reads LG's system-app folder when it starts and takes an app
 * there over a built-in one, so a copy of Glasshouse Home's app there is the
 * Home from the start (a G4, webOS 11.2). With it in place, sam calls Home no
 * system app and refuses a block and release.
 */
step('webOS 11: hidden while the TV starts, Glasshouse Home is what sam starts as Home', function (done) {
  var sysApps = path.join(dir, 'system-apps');
  var copyDir = path.join(sysApps, LG_HOME);
  function copyInfo() { return JSON.parse(fs.readFileSync(path.join(copyDir, 'appinfo.json'), 'utf8')); }
  // sam as it starts: an app in the system-app folder over LG's Home (2.0.0),
  // where its version is not below it.
  function samStarts() {
    var info = fs.existsSync(path.join(copyDir, 'appinfo.json')) ? copyInfo() : null;
    var major = info ? parseInt(String(info.version), 10) : -1;
    if (major >= 2) {
      tv.samType = info.type;
      tv.samCategory = info.appCategory;
      tv.samFolder = copyDir;
      tv.samRefuses = true;
    } else {
      tv.samType = 'native';
      tv.samCategory = null;
      tv.samFolder = null;
      tv.samRefuses = false;
    }
  }
  // The TV restarts: nothing mounted, and sam starts with what the folder holds.
  function restart(cb) {
    home.stop();
    fs.unlinkSync(appDir);
    fs.symlinkSync(lgFiles, appDir);
    samStarts();
    lgRunning(false);
    tv.events = [];
    home.init(lastInit);
    home.start(cb);
  }
  start(null, { webosVersion: '11.2.0', lgSysAppDir: copyDir, groupFile: path.join(dir, 'no-group') });
  fs.mkdirSync(sysApps);
  tv.nudgeIgnored = true;
  home.status(function (st0) {
    assert.strictEqual(st0.hideLgHomeAtStartAvailable, true, 'offered on webOS 11');
    home.setHideLgHomeAtStart({ hideLgHomeAtStart: true }, function (r0) {
      assert.ok(r0.ok, r0.error);
      assert.ok(!fs.existsSync(copyDir), 'nothing is put there while Glasshouse Home is off');
      home.enable(function (r) {
        assert.ok(r.ok, r.error);
        assert.ok(taken(), 'mounted and reread, as without the choice');
        var info = copyInfo();
        assert.strictEqual(info.id, LG_HOME);
        assert.strictEqual(info.type, 'web');
        assert.strictEqual(info.version, '99.0.0', 'above LG\'s, which sam would otherwise keep');
        assert.deepEqual(info.appCategory, ['home']);
        assert.ok(fs.existsSync(path.join(copyDir, 'index.html')), 'with its page');
        assert.ok(fs.existsSync(path.join(copyDir, 'assets')), 'and its icons');
        restart(function () {
          assert.strictEqual(tv.samFolder, copyDir, 'sam started with the copy');
          assert.deepEqual(tv.events, [], 'nothing mounted or reread: sam would refuse it');
          home.status(function (st1) {
            assert.strictEqual(st1.active, true, 'in LG\'s Home\'s place, run by sam, with nothing mounted');
            assert.strictEqual(st1.lgHomeAfterRestart, false);
            // Taken off: sam still opens the copy's files until it next starts.
            home.setHideLgHomeAtStart({ hideLgHomeAtStart: false }, function (r2) {
              assert.ok(r2.ok, r2.error);
              assert.ok(fs.existsSync(path.join(copyDir, 'index.html')), 'the files sam runs stay');
              assert.strictEqual(copyInfo().version, '0.0.1', 'below LG\'s, so sam starts LG\'s Home next time');
              home.setHideLgHomeAtStart({ hideLgHomeAtStart: true }, function (r3) {
                assert.ok(r3.ok, r3.error);
                assert.strictEqual(copyInfo().version, '99.0.0', 'chosen again, in use again at once');
                home.disable(function (r4) {
                  assert.ok(r4.ok, r4.error);
                  assert.strictEqual(copyInfo().version, '0.0.1', 'switching Glasshouse Home off retires it too');
                  home.status(function (st4) {
                    assert.strictEqual(st4.active, false, 'off, though sam runs the copy until it next starts');
                    assert.strictEqual(st4.lgHomeAfterRestart, true, 'and LG\'s Home is back after a restart');
                    restart(function () {
                      assert.strictEqual(tv.samType, 'native', 'LG\'s Home is back');
                      assert.ok(!fs.existsSync(copyDir), 'and the copy left over is gone');
                      home.status(function (st5) {
                        assert.strictEqual(st5.lgHomeAfterRestart, false, 'restarted: nothing waits for one');
                        done();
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

step('webOS 11: hiding LG\'s Home at start is not offered where the TV refuses it (#2310)', function (done) {
  var opts = { lgSysAppDir: path.join(dir, 'system-apps', LG_HOME), groupFile: path.join(dir, 'no-group') };
  var refusedFile = path.join(dir, 'home-start-copy-refused');
  function offered(file, version, refusedOn, cb) {
    opts.webosVersion = version;
    start(file, opts);
    if (refusedOn) fs.writeFileSync(refusedFile, refusedOn + '\n');
    home.status(function (st) { cb(st.hideLgHomeAtStartAvailable); });
  }
  offered({}, '11.0.0', null, function (first) {
    assert.strictEqual(first, false, 'not on 11.0.0');
    home.setHideLgHomeAtStart({ hideLgHomeAtStart: true }, function (r) {
      assert.strictEqual(r.ok, false, 'nor switched on by a page still open');
      offered({}, '11.2.0', null, function (later) {
        assert.strictEqual(later, true, 'on a later version');
        offered({}, '11.2.0', '11.2.0', function (refused) {
          assert.strictEqual(refused, false, 'not on a version this TV refused it on');
          offered({}, '11.2.0', '11.0.0', function (updated) {
            assert.strictEqual(updated, true, 'again after a TV update');
            offered({ hideLgHomeAtStart: true }, '11.0.0', '11.0.0', function (on) {
              assert.strictEqual(on, true, 'kept where it is on, to be switched off');
              home.setHideLgHomeAtStart({ hideLgHomeAtStart: false }, function (off) {
                assert.ok(off.ok, off.error);
                home.status(function (st) {
                  assert.strictEqual(st.hideLgHomeAtStartAvailable, false, 'and gone once it is off');
                  done();
                });
              });
            });
          });
        });
      });
    });
  });
});

/*
 * #2242: on a C6 (webOS 11.0.0) sam ran the copy but refused every launch of
 * Home with handle_drm_status, so the Home key did nothing. Glasshouse reads
 * that from the log at its start, retires the copy for good on that webOS
 * version and mounts over LG's Home instead.
 */
step('webOS 11: a TV that refuses to open the start copy goes back to the mount (#2242)', function (done) {
  var sysApps = path.join(dir, 'system-apps');
  var copyDir = path.join(sysApps, LG_HOME);
  var log = path.join(dir, 'messages');
  function copyInfo() { return JSON.parse(fs.readFileSync(path.join(copyDir, 'appinfo.json'), 'utf8')); }
  function samStarts() {
    var info = fs.existsSync(path.join(copyDir, 'appinfo.json')) ? copyInfo() : null;
    var runs = info && parseInt(String(info.version), 10) >= 2;
    tv.samType = runs ? info.type : 'native';
    tv.samCategory = runs ? info.appCategory : null;
    tv.samFolder = runs ? copyDir : null;
    tv.samRefuses = !!runs;
  }
  function restart(logText, cb) {
    home.stop();
    fs.unlinkSync(appDir);
    fs.symlinkSync(lgFiles, appDir);
    samStarts();
    lgRunning(false);
    tv.events = [];
    fs.writeFileSync(log, logText);
    home.init(lastInit);
    home.start(cb);
  }
  var REFUSED = '2026-12-18T21:00:14.1Z [14.1] user.info sam [] SAM APP_LAUNCH_ERR {"app_id":"com.webos.app.home","reason":"return_false","where":"handle_drm_status"} err: Failed to identify a proper DRM file\n';
  fs.writeFileSync(log, '');
  start({ hideLgHomeAtStart: true }, { webosVersion: '11.0.0', lgSysAppDir: copyDir, groupFile: path.join(dir, 'no-group'), systemLog: log });
  fs.mkdirSync(sysApps);
  tv.nudgeIgnored = true;
  home.setHideLgHomeAtStart({ hideLgHomeAtStart: true }, function (r0) {
    assert.ok(r0.ok, r0.error);
    home.enable(function (r) {
      assert.ok(r.ok, r.error);
      assert.strictEqual(copyInfo().version, '99.0.0');
      // A start where sam opened the copy fine: nothing changes.
      restart('SAM APP_LAUNCH {"app_id":"com.webos.app.home","status":"launched"}\n', function () {
        assert.strictEqual(tv.samFolder, copyDir, 'sam started with the copy');
        assert.strictEqual(copyInfo().version, '99.0.0', 'kept where sam opens it');
        // A start where sam refused it.
        restart(REFUSED, function () {
          assert.strictEqual(copyInfo().version, '0.0.1', 'retired, so sam starts LG\'s Home next time');
          assert.strictEqual(fs.readFileSync(path.join(dir, 'home-start-copy-refused'), 'utf8').trim(), '11.0.0');
          home.status(function (st) {
            assert.strictEqual(st.startCopyRefused, true, 'the dashboard says so');
            assert.strictEqual(st.hideLgHomeAtStart, true, 'the choice is kept');
            restart('', function () {
              assert.strictEqual(tv.samType, 'web', 'mounted over LG\'s Home and reread, as before webOS 11');
              assert.ok(taken(), 'mounted');
              assert.ok(!fs.existsSync(copyDir) || copyInfo().version !== '99.0.0', 'and no copy put back on this webOS version');
              home.status(function (st2) {
                assert.strictEqual(st2.active, true, 'Glasshouse Home in LG\'s Home\'s place');
                fs.unlinkSync(log);
                done();
              });
            });
          });
        });
      });
    });
  });
});

/*
 * #2242, as the C6 had it: Home was never opened as the TV started, only at
 * a press, after Glasshouse's start, and the log rotated within a minute.
 */
step('webOS 11: a refusal at a press of Home, later in the start, falls back in that start (#2242)', function (done) {
  var sysApps = path.join(dir, 'system-apps');
  var copyDir = path.join(sysApps, LG_HOME);
  var log = path.join(dir, 'messages');
  function copyInfo() { return JSON.parse(fs.readFileSync(path.join(copyDir, 'appinfo.json'), 'utf8')); }
  var REFUSED = '2026-12-19T07:47:01.1Z [61.1] user.info sam [] SAM APP_LAUNCH_ERR {"app_id":"com.webos.app.home","reason":"return_false","where":"handle_drm_status"} err: Failed to identify a proper DRM file\n';
  fs.writeFileSync(log, '');
  start({ hideLgHomeAtStart: true }, { webosVersion: '11.0.0', lgSysAppDir: copyDir, groupFile: path.join(dir, 'no-group'), systemLog: log, refusalPollMs: 1000 });
  fs.mkdirSync(sysApps);
  tv.nudgeIgnored = true;
  home.setHideLgHomeAtStart({ hideLgHomeAtStart: true }, function (r0) {
    assert.ok(r0.ok, r0.error);
    home.enable(function (r) {
      assert.ok(r.ok, r.error);
      // The TV restarts on Live TV: sam runs the copy, and nothing has opened Home.
      home.stop();
      fs.unlinkSync(appDir);
      fs.symlinkSync(lgFiles, appDir);
      tv.samType = 'web';
      tv.samCategory = copyInfo().appCategory;
      tv.samFolder = copyDir;
      tv.samRefuses = false;
      lgRunning(false);
      tv.events = [];
      fs.writeFileSync(log, 'SAM APP_LAUNCH {"app_id":"com.webos.app.livetv"}\n');
      home.init(lastInit);
      home.start(function () {
        assert.strictEqual(copyInfo().version, '99.0.0', 'nothing refused yet');
        // A line split across two reads, then the log rotated before the rest.
        fs.appendFileSync(log, REFUSED.slice(0, 40));
        wait(1500, function () {
          fs.renameSync(log, log + '.0');
          fs.appendFileSync(log + '.0', REFUSED.slice(40));
          fs.writeFileSync(log, 'after the rotation\n');
          tv.launched = [];
          wait(1500, function () {
            assert.strictEqual(copyInfo().version, '0.0.1', 'retired once the press was refused');
            assert.strictEqual(fs.readFileSync(path.join(dir, 'home-start-copy-refused'), 'utf8').trim(), '11.0.0');
            wait(3000, function () {
              assert.ok(taken(), 'mounted over LG\'s Home in the same start');
              assert.ok(tv.launched.indexOf(LG_HOME) !== -1, 'and Home opened, as was asked for');
              home.status(function (st) {
                assert.strictEqual(st.startCopyRefused, true);
                assert.strictEqual(st.active, true);
                fs.unlinkSync(log);
                fs.unlinkSync(log + '.0');
                done();
              });
            });
          });
        });
      });
    });
  });
});

/*
 * #2242, v0.182.91 on the C6: sam refused the reread while it ran the copy
 * ("this app is not system app"), so it kept the copy's manifest and every
 * launch of Home was refused until the TV restarted.
 */
step('webOS 11: where sam keeps the refused copy for the rest of the start, Home is not launched and a restart is asked for (#2242)', function (done) {
  var sysApps = path.join(dir, 'system-apps');
  var copyDir = path.join(sysApps, LG_HOME);
  var log = path.join(dir, 'messages');
  function copyInfo() { return JSON.parse(fs.readFileSync(path.join(copyDir, 'appinfo.json'), 'utf8')); }
  var REFUSED = '2026-12-19T17:11:53.9Z [61.1] user.info sam [] SAM APP_LAUNCH_ERR {"app_id":"com.webos.app.home","reason":"return_false","where":"handle_drm_status"} err: Failed to identify a proper DRM file\n';
  fs.writeFileSync(log, '');
  start({ hideLgHomeAtStart: true }, { webosVersion: '11.0.0', lgSysAppDir: copyDir, groupFile: path.join(dir, 'no-group'), systemLog: log, refusalPollMs: 1000 });
  fs.mkdirSync(sysApps);
  tv.nudgeIgnored = true;
  home.setHideLgHomeAtStart({ hideLgHomeAtStart: true }, function (r0) {
    assert.ok(r0.ok, r0.error);
    home.enable(function (r) {
      assert.ok(r.ok, r.error);
      home.stop();
      fs.unlinkSync(appDir);
      fs.symlinkSync(lgFiles, appDir);
      tv.samType = 'web';
      tv.samCategory = copyInfo().appCategory;
      tv.samFolder = copyDir;
      tv.samRefuses = false;
      lgRunning(false);
      fs.writeFileSync(log, 'SAM APP_LAUNCH {"app_id":"com.webos.app.livetv"}\n');
      home.init(lastInit);
      home.start(function () {
        // sam will not reread while it runs the copy, whose type is web too,
        // so the takeover's check is met and it reports Home in its place.
        tv.samRefuses = true;
        tv.launched = [];
        fs.appendFileSync(log, REFUSED);
        wait(5000, function () {
          assert.strictEqual(copyInfo().version, '0.0.1', 'retired once the press was refused');
          assert.strictEqual(tv.samFolder, copyDir, 'sam still runs the copy');
          assert.strictEqual(tv.launched.indexOf(LG_HOME), -1, 'no launch that sam would refuse again');
          home.status(function (st) {
            assert.strictEqual(st.startCopyRefused, true);
            assert.strictEqual(st.startCopyRestartNeeded, true, 'the dashboard asks for one restart');
            tv.samRefuses = false;
            fs.unlinkSync(log);
            done();
          });
        });
      });
    });
  });
});

step('webOS 11: the input the TV starts on opens Home where sam runs the start copy, with nothing mounted', function (done) {
  var sysApps = path.join(dir, 'system-apps');
  var copyDir = path.join(sysApps, LG_HOME);
  var refusedFile = path.join(dir, 'home-start-copy-refused');
  var inputApp = function (action, cb) { cb({ ok: true, supported: true, installed: true }); };
  start({ hideLgHomeAtStart: true }, { webosVersion: '11.2.0', homeInputApp: inputApp, lgSysAppDir: copyDir, groupFile: path.join(dir, 'no-group') });
  if (!fs.existsSync(sysApps)) fs.mkdirSync(sysApps);
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    home.setStartOnHome({ startOnHome: true }, function (s) {
      assert.ok(s.ok, s.error);
      // The TV restarts, and sam starts with the copy.
      home.stop();
      fs.unlinkSync(appDir);
      fs.symlinkSync(lgFiles, appDir);
      tv.samType = 'web';
      tv.samCategory = JSON.parse(fs.readFileSync(path.join(copyDir, 'appinfo.json'), 'utf8')).appCategory;
      tv.samFolder = copyDir;
      lgRunning(false);
      home.init(lastInit);
      home.start(function () {
        assert.ok(!taken(), 'nothing mounted');
        tv.launched = [];
        home.openFromInput(function (o) {
          assert.deepEqual(o, { ok: true, opened: true });
          assert.deepEqual(tv.launched, [LG_HOME]);
          // LG's Home in its own place: the page goes on waiting.
          tv.samFolder = null;
          tv.launched = [];
          home.openFromInput(function (lg) {
            assert.deepEqual(lg, { ok: true, wait: true });
            // Nor a copy this TV refuses to open (#2242).
            tv.samFolder = copyDir;
            fs.writeFileSync(refusedFile, '11.2.0\n');
            home.openFromInput(function (refused) {
              assert.deepEqual(refused, { ok: true, wait: true });
              assert.deepEqual(tv.launched, []);
              fs.unlinkSync(refusedFile);
              done();
            });
          });
        });
      });
    });
  });
});

step('webOS 11: tvwebctl --release retires the start copy even when nothing is mounted', function (done) {
  var copyDir = path.join(dir, 'system-apps', LG_HOME);
  start({ hideLgHomeAtStart: true }, { webosVersion: '11.2.0', lgSysAppDir: copyDir, groupFile: path.join(dir, 'no-group') });
  fs.mkdirSync(path.join(dir, 'system-apps'));
  var takeover = require('../server/lib/home-takeover');
  takeover.stage();
  var placed = takeover.placeStartCopy();
  assert.ok(placed.ok && placed.placed, 'start copy placed');
  assert.strictEqual(takeover.mounted(), false, 'nothing bind-mounted');
  // Case 1: sam is currently running the start copy -> retired to 0.0.1 for next boot.
  tv.samType = 'web';
  tv.samFolder = copyDir;
  takeover.releaseIfActive(function (r1) {
    assert.ok(r1.ok, r1.error);
    assert.strictEqual(r1.afterRestart, true);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(copyDir, 'appinfo.json'), 'utf8')).version, '0.0.1');
    // Case 2: sam is not running the copy -> removed outright.
    tv.samType = 'native';
    tv.samFolder = appDir;
    takeover.placeStartCopy();
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(copyDir, 'appinfo.json'), 'utf8')).version, '99.0.0');
    takeover.releaseIfActive(function (r2) {
      assert.ok(r2.ok, r2.error);
      assert.strictEqual(fs.existsSync(copyDir), false, 'copy folder removed when sam is not running it');
      done();
    });
  });
});

step('webOS 11: an update of LG\'s Home in the system-app folder is left alone', function (done) {
  var copyDir = path.join(dir, 'system-apps', LG_HOME);
  start({ hideLgHomeAtStart: true }, { webosVersion: '11.2.0', lgSysAppDir: copyDir, groupFile: path.join(dir, 'no-group') });
  fs.mkdirSync(path.join(dir, 'system-apps'));
  fs.mkdirSync(copyDir);
  var lgUpdate = JSON.stringify({ id: LG_HOME, type: 'native', version: '2.1.0' });
  fs.writeFileSync(path.join(copyDir, 'appinfo.json'), lgUpdate);
  tv.nudgeIgnored = true;
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(fs.readFileSync(path.join(copyDir, 'appinfo.json'), 'utf8'), lgUpdate);
    home.disable(function (r2) {
      assert.ok(r2.ok, r2.error);
      assert.strictEqual(fs.readFileSync(path.join(copyDir, 'appinfo.json'), 'utf8'), lgUpdate, 'and kept when switching off');
      done();
    });
  });
});

step('a TV an earlier build left on the empty layout keeps it, chosen; any other starts without', function (done) {
  start({ enabled: true });
  fs.writeFileSync(path.join(layoutDir, 'home_layout.xml'), '<home><!-- glasshouse-home-starting --></home>');
  home.start(function () {
    home.status(function (st) {
      assert.strictEqual(st.hideLgHomeAtStart, true);
      assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).hideLgHomeAtStart, true);
      start({ enabled: true });
      home.start(function () {
        home.status(function (st2) {
          assert.strictEqual(st2.hideLgHomeAtStart, false);
          assert.strictEqual(fs.readFileSync(path.join(layoutDir, 'home_layoutShelfView.xml'), 'utf8'), CUSTOM_LAYOUT);
          done();
        });
      });
    });
  });
});

step('LG\'s notifications and search are on the Apps row where the TV has them', function (done) {
  start(null);
  tv.sidebarApps = true;
  home.catalogue(function (c) {
    assert.deepEqual(c.order.app.slice(-3), ['com.webos.app.notificationcenter', 'com.webos.app.voice', 'lg-home']);
    var notif = c.apps.filter(function (a) { return a.id === 'com.webos.app.notificationcenter'; })[0];
    var search = c.apps.filter(function (a) { return a.id === 'com.webos.app.voice'; })[0];
    assert.strictEqual(notif.title, 'Notifications');
    assert.ok(notif.icon, 'its own icon');
    assert.strictEqual(search.icon, null, 'Search\'s icon is not a search, so it shows a letter');
    // Both open over Home, which the view does not fade out for.
    assert.strictEqual(notif.overlay, true);
    assert.strictEqual(search.overlay, true);
    assert.ok(c.apps.filter(function (a) { return !a.overlay; }).length > 1, 'other apps are not overlays');
    home.iconPath('com.webos.app.notificationcenter', function (p) {
      assert.strictEqual(p, '/usr/palm/applications/com.webos.app.notificationcenter/icon_notification.png');
      home.open({ kind: 'app', id: 'com.webos.app.voice' }, function (r) {
        assert.ok(r.ok, r.error);
        assert.deepEqual(tv.launched, ['com.webos.app.voice']);
        done();
      });
    });
  });
});

step('an app with an update waiting is launched for the TV to ask about it, and the view answered at once (#1927)', function (done) {
  var held = [];
  start(null, { lunaHeld: function (uri, payload, waitMs, cb) { held.push({ uri: uri, payload: payload, waitMs: waitMs, cb: cb }); } });
  tv.updates = [{ nsu: 'N', status: 'F', prohibit: 'N', id: 'netflix', type: 'A' }];
  home.open({ kind: 'app', id: 'youtube.leanback.v4' }, function (yt) {
    assert.ok(yt.ok, yt.error);
    assert.deepEqual(tv.launched, ['youtube.leanback.v4'], 'an app with no update opens as before');
    assert.strictEqual(held.length, 0);
    home.open({ kind: 'app', id: 'netflix' }, function (r) {
      assert.strictEqual(r.ok, false);
      assert.strictEqual(r.asking, true, 'the view is told the TV asks, not that it failed');
      assert.strictEqual(held.length, 1);
      assert.strictEqual(held[0].uri, 'com.webos.applicationManager/launch');
      assert.deepEqual(held[0].payload, { id: 'netflix', checkUpdateOnLaunch: true });
      assert.ok(held[0].waitMs >= 60000, 'waits as long as someone may take to answer');
      held[0].cb({ returnValue: false, errorCode: -313, errorText: 'canceled to launch' });
      assert.deepEqual(tv.launched, ['youtube.leanback.v4'], 'declined: nothing more is launched');
      home.open({ kind: 'app', id: 'netflix' }, function () {
        held[1].cb({ returnValue: false, errorCode: -1, errorText: 'Could not validate json message against schema' });
        setTimeout(function () {
          assert.deepEqual(tv.launched, ['youtube.leanback.v4', 'netflix'], 'a TV that does not know the flag opens it as before');
          done();
        }, 20);
      });
    });
  });
});

step('AirPlay is on the Apps row where the TV has its app, and opens as LG\'s Home Hub opens it (#1435)', function (done) {
  start(null);
  tv.airplay = true;
  tv.airplayBookmark = true;
  home.catalogue(function (c) {
    var airplay = c.apps.filter(function (a) { return a.id === 'airplay'; });
    assert.strictEqual(airplay.length, 1, 'once, though webOS 4 also lists a bookmark of it');
    assert.strictEqual(airplay[0].title, 'AirPlay');
    assert.ok(!airplay[0].overlay, 'it opens in Home\'s place');
    assert.ok(c.order.app.indexOf('airplay') !== -1, 'on the row, shown unless hidden on the Home tab');
    home.iconPath('airplay', function (p) {
      assert.strictEqual(p, '/usr/palm/applications/airplay/AirPlay_Icon-115x115.png', 'the larger of its icons');
      home.open({ kind: 'app', id: 'airplay' }, function (r) {
        assert.ok(r.ok, r.error);
        assert.deepEqual(tv.order.slice(-1), ['airplay page']);
        assert.deepEqual(tv.launched, [], 'not launched as an app where the page opens');
        // Where the TV refuses the page, the app is launched.
        tv.airplayPageRefused = true;
        home.open({ kind: 'app', id: 'airplay' }, function (r2) {
          assert.ok(r2.ok, r2.error);
          assert.deepEqual(tv.launched, ['airplay']);
          // Without the app, no tile.
          start(null);
          home.catalogue(function (c2) {
            assert.strictEqual(c2.apps.filter(function (a) { return a.id === 'airplay'; }).length, 0);
            done();
          });
        });
      });
    });
  });
});

step('where sam does not take the app, LG\'s files go back under it and nothing is switched on', function (done) {
  start(null);
  tv.samRefuses = true;
  home.enable(function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(home.enabled(), false);
    assert.strictEqual(fs.realpathSync(appDir), fs.realpathSync(lgFiles));
    assert.strictEqual(tv.events.indexOf('stop LG ' + LG_PID), -1, 'LG\'s Home is left running');
    done();
  });
});

step('switching on works on any port, with the staged page opening the view there', function (done) {
  start(null, { port: 8090 });
  home.enable(function (r) {
    assert.strictEqual(r.ok, true, r.error);
    var page = fs.readFileSync(path.join(stageDir, 'index.html'), 'utf8');
    assert.ok(/var PORT = 8090;\s*\/\/ tvweb:port/.test(page), 'the staged page carries the port');
    assert.ok(!/localhost:8080/.test(page));
    done();
  });
});

step('the default port stages the page at 8080', function (done) {
  start(null);
  home.enable(function (r) {
    assert.strictEqual(r.ok, true, r.error);
    var page = fs.readFileSync(path.join(stageDir, 'index.html'), 'utf8');
    assert.ok(/var PORT = 8080;\s*\/\/ tvweb:port/.test(page));
    done();
  });
});

step('webOS 2 runs it standalone with the Home press read from the remote, as webOS 3', function (done) {
  start(null, { webosVersion: '2.2.3' });
  home.status(function (st) {
    assert.strictEqual(st.supported.ok, true);
    assert.strictEqual(st.supported.untried, undefined);
    assert.strictEqual(st.supported.standalone, true);
    assert.strictEqual(st.supported.previewOptions, false);
    done();
  });
});

step('switching on is refused where it cannot run, changing nothing', function (done) {
  homeLimit(3);
  start(null, { webosVersion: '2.2.3' });
  home.enable(function (r2) {
    noHomeLimit();
    assert.strictEqual(r2.ok, false);
    assert.ok(/webOS 3 or later/.test(r2.error), r2.error);
    assert.deepEqual(tv.events, []);
    done();
  });
});

step('the LG Home tile gives LG\'s Home its place until something else is in front', function (done) {
  start({ enabled: true, hideLgHomeAtStart: true });
  home.start(function () {
    assert.ok(taken(), 'taken at start');
    foreground(LG_HOME);
    home.open({ kind: 'lg' }, function (r) {
      assert.ok(r.ok, r.error);
      assert.strictEqual(tv.samType, 'native');
      assert.deepEqual(tv.launched, [LG_HOME]);
      assert.strictEqual(tv.starting, '', 'the startup filter gives Home back even before the first remote Home press');
      assert.strictEqual(fs.readFileSync(path.join(layoutDir, 'home_layoutShelfView.xml'), 'utf8'), CUSTOM_LAYOUT, 'LG\'s Home opens on its own layout');
      lgRunning(true);
      foreground(LG_HOME);
      assert.strictEqual(tv.samType, 'native', 'LG\'s Home in front keeps its place');
      foreground('netflix');
      wait(50, function () {
        assert.ok(taken(), 'taken again once Netflix is in front');
        assert.ok(tv.starting, 'the startup notice is armed again for the next boot');
        assert.notStrictEqual(fs.readFileSync(path.join(layoutDir, 'home_layoutShelfView.xml'), 'utf8'), CUSTOM_LAYOUT, 'and the empty layout back');
        assert.ok(tv.events.indexOf('stop LG ' + LG_PID) !== -1);
        done();
      });
    });
  });
});

step('where the Home key was LG\'s full-screen Home, the LG Home tile opens that and releases nothing', function (done) {
  start(null, { webosVersion: '5.6.2', allowExperimental: function () { return true; } });
  tv.rescanAbsent = true;
  tv.settings.defaultApps = { home: 'com.webos.app.fullhome' };
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    wait(20, function () {
      foreground(OLD_APP);
      tv.events = [];
      tv.launched = [];
      home.open({ kind: 'lg' }, function (r2) {
        assert.ok(r2.ok, r2.error);
        assert.deepEqual(tv.launched, ['com.webos.app.fullhome']);
        assert.deepEqual(tv.events, [], 'no umount and no sam restart');
        assert.strictEqual(tv.homeKey, '', 'cleared Home key while LG home is open');
        foreground('com.webos.app.hdmi1');
        assert.strictEqual(tv.homeKey, OLD_APP, 're-arms Home key once an input is back');
        home.disable(function () { done(); });
      });
    });
  });
});

step('held, Home opens LG\'s Home; a short press there brings Glasshouse Home back', function (done) {
  start({ enabled: true });
  home.start(function () {
    foreground(LG_HOME);
    home.homeKey(true);
    wait(1300, function () {
      home.homeKey(false);
      wait(50, function () {
        assert.strictEqual(tv.samType, 'native', 'held: LG\'s Home has its place');
        lgRunning(true);
        home.homeKey(true);
        home.homeKey(false);
        wait(50, function () {
          assert.ok(taken(), 'a short press takes it again');
          home.disable(function () { done(); });
        });
      });
    });
  });
});

// A C2 (webOS 9.2.2) did nothing for Home with the view in front, so its folder or player stayed open (#1254).
step('a short Home press with the view in front opens it again, which reaches its page as a relaunch', function (done) {
  start({ enabled: true });
  home.start(function () {
    foreground(LG_HOME);
    home.beat();
    tv.launched = [];
    home.homeKey(true);
    home.homeKey(false);
    wait(50, function () {
      assert.deepEqual(tv.launched, [LG_HOME], 'opened again');
      foreground('com.webos.app.hdmi2');
      tv.launched = [];
      home.homeKey(true);
      home.homeKey(false);
      wait(50, function () {
        assert.deepEqual(tv.launched, [], 'from another app the TV opens it itself');
        home.disable(function () { done(); });
      });
    });
  });
});

// The Home key opens Glasshouse Bar over an app or an input (#1699).
step('with Home set to open Glasshouse Bar, a press over an input is not taken for a view that did not open, and a held one closes the Bar first', function (done) {
  var dismissed = 0, told = 0, tvTold = 0;
  start({ enabled: true }, { systemctl: '/bin/systemctl', slowOpenMs: 7000,
    onHomeOpensBar: function () { told++; },
    onTvUp: function () { tvTold++; },
    dismissBar: function (cb) { dismissed++; assert.strictEqual(tv.samType, 'web', 'before LG\'s Home opens'); cb(); } });
  home.start(function () {
    assert.strictEqual(home.layout().homeOpensBar, false, 'off unless chosen');
    assert.strictEqual(home.opensBar(), false);
    assert.strictEqual(home.barHome(), '');
    foreground('com.webos.app.hdmi1');
    home.setLayout({ homeOpensBar: true }, function (r) {
      assert.ok(r.ok, r.error);
      assert.strictEqual(r.layout.homeOpensBar, true);
      assert.strictEqual(told, 1, 'the key filter is told');
      assert.strictEqual(home.opensBar(), true);
      assert.strictEqual(home.barHome(), LG_HOME, 'over an input');
      tv.launched = [];
      home.homeKey(true);
      home.homeKey(false);
      wait(7200, function () {
        assert.ok(taken(), 'Glasshouse Home keeps the place');
        assert.deepEqual(tv.launched, [], 'and is not opened over the Bar');
        foreground(LG_HOME);
        home.beat();
        assert.strictEqual(home.barHome(), '', 'with Home in front, Home is Home');
        home.beat({ iptv: true });
        assert.strictEqual(tvTold, 1, 'the key filter is told of the guide');
        assert.ok(home.showsTv());
        assert.strictEqual(home.barHome(), LG_HOME, 'the guide is not Home\'s rows');
        home.homeKey(true);
        home.homeKey(false);
        assert.deepEqual(tv.launched, [], 'and Home is not opened over the Bar there');
        home.beat({ iptv: false });
        assert.strictEqual(tvTold, 2);
        assert.strictEqual(home.barHome(), '');
        home.homeKey(true);
        home.homeKey(false);
        assert.deepEqual(tv.launched, [LG_HOME], 'a press there opens it again, as without the Bar');
        home.beat();
        foreground('com.webos.app.hdmi1');
        home.homeKey(true);
        wait(1300, function () {
          home.homeKey(false);
          assert.strictEqual(dismissed, 1);
          wait(50, function () {
            assert.strictEqual(tv.samType, 'native', 'held: LG\'s Home');
            home.disable(function () {
              assert.strictEqual(home.opensBar(), false, 'only with Glasshouse Home on');
              done();
            });
          });
        });
      });
    });
  });
});

// A G4 (webOS 11.2.0) with WebAppMgr stopped under the view: sam kept naming the view in
// front, launched it on every press, and nothing drew it, nor LG's Home.
step('a short Home press that brings no heartbeat starts WebAppMgr and opens the view again', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl' });
  wamRunning(false);
  home.start(function () {
    foreground(LG_HOME);
    home.beat();
    tv.launched = [];
    home.homeKey(true);
    home.homeKey(false);
    wait(5100, function () {
      assert.ok(tv.events.indexOf('systemctl start webapp-mgr.service') !== -1, 'WebAppMgr started');
      // Once for the press with the view in front, once more after WebAppMgr is started.
      assert.deepEqual(tv.launched, [LG_HOME, LG_HOME], 'and the view opened again');
      home.beat();
      wait(5100, function () {
        assert.ok(taken(), 'beating again, Glasshouse Home keeps LG\'s Home\'s place');
        assert.strictEqual(tv.events.filter(function (e) { return e === 'systemctl start webapp-mgr.service'; }).length, 1);
        home.disable(function () { done(); });
      });
    });
  });
});

step('a view that stops beating with WebAppMgr stopped gets WebAppMgr started, not LG\'s Home', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl' });
  wamRunning(false);
  home.start(function () {
    foreground(LG_HOME);
    home.beat();
    tv.launched = [];
    wait(10100, function () {
      assert.ok(tv.events.indexOf('systemctl start webapp-mgr.service') !== -1, 'WebAppMgr started');
      assert.deepEqual(tv.launched, [LG_HOME], 'and the view opened again');
      assert.ok(taken(), 'Glasshouse Home keeps the place');
      home.disable(function () { done(); });
    });
  });
});

// A C1 (webOS 6.4.0) brought an app back from Recent apps with sam still naming the view in front.
step('a view that stops beating behind another app\'s window is left alone; in front it is recovered', function (done) {
  start({ enabled: true });
  home.start(function () {
    foreground(LG_HOME);
    tv.windows = [{ appId: 'netflix', windowType: '_WEBOS_WINDOW_TYPE_CARD' }];
    home.beat();
    tv.launched = [];
    wait(10100, function () {
      assert.deepEqual(tv.launched, [], 'nothing opened over the app');
      assert.ok(taken(), 'Glasshouse Home keeps the place');
      tv.windows = [{ appId: LG_HOME, windowType: '_WEBOS_WINDOW_TYPE_CARD' }];
      home.beat();
      wait(10100, function () {
        assert.strictEqual(tv.samType, 'native', 'the view\'s own window in front: LG\'s Home given its place');
        home.disable(function () { done(); });
      });
    });
  });
});

step('LG Guide can focus its overlay over Home without a heartbeat, and recovery resumes when it closes', function (done) {
  start({ enabled: true }, { webosVersion: '10.2.2', beatGraceMs: 1000, firstBeatGraceMs: 2000 });
  home.start(function () {
    foreground(LG_HOME);
    tv.windows = [
      { appId: 'com.webos.app.volume', windowType: '_WEBOS_WINDOW_TYPE_VOLUME' },
      { appId: LG_HOME, windowType: '_WEBOS_WINDOW_TYPE_CARD' },
      { appId: 'com.webos.app.livemenu', windowType: '_WEBOS_WINDOW_TYPE_OVERLAY' }
    ];
    tv.focusedWindows = [{ appId: 'com.webos.app.livemenu', type: 'overlaySurface' }];
    home.beat();
    tv.launched = [];
    wait(3500, function () {
      assert.deepEqual(tv.launched, [], 'nothing opens over Guide after multiple grace periods');
      assert.ok(taken(), 'Home keeps its place while Guide has focus');
      tv.focusedWindows = [{ appId: LG_HOME, type: 'fullscreen' }];
      tv.windows = [{ appId: LG_HOME, windowType: '_WEBOS_WINDOW_TYPE_CARD' }];
      wait(1800, function () {
        assert.ok(taken(), 'with Guide closed, the view is given a first beat\'s wait');
        wait(2000, function () {
          assert.strictEqual(tv.samType, 'native', 'with Guide closed, a genuinely silent view is recovered without another heartbeat');
          home.disable(function () { done(); });
        });
      });
    });
  });
});

step('unfocused overlays or an unavailable focus reply do not hide a stopped Home view', function (done) {
  var cases = [
    { focusedWindowInfo: [{ appId: LG_HOME, type: 'fullscreen' }] },
    { returnValue: false },
    { focusedWindowInfo: [{ appId: 'com.webos.app.livemenu', type: 'overlaySurface' }] }
  ];
  function nextCase() {
    if (!cases.length) return done();
    var reply = cases.shift();
    start({ enabled: true });
    home.start(function () {
      foreground(LG_HOME);
      tv.windows = [
        { appId: LG_HOME, windowType: '_WEBOS_WINDOW_TYPE_CARD' },
        { appId: 'com.webos.app.volume', windowType: '_WEBOS_WINDOW_TYPE_VOLUME' }
      ];
      if (!cases.length) tv.windows.push({ appId: 'com.webos.app.settings', windowType: '_WEBOS_WINDOW_TYPE_OVERLAY' });
      else tv.windows.push({ appId: 'com.webos.app.livemenu', windowType: '_WEBOS_WINDOW_TYPE_OVERLAY' });
      tv.focusedReply = function (cb) { process.nextTick(function () { cb(reply); }); };
      home.beat();
      wait(10100, function () {
        assert.strictEqual(tv.samType, 'native', 'an overlay must be both present and focused to defer recovery');
        home.disable(nextCase);
      });
    });
  }
  nextCase();
});

step('a heartbeat arriving while overlay focus is checked cancels that recovery attempt', function (done) {
  start({ enabled: true });
  home.start(function () {
    foreground(LG_HOME);
    tv.windows = [
      { appId: LG_HOME, windowType: '_WEBOS_WINDOW_TYPE_CARD' },
      { appId: 'com.webos.app.livemenu', windowType: '_WEBOS_WINDOW_TYPE_OVERLAY' }
    ];
    var checked = false;
    tv.focusedReply = function (cb) {
      checked = true;
      home.beat();
      cb({ returnValue: true, focusedWindowInfo: [{ appId: LG_HOME, type: 'fullscreen' }] });
    };
    home.beat();
    tv.launched = [];
    wait(10100, function () {
      assert.ok(checked, 'the focus reply arrived after the newer heartbeat');
      assert.deepEqual(tv.launched, [], 'the stale window check cannot replace a responding view');
      assert.ok(taken());
      home.disable(function () { done(); });
    });
  });
});

function captureOpenTimeouts() {
  var warnings = [], warn = console.warn, prefix = 'home: open timeout ';
  console.warn = function (line) {
    if (line.indexOf(prefix) === 0) warnings.push(JSON.parse(line.slice(prefix.length)));
    else warn(line);
  };
  return function () { console.warn = warn; return warnings; };
}

// With WebAppMgr running the view may only be loading: the wait runs to the
// first beat's (20 s; 7 s here).
step('with WebAppMgr running, a short Home press that brings no heartbeat gives LG\'s Home its place after the longer wait', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl', slowOpenMs: 7000 });
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    var finishCapture = captureOpenTimeouts();
    tv.windows = [{ appId: LG_HOME, windowType: '_WEBOS_WINDOW_TYPE_CARD', title: 'private' }];
    home.homeKey(true);
    home.homeKey(false);
    wait(5100, function () {
      assert.ok(taken(), 'still waiting at 5 s');
      wait(2000, function () {
        var warnings = finishCapture();
        assert.strictEqual(warnings.length, 1);
        assert.strictEqual(warnings[0].elapsedMs, 7000);
        assert.strictEqual(warnings[0].lastBeatAgoMs, null);
        assert.strictEqual(warnings[0].webAppMgrRunning, true);
        assert.strictEqual(warnings[0].initialForeground, 'com.webos.app.hdmi1');
        assert.strictEqual(warnings[0].foreground, 'com.webos.app.hdmi1');
        assert.deepEqual(warnings[0].windows, [HOME_CARD]);
        assert.strictEqual(tv.samType, 'native', 'LG\'s Home has its place');
        assert.ok(tv.events.indexOf('systemctl start webapp-mgr.service') === -1, 'WebAppMgr left alone');
        home.disable(function () { done(); });
      });
    });
  });
});

// A CX (webOS 5.6.2) took up to 13 s to draw the view on the first press after a reboot.
step('a short Home press the view answers slowly, with WebAppMgr running, keeps Glasshouse Home', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl', slowOpenMs: 7000 });
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    var finishCapture = captureOpenTimeouts();
    home.homeKey(true);
    home.homeKey(false);
    wait(6000, function () {
      foreground(LG_HOME);
      home.beat();
      wait(1200, function () {
        assert.deepEqual(finishCapture(), []);
        assert.ok(taken(), 'Glasshouse Home keeps the place');
        assert.ok(tv.events.indexOf('systemctl start webapp-mgr.service') === -1);
        home.disable(function () { done(); });
      });
    });
  });
});

step('where WebAppMgr will not start, a short Home press that brings no heartbeat gives LG\'s Home its place', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl' });
  tv.wamStartFails = true;
  wamRunning(false);
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    home.homeKey(true);
    home.homeKey(false);
    wait(5100, function () {
      assert.ok(tv.events.indexOf('systemctl start webapp-mgr.service') !== -1);
      assert.strictEqual(tv.samType, 'native', 'LG\'s Home has its place');
      home.disable(function () { done(); });
    });
  });
});

// On a C2 (webOS 9.2.2) an input chosen 2 s after a press, before the view's
// first beat, had LG's Home open over it.
step('a short Home press, then an input opened from the view before its first beat, keeps Glasshouse Home', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl', slowOpenMs: 7000 });
  home.start(function () {
    foreground('com.webos.app.hdmi2');
    home.homeKey(true);
    home.homeKey(false);
    foreground(LG_HOME);
    home.open({ kind: 'dev', id: 'hdmi2:playstation-5' }, function () {
      foreground('com.webos.app.hdmi2');
      wait(7200, function () {
        assert.ok(taken(), 'Glasshouse Home keeps the place');
        assert.strictEqual(tv.samType, 'web');
        home.disable(function () { done(); });
      });
    });
  });
});

step('a short Home press, then something else opened with no view behind it, still keeps the input', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl', slowOpenMs: 7000 });
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    home.homeKey(true);
    home.homeKey(false);
    wait(1000, function () {
      foreground('com.webos.app.hdmi2');
      wait(7200, function () {
        assert.ok(taken(), 'the input chosen is left in front');
        home.disable(function () { done(); });
      });
    });
  });
});

// A C2 (webOS 9.2.2): the microphone button, with LG's voice terms not
// accepted, put up an alert that ignored Back; a Home press opened the view
// under it, and LG's Home took the place 20 s later.
var VOICE_ALERT = { appId: 'com.webos.app.alert', windowType: '_WEBOS_WINDOW_TYPE_ALERT' };
var TERMS_OVERLAY = { appId: 'com.webos.app.firstuse-overlay', windowType: '_WEBOS_WINDOW_TYPE_OVERLAY' };
var HOME_CARD = { appId: LG_HOME, windowType: '_WEBOS_WINDOW_TYPE_CARD' };

step('a short Home press under LG\'s alert waits for it to close, and the view that then beats keeps its place', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl', slowOpenMs: 2000, beatGraceMs: 500, firstBeatGraceMs: 3000 });
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    tv.windows = [HOME_CARD, VOICE_ALERT];
    home.homeKey(true);
    home.homeKey(false);
    foreground(LG_HOME);
    wait(9000, function () {
      assert.ok(taken(), 'no fallback to LG\'s Home while the alert is up');
      assert.ok(tv.events.indexOf('systemctl start webapp-mgr.service') === -1, 'WebAppMgr left alone');
      tv.windows = [HOME_CARD];
      // Uncovered, the view beats again, inside beatGraceMs, past every wait.
      var left = 15;
      (function beatOn() {
        if (left--) { home.beat(); return wait(400, beatOn); }
        assert.ok(taken(), 'the view answered once uncovered: Glasshouse Home keeps the place');
        home.disable(function () { done(); });
      })();
    });
  });
});

step('a short Home press under LG\'s focused terms overlay gives the view a fresh first beat\'s wait once it goes', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl', slowOpenMs: 2000, beatGraceMs: 500, firstBeatGraceMs: 3000 });
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    tv.windows = [HOME_CARD, TERMS_OVERLAY];
    tv.focusedWindows = [{ appId: TERMS_OVERLAY.appId, type: 'overlaySurface' }];
    home.homeKey(true);
    home.homeKey(false);
    foreground(LG_HOME);
    wait(9000, function () {
      assert.ok(taken(), 'no fallback to LG\'s Home while the overlay has focus');
      tv.windows = [HOME_CARD];
      tv.focusedWindows = [{ appId: LG_HOME, type: 'fullscreen' }];
      wait(1500, function () {
        assert.ok(taken(), 'the view is given its first beat\'s wait');
        wait(3000, function () {
          assert.strictEqual(tv.samType, 'native', 'nothing covering it and no beat: LG\'s Home has its place');
          home.disable(function () { done(); });
        });
      });
    });
  });
});

step('a short Home press with nothing covering the view and no beat still gives LG\'s Home its place', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl', slowOpenMs: 2000, beatGraceMs: 500, firstBeatGraceMs: 3000 });
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    // An unfocused overlay (the volume bar's kind) leaves the view drawn.
    tv.windows = [HOME_CARD, { appId: 'com.webos.app.settings', windowType: '_WEBOS_WINDOW_TYPE_OVERLAY' }];
    tv.focusedWindows = [{ appId: LG_HOME, type: 'fullscreen' }];
    home.homeKey(true);
    home.homeKey(false);
    wait(5600, function () {
      assert.strictEqual(tv.samType, 'native', 'LG\'s Home has its place');
      home.disable(function () { done(); });
    });
  });
});

step('a view that stops beating under LG\'s alert is left alone, and recovered once it closes with no beat', function (done) {
  start({ enabled: true }, { beatGraceMs: 500, firstBeatGraceMs: 2000 });
  home.start(function () {
    foreground(LG_HOME);
    tv.windows = [HOME_CARD, VOICE_ALERT];
    home.beat();
    tv.launched = [];
    wait(3000, function () {
      assert.deepEqual(tv.launched, [], 'nothing opened over the alert');
      assert.ok(taken(), 'Glasshouse Home keeps the place');
      tv.windows = [HOME_CARD];
      wait(1000, function () {
        assert.ok(taken(), 'the view is given its first beat\'s wait');
        wait(2000, function () {
          assert.strictEqual(tv.samType, 'native', 'no beat once uncovered: LG\'s Home has its place');
          home.disable(function () { done(); });
        });
      });
    });
  });
});

step('a short Home press the view answers with a heartbeat changes nothing', function (done) {
  start({ enabled: true }, { systemctl: '/bin/systemctl' });
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    home.homeKey(true);
    home.homeKey(false);
    foreground(LG_HOME);
    home.beat();
    wait(5100, function () {
      assert.ok(taken());
      assert.ok(tv.events.indexOf('systemctl start webapp-mgr.service') === -1);
      home.disable(function () { done(); });
    });
  });
});

// A G3 (webOS 11.2.0) stayed on its HDMI input after a launch sam accepted (#1042).
var PAGE = { systemctl: '/bin/systemctl', pageSignMs: 3000, pageLoadMs: 6000 };

function wake(then) {
  tv.settings.homeAutoLaunch = 'on';
  tv.settings.quickStartMode = 'off';
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    foreground('com.webos.app.hdmi1');
    powerState('Active');
    powerState('Active Standby');
    wait(20, function () {
      tv.launched = [];
      powerState('Active');
      wait(1700, function () {
        assert.deepEqual(tv.launched, [LG_HOME], 'opened after the wake');
        then();
      });
    });
  });
}

step('opened after a wake, a view whose page never runs gives LG\'s Home its place', function (done) {
  start(null, PAGE);
  wake(function () {
    assert.ok(taken(), 'waiting');
    wait(3500, function () {
      assert.strictEqual(tv.samType, 'native', 'LG\'s Home has its place');
      home.disable(function () { done(); });
    });
  });
});

step('opened after a wake, a page that runs is given the longer wait to answer', function (done) {
  start(null, PAGE);
  wake(function () {
    home.pageAlive();
    wait(3500, function () {
      assert.ok(taken(), 'the page is loading');
      wait(3000, function () {
        assert.strictEqual(tv.samType, 'native', 'LG\'s Home once the longer wait is over');
        home.disable(function () { done(); });
      });
    });
  });
});

step('opened after a wake, a view that beats, or an input chosen meanwhile, keeps Glasshouse Home', function (done) {
  start(null, PAGE);
  wake(function () {
    foreground(LG_HOME);
    home.beat();
    wait(3500, function () {
      assert.ok(taken(), 'the view beat');
      foreground('com.webos.app.hdmi1');
      powerState('Active Standby');
      wait(20, function () {
        powerState('Active');
        wait(1700, function () {
          foreground('com.webos.app.hdmi2');
          wait(3500, function () {
            assert.ok(taken(), 'another input was chosen');
            home.disable(function () { done(); });
          });
        });
      });
    });
  });
});

function bootStart(opts) {
  var marker = path.join(dir, 'opened-at-boot');
  var o = { bootOpenedFile: marker };
  for (var k in PAGE) o[k] = PAGE[k];
  for (k in opts || {}) o[k] = opts[k];
  start({ enabled: true }, o);
  fs.writeFileSync(marker, '');
  return marker;
}

step('opened by the boot hook, a view whose page never runs gives LG\'s Home its place', function (done) {
  var marker = bootStart();
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    wait(3500, function () {
      assert.strictEqual(tv.samType, 'native', 'LG\'s Home has its place');
      assert.ok(!fs.existsSync(marker), 'watched once');
      home.disable(function () { done(); });
    });
  });
});

step('opened by the boot hook, a page that ran before the watch began has the longer wait, and its view keeps Glasshouse Home', function (done) {
  bootStart();
  home.pageAlive();
  home.start(function () {
    foreground(LG_HOME);
    wait(4000, function () {
      assert.ok(taken(), 'still loading after the short wait');
      home.beat();
      wait(3000, function () {
        assert.ok(taken(), 'the view answered');
        home.disable(function () { done(); });
      });
    });
  });
});

step('opened by the boot hook and left for an input before the server was up, Home is not opened over it', function (done) {
  bootStart();
  // On webOS 4 the page left behind is paused, and only its process says it ran.
  tv.pages = [{ id: LG_HOME, processid: '1001', webprocessid: '5313' }];
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    wait(4000, function () {
      assert.ok(taken(), 'Glasshouse Home keeps its place');
      home.disable(function () { done(); });
    });
  });
});

step('opened by the boot hook, a page that says something was opened from it ends the watch', function (done) {
  bootStart();
  home.pageAlive();
  home.openedEarly();
  var launched = tv.events.length;
  home.start(function () {
    foreground('com.webos.app.hdmi1');
    wait(4000, function () {
      assert.ok(taken());
      assert.ok(tv.events.slice(launched).indexOf('launch ' + LG_HOME) === -1);
      home.disable(function () { done(); });
    });
  });
});

step('opened by the boot hook, a view that beat before the watch keeps Glasshouse Home', function (done) {
  bootStart();
  home.beat();
  home.start(function () {
    foreground(LG_HOME);
    wait(3500, function () {
      assert.ok(taken());
      home.disable(function () { done(); });
    });
  });
});

step('a switch-off cut short is finished at start', function (done) {
  start({ enabled: false, restorePending: true });
  fs.unlinkSync(appDir);
  fs.symlinkSync(path.join(dir, 'home-takeover'), appDir);
  fs.mkdirSync(stageDir);
  fs.writeFileSync(path.join(stageDir, 'appinfo.json'), JSON.stringify({ id: LG_HOME, type: 'web' }));
  tv.samType = 'web';
  home.start(function () {
    assert.strictEqual(tv.samType, 'native');
    assert.strictEqual(fs.realpathSync(appDir), fs.realpathSync(lgFiles));
    home.status(function (st) {
      assert.strictEqual(st.restorePending, false);
      assert.strictEqual(st.active, false);
      done();
    });
  });
});

step('a switch-off is finished at start even when the settings read misses a key, as on a C1', function (done) {
  start({ enabled: false, restorePending: true }, { webosVersion: '6.5.3', allowExperimental: function () { return true; } });
  fs.unlinkSync(appDir);
  fs.symlinkSync(path.join(dir, 'home-takeover'), appDir);
  fs.mkdirSync(stageDir);
  fs.writeFileSync(path.join(stageDir, 'appinfo.json'), JSON.stringify({ id: LG_HOME, type: 'web' }));
  tv.samType = 'web';
  tv.missingSettings = ['defaultApps'];
  home.start(function () {
    assert.strictEqual(tv.samType, 'native', 'the partial answer is used, not dropped');
    home.status(function (st) {
      assert.strictEqual(st.restorePending, false);
      done();
    });
  });
});

step('settings and the Home key an earlier build pointed at its app are put back once', function (done) {
  var keyApp = OLD_APP;
  var removed = false;
  start({ enabled: true, snapshot: { takenAt: 1, settings: { lastInputApp: 'com.webos.app.hdmi3' } } }, {
    homeKeyApp: function () { return keyApp; },
    setHomeKey: function (id, cb) { keyApp = id; cb({ ok: true }); },
    installApp: function (action, cb) { assert.strictEqual(action, 'remove'); removed = true; tv.oldAppInstalled = false; cb({ ok: true }); }
  });
  tv.oldAppInstalled = true;
  tv.settings.defaultApps.home = OLD_APP;
  tv.settings.lastInputApp = OLD_APP;
  tv.settings.physicalLastInputApp = OLD_APP;
  home.start(function () {
    assert.deepEqual(tv.settings.defaultApps, ORIGINAL.defaultApps);
    assert.strictEqual(tv.settings.lastInputApp, 'com.webos.app.hdmi3', 'as the snapshot had it');
    assert.strictEqual(tv.settings.physicalLastInputApp, 'com.webos.app.livetv', 'not in the snapshot: Live TV');
    assert.strictEqual(keyApp, '');
    assert.ok(removed, 'the old app removed');
    assert.ok(taken(), 'and Glasshouse Home takes LG\'s Home\'s place');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).snapshot, null);
    // A TV left as LG had it gets no writes.
    start({ enabled: false });
    home.start(function () {
      assert.deepEqual(tv.events, []);
      done();
    });
  });
});

step('the old app left running in the background is closed, and removed only once it has stopped', function (done) {
  var removed = 0;
  function startWithOldApp(stuck) {
    start({ enabled: true }, {
      installApp: function (action, cb) { removed++; tv.oldAppInstalled = false; cb({ ok: true }); }
    });
    tv.oldAppInstalled = true;
    tv.oldAppRunning = true;
    tv.oldAppStuck = stuck;
    home.start();
  }
  startWithOldApp(true);
  wait(80, function () {
    assert.ok(tv.events.indexOf('close old app') !== -1, 'its page is closed');
    assert.strictEqual(removed, 0, 'not removed while sam still lists it');
    startWithOldApp(false);
    wait(80, function () {
      assert.strictEqual(removed, 1, 'removed once it has stopped');
      done();
    });
  });
});

step('a failed legacy restore keeps its snapshot and app until a later start restores them', function (done) {
  var failures = ['settingsReadFails', 'settingsWriteFails', 'saverWriteFails', 'homeKey'];
  (function retryCase() {
    var failure = failures.shift();
    if (!failure) return done();
    var keyApp = OLD_APP;
    var failKey = failure === 'homeKey';
    var snapshot = { takenAt: 1, settings: {
      defaultApps: { home: 'previous.home', idleApp: 'previous.idle' },
      lastInputApp: 'com.webos.app.hdmi3', screenSaverEnabled: true
    } };
    start({ snapshot: snapshot }, {
      homeKeyApp: function () { return keyApp; },
      setHomeKey: function (id, cb) {
        if (!failKey) keyApp = id;
        cb({ ok: !failKey });
      },
      installApp: function (action, cb) { tv.oldAppInstalled = false; cb({ ok: true }); }
    });
    tv[failure] = true;
    tv.oldAppInstalled = true;
    tv.settings.defaultApps.home = OLD_APP;
    tv.settings.defaultApps.idleApp = OLD_APP;
    tv.settings.lastInputApp = OLD_APP;
    tv.settings.screenSaverEnabled = false;
    home.start(function () {
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).snapshot, snapshot, failure);
      assert.strictEqual(tv.oldAppInstalled, true, 'the old target remains available after ' + failure);
      tv[failure] = false;
      failKey = false;
      // The old app is removed on its own, after the start.
      home.start(function () { until(function () { return tv.oldAppInstalled === false; }, 3000, function () {
        assert.strictEqual(tv.settings.lastInputApp, 'com.webos.app.hdmi3');
        assert.strictEqual(tv.settings.defaultApps.home, 'previous.home');
        assert.strictEqual(tv.settings.defaultApps.idleApp, 'previous.idle');
        assert.strictEqual(tv.settings.screenSaverEnabled, true);
        assert.strictEqual(keyApp, '');
        assert.strictEqual(tv.oldAppInstalled, false);
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).snapshot, null);
        retryCase();
      }); });
    });
  })();
});

step('a failed layout restore keeps the backup and can be retried', function (done) {
  start({ hideLgHomeAtStart: true });
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    var blocked = path.join(layoutDir, 'home_layoutShelfView.xml');
    fs.unlinkSync(blocked);
    fs.mkdirSync(blocked);
    home.disable(function (failed) {
      assert.strictEqual(failed.ok, false);
      assert.strictEqual(fs.readFileSync(path.join(dir, 'home-takeover-lg-layout', 'home_layoutShelfView.xml'), 'utf8'), CUSTOM_LAYOUT);
      fs.rmdirSync(blocked);
      home.disable(function (retried) {
        assert.ok(retried.ok, retried.error);
        assert.strictEqual(fs.readFileSync(blocked, 'utf8'), CUSTOM_LAYOUT);
        assert.ok(!fs.existsSync(path.join(layoutDir, 'home_layout.xml')));
        done();
      });
    });
  });
});

step('the picture details stay off until switched on, and the server is told of each change', function (done) {
  var told = [];
  start(null, { pictureDetails: function (on) { told.push(on); } });
  assert.strictEqual(home.layout().picture, false);
  assert.deepEqual(told, [false]);
  home.setLayout({ picture: true }, function (r) {
    assert.strictEqual(r.layout.picture, true);
    home.setLayout({ hintSeen: true }, function (r2) {
      assert.strictEqual(r2.layout.picture, true);
      assert.strictEqual(home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8'))).picture, true);
      assert.deepEqual(told, [false, true], 'a change elsewhere in the layout is not a change of details');
      home.setLayout({ picture: false }, function () {
        assert.deepEqual(told, [false, true, false]);
        done();
      });
    });
  });
});

step('IPTV logos are warm white until their own colours are chosen, and the choice is kept', function (done) {
  start(null);
  assert.strictEqual(home.layout().tvLogoColours, false, 'warm white by default');
  assert.strictEqual(home.layout().radioSaver, false, 'no screen saver over radio by default');
  home.setLayout({ tvLogoColours: 'yes', radioSaver: 'yes' }, function (r0) {
    assert.strictEqual(r0.layout.radioSaver, false, 'only true or false is taken');
    assert.strictEqual(r0.layout.tvLogoColours, false, 'only true or false is taken');
    home.setLayout({ tvLogoColours: true, radioSaver: true }, function (r) {
      assert.strictEqual(r.layout.radioSaver, true);
      assert.strictEqual(r.layout.tvLogoColours, true);
      var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
      assert.strictEqual(saved.tvLogoColours, true, 'saved');
      home.setLayout({ showClock: false }, function (r2) {
        assert.strictEqual(r2.layout.tvLogoColours, true, 'kept through another change');
        done();
      });
    });
  });
});

step('last watched, the app count, CEC addresses and channel logos show until switched off, one at a time', function (done) {
  start(null);
  var l = home.layout();
  assert.deepEqual([l.showLastOn, l.showAppCount, l.showAppLabels, l.showCec, l.showTvLogos], [true, true, true, true, true]);
  assert.strictEqual(home.normalise({}).guideOverlay, false, 'a TV already set up keeps it off');
  assert.strictEqual(home.normalise({ guideOverlay: true }).guideOverlay, true);
  assert.strictEqual(home.normalise(null).guideOverlay, 'appearance', 'a new one follows Appearance');
  assert.strictEqual(home.normalise({ guideOverlay: 'appearance' }).guideOverlay, 'appearance');
  // The banner and menus follow it until told otherwise, on a TV already set up too.
  assert.deepEqual([{}, { menuOverlay: true }, { menuOverlay: false }, { menuOverlay: 'x' }].map(function (l) { return home.normalise(l).menuOverlay; }), ['appearance', true, false, 'appearance']);
  assert.strictEqual(home.normalise({}).iptvOpenLast, false);
  assert.strictEqual(home.normalise({}).iptvBackPrevious, false);
  assert.deepEqual(home.normalise({}).guideTabOrder, []);
  assert.deepEqual(home.normalise({}).guideTabHidden, []);
  assert.strictEqual(home.normalise({}).guideOpenTab, '');
  assert.strictEqual(home.normalise({ guideOpenTab: ['~playing'] }).guideOpenTab, '');
  home.setLayout({ guideOverlay: true, iptvOpenLast: true, iptvBackPrevious: true, guideTabOrder: ['~radio', '~all', 's12345678'], guideTabHidden: ['~all'], guideOpenTab: '~radio', showCec: false, showTvLogos: false, showAppLabels: false }, function (r) {
    assert.deepEqual(r.layout.guideTabOrder, ['~radio', '~all', 's12345678']);
    assert.deepEqual(r.layout.guideTabHidden, ['~all']);
    assert.strictEqual(r.layout.guideOpenTab, '~radio');
    assert.deepEqual([r.layout.showLastOn, r.layout.showAppCount, r.layout.showAppLabels, r.layout.showCec, r.layout.showTvLogos], [true, true, false, false, false]);
    home.setLayout({ showLastOn: false, showAppCount: 'no', showAppLabels: 'no' }, function (r2) {
      assert.deepEqual([r2.layout.showLastOn, r2.layout.showAppCount, r2.layout.showAppLabels, r2.layout.showCec, r2.layout.showTvLogos], [false, true, false, false, false]);
      var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
      assert.strictEqual(saved.guideOverlay, true);
      assert.strictEqual(saved.iptvOpenLast, true);
      assert.strictEqual(saved.iptvBackPrevious, true);
      assert.deepEqual(saved.guideTabOrder, ['~radio', '~all', 's12345678']);
      assert.deepEqual(saved.guideTabHidden, ['~all']);
      assert.strictEqual(saved.guideOpenTab, '~radio');
      assert.deepEqual([saved.showLastOn, saved.showAppCount, saved.showAppLabels, saved.showCec, saved.showTvLogos], [false, true, false, false, false]);
      home.setLayout({ showAppCount: false }, function (r3) {
        assert.strictEqual(r3.layout.guideOverlay, true);
        assert.strictEqual(r3.layout.iptvOpenLast, true, 'kept when another setting is saved');
        assert.strictEqual(r3.layout.iptvBackPrevious, true, 'kept when another setting is saved');
        assert.deepEqual(r3.layout.guideTabOrder, ['~radio', '~all', 's12345678']);
        assert.deepEqual(r3.layout.guideTabHidden, ['~all']);
        assert.strictEqual(r3.layout.guideOpenTab, '~radio');
        assert.deepEqual([r3.layout.showLastOn, r3.layout.showAppCount, r3.layout.showAppLabels, r3.layout.showCec, r3.layout.showTvLogos], [false, false, false, false, false]);
        home.setLayout({ guideTabOrder: [], guideTabHidden: [], guideOpenTab: '', showLastOn: true, showAppCount: true, showAppLabels: true, showCec: true, showTvLogos: true }, function (r4) {
          assert.deepEqual([r4.layout.showLastOn, r4.layout.showAppCount, r4.layout.showAppLabels, r4.layout.showCec, r4.layout.showTvLogos], [true, true, true, true, true]);
          assert.strictEqual(r4.layout.guideOpenTab, '');
          done();
        });
      });
    });
  });
});

// #1212: the Magic Remote's pointer on Glasshouse Home, on unless switched off.
step('the pointer is on until switched off, takes only true or false, and is saved', function (done) {
  start(null);
  assert.strictEqual(home.layout().showPointer, true, 'on by default');
  assert.strictEqual(home.layout().wheelDirection, 'horizontal');
  home.setLayout({ showPointer: 'off', wheelDirection: 'vertical' }, function (r) {
    assert.strictEqual(r.layout.showPointer, true, 'not a boolean, left as it was');
    assert.strictEqual(r.layout.wheelDirection, 'vertical');
    home.setLayout({ showPointer: false, wheelDirection: 'invalid' }, function (r2) {
      assert.strictEqual(r2.layout.showPointer, false);
      var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
      assert.strictEqual(saved.wheelDirection, 'vertical');
      assert.strictEqual(saved.showPointer, false, 'saved off');
      home.setLayout({ showPointer: true }, function (r3) {
        assert.strictEqual(r3.layout.showPointer, true);
        done();
      });
    });
  });
});

// The Glasshouse IPTV app's guide: the wheel goes to it whatever the pointer, with Home off too.
step('the remote\'s wheel goes to the Glasshouse IPTV app with the pointer on and Home off, and not under the screen saver', function (done) {
  start(null);
  assert.strictEqual(home.layout().showPointer, true);
  assert.strictEqual(home.enabled(), false);
  foreground('com.webos.app.hdmi1');
  assert.strictEqual(home.wheelActive(), false, 'not to an input');
  foreground('com.tvweb.iptv');
  assert.strictEqual(home.wheelActive(), true, 'to the IPTV app');
  powerState('Screen Saver');
  assert.strictEqual(home.wheelActive(), false, 'not under the screen saver');
  powerState('Active');
  assert.strictEqual(home.wheelActive(), true);
  done();
});

// Home's page opens the stream for the full-screen player with the pointer on too.
step('the remote\'s wheel goes to Glasshouse Home with the pointer on', function (done) {
  start(null);
  home.enable(function (e) {
    assert.ok(e.ok, e.error);
    assert.strictEqual(home.layout().showPointer, true);
    foreground('com.webos.app.home');
    assert.strictEqual(home.wheelActive(), true);
    foreground('com.webos.app.hdmi1');
    assert.strictEqual(home.wheelActive(), false, 'not to an input');
    done();
  });
});

step('the clock shows until switched off, the rows sit along the bottom only when switched on, and both are saved', function (done) {
  start(null);
  var l = home.layout();
  assert.deepEqual([l.showClock, l.rowsBottom], [true, false]);
  home.setLayout({ showClock: false, rowsBottom: true }, function (r) {
    assert.deepEqual([r.layout.showClock, r.layout.rowsBottom], [false, true]);
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.deepEqual([saved.showClock, saved.rowsBottom], [false, true]);
    home.setLayout({ showClock: 'no', rowsBottom: 1 }, function (r2) {
      assert.deepEqual([r2.layout.showClock, r2.layout.rowsBottom], [false, true], 'only true or false changes them');
      home.setLayout({ showClock: true, rowsBottom: false }, function (r3) {
        assert.deepEqual([r3.layout.showClock, r3.layout.rowsBottom], [true, false]);
        done();
      });
    });
  });
});

step('Alternative View is off until chosen, saved, and anything but alternative is standard', function (done) {
  start(null);
  assert.strictEqual(home.layout().view, 'standard');
  home.setLayout({ view: 'alternative' }, function (r) {
    assert.strictEqual(r.layout.view, 'alternative');
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.strictEqual(saved.view, 'alternative');
    home.setLayout({ rowsBottom: true }, function (r2) {
      assert.strictEqual(r2.layout.view, 'alternative', 'kept by a save that does not name it');
      home.setLayout({ view: 'compact' }, function (r3) {
        assert.strictEqual(r3.layout.view, 'standard');
        done();
      });
    });
  });
});

step('snow is off until In December, When it snows or Always is chosen, and saved', function (done) {
  start(null);
  assert.strictEqual(home.layout().snow, 'off');
  home.setLayout({ snow: 'december' }, function (r) {
    assert.strictEqual(r.layout.snow, 'december');
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.strictEqual(saved.snow, 'december');
    home.setLayout({ snow: 'weather' }, function (rw) {
      assert.strictEqual(rw.layout.snow, 'weather', 'or to follow the weather');
      home.setLayout({ snow: 'blizzard' }, function (r2) {
        assert.strictEqual(r2.layout.snow, 'weather', 'only a mode it knows changes it');
        home.setLayout({ snow: 'off' }, function (r3) {
          assert.strictEqual(r3.layout.snow, 'off');
          assert.strictEqual(r3.layout.snowSettle, true, 'snow settles on the tiles unless switched off');
          home.setLayout({ snowSettle: false }, function (r4) {
            assert.strictEqual(r4.layout.snowSettle, false);
            done();
          });
        });
      });
    });
  });
});

step('the space under the clock is off until switched on, and saved', function (done) {
  start(null);
  assert.strictEqual(home.layout().clockGap, false);
  home.setLayout({ clockGap: true }, function (r) {
    assert.strictEqual(r.layout.clockGap, true);
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.strictEqual(saved.clockGap, true);
    home.setLayout({ clockGap: 'medium', rowsBottom: true }, function (r2) {
      assert.strictEqual(r2.layout.clockGap, true, 'only on or off changes it');
      home.setLayout({ clockGap: false }, function (r3) {
        assert.strictEqual(r3.layout.clockGap, false);
        done();
      });
    });
  });
});

step('Search is left of the rows until put at the top, which is saved', function (done) {
  start(null);
  assert.strictEqual(home.layout().searchTop, false);
  home.setLayout({ searchTop: true }, function (r) {
    assert.strictEqual(r.layout.searchTop, true);
    assert.strictEqual(r.layout.search, false, 'it does not switch Search on');
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.strictEqual(saved.searchTop, true);
    home.setLayout({ searchTop: 'left' }, function (r2) {
      assert.strictEqual(r2.layout.searchTop, true, 'only true or false changes it');
      home.setLayout({ search: true }, function (r3) {
        assert.strictEqual(r3.layout.searchTop, true, 'kept by a save that does not name it');
        done();
      });
    });
  });
});

step('the rows are centred only when switched on, and saved', function (done) {
  start(null);
  assert.strictEqual(home.layout().centerRows, false);
  home.setLayout({ centerRows: true }, function (r) {
    assert.strictEqual(r.layout.centerRows, true);
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.strictEqual(saved.centerRows, true);
    home.setLayout({ centerRows: 'yes' }, function (r2) {
      assert.strictEqual(r2.layout.centerRows, true, 'only true or false changes it');
      home.setLayout({ rowsBottom: true }, function (r3) {
        assert.strictEqual(r3.layout.centerRows, true, 'kept by a save that does not name it');
        home.setLayout({ centerRows: false }, function (r4) {
          assert.strictEqual(r4.layout.centerRows, false);
          done();
        });
      });
    });
  });
});

step('the clock keeps its own place until another is chosen, which is saved, and anything else is automatic', function (done) {
  start(null);
  assert.strictEqual(home.layout().clockPosition, 'auto');
  home.setLayout({ clockPosition: 'center' }, function (r) {
    assert.strictEqual(r.layout.clockPosition, 'center');
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.strictEqual(saved.clockPosition, 'center');
    home.setLayout({ view: 'alternative' }, function (r2) {
      assert.strictEqual(r2.layout.clockPosition, 'center', 'kept by a save that does not name it');
      home.setLayout({ clockPosition: 'top' }, function (r3) {
        assert.strictEqual(r3.layout.clockPosition, 'auto');
        done();
      });
    });
  });
});

step('icons keep Home\'s own shape until another is chosen, which is saved, and anything else is automatic', function (done) {
  start(null);
  assert.strictEqual(home.layout().iconShape, 'auto');
  home.setLayout({ iconShape: 'circle' }, function (r) {
    assert.strictEqual(r.layout.iconShape, 'circle');
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.strictEqual(saved.iconShape, 'circle');
    home.setLayout({ centerRows: true }, function (r2) {
      assert.strictEqual(r2.layout.iconShape, 'circle', 'kept by a save that does not name it');
      home.setLayout({ iconShape: 'star' }, function (r3) {
        assert.strictEqual(r3.layout.iconShape, 'auto');
        done();
      });
    });
  });
});

step('IPTV channels can use square, app-style tiles, and the choice is saved', function (done) {
  start(null);
  assert.strictEqual(home.layout().squareChannels, false, 'off by default');
  home.setLayout({ squareChannels: true }, function (r) {
    assert.strictEqual(r.layout.squareChannels, true);
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.strictEqual(saved.squareChannels, true, 'saved');
    home.setLayout({ centerRows: true }, function (r2) {
      assert.strictEqual(r2.layout.squareChannels, true, 'kept by another layout change');
      home.setLayout({ squareChannels: 'yes' }, function (r3) {
        assert.strictEqual(r3.layout.squareChannels, true, 'only true or false changes it');
        home.setLayout({ squareChannels: false }, function (r4) {
          assert.strictEqual(r4.layout.squareChannels, false);
          done();
        });
      });
    });
  });
});

step('IPTV guide choices are independent of Home and survive a launcher change', function (done) {
  start({ enabled: false, livePreview: true, view: 'alternative' });
  assert.strictEqual(home.layout().guideView, 'compact');
  assert.strictEqual(home.layout().guidePreview, 'off');
  assert.strictEqual(home.normalise({ guideView: 'home' }).guideView, 'compact');
  assert.strictEqual(home.layout().guideTextSize, 'standard');
  assert.strictEqual(home.normalise({ guideTextSize: 'other' }).guideTextSize, 'standard');
  assert.strictEqual(home.normalise({ guideTextSize: 'small' }).guideTextSize, 'standard');
  ['standard', 'large', 'extraLarge'].forEach(function (size) {
    assert.strictEqual(home.normalise({ guideTextSize: size }).guideTextSize, size);
  });
  // The choice of 0.197.0, which the guide no longer has.
  assert.strictEqual(home.normalise({ guideProgress: 'line' }).guideProgress, undefined);
  assert.strictEqual(home.layout().playbackBanner, 'standard');
  assert.strictEqual(home.normalise({ playbackBanner: 'other' }).playbackBanner, 'standard');
  home.setLayout({ guideTextSize: 'extraLarge', guideView: 'detailed', guidePreview: 'on', playbackBanner: 'black' }, function (r) {
    assert.strictEqual(r.layout.playbackBanner, 'black');
    assert.strictEqual(r.layout.guidePreview, 'on');
    home.setLayout({ view: 'standard', livePreview: false }, function (updated) {
      assert.strictEqual(updated.layout.guideView, 'detailed');
      assert.strictEqual(updated.layout.guidePreview, 'on');
      var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
      assert.strictEqual(saved.playbackBanner, 'black');
      assert.strictEqual(saved.guideView, 'detailed');
      assert.strictEqual(updated.layout.guideTextSize, 'extraLarge');
      assert.strictEqual(saved.guideTextSize, 'extraLarge');
      assert.strictEqual(saved.guidePreview, 'on');
      // The black banner of 0.191.0 and 0.192.0 stays until a colour is chosen on the Appearance tab.
      home.setLayout({ surfaceTone: 'graphite' }, function (chosen) {
        assert.strictEqual(chosen.layout.playbackBanner, 'standard');
        done();
      });
    });
  });
});

step('live preview stays off until switched on, and is saved', function (done) {
  start(null);
  assert.strictEqual(home.layout().livePreview, false);
  assert.strictEqual(home.normalise({ livePreview: 'yes' }).livePreview, false, 'only true switches it on');
  home.setLayout({ livePreview: true }, function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.layout.livePreview, true);
    assert.strictEqual(home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8'))).livePreview, true);
    done();
  });
});

step('each kind of motion is on until switched off, saved on its own, and only false switches it off', function (done) {
  start(null);
  var MOTION = ['wallDrift', 'wallCrossfade', 'smoothScroll', 'slidePanels'];
  MOTION.forEach(function (k) { assert.strictEqual(home.layout()[k], true, k + ' starts on'); });
  home.setLayout({ smoothScroll: false }, function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.layout.smoothScroll, false);
    assert.strictEqual(r.layout.wallDrift, true, 'one is changed without the others');
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.strictEqual(saved.smoothScroll, false);
    assert.strictEqual(saved.slidePanels, true);
    assert.strictEqual(home.normalise({ wallDrift: 'no', slidePanels: 0 }).wallDrift, true, 'only false switches one off');
    assert.strictEqual(home.normalise({ wallDrift: 'no', slidePanels: 0 }).slidePanels, true);
    home.setLayout({ smoothScroll: 'off' }, function (r2) {
      assert.strictEqual(r2.layout.smoothScroll, false, 'a value that is not true or false changes nothing');
      done();
    });
  });
});

step('fading, search and leaving out inputs with nothing plugged in stay off until switched on, are saved, and outlast a reset, beside hiding inputs one by one', function (done) {
  start(null);
  assert.strictEqual(home.layout().fade, false);
  assert.strictEqual(home.layout().search, false);
  assert.strictEqual(home.layout().hideUnused, false);
  home.setLayout({ fade: true, search: true, hideUnused: true }, function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.layout.fade, true);
    assert.strictEqual(r.layout.search, true);
    assert.strictEqual(r.layout.hideUnused, true);
    var saved = home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')));
    assert.strictEqual(saved.fade, true);
    assert.strictEqual(saved.search, true);
    assert.strictEqual(saved.hideUnused, true);
    // Only true switches them on.
    assert.strictEqual(home.normalise({ fade: 'yes', search: 'yes', hideUnused: 1 }).fade, false);
    assert.strictEqual(home.normalise({ fade: 'yes', search: 'yes', hideUnused: 1 }).search, false);
    assert.strictEqual(home.normalise({ fade: 'yes', search: 'yes', hideUnused: 1 }).hideUnused, false);
    // Inputs are still hidden one by one beside it: an earlier version's list stays, and a new one is kept.
    assert.deepEqual(home.normalise({ hidden: { dev: ['hdmi1'], app: ['netflix'] } }).hidden.dev, ['hdmi1']);
    home.setLayout({ hidden: { dev: ['hdmi2'] } }, function (rh) {
      assert.deepEqual(rh.layout.hidden.dev, ['hdmi2']);
      assert.strictEqual(rh.layout.hideUnused, true, 'hiding an input leaves the tick box as it is');
    home.setLayout({ reset: true }, function (r2) {
      assert.strictEqual(r2.layout.fade, true, 'a reset is of rows and tiles');
      assert.strictEqual(r2.layout.hideUnused, true);
      home.setLayout({ hideUnused: false }, function (r3) {
        assert.strictEqual(r3.layout.hideUnused, false);
        assert.strictEqual(r3.layout.fade, true, 'one is changed without the other');
        done();
      });
    });
    });
  });
});

step('a Glasshouse Home switched on fresh is Pure white, listed first, and one with its own look saved keeps it', function (done) {
  start(null);
  home.status(function (st) {
    assert.deepEqual(st.layout.colours, { text: '#ffffff', accent: '#ffffff' }, 'nothing saved yet');
    assert.strictEqual(st.colourPresets[0].id, 'pure', 'first in the list');
    assert.ok(st.colourPresets.some(function (p) { return p.id === 'warm' && p.own; }), 'Warm is the view\'s own look');
    start({ colours: null });
    home.status(function (st2) {
      assert.strictEqual(st2.layout.colours, null, 'an earlier choice of the view\'s own look stays');
      done();
    });
  });
});

step('the wallpaper\'s darkening is full until set, kept from 0 to 100, and kept when not sent', function (done) {
  start(null);
  home.status(function (st) {
    assert.strictEqual(st.layout.darkening, 100, 'today\'s look by default');
    home.setLayout({ darkening: 0 }, function (r) {
      assert.strictEqual(r.layout.darkening, 0, 'off');
      home.setLayout({ fade: true }, function (r2) {
        assert.strictEqual(r2.layout.darkening, 0, 'kept when not sent');
        home.setLayout({ darkening: 140 }, function (r3) {
          assert.strictEqual(r3.layout.darkening, 100, 'out of range is full');
          home.setLayout({ darkening: '50' }, function (r4) {
            assert.strictEqual(r4.layout.darkening, 100, 'only a number');
            home.setLayout({ darkening: 42.6 }, function (r5) {
              assert.strictEqual(r5.layout.darkening, 43);
              done();
            });
          });
        });
      });
    });
  });
});

step('only #rrggbb colours are kept, since the view writes them into its stylesheet', function (done) {
  start(null);
  var invalid = [
    { text: '#ECE7DF', accent: 'red;}body{display:none' },
    { text: ['#ece7df'], accent: '#30de61' },
    { text: { toString: null }, accent: '#30de61' },
    { text: '#ece7df', accent: { toString: {} } }
  ];
  function rejectNext() {
    if (invalid.length) {
      return home.setLayout({ colours: invalid.shift() }, function (r) {
        assert.strictEqual(r.layout.colours, null);
        rejectNext();
      });
    }
    home.setLayout({ colours: { text: '#ECE7DF', accent: '#30de61' } }, function (r2) {
      assert.deepEqual(r2.layout.colours, { text: '#ece7df', accent: '#30de61' });
      home.setLayout({ hintSeen: true }, function (r3) {
        assert.deepEqual(r3.layout.colours, { text: '#ece7df', accent: '#30de61' }, 'kept when not sent');
        home.setLayout({ colours: null }, function (r4) {
          assert.strictEqual(r4.layout.colours, null);
          done();
        });
      });
    });
  }
  rejectNext();
});

step('all bars inherit the saved Input Bar transparency independently of tone', function (done) {
  start({ inputBarTransparent: true });
  assert.strictEqual(home.transparentBars(), true);
  home.setLayout({ surfaceTone: 'blue-grey' }, function (r) {
    assert.strictEqual(r.layout.inputBarTransparent, true);
    home.setLayout({ inputBarTransparent: false }, function (r2) {
      assert.strictEqual(r2.layout.surfaceTone, 'blue-grey');
      assert.strictEqual(home.transparentBars(), false);
      done();
    });
  });
});

step('the Home Assistant bar is told of Smooth scrolling, on unless switched off', function (done) {
  start({});
  assert.strictEqual(home.smoothScroll(), true);
  home.setLayout({ smoothScroll: false }, function () {
    assert.strictEqual(home.smoothScroll(), false);
    done();
  });
});

step('Animations are offered where they run well, and off as they come', function (done) {
  start({ animateOverlays: true });
  assert.strictEqual(home.layout().animateOverlays, null, 'not offered on webOS 9');
  assert.strictEqual(home.animateOverlays(), false, 'nor run there, whatever the file says');
  start({}, { webosVersion: '11.2.0' });
  assert.strictEqual(home.layout().animateOverlays, false, 'no animations as it comes');
  home.setLayout({ animateOverlays: 'yes' }, function (r) { assert.strictEqual(r.layout.animateOverlays, false, 'only true or false is taken'); });
  home.setLayout({ animateOverlays: true }, function (r) {
    assert.strictEqual(r.layout.animateOverlays, true);
    assert.strictEqual(home.animateOverlays(), true);
    assert.strictEqual(home.normalise(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8'))).animateOverlays, true, 'saved');
    done();
  });
});

step('black is always solid, and keeps the transparency chosen for the other colours', function (done) {
  start({ inputBarTransparent: true, surfaceTone: 'black' });
  assert.strictEqual(home.surfaceTone(), 'black');
  assert.strictEqual(home.transparentBars(), false);
  assert.strictEqual(home.layout().inputBarTransparent, true);
  home.setLayout({ surfaceTone: 'graphite' }, function () {
    assert.strictEqual(home.transparentBars(), true);
    done();
  });
});

step('tile highlight accepts #rrggbb only, stays independent of colours presets, and resets to null', function (done) {
  start(null);
  home.status(function (st) {
    assert.strictEqual(st.layout.surfaceTone, 'graphite');
    assert.strictEqual(st.layout.tileHighlight, null, 'default is view fill');
    assert.ok(Array.isArray(st.highlightPresets) && st.highlightPresets[0].id === 'default' && st.highlightPresets[0].colour === null);
    var bad = ['red;}body{display:none', '#12345', 123, { toString: {} }];
    function nextBad() {
      if (bad.length) {
        return home.setLayout({ tileHighlight: bad.shift() }, function (r) {
          assert.strictEqual(r.layout.tileHighlight, null);
          nextBad();
        });
      }
      home.setLayout({ tileHighlight: '#1A2B3C', surfaceTone: 'blue-grey' }, function (r2) {
        assert.strictEqual(r2.layout.tileHighlight, '#1a2b3c');
        home.setLayout({ colours: { text: '#d4e6f4', accent: '#5fc4ee' } }, function (r3) {
          assert.strictEqual(r3.layout.surfaceTone, 'blue-grey');
          assert.strictEqual(home.surfaceTone(), 'blue-grey');
          assert.strictEqual(r3.layout.tileHighlight, '#1a2b3c', 'kept when colours preset changes');
          home.setLayout({ tileHighlight: null, surfaceTone: 'unknown' }, function (r4) {
            assert.strictEqual(r4.layout.surfaceTone, 'graphite');
            assert.strictEqual(r4.layout.tileHighlight, null);
            done();
          });
        });
      });
    }
    nextBad();
  });
});

step('a failed save switches nothing', function (done) {
  start(null);
  var blocked = path.join(dir, 'home.json.tmp');
  var before = copy(home.layout());
  fs.mkdirSync(blocked);
  home.setLayout({ hintSeen: true }, function (r) {
    assert.strictEqual(r.ok, false);
    assert.deepEqual(home.layout(), before);
    home.enable(function (r2) {
      assert.strictEqual(r2.ok, false);
      assert.strictEqual(home.enabled(), false);
      assert.strictEqual(tv.samType, 'native', 'the place taken is given back');
      fs.rmdirSync(blocked);
      done();
    });
  });
});

step('switching on with Home already in front watches for the first heartbeat', function (done) {
  start(null);
  foreground(LG_HOME);
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    wait(20500, function () {
      assert.strictEqual(tv.samType, 'native', 'a view that never loaded gives LG Home back');
      assert.deepEqual(tv.launched, [LG_HOME]);
      done();
    });
  });
});

function webos11() {
  return { webosVersion: '11.2.0', allowExperimental: function () { return true; } };
}

step('on webOS 11, Glasshouse Home is closed and opened again once after a wake, while it is in front', function (done) {
  start({ remoteWakeFix: 'reopen', remoteWakeFixSettled: true }, webos11());
  home.enable(function () {
    foreground(LG_HOME);
    home.beat({ focused: true, visible: 'visible' });
    power(false);
    power(true);
    tv.launched = [];
    wait(3500, function () {
      assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'not before the wake has settled');
      wait(1000, function () {
        assert.ok(tv.events.indexOf('close ' + LG_HOME) !== -1, 'closed');
        assert.deepEqual(tv.launched, [], 'and left closed for a moment');
        wait(2100, function () {
          assert.deepEqual(tv.launched, [LG_HOME], 'then opened again');
          home.disable(function () { done(); });
        });
      });
    });
  });
});

step('the old switch saved on, its default, is Refocus Home, and off stays off', function (done) {
  function stored() { return JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')); }
  start({ reopenAfterWake: true });
  assert.strictEqual(home.layout().remoteWakeFix, 'focus', 'true, saved by every TV, is the default');
  start({ reopenAfterWake: true, remoteWakeFix: 'off' });
  assert.strictEqual(home.layout().remoteWakeFix, 'off', 'the choice wins over the switch');
  start({ reopenAfterWake: false });
  assert.strictEqual(home.layout().remoteWakeFix, 'off', 'false stays off');
  home.setLayout({ hintSeen: true }, function () {
    assert.strictEqual(stored().remoteWakeFix, 'off', 'the next save stores the choice');
    assert.ok(!('reopenAfterWake' in stored()), 'and not the switch');
    done();
  });
});

step('Reopen Home that 0.164.0 gave every upgraded TV moves to Refocus Home once; one chosen after is kept (#1122)', function (done) {
  function stored() { return JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')); }
  start({ remoteWakeFix: 'reopen' });
  assert.strictEqual(home.layout().remoteWakeFix, 'focus', 'moved to Refocus Home');
  start({ remoteWakeFix: 'off' });
  assert.strictEqual(home.layout().remoteWakeFix, 'off', 'Off is kept');
  start({ remoteWakeFix: 'reopen', remoteWakeFixSettled: true });
  assert.strictEqual(home.layout().remoteWakeFix, 'reopen', 'a Reopen Home chosen after the move is kept');
  start({ remoteWakeFix: 'reopen' });
  home.setLayout({ hintSeen: true }, function () {
    assert.strictEqual(stored().remoteWakeFix, 'focus', 'the move is saved');
    assert.strictEqual(stored().remoteWakeFixSettled, true, 'and only made once');
    home.setLayout({ remoteWakeFix: 'reopen' }, function (r) {
      assert.strictEqual(r.layout.remoteWakeFix, 'reopen');
      start(stored());
      assert.strictEqual(home.layout().remoteWakeFix, 'reopen', 'Reopen Home chosen now survives a restart');
      done();
    });
  });
});

step('a blank window the TV will not load at the standby is installed', function (done) {
  var installed = 0;
  var opts = webos11();
  opts.ensureWakeFocusApp = function () { installed++; };
  start({ remoteWakeFix: 'reopen' }, opts);
  assert.strictEqual(home.layout().remoteWakeFix, 'focus');
  home.enable(function () {
    installed = 0;
    foreground(LG_HOME);
    tv.launchFails = true;
    power(false);
    wait(50, function () {
      tv.launchFails = false;
      assert.strictEqual(installed, 1, 'installed when its load at the standby is refused');
      power(true);
      home.disable(function () { done(); });
    });
  });
});

step('the unresponsive remote control choice is saved as one of off, reopen, focus', function (done) {
  function stored() { return JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')); }
  start({});
  assert.strictEqual(home.layout().remoteWakeFix, 'focus', 'a missing key is the default');
  var installed = 0;
  start(null, { ensureWakeFocusApp: function () { installed++; } });
  home.setLayout({ remoteWakeFix: 'off' }, function (r) {
    assert.strictEqual(r.layout.remoteWakeFix, 'off');
    assert.strictEqual(stored().remoteWakeFix, 'off');
    home.setLayout({ remoteWakeFix: 'bogus' }, function (r2) {
      assert.strictEqual(r2.layout.remoteWakeFix, 'off', 'an unknown value keeps the choice');
      home.setLayout({ remoteWakeFix: 'focus' }, function (r3) {
        assert.strictEqual(r3.layout.remoteWakeFix, 'focus');
        assert.strictEqual(installed, 1, 'the blank window is installed when chosen');
        assert.strictEqual(stored().remoteWakeFix, 'focus');
        home.setLayout({ hintSeen: true }, function (r4) {
          assert.strictEqual(r4.layout.remoteWakeFix, 'focus', 'kept by a save that does not name it');
          assert.strictEqual(installed, 1, 'a later save does not install it again');
          home.setLayout({ remoteWakeFix: 'reopen' }, function (r5) {
            assert.strictEqual(r5.layout.remoteWakeFix, 'reopen');
            assert.strictEqual(stored().remoteWakeFix, 'reopen');
            done();
          });
        });
      });
    });
  });
});

step('a file saved before the switch, with no value, gets the blank window after a wake', function (done) {
  start({}, webos11());
  assert.strictEqual(home.layout().remoteWakeFix, 'focus');
  home.enable(function () {
    foreground(LG_HOME);
    power(false);
    tv.running = [{ id: 'com.tvweb.wakefocus' }];
    tv.events = [];
    tv.launched = [];
    power(true);
    wait(600, function () {
      assert.deepEqual(tv.launched, ['com.tvweb.wakefocus'], 'the fix runs, as the reopen did before');
      assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'Home stays open');
      home.disable(function () { done(); });
    });
  });
});

step('Unresponsive remote control after a wake off skips the reopening', function (done) {
  start({ reopenAfterWake: false }, webos11());
  assert.strictEqual(home.layout().remoteWakeFix, 'off', 'a saved off switch stays off');
  home.enable(function () {
    foreground(LG_HOME);
    power(false);
    power(true);
    wait(4500, function () {
      assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'skipped when the file says off');
      home.setLayout({ remoteWakeFix: 'off' }, function (r) {
        assert.strictEqual(r.layout.remoteWakeFix, 'off', 'the choice is saved');
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).remoteWakeFix, 'off');
        tv.events = [];
        power(false);
        power(true);
        wait(4500, function () {
          assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'skipped when chosen off');
          home.disable(function () { done(); });
        });
      });
    });
  });
});

// Hidden while the TV starts (webOS 11), Home is the copy sam started with and nothing is mounted (#2228).
step('webOS 11: Home run from the copy sam started with gets the blank window after a wake', function (done) {
  var copyDir = path.join(dir, 'system-apps-2228', LG_HOME);
  start({}, { webosVersion: '11.2.0', lgSysAppDir: copyDir, groupFile: path.join(dir, 'no-group') });
  fs.mkdirSync(path.dirname(copyDir));
  tv.nudgeIgnored = true;
  home.setHideLgHomeAtStart({ hideLgHomeAtStart: true }, function () {
    home.enable(function (r) {
      assert.ok(r.ok, r.error);
      // The TV restarts: sam starts with the copy, and nothing is mounted.
      home.stop();
      fs.unlinkSync(appDir);
      fs.symlinkSync(lgFiles, appDir);
      tv.samType = 'web';
      tv.samFolder = copyDir;
      tv.samRefuses = true;
      home.init(lastInit);
      home.start(function () {
        foreground(LG_HOME);
        power(false);
        tv.running = [{ id: 'com.tvweb.wakefocus' }];
        tv.events = [];
        tv.launched = [];
        power(true);
        wait(600, function () {
          assert.deepEqual(tv.launched, ['com.tvweb.wakefocus'], 'the fix runs with nothing mounted');
          // sam runs LG's Home again: no fix, as Glasshouse Home is not in its place.
          tv.samType = 'native';
          tv.samFolder = null;
          power(false);
          tv.launched = [];
          power(true);
          wait(600, function () {
            assert.deepEqual(tv.launched, [], 'nothing for LG\'s own Home');
            tv.samRefuses = false;
            done();
          });
        });
      });
    });
  });
});

step('a question or camera card showing at the wake keeps it, with no blank window', function (done) {
  var opts = webos11();
  var showing = true;
  opts.cardShowing = function () { return showing; };
  start({ remoteWakeFix: 'focus' }, opts);
  home.enable(function () {
    foreground(LG_HOME);
    power(false);
    tv.running = [{ id: 'com.tvweb.wakefocus' }];
    tv.events = [];
    tv.launched = [];
    power(true);
    wait(600, function () {
      assert.strictEqual(tv.launched.indexOf('com.tvweb.wakefocus'), -1, 'no blank window over the card');
      assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'Home stays open');
      showing = false;
      power(false);
      tv.running = [{ id: 'com.tvweb.wakefocus' }];
      tv.launched = [];
      power(true);
      wait(600, function () {
        assert.deepEqual(tv.launched, ['com.tvweb.wakefocus'], 'with no card, the next wake gets it');
        home.disable(function () { done(); });
      });
    });
  });
});

step('a new TV restores the remote control with a blank window after a wake and does not close Home', function (done) {
  var installed = 0;
  var opts = webos11();
  opts.ensureWakeFocusApp = function () { installed++; };
  start(null, opts);
  assert.strictEqual(home.layout().remoteWakeFix, 'focus', 'the default');
  home.enable(function () {
    assert.strictEqual(installed, 1, 'the blank window is installed with Home');
    foreground(LG_HOME);
    tv.launches = [];
    power(false);
    assert.deepEqual(tv.launches, [{ id: 'com.tvweb.wakefocus', preload: 'full' }], 'loaded out of sight at the standby');
    tv.running = [{ id: 'com.tvweb.wakefocus' }];
    power(true);
    tv.launched = [];
    tv.events = [];
    wait(300, function () {
      assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'Home stays open');
      assert.deepEqual(tv.launched, ['com.tvweb.wakefocus'], 'the loaded window is launched once');
      var launch = tv.launches[tv.launches.length - 1];
      assert.strictEqual(launch.params.glasshouse, 'wakefocus');
      assert.strictEqual(tv.events.indexOf('close com.tvweb.wakefocus'), -1, 'and held open');
      wait(250, function () {
        assert.ok(tv.events.indexOf('close com.tvweb.wakefocus') !== -1, 'then closed by the server');
        assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'Home still open');
        home.disable(function () { done(); });
      });
    });
  });
});

step('a blank window not loaded at the wake is launched twice', function (done) {
  start(null, webos11());
  home.enable(function () {
    foreground(LG_HOME);
    power(false);
    power(true);
    tv.launched = [];
    tv.events = [];
    wait(300, function () {
      assert.deepEqual(tv.launched, ['com.tvweb.wakefocus'], 'launched once');
      wait(1000, function () {
        assert.deepEqual(tv.launched, ['com.tvweb.wakefocus', 'com.tvweb.wakefocus'], 'and again, which brings its window up');
        wait(300, function () {
          assert.ok(tv.events.indexOf('close com.tvweb.wakefocus') !== -1, 'then closed');
          home.disable(function () { done(); });
        });
      });
    });
  });
});

step('an app opened after the wake cancels the blank window', function (done) {
  start(null, webos11());
  home.enable(function () {
    home.setLayout({ remoteWakeFix: 'focus' }, function () {
      foreground(LG_HOME);
      power(false);
      power(true);
      foreground('netflix');
      tv.launched = [];
      wait(1200, function () {
        assert.deepEqual(tv.launched, [], 'nothing else opened since');
        home.disable(function () { done(); });
      });
    });
  });
});

step('on webOS 11, an app opened after the wake, or a switch-off, cancels it; other webOS never does it', function (done) {
  start({ remoteWakeFix: 'reopen', remoteWakeFixSettled: true }, webos11());
  home.enable(function () {
    foreground(LG_HOME);
    power(false);
    power(true);
    foreground('netflix');
    wait(4500, function () {
      assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'an app opened since');
      foreground(LG_HOME);
      power(false);
      power(true);
      power(false);
      wait(4500, function () {
        assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'switched off again');
        home.disable(function () {
          start(null);
          home.enable(function () {
            foreground(LG_HOME);
            power(false);
            power(true);
            wait(4500, function () {
              assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'webOS 9');
              home.disable(function () { done(); });
            });
          });
        });
      });
    });
  });
});

step('an input picked on the view just after a wake is kept: Home is neither reopened under it nor opened over it', function (done) {
  start(null, webos11());
  tv.settings.homeAutoLaunch = 'on';
  tv.devices = [{ id: 'HDMI_4', label: 'HDMI 4', hdmiPlugIn: true, subList: [] }];
  home.enable(function () {
    foreground(LG_HOME);
    home.beat({ focused: true, visible: 'visible' });
    powerState('Active');
    powerState('Active Standby');
    power(false);
    wait(20, function () {
      powerState('Active');
      power(true);
      tv.launched = [];
      // As on a C6 (webOS 11.1): picked 4 s after the wake, while LG's Home is still in front.
      wait(3900, function () {
        home.open({ kind: 'dev', id: 'hdmi4' }, function (r) {
          assert.ok(r.ok, r.error);
          wait(300, function () {
            foreground('com.webos.app.hdmi4');
            wait(3000, function () {
              assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'not closed under the launch');
              assert.strictEqual(tv.launched.indexOf(LG_HOME), -1, 'not opened over the input');
              home.disable(function () { done(); });
            });
          });
        });
      });
    });
  });
});

step('a view that stops beating in standby is left alone', function (done) {
  start(null);
  home.enable(function () {
    foreground(LG_HOME);
    assert.strictEqual(home.beat().screenOff, false, 'awake before standby');
    power(false);
    assert.strictEqual(home.beat().screenOff, true, 'heartbeat flags standby even after powerChanged already ran');
    wait(10500, function () {
      assert.deepEqual(tv.launched, []);
      power(true);
      assert.strictEqual(home.beat().screenOff, false, 'cleared again on wake');
      home.disable(function () { done(); });
    });
  });
});

step('a healthy view is replaced by LG\'s Home if its heartbeats later stop', function (done) {
  start(null);
  home.enable(function () {
    foreground('netflix');
    foreground(LG_HOME);
    // Beats within the grace period: left alone.
    wait(1000, function () { home.beat(); });
    wait(10500, function () {
      assert.deepEqual(tv.launched, []);
      wait(1000, function () {
        assert.deepEqual(tv.launched, [LG_HOME]);
        assert.strictEqual(tv.samType, 'native');
        assert.strictEqual(home.enabled(), true, 'still switched on');
        done();
      });
    });
  });
});

// A 75QNED80ARA (webOS 10.3.2) with Quick Start+ on: the heartbeat check, held
// up by a deep suspend, fired as the TV resumed, before the view could beat,
// and LG's Home took over (#1277). The grace periods are shortened here.
step('a heartbeat check held up by a suspend waits for the view, and a real hang still falls back', function (done) {
  var clock = Date.now();
  start(null, { now: function () { return clock; }, beatGraceMs: 100, firstBeatGraceMs: 200 });
  home.enable(function () {
    foreground(LG_HOME);
    home.beat();
    tv.launched = [];
    clock += 300000;   // five minutes asleep, none of it on the timer's clock
    wait(150, function () {
      assert.deepEqual(tv.launched, [], 'waking is not a hang');
      assert.ok(taken(), 'Glasshouse Home keeps its place');
      wait(250, function () {
        assert.deepEqual(tv.launched, [LG_HOME], 'with no beat after the wake, it is one');
        done();
      });
    });
  });
});

// A G5 (webOS 11.2.0): the view missed a beat as the screen saver ended, and
// LG's Home took over (#1549). The grace periods are shortened here.
step('the end of the screen saver gives the view a first beat\'s wait, and a real hang still falls back', function (done) {
  start(null, { beatGraceMs: 100, firstBeatGraceMs: 300 });
  home.enable(function () {
    foreground(LG_HOME);
    powerState('Active');
    home.beat();
    powerState('Screen Saver');
    wait(60, function () {
      home.beat();
      tv.launched = [];
      powerState('Active');   // a check left from the last beat would fire in 100 ms
      wait(200, function () {
        assert.deepEqual(tv.launched, [], 'slow to beat as the saver ends is not a hang');
        assert.ok(taken(), 'Glasshouse Home keeps its place');
        wait(250, function () {
          assert.deepEqual(tv.launched, [LG_HOME], 'with no beat after the saver, it is one');
          done();
        });
      });
    });
  });
});

// A C2 (webOS 10.3.1): the view sent no beats under the screen saver, and
// LG's Home, opened as if it had hung, ended the screen saver (#1605).
step('a view silent under the screen saver is not a hang, and one still silent after it is', function (done) {
  start(null, { beatGraceMs: 100, firstBeatGraceMs: 300 });
  home.enable(function () {
    foreground(LG_HOME);
    powerState('Active');
    home.beat();
    tv.launched = [];
    powerState('Screen Saver');
    wait(350, function () {
      assert.deepEqual(tv.launched, [], 'no beats under the screen saver is not a hang');
      assert.ok(taken(), 'Glasshouse Home keeps its place');
      powerState('Active');
      wait(200, function () {
        assert.deepEqual(tv.launched, [], 'the end of the screen saver gives a first beat\'s wait');
        wait(250, function () {
          assert.deepEqual(tv.launched, [LG_HOME], 'with no beat after the saver, it is one');
          done();
        });
      });
    });
  });
});

step('switching the screen off ends the heartbeat check', function (done) {
  start(null, { beatGraceMs: 100, firstBeatGraceMs: 200 });
  home.enable(function () {
    foreground(LG_HOME);
    home.beat();
    tv.launched = [];
    power(false);
    power(true);   // on again at once: a check left from before would fire in 100 ms
    wait(250, function () {
      assert.deepEqual(tv.launched, [], 'no check carried over the switch-off');
      done();
    });
  });
});

step('the weather Home Assistant pushes is kept across a restart, capped, hidden once stale and cleared by an empty push', function (done) {
  var clock = Date.now();
  var opts = { now: function () { return clock; } };
  start(null, opts);
  home.setWeather('not json');
  home.setWeather('{"condition":"sunny"}');
  assert.strictEqual(home.beat().weather, null, 'nothing shown without a numeric temperature');
  home.setWeather(JSON.stringify({ condition: 'rainy', temp: 9.6, city: '  Glasgow   ' + new Array(60).join('x') }));
  var w = home.beat().weather;
  assert.strictEqual(w.condition, 'rainy');
  assert.strictEqual(w.temp, 9.6);
  assert.strictEqual(w.city.indexOf('Glasgow x'), 0, 'spaces folded');
  assert.strictEqual(w.city.length, 40, 'capped');
  assert.deepEqual([w.unit, w.high, w.low, w.rain], [null, null, null, null], 'Home Assistant gives nothing of the day');
  // A restart reads it back from home-weather.json.
  home.init(lastInit);
  home.weather(function (r) {
    assert.strictEqual(r.ok, true, 'kept across a restart');
    assert.strictEqual(r.temp, 9.6);
    clock += 3 * 3600000 + 1000;
    assert.strictEqual(home.beat().weather, null, 'stale after 3 h');
    clock -= 3 * 3600000 + 1000;
    home.setWeather('');
    assert.strictEqual(home.beat().weather, null, 'an empty push clears it');
    home.init(lastInit);
    assert.strictEqual(home.beat().weather, null, 'and it stays cleared after a restart');
    assert.strictEqual(home.layout().weather, 'ha', 'Home Assistant until another source is chosen');
    home.setWeather(JSON.stringify({ condition: 'rainy', temp: 9.6 }));
    // An older dashboard's switch still works.
    home.setLayout({ showWeather: false }, function (r2) {
      assert.strictEqual(r2.layout.weather, 'off');
      assert.strictEqual(home.beat().weather, null, 'off hides what was pushed');
      home.init(lastInit);
      assert.strictEqual(home.layout().weather, 'off', 'and saved');
      done();
    });
  });
});

step('the info lines Home Assistant pushes are capped, kept across a restart and cleared by an empty push', function (done) {
  start({ enabled: false, info: 'ha' }, { mqttOn: function () { return true; } });
  home.setHomeInfo('not json');
  home.setHomeInfo('{"label":"one"}');
  assert.deepEqual(home.beat().info, [], 'nothing shown from a push that is not a list');
  var long = new Array(60).join('x');
  home.setHomeInfo(JSON.stringify([
    { icon: 'mdi:trash-can', label: '  Bin   1 ', value: 'in 4 days' },
    { icon: 'mail', label: long, value: 2 },
    { label: '', value: '' },
    { label: 'c' }, { label: 'd' }, { label: 'e' }
  ]));
  var lines = home.beat().info;
  assert.strictEqual(lines.length, 4, 'four at most, empty ones left out');
  assert.deepEqual(lines[0], { icon: 'trash-can', label: 'Bin 1', value: 'in 4 days' }, 'mdi: dropped, spaces folded');
  assert.strictEqual(lines[1].label.length, 32, 'labels capped');
  assert.strictEqual(lines[1].value, '2', 'a number shown as text');
  home.init(lastInit);
  home.info(function (r) {
    assert.strictEqual(r.lines.length, 4, 'kept across a restart');
    home.setHomeInfo('{"items":[{"label":"Post","value":"Friday"}]}');
    assert.deepEqual(home.beat().info, [{ icon: '', label: 'Post', value: 'Friday' }], 'a list under items is read too');
    home.setHomeInfo('');
    assert.deepEqual(home.beat().info, [], 'an empty push clears them');
    home.init(lastInit);
    assert.deepEqual(home.beat().info, [], 'and they stay cleared after a restart');
    done();
  });
});

step('lines from entities chosen on the dashboard are read through Home Assistant, at most every 30 seconds, and kept when a read fails', function (done) {
  var clock = Date.now();
  var reads = [];
  var answer = {
    'sensor.bin_1': { state: 'on 25-Nov-2026', attributes: { friendly_name: 'Bin 1', next_date: '2026-11-25T00:00:00+01:00', icon: 'mdi:trash-can' } },
    'sensor.visc': { state: '14.58', attributes: { friendly_name: 'Viscaria', unit_of_measurement: 'SEK', device_class: 'monetary' } }
  };
  var ha = {
    configured: function () { return true; },
    readMany: function (ids, cb) {
      reads.push(ids.slice());
      var out = {};
      ids.forEach(function (id) { if (answer[id]) out[id] = answer[id]; });
      cb({ ok: true, entities: out, errors: {} });
    }
  };
  var mqtt = true;
  start(null, { now: function () { return clock; }, haEntity: ha, mqttOn: function () { return mqtt; } });
  assert.strictEqual(home.layout().info, 'entities', 'entities unless chosen otherwise');
  home.setLayout({ infoLines: [
    { entity: 'sensor.bin_1', attribute: 'next_date', label: 'Bin 1', before: 'collected' },
    { entity: 'SENSOR.VISC' },
    { entity: 'not an entity' },
    { entity: 'sensor.a' }, { entity: 'sensor.b' }, { entity: 'sensor.c' }
  ] }, function (r) {
    assert.strictEqual(r.layout.infoLines.length, 4, 'four at most, a malformed one left out');
    assert.strictEqual(r.layout.infoLines[1].entity, 'sensor.visc', 'lower-cased');
    home.info(function (i1) {
      assert.deepEqual(reads, [['sensor.bin_1', 'sensor.visc', 'sensor.a', 'sensor.b']]);
      var lines = i1.lines.length ? i1.lines : home.beat().info;
      assert.deepEqual(lines[0], { icon: 'trash-can', label: 'Bin 1', before: 'collected', v: '2026-11-25T00:00:00+01:00', unit: '' }, 'the attribute, without a unit');
      assert.deepEqual(lines[1], { icon: 'cash', label: 'Viscaria', before: '', v: '14.58', unit: 'SEK' }, 'its name and unit, an icon from its class');
      assert.strictEqual(lines[2].v, '', 'an entity Home Assistant does not have reads empty');
      home.info(function () {});
      assert.strictEqual(reads.length, 1, 'not read again within 30 seconds');
      clock += 31000;
      answer = {};
      home.info(function () {});
      assert.strictEqual(reads.length, 2, 'read again after 30 seconds');
      assert.strictEqual(home.beat().info[1].v, '14.58', 'a failed read keeps the line as it was');
      home.setLayout({ info: 'off' }, function () {
        assert.deepEqual(home.beat().info, [], 'off shows none');
        home.setLayout({ info: 'ha' }, function () {
          home.setHomeInfo(JSON.stringify([{ label: 'Pushed', value: 'x' }]));
          assert.strictEqual(home.beat().info[0].label, 'Pushed', 'Home Assistant\'s pushes shown while chosen');
          mqtt = false;
          assert.deepEqual(home.beat().info, [], 'not once MQTT is no longer set up');
          home.status(function (st) {
            assert.deepEqual(st.haLines, { api: true, mqtt: false }, 'the dashboard is told which sources can work');
            done();
          });
        });
      });
    });
  });
});

step('lines from entities are read at each heartbeat while Home Assistant pushes changes, and every 30 seconds without', function (done) {
  var clock = Date.now();
  var reads = 0;
  var connected = true;
  var ha = {
    configured: function () { return true; },
    status: function () { return { updateMode: 'websocket', wsConnected: connected }; },
    readMany: function (ids, cb) {
      reads++;
      cb({ ok: true, entities: { 'sensor.pump': { state: 'read ' + reads, attributes: {} } }, errors: {} });
    }
  };
  start({ enabled: true, info: 'entities', infoLines: [{ entity: 'sensor.pump' }] },
    { webosVersion: '11.2.0', now: function () { return clock; }, haEntity: ha });
  foreground('com.webos.app.home');
  assert.strictEqual(home.beat().info[0].v, 'read 1');
  clock += 5000;
  assert.strictEqual(home.beat().info[0].v, 'read 2', 'the next heartbeat, 5 seconds on');
  connected = false;
  clock += 5000;
  assert.strictEqual(home.beat().info[0].v, 'read 2', 'not while each read is a request');
  clock += 26000;
  assert.strictEqual(home.beat().info[0].v, 'read 3');
  done();
});

step('webOS 11 running Home from the start copy, with nothing mounted: a heartbeat still reads the lines again', function (done) {
  var clock = Date.now();
  var reads = 0;
  var ha = {
    configured: function () { return true; },
    readMany: function (ids, cb) {
      reads++;
      cb({ ok: true, entities: { 'sensor.pump': { state: 'read ' + reads, attributes: {} } }, errors: {} });
    }
  };
  start({ enabled: true, info: 'entities', infoLines: [{ entity: 'sensor.pump' }] },
    { webosVersion: '11.2.0', now: function () { return clock; }, haEntity: ha });
  assert.strictEqual(home.viewInFront(), false, 'nothing mounted');
  foreground('com.webos.app.home');
  assert.strictEqual(home.beat().info[0].v, 'read 1');
  clock += 31000;
  assert.strictEqual(home.beat().info[0].v, 'read 2', 'read again after 30 seconds');
  clock += 31000;
  foreground('netflix');
  home.beat();
  assert.strictEqual(reads, 2, 'not while another app is in front');
  done();
});

step('the order beside the clock: weather, lines and board unless chosen, each once', function (done) {
  start();
  assert.deepEqual(home.layout().topOrder, ['weather', 'info', 'board'], 'as before unless chosen');
  assert.deepEqual(home.normalise({ topOrder: ['info', 'weather'] }).topOrder, ['info', 'weather', 'board'],
    'one left out goes after those saved');
  assert.deepEqual(home.normalise({ topOrder: ['board', 'board', 'clock', 7] }).topOrder, ['board', 'weather', 'info'],
    'nothing twice, and nothing unknown');
  assert.deepEqual(home.normalise({ topOrder: 'info' }).topOrder, ['weather', 'info', 'board']);
  home.setLayout({ topOrder: ['info', 'weather', 'board'] }, function (r) {
    assert.ok(r.ok, 'saved');
    assert.deepEqual(home.layout().topOrder, ['info', 'weather', 'board'], 'kept as chosen');
    done();
  });
});

step('the board: off unless chosen, or a board Home Assistant pushes while MQTT is set up', function (done) {
  var clock = Date.now();
  var mqtt = true;
  start(null, { now: function () { return clock; }, mqttOn: function () { return mqtt; } });
  assert.strictEqual(home.layout().board, 'off', 'off unless chosen');
  assert.strictEqual(home.normalise({ board: 'scores' }).board, 'off', 'no other source');
  assert.strictEqual(home.layout().news, false, 'the news strip is off unless chosen');
  assert.deepEqual(home.normalise({ news: true, newsFeeds: [{ url: 'https://svt.example/rss', name: 'SVT' }, { url: 'nope' }] }).newsFeeds,
    [{ url: 'https://svt.example/rss', name: 'SVT' }], 'only http and https feeds');
  assert.strictEqual(home.beat().news, null, 'no headlines with the strip off');
  assert.strictEqual(home.layout().boardStrip, false, 'the board stays beside the lines unless chosen');
  assert.strictEqual(home.normalise({ boardStrip: 'yes' }).boardStrip, false);
  assert.strictEqual(home.normalise({ boardStrip: true }).boardStrip, true);
  assert.strictEqual(home.layout().newsSpeed, 'slow', 'slow unless chosen');
  assert.strictEqual(home.normalise({ newsSpeed: 'warp' }).newsSpeed, 'slow');
  assert.strictEqual(home.normalise({ newsSpeed: 'fast' }).newsSpeed, 'normal', 'fast is no longer offered');
  assert.strictEqual(home.layout().newsStyle, 'flip', 'one headline at a time unless chosen');
  assert.strictEqual(home.normalise({ newsStyle: 'scroll' }).newsStyle, 'scroll');
  assert.strictEqual(home.newsFlipMs(), 8000, 'each headline for 8 s at the slow speed');
  assert.strictEqual(home.newsSpeed(), 60, 'pixels a second for the News screen saver');
  home.setLayout({ board: 'ha' }, function () {
    var lines = [];
    for (var i = 0; i < 25; i++) lines.push({ label: 'Team ' + i, value: "67'" });
    home.setHomeBoard(JSON.stringify({ title: 'Football today', minutes: 10, lines: lines }));
    var pushed = home.beat().board;
    assert.strictEqual(pushed.title, 'Football today');
    assert.strictEqual(pushed.lines.length, 20, 'twenty at most');
    mqtt = false;
    assert.strictEqual(home.beat().board, null, 'not shown once MQTT is not set up');
    mqtt = true;
    clock += 10 * 60000 + 1000;
    assert.strictEqual(home.beat().board, null, 'a pushed board goes once its minutes are up');
    home.setHomeBoard(JSON.stringify({ title: 'x', lines: [] }));
    home.setHomeBoard('');
    assert.strictEqual(home.beat().board, null, 'an empty push takes it away');
    done();
  });
});

step('the news strip: the headlines as last read, with the strip on and feeds given', function (done) {
  var refreshed = [];
  var newsFake = {
    refresh: function (feeds) { refreshed.push(feeds.length); },
    cached: function (feeds) { return { ok: true, items: [{ source: 'SVT', title: 'Rubrik' }], feeds: feeds }; }
  };
  start(null, { news: newsFake });
  assert.strictEqual(home.beat().news, null, 'off');
  home.setLayout({ news: true }, function () {
    assert.strictEqual(home.beat().news, null, 'on, but no feeds');
    home.setLayout({ newsFeeds: [{ url: 'https://svt.example/rss', name: '' }] }, function (r) {
      assert.deepEqual(r.layout.newsFeeds, [{ url: 'https://svt.example/rss', name: '' }]);
      assert.deepEqual(home.beat().news, [{ source: 'SVT', title: 'Rubrik' }]);
      assert.deepEqual(home.newsFeeds(), [{ url: 'https://svt.example/rss', name: '' }], 'shared with the News screen saver');
      home.info(function (i) {
        assert.deepEqual(i.news, [{ source: 'SVT', title: 'Rubrik' }]);
        assert.ok(refreshed.length >= 1, 'feeds due a read are fetched');
        done();
      });
    });
  });
});

step('a Weather switch saved off before the source choice stays off', function (done) {
  start({ enabled: false, showWeather: false });
  assert.strictEqual(home.layout().weather, 'off');
  start({ enabled: false, showWeather: true });
  assert.strictEqual(home.layout().weather, 'ha');
  done();
});

step('weather from the internet: asked for only with a place and the screen on, then every 30 minutes', function (done) {
  var clock = Date.now();
  var asked = [];
  var reply = { condition: 'cloudy', temp: 9.7, unit: 'C', high: 12, low: 0, rain: 35 };
  var weather = {
    current: function (place, cb) { asked.push(place.name); cb(reply ? null : new Error('offline'), reply); },
    search: function (q, lang, cb) { cb(null, [{ name: q, lat: 1, lon: 2 }]); }
  };
  var glasgow = { name: 'Glasgow', admin: 'Scotland', country: 'United Kingdom', countryCode: 'gb', lat: 55.86517, lon: -4.25763 };
  start(null, { now: function () { return clock; }, weather: weather, weatherWakeMs: 0 });
  home.setLayout({ weather: 'internet' }, function (r) {
    assert.strictEqual(r.layout.weatherPlace, null);
    wait(20, function () {
      assert.deepEqual(asked, [], 'nothing asked without a place');
      home.setLayout({ weatherPlace: glasgow }, function (r2) {
        assert.deepEqual(r2.layout.weatherPlace, { name: 'Glasgow', admin: 'Scotland', country: 'United Kingdom',
          countryCode: 'GB', lat: 55.8652, lon: -4.2576 }, 'kept to four decimals');
        wait(20, function () {
          assert.deepEqual(asked, ['Glasgow'], 'asked once the place is chosen');
          assert.deepEqual(home.beat().weather, { condition: 'cloudy', temp: 9.7, city: 'Glasgow', source: 'internet',
            unit: 'C', high: 12, low: 0, rain: 35 });
          home.weatherPlaces('Glas', 'en', function (found) {
            assert.strictEqual(found.ok, true);
            assert.strictEqual(found.places[0].name, 'Glas');
            // Home Assistant's pushes are not shown while the internet is chosen.
            home.setWeather(JSON.stringify({ condition: 'sunny', temp: 20 }));
            assert.strictEqual(home.beat().weather.temp, 9.7);
            // A save asks again only once the last reply is 30 minutes old.
            clock += 29 * 60000;
            home.setLayout({ weather: 'internet' }, function () {
              wait(20, function () {
                assert.deepEqual(asked, ['Glasgow'], 'not again within 30 minutes');
                clock += 2 * 60000;
                power(false);
                home.setLayout({ weather: 'internet' }, function () {
                  wait(20, function () {
                    assert.deepEqual(asked, ['Glasgow'], 'not while the screen is off');
                    home.init(lastInit);
                    assert.strictEqual(home.beat().weather.temp, 9.7, 'kept across a restart');
                    power(false);
                    reply = null;
                    power(true);
                    wait(20, function () {
                      assert.deepEqual(asked, ['Glasgow', 'Glasgow'], 'asked once the screen is on again');
                      assert.strictEqual(home.beat().weather.temp, 9.7, 'a failure keeps the last weather');
                      clock += 3 * 3600000;
                      assert.strictEqual(home.beat().weather, null, 'stale after 3 h');
                      home.setLayout({ weather: 'ha' }, function () {
                        home.setWeather(JSON.stringify({ condition: 'sunny', temp: 20 }));
                        assert.strictEqual(home.beat().weather.temp, 20, 'Home Assistant\'s again');
                        done();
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

step('the temperature in Celsius or Fahrenheit, whichever unit it came in', function (done) {
  var weather = {
    current: function (place, cb) { cb(null, { condition: 'cloudy', temp: 9.7, unit: 'C', high: 12, low: 0, rain: 35 }); },
    search: function (q, lang, cb) { cb(null, []); }
  };
  function shown() { var w = home.beat().weather; return [w.temp, w.unit, w.high, w.low, w.rain]; }
  start(null, { weather: weather, weatherWakeMs: 0 });
  home.setLayout({ weather: 'internet', weatherPlace: { name: 'Glasgow', countryCode: 'GB', lat: 55.9, lon: -4.3 } }, function (r) {
    assert.strictEqual(r.layout.weatherUnit, 'auto');
    wait(20, function () {
      assert.deepEqual(shown(), [9.7, 'C', 12, 0, 35]);
      home.setLayout({ weatherUnit: 'F' }, function (r2) {
        assert.strictEqual(r2.layout.weatherUnit, 'F');
        assert.deepEqual(shown(), [49.5, 'F', 53.6, 32, 35], 'converted at once, with nothing asked again');
        assert.deepEqual(shown(), [49.5, 'F', 53.6, 32, 35], 'and only once');
        home.setLayout({ weatherUnit: 'K' }, function (r3) {
          assert.strictEqual(r3.layout.weatherUnit, 'F', 'another unit is not kept');
          home.setLayout({ weather: 'ha' }, function () {
            home.setWeather(JSON.stringify({ condition: 'sunny', temp: 20 }));
            assert.deepEqual(shown(), [20, null, null, null, null], 'as sent where Home Assistant names no unit');
            home.setWeather(JSON.stringify({ condition: 'sunny', temp: 20, unit: '\u00b0C' }));
            assert.deepEqual(shown(), [68, 'F', null, null, null]);
            home.setLayout({ weatherUnit: 'C' }, function () {
              home.setWeather(JSON.stringify({ condition: 'sunny', temp: 68, unit: '\u00b0F' }));
              assert.deepEqual(shown(), [20, 'C', null, null, null]);
              home.init(lastInit);
              assert.deepEqual(shown(), [20, 'C', null, null, null], 'kept across a restart');
              home.setWeather('');
              done();
            });
          });
        });
      });
    });
  });
});

step('where the TV can neither nudge nor blockSystemApp, Glasshouse Home never falls back to restarting sam', function (done) {
  start(null);
  tv.rescanAbsent = true;
  home.enable(function (r) {
    assert.strictEqual(r.ok, false, 'takeover refuses when sam cannot reread');
    assert.strictEqual(tv.events.indexOf('restart'), -1, 'never falls back to restarting sam on enable');
    assert.strictEqual(taken(), false, 'LG Home stays in place');

    // Also when switching off after an active takeover: unmounts cleanly, never restarts sam.
    tv.rescanAbsent = false;
    home.enable(function (rOn) {
      assert.ok(rOn.ok, rOn.error);
      tv.events = [];
      tv.rescanAbsent = true;
      home.disable(function (rOff) {
        assert.strictEqual(rOff.ok, false, 'reports that sam did not take LG Home back');
        assert.strictEqual(tv.events.indexOf('restart'), -1, 'never restarts sam on disable');
        assert.strictEqual(fs.realpathSync(appDir), fs.realpathSync(lgFiles), 'bind-mount removed cleanly');
        tv.rescanAbsent = false;
        home.disable(function (rClean) {
          assert.ok(rClean.ok, rClean.error);
          done();
        });
      });
    });
  });
});

step('on webOS 3 to 6 the app is refreshed only once it is not in front, since a reinstall closes it', function (done) {
  var actions = [];
  var install = function (action, cb) { actions.push(action); cb({ ok: true, refreshed: true }); };
  start(null, { webosVersion: '4.4.3', appRefreshRetryMs: 20, installApp: install });
  tv.front = OLD_APP;
  home.refreshApp();
  wait(80, function () {
    assert.deepEqual(actions, [], 'not while it is the screen in front');
    tv.front = 'com.webos.app.hdmi2';
    foreground('com.webos.app.hdmi2');
    until(function () { return actions.length; }, 500, function () {
      assert.deepEqual(actions, ['refresh'], 'once, as soon as something else is in front');
      wait(60, function () {
        assert.deepEqual(actions, ['refresh'], 'and not again');
        start(null, { installApp: install });
        home.refreshApp();
        wait(20, function () {
          assert.deepEqual(actions, ['refresh'], 'on webOS 9 Home has no app of its own to refresh');
          done();
        });
      });
    });
  });
});

// A B4 (webOS 10.3.2) with an app in front: Home ended the screen saver and
// opened nothing, and LG's Home opened over the app 20 s later (#1377).
step('a Home press that only ends the screen saver opens nothing, however tvpowerd orders it', function (done) {
  start({ enabled: true });
  home.start(function () {
    foreground('org.jellyfin.webos');
    powerState('Screen Saver');
    tv.launched = [];
    home.homeKey(true);
    powerState('Active');   // tvpowerd, 170 ms after the button
    home.homeKey(false);
    wait(25000, function () {
      assert.deepEqual(tv.launched, [], 'nothing opened over the app');
      assert.ok(taken(), 'Glasshouse Home keeps LG\'s Home\'s place');
      // The screen saver's end reported before the key is read.
      powerState('Screen Saver');
      powerState('Active');
      home.homeKey(true);
      home.homeKey(false);
      wait(25000, function () {
        assert.deepEqual(tv.launched, [], 'nor when the power change comes first');
        // Long after the screen saver, a press over the app is a Home press as before.
        home.homeKey(true);
        home.homeKey(false);
        wait(25000, function () {
          assert.ok(tv.launched.indexOf(LG_HOME) !== -1, 'with no view opening, LG\'s Home is opened as before');
          home.disable(function () { done(); });
        });
      });
    });
  });
});

// #1412: an A2 (webOS 7.3.0) took Glasshouse Home only through a sam restart,
// and lost it when 0.145.0 stopped restarting sam.
step('on webOS 7, where sam takes neither the nudge nor a block and release, Glasshouse Home takes its place through a restart', function (done) {
  start(null, { webosVersion: '7.3.0' });
  tv.rescanAbsent = true;
  home.enable(function (r) {
    assert.ok(r.ok, r.error);
    assert.ok(tv.events.indexOf('restart') !== -1, 'sam restarted as the last way');
    assert.ok(taken(), 'Glasshouse Home has LG\'s Home\'s place');
    tv.events = [];
    home.disable(function (d) {
      assert.ok(d.ok, d.error);
      assert.ok(tv.events.indexOf('restart') !== -1, 'and restarted to give it back');
      assert.strictEqual(taken(), false, 'LG\'s Home has its place again');
      done();
    });
  });
});

// #1408: Nuvio on a 55NANO756PR (webOS 6.5.3) had LG's loading screen up for
// 6.5 s, and the view, beating no more behind it, was opened again over it.
step('an app opened from the view has time to start before the hidden view counts as hung', function (done) {
  start({ enabled: true });
  home.start(function () {
    foreground(LG_HOME);
    home.beat();
    tv.windows = [];   // the app's loading screen: no card window yet
    tv.launched = [];
    home.open({ kind: 'app', id: 'netflix' }, function (r) {
      assert.ok(r.ok, r.error);
      wait(12000, function () {
        assert.deepEqual(tv.launched, ['netflix'], 'nothing opened over the app while it starts');
        foreground('netflix');
        wait(40000, function () {
          assert.deepEqual(tv.launched, ['netflix'], 'and nothing once it is in front');
          // An app that never comes up: the view is checked once the grace is over.
          foreground(LG_HOME);
          home.beat();
          home.open({ kind: 'app', id: 'cdp-30' }, function (r2) {
            assert.ok(r2.ok, r2.error);
            tv.launched = [];
            wait(45000, function () {
              assert.ok(tv.launched.length > 0, 'past the grace, a view that stays silent is opened again');
              home.disable(function () { done(); });
            });
          });
        });
      });
    });
  });
});

step('custom HDMI input names apply to catalogue, now and portName, and clear on empty string', function (done) {
  var notified = 0;
  start(null, { onDeviceNames: function () { notified++; } });
  tv.devices = [
    { id: 'HDMI_1', label: 'HDMI 1', connected: true, hdmiPlugIn: false },
    { id: 'HDMI_2', label: 'STEREO 70s', connected: true, hdmiPlugIn: true, lastUniqueId: 8, subList: [
      { id: 'SIMPLINK', depth: 1, physicalAddress: 8192, uniqueId: 5, osdName: 'STEREO 70s' },
      { id: 'SIMPLINK', depth: 2, physicalAddress: 9216, uniqueId: 8, osdName: 'PlayStation 5' }
    ] },
    { id: 'HDMI_3', label: 'Apple TV', connected: true, hdmiPlugIn: true, subList: [
      { id: 'SIMPLINK', depth: 1, uniqueId: 4, osdName: 'Apple TV' }
    ] }
  ];
  foreground('com.webos.app.hdmi2');
  home.setLayout({ deviceNames: { 'hdmi2:stereo-70s': 'AVR', 'hdmi2:playstation-5': 'Living Room PS5', 'hdmi3:apple-tv': 'Stream Box' } }, function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(notified, 1, 'notified on change');
    assert.deepEqual(r.layout.deviceNames, { 'hdmi2:stereo-70s': 'AVR', 'hdmi2:playstation-5': 'Living Room PS5', 'hdmi3:apple-tv': 'Stream Box' });
    assert.strictEqual(home.portName('hdmi3', tv.devices[2]), 'Stream Box', 'single SIMPLINK device renames the port');
    assert.strictEqual(home.portName('hdmi2', tv.devices[1]), null, 'multi-device port keeps its own name');
    home.catalogue(function (c) {
      var byId = {};
      c.devices.forEach(function (d) { byId[d.id] = d; });
      assert.strictEqual(byId['hdmi2:playstation-5'].name, 'Living Room PS5');
      assert.strictEqual(byId['hdmi2:playstation-5'].defaultName, 'PlayStation 5');
      assert.strictEqual(byId['hdmi2:playstation-5'].via, 'AVR', 'parent receiver rename carries into via');
      home.now(function (n) {
        assert.strictEqual(n.title, 'Living Room PS5');
        assert.strictEqual(n.via, 'AVR');
        home.setLayout({ deviceNames: { 'hdmi2:playstation-5': '' } }, function (r2) {
          assert.ok(r2.ok);
          assert.strictEqual(notified, 2);
          assert.strictEqual(r2.layout.deviceNames['hdmi2:playstation-5'], undefined, 'empty string removes override');
          home.catalogue(function (c2) {
            var ps5 = c2.devices.filter(function (d) { return d.id === 'hdmi2:playstation-5'; })[0];
            assert.strictEqual(ps5.name, 'PlayStation 5');
            assert.strictEqual(ps5.defaultName, undefined);
            done();
          });
        });
      });
    });
  });
});

step('media servers, USB drives, AirPlay, Screen Share and All Inputs appear in inputs, rename and open', function (done) {
  start(null);
  tv.airplay = true;
  tv.extraInputApps = {
    'com.webos.app.photovideo': { id: 'com.webos.app.photovideo', title: 'Photo & Video' },
    'com.webos.app.miracast': { id: 'com.webos.app.miracast', title: 'Screen Share' },
    'com.webos.app.inputmgr': { id: 'com.webos.app.inputmgr', title: 'Input Hub' }
  };
  tv.attachedDevices = [
    { deviceId: 'RINCON_MS', deviceName: 'Sonos Media Server', modelDescription: 'Sonos Media Server', ipAddress: '192.168.1.129', deviceType: 'dms' },
    { deviceId: 'LG_SKIP', deviceName: 'Phone', modelDescription: 'LG ThinQ ContentDirectory service', deviceType: 'dms' },
    { deviceId: 'USB1', deviceName: 'SanDisk USB', deviceType: 'usb' }
  ];
  home.setLayout({ deviceNames: { 'dms:rincon-ms': 'Sonos Era 300' } }, function (lr) {
    assert.ok(lr.ok);
    home.catalogue(function (c0) {
      var byId0 = {};
      c0.devices.forEach(function (d) { byId0[d.id] = d; });
      assert.strictEqual(byId0['dms:rincon-ms'], undefined, 'media servers are hidden by default');
      assert.strictEqual(byId0['usb:usb1'].kind, 'usb');
      assert.strictEqual(byId0['airplay'].kind, 'airplay');
      assert.strictEqual(byId0['screenshare'], undefined, 'no Screen Share without Home Hub\'s guide: LG\'s Miracast app closes on its own');
      assert.strictEqual(byId0['allinputs'].appId, 'com.webos.app.inputmgr');
      home.setLayout({ showMediaServers: true }, function (lr2) {
        assert.ok(lr2.ok);
        home.catalogue(function (c) {
          var byId = {};
          c.devices.forEach(function (d) { byId[d.id] = d; });
          assert.strictEqual(byId['dms:lg-skip'], undefined, 'LG ThinQ DMS is filtered out');
          assert.strictEqual(byId['dms:rincon-ms'].name, 'Sonos Era 300');
          assert.strictEqual(byId['dms:rincon-ms'].defaultName, 'Sonos Media Server');
          assert.strictEqual(byId['dms:rincon-ms'].appId, 'com.webos.app.photovideo');
          home.open({ kind: 'dev', id: 'dms:rincon-ms' }, function (r1) {
            assert.ok(r1.ok);
            assert.deepEqual(tv.launches.pop(), { id: 'com.webos.app.photovideo', params: { requestDevice: 'RINCON_MS' } });
            home.open({ kind: 'dev', id: 'airplay' }, function (r2) {
              assert.ok(r2.ok);
              assert.deepEqual(tv.order.slice(-1), ['airplay page']);
              home.open({ kind: 'dev', id: 'allinputs' }, function (r3) {
                assert.ok(r3.ok);
                assert.deepEqual(tv.launches.pop(), { id: 'com.webos.app.inputmgr' });
                done();
              });
            });
          });
        });
      });
    });
  });
});

step('USB drives with long deviceIds stay under 200 chars so reorder, hide, rename and open work', function (done) {
  start(null);
  var longA = 'USB_' + new Array(241).join('a');
  var longB = 'USB_' + new Array(240).join('a') + 'b';
  tv.extraInputApps = { 'com.webos.app.mediadiscovery': { id: 'com.webos.app.mediadiscovery', title: 'Media' } };
  tv.attachedDevices = [
    { deviceId: longA, deviceName: 'SanDisk 3.2Gen1', deviceType: 'usb' },
    { deviceId: longB, deviceName: 'SanDisk 3.2Gen1 B', deviceType: 'usb' }
  ];
  home.catalogue(function (c0) {
    var usbA = c0.devices.filter(function (d) { return d.deviceId === longA; })[0];
    var usbB = c0.devices.filter(function (d) { return d.deviceId === longB; })[0];
    assert.ok(usbA && usbB, 'both USB drives listed');
    assert.strictEqual(usbA.id.indexOf('usb:'), 0);
    assert.ok(usbA.id.length <= 200 && usbB.id.length <= 200, 'ids fit saved list limit');
    assert.notStrictEqual(usbA.id, usbB.id, 'different long suffixes hash distinctly');
    var namesMap = {};
    namesMap[usbA.id] = 'My Flash Drive';
    var nextOrder = [usbA.id].concat(c0.order.dev.filter(function (id) { return id !== usbA.id; }));
    home.setLayout({ order: { dev: nextOrder }, hidden: { dev: [usbA.id] }, deviceNames: namesMap }, function (lr) {
      assert.ok(lr.ok);
      assert.strictEqual(lr.layout.order.dev[0], usbA.id, 'saved order keeps USB drive first');
      assert.deepEqual(lr.layout.hidden.dev, [usbA.id], 'hidden USB id is kept');
      assert.strictEqual(lr.layout.deviceNames[usbA.id], 'My Flash Drive', 'custom name is kept');
      home.catalogue(function (c1) {
        assert.strictEqual(c1.order.dev[0], usbA.id, 'catalogue returns reordered USB drive first');
        var renamed = c1.devices.filter(function (d) { return d.id === usbA.id; })[0];
        assert.strictEqual(renamed.name, 'My Flash Drive');
        assert.strictEqual(renamed.defaultName, 'SanDisk 3.2Gen1');
        home.open({ kind: 'dev', id: usbA.id }, function (or) {
          assert.ok(or.ok);
          assert.deepEqual(tv.launches.pop(), { id: 'com.webos.app.mediadiscovery', params: { requestDevice: longA } });
          home.ejectDrive(usbA.id, function (er) {
            assert.deepEqual(er, { ok: true });
            assert.deepEqual(tv.ejected, [longA], 'by the storage service\'s own id');
            tv.ejectRefused = true;
            home.catalogue(function (after) {
              var left = after.devices.filter(function (d) { return d.kind === 'usb'; }).map(function (d) { return d.id; });
              assert.deepEqual(left, [usbB.id], 'an ejected drive is off the list at once');
            });
            home.ejectDrive(usbB.id, function (refused) {
              assert.deepEqual(refused, { ok: false }, 'a drive in use is reported');
              home.ejectDrive('hdmi1', function (other) {
                assert.strictEqual(other.ok, false, 'only a USB drive in the list');
                assert.strictEqual(tv.ejected.length, 2);
                done();
              });
            });
          });
        });
      });
    });
  });
});

step('Screen Share opens Home Hub\'s guide, where Home Hub has one (#1500, #1502)', function (done) {
  var hubMain = path.join(dir, 'homeconnect-main.js');
  start(null, { homeHubMain: hubMain });
  // After start(), which empties the test's folder.
  fs.writeFileSync(hubMain, 'case"mobileGuide":this.panelIndex=1');
  tv.extraInputApps = {
    'com.webos.app.miracast': { id: 'com.webos.app.miracast', title: 'Screen Share' },
    'com.webos.app.homeconnect': { id: 'com.webos.app.homeconnect', title: 'Home Hub' }
  };
  // Saved, the layout has the lists read again, now with Home Hub.
  home.setLayout({ showMediaServers: false }, function () {
  home.catalogue(function (c) {
    var byId = {};
    c.devices.forEach(function (d) { byId[d.id] = d; });
    assert.strictEqual(byId['screenshare'].appId, 'com.webos.app.homeconnect');
    assert.strictEqual(byId['allinputs'].appId, 'com.webos.app.homeconnect');
    home.open({ kind: 'dev', id: 'screenshare' }, function (r) {
      assert.ok(r.ok, r.error);
      assert.deepEqual(tv.launches.pop(), { id: 'com.webos.app.homeconnect', params: { actionType: 'mobileGuide' } });
      start(null, { homeHubMain: hubMain });
      fs.writeFileSync(hubMain, 'no guide here');
      tv.extraInputApps = { 'com.webos.app.homeconnect': { id: 'com.webos.app.homeconnect', title: 'Home Hub' } };
      home.setLayout({ showMediaServers: false }, function () {
        home.catalogue(function (c2) {
          assert.ok(c2.devices.every(function (d) { return d.id !== 'screenshare'; }), 'not offered where Home Hub has no guide');
          fs.unlinkSync(hubMain);
          done();
        });
      });
    });
  });
  });
});

step('AV and Component inputs are listed beside HDMI and open through their own apps (#1468)', function (done) {
  start(null);
  // As a 32LM637B (webOS 4.5) reports them.
  tv.devices = [
    { id: 'AV_1', label: 'Wii', port: 1, connected: true, appId: 'com.webos.app.externalinput.av1' },
    { id: 'COMP_1', label: 'Component', port: 1, connected: false, appId: 'com.webos.app.externalinput.component' },
    { id: 'HDMI_1', label: 'HDMI 1', port: 1, connected: true, appId: 'com.webos.app.hdmi1' }
  ];
  home.setLayout({ showMediaServers: false }, function () {
    home.catalogue(function (c) {
      var byId = {};
      c.devices.forEach(function (d) { byId[d.id] = d; });
      assert.deepEqual([byId.av1.name, byId.av1.kind, byId.av1.appId, !!byId.av1.unused], ['Wii', 'av', 'com.webos.app.externalinput.av1', false]);
      assert.deepEqual([byId.comp1.kind, byId.comp1.unused], ['component', true], 'nothing plugged into Component');
      assert.ok(byId.hdmi1, 'HDMI as before');
      home.open({ kind: 'dev', id: 'av1' }, function (r) {
        assert.ok(r.ok, r.error);
        assert.deepEqual(tv.launches.pop(), { id: 'com.webos.app.externalinput.av1' });
        assert.strictEqual(names.isInputAppId('com.webos.app.externalinput.av1'), true, 'an input, not an app, when in front');
        done();
      });
    });
  });
});

step('webOS 2 says activate, not connected, for what is plugged in', function (done) {
  start(null, { webosVersion: '2.2.3' });
  // As a 55EG910V (webOS 2.2.3) reports them.
  tv.devices = [
    { id: 'AV_1', label: 'AV2', port: 1, activate: false, appId: 'com.webos.app.externalinput.av2' },
    { id: 'COMP_1', label: 'Component', port: 1, activate: true, appId: 'com.webos.app.externalinput.component' },
    { id: 'HDMI_1', label: 'DVD Player', port: 1, activate: false, appId: 'com.webos.app.hdmi1' },
    { id: 'HDMI_3', label: 'HDMI3', port: 3, activate: true, appId: 'com.webos.app.hdmi3' }
  ];
  var later = JSON.parse(JSON.stringify(tv.devices));
  home.catalogue(function (c) {
    var unused = {};
    c.devices.forEach(function (d) { unused[d.id] = !!d.unused; });
    assert.strictEqual(unused.av1, true, 'nothing plugged into AV2');
    assert.strictEqual(unused.comp1, false);
    assert.strictEqual(unused.hdmi1, true);
    assert.strictEqual(unused.hdmi3, false, 'something plugged into HDMI 3');
    // Never read so on a later version.
    start(null, { webosVersion: '4.4.3' });
    tv.devices = later;
    home.catalogue(function (b8) {
      assert.ok(!b8.devices.some(function (d) { return d.id === 'av1' && d.unused; }));
      done();
    });
  });
});

step('the Input bar remembers one previous source only while enabled', function (done) {
  start(null);
  foreground('player');
  foreground('com.webos.app.hdmi2');
  assert.strictEqual(home.previousInputBarCard(), '');
  home.setLayout({ inputBarPrevious: true }, function (r) {
    assert.strictEqual(r.layout.inputBarPrevious, true);
    assert.strictEqual(home.previousInputBarCard(), '');
    foreground('com.tvweb.settingsbar');
    foreground('player');
    foreground('com.tvweb.home');
    assert.strictEqual(home.previousInputBarCard(), '');
    foreground('player');
    assert.strictEqual(home.previousInputBarCard(), 'com.webos.app.hdmi2');
    foreground('com.webos.app.hdmi2');
    assert.strictEqual(home.previousInputBarCard(), 'player');
    home.setLayout({ excludedRecents: ['player'] }, function () {
      assert.strictEqual(home.previousInputBarCard(), '');
      home.setLayout({ inputBarPrevious: false, excludedRecents: [] }, function () {
        home.setLayout({ inputBarPrevious: true }, function () {
          assert.strictEqual(home.previousInputBarCard(), '');
          done();
        });
      });
    });
  });
});

step('the input bar\'s Switch only on OK is off until switched on, and kept (#1532)', function (done) {
  start(null);
  assert.strictEqual(home.layout().inputBarSwitchOnOk, false);
  (function () {
    home.setLayout({ inputBarSwitchOnOk: true }, function (r) {
      assert.ok(r.ok, r.error);
      assert.strictEqual(r.layout.inputBarSwitchOnOk, true);
      home.setLayout({ inputBarSwitchOnOk: 'yes' }, function (r2) {
        assert.strictEqual(r2.layout.inputBarSwitchOnOk, true, 'only a true or false changes it');
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).inputBarSwitchOnOk, true, 'saved');
        done();
      });
    });
  })();
});

step('a further press closing the input bar is off until switched on, kept, and told of once', function (done) {
  var told = 0;
  start(null, { onInputBarPress: function () { told++; } });
  assert.strictEqual(home.inputBarPressCloses(), false);
  home.setLayout({ inputBarPressCloses: true }, function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.layout.inputBarPressCloses, true);
    assert.strictEqual(home.inputBarPressCloses(), true);
    home.setLayout({ inputBarPressCloses: 'no' }, function (r2) {
      assert.strictEqual(r2.layout.inputBarPressCloses, true, 'only a true or false changes it');
      assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'home.json'), 'utf8')).inputBarPressCloses, true, 'saved');
      assert.strictEqual(told, 1);
      done();
    });
  });
});

step('an input shows the owner\'s own picture, on its port\'s tile whichever ID that has', function (done) {
  start(null);
  var icons = path.join(dir, 'home-icons');
  fs.mkdirSync(icons);
  fs.writeFileSync(path.join(icons, 'tile-input.hdmi1.xbox.png'), 'png');
  fs.writeFileSync(path.join(icons, 'tile-input.hdmi2.playstation-5.png'), 'png');
  fs.writeFileSync(path.join(icons, 'tile-input.tv.png'), 'png');
  tv.channels = ['c1'];
  // Node 0.10 reads the folder's time in whole seconds: one of its own, so the next step's folder is read afresh.
  fs.utimesSync(icons, 1e9, 1e9);
  home.catalogue(function (c) {
    var by = {};
    c.devices.forEach(function (d) { by[d.id] = String(d.picture || '').replace(/&v=.*$/, ''); });
    assert.strictEqual(by.hdmi1, '/api/home/card-icon?name=tile-input.hdmi1.xbox', 'set while its device was listed');
    assert.strictEqual(by['hdmi2:playstation-5'], '/api/home/card-icon?name=tile-input.hdmi2.playstation-5');
    assert.strictEqual(by['hdmi2:stereo-70s'], '', 'the receiver on the same port keeps its icon');
    assert.strictEqual(by.tv, '/api/home/card-icon?name=tile-input.tv', 'the Live TV tile');
    done();
  });
});

step('apps take card icons from the folder by title, or the one chosen, and the switches are kept', function (done) {
  start(null);
  var icons = path.join(dir, 'home-icons');
  fs.mkdirSync(icons);
  ['netflix', 'plex', 'youtube_music', 'shahid', 'lgapp'].forEach(function (n) { fs.writeFileSync(path.join(icons, n + '.png'), 'png'); });
  fs.writeFileSync(path.join(icons, 'tile-cdp-30.png'), 'png');
  assert.strictEqual(home.cardIconPath('tile-../cdp-30'), null);
  fs.writeFileSync(path.join(icons, 'Not An Icon.png'), 'png');
  assert.deepEqual(home.cardIconNames(), ['lgapp', 'netflix', 'plex', 'shahid', 'youtube_music'], 'only names an app title can match');
  assert.strictEqual(home.cardIconFor('net.mbc.shahid-lgapp', ['MBC Shahid']), 'shahid', 'a part of its id its title has');
  assert.strictEqual(home.cardIconFor('com.example.lgapp', ['Other']), null, 'not a part of its id its title lacks');
  assert.strictEqual(home.cardIconPath('plex'), path.join(icons, 'plex.png'));
  assert.strictEqual(home.cardIconPath('../plex'), null, 'nothing outside the folder');
  assert.strictEqual(home.cardIconPath('youtube'), null);
  function cards(c) {
    var out = {};
    c.apps.forEach(function (a) {
      if (a.card) assert.ok(/&v=\d+-\d+$/.test(a.card), 'a replaced icon is fetched again: ' + a.card);
      out[a.id] = a.card ? a.card.replace(/&v=.*$/, '') : null;
    });
    return out;
  }
  home.catalogue(function (c) {
    var tile = c.apps.filter(function (a) { return a.id === 'cdp-30'; })[0];
    assert.ok(tile.customIcon && tile.icon.indexOf('/api/home/card-icon?name=tile-cdp-30&v=') === 0);
    var by = cards(c);
    assert.strictEqual(by.netflix, '/api/home/card-icon?name=netflix', 'by its title');
    assert.strictEqual(by['cdp-30'], '/api/home/card-icon?name=plex', 'by its title, not its id');
    assert.strictEqual(by['youtube.leanback.v4'], null, 'none where no name fits');
    home.setLayout({ appCards: true, appIconFill: true, focusPulse: true, navSound: 'yes', appIcons: { 'youtube.leanback.v4': 'youtube_music', netflix: 'Bad Name' } }, function (r) {
      assert.ok(r.ok, r.error);
      assert.strictEqual(r.layout.appCards, true);
      assert.strictEqual(r.layout.focusPulse, true);
      assert.strictEqual(r.layout.appIconFill, true);
      assert.strictEqual(r.layout.navSound, 'off', 'only a sound Home has');
      assert.strictEqual(r.layout.pointerSound, 'off', 'the pointer follows the keys until chosen');
      assert.strictEqual(fs.existsSync(home.navSoundFile('click').path), true, 'the click ships with Glasshouse');
      assert.strictEqual(fs.existsSync(home.navSoundFile('rollover').path), true);
      assert.strictEqual(home.navSoundFile('own'), null, 'no own sound until one is put on the TV');
      assert.strictEqual(home.navSoundFile('../click'), null);
      assert.strictEqual(r.layout.cardFade, 20, 'the cards fade a fifth by default');
      assert.deepEqual(r.layout.appIcons, { 'youtube.leanback.v4': 'youtube_music' }, 'a name no pack uses is dropped');
      home.catalogue(function (c2) {
        assert.ok(!c2.apps.some(function (a) { return a.customIcon; }), 'wide cards keep their original fallback');
        assert.strictEqual(cards(c2)['youtube.leanback.v4'], '/api/home/card-icon?name=youtube_music', 'the one chosen');
        home.setLayout({ appIcons: { 'youtube.leanback.v4': '' }, cardFade: 0 }, function (r2) {
          assert.deepEqual(r2.layout.appIcons, {}, 'an empty choice goes back to matching by name');
          assert.strictEqual(r2.layout.cardFade, 0, 'solid');
          fs.readdirSync(icons).forEach(function (f) { fs.unlinkSync(path.join(icons, f)); });
          fs.rmdirSync(icons);
          done();
        });
      });
    });
  });
});

step('card icons and the own sound are uploaded and removed from a dashboard', function (done) {
  start(null);
  var EventEmitter = require('events').EventEmitter;
  function bytes(list) { return Buffer.from ? Buffer.from(list) : new Buffer(list); }
  function upload(body, length) {
    var req = new EventEmitter();
    req.headers = { 'content-length': String(length === undefined ? body.length : length) };
    setTimeout(function () { req.emit('data', body); req.emit('end'); }, 0);
    return req;
  }
  // A PNG's signature and IHDR: enough for the header check, which is all the server reads.
  function png(w, h) {
    var b = bytes([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0, 0, 0, 0, 0, 0]);
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(h, 20);
    return b;
  }
  var wav = Buffer.concat([bytes([82, 73, 70, 70, 36, 0, 0, 0, 87, 65, 86, 69]), bytes([0, 0, 0, 0])]);
  var ogg = Buffer.concat([bytes([79, 103, 103, 83]), bytes([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])]);
  var before = home.layoutVersion();
  home.uploadCardIcon('../evil', upload(png(640, 360)), function (bad) {
    assert.strictEqual(bad.ok, false, 'only a card icon name');
    home.uploadCardIcon('netflix', upload(png(4000, 360)), function (big) {
      assert.strictEqual(big.ok, false, 'held to 1280 x 720');
      home.uploadCardIcon('netflix', upload(bytes([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33])), function (notPng) {
        assert.strictEqual(notPng.ok, false, 'only a PNG');
        home.uploadCardIcon('netflix', upload(png(640, 360)), function (r) {
          assert.ok(r.ok, r.error);
          assert.deepEqual(r.names, ['netflix']);
          assert.notStrictEqual(home.layoutVersion(), before, 'Home loads again with it');
          home.setLayout({ appIcons: { youtube: 'netflix' } }, function () {
            home.removeCardIcon('netflix', function (gone) {
              assert.ok(gone.ok, gone.error);
              assert.deepEqual(gone.names, []);
              assert.deepEqual(home.layout().appIcons, {}, 'an app that chose it goes back to matching by name');
              home.uploadNavSound(upload(bytes([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])), function (noSound) {
                assert.strictEqual(noSound.ok, false, 'only OGG, WAV or MP3');
                home.uploadNavSound(upload(wav), function (w) {
                  assert.ok(w.ok, w.error);
                  assert.strictEqual(w.ownSound.type, 'audio/wav');
                  assert.strictEqual(home.navSoundFile('own').type, 'audio/wav');
                  home.uploadNavSound(upload(ogg), function (o) {
                    assert.strictEqual(o.ownSound.type, 'audio/ogg', 'a new one replaces the last whatever its kind');
                    assert.strictEqual(fs.existsSync(path.join(dir, 'home-sounds', 'nav.wav')), false);
                    assert.strictEqual(home.layout().ownSound.type, 'audio/ogg', 'Home and the dashboard see it');
                    home.removeNavSound(function (rm) {
                      assert.ok(rm.ok);
                      assert.strictEqual(home.navSoundFile('own'), null);
                      assert.strictEqual(home.layout().ownSound, null);
                      done();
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

step('custom appNames rename apps in the catalogue and last opened, and clear back to default', function (done) {
  start({ enabled: true });
  foreground('netflix');
  home.setLayout({ appNames: { netflix: '  Flix  ', youtube: '   ' } }, function (r) {
    assert.ok(r.ok, r.error);
    assert.deepEqual(r.layout.appNames, { netflix: 'Flix' });
    home.catalogue(function (c) {
      var nf = c.apps.filter(function (a) { return a.id === 'netflix'; })[0];
      assert.strictEqual(nf.title, 'Flix');
      assert.strictEqual(nf.defaultTitle, 'Netflix');
      assert.strictEqual(nf.renamed, true);
      home.now(function (n) {
        assert.strictEqual(n.title, 'Flix');
        home.setLayout({ appNames: { netflix: '' } }, function (r2) {
          assert.ok(r2.ok);
          assert.strictEqual(r2.layout.appNames.netflix, undefined, 'empty string removes app override');
          home.catalogue(function (c2) {
            var nf2 = c2.apps.filter(function (a) { return a.id === 'netflix'; })[0];
            assert.strictEqual(nf2.title, 'Netflix');
            assert.strictEqual(nf2.defaultTitle, undefined);
            done();
          });
        });
      });
    });
  });
});

step('Home Assistant bar shortcut and Home row stay opt-in and follow HA bar availability', function (done) {
  var haAvail = false, haSyncs = 0, haAppInstalls = 0;
  var mockHaBar = {
    available: function () { return haAvail; },
    listConfig: function () { return { entities: haAvail ? [{ id: 'light.desk', label: 'Desk' }] : [] }; },
    sync: function () { haSyncs++; }
  };
  start(null, {
    haBar: mockHaBar,
    ensureHaBarApp: function () { haAppInstalls++; }
  });
  tv.haBarApp = true;
  assert.strictEqual(home.lastCardApp(), '');
  foreground('com.webos.app.hdmi2');
  foreground('com.tvweb.homebar');
  foreground('com.tvweb.habar');
  foreground('com.webos.app.screensaver');
  foreground('com.webos.app.home');
  assert.strictEqual(home.lastCardApp(), 'com.webos.app.hdmi2', 'lastCardApp keeps the last real card app and skips Home/overlays');
  assert.strictEqual(home.layout().haRow, false);
  assert.strictEqual(home.layout().haBarInHomeBar, false);
  assert.strictEqual(home.layout().homeBarClock, true);
  assert.strictEqual(home.barClock(), true);
  assert.strictEqual(home.layout().homeBarInputs, true);
  assert.deepEqual([home.layout().barOrder, home.layout().barHidden], [[], []]);
  assert.strictEqual(home.haBarInHomeBar(), false);
  home.status(function (stOff) {
    assert.strictEqual(stOff.haBarAvailable, false);
    assert.strictEqual(stOff.haBarCount, 0);
    home.catalogue(function (cOff) {
      assert.strictEqual(cOff.apps.some(function (a) { return a.id === 'com.tvweb.habar'; }), false,
        'Home Assistant bar app is excluded from Home Apps catalogue');
      assert.strictEqual(cOff.haBarAvailable, false);
      assert.strictEqual(cOff.haBarCount, 0);
      assert.strictEqual(cOff.haBar, false);

      haAvail = true;
      home.status(function (stOn) {
        assert.strictEqual(stOn.haBarAvailable, true);
        assert.strictEqual(stOn.haBarCount, 1);
        home.setLayout({ hiddenRows: ['ha'], haRow: true, haBarInHomeBar: true, homeBarClock: false, homeBarInputs: false }, function (r) {
          assert.strictEqual(r.ok, true);
          assert.strictEqual(r.layout.haRow, true);
          assert.strictEqual(r.layout.haBarInHomeBar, true);
          assert.strictEqual(r.layout.homeBarClock, false);
          assert.strictEqual(r.layout.homeBarInputs, false);
          assert.deepEqual(r.layout.hiddenRows, []);
          assert.strictEqual(home.haBarInHomeBar(), true);
          assert.strictEqual(haAppInstalls, 1, 'enabling shortcut installs habar-app');
          assert.strictEqual(haSyncs, 1, 'enabling shortcut syncs habar preload');
          home.catalogue(function (cOn) {
            assert.strictEqual(home.layout().homeBarClock, false);
            assert.strictEqual(home.barClock(), false);
            assert.strictEqual(home.layout().homeBarInputs, false);
            assert.strictEqual(cOn.haBarAvailable, true);
            assert.strictEqual(cOn.haBarCount, 1);
            assert.strictEqual(cOn.haBar, true);
            haAvail = false;
            home.catalogue(function (cGone) {
              assert.strictEqual(cGone.haBarAvailable, false);
              assert.strictEqual(cGone.haBar, false);
              done();
            });
          });
        });
      });
    });
  });
});

step('compositor restart reopens Home only when Home or nothing is in front, leaving HDMI inputs alone', function (done) {
  start(null, webos11());
  home.enable(function () {
    // 1. Cold boot onto an HDMI input (Home enabled): never launches or closes Home.
    tv.front = 'com.webos.app.hdmi2';
    foreground('com.webos.app.hdmi2');
    tv.launched = [];
    tv.events = [];
    home.reopenAfterCompositor();
    wait(11000, function () {
      assert.strictEqual(tv.launched.indexOf(LG_HOME), -1, 'does not pull Home over an HDMI input when enabled');
      assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'does not close Home when it was not open');

      // 2. Home previously open when restart began, then switched to an HDMI input before settle: closes dead Home without launching.
      foreground(LG_HOME);
      tv.launched = [];
      tv.events = [];
      home.reopenAfterCompositor();
      tv.front = 'com.webos.app.hdmi2';
      foreground('com.webos.app.hdmi2');
      wait(11000, function () {
        assert.notStrictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'closes stale Home window in the background');
        assert.strictEqual(tv.launched.indexOf(LG_HOME), -1, 'leaves HDMI input in front');

        // 3. Blank screen / Home left after restart (enabled): closes and relaunches Home.
        tv.front = '';
        foreground('');
        tv.launched = [];
        tv.events = [];
        home.reopenAfterCompositor();
        wait(11000, function () {
          assert.notStrictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'closes Home before relaunching');
          assert.deepEqual(tv.launched, [LG_HOME], 'reopens Glasshouse Home when restart left no app');

          // 3b. Cold boot on com.tvweb.homeinput (Start on Glasshouse Home) when guidepatch restarts the compositor: reopens Home instead of leaving the input app blank.
          tv.front = 'com.tvweb.homeinput';
          foreground('com.tvweb.homeinput');
          tv.launched = [];
          tv.events = [];
          home.reopenAfterCompositor();
          wait(11000, function () {
            assert.notStrictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'closes stale Home before relaunching from homeinput');
            assert.deepEqual(tv.launched, [LG_HOME], 'reopens Glasshouse Home when com.tvweb.homeinput stayed in front');

          // 4. Power off before settle cancels pending reopen.
          tv.front = '';
          tv.launched = [];
          tv.events = [];
          home.reopenAfterCompositor();
          power(false);
          wait(11000, function () {
            assert.strictEqual(tv.launched.indexOf(LG_HOME), -1, 'standby cancels compositor reopen');
            power(true);

            // 5. Glasshouse Home disabled: keeps HDMI input alone, reopens LG Home when blank.
            home.disable(function () {
              tv.front = 'com.webos.app.hdmi2';
              foreground('com.webos.app.hdmi2');
              tv.launched = [];
              home.reopenAfterCompositor();
              wait(9000, function () {
                assert.strictEqual(tv.launched.indexOf(LG_HOME), -1, 'does not open LG Home over an HDMI input when disabled');
                tv.front = '';
                foreground('');
                tv.launched = [];
                home.reopenAfterCompositor();
                wait(9000, function () {
                  assert.deepEqual(tv.launched, [LG_HOME], 'opens LG Home when restart left no app');
                  done();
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

step('an input in front as the compositor restarts is opened again where it lost its picture, rather than LG\'s Home over it', function (done) {
  var HDMI = 'com.webos.app.hdmi3', APP = 'youtube.leanback.v4';
  var o = webos11();
  o.compositorUpMs = 5;
  start(null, o);
  // before: in front as the restart begins. front: what sam names after it. video: the main output connected, or null for no answer.
  function restart(before, front, video, then) {
    tv.front = before;
    foreground(before);
    tv.video = video === null ? null : [{ sink: 'SUB', connected: !video }, { sink: 'MAIN', connected: video }];
    home.compositorRestarting();
    tv.front = front;
    foreground(front);
    tv.launched = [];
    home.reopenAfterCompositor();
    wait(60, function () { then(tv.launched); });
  }
  restart(HDMI, HDMI, false, function (l) {
    assert.deepEqual(l, [HDMI], 'black: opened again');
    restart(HDMI, '', false, function (l2) {
      assert.deepEqual(l2, [HDMI], 'nothing named: the input, not LG\'s Home');
      restart(HDMI, HDMI, true, function (l3) {
        assert.deepEqual(l3, [], 'with its picture, left alone');
        restart(HDMI, HDMI, null, function (l4) {
          assert.deepEqual(l4, [], 'not known, left alone');
          restart(HDMI, APP, false, function (l5) {
            assert.deepEqual(l5, [], 'something else opened since is kept');
            restart('com.webos.app.livetv', '', false, function (l6) {
              assert.deepEqual(l6, [LG_HOME], 'Live TV is not an input to go back to');
              tv.refuseApp = HDMI;
              restart(HDMI, '', false, function (l7) {
                tv.refuseApp = null;
                assert.deepEqual(l7, [HDMI, LG_HOME], 'refused: LG\'s Home, as before');
                tv.front = '';
                foreground('');
                tv.launched = [];
                home.reopenAfterCompositor();
                wait(60, function () {
                  assert.deepEqual(tv.launched, [LG_HOME], 'the input is for one restart only');
                  tv.video = null;
                  done();
                });
              });
            });
          });
        });
      });
    });
  });
});

step('with nothing on screen and the TV on, Glasshouse Home is opened again, only where no window is up (#2029)', function (done) {
  var o = webos11();
  o.nothingFrontMs = 300;
  start(null, o);
  home.enable(function () {
    var HOME_WIN = { appId: LG_HOME, windowType: '_WEBOS_WINDOW_TYPE_HOME', displayId: 0 };
    // 1. The web app manager restarted: sam names nothing, no window is up. Home is closed, then opened.
    foreground(LG_HOME);
    tv.windows = [{ appId: 'com.tvweb.inputbar', windowType: '_WEBOS_WINDOW_TYPE_OVERLAY', displayId: 0 }];
    tv.launched = [];
    tv.events = [];
    foreground('');
    wait(2800, function () {
      assert.notStrictEqual(tv.events.indexOf('close ' + LG_HOME), -1, 'closes what sam may still count as running');
      assert.deepEqual(tv.launched, [LG_HOME], 'opens Glasshouse Home over a black screen');

      // 2. Home's own window is up while sam names nothing: left alone.
      foreground(LG_HOME);
      tv.windows = [HOME_WIN];
      tv.launched = [];
      tv.events = [];
      foreground('');
      wait(2800, function () {
        assert.deepEqual(tv.launched, [], 'Home on screen is not opened again');
        assert.strictEqual(tv.events.indexOf('close ' + LG_HOME), -1);

        // 3. The windows cannot be read: nothing is done.
        foreground(LG_HOME);
        delete tv.windows;
        foreground('');
        wait(800, function () {
          assert.deepEqual(tv.launched, [], 'no window list, no reopen');

          // 4. Nothing for a moment between apps: an input comes in front first.
          tv.windows = [];
          foreground(LG_HOME);
          foreground('');
          wait(100, function () {
            foreground('com.webos.app.hdmi1');
            wait(800, function () {
              assert.deepEqual(tv.launched, [], 'an app in front within the wait is left in front');

              // 5. Switched off: nothing on screen is expected.
              foreground('');
              power(false);
              wait(800, function () {
                assert.strictEqual(tv.launched.indexOf(LG_HOME), -1, 'not with the screen off');
                power(true);
                foreground(LG_HOME);
                done();
              });
            });
          });
        });
      });
    });
  });
});

step('with nothing on screen and sam counting Home as closed, its page is ended before it is opened again (#2310)', function (done) {
  var o = webos11();
  o.nothingFrontMs = 300;
  start(null, o);
  home.enable(function () {
    foreground(LG_HOME);
    tv.windows = [];
    tv.closeRefused = true;
    tv.order = [];
    tv.launched = [];
    foreground('');
    wait(1000, function () {
      assert.notStrictEqual(tv.order.indexOf('kill ' + LG_HOME), -1, 'the page sam lost is ended');
      assert.deepEqual(tv.launched, [], 'and given time to go');
      wait(1800, function () {
        assert.deepEqual(tv.launched, [LG_HOME], 'then opened');
        tv.closeRefused = false;
        foreground(LG_HOME);
        done();
      });
    });
  });
});

step('catalogueReply({ iptvOnly: true }) skips apps, inputs, channels, wallpapers and Luna calls', function (done) {
  start(null);
  tv.calls = [];
  home.catalogueReply(function (c) {
    assert.strictEqual(c.ok, true);
    assert.deepEqual(c.apps, []);
    assert.deepEqual(c.devs, []);
    assert.deepEqual(c.ch, []);
    assert.deepEqual(c.rec, []);
    assert.strictEqual(c.wallpapers, null);
    assert.ok(c.layout && typeof c.rev === 'string' && c.rev.length === 16);
    assert.deepEqual(tv.calls, [], 'no Luna calls needed for standalone IPTV catalogue');
    done();
  }, { iptvOnly: true });
});

step('setHidden toggles one app or input without disturbing other rows, and strips a hidden app from More apps', function (done) {
  start({ hidden: { app: ['com.promo.app'], dev: ['hdmi3'] }, folder: ['youtube.leanback.v4', 'netflix'] });
  home.setHidden({ kind: 'app', id: 'youtube.leanback.v4', hidden: true }, function (r1) {
    assert.strictEqual(r1.ok, true);
    assert.deepEqual(r1.layout.hidden.app, ['com.promo.app', 'youtube.leanback.v4']);
    assert.deepEqual(r1.layout.hidden.dev, ['hdmi3'], 'other rows kept');
    assert.deepEqual(r1.layout.folder, ['netflix'], 'hidden app removed from More apps');
    // Hiding again is a no-op (no duplicate).
    home.setHidden({ kind: 'app', id: 'youtube.leanback.v4', hidden: true }, function (r2) {
      assert.strictEqual(r2.ok, true);
      assert.deepEqual(r2.layout.hidden.app, ['com.promo.app', 'youtube.leanback.v4']);
      // Showing removes only that id.
      home.setHidden({ kind: 'app', id: 'youtube.leanback.v4', hidden: false }, function (r3) {
        assert.strictEqual(r3.ok, true);
        assert.deepEqual(r3.layout.hidden.app, ['com.promo.app']);
        // Inputs work via kind 'dev'.
        home.setHidden({ kind: 'dev', id: 'hdmi3', hidden: false }, function (r4) {
          assert.strictEqual(r4.ok, true);
          assert.deepEqual(r4.layout.hidden.dev, []);
          home.setHidden({ kind: 'ch', id: 'x', hidden: true }, function (badKind) {
            assert.strictEqual(badKind.ok, false);
            home.setHidden({ kind: 'app', id: '', hidden: true }, function (badId) {
              assert.strictEqual(badId.ok, false);
              done();
            });
          });
        });
      });
    });
  });
});

next();
