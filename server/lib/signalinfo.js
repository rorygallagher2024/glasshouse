'use strict';
/*
 * lib/signalinfo.js - the signal info overlay: what the picture's signal is,
 * shown over it as a strip, and as a fuller panel on a second press
 *
 * An overlay web app (assets/signalinfo-app/) opened by a remote key, as the
 * input bar is, and by this module: in Auto mode when the signal or the
 * format changes, in Always mode kept up. It reads what the server already
 * knows (the stats, and Glasshouse Home's picture details) from
 * /api/signalinfo, so there is one source for the dashboards and the overlay.
 *
 * Offered where the input bar is: webOS 4 to 10 (lib/inputbar).
 *
 * Settings are kept in signalinfo.json beside the other state files:
 *   enabled     the owner's switch for the automatic showing (a remote key
 *               opens the overlay whether it is on or not)
 *   mode        'auto' (about 7 s on a change), 'always' or 'off'
 *   corner      'tl', 'tr', 'bl' or 'br'
 *   background  'black' or 'glass' (half see-through)
 *   markers     the marker layer is on: it stays up whatever the mode, with
 *               no strip, and draws what the switches below ask for
 *   grid, cross, safeAction, safeTitle   which markers are drawn
 *   pitch       the grid's spacing in pixels of the 1920x1080 window
 *   colour, thickness   the lines' colour and width in pixels
 *   aspect      'off', '2.39', '1.85' or '4:3': a frame of that shape
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var luna = require('./luna');
var util = require('./util');
var say = require('./say');
var msg = say.msg;

var APP = 'com.tvweb.signalinfo';
var APP_DIR = '/media/developer/apps/usr/palm/applications/' + APP;
var MODES = ['auto', 'always', 'off'];
var CORNERS = ['tl', 'tr', 'bl', 'br'];
var BACKGROUNDS = ['black', 'glass'];
var PITCHES = [60, 120, 240];
var COLOURS = ['white', 'red', 'green', 'yellow', 'cyan', 'magenta'];
var THICKNESSES = [1, 2, 4];
var ASPECTS = ['off', '2.39', '1.85', '4:3'];
var MARKER_FLAGS = ['markers', 'grid', 'cross', 'safeAction', 'safeTitle'];
var DEFAULTS = {
  enabled: false, mode: 'auto', corner: 'tr', background: 'black',
  markers: false, grid: true, cross: false, safeAction: false, safeTitle: false,
  pitch: 120, colour: 'white', thickness: 2, aspect: 'off'
};
// A change is waited on this long, as the receiver reports a format in steps.
var SETTLE_MS = 1500;
var MAX_FAILURES = 5;

var lunaFn = null;
var stateDir = '/var/lib/tvweb';
var statsFn = function (cb) { cb(null); };
var pictureFn = function (kind, port, cb) { cb(null); };
var appFn = function (action, cb) { cb({ ok: false }); };
var allowedFn = function () { return false; };
var keyedFn = function () { return false; };
var onFn = function () { return true; };
var existsFn = function (p) { return fs.existsSync(p); };
var localeFn = function () { return null; };
var scopesFn = function (kind, signal, cb) { cb({ ok: false, reason: 'unsupported' }); };
var settleMs = SETTLE_MS;
var restartMs = null;
var Subscription = luna.Subscription;
var sub = null, runSub = null, running = null, settleTimer = null, restartTimer = null;
var lastSignature = null, failures = 0;

function stateFile() { return path.join(stateDir, 'signalinfo.json'); }

function pick(list, value, fallback) {
  return list.indexOf(value) !== -1 ? value : fallback;
}

function settings() {
  var j = util.readJson(stateFile(), null) || {};
  return {
    enabled: j.enabled === true,
    mode: pick(MODES, j.mode, DEFAULTS.mode),
    corner: pick(CORNERS, j.corner, DEFAULTS.corner),
    background: pick(BACKGROUNDS, j.background, DEFAULTS.background),
    markers: j.markers === true,
    grid: j.grid === undefined ? DEFAULTS.grid : j.grid === true,
    cross: j.cross === true,
    safeAction: j.safeAction === true,
    safeTitle: j.safeTitle === true,
    pitch: pick(PITCHES, j.pitch, DEFAULTS.pitch),
    colour: pick(COLOURS, j.colour, DEFAULTS.colour),
    thickness: pick(THICKNESSES, j.thickness, DEFAULTS.thickness),
    aspect: pick(ASPECTS, j.aspect, DEFAULTS.aspect)
  };
}

function save(next) {
  util.writeJsonAtomic(stateFile(), next);
}

function installed() {
  return existsFn(APP_DIR);
}

function allowed() {
  return allowedFn();
}

function num(v) {
  return typeof v === 'number' && isFinite(v) ? v : null;
}

// The input's name: HDMI inputs by the name the TV gives them, else the app.
function inputName(stats) {
  var id = String(stats.app_id || '');
  var hdmi = id.match(/^com\.webos\.app\.(hdmi\d)$/);
  if (hdmi && stats.inputs && stats.inputs[hdmi[1]]) return stats.inputs[hdmi[1]];
  return stats.app_name || stats.display_title || null;
}

function hdmiPort(stats) {
  var m = String(stats.app_id || '').match(/^com\.webos\.app\.hdmi(\d)$/);
  return m ? parseInt(m[1], 10) : null;
}

/*
 * What the overlay shows, from the stats and the input's picture details
 * (lib/home-picture), either of which may be missing. Fields with no value
 * are null, and the overlay leaves them out. Luminances are in cd/m²; a
 * MaxCLL or MaxFALL of 0 means the source gave none, and is dropped.
 */
