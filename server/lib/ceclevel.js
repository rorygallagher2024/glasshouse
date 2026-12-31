/*
 * The level the Linux monitor (lib/cecdevice.js) gives between reports. A
 * Bose Soundbar 700 answers a key only after some 920 ms, so a report can be
 * several keys behind the bar. LG's log keeps its own estimate, in
 * lib/cecvolume.js.
 */
'use strict';

// How long a volume key's level waits for the receiver's own report before it is shown.
var STEP_WAIT_MS = 250;
// The steps a receiver is taken to have: the learned one is the nearest of these.
var STEPS = [0.5, 1, 2];
// Keys counted towards the step before the count is halved, so a change of receiver is learned again.
var LEARN_KEYS = 40;
// Keys counted before a step is taken from them.
var LEARN_FROM = 4;
// A delayed report behind the last displayed step, in the way
// the keys are going, answers a key already passed, and is held back until
// SETTLE_MS after the last key or report, when the last report is shown.
var SETTLE_MS = 700;

function status(value) {
  // 0x7f means unknown. Levels 101 to 126 are reserved.
  if ((value & 127) > 100) return null;
  return { level: value & 127, muted: !!(value & 128) };
}

function key(code) {
  if (code === 0x41) return { step: 1 };
  if (code === 0x42) return { step: -1 };
  return null;
}

