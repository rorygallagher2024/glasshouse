/*
 * lib/inputbar.js - keeps the input bar loaded, so a press shows it at once
 *
 * The input bar (assets/inputbar-app/) is an overlay web app. Started on the
 * press, a C1 (webOS 6.5) had it on screen about 0.7 s later; started hidden
 * beforehand with { "preload": "full" }, the press found it loaded and it
 * was up 0.35 s after it. keepAlive in its appinfo.json was not honoured for
 * it, and PalmSystem.hide() left the window up and holding the remote's
 * focus, so it closes for real after each use and is preloaded again here.
 *
 * Preloaded while a remote key opens it and the TV is on: shortly after the
 * server starts, at each switch-on, and whenever it is no longer running,
 * seen through applicationManager/running. A preloaded app has no window,
 * takes no keys and leaves the input in front as it was.
 *
 * Offered on webOS 4 to 11, where surface-manager loads JS key filters or the
 * native Weston key filter (lib/remotekeys.js, lib/nativekeyfilter.js): with no
 * warning where it has been tried, and with one, and links to report how it
 * went, elsewhere (lib/compat). Not offered before webOS 4 (apart from webOS 2
 * Magic Remote buttons via lib/homerelay).
 * The app also draws Home Assistant voice's card on webOS 11 (lib/havoice), and
 * is preloaded for that too: on a QNED85 (webOS 11.2) the first press after a
 * restart had the card up about 3 s late, and each later one within 0.1 s.
 *
 * Strict ES5: runs on node 0.12.
 */
var luna = require('./luna');
var compat = require('./compat');
var runningApps = require('./running');
var barPress = require('./barpress');

var APP = 'com.tvweb.inputbar';
// After a close. Long enough that switching straight to another bar (500-600 ms)
// finishes before a cold preload renderer spawns, while still ready for a reopen.
var AFTER_CLOSE_MS = 700;
var AFTER_START_MS = 5000;
var AFTER_SWITCH_ON_MS = 5000;
// A launch refused this many times in a row (the app removed, say) stops the
// preloading until the server starts again.
var MAX_FAILURES = 5;

var lunaFn = null;
var wantedFn = function () { return false; };
var onFn = function () { return true; };
// Whether voice's card needs the app on webOS 11, where no key opens the bar.
var voiceFn = function () { return false; };
// Whether the Input key can open the bar via the native key filter (webOS 11) or relay (webOS 2).
var nativeFn = function () { return false; };
// Whether Glasshouse is allowed to use the TV's remote key filter (on webOS 11, Full remote keys).
var keysAllowedFn = function () { return true; };
// The TV, for lib/compat's report links.
var tvInfoFn = null;
var webosVersion = null;
var sub = null;
var running = null;     // whether the app is running, once the TV has said
var timer = null;
var failures = 0;

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(ensure, ms);
  if (timer.unref) timer.unref();
}

function ensure() {
  timer = null;
  if (failures >= MAX_FAILURES || running !== false || !compat.loadsAhead(webosVersion)) return;
  if (!((offered() && wantedFn()) || voiceFn()) || !onFn()) return;
  var defer = barPress.preloadWait(APP) || runningApps.beginPreload(APP);
  if (defer > 0) { schedule(defer); return; }
  lunaFn('com.webos.applicationManager/launch', { id: APP, preload: 'full' }, function (r) {
    if (r && r.returnValue) {
      failures = 0;
      return;
    }
    runningApps.resetPreload(APP);
    failures++;
    console.log('inputbar: preload refused: ' + ((r && (r.errorText || r.errorCode)) || 'no answer') +
      (failures >= MAX_FAILURES ? '; not trying again' : ''));
    if (failures < MAX_FAILURES) schedule(2000 * failures * 5);
  });
}

function runningChanged(r) {
  if (!r || !Array.isArray(r.running)) return;
  var now = r.running.some(function (a) { return a && a.id === APP; });
  var was = running;
  running = now;
  if (!now && was !== false) schedule(was ? runningApps.reloadAfter(APP, AFTER_CLOSE_MS) : AFTER_CLOSE_MS);
}

/*
 * opts: luna (call), config, webosVersion, writeSettings(patch, cb),
 * wanted() whether a remote key opens the bar, voice() whether voice's card
 * needs its app on webOS 11, on() whether the TV is on,
 * drop(cb) setting the keys that open it back to LG's.
 */
function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna;
  if ('webosVersion' in opts) webosVersion = opts.webosVersion;
  if (typeof opts.wanted === 'function') wantedFn = opts.wanted;
  if (typeof opts.on === 'function') onFn = opts.on;
  if (typeof opts.voice === 'function') voiceFn = opts.voice;
  if (typeof opts.native === 'function') nativeFn = opts.native;
  keysAllowedFn = typeof opts.keysAllowed === 'function' ? opts.keysAllowed : function () { return true; };
  if (typeof opts.tvInfo === 'function') tvInfoFn = opts.tvInfo;
}

// 'tried', 'untried' or 'unsupported' on this TV's webOS (lib/compat).
function standing() {
  return compat.standing('inputBar', webosVersion);
}

// Whether this TV is offered the input bar: wherever it can work.
function allowed() {
  return standing() !== 'unsupported' && keysAllowedFn();
}

// Whether the input bar itself is offered: where it can work, or via webOS 11's native key filter / webOS 2's relay.
function offered() {
  return allowed() || nativeFn();
}

// For the dashboards: its standing, the reason where it is not offered, and
// the links to report how it went where it is untried.
function summary() {
  var tv = tvInfoFn ? tvInfoFn() : {};
  tv.webos = webosVersion;
  var c = compat.info('inputBar', tv, 'The input bar');
  c.allowed = offered();
  return c;
}


function start() {
  if (sub || !lunaFn) return;
  // One subscription shared with the other bars (lib/running.js).
  sub = runningApps.watch(runningChanged);
  schedule(AFTER_START_MS);
}

// The TV switched on, a key was set to open the bar, or, after ms, a screen saver ended.
function poke(ms) {
  if (!ms) runningApps.resetPreload(APP);
  schedule(ms || AFTER_SWITCH_ON_MS);
}

// The app was put on the TV: loaded now, though it was refused while it was missing.
function appInstalled() {
  runningApps.resetPreload(APP);
  failures = 0;
  schedule(AFTER_CLOSE_MS);
}

module.exports = { init: init, start: start, poke: poke, appInstalled: appInstalled, allowed: allowed, standing: standing, summary: summary,
  // What the running-apps subscription hands over, for the tests.
  runningChanged: runningChanged,
  APP: APP };
