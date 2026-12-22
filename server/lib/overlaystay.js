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

/** @type {null | function(string, Object, function(*): void): void} */
var lunaFn = null;
var held = false;
var was = LG_MS;

function set(ms) {
  var configs = {};
  configs[KEY] = ms;
  if (lunaFn) lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function () {});
}

function read(cb) {
  if (!lunaFn) return;
  lunaFn('com.webos.service.config/getConfigs', { configNames: [KEY] }, function (r) {
    cb(r && r.configs ? Number(r.configs[KEY]) : NaN);
  });
}

function hold() {
  if (held) return;
  held = true;
  read(function (ms) {
    // A TV without the setting is left alone.
    if (!held || !(ms > 0) || ms >= RAISED_MS) return;
    was = ms;
    set(RAISED_MS);
  });
}

function release() {
  if (!held) return;
  held = false;
  read(function (ms) { if (!held && ms === RAISED_MS) set(was); });
}

/** @param {{ luna: function(string, Object, function(*): void): void }} opts */
function init(opts) {
  lunaFn = opts.luna;
  read(function (ms) { if (!held && ms === RAISED_MS) set(LG_MS); });
}

module.exports = { LG_MS: LG_MS, init: init, hold: hold, release: release };
