/*
 * lib/speakerbar.js - an ARC receiver's volume drawn as the TV's volume bar
 *
 * While the setting is on (the Audio tab, kept by lib/remotekeys.js), the
 * receiver's levels come from a paired soundbar over the network (a Sonos, say)
 * while it answers, LG's CEC log or the Linux monitor, in that order. The levels are handed
 * to the remote key filter's bar (lib/levelbar.js), only while the TV's sound
 * goes out over ARC or eARC: optical, Bluetooth and the like are exterior to
 * LG's volume bar too, but no CEC report is theirs. The sound output is
 * followed by a subscription to the settings service, and leaving ARC, or
 * switching the setting off, clears the level kept in configd, so the filter
 * gives LG's volume bar back. A muted report from the log draws nothing: LG
 * shows its mute icon. One read over the network is drawn, as LG shows none for it. The
 * TV's Mute key is told on its own (opts.muteKey), for webOS 11's overlay, which
 * has LG's icon hidden with its bar.
 *
 * Strict ES5: runs on node 0.12.
 */

var names = require('./names');
var powered = false;

// The settings service's soundOutput values that are ARC; eARC is reported as external_arc.
var ARC_OUTPUTS = ['external_arc', 'external_arc_sound_mode_sync'];

var cecVolumeLib = null;  // lib/cecvolume.js
var networkVolumeLib = null; // lib/networkvolume.js
/** @type {typeof import('./cecdevice')} */
var device = null;
/** @type {typeof import('./receiverlevel')} */
var receiver = null;
var source = null;        // the one of them the levels come from while running
var SubscriptionCtor = null; // luna.Subscription
/** @type {function(number, boolean=, boolean=, boolean=): void} */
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
// A soundbar given up on is asked again after RETURN_MS, then after twice as long
// each time up to RETURN_MAX_MS, while the TV is on. Past lib/networkvolume's own wait.
var RETURN_MS = 11000;
var RETURN_MAX_MS = 60000;
// A receiver an add-on reads may only be starting with the TV, so it is asked again sooner.
var RECEIVER_RETURN_MS = 3000;
var receiverChecking = false;
var returnTimer = null;
var ADDRESS_MS = 2000;
/** @type {(function(): (string | null)) | null} */
var addressFn = null;
var addressTimer = null;
var lastAddress = '';
var checking = false;      // a soundbar is being asked whether it answers again
var lastMuted = false;
var lastLevel = -1;        // the receiver's level last handed on over ARC, -1 none

function isArc(output) {
  return ARC_OUTPUTS.indexOf(output) !== -1;
}

function clearLevel() {
  lastLevel = -1;
  setLevelFn(-1);
}

function networkReady() {
  return !!networkVolumeLib && networkVolumeLib.isReady();
}

// The TV's own word of the volume over CEC, which needs no network: LG's log or the Linux monitor, or null.
function cecSource() {
  if (cecVolumeLib.hasLog && cecVolumeLib.hasLog()) return cecVolumeLib;
  return device && device.available() ? device : null;
}

// A receiver an add-on reads goes ahead of CEC, but not of a paired soundbar.
function receiverFirst() {
  return !!receiver && receiver.available() && !(networkVolumeLib && networkVolumeLib.target());
}

// Whether CEC stands in for a receiver that stopped answering.
function receiverAway() {
  return running && arc && !!source && source !== receiver && receiverFirst();
}

function tryReturnToReceiver() {
  if (receiverChecking || !powered || !receiverAway()) return;
  receiverChecking = true;
  receiver.check(function (ok) {
    receiverChecking = false;
    if (!ok || !powered || !receiverAway()) return;
    backToReceiver();
  });
}

function backToReceiver() {
  receiver.resume();
  stopSource();
  clearLevel();
  startSource();
}

// A network soundbar while it answers, as only it can be set directly. One that does not is waited for where nothing else gives a level.
function pickSource() {
  if (networkReady()) return networkVolumeLib;
  // The owner switched it on, and a TV can offer a CEC monitor that never gives a level (a CX, webOS 5.6.2).
  if (receiverFirst() && receiver.ready()) return receiver;
  var cec = cecSource();
  if (cec) return cec;
  // With no source available, the log reader waits for the file.
  if (networkVolumeLib && networkVolumeLib.target()) return networkVolumeLib;
  return receiver && receiver.available() ? receiver : cecVolumeLib;
}

/*
 * Back to a soundbar that was given up on, whose level is then read and known
 * before the next key. Asked as time passes, and at a volume key or a report over
 * CEC, as not every soundbar reports there, and before the switch: one still gone would take the
 * next key and do nothing with it.
 */
