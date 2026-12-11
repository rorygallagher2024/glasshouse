'use strict';
/*
 * lib/habar.js - Home Assistant control bar over the picture
 *
 * Shows chosen Home Assistant entities (lights, switches, climate, fans,
 * covers, locks, scenes, scripts, cameras) along the bottom of the screen over
 * whatever is playing (assets/habar-app/ -> assets/habar.html). Toggling or
 * stepping calls Home Assistant through lib/haentity.js so no access token
 * ever reaches the TV browser. A camera opens lib/hacamera.js's card, in a
 * window or, where the entity's open is 'full', full screen.
 *
 * Preloaded while a remote or Quick Access key opens it, Home Assistant API
 * is set up, at least one entity is configured, and the TV is on.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var crypto = require('crypto');
var path = require('path');
var luna = require('./luna');
var runningApps = require('./running');
var barPress = require('./barpress');
var util = require('./util');
var say = require('./say');
var msg = say.msg;

var APP = 'com.tvweb.habar';
var MAX_ENTITIES = 16;
var MAX_LABEL = 40;
var AFTER_CLOSE_MS = 1200;
var AFTER_START_MS = 5000;
var AFTER_SWITCH_ON_MS = 5000;
var MAX_FAILURES = 5;
var REFRESH_MS = 5000;
var CACHED_REFRESH_MS = 1000;
// A toggle's service call can return before Home Assistant's own state
// catches up with the device (an MQTT round trip, a HomeKit bridge poll),
// so a light already off on the TV screen can still read back as "on" for a
// moment. Re-reading a few times, rather than once, waits for the state to
// actually move away from what it was before acting, up to this cap.
var CONFIRM_RETRY_MS = 400;
var CONFIRM_RETRIES = 5;
var afterCloseMs = AFTER_CLOSE_MS, afterStartMs = AFTER_START_MS, afterSwitchOnMs = AFTER_SWITCH_ON_MS;
var confirmRetryMs = CONFIRM_RETRY_MS;
// ClimateEntityFeature.TURN_ON: the entity can be switched on into the mode it had.
var CLIMATE_TURN_ON = 256;
// The mode each climate entity was in when the bar switched it off, so switching
// it on again goes back to it (Dry, say) rather than to the first mode it lists.
var lastHvacModes = {};

var lunaFn = null;
var stateDir = '/var/lib/tvweb';
/** @type {typeof import('./haentity') | null} */
var haEntityFn = null;
var appFn = function (action, cb) { cb({ ok: false }); };
/** @type {typeof import('./hacamera') | null} */
var cameraFn = null;
var onFn = function () { return true; };
var byKeyFn = function () { return false; };
var hour12Fn = function () { return false; };
var showClockFn = function () { return true; };
var Subscription = luna.Subscription;
var sub = null, running = null, timer = null, failures = 0;

function stateFile() { return path.join(stateDir, 'habar.json'); }

/*
 * The page the bar's app shows, as this server serves it, by a hash of its
 * text. The app loads it once and a preloaded copy outlives a server
 * restart, so the page compares this with what it first saw and loads
 * itself again, out of sight, where they differ: after an update, and not
 * after a watchdog restart, which serves the same page.
 */
var pageFile = path.join(__dirname, '..', 'assets', 'habar.html');
var pageHash = null;
function pageVersion() {
  if (pageHash === null) {
    try { pageHash = crypto.createHash('sha1').update(fs.readFileSync(pageFile)).digest('hex').slice(0, 12); } catch (e) { pageHash = ''; }
  }
  return pageHash;
}

function listConfig() {
  var j = util.readJson(stateFile(), null);
  var raw = j && Array.isArray(j.entities) ? j.entities : [];
  var out = [], seen = {};
  for (var i = 0; i < raw.length; i++) {
    var item = raw[i];
    if (!item || typeof item !== 'object') continue;
    var id = String(item.id || '').trim();
    if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id) || seen[id]) continue;
    seen[id] = true;
    var label = typeof item.label === 'string' ? item.label.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL) : '';
    var entry = { id: id, label: label };
    if (item.control === false) entry.control = false;
    if (item.open === 'full' && domainOf(id) === 'camera') entry.open = 'full';
    out.push(entry);
    if (out.length >= MAX_ENTITIES) break;
  }
  return { entities: out, showHints: !(j && j.showHints === false) };
}

