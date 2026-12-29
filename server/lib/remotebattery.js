/*
 * The Magic Remote's battery, from its Bluetooth Battery Service. LG's own
 * pairing file has only the remote model's battery thresholds (see
 * readRemoteInfo in telemetry.js), so the level is read from the remote itself.
 * Strict ES5 for Node 0.12.2 on webOS 4.
 *
 * lginput2 holds the remote's own connection; the Bluetooth service reads the
 * level only over a GATT connection of its own, so each read connects, reads
 * and disconnects. Only a remote lginput2 has connected is read: one asleep is
 * not woken for it. It sleeps soon after it is put down, so the read waits for
 * it to wake: the first time after the TV switches on, then at most hourly.
 * See docs/development/TV-RESEARCH.md.
 */

var path = require('path');
var util = require('./util');
var lunaTransport = require('./luna');

var BT = 'com.webos.service.bluetooth2';
var BATTERY_SERVICE = '0000180f-0000-1000-8000-00805f9b34fb';
var BATTERY_LEVEL = '00002a19-0000-1000-8000-00805f9b34fb';
var HOUR_MS = 3600000;
// A failed read is tried again at the next wake after this.
var RETRY_MS = 300000;
// For a remote kept awake, which announces no new connection.
var CHECK_MS = 600000;
// After the remote connects, before a second connection to it.
var SETTLE_MS = 3000;
// discoverServices answers before the services can be read.
var DISCOVER_MS = 2000;
var discoverMs = DISCOVER_MS;
// The steps some remotes give instead of a percentage (deviceLevelFrom).
var STEPS = ['high', 'mid', 'low'];
// LG's pairing file (mrcu1.info) records the remote's Mid and Low thresholds
// ("Battery = 52(M) 35(L)" on MR24/MR25); used when no thresholds were parsed.
var DEFAULT_MID_THRESHOLD = 52;
var DEFAULT_LOW_THRESHOLD = 35;
var settleMs = SETTLE_MS;
/*
 * The Bluetooth read connects to the remote alongside lginput2's own
 * connection. It has been tried on webOS 9 (C2), 10 (C4) and 11 (C4); on a
 * webOS 5 TV the remote lost its pointer and some buttons after waking, until
 * a reboot, once v0.97.0 began reading. Keep pre-9 stacks on LG's own battery
 * API; webOS 9 to 11 select the paired remote and inspect its Battery Service,
 * falling back to getDeviceInfo's coarse step when GATT is unavailable.
 */
var webosVersion = '';
var getRemoteInfo = function () { return null; };
var attemptedMac = null;
var attemptedStatus = 'unavailable';

/** @type {function(string, Object, function(any): void): void} */
var luna = null;
var onLevel = null;
var timer = null;
var subscription = null;
var isOnFn = function () { return true; };
var busy = false;
// When the next read is wanted; 0 is at the next chance.
var dueAt = 0;
// { level: 0-100, at: Unix ms, mac: string|null, source, step } once read;
// step is 'high', 'mid' or 'low' when the remote gave only that.
var last = null;
var stateFile = null;
var connected = false;
var isBle = false;
var lowStrength = null;
var firmware = null;

function sameAddress(a, b) {
  return !!(a && b && a.toLowerCase() === b.toLowerCase());
}

function gattPlatformSupported() {
  return /^(9|10|11)\./.test(webosVersion);
}

function remoteDevice(devices, mac) {
  var candidates = [];
  for (var i = 0; i < (devices || []).length; i++) {
    var d = devices[i];
    if (!d || !d.paired || !d.address) continue;
    // LG's pairing identity is stronger than a Bluetooth display name, which
    // can differ between firmware versions and replacement remote models.
    if (mac && sameAddress(mac, d.address)) return d;
    if (d.typeOfDevice === 'ble' && /^LGE MR/i.test(d.name || '')) {
      candidates.push(d);
    }
  }
  // Multiple saved remotes are not evidence of which one is in use.
  return !mac && candidates.length === 1 ? candidates[0] : null;
}

