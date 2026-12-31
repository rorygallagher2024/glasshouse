/*
 * lib/havolume.js - a Home Assistant media player's reported volume
 *
 * The media player's volume is observed only. Volume changes are never sent
 * back to Home Assistant.
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

var DEFAULT_READ_MS = 2000;
var ENTITY_ID = /^media_player\.[a-z0-9_]+$/;
/** @type {typeof import('./haentity')} */
var haEntityLib = null;
var entityFn = function () { return ''; };
var readMs = DEFAULT_READ_MS;
var active = false;
var targetId = '';
/** @type {function({level: number, muted: boolean}): void} */
var onLevelFn = function () {};
var unsubscribeFn = null;
var readTimer = null;
var lastReport = null;
var lastError = '';

function target() {
  if (!haEntityLib || !haEntityLib.configured || !haEntityLib.configured()) return '';
  var value = String(entityFn() || '');
  return ENTITY_ID.test(value) ? value : '';
}

function targetChanged() {
  return target() !== targetId;
}

function report(result) {
  if (!active) return;
  var level = -1;
  var muted = false;
  var error = '';
  if (!result || !result.ok) {
    error = (result && result.error) || 'Home Assistant did not return the media player state';
  } else if (result.state === 'unavailable' || result.state === 'unknown') {
    error = 'Home Assistant media player ' + targetId + ' is ' + result.state;
  } else {
    var attributes = result.attributes || {};
    var volume = attributes.volume_level;
    if (typeof volume === 'number' && isFinite(volume) && volume >= 0 && volume <= 1) {
      level = Math.round(volume * 1000) / 10;
      muted = attributes.is_volume_muted === true;
    } else {
      error = 'Home Assistant media player ' + targetId + ' has no valid volume_level';
    }
  }
  if (error && error !== lastError) console.error('havolume: ' + error);
  lastError = error;
  var signature = level + ':' + muted;
  if (signature === lastReport) return;
  lastReport = signature;
  onLevelFn({ level: level, muted: muted });
}

function read() {
  if (!active || !haEntityLib) return;
  haEntityLib.read(targetId, report);
}

function start(opts) {
  opts = opts || {};
  if (active) return;
  active = true;
  targetId = target();
  onLevelFn = typeof opts.onLevel === 'function' ? opts.onLevel : function () {};
  lastReport = null;
  lastError = '';
  if (!targetId || !haEntityLib) {
    return report({ ok: false, error: 'Home Assistant media player volume is not configured' });
  }
  unsubscribeFn = haEntityLib.watchState(targetId, report);
  if (readMs > 0) {
    readTimer = setInterval(read, readMs);
    if (readTimer.unref) readTimer.unref();
  }
}

function stop() {
  active = false;
  if (readTimer) { clearInterval(readTimer); readTimer = null; }
  if (unsubscribeFn) { unsubscribeFn(); unsubscribeFn = null; }
  targetId = '';
  onLevelFn = function () {};
  lastReport = null;
  lastError = '';
}

function init(opts) {
  opts = opts || {};
  stop();
  haEntityLib = opts.haEntity || null;
  entityFn = typeof opts.entity === 'function' ? opts.entity : function () { return ''; };
  readMs = typeof opts.readMs === 'number' ? opts.readMs : DEFAULT_READ_MS;
}

module.exports = {
  init: init,
  target: target,
  targetChanged: targetChanged,
  start: start,
  stop: stop
};
