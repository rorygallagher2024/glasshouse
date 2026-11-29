/* Screenshot capture, files and retention. Strict ES5 for Node 0.10 and 0.12. */
var fs = require('fs');
var path = require('path');
var constants = require('constants');
var msg = require('./say').msg;
var FILE_RE = /^capture_[A-Za-z0-9][A-Za-z0-9_.-]*\.png$/;
var DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
var maxBytes = DEFAULT_MAX_BYTES;
// Leave time for captures to finish writing.
var WRITE_GRACE_MS = 15000;
var directory = '/tmp';
var cleaning = false;
var cleanupPending = false;
var nowFn = Date.now;
/*
 * Switching off stops captures, puts the keys back as LG has them and deletes
 * the saved images after any capture in progress returns.
 */
var enabled = false;
var changing = false;
var disablePending = false;
var supported = false;
var writeSettings = null;
/** @type {typeof import('./luna').call} */
var luna = null;
var toast = null;
var captureService = 'com.webos.service.capture/executeOneShot';
var capturesInFlight = 0;
// Skip writes in progress and let confirmed captures bypass the write grace.
var captureFiles = {};
var purgeAfterWrites = null;
function unchanged(on, cb) { cb({ ok: true }); }
var onChange = unchanged;

function init(opts) {
  var bytes = typeof opts.maxMiB === 'number' ? opts.maxMiB * 1024 * 1024 : 0;
  maxBytes = isFinite(bytes) && bytes > 0 ? bytes : DEFAULT_MAX_BYTES;
  directory = opts.directory || '/tmp';
  nowFn = opts.now || Date.now;
  supported = parseInt(String(opts.webos || ''), 10) === 10;
  enabled = opts.enabled === true && supported;
  writeSettings = opts.writeSettings || null;
  luna = opts.luna || null;
  toast = opts.toast || null;
  captureService = 'com.webos.service.capture/executeOneShot';
  captureFiles = {};
  onChange = opts.onChange || unchanged;
}

function isEnabled() { return enabled; }
function isSupported() { return supported; }
function isDisablePending() { return disablePending; }

function setEnabled(on, cb) {
  on = on === true;
  if (on && !supported) return cb({ ok: false, error: msg('srv.screenshots.unsupported', 'Screenshots are available on webOS 10') });
  if (changing) return cb({ ok: false, error: msg('srv.screenshots.switchBusy', 'A screenshot setting change is still in progress') });
  if (on && disablePending) return cb({ ok: false, error: msg('srv.screenshots.finishOff', 'Finish switching screenshots off before turning them back on') });
  if (!writeSettings) return cb({ ok: false, error: 'no writeSettings handler configured' });
  changing = true;
  function finish(result) {
    changing = false;
    cb(result);
  }
  writeSettings({ screenshots: { enabled: on } }, function (err) {
    if (err) return finish({ ok: false, error: msg('srv.saveSettingFailed', 'could not save the setting: {error}', { error: err.message }) });
    var was = enabled;
    enabled = on;
    disablePending = !on;
    if (was !== on) console.log('screenshots: switched ' + (on ? 'on' : 'off'));
    onChange(on, function (applied) {
      if (on) return finish(applied.ok ? { ok: true, enabled: true } : applied);
      function purge() {
        clear(function (cleared) {
          if (!applied.ok) return finish(applied);
          if (!cleared.ok) return finish(cleared);
          disablePending = false;
          finish({ ok: true, enabled: false });
        });
      }
      purgeAfterWrites = purge;
      finishSwitchOff();
    });
  });
}

function finishSwitchOff() {
  if (capturesInFlight || cleaning || !purgeAfterWrites) return;
  var purge = purgeAfterWrites;
  purgeAfterWrites = null;
  purge();
}

// Called by the physical evdev key listener with a saved assignment.
function take(id) {
  if (!enabled || !luna) return;
  var match = /^capture:(DISPLAY|VIDEO|GRAPHIC):(3840x2160|1920x1080|960x540)$/.exec(String(id || ''));
  if (!match) return;
  var size = match[2].split('x');
  var imageId = 'capture_' + new Date(nowFn()).toISOString().replace(/[:.]/g, '-') + '.png';
  var payload = { path: filePath(imageId), method: match[1], format: 'PNG', width: Number(size[0]), height: Number(size[1]) };
  captureFiles[imageId] = null;
  capturesInFlight++;
  function capture() {
    var uri = captureService;
    luna(uri, payload, function (reply) {
      if (enabled && uri === 'com.webos.service.capture/executeOneShot' && reply && reply.returnValue === false &&
          typeof reply.errorText === 'string' && reply.errorText.indexOf('Service does not exist') !== -1) {
        captureService = 'com.webos.service.tv.capture/executeOneShot';
        return capture();
      }
      capturesInFlight--;
      var saved = reply && reply.returnValue === true;
      if (enabled && saved) {
        captureFiles[imageId] = nowFn();
        if (cleaning) cleanupPending = true;
        else cleanup();
      } else {
        delete captureFiles[imageId];
      }
      finishSwitchOff();
      if (enabled && toast) toast(saved
        ? msg('srv.remoteKeys.screenshotSavedTools', 'Screenshot saved. Open Screenshots in the Glasshouse TV app, or Tools in the web dashboard.')
        : msg('srv.remoteKeys.screenshotFailed', 'Screenshot failed: {error}', {
          error: (reply && reply.errorText) || msg('srv.remoteKeys.noCaptureResult', 'No capture result')
        }));
    });
  }
  capture();
}

