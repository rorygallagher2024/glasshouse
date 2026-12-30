'use strict';
/*
 * lib/palmbus.js - one-shot luna calls through LG's own Node binding for the
 * bus, with no process started
 *
 * Every luna call has been a luna-send child (lib/luna.js). Each costs a
 * fork and an exec, and on the node LG shipped with webOS 4 to 6 a fork can
 * wedge (lib/children.js), so calls are spaced out and run two at a time. The
 * webOS images carry palmbus, the binding LG's own Node services use, and it
 * loads for root: on an OLED65B8SLC (webOS 4.4.3, node 0.12.2) a call took
 * 3 ms against 25 ms for luna-send, and on an OLED42C24LA (webOS 9.2, node
 * 16.19.1) 2 ms against 16 ms.
 *
 * It is not a drop-in. Node has no role of its own on the bus, while
 * luna-send's is privileged, so LG refuses some calls to it: on the
 * OLED65B8SLC com.webos.service.settings and com.webos.audio/getSoundOut
 * answered "Denied method call", and on the OLED42C24LA
 * com.webos.service.audio/master/getVolume did not answer at all. lib/luna.js
 * sends such a call through luna-send instead, and from then on.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var vm = require('vm');
var monotonicMs = require('./util').monotonicMs;

// Where the images keep it: /usr/lib/nodejs on webOS 9, /usr/palm/nodejs on webOS 4.
var PLACES = (process.env.TVWEB_PALMBUS || '/usr/lib/nodejs/palmbus.js:/usr/palm/nodejs/palmbus.js').split(':');

var lib = null;
var handle = null;
var tried = false;
var why = '';
// The calls waiting on the handle now, each with its finish(err, raw).
var inFlight = [];
// Active palmbus subscriptions notified if their handle is retired.
var activeSubs = [];
/*
 * On Node 0.10 and 0.12 (webOS 4 and older) a timed-out call keeps its handle.
 * Unregistering one there, with other calls in flight on it and luna-send
 * started in their place, aborts the process in libuv
 * ("uv__io_stop: Assertion `loop->watchers[w->fd] == w' failed"): an
 * OLED65B8SLC (webOS 4.4.3) did so on its first start after an update, as a
 * slow LG service missed the wait, and a test that times a call out among
 * others did so on every run, and never with the handle kept. Kept, a late
 * answer is dropped, and the process used one CPU tick in 30 s afterwards.
 */
var keepOnTimeout = /^v0\./.test(process.version);

/*
 * A handle's sockets close as it is unregistered, but the binding goes on
 * watching their numbers until libuv next lets it look, a millisecond or more
 * later. Anything opened meanwhile takes one of those numbers, the lowest
 * free, and if the loop watches it too, the binding's stop aborts the process
 * (uv__io_stop, above), as it did the server on an OLED65C17LB (webOS 6.5.3,
 * node 8.12.0). So the numbers are taken at once by files the loop never
 * watches, and given back a few turns of the loop later.
 */
var HOLD_TURNS = 5;
var HOLD_TURN_MS = 20;

function openFds() {
  try { return fs.readdirSync('/proc/self/fd').map(Number); } catch (e) { return []; }
}

// Unlike listing the folder again, this opens nothing, so takes no number itself.
function isOpen(fd) {
  try { fs.readlinkSync('/proc/self/fd/' + fd); return true; } catch (e) { return false; }
}

function unregisterHeld(h) {
  // The folder's own number is in the list, closed again by now.
  var before = openFds().filter(isOpen);
  try { h.unregister(); } catch (e) {}
  var last = Math.max.apply(null, [-1].concat(before.filter(function (fd) { return !isOpen(fd); })));
  var held = [];
  try {
    // Each open takes the lowest free number: up to the last one let go.
    for (var fd = -1; fd < last;) {
      fd = fs.openSync('/dev/null', 'r');
      held.push(fd);
    }
  } catch (e) {}
  if (!held.length) return;
  var turns = 0;
  (function turn() {
    if (turns++ < HOLD_TURNS) return setTimeout(turn, HOLD_TURN_MS);
    held.forEach(function (n) { try { fs.closeSync(n); } catch (e) {} });
  })();
}

