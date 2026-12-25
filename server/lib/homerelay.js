/**
 * homerelay.js - Runs bin/homerelay (native/homerelay), which takes the Magic
 * Remote's Home button before LG's compositor sees it on webOS 2 and 3, where
 * there are no remote key filters, so Home opens Glasshouse Home without LG's
 * ribbon showing first (#1522).
 *
 * The relay holds "LGE M-RCU - Builtin [0]" and writes every other key into
 * "LGE M-RCU - Builtin [1]". It lets go of the remote if it hears nothing for
 * 2 seconds, so this sends a keepalive every half second; if the server stops,
 * the remote goes back to LG. Three quick Home presses also give it back, and
 * it stays with LG until Glasshouse Home is switched on again or the server
 * restarts, or for 30 seconds where it is Glasshouse Bar's. It runs wherever it can, with nothing to switch on: webOS 2 and 3,
 * Glasshouse Home on, or Glasshouse Bar chosen on webOS 2, and the remote's two
 * devices there.
 *
 * Strict ES5 for Node 0.12.2.
 */

var fs = require('fs');
var path = require('path');
var child_process = require('child_process');

var BIN = path.join(__dirname, '..', 'bin', 'homerelay');
var KEEPALIVE_MS = 500;
var SOURCE = 'LGE M-RCU - Builtin [0]';
var SIBLING = 'LGE M-RCU - Builtin [1]';

// How long to wait before starting again, by the relay's exit code.
var EXIT = {
  10: { why: 'no-remote', retryMs: 10000 },   // no [1]: no Magic Remote paired, or the TV asleep
  11: { why: 'no-remote', retryMs: 10000 },   // no [0]
  12: { why: 'mismatch', retryMs: 0 },        // [0] and [1] differ: never on this TV
  14: { why: 'keys-held', retryMs: 1000 },    // a key was down when it would have grabbed
  17: { why: 'busy', retryMs: 30000 },        // something else holds the remote
  18: { why: 'busy', retryMs: 30000 },        // another relay runs
  25: { why: 'no-remote', retryMs: 10000 },   // the remote went away (standby)
  27: { why: 'released', retryMs: 0 }         // three quick Home presses
};
var RETRY_MS = 2000;
var MAX_QUICK_FAILURES = 5;
// How long three quick presses leave Home with LG while it is Glasshouse Bar's.
var RELEASED_MS = 30000;
var releasedMs = RELEASED_MS;

/** @type {function(boolean): void} */
var onHomeFn = function () {};
var spawnFn = child_process.spawn;
var binPath = BIN;
var namesFn = deviceNames;
var wanted = false;
// Who wants it: Glasshouse Home ('home') or Glasshouse Bar ('bar').
var wanters = {};
// Told to stop, with its end still to come.
var stopping = false;
var proc = null;
var keepalive = null;
var retryTimer = null;
var state = 'off';
var lastWhy = '';
var failures = [];
var released = false;

function deviceNames() {
  var names = [];
  try {
    fs.readdirSync('/sys/class/input').forEach(function (e) {
      if (!/^event\d+$/.test(e)) return;
      try { names.push(fs.readFileSync('/sys/class/input/' + e + '/device/name', 'utf8').trim()); } catch (err) {}
    });
  } catch (e) {}
  return names;
}

// Whether this TV has the relay and a Magic Remote's pair of devices.
function available() {
  if (!fs.existsSync(binPath)) return false;
  var names = namesFn();
  return names.indexOf(SOURCE) !== -1 && names.indexOf(SIBLING) !== -1;
}

function setState(s, why) {
  if (s === state && (why || '') === lastWhy) return;
  state = s;
  lastWhy = why || '';
  console.log('homerelay: ' + s + (why ? ' (' + why + ')' : ''));
}

function clearRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

function retry(ms) {
  clearRetry();
  retryTimer = setTimeout(function () {
    retryTimer = null;
    if (wanted && !proc) start();
  }, ms);
}