function build(stats, pic) {
  stats = stats || {};
  var timing = stats.signal_timing || {};
  var fmt = stats.signal_format || {};
  var diag = stats.hdmi_diag || {};
  var link = stats.source_frame_rate || {};
  var sig = pic && pic.signal ? pic.signal : {};
  var width = num(timing.width) || num(sig.width);
  var height = num(timing.height) || num(sig.height);
  var hz = num(link.hz) || num(sig.hz) || num(timing.refresh_hz);
  var engine = stats.picture_engine || {};
  function positive(v) { return num(v) > 0 ? v : null; }
  return {
    input: inputName(stats),
    width: width,
    height: height,
    hz: hz ? Math.round(hz * 100) / 100 : null,
    hdr: fmt.type_display || (engine.hdr_mode ? String(engine.hdr_mode).toUpperCase() : null),
    colorimetry: fmt.colorimetry || engine.colorimetry || stats.colorimetry || null,
    chroma: diag.chroma || null,
    bits: num(sig.bits),
    masteringMax: num(fmt.max_luminance),
    masteringMin: num(fmt.min_luminance),
    maxCll: positive(fmt.max_cll),
    maxFall: positive(fmt.max_fall),
    link: diag.phy_mode || null,
    hdcp: diag.hdcp || null,
    allm: typeof diag.allm === 'boolean' ? diag.allm : (typeof sig.allm === 'boolean' ? sig.allm : null),
    vrr: typeof diag.vrr === 'boolean' ? diag.vrr : (link.vrr_type ? link.vrr_type !== 'off' : null),
    vrrMin: num(diag.vrr_min),
    vrrMax: num(diag.vrr_max),
    mode: pic && pic.mode ? pic.mode.display : null,
    light: pic ? num(pic.light) : null,
    lightName: pic && pic.oled === false ? 'backlight' : 'oled'
  };
}

// What changes the strip's text: a change in any shows it again in Auto.
function signatureOf(data) {
  return [data.input, data.width, data.height, data.hz, data.hdr, data.colorimetry, data.chroma, data.bits].join('|');
}

/*
 * The overlay's data: cb({ ok, settings, on, screenSaver, signal }). The
 * picture details are asked for on an HDMI input only.
 */
function read(cb) {
  statsFn(function (stats) {
    if (!stats) return cb({ ok: false, error: msg('srv.signalInfo.noStats', 'The TV\'s state could not be read.') });
    var port = hdmiPort(stats);
    function done(pic) {
      var power = stats.powerState || {};
      cb({
        ok: true,
        settings: settings(),
        on: power.systemOn !== false && power.screenOn !== false,
        screenSaver: stats.screenSaver === true,
        signal: build(stats, pic)
      });
    }
    if (!port) return done(null);
    pictureFn('input', port, function (pic) { done(pic && pic.ok !== false ? pic : null); });
  });
}

/*
 * The words the scope views show, in the TV's menu language: the overlay is a
 * file on the TV that loads no translation, so they come with each scope.
 */