function saveConfig(list, opts) {
  if (!Array.isArray(list)) {
    return { ok: false, error: msg('srv.habar.badList', 'entities array expected') };
  }
  var showHints = opts && typeof opts.showHints === 'boolean' ? opts.showHints : listConfig().showHints;
  var out = [], seen = {};
  for (var i = 0; i < list.length; i++) {
    var raw = list[i];
    var id = '';
    var label = '';
    var control = true;
    var full = false;
    if (typeof raw === 'string') {
      id = raw.trim();
    } else if (raw && typeof raw === 'object') {
      id = String(raw.id || '').trim();
      label = typeof raw.label === 'string' ? raw.label.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL) : '';
      control = raw.control !== false;
      full = raw.open === 'full';
    } else {
      continue;
    }
    if (!id) continue;
    if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id)) {
      return { ok: false, error: msg('srv.habar.badEntityId', 'invalid entity id: {id}', { id: id.slice(0, 60) }) };
    }
    if (seen[id]) continue;
    if (out.length >= MAX_ENTITIES) {
      return { ok: false, error: msg('srv.habar.tooMany', 'too many entities (max {max})', { max: MAX_ENTITIES }) };
    }
    seen[id] = true;
    // Kept only where control is withheld, so a list saved before stays as it was.
    var entry = { id: id, label: label };
    if (!control) entry.control = false;
    // A camera's card full screen; a window, the default, is not kept.
    if (full && domainOf(id) === 'camera') entry.open = 'full';
    out.push(entry);
  }
  try {
    if (!out.length) {
      if (fs.existsSync(stateFile())) fs.unlinkSync(stateFile());
    } else {
      util.writeJsonAtomic(stateFile(), { entities: out, showHints: showHints });
    }
  } catch (e) {
    return { ok: false, error: e.message };
  }
  if (out.length) poke();
  else {
    clearTimeout(timer);
    timer = null;
  }
  return { ok: true, entities: out, showHints: showHints };
}

function setOptions(opts) {
  if (!opts || typeof opts !== 'object' || typeof opts.showHints !== 'boolean') {
    return { ok: false, error: msg('srv.habar.badOptions', 'invalid options') };
  }
  var cur = listConfig();
  if (!cur.entities.length) return { ok: true, entities: [], showHints: opts.showHints };
  return saveConfig(cur.entities, { showHints: opts.showHints });
}

function available() {
  return !!(haEntityFn && haEntityFn.configured() && listConfig().entities.length > 0);
}

function wanted() {
  return !!(byKeyFn() && available());
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(ensure, ms);
  if (timer.unref) timer.unref();
}

