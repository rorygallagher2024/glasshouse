/*
 * lib/inputbanner.js - controls LG's HDMI input launch banner
 *
 * Switching to an HDMI input shows LG's banner, "HDMI 1 / Formuler Z11 P",
 * for 5 seconds (10 with audio guidance). While it is up the remote's keys
 * stay with the input app instead of going to the device over HDMI-CEC:
 * com.webos.app.inputcommon passes a key to its SIMPLINK handler only
 * `simplinkEnabled && !isFocusableViewExist`, and the banner is a focusable
 * view.
 *
 * Two mechanisms:
 * 1. Hide the launch banner (hideBanner): where InputBanner.qml (loaded
 *    lazily after webOS 9's CRIU snapshot restore, unlike InterfaceLayer and
 *    BannerMainView) contains the expected `onVisibleChanged` hook (webOS 9+,
 *    measured on a C2 running 9.2.2), bind-mounts a copy that keeps the
 *    launching banner invisible (`opacity: 0`) and immediately calls
 *    `interfaces[C.NAME_INBANNER].hide()` whenever `isLaunchingBanner` opens.
 *    Works on all HDMI inputs (SIMPLINK and non-SIMPLINK) with zero flash,
 *    while leaving Live TV banners and manual OK / Info banners untouched.
 *    The mount is ephemeral and reverts automatically on reboot.
 * 2. Close the banner at once (closeBanner): sends Back (keyCode 412) once,
 *    2 seconds after an HDMI input with a SIMPLINK player comes to the front,
 *    where InputEventLayer.qml has the focusable-view gate and hideBanner is
 *    off.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var execFile = require('child_process').execFile;
var util = require('./util');
var msg = require('./say').msg;

// LG's input app, and the check in it that keeps keys from SIMPLINK while a
// focusable view such as the banner is up.
var INPUT_APP_QML = '/usr/palm/applications/com.webos.app.inputcommon/qml';
var GATE_FILE = 'InputEventLayer.qml';
var GATE = /simplinkEnabled\s*&&\s*!\s*isFocusableViewExist/;
var BANNER_VIEW_REL = path.join('UserInterfaceLayer', 'Containers', 'MainViewLayer', 'InputBanner', 'InputBanner.qml');
var ON_VISIBLE = /(\n([ \t]*)onVisibleChanged:\s*\{)(?=\n)/g;

// After the input comes to the front: its banner is up by then.
var DELAY_MS = 2000;
// Wait briefly after leaving a stale HDMI input before closing it in the background.
var CLOSE_SETTLE_MS = 500;
// LG's Back as the network input service takes it (see RCU_KEYS in controls).
var BACK_KEYCODE = 412;
var HDMI_APP = /^com\.webos\.app\.hdmi(\d)$/;

var config = {};
var lunaFn = null;
var writeSettings = null;
var execFn = execFile;
var stateDir = '/var/lib/tvweb';
var mountinfo = '/proc/self/mountinfo';
var delayMs = DELAY_MS;
var closeSettleMs = CLOSE_SETTLE_MS;
var front = '';
var timer = null;
var staleFront = null;
var staleTimer = null;
var inputAppDir = INPUT_APP_QML;
var gate = null;
var hideSupportCache = null;

function init(opts) {
  opts = opts || {};
  if (opts.config) config = opts.config;
  if (opts.luna) lunaFn = opts.luna;
  if (opts.writeSettings) writeSettings = opts.writeSettings;
  execFn = opts.exec || execFile;
  stateDir = opts.stateDir || '/var/lib/tvweb';
  mountinfo = opts.mountinfo || '/proc/self/mountinfo';
  delayMs = typeof opts.delayMs === 'number' ? opts.delayMs : DELAY_MS;
  closeSettleMs = typeof opts.closeSettleMs === 'number' ? opts.closeSettleMs : CLOSE_SETTLE_MS;
  inputAppDir = opts.inputAppDir || INPUT_APP_QML;
  gate = null;
  hideSupportCache = null;
  front = '';
  clearTimeout(timer);
  timer = null;
  clearTimeout(staleTimer);
  staleTimer = null;
  staleFront = null;
}

function ownDir() { return path.join(stateDir, 'inputbanner'); }
function ownFile() { return path.join(ownDir(), 'InputBanner.qml'); }

function patchLaunchBanner(text) {
  var out = String(text || '');
  var found = out.match(ON_VISIBLE);
  if (!found || found.length !== 1) return null;
  // The opacity and Component.onCompleted added below would be set twice
  // where the file already sets either at that level, which QML refuses,
  // leaving the input app without its banner: such a file is left alone.
  var indent = /\n([ \t]*)onVisibleChanged:/.exec(out)[1];
  var taken = new RegExp('\\n' + indent + '(?:opacity|Component\\.onCompleted)\\s*:');
  if (taken.test(out)) return null;
  return out.replace(ON_VISIBLE, function (match, line, indent) {
    var guard = 'interfaces[C.NAME_INBANNER] && interfaces[C.NAME_INBANNER].isLaunchingBanner';
    return '\n' + indent + 'opacity: ' + guard + ' ? 0 : 1' +
      '\n' + indent + 'Component.onCompleted: { if (' + guard + ') interfaces[C.NAME_INBANNER].hide(); }' +
      line +
      '\n' + indent + '    if (visible && ' + guard + ') { interfaces[C.NAME_INBANNER].hide(); return; }';
  });
}

function hideTarget() {
  var file = path.join(inputAppDir, BANNER_VIEW_REL);
  return fs.existsSync(file) ? file : null;
}

function hideMounted(file) {
  var info;
  try { info = fs.readFileSync(mountinfo, 'utf8'); } catch (e) { return false; }
  return info.split('\n').some(function (line) {
    var parts = line.split(' ');
    return parts[4] === file && parts[3] && parts[3].indexOf('/inputbanner/') !== -1;
  });
}

function hideSupported() {
  if (hideSupportCache !== null) return hideSupportCache;
  var file = hideTarget();
  if (!file) { hideSupportCache = false; return false; }
  if (hideMounted(file)) { hideSupportCache = true; return true; }
  try {
    hideSupportCache = !!patchLaunchBanner(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    hideSupportCache = false;
  }
  return hideSupportCache;
}

function hideEnabled() {
  return !!(config.inputs && config.inputs.hideBanner);
}

// Whether InputEventLayer.qml, wherever this TV's input app keeps it, has
// the gate. Looked for once: the input app only changes with the firmware.
function findGate(dir, depth) {
  var names;
  try { names = fs.readdirSync(dir); } catch (e) { return false; }
  for (var i = 0; i < names.length; i++) {
    var full = path.join(dir, names[i]);
    if (names[i] === GATE_FILE) {
      try { if (GATE.test(fs.readFileSync(full, 'utf8'))) return true; } catch (e) {}
      continue;
    }
    if (depth >= 6 || /\.(qml|js|json|png)$/.test(names[i])) continue;
    var st = null;
    try { st = fs.statSync(full); } catch (e) {}
    if (st && st.isDirectory() && findGate(full, depth + 1)) return true;
  }
  return false;
}

function supported() {
  if (gate === null) gate = findGate(inputAppDir, 0);
  return gate;
}

function enabled() {
  return !!(config.inputs && config.inputs.closeBanner);
}

function pidInRunning(list, appId) {
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === appId && list[i].processid) return String(list[i].processid);
  }
  return '';
}

// Gracefully closes a single background HDMI input via SAM so its next launch
// loads the updated InputBanner.qml without interrupting the foreground app or
// surfacing LG Home. Never closes an app sharing a PID with the foreground app.
function closeIfBackground(appId, expectedPid) {
  if (!lunaFn || !HDMI_APP.test(appId) || front === appId) return;
  lunaFn('com.webos.applicationManager/running', {}, function (rr) {
    if (front === appId) return;
    var list = rr && Array.isArray(rr.running) ? rr.running : [];
    var targetPid = pidInRunning(list, appId);
    if (!targetPid) return;
    if (expectedPid && targetPid !== expectedPid) return;
    var frontPid = front ? pidInRunning(list, front) : '';
    if (frontPid && targetPid === frontPid) return;
    lunaFn('com.webos.applicationManager/closeByAppId', { id: appId }, function () {});
  });
}

// After mounting or unmounting InputBanner.qml, close any background HDMI
// inputs that have their own process (webOS 9+) so they load the updated file
// on next switch, and remember the foreground HDMI input (if any) to close
// once the user switches away from it.
function refreshBackgroundInputs() {
  clearTimeout(staleTimer);
  staleTimer = null;
  staleFront = null;
  if (!lunaFn) return;
  lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (r) {
    var fg = r && typeof r.appId === 'string' ? r.appId : '';
    lunaFn('com.webos.applicationManager/running', {}, function (rr) {
      var list = rr && Array.isArray(rr.running) ? rr.running : [];
      var fgPid = fg ? pidInRunning(list, fg) : '';
      for (var i = 0; i < list.length; i++) {
        var a = list[i];
        if (!a || typeof a.id !== 'string' || !HDMI_APP.test(a.id)) continue;
        var pid = a.processid ? String(a.processid) : '';
        if (!pid) continue;
        if (a.id === fg) {
          staleFront = { id: fg, pid: pid };
          continue;
        }
        if (fgPid && pid === fgPid) continue;
        lunaFn('com.webos.applicationManager/closeByAppId', { id: a.id }, function () {});
      }
    });
  });
}

function apply(cb) {
  cb = cb || function () {};
  var file = hideTarget();
  if (!file) return cb({ ok: true });
  var want = hideEnabled();
  var isMounted = hideMounted(file);
  if (want && !isMounted) {
    var raw, next;
    try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
      console.error('inputs: could not read InputBanner.qml: ' + e.message);
      return cb({ ok: false, error: e.message });
    }
    next = patchLaunchBanner(raw);
    if (!next) {
      console.error('inputs: this firmware\'s InputBanner.qml is not the one known, so the launch banner is left as LG made it');
      return cb({ ok: false, error: msg('srv.inputs.bannerCannotHide', 'this TV\'s input banner cannot be hidden safely on this firmware') });
    }
    try {
      util.mkdirp(ownDir());
      fs.writeFileSync(ownFile(), next, 'utf8');
    } catch (e2) {
      console.error('inputs: could not write InputBanner.qml: ' + e2.message);
      return cb({ ok: false, error: e2.message });
    }
    return execFn('/bin/mount', ['--bind', ownFile(), file], { timeout: 5000 }, function (err) {
      if (err) {
        console.error('inputs: could not mount InputBanner.qml: ' + err.message);
        return cb({ ok: false, error: err.message });
      }
      console.log('inputs: hiding the input launch banner is mounted');
      refreshBackgroundInputs();
      cb({ ok: true });
    });
  }
  if (!want && isMounted) {
    return execFn('/bin/umount', [file], { timeout: 5000 }, function (err) {
      if (err) {
        console.error('inputs: could not unmount InputBanner.qml: ' + err.message);
        return cb({ ok: false, error: err.message });
      }
      console.log('inputs: LG\'s input launch banner is back');
      refreshBackgroundInputs();
      cb({ ok: true });
    });
  }
  cb({ ok: true });
}

/*
 * Whether eim lists a SIMPLINK device on the input appId opens that takes the
 * remote's keys: a player or set-top box, not an audio system (CEC device
 * type 5), such as a sound bar on the ARC port.
 */
