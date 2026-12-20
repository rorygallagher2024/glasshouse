/*
 * lib/pushedapps.js - automatically removes promotional stub apps that LG
 * pushes in the background under /media/cryptofs/apps/usr/palm/applications.
 *
 * On by default (startByDefault). When switched on, existing stubs are recorded as a baseline and left alone;
 * any new removable internal stub appearing later (or reappearing after it was
 * uninstalled) is removed with com.webos.appInstallService/remove, while leaving
 * the LG Content Store working.
 *
 * Strict ES5: runs on node 0.12 (and 0.10).
 */
var fs = require('fs');
var path = require('path');
var msg = require('./say').msg;
var util = require('./util');

var DEFAULT_APPS_DIR = '/media/cryptofs/apps/usr/palm/applications';
var STATE_FILE = 'pushed-apps.json';
var POLL_MS = 60000;
var DEBOUNCE_MS = 2000;
var START_DELAY_MS = 15000;
var MAX_RETRIES = 3;
var MAX_REMOVED = 20;

var lunaFn = null;
var configObj = null;
var stateDir = '/var/lib/tvweb';
var appsDir = DEFAULT_APPS_DIR;
/** @type {(function(string, function(Object): void): void) | null} */
var uninstallFn = null;
/** @type {function(string): boolean} */
var isProtectedFn = function () { return false; };
/** @type {function(Object): void} */
var onRemovedFn = function () {};
/** @type {(function(function(Object): void): void) | null} */
var listAppsFn = null;
var pollMs = POLL_MS;
var debounceMs = DEBOUNCE_MS;
var startDelayMs = START_DELAY_MS;

var state = { enabled: false, baseline: [], removed: [] };
var watcher = null;
var pollTimer = null;
var debounceTimer = null;
var startTimer = null;
var checking = false;
var checkAgain = false;
var checkWaiters = [];
var retries = {};
var gen = 0;

function normalizeDirPrefix(dir) {
  return String(dir || DEFAULT_APPS_DIR).replace(/\/+$/, '') + '/';
}

function stateFilePath() {
  return path.join(stateDir, STATE_FILE);
}

function validId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_.-]+$/.test(id);
}

function uniqueSorted(list) {
  var seen = {};
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var id = list[i];
    if (!validId(id) || seen[id]) continue;
    seen[id] = true;
    out.push(id);
  }
  out.sort();
  return out;
}

function sanitizeRemoved(list) {
  if (!Array.isArray(list)) return [];
  var out = [];
  var seen = {};
  for (var i = 0; i < list.length && out.length < MAX_REMOVED; i++) {
    var item = list[i];
    if (!item || typeof item !== 'object' || !validId(item.id) || seen[item.id]) continue;
    seen[item.id] = true;
    out.push({
      id: item.id,
      title: typeof item.title === 'string' && item.title ? item.title : item.id,
      at: typeof item.at === 'number' ? item.at : 0
    });
  }
  return out;
}

function loadState() {
  var raw = util.readJson(stateFilePath(), null);
  if (!raw || typeof raw !== 'object') {
    state = { enabled: false, baseline: [], removed: [] };
    return;
  }
  state = {
    enabled: raw.enabled === true,
    baseline: uniqueSorted(Array.isArray(raw.baseline) ? raw.baseline : []),
    removed: sanitizeRemoved(raw.removed)
  };
}

function saveState() {
  try {
    util.mkdirp(path.dirname(stateFilePath()));
    util.writeJsonAtomic(stateFilePath(), {
      enabled: !!state.enabled,
      baseline: state.baseline.slice(),
      removed: state.removed.slice()
    });
    return true;
  } catch (e) {
    console.error('pushedapps: could not save ' + stateFilePath() + ': ' + e.message);
    return false;
  }
}

function stopWatchers() {
  if (watcher) {
    try { watcher.close(); } catch (e) {}
    watcher = null;
  }
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
  if (startTimer) { clearTimeout(startTimer); startTimer = null; }
}

function stop() {
  gen++;
  stopWatchers();
  checking = false;
  checkAgain = false;
  var waiters = checkWaiters.slice();
  checkWaiters = [];
  for (var i = 0; i < waiters.length; i++) waiters[i]();
}

