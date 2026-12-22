'use strict';
/*
 * lib/inputapps.js - closes LG's input apps once they have been off screen a while
 *
 * Each HDMI input, and Live TV, is an app of LG's that stays loaded after it
 * is first opened. On an OLED65B8SLC (webOS 4.4.3) Live TV and the four HDMI
 * apps held about 275 MB between them, and one that was closed came back on
 * screen in 0.3 to 0.5 s, rather than at once.
 *
 * Off unless switched on (Apps tab, config.inputs.closeUnused). An input is
 * closed CLOSE_AFTER_MS after it leaves the screen. Live TV is closed only
 * while the TV's own channels open in Glasshouse, and not while LG records.
 *
 * Closing the app in front made a B8 relaunch the last input mid-teardown, and
 * HDMI then opened no more until a reboot. So what is in front is read again
 * just before each close, and nothing in front, on screen beside it (Multi
 * View), or sharing its process is closed.
 *
 * Offered only where LG does not load the inputs again itself. On an
 * OLED42C24LA (webOS 9.2.2) its preload manager lists every one, and had most
 * of them loaded again within 25 s of being closed. A B8's lists none.
 *
 * There is no polling: one timer, set as an input leaves the screen, as the TV
 * is switched on and as the option is.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var util = require('./util');
var compat = require('./compat');
var msg = require('./say').msg;

var CLOSE_AFTER_MS = 5 * 60 * 1000;
var POLICY_URI = 'com.webos.service.preloadmanager/getPreloadPolicy';
var LIVE_TV = 'com.webos.app.livetv';
var INPUT_APP = /^com\.webos\.app\.(hdmi\d|livetv)$/;
// LG's recorder, by its process.
var RECORDER = 'record-pipeline';

var config = {};
var lunaFn = null;
var writeSettings = null;
var tvInfoFn = function () { return {}; };
var tvOnFn = function () { return true; };
var channelsHereFn = function () { return false; };
var recordingFn = recording;
var closeAfterMs = CLOSE_AFTER_MS;
var front = '';
// App id -> when it left the screen, on util.monotonicMs's clock.
var leftAt = {};
var startedAt = 0;
var timer = null;
var checking = false;
// Whether LG loads the inputs itself, once its preload manager has said.
var reloads = null;

function init(opts) {
  opts = opts || {};
  config = opts.config || {};
  lunaFn = opts.luna || null;
  writeSettings = opts.writeSettings || null;
  if (typeof opts.tvInfo === 'function') tvInfoFn = opts.tvInfo;
  if (typeof opts.tvOn === 'function') tvOnFn = opts.tvOn;
  if (typeof opts.channelsHere === 'function') channelsHereFn = opts.channelsHere;
  recordingFn = opts.recording || recording;
  closeAfterMs = typeof opts.closeAfterMs === 'number' ? opts.closeAfterMs : CLOSE_AFTER_MS;
  front = '';
  leftAt = {};
  clearTimeout(timer);
  timer = null;
  checking = false;
  reloads = null;
}

function enabled() { return !!(config.inputs && config.inputs.closeUnused === true); }

function recording() {
  try {
    return fs.readdirSync('/proc').some(function (p) {
      if (!/^\d+$/.test(p)) return false;
      try { return fs.readFileSync('/proc/' + p + '/cmdline', 'utf8').indexOf(RECORDER) !== -1; } catch (e) { return false; }
    });
  } catch (e) { return false; }
}

/*
 * Whether closing the inputs lasts on this TV: cb(true) where the preload
 * manager lists none of them, or is not there.
 */
function offered(cb) {
  if (!lunaFn) return cb(false);
  if (reloads !== null) return cb(!reloads);
  lunaFn(POLICY_URI, {}, function (r) {
    var apps = r && r.returnValue && Array.isArray(r.applications) ? r.applications : null;
    if (!apps) return cb(true);
    reloads = apps.some(function (a) { return !!a && INPUT_APP.test(a.id) && a.isEnabled !== false; });
    cb(!reloads);
  });
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(check, ms);
  if (timer.unref) timer.unref();
}

// Every input is given the full wait from now: the server or the TV has just
// started, or the option was just switched on.
function start() {
  clearTimeout(timer);
  timer = null;
  leftAt = {};
  if (!enabled() || !lunaFn) return;
  startedAt = util.monotonicMs();
  offered(function (yes) { if (yes && enabled()) schedule(closeAfterMs); });
}

// The app in front changed (the live state's application).
function onAppChanged(appId) {
  var was = front;
  front = String(appId || '');
  if (front === was) return;
  delete leftAt[front];
  if (!INPUT_APP.test(was)) return;
  leftAt[was] = util.monotonicMs();
  if (enabled() && lunaFn && !reloads && !timer && !checking) schedule(closeAfterMs);
}

