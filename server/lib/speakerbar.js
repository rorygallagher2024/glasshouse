/*
 * lib/speakerbar.js - an ARC receiver's volume drawn as the TV's volume bar
 *
 * While the setting is on (the Audio tab, kept by lib/remotekeys.js), the
 * receiver's levels come from a configured Home Assistant media player, a
 * paired Sonos while it answers, LG's CEC log or the Linux monitor, in that
 * order. The levels are handed
 * to the remote key filter's bar (lib/levelbar.js), only while the TV's sound
 * goes out over ARC or eARC: optical, Bluetooth and the like are exterior to
 * LG's volume bar too, but no CEC report is theirs. The sound output is
 * followed by a subscription to the settings service, and leaving ARC, or
 * switching the setting off, clears the level kept in configd, so the filter
 * gives LG's volume bar back. A muted report from the log draws nothing: LG
 * shows its mute icon. A muted Sonos or Home Assistant source is drawn, as LG
 * shows none for either. The
 * TV's Mute key is told on its own (opts.muteKey), for webOS 11's overlay, which
 * has LG's icon hidden with its bar.
 *
 * Strict ES5: runs on node 0.12.
 */

var names = require('./names');
var powered = false;

// The settings service's soundOutput values that are ARC; eARC is reported as external_arc.
var ARC_OUTPUTS = ['external_arc', 'external_arc_sound_mode_sync'];
// What a Sonos moves by for one of the TV's keys over CEC (a Beam Gen 2).
var SONOS_CEC_STEP = 2;

var cecVolumeLib = null;  // lib/cecvolume.js
var sonosVolumeLib = null; // lib/sonosvolume.js
var haVolumeLib = null;   // lib/havolume.js
/** @type {typeof import('./cecdevice')} */
var device = null;
var source = null;        // the one of them the levels come from while running
var SubscriptionCtor = null; // luna.Subscription
/** @type {function(number, boolean=, boolean=, boolean=, boolean=): void} */
var setLevelFn = function () {};
var enabledFn = function () { return false; };
/** @type {function(boolean): void} */
var followingFn = function () {};
/** @type {function(number, boolean=, boolean=): void} */
var mutedFn = function () {};
/** @type {function(number, boolean): void} */
var muteKeyFn = function () {};
/** @type {function(): void} */
var lostFn = function () {};
/** @type {function(): (number|undefined)} */
var learnedWaitFn = function () { return undefined; };
var sub = null;
var arc = false;
var running = false;
var checking = false;      // a Sonos is being asked whether it answers again
var lastMuted = false;
var lastLevel = -1;        // the receiver's level last handed on over ARC, -1 none

function isArc(output) {
  return ARC_OUTPUTS.indexOf(output) !== -1;
}

function clearLevel() {
  lastLevel = -1;
  setLevelFn(-1);
}

function sonosReady() {
  return !!sonosVolumeLib && !!sonosVolumeLib.target() && !sonosVolumeLib.isQuiet();
}

// A Sonos while it answers, as only it can be stepped by one. One that does not is waited for where there is no log.
function pickSource() {
  if (haVolumeLib && haVolumeLib.target()) return haVolumeLib;
  if (sonosReady()) return sonosVolumeLib;
  if (cecVolumeLib && cecVolumeLib.hasLog && cecVolumeLib.hasLog()) return cecVolumeLib;
  if (sonosVolumeLib && sonosVolumeLib.target()) return sonosVolumeLib;
  // With neither source available, the log reader waits for the file.
  return device && device.available() ? device : cecVolumeLib;
}

/*
 * Back to a Sonos that was given up on. Asked at a report from the log, so only
 * as the volume is used, and before the switch: one still gone would take the
 * next key and do nothing with it.
 */
function tryReturnToSonos() {
  if (checking || source !== cecVolumeLib || !sonosReady()) return;
  checking = true;
  sonosVolumeLib.check(function (ok) {
    checking = false;
    if (!ok || !running || !arc || source !== cecVolumeLib) return;
    stopSource();
    startSource();
  });
}

