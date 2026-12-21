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
 * saving, sound out, sleep timer and screen off), or those the owner chose, in
 * their order (settingsbar.json), plus a fallback button for LG's own Settings
 * app, always last. Only what is shown is read from the TV, so the drawer
 * opens sooner. Holding the Settings key opens LG's Settings directly.
 *
 * Strict ES5: runs on node 0.12.
 */
var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var compat = require('./compat');
var util = require('./util');
var runningApps = require('./running');
var barPress = require('./barpress');
var say = require('./say');
var msg = say.msg;

var APP = 'com.tvweb.settingsbar';
var LG_SETTINGS_APP = 'com.palm.app.settings';
var SLEEP_VALUES = ['off', '10', '30', '60', '90', '120'];
// Shown until the owner chooses.
var DEFAULT_IDS = ['pictureMode', 'backlight', 'energySaving', 'eyeComfortMode', 'soundOutput', 'sleepTimer', 'screenOff'];
// Every control the drawer can show, by the section the dashboard lists it
// under. picture and sound are lib/lgsettings.js's rows; tv are the drawer's own.
var CONTROLS = {
  picture: ['pictureMode', 'backlight', 'contrast', 'brightness', 'peakBrightness', 'localDimming', 'hdrDynamicToneMapping',
    'gamma', 'energySaving', 'eyeComfortMode', 'color', 'colorTemperature', 'sharpness', 'truMotionMode', 'motionProOLED', 'arcPerApp'],
  sound: ['soundOutput', 'soundMode', 'supportATMOS', 'soundOutputDigital', 'autoVolume', 'avSync', 'avSyncSpeaker'],
  tv: ['sleepTimer', 'screenOff', 'signalInfo']
};
var SECTIONS = ['picture', 'sound', 'tv'];
// Colour temperature is a list under another name on TVs older than the slider.
var OLDER = { colorTemperature: 'whiteBalanceColorTemperature' };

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
var signalInfoFn = function () { return false; };
var stateDir = null;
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
  if (typeof opts.signalInfo === 'function') signalInfoFn = opts.signalInfo;
  if (opts.stateDir) stateDir = opts.stateDir;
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

function sectionOf(id) {
  for (var i = 0; i < SECTIONS.length; i++) if (CONTROLS[SECTIONS[i]].indexOf(id) !== -1) return SECTIONS[i];
  return null;
}

function stateFile() { return path.join(stateDir, 'settingsbar.json'); }

// The controls shown, in order: the owner's, or the ones it comes with.
function chosen() {
  var j = stateDir ? util.readJson(stateFile(), null) : null;
  if (!j || !Array.isArray(j.controls)) return DEFAULT_IDS.slice();
  var seen = {};
  return j.controls.filter(function (id) {
    if (typeof id !== 'string' || seen[id] || !sectionOf(id)) return false;
    seen[id] = true;
    return true;
  });
}

// Whether the owner chose the controls.
function hasChoice() { return chosen().join() !== DEFAULT_IDS.join(); }

// Whether ids is a list of controls as the drawer takes them, none twice.
function validControls(ids) {
  return Array.isArray(ids) && ids.every(function (id, i) {
    return typeof id === 'string' && !!sectionOf(id) && ids.indexOf(id) === i;
  });
}

// ids in the order to show them, or null for the ones it comes with. { ok, error }.
function choose(ids) {
  if (ids !== null && !validControls(ids)) {
    return { ok: false, error: msg('srv.settingsBar.badControls', 'Those controls could not be read.') };
  }
  try {
    // Kept as a choice only where it differs, so a later default reaches those who made none.
    var same = ids === null || ids.join() === DEFAULT_IDS.join();
    util.writeJsonAtomic(stateFile(), same ? {} : { controls: ids });
  } catch (e) { return { ok: false, error: e.message }; }
  return { ok: true };
}

/*
 * The rows of lib/lgsettings.js for the controls in ids, by control id, with
 * what is on screen: cb(byId, dimensions). The picture mode is read with them
 * always, as the drawer's heading comes with it.
 */
function readRows(ids, ttl, cb) {
  if (!lgSettingsModule) return cb({}, null);
  var only = ['pictureMode'], sections = ['picture'];
  ids.forEach(function (id) {
    var section = sectionOf(id);
    if (section === 'tv') return;
    if (sections.indexOf(section) === -1) sections.push(section);
    if (only.indexOf(id) === -1) only.push(id);
    if (OLDER[id]) only.push(OLDER[id]);
  });
  lgSettingsModule.collect(sections, function (r) {
    var got = {}, byId = {};
    ((r && r.rows) || []).forEach(function (row) { got[row.id] = row; });
    ids.forEach(function (id) {
      var row = got[id] || got[OLDER[id]];
      if (row) byId[id] = row;
    });
    cb(byId, r && r.dimensions);
  }, ttl, 30000, only);
}