function tryReturnToNetwork() {
  if (checking || !running || !arc || source === networkVolumeLib || !networkReady()) return;
  var fallback = source;
  checking = true;
  networkVolumeLib.check(function (ok) {
    checking = false;
    if (!ok || !running || !arc || source !== fallback) return;
    stopSource();
    startSource();
  });
}

// The soundbar can be asked now, as once its sign-in is renewed: not left to the end of a wait, nor to the next report over CEC.
function retryNetwork() {
  if (!networkVolumeLib) return;
  networkVolumeLib.retryNow();
  // From the shortest wait again, where it is not there quite yet.
  watchNetworkKeys();
  tryReturnToNetwork();
}

// The TV's own address, '' while it has none that reaches the soundbar.
function networkAddress() {
  var ip = addressFn();
  return !ip || /^(0\.|169\.254\.)/.test(ip) ? '' : ip;
}

// The network came up, or came back: the soundbar's level is read then, for the dashboards too, not at the next key.
function pollAddress() {
  var before = lastAddress;
  lastAddress = networkAddress();
  if (lastAddress && lastAddress !== before && powered) retryNetwork();
}

/*
 * The soundbar may no longer be one to ask, as with its sign-in run out or the
 * TV awake before its network. Over to CEC now, so the next key is not taken
 * for a soundbar that cannot be told of it.
 */
function checkNetwork() {
  if (!running) return;
  if (source !== networkVolumeLib) {
    if (arc) tryReturnToNetwork();
  } else if (!networkReady()) {
    var known = lastLevel;
    if (!cecSource()) {
      // Left to the network, with the keys the TV's meanwhile.
      clearLevel();
      return lostFn();
    }
    stopSource();
    clearLevel();
    startSource(known);
    followingFn(arc);
    // LG's log goes on from the level as it was; the monitor knows none until a report.
    if (source === device || known < 0) lostFn();
  }
}

// The soundbar was found not to answer. With no CEC to take over, it is left to the next key.
function networkGone() {
  if (source === networkVolumeLib && cecSource() && networkVolumeLib.giveUp()) checkNetwork();
}

// Whether the volume is a network soundbar's to set directly now: over ARC, and answering.
function networkActive() {
  return running && arc && source === networkVolumeLib && networkReady();
}

// A key already taken from LG belongs only to the receiver session that took it.
function receiverKeys() {
  return running && powered && arc && receiver && source === receiver && lastLevel >= 0 ? receiver.controller() : null;
}

// fromLevel: where a network soundbar that stopped answering was. It may not report over CEC until
// seconds after a key, and with LG's bar hidden no key would show meanwhile.
/** @param {number} [fromLevel] */
function startSource(fromLevel) {
  source = pickSource();
  if (arc || source === cecVolumeLib) followSource(fromLevel);
  watchNetworkKeys();
}

function watchNetworkKeys() {
  var away = running && arc && source && source !== networkVolumeLib && networkVolumeLib && networkVolumeLib.target();
  if (networkVolumeLib) networkVolumeLib.watchKeys(away ? tryReturnToNetwork : null);
  clearTimeout(returnTimer);
  if (!powered) return;
  if (away) returnLater(RETURN_MS);
  else if (receiverAway()) returnLater(RECEIVER_RETURN_MS);
}

function returnLater(ms) {
  clearTimeout(returnTimer);
  returnTimer = setTimeout(function () {
    returnLater(Math.min(ms * 2, RETURN_MAX_MS));
    tryReturnToNetwork();
    tryReturnToReceiver();
  }, ms);
  if (returnTimer.unref) returnTimer.unref();
}

/** @param {number} [fromLevel] */
function followSource(fromLevel) {
  // soundOutput can still be ARC in Active Standby, even at server startup.
  if ((source === device || source === receiver) && !powered) return;
  var wait = learnedWaitFn();
  /** @type {{onLevel: function, onGone?: function, learnedWaitMs?: number, from?: {level: number, step: number, muted: boolean}}} */
  var opts = { onLevel: onReport, onGone: networkGone };
  if (typeof wait === 'number') opts.learnedWaitMs = wait;
  if (fromLevel >= 0) opts.from = { level: fromLevel, step: networkVolumeLib.cecStep(), muted: lastMuted };
  source.start(opts);
}

function stopSource() {
  if (source) source.stop();
  source = null;
  watchNetworkKeys();
}