function ensure() {
  timer = null;
  if (failures >= MAX_FAILURES || running !== false) return;
  if (!wanted() || !lunaFn || !onFn()) return;
  lunaFn('com.webos.applicationManager/launch', { id: APP, preload: 'full' }, function (r) {
    if (r && r.returnValue) { failures = 0; return; }
    failures++;
    console.log('habar: preload refused: ' + ((r && (r.errorText || r.errorCode)) || 'no answer') +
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
  } else if (was !== false && wanted()) {
    schedule(afterCloseMs);
  }
}

function init(opts) {
  opts = opts || {};
  if (opts.luna) lunaFn = opts.luna;
  if (opts.stateDir) stateDir = opts.stateDir;
  if (opts.haEntity) haEntityFn = opts.haEntity;
  if (typeof opts.app === 'function') appFn = opts.app;
  if (opts.camera) cameraFn = opts.camera;
  if (typeof opts.on === 'function') onFn = opts.on;
  if (typeof opts.byKey === 'function') byKeyFn = opts.byKey;
  if (typeof opts.hour12 === 'function') hour12Fn = opts.hour12;
  if (typeof opts.showClock === 'function') showClockFn = opts.showClock;
  if (opts.Subscription) Subscription = opts.Subscription;
  if (opts.delaysMs) afterCloseMs = afterStartMs = afterSwitchOnMs = confirmRetryMs = opts.delaysMs;
  if (opts.pageFile) { pageFile = opts.pageFile; pageHash = null; }
}

function lightSupportsBrightness(attrs) {
  if (typeof attrs.brightness === 'number') return true;
  if (!Array.isArray(attrs.supported_color_modes) || !attrs.supported_color_modes.length) return true;
  for (var i = 0; i < attrs.supported_color_modes.length; i++) {
    var mode = attrs.supported_color_modes[i];
    if (mode !== 'onoff' && mode !== 'unknown') return true;
  }
  return false;
}

var COLOR_MODES = { rgb: true, rgbw: true, rgbww: true, hs: true, xy: true };

function lightSupportsColorTemp(attrs) {
  if (Array.isArray(attrs.supported_color_modes) && attrs.supported_color_modes.length) {
    return attrs.supported_color_modes.indexOf('color_temp') !== -1;
  }
  return typeof attrs.color_temp_kelvin === 'number' || typeof attrs.color_temp === 'number';
}

function lightSupportsColor(attrs) {
  if (Array.isArray(attrs.supported_color_modes) && attrs.supported_color_modes.length) {
    for (var i = 0; i < attrs.supported_color_modes.length; i++) {
      if (COLOR_MODES[attrs.supported_color_modes[i]]) return true;
    }
    return false;
  }
  return Array.isArray(attrs.rgb_color) && attrs.rgb_color.length === 3;
}

function clampByte(n) {
  var v = Math.round(Number(n));
  if (!isFinite(v)) return 0;
  return Math.max(0, Math.min(255, v));
}

function kelvinBounds(attrs) {
  var minK = typeof attrs.min_color_temp_kelvin === 'number' && attrs.min_color_temp_kelvin > 0
    ? Math.round(attrs.min_color_temp_kelvin)
    : (typeof attrs.max_mireds === 'number' && attrs.max_mireds > 0 ? Math.round(1000000 / attrs.max_mireds) : 2000);
  var maxK = typeof attrs.max_color_temp_kelvin === 'number' && attrs.max_color_temp_kelvin > 0
    ? Math.round(attrs.max_color_temp_kelvin)
    : (typeof attrs.min_mireds === 'number' && attrs.min_mireds > 0 ? Math.round(1000000 / attrs.min_mireds) : 6500);
  if (minK > maxK) { var tmp = minK; minK = maxK; maxK = tmp; }
  return { min: minK, max: maxK };
}

function domainOf(id) {
  var i = id.indexOf('.');
  return i > 0 ? id.slice(0, i) : 'sensor';
}

function formatTemp(n, unit) {
  if (typeof n !== 'number' || isNaN(n)) return '';
  var s = Math.round(n * 10) % 10 === 0 ? String(Math.round(n)) : n.toFixed(1);
  return s + (unit || '°');
}

/*
 * An entity whose control is switched off on the dashboard (control: false)
 * shows here as a reading: OK and the steps do nothing and act() refuses it,
 * so a child's TV can show the heating or a light without changing them.
 */
function formatTile(item, ent, err) {
  var tile = tileFor(item, ent, err);
  // A camera only shows, so it opens whether or not control is withheld.
  if (item && item.control === false && tile.domain !== 'camera') {
    tile.readOnly = true;
    tile.adjustable = false;
    tile.hasTemp = false;
    tile.hasColor = false;
    tile.viewOnly = true;
  }
  return tile;
}

function tileFor(item, ent, err) {
  var id = item.id;
  var domain = domainOf(id);
  var attrs = (ent && ent.attributes && typeof ent.attributes === 'object') ? ent.attributes : {};
  var rawState = ent && typeof ent.state === 'string' ? ent.state : '';
  var label = item.label || (typeof attrs.friendly_name === 'string' && attrs.friendly_name) || id;

  var tile = {
    id: id,
    domain: domain,
    label: label,
    state: rawState,
    error: err || '',
    active: false,
    adjustable: false,
    valueText: err ? msg('srv.habar.unavailable', 'Unavailable') : (rawState || msg('srv.habar.unknown', 'Unknown')),
    subText: err ? err : '',
    pct: null,
    currentTemp: null,
    targetTemp: null,
    tempUnit: typeof attrs.unit_of_measurement === 'string' ? attrs.unit_of_measurement : '°',
    minTemp: typeof attrs.min_temp === 'number' ? attrs.min_temp : 15,
    maxTemp: typeof attrs.max_temp === 'number' ? attrs.max_temp : 30,
    step: typeof attrs.target_temp_step === 'number' && attrs.target_temp_step > 0 ? attrs.target_temp_step : 0.5,
    hvacModes: Array.isArray(attrs.hvac_modes) ? attrs.hvac_modes : [],
    // What a sensor measures, for its icon (temperature, humidity, battery...).
    deviceClass: typeof attrs.device_class === 'string' ? attrs.device_class : '',
    // Shown, not acted on: OK does nothing and no hint offers it.
    readOnly: false
  };

  if (err || !ent) return tile;

  if (domain === 'light') {
    tile.active = rawState === 'on';
    var hasBri = lightSupportsBrightness(attrs);
    var hasTemp = lightSupportsColorTemp(attrs);
    var hasColor = lightSupportsColor(attrs);
    tile.adjustable = hasBri;
    tile.hasTemp = hasTemp;
    tile.hasColor = hasColor;
    tile.pct = typeof attrs.brightness === 'number'
      ? Math.max(0, Math.min(100, Math.round(attrs.brightness * 100 / 255)))
      : (tile.active ? 100 : 0);
    tile.colorMode = typeof attrs.color_mode === 'string' ? attrs.color_mode : '';
    if (hasTemp) {
      var kb = kelvinBounds(attrs);
      tile.minKelvin = kb.min;
      tile.maxKelvin = kb.max;
      tile.kelvin = typeof attrs.color_temp_kelvin === 'number' && attrs.color_temp_kelvin > 0
        ? Math.round(attrs.color_temp_kelvin)
        : (typeof attrs.color_temp === 'number' && attrs.color_temp > 0 ? Math.round(1000000 / attrs.color_temp) : null);
    }
    if (Array.isArray(attrs.rgb_color) && attrs.rgb_color.length === 3) {
      tile.rgb = [clampByte(attrs.rgb_color[0]), clampByte(attrs.rgb_color[1]), clampByte(attrs.rgb_color[2])];
    }
    tile.valueText = tile.active ? (hasBri ? tile.pct + '%' : msg('srv.habar.on', 'On')) : msg('srv.habar.off', 'Off');
    return tile;
  }

  if (domain === 'switch' || domain === 'input_boolean') {
    tile.active = rawState === 'on';
    tile.valueText = tile.active ? msg('srv.habar.on', 'On') : msg('srv.habar.off', 'Off');
    return tile;
  }

  if (domain === 'media_player') {
    tile.active = rawState !== 'off' && rawState !== 'standby' && rawState !== 'unavailable' && rawState !== 'unknown' && rawState !== '';
    if (rawState === 'on') tile.valueText = msg('srv.habar.on', 'On');
    else if (rawState === 'off') tile.valueText = msg('srv.habar.off', 'Off');
    else tile.valueText = rawState || msg('srv.habar.unknown', 'Unknown');
    // Home Assistant TURN_ON (128) | TURN_OFF (256); players without either cannot power toggle.
    if (typeof attrs.supported_features === 'number' && (attrs.supported_features & (128 | 256)) === 0) {
      tile.readOnly = true;
    }
    return tile;
  }

  if (domain === 'fan') {
    tile.active = rawState === 'on';
    tile.adjustable = typeof attrs.percentage === 'number' || (typeof attrs.percentage_step === 'number' && attrs.percentage_step > 0);
    tile.pct = typeof attrs.percentage === 'number' ? Math.max(0, Math.min(100, Math.round(attrs.percentage))) : (tile.active ? 100 : 0);
    tile.valueText = tile.active ? (typeof attrs.percentage === 'number' ? tile.pct + '%' : msg('srv.habar.on', 'On')) : msg('srv.habar.off', 'Off');
    return tile;
  }

  if (domain === 'climate') {
    tile.active = rawState !== 'off' && rawState !== 'unavailable' && rawState !== 'unknown';
    tile.adjustable = true;
    tile.currentTemp = typeof attrs.current_temperature === 'number' ? attrs.current_temperature : null;
    tile.targetTemp = typeof attrs.temperature === 'number' ? attrs.temperature : null;
    var tempText = tile.targetTemp !== null
      ? formatTemp(tile.targetTemp, tile.tempUnit)
      : (tile.currentTemp !== null ? formatTemp(tile.currentTemp, tile.tempUnit) : '');
    var modeText = hvacModeText(rawState);
    if (tempText && modeText) tile.valueText = tempText + ' · ' + modeText;
    else tile.valueText = tempText || modeText;
    if (tile.targetTemp !== null && tile.currentTemp !== null) {
      tile.subText = msg('srv.habar.now', 'Now {temp}', { temp: formatTemp(tile.currentTemp, tile.tempUnit) });
    }
    return tile;
  }

  if (domain === 'cover') {
    tile.active = rawState === 'open' || rawState === 'opening';
    tile.adjustable = true;
    tile.pct = typeof attrs.current_position === 'number' ? Math.max(0, Math.min(100, Math.round(attrs.current_position))) : null;
    tile.valueText = tile.pct !== null ? rawState + ' (' + tile.pct + '%)' : rawState;
    return tile;
  }

  if (domain === 'lock') {
    tile.active = rawState === 'locked';
    tile.valueText = rawState === 'locked' ? msg('srv.habar.locked', 'Locked') : rawState === 'unlocked' ? msg('srv.habar.unlocked', 'Unlocked') : rawState;
    return tile;
  }

  if (domain === 'scene') {
    tile.valueText = msg('srv.habar.activate', 'Activate');
    return tile;
  }

  // A camera: OK opens its card. Its video where it has a stream and the
  // TV's browser can play it, its stills otherwise.
  if (domain === 'camera') {
    tile.camera = true;
    tile.video = !!(cameraFn && cameraFn.videoOnTv() && (Number(attrs.supported_features) & 2));
    tile.full = item.open === 'full';
    tile.valueText = tile.video ? msg('srv.habar.watchLive', 'Watch live') : msg('srv.habar.watchStills', 'View');
    return tile;
  }

  if (domain === 'script' || domain === 'button' || domain === 'input_button') {
    tile.valueText = msg('srv.habar.run', 'Run');
    return tile;
  }

  // Sensors and anything else without an action here: a reading.
  tile.readOnly = true;
  if (domain === 'binary_sensor') {
    tile.active = rawState === 'on';
  }
  var unit = typeof attrs.unit_of_measurement === 'string' && attrs.unit_of_measurement ? ' ' + attrs.unit_of_measurement : '';
  tile.valueText = rawState + unit;
  return tile;
}

/*
 * Whether lib/haentity answers from a cache Home Assistant's push keeps
 * current: while its socket is up. Then an ask costs Home Assistant nothing,
 * so the open bar and Glasshouse Home's row ask every second and a change
 * made elsewhere shows within about that. Otherwise (the socket down, or
 * updateMode "polling") every ask is a request per tile to Home Assistant,
 * and they keep to their own pace.
 */
function cached() {
  var st = haEntityFn && typeof haEntityFn.status === 'function' ? haEntityFn.status() : null;
  return !!(st && st.updateMode === 'websocket' && st.wsConnected === true);
}

function refreshMs() {
  return cached() ? CACHED_REFRESH_MS : REFRESH_MS;
}

/*
 * The Home Assistant bar's own words in a locale's language, for
 * assets/habar.html, which loads no translation file of its own.
 */
function barText(locale) {
  return {
    'habar.hint.run': say.textForLocale('habar.hint.run', 'OK to run', locale),
    'habar.hint.watch': say.textForLocale('habar.hint.watch', 'OK to watch', locale),
    'habar.hint.toggle': say.textForLocale('habar.hint.toggle', 'OK to toggle', locale),
    'habar.hint.temp': say.textForLocale('habar.hint.temp', 'Up/Down for temperature', locale),
    'habar.hint.adjust': say.textForLocale('habar.hint.adjust', 'Up/Down to adjust', locale),
    'habar.hint.colour': say.textForLocale('habar.hint.colour', 'Hold OK for colour', locale),
    'habar.hint.warmth': say.textForLocale('habar.hint.warmth', 'Hold OK for warmth', locale),
    'habar.hint.close': say.textForLocale('habar.hint.close', 'Back to close', locale),
    'habar.light.brightness': say.textForLocale('habar.light.brightness', 'Brightness', locale),
    'habar.light.white': say.textForLocale('habar.light.white', 'White', locale),
    'habar.light.colour': say.textForLocale('habar.light.colour', 'Colour', locale),
    'habar.light.hint': say.textForLocale('habar.light.hint', 'Arrows to choose  ·  OK to apply  ·  Back to close', locale),
    'habar.light.controls': say.textForLocale('habar.light.controls', 'Light colour and warmth', locale),
    'habar.light.off': say.textForLocale('habar.light.off', 'Off', locale),
    'home.ha.increase': say.textForLocale('home.ha.increase', 'Increase', locale),
    'home.ha.decrease': say.textForLocale('home.ha.decrease', 'Decrease', locale),
    'habar.unavailable': say.textForLocale('habar.unavailable', 'Home Assistant unavailable', locale),
    'habar.unavailableHint': say.textForLocale('habar.unavailableHint', 'Check the Glasshouse dashboard', locale),
    'srv.habar.notConfigured': say.textForLocale('srv.habar.notConfigured', 'Home Assistant is not configured', locale),
    'habar.setUpTab': say.textForLocale('habar.setUpTab', 'Set it up on the Home Assistant tab', locale),
    'habar.empty': say.textForLocale('habar.empty', 'No entities on bar yet', locale),
    'habar.emptyHintTab': say.textForLocale('habar.emptyHintTab', 'Add entities on the Home Assistant tab', locale),
    'home.ha.activated': say.textForLocale('home.ha.activated', 'Activated', locale),
    'home.ha.ran': say.textForLocale('home.ha.ran', 'Ran', locale)
  };
}

function state(cb) {
  cb = cb || function () {};
  var cfg = listConfig();
  var list = cfg.entities;
  var configured = !!(haEntityFn && haEntityFn.configured());
  if (!configured || !list.length) {
    return cb({ ok: true, configured: configured, hour12: !!hour12Fn(), showClock: showClockFn() !== false, showHints: cfg.showHints, refreshMs: REFRESH_MS, page: pageVersion(), tiles: [] });
  }
  var ids = list.map(function (it) { return it.id; });
  haEntityFn.readMany(ids, function (r) {
    var ents = (r && r.entities) || {};
    var errs = (r && r.errors) || {};
    var tiles = list.map(function (it) {
      return formatTile(it, ents[it.id] || null, errs[it.id] || '');
    });
    cb({ ok: true, configured: true, hour12: !!hour12Fn(), showClock: showClockFn() !== false, showHints: cfg.showHints, cached: cached(), refreshMs: refreshMs(), page: pageVersion(), tiles: tiles });
  });
}

function findConfigured(entityId) {
  var list = listConfig().entities;
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === entityId) return list[i];
  }
  return null;
}

