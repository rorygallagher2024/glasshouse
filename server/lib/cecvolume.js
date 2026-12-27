/*
 * lib/cecvolume.js - an external speaker's volume, read from the TV's own log of
 * HDMI-CEC messages
 *
 * Over ARC, LG's volume bar shows only the level the receiver or soundbar first
 * reported, though the speaker reports each change: a <Report Audio Status>
 * (opcode 0x7A) to the TV, which LG's CEC service writes to its message log as
 *
 *   [CECMSG] TM403901 RX507A1B
 *
 * (received, from 5, the audio system, to 0, the TV; the operand's low 7 bits
 * the level, 0x1B = 27, its top bit mute). This module follows that log and
 * hands each level on, for the remote key filter's bar to draw. Seen on a C4
 * (webOS 10.3.1) with a JBL MA710.
 *
 * Between reports the TV's own volume keys move the level, by the receiver's
 * step: 1 on a JBL MA710, but 0.5 on a Denon AVR-X1300W, which still reports
 * whole numbers. The step is learned from how far the reports move for the
 * keys sent between them, and the level is kept to the half step. A key's
 * level is handed on only once STEP_WAIT_MS pass with no report, so a
 * receiver that reports at once is shown as it reports, and one press is not
 * shown a step ahead and then put back. While stepping, the level shown never
 * passes what the keys have moved it from the last report, rounded towards it.
 *
 * The log is followed by fs.watch, so a level arrives as it is written, with a
 * poll every POLL_MS as the backstop where a watch is missing or has stopped.
 * LG rotates the log: a new file (another inode) or one shorter than what has
 * been read is read again from its start, and the old one is let go. At the
 * start only what is written from then on is handed on. The log's end is read
 * first, quietly, for the level and the step: a Sonos Arc (a G3, webOS 11.2)
 * reports its level as the TV starts, before Glasshouse is up, and answered the
 * first keys only 7 to 28 s later.
 *
 * The same Arc reported one of five presses of Mute, so the TV's own Mute key
 * turns the mute over, and the next report corrects it. A volume key ends it.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var util = require('./util');

var LOG_PATHS = ['/tmp/var/log/cecmessages', '/var/log/cecmessages'];
var POLL_MS = 1000;
// How long a volume key's level waits for the receiver's own report before it is shown.
var STEP_WAIT_MS = 250;
// The steps a receiver is taken to have: the learned one is the nearest of these.
var STEPS = [0.5, 1, 2];
// Keys counted towards the step before the count is halved, so a change of receiver is learned again.
var LEARN_KEYS = 40;
// Keys counted before a step is taken from them.
var LEARN_FROM = 4;
var MAX_READ = 65536;
// How much of the log's end is looked through at the start for the level: about half an hour on a G3.
var START_READ = 262144;
// Where each key is shown at once: a report behind what is shown, in the way
// the keys are going, answers a key already passed, and is held back until
// SETTLE_MS after the last key or report, when the last report is shown.
var SETTLE_MS = 700;
// A received <Report Audio Status> to the TV (0) or to all (F): RX, from, to, 7A, the status byte.
var REPORT_RE = /\[CECMSG\] TM\d+ RX[0-9A-F]([0F])7A([0-9A-F]{2})/i;
// The TV's <User Control Pressed> Volume Up (41) or Down (42) to the audio system (5).
var KEY_RE = /\[CECMSG\] TM\d+ TX0544(4[12])\b/i;
// The same for Mute (43), sent again while it is held, and the <User Control Released> that ends any key.
var MUTE_RE = /\[CECMSG\] TM\d+ TX054443\b/i;
var RELEASE_RE = /\[CECMSG\] TM\d+ TX0545\b/i;

var path = null;
// Following, from start to stop; the log is looked for at each poll while there is none.
var following = false;
var onLevel = null;
var current = -1;            // the level last reported, stepped by the TV's volume keys since; -1 not known
var reported = -1;           // the level last reported; -1 not known
var keys = 0;                // volume keys sent since that report, up less down
var muted = false;           // as last reported, turned over by the TV's Mute key since
var muteHeld = false;        // Mute is down: sent again until its release, it is still one press
var replaying = false;       // reading what the log held before the start: nothing is handed on
var keySeen = false;         // the TV has logged sending a volume or Mute key since the start
var stepSize = 1;            // how far the receiver moves for one key, as learned
var stepKnown = false;       // the step was given at the start, and is not learned
var learnKeys = 0;           // keys and levels moved over the reports learned from
var learnMoved = 0;
var stepWaitMs = STEP_WAIT_MS;
var learnedWaitMs = STEP_WAIT_MS; // the same wait once the step has been learned, unless given
var stepTimer = null;
var settleTimer = null;
var settleMs = SETTLE_MS;
var lastShown = -1;        // the level last handed on
var shownMuted = false;    // and whether as muted
var lastDir = 0;           // the way the last key went, 1 or -1
var ino = -1;
var pos = 0;
var partial = '';
var watcher = null;
var pollTimer = null;
var reading = false;
var again = false;
// Bumped by each start and stop: a read still running from before is dropped when it answers.
var gen = 0;

/*
 * A log line's level, { level, muted }; a step, { step: 1 | -1 }, for a volume
 * key the TV sends the audio system; { mute: true } for its Mute key and
 * { release: true } for a key's release; or null. A held key is sent about every
 * 0.22 s and the receiver steps once for each, but reports its level only now
 * and then (a JBL MA710 went from 21 to 42 with no report between), so the
 * steps fill the gaps. A report's 0x7F is "unknown", which some receivers send
 * while starting, and 101 to 126 are reserved: neither is a level.
 */