function onReport(r) {
  if (!arc) return;
  if (r.level < 0) {
    if (source === networkVolumeLib && pickSource() !== source) {
      stopSource();
      clearLevel();
      startSource(r.confirmed);
      // The monitor knows no level until a report, and there may be none: LG's bar until then.
      if (source === device) lostFn();
      return;
    }
    clearLevel();
    if (source === receiver && r.gone && cecSource()) {
      receiver.giveUp();
      stopSource();
      startSource();
    }
    return lostFn();
  }
  if (source === networkVolumeLib && pickSource() !== source) {
    stopSource();
    return startSource();
  }
  lastLevel = r.level;
  lastMuted = !!r.muted;
  // The level as it was before any key: known to the bar, so that the first key's bar is not LG's.
  var isNetwork = source === networkVolumeLib;
  if (r.quiet) return setLevelFn(r.level, r.muted, true, isNetwork);
  if (r.muteKey) return muteKeyFn(r.level, r.muted);
  if (r.muted && source === receiver) return mutedFn(r.level, false, true);
  if (r.muted) return mutedFn(r.level, isNetwork);
  setLevelFn(r.level, false, false, isNetwork);
  tryReturnToNetwork();
}

function setArc(now) {
  var was = arc;
  arc = now;
  if (!now) lastLevel = -1;
  if (was === now) return;
  // A monitor session only follows the current ARC output.
  if (running && source && (source === networkVolumeLib || source === device || source === receiver)) {
    if (now) followSource();
    else source.stop();
  }
  watchNetworkKeys();
  followingFn(now);
}

function powerChanged(raw) {
  var state = names.powerState(raw);
  var on = state.systemOn && state !== names.POWER_STATES.prepared;
  if (networkVolumeLib) networkVolumeLib.powerChanged(on);
  if (powered === on) return;
  powered = on;
  watchNetworkKeys();
  // Asked first again at each wake.
  if (on && receiverAway()) return backToReceiver();
  if (!running || !arc || !source || (source !== device && source !== receiver)) return;
  if (on) return followSource();
  source.stop();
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
 * opts.cecVolume: lib/cecvolume.js, opts.networkVolume: lib/networkvolume.js,
 * where there is one, opts.subscription: luna.Subscription,
 * opts.setLevel(level, muted, quiet, network): hands a level (-1 to clear) to the filter's bar,
 * quiet not to draw it yet, network that a network soundbar gave it,
 * opts.enabled(): whether the setting is on where the bar can draw it,
 * opts.following(on): told as the sound starts and stops going out over ARC
 * while it is on, opts.muted(level, network): a report of a muted receiver, which
 * the filter's bar leaves to LG's mute icon unless a network soundbar gave it,
 * opts.muteKey(level, muted): the TV's Mute key, from LG's log, opts.lost(): the sound system stopped
 * answering, opts.learnedWaitMs(): how long a
 * key's level waits for a report once the step is learned, where not
 * lib/cecvolume's own, opts.address(): the TV's IPv4 address, or null.
 */
function init(opts) {
  opts = opts || {};
  stop();
  powered = false;
  cecVolumeLib = opts.cecVolume || null;
  networkVolumeLib = opts.networkVolume || null;
  device = opts.device || null;
  receiver = opts.receiver || null;
  addressFn = opts.address || null;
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
    if (running && (pickSource() !== source || (source && source === receiver && receiver.targetChanged()) ||
        (source === networkVolumeLib && networkVolumeLib.targetChanged()))) {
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
  if (addressFn && networkVolumeLib) {
    lastAddress = networkAddress();
    addressTimer = setInterval(pollAddress, ADDRESS_MS);
    if (addressTimer.unref) addressTimer.unref();
  }
  if (SubscriptionCtor) {
    sub = new SubscriptionCtor('com.webos.service.settings/getSystemSettings',
      { category: 'sound', keys: ['soundOutput'], subscribe: true }, null,
      { message: outputMessage, close: function () { setArc(false); } });
    sub.start();
  }
  startSource();
}

function stop() {
  clearInterval(addressTimer);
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

// What sets the volume, for a paired soundbar's section: 'network', 'cec', 'other' where the
// sound goes elsewhere, or 'off' where this setting is.
function control() {
  if (!running) return 'off';
  if (!arc) return 'other';
  return networkActive() ? 'network' : 'cec';
}

// What is set in place of the TV's own volume while a network soundbar is: { level, muted }, the level null
// until it is known. Null where the TV's own is what is set.
function directVolume() {
  if (!networkActive()) return null;
  return { level: lastLevel < 0 ? null : lastLevel, muted: lastLevel >= 0 && lastMuted };
}

// Whether volume keys are known to reach the source: a network soundbar is read only after one.
function keySeen() {
  return !!source && (source === networkVolumeLib || source.keySeen());
}

module.exports = {
  init: init,
  powerChanged: powerChanged,
  keySeen: keySeen,
  level: level,
  networkActive: networkActive,
  receiverKeys: receiverKeys,
  receiverMuted: function () { return !!receiverKeys() && lastMuted; },
  retryNetwork: retryNetwork,
  checkNetwork: checkNetwork,
  directVolume: directVolume,
  control: control,
  refresh: refresh,
  stop: stop,
  shutdown: shutdown,
  isArc: isArc,
  ARC_OUTPUTS: ARC_OUTPUTS
};