function scopeText() {
  var locale = localeFn();
  return {
    title: say.textForLocale('signalInfo.scope.title', '{scope} – of the displayed picture', locale),
    waveform: say.textForLocale('signalInfo.scope.waveform', 'Luma waveform', locale),
    parade: say.textForLocale('signalInfo.scope.parade', 'RGB parade', locale),
    vector: say.textForLocale('signalInfo.scope.vector', 'Vectorscope', locale),
    cie: say.textForLocale('signalInfo.scope.cie', 'CIE xy', locale),
    cieuv: say.textForLocale('signalInfo.scope.cieuv', 'CIE u′v′', locale),
    overlay: say.textForLocale('signalInfo.scope.overlay', 'RGB waveform', locale),
    histogram: say.textForLocale('signalInfo.scope.histogram', 'Luma histogram', locale),
    histogramRgb: say.textForLocale('signalInfo.scope.histogramRgb', 'RGB histogram', locale),
    histogramStack: say.textForLocale('signalInfo.scope.histogramStack', 'RGB histogram, stacked', locale),
    multi: say.textForLocale('signalInfo.scope.multi', 'Scopes, {n} at once', locale),
    readout: say.textForLocale('signalInfo.scope.readout', 'Peak {peak} ({peakPct} %), average {avg} ({avgPct} %), of 255', locale),
    noteLayout: say.textForLocale('signalInfo.scope.noteLayout', 'Blue shows 2 or 4 scopes at once.', locale),
    noteMulti: say.textForLocale('signalInfo.scope.noteMulti', 'OK returns to one scope. Blue changes the layout.', locale),
    'false': say.textForLocale('signalInfo.scope.false', 'False colour', locale),
    zebra: say.textForLocale('signalInfo.scope.zebra', 'Gamut zebra', locale),
    capturing: say.textForLocale('signalInfo.scope.capturing', 'Capturing…', locale),
    black: say.textForLocale('signalInfo.scope.black', 'The picture is black, or protected video, which captures black.', locale),
    game: say.textForLocale('signalInfo.scope.game', 'Scopes are off in game mode.', locale),
    piccap: say.textForLocale('signalInfo.scope.piccap', 'PicCap is capturing the screen, so the scopes wait.', locale),
    huesync: say.textForLocale('signalInfo.scope.huesync', 'Hue Sync is capturing the screen, so the scopes wait.', locale),
    unsupported: say.textForLocale('signalInfo.scope.unsupported', 'This TV gives no screen capture.', locale),
    failed: say.textForLocale('signalInfo.scope.failed', 'The capture failed. Trying again.', locale),
    protectedVideo: say.textForLocale('signalInfo.scope.protected', 'Scopes are off where the picture may be protected video.', locale),
    unverified: say.textForLocale('signalInfo.scope.unverified', 'The TV could not confirm that nothing else is capturing, so the scopes wait.', locale),
    noteBase: say.textForLocale('signalInfo.scope.noteBase', 'Of the displayed picture, after the TV’s picture processing.', locale),
    noteHdr: say.textForLocale('signalInfo.scope.noteHdr', 'HDR readings are approximate (on a C1, HDR10 highlights clip). Read the shape, not exact levels or colours.', locale),
    notePrimaries: say.textForLocale('signalInfo.scope.notePrimaries', 'Primaries: {primaries}.', locale),
    noteNext: say.textForLocale('signalInfo.scope.noteNext', 'OK shows the next scope.', locale),
    zebraOutside: say.textForLocale('signalInfo.scope.zebraOutside', '{n} of {total} points are outside BT.709 (cyan) or P3 (magenta). A still frame.', locale),
    zebraNone: say.textForLocale('signalInfo.scope.zebraNone', 'Nothing is outside BT.709. A still frame.', locale),
    falseBands: say.textForLocale('signalInfo.scope.falseBands', 'A still frame. Bands in per cent of the luma range: {edges}.', locale)
  };
}

/*
 * A scope of the displayed picture (lib/scopes) for the overlay's scope views:
 * cb({ ok, kind, data, signal }) or { ok: false, reason }. The signal's HDR
 * type and colorimetry are read first, as they pick the transfer and primaries.
 */
function scope(kind, cb) {
  read(function (r) {
    if (!r.ok) return cb({ ok: false, reason: 'failed', text: scopeText() });
    // A saver or a dark screen is no picture to measure, and the page closes there.
    if (r.screenSaver || !r.on) return cb({ ok: false, reason: 'off' });
    scopesFn(kind, { hdr: r.signal.hdr, colorimetry: r.signal.colorimetry }, function (out) {
      out.signal = { hdr: r.signal.hdr, colorimetry: r.signal.colorimetry };
      out.text = scopeText();
      cb(out);
    });
  });
}

// The marker layer switched the other way, as a remote key asks. cb({ ok, settings }).
function toggleMarkers(cb) {
  configure({ markers: !settings().markers }, cb);
}

function launch(params, cb) {
  if (!lunaFn) return (cb || function () {})(false);
  lunaFn('com.webos.applicationManager/launch', { id: APP, params: params || {} }, function (r) {
    if (cb) cb(!!(r && r.returnValue));
  });
}

