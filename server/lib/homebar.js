'use strict';
/*
 * lib/homebar.js - Glasshouse Bar, a launcher as a row over the picture
 *
 * Chosen under Choose your launcher, the remote's Home key opens a row along
 * the bottom of the screen over whatever is playing (assets/homebar-app/):
 * Glasshouse Home's apps and inputs, as arranged on the Home tab, and LG's
 * Home. LG's Home keeps its place, so what the TV shows when it switches on
 * is LG's, as without Glasshouse Home.
 *
 * It is an overlay window opened by the remote key filter, as the input bar
 * is, so it is offered where the input bar is (lib/compat): webOS 4 to 10,
 * with a warning and links to report how it went where it is untried.
 * webOS 3 has no key filters and webOS 11's keys are LG's own.
 *
 * webOS 2 has no key filters either. There the Magic Remote's Home button is
 * taken before LG's ribbon (lib/homerelay) and the server opens the Bar: as
 * the button goes down, as the filter does, with a held one going on to LG's
 * Home.
 *
 * Kept loaded in the background while chosen and the TV is on, as the input
 * bar is, so a press shows it at once.
 *
 * While it is the launcher, an app that closes goes back to the last input
 * rather than LG's Home (syncLastApp). Glasshouse Home has the same as an
 * option on webOS 5 and 6 (lib/home.js closeToLastInput).
 *
 * A remote key can also open it, set on the Remote tab, with Glasshouse Home
 * or LG's Home keeping the Home key (#1499): it is kept loaded then too, and
 * its app stays on the TV while either opens it (lib/remotekeys installs it
 * for a key).
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var luna = require('./luna');
var runningApps = require('./running');
var barPress = require('./barpress');
var util = require('./util');
var msg = require('./say').msg;

var APP = 'com.tvweb.homebar';
var AFTER_CLOSE_MS = 1200;
var AFTER_START_MS = 5000;
var AFTER_SWITCH_ON_MS = 5000;
var afterCloseMs = AFTER_CLOSE_MS, afterStartMs = AFTER_START_MS, afterSwitchOnMs = AFTER_SWITCH_ON_MS;
var LEAVE_POLL_MS = 100, LEAVE_WAIT_MS = 1500;
var leavePollMs = LEAVE_POLL_MS, leaveWaitMs = LEAVE_WAIT_MS;
var SKIP_CARD_APPS = {
  'com.webos.app.home': true, 'com.tvweb.home': true, 'com.tvweb.homebar': true,
  'com.tvweb.inputbar': true, 'com.tvweb.habar': true, 'com.tvweb.settingsbar': true, 'com.tvweb.ask': true, 'com.tvweb.hacamera': true,
  'com.tvweb.wakefocus': true, 'com.webos.app.screensaver': true, 'com.tvweb.homeinput': true
};
var MAX_FAILURES = 5;

var lunaFn = null;
var stateDir = '/var/lib/tvweb';
var appFn = function (action, cb) { cb({ ok: false }); };
var setHomeKeyFn = function (id, cb) { cb({ ok: false }); };
var allowedFn = function () { return false; };
// webOS 11: whether the Home key can open it, with LG's key handler changed (lib/guidepatch), whether it has been,
// and applyKeys(cb) making the change or taking it back as the choice stands.
var nativeFn = function () { return false; };
var nativeOnFn = function () { return false; };
var applyKeysFn = function (cb) { cb(true); };
// webOS 2: whether the Magic Remote's Home can be taken for it (lib/homerelay), taking it or
// giving it back, using a press for the screen saver or a dark screen, and opening LG's Home.
var relayFn = function () { return false; };
/** @type {function(boolean): void} */
var relayWantFn = function () {};
var usePressFn = function () { return false; };
var openLgHomeFn = function () {};
var launchFn = null;
var HOLD_MS = 800;
var LATE_RELEASE_MS = 100;
var holdMs = HOLD_MS;
var holdTimer = null;
var standingFn = function () { return 'unsupported'; };
// The input bar's standing on this TV (lib/compat's info): the webOS version, and
// the links to report how it went where it is untried.
var compatFn = function () { return {}; };
var onFn = function () { return true; };
// Glasshouse Home, or a launcher in its place, given back to LG's Home first.
var homeOffFn = function (cb) { cb({ ok: true }); };
var homeInFrontFn = function () { return false; };
var lastCardAppFn = function () { return ''; };
// Glasshouse Home's id where a Home press now opens the Bar beside it (lib/home.js barHome), or ''.
var barHomeFn = function () { return ''; };
// Whether Glasshouse Home, as the launcher, has an app that closes go back to the last input (lib/home.js).
var homeToInputFn = function () { return false; };
// Whether a remote key is set to open it (lib/remotekeys opensHomeBar).
var byKeyFn = function () { return false; };
var Subscription = luna.Subscription;
var sub = null, running = null, timer = null, failures = 0;
// While it is being chosen: its app stays, though Glasshouse Home, going, no longer opens it.
var taking = false;

