'use strict';
/*
 * lib/settingsbar.js - Glasshouse Settings, a simple settings drawer over the picture
 *
 * Triggered by the remote's Settings key (or any key assigned to it on the
 * Remote tab), com.tvweb.settingsbar is an overlay web app
 * (assets/settingsbar-app/ wrapping assets/settingsbar.html). Kept preloaded
 * in the background while a remote key opens it and the TV is on, so a press
 * opens it at once.
 *
 * Offers the TV's simple controls (picture mode, panel brightness, energy
 * saving, sound out, sleep timer and screen off) plus a fallback button for
 * LG's own Settings app. Holding the Settings key opens LG's Settings directly.
 *
 * Strict ES5: runs on node 0.12.
 */
var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var compat = require('./compat');
var runningApps = require('./running');
var barPress = require('./barpress');
var say = require('./say');
var msg = say.msg;

var APP = 'com.tvweb.settingsbar';
var LG_SETTINGS_APP = 'com.palm.app.settings';
var SLEEP_VALUES = ['off', '10', '30', '60', '90', '120'];
var SIMPLE_IDS = ['pictureMode', 'backlight', 'energySaving', 'eyeComfortMode', 'soundOutput'];

var AFTER_CLOSE_MS = 1200;
var AFTER_START_MS = 5000;
var AFTER_SWITCH_ON_MS = 5000;
var afterCloseMs = AFTER_CLOSE_MS;
var afterStartMs = AFTER_START_MS;
var afterSwitchOnMs = AFTER_SWITCH_ON_MS;
var MAX_FAILURES = 5;

var lunaFn = null;
/** @type {typeof import('./lgsettings') | null} */
var lgSettingsModule = null;
/** @type {typeof import('./controls') | null} */
var controlsModule = null;
/** @type {typeof import('./home') | null} */
var homeModule = null;
var wantedFn = function () { return false; };
var onFn = function () { return true; };
var tvInfoFn = null;
var clockHour12Fn = function () { return false; };
var inputNamesFn = function () { return {}; };
var webosVersion = null;
var pageFile = path.join(__dirname, '..', 'assets', 'settingsbar.html');
var pageHash = null;
var sub = null;
var running = null;
var timer = null;
var failures = 0;

function pageVersion() {
  if (pageHash === null) {
    try {
      pageHash = crypto.createHash('sha1').update(fs.readFileSync(pageFile)).digest('hex').slice(0, 12);
    } catch (e) { pageHash = ''; }
  }
  return pageHash;
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(ensure, ms);
  if (timer.unref) timer.unref();
}

function ensure() {
  timer = null;
  if (failures >= MAX_FAILURES || running !== false) return;
  if (!allowed() || !wantedFn() || !onFn() || !lunaFn) return;
  lunaFn('com.webos.applicationManager/launch', { id: APP, preload: 'full' }, function (r) {
    if (r && r.returnValue) { failures = 0; return; }
    failures++;
    console.log('settingsbar: preload refused: ' + ((r && (r.errorText || r.errorCode)) || 'no answer') +
      (failures >= MAX_FAILURES ? '; not trying again' : ''));
    if (failures < MAX_FAILURES) schedule(2000 * failures * 5);
  });
}

function runningChanged(r) {
  if (!r || !Array.isArray(r.running)) return;
  var now = r.running.some(function (a) { return a && a.id === APP; });
  var was = running;
  running = now;
  if (was === true && !now) barPress.exited(APP);
  if (now) {
    clearTimeout(timer);
    timer = null;
  } else if (was !== false) {
    schedule(afterCloseMs);
  }
}

function init(opts) {
  opts = opts || {};
  if (opts.luna) lunaFn = opts.luna;
  if (opts.lgsettings) lgSettingsModule = opts.lgsettings;
  if (opts.controls) controlsModule = opts.controls;
  if (opts.home) homeModule = opts.home;
  if ('webosVersion' in opts) webosVersion = opts.webosVersion;
  if (typeof opts.wanted === 'function') wantedFn = opts.wanted;
  if (typeof opts.on === 'function') onFn = opts.on;
  if (typeof opts.tvInfo === 'function') tvInfoFn = opts.tvInfo;
  if (typeof opts.clockHour12 === 'function') clockHour12Fn = opts.clockHour12;
  if (typeof opts.inputNames === 'function') inputNamesFn = opts.inputNames;
  if (opts.pageFile) { pageFile = opts.pageFile; pageHash = null; }
  if (typeof opts.delaysMs === 'number') {
    afterCloseMs = afterStartMs = afterSwitchOnMs = opts.delaysMs;
  }
  failures = 0;
  running = null;
}

