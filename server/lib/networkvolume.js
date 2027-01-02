/*
 * lib/networkvolume.js - a paired soundbar's volume, set and followed over the network
 *
 * Each make has a driver, which speaks its protocol and no more:
 *
 *   volume(target, done)                    done(err, { level: 0 to 100, muted })
 *   setVolume(target, level, done)          done(err, { level })
 *   setRelativeVolume(target, delta, done)  done(err, { level }), null where it is not told
 *   setMute(target, muted, done)            done(err)
 *   subscribe(target, onEvent, onGone)      optional: onEvent({ level, muted, initial }) for
 *                                           each change, level -1 or muted null where not told,
 *                                           initial for the state as it was; onGone() where the
 *                                           soundbar is found not to answer. Returns
 *                                           { reconnect(), pause(), stop() }
 *   ready(target)                           optional: whether it can be asked at all now, as with a
 *                                           sign-in; without it, always
 *   cecStep                                 the levels one of the TV's keys moves it by over CEC
 *
 * Every call must answer within two seconds or so. A target is { host, id },
 * with pairing as well where the same soundbar can be paired afresh.
 *
 * A volume key sent over CEC moves a Sonos by two, so where the key can be taken
 * before the TV sends it (lib/homerelay.js), and for the
 * dashboards, the soundbar is stepped by one from here. One write runs at a
 * time, and the presses that come meanwhile go together in the next. The level
 * is shown as it will be, and reads and events are left out until DIRECT_BUSY_MS
 * after the last press, as they can still tell of the level before it.
 *
 * Changes made elsewhere come from the driver's subscribe, and a key that did go
 * over CEC is followed by reading. The TV tells of such a key: LG's own volume bar shows its plus and minus from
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
var DIRECT_BUSY_MS = 250;
// The most one write steps by, so that no mistake makes the sound jump.
var MAX_STEP = 5;
// The `cause` of a message for a volume or mute key.
var KEY_CAUSE = /^(volume|mute|unmute)/i;

/**
 * @typedef {{host: string, id: string, pairing?: number}} Target
 * @typedef {{level: number, muted: boolean | null, initial?: boolean}} VolumeEvent
 * @typedef {{
 *   volume: function(any, function(any, any=): void): void,
 *   setVolume: function(any, number, function(any, any=): void): void,
 *   setRelativeVolume: function(any, number, function(any, any=): void): void,
 *   setMute: function(any, boolean, function(any, any=): void): void,
 *   subscribe?: function(any, function(VolumeEvent): void, function(): void=): {reconnect: function(): void, pause: function(): void, stop: function(): void},
 *   ready?: function(any): boolean,
 *   cecStep: number
 * }} Driver
 */
/** @type {function(any): Driver} */
var driverFor = function () { throw new Error('no soundbar driver'); };
var SubscriptionCtor = null; // luna.Subscription
/** @type {function(): (Target | null)} */
var targetFn = function () { return null; };
var sub = null;
var eventSub = null;
var onLevel = null;
var last = null;             // the audio service's last volumeStatus, null until the first
var timer = null;            // the next read, or the wait for an answer
var burst = false;           // reads are under way for a key
var keyAt = 0;
var unshown = false;         // a key has come since a level was last handed on
var shown = '';              // the level and mute last handed on
var quietUntil = 0;
var quietTarget = null;      // the soundbar that did not answer
var lastLevel = -1;
var lastMuted = false;
var confirmed = -1;          // the level the soundbar last told of, without the presses it has yet to answer
var pendingLevel = -1;       // a level to set, and then steps to take from it, not yet sent
var pendingDelta = 0;
/** @type {(function(): void) | null} */
var onKey = null;            // told of the TV's volume keys while another source is followed
/** @type {boolean | null} */
var pendingMute = null;      // sent before either
var writing = false;
var writeCbs = [];           // told once the next write of the level is answered
var muteCbs = [];            // and of the mute
var followed = null;         // the soundbar the levels here are of
var lastDirectCmdMs = 0;
var justWoke = false;        // nothing has been answered since the TV woke
var asleep = false;          // the TV is in standby
// Bumped as a read ends or is given up on: a late answer is dropped.
var gen = 0;
// The same for writes, which a read must not cut short.
var writeGen = 0;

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

