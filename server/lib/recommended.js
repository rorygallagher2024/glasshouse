'use strict';
/*
 * lib/recommended.js - capability-aware recommended first-run preset shared by
 * the TV setup screen (assets/setup.html) and the web dashboard (assets/ui.html).
 *
 * Eligible only for a fresh, uncustomised install that has not applied or
 * dismissed the prompt. Each item is included only where this TV's webOS
 * version supports it cleanly (no fragile native binary patches during setup).
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var util = require('./util');
var msg = require('./say').msg;

var INPUT_BAR = 'com.tvweb.inputbar';
var SETTINGS_BAR = 'com.tvweb.settingsbar';
var stateDir = '/var/lib/tvweb';

/** @type {typeof import('./home') | null} */
var homeModule = null;
/** @type {typeof import('./homebar') | null} */
var homebarModule = null;
/** @type {typeof import('./inputbar') | null} */
var inputBarModule = null;
/** @type {typeof import('./settingsbar') | null} */
var settingsBarModule = null;
/** @type {typeof import('./remotekeys') | null} */
var remoteKeysModule = null;
/** @type {typeof import('./privacy') | null} */
var privacyModule = null;
/** @type {typeof import('./screensavers') | null} */
var screensaversModule = null;
/** @type {typeof import('./controls') | null} */
var controlsModule = null;
var onDoneFn = function () {};

function stateFile() { return path.join(stateDir, 'setup-recommended.json'); }

function readState() {
  var j = util.readJson(stateFile(), null);
  return j && typeof j === 'object' ? j : {};
}

function saveState(obj) {
  try { util.writeJsonAtomic(stateFile(), obj); } catch (e) {}
}

function init(opts) {
  opts = opts || {};
  if (opts.stateDir) stateDir = opts.stateDir;
  homeModule = opts.home || null;
  homebarModule = opts.homebar || null;
  inputBarModule = opts.inputBar || null;
  settingsBarModule = opts.settingsBar || null;
  remoteKeysModule = opts.remoteKeys || null;
  privacyModule = opts.privacy || null;
  screensaversModule = opts.screensavers || null;
  controlsModule = opts.controls || null;
  onDoneFn = typeof opts.onDone === 'function' ? opts.onDone : function () {};
}

function availableItems(hasAlwaysOn) {
  var out = [];
  var hb = homebarModule ? homebarModule.status() : null;
  // Exclude native webOS 11 binary patches from one-click onboarding (35 s compositor restart).
  if (hb && hb.offered && !hb.native) {
    out.push({
      id: 'homeBar',
      title: msg('setup.rec.homeBar', 'Glasshouse Bar'),
      desc: msg('setup.rec.homeBar.desc', 'Replaces the Home button with a fast floating app & input dock. Hold Home for LG\u2019s Home.'),
      checked: true
    });
  }
  if (inputBarModule && inputBarModule.allowed()) {
    out.push({
      id: 'inputBar',
      title: msg('setup.rec.inputBar', 'Glasshouse Input bar'),
      desc: msg('setup.rec.inputBar.desc', 'Replaces the Input button with a clean input strip over the picture.'),
      checked: true
    });
  }
  if (settingsBarModule && settingsBarModule.allowed()) {
    out.push({
      id: 'settingsBar',
      title: msg('setup.rec.settingsBar', 'Glasshouse Settings'),
      desc: msg('setup.rec.settingsBar.desc', 'Simple picture, brightness, sound, sleep and screen-off drawer on the Settings button. Hold for LG\u2019s Settings.'),
      checked: true
    });
  }
  if (controlsModule) {
    out.push({
      id: 'privacy',
      title: msg('setup.rec.privacy', 'Tracking & ads off'),
      desc: msg('setup.rec.privacy.desc', 'Turns off LG tracking consents and blocks LG\u2019s ad and telemetry servers while keeping apps working.'),
      checked: true
    });
  }
  if (screensaversModule && typeof screensaversModule.screensaverList === 'function') {
    var ss = screensaversModule.screensaverList();
    var modes = Array.isArray(ss) ? ss : (ss && Array.isArray(ss.modes) ? ss.modes : []);
    var hasClock = !(ss && ss.held) && modes.some(function (s) { return s && s.id === 'clock' && s.available !== false; });
    if (hasClock) {
      out.push({
        id: 'screensaver',
        title: msg('setup.rec.screensaver', 'Clock screen saver'),
        desc: msg('setup.rec.screensaver.desc', 'OLED-safe moving digital clock in place of LG\u2019s stock screen saver.'),
        checked: true
      });
    }
  }
  if (hasAlwaysOn && controlsModule) {
    out.push({
      id: 'alwaysReady',
      title: msg('setup.rec.alwaysReady', 'Stay connected when off'),
      desc: msg('setup.rec.alwaysReady.desc', 'Keeps the dashboard and Home Assistant reachable while off (~12 W). Sleeps fully for five hours each night.'),
      checked: true
    });
  }
  return out;
}