/*
 * Opens the overlay as the dashboard's button does: the app goes on first
 * where it is not, and a press while it is up moves it on (webOSRelaunch).
 */
function open(cb) {
  if (!allowed()) return cb({ ok: false, error: msg('srv.signalInfo.notOffered', 'Signal info is not offered on this TV.') });
  function go() {
    launch({ press: true }, function (ok) {
      cb(ok ? { ok: true } : { ok: false, error: msg('srv.signalInfo.launch', 'The TV would not open the signal info.') });
    });
  }
  if (installed()) return go();
  appFn('install', function (r) {
    if (!r || !r.ok) return cb({ ok: false, error: msg('srv.signalInfo.install', 'Signal info could not be put on the TV. Try again in a moment.') });
    go();
  });
}

// Whether the automatic showing is on, with the TV on and no screen saver (the page hides itself then too).
function wantsAuto() {
  var s = settings();
  return s.enabled && s.mode === 'auto' && allowed() && onFn();
}

function wantsAlways() {
  var s = settings();
  return s.enabled && s.mode === 'always' && allowed() && onFn();
}

// The marker layer is kept up like Always mode, with no strip.
function wantsMarkers() {
  return settings().markers && allowed() && onFn();
}

function wantsKeptUp() {
  return wantsAlways() || wantsMarkers();
}

function changed() {
  settleTimer = null;
  if (!wantsAuto()) return;
  read(function (r) {
    if (!r.ok || r.screenSaver || !r.on) return;
    var signature = signatureOf(r.signal);
    // The first reading is the baseline; the overlay shows on a change from it.
    var first = lastSignature === null;
    var same = signature === lastSignature;
    lastSignature = signature;
    if (first || same || !r.signal.width) return;
    launch({ auto: true });
  });
}

function signalMessage() {
  reconcile();
  if (settleTimer) clearTimeout(settleTimer);
  if (!wantsAuto()) { lastSignature = null; return; }
  settleTimer = setTimeout(changed, settleMs);
  if (settleTimer.unref) settleTimer.unref();
}

function runningChanged(r) {
  if (!r || !Array.isArray(r.running)) return;
  var now = r.running.some(function (a) { return a && a.id === APP; });
  var was = running;
  running = now;
  if (!now && was !== false) keepUp(3000);
  else reconcile();
}

// Always mode, when a saver ends or the picture returns: nothing else says the overlay is wanted again.
function reconcile() {
  if (running === false && !restartTimer && wantsKeptUp()) keepUp(3000);
}

// Always mode: the overlay is opened again if it is gone.
function keepUp(ms) {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(function () {
    restartTimer = null;
    if (!wantsKeptUp() || running !== false || failures >= MAX_FAILURES) return;
    // Not over a screen saver or a dark screen: the page closes itself there.
    read(function (r) {
      if (!r.ok) return retryLaunch();
      if (r.screenSaver || !r.on) return;
      launch({ always: wantsAlways(), markers: wantsMarkers() }, function (ok) {
        if (ok) failures = 0;
        else retryLaunch();
      });
    });
  }, restartMs === null ? ms : restartMs);
  if (restartTimer.unref) restartTimer.unref();
}

// A launch that failed is tried again, further apart each time, up to MAX_FAILURES.
function retryLaunch() {
  failures++;
  if (failures < MAX_FAILURES) keepUp(Math.min(60000, 5000 * Math.pow(2, failures - 1)));
}

function start() {
  if (sub || !lunaFn) return;
  sub = new Subscription('com.webos.service.videooutput/getStatus', { subscribe: true }, null, {});
  sub.handlers.message = signalMessage;
  sub.start();
  runSub = new Subscription('com.webos.applicationManager/running', { subscribe: true }, null, {});
  runSub.handlers.message = runningChanged;
  runSub.start();
  keepUp(8000);
}

// The TV switched on, or the settings changed.
function poke(keepBaseline) {
  failures = 0;
  if (!keepBaseline) {
    lastSignature = null;
    // The current signal is the baseline, so the first change after it shows.
    if (wantsAuto()) read(function (r) { if (r.ok && lastSignature === null) lastSignature = signatureOf(r.signal); });
  }
  keepUp(5000);
}

/*
 * Applies a settings change: the app goes on where the automatic showing is
 * turned on, and off where it is turned off and no remote key opens it.
 * cb({ ok, settings }).
 */
