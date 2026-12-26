/*
 * Keeps an overlay window of Glasshouse's own up while it is being watched:
 * LG's window manager closes every overlay after
 * com.webos.surfacemanager.userActivityTimeout (2 minutes) without a press on
 * the remote, live video or not. The limit is raised while a hold stands and
 * put back after it. configd keeps a value over a restart, so init() puts
 * back one that a stopped server left raised.
 *
 * Strict ES5 for Node 0.10 and 0.12.
 */
'use strict';

var KEY = 'com.webos.surfacemanager.userActivityTimeout';
var LG_MS = 120000;
// Longer than any card stands, and a value nobody else sets.
var RAISED_MS = 3901000;

// How long until configd is asked again where it did not answer, as while the TV starts.
var RETRY_MS = 30000;
var RETRIES = 3;

/** @type {null | function(string, Object, function(*): void): void} */
var lunaFn = null;
var held = false;
var was = LG_MS;
var busy = false;
var unanswered = 0;
var retry = null;

function set(ms, cb) {
  var configs = {};
  configs[KEY] = ms;
  if (lunaFn) lunaFn('com.webos.service.config/setConfigs', { configs: configs }, cb);
}

// Brings the TV's limit in line with the hold, one step at a time: calls run
// side by side, and a read overtaking the write before it would see the old value.
function settle() {
  if (busy || !lunaFn) return;
  busy = true;
  clearTimeout(retry);
  lunaFn('com.webos.service.config/getConfigs', { configNames: [KEY] }, function (r) {
    var want = held;
    function done() {
      busy = false;
      if (held !== want) settle();
    }
    if (!r || !r.configs) {
      if (unanswered++ < RETRIES) {
        retry = setTimeout(settle, RETRY_MS);
        if (retry.unref) retry.unref();
      }
      return done();
    }
    // NaN on a TV without the setting, which is left alone.
    var ms = Number(r.configs[KEY]);
    if (want && ms > 0 && ms < RAISED_MS) {
      was = ms;
      return set(RAISED_MS, done);
    }
    if (!want && ms === RAISED_MS) return set(was, done);
    done();
  });
}

function change(on) {
  if (held === on) return;
  held = on;
  unanswered = 0;
  settle();
}
function hold() { change(true); }
function release() { change(false); }

/** @param {{ luna: function(string, Object, function(*): void): void }} opts */
function init(opts) {
  lunaFn = opts.luna;
  was = LG_MS;
  busy = false;
  settle();
}

module.exports = { LG_MS: LG_MS, init: init, hold: hold, release: release };
