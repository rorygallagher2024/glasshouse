'use strict';

var fs = require('fs');
var childProcess = require('child_process');
var levels = require('./ceclevel');
var now = require('./util').monotonicMs;
var executable = __dirname + '/../bin/cecvolume';
var launch, session, pathsReady, probe, changed;
/*
 * Each loss of the reader takes the volume bar away and each new probe brings
 * it back. One that starts and soon stops is tried again after a minute three
 * times, then after twice as long each time, up to an hour.
 */
var RETRY_MS = 60000;
var RETRY_MAX_MS = 3600000;
var INITIAL_QUIET_MS = 5000;
var QUICK_FAILURES = 3;
var failures = 0;            // in a row, each within RETRY_MS of its start
var mode = '', checking = false, retryAt = 0, watchTimer = null, generation = 0;

function prepare() {
  // The IPK installer can leave payload files without execute permission.
  try { fs.chmodSync(executable, parseInt('755', 8)); } catch (e) {}
}

function init(opts) {
  stop();
  generation++;
  if (watchTimer) clearInterval(watchTimer);
  mode = '';
  checking = false;
  retryAt = 0;
  failures = 0;
  changed = opts.changed || function () {};
  launch = opts.launch || function (args) {
    return childProcess.spawn(executable, args, {stdio: ['pipe', 'pipe', 'ignore']});
  };
  probe = opts.probe || function (done) {
    prepare();
    childProcess.execFile(executable, ['--probe'], {timeout: 2000, maxBuffer: 1024}, function (err, output) {
      done(err ? '' : String(output));
    });
  };
  pathsReady = opts.pathsReady || function () {
    return fs.existsSync(executable) && fs.existsSync('/dev/cec0');
  };
}

function setMode(next) {
  if (next === mode) return;
  mode = next;
  if (!mode) stop();
  changed();
}

// The device node and LG's log can both appear late during boot. Cache a
// successful probe until the node disappears or the running helper fails.
function detect() {
  if (checking) return;
  if (!pathsReady()) {
    retryAt = 0;
    failures = 0;
    return setMode('');
  }
  if (mode || now() < retryAt) return;
  checking = true;
  var current = generation;
  function result(value) {
    if (current !== generation || !checking) return;
    checking = false;
    if ((value === 'R' || value === 'Q') && pathsReady()) setMode(value);
    else retryAt = now() + RETRY_MS;
  }
  try { probe(result); } catch (e) { result(''); }
}

function watch(hasLog) {
  var log = hasLog();
  if (!log) detect();
  watchTimer = setInterval(function () {
    var found = hasLog();
    if (log !== found) {
      log = found;
      changed();
    }
    if (!found) detect();
  }, 10000);
  if (watchTimer.unref) watchTimer.unref();
}

function available() { return !!mode; }

// A C1 can merge two taps before User Control Released (~275 ms after
// the last press). The receiver's level can arrive much later, even mid-hold.
function paceVolumeStep(send, done) {
  var s = session;
  if (!s || !s.releases) return send();
  if (s.queue.length >= 4) return done({ok: false, skipped: true});
  var item = {send: send, done: done, expiry: null};
  s.queue.push(item);
  // A held physical key must not leave requests pending indefinitely.
  item.expiry = setTimeout(function () {
    var index = s.queue.indexOf(item);
    if (index < 0) return;
    s.queue.splice(index, 1);
    done({ok: false});
  }, 2000);
  if (!s.timer) advance(s);
}

function waitForRelease(s) {
  clearTimeout(s.timer);
  // Missing press or release: allow the next tap, never resend the last one.
  s.timer = setTimeout(function () { advance(s); }, 700);
}

function advance(s) {
  if (s !== session) return;
  clearTimeout(s.timer);
  s.timer = null;
  s.pressed = false;
  var item = s.queue.shift();
  if (!item) return;
  clearTimeout(item.expiry);
  waitForRelease(s);
  item.send();
}

function stop() {
  var s = session;
  session = null;
  if (!s) return;
  clearTimeout(s.timer);
  s.queue.splice(0).forEach(function (item) {
    clearTimeout(item.expiry);
    item.done({ok: false});
  });
  s.tracker.stop();
  s.child.stdin.end();
}

function unavailable(ranMs) {
  failures = ranMs < RETRY_MS ? failures + 1 : 1;
  retryAt = now() + Math.min(RETRY_MAX_MS, RETRY_MS * Math.pow(2, Math.max(0, failures - QUICK_FAILURES)));
  setMode('');
}

function start(opts) {
  stop();
  if (!available()) return;
  var child;
  var initial = mode === 'Q';
  try { child = launch(initial ? ['--initial'] : []); } catch (e) { return unavailable(0); }
  var started = now();
  var s = session = {child: child, tracker: levels.create(opts), lastStatus: -1,
    releases: false, pressed: false, timer: null, queue: []};
  function failed() {
    if (session === s) unavailable(now() - started);
  }
  child.on('error', failed);
  child.on('exit', failed);
  child.stdin.on('error', failed);
  child.stdout.on('error', failed);
  // A pipe read can split the helper's two-byte records.
  var kind = '';
  child.stdout.on('data', function (chunk) {
    for (var i = 0; i < chunk.length && session === s; i++) {
      if (!kind) kind = String.fromCharCode(chunk[i]);
      else {
        var r = kind === 'K' ? levels.key(chunk[i]) : kind === 'L' ? levels.status(chunk[i]) : null;
        if (kind === 'P') s.releases = true;
        // Only the first press while waiting for a dispatched step can belong to it.
        var paced = !!s.timer && !s.pressed && kind === 'K';
        if (s.releases && r && kind === 'K') {
          s.pressed = true;
          waitForRelease(s);
        }
        if (kind === 'R' && s.pressed) advance(s);
        if (r && kind === 'L' && initial) {
          // A change before the first report is indistinguishable from the initial level.
          // The status byte includes both level and mute.
          if (!s.tracker.keySeen() && now() - started < INITIAL_QUIET_MS &&
              (s.lastStatus === -1 || s.lastStatus === chunk[i])) r.quiet = true;
          s.lastStatus = chunk[i];
        }
        kind = '';
        if (r) s.tracker.receive(r, paced);
      }
    }
  });
}

module.exports = {paceVolumeStep: paceVolumeStep, init: init, watch: watch, detect: detect, available: available, start: start, stop: stop,
  keySeen: function () { return !!session && session.tracker.keySeen(); }};