function sameUUID(value, uuid) {
  if (typeof value !== 'string') return false;
  value = value.toLowerCase();
  if (/^[0-9a-f]{4}$/.test(value)) value = '0000' + value;
  if (/^[0-9a-f]{8}$/.test(value)) value += '-0000-1000-8000-00805f9b34fb';
  return value === uuid;
}

// null means the firmware did not provide a usable service list. Older
// bluetooth2 implementations can still answer the standard read directly.
function batteryServiceAvailable(result) {
  if (!result || !result.returnValue || !Array.isArray(result.services) || !result.services.length) return null;
  for (var i = 0; i < result.services.length; i++) {
    var service = result.services[i];
    if (!service || !sameUUID(service.service, BATTERY_SERVICE)) continue;
    if (!Array.isArray(service.characteristics)) return null;
    for (var j = 0; j < service.characteristics.length; j++) {
      var characteristic = service.characteristics[j];
      if (characteristic && sameUUID(characteristic.characteristic, BATTERY_LEVEL)) {
        return !characteristic.properties || characteristic.properties.read !== false;
      }
    }
  }
  return false;
}

function remoteAddress(devices) {
  var device = remoteDevice(devices, null);
  return device ? device.address : null;
}

function levelFrom(r) {
  var bytes = r && r.returnValue && r.value && r.value.value && r.value.value.bytes;
  var n = bytes && bytes.length ? bytes[0] : null;
  return validLevel(n) ? n : null;
}

function validLevel(n) {
  return typeof n === 'number' && isFinite(n) && n >= 0 && n <= 100;
}

/*
 * A percentage, or one of three steps: an MR19 on a C9 (webOS 4.5, remote
 * firmware 18.61.13.19358) and an MR25GA on a C5 (webOS 11.2) answered "MID".
 * The steps are given as 100, 50 and 10 so the sensor stays a percentage, with
 * LOW under the usual low-battery alerts, without opening a Bluetooth GATT
 * connection.
 */
function deviceLevelFrom(info) {
  var n = info && info.returnValue ? info.batteryLevel : null;
  // On a B8 (webOS 4.4), getDeviceInfo answers batteryLevel 0 with a zero
  // bdAddress while the remote is asleep.
  if (n === 0 && info && info.bdAddress === '00:00:00:00:00:00') return null;
  if (validLevel(n)) return n;
  if (typeof n === 'string') {
    switch (n.toUpperCase()) {
      case 'HIGH':
        return 100;
      case 'MID':
        return 50;
      case 'LOW':
        return 10;
    }
  }
  return null;
}

// 'high', 'mid' or 'low' where getDeviceInfo gave a step rather than a
// percentage, so the level deviceLevelFrom stands in for it can be told apart.
function deviceStepFrom(info) {
  var n = info && info.returnValue ? info.batteryLevel : null;
  if (typeof n !== 'string') return null;
  var step = n.toLowerCase();
  return STEPS.indexOf(step) !== -1 ? step : null;
}

/*
 * The step a saved reading stands in for. A file from before steps were kept
 * has no step field: there getDeviceInfo's 100, 50 or 10 is taken as the step,
 * as a step remote would otherwise show a percentage until its next read. A
 * webOS 4 remote's true 100, 50 or 10 then reads High, Medium or Low until then.
 */
function savedStep(saved) {
  if (STEPS.indexOf(saved.step) !== -1) return saved.step;
  if (saved.step !== undefined || saved.source !== 'mrcu') return null;
  return { 100: 'high', 50: 'mid', 10: 'low' }[saved.level] || null;
}

