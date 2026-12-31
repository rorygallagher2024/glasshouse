/*
 * Magic Remote buttons that lginput2 does not deliver. Read the measured
 * Magic Remote report directly, without grabbing the device or sending keys.
 */
var fs = require('fs');
var constants = require('constants');
var path = require('path');
var util = require('./util');
var remotes = require('./remotes');

var BUTTONS = {
  disneyplus: { driver: /KEY_DISNEY/i, table: /IR_KEY_DISNEY|Key_webOS_Disney/i },
  lgchannels: { driver: /KEY_LG_?CHANNEL/i, table: /IR_KEY_LG_?CHANNEL|Key_webOS_LGChannels/i },
  rakutentv: { driver: /KEY_RAKUTEN/i, table: /IR_KEY_RAKUTEN|Key_webOS_Rakuten/i },
  // An XKB entry for Alexa does not tell whether lginput2 sends Alexa.
  alexa: { driver: /KEY_(?:ALEXA|AMAZON_?VOICE)/i }
};
var POLL_MS = 20;
var RESCAN_MS = 1000;
var WAKE_QUIET_MS = 250;
var CONFIRM_MS = 100;
var MAX_GAP_MS = 150;

function create(opts) {
  var major = parseInt(opts.webosVersion, 10);
  /** @type {typeof fs} */
  var files = opts.fs || fs;
  var sysfs = opts.sysfs || '/sys/class/hidraw';
  var devices = opts.devices || '/dev';
  var now = opts.now || util.monotonicMs;
  var later = opts.setTimeout || setTimeout;
  var cancelTimer = opts.clearTimeout || clearTimeout;
  var holdMs = opts.holdMs;
  var eligible = null, observer = null;
  var learned = opts.learned || function () { return null; };
  var targets = {}, receive = null;
  var timer = null, fd = null, device = null;
  var nextScan = 0, quietUntil = 0, gesture = null;
  var awaitingRelease = {}, observedCode = 0, observedAt = 0;
  // A hidraw read consumes one report. A 20-byte buffer would make larger
  // reports look short enough to be keys after the kernel truncates them.
  var buffer = null, actions = {};

  function fallbackKeys() {
    if (!(major >= 4 && major <= 10)) return [];
    if (eligible) return eligible;
    try {
      var driver = files.readFileSync(opts.driver || '/usr/sbin/lginput2', 'binary');
      var table = files.readFileSync(opts.keyTable || '/usr/share/X11/xkb/keycodes/lg', 'utf8');
      eligible = [];
      if (/\bKEY_NETFLIX\b/.test(driver) && /<IR_KEY_NETFLIX>/.test(table)) {
        eligible = Object.keys(BUTTONS).filter(function (key) {
          var button = BUTTONS[key];
          return !button.driver.test(driver) && !(button.table && button.table.test(table));
        });
      }
      return eligible;
    } catch (e) { return []; }
  }

  function keys() {
    var builtin = fallbackKeys(), local = learned();
    return builtin.concat(local ? Object.keys(local.radio).filter(function (key) {
      return builtin.indexOf(key) === -1;
    }) : []);
  }

  function codes(model, observing) {
    var local = learned();
    var radio = local && local.names.indexOf(model) !== -1 ? local.radio : {};
    var builtin = (remotes.find(model) || {}).radio || {}, byCode = {};
    (observing ? Object.keys(builtin) : fallbackKeys()).forEach(function (key) {
      if (builtin[key] && (observing || !radio[key])) byCode[builtin[key]] = key;
    });
    Object.keys(radio).forEach(function (key) { byCode[radio[key]] = key; });
    return byCode;
  }

  function identity(name) {
    var entry = path.join(sysfs, name, 'device');
    try {
      var match = /^HID_NAME=(LGE MR[A-Z0-9._-]{0,40})\r?$/im.exec(files.readFileSync(path.join(entry, 'uevent'), 'utf8'));
      return match && { name: name, id: files.realpathSync(entry), model: 'LGE ' + remotes.normalizeName(match[1]) };
    } catch (e) { return null; }
  }

  function supports(model) {
    return Object.keys(codes(model, true)).length > 0;
  }

  function findDevice(any) {
    try {
      var names = files.readdirSync(sysfs);
      var found = null;
      for (var i = 0; i < names.length; i++) {
        if (!/^hidraw\d+$/.test(names[i])) continue;
        var item = identity(names[i]);
        if (!item || !(any || supports(item.model))) continue;
        if (found) return null;
        found = item;
      }
      return found;
    } catch (e) { return null; }
  }

  function availableName() {
    var found = findDevice(true);
    if (!found) return null;
    try {
      return files.statSync(path.join(devices, found.name)).isCharacterDevice() ? found.model : null;
    } catch (e) { return null; }
  }

  function finish(released) {
    var ended = gesture;
    gesture = null;
    if (!ended) return;
    if (observer) {
      if (released && !ended.confirmed) observed(ended.code, true);
      return;
    }
    if (!ended.confirmed) return;
    if (ended.held) {
      // Silence or an intervening report can end a hold before its release.
      // Wait for that release so resumed reports cannot repeat its action.
      if (!released) awaitingRelease[ended.code] = true;
      receive(ended.key, ended.target.hold, 'hold_stop');
    } else if (released && ended.target.press) receive(ended.key, ended.target.press, 'press');
  }

  function close() {
    finish(false);
    if (fd !== null) {
      try { files.closeSync(fd); } catch (e) {}
    }
    fd = null;
    device = null;
  }

  function observed(code, brief) {
    // A short report can light a known key, but wake noise must not become an assignment.
    observer({ model: device.model, code: code, key: codes(device.model, true)[code], brief: !!brief });
  }

  function scan(at) {
    nextScan = at + RESCAN_MS;
    var found = findDevice(!!observer);
    if (device && found && device.id === found.id && device.name === found.name && device.model === found.model) return;
    close();
    if (!found) return;
    try {
      fd = files.openSync(path.join(devices, found.name), constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
      var opened = identity(found.name);
      if (!files.fstatSync(fd).isCharacterDevice() || !opened || opened.id !== found.id || opened.model !== found.model) return close();
      device = found;
      mapActions();
      quietUntil = at + WAKE_QUIET_MS;
    } catch (e) { close(); }
  }

  function report(flag, code, at) {
    if (code === 0x3e || code === 0x3f) {
      quietUntil = at + WAKE_QUIET_MS;
      return finish(false);
    }
    if (gesture && at - gesture.last > MAX_GAP_MS) finish(false);
    if (flag === 0) {
      if (code === 0 || code === observedCode) observedCode = 0;
      if (code === 0) awaitingRelease = {};
      else delete awaitingRelease[code];
    }
    if (flag === 0x80 && code === observedCode && at - observedAt <= MAX_GAP_MS) {
      observedAt = at;
      return;
    }
    if (at < quietUntil) return;
    if (flag === 0 && gesture && (code === 0 || code === gesture.code)) return finish(true);
    var pressed = flag === 0x80 && code && !awaitingRelease[code];
    var target = pressed && (observer || actions[code]);
    if (!target || (gesture && gesture.code !== code)) finish(false);
    if (!target) return;
    if (!gesture) gesture = { code: code, key: target.key, target: target, start: at, last: at, count: 0, confirmed: false, held: false };
    gesture.last = at;
    gesture.count++;
    if (!gesture.confirmed && gesture.count >= 3 && at - gesture.start >= CONFIRM_MS) {
      gesture.confirmed = true;
      if (observer) { observedCode = code; observedAt = at; observed(code); }
    }
    if (observer) return;
    if (gesture.confirmed && !gesture.held && target.hold && at - gesture.start >= holdMs) {
      gesture.held = true;
      receive(target.key, target.hold, 'hold_start');
    }
  }

  function drain(at) {
    for (var i = 0; fd !== null && i < 32; i++) {
      var length;
      try { length = files.readSync(fd, buffer, 0, buffer.length, null); }
      catch (e) {
        if (e.code !== 'EAGAIN' && e.code !== 'EWOULDBLOCK' && e.code !== 'EINTR') close();
        return;
      }
      if (!length) return close();
      var keyReport = length === 20 && buffer[0] === 0xfd;
      var flag = keyReport ? buffer[17] : 0;
      var code = keyReport ? buffer[18] : 0;
      buffer.fill(0, 0, length);
      if (keyReport) report(flag, code, at);
    }
  }

  function poll() {
    timer = null;
    var at = now();
    if (at >= nextScan) scan(at);
    if (fd !== null) drain(at);
    if (gesture && at - gesture.last > MAX_GAP_MS) finish(false);
    if (!timer && wanted()) schedule(fd === null ? Math.max(0, nextScan - at) : POLL_MS);
  }

  function schedule(ms) {
    timer = later(poll, ms);
    if (timer.unref) timer.unref();
  }

  function restart() {
    if (timer !== null) cancelTimer(timer);
    timer = null;
    close();
    nextScan = now();
    if (wanted()) schedule(0);
  }

  function mapActions() {
    actions = {};
    if (!device) return;
    var keysByCode = codes(device.model);
    Object.keys(keysByCode).forEach(function (code) { actions[code] = targets[keysByCode[code]]; });
  }

  function wanted() { return observer || Object.keys(targets).length; }

  function watch(assignments, onAction) {
    if (gesture && !observer) {
      var current = assignments[gesture.key], old = gesture.target;
      if (!current || current.press !== old.press || current.hold !== old.hold) finish(false);
    }
    targets = {};
    Object.keys(assignments).forEach(function (key) {
      var target = assignments[key];
      if (target.press || target.hold) targets[key] = target;
    });
    mapActions();
    receive = onAction;
    update();
  }

  function update() {
    if (wanted()) {
      if (!buffer) buffer = util.allocBuffer(4096);
      if (timer === null) schedule(0);
    } else {
      restart();
      awaitingRelease = {};
      buffer = null;
    }
  }

  function observe(onReport) {
    // Drop a press or end a hold before handing the reader to the observer.
    if (gesture && !observer) awaitingRelease[gesture.code] = true;
    close();
    observer = onReport;
    update();
    restart();
  }

  return { keys: keys, supports: supports, connected: function () { return !!findDevice(false); }, observe: observe,
    name: availableName, watch: watch, restart: restart };
}

module.exports = { create: create };