function standing() {
  return compat.standing('inputBar', webosVersion);
}

function allowed() {
  return standing() !== 'unsupported';
}

function summary() {
  var tv = tvInfoFn ? tvInfoFn() : {};
  tv.webos = webosVersion;
  var c = compat.info('inputBar', tv, 'Glasshouse Settings');
  c.allowed = allowed();
  return c;
}

function start() {
  if (sub || !lunaFn) return;
  sub = runningApps.watch(runningChanged);
  schedule(afterStartMs);
}

function poke() {
  failures = 0;
  schedule(afterSwitchOnMs);
}

function formatContext(dims) {
  var pic = dims && dims.picture;
  if (!pic || typeof pic !== 'object') return '';
  var parts = [];
  if (pic.input && pic.input !== 'default') {
    var imap = inputNamesFn() || {};
    var label = imap[pic.input] || imap[String(pic.input).toLowerCase()];
    if (!label) {
      var m = /^hdmi[_-]?(\d+)$/i.exec(String(pic.input));
      if (m) label = 'HDMI ' + m[1];
      else if (/^comp/i.test(String(pic.input))) label = 'Component';
      else if (/^av/i.test(String(pic.input))) label = 'AV';
      else if (/^dtv|^atv|^tv/i.test(String(pic.input))) label = 'Live TV';
      else label = String(pic.input);
    }
    parts.push(label);
  }
  if (pic.dynamicRange) {
    var dr = String(pic.dynamicRange);
    var hdrMap = {
      sdr: 'SDR',
      hdr: 'HDR',
      hdr10: 'HDR10',
      hlg: 'HLG',
      dolbyHdr: 'Dolby Vision',
      dolbyVision: 'Dolby Vision',
      technicolorHdr: 'Technicolor HDR'
    };
    var hdr = hdrMap[dr] || dr.toUpperCase();
    if (hdr) parts.push(hdr);
  }
  return parts.join(' \u00b7 ');
}

function state(cb) {
  var doneCount = 0;
  var lgsData = null;
  var sleepVal = 'off';

  function finish() {
    if (++doneCount < 2) return;
    var byId = {};
    var all = (lgsData && lgsData.rows) || [];
    for (var i = 0; i < all.length; i++) byId[all[i].id] = all[i];
    var rows = [];
    for (var j = 0; j < SIMPLE_IDS.length; j++) {
      var r = byId[SIMPLE_IDS[j]];
      if (!r) continue;
      var isSwitch = r.type === 'switch';
      var entry = {
        id: r.id,
        title: r.title,
        type: isSwitch ? 'choice' : (r.type || 'choice'),
        value: isSwitch ? !!r.on : r.value,
        greyed: !!r.greyed || r.active === false
      };
      if (isSwitch) {
        entry.choices = [
          { value: false, label: msg('common.off', 'Off') },
          { value: true, label: msg('common.on', 'On') }
        ];
      } else if (entry.type === 'number') {
        entry.min = typeof r.min === 'number' ? r.min : 0;
        entry.max = typeof r.max === 'number' ? r.max : 100;
        entry.step = 5;
      } else if (Array.isArray(r.choices)) {
        entry.choices = r.choices;
      }
      rows.push(entry);
    }
    cb({
      ok: true,
      context: formatContext(lgsData && lgsData.dimensions),
      rows: rows,
      sleepTimer: { value: sleepVal, values: SLEEP_VALUES },
      screenOff: true,
      clockHour12: !!clockHour12Fn(),
      surfaceTone: homeModule && typeof homeModule.surfaceTone === 'function' ? homeModule.surfaceTone() : 'dark',
      page: pageVersion()
    });
  }

  if (lgSettingsModule) {
    lgSettingsModule.collect(['picture', 'sound'], function (r) {
      lgsData = r || null;
      finish();
    }, 3000, 30000);
  } else {
    finish();
  }

  if (lunaFn) {
    lunaFn('com.webos.service.settings/getSystemSettings', { category: 'time', keys: ['sleepTimer'] }, function (r) {
      var v = r && r.settings && r.settings.sleepTimer;
      if (v !== undefined && v !== null) {
        var s = String(v).trim();
        if (SLEEP_VALUES.indexOf(s) !== -1) sleepVal = s;
      }
      finish();
    });
  } else {
    finish();
  }
}

