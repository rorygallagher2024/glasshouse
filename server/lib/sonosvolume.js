/*
 * lib/sonosvolume.js - a paired network soundbar's volume, read after each volume key
 *
 * For a TV that keeps no CEC log (lib/cecvolume.js), such as an OLED55G19LA
 * (webOS 6.5.3), and so has no level for a sound system over ARC. The TV still
 * knows a key was pressed: LG's own volume bar shows its plus and minus from
 * the audio service's master/getVolume subscription, whose messages name the
 * key in `cause`. The same subscription starts the reads here. The soundbar is
 * asked once as that starts, so that the first key already finds a level and
 * LG's bar gives way to it (#2517), and then nothing until a key is pressed.
 *
 * The TV passes the key on over CEC and the soundbar moves a moment later (a
 * Sonos Beam took 0.3 to 0.5 s), so the level is read every READ_MS until
 * SETTLE_MS after the last key, one read at a time however fast the keys come.
 * A soundbar that fails to answer within ANSWER_MS ends the reads at once: the
 * level is cleared, which gives LG's bar back, and the keys of the next
 * RETRY_MS ask nothing.
 *
 * Strict ES5: runs on node 0.12.
 */
var util = require('./util');

// How long after a key the first read waits: at once, it would show the level before the key.
var FIRST_MS = 150;
var READ_MS = 250;
var SETTLE_MS = 1200;
var ANSWER_MS = 1500;
var RETRY_MS = 10000;
// The `cause` of a message for a volume or mute key.
var KEY_CAUSE = /^(volume|mute|unmute)/i;

/** @type {typeof import('./sonos') | null} */
var sonos = null;
var bose = require('./bose');
var boseBar = null;
var boseState = null;
var writing = false;

function readVolume(target, done) {
  if (target !== boseBar) return sonos.volume(target, done);
  bose.volume(target, done);
}

// Only a live network source over ARC may accept a dashboard write.
// A stale slider must never fall through to the TV's own volume.
function setBoseVolume(value, done) {
  if (!onLevel || !boseState || writing || targetFn() !== boseBar) return done({ok: false});
  var active = sub;
  writing = true;
  bose.setVolume(boseBar, value, function (err) {
    writing = false;
    if (sub === active) {
      if (err) noAnswer(boseBar);
      else keyPressed();
    }
    done({ok: !err});
  });
}
var SubscriptionCtor = null; // luna.Subscription
/** @type {function(): ({host: string, id: string} | null)} */
var targetFn = function () { return null; };
var sub = null;
var onLevel = null;
var last = null;             // the audio service's last volumeStatus, null until the first
var timer = null;            // the next read, or the wait for an answer
var burst = false;           // reads are under way for a key
var keyAt = 0;
var unshown = false;         // a key has come since a level was last handed on
var shown = '';              // the level and mute last handed on
var quietUntil = 0;
var quietTarget = null;      // the soundbar that did not answer
// Bumped as a read ends or is given up on: a late answer is dropped.
var gen = 0;

/*
 * Whether a message tells of a key. `cause` says so where it is given. Without
 * it, a level or mute that moved does, or a message that repeats the last one,
 * as at the end of the scale. Anything else that changed is not a key.
 */
function isKey(before, now, cause) {
  if (now.soundOutput !== before.soundOutput) return false;
  if (KEY_CAUSE.test(cause)) return true;
  if (now.volume !== before.volume || now.muteStatus !== before.muteStatus) return true;
  return JSON.stringify(now) === JSON.stringify(before);
}

function audioMessage(r) {
  var now = r && r.returnValue !== false && r.volumeStatus;
  if (!now) return;
  var before = last;
  last = now;
  // The first message is the state as it was, not a key.
  if (!before) return readFirst();
  if (isKey(before, now, String(now.cause || r.cause || ''))) keyPressed();
}

function wait(fn, ms) {
  clearTimeout(timer);
  timer = setTimeout(fn, ms);
  if (timer.unref) timer.unref();
}

function endReads() {
  gen++;
  clearTimeout(timer);
  timer = null;
  burst = false;
}

function keyPressed() {
  var target = targetFn();
  if (!target) return;
  keyAt = util.monotonicMs();
  if (keyAt < quietUntil && target === quietTarget) return;
  unshown = true;
  if (burst) return;
  burst = true;
  wait(read, FIRST_MS);
}

// The level as it is, not drawn. No answer, as from a network still starting, leaves it to the first key.
function readFirst() {
  var target = targetFn();
  if (!target || burst || shown) return;
  var mine = ++gen;
  readVolume(target, function (err, r) {
    if (mine !== gen || err || target !== targetFn() || !onLevel) return;
    if (target === boseBar) boseState = r;
    onLevel({ level: r.level, muted: r.muted, quiet: true });
  });
}

function noAnswer(target) {
  endReads();
  unshown = false;
  shown = '';
  boseState = null;
  quietTarget = target;
  quietUntil = util.monotonicMs() + RETRY_MS;
  if (onLevel) onLevel({ level: -1, muted: false });
}

function read() {
  var target = targetFn();
  if (!target) return endReads();
  var mine = ++gen;
  wait(function () { noAnswer(target); }, ANSWER_MS);
  readVolume(target, function (err, r) {
    if (mine !== gen) return;
    if (err) return noAnswer(target);
    // Another soundbar was paired meanwhile: the next read asks that one.
    if (target === targetFn()) handOn(r);
    if (mine !== gen) return; // stopped by what the level was handed to
    if (util.monotonicMs() - keyAt >= SETTLE_MS) return endReads();
    wait(read, READ_MS);
  });
}

// A level that changed, or the same one after another key, which keeps the bar on the screen.
function handOn(r) {
  if (boseBar) boseState = r;
  var key = r.level + (r.muted ? ' muted' : '');
  if (key === shown && !unshown) return;
  shown = key;
  unshown = false;
  if (onLevel) onLevel(r);
}

// opts.sonos: lib/sonos.js, opts.subscription: luna.Subscription, opts.target(): the paired soundbar, or null.
function init(opts) {
  stop();
  sonos = opts.sonos;
  boseBar = opts.boseBar || null;
  SubscriptionCtor = opts.subscription;
  targetFn = opts.target;
  quietUntil = 0;
  quietTarget = null;
}

// The soundbar paired, { host, id }, or null.
function target() {
  return targetFn();
}

// opts.onLevel({ level, muted }) for each level read; a level of -1 where the soundbar did not answer.
function start(opts) {
  stop();
  onLevel = opts.onLevel;
  shown = '';
  sub = new SubscriptionCtor('com.webos.service.audio/master/getVolume', { subscribe: true }, null,
    { message: audioMessage, close: function () { last = null; } });
  sub.start();
}

function stop() {
  endReads();
  boseState = null;
  onLevel = null;
  last = null;
  if (sub) { sub.stop(); sub = null; }
}

module.exports = {
  boseState: function () { return boseState; },
  setBoseVolume: setBoseVolume,
  init: init,
  start: start,
  stop: stop,
  target: target,
  ANSWER_MS: ANSWER_MS,
  RETRY_MS: RETRY_MS
};