// A receiver with only single-step commands cannot batch a held key or
// predict its level. Keep at most one more step, never replay a failed write.
// A mute press takes priority over repeats and needs the actual mute state.
function relativeKeys(send, settled, lost) {
  var busy = false, next = null, stopped = false;
  function key(dir) {
    if (stopped) return;
    if (busy) {
      if (next !== 0) next = dir;
      return;
    }
    busy = true;
    send(dir, function (ok) {
      if (stopped) return;
      busy = false;
      if (!ok) { stopped = true; return lost(); }
      if (next === null) return settled();
      var queued = next;
      next = null;
      key(queued);
    });
  }
  return { key: key, stop: function () { stopped = true; } };
}

function audioMessage(r) {
  var now = r && r.returnValue !== false && r.volumeStatus;
  if (!now) return;
  var before = last;
  last = now;
  // The first message is the state as it was, not a key.
  if (!before) {
    if (!onKey) readFirst();
    return;
  }
  if (!isKey(before, now, String(now.cause || r.cause || ''))) return;
  if (onKey) onKey();
  else keyPressed();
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

function dropWrites() {
  writeGen++;
  pendingLevel = -1;
  pendingDelta = 0;
  pendingMute = null;
  writing = false;
  answerWrites(writeCbs.splice(0).concat(muteCbs.splice(0)), false);
}

function answerWrites(cbs, ok) {
  cbs.forEach(function (cb) { cb({ ok: ok, level: lastLevel }); });
}

function isQuiet(target) {
  return !!target && target === quietTarget && util.monotonicMs() < quietUntil;
}

// Whether a paired soundbar can be asked now: signed in, and not given up on.
function isReady(target) {
  if (!target || isQuiet(target)) return false;
  var driver = driverFor(target);
  return !driver.ready || driver.ready(target);
}

// Left alone for a while, for another source to take over. False where a write under way is to say so itself.
function giveUp() {
  var target = targetFn();
  if (!target || writing || writesWait()) return false;
  leaveAlone(target);
  return true;
}

function writesWait() {
  return pendingLevel >= 0 || pendingDelta !== 0 || pendingMute !== null;
}

function directBusy() {
  return (util.monotonicMs() - lastDirectCmdMs < DIRECT_BUSY_MS) || writing || writesWait();
}

// A level, a mute (null where not told) or both, from a read or an event. quiet: not a change, so not drawn.
function applyUpdate(level, muted, quiet) {
  if (directBusy()) return;
  if (typeof muted === 'boolean') lastMuted = muted;
  if (level >= 0 && level <= 100) lastLevel = confirmed = level;
  if (lastLevel < 0) return;
  if (!quiet) return handOn({ level: lastLevel, muted: lastMuted });
  // A key's own reads are under way, and draw it.
  if (burst || !onLevel) return;
  shown = levelKey(lastLevel, lastMuted);
  onLevel({ level: lastLevel, muted: lastMuted, quiet: true });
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
  if (!shown) readQuietly();
}

function readQuietly() {
  var target = targetFn();
  if (!target || burst) return;
  var mine = ++gen;
  var commandAt = lastDirectCmdMs;
  driverFor(target).volume(target, function (err, r) {
    // A press since makes it a level from before that press.
    if (mine !== gen || err || commandAt !== lastDirectCmdMs || target !== targetFn() || !onLevel) return;
    applyUpdate(r.level, r.muted, true);
  });
}

function leaveAlone(target) {
  quietTarget = target;
  quietUntil = util.monotonicMs() + RETRY_MS;
}

function noAnswer(target) {
  endReads();
  leaveAlone(target);
  dropWrites();
  unshown = false;
  shown = '';
  lastLevel = -1;
  lastMuted = false;
  var known = target === targetFn() ? confirmed : -1;
  confirmed = -1;
  if (onLevel) onLevel({ level: -1, muted: false, confirmed: known });
}

function read() {
  var target = targetFn();
  if (!target) return endReads();
  var mine = ++gen;
  wait(function () { noAnswer(target); }, ANSWER_MS);
  driverFor(target).volume(target, function (err, r) {
    if (mine !== gen) return;
    if (err) return noAnswer(target);
    // Another soundbar was paired meanwhile: the next read asks that one.
    if (target === targetFn()) applyUpdate(r.level, r.muted, false);
    if (mine !== gen) return; // stopped by what the level was handed to
    if (util.monotonicMs() - keyAt >= SETTLE_MS) return endReads();
    wait(read, READ_MS);
  });
}

// Whether the soundbar answers, before the volume is taken back from the CEC log. cb(ok).
function check(cb) {
  var target = targetFn();
  if (!target || isQuiet(target)) return cb(false);
  driverFor(target).volume(target, function (err) {
    if (err) leaveAlone(target);
    cb(!err && target === targetFn());
  });
}

// The first write after the TV wakes can go before its network is back: made once more.
// Where the first did arrive, only its answer lost, a step counts twice: by MAX_STEP at most.
function retried(target, send, done) {
  var mine = writeGen;
  send(function (err, r) {
    if (!err || !justWoke || mine !== writeGen || target !== targetFn()) return done(err, r);
    justWoke = false;
    send(done);
  });
}

// The next write: the mute, then the level asked for last, and else the steps since, as many as go in one.
function sendNext(target, done) {
  if (pendingMute !== null) {
    var muted = pendingMute;
    pendingMute = null;
    return retried(target, function (cb) { driverFor(target).setMute(target, muted, cb); }, done);
  }
  if (pendingLevel >= 0) {
    var level = pendingLevel;
    pendingLevel = -1;
    return retried(target, function (cb) { driverFor(target).setVolume(target, level, cb); }, done);
  }
  var batch = Math.max(-MAX_STEP, Math.min(MAX_STEP, pendingDelta));
  pendingDelta -= batch;
  retried(target, function (cb) { driverFor(target).setRelativeVolume(target, batch, cb); }, done);
}

function flushWrites(target) {
  if (writing || !writesWait()) return;
  writing = true;
  var mine = writeGen;
  var cbs = (pendingMute !== null ? muteCbs : writeCbs).splice(0);
  sendNext(target, function (err, r) {
    if (mine !== writeGen) return answerWrites(cbs, false);
    writing = false;
    justWoke = false;
    if (err || target !== targetFn()) {
      noAnswer(target);
      return answerWrites(cbs, false);
    }
    if (r && typeof r.level === 'number') confirmed = r.level;
    if (!writesWait() && r && typeof r.level === 'number') {
      lastLevel = r.level;
      handOn({ level: lastLevel, muted: lastMuted });
    }
    // Opposite queued steps can cancel out, leaving no next write to answer them.
    if (!writesWait() && writeCbs.length) cbs = cbs.concat(writeCbs.splice(0));
    answerWrites(cbs, true);
    flushWrites(target);
  });
}

// The paired soundbar where a write can go to it now, or null.
function writable() {
  var target = targetFn();
  return target && isReady(target) ? target : null;
}

// The level as it will be, drawn at once. One not known yet waits for the soundbar's answer.
function showExpected(level) {
  lastDirectCmdMs = util.monotonicMs();
  unshown = true;
  if (level < 0) return;
  lastLevel = level;
  handOn({ level: lastLevel, muted: lastMuted });
}

// Steps the soundbar's volume, by MAX_STEP at most. cb({ ok, level }) once it answers.
function step(delta, cb) {
  cb = cb || function () {};
  var target = writable();
  if (!target) return cb({ ok: false });
  var by = Math.max(-MAX_STEP, Math.min(MAX_STEP, Math.round(Number(delta) || 0)));
  if (by === 0) return cb({ ok: true, level: lastLevel });
  pendingDelta = Math.max(-100, Math.min(100, pendingDelta + by));
  writeCbs.push(cb);
  // A muted soundbar is heard again at a step, as with the remote's own keys.
  if (lastMuted) queueMute(false);
  showExpected(lastLevel < 0 ? -1 : Math.max(0, Math.min(100, lastLevel + by)));
  flushWrites(target);
}

// Sets the soundbar's volume, 0 to 100. unmute: a muted one is heard again, as at a step. cb({ ok, level }) once it answers.
/** @param {boolean} [unmute] */
function setVolume(level, cb, unmute) {
  cb = cb || function () {};
  var target = writable();
  if (!target) return cb({ ok: false });
  pendingLevel = Math.max(0, Math.min(100, Math.round(Number(level) || 0)));
  pendingDelta = 0;
  writeCbs.push(cb);
  if (unmute && lastMuted) queueMute(false);
  showExpected(pendingLevel);
  flushWrites(target);
}

function queueMute(muted) {
  lastMuted = muted;
  pendingMute = muted;
}

function setMute(muted, cb) {
  cb = cb || function () {};
  var target = writable();
  if (!target) return cb({ ok: false });
  queueMute(!!muted);
  muteCbs.push(cb);
  showExpected(lastLevel);
  flushWrites(target);
}

function levelKey(level, muted) {
  return level + (muted ? ' muted' : '');
}

// A level that changed, or the same one after another key, which keeps the bar on the screen.
function handOn(r) {
  var key = levelKey(r.level, r.muted);
  if (key === shown && !unshown) return;
  shown = key;
  unshown = false;
  if (onLevel) onLevel(r);
}

// opts.driverFor(target): the driver of the soundbar's make,
// opts.subscription: luna.Subscription, opts.target(): the paired soundbar, or null.
function init(opts) {
  stop();
  driverFor = opts.driverFor;
  SubscriptionCtor = opts.subscription;
  targetFn = opts.target;
  quietUntil = 0;
  quietTarget = null;
  followed = null;
  forgetLevel();
  justWoke = false;
  asleep = false;
  lastDirectCmdMs = 0;
}

function forgetLevel() {
  lastLevel = -1;
  lastMuted = false;
  confirmed = -1;
}

// The TV's picture came on. Events sent while it was suspended are lost, so the level is
// read, and subscribed to again, which tells it too where the network is not back for the read.
function woke() {
  justWoke = true;
  asleep = false;
  if (!onLevel) return;
  if (eventSub) eventSub.reconnect();
  readQuietly();
}

// The soundbar can be asked again before the wait is out, as once its sign-in is renewed.
function retryNow() {
  quietUntil = 0;
  if (!onLevel || asleep) return;
  if (eventSub) eventSub.reconnect();
  readQuietly();
}

// What one of the TV's keys moves the soundbar by over CEC.
function cecStep() {
  var target = targetFn();
  return target ? driverFor(target).cecStep : 1;
}

// Whether the TV is on. In standby the soundbar cannot reach it, so the events are given up until it is on again.
function powerChanged(on) {
  if (asleep === !on) return;
  asleep = !on;
  if (!eventSub) return;
  if (on) eventSub.reconnect();
  else eventSub.pause();
}

function sameSoundbar(a, b) {
  return !!a && !!b && a.host === b.host && a.id === b.id && a.pairing === b.pairing;
}

// Whether another soundbar was paired since start().
function targetChanged() {
  return !!onLevel && !sameSoundbar(followed, targetFn());
}

// The soundbar paired, { host, id }, or null.
function target() {
  return targetFn();
}

function followAudio() {
  sub = new SubscriptionCtor('com.webos.service.audio/master/getVolume', { subscribe: true }, null,
    { message: audioMessage, close: function () { last = null; } });
  sub.start();
}

/*
 * cb() for each volume key of the TV's while another source gives the levels,
 * null to stop. A soundbar that reports nothing over CEC would otherwise never
 * be asked again.
 */
function watchKeys(cb) {
  if (!cb && !onKey) return;
  if (cb && onKey) { onKey = cb; return; }
  stop();
  if (!cb) return;
  onKey = cb;
  followAudio();
}

// opts.onLevel({ level, muted }) for each level read; a level of -1 where the soundbar did not answer,
// with confirmed the level it last told of, or -1.
function start(opts) {
  stop();
  onLevel = opts.onLevel;
  var onGone = opts.onGone || function () {};
  shown = '';
  followAudio();
  var curTarget = targetFn();
  if (!sameSoundbar(followed, curTarget)) forgetLevel();
  followed = curTarget;
  var driver = curTarget && driverFor(curTarget);
  if (driver && driver.subscribe) {
    eventSub = driver.subscribe(curTarget, function (ev) {
      if (sameSoundbar(targetFn(), curTarget)) applyUpdate(ev.level, ev.muted, ev.initial);
    }, function () {
      if (onLevel && !asleep && sameSoundbar(targetFn(), curTarget)) onGone();
    });
    if (asleep) eventSub.pause();
  }
}

function stop() {
  endReads();
  onLevel = null;
  onKey = null;
  dropWrites();
  last = null;
  if (sub) { sub.stop(); sub = null; }
  if (eventSub) { eventSub.stop(); eventSub = null; }
}

module.exports = {
  isKey: isKey,
  relativeKeys: relativeKeys,
  init: init,
  start: start,
  stop: stop,
  target: target,
  targetChanged: targetChanged,
  check: check,
  step: step,
  setVolume: setVolume,
  setMute: setMute,
  woke: woke,
  retryNow: retryNow,
  isReady: function () { return isReady(targetFn()); },
  giveUp: giveUp,
  watchKeys: watchKeys,
  cecStep: cecStep,
  powerChanged: powerChanged,
  isQuiet: function () { return isQuiet(targetFn()); },
  MAX_STEP: MAX_STEP,
  ANSWER_MS: ANSWER_MS,
  RETRY_MS: RETRY_MS
};
