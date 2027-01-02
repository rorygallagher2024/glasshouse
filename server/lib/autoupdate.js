/*
 * lib/autoupdate.js - installs new releases by itself
 *
 * With **Install updates automatically** switched on on the Server tab, a
 * release the daily check has found is installed once it has been out for the
 * configured wait (three days by default), so one withdrawn in that time never
 * reaches the TV. Nobody is asked, which suits a TV no one looks after.
 *
 * Installing restarts Glasshouse, so it waits for the TV to be off: ten
 * minutes into standby, then looked at again every hour. Most TVs without
 * Stay connected stop altogether within seconds of being switched off. One
 * that did is updated shortly after it is next switched on instead, with a
 * toast. Never while a programme is being recorded or about to be, nor while
 * a channel plays.
 *
 * A release that would not install is tried three times in all, across
 * restarts, and then left for the next one.
 *
 * Strict ES5: runs on node 0.10 (webOS 2) and 0.12.
 */
var msg = require('./say').msg;

var DAY_MS = 24 * 3600 * 1000;
var DEFAULT_DELAY_DAYS = 3;
var MAX_DELAY_DAYS = 30;
var MIN_AGE_MS = DEFAULT_DELAY_DAYS * DAY_MS;
// Off this long before anything is installed, so a TV switched straight back on is left alone.
var OFF_MS = 10 * 60 * 1000;
var HOURLY_MS = 3600 * 1000;
// After a wake the Home screen, the network and LG's own are still coming up.
var WAKE_DELAY_MS = 60 * 1000;
var BUSY_RETRY_MS = 10 * 60 * 1000;
var BUSY_RETRIES = 12;
var MAX_TRIES = 3;

var config = {};
/** @type {any} */
var updater = null;
var writeSettings = null;
/** @type {function(string, function(any): void): void} */
var installFn = function (version, cb) { cb({ ok: false }); };
/** @type {function(string): void} */
var toastFn = function () {};
// Whether something is going on that a restart would cut short.
var busyFn = function () { return false; };
var nowFn = function () { return Date.now(); };
var offMs = OFF_MS, wakeDelayMs = WAKE_DELAY_MS, busyRetryMs = BUSY_RETRY_MS, hourlyMs = HOURLY_MS;
/** @type {any} */
var timer = null;
var offSince = null;    // when the TV went off, by the clock on the wall
var ranWhileOff = false; // whether the TV kept going long enough to be updated while off
var working = false;

function init(opts) {
  opts = opts || {};
  config = opts.config || {};
  updater = opts.updater || null;
  writeSettings = opts.writeSettings || null;
  installFn = opts.install || function (version, cb) { cb({ ok: false }); };
  toastFn = opts.toast || function () {};
  busyFn = opts.busy || function () { return false; };
  nowFn = opts.now || function () { return Date.now(); };
  offMs = typeof opts.offMs === 'number' ? opts.offMs : OFF_MS;
  wakeDelayMs = typeof opts.wakeDelayMs === 'number' ? opts.wakeDelayMs : WAKE_DELAY_MS;
  busyRetryMs = typeof opts.busyRetryMs === 'number' ? opts.busyRetryMs : BUSY_RETRY_MS;
  hourlyMs = typeof opts.hourlyMs === 'number' ? opts.hourlyMs : HOURLY_MS;
  stopTimer();
  offSince = null;
  ranWhileOff = false;
  working = false;
}

function stopTimer() {
  clearTimeout(timer);
  timer = null;
}

function later(fn, ms) {
  stopTimer();
  timer = setTimeout(function () { timer = null; fn(); }, ms);
  // Not what keeps the server, or a test, running.
  if (timer.unref) timer.unref();
}

function isDelayDays(v) {
  return typeof v === 'number' && v % 1 === 0 && v >= 0 && v <= MAX_DELAY_DAYS;
}

function delayDaysFor(u) {
  var d = u && u.autoDelayDays;
  return isDelayDays(d) ? (d || 0) : DEFAULT_DELAY_DAYS;
}

function delayDays() {
  return delayDaysFor(config.update);
}

function parseDelayDays(v) {
  if (typeof v === 'string') {
    var s = v.trim();
    if (!/^\d+$/.test(s)) return null;
    v = parseInt(s, 10);
  }
  return isDelayDays(v) ? (v || 0) : null;
}

function enabled() {
  return !!(config.update && config.update.auto && config.update.check && config.allowControl && updater);
}

// How often this release has been tried already.
function triesOf(version) {
  var t = config.update && config.update.autoTried;
  return t && t.version === version && t.tries > 0 ? t.tries : 0;
}

function countTry(version, cb) {
  var tried = { version: version, tries: triesOf(version) + 1 };
  config.update.autoTried = tried;
  if (!writeSettings) return cb();
  // Kept before the install, as the restart after it ends this process.
  writeSettings({ update: { autoTried: tried } }, function (err) {
    if (err) console.error('update: could not save the attempt: ' + err.message);
    cb();
  });
}