function finishAction(item, r, prevState, cb) {
  if (!r || !r.ok) {
    return cb({ ok: false, error: (r && r.error) || msg('srv.habar.serviceFailed', 'Home Assistant service call failed') });
  }
  var left = (typeof prevState === 'string' && prevState) ? CONFIRM_RETRIES : 0;
  (function attempt() {
    haEntityFn.read(item.id, function (cur) {
      if (cur.ok && cur.state === prevState && left > 0) {
        left--;
        var t = setTimeout(attempt, confirmRetryMs);
        if (t.unref) t.unref();
        return;
      }
      cb({ ok: true, tile: formatTile(item, cur.ok ? cur : null, cur.ok ? '' : (cur.error || '')) });
    });
  })();
}

/*
 * Home Assistant's names for the HVAC modes, as the tile shows them; a mode
 * it does not name shows as Home Assistant gives it.
 */
function hvacModeText(mode) {
  switch (mode) {
    case 'off': return msg('srv.habar.off', 'Off');
    case 'heat_cool': return msg('srv.habar.hvacHeatCool', 'Heat/Cool');
    case 'auto': return msg('srv.habar.hvacAuto', 'Auto');
    case 'heat': return msg('srv.habar.hvacHeat', 'Heat');
    case 'cool': return msg('srv.habar.hvacCool', 'Cool');
    case 'dry': return msg('srv.habar.hvacDry', 'Dry');
    case 'fan_only': return msg('srv.habar.hvacFan', 'Fan');
    default: return mode;
  }
}

