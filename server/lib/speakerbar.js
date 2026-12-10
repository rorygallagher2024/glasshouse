/*
 * lib/speakerbar.js - an ARC receiver's volume drawn as the TV's volume bar
 *
 * While the setting is on (the Remote tab, kept by lib/remotekeys.js), the
 * receiver's levels are read from LG's CEC log (lib/cecvolume.js) and handed
 * to the remote key filter's bar (lib/levelbar.js), only while the TV's sound
 * goes out over ARC or eARC: optical, Bluetooth and the like are exterior to
 * LG's volume bar too, but no CEC report is theirs. The sound output is
 * followed by a subscription to the settings service, and leaving ARC, or
 * switching the setting off, clears the level kept in configd, so the filter
 * gives LG's volume bar back. Report the mute bit independently of the level.
 * Dial can also draw a TV-managed level. The Glasshouse audio subscriptions
 * supply it only when the live route matches LG's selected one and owns the
 * level. An ARC route is never fed from the TV's master volume.
 *
 * Strict ES5: runs on node 0.12.
 */

var names = require('./names');
var audioValues = require('./state').audioValues;
var MASTER = 'com.webos.service.audio/master/getVolume';
var LEGACY = 'com.webos.audio/getVolume';

// The settings service's soundOutput values that are ARC; eARC is reported as external_arc.
var ARC_OUTPUTS = ['external_arc', 'external_arc_sound_mode_sync'];
var ARC_STATUS_DELAY_MS = 750;
var ARC_STATUS_RETRY_MS = 1250;

var cecVolumeLib = null;  // lib/cecvolume.js
var SubscriptionCtor = null; // luna.Subscription
/** @type {function((number|null), boolean, {label: string, draw: boolean, max?: number}=, boolean=): void} */
var setLevelFn = function () {};
var enabledFn = function () { return false; };
var dialFn = function () { return false; };
var sub = null;
var volumeSub = null;
var route = null;
var previous = null;
var legacy = false;
var following = false;
var awaitingArcLevel = false;
var receiverReport = null;
var requestArcStatusFn = null;
var arcRequestTimer = null;
var expediteArcRequest = null;
var arcReadyAt = 0;
var arcRequestGeneration = 0;
var arcStatusUnsupported = false;
var dial = false;
var arc = false;
var running = false;

function isArc(output) {
  return ARC_OUTPUTS.indexOf(output) !== -1;
}

function cancelArcRequest() {
  arcRequestGeneration++;
  expediteArcRequest = null;
  if (arcRequestTimer !== null) { clearTimeout(arcRequestTimer); arcRequestTimer = null; }
}

// Ask once ARC has had a moment to connect, and at most once more if no
// status came back. This is only Give Audio Status, never volume or mute.
function requestArcLevel() {
  cancelArcRequest();
  if (!requestArcStatusFn || arcStatusUnsupported) return;
  var gen = arcRequestGeneration, startedAt = Date.now();
  function issue(retry) {
    arcRequestTimer = null;
    expediteArcRequest = null;
    if (gen !== arcRequestGeneration || !arc || !following || !awaitingArcLevel) return;
    requestArcStatusFn(function (r) {
      if (gen !== arcRequestGeneration || !arc || !following || !awaitingArcLevel) return;
      if (r && r.returnValue === false && /unknown (method|service)|not permitted|permission denied/i.test(String(r.errorText || ''))) {
        arcStatusUnsupported = true;
        return;
      }
      if (retry) schedule(Math.max(ARC_STATUS_RETRY_MS, ARC_STATUS_DELAY_MS + ARC_STATUS_RETRY_MS - (Date.now() - startedAt)), false);
    });
  }
  function schedule(delay, retry) {
    arcRequestTimer = setTimeout(function () { issue(retry); }, delay);
    if (arcRequestTimer.unref) arcRequestTimer.unref();
  }
  expediteArcRequest = function () {
    if (arcRequestTimer !== null) clearTimeout(arcRequestTimer);
    issue(true);
  };
  if (arcReadyAt && Date.now() - arcReadyAt < 1800) expediteArcRequest();
  else schedule(ARC_STATUS_DELAY_MS, true);
}

