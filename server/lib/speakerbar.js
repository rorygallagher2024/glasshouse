/*
 * lib/speakerbar.js - an ARC receiver's volume drawn as the TV's volume bar
 *
 * While the setting is on (the Remote tab, kept by lib/remotekeys.js), the
 * receiver's levels are read from LG's CEC log (lib/cecvolume.js), or, on a TV
 * that keeps none, from a paired soundbar (lib/networkvolume.js), and handed
 * to the remote key filter's bar (lib/levelbar.js), only while the TV's sound
 * goes out over ARC or eARC: optical, Bluetooth and the like are exterior to
 * LG's volume bar too, but no CEC report is theirs. The sound output is
 * followed by a subscription to the settings service, and leaving ARC, or
 * switching the setting off, clears the level kept in configd, so the filter
 * gives LG's volume bar back. A muted report from the log draws nothing: LG
 * shows its mute icon. A muted network soundbar is drawn, as LG shows none for it.
 *
 * Strict ES5: runs on node 0.12.
 */

// The settings service's soundOutput values that are ARC; eARC is reported as external_arc.
var ARC_OUTPUTS = ['external_arc', 'external_arc_sound_mode_sync'];

var cecVolumeLib = null;  // lib/cecvolume.js
var networkVolumeLib = null; // lib/networkvolume.js
var source = null;        // the one of them the levels come from while running
var SubscriptionCtor = null; // luna.Subscription
/** @type {function(number, boolean=, boolean=): void} */
var setLevelFn = function () {};
var enabledFn = function () { return false; };
/** @type {function(boolean): void} */
var followingFn = function () {};
/** @type {function(number, boolean=): void} */
var mutedFn = function () {};
/** @type {function(): void} */
var lostFn = function () {};
/** @type {function(): (number|undefined)} */
var learnedWaitFn = function () { return undefined; };
var sub = null;
var arc = false;
var running = false;
var lastMuted = false;
var lastLevel = -1;        // the receiver's level last handed on over ARC, -1 none

function isArc(output) {
  return ARC_OUTPUTS.indexOf(output) !== -1;
}

function clearLevel() {
  lastLevel = -1;
  setLevelFn(-1);
}

/*
 * The CEC log wherever the TV keeps one, as it has every change. It may be
 * written only after the server starts, so a network soundbar is asked only until then.
 */
function pickSource() {
  return networkVolumeLib && networkVolumeLib.target() && !cecVolumeLib.hasLog() ? networkVolumeLib : cecVolumeLib;
}

function startSource() {
  source = pickSource();
  if (source === networkVolumeLib) {
    if (arc) source.start({ onLevel: onReport });
    return;
  }
  var wait = learnedWaitFn();
  source.start(typeof wait === 'number' ? { onLevel: onReport, learnedWaitMs: wait } : { onLevel: onReport });
}

function stopSource() {
  if (source) source.stop();
  source = null;
}

function onReport(r) {
  if (!arc) return;
  if (source === networkVolumeLib && pickSource() !== source) {
    stopSource();
    return startSource();
  }
  if (r.level < 0) {
    clearLevel();
    return lostFn();
  }
  lastLevel = r.level;
  lastMuted = r.muted;
  // The level as it was before any key: known to the bar, so that the first key's bar is not LG's.
  if (r.quiet) return setLevelFn(r.level, r.muted, true);
  if (r.muted) return mutedFn(r.level, source === networkVolumeLib);
  setLevelFn(r.level);
}

function setArc(now) {
  var was = arc;
  arc = now;
  if (!now) lastLevel = -1;
  if (was === now) return;
  // The network source runs only over ARC: the TV's keys are not the soundbar's otherwise.
  if (running && source === networkVolumeLib) {
    if (now) source.start({ onLevel: onReport });
    else source.stop();
  }
  followingFn(now);
}

function outputMessage(r) {
  var out = r && r.returnValue !== false && r.settings ? r.settings.soundOutput : undefined;
  if (out === undefined) return;
  var now = isArc(String(out));
  if (!now) clearLevel();
  setArc(now);
}

/*
 * opts.cecVolume: lib/cecvolume.js, opts.networkVolume: lib/networkvolume.js,
 * where there is one, opts.subscription: luna.Subscription,
 * opts.setLevel(level, muted, quiet): hands a level (-1 to clear) to the filter's bar,
 * quiet not to draw it yet,
 * opts.enabled(): whether the setting is on where the bar can draw it,
 * opts.following(on): told as the sound starts and stops going out over ARC
 * while it is on, opts.muted(level, network): a report of a muted receiver, which
 * the filter's bar leaves to LG's mute icon unless a network soundbar gave it, opts.lost(): the sound system stopped
 * answering, opts.learnedWaitMs(): how long a
 * key's level waits for a report once the step is learned, where not
 * lib/cecvolume's own.
 */
function init(opts) {
  opts = opts || {};
  stop();
  cecVolumeLib = opts.cecVolume || null;
  networkVolumeLib = opts.networkVolume || null;
  SubscriptionCtor = opts.subscription || null;
  setLevelFn = typeof opts.setLevel === 'function' ? opts.setLevel : function () {};
  enabledFn = typeof opts.enabled === 'function' ? opts.enabled : function () { return false; };
  followingFn = typeof opts.following === 'function' ? opts.following : function () {};
  mutedFn = typeof opts.muted === 'function' ? opts.muted : function () {};
  lostFn = typeof opts.lost === 'function' ? opts.lost : function () {};
  learnedWaitFn = typeof opts.learnedWaitMs === 'function' ? opts.learnedWaitMs : function () { return undefined; };
}

// Starts or stops following, as the setting is. Called at start and at each switch.
function refresh() {
  if (enabledFn()) {
    if (running && pickSource() !== source) {
      // A soundbar was paired or removed.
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
  if (running || !cecVolumeLib) return;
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

// The receiver's level while it is followed over ARC, for the dashboards; -1 otherwise.
function level() {
  return running && arc ? lastLevel : -1;
}

function state() {
  if (level() < 0) return null;
  return { level: lastLevel, muted: lastMuted,
    control: source === networkVolumeLib && source.canSetVolume() ? 'level' : 'steps' };
}

// A stale dashboard slider must never change the TV's own volume.
function setVolume(value, done) {
  if (level() < 0 || source !== networkVolumeLib || source !== pickSource()) return done({ok: false});
  source.setVolume(value, done);
}

// Whether volume keys are known to reach the source: a network soundbar is read only after one.
function keySeen() {
  return !!source && (source === networkVolumeLib || cecVolumeLib.keySeen());
}

module.exports = {
  init: init,
  keySeen: keySeen,
  level: level,
  state: state,
  setVolume: setVolume,
  refresh: refresh,
  stop: stop,
  shutdown: shutdown,
  isArc: isArc,
  ARC_OUTPUTS: ARC_OUTPUTS
};