/*
 * Switched on from the bar, a climate entity goes back to the mode the bar
 * switched it off from; where the bar has none, an entity that can be turned
 * on is (Home Assistant restores its last mode), and any other is set to the
 * first mode it lists, as before.
 */
function climateOn(item, attrs, prevState, cb) {
  var modes = Array.isArray(attrs.hvac_modes) ? attrs.hvac_modes : [];
  var last = lastHvacModes[item.id];
  var done = function (r) { finishAction(item, r, prevState, cb); };
  if (last && modes.indexOf(last) !== -1) {
    return haEntityFn.callService('climate', 'set_hvac_mode', { entity_id: item.id, hvac_mode: last }, done);
  }
  if ((attrs.supported_features || 0) & CLIMATE_TURN_ON) {
    return haEntityFn.callService('climate', 'turn_on', { entity_id: item.id }, done);
  }
  var pick = 'auto';
  for (var i = 0; i < modes.length; i++) {
    if (modes[i] && modes[i] !== 'off') { pick = modes[i]; break; }
  }
  return haEntityFn.callService('climate', 'set_hvac_mode', { entity_id: item.id, hvac_mode: pick }, done);
}

function climateOff(item, prevState, cb) {
  if (prevState && prevState !== 'unavailable' && prevState !== 'unknown') lastHvacModes[item.id] = prevState;
  return haEntityFn.callService('climate', 'turn_off', { entity_id: item.id }, function (r) { finishAction(item, r, prevState, cb); });
}