// Whether the volume is a Sonos's to set directly now: over ARC, and answering.
function sonosActive() {
  return running && arc && source === sonosVolumeLib && sonosReady();
}

// fromLevel: where a Sonos that stopped answering was. It may not report over CEC until
// seconds after a key, and with LG's bar hidden no key would show meanwhile.
/** @param {number} [fromLevel] */
function startSource(fromLevel) {
  source = pickSource();
  if (arc || source === cecVolumeLib) followSource(fromLevel);
}

/** @param {number} [fromLevel] */
function followSource(fromLevel) {
  // soundOutput can still be ARC in Active Standby, even at server startup.
  if (source === device && !powered) return;
  var wait = learnedWaitFn();
  /** @type {{onLevel: function, learnedWaitMs?: number, from?: {level: number, step: number, muted: boolean}}} */
  var opts = { onLevel: onReport };
  if (typeof wait === 'number') opts.learnedWaitMs = wait;
  if (fromLevel >= 0) opts.from = { level: fromLevel, step: SONOS_CEC_STEP, muted: lastMuted };
  source.start(opts);
}

function stopSource() {
  if (source) source.stop();
  source = null;
}

function onReport(r) {
  if (!arc) return;
  if (r.level < 0) {
    if (source === sonosVolumeLib && cecVolumeLib && cecVolumeLib.hasLog()) {
      stopSource();
      clearLevel();
      return startSource(r.confirmed);
    }
    clearLevel();
    return lostFn();
  }
  if (source === sonosVolumeLib && pickSource() !== source) {
    stopSource();
    return startSource();
  }
  lastLevel = r.level;
  lastMuted = !!r.muted;
  // The level as it was before any key: known to the bar, so that the first key's bar is not LG's.
  var isSonos = source === sonosVolumeLib;
  var isHa = source === haVolumeLib;
  if (r.quiet) return setLevelFn(r.level, r.muted, true, isSonos, isHa);
  if (r.muteKey) return muteKeyFn(r.level, r.muted);
  if (r.muted) return mutedFn(r.level, isSonos, isHa);
  setLevelFn(r.level, false, false, isSonos, isHa);
  if (!isHa) tryReturnToSonos();
}

function setArc(now) {
  var was = arc;
  arc = now;
  if (!now) lastLevel = -1;
  if (was === now) return;
  // A monitor session only follows the current ARC output.
  if (running && source && (source === sonosVolumeLib || source === haVolumeLib || source === device)) {
    if (now) followSource();
    else source.stop();
  }
  followingFn(now);
}

function powerChanged(raw) {
  var state = names.powerState(raw);
  var on = state.systemOn && state !== names.POWER_STATES.prepared;
  if (sonosVolumeLib) sonosVolumeLib.powerChanged(on);
  if (powered === on) return;
  powered = on;
  if (!running || !arc || !device || source !== device) return;
  if (on) return followSource();
  device.stop();
  clearLevel();
}

function outputMessage(r) {
  var out = r && r.returnValue !== false && r.settings ? r.settings.soundOutput : undefined;
  if (out === undefined) return;
  var now = isArc(String(out));
  if (!now) clearLevel();
  setArc(now);
}

/*
 * opts.cecVolume: lib/cecvolume.js, opts.sonosVolume: lib/sonosvolume.js,
 * opts.haVolume: lib/havolume.js,
 * where there is one, opts.subscription: luna.Subscription,
 * opts.setLevel(level, muted, quiet, sonos, homeAssistant): hands a level (-1 to clear) to the filter's bar,
 * quiet not to draw it yet, sonos or homeAssistant naming the source,
 * opts.enabled(): whether the setting is on where the bar can draw it,
 * opts.following(on): told as the sound starts and stops going out over ARC
 * while it is on, opts.muted(level, sonos, homeAssistant): a report of a muted receiver, which
 * the filter's bar leaves to LG's mute icon unless a Sonos or Home Assistant source gave it,
 * opts.muteKey(level, muted): the TV's Mute key, from LG's log, opts.lost(): the sound system stopped
 * answering, opts.learnedWaitMs(): how long a
 * key's level waits for a report once the step is learned, where not
 * lib/cecvolume's own.
 */