function start() {
  if (proc || !wanted || released) return;
  if (!fs.existsSync(binPath)) return setState('unavailable', 'no binary');
  try { fs.chmodSync(binPath, parseInt('755', 8)); } catch (e) {}
  var child;
  try {
    child = spawnFn(binPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    setState('failed', e.message);
    return retry(30000);
  }
  proc = child;
  stopping = false;
  setState('starting');
  var buf = '';
  var gotRelease = false;
  child.stdout.on('data', function (d) {
    buf += d.toString();
    var lines = buf.split('\n');
    buf = lines.pop();
    lines.forEach(function (line) {
      if (line === 'HOME 1' || line === 'HOME 0') return onHomeFn(line === 'HOME 1');
      if (line === 'READY') { failures = []; return setState('running'); }
      if (line === 'RELEASED') { gotRelease = true; return; }
      if (/^(DEVICE|FAIL|EXIT) /.test(line)) console.log('homerelay: ' + line);
    });
  });
  child.stderr.on('data', function (d) { console.error('homerelay: ' + String(d).trim()); });
  child.stdin.on('error', function () {});
  keepalive = setInterval(function () {
    try { child.stdin.write('P'); } catch (e) {}
  }, KEEPALIVE_MS);
  try { child.stdin.write('P'); } catch (e) {}
  child.on('error', function (e) { console.error('homerelay: ' + e.message); });
  child.on('exit', function (code, signal) {
    if (keepalive) clearInterval(keepalive);
    keepalive = null;
    proc = null;
    if (!wanted) return setState('off');
    // Asked for again while it was stopping, as from Glasshouse Home to the Bar.
    if (stopping) return start();
    var known = EXIT[code];
    if (gotRelease || code === 27) {
      setState('released', 'three quick Home presses gave the remote back to LG');
      // Opening and closing the Bar is quick presses too, so it has the button again in a moment.
      if (wanters.bar) return retry(releasedMs);
      released = true;
      return;
    }
    if (known && known.retryMs === 0) return setState('unavailable', known.why);
    if (known) {
      setState('waiting', known.why);
      return retry(known.retryMs);
    }
    // Anything else: try again soon, but not in a loop.
    var now = Date.now();
    failures = failures.filter(function (t) { return now - t < 60000; });
    failures.push(now);
    if (failures.length >= MAX_QUICK_FAILURES) {
      setState('failed', 'stopped ' + failures.length + ' times in a minute, last ' + (signal || 'code ' + code));
      return retry(300000);
    }
    setState('waiting', signal || 'code ' + code);
    retry(RETRY_MS);
  });
}

function stop() {
  clearRetry();
  if (!proc) return setState('off');
  stopping = true;
  try { proc.stdin.write('Q'); } catch (e) {}
  var child = proc;
  setTimeout(function () {
    if (proc === child) { try { child.kill('SIGTERM'); } catch (e) {} }
  }, 1000);
}

// Whether its program came with this install, a Magic Remote paired or not.
function installed() { return fs.existsSync(binPath); }

/*
 * Run it or not, for Glasshouse Home unless who says the Bar. Wanted again after it was not (Glasshouse Home switched off
 * and on), it also undoes three quick Home presses.
 */
function want(on, who) {
  wanters[who || 'home'] = !!on;
  on = !!(wanters.home || wanters.bar);
  if (on === wanted) return;
  wanted = on;
  if (!on) return stop();
  released = false;
  failures = [];
  start();
}

// Whether the Magic Remote's Home is going through the relay now.
function running() {
  return state === 'running';
}

function status() {
  return { state: state, why: lastWhy, available: available() };
}

function init(opts) {
  opts = opts || {};
  if (typeof opts.onHome === 'function') onHomeFn = opts.onHome;
  if (opts.spawn) spawnFn = opts.spawn;
  if (opts.bin) binPath = opts.bin;
  if (typeof opts.releasedMs === 'number') releasedMs = opts.releasedMs;
  if (opts.deviceNames) namesFn = opts.deviceNames;
}

module.exports = {
  init: init,
  want: want,
  running: running,
  available: available,
  installed: installed,
  status: status,
  SOURCE: SOURCE,
  SIBLING: SIBLING
};