function act(entityId, action, value, prevState, cb) {
  if (typeof prevState === 'function') { cb = prevState; prevState = ''; }
  cb = cb || function () {};
  prevState = typeof prevState === 'string' ? prevState : '';
  if (!haEntityFn || !haEntityFn.configured()) {
    return cb({ ok: false, error: msg('srv.habar.notConfigured', 'Home Assistant is not configured') });
  }
  var item = findConfigured(String(entityId || ''));
  if (!item) {
    return cb({ ok: false, error: msg('srv.habar.notListed', 'entity is not on the Home Assistant bar') });
  }
  var domain = domainOf(item.id);
  // Watching a camera changes nothing, so it is open to an entity shown only.
  if (domain === 'camera') return watchCamera(item, String(action || 'toggle'), cb);
  // Checked here, where every change made from the TV passes: the bar, Glasshouse
  // Home's row, and a remote key stepping its tile.
  if (item.control === false) {
    return cb({ ok: false, error: msg('srv.habar.viewOnly', 'this entity can only be viewed on this TV') });
  }
  var mode = String(action || 'toggle');

  if (mode === 'toggle') {
    if (domain === 'light' || domain === 'switch' || domain === 'input_boolean' || domain === 'fan' || domain === 'media_player') {
      return haEntityFn.callService(domain, 'toggle', { entity_id: item.id }, function (r) { finishAction(item, r, prevState, cb); });
    }
    if (domain === 'scene' || domain === 'script') {
      return haEntityFn.callService(domain, 'turn_on', { entity_id: item.id }, function (r) { finishAction(item, r, '', cb); });
    }
    if (domain === 'button' || domain === 'input_button') {
      return haEntityFn.callService(domain, 'press', { entity_id: item.id }, function (r) { finishAction(item, r, '', cb); });
    }
    if (domain === 'lock' || domain === 'cover' || domain === 'climate') {
      return haEntityFn.read(item.id, function (cur) {
        if (!cur || !cur.ok) {
          return cb({ ok: false, error: (cur && cur.error) || msg('srv.habar.readFailed', 'could not read entity') });
        }
        var attrs = cur.attributes || {};
        if (domain === 'lock') {
          var svc = cur.state === 'locked' ? 'unlock' : 'lock';
          return haEntityFn.callService('lock', svc, { entity_id: item.id }, function (r) { finishAction(item, r, cur.state, cb); });
        }
        if (domain === 'cover') {
          var cSvc = (cur.state === 'open' || cur.state === 'opening') ? 'close_cover' : 'open_cover';
          return haEntityFn.callService('cover', cSvc, { entity_id: item.id }, function (r) { finishAction(item, r, cur.state, cb); });
        }
        if (cur.state === 'off') return climateOn(item, attrs, cur.state, cb);
        return climateOff(item, cur.state, cb);
      });
    }
    return cb({ ok: false, error: msg('srv.habar.readOnly', '{domain} is read-only', { domain: domain }) });
  }

  if (mode === 'step') {
    var delta = Number(value) < 0 ? -1 : 1;
    if (domain === 'cover') {
      return haEntityFn.callService('cover', delta > 0 ? 'open_cover' : 'close_cover', { entity_id: item.id }, function (r) {
        finishAction(item, r, prevState, cb);
      });
    }
    if (domain === 'light' || domain === 'climate' || domain === 'fan') {
      return haEntityFn.read(item.id, function (cur) {
        if (!cur || !cur.ok) {
          return cb({ ok: false, error: (cur && cur.error) || msg('srv.habar.readFailed', 'could not read entity') });
        }
        var attrs = cur.attributes || {};
        if (domain === 'light') {
          var curPct = cur.state === 'on'
            ? (typeof attrs.brightness === 'number' ? Math.round(attrs.brightness * 100 / 255) : 100)
            : 0;
          var nextPct = Math.max(0, Math.min(100, Math.round(curPct / 10) * 10 + delta * 10));
          if (nextPct <= 0) {
            return haEntityFn.callService('light', 'turn_off', { entity_id: item.id }, function (r) { finishAction(item, r, cur.state, cb); });
          }
          return haEntityFn.callService('light', 'turn_on', { entity_id: item.id, brightness_pct: nextPct }, function (r) { finishAction(item, r, '', cb); });
        }
        if (domain === 'fan') {
          var fanPct = cur.state === 'on'
            ? (typeof attrs.percentage === 'number' ? Math.round(attrs.percentage) : 100)
            : 0;
          var nextFan = Math.max(0, Math.min(100, fanPct + delta * 25));
          if (nextFan <= 0) {
            return haEntityFn.callService('fan', 'turn_off', { entity_id: item.id }, function (r) { finishAction(item, r, cur.state, cb); });
          }
          return haEntityFn.callService('fan', 'set_percentage', { entity_id: item.id, percentage: nextFan }, function (r) { finishAction(item, r, '', cb); });
        }
        var step = typeof attrs.target_temp_step === 'number' && attrs.target_temp_step > 0 ? attrs.target_temp_step : 0.5;
        var minT = typeof attrs.min_temp === 'number' ? attrs.min_temp : 15;
        var maxT = typeof attrs.max_temp === 'number' ? attrs.max_temp : 30;
        var base = typeof attrs.temperature === 'number'
          ? attrs.temperature
          : (typeof attrs.current_temperature === 'number' ? attrs.current_temperature : 20);
        var nextTemp = Math.round(Math.max(minT, Math.min(maxT, base + delta * step)) * 10) / 10;
        return haEntityFn.callService('climate', 'set_temperature', { entity_id: item.id, temperature: nextTemp }, function (r) {
          finishAction(item, r, '', cb);
        });
      });
    }
    return cb({ ok: false, error: msg('srv.habar.noStep', '{domain} does not support stepping', { domain: domain }) });
  }

  if (mode === 'brightness') {
    if (domain !== 'light') {
      return cb({ ok: false, error: msg('srv.habar.notLight', '{domain} does not support light controls', { domain: domain }) });
    }
    var pct = Math.round(Number(value));
    if (!isFinite(pct)) return cb({ ok: false, error: 'brightness percentage expected' });
    pct = Math.max(0, Math.min(100, pct));
    if (pct <= 0) {
      return haEntityFn.callService('light', 'turn_off', { entity_id: item.id }, function (r) { finishAction(item, r, prevState, cb); });
    }
    return haEntityFn.callService('light', 'turn_on', { entity_id: item.id, brightness_pct: pct }, function (r) { finishAction(item, r, '', cb); });
  }

  if (mode === 'color_temp') {
    if (domain !== 'light') {
      return cb({ ok: false, error: msg('srv.habar.notLight', '{domain} does not support light controls', { domain: domain }) });
    }
    var kelvin = Math.round(Number(value));
    if (!isFinite(kelvin) || kelvin <= 0) return cb({ ok: false, error: 'kelvin value expected' });
    kelvin = Math.max(1000, Math.min(12000, kelvin));
    return haEntityFn.callService('light', 'turn_on', { entity_id: item.id, color_temp_kelvin: kelvin }, function (r) { finishAction(item, r, '', cb); });
  }

  if (mode === 'color') {
    if (domain !== 'light') {
      return cb({ ok: false, error: msg('srv.habar.notLight', '{domain} does not support light controls', { domain: domain }) });
    }
    if (!Array.isArray(value) || value.length !== 3 || !isFinite(Number(value[0])) || !isFinite(Number(value[1])) || !isFinite(Number(value[2]))) {
      return cb({ ok: false, error: 'rgb array expected' });
    }
    var rgb = [clampByte(value[0]), clampByte(value[1]), clampByte(value[2])];
    return haEntityFn.callService('light', 'turn_on', { entity_id: item.id, rgb_color: rgb }, function (r) { finishAction(item, r, '', cb); });
  }

  cb({ ok: false, error: 'toggle, step, brightness, color_temp or color expected' });
}