// Whether an exact percentage still fits LG's reported High/Mid/Low band.
function fitsStep(exactLevel, step, info) {
  if (!validLevel(exactLevel) || !step) return false;
  var mid = info && validLevel(info.batteryMid) ? info.batteryMid : DEFAULT_MID_THRESHOLD;
  var low = info && validLevel(info.batteryLow) ? info.batteryLow : DEFAULT_LOW_THRESHOLD;
  if (low >= mid) {
    mid = DEFAULT_MID_THRESHOLD;
    low = DEFAULT_LOW_THRESHOLD;
  }
  if (step === 'high') return exactLevel > mid;
  if (step === 'mid') return exactLevel > low && exactLevel <= mid;
  if (step === 'low') return exactLevel <= low;
  return false;
}

function saveLevel(level, mac, source, step) {
  step = step || null;
  var changed = !last || last.level !== level || !sameAddress(last.mac, mac);
  last = { level: level, at: Date.now(), mac: mac, source: source, step: step };
  if (stateFile) {
    try {
      util.writeJsonAtomic(stateFile, {
        level: last.level, at: last.at, mac: last.mac, source: last.source, step: last.step,
        lowStrength: lowStrength
      });
    } catch (e) {}
  }
  if (changed && onLevel) onLevel(level);
}

/**
 * Reads the level once, unless a read is under way or the remote is not
 * connected. done gets the level, or null when there is none this time.
 * @param {function(?number): void} [done]
 */
function read(done) {
  done = done || function () {};
  if (!luna || busy) return done(null);
  busy = true;
  var clientId = null;
  // Whether the remote was connected to; until then nothing is put off.
  var tried = false;
  var identity = getRemoteInfo();
  var address = identity && identity.mac;
  var source = 'mrcu';
  var status = 'unavailable';
  // The step getDeviceInfo gave in place of a percentage, if it did.
  var step = null;
  // On a GATT-capable platform, a coarse step alone (before Bluetooth is
  // confirmed after a restart, or when GATT fails) retries after RETRY_MS.
  var retrySoon = false;

  function keepExact() {
    return !!(step && last && !last.step && sameAddress(last.mac, address) &&
      fitsStep(last.level, step, identity));
  }

  function finish(level) {
    function end() {
      busy = false;
      if (tried) {
        dueAt = Date.now() + (level !== null && !retrySoon ? HOUR_MS : RETRY_MS);
        attemptedMac = address;
        attemptedStatus = status;
      }
      var current = getRemoteInfo();
      if (current && current.mac && !sameAddress(current.mac, address)) level = null;
      if (level !== null) saveLevel(level, address, source, source === 'mrcu' ? step : null);
      done(level);
    }
    // Always given back, whatever failed after connecting.
    if (clientId) luna(BT + '/gatt/disconnect', { clientId: clientId }, function () { end(); });
    else end();
  }

  function readDeviceInfo(onResult) {
    luna('com.webos.service.mrcu/getDeviceInfo', { subscribe: false, deviceName: 'MagicRemote_1' }, function (info) {
      if (address && info && info.bdAddress && info.bdAddress !== '00:00:00:00:00:00' &&
          !sameAddress(address, info.bdAddress)) return onResult(null);
      if (info && typeof info.lowStrength === 'boolean') {
        lowStrength = info.lowStrength;
      }
      if (info && typeof info.fwVer === 'string' && info.fwVer.length > 0 && !/^[0.]+$/.test(info.fwVer)) {
        firmware = info.fwVer;
      }
      if (!address && info && info.returnValue && typeof info.bdAddress === 'string' &&
          info.bdAddress !== '00:00:00:00:00:00') {
        address = info.bdAddress;
      }
      step = deviceStepFrom(info);
      onResult(deviceLevelFrom(info));
    });
  }

  luna('com.webos.service.mrcu/getConnectionStatus', {}, function (st) {
    // Asked once, getConnectionStatus gives isBleRemocon false even with the
    // Magic Remote connected (B8 on 4.4, C2 on 9.2); only the subscription's
    // updates carry true. So this answer can confirm it, never clear it.
    if (st && typeof st.connected === 'boolean') connected = st.connected;
    if (st && st.isBleRemocon === true) isBle = true;
    if (!st || !st.returnValue || !st.connected) return finish(null);
    // webOS 4 has the exact charge here (a B8's went from 49 to 63 with other
    // batteries), and its gatt/connect answers with no clientId to disconnect
    // by. webOS 9 and 10 answer "-", and webOS 11 answers only coarse steps
    // ("HIGH"/"MID"/"LOW"); on 9 to 11 read the exact percentage over GATT and
    // keep any coarse step as a fallback when GATT cannot read it.
    readDeviceInfo(function (dl) {
      if (dl !== null && !step) {
        tried = true;
        return finish(dl);
      }
      if (!gattPlatformSupported()) {
        if (dl !== null) {
          tried = true;
          return finish(dl);
        }
        tried = true;
        status = 'unsupported';
        return finish(null);
      }
      if (!isBle) {
        if (dl !== null) {
          tried = true;
          retrySoon = true;
          return finish(keepExact() ? null : dl);
        }
        return finish(null);
      }
      tried = true;
      readGatt(dl);
    });
  });

  function readGatt(fallbackLevel) {
    function finishGatt(level) {
      if (level !== null) return finish(level);
      if (fallbackLevel !== null) {
        source = 'mrcu';
        if (status !== 'unsupported') retrySoon = true;
        return finish(keepExact() ? null : fallbackLevel);
      }
      return finish(null);
    }
    luna(BT + '/device/getStatus', {}, function (ds) {
      var device = remoteDevice(ds && ds.returnValue && ds.devices, address);
      if (!device) return finishGatt(null);
      address = device.address;
      tried = true;
      source = 'bluetooth';
      luna(BT + '/gatt/connect', { address: address }, function (c) {
        clientId = c && c.returnValue && c.clientId ? String(c.clientId) : null;
        if (!clientId) return finishGatt(null);
        luna(BT + '/gatt/discoverServices', { address: address }, function (disc) {
          if (!disc || !disc.returnValue) return finishGatt(null);
          setTimeout(function () { readGattLevel(finishGatt); }, discoverMs);
        });
      });
    });
  }

  function readGattLevel(finishGatt) {
    luna(BT + '/gatt/getServices', { address: address }, function (services) {
      if (batteryServiceAvailable(services) === false) {
        status = 'unsupported';
        return finishGatt(null);
      }
      luna(BT + '/gatt/readCharacteristicValue', {
        clientId: clientId, service: BATTERY_SERVICE, characteristic: BATTERY_LEVEL
      }, function (r) { finishGatt(levelFrom(r)); });
    });
  }
}

