'use strict';
/*
 * lib/mutedim.js - the picture darkened while the sound is muted, as for commercials
 *
 * When the TV or a controlled receiver reports mute, the panel brightness (OLED light, or the
 * backlight on an LCD) goes to DIMMED, and it goes back on unmuting. Off until
 * switched on (config.muteDim).
 *
 * LG keeps it for each input and picture mode, so what each one had
 * is saved, in mutedim.json, before it is lowered, and a change of either while
 * muted lowers the new one too. The file outlives a server that stops or a TV
 * that loses power while muted: whatever it still holds is put back at the next
 * start. An entry leaves it only once the TV reads back its own value.
 *
 * A level other than the lowered one was set by someone meanwhile: it is kept,
 * and the saved one dropped.
 *
 * Each write names the input and picture mode it is for, so one that arrives as
 * the input changes cannot land on the other. A TV that does not take a write
 * that names its picture gets it without, as LG's own menu does.
 *
 * Strict ES5: runs on node 0.12.
 */
var path = require('path');
var readJson = require('./util').readJson;
var writeJsonAtomic = require('./util').writeJsonAtomic;
var unlinkQuiet = require('./util').unlinkQuiet;

var FILE = 'mutedim.json';
var GET = 'com.webos.service.settings/getSystemSettings';
var SET = 'com.webos.service.settings/setSystemSettings';
var GROUPS = ['audio', 'picture'];

// Out of 100. The panel eases into a new brightness by itself, where contrast,
// which would go darker, jumps: in steps, a write each 90 ms on a B4, it still did.
var DIMMED = 1;
// An input or picture mode change arrives as several events: read once they are in.
var SETTLE_MS = 400;
// After a read or write the TV did not answer, as while it is starting.
var RETRY_MS = 10000;

/** @type {any} */
var config = null;
/** @type {any} */
var liveState = null;
/** @type {function(string, Object, function(any): void): void} */
var luna = function (uri, payload, cb) { cb(null); };
var file = '';
// Runs fn after ms and returns its cancel; a test runs it when it chooses.
var later = function (fn, ms) {
  var timer = setTimeout(fn, ms);
  return function () { clearTimeout(timer); };
};

/*
 * What to put back, one for each input and picture mode lowered:
 * { input, pictureMode, _3dStatus (webOS 4), level, dimmed }.
 */
/** @type {Array<any>} */
var saved = [];
// The pictures whose brightness someone set during this mute, by keyOf: left alone until the next.
/** @type {Object<string, boolean>} */
var leftAlone = {};
var running = false;
var runAgain = false;
var listening = false;
var watching = false;
var receiver = null;
var receiverMuted = false;
/** @type {Object<string, ?function(): void>} */
var timers = { settle: null, retry: null };

function enabled() {
  return !!config && config.muteDim === true;
}

function live(group) {
  return (liveState && liveState.state.snapshot()[group]) || {};
}

function shouldDim() {
  return enabled() && (receiverMuted || live('audio').muted === true) && live('power').systemOn !== false;
}

function clearTimer(name) {
  var cancel = timers[name];
  timers[name] = null;
  if (cancel) cancel();
}

function setTimer(name, fn, ms) {
  clearTimer(name);
  timers[name] = later(function () {
    timers[name] = null;
    fn();
  }, ms);
}

function keyOf(p) {
  return p.input + '|' + p.pictureMode;
}

function findSaved(key) {
  for (var i = 0; i < saved.length; i++) if (keyOf(saved[i]) === key) return saved[i];
  return null;
}

// False where the file could not be written: nothing is lowered that could not be put back.
function store() {
  try {
    if (saved.length) writeJsonAtomic(file, saved);
    else unlinkQuiet(file);
    return true;
  } catch (e) {
    console.error('mutedim: could not write ' + file + ': ' + e.message);
    return false;
  }
}

function forget(entry) {
  saved = saved.filter(function (s) { return s !== entry; });
  store();
}

function isEntry(s) {
  return !!s && typeof s.input === 'string' && typeof s.pictureMode === 'string' &&
    typeof s.level === 'number' && typeof s.dimmed === 'number';
}

function levelIn(r) {
  var n = r && r.settings ? Math.round(parseFloat(r.settings.backlight)) : NaN;
  return n >= 0 && n <= 100 ? n : null;
}

/*
 * The picture on screen: cb({ input, pictureMode, level }), or null where the
 * TV did not answer, or does not say which input and mode the level is for.
 */
function readShown(cb) {
  luna(GET, { category: 'picture', keys: ['backlight', 'pictureMode'] }, function (r) {
    var level = levelIn(r);
    var dimension = (r && r.dimension) || {};
    var mode = dimension.pictureMode || (r && r.settings && r.settings.pictureMode);
    if (level === null || !dimension.input || !mode) return cb(null);
    var shown = { input: dimension.input, pictureMode: mode, level: level };
    if (typeof dimension._3dStatus === 'string') shown._3dStatus = dimension._3dStatus;
    cb(shown);
  });
}

// Where LG keeps the brightness of a picture that may not be on screen.
function dimensionOf(entry) {
  var d = { input: entry.input, pictureMode: entry.pictureMode };
  if (typeof entry._3dStatus === 'string') d._3dStatus = entry._3dStatus;
  return d;
}

function readFor(entry, cb) {
  luna(GET, { category: 'picture', keys: ['backlight'], dimension: dimensionOf(entry) }, function (r) { cb(levelIn(r)); });
}

function writeLevel(level, dimension, cb) {
  var payload = { category: 'picture', settings: { backlight: String(level) } };
  if (dimension) payload.dimension = dimension;
  luna(SET, payload, function (r) { cb(!!(r && r.returnValue)); });
}