function stateFile() { return path.join(stateDir, 'homebar.json'); }

function enabled() {
  var j = util.readJson(stateFile(), null);
  return !!(j && j.enabled === true);
}

// Opened by the Home key as the launcher, or by a remote key.
function wanted() { return enabled() || byKeyFn(); }

// lastApp: LG's own value of LAST_APP_KEY, kept while it is changed.
function lastAppKept() {
  var j = util.readJson(stateFile(), null);
  return j && typeof j.lastApp === 'string' ? j.lastApp : '';
}

function save(on, lastApp) {
  var kept = lastApp === undefined ? lastAppKept() : lastApp;
  var j = { enabled: on };
  if (kept) j.lastApp = kept;
  if (on || kept) util.writeJsonAtomic(stateFile(), j);
  else if (fs.existsSync(stateFile())) fs.unlinkSync(stateFile());
}

/*
 * What sam opens once the app in front closes: "idleApp" is LG's Home,
 * "lastInputApp" the last input. On a C2 (webOS 9.2.2, "idleApp" from LG) Back
 * out of AirPlay had LG's Home launched 24 ms after the press, too soon to
 * open anything ahead of it. sam follows the setting as it changes. Changed
 * only from "idleApp", so a TV without the setting is left alone, and put back
 * when another launcher is chosen. After a full restart sam on a C1
 * (webOS 6.5.3), resumed from a snapshot, goes by "idleApp" with "lastInputApp"
 * set, until that is written again. So it is written at each start where it was
 * changed here, without reading it first: the TV can fail to answer that early.
 * cb(ok, set), set being whether the TV is on "lastInputApp" now. One at a time:
 * from Glasshouse Bar to Glasshouse Home, LG's value is still being put back as
 * the next is asked for.
 */
// A C1's settings service left the write unanswered 0.7 s after the server was up, on a cold start:
// asked again after each of these.
var LAST_APP_RETRY_MS = [2000, 5000, 15000, 60000];
var lastAppRetryMs = LAST_APP_RETRY_MS;
var LAST_APP_KEY = 'lastAppHandlerPolicy';
function writeLastApp(value, cb) {
  var settings = {};
  settings[LAST_APP_KEY] = value;
  lunaFn('com.webos.service.settings/setSystemSettings', { category: 'general', settings: settings }, function (r) {
    cb(!!(r && r.returnValue));
  });
}

function lastInputWanted() { return enabled() || homeToInputFn(); }

var lastAppBusy = false, lastAppNext = [], lastAppTimer = null, lastAppTries = 0;
var lastAppSet = false;        // the TV took "lastInputApp" since the server started
function syncLastApp(cb) {
  lastAppTries = 0;
  runLastApp(cb);
}