function init(opts) {
  opts = opts || {};
  stop();
  lunaFn = opts.luna || null;
  configObj = opts.config || null;
  stateDir = opts.stateDir || '/var/lib/tvweb';
  appsDir = opts.appsDir || DEFAULT_APPS_DIR;
  uninstallFn = typeof opts.uninstall === 'function' ? opts.uninstall : null;
  isProtectedFn = typeof opts.isProtected === 'function' ? opts.isProtected : function () { return false; };
  onRemovedFn = typeof opts.onRemoved === 'function' ? opts.onRemoved : function () {};
  listAppsFn = typeof opts.listApps === 'function' ? opts.listApps : null;
  pollMs = typeof opts.pollMs === 'number' ? opts.pollMs : POLL_MS;
  debounceMs = typeof opts.debounceMs === 'number' ? opts.debounceMs : DEBOUNCE_MS;
  startDelayMs = typeof opts.startDelayMs === 'number' ? opts.startDelayMs : START_DELAY_MS;
  retries = {};
  loadState();
}

function isPushedStub(app) {
  if (!app || typeof app !== 'object') return false;
  if (!validId(app.id)) return false;
  if (app.type !== 'stub') return false;
  if (app.removable !== true) return false;
  var prefix = normalizeDirPrefix(appsDir);
  if (typeof app.folderPath !== 'string' || app.folderPath.indexOf(prefix) !== 0) return false;
  if (isProtectedFn(app.id)) return false;
  if (app.internalInstallationOnly === true) return true;
  if (app.internalInstallationOnly === false) return false;
  var info = util.readJson(path.join(app.folderPath, 'appinfo.json'), null);
  return !!(info && info.internalInstallationOnly === true);
}

function listStubs(cb) {
  function handle(res) {
    if (!res || !Array.isArray(res.apps)) return cb(null);
    var out = [];
    for (var i = 0; i < res.apps.length; i++) {
      var a = res.apps[i];
      if (isPushedStub(a)) {
        out.push({ id: a.id, title: (typeof a.title === 'string' && a.title) ? a.title : a.id });
      }
    }
    cb(out);
  }
  if (listAppsFn) return listAppsFn(handle);
  if (!lunaFn) return cb(null);
  lunaFn('com.webos.applicationManager/listApps', {}, handle);
}

function scheduleCheck() {
  if (!state.enabled) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(function () {
    debounceTimer = null;
    checkNow();
  }, debounceMs);
  if (debounceTimer.unref) debounceTimer.unref();
}

function startWatching() {
  stopWatchers();
  if (!state.enabled) return;
  try {
    watcher = fs.watch(appsDir, { persistent: false }, function () {
      scheduleCheck();
    });
    watcher.on('error', function () {
      if (watcher) {
        try { watcher.close(); } catch (e) {}
        watcher = null;
      }
    });
  } catch (e) {
    watcher = null;
  }
  if (pollMs > 0) {
    pollTimer = setInterval(function () { checkNow(); }, pollMs);
    if (pollTimer.unref) pollTimer.unref();
  }
}

/*
 * On by default: a TV with no saved choice, which has never had it switched
 * on or off, switches it on as an owner would, with the stubs already there
 * left alone. One switched off keeps its file, and stays off. Where the apps
 * cannot be read yet, nothing is saved, and the next start tries again.
 */
function startByDefault() {
  var g = gen;
  function enable() {
    startTimer = null;
    if (g !== gen) return;
    setEnabled(true, function (r) {
      if (r && r.ok) console.log('pushedapps: on by default, leaving the ' + state.baseline.length + ' pushed apps already there');
    });
  }
  if (startDelayMs > 0) {
    startTimer = setTimeout(enable, startDelayMs);
    if (startTimer.unref) startTimer.unref();
  } else {
    enable();
  }
}

function start() {
  loadState();
  if (!state.enabled && !fs.existsSync(stateFilePath())) return startByDefault();
  if (!state.enabled) return;
  startWatching();
  if (startDelayMs > 0) {
    startTimer = setTimeout(function () {
      startTimer = null;
      checkNow();
    }, startDelayMs);
    if (startTimer.unref) startTimer.unref();
  } else {
    checkNow();
  }
}

function recordRemoved(item) {
  var next = [{ id: item.id, title: item.title, at: Date.now() }];
  for (var i = 0; i < state.removed.length && next.length < MAX_REMOVED; i++) {
    if (state.removed[i] && state.removed[i].id !== item.id) {
      next.push(state.removed[i]);
    }
  }
  state.removed = next;
  saveState();
}

