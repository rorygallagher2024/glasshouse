/*
 * lib/tvvolume.js - the TV's own volume in Glasshouse's overlay, on webOS 11
 *
 * lib/levelbar's looks stand in for LG's volume bar on webOS 5 to 10. webOS 11
 * draws that bar in native code (starfish-system-ui.so), with nowhere for them,
 * so while the setting is on (the Audio tab, kept by lib/remotekeys.js) the
 * level is drawn by lib/volumeoverlay.js, as a sound system's is. Only while
 * the sound goes to the TV's own speakers alone and the TV sets their level:
 * for every other output LG's bar is left as it is, or is lib/speakerbar's.
 *
 * Strict ES5: runs on node 0.12.
 */
var isKey = require('./networkvolume').isKey;

var OUTPUT = 'tv_speaker';

var SubscriptionCtor = null; // luna.Subscription
var enabledFn = function () { return false; };
/** @type {function(boolean): void} */
var followingFn = function () {};
/** @type {function(number, boolean): void} */
var showFn = function () {};
var sub = null;
var last = null;            // the last volumeStatus, null before the first

function isOurs(status) {
  return status.soundOutput === OUTPUT && typeof status.volume === 'number' && status.volume >= 0 &&
    status.volumeSyncable !== false && status.adjustVolume !== false;
}

function message(r) {
  var now = r && r.returnValue !== false && r.volumeStatus;
  if (!now) return;
  var before = last;
  last = now;
  var ours = isOurs(now);
  followingFn(ours);
  // The first message, or the first with a level, is the state as it was. A press at 0 or 100 repeats the last one, and is drawn.
  if (!ours || !before || !isOurs(before) || now.activeStatus === false) return;
  if (isKey(before, now, String(now.cause || r.cause || ''))) showFn(now.volume, now.muteStatus === true);
}

function stop() {
  last = null;
  if (!sub) return;
  sub.stop();
  sub = null;
  followingFn(false);
}

// Starts or stops following, as the setting is. Called at start and at each switch.
function refresh() {
  if (!enabledFn()) return stop();
  if (sub || !SubscriptionCtor) return;
  sub = new SubscriptionCtor('com.webos.service.audio/master/getVolume', { subscribe: true }, null,
    { message: message, close: function () { last = null; followingFn(false); } });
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