function configure(patch, cb) {
  patch = patch || {};
  if (!allowed()) return cb({ ok: false, error: msg('srv.signalInfo.notOffered', 'Signal info is not offered on this TV.') });
  var before = settings();
  var next = settings();
  if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
  if (patch.mode !== undefined) {
    if (MODES.indexOf(patch.mode) === -1) return cb({ ok: false, error: msg('srv.signalInfo.badMode', 'Mode must be auto, always or off.') });
    next.mode = patch.mode;
  }
  if (patch.corner !== undefined) {
    if (CORNERS.indexOf(patch.corner) === -1) return cb({ ok: false, error: msg('srv.signalInfo.badCorner', 'Corner must be tl, tr, bl or br.') });
    next.corner = patch.corner;
  }
  if (patch.background !== undefined) {
    if (BACKGROUNDS.indexOf(patch.background) === -1) return cb({ ok: false, error: msg('srv.signalInfo.badBackground', 'Background must be black or glass.') });
    next.background = patch.background;
  }
  /** @type {{ key: string, allowed: any[] }[]} */
  var picks = [
    { key: 'pitch', allowed: PITCHES },
    { key: 'colour', allowed: COLOURS },
    { key: 'thickness', allowed: THICKNESSES },
    { key: 'aspect', allowed: ASPECTS }
  ];
  for (var i = 0; i < picks.length; i++) {
    var choice = picks[i];
    if (patch[choice.key] === undefined) continue;
    if (choice.allowed.indexOf(patch[choice.key]) === -1) return cb({ ok: false, error: msg('srv.signalInfo.badMarker', 'The marker setting {key} is not one of {values}.', { key: choice.key, values: choice.allowed.join(', ') }) });
    next[choice.key] = patch[choice.key];
  }
  MARKER_FLAGS.forEach(function (flag) {
    if (typeof patch[flag] === 'boolean') next[flag] = patch[flag];
  });
  // The app is wanted while either the strip or the markers are.
  var wanted = next.enabled || next.markers;
  function finish() {
    try { save(next); } catch (e) {
      return cb({ ok: false, error: msg('srv.signalInfo.save', 'Could not save the change: {error}', { error: e.message }) });
    }
    // A position or background change leaves the baseline of what the signal was.
    poke(before.enabled === next.enabled && before.mode === next.mode);
    cb({ ok: true, settings: next });
  }
  if (wanted && !installed()) {
    return appFn('install', function (r) {
      if (!r || !r.ok) return cb({ ok: false, error: msg('srv.signalInfo.install', 'Signal info could not be put on the TV. Try again in a moment.') });
      finish();
    });
  }
  if (!wanted && installed() && !keyedFn()) {
    // Best effort: an app left behind has no tile and nothing opens it.
    appFn('remove', function () {});
  }
  finish();
}

/*
 * opts: luna, stateDir, stats(cb), picture(kind, port, cb), app(action, cb),
 * scopes(kind, signal, cb) (lib/scopes), locale() the TV's menu language, allowed(), keyed() whether a remote key opens the overlay, on() whether the
 * TV is on, exists(path), settleMs, restartMs (every wait to open the overlay again), Subscription.
 */
function init(opts) {
  opts = opts || {};
  clearTimeout(settleTimer);
  clearTimeout(restartTimer);
  sub = runSub = null;
  running = null;
  lastSignature = null;
  failures = 0;
  lunaFn = opts.luna || null;
  if (opts.stateDir) stateDir = opts.stateDir;
  if (typeof opts.stats === 'function') statsFn = opts.stats;
  if (typeof opts.picture === 'function') pictureFn = opts.picture;
  if (typeof opts.app === 'function') appFn = opts.app;
  if (typeof opts.allowed === 'function') allowedFn = opts.allowed;
  if (typeof opts.keyed === 'function') keyedFn = opts.keyed;
  if (typeof opts.on === 'function') onFn = opts.on;
  if (typeof opts.exists === 'function') existsFn = opts.exists;
  if (typeof opts.scopes === 'function') scopesFn = opts.scopes;
  if (typeof opts.locale === 'function') localeFn = opts.locale;
  if (typeof opts.settleMs === 'number') settleMs = opts.settleMs;
  restartMs = typeof opts.restartMs === 'number' ? opts.restartMs : null;
  if (opts.Subscription) Subscription = opts.Subscription;
}

module.exports = {
  init: init,
  start: start,
  poke: poke,
  reconcile: reconcile,
  read: read,
  scope: scope,
  open: open,
  configure: configure,
  toggleMarkers: toggleMarkers,
  settings: settings,
  allowed: allowed,
  installed: installed,
  build: build,
  signatureOf: signatureOf,
  // What the subscriptions hand over, for the tests.
  signalMessage: signalMessage,
  runningChanged: runningChanged,
  APP: APP
};