function onSystemAudioReady() {
  if (!following) return;
  arcReadyAt = Date.now();
  if (arc && awaitingArcLevel && expediteArcRequest) expediteArcRequest();
}

function clearLevel() {
  cancelArcRequest();
  receiverReport = null;
  awaitingArcLevel = false;
  setLevelFn(-1, false);
}

// No volume is known as ARC becomes active. This is not a volume report:
// it lets the filter briefly defer LG's first actual volume-key popup.
function waitForArcLevel() {
  receiverReport = null;
  awaitingArcLevel = true;
  setLevelFn(-1, false, undefined, true);
}

function onReport(r) {
  if (!arc || !following) return;
  // Some receivers first report an unknown level while waking. Do not cut
  // the bounded first wait short unless we have a level or a true mute bit.
  if (awaitingArcLevel && r.level === null && r.muted !== true) return;
  awaitingArcLevel = false;
  cancelArcRequest();
  receiverReport = { level: r.level, muted: r.muted === true };
  setLevelFn(r.level, r.muted === true);
}

// Web readouts can reuse the same confirmed status, never a TV-side placeholder.
function arcStatus(output) {
  if (!arc || !following || route !== output || !receiverReport) return null;
  return { level: receiverReport.level, muted: receiverReport.muted };
}

// LG uses different keys for the same route in Settings and Audio.
var ROUTES = {
  internal: 'tv_speaker', internal_speaker: 'tv_speaker',
  optical: 'external_optical', ext_speaker_optical: 'external_optical',
  bluetooth: 'bt_soundbar', tv_speaker_bt_surround: 'tv_speaker_bluetooth'
};
function routeKey(raw) {
  return Object.prototype.hasOwnProperty.call(ROUTES, raw) ? ROUTES[raw] : raw;
}

function dialLabel(output) {
  if (output === 'tv_speaker') return 'TV';
  if (output === 'headphone') return 'HEADPHONES';
  return names.soundOutput(output).display.toUpperCase();
}

function stopVolume() {
  if (volumeSub) { volumeSub.stop(); volumeSub = null; }
  previous = null;
}

function watchVolume() {
  if (!SubscriptionCtor || volumeSub || !dial || !route || /arc/i.test(route)) return;
  var watch = new SubscriptionCtor(legacy ? LEGACY : MASTER, { subscribe: true }, null, {
    message: function (r) {
      if (watch !== volumeSub || !r) return;
      if (r.returnValue === false) {
        previous = null;
        clearLevel();
        if (!legacy && /unknown (method|service)/i.test(String(r.errorText || ''))) {
          legacy = true;
          stopVolume();
          watchVolume();
        }
        return;
      }
      var vs = r.volumeStatus;
      var v = audioValues(r, routeKey);
      var source = vs || r;
      // The service can notify just mute or just the level. Reuse the
      // confirmed fields only within this same live subscription and route.
      if (previous && v.output === null) v.output = route;
      if (previous && v.volume === null && typeof source.volume === 'undefined') v.volume = previous.volume;
      // Never accept an optical placeholder (e.g. 10), an ARC TV-side
      // number, or a volume sample from a route the TV has just left.
      if (v.output !== route || v.volume === null || !isFinite(v.volume) || v.volume > 100 ||
          (vs && vs.adjustVolume === false && vs.volumeSyncable !== true) ||
          ((!vs || (vs.adjustVolume !== true && vs.volumeSyncable !== true)) && /optical|lineout|external_speaker/.test(route))) {
        if (previous) clearLevel();
        previous = null;
        return;
      }
      var muted = v.muted === null && previous ? previous.muted : v.muted === true;
      var max = typeof source.maxVolume === 'number' && isFinite(source.maxVolume) && source.maxVolume >= v.volume && source.maxVolume > 0
        ? source.maxVolume : (previous ? previous.max : 100);
      if (previous && previous.volume === v.volume && previous.muted === muted && previous.max === max) return;
      // First reply seeds the level. Do not pop up a Dial just for opening
      // Settings, waking the subscription or changing to another output.
      /** @type {{label: string, draw: boolean, output: string, max?: number}} */
      var tv = { label: dialLabel(route), draw: previous !== null, output: route };
      if (max !== 100) tv.max = max;
      setLevelFn(v.volume, muted, tv);
      previous = { volume: v.volume, muted: muted, max: max };
    },
    close: function () {
      if (watch === volumeSub && previous) { previous = null; clearLevel(); }
    }
  });
  volumeSub = watch;
  watch.start();
}

