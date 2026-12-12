/*
 * lib/volumeoverlay.js - a sound system's volume in an overlay, on webOS 11
 *
 * On webOS 11 surface-manager loads no JS key filters, so lib/levelbar's bar,
 * which lib/speakerbar draws an ARC receiver's volume with, has nowhere to be
 * drawn. The receiver's levels are in LG's CEC log there all the same
 * (lib/cecvolume.js), and the input bar's app (assets/inputbar-app/) draws a
 * level in an overlay window, as it does for a Brightness key: each level
 * launches it with the level, and it is kept loaded between levels. Measured
 * on a C6 (webOS 11.1) with a Sonos Beam: a <Report Audio Status> within half
 * a second of each press, and the launch answered in 40 to 100 ms.
 *
 * LG's own volume bar would show over it, without the level over ARC, so the
 * configd value com.webos.surfacemanager.volumeOSD is set false while the
 * sound goes out over ARC with the setting on, and true again when either
 * ends. A file beside the config marks it hidden, so a server that was killed,
 * or the restore before uninstalling, puts LG's bar back.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');

var APP = 'com.tvweb.inputbar';
var OSD_KEY = 'com.webos.surfacemanager.volumeOSD';
var MARKER = 'volume-osd-hidden';
// The app closes 1.8 s after its last level; loaded again once it has.
var PRELOAD_AFTER_MS = 2600;
var INSTALL_RETRY_MS = 30000;
/*
 * A key pressed while the bar is up reaches the bar's window, not the app
 * under it (YouTube's Back only closed the bar, a C6 on webOS 11.1). The bar
 * closes at once and the key is sent on to the TV once its window is gone:
 * the remote's keys that move or choose, by the network input's codes.
 */
var PASS_KEYS = { 38: 103, 40: 108, 37: 105, 39: 106, 13: 28, 461: 412 };
var PASS_AFTER_MS = 250;
var INSTALL_TRIES = 4;

var lunaFn = null;
var installFn = null;      // (action, cb): the input bar app's install script
var stateDir = null;
var onFn = function () { return true; };
var styleFn = function () { return 'pill'; };
var labelFn = function () { return ''; };
var setTimer = setTimeout;
var active = false;        // the sound goes out over ARC with the setting on
var installed = false;
var installing = false;
var installTries = 0;
var timer = null;

function markerFile(dir) {
  return path.join(dir || stateDir || '.', MARKER);
}

function hidden(dir) {
  try { return fs.existsSync(markerFile(dir)); } catch (e) { return false; }
}

// LG's bar off: marked first, so a server killed before the answer still puts it back.
function hideLgBar() {
  try { fs.writeFileSync(markerFile(), ''); } catch (e) { return; }
  var configs = {};
  configs[OSD_KEY] = false;
  lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function () {});
}

/*
 * LG's bar back, where the marker in dir says it was hidden: at the server's
 * start after one that was killed, and before uninstalling, which has its own
 * luna call and never started this module. cb(ok).
 */
function restoreLgBar(luna, dir, cb) {
  cb = cb || function () {};
  if (!hidden(dir)) return cb(true);
  if (!luna) return cb(false);
  var configs = {};
  configs[OSD_KEY] = true;
  luna('com.webos.service.config/setConfigs', { configs: configs }, function (r) {
    var ok = !!(r && r.returnValue);
    if (ok) { try { fs.unlinkSync(markerFile(dir)); } catch (e) {} }
    cb(ok);
  });
}

function showLgBar(cb) {
  restoreLgBar(lunaFn, stateDir, cb);
}

function preload() {
  timer = null;
  if (!active || !installed || !onFn()) return;
  lunaFn('com.webos.applicationManager/launch', { id: APP, preload: 'full' }, function () {});
}

function preloadIn(ms) {
  clearTimeout(timer);
  timer = setTimer(preload, ms);
  if (timer && timer.unref) timer.unref();
}

