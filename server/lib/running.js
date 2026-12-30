'use strict';
/*
 * lib/running.js - one subscription to the apps the TV has running, for
 * every module that follows them
 *
 * Glasshouse Bar (lib/homebar.js), the Home Assistant bar (lib/habar.js) and
 * the input bar (lib/inputbar.js) each preload their app again once it stops
 * running, and each had its own applicationManager/running subscription,
 * that is its own luna-send process, all three answered with the same list.
 * They now share one. A module that starts watching after the first answer
 * gets the latest list straight away, as its own subscription's first
 * answer would have given it.
 *
 * Strict ES5: runs on node 0.12.
 */
var luna = require('./luna');
var monotonicMs = require('./util').monotonicMs;

// A successful launch can still be evicted immediately. Counting only refusals
// lets the TV and the preloader fight indefinitely (#3034). Track each app
// separately so a press on one bar does not wake all the others.
var SHORT_LIFE_MS = 60000;
var PAUSES_MS = [0, 5000, 30000, 120000, 600000];
var preloads = Object.create(null);

// Only background launches pass through here. Check at launch time too:
// a screen saver ending or an app refresh may have replaced the original timer.
function beginPreload(app) {
  var now = monotonicMs();
  var state = preloads[app];
  if (state && state.retryAt > now) return Math.ceil(state.retryAt - now);
  preloads[app] = { started: now, drops: state ? state.drops : 0, retryAt: 0 };
  return 0;
}

function resetPreload(app) {
  delete preloads[app];
}

// Called on a transition from running to absent, never on the initial list.
function reloadAfter(app, usualMs) {
  var state = preloads[app];
  if (!state || state.started === null) return usualMs;
  var now = monotonicMs();
  if (now - state.started >= SHORT_LIFE_MS) {
    resetPreload(app);
    return usualMs;
  }
  state.started = null;
  var wait = PAUSES_MS[Math.min(state.drops++, PAUSES_MS.length - 1)];
  state.retryAt = now + wait;
  if (wait && state.drops <= PAUSES_MS.length) {
    console.log('preload: ' + app + ' closed unused ' + state.drops + ' times; waiting ' + wait / 1000 + ' s');
  }
  return Math.max(usualMs, wait);
}

var URI = 'com.webos.applicationManager/running';
var watchers = [];
var sub = null;
var last = null;

function tell(r) {
  last = r;
  watchers.slice().forEach(function (fn) {
    try { fn(r); } catch (e) { console.error('running: ' + (e && e.message)); }
  });
}

/**
 * Calls fn with each answer to the subscription, started on the first call.
 * Returns a handle the module can keep, as it kept its own subscription.
 * @param {function(Object): void} fn
 * @param {any} [Subscription] the class to subscribe with (the tests' stand-in); luna's otherwise
 */
function watch(fn, Subscription) {
  watchers.push(fn);
  if (!sub) {
    var Sub = Subscription || luna.Subscription;
    sub = new Sub(URI, { subscribe: true }, null, {});
    sub.handlers.message = tell;
    sub.start();
  } else if (last) {
    var r = last;
    process.nextTick(function () { if (watchers.indexOf(fn) !== -1) fn(r); });
  }
  return { uri: URI };
}

// For the tests: no subscription, no one watching.
function reset() {
  preloads = Object.create(null);
  watchers = [];
  sub = null;
  last = null;
}

module.exports = { watch: watch, reset: reset,
  beginPreload: beginPreload, resetPreload: resetPreload, reloadAfter: reloadAfter, URI: URI };
