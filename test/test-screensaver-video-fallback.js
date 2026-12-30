/**
 * test/test-screensaver-video-fallback.js - Configurable Video fallback screen
 * saver: eligibility filtering, persistence, safe revert to default Clock when
 * unset/removed/ineligible, overlay staging & spawning without touching sam or
 * the bind-mount, server-side release polling, dismissal hooks, preview guard,
 * and Video web page state transitions (#1599/#1603 preserved).
 *
 * Strict ES5: runs on node 0.12.
 */

var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var fs = require('fs');
var os = require('os');
var path = require('path');
var vm = require('vm');
var child = require('child_process');

console.log('Running test-screensaver-video-fallback.js ...');

var realLog = console.log;
var realError = console.error;
var realExecFile = child.execFile;
var realReadFileSync = fs.readFileSync;
var realExistsSync = fs.existsSync;

function rmTree(dir) {
  var entries;
  try { entries = fs.readdirSync(dir); } catch (e) { return; }
  for (var i = 0; i < entries.length; i++) {
    var p = path.join(dir, entries[i]);
    if (fs.lstatSync(p).isDirectory()) rmTree(p);
    else fs.unlinkSync(p);
  }
  fs.rmdirSync(dir);
}

var tmp = path.join(os.tmpdir(), 'glasshouse-test-video-fallback-' + process.pid);
var userRoot = path.join(tmp, 'user-savers');
var appsRoot = path.join(tmp, 'apps');
var fallbackDir = path.join(tmp, 'fallback');
var fallbackFile = path.join(tmp, 'video-fallback.json');
var pidFile = path.join(tmp, 'fallback.pid');
var previewRoot = path.join(tmp, 'preview');

fs.mkdirSync(tmp);
fs.mkdirSync(userRoot);
fs.mkdirSync(appsRoot);
fs.mkdirSync(previewRoot);

function mkdirpLocal(dir) {
  if (fs.existsSync(dir)) return;
  mkdirpLocal(path.dirname(dir));
  fs.mkdirSync(dir);
}

// Community QML saver (eligible)
mkdirpLocal(path.join(userRoot, 'calm'));
fs.writeFileSync(path.join(userRoot, 'calm', 'saver.json'), JSON.stringify({
  manifest: 1,
  version: '1.0.0',
  name: 'Calm',
  description: 'A calm QML saver.',
  uses: ['level']
}), 'utf8');
fs.writeFileSync(path.join(userRoot, 'calm', 'main.qml'),
  'import QtQuick 2.4\nimport Eos.Window 0.1\nWebOSWindow {\n    appId: "com.webos.app.screensaver"\n    windowType: "_WEBOS_WINDOW_TYPE_SCREENSAVER"\n    property int level: __TVWEB_LEVEL__\n}\n', 'utf8');

// Community QML saver with QtMultimedia (ineligible)
mkdirpLocal(path.join(userRoot, 'mm-saver'));
fs.writeFileSync(path.join(userRoot, 'mm-saver', 'saver.json'), JSON.stringify({
  manifest: 1,
  version: '1.0.0',
  name: 'MM Saver',
  description: 'Uses QtMultimedia.',
  uses: []
}), 'utf8');
fs.writeFileSync(path.join(userRoot, 'mm-saver', 'main.qml'),
  'import QtQuick 2.4\nimport QtMultimedia 5.6\nItem {}\n', 'utf8');

// Community web saver with no video (HTML comment must be ignored; ineligible as fallback AND does not trigger fallback)
mkdirpLocal(path.join(userRoot, 'web-saver', 'web'));
fs.writeFileSync(path.join(userRoot, 'web-saver', 'saver.json'), JSON.stringify({
  manifest: 1,
  version: '1.0.0',
  name: 'Web Saver',
  description: 'A non-video web saver.',
  runtime: 'web',
  main: 'web/index.html',
  uses: []
}), 'utf8');
fs.writeFileSync(path.join(userRoot, 'web-saver', 'web', 'index.html'), '<html><!-- <video src="ignored.mp4"></video> --><canvas></canvas></html>', 'utf8');

// Community web saver with a real <video> element (ineligible as fallback, DOES trigger fallback)
mkdirpLocal(path.join(userRoot, 'web-video', 'web'));
fs.writeFileSync(path.join(userRoot, 'web-video', 'saver.json'), JSON.stringify({
  manifest: 1,
  version: '1.0.0',
  name: 'Web Video',
  description: 'A web saver that creates a video element.',
  runtime: 'web',
  main: 'web/index.html',
  uses: []
}), 'utf8');
fs.writeFileSync(path.join(userRoot, 'web-video', 'web', 'index.html'),
  '<html><script>var v = document.createElement(\'video\');</script></html>', 'utf8');

// Problematic community QML saver (ineligible)
mkdirpLocal(path.join(userRoot, 'broken'));
fs.writeFileSync(path.join(userRoot, 'broken', 'saver.json'), JSON.stringify({
  manifest: 1,
  version: '1.0.0',
  name: 'Broken',
  description: 'Unbalanced braces.',
  uses: []
}), 'utf8');
fs.writeFileSync(path.join(userRoot, 'broken', 'main.qml'),
  'import QtQuick 2.4\nItem {\n', 'utf8');

// Non-video app QML saver (eligible)
mkdirpLocal(path.join(appsRoot, 'org.example.dvd', 'assets'));
fs.writeFileSync(path.join(appsRoot, 'org.example.dvd', 'appinfo.json'), JSON.stringify({
  id: 'org.example.dvd', title: 'DVD Logo', version: '1.0.0', vendor: 'Example'
}), 'utf8');
fs.writeFileSync(path.join(appsRoot, 'org.example.dvd', 'assets', 'screensaver.qml'),
  'import QtQuick 2.4\nimport Eos.Window 0.1\nWebOSWindow {\n    appId: \'com.webos.app.screensaver\'\n    windowType: \'_WEBOS_WINDOW_TYPE_SCREENSAVER\'\n}\n', 'utf8');