function entryOf(id, r) {
  var isSwitch = r.type === 'switch';
  var entry = {
    id: id,
    section: sectionOf(id),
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
    // A long range in fives, a short one by ones.
    entry.step = entry.max - entry.min > 60 ? 5 : 1;
  } else if (Array.isArray(r.choices)) {
    entry.choices = r.choices;
  }
  return entry;
}

function signalInfoTitle() { return msg('srv.remoteKeys.signalInfoAction', 'LG signal info (VRR, HDMI)'); }

function state(cb) {
  var ids = chosen();
  var waiting = 2;
  var byId = {};
  var dims = null;
  var sleepVal = 'off';

  function finish() {
    if (--waiting) return;
    var rows = [];
    ids.forEach(function (id) {
      if (byId[id]) rows.push(entryOf(id, byId[id]));
      else if (id === 'sleepTimer') rows.push({ id: id, section: 'tv', type: 'sleep', value: sleepVal, values: SLEEP_VALUES });
      else if (id === 'screenOff') rows.push({ id: id, section: 'tv', type: 'action' });
      else if (id === 'signalInfo' && signalInfoFn()) rows.push({ id: id, section: 'tv', type: 'action', title: signalInfoTitle() });
    });
    cb({
      ok: true,
      context: formatContext(dims),
      rows: rows,
      clockHour12: !!clockHour12Fn(),
      transparentBars: !!(homeModule && homeModule.transparentBars && homeModule.transparentBars()),
      surfaceTone: homeModule && typeof homeModule.surfaceTone === 'function' ? homeModule.surfaceTone() : 'dark',
      page: pageVersion()
    });
  }

  readRows(ids, 3000, function (rows, dimensions) {
    byId = rows;
    dims = dimensions;
    finish();
  });

  if (lunaFn && ids.indexOf('sleepTimer') !== -1) {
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

/*
 * For the dashboard: cb({ controls, shown, own }). controls is every control this
 * TV offers now, and any shown that it does not, by section, each { id,
 * section, title, now }; shown is the ids chosen, in order; own is whether the
 * owner chose them.
 */
function list(cb) {
  var ids = chosen();
  var all = CONTROLS.picture.concat(CONTROLS.sound);
  readRows(all, 30000, function (byId) {
    var titles = {};
    ((lgSettingsModule && lgSettingsModule.ROWS) || []).forEach(function (r) { titles[r.id] = r.title; });
    titles.sleepTimer = msg('settingsbar.sleepTimer', 'Sleep timer');
    titles.screenOff = msg('settingsbar.screenOff', 'Screen off');
    titles.signalInfo = signalInfoTitle();
    var out = [];
    SECTIONS.forEach(function (section) {
      CONTROLS[section].forEach(function (id) {
        var now = section === 'tv' ? id !== 'signalInfo' || !!signalInfoFn() : !!byId[id];
        if (now || ids.indexOf(id) !== -1) out.push({ id: id, section: section, title: titles[id] || id, now: now });
      });
    });
    cb({ ok: true, controls: out, shown: ids, own: hasChoice() });
  });
}

function act(body, cb) {
  if (!body || typeof body !== 'object') return cb({ ok: false, error: msg('srv.settingsBar.badAction', 'action expected') });
  var id = String(body.id || '');
  if (CONTROLS.picture.indexOf(id) !== -1 || CONTROLS.sound.indexOf(id) !== -1) {
    if (!lgSettingsModule) return cb({ ok: false, error: 'unavailable' });
    if (!OLDER[id]) return set(id);
    return readRows([id], 30000, function (byId) { set(byId[id] ? byId[id].id : id); });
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
  if (id === 'signalInfo') {
    if (!controlsModule) return cb({ ok: false, error: 'unavailable' });
    return controlsModule.doControl('signalInfo', 'show', function (r) {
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

  function set(row) {
    lgSettingsModule.set(row, body.value, function (r) {
      cb(r || { ok: false, error: 'failed' });
    });
  }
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
  list: list,
  chosen: chosen,
  hasChoice: hasChoice,
  choose: choose,
  validControls: validControls,
  act: act,
  open: open,
  pageVersion: pageVersion,
  barText: barText,
  runningChanged: runningChanged,
  APP: APP
};
