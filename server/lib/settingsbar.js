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
 * Three more pages open in the same drawer, so none costs anything until it
 * is looked at: Picture, the rest of the picture settings by group, Bluetooth,
 * the devices to connect while the sound goes out over it, and Game, the frame
 * rate and LG's Game Optimizer settings, which comes first while the picture
 * mode is a game one. White balance and colour management stay on the
 * dashboard's Picture tab.
 *
 * Strict ES5: runs on node 0.12.
 */
var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var compat = require('./compat');
var util = require('./util');
var monotonicMs = util.monotonicMs;
var runningApps = require('./running');
var barPress = require('./barpress');
var timers = require('./timers');
var names = require('./names');
var say = require('./say');
var msg = say.msg;

var APP = 'com.tvweb.settingsbar';
var LG_SETTINGS_APP = 'com.palm.app.settings';
var SLEEP_VALUES = ['off', '10', '30', '60', '90', '120'];
// Shown until the owner chooses.
var DEFAULT_IDS = ['pictureMode', 'backlight', 'energySaving', 'eyeComfortMode', 'morePicture', 'soundOutput', 'sleepTimer', 'screenOff'];
// Every control the drawer can show, by the section the dashboard lists it
// under. picture and sound are lib/lgsettings.js's rows; tv are the drawer's own.
var CONTROLS = {
  picture: ['pictureMode', 'backlight', 'contrast', 'brightness', 'peakBrightness', 'localDimming', 'hdrDynamicToneMapping',
    'gamma', 'energySaving', 'eyeComfortMode', 'color', 'colorTemperature', 'sharpness', 'truMotionMode', 'motionProOLED', 'arcPerApp'],
  sound: ['soundOutput', 'soundMode', 'supportATMOS', 'soundOutputDigital', 'autoVolume', 'avSync', 'avSyncSpeaker'],
  tv: ['morePicture', 'sleepTimer', 'screenOff', 'signalInfo']
};
var SECTIONS = ['picture', 'sound', 'tv'];
// The sound outputs that play through a Bluetooth device.
var BLUETOOTH_OUT = /^(bt_soundbar|tv_speaker_bluetooth)$/;
// The Picture page's groups, as lib/lgsettings.js names them, in order.
var PICTURE_GROUPS = ['mode', 'brightness', 'colour', 'clarity', 'motion', 'aspect'];
// Colour temperature is a list under another name on older TVs: in some picture
// modes, or in all where there is no slider.
var OLDER = { colorTemperature: 'whiteBalanceColorTemperature' };

// After a close. Long enough that switching directly to another bar (500-600 ms)
// does not collide with a cold preload renderer, while still ready well under 1.5 s.
var AFTER_CLOSE_MS = 700;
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
/** @type {typeof import('./btaudio') | null} */
var btAudioModule = null;
/** @type {typeof import('./home') | null} */
var homeModule = null;
/** @type {typeof import('./game') | null} */
var gameModule = null;
/** @type {{ get: Function, set: Function } | null} */
var frameCounter = null;
// Whether this TV has Game Optimizer settings: null until they have been read.
var gameOffered = null;
var wantedFn = function () { return false; };
var onFn = function () { return true; };
// Whether the Settings key can open Glasshouse Settings through LG's native key handler (webOS 11).
var nativeFn = function () { return false; };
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
  if (failures >= MAX_FAILURES || running !== false || !compat.loadsAhead(webosVersion)) return;
  if (!offered() || !wantedFn() || !onFn() || !lunaFn) return;
  var defer = barPress.preloadWait(APP) || runningApps.beginPreload(APP);
  if (defer > 0) { schedule(defer); return; }
  lunaFn('com.webos.applicationManager/launch', { id: APP, preload: 'full' }, function (r) {
    if (r && r.returnValue) { failures = 0; return; }
    runningApps.resetPreload(APP);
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
    schedule(was ? runningApps.reloadAfter(APP, afterCloseMs) : afterCloseMs);
  }
}

