/**
 * homerelay.js - Runs bin/homerelay (native/homerelay), which takes the Magic
 * Remote's Home button before LG's compositor sees it on webOS 2 and 3, where
 * there are no remote key filters, so Home opens Glasshouse Home without LG's
 * ribbon showing first (#1522). On webOS 5 and later it is
 * run to take Volume Up and Down instead, and leave Home alone, while a paired
 * soundbar is stepped directly (lib/networkvolume.js): webOS 11 has no key filters,
 * and a C2 (webOS 9.2.2) takes the volume keys ahead of them. No TV needs both.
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
 * On webOS 2 the boot hook has it running before the server is up
 * (early-home.sh), and the server's takes that one over, with "PRESSED" where
 * Home was pressed meanwhile.
 *
 * It can hold back other buttons as well (holdKeys), which is how the Magic
 * Remote's can be changed on webOS 2 (lib/remotekeys): it is sent their codes,
 * and says "KEY <code> 1" and "KEY <code> 0" as one goes down and up. Wanted for
 * those alone, it lets Home go on to LG.
 *
 * It comes built, in bin/, with every kind of install and update (native/homerelay/README.md).
 * One from before the volume keys takes Home whatever it is asked, and is told by not saying
 * MODE volume before READY.
 *
 * Strict ES5 for Node 0.12.2.
 */

var fs = require('fs');
var path = require('path');
var child_process = require('child_process');
var util = require('./util');

var BIN = path.join(__dirname, '..', 'bin', 'homerelay');
var EARLY = path.join(__dirname, '..', 'early-home.sh');
// What early-home.sh says on the TV for a press before the server is up.
var NOTICE = path.join(__dirname, '..', 'early-home.json');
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
/** @type {function(number, boolean): void} */
var onKeyFn = function () {};
// The codes of the other buttons it holds back.
var held = [];
// Whether the program here can hold them back: one built before it could says nothing of KEY.
var holdsKeys = null;
/** @type {function(number, function(number): void=): void} */
var onVolumeFn = function () {};
var receiverKey = null;
var receiverStarted = null;
var takesMute = null;
var spawnFn = child_process.spawn;
var binPath = BIN;
var noticePath = NOTICE;
// Whether the boot hook starts it on this TV: webOS 2.
var earlyFn = function () { return false; };
var namesFn = deviceNames;
var wanted = '';             // the keys it is to take: 'home', 'volume' or none; 'home' has the other buttons too
// Who wants 'home': Glasshouse Home ('home'), Glasshouse Bar ('bar') or buttons that are changed ('keys').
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
var takesVolume = true;      // false once the relay there turned out to be one from before the volume keys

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
    spawnRelay();
  }, ms);
}

// Whether it takes Home too, and which other buttons. Told as it starts and at each change.
function tell(child) {
  var home = wanters.home || wanters.bar;
  try { child.stdin.write((home ? 'H' : 'h') + 'K' + held.join(',') + '\n'); } catch (e) {}
}

function start() {
  // LG's Node 8 can abort a child forked while another handle is closing
  // (lib/children.js). Volume can start from an exit callback. Use the same
  // cancellable timer as retries, leaving the early Home handover synchronous.
  if (wanted === 'volume') return retry(0);
  spawnRelay();
}