function runLastApp(cb) {
  if (lastAppBusy) return lastAppNext.push(cb);
  lastAppBusy = true;
  clearTimeout(lastAppTimer);
  syncLastAppNow(function (ok, set) {
    lastAppBusy = false;
    lastAppSet = !!set;
    if (!ok && lastAppTries < lastAppRetryMs.length) {
      lastAppTimer = setTimeout(runLastApp, lastAppRetryMs[lastAppTries++]);
      if (lastAppTimer.unref) lastAppTimer.unref();
    }
    if (cb) cb(ok, set);
    if (!lastAppBusy && lastAppNext.length) runLastApp(lastAppNext.shift());
  });
}

function syncLastAppNow(cb) {
  if (!lunaFn) return cb(true, false);
  if (!lastInputWanted()) return restoreLastApp(function (ok) { cb(ok, false); });
  if (lastAppKept() === 'idleApp') return change();
  lunaFn('com.webos.service.settings/getSystemSettings', { category: 'general', keys: [LAST_APP_KEY] }, function (r, raw) {
    // luna-send can exit non-zero on a refusal itself, with the reply only in raw.
    try { r = r || JSON.parse(raw); } catch (e) {}
    var value = r && r.settings && r.settings[LAST_APP_KEY];
    if (!r) return cb(false, false);
    // A CX (webOS 5.6.2) has no such setting and goes back to the last input by itself: nothing to write.
    if (lastInputWanted() && /no matched result/i.test(String(r.errorText || ''))) return cb(true, true);
    if (!lastInputWanted() || value !== 'idleApp') return cb(true, value === 'lastInputApp');
    try { save(enabled(), 'idleApp'); } catch (e) { return cb(false, false); }
    change();
  });
  function change() {
    writeLastApp('lastInputApp', function (ok) {
      console.log(ok ? 'homebar: an app that closes goes back to the last input' : 'homebar: could not set what opens after an app');
      cb(ok, ok);
    });
  }
}

function restoreLastApp(cb) {
  var kept = lastAppKept();
  if (!kept) return cb(true);
  writeLastApp(kept, function (ok) {
    if (!ok) {
      console.error('homebar: could not put back what opens after an app');
      return cb(false);
    }
    try { save(enabled(), ''); } catch (e) { return cb(false); }
    console.log('homebar: an app that closes goes to LG\'s Home again');
    cb(true);
  });
}

// Before uninstalling, with Glasshouse Bar still chosen: no write asked for again after it.
function restoreForGood(cb) {
  clearTimeout(lastAppTimer);
  lastAppTries = lastAppRetryMs.length;
  if (lastAppBusy) return lastAppNext.push(function () { restoreLastApp(cb); });
  restoreLastApp(cb);
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(ensure, ms);
  if (timer.unref) timer.unref();
}

function ensure() {
  timer = null;
  if (failures >= MAX_FAILURES || running !== false) return;
  if (!wanted() || !offered() || !onFn()) return;
  /*
   * Never on webOS 2: it puts even a page that is only being loaded in front, where
   * it had every number button meant for Live TV (a 55EG910V, 2.2.3). There the
   * press that opens the Bar loads it.
   */
  if (viaRelay()) return;
  var defer = barPress.preloadWait(APP) || runningApps.beginPreload(APP);
  if (defer > 0) { schedule(defer); return; }
  lunaFn('com.webos.applicationManager/launch', { id: APP, preload: 'full' }, function (r) {
    if (r && r.returnValue) { failures = 0; return; }
    runningApps.resetPreload(APP);
    failures++;
    console.log('homebar: preload refused: ' + ((r && (r.errorText || r.errorCode)) || 'no answer') +
      (failures >= MAX_FAILURES ? '; not trying again' : ''));
    if (failures < MAX_FAILURES) schedule(2000 * failures * 5);
  });
}

function runningChanged(r) {
  if (!r || !Array.isArray(r.running)) return;
  var now = r.running.some(function (a) { return a && a.id === APP; });
  var was = running;
  running = now;
  // Closed by the TV just as it showed: lib/barpress opens it again.
  if (was === true && !now) barPress.exited(APP);
  if (now) {
    clearTimeout(timer);
    timer = null;
  } else if (was !== false) {
    schedule(was ? runningApps.reloadAfter(APP, afterCloseMs) : afterCloseMs);
  }
}