function create(opts) {
  var onLevel = typeof opts.onLevel === 'function' ? opts.onLevel : null;
  var current = -1;            // the level last reported, stepped by the TV's volume keys since; -1 not known
  var reported = -1;           // the level last reported; -1 not known
  var keys = 0;                // volume keys sent since that report, up less down
  var presses = 0;             // actual key frames, including changes of direction
  var startLevel = -1;        // before any delayed reports changed the display estimate
  var heldReports = 0;
  var unmoved = 0;             // held reports in a row that gave the same level
  var keySeen = false;         // the TV has sent a volume key since the start
  var stepSize = 1;            // how far the receiver moves for one key, as learned
  var learnKeys = 0;           // keys and levels moved over the reports learned from
  var learnMoved = 0;
  var doubleSteps = 0;
  var stepWaitMs = typeof opts.stepWaitMs === 'number' ? opts.stepWaitMs : STEP_WAIT_MS;
  var learnedWaitMs = typeof opts.learnedWaitMs === 'number' ? opts.learnedWaitMs : stepWaitMs;
  var stepTimer = null;
  var settleTimer = null;
  var lastShown = -1;        // the level last handed on
  var lastDir = 0;           // the way the last key went, 1 or -1

  /*
   * Learns the receiver's step from a report: the levels moved since the last
   * one, the way the keys sent between them went, over the keys, summed over
   * every report that followed keys. One key alone says little (a half step may
   * report as no move, or a whole one), and a report sent while a held key is
   * still being answered reads short, the rest showing in the next report: the
   * sums even both out. Reports at either end of the scale, where the receiver
   * could not move, are left out. Taken once LEARN_FROM keys have been counted.
   */
  function learn(level, from, steps) {
    if (from < 0 || !steps) return;
    if (level === 0 || level === 100 || from === 0 || from === 100) return;
    var count = Math.abs(steps);
    var moved = steps > 0 ? level - from : from - level;
    // A held key can move 16 levels in eight repeats. Only reports for
    // individual keys can establish that a tap moves two levels.
    if (count !== presses || moved < 0 || moved > Math.max(2, count)) return;
    if (count === 1) doubleSteps = moved === 2 ? doubleSteps + 1 : 0;
    learnKeys += count;
    learnMoved += moved;
    if (learnKeys < LEARN_FROM) return;
    var ratio = learnMoved / learnKeys;
    var best = STEPS[0];
    for (var i = 1; i < STEPS.length; i++) {
      if (Math.abs(STEPS[i] - ratio) < Math.abs(best - ratio)) best = STEPS[i];
    }
    stepSize = best === 2 && doubleSteps < LEARN_FROM ? 1 : best;
    if (learnKeys > LEARN_KEYS) { learnKeys /= 2; learnMoved /= 2; }
  }

  // The level the keys have moved it to, shown no further from the last report than they have moved it in whole steps.
  function shownLevel() {
    var moved = current - reported;
    return reported + (moved > 0 ? Math.floor(moved) : Math.ceil(moved));
  }

  function cancelStep() {
    if (stepTimer) { clearTimeout(stepTimer); stepTimer = null; }
  }

  function cancelSettle() {
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
  }

  function emit(level, muted) {
    lastShown = level;
    if (onLevel) onLevel({ level: level, muted: muted });
  }

  // The keys have stopped: the receiver's last report is what it is at.
  function settle() {
    settleTimer = null;
    if (reported < 0) return;
    // A slow half step can report no change after the bar has already
    // stepped. Count it once the replies settle. A partial hold can look
    // like a half step too, so require a reply for every key.
    if (heldReports === presses) learn(reported, startLevel, lastDir * presses);
    current = reported;
    keys = 0;
    presses = 0;
    if (reported !== lastShown) emit(reported, false);
  }

  function armSettle() {
    cancelSettle();
    settleTimer = setTimeout(settle, SETTLE_MS);
    if (settleTimer.unref) settleTimer.unref();
  }

  function showStep() {
    stepTimer = null;
    if (!keys || reported < 0) return;
    emit(shownLevel(), false);
  }

  /** @param {boolean} [paced] */
  function receive(r, paced) {
    if (r.step) {
      keySeen = true;
      // Only from a level reported first; the next report corrects any drift.
      if (reported < 0) return;
      if (settleTimer) {
        if (lastDir === r.step) armSettle();
        else cancelSettle();
      }
      if (!presses) {
        startLevel = reported;
        heldReports = 0;
        unmoved = 0;
      } else if (lastDir !== r.step) startLevel = -1;
      presses++;
      keys += r.step;
      lastDir = r.step;
      current = Math.max(0, Math.min(100, current + r.step * stepSize));
      // A learned step is the receiver's own, so its level can be shown without the wait where asked.
      var wait = learnKeys >= LEARN_FROM ? learnedWaitMs : stepWaitMs;
      if (paced && learnKeys >= LEARN_FROM && stepSize === 1) wait = 0;
      if (wait <= 0) {
        // Each key, one back to the reported level among them, which the timer has no need to show.
        cancelStep();
        emit(shownLevel(), false);
      } else if (!stepTimer) {
        stepTimer = setTimeout(showStep, wait);
        if (stepTimer.unref) stepTimer.unref();
      }
      return;
    }
    // A one-level reply to a single key can disprove a learned double
    // step. Treating it as a late hold report would keep that step forever.
    var singleStep = presses === 1 && stepSize === 2 && r.level === reported + lastDir;
    // Not late answers to the keys, so shown at once: the level moved against
    // them, by the receiver's own remote, or one key alone did not move it, as
    // at the receiver's loudest.
    var against = startLevel >= 0 && (r.level - reported) * lastDir < 0;
    var noMove = presses === 1 && r.level === reported;
    if (!singleStep && !against && !noMove && !r.muted && keys && lastShown >= 0 && (lastShown - r.level) * lastDir > 0) {
      // Behind the keys already shown: the bar does not go back. The keys it
      // has not answered yet are counted from it, to the level shown. Learn only at settle.
      heldReports++;
      unmoved = r.level === reported ? unmoved + 1 : 0;
      reported = r.level;
      // A held key no longer moves it. Half steps give the same level twice, not three times.
      if (unmoved >= 2) {
        cancelStep();
        current = reported;
        keys = 0;
        armSettle();
        return emit(reported, false);
      }
      // Keep any later keys still waiting for the display timer.
      if (!stepTimer) current = lastShown;
      keys = lastDir * Math.max(1, Math.round(Math.abs(current - r.level) / stepSize));
      armSettle();
      return;
    }
    cancelStep();
    if (!settleTimer && !r.muted) learn(r.level, reported, keys);
    cancelSettle();
    reported = r.level;
    current = r.level;
    keys = 0;
    presses = 0;
    lastShown = r.level;
    if (onLevel) onLevel(r);
  }

  function stop() {
    cancelStep();
    cancelSettle();
    onLevel = null;
  }

  return { receive: receive, stop: stop, keySeen: function () { return keySeen; },
    stepSize: function () { return stepSize; } };
}

module.exports = { create: create, key: key, status: status };