function ensureApp() {
  if (installed || installing || !installFn) return;
  installing = true;
  installFn('status', function (s) {
    if (s && s.installed) return done(true);
    if (!s || s.supported === false) return done(false, true);
    installFn('install', function (r) { done(!!(r && r.ok)); });
  });
  function done(ok, never) {
    installing = false;
    installed = ok;
    if (ok) {
      installTries = 0;
      if (active) preloadIn(PRELOAD_AFTER_MS);
      return;
    }
    // Another install may hold the installer as the server starts.
    if (never || ++installTries >= INSTALL_TRIES) return console.log('volumeoverlay: the app could not be put on the TV');
    var again = setTimer(function () { if (active) ensureApp(); }, INSTALL_RETRY_MS);
    if (again && again.unref) again.unref();
  }
}

/*
 * The sound started or stopped going out over ARC with the setting on
 * (lib/speakerbar.js): LG's bar is hidden for as long, and the app made ready.
 */
function following(on) {
  on = !!on;
  if (on === active) return;
  active = on;
  if (!lunaFn) return;
  if (on) {
    hideLgBar();
    ensureApp();
    if (installed) preloadIn(PRELOAD_AFTER_MS);
  } else {
    clearTimeout(timer);
    timer = null;
    showLgBar();
  }
}

// A key the bar's window took, by its DOM key code, sent on to what is under it. cb({ ok }).
function passKey(domCode, cb) {
  cb = cb || function () {};
  var code = PASS_KEYS[domCode];
  if (!code || !lunaFn) return cb({ ok: false });
  var t = setTimer(function () {
    lunaFn('com.webos.service.networkinput/test/sendKeyCode', { keyCode: code }, function (r) { cb({ ok: !!(r && r.returnValue) }); });
  }, PASS_AFTER_MS);
  if (t && t.unref) t.unref();
}

// A level to draw, 0 to 100, muted or not. cb({ ok }).
function show(level, muted, cb) {
  cb = cb || function () {};
  if (!active || !installed || !lunaFn || !onFn() || !(level >= 0)) return cb({ ok: false });
  // The upright pill is the input bar's 'vertical'; the other looks go by their own names.
  var style = styleFn();
  var params = { glasshouse: 'osd', what: 'volume', level: level, style: !style || style === 'pill' ? 'vertical' : style };
  if (muted) params.muted = true;
  // The words the 'notice' look shows beside the level, in the TV's language.
  if (style === 'notice') params.label = labelFn();
  lunaFn('com.webos.applicationManager/launch', { id: APP, params: params }, function (r) {
    cb({ ok: !!(r && r.returnValue) });
  });
  preloadIn(PRELOAD_AFTER_MS);
}

/*
 * opts.luna (call), opts.installApp(action, cb) the input bar app's install
 * script, opts.stateDir where the marker is kept, opts.on() whether the TV is
 * on, opts.style() the look chosen on the Remote tab, opts.label() the words
 * for the 'notice' look, opts.setTimeout for the tests.
 */
function init(opts) {
  opts = opts || {};
  clearTimeout(timer);
  timer = null;
  lunaFn = opts.luna || null;
  installFn = opts.installApp || null;
  stateDir = opts.stateDir || null;
  onFn = typeof opts.on === 'function' ? opts.on : function () { return true; };
  styleFn = typeof opts.style === 'function' ? opts.style : function () { return 'pill'; };
  labelFn = typeof opts.label === 'function' ? opts.label : function () { return ''; };
  setTimer = opts.setTimeout || setTimeout;
  active = false;
  installed = false;
  installing = false;
  installTries = 0;
}

module.exports = {
  init: init,
  following: following,
  show: show,
  passKey: passKey,
  showLgBar: showLgBar,
  isActive: function () { return active; },
  restoreLgBar: restoreLgBar,
  hidden: hidden,
  APP: APP,
  OSD_KEY: OSD_KEY
};