function hasSimplinkDevice(appId, cb) {
  lunaFn('com.webos.service.eim/getAllInputStatus', {}, function (r) {
    var list = r && Object.prototype.toString.call(r.devices) === '[object Array]' ? r.devices : [];
    for (var i = 0; i < list.length; i++) {
      var d = list[i] || {};
      if (d.appId !== appId) continue;
      var subs = Object.prototype.toString.call(d.subList) === '[object Array]' ? d.subList : [];
      for (var k = 0; k < subs.length; k++) {
        if (subs[k] && subs[k].id === 'SIMPLINK' && subs[k].cecpDevType !== 5) return cb(true);
      }
      return cb(false);
    }
    cb(false);
  });
}

function closeBanner(appId) {
  hasSimplinkDevice(appId, function (yes) {
    // Gone from the front while eim answered, or nothing on it to control.
    if (!yes || front !== appId || !enabled() || hideEnabled()) return;
    lunaFn('com.webos.service.networkinput/test/sendKeyCode', { keyCode: BACK_KEYCODE }, function (r) {
      if (r && r.returnValue) console.log('inputs: closed the input banner on ' + appId);
      else console.error('inputs: could not close the input banner on ' + appId);
    });
  });
}

/*
 * The app in front changed. snapshot: the state as it was when the server
 * started, not a switch someone made.
 */