function spawnRelay() {
  if (proc || !wanted || released) return;
  if (!fs.existsSync(binPath)) return setState('unavailable', 'no binary');
  try { fs.chmodSync(binPath, parseInt('755', 8)); } catch (e) {}
  var child, keyHandler = receiverKey;
  var args = wanted === 'volume' ? (keyHandler ? ['volume', 'mute'] : ['volume']) : [];
  try {
    child = earlyFn() ? spawnFn('sh', [EARLY, 'join'], { stdio: ['pipe', 'pipe', 'pipe'] })
      : spawnFn(binPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    setState('failed', e.message);
    return retry(30000);
  }
  proc = child;
  stopping = false;
  setState('starting');
  var buf = '';
  var gotRelease = false;
  var saidVolume = false;
  // The relay's own exit code, which early-home.sh does not pass on for one it took over.
  var ended = null;
  child.stdout.on('data', function (d) {
    buf += d.toString();
    var lines = buf.split('\n');
    buf = lines.pop();
    lines.forEach(function (line) {
      if (line === 'HOME 1' || line === 'HOME 0') return onHomeFn(line === 'HOME 1');
      var key = /^KEY (\d+) ([01])$/.exec(line);
      if (key) return onKeyFn(+key[1], key[2] === '1');
      if (line === 'VOL 1' || line === 'VOL -1' || line === 'VOL mute') {
        // A soundbar hands the last steps back to LG. Receiver keys belong only to this session.
        if (keyHandler ? stopping || child !== proc : line === 'VOL mute') return;
        return onVolumeFn(line === 'VOL mute' ? 0 : line === 'VOL 1' ? 1 : -1, keyHandler);
      }
      if (line === 'MODE volume') { saidVolume = true; return; }
      if (line === 'PRESSED') {
        console.log('homerelay: Home was pressed while Glasshouse was starting');
        onHomeFn(true);
        return onHomeFn(false);
      }
      if (/^EXIT \d+$/.test(line)) ended = +line.slice(5);
      if (line === 'READY') {
        if (child !== proc || stopping) return;
        if (wanted === 'volume' && !saidVolume) return withoutVolume();
        failures = [];
        setState('running');
        if (keyHandler && receiverStarted) receiverStarted();
        return;
      }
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
  if (wanted !== 'volume') tell(child);
  child.on('error', function (e) { console.error('homerelay: ' + e.message); });
  child.on('exit', function (code, signal) {
    if (keepalive) clearInterval(keepalive);
    keepalive = null;
    proc = null;
    if (!wanted) return setState('off');
    if (ended !== null) code = ended;
    // Asked for again while it was stopping, as from Glasshouse Home to the Bar.
    if (stopping) return start();
    var known = EXIT[code];
    if (gotRelease || code === 27) {
      setState('released', 'three quick Home presses gave the remote back to LG');
      // Opening and closing the Bar is quick presses too, so it has the button again in a moment.
      if (wanters.bar || (wanters.keys && !wanters.home)) return retry(releasedMs);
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
 * Run it or not, for 'home' or 'volume'. Wanted again after it was not (Glasshouse Home switched off
 * and on), it also undoes three quick Home presses.
 */
function setWanted(keys, on) {
  if (on && wanted === 'home' && proc && !stopping) tell(proc);
  if (on ? wanted : wanted !== keys) return;
  wanted = on ? keys : '';
  if (!on) return stop();
  released = false;
  failures = [];
  start();
}

// For Glasshouse Home unless who says the Bar or other buttons.
function want(on, who) {
  wanters[who || 'home'] = !!on;
  setWanted('home', !!(wanters.home || wanters.bar || wanters.keys));
}

// Whether other buttons can be held back with the program that came with this install.
function canHoldKeys() {
  if (holdsKeys === null) {
    try { holdsKeys = fs.readFileSync(binPath).toString('binary').indexOf('KEY %d') !== -1; } catch (e) { holdsKeys = false; }
  }
  return holdsKeys;
}

// Hold back the buttons with these codes, beside Home where that is wanted; [] for none.
function holdKeys(codes) {
  held = canHoldKeys() ? codes.slice() : [];
  want(held.length > 0, 'keys');
}

// Saving can finish before the first receiver reading has even started the relay.
// Let the dashboard wait for the grab, but still save with the receiver offline.
function afterReceiverStart(done) {
  if (receiverStarted) receiverStarted();
  if (receiverKey && proc && !stopping && holds()) return done();
  var timer = setTimeout(finish, 1500);
  function finish() {
    clearTimeout(timer);
    receiverStarted = null;
    done();
  }
  receiverStarted = finish;
}

// Updates can leave an older relay installed. Only take all three keys together.
function canMute() {
  if (takesMute === null) {
    try { takesMute = fs.readFileSync(binPath).toString('binary').indexOf('VOL mute') !== -1; } catch (e) { takesMute = false; }
  }
  return takesMute;
}

/** @param {function(number): void} [handler] */
function wantVolume(on, handler) {
  var next = on && handler || null;
  if (next !== receiverKey) {
    setWanted('volume', false);
    receiverKey = next;
  }
  // The dashboard still steps a Sonos by 1 then, and the remote by 2: said, as nothing else shows why.
  if (on && takesVolume && !wanted && !installed()) return setState('unavailable', 'no binary');
  // Asked again at each level, so devices that come later are found then.
  setWanted('volume', on && takesVolume && (wanted === 'volume' || available()));
}

function withoutVolume() {
  takesVolume = false;
  console.log('homerelay: this relay cannot take the volume keys; install the package for one that can');
  wantVolume(false);
}

// Whether the Magic Remote's Home is going through the relay now.
function running() {
  return state === 'running' && wanted === 'home' && !!(wanters.home || wanters.bar);
}

// Whether it holds the remotes, for Home, other buttons or the volume keys.
function holds() {
  return state === 'running';
}

function status() {
  return { state: state, why: lastWhy, available: available() };
}

/*
 * What the TV says for a Home press before the server is up, as createToast
 * takes it; '' for nothing. Kept for the next start, as only the server knows
 * the TV's language.
 */
function setNotice(sourceId, message) {
  try {
    if (!earlyFn() || !message) {
      if (fs.existsSync(noticePath)) fs.unlinkSync(noticePath);
      return;
    }
    var was = util.readJson(noticePath, null);
    if (was && was.message === message && was.sourceId === sourceId) return;
    util.writeJsonAtomic(noticePath, { sourceId: sourceId, message: message });
  } catch (e) { console.error('homerelay: ' + e.message); }
}

function init(opts) {
  opts = opts || {};
  if (typeof opts.early === 'function') earlyFn = opts.early;
  if (opts.notice) noticePath = opts.notice;
  if (typeof opts.onHome === 'function') onHomeFn = opts.onHome;
  if (typeof opts.onKey === 'function') onKeyFn = opts.onKey;
  if (typeof opts.onVolume === 'function') onVolumeFn = opts.onVolume;
  if (opts.spawn) spawnFn = opts.spawn;
  if (opts.bin) { binPath = opts.bin; holdsKeys = takesMute = null; }
  if (typeof opts.releasedMs === 'number') releasedMs = opts.releasedMs;
  if (opts.deviceNames) namesFn = opts.deviceNames;
}

module.exports = {
  init: init,
  want: want,
  wantVolume: wantVolume,
  afterReceiverStart: afterReceiverStart,
  running: running,
  canHoldKeys: canHoldKeys,
  canMute: canMute,
  holdKeys: holdKeys,
  holds: holds,
  available: available,
  installed: installed,
  setNotice: setNotice,
  status: status,
  SOURCE: SOURCE,
  SIBLING: SIBLING
};
