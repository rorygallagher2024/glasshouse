/*
 * Power off when the remote isn't used: puts the TV in standby once no button
 * has been pressed on its remote for the owner's number of minutes, for a TV
 * left playing after someone fell asleep or went out. Off until set
 * (config.idlePowerOff.minutes).
 * Strict ES5 for Node 0.12.2 on webOS 4.
 *
 * Use is a key press or a turn of the wheel on the TV's own remote
 * (lib/remotebuttons, which reads the remote's input devices), or a command
 * from the dashboard or Home Assistant. Moving the Magic Remote's pointer does
 * not count, as a remote lying on a bed moves it. The volume and mute buttons
 * count unless volumeCounts is false, for someone who changes the volume of
 * music now and then but should still find the TV off in the morning. A game
 * console's controller presses nothing on the TV, so while the picture is in
 * Game mode the wait starts over, unless skipGame is false.
 *
 * A minute before, the TV shows a toast; any use in that minute keeps it on.
 * Without the remote's input devices the TV could not tell use from none, so
 * the setting is refused there (supported false).
 */
var power = require('./power');
var msg = require('./say').msg;

var CHECK_MS = 30000;
var WARN_MS = 60000;
var MAX_MINUTES = 1440;
// The choices the dashboard offers; config.json takes any number from 1 to 1440.
var CHOICES = [30, 60, 90, 120, 180, 240];
// Linux KEY_MUTE, KEY_VOLUMEDOWN and KEY_VOLUMEUP, as the TV's remotes send them.
var VOLUME_CODES = [113, 114, 115];
var DEFAULTS = { minutes: 0, volumeCounts: true, skipGame: true };

var config = null;
var liveState = null;
/** @type {function(string, any, function(any): void): void} */
var control = function (a, v, cb) { cb({ ok: false }); };
/** @type {function(string): string} The toast's text in the TV's language. */
var translate = function (s) { return s; };
/** @type {function(): boolean} Whether the remote's input devices can be read. */
var supported = function () { return false; };
/** @type {function(boolean): void} Keeps the remote reader running, or lets it go. */
var watchKeys = function () {};
var now = function () { return Date.now(); };
// Runs fn after ms and returns its cancel; a test runs it when it chooses.
var later = function (fn, ms) {
  var timer = setTimeout(fn, ms);
  return function () { clearTimeout(timer); };
};
var every = function (fn, ms) {
  var timer = setInterval(fn, ms);
  return function () { clearInterval(timer); };
};

var lastUse = 0;
var stopChecks = null;
var listening = false;
var watching = false;
// The minute after the toast: { since, cancel }.
var warning = null;

function isMinutes(v) { return typeof v === 'number' && v % 1 === 0 && v >= 0 && v <= MAX_MINUTES; }

// Each setting's check, shared with backup-parts.js.
var VALID = {
  minutes: isMinutes,
  volumeCounts: function (v) { return typeof v === 'boolean'; },
  skipGame: function (v) { return typeof v === 'boolean'; }
};

function settings() {
  var c = (config && config.idlePowerOff) || {};
  var out = {};
  for (var k in DEFAULTS) out[k] = c[k] !== undefined && VALID[k](c[k]) ? c[k] : DEFAULTS[k];
  return out;
}

// The minutes in force: 0 when off, or where power or the remote cannot be used.
function minutes() {
  if (!config || !config.allowPower || !supported()) return 0;
  return settings().minutes;
}

/**
 * A change from the dashboard: the settings as they will be, or an error.
 * @param {any} patch
 * @returns {{value?: Object, error?: string}}
 */
function validate(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { error: 'expected an object' };
  var next = settings();
  for (var k in patch) {
    if (!Object.prototype.hasOwnProperty.call(VALID, k)) return { error: 'unknown setting: ' + k };
    if (!VALID[k](patch[k])) {
      return { error: k === 'minutes'
        ? msg('srv.idleOff.bad', 'Power off when the remote isn\u2019t used takes a number of minutes from 1 to {max}, or 0 for off', { max: MAX_MINUTES })
        : 'not a valid value for ' + k };
    }
    next[k] = patch[k];
  }
  if (next.minutes && !supported()) return { error: msg('srv.idleOff.unsupported', 'This TV\u2019s remote cannot be read, so Glasshouse cannot tell when it is in use') };
  if (next.minutes && !(config && config.allowPower)) return { error: msg('srv.idleOff.noPower', 'Power actions are switched off in config.json (allowPower)') };
  return { value: next };
}

function snapshot() { return (liveState && liveState.state.snapshot()) || {}; }