function filePath(id) {
  return typeof id === 'string' && FILE_RE.test(id) ? path.join(directory, id) : null;
}

function missing() {
  return { ok: false, error: msg('srv.screenshots.missing', 'Screenshot not found') };
}

function list(cb) {
  fs.readdir(directory, function (err, names) {
    if (err) return cb({ ok: false, error: msg('srv.screenshots.listFailed', 'Could not list screenshots') });
    var images = [];
    names.forEach(function (id) {
      var file = filePath(id);
      if (!file) return;
      try {
        var st = fs.lstatSync(file);
        if (st.isFile() && st.size > 0) images.push({ id: id, size: st.size, modified: st.mtime.toISOString() });
      } catch (e) {} // A capture or deletion can finish during the scan.
    });
    images.sort(function (a, b) {
      return a.modified === b.modified ? (a.id < b.id ? 1 : -1) : (a.modified < b.modified ? 1 : -1);
    });
    cb({ ok: true, screenshots: images, maxBytes: maxBytes });
  });
}

// Hold the descriptor through serving so replacing the path cannot expose another file.
function openImage(id, cb) {
  var file = filePath(id);
  if (!file) return cb(missing());
  fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK, function (err, fd) {
    if (err) return cb(missing());
    fs.fstat(fd, function (statErr, st) {
      if (statErr || !st.isFile() || !st.size) return fs.close(fd, function () { cb(missing()); });
      cb({ ok: true, fd: fd, path: file, size: st.size });
    });
  });
}

function remove(id, cb) {
  var file = filePath(id);
  if (!file) return cb(missing());
  fs.lstat(file, function (err, st) {
    if (err || !st.isFile() || !st.size) return cb(missing());
    // unlink removes only the directory entry if it becomes a symlink after lstat.
    fs.unlink(file, function (unlinkErr) {
      cb(unlinkErr ? { ok: false, error: msg('srv.screenshots.deleteFailed', 'Could not delete screenshot') } : { ok: true });
    });
  });
}

function clear(cb) {
  list(function (result) {
    if (!result.ok) return cb(result);
    function next() {
      if (!result.screenshots.length) return cb({ ok: true });
      remove(result.screenshots.pop().id, function (removed) {
        if (!removed.ok) return cb(removed);
        next();
      });
    }
    next();
  });
}

function cleanup(cb) {
  cb = cb || function () {};
  if (cleaning || !enabled) return cb({ ok: true });
  cleaning = true;
  function finish(result) {
    cleaning = false;
    if (!result.ok) console.warn('screenshots: cleanup failed: ' + result.error);
    var again = cleanupPending;
    cleanupPending = false;
    finishSwitchOff();
    cb(result);
    if (again) cleanup();
  }
  list(function (result) {
    if (!result.ok) return finish(result);
    var cutoff = nowFn() - WRITE_GRACE_MS;
    Object.keys(captureFiles).forEach(function (id) {
      if (captureFiles[id] !== null && captureFiles[id] <= cutoff) delete captureFiles[id];
    });
    var images = result.screenshots.filter(function (image) { return captureFiles[image.id] !== null; });
    var total = images.reduce(function (sum, image) { return sum + image.size; }, 0);
    function next() {
      // Keep the newest capture, even if it alone exceeds the budget.
      if (!enabled || total <= maxBytes || images.length < 2) return finish({ ok: true });
      var image = images.pop();
      if (captureFiles[image.id] === undefined && new Date(image.modified).getTime() > cutoff) return finish({ ok: true });
      remove(image.id, function (removed) {
        if (!removed.ok) return finish(removed);
        total -= image.size;
        next();
      });
    }
    next();
  });
}

module.exports = { init: init, isEnabled: isEnabled, isSupported: isSupported, isDisablePending: isDisablePending, setEnabled: setEnabled, take: take, list: list, openImage: openImage, remove: remove, clear: clear, cleanup: cleanup };