function init(opts) {
  opts = opts || {};
  stop();
  powered = false;
  cecVolumeLib = opts.cecVolume || null;
  sonosVolumeLib = opts.sonosVolume || null;
  haVolumeLib = opts.haVolume || null;
  device = opts.device || null;
  SubscriptionCtor = opts.subscription || null;
  setLevelFn = typeof opts.setLevel === 'function' ? opts.setLevel : function () {};
  enabledFn = typeof opts.enabled === 'function' ? opts.enabled : function () { return false; };
  followingFn = typeof opts.following === 'function' ? opts.following : function () {};
  mutedFn = typeof opts.muted === 'function' ? opts.muted : function () {};
  muteKeyFn = typeof opts.muteKey === 'function' ? opts.muteKey : function () {};
  lostFn = typeof opts.lost === 'function' ? opts.lost : function () {};
  learnedWaitFn = typeof opts.learnedWaitMs === 'function' ? opts.learnedWaitMs : function () { return undefined; };
}

// Starts or stops following, as the setting is. Called at start and at each switch.
function refresh() {
  if (enabledFn()) {
    if (running && (pickSource() !== source ||
        (source === sonosVolumeLib && sonosVolumeLib.targetChanged()) ||
        (source === haVolumeLib && haVolumeLib.targetChanged()))) {
      stopSource();
      clearLevel();
      startSource();
    }
    // Already following, as the filter's bar was offered before configd said this is webOS 11:
    // told again, so the overlay takes over now rather than at the next change of output.
    if (running) followingFn(arc);
    return start();
  }
  if (running) {
    stop();
    clearLevel();
  }
}

function start() {
  if (running || (!cecVolumeLib && !haVolumeLib)) return;
  running = true;
  arc = false;
  if (SubscriptionCtor) {
    sub = new SubscriptionCtor('com.webos.service.settings/getSystemSettings',
      { category: 'sound', keys: ['soundOutput'], subscribe: true }, null,
      { message: outputMessage, close: function () { setArc(false); } });
    sub.start();
  }
  startSource();
}

function stop() {
  if (sub) { sub.stop(); sub = null; }
  stopSource();
  running = false;
  setArc(false);
}

/*
 * At the server's stop: the level kept in configd is cleared too, so a filter
 * left running does not keep LG's volume bar hidden behind a level that no
 * longer changes. The write is sent as the server exits, so it is a best try.
 */
function shutdown() {
  if (!running) return;
  stop();
  clearLevel();
}

/*
 * The receiver's level for the dashboards: -1 where none is followed over ARC,
 * null while one is but its level is not known, as after ARC comes back, until
 * it reports. The TV's own volume is not the receiver's, so none is shown then.
 */
function level() {
  if (!running || !arc) return -1;
  return lastLevel >= 0 ? lastLevel : null;
}

// What is set in place of the TV's own volume while a Sonos is: { level, muted }, the level null
// until it is known. Null where the TV's own is what is set.
function directVolume() {
  if (!sonosActive()) return null;
  return { level: lastLevel < 0 ? null : lastLevel, muted: lastLevel >= 0 && lastMuted };
}

// Whether volume keys are known to reach the source: a Sonos is read only after one.
function keySeen() {
  if (source === haVolumeLib) {
    var cec = cecVolumeLib && cecVolumeLib.hasLog && cecVolumeLib.hasLog()
      ? cecVolumeLib : device && device.available() ? device : null;
    return !!(cec && cec.keySeen && cec.keySeen());
  }
  return !!source && (source === sonosVolumeLib || source.keySeen());
}

module.exports = {
  init: init,
  powerChanged: powerChanged,
  keySeen: keySeen,
  level: level,
  sonosActive: sonosActive,
  directVolume: directVolume,
  refresh: refresh,
  stop: stop,
  shutdown: shutdown,
  isArc: isArc,
  ARC_OUTPUTS: ARC_OUTPUTS
};
