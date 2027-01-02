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
// Seconds without input after which the bar can close by itself; 0 is never.
var CLOSE_AFTER = [0, 5, 10, 15, 30, 60];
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
// Home Assistant's climate features, as supported_features sets them.
var CLIMATE_RANGE = 2, CLIMATE_TARGET_HUMIDITY = 4, CLIMATE_FAN_MODE = 8, CLIMATE_PRESET_MODE = 16,
  CLIMATE_SWING_MODE = 32, CLIMATE_SWING_HORIZONTAL_MODE = 512;
// Modes listed at most, of each kind: a row of choices on the card.
var MAX_MODES = 12;
var AIR_DIRECTION_PRESETS = ['none', 'off', 'even', 'direct', 'indirect'];
// Home Assistant's cover features: SET_POSITION, STOP.
var COVER_SET_POSITION = 4, COVER_STOP = 8;
// The entity card's history: a day, drawn in at most this many points.
var HISTORY_MS = 24 * 3600 * 1000, HISTORY_POINTS = 288, BLIP_MS = 60000;
// A card's day is read from Home Assistant at most this often per entity:
// each read is parsed on the TV, and a card is opened and closed often.
var HISTORY_CACHE_MS = 5 * 60 * 1000;
var historyCache = {};
// The hours a reading's graph can cover (assets/ha-card.js HA_RANGES). Past
// HISTORY_FINE_MS the hourly means are asked for, which Home Assistant keeps.
var HISTORY_HOURS = [6, 24, 72, 168, 720], HISTORY_FINE_MS = 72 * 3600 * 1000;
var humidity = require('./hahumidity');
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
// The entity card the page loads with it: a new card is a new page too.
var CARD_FILES = ['ha-card.js', 'ha-card.css'];
var pageHash = null;
function pageVersion() {
  if (pageHash === null) {
    try {
      var hash = crypto.createHash('sha1').update(fs.readFileSync(pageFile));
      for (var i = 0; i < CARD_FILES.length; i++) {
        var card = path.join(path.dirname(pageFile), CARD_FILES[i]);
        if (fs.existsSync(card)) hash.update(fs.readFileSync(card));
      }
      pageHash = hash.digest('hex').slice(0, 12);
    } catch (e) { pageHash = ''; }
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
  return { entities: out, showHints: !(j && j.showHints === false), closeAfter: j && closeAfterValid(j.closeAfter) ? j.closeAfter : 0 };
}

function closeAfterValid(s) { return CLOSE_AFTER.indexOf(s) !== -1; }

function saveConfig(list, opts) {
  if (!Array.isArray(list)) {
    return { ok: false, error: msg('srv.habar.badList', 'entities array expected') };
  }
  var before = listConfig();
  var showHints = opts && typeof opts.showHints === 'boolean' ? opts.showHints : before.showHints;
  var closeAfter = opts && closeAfterValid(opts.closeAfter) ? opts.closeAfter : before.closeAfter;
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
      util.writeJsonAtomic(stateFile(), { entities: out, showHints: showHints, closeAfter: closeAfter });
    }
  } catch (e) {
    return { ok: false, error: e.message };
  }
  if (out.length) poke();
  else {
    clearTimeout(timer);
    timer = null;
  }
  return { ok: true, entities: out, showHints: showHints, closeAfter: closeAfter };
}