/*
 * opts: luna (call), stateDir, app(action, cb) installing or removing its app,
 * setHomeKey(id, cb) pointing the Home key at an app ('' for LG's), allowed()
 * and standing() as the input bar's, on() whether the TV is on, homeOff(cb)
 * giving LG's Home its place back, byKey() whether a remote key opens it.
 */
function init(opts) {
  opts = opts || {};
  if (opts.luna) lunaFn = opts.luna;
  if (opts.stateDir) stateDir = opts.stateDir;
  if (typeof opts.app === 'function') appFn = opts.app;
  if (typeof opts.setHomeKey === 'function') setHomeKeyFn = opts.setHomeKey;
  if (typeof opts.allowed === 'function') allowedFn = opts.allowed;
  if (typeof opts.native === 'function') nativeFn = opts.native;
  if (typeof opts.nativeOn === 'function') nativeOnFn = opts.nativeOn;
  if (typeof opts.applyKeys === 'function') applyKeysFn = opts.applyKeys;
  if (typeof opts.relay === 'function') relayFn = opts.relay;
  if (typeof opts.relayWant === 'function') relayWantFn = opts.relayWant;
  if (typeof opts.usePress === 'function') usePressFn = opts.usePress;
  if (typeof opts.openLgHome === 'function') openLgHomeFn = opts.openLgHome;
  if (opts.lunaUrgent) launchFn = opts.lunaUrgent;
  if (typeof opts.holdMs === 'number') holdMs = opts.holdMs;
  if (typeof opts.standing === 'function') standingFn = opts.standing;
  if (typeof opts.compat === 'function') compatFn = opts.compat;
  if (typeof opts.on === 'function') onFn = opts.on;
  if (typeof opts.homeOff === 'function') homeOffFn = opts.homeOff;
  if (typeof opts.homeInFront === 'function') homeInFrontFn = opts.homeInFront;
  if (typeof opts.lastCardApp === 'function') lastCardAppFn = opts.lastCardApp;
  if (typeof opts.barHome === 'function') barHomeFn = opts.barHome;
  lastAppRetryMs = opts.lastAppRetryMs || LAST_APP_RETRY_MS;
  if (typeof opts.homeToInput === 'function') homeToInputFn = opts.homeToInput;
  if (typeof opts.byKey === 'function') byKeyFn = opts.byKey;
  if (opts.Subscription) Subscription = opts.Subscription;
  // For the tests.
  if (opts.delaysMs) {
    afterCloseMs = afterStartMs = afterSwitchOnMs = opts.delaysMs;
    leavePollMs = opts.delaysMs;
    leaveWaitMs = opts.delaysMs * 10;
  }
  if (typeof opts.leavePollMs === 'number') leavePollMs = opts.leavePollMs;
  if (typeof opts.leaveWaitMs === 'number') leaveWaitMs = opts.leaveWaitMs;
}

// Whether Glasshouse Bar is offered: where the remote key filter can open it, on webOS 11 where the Home key can be changed, and on webOS 2 where the button can be taken.
function offered() { return allowedFn() || nativeFn() || relayFn(); }

// Whether it is opened through a change to the Home key's library, as on webOS 11.
function viaLibrary() { return !allowedFn() && nativeFn(); }

// Whether the server opens it, for a Home button taken by lib/homerelay, as on webOS 2.
function viaRelay() { return !allowedFn() && !nativeFn() && relayFn(); }

/*
 * The Magic Remote's Home, down or up, from lib/homerelay. Numbered as the key
 * filter numbers its presses, for the page to tell a new one from a repeat.
 */