function due() {
  var remote = getRemoteInfo();
  var changed = remote && remote.mac && !sameAddress(remote.mac, attemptedMac || (last && last.mac));
  return (Date.now() >= dueAt || changed) && isOnFn();
}

// lginput2's connection status: a remote waking is the chance to read.
function connectionChanged(st) {
  if (st) {
    if (typeof st.connected === 'boolean') connected = st.connected;
    if (typeof st.isBleRemocon === 'boolean') isBle = st.isBleRemocon;
  }
  if (st && st.connected && st.isBleRemocon && due()) setTimeout(function () { if (due()) read(); }, settleMs);
}

// The TV has switched on: read at the remote's next wake.
function poweredOn() {
  dueAt = 0;
}

/**
 * Starts watching for the remote to wake.
 * @param {function(): boolean} isOn whether the TV is on; nothing is read in
 *   standby
 */
function start(isOn) {
  stop();
  isOnFn = isOn;
  dueAt = 0;
  connected = false;
  isBle = false;
  subscription = new lunaTransport.Subscription('com.webos.service.mrcu/getConnectionStatus',
    { subscribe: true }, null, { message: connectionChanged });
  subscription.start();
  timer = setInterval(function () { if (due()) read(); }, CHECK_MS);
  if (luna) {
    luna('com.webos.service.mrcu/getDeviceInfo', { subscribe: false, deviceName: 'MagicRemote_1' }, function (info) {
      if (info && typeof info.lowStrength === 'boolean') {
        lowStrength = info.lowStrength;
      }
      if (info && typeof info.fwVer === 'string' && info.fwVer.length > 0 && !/^[0.]+$/.test(info.fwVer)) {
        firmware = info.fwVer;
      }
      var remote = getRemoteInfo();
      if (level(remote && remote.mac) === null) {
        var dl = deviceLevelFrom(info);
        if (dl !== null) {
          var mac = (info && typeof info.bdAddress === 'string' && info.bdAddress !== '00:00:00:00:00:00') ? info.bdAddress : null;
          if (!remote || !remote.mac || sameAddress(remote.mac, mac)) saveLevel(dl, mac, 'mrcu', deviceStepFrom(info));
        }
      }
    });
  }
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
  if (subscription) { subscription.stop(); subscription = null; }
}