function onAppChanged(appId, snapshot) {
  var was = front;
  front = String(appId || '');
  if (front === was) return;
  clearTimeout(timer);
  timer = null;
  if (staleFront) {
    clearTimeout(staleTimer);
    staleTimer = null;
    if (front !== staleFront.id) {
      staleTimer = setTimeout(function () {
        staleTimer = null;
        if (!staleFront || front === staleFront.id) return;
        var pending = staleFront;
        staleFront = null;
        closeIfBackground(pending.id, pending.pid);
      }, closeSettleMs);
      if (staleTimer.unref) staleTimer.unref();
    }
  }
  if (snapshot || !enabled() || hideEnabled() || !lunaFn || !HDMI_APP.test(front) || !supported()) return;
  var opened = front;
  timer = setTimeout(function () {
    timer = null;
    if (front === opened) closeBanner(opened);
  }, delayMs);
  if (timer.unref) timer.unref();
}

function setEnabled(on, cb) {
  if (!writeSettings) return cb({ ok: false, error: 'no writeSettings handler configured' });
  if (on && !supported()) {
    return cb({ ok: false, error: msg('srv.inputs.bannerNotHeld', 'this TV\'s input banner does not hold the remote\'s keys back, so there is nothing to close') });
  }
  writeSettings({ inputs: { closeBanner: on } }, function (err) {
    if (err) return cb({ ok: false, error: msg('srv.saveSettingFailed', 'could not save the setting: {error}', { error: err.message }) });
    config.inputs = config.inputs || {};
    config.inputs.closeBanner = on;
    console.log('inputs: closing the input banner switched ' + (on ? 'on' : 'off'));
    cb({ ok: true });
  });
}