// On, with its screen on or off: not in standby or switching.
function tvOn() {
  var p = snapshot().power || {};
  if (!p.state) return false;
  var m = power.mapState(p.state);
  return !!m.systemOn;
}

function inGame() {
  var pic = snapshot().picture || {};
  return pic.pictureMode === 'game';
}

function cancelWarning() {
  if (warning) warning.cancel();
  warning = null;
}

/**
 * Someone used the TV: the wait starts again, and a warning under way is
 * called off.
 */
function used() {
  lastUse = now();
  cancelWarning();
}

/**
 * A key on the TV's remote went down (Linux key code).
 * @param {number} code
 */
function keyPressed(code) {
  if (!minutes()) return;
  if (VOLUME_CODES.indexOf(code) !== -1 && !settings().volumeCounts) return;
  used();
}

function toast(text) {
  control('toast', translate(text), function (r) {
    if (!r || !r.ok) console.error('idle-poweroff: toast failed: ' + ((r && r.error) || 'no answer'));
  });
}

function check() {
  var n = minutes();
  if (!n || !tvOn()) { lastUse = now(); return cancelWarning(); }
  if (settings().skipGame && inGame()) return used();
  if (warning || now() - lastUse < n * 60000 - WARN_MS) return;
  var mine = { since: now(), cancel: null };
  warning = mine;
  toast(msg('srv.idleOff.warn', 'The remote hasn\u2019t been used for {n} minutes. The TV switches off in a minute; press any button to keep it on.', { n: n }));
  mine.cancel = later(function () {
    if (warning !== mine) return;
    warning = null;
    if (minutes() !== n || !tvOn() || (settings().skipGame && inGame())) return;
    console.log('idle-poweroff: remote not used for ' + n + ' min, switching the TV off');
    control('powerOff', null, function (r) {
      if (!r || !r.ok) console.error('idle-poweroff: powerOff failed: ' + ((r && r.error) || 'no answer'));
    });
  }, WARN_MS);
}

// Keeps the remote reader and the checks running only while the setting is on.
function apply() {
  var on = !!minutes();
  if (on !== watching) {
    watching = on;
    watchKeys(on);
  }
  if (on && !stopChecks) stopChecks = every(check, CHECK_MS);
  if (!on && stopChecks) { stopChecks(); stopChecks = null; }
  // A change counts as use: the wait starts from now.
  used();
}

function start() {
  if (!listening && liveState) {
    listening = true;
    liveState.state.onChange(function (ev) {
      // Switched on: the wait starts from then. Switched off: nothing to warn of.
      if (ev.group !== 'power' || ev.key !== 'systemOn') return;
      if (ev.value) used();
      else cancelWarning();
    });
  }
  apply();
}

function stop() {
  cancelWarning();
  if (stopChecks) { stopChecks(); stopChecks = null; }
  if (watching) { watching = false; watchKeys(false); }
}

function status() {
  var s = settings();
  var n = minutes();
  return {
    minutes: s.minutes,
    volumeCounts: s.volumeCounts,
    skipGame: s.skipGame,
    active: !!n,
    allowPower: !!(config && config.allowPower),
    supported: supported(),
    choices: CHOICES.slice(),
    max: MAX_MINUTES,
    lastUse: n ? lastUse : null,
    warningSince: warning ? warning.since : null
  };
}

/**
 * @param {Object} opts
 * @param {any} opts.config the server's config
 * @param {any} [opts.liveState] state.init()'s result
 * @param {function(string, any, function(any): void): void} opts.control controls.doControl
 * @param {function(string): string} [opts.translate] the text in the TV's language
 * @param {function(): boolean} [opts.supported] remotebuttons.isSupported
 * @param {function(boolean): void} [opts.watchKeys] keeps the remote reader running
 * @param {function(): number} [opts.now] for tests
 * @param {function(function(): void, number): function(): void} [opts.later] for tests
 * @param {function(function(): void, number): function(): void} [opts.every] for tests
 */
function init(opts) {
  stop();
  listening = false;
  config = opts.config;
  liveState = opts.liveState || null;
  control = opts.control;
  if (opts.translate) translate = opts.translate;
  supported = opts.supported || function () { return false; };
  watchKeys = opts.watchKeys || function () {};
  if (opts.now) now = opts.now;
  if (opts.later) later = opts.later;
  if (opts.every) every = opts.every;
  lastUse = now();
}

module.exports = {
  MAX_MINUTES: MAX_MINUTES,
  CHOICES: CHOICES,
  VOLUME_CODES: VOLUME_CODES,
  VALID: VALID,
  init: init,
  start: start,
  stop: stop,
  apply: apply,
  validate: validate,
  used: used,
  keyPressed: keyPressed,
  check: check,
  status: status
};