function pidOf(list, appId) {
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === appId) return list[i].processid ? String(list[i].processid) : '';
  return '';
}

/*
 * The apps on screen, as the app manager and, where it answers, the window
 * manager have them: cb(ids), or cb(null) where the app manager did not say.
 */
function onScreen(cb) {
  lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (r) {
    if (!r || r.returnValue === false || typeof r.appId !== 'string' || !r.appId) return cb(null);
    var ids = [r.appId];
    lunaFn('com.webos.surfacemanager/getForegroundAppInfo', {}, function (s) {
      var windows = s && Array.isArray(s.foregroundAppInfo) ? s.foregroundAppInfo : [];
      windows.forEach(function (w) { if (w && typeof w.appId === 'string') ids.push(w.appId); });
      cb(ids);
    });
  });
}

function closable(id) {
  return INPUT_APP.test(id) && (id !== LIVE_TV || channelsHereFn());
}

function closeOne(id, cb) {
  if (id === LIVE_TV && recordingFn()) return cb(false);
  onScreen(function (shown) {
    if (!shown || shown.indexOf(id) !== -1 || front === id) return cb(false);
    lunaFn('com.webos.applicationManager/running', {}, function (r) {
      var list = r && Array.isArray(r.running) ? r.running : [];
      var pid = pidOf(list, id);
      var shared = shown.concat(front).some(function (a) { return a !== id && pid && pidOf(list, a) === pid; });
      if (!pid || shared || front === id) return cb(false);
      lunaFn('com.webos.applicationManager/closeByAppId', { id: id }, function (c) { cb(!!(c && c.returnValue)); });
    });
  });
}

function check() {
  timer = null;
  // Switched on again, start() waits afresh.
  if (!enabled() || !lunaFn || !tvOnFn()) return;
  checking = true;
  lunaFn('com.webos.applicationManager/running', {}, function (r) {
    var list = r && Array.isArray(r.running) ? r.running : [];
    var now = util.monotonicMs();
    var due = [], wait = 0;
    list.forEach(function (a) {
      if (!a || typeof a.id !== 'string' || a.id === front || !closable(a.id)) return;
      var left = closeAfterMs - (now - (leftAt[a.id] || startedAt));
      if (left <= 0) due.push(a.id);
      else wait = wait ? Math.min(wait, left) : left;
    });
    var closed = [];
    (function next() {
      var id = due.shift();
      if (id) {
        return closeOne(id, function (ok) {
          if (ok) { closed.push(id.replace('com.webos.app.', '')); delete leftAt[id]; }
          // On screen beside another app, or being recorded from: looked at again later.
          else wait = wait || closeAfterMs;
          next();
        });
      }
      checking = false;
      if (closed.length) console.log('inputs: closed ' + closed.join(', ') + ', not on screen for ' + Math.round(closeAfterMs / 60000) + ' minutes or more');
      // One that left the screen meanwhile had no timer set for it.
      for (var k in leftAt) {
        var more = Math.max(1000, closeAfterMs - (util.monotonicMs() - leftAt[k]));
        if (leftAt[k] >= now) wait = wait ? Math.min(wait, more) : more;
      }
      if (wait && enabled() && !timer) schedule(wait);
    })();
  });
}

function setEnabled(on, cb) {
  if (!on) return save(on, cb);
  offered(function (yes) {
    if (!yes) return cb({ ok: false, error: msg('srv.inputApps.reloaded', 'This TV loads its input apps again by itself, so closing them would not help') });
    save(on, cb);
  });
}

function save(on, cb) {
  if (!writeSettings) return cb({ ok: false, error: 'no writeSettings handler configured' });
  writeSettings({ inputs: { closeUnused: on } }, function (err) {
    if (err) return cb({ ok: false, error: msg('srv.saveSettingFailed', 'could not save the setting: {error}', { error: err.message }) });
    config.inputs = config.inputs || {};
    config.inputs.closeUnused = on;
    console.log('inputs: closing unused input apps switched ' + (on ? 'on' : 'off'));
    start();
    cb({ ok: true });
  });
}

// What the Apps tab shows: cb(null) where the option is not offered.
function summary(cb) {
  offered(function (yes) { cb(yes ? describe() : null); });
}

function describe() {
  var info = compat.info('inputApps', tvInfoFn());
  return { on: enabled(), liveTv: !!channelsHereFn(), standing: info.standing, webos: info.webos, report: info.report };
}

module.exports = {
  init: init, start: start, onAppChanged: onAppChanged, setEnabled: setEnabled, enabled: enabled, summary: summary,
  CLOSE_AFTER_MS: CLOSE_AFTER_MS
};
