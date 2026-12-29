'use strict';
/*
 * lib/barpress.js - a remote key's press for Glasshouse Bar or the Home
 * Assistant bar, sent again where the bar's page never had it
 *
 * Each bar's app closes for real after use and is preloaded again a moment
 * later (lib/homebar.js, lib/habar.js). A press while that page was still
 * loading was lost: on a B8 (webOS 4.4.3) the app manager accepted the launch,
 * but the page's launch parameters still said preload, it had no window, and
 * no relaunch ever reached it, so nothing came up until the next press.
 *
 * A press can also reach the page with no window shown: on the B8 one did,
 * and the bar stayed hidden with nothing drawn.
 *
 * The key filter tells the server each press it launches a bar for, with its
 * number (lib/remotekeys.js), and each bar's page tells the server of a press
 * once its window is up for it. A press not told of is launched again, with
 * the same number, up to three times in its first 2.5 s. A page takes a
 * number it has had again only while it is hidden with nothing drawn, so a
 * launch sent again after all never closes or reopens a bar.
 *
 * The app manager also closed a bar it had just shown, about 1 press in 10 on
 * the B8: a press made just as the page preloaded after a close finished
 * loading opened the bar, and the app manager listed the app as not running
 * 130 ms later, with nothing on the page asking it to close. A later press
 * then reached a new copy of the page, which opened instead of closing. So a
 * page also says when it closes itself, and a bar that stops running in its
 * first 3 s on screen without saying so is opened again, with the same press,
 * once, where the app under it is the same: opening another app closes a bar
 * too, and that one stays closed. So does a bar whose place another overlay
 * took, such as the Input bar, which the app manager is asked for first: on a
 * B8, Inputs pressed soon after Home had the bar come back over the Input bar.
 *
 * It also says how long to leave a bar the TV closed unused before loading it
 * again. Short of memory, the TV closes what is preloaded before anything
 * else, and one loaded again at once went the same way: on a B8, up to 44
 * loads in a minute.
 *
 * Strict ES5: runs on node 0.12.
 */

var monotonicMs = require('./util').monotonicMs;

var APPS = { 'com.tvweb.homebar': true, 'com.tvweb.habar': true, 'com.tvweb.settingsbar': true };
// Glasshouse Home's app: in LG's Home's place, or one of its own.
var HOMES = { 'com.webos.app.home': true, 'com.tvweb.home': true };
// After the press: about when a page preloaded after a close is loading, and
// past it. A press later than that would surprise.
var RETRY_AT_MS = [700, 1500, 2500];

// A bar closed by the TV this soon after its page showed is opened again.
var UP_MS = 3000;
// A page's word that it closed itself can come a moment after the app has gone.
var CLOSE_GRACE_MS = 300;
// Closed unused this soon after loading, a bar counts as dropped by the TV.
// The first is loaded again as usual, the next after 5 s, then 10, 20 and 30.
var DROPPED_WITHIN_MS = 30000;
var DROPPED_WAIT_MS = 5000;
var DROPPED_WAIT_MAX_MS = 30000;
// While another bar is mid-launch or just appeared, hold off spawning a cold
// Chromium preload renderer so it does not stall the bar on screen (on a C2,
// a preload firing mid-switch stretched opens from ~80 ms to 400-500 ms).
var PRELOAD_DEFER_MS = 400;
var PRELOAD_SETTLE_MS = 600;

var lunaFn = null;
var retryAt = RETRY_AT_MS;
// The app on screen under the bars (the live state's application).
var foregroundFn = function () { return ''; };
// app id -> { press, at, under } for the bar its page says is on screen.
var shown = {};
// app id -> the press its page last said it closed on.
var closedOn = {};
// app id -> the press last opened again after the TV closed it, never twice.
var reopened = {};
// app id -> { press, tries, timer }, for the press its page has not yet taken.
var pending = {};
// app id -> the last press its page took. A page can say so before the key
// filter has told of the press: on a B8 the page had it 140 ms after the key.
var taken = {};
// app id -> when it was last seen running, whether it has been opened since,
// and how many times in a row the TV has dropped it.
var loadedAt = {};
var used = {};
var drops = {};

function init(opts) {
  opts = opts || {};
  if (opts.luna) lunaFn = opts.luna;
  if (typeof opts.foreground === 'function') foregroundFn = opts.foreground;
  retryAt = opts.retryAtMs || RETRY_AT_MS;
}

function own(map, app) { return Object.prototype.hasOwnProperty.call(map, app); }
function valid(app, n) { return own(APPS, app) && typeof n === 'number' && n > 0; }

function launch(app, n, home) {
  var params = { glasshouse: 'bar', press: n, repeat: true };
  if (home) params.home = home;
  if (lunaFn) lunaFn('com.webos.applicationManager/launch', { id: app, params: params }, function () {});
}

function schedule(app, p) {
  if (p.tries >= retryAt.length) {
    if (pending[app] === p) delete pending[app];
    console.log('bar: press ' + p.press + ' never reached ' + app + '\'s page');
    return;
  }
  var wait = retryAt[p.tries] - (p.tries ? retryAt[p.tries - 1] : 0);
  p.timer = setTimeout(function () {
    if (pending[app] !== p || !lunaFn) return;
    p.tries++;
    if (p.tries === 1) console.log('bar: press ' + p.press + ' had not reached ' + app + '\'s page; sent again');
    launch(app, p.press, p.home);
    schedule(app, p);
  }, wait);
  if (p.timer && p.timer.unref) p.timer.unref();
}

function clearOtherShown(app) {
  Object.keys(shown).forEach(function (other) {
    if (other !== app) delete shown[other];
  });
}