function homeKey(down) {
  clearTimeout(holdTimer);
  holdTimer = null;
  if (!down || !enabled() || !viaRelay() || !lunaFn) return;
  if (usePressFn()) return;
  var press = Date.now();
  (launchFn || lunaFn)('com.webos.applicationManager/launch', { id: APP, params: { glasshouse: 'bar', press: press } }, function (r) {
    if (!r || !r.returnValue) console.error('homebar: the Home button could not open Glasshouse Bar');
  });
  barPress.pressed(APP, press);
  /*
   * Held, if its release is not waiting to be read: a server busy for longer
   * than holdMs, as in its first seconds, gets to this timer before the
   * release. A short press opened LG's Home then (a 55EG910V, 2.2.3).
   */
  holdTimer = setTimeout(function () {
    holdTimer = setTimeout(function () {
      holdTimer = null;
      openLgHome();
    }, LATE_RELEASE_MS);
  }, holdMs);
}

// LG's Home, for a held button or its tile: webOS 2 has no app of it to launch.
function openLgHome() {
  if (!enabled() || !viaRelay()) return false;
  barPress.dismiss(APP, function () { openLgHomeFn(); });
  return true;
}

// For a Home press that does not pass the key filter, from a dashboard, a phone or Home Assistant.
function besideHome() { return (allowedFn() || nativeFn()) ? barHomeFn() : ''; }

function status() {
  var s = { enabled: enabled(), offered: offered(), standing: standingFn() };
  if (viaLibrary()) s.native = true;
  if (viaRelay()) s.relay = msg('srv.homebar.magicOnly', 'On this TV, Glasshouse Bar opens from the Magic Remote. The Home button of a standard remote still opens LG\u2019s Home.');
  if (byKeyFn()) s.byKey = true;
  if (s.standing === 'untried') {
    var c = compatFn();
    s.webos = c.webos || null;
    if (c.report) s.report = c.report;
  }
  return s;
}

function fail(error) { return { ok: false, error: error }; }

function usableCard(id) {
  return typeof id === 'string' && id && !SKIP_CARD_APPS[id] ? id : '';
}

function pickUnderlay(cb) {
  var id = usableCard(lastCardAppFn());
  if (id) return cb(id);
  if (!lunaFn) return cb('');
  lunaFn('com.webos.service.settings/getSystemSettings', {
    category: 'general',
    keys: ['lastInputApp', 'physicalLastInputApp']
  }, function (r) {
    var s = r && r.settings;
    cb(usableCard(s && s.lastInputApp) || usableCard(s && s.physicalLastInputApp));
  });
}

function leaveHome(cb) {
  if (!lunaFn) return cb();
  pickUnderlay(function (id) {
    if (!id) return cb();
    lunaFn('com.webos.applicationManager/launch', { id: id }, function (r) {
      if (!r || r.returnValue === false || !homeInFrontFn()) return cb();
      var deadline = Date.now() + leaveWaitMs;
      (function waitLeft() {
        if (!homeInFrontFn() || Date.now() >= deadline) return cb();
        setTimeout(waitLeft, leavePollMs);
      })();
    });
  });
}

// The Home button taken for the Bar, or LG's again.
function relayHome(id, cb) {
  relayWantFn(id === APP);
  cb({ ok: true });
}

/*
 * Chosen: LG's Home given its place back, the app installed and the Home key
 * pointed at it. Undone where a step fails, so the TV is left as it was.
 */