// showHints, closeAfter or both; what is not given stays as it was.
function setOptions(opts) {
  var hints = !!opts && typeof opts.showHints === 'boolean';
  var after = !!opts && opts.closeAfter !== undefined;
  if ((!hints && !after) || (after && !closeAfterValid(opts.closeAfter))) {
    return { ok: false, error: msg('srv.habar.badOptions', 'invalid options') };
  }
  var cur = listConfig();
  var set = { showHints: hints ? opts.showHints : cur.showHints, closeAfter: after ? opts.closeAfter : cur.closeAfter };
  if (!cur.entities.length) return { ok: true, entities: [], showHints: set.showHints, closeAfter: set.closeAfter };
  return saveConfig(cur.entities, set);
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
  if (failures >= MAX_FAILURES || running !== false || !loadsAheadFn()) return;
  if (!wanted() || !lunaFn || !onFn()) return;
  var defer = barPress.preloadWait(APP) || runningApps.beginPreload(APP);
  if (defer > 0) { schedule(defer); return; }
  lunaFn('com.webos.applicationManager/launch', { id: APP, preload: 'full' }, function (r) {
    if (r && r.returnValue) { failures = 0; return; }
    runningApps.resetPreload(APP);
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
    schedule(was ? runningApps.reloadAfter(APP, afterCloseMs) : afterCloseMs);
  }
}

// Whether this TV can load it before it is opened (lib/compat).
var loadsAheadFn = function () { return true; };

function init(opts) {
  opts = opts || {};
  if (opts.luna) lunaFn = opts.luna;
  if (opts.stateDir) stateDir = opts.stateDir;
  if (opts.haEntity) haEntityFn = opts.haEntity;
  if (typeof opts.app === 'function') appFn = opts.app;
  if (opts.camera) cameraFn = opts.camera;
  if (typeof opts.on === 'function') onFn = opts.on;
  if (typeof opts.byKey === 'function') byKeyFn = opts.byKey;
  loadsAheadFn = typeof opts.loadsAhead === 'function' ? opts.loadsAhead : function () { return true; };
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

// Always with its tenth, 24.0 as 24.5, as the entity card writes it.
function formatTemp(n, unit) {
  if (typeof n !== 'number' || isNaN(n)) return '';
  return (Math.round(n * 10) / 10).toFixed(1) + (unit || '°');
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
    // Home Assistant keeps the hourly means of a measurement, and not of a
    // total or of a sensor without a state class: how far back its graph goes.
    // Only the WebSocket gives them.
    hasMeans: domain === 'sensor' && attrs.state_class === 'measurement' && haEntityFn.status().updateMode === 'websocket',
    // Shown, not acted on: OK does nothing and no hint offers it.
    readOnly: false,
    // When the state last changed, for the entity card.
    changed: ent && typeof ent.changed === 'string' ? ent.changed : ''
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
    // A light that only switches has no level, so its tile shows no bar.
    tile.pct = !hasBri ? null : typeof attrs.brightness === 'number'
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
    // Hue and saturation, for the entity card's sliders.
    if (Array.isArray(attrs.hs_color) && attrs.hs_color.length === 2 && isFinite(Number(attrs.hs_color[0])) && isFinite(Number(attrs.hs_color[1]))) {
      tile.hs = [Math.round(Number(attrs.hs_color[0])), Math.round(Number(attrs.hs_color[1]))];
    }
    if (Array.isArray(attrs.rgb_color) && attrs.rgb_color.length === 3) {
      tile.rgb = [clampByte(attrs.rgb_color[0]), clampByte(attrs.rgb_color[1]), clampByte(attrs.rgb_color[2])];
    }
    tile.valueText = hasBri ? statePct(tile.active, tile.active ? tile.pct : 0) : (tile.active ? msg('srv.habar.on', 'On') : msg('srv.habar.off', 'Off'));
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
    tile.media = mediaInfo(attrs, rawState);
    return tile;
  }

  if (domain === 'fan') {
    tile.active = rawState === 'on';
    tile.adjustable = typeof attrs.percentage === 'number' || (typeof attrs.percentage_step === 'number' && attrs.percentage_step > 0);
    tile.pct = typeof attrs.percentage === 'number' ? Math.max(0, Math.min(100, Math.round(attrs.percentage)))
      : (tile.adjustable ? (tile.active ? 100 : 0) : null);
    tile.valueText = typeof attrs.percentage === 'number' ? statePct(tile.active, tile.active ? tile.pct : 0)
      : (tile.active ? msg('srv.habar.on', 'On') : msg('srv.habar.off', 'Off'));
    return tile;
  }

  if (domain === 'climate') {
    tile.active = rawState !== 'off' && rawState !== 'unavailable' && rawState !== 'unknown';
    tile.adjustable = true;
    tile.currentTemp = typeof attrs.current_temperature === 'number' ? attrs.current_temperature : null;
    tile.targetTemp = typeof attrs.temperature === 'number' ? attrs.temperature : null;
    var features = Number(attrs.supported_features) || 0;
    // A range to keep between, as heat_cool has, where the entity takes one.
    if ((features & CLIMATE_RANGE) && typeof attrs.target_temp_low === 'number' && typeof attrs.target_temp_high === 'number') {
      tile.targetLow = attrs.target_temp_low;
      tile.targetHigh = attrs.target_temp_high;
    }
    // Everything else Home Assistant's card offers, where the entity has it.
    climateExtras(tile, attrs, features);
    var targetText = tile.targetTemp !== null
      ? formatTemp(tile.targetTemp, tile.tempUnit)
      : tile.targetLow !== undefined
        ? formatTemp(tile.targetLow, '') + '\u2013' + formatTemp(tile.targetHigh, tile.tempUnit)
        : '';
    var currentText = tile.currentTemp !== null ? formatTemp(tile.currentTemp, tile.tempUnit) : '';
    // What it is doing and the room's temperature, as the card's heading has
    // them, and the target under them. Without a reading the target goes up.
    var tempText = currentText || targetText;
    var modeText = hvacModeText(rawState);
    // The mode as a state alone, for the entity card's heading.
    tile.modeText = modeText;
    if (tempText && modeText) tile.valueText = msg('srv.habar.modeTemp', '{mode} \u00b7 {temp}', { mode: modeText, temp: tempText });
    else tile.valueText = tempText || modeText;
    tile.hvacModeLabels = tile.hvacModes.map(hvacModeButton);
    if (currentText && targetText) {
      tile.subText = msg('srv.habar.targetAt', 'Target {temp}', { temp: targetText });
    }
    return tile;
  }

  if (domain === 'cover') {
    tile.active = rawState === 'open' || rawState === 'opening';
    tile.adjustable = true;
    tile.pct = typeof attrs.current_position === 'number' ? Math.max(0, Math.min(100, Math.round(attrs.current_position))) : null;
    // A template, so that a page asking for its language gets the state translated in it too.
    tile.valueText = tile.pct !== null
      ? msg('srv.habar.stateAt', '{state} \u00b7 {pct}%', { state: coverStateText(rawState), pct: tile.pct })
      : coverStateText(rawState);
    tile.canPosition = !!((attrs.supported_features || 0) & COVER_SET_POSITION);
    tile.canStop = !!((attrs.supported_features || 0) & COVER_STOP);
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
    var hasStream = !!(Number(attrs.supported_features) & 2);
    tile.camera = true;
    tile.video = !!(cameraFn && cameraFn.videoOnTv() && hasStream);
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
    'habar.hint.card': say.textForLocale('habar.hint.card', 'Hold OK to open the card', locale),
    'habar.hint.close': say.textForLocale('habar.hint.close', 'Back to close', locale),
    'habar.light.brightness': say.textForLocale('habar.light.brightness', 'Brightness', locale),
    'habar.light.white': say.textForLocale('habar.light.white', 'White', locale),
    'habar.light.colour': say.textForLocale('habar.light.colour', 'Colour', locale),
    'home.row.haHintAdjust': say.textForLocale('home.row.haHintAdjust', 'CH Up/Down to adjust', locale),
    'habar.light.controls': say.textForLocale('habar.light.controls', 'Light colour and warmth', locale),
    'home.ha.increase': say.textForLocale('home.ha.increase', 'Increase', locale),
    'home.ha.decrease': say.textForLocale('home.ha.decrease', 'Decrease', locale),
    'habar.unavailable': say.textForLocale('habar.unavailable', 'Home Assistant unavailable', locale),
    'habar.unavailableHint': say.textForLocale('habar.unavailableHint', 'Check the Glasshouse dashboard', locale),
    'srv.habar.notConfigured': say.textForLocale('srv.habar.notConfigured', 'Home Assistant is not configured', locale),
    'habar.setUpTab': say.textForLocale('habar.setUpTab', 'Set it up on the Home Assistant tab', locale),
    'habar.empty': say.textForLocale('habar.empty', 'No entities on bar yet', locale),
    'habar.emptyHintTab': say.textForLocale('habar.emptyHintTab', 'Add entities on the Home Assistant tab', locale),
    'home.ha.activated': say.textForLocale('home.ha.activated', 'Activated', locale),
    'home.ha.ran': say.textForLocale('home.ha.ran', 'Ran', locale),
    // The entity card's (assets/ha-card.js), which the bar shows as Glasshouse
    // Home does: test-habar.js checks these against the card.
    'home.ha.card.saturation': say.textForLocale('home.ha.card.saturation', 'Saturation', locale),
    'home.ha.card.speed': say.textForLocale('home.ha.card.speed', 'Speed', locale),
    'home.ha.card.heatTo': say.textForLocale('home.ha.card.heatTo', 'Heat to', locale),
    'home.ha.card.coolTo': say.textForLocale('home.ha.card.coolTo', 'Cool to', locale),
    'home.ha.card.targetLabel': say.textForLocale('home.ha.card.targetLabel', 'Target', locale),
    'home.ha.card.mode': say.textForLocale('home.ha.card.mode', 'Mode', locale),
    'home.ha.card.fanMode': say.textForLocale('home.ha.card.fanMode', 'Fan', locale),
    'home.ha.card.swing': say.textForLocale('home.ha.card.swing', 'Vertical swing', locale),
    'home.ha.card.swingH': say.textForLocale('home.ha.card.swingH', 'Horizontal swing', locale),
    'home.ha.card.humidity': say.textForLocale('home.ha.card.humidity', 'Humidity', locale),
    'home.ha.card.airDirection': say.textForLocale('home.ha.card.airDirection', 'Air direction', locale),
    'home.ha.card.preset': say.textForLocale('home.ha.card.preset', 'Preset', locale),
    'home.ha.card.open': say.textForLocale('home.ha.card.open', 'Open', locale),
    'home.ha.card.stop': say.textForLocale('home.ha.card.stop', 'Stop', locale),
    'home.ha.card.close': say.textForLocale('home.ha.card.close', 'Close', locale),
    'home.ha.card.position': say.textForLocale('home.ha.card.position', 'Position', locale),
    'home.ha.card.lock': say.textForLocale('home.ha.card.lock', 'Lock', locale),
    'home.ha.card.unlock': say.textForLocale('home.ha.card.unlock', 'Unlock', locale),
    'home.ha.card.activate': say.textForLocale('home.ha.card.activate', 'Activate', locale),
    'home.ha.card.run': say.textForLocale('home.ha.card.run', 'Run', locale),
    'home.ha.card.on': say.textForLocale('home.ha.card.on', 'On', locale),
    'home.ha.card.stateOpen': say.textForLocale('home.ha.card.stateOpen', 'Open', locale),
    'home.search.minutes': say.textForLocale('home.search.minutes', '{m} min', locale),
    'home.search.hours': say.textForLocale('home.search.hours', '{h} h', locale),
    'home.search.hoursMinutes': say.textForLocale('home.search.hoursMinutes', '{h} h {m} min', locale),
    'home.ha.card.now': say.textForLocale('home.ha.card.now', 'Now', locale),
    'home.ha.card.noHistory': say.textForLocale('home.ha.card.noHistory', 'No history', locale),
    'home.ha.card.history': say.textForLocale('home.ha.card.history', 'Last 24 hours', locale),
    'home.ha.card.history6h': say.textForLocale('home.ha.card.history6h', 'Last 6 hours', locale),
    'home.ha.card.history3d': say.textForLocale('home.ha.card.history3d', 'Last 3 days', locale),
    'home.ha.card.history7d': say.textForLocale('home.ha.card.history7d', 'Last 7 days', locale),
    'home.ha.card.history30d': say.textForLocale('home.ha.card.history30d', 'Last 30 days', locale),
    'home.ha.card.temperature': say.textForLocale('home.ha.card.temperature', 'Temperature', locale),
    'home.ha.card.hintRange': say.textForLocale('home.ha.card.hintRange', 'Left/Right for time range', locale),
    'home.ha.card.toTemperature': say.textForLocale('home.ha.card.toTemperature', 'Up/Down for temperature', locale),
    'home.ha.card.toHumidity': say.textForLocale('home.ha.card.toHumidity', 'Up/Down for humidity', locale),
    'habar.hint.read': say.textForLocale('habar.hint.read', 'OK for its history', locale)
  };
}

// A listed entity's tile, with the humidity beside a temperature as "also".
function listedTile(item, read, ents, errs) {
  var tile = formatTile(item, ents[item.id] || null, errs[item.id] || '');
  var ent = humidity.beside(item.id, read, ents, errs);
  if (ent) tile.also = formatTile({ id: humidity.humidityOf(item.id), label: tile.label, control: false }, ent, '');
  return tile;
}

function state(cb) {
  cb = cb || function () {};
  var cfg = listConfig();
  var list = cfg.entities;
  var configured = !!(haEntityFn && haEntityFn.configured());
  if (!configured || !list.length) {
    return cb({ ok: true, configured: configured, hour12: !!hour12Fn(), showClock: showClockFn() !== false, showHints: cfg.showHints, closeAfter: cfg.closeAfter, refreshMs: REFRESH_MS, page: pageVersion(), tiles: [] });
  }
  var ids = list.map(function (it) { return it.id; });
  var read = humidity.wanted(ids);
  haEntityFn.readMany(ids.concat(read), function (r) {
    var ents = (r && r.entities) || {};
    var errs = (r && r.errors) || {};
    var tiles = list.map(function (it) { return listedTile(it, read, ents, errs); });
    cb({ ok: true, configured: true, hour12: !!hour12Fn(), showClock: showClockFn() !== false, showHints: cfg.showHints, closeAfter: cfg.closeAfter, cached: cached(), refreshMs: refreshMs(), page: pageVersion(), tiles: tiles });
  });
}

function findConfigured(entityId) {
  var list = listConfig().entities;
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === entityId) return list[i];
  }
  return null;
}