// Video app QML saver (ineligible)
mkdirpLocal(path.join(appsRoot, 'org.example.aerial', 'assets'));
fs.writeFileSync(path.join(appsRoot, 'org.example.aerial', 'appinfo.json'), JSON.stringify({
  id: 'org.example.aerial', title: 'Aerial', version: '1.0.0', vendor: 'Example'
}), 'utf8');
fs.writeFileSync(path.join(appsRoot, 'org.example.aerial', 'assets', 'screensaver-main.qml'),
  'import QtQuick 2.4\nimport QtMultimedia 5.6\nItem {}\n', 'utf8');

// Pretend Video is staged in SCREENSAVER_APP_DIR and Home has a video URL.
var saverAppDir = '/usr/palm/applications/com.webos.app.screensaver';
var markerFile = path.join(saverAppDir, '.tvweb-screensaver');
var stockManifest = path.join(saverAppDir, 'appinfo.json');
var stockTypeFile = '/var/lib/tvweb/screensaver-stock-type';
var levelFile = path.join(saverAppDir, '.tvweb-brightness');
var stagedMarker = 'video';
var fakeExecCalls = [];
var lunaCalls = [];
var pipelines = null;
var tvState = 'Active';
var haConfigured = false;
var spawned = [];
var watchKeysCalls = [];
var watchPointerCalls = [];

fs.readFileSync = function (file) {
  if (file === markerFile) return stagedMarker;
  if (file === stockManifest) return '{"type":"web","main":"web/index.html"}';
  if (file === stockTypeFile) return 'flutter';
  if (file === levelFile) return '65';
  return realReadFileSync.apply(fs, arguments);
};
child.execFile = function (cmd, args, opts, cb) {
  fakeExecCalls.push(cmd + ' ' + (args || []).join(' '));
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  if (cb) cb(null, '', '');
};

var realSetTimeout = global.setTimeout;
var realClearTimeout = global.clearTimeout;
var realNow = Date.now;
var fakeNow = realNow();
var fakeTimers = [];
var nextTimerId = 1;
var clock = {
  tick: function (ms) {
    fakeNow += ms;
    var safety = 0;
    while (safety++ < 50) {
      var due = null;
      for (var i = 0; i < fakeTimers.length; i++) {
        var t = fakeTimers[i];
        if (!t.cleared && t.at <= fakeNow && (!due || t.at < due.at)) due = t;
      }
      if (!due) break;
      due.cleared = true;
      due.fn();
    }
  },
  restore: function () {
    global.setTimeout = realSetTimeout;
    global.clearTimeout = realClearTimeout;
    Date.now = realNow;
  }
};
global.setTimeout = function (fn, ms) {
  var t = { id: nextTimerId++, fn: fn, at: fakeNow + Math.max(0, Number(ms) || 0), cleared: false, unref: function () { return t; } };
  fakeTimers.push(t);
  return t;
};
global.clearTimeout = function (t) {
  if (t) t.cleared = true;
};
Date.now = function () { return fakeNow; };
console.log = function () {};
console.error = function () {};

var homeWallpapers = require('../server/lib/home-wallpapers');
homeWallpapers.init(tmp);
homeWallpapers.setVideoSources(['https://example.com/clip.mp4'], false, function (r) {
  assert.ok(r.ok);
});

var screensavers = require('../server/lib/screensavers');
var haStub = { configured: function () { return haConfigured; } };

function makeProc(pid) {
  var proc = new EventEmitter();
  proc.pid = pid;
  proc.killed = false;
  proc.kill = function (sig) { proc.killed = sig || 'SIGTERM'; };
  return proc;
}

var nextPid = 4000;
function resetScreensavers(extra) {
  extra = extra || {};
  spawned = [];
  lunaCalls = [];
  fakeExecCalls = [];
  watchKeysCalls = [];
  watchPointerCalls = [];
  tvState = 'Active';
  var opts = {
    luna: function (uri, params, cb) {
      lunaCalls.push({ uri: uri, params: params });
      if (uri === 'com.webos.media/getActivePipelines') return cb(pipelines);
      if (uri === 'com.webos.service.tvpower/power/getPowerState') return cb({ returnValue: true, state: tvState });
      if (uri === 'com.webos.applicationManager/running') return cb({ returnValue: true, running: [] });
      if (uri === 'com.webos.applicationManager/getForegroundAppInfo') return cb({ returnValue: true, appId: 'org.xbmc.kodi' });
      cb({ returnValue: true });
    },
    config: { allowControl: true },
    webosVersion: '11.2.0',
    haEntity: haStub,
    previewAppRoot: previewRoot,
    installPreviewApp: function (runtime, cb) {
      var dir = path.join(previewRoot, 'com.tvweb.saverpreview');
      mkdirpLocal(dir);
      fs.writeFileSync(path.join(dir, 'appinfo.json'), '{}', 'utf8');
      cb({ ok: true });
    },
    saverRoots: [
      { dir: path.join(__dirname, '..', 'server', 'assets', 'screensavers'), builtin: true },
      { dir: userRoot, builtin: false },
      { dir: appsRoot, builtin: false, apps: true }
    ],
    fallbackDir: fallbackDir,
    videoFallbackFile: fallbackFile,
    fallbackPidFile: pidFile,
    videoFallbackPollMs: 15000,
    fallbackConfirmMs: 0,
    spawnFallback: function (mainQml, env) {
      var proc = makeProc(nextPid++);
      var wrappedPath = path.join(path.dirname(mainQml), 'glasshouse-saver.qml');
      var wrappedQml = realExistsSync(wrappedPath) ? realReadFileSync(wrappedPath, 'utf8') : '';
      spawned.push({ mainQml: mainQml, env: env, proc: proc, qml: realReadFileSync(mainQml, 'utf8'), wrappedQml: wrappedQml });
      return proc;
    },
    watchKeys: function (on) { watchKeysCalls.push(on); },
    watchPointer: function (on) { watchPointerCalls.push(on); },
    injectKey: function (key, cb) {
      tvState = 'Active';
      screensavers.onPowerChange(tvState);
      cb(true);
    },
    KEY_BACK: 412,
    inputKey: function (id) { return id; }
  };
  for (var k in extra) opts[k] = extra[k];
  screensavers.init(opts);
}