/*
 * level written for entry's picture, and read back: cb(taken). A TV that does
 * not take it with the picture named gets it without, if it is on screen.
 */
function writeFor(entry, level, cb) {
  writeLevel(level, dimensionOf(entry), function () {
    readFor(entry, function (now) {
      if (now === level) return cb(true);
      readShown(function (shown) {
        if (!shown || keyOf(shown) !== keyOf(entry)) return cb(false);
        writeLevel(level, null, cb);
      });
    });
  });
}

function dim(shown, done) {
  var key = keyOf(shown);
  var entry = findSaved(key);
  if (leftAlone[key] || shown.input === 'gallery') return done();
  if (entry) {
    if (shown.level === entry.dimmed) return done();
    leftAlone[key] = true;
    forget(entry);
    return done();
  }
  if (shown.level <= DIMMED) return done();
  entry = dimensionOf(shown);
  entry.level = shown.level;
  entry.dimmed = DIMMED;
  saved.push(entry);
  // Saved before it is lowered: a power cut between the two then costs nothing.
  if (!store()) {
    forget(entry);
    return done();
  }
  writeFor(entry, DIMMED, function (taken) {
    if (!taken) console.error('mutedim: the TV did not take a brightness of ' + DIMMED);
    done();
  });
}

/*
 * One picture put back. One of an input or mode not on screen, on a TV that
 * takes no write naming it, is kept until it is on screen again.
 * done(false) where the TV did not answer and it should be tried again.
 */
function putBack(entry, shown, done) {
  var onScreen = !!shown && keyOf(shown) === keyOf(entry);
  function restore(now) {
    if (now === null) return done(true);
    if (now !== entry.dimmed) { forget(entry); return done(true); }
    writeFor(entry, entry.level, function (taken) {
      if (taken) forget(entry);
      done(taken || !onScreen);
    });
  }
  if (onScreen) return restore(shown.level);
  readFor(entry, restore);
}

function putAllBack(shown, done) {
  var todo = saved.slice();
  var answered = true;
  (function next() {
    var entry = todo.shift();
    if (!entry) return done(answered);
    // Muted again meanwhile: the rest stay lowered.
    if (shouldDim()) return done(true);
    putBack(entry, shown, function (ok) {
      if (!ok) answered = false;
      next();
    });
  })();
}

// Brings the TV to what the mute asks for. One runs at a time; a call meanwhile runs it once more.
function run() {
  if (running) { runAgain = true; return; }
  if (!shouldDim() && !saved.length) return watch();
  running = true;
  clearTimer('retry');
  function done(answered) {
    running = false;
    watch();
    if (runAgain) {
      runAgain = false;
      return run();
    }
    if (!answered) setTimer('retry', run, RETRY_MS);
  }
  readShown(function (shown) {
    if (!shown) return done(false);
    if (shouldDim()) return dim(shown, function () { done(true); });
    putAllBack(shown, done);
  });
}

// Only poll while receiver mute keeps the picture dark. A lost reader clears it too.
function watchMute() {
  if (!receiverMuted || !shouldDim()) return clearTimer('mute');
  if (!timers.mute) setTimer('mute', function () {
    receiver.checkMute();
    watchMute();
  }, 2000);
}

// Follows mute and the picture while there is a use for them, as the MQTT
// bridge starts those subscriptions only with a broker.
function watch() {
  watchMute();
  var wanted = enabled() || saved.length > 0;
  if (!liveState || wanted === watching) return;
  watching = wanted;
  GROUPS.forEach(function (g) { liveState[wanted ? 'startGroup' : 'stopGroup'](g); });
}

function receiverChanged() {
  var muted = !!receiver && receiver.muted();
  if (muted === receiverMuted) return;
  receiverMuted = muted;
  if (live('audio').muted === true) return watchMute();
  apply();
}

function changed(ev) {
  if (ev.group === 'audio' && ev.key === 'muted' && !receiverMuted) {
    leftAlone = {};
    return run();
  }
  // Off while muted: put back before the TV sleeps, or once it is on again.
  if (ev.group === 'power' && ev.key === 'systemOn') return run();
  if (ev.group !== 'picture' && !(ev.group === 'application' && ev.key === 'app_id')) return;
  if (shouldDim() || saved.length) setTimer('settle', run, SETTLE_MS);
}

function start() {
  if (!listening && liveState) {
    listening = true;
    liveState.state.onChange(changed);
  }
  watch();
  run();
}

// After the setting changes.
function apply() {
  leftAlone = {};
  watch();
  run();
}

/**
 * @param {Object} opts
 * @param {any} opts.config the server's config
 * @param {{muted: function(): boolean, checkMute: function(): void}} [opts.receiver]
 * @param {any} opts.liveState state.init()'s result
 * @param {function(string, Object, function(any): void): void} opts.luna
 * @param {string} opts.stateDir
 * @param {function(function(): void, number): function(): void} [opts.later] for tests
 */
function init(opts) {
  Object.keys(timers).forEach(clearTimer);
  receiver = opts.receiver || null;
  receiverMuted = !!receiver && receiver.muted();
  config = opts.config;
  liveState = opts.liveState;
  luna = opts.luna;
  if (opts.later) later = opts.later;
  file = path.join(opts.stateDir, FILE);
  var stored = readJson(file, []);
  saved = Array.isArray(stored) ? stored.filter(isEntry) : [];
  leftAlone = {};
  running = runAgain = listening = watching = false;
}

module.exports = {
  FILE: FILE,
  enabled: enabled,
  init: init,
  start: start,
  receiverChanged: receiverChanged,
  apply: apply
};