/*
 * What a media player is playing, and which of play, pause, next and
 * previous it takes, from Home Assistant's media attributes and supported_features
 * (PAUSE 1, PREVIOUS_TRACK 16, NEXT_TRACK 32, PLAY 16384). position is in
 * seconds at positionAt (ms since 1970), which Home Assistant moves only when
 * playback starts, stops or seeks, so a playing track's position is counted
 * on from there.
 */
var MEDIA_PAUSE = 1, MEDIA_PREVIOUS = 16, MEDIA_NEXT = 32, MEDIA_PLAY = 16384;
var MEDIA_SERVICES = {
  play_pause: 'media_play_pause', play: 'media_play', pause: 'media_pause',
  next: 'media_next_track', previous: 'media_previous_track'
};
function mediaInfo(attrs, state) {
  var f = typeof attrs.supported_features === 'number' ? attrs.supported_features : 0;
  var text = function (v) { return typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : ''; };
  var secs = function (v) { return typeof v === 'number' && isFinite(v) && v >= 0 ? v : null; };
  // Home Assistant writes microseconds; an older engine reads only milliseconds.
  var at = typeof attrs.media_position_updated_at === 'string' ? Date.parse(attrs.media_position_updated_at.replace(/(\.\d{3})\d+/, '$1')) : NaN;
  var members = Array.isArray(attrs.group_members) ? attrs.group_members.filter(function (m) {
    return typeof m === 'string' && /^media_player\.[a-z0-9_]+$/.test(m);
  }).slice(0, 32) : [];
  return {
    playing: state === 'playing',
    title: text(attrs.media_title),
    artist: text(attrs.media_artist) || text(attrs.media_album_artist),
    album: text(attrs.media_album_name),
    position: secs(attrs.media_position),
    duration: secs(attrs.media_duration),
    positionAt: isFinite(at) ? at : null,
    groupMembers: members,
    canPlayPause: !!(f & (MEDIA_PAUSE | MEDIA_PLAY)),
    canPlay: !!(f & MEDIA_PLAY),
    canPause: !!(f & MEDIA_PAUSE),
    canNext: !!(f & MEDIA_NEXT),
    canPrevious: !!(f & MEDIA_PREVIOUS)
  };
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
 * A climate entity's fan, swing and preset modes, target humidity and what
 * it is doing, each where its supported_features and attributes say it has
 * them, with the modes in words where Home Assistant names them.
 */
function climateExtras(tile, attrs, features) {
  var modes = function (list, current, flag) {
    if (!(features & flag) || !Array.isArray(list) || !list.length) return null;
    var values = list.filter(function (m) { return typeof m === 'string' && m; }).slice(0, MAX_MODES);
    return { values: values, labels: values.map(modeWord), current: typeof current === 'string' ? current : '' };
  };
  var fan = modes(attrs.fan_modes, attrs.fan_mode, CLIMATE_FAN_MODE);
  var swing = modes(attrs.swing_modes, attrs.swing_mode, CLIMATE_SWING_MODE);
  var swingH = modes(attrs.swing_horizontal_modes, attrs.swing_horizontal_mode, CLIMATE_SWING_HORIZONTAL_MODE);
  var preset = modes(attrs.preset_modes, attrs.preset_mode, CLIMATE_PRESET_MODE);
  if (fan) tile.fanModes = fan;
  if (swing) tile.swingModes = swing;
  if (swingH) tile.swingHModes = swingH;
  if (preset) {
    // Mitsubishi's i-See sensor offers its air direction as presets (MiELHVAC
    // on Tasmota): named so, they are not mistaken for eco or away.
    var lower = preset.values.map(function (m) { return m.toLowerCase(); });
    preset.airDirection = lower.every(function (m) { return AIR_DIRECTION_PRESETS.indexOf(m) !== -1; }) &&
      lower.some(function (m) { return m === 'even' || m === 'direct' || m === 'indirect'; });
    tile.presetModes = preset;
  }
  if ((features & CLIMATE_TARGET_HUMIDITY) && typeof attrs.humidity === 'number') {
    tile.targetHumidity = attrs.humidity;
    tile.minHumidity = typeof attrs.min_humidity === 'number' ? attrs.min_humidity : 30;
    tile.maxHumidity = typeof attrs.max_humidity === 'number' ? attrs.max_humidity : 99;
  }
  if (typeof attrs.current_humidity === 'number') tile.currentHumidity = attrs.current_humidity;
  if (typeof attrs.hvac_action === 'string' && attrs.hvac_action) tile.actionText = hvacActionText(attrs.hvac_action);
}

// Home Assistant's own fan, swing and preset modes in words, and the vane
// positions and i-See directions MiELHVAC (Mitsubishi on Tasmota) lists, as
// some integrations give them capitalised; any other shows as given. They name
// the card's buttons, so on and off say what choosing them does.
function modeWord(mode) {
  switch (mode.toLowerCase()) {
    case 'on': return msg('srv.habar.modeOn', 'Turn on');
    case 'off': return msg('srv.habar.hvacSet.off', 'Turn off');
    case 'auto': return msg('srv.habar.hvacAuto', 'Auto');
    case 'low': return msg('srv.habar.mode.low', 'Low');
    case 'medium': return msg('srv.habar.mode.medium', 'Medium');
    case 'middle': return msg('srv.habar.mode.middle', 'Middle');
    case 'high': return msg('srv.habar.mode.high', 'High');
    case 'top': return msg('srv.habar.mode.top', 'Top');
    case 'focus': return msg('srv.habar.mode.focus', 'Focus');
    case 'diffuse': return msg('srv.habar.mode.diffuse', 'Diffuse');
    case 'both': return msg('srv.habar.mode.both', 'Both');
    case 'vertical': return msg('srv.habar.mode.vertical', 'Vertical');
    case 'horizontal': return msg('srv.habar.mode.horizontal', 'Horizontal');
    case 'none': return msg('srv.habar.mode.none', 'None');
    case 'eco': return msg('srv.habar.mode.eco', 'Eco');
    case 'away': return msg('srv.habar.mode.away', 'Away');
    case 'boost': return msg('srv.habar.mode.boost', 'Boost');
    case 'comfort': return msg('srv.habar.mode.comfort', 'Comfort');
    case 'home': return msg('srv.habar.mode.home', 'Home');
    case 'sleep': return msg('srv.habar.mode.sleep', 'Sleep');
    case 'activity': return msg('srv.habar.mode.activity', 'Activity');
    case 'quiet': return msg('srv.habar.mode.quiet', 'Quiet');
    case 'up': return msg('srv.habar.mode.up', 'Up');
    case 'up middle': return msg('srv.habar.mode.upMiddle', 'Up Middle');
    case 'center': return msg('srv.habar.mode.center', 'Center');
    case 'down middle': return msg('srv.habar.mode.downMiddle', 'Down Middle');
    case 'down': return msg('srv.habar.mode.down', 'Down');
    case 'swing': return msg('srv.habar.mode.swing', 'Swing');
    case 'left': return msg('srv.habar.mode.left', 'Left');
    case 'left middle': return msg('srv.habar.mode.leftMiddle', 'Left Middle');
    case 'left center': return msg('srv.habar.mode.leftCenter', 'Left Center');
    case 'right center': return msg('srv.habar.mode.rightCenter', 'Right Center');
    case 'right middle': return msg('srv.habar.mode.rightMiddle', 'Right Middle');
    case 'right': return msg('srv.habar.mode.right', 'Right');
    case 'split': return msg('srv.habar.mode.split', 'Split');
    case 'even': return msg('srv.habar.mode.even', 'Even');
    case 'direct': return msg('srv.habar.mode.direct', 'Direct');
    case 'indirect': return msg('srv.habar.mode.indirect', 'Indirect');
    default: return mode;
  }
}

// On or off and how far, as a cover's open and how far: "On · 64%".
function statePct(on, pct) {
  return msg('srv.habar.stateAt', '{state} \u00b7 {pct}%', { state: on ? msg('srv.habar.on', 'On') : msg('srv.habar.off', 'Off'), pct: pct });
}

function coverStateText(state) {
  switch (state) {
    case 'open': return msg('srv.habar.cover.open', 'Open');
    case 'closed': return msg('srv.habar.cover.closed', 'Closed');
    case 'opening': return msg('srv.habar.cover.opening', 'Opening');
    case 'closing': return msg('srv.habar.cover.closing', 'Closing');
    default: return state;
  }
}

// What a climate device is doing, in the words its state is given in.
function hvacActionText(action) {
  switch (action) {
    case 'off': return hvacModeText('off');
    case 'heating': return hvacModeText('heat');
    case 'cooling': return hvacModeText('cool');
    case 'drying': return hvacModeText('dry');
    case 'fan': return hvacModeText('fan_only');
    case 'idle': return msg('srv.habar.action.idle', 'Idle');
    case 'preheating': return msg('srv.habar.action.preheating', 'Preheating');
    case 'defrosting': return msg('srv.habar.action.defrosting', 'Defrosting');
    default: return action;
  }
}

/*
 * Home Assistant's names for the HVAC modes as a state, as the tile shows
 * them; a mode it does not name shows as Home Assistant gives it. The
 * English differs from the buttons' (hvacModeButton) and from every other
 * message, as a translation is found by its English.
 */
function hvacModeText(mode) {
  switch (mode) {
    case 'off': return msg('srv.habar.hvacOff', 'Switched off');
    case 'heat_cool': return msg('srv.habar.hvacHeatCool', 'Heating/Cooling');
    case 'auto': return msg('srv.habar.hvacAuto', 'Auto');
    case 'heat': return msg('srv.habar.hvacHeat', 'Heating');
    case 'cool': return msg('srv.habar.hvacCool', 'Cooling');
    case 'dry': return msg('srv.habar.hvacDry', 'Drying');
    case 'fan_only': return msg('srv.habar.hvacFan', 'Ventilating');
    default: return mode;
  }
}

// The same modes as the card's buttons name them: what choosing one does.
function hvacModeButton(mode) {
  switch (mode) {
    case 'off': return msg('srv.habar.hvacSet.off', 'Turn off');
    case 'heat_cool': return msg('srv.habar.hvacSet.heatCool', 'Heat/Cool');
    case 'auto': return msg('srv.habar.hvacAuto', 'Auto');
    case 'heat': return msg('srv.habar.hvacSet.heat', 'Heat');
    case 'cool': return msg('srv.habar.hvacSet.cool', 'Cool down');
    case 'dry': return msg('srv.habar.hvacSet.dry', 'Dry');
    case 'fan_only': return msg('srv.habar.hvacSet.fan', 'Ventilate');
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

  if (MEDIA_SERVICES.hasOwnProperty(mode)) {
    if (domain !== 'media_player') {
      return cb({ ok: false, error: msg('srv.habar.notMediaPlayer', 'only a media player can do that') });
    }
    // A track change leaves the state as it was, so only play and pause wait for it to move.
    return haEntityFn.callService('media_player', MEDIA_SERVICES[mode], { entity_id: item.id }, function (r) {
      finishAction(item, r, mode === 'next' || mode === 'previous' ? '' : prevState, cb);
    });
  }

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

  if (mode === 'hs') {
    if (domain !== 'light') {
      return cb({ ok: false, error: msg('srv.habar.notLight', '{domain} does not support light controls', { domain: domain }) });
    }
    if (!Array.isArray(value) || value.length !== 2 || !isFinite(Number(value[0])) || !isFinite(Number(value[1]))) {
      return cb({ ok: false, error: 'hue and saturation expected' });
    }
    var hs = [((Math.round(Number(value[0])) % 360) + 360) % 360, Math.max(0, Math.min(100, Math.round(Number(value[1]))))];
    return haEntityFn.callService('light', 'turn_on', { entity_id: item.id, hs_color: hs }, function (r) { finishAction(item, r, '', cb); });
  }

  // The entity card's own choices: one state, rather than a toggle or a step.
  var call = function (svcDomain, service, data, waitFor) {
    data.entity_id = item.id;
    return haEntityFn.callService(svcDomain, service, data, function (r) { finishAction(item, r, waitFor, cb); });
  };
  if (mode === 'power') {
    var on = value === 'on';
    if (value !== 'on' && value !== 'off') return cb({ ok: false, error: 'on or off expected' });
    if (domain === 'light' || domain === 'switch' || domain === 'input_boolean' || domain === 'fan' || domain === 'media_player') {
      return call(domain, on ? 'turn_on' : 'turn_off', {}, prevState);
    }
    if (domain === 'climate') {
      return haEntityFn.read(item.id, function (cur) {
        if (!cur || !cur.ok) {
          return cb({ ok: false, error: (cur && cur.error) || msg('srv.habar.readFailed', 'could not read entity') });
        }
        if (on) return cur.state === 'off' ? climateOn(item, cur.attributes || {}, cur.state, cb) : finishAction(item, { ok: true }, '', cb);
        return cur.state === 'off' ? finishAction(item, { ok: true }, '', cb) : climateOff(item, cur.state, cb);
      });
    }
    if (domain === 'lock') return call('lock', on ? 'lock' : 'unlock', {}, prevState);
    return cb({ ok: false, error: msg('srv.habar.readOnly', '{domain} is read-only', { domain: domain }) });
  }
  if (mode === 'cover') {
    if (domain !== 'cover') return cb({ ok: false, error: 'cover expected' });
    if (value !== 'open' && value !== 'close' && value !== 'stop') return cb({ ok: false, error: 'open, close or stop expected' });
    return call('cover', value + '_cover', {}, value === 'stop' ? '' : prevState);
  }
  if (mode === 'position' || mode === 'percentage') {
    var level = Math.round(Number(value));
    if (!isFinite(level)) return cb({ ok: false, error: 'percentage expected' });
    level = Math.max(0, Math.min(100, level));
    if (mode === 'position' && domain === 'cover') return call('cover', 'set_cover_position', { position: level }, '');
    if (mode === 'percentage' && domain === 'fan') {
      return level <= 0 ? call('fan', 'turn_off', {}, prevState) : call('fan', 'set_percentage', { percentage: level }, '');
    }
    return cb({ ok: false, error: msg('srv.habar.noStep', '{domain} does not support stepping', { domain: domain }) });
  }
  if (mode === 'temperature') {
    if (domain !== 'climate') return cb({ ok: false, error: 'climate expected' });
    var temp = Math.round(Number(value) * 100) / 100;
    if (value === null || value === '' || !isFinite(temp)) return cb({ ok: false, error: 'temperature expected' });
    return call('climate', 'set_temperature', { temperature: temp }, '');
  }
  if (mode === 'temp_range') {
    if (domain !== 'climate') return cb({ ok: false, error: 'climate expected' });
    if (!Array.isArray(value) || value.length !== 2 || !isFinite(Number(value[0])) || !isFinite(Number(value[1]))) {
      return cb({ ok: false, error: 'low and high expected' });
    }
    var low = Math.round(Number(value[0]) * 100) / 100, high = Math.round(Number(value[1]) * 100) / 100;
    if (low > high) return cb({ ok: false, error: 'low above high' });
    return call('climate', 'set_temperature', { target_temp_low: low, target_temp_high: high }, '');
  }
  if (mode === 'humidity') {
    if (domain !== 'climate') return cb({ ok: false, error: 'climate expected' });
    var humidity = Math.round(Number(value));
    if (value === null || value === '' || !isFinite(humidity)) return cb({ ok: false, error: 'humidity expected' });
    return call('climate', 'set_humidity', { humidity: Math.max(0, Math.min(100, humidity)) }, '');
  }
  // A mode by the name the entity lists it under, which may be anything an integration chose.
  if (mode === 'fan_mode' || mode === 'swing_mode' || mode === 'swing_horizontal_mode' || mode === 'preset_mode') {
    if (domain !== 'climate') return cb({ ok: false, error: 'climate expected' });
    if (typeof value !== 'string' || !value || value.length > 64) return cb({ ok: false, error: 'mode expected' });
    var data = {};
    data[mode] = value;
    return call('climate', 'set_' + mode, data, '');
  }
  if (mode === 'hvac_mode') {
    if (domain !== 'climate') return cb({ ok: false, error: 'climate expected' });
    var hvac = String(value || '');
    if (!/^[a-z_]+$/.test(hvac)) return cb({ ok: false, error: 'hvac mode expected' });
    if (hvac === 'off') return climateOff(item, prevState, cb);
    return call('climate', 'set_hvac_mode', { hvac_mode: hvac }, prevState);
  }

  cb({ ok: false, error: 'toggle, step, brightness, color_temp, color, hs, power, cover, position, percentage, temperature, temp_range, humidity, fan_mode, swing_mode, swing_horizontal_mode, preset_mode or hvac_mode expected' });
}

// A listed entity, or the humidity shown with a listed temperature.
function historyItem(entityId) {
  var item = findConfigured(entityId);
  if (item) return item;
  var temperature = humidity.temperatureOf(entityId);
  return temperature && findConfigured(temperature) ? { id: entityId } : null;
}

// A day, or for anything but a climate device one of the card's other spans.
function historySpanMs(domain, hours) {
  return domain !== 'climate' && HISTORY_HOURS.indexOf(hours) !== -1 ? hours * 3600 * 1000 : HISTORY_MS;
}

// A climate entity's day is its room's temperature and the target set, as
// Home Assistant's card draws them.
function climateHistory(id, since, until, cb) {
  climateSeries(id, since, until, function (r) {
    if (!r || !r.ok) return cb({ ok: false, error: (r && r.error) || 'no history' });
    var out = historyPoints(r.series.current_temperature, since, until);
    // A setting is a step, never between two: each stretch keeps the last one set.
    var target = historyPoints(r.series.temperature, since, until, true);
    if (target.numeric) out.target = target.points;
    var low = historyPoints(r.series.target_temp_low, since, until, true);
    var high = historyPoints(r.series.target_temp_high, since, until, true);
    if (low.numeric) out.targetLow = low.points;
    if (high.numeric) out.targetHigh = high.points;
    cb(out);
  });
}

/*
 * Anything else's history. A sensor with long-term statistics gives their
 * means, a few kilobytes where its every reading can be far more. Past a day
 * there is only that: every reading of a month would be too much for the TV,
 * and Home Assistant answers with the span's first day.
 */
function entityHistory(id, since, until, cb) {
  var fromHistory = function () {
    if (until - since > HISTORY_MS) return cb({ ok: false, error: 'no statistics' });
    haEntityFn.history(id, since, function (r) {
      if (!r || !r.ok) return cb({ ok: false, error: (r && r.error) || 'no history' });
      cb(historyPoints(r.changes, since, until));
    });
  };
  if (domainOf(id) !== 'sensor' || !haEntityFn.statistics) return fromHistory();
  haEntityFn.statistics(id, since, function (r) {
    if (!r || !r.ok) return fromHistory();
    cb(historyPoints(r.changes, since, until));
  }, until - since > HISTORY_FINE_MS ? 'hour' : '5minute');
}

/*
 * history(entityId, cb, hours) - what is behind the entity card's graph:
 * cb({ ok, since, until, numeric, points: [[ms, value], ...] }), and for a
 * climate entity target, its target temperature the same way. A reading
 * in numbers comes as at most HISTORY_POINTS averages, null where it was
 * unavailable; anything else as the state from each change on, merged
 * where it repeats. hours is one of HISTORY_HOURS, a day unless given. Kept
 * HISTORY_CACHE_MS per entity and span.
 */
function history(entityId, cb, hours) {
  cb = cb || function () {};
  if (!haEntityFn || !haEntityFn.configured()) {
    return cb({ ok: false, error: msg('srv.habar.notConfigured', 'Home Assistant is not configured') });
  }
  var item = historyItem(String(entityId || ''));
  if (!item) return cb({ ok: false, error: msg('srv.habar.notListed', 'entity is not on the Home Assistant bar') });
  var domain = domainOf(item.id);
  var spanMs = historySpanMs(domain, hours);
  var key = item.id + '@' + spanMs;
  var held = historyCache[key];
  if (held && Date.now() - held.at < HISTORY_CACHE_MS) return cb(held.result);
  var until = Date.now();
  var read = domain === 'climate' ? climateHistory : entityHistory;
  read(item.id, until - spanMs, until, function (result) {
    if (result.ok) historyCache[key] = { at: Date.now(), result: result };
    cb(result);
  });
}

/*
 * A climate entity's day with its attributes, which a thermostat that
 * reports every few seconds makes megabytes of (over 2 MB of significant
 * changes for a PLC thermostat in a day). Read in HISTORY_CHUNK_MS pieces,
 * each its own request, and kept: the next read asks only for what came
 * since, and drops what is older than the day.
 */
var CLIMATE_ATTRS = ['current_temperature', 'temperature', 'target_temp_low', 'target_temp_high'];
var HISTORY_CHUNK_MS = 6 * 3600 * 1000;
var climateHeld = {};
function climateSeries(id, since, until, cb) {
  var held = climateHeld[id];
  var series = {}, from = since, a;
  if (held && held.until > since) {
    series = held.series;
    from = held.until;
  } else {
    for (a = 0; a < CLIMATE_ATTRS.length; a++) series[CLIMATE_ATTRS[a]] = [];
  }
  (function next(start) {
    if (start >= until) {
      for (a = 0; a < CLIMATE_ATTRS.length; a++) series[CLIMATE_ATTRS[a]] = dropBefore(series[CLIMATE_ATTRS[a]], since);
      climateHeld[id] = { until: until, series: series };
      return cb({ ok: true, series: series });
    }
    var end = Math.min(until, start + HISTORY_CHUNK_MS);
    haEntityFn.history(id, start, CLIMATE_ATTRS, function (r) {
      if (!r || !r.ok) return cb(r);
      for (a = 0; a < CLIMATE_ATTRS.length; a++) {
        var into = series[CLIMATE_ATTRS[a]], add = r.series[CLIMATE_ATTRS[a]] || [];
        // Each piece starts with the value it opens on: kept only where it changed.
        for (var i = 0; i < add.length; i++) {
          if (!into.length || into[into.length - 1][1] !== add[i][1]) into.push(add[i]);
        }
      }
      next(end);
    }, end);
  })(from);
}

// The changes from since on, the one in force at since moved to it.
function dropBefore(changes, since) {
  var i = 0;
  while (i + 1 < changes.length && changes[i + 1][0] <= since) i++;
  var out = changes.slice(i);
  if (out.length && out[0][0] < since) out[0] = [since, out[0][1]];
  return out;
}

function historyPoints(changes, since, until, lastInBucket) {
  var numeric = false, i;
  for (i = 0; i < changes.length; i++) {
    var st = changes[i][1];
    if (st === 'unavailable' || st === 'unknown' || st === '') continue;
    if (!isFinite(Number(st))) { numeric = false; break; }
    numeric = true;
  }
  var points = [];
  if (!numeric) {
    for (i = 0; i < changes.length; i++) {
      // A few moments between the same state, as a reconnecting integration
      // gives (on, a second unavailable, a second off, on again), would cut
      // one band in pieces: a run of changes each under BLIP_MS that ends
      // where it began is left out.
      var j = i;
      while (j + 1 < changes.length && changes[j + 1][0] - changes[j][0] < BLIP_MS) j++;
      if (j > i && points.length && j < changes.length && points[points.length - 1][1] === changes[j][1] && i > 0) { i = j; continue; }
      if (!points.length || points[points.length - 1][1] !== changes[i][1]) points.push(changes[i]);
    }
    return { ok: true, since: since, until: until, numeric: false, points: points };
  }
  var bucketMs = (until - since) / HISTORY_POINTS;
  var bucket = -1, sum = 0, count = 0, gap = false;
  var flush = function () {
    if (bucket < 0) return;
    points.push([Math.round(since + bucket * bucketMs), count ? Math.round(sum / count * 100) / 100 : null]);
    if (count && gap) points.push([Math.round(since + (bucket + 1) * bucketMs) - 1, null]);
  };
  for (i = 0; i < changes.length; i++) {
    var b = Math.min(HISTORY_POINTS - 1, Math.max(0, Math.floor((changes[i][0] - since) / bucketMs)));
    if (b !== bucket) { flush(); bucket = b; sum = 0; count = 0; gap = false; }
    var v = Number(changes[i][1]);
    if (changes[i][1] === '' || !isFinite(v)) { gap = true; continue; }
    if (lastInBucket) { sum = v; count = 1; } else { sum += v; count++; }
    gap = false;
  }
  flush();
  return { ok: true, since: since, until: until, numeric: true, points: points };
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

/*
 * Opens the bar, for the dashboard and a launcher (home-kit.js). The app is
 * installed only where it is missing: a server start brings an installed one
 * up to date, and installing it again at every opening took 1.1 to 1.4 s and
 * threw away the page loaded ahead.
 */
function open(cb) {
  cb = cb || function () {};
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  function launch() {
    lunaFn('com.webos.applicationManager/launch', { id: APP, params: { glasshouse: 'habar', t: Date.now() } }, function (lr) {
      if (!lr || lr.returnValue === false) {
        return cb({ ok: false, error: (lr && (lr.errorText || lr.errorCode)) || msg('srv.habar.openFailed', 'Could not open the Home Assistant bar.') });
      }
      cb({ ok: true });
    });
  }
  appFn('status', function (st) {
    if (st && st.installed) return launch();
    appFn('install', function (r) {
      if (r && r.ok) return launch();
      cb({ ok: false, error: (r && r.error) || msg('srv.habar.installFailed', 'Could not install the Home Assistant bar app.') });
    });
  });
}

function start() {
  if (sub || !lunaFn || !wanted()) return;
  // One subscription shared with the other bars (lib/running.js).
  sub = runningApps.watch(runningChanged, Subscription);
  schedule(afterStartMs);
}

// The TV switched on, a key was set to open it, or, after ms, a screen saver ended.
function poke(ms) {
  if (!ms) runningApps.resetPreload(APP);
  if (!wanted()) return;
  if (!sub) return start();
  schedule(ms || afterSwitchOnMs);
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
  history: history,
  open: open,
  runningChanged: runningChanged,
  pageVersion: pageVersion,
  APP: APP
};