/*
 * A wait that ends this late was held up by the server, not by LG: node runs
 * its timers before it reads what has come in, so an answer that came
 * meanwhile is still unread. The call then gets its wait again, LATE_WAITS
 * times at most. On an OLED65B8SLC (webOS 4.4.3) the first start after an
 * update compresses the dashboard's page, 1.3 s: the first five calls ran out
 * 0.2 to 0.7 s late, their answers were read 0.2 to 0.4 s after that, and
 * lib/luna.js had already switched palmbus off.
 */
var LATE_MS = 50;
var LATE_WAITS = 3;

/*
 * webOS 11 removed the two-argument legacy Handle(name, public) constructor:
 * it logs "legacy type was called" and throws an empty LSErrorWrapper, which
 * surfaces as "basic_string::_S_construct null not valid" (#2250). The
 * one-argument Handle("") opens only when the V8 stack frame at construction
 * names one of LG's two allowlisted scripts (checkCallerScriptPermissions);
 * built elsewhere it throws "SetAppId: Incorrect execution context". So on
 * webOS 11 the handle is constructed inside vm.runInThisContext with one of
 * those filenames. The resulting bus connection is an ordinary anonymous
 * client (ls-monitor shows it as a nameless client on this process's own PID,
 * not com.webos.service.jsserver, so it does not clash with LG's jsserver or
 * sam): reads answer in a few ms, and settings/getSystemSettings is refused
 * (Access denied) and moves to luna-send, as on webOS 4 to 10.
 * com.webos.service.audio/master/* was not tried here: lib/luna.js never sends
 * it over palmbus, as it crashes audiod on webOS 7 and 10. Verified on an
 * OLED65G33LA (webOS 11.2.0, firmware 43.21.71, node 20.12.2).
 *
 * Only reached when the legacy constructor throws, so webOS 2 to 10 (node 0.12
 * to 16) never run this path and keep the handle they open directly.
 */
var LG_SCRIPTS = (process.env.TVWEB_PALMBUS_SCRIPTS ||
  '/usr/palm/services/jsservicelauncher/bootstrap-node.js:/usr/palm/nodejs/unified_service_server.js').split(':');

function openUnderLgScript() {
  for (var i = 0; i < LG_SCRIPTS.length; i++) {
    if (!LG_SCRIPTS[i] || !fs.existsSync(LG_SCRIPTS[i])) continue;
    // runInThisContext runs in the global scope, not this one, so the binding
    // and the opened handle are passed through global and then removed.
    global.tvwebPalmbusLib = lib;
    global.tvwebPalmbusHandle = null;
    try {
      vm.runInThisContext(
        '(function () { global.tvwebPalmbusHandle = new global.tvwebPalmbusLib.Handle(""); })();',
        { filename: LG_SCRIPTS[i] }
      );
    } catch (e) {
      why = LG_SCRIPTS[i] + ': ' + e.message;
    }
    var h = global.tvwebPalmbusHandle;
    try { delete global.tvwebPalmbusLib; delete global.tvwebPalmbusHandle; } catch (e) {}
    if (h) return h;
  }
  return null;
}

function load() {
  if (handle) return handle;
  if (tried && !lib) return null;
  tried = true;
  if (!lib) {
    for (var i = 0; i < PLACES.length; i++) {
      if (!PLACES[i] || !fs.existsSync(PLACES[i])) continue;
      try { lib = require(PLACES[i]); break; } catch (e) { why = PLACES[i] + ': ' + e.message; }
    }
    if (!lib) { if (!why) why = 'not on this TV'; return null; }
  }
  try {
    handle = new lib.Handle('', false);
  } catch (legacyErr) {
    // webOS 11: the legacy two-argument constructor is gone (openUnderLgScript).
    handle = openUnderLgScript();
    if (!handle) {
      if (!why) why = legacyErr.message;
      lib = null;
    }
  }
  return handle;
}

/*
 * A call left unanswered keeps the binding busy: on the OLED42C24LA each one
 * cost 3% of a core for as long as the process ran, cancelled or not, until
 * its handle was unregistered. So a call that times out takes its handle with
 * it (except on Node 0.x, keepOnTimeout above), and the next call opens a new one. The others still waiting on the old
 * handle would never hear back, so they end with a retry error, which
 * lib/luna.js makes again on the new handle.
 */