function outputMessage(r) {
  var out = r && r.returnValue !== false && r.settings ? r.settings.soundOutput : undefined;
  if (out === undefined) return;
  var next = routeKey(String(out));
  var changed = route !== next;
  var hadTvLevel = previous !== null;
  var hadRoute = route !== null;
  var wasArc = arc;
  if (wasArc && !isArc(String(out))) arcReadyAt = 0;
  if (changed) { stopVolume(); receiverReport = null; }
  route = next;
  arc = isArc(String(out));
  if (arc && following && !wasArc) {
    waitForArcLevel();
    // A first subscription answer is not a user switching to ARC.
    if (hadRoute) requestArcLevel();
  } else if ((!arc && (changed || !dial)) || (arc && hadTvLevel)) clearLevel();
  watchVolume();
}

/*
 * opts.cecVolume: lib/cecvolume.js, opts.subscription: luna.Subscription,
 * opts.setLevel(level, muted, tv, waitArc): hands a level (null unknown, -1 clear) to the bar.
 * waitArc marks a newly active ARC route with no level to show.
 * opts.enabled(): follow CEC, opts.dial(): follow TV-managed outputs.
 * opts.requestArcStatus(callback): sends LG's read-only CEC status request.
 */
function init(opts) {
  opts = opts || {};
  stop();
  legacy = false;
  arcStatusUnsupported = false;
  requestArcStatusFn = typeof opts.requestArcStatus === 'function' ? opts.requestArcStatus : null;
  cecVolumeLib = opts.cecVolume || null;
  SubscriptionCtor = opts.subscription || null;
  setLevelFn = typeof opts.setLevel === 'function' ? opts.setLevel : function () {};
  enabledFn = typeof opts.enabled === 'function' ? opts.enabled : function () { return false; };
  dialFn = typeof opts.dial === 'function' ? opts.dial : function () { return false; };
}

// Called at startup and when either OSD setting changes; never restart the
// CEC reader just for changing the look of an already enabled ARC bar.
function refresh() {
  var wantCec = !!cecVolumeLib && enabledFn();
  var wasDial = dial;
  dial = dialFn();
  if (!wantCec && !dial) {
    if (running) { stop(); clearLevel(); }
    return;
  }
  if (following !== wantCec) {
    following = wantCec;
    if (following) {
      if (arc) waitForArcLevel();
      cecVolumeLib.start({ onLevel: onReport, onSystemAudioReady: onSystemAudioReady });
    }
    else {
      cecVolumeLib.stop();
      if (arc) clearLevel();
    }
  }
  if (wasDial && !dial) {
    stopVolume();
    if (!arc) clearLevel();
  }
  if (!running) {
    running = true;
    if (SubscriptionCtor) {
      sub = new SubscriptionCtor('com.webos.service.settings/getSystemSettings',
        { category: 'sound', keys: ['soundOutput'], subscribe: true }, null,
        { message: outputMessage, close: function () {
          var wasArc = arc;
          arc = false;
          route = null;
          stopVolume();
          if (dial || wasArc) clearLevel();
        } });
      sub.start();
    }
  }
  watchVolume();
}

function stop() {
  cancelArcRequest();
  arcReadyAt = 0;
  stopVolume();
  if (sub) { sub.stop(); sub = null; }
  if (cecVolumeLib && following) cecVolumeLib.stop();
  running = following = arc = dial = awaitingArcLevel = false;
  route = null;
  receiverReport = null;
}

function shutdown() {
  if (!running) return;
  stop();
  clearLevel();
}

module.exports = {
  init: init,
  refresh: refresh,
  stop: stop,
  shutdown: shutdown,
  isArc: isArc,
  arcStatus: arcStatus,
  ARC_OUTPUTS: ARC_OUTPUTS
};
