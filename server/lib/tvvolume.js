/*
 * lib/tvvolume.js - the TV's own volume in Glasshouse's overlay, on webOS 11
 *
 * lib/levelbar's looks stand in for LG's volume bar on webOS 5 to 10. webOS 11
 * draws that bar in native code (starfish-system-ui.so), with nowhere for them,
 * so while the setting is on (the Audio tab, kept by lib/remotekeys.js) the
 * level is drawn by lib/volumeoverlay.js, as a sound system's is. Only while
 * the sound goes to the TV's own speakers, alone or with wired headphones, and
 * the TV sets their level: for every other output LG's bar is left as it is, or
 * is lib/speakerbar's.
 *
 * Strict ES5: runs on node 0.12.
 */
var SPEAKERS = 'tv_speaker';
// A C3 (webOS 11.2) says volumeSyncable false here, with adjustVolume true.
var WITH_HEADPHONES = 'tv_speaker_headphone';

var SubscriptionCtor = null; // luna.Subscription
var enabledFn = function () { return false; };
/** @type {function(boolean): void} */
var followingFn = function () {};
/** @type {function(number, boolean): void} */
var showFn = function () {};
var sub = null;
var last = null;            // the last volumeStatus, null before the first

function isOurs(status) {
  var synced = status.soundOutput === WITH_HEADPHONES || (status.soundOutput === SPEAKERS && status.volumeSyncable !== false);
  return synced && typeof status.volume === 'number' && status.volume >= 0 && status.volume <= 100 &&
    status.adjustVolume !== false;
}

function message(r) {
  var now = r && r.returnValue !== false && r.volumeStatus;
  if (!now) return;
  var before = last;
  last = now;
  var ours = isOurs(now);
  followingFn(ours);
  // The first report after a new output or inactive audio gives the starting level.
  if (!ours || !before || !isOurs(before) || before.activeStatus === false || now.activeStatus === false) return;
  // LG can repeat the current state without a press. At the limits only a named key tells them apart.
  var cause = now.cause || r.cause;
  var atLimit = (now.volume === 0 && cause === 'volumeDown') || (now.volume === 100 && cause === 'volumeUp');
  var muted = now.muteStatus === true;
  if (now.volume !== before.volume || muted !== (before.muteStatus === true) || atLimit) showFn(now.volume, muted);
}

function stop() {
  last = null;
  if (!sub) return;
  var old = sub;
  sub = null;
  old.stop();
  followingFn(false);
}

// Starts or stops following, as the setting is. Called at start and at each switch.
function refresh() {
  if (!enabledFn()) return stop();
  if (sub || !SubscriptionCtor) return;
  var current = new SubscriptionCtor('com.webos.service.audio/master/getVolume', { subscribe: true }, null,
    { message: function (r) { if (sub === current) message(r); },
      close: function () {
        if (sub !== current) return;
        last = null;
        followingFn(false);
      } });
  sub = current;
  sub.start();
}

/*
 * opts.subscription: luna.Subscription, opts.enabled(): whether the setting is
 * on where the overlay can be drawn, opts.following(on): told whether the TV's
 * own speakers are what is heard, opts.show(level, muted): a level to draw.
 */
function init(opts) {
  opts = opts || {};
  stop();
  SubscriptionCtor = opts.subscription || null;
  enabledFn = typeof opts.enabled === 'function' ? opts.enabled : function () { return false; };
  followingFn = typeof opts.following === 'function' ? opts.following : function () {};
  showFn = typeof opts.show === 'function' ? opts.show : function () {};
}

module.exports = {
  init: init,
  refresh: refresh,
  stop: stop
};