// The last level read, or null before one has been.
function level(mac) {
  if (!last) return null;
  if (mac && !sameAddress(mac, last.mac)) return null;
  return last.level;
}

function details(remote) {
  var available = level(remote && remote.mac) !== null;
  return {
    batteryUpdatedAt: available && last ? last.at : null,
    batterySource: available && last ? last.source || null : null,
    batteryStep: available && last ? last.step || null : null,
    batteryStatus: available ? 'available' : sameAddress(attemptedMac, remote && remote.mac)
      ? attemptedStatus : 'waiting'
  };
}

/**
 * @param {Object} [opts]
 * @param {function(string, Object, function(any): void): void} [opts.luna]
 * @param {function(number): void} [opts.onLevel] called when the level changes
 * @param {number} [opts.discoverMs] the wait after discoverServices, for tests
 * @param {number} [opts.settleMs] the wait after the remote connects, for tests
 * @param {string} [opts.stateDir] where to save the last known level
 * @param {string} [opts.stateFile] override file path for tests
 * @param {?string} [opts.webosVersion] as the TV reports it
 * @param {function(): Object} [opts.getRemoteInfo] current pairing identity
 */
function init(opts) {
  opts = opts || {};
  luna = opts.luna;
  discoverMs = opts.discoverMs !== undefined ? opts.discoverMs : DISCOVER_MS;
  settleMs = opts.settleMs !== undefined ? opts.settleMs : SETTLE_MS;
  webosVersion = String(opts.webosVersion || '');
  getRemoteInfo = opts.getRemoteInfo || function () { return null; };
  attemptedMac = null;
  attemptedStatus = 'unavailable';
  onLevel = opts.onLevel || null;
  busy = false;
  dueAt = 0;
  connected = false;
  isBle = false;
  lowStrength = null;
  firmware = null;
  isOnFn = function () { return true; };
  stateFile = opts.stateFile !== undefined ? opts.stateFile :
    (opts.stateDir ? path.join(opts.stateDir, 'remote-battery.json') : null);
  var saved = stateFile ? util.readJson(stateFile, null) : null;
  if (saved && validLevel(saved.level)) {
    var at = typeof saved.at === 'number' && isFinite(saved.at) && saved.at > 0 ? saved.at : null;
    last = { level: saved.level, at: at, mac: saved.mac || null, source: saved.source || null,
      step: savedStep(saved) };
    if (typeof saved.lowStrength === 'boolean') lowStrength = saved.lowStrength;
  } else {
    last = null;
  }
}

module.exports = {
  init: init,
  start: start,
  stop: stop,
  read: read,
  poweredOn: poweredOn,
  connectionChanged: connectionChanged,
  level: level,
  details: details,
  connected: function () { return connected; },
  isBle: function () { return isBle; },
  signal: function () {
    if (lowStrength === null) return null;
    return lowStrength ? 'weak' : 'good';
  },
  lowStrength: function () { return lowStrength; },
  firmware: function () { return firmware; },
  remoteAddress: remoteAddress,
  levelFrom: levelFrom,
  deviceLevelFrom: deviceLevelFrom,
  deviceStepFrom: deviceStepFrom,
  fitsStep: fitsStep
};

