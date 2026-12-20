'use strict';
/*
 * lib/overlay.js - one shared overlay web app for Glasshouse's bars
 *
 * Glasshouse Bar, Home Assistant Bar, Glasshouse Settings, and the Input bar
 * (including brightness/volume level bars and the HA voice card) all share one
 * installed overlay web app (com.tvweb.overlay, assets/overlay-app/). Keeping
 * one WebAppMgr process preloaded in the background instead of four saves
 * ~120-240 MB of RAM while keeping every bar responsive.
 *
 * Logical bar IDs (com.tvweb.homebar, com.tvweb.habar, com.tvweb.settingsbar,
 * com.tvweb.inputbar) remain unchanged in user configs, remote key maps and UI
 * pickers; launches target com.tvweb.overlay with { glasshouse: '<mode>' }.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var runningApps = require('./running');
var barPress = require('./barpress');

var APP = 'com.tvweb.overlay';
var LEGACY_APPS = ['com.tvweb.homebar', 'com.tvweb.habar', 'com.tvweb.settingsbar', 'com.tvweb.inputbar'];
var MODE_FOR = {
  'com.tvweb.homebar': 'homebar',
  'com.tvweb.habar': 'habar',
  'com.tvweb.settingsbar': 'settingsbar',
  'com.tvweb.inputbar': 'inputbar'
};
var APPS_DIR = '/media/developer/apps/usr/palm/applications';

var AFTER_CLOSE_MS = 350;
var AFTER_START_MS = 5000;
var AFTER_SWITCH_ON_MS = 5000;
var afterCloseMs = AFTER_CLOSE_MS;
var afterStartMs = AFTER_START_MS;
var afterSwitchOnMs = AFTER_SWITCH_ON_MS;
var MAX_FAILURES = 5;

var lunaFn = null;
var appFn = function (action, cb) { cb({ ok: false }); };
var wantedFn = function () { return false; };
var onFn = function () { return true; };
var defaultModeFn = function () { return 'habar'; };
var appsDir = APPS_DIR;
var sub = null;
var running = null;
var timer = null;
var failures = 0;

function modeFor(id) {
  return Object.prototype.hasOwnProperty.call(MODE_FOR, id) ? MODE_FOR[id] : null;
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(ensure, ms);
  if (timer.unref) timer.unref();
}

function ensure() {
  timer = null;
  if (failures >= MAX_FAILURES || running !== false) return;
  if (!wantedFn() || !onFn() || !lunaFn) return;
  lunaFn('com.webos.applicationManager/launch', { id: APP, preload: 'full' }, function (r) {
    if (r && r.returnValue) { failures = 0; return; }
    failures++;
    console.log('overlay: preload refused: ' + ((r && (r.errorText || r.errorCode)) || 'no answer') +
      (failures >= MAX_FAILURES ? '; not trying again' : ''));
    if (failures < MAX_FAILURES) schedule(2000 * failures * 5);
  });
}

function runningChanged(r) {
  if (!r || !Array.isArray(r.running)) return;
  var now = r.running.some(function (a) { return a && a.id === APP; });
  var was = running;
  running = now;
  if (was === true && !now) barPress.exitedOverlay();
  if (now) {
    clearTimeout(timer);
    timer = null;
  } else if (was !== false) {
    schedule(afterCloseMs);
  }
}

function init(opts) {
  opts = opts || {};
  if (opts.luna) lunaFn = opts.luna;
  if (typeof opts.app === 'function') appFn = opts.app;
  if (typeof opts.wanted === 'function') wantedFn = opts.wanted;
  if (typeof opts.on === 'function') onFn = opts.on;
  if (typeof opts.defaultMode === 'function') defaultModeFn = opts.defaultMode;
  if (opts.appsDir) appsDir = opts.appsDir;
  if (typeof opts.delaysMs === 'number') {
    afterCloseMs = afterStartMs = afterSwitchOnMs = opts.delaysMs;
  }
  failures = 0;
  running = null;
}

function start() {
  if (sub || !lunaFn) return;
  sub = runningApps.watch(runningChanged);
  schedule(afterStartMs);
}

function poke() {
  failures = 0;
  schedule(afterSwitchOnMs);
}

function defaultMode() {
  return defaultModeFn() || 'habar';
}

// Install the shared overlay app, or remove it only when nothing still uses it.
function manageApp(action, cb) {
  cb = cb || function () {};
  if (action === 'remove') {
    if (wantedFn()) return cb({ ok: true, kept: true });
    return appFn('remove', cb);
  }
  appFn(action, function (r) {
    if (r && r.ok) poke();
    cb(r);
  });
}

// Remove any legacy per-bar apps left from before the unified overlay app.
function cleanupLegacy(cb) {
  cb = cb || function () {};
  if (!lunaFn) return cb([]);
  var found = LEGACY_APPS.filter(function (id) {
    try { return fs.existsSync(path.join(appsDir, id)); } catch (e) { return false; }
  });
  if (!found.length) return cb([]);
  var removed = [];
  var left = found.length;
  found.forEach(function (id) {
    lunaFn('com.webos.appInstallService/dev/remove', { id: id }, function (r) {
      if (r && r.returnValue) removed.push(id);
      if (--left === 0) {
        if (removed.length) console.log('overlay: removed legacy bar apps: ' + removed.join(', '));
        cb(removed);
      }
    });
  });
}

// Same-origin launch proxy for overlay bar pages (homebar.html, inputbar.html).
function launchTarget(body, cb) {
  if (!lunaFn) return cb({ ok: false, error: 'unavailable' });
  if (!body || typeof body !== 'object') return cb({ ok: false, error: 'bad request' });
  if (body.airplay) {
    return lunaFn('airplay.service/showAirplayPage', {}, function (r) {
      if (r && r.returnValue) return cb({ ok: true });
      lunaFn('com.webos.applicationManager/launch', { id: 'airplay', params: {} }, function (r2) {
        cb({ ok: !!(r2 && r2.returnValue), error: r2 && r2.returnValue ? undefined : (r2 && r2.errorText) || 'failed' });
      });
    });
  }
  var id = typeof body.id === 'string' ? body.id.trim() : '';
  if (!id || !/^[a-zA-Z0-9._-]{1,128}$/.test(id)) return cb({ ok: false, error: 'invalid app id' });
  var params = body.params && typeof body.params === 'object' ? body.params : {};
  lunaFn('com.webos.applicationManager/launch', { id: id, params: params }, function (r) {
    cb({ ok: !!(r && r.returnValue), error: r && r.returnValue ? undefined : (r && r.errorText) || 'failed' });
  });
}

module.exports = {
  APP: APP,
  LEGACY_APPS: LEGACY_APPS,
  MODE_FOR: MODE_FOR,
  modeFor: modeFor,
  init: init,
  start: start,
  poke: poke,
  defaultMode: defaultMode,
  manageApp: manageApp,
  cleanupLegacy: cleanupLegacy,
  launchTarget: launchTarget,
  runningChanged: runningChanged
};