// The release to install now, or null.
function due() {
  if (!enabled() || working || updater.isBusy()) return null;
  var version = updater.settledRelease(delayDays() * DAY_MS, nowFn());
  return version && triesOf(version) < MAX_TRIES ? version : null;
}

/*
 * What installs by itself next, for the dashboard: { version, at }, at being when its wait is over, or 0
 * where it already is. Null with nothing waiting, or only releases tried three times.
 */
function next() {
  if (!enabled()) return null;
  var wait = delayDays() * DAY_MS, now = nowFn();
  var ready = updater.settledRelease(wait, now);
  if (ready && triesOf(ready) < MAX_TRIES) return { version: ready, at: 0 };
  var first = null;
  updater.newerReleases().forEach(function (r) {
    var at = r.published + wait;
    if (r.published && at > now && triesOf(r.version) < MAX_TRIES && (!first || at < first.at)) first = { version: r.version, at: at };
  });
  return first;
}

/*
 * cb('installing' | 'busy' | 'offline' | 'no'). stillRight is asked again once
 * GitHub has answered, as the TV may have been switched on or off meanwhile.
 */
function attempt(stillRight, onStart, cb) {
  if (!enabled()) return cb('no');
  updater.freshen(function (err) {
    if (!stillRight()) return cb('no');
    var version = due();
    if (!version) return cb(err ? 'offline' : 'no');
    if (busyFn()) return cb('busy');
    working = true;
    countTry(version, function () {
      console.log('update: installing v' + version + ' automatically');
      onStart(version);
      installFn(version, function (r) {
        working = false;
        if (r && r.ok === false) console.error('update: v' + version + ' did not install: ' + (r.error || 'no reason given'));
      });
      cb('installing');
    });
  });
}

function isOff() { return offSince !== null; }

function whileOff() {
  ranWhileOff = true;
  attempt(isOff, function () {}, function () {
    if (isOff()) later(whileOff, hourlyMs);
  });
}

// The TV switched off: standby, not a screen saver or the picture alone.
function onOff() {
  if (isOff()) return;
  offSince = nowFn();
  ranWhileOff = false;
  later(whileOff, offMs);
}

/*
 * The TV switched on. started: it has only just started, from fully off.
 * Otherwise a TV that was off for long enough, yet did not run meanwhile, was
 * asleep: nothing can be installed on it while it is off.
 */
function onWake(started) {
  var asleep = started || (isOff() && !ranWhileOff && nowFn() - offSince >= offMs);
  offSince = null;
  stopTimer();
  if (!asleep || !enabled()) return;
  var tries = 0;
  (function wait(ms) {
    later(function () {
      attempt(function () { return !isOff(); }, function (version) {
        toastFn(msg('srv.updateAsk.installing', 'Updating Glasshouse to {version}. It restarts when done.', { version: version }));
      }, function (what) {
        if ((what === 'busy' || what === 'offline') && !isOff() && ++tries <= BUSY_RETRIES) wait(what === 'offline' ? wakeDelayMs : busyRetryMs);
      });
    }, ms);
  })(wakeDelayMs);
}

// One or the other: being asked about a release, or not.
function setEnabled(on, cb) {
  if (!writeSettings) return cb({ ok: false, error: 'no writeSettings handler configured' });
  var patch = on ? { auto: true, askOnTv: false } : { auto: false };
  writeSettings({ update: patch }, function (err) {
    if (err) return cb({ ok: false, error: msg('srv.saveSettingFailed', 'could not save the setting: {error}', { error: err.message }) });
    config.update = config.update || {};
    for (var k in patch) config.update[k] = patch[k];
    console.log('update: installing automatically switched ' + (on ? 'on' : 'off'));
    cb({ ok: true });
  });
}

function setDelayDays(value, cb) {
  if (!writeSettings) return cb({ ok: false, error: 'no writeSettings handler configured' });
  var days = parseDelayDays(value);
  if (days === null) {
    return cb({ ok: false, error: msg('srv.autoUpdate.badDelay', 'Automatic update delay takes a whole number of days from 0 to {max}', { max: MAX_DELAY_DAYS }) });
  }
  writeSettings({ update: { autoDelayDays: days } }, function (err) {
    if (err) return cb({ ok: false, error: msg('srv.saveSettingFailed', 'could not save the setting: {error}', { error: err.message }) });
    config.update = config.update || {};
    config.update.autoDelayDays = days;
    console.log('update: automatic install delay set to ' + (days === 0 ? 'straight away' : days + (days === 1 ? ' day' : ' days')));
    cb({ ok: true });
  });
}

module.exports = {
  MIN_AGE_MS: MIN_AGE_MS,
  DEFAULT_DELAY_DAYS: DEFAULT_DELAY_DAYS,
  MAX_DELAY_DAYS: MAX_DELAY_DAYS,
  isDelayDays: isDelayDays,
  delayDaysFor: delayDaysFor,
  delayDays: delayDays,
  init: init,
  due: due,
  next: next,
  onOff: onOff,
  onWake: onWake,
  setEnabled: setEnabled,
  setDelayDays: setDelayDays
};