function retire(h) {
  if (h !== handle) return;
  handle = null;
  var waiting = inFlight;
  inFlight = [];
  var subs = activeSubs;
  activeSubs = [];
  unregisterHeld(h);
  waiting.forEach(function (f) {
    var err = /** @type {any} */ (new Error('the handle was renewed'));
    err.retry = true;
    f(err);
  });
  subs.forEach(function (s) {
    s.closed = true;
    if (s.onClose) {
      try { s.onClose(); } catch (e) {}
    }
  });
}

function available() { return !!load(); }
// Whether a handle may have been opened and can be retired, closing its sockets (lib/children).
function retires() { return !!lib && !keepOnTimeout; }
function unavailableReason() { return load() ? '' : why; }

/**
 * One call: cb(err, raw) with the reply's JSON text, or an error where the
 * call could not be made or nothing came back within waitMs (err.retry where
 * it was cut short by another call's timeout and can simply be made again).
 * @param {string} uri service/method, without luna://
 * @param {string} payload JSON text
 * @param {number} waitMs
 * @param {function(?any, string=): void} cb
 */
function call(uri, payload, waitMs, cb) {
  var h = load();
  if (!h) return process.nextTick(function () { cb(new Error('palmbus ' + why)); });
  var done = false, c, timer;
  function finish(err, raw) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    var at = inFlight.indexOf(finish);
    if (at !== -1) inFlight.splice(at, 1);
    try { if (c) c.cancel(); } catch (e) {}
    cb(err, raw);
  }
  try {
    c = h.call('luna://' + uri, payload);
  } catch (e) {
    return process.nextTick(function () { finish(e); });
  }
  inFlight.push(finish);
  var due = 0, late = 0;
  function expired() {
    if (monotonicMs() - due > LATE_MS && late++ < LATE_WAITS) return wait();
    // The handle goes first, so a call made from this one's callback opens the new one.
    var at = inFlight.indexOf(finish);
    if (at !== -1) inFlight.splice(at, 1);
    if (!keepOnTimeout) retire(h);
    finish(new Error('no answer in ' + waitMs + ' ms'));
  }
  function wait() {
    due = monotonicMs() + waitMs;
    timer = setTimeout(expired, waitMs);
  }
  wait();
  c.addListener('response', function (m) {
    var raw = '';
    try { raw = String(m.payload()); } catch (e) { return finish(e); }
    finish(null, raw);
  });
}

/**
 * Long-lived subscription on the shared palmbus handle, for services such as
 * tvpower's registerScreenSaverRequest that match follow-up responses against
 * the subscriber's own Luna bus connection. Returns { stop() } or null when
 * palmbus is unavailable.
 * @param {string} uri service/method, without luna://
 * @param {Object} payload
 * @param {function(Object, function(string, Object): void): void} onMessage
 * @param {function(): void=} onClose
 */
function subscribe(uri, payload, onMessage, onClose) {
  var h = load();
  if (!h || typeof h.subscribe !== 'function') return null;
  var sub;
  try {
    sub = h.subscribe('luna://' + uri, JSON.stringify(payload || {}));
  } catch (e) {
    return null;
  }
  var entry = { closed: false, onClose: onClose || null };
  activeSubs.push(entry);

  function reply(replyUri, replyPayload) {
    if (entry.closed || h !== handle) return;
    var c;
    try {
      c = h.call('luna://' + replyUri, JSON.stringify(replyPayload || {}));
    } catch (e) {
      return;
    }
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      try { c.cancel(); } catch (e) {}
    }, 2000);
    if (timer.unref) timer.unref();
    c.addListener('response', function () {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { c.cancel(); } catch (e) {}
    });
  }

  sub.addListener('response', function (m) {
    if (entry.closed) return;
    var parsed;
    try { parsed = JSON.parse(String(m.payload())); } catch (e) { return; }
    if (parsed && onMessage) onMessage(parsed, reply);
  });

  return {
    stop: function () {
      if (entry.closed) return;
      entry.closed = true;
      var at = activeSubs.indexOf(entry);
      if (at !== -1) activeSubs.splice(at, 1);
      try { sub.cancel(); } catch (e) {}
    }
  };
}

module.exports = {
  // For test/test-palmbus.js, which runs both ways on every Node.
  setKeepOnTimeout: function (keep) { keepOnTimeout = !!keep; },
  retires: retires,
  available: available,
  unavailableReason: unavailableReason,
  call: call,
  subscribe: subscribe
};