var kodiBusy = [{ type: 'media', currentAppId: 'org.xbmc.kodi', resource: [{ resource: 'VDEC' }] }];
var noBusy = [{ type: 'tv', currentAppId: 'com.webos.app.hdmi2', resource: [{ resource: 'HDMI_INPUT' }] }];
var unknownBusy = { returnValue: false, errorText: 'Unknown method' };

function cleanup() {
  clock.restore();
  console.log = realLog;
  console.error = realError;
  child.execFile = realExecFile;
  fs.readFileSync = realReadFileSync;
  fs.existsSync = realExistsSync;
  rmTree(tmp);
}

try {
  // 1. Eligibility filtering
  resetScreensavers();
  var list = screensavers.screensaverList();
  var optIds = list.videoFallbackOptions.map(function (o) { return o.id; });
  assert.strictEqual(list.videoFallback, '', 'unset fallback defaults to empty string');
  assert.ok(optIds.indexOf('starfield') !== -1, 'built-in QML saver is eligible');
  assert.ok(optIds.indexOf('user-calm') !== -1, 'community QML saver is eligible');
  assert.ok(optIds.indexOf('app-org-example-dvd') !== -1, 'non-video app QML saver is eligible');
  assert.ok(optIds.indexOf('stock') === -1, 'stock excluded');
  assert.ok(optIds.indexOf('random') === -1, 'random excluded');
  assert.ok(optIds.indexOf('video') === -1, 'video excluded');
  assert.ok(optIds.indexOf('clock') === -1, 'clock excluded (default "" is Clock)');
  assert.ok(optIds.indexOf('user-mm-saver') === -1, 'QtMultimedia community saver excluded');
  assert.ok(optIds.indexOf('user-web-saver') === -1, 'web saver excluded');
  assert.ok(optIds.indexOf('user-broken') === -1, 'broken saver excluded');
  assert.ok(optIds.indexOf('app-org-example-aerial') === -1, 'QtMultimedia app saver excluded');
  assert.ok(optIds.indexOf('ambient') === -1, 'HA saver excluded when HA is unconfigured');
  assert.ok(optIds.indexOf('ha-display') === -1, 'HA entity-list saver excluded when HA is unconfigured');

  // Verify no extra keys leaked onto modes[] entries
  var videoMode = list.modes.filter(function (m) { return m.id === 'video'; })[0];
  assert.strictEqual(videoMode.videoFallback, undefined, 'modes[] entries stay untouched');

  // 2. Reject invalid / video / ineligible IDs
  ['video', 'stock', 'random', 'nonexistent', 'user-mm-saver', 'user-web-saver', 'user-broken', 'app-org-example-aerial', 'ambient'].forEach(function (badId) {
    var rejected = null;
    screensavers.setVideoFallback(badId, function (r) { rejected = r; });
    assert.strictEqual(rejected.ok, false, 'should reject ' + badId);
  });

  // 3. Default "" never spawns qml-runner even when busy
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  var res = null;
  screensavers.videoBusyForSaver(function (r) { res = r; });
  assert.deepEqual([res.ok, res.busy, res.fallback], [true, true, false]);
  assert.strictEqual(spawned.length, 0, 'default "" leaves #1599 HTML Clock view');

  // 4. Setting "clock" normalizes to ""
  screensavers.setVideoFallback('user-calm', function (r) { assert.deepEqual([r.ok, r.videoFallback], [true, 'user-calm']); });
  screensavers.setVideoFallback('clock', function (r) { assert.deepEqual([r.ok, r.videoFallback], [true, '']); });
  assert.strictEqual(screensavers.screensaverList().videoFallback, '');

  // 5. Removed / uninstalled saved fallback reverts safely to "" without spawning
  fs.writeFileSync(fallbackFile, JSON.stringify({ id: 'user-removed-later' }), 'utf8');
  resetScreensavers();
  assert.strictEqual(screensavers.screensaverList().videoFallback, '', 'removed fallback resolves to ""');
  assert.strictEqual(JSON.parse(realReadFileSync(fallbackFile, 'utf8')).id, 'user-removed-later', 'raw id kept on disk');
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  screensavers.videoBusyForSaver(function (r) { res = r; });
  assert.strictEqual(res.fallback, false, 'removed fallback does not spawn');
  assert.strictEqual(spawned.length, 0);

  // 6. Valid community QML fallback spawns into dedicated dir, keeps SCREENSAVER layer + rewrites appId, no sam/mount calls
  resetScreensavers();
  screensavers.setVideoFallback('user-calm', function (r) { assert.strictEqual(r.ok, true); });
  pipelines = kodiBusy;
  lunaCalls = [];
  fakeExecCalls = [];
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 1, 'onPowerChange kicks busy check and starts fallback immediately');
  var s0 = spawned[0];
  assert.strictEqual(s0.mainQml.indexOf(fallbackDir), 0, 'staged in dedicated fallbackDir');
  assert.strictEqual(s0.mainQml.indexOf(path.join('/var/lib/tvweb', 'screensaver') + path.sep), -1, 'never staged in SCREENSAVER_DIR');
  assert.ok(s0.qml.indexOf('Qt.createComponent("glasshouse-saver.qml")') !== -1, 'main.qml is the watchdog wrapper');
  assert.ok(s0.qml.indexOf('id: quitTimer') !== -1 && s0.qml.indexOf('interval: 0') !== -1 && s0.qml.indexOf('repeat: false') !== -1, 'wrapper has 0 ms one-shot quitTimer');
  assert.ok(s0.qml.indexOf('quitTimer.start();') !== -1 && s0.qml.indexOf('if (!saver) quitNow();') !== -1, 'wrapper calls quitNow() / quitTimer.start() on load error');
  assert.ok(s0.qml.indexOf('misses >= 4') !== -1 && s0.qml.indexOf('interval: 10000') !== -1, 'wrapper has ~40 s heartbeat watchdog');
  assert.ok(s0.qml.indexOf('/api/screensaver/fallback-alive?id=') !== -1, 'wrapper polls fallback-alive');
  assert.ok(s0.qml.indexOf('&k=') === -1, 'aliveUrl never embeds auth token');
  var tokMatch = /\/api\/screensaver\/fallback-alive\?id=([a-f0-9]+)/.exec(s0.qml);
  assert.ok(tokMatch, 'session token embedded in aliveUrl');
  assert.deepEqual(screensavers.fallbackAlive(tokMatch[1]), { ok: true, active: true }, 'fallbackAlive true while running');
  assert.deepEqual(screensavers.fallbackAlive('wrong-token'), { ok: true, active: false }, 'fallbackAlive false for wrong token');
  assert.ok(s0.wrappedQml.indexOf('windowType: "_WEBOS_WINDOW_TYPE_SCREENSAVER"') !== -1, 'windowType stays SCREENSAVER above com.webos.app.screensaver');
  assert.ok(s0.wrappedQml.indexOf('appId: "com.tvweb.saverfallback"') !== -1, 'appId rewritten to com.tvweb.saverfallback');
  assert.ok(realExistsSync(pidFile), 'PID file written');
  assert.strictEqual(fakeExecCalls.length, 0, 'no mount/umount/initctl executed');
  assert.ok(lunaCalls.every(function (c) {
    return c.uri.indexOf('blockSystemApp') === -1 &&
      c.uri.indexOf('releaseBlockSystemApp') === -1 &&
      c.uri.indexOf('setConfigs') === -1;
  }), 'no sam reread/block calls');

  // Idempotent on repeat videoBusyForSaver call
  screensavers.videoBusyForSaver(function (r) { res = r; });
  assert.deepEqual([res.busy, res.fallback], [true, true]);
  assert.strictEqual(spawned.length, 1, 'already-active fallback is not respawned');

  // 7. Server-side release poll keeps fallback on busy:null, closes on busy:false
  pipelines = unknownBusy;
  clock.tick(15000);
  assert.strictEqual(s0.proc.killed, false, 'busy:null keeps fallback running');
  screensavers.videoBusyForSaver(function (r) { res = r; });
  assert.deepEqual([res.busy, res.fallback], [null, true], 'video-busy reports fallback still active on null');
  pipelines = noBusy;
  clock.tick(15000);
  assert.strictEqual(s0.proc.killed, 'SIGTERM', 'server poll closes fallback when VDEC released');
  assert.deepEqual(screensavers.fallbackAlive(tokMatch[1]), { ok: true, active: false }, 'fallbackAlive false after close');
  assert.ok(!realExistsSync(pidFile), 'PID file removed on close');
  assert.ok(!realExistsSync(fallbackDir), 'fallback dir removed on close');

  // 8. videoBusyForSaver closes fallback synchronously before answering busy:false
  pipelines = kodiBusy;
  screensavers.videoBusyForSaver(function (r) { res = r; });
  assert.strictEqual(spawned.length, 2);
  assert.strictEqual(res.fallback, true);
  pipelines = noBusy;
  var closedBeforeCb = false;
  screensavers.videoBusyForSaver(function (r) {
    closedBeforeCb = spawned[1].proc.killed === 'SIGTERM';
    res = r;
  });
  assert.strictEqual(closedBeforeCb, true, 'fallback closed before busy:false response sent');
  assert.deepEqual([res.busy, res.fallback], [false, false]);

  // 9. Dismissal hooks tear down fallback cleanly
  pipelines = kodiBusy;
  screensavers.videoBusyForSaver(function () {});
  assert.strictEqual(spawned.length, 3);
  tvState = 'Active';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned[2].proc.killed, 'SIGTERM', 'onPowerChange(Active) closes fallback');
  assert.ok(lunaCalls.every(function (c) { return c.uri !== 'com.webos.applicationManager/launch'; }),
    'closing fallback never triggers videoSaverCut relaunch');

  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 4);
  screensavers.keyPressed(412);
  assert.strictEqual(spawned[3].proc.killed, 'SIGTERM', 'keyPressed closes fallback');
  assert.ok(lunaCalls.some(function (c) { return c.uri === 'com.webos.service.tvpower/power/turnOnScreen'; }),
    'keyPressed dismisses tvpower screen saver while fallback was up');

  // pointerUsed
  tvState = 'Active';
  screensavers.onPowerChange(tvState);
  clock.tick(3000);
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 5);
  screensavers.pointerUsed();
  assert.strictEqual(spawned[4].proc.killed, 'SIGTERM', 'pointerUsed closes fallback');

  // closeShowing via preview()
  tvState = 'Active';
  screensavers.onPowerChange(tvState);
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 6);
  var previewCb = null;
  screensavers.preview('starfield', function (r) { previewCb = r; });
  assert.strictEqual(spawned[5].proc.killed, 'SIGTERM', 'preview closes fallback');
  clock.tick(500);
  assert.ok(previewCb && previewCb.ok === true, 'preview finishes after idle saver closes');
  // While previewSession is active, videoBusyForSaver must not spawn fallback
  tvState = 'Screen Saver';
  screensavers.videoBusyForSaver(function (r) { res = r; });
  assert.strictEqual(spawned.length, 6, 'previewSession blocks fallback spawn');
  assert.strictEqual(res.fallback, false);
  screensavers.closePreview(function () {});

  // 10. Non-video app QML saver rewrites single-quoted appId & windowType too
  resetScreensavers();
  screensavers.setVideoFallback('app-org-example-dvd', function (r) { assert.strictEqual(r.ok, true); });
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 1);
  assert.ok(spawned[0].wrappedQml.indexOf('appId: "com.tvweb.saverfallback"') !== -1);
  assert.ok(spawned[0].wrappedQml.indexOf('windowType: "_WEBOS_WINDOW_TYPE_SCREENSAVER"') !== -1);

  // 11. Built-in saver with choices (e.g. news) uses default choice, not staged marker
  resetScreensavers();
  screensavers.setVideoFallback('news', function (r) { assert.strictEqual(r.ok, true); });
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 1);
  assert.ok(spawned[0].wrappedQml.indexOf('__TVWEB_CHOICE__') === -1, 'choice placeholder replaced with default');

  // 12. video/web/index.html logic: never loads video while busy, hides UI on fallback, stays paused on null
  var html = realReadFileSync(path.join(__dirname, '..', 'server', 'assets', 'screensavers', 'video', 'web', 'index.html'), 'utf8');
  var scripts = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scripts, 'inline script found in video/web/index.html');
  var pageCode = scripts[1]
    .replace('__TVWEB_VIDEOS__', JSON.stringify({ items: [{ url: 'https://example.com/a.mp4', title: 'A', pointsOfInterest: [] }], shuffle: false, style: {} }))
    .replace('__TVWEB_TEXT__', JSON.stringify({ noVideos: 'none', playFailed: '{error}', loadFailed: '{code}' }))
    .replace('__TVWEB_HOME_WEATHER__', 'http://127.0.0.1/wx')
    .replace('__TVWEB_VIDEO_BUSY__', 'http://127.0.0.1/busy');

  var elems = {};
  function getEl(id) {
    if (!elems[id]) {
      elems[id] = {
        id: id, hidden: false, textContent: '', innerHTML: '', src: '', loads: 0, plays: 0,
        style: {}, listeners: {},
        addEventListener: function (ev, fn) { this.listeners[ev] = fn; },
        getBoundingClientRect: function () { return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }; },
        load: function () { this.loads++; },
        play: function () { this.plays++; return null; }
      };
    }
    return elems[id];
  }
  var pendingXhr = [];
  var timers = [];
  var sandbox = {
    document: { getElementById: getEl },
    window: { innerHeight: 1080, TVWebVideoOrder: { shuffled: function (n) { return [0]; } }, addEventListener: function () {} },
    navigator: { language: 'en-US' },
    setTimeout: function (fn, ms) { var t = { fn: fn, ms: ms, cleared: false }; timers.push(t); return t; },
    clearTimeout: function (t) { if (t) t.cleared = true; },
    setInterval: function () { return 0; },
    XMLHttpRequest: function () {
      var self = this;
      this.readyState = 0;
      this.responseText = '';
      this.open = function (m, url) { self.url = url; };
      this.send = function () { pendingXhr.push(self); };
    }
  };
  vm.runInNewContext(pageCode, sandbox);
  var busyReq = pendingXhr.filter(function (x) { return x.url === 'http://127.0.0.1/busy'; })[0];
  assert.ok(busyReq, 'initial video-busy XHR sent');
  busyReq.readyState = 4;
  busyReq.responseText = JSON.stringify({ ok: true, busy: true, fallback: true });
  busyReq.onreadystatechange();
  assert.strictEqual(getEl('video').src, '', 'no video src set while busy');
  assert.strictEqual(getEl('video').loads, 0, 'video.load() not called while busy');
  assert.strictEqual(getEl('topbar').style.visibility, 'hidden', 'clock/weather hidden behind fallback');
  assert.strictEqual(getEl('credit').style.visibility, 'hidden', 'credit hidden behind fallback');
  assert.strictEqual(getEl('issue').style.visibility, 'hidden', 'issue hidden behind fallback');

  // Next poll returns null -> stays paused and hidden while usingFallback
  var retry1 = timers.filter(function (t) { return !t.cleared && t.ms === 15000; }).pop();
  assert.ok(retry1, '15 s retry timer scheduled');
  retry1.fn();
  var busyReq2 = pendingXhr.filter(function (x) { return x.url === 'http://127.0.0.1/busy'; }).pop();
  busyReq2.readyState = 4;
  busyReq2.responseText = JSON.stringify({ ok: true, busy: null, fallback: true });
  busyReq2.onreadystatechange();
  assert.strictEqual(getEl('video').loads, 0, 'busy:null keeps video unloaded while usingFallback');
  assert.strictEqual(getEl('topbar').style.visibility, 'hidden', 'UI stays hidden on busy:null while usingFallback');

  // Next poll returns null with fallback:false -> clock reappears while staying paused (no play())
  var retry1b = timers.filter(function (t) { return !t.cleared && t.ms === 15000; }).pop();
  retry1b.fn();
  var busyReq2b = pendingXhr.filter(function (x) { return x.url === 'http://127.0.0.1/busy'; }).pop();
  busyReq2b.readyState = 4;
  busyReq2b.responseText = JSON.stringify({ ok: true, busy: null, fallback: false });
  busyReq2b.onreadystatechange();
  assert.strictEqual(getEl('video').loads, 0, 'busy:null keeps video unloaded');
  assert.strictEqual(getEl('topbar').style.visibility, '', 'clock restored when busy:null carries fallback:false');

  // Re-enter usingFallback, verify 3 failed polls stay hidden, valid fallback:true resets misses, 4th failed poll restores clock
  var retry1c = timers.filter(function (t) { return !t.cleared && t.ms === 15000; }).pop();
  retry1c.fn();
  var busyReq2c = pendingXhr.filter(function (x) { return x.url === 'http://127.0.0.1/busy'; }).pop();
  busyReq2c.readyState = 4;
  busyReq2c.responseText = JSON.stringify({ ok: true, busy: true, fallback: true });
  busyReq2c.onreadystatechange();
  assert.strictEqual(getEl('topbar').style.visibility, 'hidden');

  function sendFailedPoll() {
    var rt = timers.filter(function (t) { return !t.cleared && t.ms === 15000; }).pop();
    rt.fn();
    var req = pendingXhr.filter(function (x) { return x.url === 'http://127.0.0.1/busy'; }).pop();
    req.ontimeout();
  }
  sendFailedPoll();
  sendFailedPoll();
  sendFailedPoll();
  assert.strictEqual(getEl('topbar').style.visibility, 'hidden', 'stays hidden across 3 failed polls');
  assert.strictEqual(getEl('video').loads, 0, 'stays paused across failed polls');
  // Valid fallback:true resets fallbackMisses
  var retryReset = timers.filter(function (t) { return !t.cleared && t.ms === 15000; }).pop();
  retryReset.fn();
  var reqReset = pendingXhr.filter(function (x) { return x.url === 'http://127.0.0.1/busy'; }).pop();
  reqReset.readyState = 4;
  reqReset.responseText = JSON.stringify({ ok: true, busy: true, fallback: true });
  reqReset.onreadystatechange();
  assert.strictEqual(getEl('topbar').style.visibility, 'hidden');
  sendFailedPoll();
  sendFailedPoll();
  sendFailedPoll();
  assert.strictEqual(getEl('topbar').style.visibility, 'hidden', 'misses reset by valid fallback:true response');
  sendFailedPoll();
  assert.strictEqual(getEl('topbar').style.visibility, '', '4th consecutive failed poll restores clock');
  assert.strictEqual(getEl('video').loads, 0, '4th failed poll does not call video.load()');

  // Re-enter usingFallback, then busy:true fallback:false -> #1599 HTML Clock visible, still no video
  var retry1d = timers.filter(function (t) { return !t.cleared && t.ms === 15000; }).pop();
  retry1d.fn();
  var busyReq2d = pendingXhr.filter(function (x) { return x.url === 'http://127.0.0.1/busy'; }).pop();
  busyReq2d.readyState = 4;
  busyReq2d.responseText = JSON.stringify({ ok: true, busy: true, fallback: true });
  busyReq2d.onreadystatechange();
  assert.strictEqual(getEl('topbar').style.visibility, 'hidden');

  var retry2 = timers.filter(function (t) { return !t.cleared && t.ms === 15000; }).pop();
  retry2.fn();
  var busyReq3 = pendingXhr.filter(function (x) { return x.url === 'http://127.0.0.1/busy'; }).pop();
  busyReq3.readyState = 4;
  busyReq3.responseText = JSON.stringify({ ok: true, busy: true, fallback: false });
  busyReq3.onreadystatechange();
  assert.strictEqual(getEl('video').loads, 0, 'video still unloaded when fallback:false');
  assert.strictEqual(getEl('topbar').style.visibility, '', '#1599 HTML Clock restored when fallback:false');

  // Next poll returns busy:false -> UI restored and video starts
  var retry3 = timers.filter(function (t) { return !t.cleared && t.ms === 15000; }).pop();
  retry3.fn();
  var busyReq4 = pendingXhr.filter(function (x) { return x.url === 'http://127.0.0.1/busy'; }).pop();
  busyReq4.readyState = 4;
  busyReq4.responseText = JSON.stringify({ ok: true, busy: false, fallback: false });
  busyReq4.onreadystatechange();
  assert.strictEqual(getEl('video').src, 'https://example.com/a.mp4', 'video starts once VDEC is released');
  assert.strictEqual(getEl('video').loads, 1, 'video.load() called once on release');

  // 13. Stale busy:false reply from an earlier generation cannot close a newer fallback session
  var heldCb = null;
  resetScreensavers({
    luna: function (uri, params, cb) {
      if (uri === 'com.webos.media/getActivePipelines') { heldCb = cb; return; }
      if (uri === 'com.webos.service.tvpower/power/getPowerState') return cb({ returnValue: true, state: tvState });
      cb({ returnValue: true });
    }
  });
  screensavers.setVideoFallback('user-calm', function (r) { assert.strictEqual(r.ok, true); });
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  var staleCb = heldCb;
  assert.strictEqual(typeof staleCb, 'function', 'stale getActivePipelines request captured');
  // Swap fallback to starfield under a new generation while staleCb is still in flight
  screensavers.setVideoFallback('starfield', function (r) { assert.strictEqual(r.ok, true); });
  var newCb = heldCb;
  assert.ok(newCb && newCb !== staleCb, 'new getActivePipelines request started after swap');
  newCb(kodiBusy);
  assert.strictEqual(spawned.length, 1, 'new fallback started');
  assert.strictEqual(spawned[0].proc.killed, false);
  staleCb(noBusy);
  assert.strictEqual(spawned[0].proc.killed, false, 'stale busy:false reply must not close newer fallback');

  // 14. Fallback missing qml-runner returns fallback:false cleanly
  resetScreensavers({ spawnFallback: null, qmlRunner: path.join(tmp, 'no-such-qml-runner') });
  screensavers.setVideoFallback('starfield', function (r) { assert.strictEqual(r.ok, true); });
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  screensavers.videoBusyForSaver(function (r) { res = r; });
  assert.deepEqual([res.busy, res.fallback], [true, false], 'missing qml-runner gracefully keeps #1599 HTML Clock');

  // 15. Video-playing installed app saver (e.g. WebOS Aerial) supports Fallback without polling
  stagedMarker = 'app-org-example-aerial';
  resetScreensavers();
  screensavers.setVideoFallback('starfield', function (r) { assert.strictEqual(r.ok, true); });
  var appList = screensavers.screensaverList();
  assert.strictEqual(appList.videoFallbackSupported, true, 'fromApp QtMultimedia saver sets videoFallbackSupported');
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 1, 'onPowerChange launches fallback overlay for fromApp video saver');
  assert.strictEqual(spawned[0].proc.killed, false);
  // Server-side release poll closes the overlay once the decoder is released
  pipelines = noBusy;
  clock.tick(15000);
  assert.strictEqual(spawned[0].proc.killed, 'SIGTERM', 'fallback overlay closed once VDEC is free');

  // Non-video savers do not report videoFallbackSupported and never spawn fallback
  stagedMarker = 'starfield';
  resetScreensavers();
  screensavers.setVideoFallback('bokeh', function (r) { assert.strictEqual(r.ok, true); });
  assert.strictEqual(screensavers.screensaverList().videoFallbackSupported, false, 'non-video QML saver hides Fallback');
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 0, 'non-video QML saver never spawns fallback overlay');

  // Built-in Video saver still reports videoFallbackSupported
  stagedMarker = 'video';
  resetScreensavers();
  assert.strictEqual(screensavers.screensaverList().videoFallbackSupported, true, 'built-in video saver sets videoFallbackSupported');

  // 16. Direct launch (launchScreensaverApp) starts fallback overlay for video-playing app savers
  stagedMarker = 'app-org-example-aerial';
  resetScreensavers({
    mediaState: function (cb) { cb({ state: 'paused', fullScreen: false }); },
    luna: function (uri, params, cb) {
      if (uri === 'com.webos.media/getActivePipelines') return cb(pipelines);
      if (uri === 'com.webos.service.tvpower/power/turnOnScreenSaver') return cb({ returnValue: true });
      if (uri === 'com.webos.service.tvpower/power/getPowerState') return cb({ returnValue: true, state: 'Active', processing: 'Screen On' });
      if (uri === 'com.webos.applicationManager/getForegroundAppInfo') return cb({ returnValue: true, appId: 'com.example.home' });
      if (uri === 'com.webos.applicationManager/launch') return cb({ returnValue: true });
      cb({ returnValue: true });
    }
  });
  screensavers.setVideoFallback('starfield', function (r) { assert.strictEqual(r.ok, true); });
  pipelines = kodiBusy;
  var launchRes = null;
  screensavers.trigger(function (r) { launchRes = r; });
  clock.tick(500);
  assert.strictEqual(launchRes && launchRes.ok, true, 'trigger launched screen saver app');
  assert.strictEqual(spawned.length, 1, 'trigger started fallback overlay for busy fromApp video saver');

  // 17. aliveUrl uses configured port without leaking config.token; closeFallback closes cleanly
  stagedMarker = 'video';
  resetScreensavers({ config: { allowControl: true, port: 8099, token: 'secret-test-token' } });
  screensavers.setVideoFallback('user-calm', function (r) { assert.strictEqual(r.ok, true); });
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 1);
  assert.ok(spawned[0].qml.indexOf('http://127.0.0.1:8099/api/screensaver/fallback-alive?id=') !== -1, 'uses configured port');
  assert.strictEqual(spawned[0].qml.indexOf('secret-test-token'), -1, 'does not leak config.token in staged main.qml');
  assert.strictEqual(spawned[0].qml.indexOf('&k='), -1, 'does not append &k= query param in aliveUrl');
  screensavers.closeFallback();
  assert.strictEqual(spawned[0].proc.killed, 'SIGTERM', 'exported closeFallback stops fallback process');

  // 18. Confirm window & fallbackFailedId prevent black screen and crash loops
  resetScreensavers({ fallbackConfirmMs: 800 });
  screensavers.setVideoFallback('user-calm', function (r) { assert.strictEqual(r.ok, true); });
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  // First close the auto-started fallback, then test videoBusyForSaver starting a crashing child
  screensavers.closeFallback();
  spawned = [];
  var crashRes = null;
  var crashRes2 = null;
  screensavers.videoBusyForSaver(function (r) { crashRes = r; });
  screensavers.videoBusyForSaver(function (r) { crashRes2 = r; });
  assert.strictEqual(spawned.length, 1);
  assert.strictEqual(crashRes, null, 'waits during confirm window before reporting fallback:true');
  assert.strictEqual(crashRes2, null, 'second caller also waits during confirm window');
  spawned[0].proc.emit('exit', 1);
  assert.deepEqual([crashRes && crashRes.busy, crashRes && crashRes.fallback], [true, false], 'early exit replies fallback:false immediately');
  assert.deepEqual([crashRes2 && crashRes2.busy, crashRes2 && crashRes2.fallback], [true, false], 'second caller also receives fallback:false on early exit');
  // Next poll must NOT respawn the failed saver during this screen saver session
  var retryCrash = null;
  screensavers.videoBusyForSaver(function (r) { retryCrash = r; });
  assert.strictEqual(spawned.length, 1, 'fallbackFailedId prevents crash loop');
  assert.strictEqual(retryCrash.fallback, false);
  // Clearing via busy:false lets a future pause retry
  pipelines = noBusy;
  screensavers.videoBusyForSaver(function () {});
  pipelines = kodiBusy;
  var retryAfterFree = null;
  screensavers.videoBusyForSaver(function (r) { retryAfterFree = r; });
  assert.strictEqual(spawned.length, 2, 'busy:false clears fallbackFailedId');
  clock.tick(800);
  assert.strictEqual(retryAfterFree && retryAfterFree.fallback, true, 'surviving confirm window replies fallback:true');
  // Exiting to Active and changing fallback also reset fallbackFailedId
  spawned[1].proc.emit('exit', 1);
  tvState = 'Active';
  screensavers.onPowerChange(tvState);
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 3, 'leaving Screen Saver clears fallbackFailedId');
  spawned[2].proc.emit('exit', 1);
  screensavers.setVideoFallback('starfield', function (r) { assert.strictEqual(r.ok, true); });
  assert.strictEqual(spawned.length, 4, 'setVideoFallback clears fallbackFailedId');

  // 19. Non-video web savers do NOT trigger fallback; video web savers (createElement('video')) DO
  stagedMarker = 'user-web-saver';
  resetScreensavers();
  screensavers.setVideoFallback('starfield', function (r) { assert.strictEqual(r.ok, true); });
  assert.strictEqual(screensavers.screensaverList().videoFallbackSupported, false, 'non-video web saver (HTML comment ignored) hides Fallback');
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 0, 'non-video web saver never spawns fallback overlay');

  stagedMarker = 'user-web-video';
  resetScreensavers();
  screensavers.setVideoFallback('starfield', function (r) { assert.strictEqual(r.ok, true); });
  assert.strictEqual(screensavers.screensaverList().videoFallbackSupported, true, 'web saver using createElement(video) sets videoFallbackSupported');
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 1, 'web saver using createElement(video) spawns fallback overlay when busy');

  // 20. wrapper QML stays disabled when web.enabled === false
  stagedMarker = 'video';
  resetScreensavers({ config: { allowControl: true, web: { enabled: false } } });
  screensavers.setVideoFallback('user-calm', function (r) { assert.strictEqual(r.ok, true); });
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 1);
  assert.ok(spawned[0].qml.indexOf('property string aliveUrl: ""') !== -1, 'no HTTP watchdog URL when web.enabled is false');

  // 21. pointerUsed() and keyPressed(BTN_LEFT) dismiss fallback even when stagedScreensaver() === 'stock' (external video saver)
  var extMain = path.join(saverAppDir, 'assets', 'screensaver-main.qml');
  var prevRead = fs.readFileSync;
  fs.readFileSync = function (file) {
    if (file === '/proc/self/mountinfo') return '1 0 0:0 /other /usr/palm/applications/com.webos.app.screensaver rw\n';
    if (file === extMain) return 'import QtQuick 2.4\nimport QtMultimedia 5.6\nItem {}\n';
    return prevRead.apply(fs, arguments);
  };
  stagedMarker = 'stock';
  resetScreensavers();
  screensavers.setVideoFallback('starfield', function (r) { assert.strictEqual(r.ok, true); });
  pipelines = kodiBusy;
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 1, 'external video saver starts fallback');
  clock.tick(3000);
  screensavers.pointerUsed();
  assert.strictEqual(spawned[0].proc.killed, 'SIGTERM', 'pointerUsed dismisses fallback under stock/external saver');
  assert.ok(lunaCalls.some(function (c) { return c.uri === 'com.webos.service.tvpower/power/turnOnScreen'; }), 'pointerUsed turns screen on');

  lunaCalls = [];
  tvState = 'Active';
  screensavers.onPowerChange(tvState);
  clock.tick(3000);
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 2, 'second fallback started for BTN_LEFT check');
  screensavers.keyPressed(272);
  assert.strictEqual(spawned[1].proc.killed, 'SIGTERM', 'keyPressed(BTN_LEFT) dismisses fallback under stock/external saver');
  assert.ok(lunaCalls.some(function (c) { return c.uri === 'com.webos.service.tvpower/power/turnOnScreen'; }), 'keyPressed(BTN_LEFT) turns screen on');

  // 22. clearOldFallback() (via clearOldPreviews) leaves a live fallbackSession untouched
  tvState = 'Active';
  screensavers.onPowerChange(tvState);
  tvState = 'Screen Saver';
  screensavers.onPowerChange(tvState);
  assert.strictEqual(spawned.length, 3);
  var liveProc = spawned[2].proc;
  var prevRead2 = fs.readFileSync;
  fs.readFileSync = function (file) {
    if (file === '/proc/' + liveProc.pid + '/cmdline') return 'qml-runner --main ' + spawned[2].mainQml;
    return prevRead2.apply(fs, arguments);
  };
  var origKill = process.kill;
  var killedPids = [];
  process.kill = function (pid) { killedPids.push(pid); };
  screensavers.clearOldPreviews();
  process.kill = origKill;
  fs.readFileSync = prevRead;
  assert.strictEqual(killedPids.length, 0, 'clearOldFallback does not kill live fallback PID');
  assert.strictEqual(liveProc.killed, false, 'live fallback child untouched');
  assert.ok(realExistsSync(pidFile), 'live fallback PID file preserved');
  assert.ok(realExistsSync(fallbackDir), 'live fallback dir preserved');
  screensavers.closeFallback();

  cleanup();
  console.log('ALL test-screensaver-video-fallback.js assertions passed!');
} catch (err) {
  cleanup();
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
}