function init(opts) {
  opts = opts || {};
  if (opts.luna) lunaFn = opts.luna;
  relayFn = typeof opts.relay === 'function' ? opts.relay : function () { return false; };
  if (opts.lgsettings) lgSettingsModule = opts.lgsettings;
  if (opts.controls) controlsModule = opts.controls;
  if ('btAudio' in opts) btAudioModule = opts.btAudio;
  if (opts.home) homeModule = opts.home;
  if (opts.game) gameModule = opts.game;
  if (opts.frameCounter) frameCounter = opts.frameCounter;
  if ('webosVersion' in opts) webosVersion = opts.webosVersion;
  if (typeof opts.wanted === 'function') wantedFn = opts.wanted;
  if (typeof opts.on === 'function') onFn = opts.on;
  if (typeof opts.native === 'function') nativeFn = opts.native;
  keysAllowedFn = typeof opts.keysAllowed === 'function' ? opts.keysAllowed : function () { return true; };
  if (typeof opts.tvInfo === 'function') tvInfoFn = opts.tvInfo;
  if (typeof opts.clockHour12 === 'function') clockHour12Fn = opts.clockHour12;
  if (typeof opts.inputNames === 'function') inputNamesFn = opts.inputNames;
  else if (opts.inputNames && typeof opts.inputNames === 'object') {
    var namesMap = opts.inputNames;
    inputNamesFn = function () { return namesMap; };
  }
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

// Whether the Magic Remote's buttons can open it on webOS 2 (lib/remotekeys).
var relayFn = function () { return false; };
// Whether Glasshouse is allowed to use the TV's remote key filter (on webOS 11, Full remote keys).
var keysAllowedFn = function () { return true; };

function allowed() {
  return (standing() !== 'unsupported' && keysAllowedFn()) || relayFn();
}

// Offered on webOS 4 to 11 (and webOS 2 via the Magic Remote relay).
function offered() {
  return allowed() || nativeFn();
}

function summary() {
  var tv = tvInfoFn ? tvInfoFn() : {};
  tv.webos = webosVersion;
  var c = compat.info('inputBar', tv, 'Glasshouse Settings');
  c.allowed = offered();
  return c;
}

function start() {
  if (sub || !lunaFn) return;
  sub = runningApps.watch(runningChanged);
  schedule(afterStartMs);
}

function poke(ms) {
  if (!ms) runningApps.resetPreload(APP);
  failures = 0;
  schedule(ms || afterSwitchOnMs);
}

function formatContext(dims) {
  var pic = dims && dims.picture;
  if (!pic || typeof pic !== 'object') return '';
  var parts = [];
  if (pic.input && pic.input !== 'default') {
    var raw = String(pic.input);
    var imap = inputNamesFn() || {};
    var m = /^hdmi[_-]?(\d+)(?:_[a-z0-9]+)?$/i.exec(raw);
    var key = m ? 'hdmi' + m[1] : raw.toLowerCase();
    var label = imap[raw] || imap[key];
    if (!label) {
      if (m) label = 'HDMI ' + m[1];
      else if (/^comp/i.test(raw)) label = 'Component';
      else if (/^av/i.test(raw)) label = 'AV';
      else if (/^dtv|^atv|^tv/i.test(raw)) label = 'Live TV';
      else if (/^gallery$/i.test(raw)) label = 'Gallery';
      else if (/^usb/i.test(raw)) label = 'USB';
      else label = raw;
    }
    parts.push(label);
  }
  if (pic.dynamicRange) {
    var hdr = names.dynamicRange(String(pic.dynamicRange)).display;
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
 * what is on screen: cb(byId, dimensions, hasPicture). The picture mode is read
 * with them always, as the drawer's heading comes with it.
 */
function readRows(ids, ttl, cb) {
  if (!lgSettingsModule) return cb({}, null, false);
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
    cb(byId, r && r.dimensions, !!got.pictureMode);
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

function morePictureTitle() { return msg('settingsbar.morePicture', 'More picture settings'); }
function signalInfoTitle() { return msg('srv.remoteKeys.signalInfoAction', 'LG signal info (VRR, HDMI)'); }

// What every page's answer carries.
function panelInfo(dims) {
  return {
    context: formatContext(dims),
    clockHour12: !!clockHour12Fn(),
    transparentBars: !!(homeModule && homeModule.transparentBars && homeModule.transparentBars()),
    animate: !!(homeModule && homeModule.animateOverlays && homeModule.animateOverlays()),
    surfaceTone: homeModule && typeof homeModule.surfaceTone === 'function' ? homeModule.surfaceTone() : 'dark'
  };
}

function answer(view, dims, rows) {
  var result = panelInfo(dims);
  result.ok = true;
  result.view = view;
  result.rows = rows;
  result.page = pageVersion();
  return result;
}

function rowsOf(section) {
  return ((lgSettingsModule && lgSettingsModule.ROWS) || []).filter(function (r) { return r.section === section; });
}
// The settings on the Picture page, and on the Game page.
function pictureIds() {
  var out = [];
  PICTURE_GROUPS.forEach(function (g) {
    rowsOf('picture').forEach(function (r) { if (r.group === g) out.push(r.id); });
  });
  return out;
}
function gameIds() { return rowsOf('game').map(function (r) { return r.id; }); }

function groupTitle(group) {
  if (group === 'brightness') return msg('pic.brightness', 'Brightness');
  if (group === 'colour') return msg('pic.colour', 'Colour');
  if (group === 'clarity') return msg('pic.clarity', 'Clarity');
  if (group === 'motion') return msg('pic.motion', 'Motion');
  if (group === 'aspect') return msg('pic.aspect', 'Aspect ratio');
  return undefined;
}

function gameMode(dims) { return /game/i.test(String((dims && dims.picture && dims.picture.pictureMode) || '')); }

// A page of its own: cb(answer, dimensions). rows in the order of ids.
function pageState(view, section, ids, cb) {
  if (!lgSettingsModule) return cb(answer(view, null, []), null);
  var sections = section === 'picture' ? ['picture'] : ['picture', section];
  var only = ids.indexOf('pictureMode') === -1 ? ['pictureMode'].concat(ids) : ids;
  lgSettingsModule.collect(sections, function (r) {
    var got = {}, rows = [];
    ((r && r.rows) || []).forEach(function (row) { got[row.id] = row; });
    ids.forEach(function (id) {
      if (!got[id]) return;
      var entry = entryOf(id, got[id]);
      entry.section = section;
      if (section === 'picture') {
        entry.group = groupTitle(got[id].group);
        // Fine enough to tune by; the page goes faster while the key is held.
        if (entry.step) entry.step = 1;
      }
      rows.push(entry);
    });
    cb(answer(view, r && r.dimensions, rows), r && r.dimensions);
  }, 3000, 30000, only);
}
function gameState(cb) {
  pageState('game', 'game', gameIds(), function (r, dims) {
    // Known only from a read that worked, which has the picture mode with it.
    if (dims && dims.picture) gameOffered = r.rows.length > 0;
    if (!frameCounter || !r.rows.length) return cb(r, dims);
    frameCounter.get(function (counter) {
      if (counter.offered) r.rows.unshift(counterRow(counter));
      cb(r, dims);
    });
  });
}

/*
 * The Bluetooth page: the paired devices, those a scan found, and the scan
 * itself (lib/btaudio). The page asks again while a request or scan runs.
 */
function bluetoothState(cb) {
  function done(r) {
    var scan = r.scan || { running: false, found: [], error: '' };
    var device = function (d, state) {
      return { id: 'bt:' + d.address, section: 'sound', type: 'device', address: d.address, title: d.name || msg('audio.bt.unnamed', 'Unnamed device'), state: state };
    };
    var rows = (r.devices || []).map(function (d) { return device(d, d.state); })
      .concat(scan.found.map(function (d) { return device(d, 'found'); }));
    if (r.available) rows.push({ id: 'btScan', section: 'sound', type: 'scan', title: msg('audio.bt.find', 'Find devices'), running: scan.running });
    var result = answer('bluetooth', null, rows);
    result.context = '';
    if (r.error || scan.error) result.error = r.error || msg('audio.bt.scanFailed', 'The TV could not search for devices: {error}', { error: scan.error });
    cb(result);
  }
  if (!btAudioModule) return done({ available: false });
  btAudioModule.list(function (r) {
    if (!r.ok) r.available = true;
    done(r);
  });
}

// The frame rate drawn over the game (lib/framecounter), first among the game page's settings.
function counterRow(counter) {
  return {
    id: 'frameCounter', section: 'game', type: 'choice', greyed: false,
    title: msg('game.counter', 'Frame rate on screen'),
    value: counter.corner || 'off',
    choices: [
      { value: 'off', label: msg('common.off', 'Off') },
      { value: 'left', label: msg('home.video.topLeft', 'Top left') },
      { value: 'right', label: msg('home.video.topRight', 'Top right') }
    ]
  };
}

/*
 * webOS 2 loads the page at the press that opens it, and the TV then took 0.6 s
 * to answer for its settings (a 55EG910V). So they are read from the press on,
 * and the page's first question takes that answer, once.
 */
var AHEAD_MS = 3000;
var ahead = null;
function readAhead() {
  var got = null, waiting = null;
  ahead = null;
  state(function (r) { got = r; if (waiting) waiting(r); }, '', 'main');
  ahead = { at: monotonicMs(), take: function (cb) { if (got) cb(got); else waiting = cb; } };
}

/*
 * What a page shows: cb(answer). view is main, picture, bluetooth or game, or empty for the
 * one to open on: Game in a game picture mode, where the TV has it. was is the
 * page it opened on last, which is then read first, so neither case reads both.
 */
function state(cb, view, was) {
  var early = ahead;
  ahead = null;
  if (!view && early && monotonicMs() - early.at < AHEAD_MS) return early.take(cb);
  if (view === 'picture') return pageState('picture', 'picture', pictureIds(), cb);
  if (view === 'bluetooth') return bluetoothState(cb);
  if (view === 'game') return gameState(cb);
  // A page still loaded from before an update asks with neither, and knows only this one.
  if (view === 'main' || !was) return mainState(cb);
  if (was === 'game' && gameOffered !== false) {
    return gameState(function (r, dims) {
      if (r.rows.length && gameMode(dims)) return cb(r);
      mainState(cb);
    });
  }
  mainState(function (main, dims) {
    if (gameOffered === false || !gameMode(dims)) return cb(main);
    gameState(function (r) { cb(r.rows.length ? r : main); });
  });
}

// The frame rate for the game page: cb(lib/game.js's live()).
function live(since, cb) {
  if (!gameModule || !lunaFn) return cb({ ok: false, error: 'unavailable' });
  gameModule.frameRate();
  lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
    cb(gameModule.live((fg && fg.appId) || '', since));
  });
}

function mainState(cb) {
  var ids = chosen();
  var waiting = 2;
  var byId = {};
  var dims = null;
  var hasPicture = false;
  var sleepVal = 'off';

  function finish() {
    if (--waiting) return;
    var rows = [];
    ids.forEach(function (id) {
      if (byId[id]) {
        rows.push(entryOf(id, byId[id]));
        if (id === 'soundOutput' && btAudioModule && BLUETOOTH_OUT.test(String(byId[id].value))) {
          rows.push({ id: 'bluetooth', section: 'sound', type: 'page', view: 'bluetooth', title: msg('audio.bt.title', 'Bluetooth audio') });
        }
      }
      else if (id === 'morePicture' && hasPicture) rows.push({ id: id, section: 'picture', type: 'page', view: 'picture', title: morePictureTitle() });
      else if (id === 'sleepTimer') rows.push({ id: id, section: 'tv', type: 'sleep', value: sleepVal, values: SLEEP_VALUES });
      else if (id === 'screenOff') rows.push({ id: id, section: 'tv', type: 'action' });
      else if (id === 'signalInfo' && signalInfoFn()) rows.push({ id: id, section: 'tv', type: 'action', title: signalInfoTitle() });
    });
    if (gameOffered && gameMode(dims)) rows.unshift({ id: 'game', section: 'game', type: 'page', view: 'game', title: msg('tab.game', 'Game') });
    cb(answer('main', dims, rows), dims);
  }

  readRows(ids, 3000, function (rows, dimensions, picture) {
    byId = rows;
    dims = dimensions;
    hasPicture = picture;
    finish();
  });

  if (lunaFn && ids.indexOf('sleepTimer') !== -1) {
    timers.getSleepTimer(lunaFn, null, function (v) {
      sleepVal = v;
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
  readRows(all, 30000, function (byId, dims, hasPicture) {
    var titles = {};
    ((lgSettingsModule && lgSettingsModule.ROWS) || []).forEach(function (r) { titles[r.id] = r.title; });
    titles.sleepTimer = msg('settingsbar.sleepTimer', 'Sleep timer');
    titles.screenOff = msg('settingsbar.screenOff', 'Screen off');
    titles.signalInfo = signalInfoTitle();
    titles.morePicture = morePictureTitle();
    var out = [];
    SECTIONS.forEach(function (section) {
      CONTROLS[section].forEach(function (id) {
        var now = section !== 'tv' ? !!byId[id] : id === 'signalInfo' ? !!signalInfoFn() : id !== 'morePicture' || hasPicture;
        if (now || ids.indexOf(id) !== -1) out.push({ id: id, section: section, title: titles[id] || id, now: now });
      });
    });
    // The picker has already read these values. Only the selected label or
    // meter is needed for the preview, not every possible choice.
    var preview = panelInfo(dims);
    preview.values = {};
    out.forEach(function (control) {
      var id = control.id;
      if (!byId[id]) return;
      var row = entryOf(id, byId[id]);
      var value = { label: row.value == null ? '' : String(row.value), greyed: row.greyed };
      if (row.type === 'number') {
        value.percent = Math.max(0, Math.min(100, Math.round(100 * (row.value - row.min) / Math.max(1, row.max - row.min))));
      } else {
        (row.choices || []).some(function (choice) {
          if (choice.value !== row.value) return false;
          value.label = choice.label || value.label;
          return true;
        });
      }
      preview.values[id] = value;
    });
    cb({ ok: true, controls: out, shown: ids, own: hasChoice(), preview: preview });
  });
}

function act(body, cb) {
  if (!body || typeof body !== 'object') return cb({ ok: false, error: msg('srv.settingsBar.badAction', 'action expected') });
  var id = String(body.id || '');
  if (CONTROLS.picture.indexOf(id) !== -1 || CONTROLS.sound.indexOf(id) !== -1) {
    if (!lgSettingsModule) return cb({ ok: false, error: 'unavailable' });
    // With no device connected a C2 (webOS 9.2.2) switched to Bluetooth and back, with LG's notification,
    // and changed the picture mode. Connecting a device switches the sound to it. TV Speaker + Bluetooth
    // can be for surround speakers, which are not among the paired devices.
    if (id === 'soundOutput' && btAudioModule && body.value === 'bt_soundbar') {
      return btAudioModule.device(function (has) {
        if (has === 'none' || has === 'paired') return cb({ ok: true, noDevice: true });
        set(id);
      });
    }
    if (!OLDER[id]) return set(id);
    return readRows([id], 30000, function (byId) { set(byId[id] ? byId[id].id : id); });
  }
  // The other pages' settings.
  if (pictureIds().indexOf(id) !== -1 || gameIds().indexOf(id) !== -1) return set(id);
  if (id === 'btDevice' || id === 'btScan') {
    if (!btAudioModule) return cb({ ok: false, error: 'unavailable' });
    var action = id === 'btScan' ? 'scan' : body.action;
    if (action !== 'scan' && action !== 'connect' && action !== 'disconnect' && action !== 'pair') {
      return cb({ ok: false, error: msg('srv.settingsBar.badAction', 'action expected') });
    }
    return btAudioModule.act(action, body.value, function (status, r) { cb({ ok: !!r.ok, error: r.error }); });
  }
  if (id === 'frameCounter') {
    if (!frameCounter) return cb({ ok: false, error: 'unavailable' });
    return frameCounter.set(body.value, cb);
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
    'settingsbar.failed': say.textForLocale('settingsbar.failed', 'Could not read settings', locale),
    'settingsbar.all': say.textForLocale('settingsbar.all', 'All settings', locale),
    'tab.picture': say.textForLocale('tab.picture', 'Picture', locale),
    'tab.game': say.textForLocale('tab.game', 'Game', locale),
    'game.frameRate': say.textForLocale('game.frameRate', 'Frame rate', locale),
    'game.refreshRate': say.textForLocale('game.refreshRate', 'Refresh rate', locale),
    'game.vrr': say.textForLocale('game.vrr', 'VRR', locale),
    'game.average': say.textForLocale('game.average', 'Average', locale),
    'game.lowest': say.textForLocale('game.lowest', 'Lowest', locale),
    'game.noVrr': say.textForLocale('game.noVrr', 'The frame rate shows here while a game uses VRR.', locale),
    'game.nothing': say.textForLocale('game.nothing', 'Nothing is playing on an HDMI input.', locale),
    'audio.bt.title': say.textForLocale('audio.bt.title', 'Bluetooth audio', locale),
    'audio.bt.connected': say.textForLocale('audio.bt.connected', 'Connected', locale),
    'audio.bt.disconnected': say.textForLocale('audio.bt.disconnected', 'Not connected', locale),
    'audio.bt.connecting': say.textForLocale('audio.bt.connecting', 'Connecting\u2026', locale),
    'audio.bt.disconnecting': say.textForLocale('audio.bt.disconnecting', 'Disconnecting\u2026', locale),
    'audio.bt.pair': say.textForLocale('audio.bt.pair', 'Pair', locale),
    'audio.bt.pairing': say.textForLocale('audio.bt.pairing', 'Pairing\u2026', locale),
    'audio.bt.finding': say.textForLocale('audio.bt.finding', 'Searching\u2026', locale),
    'audio.bt.searching': say.textForLocale('audio.bt.searching', 'Looking for speakers and headphones in pairing mode\u2026', locale),
    'settingsbar.btAdd': say.textForLocale('settingsbar.btAdd', 'To add speakers or headphones, put them in pairing mode, then press Find devices.', locale),
    'audio.bt.noneFound': say.textForLocale('audio.bt.noneFound', 'No new devices found. Put the speaker or headphones in pairing mode, then find devices again.', locale),
    'audio.bt.failed': say.textForLocale('audio.bt.failed', 'The Bluetooth request did not work.', locale),
    'audio.bt.connectFailed': say.textForLocale('audio.bt.connectFailed', 'Couldn\u2019t connect to {name}. Check it is switched on and nearby.', locale),
    'audio.bt.pairFailed': say.textForLocale('audio.bt.pairFailed', 'Couldn\u2019t pair with {name}. Check it is still in pairing mode and nearby, then find devices again.', locale),
    'common.off': say.textForLocale('common.off', 'Off', locale)
  };
}

module.exports = {
  init: init,
  start: start,
  poke: poke,
  allowed: allowed,
  offered: offered,
  standing: standing,
  summary: summary,
  state: state,
  readAhead: readAhead,
  live: live,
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
