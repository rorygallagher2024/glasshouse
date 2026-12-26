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
 * ends. It is hidden, and a level drawn, only once the sound system has
 * reported one and the TV has logged sending it a volume key: with an LG SC9S
 * soundbar on a C2 (webOS 11.2) the TV logs no keys and the soundbar reports
 * only some presses, so LG's bar is left to show alone (#2251, #2296). A file beside the config marks it hidden, so a server that was killed,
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
var INSTALL_RETRY_MS = 15000;
/*
 * A key pressed while the bar is up reaches the bar's window, not the app
 * under it (YouTube's Back only closed the bar, a C6 on webOS 11.1). The bar
 * closes at once and the key is sent on to the TV once its window is gone:
 * the remote's keys that move or choose, by the network input's codes.
 */
var PASS_KEYS = { 38: 103, 40: 108, 37: 105, 39: 106, 13: 28, 461: 412 };
var PASS_AFTER_MS = 250;
var INSTALL_TRIES = 4;
// A busy installer, or a status call that fails, is waited out for 10 minutes (40 waits of INSTALL_RETRY_MS).
var BUSY_TRIES = 40;

var lunaFn = null;
var installFn = null;      // (action, cb): the input bar app's install script
var stateDir = null;
var onFn = function () { return true; };
var surfaceToneFn = function () { return 'graphite'; }; // the Appearance tab's colour
var styleFn = function () { return 'vertical'; };
var setTimer = setTimeout;
var active = false;        // the sound goes out over ARC with the setting on
var keySeenFn = function () { return true; }; // volume keys are known to reach the sound system (lib/speakerbar.js)
var heard = false;         // a level has come since then with keys logged, and LG's bar is hidden
var installed = false;
var installing = false;
var installTries = 0;
var busyTries = 0;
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

/*
 * The bar's app put on the TV where it is not. As the server starts, it
 * brings its other apps up to date one at a time, and the installer answers
 * busy meanwhile (ok false): that is waited out without counting as a try, or
 * the bar was given up before the installer was free and came back only when
 * the setting was switched off and on again. The wait has a limit of its own,
 * BUSY_TRIES, so an installer that never frees up is not asked for ever.
 */
function ensureApp() {
  if (installed || installing || !installFn) return;
  installing = true;
  installFn('status', function (s) {
    if (s && s.installed) return done(true);
    if (s && s.supported === false) return done(false, true);
    if (!s || s.ok === false) return done(false, false, true);
    installFn('install', function (r) { done(!!(r && r.ok), false, !!(r && r.ok === false && r.error && !r.refreshed && /progress|busy/i.test(r.error))); });
  });
  function done(ok, never, busy) {
    installing = false;
    installed = ok;
    if (ok) {
      installTries = 0;
      busyTries = 0;
      if (active) preloadIn(PRELOAD_AFTER_MS);
      return;
    }
    if (never) return console.log('volumeoverlay: the app cannot be put on this TV');
    if (!busy && ++installTries >= INSTALL_TRIES) return console.log('volumeoverlay: the app could not be put on the TV');
    if (busy && ++busyTries >= BUSY_TRIES) return console.log('volumeoverlay: the installer stayed busy for 10 minutes; the app was not put on the TV');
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
  console.log('volumeoverlay: ' + (on ? 'following the sound system over ARC' : 'LG\'s volume bar back'));
  heard = false;
  if (on) {
    // Left hidden by a server that was killed: back until it is hidden afresh.
    showLgBar();
    installTries = 0;
    busyTries = 0;
    ensureApp();
    if (installed) preloadIn(PRELOAD_AFTER_MS);
  } else {
    clearTimeout(timer);
    timer = null;
    showLgBar();
  }
}

// The sound system stopped answering: LG's bar is back until it does again.
function lost() {
  if (!heard) return;
  heard = false;
  if (lunaFn) showLgBar();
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
  if (!active || !lunaFn || !onFn() || !(level >= 0)) return cb({ ok: false });
  // LG's bar is showing until then: a second one beside it, for the few presses
  // the sound system reports, only came and went (#2296).
  if (!heard && !keySeenFn()) return cb({ ok: false });
  if (!heard) {
    heard = true;
    console.log('volumeoverlay: the sound system reports its level; LG\'s volume bar hidden');
    hideLgBar();
  }
  var style = styleFn();
  var params = { glasshouse: 'osd', what: 'volume', level: level, style: style === 'ring' ? 'ring' : 'vertical' };
  if (muted) params.muted = true;
  var tone = surfaceToneFn();
  if (tone === 'blue-grey') params.blueGrey = true;
  else if (tone === 'black') params.black = true;
  // Tried even before the app is known to be there, as it usually is from before;
  // a launch it refuses has it put on the TV.
  lunaFn('com.webos.applicationManager/launch', { id: APP, params: params }, function (r) {
    var ok = !!(r && r.returnValue);
    if (ok) installed = true;
    else { installed = false; ensureApp(); }
    cb({ ok: ok });
  });
  preloadIn(PRELOAD_AFTER_MS);
}

/*
 * opts.luna (call), opts.installApp(action, cb) the input bar app's install
 * script, opts.stateDir where the marker is kept, opts.on() whether the TV is
 * on, opts.keySeen() whether the TV logs the volume keys it sends the sound
 * system, opts.surfaceTone() the Appearance tab's colour, opts.setTimeout for the tests.
 */
function init(opts) {
  opts = opts || {};
  clearTimeout(timer);
  timer = null;
  lunaFn = opts.luna || null;
  installFn = opts.installApp || null;
  stateDir = opts.stateDir || null;
  onFn = typeof opts.on === 'function' ? opts.on : function () { return true; };
  keySeenFn = typeof opts.keySeen === 'function' ? opts.keySeen : function () { return true; };
  surfaceToneFn = typeof opts.surfaceTone === 'function' ? opts.surfaceTone : function () { return 'graphite'; };
  styleFn = typeof opts.style === 'function' ? opts.style : function () { return 'vertical'; };
  setTimer = opts.setTimeout || setTimeout;
  active = false;
  heard = false;
  installed = false;
  installing = false;
  installTries = 0;
  busyTries = 0;
}

module.exports = {
  init: init,
  following: following,
  show: show,
  lost: lost,
  passKey: passKey,
  showLgBar: showLgBar,
  isActive: function () { return active; },
  restoreLgBar: restoreLgBar,
  hidden: hidden,
  APP: APP,
  OSD_KEY: OSD_KEY
};