/*
 * A camera's card, titled with the tile's name: cb({ ok, tile, camera: true })
 * once it is going up, for the page to close the bar under it.
 */
function watchCamera(item, mode, cb) {
  if (mode !== 'toggle') return cb({ ok: false, error: 'toggle expected' });
  if (!cameraFn) return cb({ ok: false, error: 'no camera card' });
  haEntityFn.read(item.id, function (cur) {
    var attrs = cur && cur.ok && cur.attributes && typeof cur.attributes === 'object' ? cur.attributes : {};
    var title = item.label || (typeof attrs.friendly_name === 'string' && attrs.friendly_name) || item.id;
    cameraFn.watch(item.id, title, item.open === 'full', function (r) {
      if (!r || !r.ok) return cb({ ok: false, error: (r && r.error) || msg('srv.habar.cameraFailed', 'The camera could not be opened.') });
      cb({ ok: true, camera: true, tile: formatTile(item, cur && cur.ok ? cur : null, cur && cur.ok ? '' : ((cur && cur.error) || '')) });
    });
  });
}

function open(cb) {
  cb = cb || function () {};
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  appFn('install', function (r) {
    if (!r || !r.ok) {
      return cb({ ok: false, error: (r && r.error) || msg('srv.habar.installFailed', 'Could not install the Home Assistant bar app.') });
    }
    lunaFn('com.webos.applicationManager/launch', { id: APP, params: { glasshouse: 'habar', t: Date.now() } }, function (lr) {
      if (!lr || lr.returnValue === false) {
        return cb({ ok: false, error: (lr && (lr.errorText || lr.errorCode)) || msg('srv.habar.openFailed', 'Could not open the Home Assistant bar.') });
      }
      cb({ ok: true });
    });
  });
}

function start() {
  if (sub || !lunaFn || !wanted()) return;
  // One subscription shared with the other bars (lib/running.js).
  sub = runningApps.watch(runningChanged, Subscription);
  schedule(afterStartMs);
}

function poke() {
  if (!wanted()) return;
  if (!sub) return start();
  schedule(afterSwitchOnMs);
}

function keySet() {
  failures = 0;
  poke();
}

function sync() {
  failures = 0;
  if (!wanted()) {
    clearTimeout(timer);
    timer = null;
    return;
  }
  appFn('install', function () { poke(); });
}

module.exports = {
  barText: barText,
  formatTile: formatTile,
  init: init,
  start: start,
  poke: poke,
  keySet: keySet,
  sync: sync,
  available: available,
  listConfig: listConfig,
  saveConfig: saveConfig,
  setOptions: setOptions,
  state: state,
  act: act,
  open: open,
  runningChanged: runningChanged,
  pageVersion: pageVersion,
  APP: APP
};