function pruneBaseline(stubs) {
  var present = {};
  for (var i = 0; i < stubs.length; i++) present[stubs[i].id] = true;
  var next = [];
  for (var j = 0; j < state.baseline.length; j++) {
    var id = state.baseline[j];
    if (present[id]) next.push(id);
  }
  if (next.length !== state.baseline.length) {
    state.baseline = next;
    saveState();
  }
}

function checkNow(cb) {
  cb = typeof cb === 'function' ? cb : function () {};
  if (!state.enabled || !configObj || !configObj.allowControl || !uninstallFn) return cb();
  checkWaiters.push(cb);
  if (checking) { checkAgain = true; return; }
  checking = true;
  var g = gen;

  function finish() {
    if (g !== gen) return;
    checking = false;
    if (checkAgain && state.enabled && configObj && configObj.allowControl) {
      checkAgain = false;
      var queued = checkWaiters.slice();
      checkWaiters = [];
      checkNow(function () {
        for (var i = 0; i < queued.length; i++) queued[i]();
      });
      return;
    }
    checkAgain = false;
    var waiters = checkWaiters.slice();
    checkWaiters = [];
    for (var j = 0; j < waiters.length; j++) waiters[j]();
  }

  listStubs(function (stubs) {
    if (g !== gen) return;
    if (!stubs || !state.enabled || !configObj || !configObj.allowControl) return finish();
    pruneBaseline(stubs);

    var baselineMap = {};
    for (var i = 0; i < state.baseline.length; i++) baselineMap[state.baseline[i]] = true;

    var targets = [];
    for (var j = 0; j < stubs.length; j++) {
      var s = stubs[j];
      if (!baselineMap[s.id] && (retries[s.id] || 0) < MAX_RETRIES) {
        targets.push(s);
      }
    }

    var idx = 0;
    function nextTarget() {
      if (g !== gen) return;
      if (!state.enabled || !configObj || !configObj.allowControl || idx >= targets.length) {
        return finish();
      }
      var item = targets[idx++];
      uninstallFn(item.id, function (r) {
        if (g !== gen) return;
        if (r && r.ok) {
          delete retries[item.id];
          recordRemoved(item);
          console.log('pushedapps: removed LG-pushed app ' + item.title + ' (' + item.id + ')');
          try { onRemovedFn(item); } catch (e) {}
        } else {
          retries[item.id] = (retries[item.id] || 0) + 1;
          var errText = (r && r.error) ? r.error : 'unknown error';
          console.log('pushedapps: could not remove ' + item.id + ': ' + errText);
        }
        nextTarget();
      });
    }
    nextTarget();
  });
}

function status() {
  return {
    enabled: !!state.enabled,
    baselineCount: state.baseline.length,
    removed: state.removed.slice()
  };
}

function setEnabled(enabled, cb) {
  cb = typeof cb === 'function' ? cb : function () {};
  if (!configObj || !configObj.allowControl) {
    return cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
  }
  var want = !!enabled;
  if (!want) {
    stop();
    state.enabled = false;
    state.baseline = [];
    retries = {};
    saveState();
    return cb({ ok: true, status: status() });
  }
  var g = gen;
  listStubs(function (stubs) {
    if (g !== gen) return;
    if (!stubs) {
      return cb({ ok: false, error: msg('srv.apps.listFailed', 'Could not read installed apps from the TV') });
    }
    var ids = [];
    for (var i = 0; i < stubs.length; i++) ids.push(stubs[i].id);
    state.enabled = true;
    state.baseline = uniqueSorted(ids);
    retries = {};
    saveState();
    startWatching();
    cb({ ok: true, status: status() });
  });
}

function forget(appId) {
  if (!validId(appId)) return false;
  var next = [];
  var changed = false;
  for (var i = 0; i < state.baseline.length; i++) {
    if (state.baseline[i] === appId) { changed = true; continue; }
    next.push(state.baseline[i]);
  }
  if (!changed) return false;
  state.baseline = next;
  saveState();
  return true;
}

module.exports = {
  init: init,
  start: start,
  stop: stop,
  status: status,
  setEnabled: setEnabled,
  checkNow: checkNow,
  forget: forget,
  isPushedStub: isPushedStub,
  STATE_FILE: STATE_FILE
};