function alreadyCustomised() {
  if (homeModule && homeModule.enabled()) return true;
  if (homebarModule && homebarModule.enabled()) return true;
  if (remoteKeysModule && typeof remoteKeysModule.hasCustomKeys === 'function' && remoteKeysModule.hasCustomKeys()) return true;
  if (screensaversModule && screensaversModule.screensaverMode() !== 'stock') return true;
  if (privacyModule && typeof privacyModule.adBlockMode === 'function' && privacyModule.adBlockMode() !== 'off') return true;
  return false;
}

function status(demo, hasAlwaysOn) {
  var items = availableItems(!!hasAlwaysOn);
  if (demo) {
    return { ok: true, eligible: items.length > 0, dismissed: false, customised: false, items: items, demo: true };
  }
  var st = readState();
  var dismissed = st.dismissed === true;
  var customised = alreadyCustomised();
  return {
    ok: true,
    eligible: !dismissed && !customised && items.length > 0,
    dismissed: dismissed,
    customised: customised,
    items: items
  };
}

function dismiss(cb) {
  var st = readState();
  st.dismissed = true;
  saveState(st);
  onDoneFn();
  if (typeof cb === 'function') cb({ ok: true });
}

function applyOne(id, cb) {
  if (id === 'homeBar') {
    if (!homebarModule) return cb({ ok: false, error: 'unavailable' });
    return homebarModule.enable(cb);
  }
  if (id === 'inputBar') {
    if (!remoteKeysModule) return cb({ ok: false, error: 'unavailable' });
    return remoteKeysModule.setRemoteKey('input', 'open', INPUT_BAR, cb);
  }
  if (id === 'settingsBar') {
    if (!remoteKeysModule) return cb({ ok: false, error: 'unavailable' });
    return remoteKeysModule.setRemoteKey('settings', 'open', SETTINGS_BAR, cb);
  }
  if (id === 'privacy') {
    if (!controlsModule) return cb({ ok: false, error: 'unavailable' });
    return controlsModule.doControl('privacyAllOff', null, cb);
  }
  if (id === 'screensaver') {
    if (!screensaversModule) return cb({ ok: false, error: 'unavailable' });
    return screensaversModule.setScreensaver('clock', 'dim', cb);
  }
  if (id === 'alwaysReady') {
    if (!controlsModule) return cb({ ok: false, error: 'unavailable' });
    return controlsModule.doControl('alwaysReady', true, cb);
  }
  cb({ ok: false, error: 'unknown item' });
}

function apply(ids, cb, demo, hasAlwaysOn) {
  var supported = availableItems(!!hasAlwaysOn).map(function (it) { return it.id; });
  var wanted = Array.isArray(ids)
    ? ids.filter(function (id) { return supported.indexOf(id) !== -1; })
    : supported.slice();
  if (demo) {
    return cb({ ok: true, applied: wanted, failed: [], demo: true });
  }
  var applied = [];
  var failed = [];
  var idx = 0;
  function next() {
    if (idx >= wanted.length) {
      saveState({ dismissed: true, applied: applied });
      onDoneFn();
      return cb({ ok: failed.length === 0, applied: applied, failed: failed });
    }
    var id = wanted[idx++];
    applyOne(id, function (r) {
      if (r && r.ok) applied.push(id);
      else failed.push({ id: id, error: (r && r.error) || 'failed' });
      next();
    });
  }
  next();
}

module.exports = {
  init: init,
  availableItems: availableItems,
  alreadyCustomised: alreadyCustomised,
  status: status,
  apply: apply,
  dismiss: dismiss
};