function parseLine(line) {
  var k = KEY_RE.exec(line);
  if (k) return { step: k[1] === '41' ? 1 : -1 };
  if (MUTE_RE.test(line)) return { mute: true };
  if (RELEASE_RE.test(line)) return { release: true };
  var m = REPORT_RE.exec(line);
  if (!m) return null;
  var b = parseInt(m[2], 16);
  if ((b & 0x7F) > 100) return null;
  return { level: b & 0x7F, muted: (b & 0x80) !== 0 };
}

function findLog() {
  for (var i = 0; i < LOG_PATHS.length; i++) {
    try { if (fs.statSync(LOG_PATHS[i]).isFile()) return LOG_PATHS[i]; } catch (e) { /* not here */ }
  }
  return null;
}

function unwatch() {
  if (watcher) { try { watcher.close(); } catch (e) {} watcher = null; }
}

function watch() {
  unwatch();
  try {
    watcher = fs.watch(path, { persistent: false }, function () { read(); });
    watcher.on('error', unwatch);
  } catch (e) { watcher = null; }
}

/*
 * Learns the receiver's step from a report: the levels moved since the last
 * one, the way the keys sent between them went, over the keys, summed over
 * every report that followed keys. One key alone says little (a half step may
 * report as no move, or a whole one), and a report sent while a held key is
 * still being answered reads short, the rest showing in the next report: the
 * sums even both out. Reports at either end of the scale, where the receiver
 * could not move, are left out. Taken once LEARN_FROM keys have been counted.
 */