function act(body, cb) {
  if (!body || typeof body !== 'object') return cb({ ok: false, error: msg('srv.settingsBar.badAction', 'action expected') });
  var id = String(body.id || '');
  if (SIMPLE_IDS.indexOf(id) !== -1) {
    if (!lgSettingsModule) return cb({ ok: false, error: 'unavailable' });
    return lgSettingsModule.set(id, body.value, function (r) {
      cb(r || { ok: false, error: 'failed' });
    });
  }
  if (id === 'sleepTimer') {
    if (!controlsModule) return cb({ ok: false, error: 'unavailable' });
    return controlsModule.doControl('sleepTimer', body.value, function (r) {
      cb(r || { ok: false, error: 'failed' });
    });
  }
  if (id === 'screenOff') {
    if (!controlsModule) return cb({ ok: false, error: 'unavailable' });
    return controlsModule.doControl('screenOff', true, function (r) {
      cb(r || { ok: false, error: 'failed' });
    });
  }
  if (id === 'lgSettings') {
    if (!lunaFn) return cb({ ok: false, error: 'unavailable' });
    return lunaFn('com.webos.applicationManager/launch', { id: LG_SETTINGS_APP }, function (r) {
      cb({ ok: !!(r && r.returnValue), error: r && r.returnValue ? undefined : (r && r.errorText) || 'failed' });
    });
  }
  return cb({ ok: false, error: msg('srv.settingsBar.unknown', 'unknown setting') });
}

function open(cb) {
  if (!lunaFn) return cb({ ok: false, error: 'unavailable' });
  lunaFn('com.webos.applicationManager/launch', { id: APP, params: { glasshouse: 'settingsbar' } }, function (r) {
    cb({ ok: !!(r && r.returnValue), error: r && r.returnValue ? undefined : (r && r.errorText) || 'failed' });
  });
}

function barText(locale) {
  return {
    'settingsbar.title': say.textForLocale('settingsbar.title', 'Settings', locale),
    'settingsbar.sleepTimer': say.textForLocale('settingsbar.sleepTimer', 'Sleep timer', locale),
    'settingsbar.sleepOff': say.textForLocale('settingsbar.sleepOff', 'Off', locale),
    'settingsbar.sleepMin': say.textForLocale('settingsbar.sleepMin', '{n} min', locale),
    'settingsbar.screenOff': say.textForLocale('settingsbar.screenOff', 'Screen off', locale),
    'settingsbar.lgSettings': say.textForLocale('settingsbar.lgSettings', 'LG Settings', locale),
    'settingsbar.hintMove': say.textForLocale('settingsbar.hintMove', 'Move', locale),
    'settingsbar.hintAdjust': say.textForLocale('settingsbar.hintAdjust', 'Change', locale),
    'settingsbar.hintSelect': say.textForLocale('settingsbar.hintSelect', 'Select', locale),
    'settingsbar.hintClose': say.textForLocale('settingsbar.hintClose', 'Close', locale),
    'settingsbar.loading': say.textForLocale('settingsbar.loading', 'Reading TV settings\u2026', locale),
    'settingsbar.failed': say.textForLocale('settingsbar.failed', 'Could not read settings', locale)
  };
}

module.exports = {
  init: init,
  start: start,
  poke: poke,
  allowed: allowed,
  standing: standing,
  summary: summary,
  state: state,
  act: act,
  open: open,
  pageVersion: pageVersion,
  barText: barText,
  runningChanged: runningChanged,
  APP: APP
};