function enable(cb) {
  var done = cb || function () {};
  cb = function (r) { taking = false; done(r); };
  if (!offered()) return cb(fail(msg('srv.homebar.notOffered', 'Glasshouse Bar is not offered on this TV.')));
  var showNow = homeInFrontFn();
  taking = true;
  // Install the Bar app before giving LG's Home back, so switching from Glasshouse Home
  // leaves no gap waiting on installation and can open Glasshouse Bar right away.
  appFn('install', function (installed) {
    if (!installed || !installed.ok) return cb(fail(msg('srv.homebar.install', 'Could not install Glasshouse Bar\'s app.')));
    function switchOver() {
      homeOffFn(function (off) {
        if (!off || !off.ok) {
          if (!byKeyFn()) appFn('remove', function () {});
          return cb(fail((off && off.error) || msg('srv.homebar.homeOff', 'Could not give LG\'s Home its place back.')));
        }
        // webOS 11: the Home key's library is changed, with the choice saved first as that reads it.
        var keyHome = viaLibrary() ? function (id, done) {
          try { save(id === APP); } catch (e) { return done({ ok: false }); }
          applyKeysFn(function () { done({ ok: nativeOnFn() === (id === APP) }); });
        } : viaRelay() ? relayHome : setHomeKeyFn;
        keyHome(APP, function (keyed) {
          if (!keyed || !keyed.ok) {
            if (viaLibrary()) { try { save(false); } catch (e) {} applyKeysFn(function () {}); }
            if (!byKeyFn()) appFn('remove', function () {});
            return cb(fail(msg('srv.homebar.key', 'Could not give the Home key to Glasshouse Bar.')));
          }
          try { save(true); } catch (e) { return cb(fail(e.message)); }
          console.log('homebar: chosen; the Home key opens Glasshouse Bar');
          syncLastApp();
          failures = 0;
          poke();
          if (showNow && lunaFn) {
            lunaFn('com.webos.applicationManager/launch', { id: APP, params: { press: Date.now() } }, function () {});
          }
          cb({ ok: true, bar: status() });
        });
      });
    }
    // Move Home out of the foreground before releasing takeover calls killApp,
    // so sam's last_input_handler sees the previous app/input instead of opening LG's Home.
    if (showNow && lunaFn) return leaveHome(switchOver);
    switchOver();
  });
}

// Back to LG's Home: the Home key LG's again and the app removed, unless a remote key still opens it.
function disable(cb) {
  cb = cb || function () {};
  if (!enabled()) return cb({ ok: true, bar: status() });
  var giveBack = viaLibrary() ? function (id, done) {
    try { save(false); } catch (e) { return done({ ok: false }); }
    applyKeysFn(function () { done({ ok: !nativeOnFn() }); });
  } : viaRelay() ? relayHome : setHomeKeyFn;
  giveBack('', function (keyed) {
    if (!keyed || !keyed.ok) return cb(fail(msg('srv.homebar.keyBack', 'Could not give the Home key back to LG.')));
    try { save(false); } catch (e) { return cb(fail(e.message)); }
    syncLastApp();
    if (byKeyFn()) {
      console.log('homebar: switched off; the Home key is LG\'s again, and a remote key still opens Glasshouse Bar');
      return cb({ ok: true, bar: status() });
    }
    clearTimeout(timer);
    appFn('remove', function () {
      console.log('homebar: switched off; the Home key is LG\'s again');
      cb({ ok: true, bar: status() });
    });
  });
}

function start() {
  if (enabled() && viaRelay()) relayWantFn(true);
  syncLastApp();
  watch();
}

function watch() {
  if (sub || !lunaFn || !wanted()) return;
  // One subscription shared with the other bars (lib/running.js).
  sub = runningApps.watch(runningChanged, Subscription);
  schedule(afterStartMs);
}

// The TV switched on, a key was set to open it, or, after ms, a screen saver ended.
function poke(ms) {
  if (!ms) runningApps.resetPreload(APP);
  if (!wanted()) return;
  if (!sub) return watch();
  schedule(ms || afterSwitchOnMs);
}

// A remote key set to open it: loaded from now on, with its preload tried afresh.
function keySet() {
  failures = 0;
  poke();
}

module.exports = { init: init, syncLastApp: syncLastApp, lastInputWanted: lastInputWanted, lastInputSet: function () { return lastAppSet; }, restoreLastApp: restoreForGood, start: start, poke: poke, keySet: keySet, enable: enable, disable: disable, homeKey: homeKey, openLgHome: openLgHome,
  enabled: enabled, besideHome: besideHome, keepsApp: function () { return taking || enabled(); }, status: status, runningChanged: runningChanged, APP: APP };

// tvwebctl restore-keys, before uninstalling: what opens after an app as LG had it.
if (require.main === module && process.argv[2] === '--restore') {
  init({ luna: luna.call, stateDir: path.join(__dirname, '..') });
  restoreLastApp(function (ok) { process.exit(ok ? 0 : 1); });
}