function learn(level) {
  if (stepKnown) return;
  if (reported < 0 || !keys) return;
  if (level === 0 || level === 100 || reported === 0 || reported === 100) return;
  learnKeys += Math.abs(keys);
  learnMoved += keys > 0 ? level - reported : reported - level;
  if (learnKeys < LEARN_FROM) return;
  var ratio = learnMoved / learnKeys;
  var best = STEPS[0];
  for (var i = 1; i < STEPS.length; i++) {
    if (Math.abs(STEPS[i] - ratio) < Math.abs(best - ratio)) best = STEPS[i];
  }
  stepSize = best;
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

function emit(level) {
  lastShown = level;
  shownMuted = muted;
  if (onLevel) onLevel({ level: level, muted: muted });
}

// The TV's Mute key: shown at once, as the sound system may not report it.
function muteKey() {
  if (muteHeld) return;
  muteHeld = true;
  keySeen = true;
  muted = !muted;
  if (replaying || reported < 0) return;
  cancelStep();
  lastShown = shownLevel();
  shownMuted = muted;
  if (onLevel) onLevel({ level: lastShown, muted: muted, muteKey: true });
}

// The keys have stopped: the receiver's last report is what it is at.
function settle() {
  settleTimer = null;
  if (reported < 0) return;
  current = reported;
  keys = 0;
  if (reported !== lastShown) emit(reported);
}

function armSettle() {
  cancelSettle();
  settleTimer = setTimeout(settle, settleMs);
  if (settleTimer.unref) settleTimer.unref();
}

function showStep() {
  stepTimer = null;
  if (!keys || reported < 0) return;
  emit(shownLevel());
}

function stepLearned() {
  return stepKnown || learnKeys >= LEARN_FROM;
}

function lines(text) {
  text = partial + text;
  var parts = text.split('\n');
  partial = parts.pop();
  if (partial.length > MAX_READ) partial = '';
  for (var i = 0; i < parts.length; i++) {
    var r = parseLine(parts[i]);
    if (!r) continue;
    if (r.release) { muteHeld = false; continue; }
    if (r.mute) { muteKey(); continue; }
    if (r.step) {
      keySeen = true;
      muted = false;
      // Only from a level reported first; the next report corrects any drift.
      if (reported < 0) continue;
      keys += r.step;
      lastDir = r.step;
      current = Math.max(0, Math.min(100, current + r.step * stepSize));
      if (replaying) continue;
      // A learned step is the receiver's own, so its level can be shown without the wait where asked.
      var wait = stepLearned() ? learnedWaitMs : stepWaitMs;
      if (wait <= 0) {
        // Each key, one back to the reported level among them, which the timer has no need to show.
        cancelStep();
        if (settleTimer) armSettle();
        emit(shownLevel());
      } else if (!stepTimer) {
        stepTimer = setTimeout(showStep, wait);
        if (stepTimer.unref) stepTimer.unref();
      }
      continue;
    }
    // Where the step is known each key shows by itself, so a report of what is shown is no news:
    // a Sonos Beam's can come after the bar has closed, and opened it again.
    var repeats = stepKnown && !stepTimer && r.level === lastShown && r.muted === shownMuted;
    cancelStep();
    muted = r.muted;
    var immediate = !replaying && stepLearned() && learnedWaitMs <= 0;
    if (immediate && !r.muted && keys && lastShown >= 0 && (lastShown - r.level) * lastDir > 0) {
      // Behind the keys already shown: the bar does not go back. The keys it
      // has not answered yet are counted from it, to the level shown. Nothing
      // is learned from it: it answers fewer keys than were sent.
      reported = r.level;
      current = lastShown;
      keys = Math.round((lastShown - r.level) / stepSize);
      // Where the step is known the keys tell the level, not a wait: a Sonos Beam can report
      // the level before a key as it comes, and the one after it only 15 s later.
      if (!stepKnown) armSettle();
      continue;
    }
    learn(r.level);
    cancelSettle();
    reported = r.level;
    current = r.level;
    keys = 0;
    if (!replaying && !repeats) emit(r.level);
    lastShown = r.level;
  }
}

// The level, mute and step from what the log already holds, up to pos, with nothing handed on.
function replay() {
  var fd = null, from = Math.max(0, pos - START_READ);
  replaying = true;
  try {
    fd = fs.openSync(path, 'r');
    var buf = util.allocBuffer(pos - from);
    var n = pos > from ? fs.readSync(fd, buf, 0, pos - from, from) : 0;
    lines(buf.toString('utf8', 0, n));
  } catch (e) { /* the next report gives the level */ }
  if (fd !== null) { try { fs.closeSync(fd); } catch (e2) {} }
  replaying = false;
  muteHeld = false;
  keySeen = false;
}

// Reads what has been added since the last read, one read at a time.
function read() {
  if (!path && following) {
    // Not written yet when the server started at boot: read from its start once it is.
    path = findLog();
    if (path) { ino = -1; pos = 0; partial = ''; }
  }
  if (!path) return;
  if (reading) { again = true; return; }
  reading = true;
  var g = gen;
  fs.stat(path, function (err, st) {
    if (g !== gen) return;
    if (err) return done();
    if (st.ino !== ino || st.size < pos) {
      // Rotated: the new file from its start, watched afresh.
      ino = st.ino;
      pos = 0;
      partial = '';
      watch();
    }
    if (st.size <= pos) return done();
    var len = Math.min(st.size - pos, MAX_READ);
    fs.open(path, 'r', function (oerr, fd) {
      if (g !== gen) { if (!oerr) fs.close(fd, function () {}); return; }
      if (oerr) return done();
      var buf = util.allocBuffer(len);
      fs.read(fd, buf, 0, len, pos, function (rerr, n) {
        fs.close(fd, function () {});
        if (g !== gen) return;
        if (!rerr && n > 0) {
          pos += n;
          lines(buf.toString('utf8', 0, n));
        }
        done();
      });
    });
  });
  function done() {
    reading = false;
    if (again) { again = false; read(); }
  }
}

/*
 * opts.onLevel({ level, muted }) for each report and volume key, with muteKey:
 * true for one the TV's Mute key gave, opts.path the log to follow,
 * opts.stepWaitMs how long a key's level waits for a report (STEP_WAIT_MS),
 * opts.learnedWaitMs the same once the receiver's step is learned (0 shows
 * each key at once; the same wait unless given), opts.settleMs how long after the
 * last key a report behind it is shown (SETTLE_MS), opts.from { level, step, muted }
 * where they are known already, so that keys show before the first report
 * (the TV's own by default). Returns whether there is a log to follow now;
 * where there is none, it is looked for again at each poll.
 */
function start(opts) {
  opts = opts || {};
  stop();
  onLevel = typeof opts.onLevel === 'function' ? opts.onLevel : null;
  path = opts.path || findLog();
  following = true;
  partial = '';
  current = -1;
  reported = -1;
  keys = 0;
  muted = false;
  muteHeld = false;
  keySeen = false;
  stepSize = 1;
  learnKeys = 0;
  learnMoved = 0;
  stepKnown = !!opts.from;
  if (opts.from) {
    reported = current = opts.from.level;
    stepSize = opts.from.step;
    muted = !!opts.from.muted;
  }
  stepWaitMs = typeof opts.stepWaitMs === 'number' ? opts.stepWaitMs : STEP_WAIT_MS;
  settleMs = opts.settleMs || SETTLE_MS;
  lastShown = -1;
  shownMuted = false;
  lastDir = 0;
  learnedWaitMs = typeof opts.learnedWaitMs === 'number' ? opts.learnedWaitMs : stepWaitMs;
  pollTimer = setInterval(read, opts.pollMs || POLL_MS);
  if (pollTimer.unref) pollTimer.unref();
  if (!path) return false;
  try {
    var st = fs.statSync(path);
    ino = st.ino;
    pos = st.size;
  } catch (e) {
    ino = -1;
    pos = 0;
  }
  // What the log holds is older than a level given.
  if (!opts.from) replay();
  watch();
  return true;
}

function stop() {
  gen++;
  following = false;
  unwatch();
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  cancelStep();
  cancelSettle();
  path = null;
  reading = false;
  again = false;
}

module.exports = {
  start: start,
  stop: stop,
  read: read,
  parseLine: parseLine,
  // Whether this TV keeps the CEC log at all: webOS 4 (a B8) and 5 (a CX) do not.
  hasLog: function () { return !!findLog(); },
  // Whether the TV logs the volume keys it sends the sound system: without
  // them a level already reported cannot follow a press (lib/volumeoverlay.js).
  keySeen: function () { return keySeen; },
  // The step learned, for tests.
  stepSize: function () { return stepSize; },
  LOG_PATHS: LOG_PATHS
};