// The key filter launched app for press number n. A later press takes its place.
// home: Glasshouse Home's id, where the Home key opened Glasshouse Bar beside it.
function pressed(app, n, home) {
  if (!valid(app, n)) return false;
  // Opening another bar replaces whichever one was on screen: its exit is expected.
  clearOtherShown(app);
  used[app] = true;
  // Someone is using the bars: none waits longer than usual.
  drops = {};
  if (taken[app] === n) return true;
  var was = pending[app];
  if (was) clearTimeout(was.timer);
  var p = pending[app] = { press: n, tries: 0, timer: null, home: own(HOMES, home) ? home : '' };
  schedule(app, p);
  return true;
}

// app's page took press number n, with its window up.
function seen(app, n) {
  if (!valid(app, n)) return false;
  clearOtherShown(app);
  used[app] = true;
  taken[app] = n;
  if (closedOn[app] !== n) shown[app] = { press: n, at: monotonicMs(), under: foregroundFn() };
  var p = own(pending, app) ? pending[app] : null;
  if (!p || p.press !== n) return false;
  clearTimeout(p.timer);
  delete pending[app];
  return true;
}

// app's page closed itself, last having taken press n.
function closed(app, n) {
  if (!own(APPS, app)) return false;
  used[app] = true;
  if (typeof n === 'number' && n > 0) closedOn[app] = n;
  delete shown[app];
  return true;
}

/*
 * Closes app where it is on screen, or on its way there, and then calls cb: the
 * Home key held, whose press opened Glasshouse Bar, goes on to LG's Home, and
 * nothing that opens under a bar closes it.
 */
function dismiss(app, cb) {
  var p = own(pending, app) ? pending[app] : null;
  if (p) { clearTimeout(p.timer); delete pending[app]; }
  if ((!p && !own(shown, app)) || !lunaFn) return cb();
  delete shown[app];
  lunaFn('com.webos.applicationManager/launch', { id: app, params: { glasshouse: 'bar', close: true } }, function () { cb(); });
}

// Whether another app's overlay is on screen, from the app manager's answer.
function replaced(app, r) {
  var list = r && Array.isArray(r.foregroundAppInfo) ? r.foregroundAppInfo : [];
  return list.some(function (w) {
    return !!w && w.windowType === '_WEBOS_WINDOW_TYPE_OVERLAY' && !!w.appId && w.appId !== app;
  });
}

// app is no longer running (lib/homebar.js and lib/habar.js see it go).
function exited(app) {
  var s = own(shown, app) ? shown[app] : null;
  if (!s) return false;
  if (monotonicMs() - s.at > UP_MS) { delete shown[app]; return false; }
  var t = setTimeout(function () {
    if (shown[app] !== s) return;
    delete shown[app];
    if (reopened[app] === s.press || foregroundFn() !== s.under || !lunaFn) return;
    lunaFn('com.webos.applicationManager/getForegroundAppInfo', { extraInfo: true }, function (r) {
      // A press since then, for this bar or another, or a second answer.
      if (reopened[app] === s.press || taken[app] !== s.press || waiting(app) !== null || anyShown() || replaced(app, r)) return;
      reopened[app] = s.press;
      console.log('bar: the TV closed ' + app + ' as it showed press ' + s.press + '; opened again');
      launch(app, s.press);
    });
  }, CLOSE_GRACE_MS);
  if (t && t.unref) t.unref();
  return true;
}

// The TV switched on, or app was chosen or had a key set to it: counted afresh.
function fresh(app) { delete drops[app]; }

// app has started running.
function loaded(app) {
  loadedAt[app] = monotonicMs();
  used[app] = false;
}

function dropWait(app) {
  var n = own(drops, app) ? drops[app] : 0;
  return n < 2 ? 0 : Math.min(DROPPED_WAIT_MAX_MS, DROPPED_WAIT_MS * Math.pow(2, n - 2));
}

/*
 * How long to leave app, which has stopped running, before loading it again:
 * usualMs, or longer where the TV keeps dropping it. The input bar's page does
 * not say when it is opened or closed, so it waits as long as the others do.
 */
function reloadAfter(app, usualMs) {
  if (!own(APPS, app)) {
    return Object.keys(APPS).reduce(function (ms, a) { return Math.max(ms, dropWait(a)); }, usualMs);
  }
  var dropped = own(loadedAt, app) && !used[app] && monotonicMs() - loadedAt[app] < DROPPED_WITHIN_MS;
  drops[app] = dropped ? (drops[app] || 0) + 1 : 0;
  return Math.max(usualMs, dropWait(app));
}

function waiting(app) {
  return own(pending, app) ? pending[app].press : null;
}

function anyShown() {
  return Object.keys(shown).length > 0;
}

// How long a background preload of app should wait so it does not collide with
// a bar currently opening or still painting its first frames.
function preloadWait(app) {
  if (Object.keys(pending).length > 0) return PRELOAD_DEFER_MS;
  var now = monotonicMs(), best = 0;
  Object.keys(shown).forEach(function (other) {
    if (other === app) return;
    var left = PRELOAD_SETTLE_MS - (now - shown[other].at);
    if (left > best) best = left;
  });
  return best > 0 ? Math.max(100, Math.ceil(best)) : 0;
}

module.exports = {
  init: init,
  pressed: pressed,
  seen: seen,
  closed: closed,
  dismiss: dismiss,
  exited: exited,
  fresh: fresh,
  loaded: loaded,
  reloadAfter: reloadAfter,
  preloadWait: preloadWait,
  waiting: waiting,
  anyShown: anyShown
};