function setHideEnabled(on, cb) {
  if (!writeSettings) return cb({ ok: false, error: 'no writeSettings handler configured' });
  if (on && !hideSupported()) {
    return cb({ ok: false, error: msg('srv.inputs.bannerCannotHide', 'this TV\'s input banner cannot be hidden safely on this firmware') });
  }
  writeSettings({ inputs: { hideBanner: on } }, function (err) {
    if (err) return cb({ ok: false, error: msg('srv.saveSettingFailed', 'could not save the setting: {error}', { error: err.message }) });
    config.inputs = config.inputs || {};
    config.inputs.hideBanner = on;
    console.log('inputs: hiding the input launch banner switched ' + (on ? 'on' : 'off'));
    apply(cb);
  });
}

// null where neither banner option applies: the Inputs tab then leaves the group out.
function summary() {
  var canClose = supported();
  var canHide = hideSupported();
  if (!canClose && !canHide) return null;
  if (!canHide) return { closeBanner: enabled() };
  return { closeBanner: enabled(), closeSupported: canClose, hideBanner: hideEnabled(), hideSupported: true };
}

module.exports = {
  DELAY_MS: DELAY_MS,
  BACK_KEYCODE: BACK_KEYCODE,
  init: init,
  apply: apply,
  patchLaunchBanner: patchLaunchBanner,
  enabled: enabled,
  supported: supported,
  hideEnabled: hideEnabled,
  hideSupported: hideSupported,
  onAppChanged: onAppChanged,
  setEnabled: setEnabled,
  setHideEnabled: setHideEnabled,
  summary: summary
};
