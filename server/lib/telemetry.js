/**
 * telemetry.js - Device telemetry, hardware detection, and procfs profiling for webOS
 *
 * Gathers system hardware info, CPU/memory stats, process tree profiling,
 * HDMI PHY receiver diagnostics, network throughput, and audio/picture configurations.
 *
 * Strict ES5 for Node 0.12.2 on webOS 4.
 */

var msg = require('./say').msg;
var fs = require('fs');
var dns = require('dns');
var net = require('net');
var readTrimmed = require('./util').readTrimmed;
var toInt = require('./util').toInt;
var signalInfoSupported = require('./util').signalInfoSupported;
var localAddress4 = require('./util').localAddress4;
var localAddress6 = require('./util').localAddress6;
var hexColor = require('./util').hexColor;
var path = require('path');
var execFile = require('./children').execFile;
var names = require('./names');
var hdmiLink = require('./hdmilink');
var audio = require('./audio');
var evenRate = require('./evenrate');
var power = require('./power');
var timers = require('./timers');

// LG's own reading where it exists. Models without it (the 55QNED826QB, webOS
// 7.6) still have the kernel's thermal zone, in millidegrees: 68000 = 68 C.
var LG_THERMAL = '/proc/lg/pm/temperature';
var SYS_THERMAL = '/sys/class/thermal/thermal_zone0/temp';
var THERMAL_SOURCE = fs.existsSync(LG_THERMAL) ? LG_THERMAL : fs.existsSync(SYS_THERMAL) ? SYS_THERMAL : null;
var THERMAL_PRESENT = !!THERMAL_SOURCE;
var EMMC_WEAR_PRESENT = fs.existsSync('/sys/block/mmcblk0/device/life_time');

var lunaFn = null;
// The luna queue's first lane, for the device detection the start waits on.
var lunaFirstFn = null;
var lunaCachedFn = null;
var configObj = null;
/** @type {typeof import('./oled')} */
var oledModule = null;
/** @type {typeof import('./privacy')} */
var privacyModule = null;
var btStandbyModule = null;
var usbPowerModule = null;
/** @type {typeof import('./screensavers')} */
var screensaversModule = null;
/** @type {typeof import('./game')} */
var gameModule = null;
/** @type {typeof import('./power')} */
var powerModule = null;
/** @type {typeof import('./remotebattery')} */
var remoteBatteryModule = null;
/** @type {typeof import('./resettime')} */
var resettimeModule = null;
/** @type {typeof import('./home')} */
var homeModule = null;
var alwaysReadyScreenOn = false;
var tvwebVersionStr = '0.0.0';

var HARDWARE_INFO = {
  webos: null,
  socArch: null,
  ram: null,
  refreshRate: null,
  eyeSensor: null,
  cell: null,
  tconFirmware: null,
  tconModule: null
};

var hasLogoLight = null;   // null = not yet determined
var powerTimersSeen = null; // LG's On and Off Timers, once the TV's settings are read
/*
 * Whether the TV has given a light sensor reading, kept across restarts as
 * Player State is: Ambient Light is withheld until it has, and while it lived
 * only in memory, a restart whose first reads failed (a TV starting from
 * standby) took the entity out of Home Assistant and left its statistics
 * without one, until a reading put it back.
 */
var LIGHT_SENSOR_SEEN_FILE = '/var/lib/tvweb/light_sensor_seen';
var hasLightSensor = false;
function noteLightSensorSeen() {
  if (hasLightSensor) return;
  hasLightSensor = true;
  try { fs.writeFileSync(LIGHT_SENSOR_SEEN_FILE, '1\n', 'utf8'); } catch (e) {}
}
/*
 * Whether the light sensor's reading is of the room now. On a B8 (webOS 4.4)
 * it is read only while Energy saving is on Auto, and any other step leaves
 * the last value standing for good. On a TV where something else keeps the
 * sensor going the value still moves: twice, as the first can be a change made
 * on the way out of Auto, and lately.
 */
var LIGHT_MOVED_MS = 10 * 60 * 1000;
var lightOffAuto = null; // { lux, moves, at } since Auto was left
var lightAskAgain = false;
var lightStep = null;    // the step last read, kept over a read that fails
function lightIsLive(step, lux) {
  if (step) lightStep = step;
  if (!lightStep || lightStep === 'auto') {
    // Just back on Auto: the reading in hand is from before, so ask again.
    lightAskAgain = !!lightOffAuto;
    lightOffAuto = null;
    return !lightAskAgain;
  }
  if (!lightOffAuto) lightOffAuto = { lux: lux, moves: 0, at: 0 };
  if (lux !== lightOffAuto.lux) {
    lightOffAuto.lux = lux;
    lightOffAuto.moves++;
    lightOffAuto.at = Date.now();
  }
  return lightOffAuto.moves >= 2 && Date.now() - lightOffAuto.at < LIGHT_MOVED_MS;
}
var lightSensorFailures = 0;
var lastLightSensorProbe = 0;
/*
 * Whether the TV has reported a playback state, kept across restarts as the
 * HDMI fields are: Player State is withheld until it has, and while it lived
 * only in memory, each restart (a B8 waking from deep standby, say) took the
 * entity out of Home Assistant until something next played.
 */
var MEDIA_SEEN_FILE = '/var/lib/tvweb/media_seen';
var hasMediaState = false;
function noteMediaSeen() {
  if (hasMediaState) return;
  hasMediaState = true;
  try { fs.writeFileSync(MEDIA_SEEN_FILE, '1\n', 'utf8'); } catch (e) {}
}

/*
 * What the TV's own player is doing, as { state, playerType, fullScreen }:
 * state 'idle' where the service answers with nothing playing, and null where
 * nothing answers. com.webos.service.acb answers on webOS 4.4 (a B8); a C2
 * (webOS 9.2) has no such service, and com.webos.media/getForegroundAppInfo
 * gives the foreground app's playState ("playing", "paused") instead, and
 * nothing for an external input. fresh skips the cache, for Play/Pause, which
 * sends whichever the player is not doing.
 */
var acbAbsent = false;
var MEDIA_IDLE = { state: 'idle', playerType: null, fullScreen: false };
/*
 * cb(media, noPipe): noPipe is true where the service answered with no media
 * pipe at all, as for an app playing through Web Audio, rather than nothing
 * playing in a pipe it has. On a C1 (webOS 6.4), which has no acb, such an
 * app gets an empty foregroundAppInfo from com.webos.media, as an input does.
 */
// An app can hold more than one player, a paused one listed before the one
// playing: the one playing answers for it, then any with a state.
function playingFirst(list, field) {
  var withState = list.filter(function (p) { return p && p[field]; });
  return withState.filter(function (p) { return String(p[field]) === 'playing'; })[0] || withState[0] || null;
}

function readMediaState(cb, fresh) {
  var ask = fresh ? function (uri, cb2) { lunaFn(uri, {}, cb2); }
                  : function (uri, cb2) { lunaCachedFn(uri, {}, 4000, cb2); };
  function fromMediaService() {
    ask('com.webos.media/getForegroundAppInfo', function (m) {
      var list = (m && m.returnValue !== false && Array.isArray(m.foregroundAppInfo)) ? m.foregroundAppInfo : null;
      if (!list) return cb(null);
      var app = playingFirst(list, 'playState');
      if (app) return cb({ state: String(app.playState), playerType: app.type || null, fullScreen: true });
      cb(MEDIA_IDLE, list.length === 0);
    });
  }
  if (acbAbsent) return fromMediaService();
  ask('com.webos.service.acb/getForegroundAppInfo', function (acb) {
    var pipes = (acb && Array.isArray(acb.acbs)) ? acb.acbs : [];
    var pipe = playingFirst(pipes, 'playStateNow') || pipes[0];
    if (pipe && pipe.playStateNow) {
      return cb({ state: String(pipe.playStateNow), playerType: pipe.playerType || null, fullScreen: pipe.isFullScreen !== false });
    }
    if (acb && acb.returnValue !== false && Array.isArray(acb.acbs)) return cb(MEDIA_IDLE, !pipe);
    if (acb && /Service does not exist/.test(String(acb.errorText))) acbAbsent = true;
    fromMediaService();
  });
}

// HDMI fields the TV has reported. Home Assistant only gets the entities for
// these, and withholding one deletes it there, so the set is kept across
// restarts: a restart with no source connected would otherwise remove them.
var HDMI_SEEN_FILE = '/var/lib/tvweb/hdmi_seen';
var hdmiSeen = {};

function loadHdmiSeen() {
  hdmiSeen = {};
  var saved = readTrimmed(HDMI_SEEN_FILE);
  if (!saved) return;
  var fields = saved.split('\n');
  for (var i = 0; i < fields.length; i++) {
    if (fields[i].trim()) hdmiSeen[fields[i].trim()] = true;
  }
}

function noteHdmiSeen(diag) {
  if (!diag) return;
  var added = false;
  for (var f in diag) {
    if (f !== 'port' && diag[f] !== null && !hdmiSeen[f]) {
      hdmiSeen[f] = true;
      added = true;
    }
  }
  if (!added) return;
  try { fs.writeFileSync(HDMI_SEEN_FILE, Object.keys(hdmiSeen).sort().join('\n') + '\n', 'utf8'); }
  catch (e) {}
}

var prevNet = null;
var TEMP_HISTORY_MAX = 120;
var tempHistory = [];
var bootEpoch = 0;

var lastStats = null;
var lastStatsTime = 0;
// The last collection that finished. expireStats and clearCache leave it: it
// answers for a collection that runs past its limit.
var lastCompleteStats = null;
// Whether a collection has finished since the server started.
var statsCollected = false;
var isCollecting = false;
var statsWaiters = [];
var statsSafetyTimer = null;
// Each collection's number: one given up on cannot finish over a later one.
var statsGeneration = 0;
var statsAbandonTimer = null;
// Past this a collection is taken never to finish (a callback lost on the
// way), and the next caller starts a fresh one.
var STATS_ABANDON_MS = 60000;

var EMMC_CACHE = null;
var SWAP_BACKING_CACHE = null;
var MAC_CACHE = {};
var cachedRemote = null;
var lastRemoteCheck = 0;
var cachedAppStorage = null;
var lastAppStorageCheck = 0;
var APP_STORAGE_TTL = 60000;
var CPU_WINDOW_MS = 700;

var lastPicModes = [];
// HDMI inputs by port (hdmi3), named as the TV's settings name them: the input
// command and the dashboards' buttons take these keys.
var inputNameMap = {};
/*
 * Short app ids an HDMI input reports that are not its port's, to the port's
 * key. A G5 (webOS 10) gave HDMI 3 a button labelled "Sling TV" that the input
 * command refused, so its app id there was evidently not com.webos.app.hdmi3.
 */
var inputAppAliases = {};
var lastInputScan = 0;
var installedApps = [];
// Every app's title by id, hidden ones included: the app list leaves out apps
// hidden from the home screen, but one can still be the app on screen.
var appTitles = {};
var BUILTIN_APP_TITLES = {
  'com.tvweb.dashboard': 'Glasshouse',
  'io.github.rorygallagher2024.lg-webos-dashboard': 'Glasshouse',
  'org.webosbrew.hbchannel': 'Homebrew Channel',
  'com.webos.app.factorywin': 'Service Menu',
  'com.open.hidden.menu': 'Service Menu'
};
var lastAppsScan = 0;

var SOC_ARCH = {
  O22: 'Alpha 9 Gen 5 (O22)',
  O20: 'Alpha 9 Gen 3 (O20)',
  O18: 'Alpha 9 Gen 1 (O18)',
  M16P: 'Alpha 7 (M16P)',
  M16PLUS: 'Alpha 7 (M16P)'
};


var siliconDeferredTimer = null;
var SILICON_INFO_TRIES = 3;
var SILICON_INFO_RETRY_MS = 3000;
var SILICON_DEFERRED_MS = [15000, 45000];
var siliconTries = SILICON_INFO_TRIES;
var siliconRetryMs = SILICON_INFO_RETRY_MS;
var siliconDeferredMs = SILICON_DEFERRED_MS;
var onSiliconInfoFn = null;

function init(opts) {
  opts = opts || {};
  if (siliconDeferredTimer) {
    clearTimeout(siliconDeferredTimer);
    siliconDeferredTimer = null;
  }
  lunaFn = opts.luna;
  lunaFirstFn = opts.lunaFirst || null;
  lunaCachedFn = opts.lunaCached;
  if (lunaFn) alwaysOnSupported();
  configObj = opts.config;
  oledModule = opts.oled;
  privacyModule = opts.privacy;
  btStandbyModule = opts.btStandby || null;
  usbPowerModule = opts.usbPower || null;
  screensaversModule = opts.screensavers;
  gameModule = opts.game;
  powerModule = opts.power || null;
  resettimeModule = opts.resettime || null;
  remoteBatteryModule = opts.remoteBattery || null;
  homeModule = opts.home || null;
  directVolumeFn = typeof opts.directVolume === 'function' ? opts.directVolume : function () { return null; };
  soundSystemLevelFn = typeof opts.soundSystemLevel === 'function' ? opts.soundSystemLevel : function () { return -1; };
  onSiliconInfoFn = typeof opts.onSiliconInfo === 'function' ? opts.onSiliconInfo : null;
  siliconTries = typeof opts.siliconInfoTries === 'number' ? opts.siliconInfoTries : SILICON_INFO_TRIES;
  siliconRetryMs = typeof opts.siliconInfoRetryMs === 'number' ? opts.siliconInfoRetryMs : SILICON_INFO_RETRY_MS;
  siliconDeferredMs = Array.isArray(opts.siliconDeferredMs) ? opts.siliconDeferredMs : SILICON_DEFERRED_MS;
  tvwebVersionStr = opts.tvwebVersion || '0.0.0';
  loadHdmiSeen();
  hasMediaState = readTrimmed(MEDIA_SEEN_FILE) !== null;
  hasLightSensor = readTrimmed(LIGHT_SENSOR_SEEN_FILE) !== null;
}

function meminfo() {
  var out = {}, raw = readTrimmed('/proc/meminfo');
  if (!raw) return out;
  var lines = raw.split('\n');
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (line.indexOf('Mem') === 0 || line.indexOf('Swap') === 0) {
      var m = line.match(/^(\w+):\s+(\d+)/);
      if (m) out[m[1]] = parseInt(m[2], 10);
    }
  }
  return out;
}

function emmcInfo() {
  if (EMMC_CACHE) return EMMC_CACHE;
  var raw = readTrimmed('/sys/block/mmcblk0/device/life_time');
  var eolRaw = readTrimmed('/sys/block/mmcblk0/device/pre_eol_info');
  EMMC_CACHE = emmcWearOf(raw, eolRaw);
  return EMMC_CACHE;
}

/*
 * webOS 2's kernel (3.16) has no life_time or pre_eol_info, but shows the
 * card's whole register block in debugfs, which it asks the card for with the
 * read every start makes. Mounted for that one read, once per server start.
 * Bytes 267 to 269 are the same three values, from eMMC 5.0 (byte 192, 7) on.
 */
var EXT_CSD_READ = 'd=/tmp/glasshouse-debugfs; mkdir -p $d && mount -t debugfs none $d || exit 1; ' +
  'cat $d/mmc0/mmc0:*/ext_csd; umount $d; rmdir $d';
function emmcFromCard(cb) {
  cb = cb || function () {};
  if (EMMC_WEAR_PRESENT || !/^2\./.test(String(detectWebosVersion() || ''))) return cb(false);
  execFile('/bin/sh', ['-c', EXT_CSD_READ], { timeout: 5000 }, function (err, stdout) {
    var card = emmcFromRegisters(stdout);
    if (!card) return cb(false);
    EMMC_CACHE = card;
    EMMC_WEAR_PRESENT = true;
    cb(true);
  });
}

function emmcFromRegisters(text) {
  var hex = String(text || '').trim();
  if (!/^[0-9a-f]{1024}$/i.test(hex)) return null;
  function at(i) { return hex.substr(i * 2, 2); }
  if (parseInt(at(192), 16) < 7 || !(parseInt(at(268), 16) || parseInt(at(269), 16))) return null;
  return emmcWearOf('0x' + at(268) + ' 0x' + at(269), '0x' + at(267));
}

function emmcWearOf(raw, eolRaw) {
  var eolState = names.emmcEol(parseInt(eolRaw, 16));
  var eol = eolState ? eolState.display : 'unknown';
  if (!raw) {
    return { life: 'unknown', wear: 'unknown', health: 'unknown', eol: eol, life_est_a: null, life_est_b: null };
  }

  var parts = raw.split(/\s+/), wearList = [], minHealth = 100;
  // DEVICE_LIFE_TIME_EST_TYP_A and _B as the card gives them: 1 to 10 for each
  // tenth of the estimated life used, 11 beyond it, 0 where not defined.
  var estimates = parts.map(function (p) {
    var v = parseInt(p, 16);
    return v >= 1 && v <= 11 ? v : null;
  });
  for (var i = 0; i < parts.length; i++) {
    var n = parseInt(parts[i], 16);
    if (!n) continue;
    if (n >= 11) {
      wearList.push('>100%');
      minHealth = 0;
    } else {
      wearList.push(((n - 1) * 10) + '-' + (n * 10) + '%');
      var rem = 100 - (n * 10);
      if (rem < minHealth) minHealth = rem;
    }
  }

  var uniqWear = [];
  for (var u = 0; u < wearList.length; u++) {
    if (uniqWear.indexOf(wearList[u]) === -1) uniqWear.push(wearList[u]);
  }
  var wearStr = uniqWear.length ? uniqWear.join(' / ') : '0-10%';
  var healthStr = (minHealth >= 90) ? '>90% (Healthy)' : (minHealth + '% remaining');
  return {
    life: wearStr,
    wear: wearStr,
    health: healthStr,
    eol: eol,
    life_est_a: estimates.length > 0 ? estimates[0] : null,
    life_est_b: estimates.length > 1 ? estimates[1] : null
  };
}

// In millidegrees, which the kernel's thermal zone reads in; LG's file has
// whole degrees.
function socTempMillidegrees() {
  if (!THERMAL_SOURCE) return null;
  var t = toInt(readTrimmed(THERMAL_SOURCE), null);
  if (t !== null && THERMAL_SOURCE !== SYS_THERMAL) t = t * 1000;
  return (t !== null && t > 0) ? t : null;
}

function socTemp(mt) {
  if (mt === undefined) mt = socTempMillidegrees();
  var t = mt === null ? null : Math.round(mt / 1000);
  return t > 0 ? t : null;
}

/*
 * CPU use from /proc/stat: the busy share of each online core over the time
 * since the last reading, and of the whole processor. LG's /proc/lg/pm/status
 * load line is an instant reading against the cores and clock that are up: on
 * a C2 it read 34% beside 6% measured, and with cores parked in a long standby
 * the same small load reads several times higher. Offline cores drop out of
 * /proc/stat, so only cores in both samples are compared, and they count as
 * idle in the whole-processor figure, which is against every core present.
 * A window under CPU_WINDOW_MS returns the last result, so a dashboard polling
 * every second does not cut the window that Home Assistant's figure covers.
 */
var CPU_WINDOW_MS = 5000;
// One window per reader: the dashboards' share one, and Home Assistant's
// publish keeps its own, so a dashboard open in standby does not shrink the
// minute that each published figure stands for to its last few seconds.
var cpuWindows = {};

/*
 * Time each online core has spent in each mode since boot, in USER_HZ ticks,
 * and the boot time in seconds since the epoch, both from /proc/stat. Offline
 * cores are absent from it. guest and guest_nice are left out: the kernel
 * counts them in user and nice already.
 */
var CPU_MODES = ['user', 'nice', 'system', 'idle', 'iowait', 'irq', 'softirq', 'steal'];

function parseProcStat(raw) {
  var ticks = {}, times = { cpus: {}, btime: null };
  var lines = (raw || '').split('\n');
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (line.indexOf('cpu') === 0 && line.length > 3 && line.charAt(3) !== ' ') {
      var m = line.match(/^cpu(\d+)\s+(.*)$/);
      if (m) {
        var f = m[2].trim().split(/\s+/).map(Number), total = 0, modes = {};
        for (var j = 0; j < f.length; j++) {
          total += f[j] || 0;
          if (j < CPU_MODES.length && !isNaN(f[j])) modes[CPU_MODES[j]] = f[j];
        }
        ticks[m[1]] = { total: total, idle: (f[3] || 0) + (f[4] || 0) };
        times.cpus[m[1]] = modes;
        continue;
      }
    }
    if (line.indexOf('btime') === 0) {
      var b = line.match(/^btime\s+(\d+)/);
      if (b) times.btime = parseInt(b[1], 10);
    }
  }
  return { ticks: ticks, times: times };
}

function readCoreTicks() {
  return parseProcStat(readTrimmed('/proc/stat')).ticks;
}

function cpuTimes() {
  return parseProcStat(readTrimmed('/proc/stat')).times;
}

function statCpu(totalCores, at, reader, minMs, ticks) {
  var t = at || Date.now();
  var w = cpuWindows[reader || 'stats'] || (cpuWindows[reader || 'stats'] = { prev: null, last: { cores: {}, overall: null } });
  if (w.prev && t - w.prev.time < (minMs === undefined ? CPU_WINDOW_MS : minMs)) return w.last;
  var now = ticks || readCoreTicks();
  var prev = w.prev;
  w.prev = { time: t, ticks: now };
  if (!prev) return w.last;
  var cores = {}, busy = 0, elapsed = 0;
  Object.keys(now).forEach(function (c) {
    var p = prev.ticks[c];
    if (!p) return;
    var dt = now[c].total - p.total, di = now[c].idle - p.idle;
    // A core taken offline and back can restart its counters.
    if (dt <= 0 || di < 0 || di > dt) return;
    cores[c] = Math.max(0, Math.min(100, Math.round(100 * (dt - di) / dt)));
    busy += dt - di;
    if (dt > elapsed) elapsed = dt;
  });
  var n = Math.max(totalCores || 0, Object.keys(now).length);
  w.last = {
    cores: cores,
    overall: elapsed > 0 && n > 0 ? Math.max(0, Math.min(100, Math.round(100 * busy / (elapsed * n)))) : null
  };
  return w.last;
}

// Home Assistant's figure: the whole processor since its previous publish.
function cpuSincePublish(totalCores, at) {
  return statCpu(totalCores, at, 'publish', 0).overall;
}

// The cores this processor has, online or not, from a range list such as "0-3".
function cpuRange(raw) {
  if (!raw) return null;
  var idx = [], parts = raw.trim().split(',');
  for (var i = 0; i < parts.length; i++) {
    var range = parts[i].split('-');
    var lo = parseInt(range[0], 10);
    var hi = range.length > 1 ? parseInt(range[1], 10) : lo;
    if (isNaN(lo) || isNaN(hi)) continue;
    for (var c = lo; c <= hi; c++) idx.push(c);
  }
  return idx.length ? idx : null;
}

function onlineCpus(status) {
  var idx = cpuRange(readTrimmed('/sys/devices/system/cpu/online'));
  if (idx) return idx;
  var m = (status || '').match(/cpu_num:\s*(\d+)/);
  if (!m) return null;
  var n = parseInt(m[1], 10), out = [];
  for (var k = 0; k < n; k++) out.push(k);
  return out;
}

// /proc/lg/pm/frequency is in kHz; a value of 10000 or under is read as MHz.
function socHz() {
  var v = toInt(readTrimmed('/proc/lg/pm/frequency'), 0);
  if (!v || v < 0) return null;
  var hz = v > 10000 ? v * 1000 : v * 1000000;
  return (hz >= 100e6 && hz <= 10000e6) ? hz : null;
}

function socMhz(hz) {
  if (hz === undefined) hz = socHz();
  return hz === null ? null : Math.round(hz / 1e6);
}

var CPU_PRESENT_CACHE = null;
function presentCpus() {
  if (CPU_PRESENT_CACHE !== null) return CPU_PRESENT_CACHE;
  var raw = readTrimmed('/sys/devices/system/cpu/present');
  CPU_PRESENT_CACHE = cpuRange(raw);
  return CPU_PRESENT_CACHE;
}

function swapBacking() {
  if (SWAP_BACKING_CACHE !== null) return SWAP_BACKING_CACHE;
  var raw = readTrimmed('/proc/swaps');
  if (!raw) return null;
  var lines = raw.split('\n'), best = null, bestSize = -1;
  for (var i = 1; i < lines.length; i++) {
    var f = lines[i].replace(/\s+/g, ' ').trim().split(' ');
    if (f.length < 3 || !f[0]) continue;
    var size = parseInt(f[2], 10);
    if (isNaN(size) || size <= bestSize) continue;
    bestSize = size;
    best = /zram/i.test(f[0]) ? 'zram' : (f[1] === 'file' ? 'file' : 'flash');
  }
  SWAP_BACKING_CACHE = best;
  return best;
}

function wifi() {
  var raw = readTrimmed('/proc/net/wireless');
  if (!raw) return null;
  var lines = raw.split('\n');
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].indexOf('wlan0') !== -1) {
      var f = lines[i].replace(/\s+/g, ' ').trim().split(' ');
      var link = parseFloat(f[2]), level = parseFloat(f[3]);
      if (!link && !level) return null;
      if (level > 127) level = level - 256;
      return { link: link, level: level };
    }
  }
  return null;
}

function ifaceRank(name) {
  var st = readTrimmed('/sys/class/net/' + name + '/operstate');
  if (st) {
    if (st === 'up') return 2;
    if (st === 'down') return 0;
    return 1;
  }
  var car = readTrimmed('/sys/class/net/' + name + '/carrier');
  if (!car) return 1;
  return car === '1' ? 2 : 0;
}

function macAddress(iface) {
  if (!iface) return null;
  if (MAC_CACHE[iface]) return MAC_CACHE[iface];
  var raw = readTrimmed('/sys/class/net/' + iface + '/address');
  if (!raw) return null;
  var mac = raw.toLowerCase();
  if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) return null;
  if (mac === '00:00:00:00:00:00') return null;
  MAC_CACHE[iface] = mac;
  return mac;
}

/*
 * The TV's DNS name, from a reverse lookup of its local addresses. Most
 * home networks have no reverse zone, so no name is the usual answer, and it
 * is cached for the same hour as a name: a network without one is asked that
 * often, not every scrape. The record's own TTL would be the right lifetime,
 * but node's dns gives none for a PTR (node 0.12 for no record type; later
 * versions only for A and AAAA), so it is fixed at 3600 seconds, the TTL
 * hand-run reverse zones commonly give.
 * dns.reverse has no timeout of its own either, so a late answer is dropped
 * and counts as no name.
 * The IPv4 and IPv6 local addresses are cached apart, so neither lookup holds
 * up or replaces the other.
 */
var HOSTNAME_TTL_MS = 3600000;
var HOSTNAME_TIMEOUT_MS = 3000;
var hostnameCaches = {
  4: { address: null, name: null, time: 0, asking: null },
  6: { address: null, name: null, time: 0, asking: null }
};

function reverseName(address, timeoutMs, cb) {
  var done = false;
  var timer = setTimeout(function () { finish(null); }, timeoutMs);
  function finish(name) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    cb(name);
  }
  try {
    dns.reverse(address, function (err, hostnames) {
      var name = !err && hostnames && hostnames[0] ? String(hostnames[0]).replace(/\.$/, '') : null;
      finish(name);
    });
  } catch (e) { finish(null); }
}

// The cached name for address, or null; a stale or missing one is looked up
// behind the answer, so a caller never waits on DNS.
function localHostname(address) {
  if (!address) return null;
  var cache = hostnameCaches[net.isIPv6(address) ? 6 : 4];
  var known = cache.address === address;
  if ((!known || Date.now() - cache.time >= HOSTNAME_TTL_MS) && cache.asking !== address) {
    cache.asking = address;
    reverseName(address, HOSTNAME_TIMEOUT_MS, function (name) {
      // An answer for an address the TV has since left is not kept.
      if (cache.asking !== address) return;
      cache.asking = null;
      cache.address = address;
      cache.name = name;
      cache.time = Date.now();
    });
  }
  return known ? cache.name : null;
}

// The TV's name: the IPv6 local address's first, as a network given one was
// set up for it on purpose, or else the IPv4 address's. Both are asked, so
// each stays fresh.
function localName(ip4, ip6) {
  var name4 = localHostname(ip4);
  var name6 = localHostname(ip6);
  return name6 || name4;
}

function netBytes() {
  var raw = readTrimmed('/proc/net/dev');
  if (!raw) return null;
  var lines = raw.split('\n'), best = null;
  for (var i = 0; i < lines.length; i++) {
    var idx = lines[i].indexOf(':');
    if (idx === -1) continue;
    var name = lines[i].slice(0, idx).replace(/\s+/g, '');
    if (!name || name === 'lo') continue;
    var f = lines[i].slice(idx + 1).replace(/\s+/g, ' ').trim().split(' ');
    var rx = parseInt(f[0], 10), tx = parseInt(f[8], 10);
    if (isNaN(rx) || isNaN(tx)) continue;
    var rank = ifaceRank(name);
    if (!best || rank > best.rank || (rank === best.rank && rx > best.rx)) {
      best = { iface: name, rank: rank, rx: rx, tx: tx, t: Date.now() };
    }
  }
  return best;
}

/*
 * Active sizes of the progressive CTA-861 video codes (VICs), by code. A C4's
 * receiver measured 1920x1081 and 3840x2161 for 1080p and 2160p over TMDS,
 * with the VIC saying 16 and 97; it measured an FRL link right.
 */
var VIC_SIZES = (function () {
  var sizes = {};
  function add(codes, w, h) { for (var i = 0; i < codes.length; i++) sizes[codes[i]] = [w, h]; }
  add([1], 640, 480);
  add([2, 3], 720, 480);
  add([17, 18], 720, 576);
  add([4, 19, 60, 61, 62], 1280, 720);
  add([16, 31, 32, 33, 34, 63, 64], 1920, 1080);
  add([93, 94, 95, 96, 97, 103, 104, 105, 106, 107, 117, 118, 119, 120], 3840, 2160);
  add([98, 99, 100, 101, 102, 218, 219], 4096, 2160);
  return sizes;
})();

/*
 * One receiver's timing from its status file: the key: value lines of the
 * HDMI 2.0 driver, or the newer driver's Sig: line, which gives each size as
 * active(total). Stable Sync Info is preferred over RAW, whose line count
 * jitters. The newer driver's Pixel Clk field is the clock in kHz on TMDS but
 * not on FRL, where a 1188 MHz 4K 120 Hz signal reads 40000; there the clock
 * is worked out from the totals. On TMDS the totals will not do: with deep
 * colour the total width counts characters, 2752 at 10 bits and 3300 at 12
 * for 1080p's 2200.
 */
function readHdmiReceiverStatus(port) {
  return readTrimmed('/proc/lg/hdmi20/port' + port + '/status') ||
    readTrimmed('/proc/lgtv-driver/hdmi_status/hdmi.p' + port);
}

function isRealtekHdmiRaw(raw) {
  return !!raw && (/===== HDMI STATUS =====/.test(raw) || /^\s*phy_lock_status\s*:/m.test(raw));
}

function realtekField(raw, key) {
  var m = raw.match(new RegExp('^\\s*' + key + '\\s*:\\s*([^\\r\\n]+)', 'm'));
  return m ? m[1].trim() : null;
}

/*
 * The rates sources send. The receiver measures a hundredth or so off: a C4
 * reads 5999 for 60 Hz and 5994 for 59.94, which are apart enough to tell.
 */
var SOURCE_RATES = [23.976, 24, 25, 29.97, 30, 47.952, 48, 50, 59.94, 60, 100, 119.88, 120, 143.856, 144];
var RATE_SLACK_HZ = 0.02;

/*
 * The rate the receiver measures, to two decimals, or null where the TV does
 * not write one. cvi_vfreq and Realtek's link_frame_rate_x100_hz are in
 * hundredths of a hertz. The rate in Sig is rounded down (a G3 read 23 for
 * 24.00 Hz) and stays at the mode's own rate under QMS, where a source changes
 * rate without changing mode: a C4 read 59 there for 24 Hz (#565). cvi_vfreq
 * keeps its last value once a source is gone, so it counts only with a signal.
 */
function measuredRate(raw) {
  var m = raw.match(/cvi_vfreq\[(\d+)\]/i) || raw.match(/^\s*link_frame_rate_x100_hz\s*:\s*(\d+)/m);
  var hz = m ? parseInt(m[1], 10) / 100 : 0;
  if (!(hz > 0)) {
    var tenths = raw.match(/^\s*timing_v_freq\s*:\s*(\d+)/m);
    hz = tenths ? parseInt(tenths[1], 10) / 10 : 0;
  }
  if (!(hz > 0)) return null;
  var near = hz, off = RATE_SLACK_HZ;
  SOURCE_RATES.forEach(function (rate) {
    var d = Math.abs(rate - hz);
    if (d <= off) { near = rate; off = d; }
  });
  return Math.round(near * 100) / 100;
}

// isFreeSync is the VRR mode rather than a flag: 1 for FreeSync, 2 for HDMI
// Forum VRR, which G-SYNC uses over HDMI (a PC at 4K120 on a C4, webOS 9,
// #475). Any mode but 0 is VRR. null where the TV reports neither line.
function vrrActive(raw) {
  var mode = raw.match(/isFreeSync\[(\d+)\]/i);
  var range = raw.match(/VRR Min\[(\d+)\]\/Max\[(\d+)\]/i);
  if (!mode && !range) return null;
  return !!((mode && mode[1] !== '0') || (range && (parseInt(range[1], 10) > 0 || parseInt(range[2], 10) > 0)));
}

var REALTEK_CHROMA = { '0': 'R444', '1': 'Y422', '2': 'Y444', '3': 'Y420' };

function parseRealtekTiming(raw) {
  // Realtek leaves hpd_state at 1 on empty ports; phy_lock_status gates signal lock.
  var locked = realtekField(raw, 'phy_lock_status') === '1';
  var width = toInt(realtekField(raw, 'timing_active_w'), 0) || toInt(realtekField(raw, 'link_video_width'), 0);
  var height = toInt(realtekField(raw, 'timing_active_h'), 0) || toInt(realtekField(raw, 'link_video_height'), 0);
  var refresh = measuredRate(raw);
  var clockKhz = toInt(realtekField(raw, 'pixel_clock_khz'), 0) || toInt(realtekField(raw, 'phy_tmds_clk_khz'), 0);
  var vic = VIC_SIZES[toInt(realtekField(raw, 'avi_vic'), 0)];
  if (vic && width > 0 && height > 0 && Math.abs(vic[0] - width) <= 2 && Math.abs(vic[1] - height) <= 2) {
    width = vic[0];
    height = vic[1];
  }
  var hasTiming = locked && width > 0 && height > 0;
  return {
    connected: locked,
    width: hasTiming ? width : null,
    height: hasTiming ? height : null,
    refreshHz: hasTiming && refresh ? refresh : null,
    pixelClockKhz: hasTiming && clockKhz ? clockKhz : null
  };
}

function parseTiming(raw) {
  if (isRealtekHdmiRaw(raw)) return parseRealtekTiming(raw);
  function field(re) { var m = raw.match(re); return m ? m[1].trim() : null; }
  var width = toInt(field(/horizontal-active:\s*(\d+)/), 0);
  var height = toInt(field(/vertical-active:\s*(\d+)/), 0);
  var refresh = toInt(field(/pixel-clock-V:\s*(\d+)/), 0);
  var clockKhz = toInt(field(/pixel-clock:\s*(\d+)/), 0);
  if (!width || !height) {
    var stablePart = raw.split(/\[Stable Sync Info\]/i)[1];
    var sig = (stablePart || raw).match(/Sig:\s*\[(\d+)\](?:\((\d+)\))?x\[(\d+)\](?:\((\d+)\))?@\[(\d+)\]\s*Hz/i);
    if (sig && toInt(sig[1], 0) > 0 && toInt(sig[3], 0) > 0) {
      width = toInt(sig[1], 0);
      height = toInt(sig[3], 0);
      refresh = toInt(sig[5], 0);
      var hTotal = toInt(sig[2], 0), vTotal = toInt(sig[4], 0);
      if (!clockKhz && /PHY Mode\[FRL/i.test(raw)) {
        if (hTotal && vTotal) clockKhz = hTotal * vTotal * refresh / 1000;
      } else if (!clockKhz) {
        clockKhz = toInt(((stablePart || raw).match(/Pixel Clk\[0*(\d+)\]/i) || [])[1], 0);
      }
      // The video code's size where the measured one is a line or two off it;
      // one further away is a mode the code does not describe.
      var vic = VIC_SIZES[toInt(((stablePart || raw).match(/VIC Code\[(\d+)\]/i) || [])[1], 0)];
      if (vic && Math.abs(vic[0] - width) <= 2 && Math.abs(vic[1] - height) <= 2) {
        width = vic[0];
        height = vic[1];
      }
    }
  }
  // With VRR on the measured rate would follow the game, so the mode's is kept.
  if (!vrrActive(raw)) refresh = measuredRate(raw) || refresh;
  // The newer driver keeps a source's last timing in its stable section after
  // the source sleeps, with PHY Lock[0] and 5V still present, so where it
  // reports the lock, the lock alone says a source is sending.
  var lock = raw.match(/PHY\s+Lock\[(\d)\]/i);
  var hasTiming = width > 0 && height > 0 && (!lock || lock[1] === '1');
  return {
    connected: lock ? lock[1] === '1' : (/connected:\s*on/i.test(raw) || hasTiming),
    width: hasTiming ? width : null,
    height: hasTiming ? height : null,
    refreshHz: hasTiming && refresh ? refresh : null,
    pixelClockKhz: hasTiming && clockKhz ? clockKhz : null
  };
}

// The first connected port's timing, as numbers; width and height are null
// where a port is connected but the receiver gives no timing yet.
function readVideoTiming(targetPort) {
  var portsToScan = Array.isArray(targetPort)
    ? targetPort
    : (typeof targetPort === 'number' && targetPort >= 0 && targetPort < 4)
    ? [targetPort]
    : [0, 1, 2, 3];

  var anyConn = false;
  for (var i = 0; i < portsToScan.length; i++) {
    var raw = readHdmiReceiverStatus(portsToScan[i]);
    if (!raw) continue;
    var t = parseTiming(raw);
    if (!t.connected) continue;
    anyConn = true;
    if (t.width !== null) return { width: t.width, height: t.height, refresh_hz: t.refreshHz };
  }
  return anyConn ? { width: null, height: null, refresh_hz: null } : null;
}

function formatSignal(timing) {
  if (!timing) return null;
  if (timing.width === null) return 'Connected';
  return timing.width + 'x' + timing.height + (timing.refresh_hz === null ? '' : ' @ ' + timing.refresh_hz + 'Hz');
}

function getVideoSignal(targetPort) {
  return formatSignal(readVideoTiming(targetPort));
}

/*
 * The paired Magic Remote, from the file LG writes when it pairs. Its
 * "Battery = 52(M) 35(L)" (webOS 9 and 10) is not the charge: lginput2 logs the
 * same two numbers as the remote model's Mid and Low battery thresholds, and
 * every MR24 reads 52 and 35. Only a plain "Battery = N" is taken as a level,
 * in case an older TV writes one.
 */
function parseRemoteInfo(raw) {
  if (!raw) return null;
  // The threshold pair has its "(M)" straight after the first number.
  var bMatch = raw.match(/Battery\s*=\s*(\d+)\s*(\()?/i);
  var tMatch = raw.match(/Battery\s*=\s*(\d+)\s*\(M\)\s+(\d+)\s*\(L\)/i);
  var nMatch = raw.match(/Name\s*=\s*([^\r\n]+)/i);
  var macMatch = raw.match(/BDAddr\s*=\s*([^\r\n]+)/i);
  var fwMatch = raw.match(/fwVer\s*=\s*([^\r\n]+)/i);
  if (!bMatch && !nMatch) return null;
  return {
    battery: bMatch && !bMatch[2] ? parseInt(bMatch[1], 10) : null,
    batteryMid: tMatch ? parseInt(tMatch[1], 10) : null,
    batteryLow: tMatch ? parseInt(tMatch[2], 10) : null,
    model: nMatch ? nMatch[1].trim() : null,
    mac: macMatch ? macMatch[1].trim() : null,
    firmware: fwMatch ? fwMatch[1].trim() : null,
    paired: true
  };
}

// The pairing file's facts, with the level the remote itself last gave over
// Bluetooth (remotebattery.js) ahead of any plain level in the file.
function remoteInfo() {
  var file = readRemoteInfo();
  if (!file) return null;
  var level = remoteBatteryModule ? remoteBatteryModule.level(file.mac) : null;
  var batteryDetails = remoteBatteryModule ? remoteBatteryModule.details(file) : {};
  var isConn = remoteBatteryModule ? remoteBatteryModule.connected() : false;
  var isBleRem = remoteBatteryModule ? remoteBatteryModule.isBle() : true;
  var sig = remoteBatteryModule && typeof remoteBatteryModule.signal === 'function'
    ? remoteBatteryModule.signal()
    : null;
  var fw = file.firmware || (remoteBatteryModule && typeof remoteBatteryModule.firmware === 'function'
    ? remoteBatteryModule.firmware()
    : null);
  return {
    battery: level !== null ? level : file.battery,
    batteryUpdatedAt: batteryDetails.batteryUpdatedAt || null,
    batterySource: level !== null ? batteryDetails.batterySource : file.battery !== null ? 'pairing' : null,
    // 'high', 'mid' or 'low' where the remote gave only a step, which battery stands in for.
    batteryStep: level !== null ? batteryDetails.batteryStep || null : null,
    batteryStatus: file.battery !== null ? 'available' : batteryDetails.batteryStatus || 'waiting',
    model: file.model,
    mac: file.mac,
    firmware: fw,
    paired: file.paired,
    connected: isConn,
    bluetooth: !!(file.mac || isBleRem),
    signal: sig
  };
}

function readRemoteInfo() {
  var now = Date.now();
  if (cachedRemote && (now - lastRemoteCheck < 30000)) return cachedRemote;
  var raw = readTrimmed('/mnt/lg/cmn_data/mrcu/mrcu1.info') ||
            readTrimmed('/mnt/lg/cmn_data/btsvc/mrcu1.info');
  var parsed = parseRemoteInfo(raw);
  if (!parsed) return cachedRemote || null;
  cachedRemote = parsed;
  lastRemoteCheck = Date.now();
  return cachedRemote;
}

function getActiveHdmiDiagnostics(targetPort) {
  var portsToScan = Array.isArray(targetPort)
    ? targetPort
    : (typeof targetPort === 'number' && targetPort >= 0 && targetPort < 4)
    ? [targetPort]
    : [0, 1, 2, 3];

  for (var i = 0; i < portsToScan.length; i++) {
    var diag = hdmiDiagnostics(readHdmiReceiverStatus(portsToScan[i]), portsToScan[i]);
    if (diag) return diag;
  }
  return null;
}

/*
 * The HDMI 2.1 link lines of one receiver's status file, as the driver writes
 * them: phy_mode such as "FRL 12G 4L(R6)" or "6G", chroma such as "R444",
 * hdcp such as "HDCP23", and on TMDS the character clock in kHz. A receiver of
 * the HDMI 2.0 driver has none of them.
 */
function hdmiLinkFields(raw) {
  var stable = raw.split(/\[Stable Sync Info\]/i)[1] || raw;
  function field(text, re) { var m = text.match(re); return m ? m[1].trim() : null; }
  var qms = field(raw, /QMSMode\[(\d+)\]/i);
  var phyMode = field(raw, /PHY Mode\[([^\]]+)\]/i);
  return {
    phy_mode: phyMode,
    chroma: field(stable, /Video Format\[([^\]]+)\]/i),
    hdcp: field(raw, /Current HDCP Auth Version => (HDCP\w+)/i),
    // On FRL the field is no TMDS clock: 50000 on a 48 Gbps link.
    tmds_clock_khz: /^FRL/i.test(phyMode || '') ? null : toInt(field(stable, /TMDS Clk\[0*(\d+)\]/i), null),
    qms: qms === null ? null : qms === '1'
  };
}

// The on-screen input's diagnostics, as the dashboard and Home Assistant show them.
function hdmiDiagnostics(raw, port) {
  if (!raw) return null;
  if (isRealtekHdmiRaw(raw)) {
    var locked = realtekField(raw, 'phy_lock_status') === '1';
    var has5v = realtekField(raw, 'link_hdmi_5v') === '1';
    if (!locked && !has5v) return null;
    var enc = locked ? realtekField(raw, 'avi_pixel_encoding') : null;
    if (locked && enc === null) enc = realtekField(raw, 'link_color_space');
    var chromaKey = enc !== null ? REALTEK_CHROMA[enc] : null;
    var allm = locked ? realtekField(raw, 'allm_mode') : null;
    return {
      port: port,
      phy_mode: null,
      chroma: chromaKey ? names.hdmiChroma(chromaKey).display : null,
      hdcp: null,
      allm: allm === null ? null : allm === '1',
      vrr: null,
      qms: null
    };
  }
  var isConn = /connected:\s*on/i.test(raw) || /PHY\s+Lock\[1\]/i.test(raw) || /is5Vconnected\[1\]/i.test(raw);
  if (!isConn) return null;

  var link = hdmiLinkFields(raw);
  var allmMatch = raw.match(/isAllm\[(\d+)\]/i);
  return {
    port: port,
    phy_mode: link.phy_mode ? names.hdmiPhyMode(link.phy_mode, link.tmds_clock_khz).display : null,
    chroma: link.chroma ? names.hdmiChroma(link.chroma).display : null,
    hdcp: link.hdcp ? names.hdmiHdcp(link.hdcp).display : null,
    allm: allmMatch ? (allmMatch[1] === '1') : null,
    vrr: vrrActive(raw),
    qms: link.qms
  };
}

// Every receiver's status file, read once for a collection, by receiver.
function readHdmiStatus() {
  var status = [];
  for (var p = 0; p < 4; p++) status.push(readHdmiReceiverStatus(p));
  return status;
}

/*
 * The link on every HDMI input whose receiver has locked to a source, by the
 * input map: the cable and the handshake are there whichever input is on
 * screen.
 */
function hdmiLinks(status, map) {
  var links = [];
  for (var n = 1; n <= 4; n++) {
    var raw = typeof map[n] === 'number' ? status[map[n]] : null;
    if (!raw || !/PHY\s+Lock\[1\]/i.test(raw)) continue;
    var link = hdmiLinkFields(raw);
    if (!link.phy_mode) continue;
    link.input = n;
    link.receiver = map[n];
    links.push(link);
  }
  return links;
}

/*
 * Whether a powered source is on each HDMI input's cable, by the input map:
 * is5Vconnected (or link_hdmi_5v on Realtek) is the source's +5V on the cable,
 * there with or without a link, as from a streamer asleep. The HDMI 2.0
 * driver's files have no such field, and their inputs are left out.
 */
function hdmiSources(status, map) {
  var sources = [];
  for (var n = 1; n <= 4; n++) {
    var raw = typeof map[n] === 'number' ? status[map[n]] : null;
    if (!raw) continue;
    var powered = null;
    if (isRealtekHdmiRaw(raw)) {
      var v5 = realtekField(raw, 'link_hdmi_5v');
      if (v5 === '0' || v5 === '1') powered = v5 === '1';
    } else {
      var fiveVolt = raw.match(/is5Vconnected\[(\d)\]/i);
      if (fiveVolt) powered = fiveVolt[1] === '1';
    }
    if (powered !== null) sources.push({ input: n, receiver: map[n], powered: powered });
  }
  return sources;
}

/*
 * Whether each HDMI input has a powered source on its cable and a picture,
 * by the input number, from the receivers' own files: the same reading the
 * HDMI view uses. cb({ 1: { powered, locked } }); an input whose driver has
 * no +5V field (the HDMI 2.0 driver of webOS 4) is left out.
 */
/*
 * Not held for configd: Glasshouse Home's catalogue waits on this, and the
 * first ask after a start is a luna-send. Right after a C6 (webOS 11.2.0)
 * booted it took 237 ms of the catalogue's 253, and a reply up to 3.3 s was
 * seen at a start. Until the map is known the base table is used, which every
 * board measured matches, and the map is read for next time.
 */
function hdmiSignalByInput(cb) {
  if (hdmiReceivers === undefined) hdmiReceiverMap(function () {});
  var map = hdmiReceivers || HDMI_BASE_MAP;
  var status = readHdmiStatus();
  var out = {};
  hdmiSources(status, map).forEach(function (src) {
    var raw = status[src.receiver] || '';
    out[src.input] = { powered: src.powered, locked: /PHY\s+Lock\[1\]/i.test(raw) || realtekField(raw, 'phy_lock_status') === '1' };
  });
  cb(out);
}

/*
 * The receiver, /proc/lg/hdmi20/port<n>, behind each HDMI input, from the
 * input map LG's input service loads from configd. The TV chooses among
 * numbered tables by an index it does not expose; table 0 matched every input
 * on a C4 (o22n2) and a CX (o20) when swept. Where configd has no map, the
 * base table is used, HDMI 1 to 4 on receivers 3, 2, 1 and 0, as every board
 * measured is wired: a C4 and a CX by their table, a B8 (webOS 4.4) with
 * HDMI 2 on receiver 2, and a C9 (webOS 4.10), which has no map, with HDMI 2
 * on receiver 2 and HDMI 4 on receiver 0. Asked once, as it cannot change,
 * and remembered once configd has answered at all. cb(map), where map[n] is
 * input n's receiver, or null for an input the board does not have.
 */
var HDMI_INPUT_MAP_KEY = 'inputMap.videoInputMapIndexInfo0';
var HDMI_BASE_MAP = { 1: 3, 2: 2, 3: 1, 4: 0 };
var hdmiReceivers;
var hdmiReceiverWaiters = null;
function hdmiReceiverMap(cb) {
  if (hdmiReceivers !== undefined || !lunaFn) return cb(hdmiReceivers || HDMI_BASE_MAP);
  if (hdmiReceiverWaiters) return hdmiReceiverWaiters.push(cb);
  hdmiReceiverWaiters = [cb];
  lunaFn('com.webos.service.config/getConfigs', { configNames: [HDMI_INPUT_MAP_KEY] }, function (r) {
    // A refusal is an answer too: asked again, it would cost a luna-send per collection.
    if (r) hdmiReceivers = r.returnValue !== false && r.configs ? parseInputMap(r.configs[HDMI_INPUT_MAP_KEY]) : null;
    var waiting = hdmiReceiverWaiters;
    hdmiReceiverWaiters = null;
    for (var i = 0; i < waiting.length; i++) waiting[i](hdmiReceivers || HDMI_BASE_MAP);
  });
}

function parseInputMap(table) {
  var assignment = Array.isArray(table) && table[0] ? table[0].assignment : null;
  if (!assignment || typeof assignment !== 'object') return null;
  var map = {}, any = false;
  for (var n = 1; n <= 4; n++) {
    // "none" for an input the board does not have.
    var v = String(assignment[names.hdmiKey(n)]);
    map[n] = /^[0-3]$/.test(v) ? parseInt(v, 10) : null;
    if (map[n] !== null) any = true;
  }
  return any ? map : null;
}

/*
 * The signal on HDMI input hdmiNum, from its own receiver only: another
 * receiver's link belongs to another input.
 */
function getHdmiSignal(hdmiNum, map, status) {
  if (typeof hdmiNum !== 'number' || hdmiNum < 1 || hdmiNum > 4) return null;
  var p = map[hdmiNum];
  if (typeof p !== 'number' || p < 0 || p >= 4) return null;
  var raw = status ? status[p] : readHdmiReceiverStatus(p);
  if (!raw) return null;
  var t = parseTiming(raw);
  if (!t.connected) return null;
  return hdmiSignal({ width: t.width, height: t.height, refresh_hz: t.refreshHz }, hdmiDiagnostics(raw, p));
}

function hdmiSignal(timing, diag) {
  return { signal: formatSignal(timing), timing: timing.width === null ? null : timing, diag: diag };
}

function getPictureEngineInfo() {
  var raw = readTrimmed('/proc/lg/pe/hdr_status');
  if (!raw) return null;
  // Window [0] is the main picture window; fall back to the whole file if unindexed.
  var win0 = raw.match(/\[0\]\{([^}]+)\}/);
  var target = win0 ? win0[1] : raw;
  var colMatch = target.match(/colorimetry:\s*([^,\}]+)/i);
  var hdrMatch = target.match(/hdrStatus:\s*([^\(,\}\s]+)(?:\s*\(\s*([^\),\s]+)\s*\))?/i);

  var colorimetry = null;
  if (colMatch) {
    var rawCol = colMatch[1].trim().toLowerCase();
    if (rawCol === 'bt709') colorimetry = 'BT.709';
    else if (rawCol === 'bt2020') colorimetry = 'BT.2020';
    else if (rawCol === 'bt601') colorimetry = 'BT.601';
    else colorimetry = colMatch[1].trim();
  }

  var hdrMode = null;
  if (hdrMatch) {
    hdrMode = (hdrMatch[2] || hdrMatch[1]).trim().toLowerCase();
  }

  return {
    colorimetry: colorimetry,
    hdr_mode: hdrMode
  };
}

/*
 * The format and HDR metadata of the connected sink in videooutput's
 * getStatus, or null with none connected or no videoInfo, as in standby.
 * Luminances are in cd/m²: the minimum arrives in units of 0.0001. A MaxCLL
 * or MaxFALL of 0 means the source gave none, and is kept for the reader to
 * tell apart. colormetry "FUTURE" says the colorimetry is in
 * extendedColormetry.
 */
function signalFormat(reply) {
  var sinks = reply && Array.isArray(reply.video) ? reply.video : [];
  var vi = null;
  for (var i = 0; i < sinks.length && !vi; i++) {
    if (sinks[i] && sinks[i].connected === true && sinks[i].videoInfo && typeof sinks[i].videoInfo === 'object') {
      vi = sinks[i].videoInfo;
    }
  }
  if (!vi) return null;
  var meta = vi.HDMIHDRInfo && typeof vi.HDMIHDRInfo === 'object' ? vi.HDMIHDRInfo : null;
  function luminance(key, scale) {
    return meta && typeof meta[key] === 'number' ? meta[key] / scale : null;
  }
  function flag(v) {
    return typeof v === 'number' || typeof v === 'boolean' ? !!v : null;
  }
  var colorimetry = vi.colormetry === 'FUTURE' ? vi.extendedColormetry : vi.colormetry;
  var eotf = meta && typeof meta.EOTFtype === 'number' ? names.signalEotf(meta.EOTFtype) : null;
  var hdrType = typeof vi.hdrType === 'string' && vi.hdrType ? names.signalHdrType(vi.hdrType) : null;
  return {
    type: hdrType ? hdrType.label : null,
    type_display: hdrType ? hdrType.display : null,
    eotf: eotf ? eotf.label : null,
    colorimetry: typeof colorimetry === 'string' && colorimetry ? colorimetry : null,
    encoding: typeof vi.pixelEncoding === 'string' && vi.pixelEncoding ? vi.pixelEncoding : null,
    max_luminance: luminance('maxDisplayMasteringLuminance', 1),
    min_luminance: luminance('minDisplayMasteringLuminance', 10000),
    max_cll: luminance('maximumContentLightLevel', 1),
    max_fall: luminance('maximumFrameAverageLightLevel', 1),
    game_mode: flag(vi.isGameMode),
    freesync: flag(vi.freesyncEnabled)
  };
}


/*
 * How the volume can be changed with the sound going where it is now: 'level'
 * sets it; 'steps' takes only up and down, which the TV passes to a receiver
 * on HDMI ARC/eARC; 'none' not at all - over optical the TV refuses both with
 * "Current Scenario doesn't support volume change".
 *
 * The newer audio service says so outright: adjustVolume and
 * externalDeviceControl (C2, webOS 9.2, which still reports a level of 10 over
 * optical). volumeSyncable counts as settable too: an LG soundbar on eARC
 * whose level the TV shows and sets (SC9S on a C3, #406) is that case, and on
 * the C2 it is false over optical and over HDMI ARC with nothing answering.
 * The older one reports -1 for no level (B8, webOS 4.4; 58UH635V,
 * webOS 3.x), and its scenario is where the sound actually goes: a B8 set to
 * HDMI ARC with no receiver answering stays on ext_speaker_optical.
 */
function volumeControl(vs, sound) {
  if (vs && typeof vs.adjustVolume === 'boolean') {
    if (vs.adjustVolume || vs.volumeSyncable) return 'level';
    return vs.externalDeviceControl ? 'steps' : 'none';
  }
  if (sound && typeof sound.volume === 'number' && sound.volume < 0) {
    return /arc/.test(String(sound.scenario || '')) ? 'steps' : 'none';
  }
  return 'level';
}

/*
 * Where the sound goes, as the audio service names it, so a refused volume
 * change can be tied to it.
 */
function soundRoute(vs, sound) {
  if (vs && vs.soundOutput) return String(vs.soundOutput);
  if (sound && sound.scenario) return String(sound.scenario);
  return null;
}

/*
 * The route the TV last refused a volume or mute change on ("Current Scenario
 * doesn't support volume change"), which counts as no volume control until
 * the sound goes elsewhere. The flags above are not always right: an
 * OLED65G5WUA (webOS 10) on optical showed a settable level of 10 that no
 * change moved.
 */
var lastSoundRoute = null;
var volumeRefusedRoute = null;

function noteVolumeRefused() {
  volumeRefusedRoute = lastSoundRoute;
  lastStats = null;
}

function routedVolumeControl(vs, sound) {
  var route = soundRoute(vs, sound);
  lastSoundRoute = route;
  if (volumeRefusedRoute !== null && volumeRefusedRoute !== route) volumeRefusedRoute = null;
  return volumeRefusedRoute !== null ? 'none' : volumeControl(vs, sound);
}

/*
 * Whether a Bluetooth audio device is connected: choosing Bluetooth output
 * without one opens the TV's own pairing prompt and falls back to the
 * speakers. Paired is not enough - headphones switched off stay paired. A
 * Magic Remote is connected too, so the device class is read: major class 4
 * is audio/video (a headset is 0x240404, a remote 0x1f00). null until the
 * first answer.
 */
var btAudio = null;
function refreshBtAudio() {
  lunaCachedFn('com.webos.service.bluetooth2/device/getStatus', {}, 60000, function (r) {
    if (!r || r.returnValue === false || !Array.isArray(r.devices)) return;
    btAudio = r.devices.some(function (d) {
      return d && Array.isArray(d.connectedProfiles) && d.connectedProfiles.length > 0 &&
        ((Number(d.classOfDevice) >> 8) & 0x1f) === 4;
    });
  });
}

function formatSoundOutput(so) {
  if (!so) return 'TV Speaker';
  return names.soundOutput(so).display;
}

/*
 * The sound outputs this TV offers, as LG's own Quick Settings menu decides
 * them (QuickSettings/Controllers/SoundOutInterfaces on a C2, webOS 9.2). The
 * settings service lists every output the firmware knows - on that C2, a
 * speaker bar and WiSA speakers it cannot use - so the menu drops some always
 * and others where the model's configd settings say it lacks them. Unlike the
 * menu, an output configd says nothing about stays (webOS 4 has other keys),
 * and one outside LG's ordering is kept after the rest, as webOS 4 names its
 * outputs differently.
 */
var SOUND_OUT_ORDER = ['tv_speaker', 'external_optical', 'tv_external_speaker', 'external_arc',
  'tv_speaker_external_arc', 'bt_soundbar', 'tv_speaker_bluetooth', 'wow_cast', 'tv_speaker_wow_cast',
  'lineout', 'headphone', 'usb_speaker', 'tv_speaker_headphone', 'mobile_phone', 'wisa_speaker'];
// Never on LG's menu: tv_speaker_optical_arc is for factory mode.
var SOUND_OUT_NEVER = { tv_speaker_optical_arc: 1, tv_speakerbar: 1, builtin_soundbar: 1,
  tv_speakerbar_headphone: 1, bt_audio: 1 };
// Offered only with an LG soundbar or WOWCAST device connected, which is not
// read here: listed only while in use.
var SOUND_OUT_WHEN_IN_USE = { tv_speaker_external_arc: 1, tv_speaker_wow_cast: 1 };
var SOUND_OUT_CONFIGS = ['tv.model.supportHeadPhone', 'tv.model.supportOpticalJack', 'tv.model.supportAudioLineOut',
  'tv.model.supportWiSA', 'system.supportBluetoothFeatures', 'com.webos.service.wowplay.supportWowCast', 'profile.list'];

function soundOutputHidden(id, cfg) {
  if (SOUND_OUT_NEVER[id] || SOUND_OUT_WHEN_IN_USE[id]) return true;
  var bt = cfg['system.supportBluetoothFeatures'], profile = cfg['profile.list'];
  function says(key, value) { return cfg.hasOwnProperty(key) && cfg[key] === value; }
  switch (id) {
    case 'bt_soundbar': return Array.isArray(bt) && bt.indexOf('btsound') === -1;
    case 'tv_speaker_bluetooth': return Array.isArray(bt) && bt.indexOf('bluetoothPlusTvSpeaker') === -1;
    case 'lineout': return says('tv.model.supportAudioLineOut', false) || says('tv.model.supportHeadPhone', false);
    case 'headphone':
    case 'tv_speaker_headphone': return says('tv.model.supportHeadPhone', false);
    case 'external_optical':
    case 'tv_external_speaker':
      return cfg.hasOwnProperty('tv.model.supportOpticalJack') && cfg['tv.model.supportOpticalJack'] !== 'On';
    // Features few models have: offered only where the model says so.
    case 'wisa_speaker': return cfg['tv.model.supportWiSA'] !== true;
    case 'wow_cast': return cfg['com.webos.service.wowplay.supportWowCast'] !== true;
    case 'usb_speaker':
      return !(Array.isArray(profile) && profile.indexOf('gaming') !== -1 && profile.indexOf('usbSoundOutput') !== -1);
  }
  return false;
}

/**
 * values: the settings service's arrayExt for soundOutput; cfg: configd's
 * answer for SOUND_OUT_CONFIGS; current: the output in use, always kept.
 * Returns the ids in LG's order, or [] where the TV listed none.
 */
function offeredSoundOutputs(values, cfg, current) {
  cfg = cfg || {};
  var offered = [];
  (Array.isArray(values) ? values : []).forEach(function (v) {
    if (!v || typeof v.value !== 'string' || !v.visible || !v.active) return;
    if (offered.indexOf(v.value) !== -1) return;
    if (v.value === current || !soundOutputHidden(v.value, cfg)) offered.push(v.value);
  });
  if (!offered.length) return [];
  if (current && offered.indexOf(current) === -1) offered.push(current);
  // Sorted by hand: node 0.12's sort is not stable.
  return offered.map(function (id, i) {
    var at = SOUND_OUT_ORDER.indexOf(id);
    return { id: id, key: at === -1 ? SOUND_OUT_ORDER.length + i : at };
  }).sort(function (a, b) { return a.key - b.key; }).map(function (o) { return o.id; });
}

var lastSoundOutputs = [];
// The sound playing's format, as last answered; null while nothing plays.
var lastSoundInput = null;
// Whether the TV has the call at all: null until it answers, false where the
// method is unknown (webOS 4). Home Assistant's sensor waits for true.
var soundFormatSupported = null;

// The outputs on offer, kept for Home Assistant's select; cb(ids).
function soundOutputs(current, cb) {
  if (!lunaCachedFn) return cb([]);
  lunaCachedFn('com.webos.service.settings/getSystemSettingValues', { category: 'sound', key: 'soundOutput' }, 60000, function (res) {
    var values = res && res.values && res.values.arrayExt;
    lunaCachedFn('com.webos.service.config/getConfigs', { configNames: SOUND_OUT_CONFIGS }, 300000, function (c) {
      var ids = offeredSoundOutputs(values, c && c.configs, current);
      if (ids.length) lastSoundOutputs = ids;
      cb(ids);
    });
  });
}

/*
 * The output the sound is going to. The newer service's soundOutput uses the
 * setting's keys, or their Bluetooth surround variant; getSoundOut's scenario
 * does not (the C4, webOS 9.2, reads tv_speaker_ext on TV Speaker + Optical)
 * and fails outright on TV Speaker + Bluetooth with nothing paired, so the
 * scenario is only for a TV without the newer service.
 */
function audioOutput(vs, sound) {
  if (vs && vs.soundOutput) return formatSoundOutput(String(vs.soundOutput));
  if (sound && sound.scenario) return formatSoundOutput(String(sound.scenario).replace(/^mastervolume_/, ''));
  return 'Internal';
}

function formatPicMode(mode) {
  return names.pictureMode(mode || 'standard').display;
}

// The TV gives no dimension where the picture is SDR.
function formatDynamicRange(dr) {
  return names.dynamicRange(dr ? String(dr) : 'sdr').display;
}

function pictureModes(cb) {
  if (!lunaCachedFn) return cb([]);
  lunaCachedFn('com.webos.service.settings/getSystemSettingValues',
    { category: 'picture', key: 'pictureMode' }, 10000, function (res) {
      var arr = (res && res.values && res.values.arrayExt) || [];
      var out = [];
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].visible === true && arr[i].active !== false) {
          out.push({ value: arr[i].value, label: formatPicMode(arr[i].value) });
        }
      }
      if (out.length) lastPicModes = out;
      cb(out);
    });
}

function refreshInputNames(cb, first) {
  if (Date.now() - lastInputScan < 60000 && Object.keys(inputNameMap).length > 0) {
    if (cb) cb(inputNameMap);
    return;
  }
  if (!lunaFn) {
    if (cb) cb(inputNameMap);
    return;
  }
  ((first && lunaFirstFn) || lunaFn)('com.webos.service.eim/getAllInputStatus', {}, function (res) {
    if (res && res.devices && res.devices.length) {
      for (var i = 0; i < res.devices.length; i++) {
        var d = res.devices[i];
        var key = names.hdmiKeyForPortId(d.id);
        if (!key) continue;
        var custom = homeModule && typeof homeModule.portName === 'function' ? homeModule.portName(key, d) : null;
        inputNameMap[key] = custom || d.label || names.input(key).display;
        var shortId = d.appId ? names.shortAppId(d.appId) : key;
        if (shortId !== key) inputAppAliases[shortId] = key;
      }
      lastInputScan = Date.now();
    }
    if (cb) cb(inputNameMap);
  });
}

// An app id as a short id, the port's key (hdmi3) for an HDMI input whatever
// app id it reports.
function inputKey(appId) {
  return names.shortAppId(appId, inputAppAliases);
}

function parseAppList(raw) {
  var list = [];
  var seen = {};
  for (var i = 0; i < raw.length; i++) {
    var a = raw[i];
    if (a && a.id && a.title) appTitles[a.id] = a.title;
    if (a && a.id && a.visible !== false && a.id.indexOf('com.webos.app.container') !== 0) {
      if (!seen[a.id]) {
        seen[a.id] = true;
        var entry = { id: a.id, title: a.title || a.id };
        // listApps carries each app's appinfo.json fields, iconColor among them.
        var color = hexColor(a.iconColor);
        if (color) entry.iconColor = color;
        list.push(entry);
      }
    }
  }
  list.sort(function (x, y) { return String(x.title || '').localeCompare(String(y.title || '')); });
  return list;
}

/*
 * A minute, not longer: an app removed from LG's own menu sends no event, and
 * the list is what Home Assistant's Launch App offers. At five minutes, an
 * uninstalled Spotify stayed on offer on a B8.
 */
var APPS_SCAN_MS = 60000;

function refreshInstalledApps(cb, first) {
  var via = (first && lunaFirstFn) || lunaFn;
  var now = Date.now();
  if (installedApps.length > 0 && now >= lastAppsScan && now - lastAppsScan < APPS_SCAN_MS) {
    if (cb) cb(installedApps);
    return;
  }
  if (!lunaFn) {
    if (cb) cb(installedApps);
    return;
  }
  via('com.webos.applicationManager/listApps', {}, function (res) {
    var raw = (res && (res.launchPoints || res.apps)) || null;
    if (Array.isArray(raw) && raw.length > 0) {
      installedApps = parseAppList(raw);
      lastAppsScan = Date.now();
      if (cb) cb(installedApps);
      return;
    }
    via('com.webos.applicationManager/listLaunchPoints', {}, function (lp) {
      var rawLp = (lp && (lp.launchPoints || lp.apps)) || null;
      if (Array.isArray(rawLp)) {
        installedApps = parseAppList(rawLp);
        lastAppsScan = Date.now();
      }
      if (cb) cb(installedApps);
    });
  });
}

// The GPU PLL's output in Hz.
function gpuClockHz() {
  var raw = readTrimmed('/proc/lg/sys/status');
  if (!raw) return null;
  var m = raw.match(/gpu pll out\s*:\s*(\d+)/i);
  return m ? parseInt(m[1], 10) : null;
}

function gpuClockMhz(hz) {
  if (hz === undefined) hz = gpuClockHz();
  return hz === null ? null : Math.round(hz / 1000000);
}

function appStorage(cb) {
  var now = Date.now();
  if (cachedAppStorage && (now - lastAppStorageCheck < APP_STORAGE_TTL)) {
    return cb(cachedAppStorage);
  }
  execFile('/bin/df', ['-k', '/mnt/lg/appstore'], { timeout: 4000 }, function (err, stdout) {
    if (err) return cb(cachedAppStorage || null);
    var lines = String(stdout || '').trim().split('\n');
    var f = (lines[lines.length - 1] || '').split(/\s+/);
    if (f.length < 4) return cb(cachedAppStorage || null);
    var total = parseInt(f[1], 10), used = parseInt(f[2], 10), avail = parseInt(f[3], 10);
    if (!total) return cb(cachedAppStorage || null);
    cachedAppStorage = {
      totalMb: Math.round(total / 1024),
      usedMb: Math.round(used / 1024),
      freeMb: Math.round(avail / 1024),
      pct: Math.round(used / total * 100),
      // df -k's own figures, in KiB.
      totalKb: total,
      availKb: avail
    };
    lastAppStorageCheck = Date.now();
    cb(cachedAppStorage);
  });
}

function hdmiPorts() {
  var ports = [];
  for (var i = 0; i < 4; i++) {
    var raw = readHdmiReceiverStatus(i);
    if (!raw) continue;
    var t = parseTiming(raw);
    var colorDepth, isInterlaced;
    if (isRealtekHdmiRaw(raw)) {
      // color_depth stayed 0 on 8-bit 4K50 while link_color_depth held 8;
      // timing_scan_type:1 is progressive (3840x2160p50, v_total 2250).
      var depthVal = toInt(realtekField(raw, 'link_color_depth'), 0);
      colorDepth = depthVal > 0 ? (depthVal + 'bit') : null;
      isInterlaced = false;
    } else {
      var field = function (re) { var m = raw.match(re); return m ? m[1].trim() : null; };
      colorDepth = field(/deep-color-mode:\s*(\S+ \S+)/) || field(/DeepColorMode\[\s*([^\]]+)\]/);
      if (colorDepth) colorDepth = colorDepth.replace(/^[.\s]+/, '');
      isInterlaced = /interlaced:\s*yes/i.test(raw) || /Interlaced\[1\]/i.test(raw);
    }

    ports.push({
      port: i,
      connected: t.connected,
      resolution: t.width !== null ? (t.width + 'x' + t.height) : null,
      refreshHz: t.refreshHz,
      pixelClockMhz: t.pixelClockKhz !== null ? Math.round(t.pixelClockKhz / 100) / 10 : null,
      colorDepth: t.connected ? colorDepth : null,
      interlaced: t.connected ? isInterlaced : false
    });
  }
  return ports;
}

/*
 * The HDMI port that carries ARC / eARC. Most LG TVs wire eARC to HDMI 2,
 * but some series (such as the B4 on webOS 9 and 10) place it on HDMI 3.
 * arccontroller/getARCEDIDInfo reports arcHDMIPort directly where supported;
 * on older firmware (webOS 4) without that service, a connected CEC audio
 * receiver on eim/getAllInputStatus identifies the port, falling back to 2.
 */
var hdmiEarc;
var hdmiEarcWaiters = null;

function detectedArcPort(reply) {
  if (!reply || reply.returnValue !== true || reply.arcDevice !== true || !Array.isArray(reply.devices)) return null;
  for (var i = 0; i < reply.devices.length; i++) {
    var d = reply.devices[i];
    if (!d || d.connected !== true || d.hdmiPlugIn === false) continue;
    var port = Number(d.port);
    if (!port || port < 1 || port > 4 || port !== Math.floor(port)) {
      port = names.hdmiPort(names.hdmiKeyForPortId(d.id));
    }
    if (!port || port < 1 || port > 4) continue;
    var subs = Array.isArray(d.subList) ? d.subList : [];
    for (var s = 0; s < subs.length; s++) {
      var sub = subs[s];
      if (sub && sub.id === 'SIMPLINK' && sub.cecpDevType === 5 &&
          (sub.portId === undefined || Number(sub.portId) === port)) {
        return port;
      }
    }
  }
  return null;
}

function hdmiEarcPort(eimRes, cb) {
  if (hdmiEarc !== undefined) return cb(hdmiEarc);
  var detected = detectedArcPort(eimRes);
  var ask = lunaCachedFn || lunaFn;
  if (!ask) return cb(detected || 2);
  if (hdmiEarcWaiters) return hdmiEarcWaiters.push(cb);
  hdmiEarcWaiters = [cb];
  var onReply = function (arcEdid) {
    var port = arcEdid && arcEdid.returnValue !== false && Number(arcEdid.arcHDMIPort);
    if (port && port >= 1 && port <= 4) {
      hdmiEarc = port;
    } else if (detected) {
      hdmiEarc = detected;
    } else if (arcEdid && arcEdid.returnValue !== false) {
      hdmiEarc = 2;
    }
    var result = hdmiEarc || detected || 2;
    var waiting = hdmiEarcWaiters;
    hdmiEarcWaiters = null;
    for (var i = 0; i < waiting.length; i++) waiting[i](result);
  };
  if (lunaCachedFn) {
    lunaCachedFn('com.webos.service.arccontroller/getARCEDIDInfo', {}, 300000, onReply);
  } else {
    lunaFn('com.webos.service.arccontroller/getARCEDIDInfo', {}, onReply);
  }
}

function hdmiInputs(cb) {
  if (!lunaFn) return cb({ ok: false, error: 'luna bus not available' });
  hdmiReceiverMap(function (receiverMap) {
  lunaFn('com.webos.service.eim/getAllInputStatus', {}, function (res) {
    // eim's activate marks the input last selected, and stays set while
    // another app is in front of it. Only the foreground app says whether the
    // input is on screen.
    lunaCachedFn('com.webos.applicationManager/getForegroundAppInfo', {}, 4000, function (fg) {
      hdmiEarcPort(res, function (earcPort) {
        var onScreen = (fg && fg.appId) || null;
        var devs = (res && res.devices) || [];
        var ports = hdmiPorts();
        var signalling = [];
        for (var p = 0; p < ports.length; p++) if (ports[p].connected) signalling.push(ports[p]);

        /*
         * eim's hdmiPlugIn is the device on a port, its connected the cable:
         * on a C2 (webOS 9.2) a cable with nothing on its other end read
         * connected true, hdmiPlugIn false, and a PC switched off at the
         * wall hdmiPlugIn true. A B4 (webOS 10.3) and a G3 report connected
         * true on every port, cable or not, so where every port says so it
         * tells nothing. webOS 4 (a B8) gives neither, and CEC alone says.
         */
        var hdmiDevs = devs.filter(function (dev) { return dev && names.hdmiKeyForPortId(dev.id); });
        var cableTold = hdmiDevs.some(function (dev) { return dev.connected === false; });
        var inputs = [];
        for (var d = 0; d < devs.length; d++) {
          var key = names.hdmiKeyForPortId(devs[d].id);
          if (!key) continue;
          var hasCec = devs[d].lastUniqueId !== undefined &&
                       devs[d].lastUniqueId !== 255 &&
                       devs[d].lastUniqueId !== -1;
          var plugIn = typeof devs[d].hdmiPlugIn === 'boolean' ? devs[d].hdmiPlugIn
            : cableTold && devs[d].connected === true;
          var appId = devs[d].appId || names.inputAppId(key);
          var portNum = names.hdmiPort(key);
          var isEarcPort = portNum === earcPort || devs[d].port === earcPort;
          var arcDeviceSeen = !!(res && res.arcDevice === true && isEarcPort &&
            devs[d].hdmiPlugIn !== false && devs[d].connected !== false);
          var seen = !!(hasCec || plugIn || (devs[d].subCount > 0) || arcDeviceSeen);
          // HDMI_2 is com.webos.app.hdmi2, for firmware that leaves appId out.
          inputs.push({
            id: devs[d].id,
            port: devs[d].port,
            label: devs[d].label || devs[d].id,
            appId: appId,
            active: !!devs[d].activate && appId === onScreen,
            deviceSeen: seen,
            // A cable in the port with no device on it, where the TV tells them apart.
            cableOnly: !seen && cableTold && devs[d].connected === true,
            signal: null,
            // The receiver's link in detail (lib/hdmilink.js), for the HDMI view.
            link: /** @type {?Object} */ (null),
            earc: portNum === earcPort || devs[d].port === earcPort
          });
        }
        var up = parseFloat(String(readTrimmed('/proc/uptime') || '').split(' ')[0]);
        var linkOpts = { now: Date.now(), uptimeMs: isFinite(up) ? Math.round(up * 1000) : null };
        for (var k = 0; k < inputs.length; k++) {
          var receiver = receiverMap[names.hdmiPort(names.hdmiKeyForPortId(inputs[k].id))];
          for (var r = 0; r < signalling.length; r++) {
            if (signalling[r].port === receiver) inputs[k].signal = signalling[r];
          }
          // The link in detail, for the HDMI view: the receiver's own file.
          if (typeof receiver === 'number') {
            var rawStatus = readHdmiReceiverStatus(receiver);
            linkOpts.timing = rawStatus ? parseTiming(rawStatus) : null;
            inputs[k].link = hdmiLink.detail(rawStatus, linkOpts);
            // Errors as counted since the link came up, not one reading's.
            var tl = inputs[k].link && inputs[k].link.locked ? hdmiLink.tally(receiver) : null;
            if (inputs[k].link) {
              inputs[k].link.errors = tl ? tl.errors : null;
              // A counter of the TV's is full: there were this many or more.
              inputs[k].link.errorsAtLeast = !!(tl && tl.atLeast);
              delete inputs[k].link.errorLanes;
              inputs[k].link.corrected = tl ? tl.corrected : null;
              inputs[k].link.errorsSince = tl ? tl.since : null;
            }
          }
        }
        cb({ ok: true, inputs: inputs, ports: ports, earcPort: earcPort });
      });
    });
  });
  });
}

function procName(comm, args) {
  var bin = String(args).split(/\s+/)[0].replace(/^.*\//, '');

  if (bin === 'WebAppMgr') {
    var type = args.match(/--type=(\w+)/);
    return 'WebAppMgr (' + (type ? type[1] : 'browser') + ')';
  }

  return (comm && comm.length < 15) ? comm : (bin || comm);
}

// A browser command line can mention LG's browser even with no browser
// window open. Only a renderer with one current owner gets an app name.
var GLASSHOUSE_PROCESSES = {
  'com.tvweb.home': 'Glasshouse Home',
  'com.tvweb.homebar': 'Glasshouse Bar',
  'com.tvweb.habar': 'Glasshouse Home Assistant Bar',
  'com.tvweb.settingsbar': 'Glasshouse Settings',
  'com.tvweb.inputbar': 'Glasshouse Input Bar',
  'com.tvweb.iptv': 'Glasshouse IPTV',
  'com.tvweb.hacamera': 'Glasshouse Camera',
  'com.tvweb.homeinput': 'Glasshouse Home input'
};

function rendererStart(pid) {
  var stat = readTrimmed('/proc/' + pid + '/stat');
  return stat && stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}

function labelProcesses(result, samples, cb) {
  var starts = {};
  var renderers = result.top.filter(function (row) {
    if (row.name === 'WebAppMgr (browser)' || row.name === 'surface-manager' ||
        row.name === 'surface-manager-starfish') row.shared = true;
    if (row.name !== 'WebAppMgr (renderer)') return false;
    starts[row.pid] = samples ? samples[row.pid].start : rendererStart(row.pid);
    return !!starts[row.pid];
  });
  if (!renderers.length || !lunaFn) return cb(result);
  lunaFn('com.webos.applicationManager/running', {}, function (res) {
    if (!res || res.returnValue === false || !Array.isArray(res.running)) return cb(result);
    var owners = Object.create(null);
    res.running.forEach(function (app) {
      if (!app || typeof app.id !== 'string' || !app.id) return;
      var pid = String(app.webprocessid || (app.appType === 'web' && app.processid) || '').trim();
      if (!/^[1-9][0-9]*$/.test(pid)) return;
      owners[pid] = owners[pid] === undefined || owners[pid] === app.id ? app.id : null;
    });
    renderers.forEach(function (row) {
      var id = owners[row.pid];
      // A PID may have been recycled while the app list was in flight.
      if (id === undefined || starts[row.pid] !== rendererStart(row.pid)) return;
      if (id === null) { row.shared = true; return; }
      row.appId = id;
      if (homeModule && id === homeModule.LG_HOME && homeModule.replacesLgHome()) id = 'com.tvweb.home';
      var title = GLASSHOUSE_PROCESSES[id] || appTitle(id);
      row.appName = typeof title === 'string' ? title : id;
    });
    cb(result);
  });
}

function sampleCpuTicks() {
  var out = { total: 0, procs: {} };
  try {
    var cpu = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0].split(/\s+/);
    for (var i = 1; i < cpu.length; i++) out.total += toInt(cpu[i], 0);
  } catch (e) {
    return null;
  }
  var entries;
  try { entries = fs.readdirSync('/proc'); } catch (e2) { return null; }
  for (var n = 0; n < entries.length; n++) {
    if (!/^\d+$/.test(entries[n])) continue;
    try {
      var raw = fs.readFileSync('/proc/' + entries[n] + '/stat', 'utf8');
      var close = raw.lastIndexOf(')');
      if (close < 0) continue;
      var f = raw.slice(close + 2).split(' ');
      out.procs[entries[n]] = {
        start: f[19],
        ticks: toInt(f[11], 0) + toInt(f[12], 0),
        comm: raw.slice(raw.indexOf('(') + 1, close)
      };
    } catch (e3) {}
  }
  return out;
}

function procCmdline(pid) {
  try {
    return fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8')
             .replace(/\0+$/, '').replace(/\0/g, ' ');
  } catch (e) {
    return '';
  }
}

function collectCpuProcesses(cb, retried) {
  var first = sampleCpuTicks();
  if (!first) return cb({ ok: false, error: 'could not read /proc' });

  setTimeout(function () {
    var second = sampleCpuTicks();
    if (!second) return cb({ ok: false, error: 'could not read /proc' });

    var elapsed = second.total - first.total;
    if (elapsed <= 0) {
      if (retried) return cb({ ok: false, error: msg('srv.cpu.stuck', 'the CPU counters did not move') });
      return collectCpuProcesses(cb, true);
    }

    var r = cpuProcessRows(first, second, elapsed);
    labelProcesses({
      ok: true,
      windowMs: CPU_WINDOW_MS,
      busy: r.busy,
      active: r.rows.length,
      top: r.rows.slice(0, 10)
    }, second.procs, cb);
  }, CPU_WINDOW_MS);
}

// The processes that used the CPU between two samples, busiest first.
function cpuProcessRows(first, second, elapsed) {
  var rows = [], busy = 0;
  for (var pid in second.procs) {
    if (!second.procs.hasOwnProperty(pid)) continue;
    var was = first.procs[pid];
    if (!was || was.start !== second.procs[pid].start) continue;
    var delta = second.procs[pid].ticks - was.ticks;
    if (delta <= 0) continue;
    var pct = delta / elapsed * 100;
    busy += pct;
    rows.push({
      pid: parseInt(pid, 10),
      name: procName(second.procs[pid].comm, procCmdline(pid)),
      pct: Math.round(pct * 10) / 10
    });
  }
  rows.sort(function (a, b) { return b.pct - a.pct; });
  return { rows: rows, busy: Math.round(busy * 10) / 10 };
}

// Every process, largest resident size first, or the ten largest.
function collectProcesses(all, cb) {
  execFile('/bin/ps', ['-eo', 'pid,rss,comm,args'], { timeout: 4000, maxBuffer: 1024 * 1024 }, function (err, stdout) {
    if (err) return cb({ ok: false, error: msg('srv.processes.failed', 'could not read process list') });
    var res = parseProcesses(stdout, all);
    var memTotalKb = meminfo().MemTotal || 0;
    if (memTotalKb > 0) res.ramMb = Math.round(memTotalKb / 1024 * 10) / 10;
    labelProcesses(res, null, cb);
  });
}

function parseProcesses(stdout, all) {
  var lines = String(stdout || '').split('\n'), rows = [], total = 0, count = 0;
  for (var i = 0; i < lines.length; i++) {
    var m = lines[i].match(/^\s*(\d+)\s+(\d+)\s+(\S+)(?:\s+(\S.*?))?\s*$/);
    if (!m) continue;
    var rss = parseInt(m[2], 10);
    var comm = m[3], args = m[4];
    // A blank comm shifts args into its column. comm is never a path, so one
    // there is the start of args.
    if (args === undefined || comm.charAt(0) === '/') {
      args = args === undefined ? comm : comm + ' ' + args;
      comm = '';
    }
    count++;
    total += rss;
    rows.push({ pid: parseInt(m[1], 10), name: procName(comm, args), mb: Math.round(rss / 1024 * 10) / 10 });
  }
  rows.sort(function (a, b) { return b.mb - a.mb; });
  return {
    ok: true,
    count: count,
    totalMb: Math.round(total / 1024),
    top: all ? rows : rows.slice(0, 10)
  };
}

function socArchName(raw) {
  if (!raw) return null;
  var key = String(raw).replace(/^_+|_+$/g, '').toUpperCase();
  if (!key) return null;
  return SOC_ARCH[key] || key;
}

function detectWebosVersion(sdkVersion) {
  var raw = readTrimmed('/etc/issue') || readTrimmed('/etc/issue.net') || '';
  var m = raw.match(/webOS(?:\s+TV)?\s+([\d\.]+)/i);
  if (m) return m[1];
  var sf = readTrimmed('/etc/starfish-release') || '';
  var sm = sf.match(/release\s+([\d\.]+)/i);
  if (sm) return sm[1];
  if (sdkVersion) return String(sdkVersion);
  return null;
}

/*
 * Whether this is a "webOS TV Lite" build, as nyx names it in os_info.json's
 * webos_name (a 43UQ7500PSF on 7.6.0-1902). /etc/issue says webOS TV there too.
 */
function isWebosLite() {
  var raw = readTrimmed('/var/run/nyx/os_info.json');
  if (!raw) return false;
  try { return /\blite\b/i.test(String(JSON.parse(raw).webos_name || '')); } catch (e) { return false; }
}

function isDummyCell(cell) {
  return !cell || !/[1-9a-zA-Z]/.test(cell);
}

function isSiliconUnsupported(res) {
  return !!(res && res.returnValue === false && /not handled|not found|unknown method/i.test(String(res.errorText || '')));
}

function detectHardwareInfo(sdkVersion, cb) {
  HARDWARE_INFO.webos = detectWebosVersion(sdkVersion);
  var envRaw = readTrimmed('/var/luna/preferences/environmentCondition');
  if (envRaw) {
    try {
      var env = JSON.parse(envRaw);
      var bStr = env.boardTypeStr || env.socChip || readTrimmed('/proc/lg/base/chip_name') || '';
      if (bStr) {
        bStr = bStr.trim();
        HARDWARE_INFO.socArch = socArchName(bStr);
      }
      if (env.ddrSize) HARDWARE_INFO.ram = env.ddrSize;
      if (env.panelOutputFrameRate) HARDWARE_INFO.refreshRate = env.panelOutputFrameRate + ' Hz';
      if (env.digitalEyeMode) HARDWARE_INFO.eyeSensor = env.digitalEyeMode;
      else if (env.isDigitalEye === 'true') HARDWARE_INFO.eyeSensor = 'Digital Eye';
    } catch (e) {}
  }
  if (!HARDWARE_INFO.socArch) {
    var chip = readTrimmed('/proc/lg/base/chip_name');
    if (chip) HARDWARE_INFO.socArch = socArchName(chip.trim());
  }

  if (!lunaFn) {
    if (cb) cb();
    return;
  }

  function querySiliconInfo(useFirst, onDone) {
    var via = (useFirst && lunaFirstFn) || lunaFn;
    via('com.webos.service.panelcontroller/getOledCellInfo', {}, function (cellRes) {
      if (!(cellRes && cellRes.cellInfo && !isDummyCell(cellRes.cellInfo))) {
        return onDone(isSiliconUnsupported(cellRes) ? 'unsupported' : 'empty');
      }
      HARDWARE_INFO.cell = cellRes.cellInfo;
      via('com.webos.service.panelcontroller/getOledTconInfo', {}, function (tconRes) {
        if (HARDWARE_INFO.cell && tconRes && tconRes.tconParamForInstart) {
          HARDWARE_INFO.tconFirmware = tconRes.tconParamForInstart.tconFpgaFirmwareVer || null;
          HARDWARE_INFO.tconModule = tconRes.tconParamForInstart.tconModuleInfo || null;
        }
        onDone('ok');
      });
    });
  }

  function scheduleSiliconRetry(idx) {
    if (HARDWARE_INFO.cell || idx >= siliconDeferredMs.length || !lunaFn) return;
    if (siliconDeferredTimer) clearTimeout(siliconDeferredTimer);
    siliconDeferredTimer = setTimeout(function () {
      siliconDeferredTimer = null;
      if (HARDWARE_INFO.cell || !lunaFn) return;
      querySiliconInfo(false, function (status) {
        if (status === 'ok') {
          if (onSiliconInfoFn) onSiliconInfoFn();
          return;
        }
        if (status === 'empty') scheduleSiliconRetry(idx + 1);
      });
    }, siliconDeferredMs[idx]);
    if (siliconDeferredTimer.unref) siliconDeferredTimer.unref();
  }

  function readSiliconInfo(triesLeft) {
    if (triesLeft === undefined) triesLeft = Math.max(0, siliconTries - 1);
    querySiliconInfo(true, function (status) {
      if (status === 'empty' && triesLeft > 0) {
        return setTimeout(function () { readSiliconInfo(triesLeft - 1); }, siliconRetryMs);
      }
      if (status === 'empty') scheduleSiliconRetry(0);
      if (cb) cb();
    });
  }

  if (oledModule && typeof oledModule.detectOled === 'function') {
    oledModule.detectOled(function (isOled) {
      if (!isOled) {
        if (cb) cb();
        return;
      }
      readSiliconInfo();
    });
  } else {
    readSiliconInfo();
  }
}

// Tries left, and the wait between them, when the model name does not come
// back at start: a lost answer otherwise leaves "webOS TV" until a restart.
var DEVICE_INFO_TRIES = 3;
var DEVICE_INFO_RETRY_MS = 3000;

function detectDeviceInfo(cb, triesLeft) {
  if (!lunaFn) {
    if (cb) cb();
    return;
  }
  if (triesLeft === undefined) triesLeft = DEVICE_INFO_TRIES - 1;
  (lunaFirstFn || lunaFn)('com.webos.service.tv.systemproperty/getSystemProperties',
    { keys: ['modelName', 'firmwareVersion', 'boardType', 'sdkVersion'] },
    function (res) {
      if (!(res && res.modelName) && triesLeft > 0) {
        console.error('device: model name not read, trying again');
        return setTimeout(function () { detectDeviceInfo(cb, triesLeft - 1); }, DEVICE_INFO_RETRY_MS);
      }
      if (!(res && res.modelName)) console.error('device: model name could not be read');
      if (configObj && configObj.device) {
        if (res && res.modelName) {
          if (!configObj.device.model || configObj.device.model === 'OLED65B8SLC' || configObj.device.model === 'webOS TV') {
            configObj.device.model = res.modelName;
          }
          if (!configObj.device.name || configObj.device.name === 'LG webOS TV' || configObj.device.name === 'LG OLED B8 TV') {
            configObj.device.name = 'LG ' + res.modelName;
          }
          if (res.firmwareVersion) {
            configObj.device.sw_version = res.firmwareVersion;
          }
          console.log('device: detected ' + (configObj.device.name || 'LG TV') + ' (model: ' + configObj.device.model + ') fw: ' + (res.firmwareVersion || '?'));
        }
        if (!configObj.device.name) configObj.device.name = 'LG webOS TV';
        if (!configObj.device.model) configObj.device.model = 'webOS TV';
      }
      detectHardwareInfo((res && res.sdkVersion) || null, function () {
        if (cb) cb();
      });
    }
  );
}

var frontLightsWaiters = null;

// first, here and in the two below: through the luna queue's first lane, for
// the discovery a start waits on.
function detectFrontLights(cb, first) {
  if (hasLogoLight !== null) {
    if (cb) cb(hasLogoLight);
    return;
  }
  if (!lunaFn) {
    if (cb) cb(false);
    return;
  }
  if (frontLightsWaiters) {
    if (cb) frontLightsWaiters.push(cb);
    return;
  }
  frontLightsWaiters = cb ? [cb] : [];
  ((first && lunaFirstFn) || lunaFn)('com.webos.service.tv.systemproperty/getSystemProperties',
       { keys: ['tv.model.logoLight'] }, function (res) {
    var v = res && res['tv.model.logoLight'];
    hasLogoLight = (v === true);
    var waiters = frontLightsWaiters;
    frontLightsWaiters = null;
    if (waiters) {
      for (var i = 0; i < waiters.length; i++) {
        try {
          waiters[i](hasLogoLight);
        } catch (e) {}
      }
    }
  });
}

// LG stores the hour and minute as separate strings, "1" and "0" for 01:00.
function clockTime(h, m) {
  function pad2(v) { v = toInt(v, 0); return (v < 10 ? '0' : '') + v; }
  return pad2(h) + ':' + pad2(m);
}

function pushTemp(t) {
  if (typeof t !== 'number' || isNaN(t) || t <= 0) return;
  tempHistory.push(t);
  if (tempHistory.length > TEMP_HISTORY_MAX) tempHistory.shift();
}

function bootTime(uptimeSec) {
  var computed = Date.now() - uptimeSec * 1000;
  if (Math.abs(computed - bootEpoch) > 30000) bootEpoch = computed;
  return new Date(bootEpoch).toISOString();
}

function clearCache() {
  lastStats = null;
  lastAppsScan = 0;
  lastLightSensorProbe = 0;
  CPU_PRESENT_CACHE = null;
  hdmiEarc = undefined;
}

/*
 * For a live event, which makes the next stats read fresh but leaves what
 * clearCache resets: a volume step or a source change installs no app, and
 * the light sensor's backoff has nothing to do with either.
 */
function expireStats() {
  lastStats = null;
}

/*
 * A collection still running at its limit is answered for, not dropped: the
 * callers so far get the last complete one, and it carries on. Callers after
 * that wait for it under a limit of their own. Starting another beside it put
 * two at once on a TV already slow to answer: after a cold boot a C2 (webOS
 * 10.3.1) ran past the 20 s limit, and the late one then let a third start.
 */
function armStatsSafety(ms) {
  if (statsSafetyTimer) return;
  statsSafetyTimer = setTimeout(function () {
    statsSafetyTimer = null;
    console.warn('telemetry: stats collection safety timeout reached');
    answerStatsWaiters(lastCompleteStats || { ok: false, error: 'timeout' });
  }, ms);
}

// An ARC press can change the receiver level while stats are being collected
// or cached. Keep the shared snapshot and LG's own volume counter untouched.
function withSoundSystemLevel(stats) {
  if (!stats.ok) return stats;
  var level = soundSystemLevelFn();
  if (level === -1) return stats;
  var copy = {};
  for (var k in stats) copy[k] = stats[k];
  copy.sound_system_volume = level;
  // A soundbar set over the network has a mute of its own, which the dashboards' button sets, and takes a level.
  var direct = directVolumeFn();
  if (direct && direct.level !== null) {
    copy.muted = direct.muted;
    copy.sound_system_direct = true;
  }
  return copy;
}

function answerStatsWaiters(result) {
  result = withSoundSystemLevel(result);
  var waiters = statsWaiters;
  statsWaiters = [];
  for (var w = 0; w < waiters.length; w++) {
    try { waiters[w](result); } catch (e) {}
  }
}

function collectStats(cb) {
  var now = Date.now();
  if (lastStats && now >= lastStatsTime && now - lastStatsTime < 1500) {
    return cb(withSoundSystemLevel(lastStats));
  }

  statsWaiters.push(cb);
  refreshBtAudio();
  if (isCollecting) return armStatsSafety(4500);
  isCollecting = true;
  var generation = ++statsGeneration;
  statsAbandonTimer = setTimeout(function () {
    console.warn('telemetry: stats collection given up after ' + STATS_ABANDON_MS / 1000 + 's');
    statsGeneration++;
    isCollecting = false;
  }, STATS_ABANDON_MS);

  // The first collection after start-up asks every luna service afresh, none
  // of it cached yet: 4.7-4.8s on a C2 (webOS 9.2), over the 4.5s limit that
  // later ones stay well within.
  armStatsSafety(statsCollected ? 4500 : 20000);

  function flushStats(result) {
    if (generation !== statsGeneration) return;
    clearTimeout(statsAbandonTimer);
    clearTimeout(statsSafetyTimer);
    statsSafetyTimer = null;
    statsCollected = true;
    lastStats = lastCompleteStats = result;
    lastStatsTime = Date.now();
    isCollecting = false;
    answerStatsWaiters(result);
  }

  var mi = meminfo();
  var status = readTrimmed('/proc/lg/pm/status') || '';
  var coreMatch = status.match(/load:\s*([\d\s]+)/);
  var coreSlots = coreMatch ? coreMatch[1].trim().split(/\s+/).map(Number) : [];
  var liveCpus = onlineCpus(status);
  var present = presentCpus();
  var coresTotal = present ? present.length : coreSlots.length;
  var statData = parseProcStat(readTrimmed('/proc/stat'));
  var cpu = statCpu(coresTotal, undefined, undefined, undefined, statData.ticks);
  var coreLoads = [];
  var measured = Object.keys(cpu.cores).sort(function (a, b) { return Number(a) - Number(b); });
  if (measured.length) {
    coreLoads = measured.map(function (c) { return cpu.cores[c]; });
    if (!coresTotal) coresTotal = measured.length;
  } else if (!coreSlots.length) {
    coreLoads = [];
  } else if (liveCpus) {
    for (var ci = 0; ci < liveCpus.length; ci++) {
      if (liveCpus[ci] < coreSlots.length) coreLoads.push(coreSlots[liveCpus[ci]]);
    }
  } else {
    coreLoads = coreSlots;
  }

  var n = netBytes();
  var rate = null;
  if (n && prevNet && n.iface === prevNet.iface && n.t > prevNet.t && n.rx >= prevNet.rx) {
    var dt = (n.t - prevNet.t) / 1000;
    rate = { rx: Math.round((n.rx - prevNet.rx) / dt), tx: Math.round((n.tx - prevNet.tx) / dt) };
  }
  if (n) prevNet = n;

  var peInfo = getPictureEngineInfo();
  var times = statData.times;
  var uptimeSec = Math.floor(parseFloat(readTrimmed('/proc/uptime') || '0'));
  var tempMilli = socTempMillidegrees();
  var temp = socTemp(tempMilli);
  var hz = socHz();
  var mhz = socMhz(hz);

  var devCfg = (configObj && configObj.device) || {};
  var ip4 = localAddress4();
  var ip6 = localAddress6();
  var out = {
    ok: true,
    time: Date.now(),
    tvwebVersion: tvwebVersionStr,
    device: {
      id: devCfg.id || 'lg_tv',
      name: devCfg.name || 'LG webOS TV',
      model: devCfg.model || 'webOS TV'
    },
    system: {
      webos: HARDWARE_INFO.webos,
      firmware: devCfg.sw_version || null
    },
    hardware: {
      webos: HARDWARE_INFO.webos,
      soc_arch: HARDWARE_INFO.socArch,
      ram: HARDWARE_INFO.ram,
      refresh_rate: HARDWARE_INFO.refreshRate,
      eye_sensor: HARDWARE_INFO.eyeSensor
    },
    panel_silicon: HARDWARE_INFO.cell ? {
      cell: HARDWARE_INFO.cell,
      tcon_firmware: HARDWARE_INFO.tconFirmware,
      tcon_module: HARDWARE_INFO.tconModule
    } : null,
    remote: remoteInfo(),
    temp: temp,
    tempMillidegrees: tempMilli,
    temps: null,
    load: cpu.overall !== null ? cpu.overall
      : coreLoads.length
      ? Math.round(coreLoads.reduce(function (a, b) { return a + b; }, 0) / coreLoads.length)
      : toInt(readTrimmed('/proc/lg/pm/current_load'), null),
    loadPeak: coreLoads.length
      ? Math.max.apply(null, coreLoads)
      : toInt(readTrimmed('/proc/lg/pm/current_load'), null),
    mhz: mhz,
    cpuHz: hz,
    cpuTimes: times.cpus,
    cores: coreLoads,
    coresTotal: coresTotal || coreSlots.length,
    mem: { total: mi.MemTotal || 0, avail: mi.MemAvailable || 0 },
    swap: { total: mi.SwapTotal || 0, free: mi.SwapFree || 0, backing: swapBacking() },
    uptime: uptimeSec,
    bootTime: bootTime(uptimeSec),
    btime: times.btime,
    loadavg: (readTrimmed('/proc/loadavg') || '').split(' ').slice(0, 3),
    wifi: wifi(),
    net: rate,
    netTotal: n ? { rx: n.rx, tx: n.tx, iface: n.iface } : null,
    mac: n ? macAddress(n.iface) : null,
    address: ip4,
    address6: ip6,
    hostname: localName(ip4, ip6),
    emmc: emmcInfo(),
    signal: null,
    signal_timing: null,
    hdmi_diag: null,
    source_frame_rate: null,
    signal_format: null,
    hdmi_links: null,
    hdmi_sources: null,
    picture_engine: peInfo,
    colorimetry: peInfo ? peInfo.colorimetry : null,
    inputs: inputNameMap
  };

  pushTemp(out.temp);
  out.temps = tempHistory.slice();

  refreshInputNames();

  if (!lunaFn || !lunaCachedFn) {
    return flushStats(out);
  }

  hdmiReceiverMap(function (receiverMap) {
    var hdmiStatus = readHdmiStatus();
    out.hdmi_links = hdmiLinks(hdmiStatus, receiverMap);
    out.hdmi_sources = hdmiSources(hdmiStatus, receiverMap);
    readPowerStats(out, function () {
      readSystemAndDisplayStats(out, function () {
        probeLightSensor(out, function () {
          appStorage(function (st) {
            out.appStorage = st;
            readSoundAndMediaStats(out, function () {
              readForegroundAndPictureStats(out, receiverMap, hdmiStatus, flushStats);
            });
          });
        });
      });
    });
  });
}

/*
 * In LG's Always Ready display the TV is switched off to the user, but
 * power/getPowerState still reads "Active"; only power2 has a sub state for
 * it. Asked only while Always Ready is on, so TVs without it make no extra
 * call.
 */
function alwaysReadyShowing(next) {
  if (!alwaysReadyScreenOn) return next(false);
  lunaFn('com.webos.service.tvpower/power2/getPowerState', {}, function (p2) {
    next(!!(p2 && p2['sub state'] === 'always on display'));
  });
}

function readPowerStats(out, done) {
  alwaysReadyShowing(function (showing) {
    // Kept while the power subscription runs, which clears it on a change.
    lunaCachedFn('com.webos.service.tvpower/power/getPowerState', {}, 2000, function (pw) {
      var rawPower = pw ? (pw.state || pw.processing) : null;
      if (showing && rawPower === 'Active') rawPower = 'Always Ready';
      /*
       * No answer is not "off". Mapped, a failed read reported the TV switched
       * off, which Home Assistant showed and which swapped the MQTT will; left
       * out, the live state keeps what it last knew.
       */
      out.powerState = rawPower ? power.mapState(rawPower) : null;
      if (out.powerState) {
        var on = powerModule ? powerModule.current() : { onReason: null, onTime: null };
        out.powerState.onReason = on.onReason;
        out.powerState.onTime = on.onTime;
      }
      out.screenSaver = power.isScreenSaver(out.powerState) ||
        !!(screensaversModule && screensaversModule.launchedShowing());
      out.screensaverMode = screensaversModule ? screensaversModule.screensaverMode() : 'stock';
      out.screensaverLevel = screensaversModule ? screensaversModule.screensaverLevel() : 'dim';
      out.screensaverBrightness = screensaversModule && screensaversModule.screensaverBrightness ? screensaversModule.screensaverBrightness() : undefined;
      out.screensaverChoice = screensaversModule && screensaversModule.screensaverChoice ? screensaversModule.screensaverChoice() : undefined;
      done();
    });
  });
}

function probeLightSensor(out, next) {
  if (!hasLightSensor && lightSensorFailures >= 3 && (Date.now() - lastLightSensorProbe < 600000)) {
    out.lightSensor = null;
    out.backlight = null;
    return next();
  }
  lastLightSensorProbe = Date.now();
  lunaCachedFn('com.webos.service.tv.display/getLightSensorData', {}, lightAskAgain ? 0 : 30000, function (ls) {
    lightAskAgain = false;
    if (!ls || ls.returnValue === false) {
      lightSensorFailures++;
    } else {
      lightSensorFailures = 0;
    }
    var lux = null, sd = (ls && ls.sensorData) || [];
    for (var li = 0; li < sd.length; li++) {
      if (sd[li].property === 'visibleLuminance' || sd[li].property === 'luminance') {
        if (sd[li].value !== 65535 && sd[li].value !== null) lux = sd[li].value;
      }
    }
    out.lightSensor = (lux === null) ? null : { lux: lux };
    if (out.lightSensor) noteLightSensorSeen();
    out.backlight = (ls && typeof ls.backlightValue === 'number') ? ls.backlightValue : null;
    next();
  });
}

// One call at a time so background stats leave luna.js's second PARALLEL slot
// free for control commands and never overlap /bin/df with luna-send.
function readSystemAndDisplayStats(out, done) {
  // The whole category, for LG's On and Off Timers and the sleep timer fallback.
  lunaCachedFn('com.webos.service.settings/getSystemSettings',
       { category: 'time' }, 30000, function (tm) {
    var fallbackSleep = (tm && tm.settings && tm.settings.sleepTimer) || 'off';
    out.powerTimers = timers.fromSettings(tm && tm.returnValue !== false ? tm.settings : null);
    if (tm && tm.returnValue !== false) powerTimersSeen = out.powerTimers || {};

    lunaCachedFn(timers.SLEEP_REMAIN, {}, 15000, function (sr) {
      var remain = timers.sleepFromRemain(sr);
      out.sleepTimer = remain !== null ? remain : fallbackSleep;
      out.sleepLeft = timers.sleepLeft(sr);

    lunaCachedFn('com.webos.service.settings/getSystemSettings',
         { category: 'option', keys: ['standByLight', 'logoLight', 'powerOnLight', 'quickStartMode'] }, 60000, function (op) {
      var os = (op && op.settings) || {};
      out.lights = {
        standby: os.standByLight === 'on',
        logo: os.logoLight === 'on',
        powerOn: os.powerOnLight === 'on',
        hasLogo: hasLogoLight === true
      };
      if (os.quickStartMode !== undefined) {
        out.quickBoot = os.quickStartMode === 'on';
      }
      // Stopping LG's Bluetooth services while off is for Quick Start+'s suspend (#1995).
      if (btStandbyModule && btStandbyModule.offered() && out.quickBoot) out.btStandby = btStandbyModule.enabled();
      if (usbPowerModule && usbPowerModule.offered()) {
        out.usbPower = usbPowerModule.mode();
        out.usbPowered = usbPowerModule.powered();
      }
      var gpuHz = gpuClockHz();
      out.gpuMhz = gpuClockMhz(gpuHz);
      out.gpuHz = gpuHz;

      lunaCachedFn('com.webos.service.settings/getSystemSettings',
           { category: 'network', keys: ['wolwowlOnOff'] }, 60000, function (nw) {
        var wol = nw && nw.settings && nw.settings.wolwowlOnOff;
        if (wol !== undefined) out.wakeOnLan = wol === true || wol === 'true';

        // A C2 on webOS 9.2 has this key and a B8 on 4.4 does not, so the switch is
        // offered only where the TV reports one.
        lunaCachedFn('com.webos.service.settings/getSystemSettings',
             { category: 'other', keys: ['lgLogoDisplay'] }, 60000, function (ot) {
          var logo = ot && ot.settings && ot.settings.lgLogoDisplay;
          if (logo !== undefined) out.lgLogo = logo === 'on' || logo === true;

          /*
           * LG's device detection (UEI QuickSet), which finds a set-top box and smart
           * lights, plugs and switches for the Home Dashboard. On a C2 (webOS 9.2) its
           * iconnectivity service reverse-looks-up every address on the local network,
           * three times over, each time the TV switches on: 759 lookups in two
           * minutes, and none with this off. Asked on its own so a TV without it does
           * not lose the rest.
           */
          lunaCachedFn('com.webos.service.settings/getSystemSettings',
               { category: 'other', keys: ['ueiEnable'] }, 60000, function (ue) {
            var uei = ue && ue.returnValue !== false && ue.settings && ue.settings.ueiEnable;
            if (uei !== undefined && uei !== null && uei !== false) out.deviceDetection = uei === 'on' || uei === true;

            readAlwaysOnAndDisplayStats(out, done);
          });
        });
      });
    });
    });
  });
}

function readAlwaysOnAndDisplayStats(out, done) {
  // LG's Always-on: holds the TV in Active Standby when switched off, so
  // this server stays reachable. A C2 on webOS 9.2 has it; a B8 on 4.4 does not.
  // It is suspended for five hours a night, when a switched-off TV sleeps fully.
  lunaCachedFn('com.webos.service.settings/getSystemSettings',
       { category: 'general', keys: ['alwaysOn', 'alwaysOnDisableStartHour', 'alwaysOnDisableStartMinute',
                                     'alwaysOnDisableEndHour', 'alwaysOnDisableEndMinute'] }, 60000, function (gn) {
    var gs = (gn && gn.settings) || {};
    // Only where the TV has the feature: a B8 keeps an alwaysOn value of "on"
    // without it, and setup offered to keep it connected when off.
    var ar = alwaysOnSupport === true ? gs.alwaysOn : undefined;
    if (ar !== undefined) out.alwaysReady = ar === 'on' || ar === true;
    if (ar !== undefined && gs.alwaysOnDisableStartHour !== undefined && gs.alwaysOnDisableEndHour !== undefined) {
      out.alwaysReadyOff = {
        start: clockTime(gs.alwaysOnDisableStartHour, gs.alwaysOnDisableStartMinute),
        end: clockTime(gs.alwaysOnDisableEndHour, gs.alwaysOnDisableEndMinute)
      };
      if (resettimeModule && resettimeModule.supported()) {
        out.nightlyRefresh = resettimeModule.enabled();
      }
    }

    // LG's Always Ready, a separate setting from Always-on: 'off', 'allEnabled'
    // (wallpaper) or 'alwaysReady' (dark). Asked on its own so a TV without it
    // keeps the Always-on readings above.
    lunaCachedFn('com.webos.service.settings/getSystemSettings',
         { category: 'general', keys: ['lifeOnScreenMode'] }, 60000, function (lo) {
      var los = lo && lo.returnValue !== false && lo.settings && lo.settings.lifeOnScreenMode;
      if (los) out.alwaysReadyScreen = alwaysReadyScreenOn = los !== 'off';

      // LG's Home Auto Launch. While Glasshouse Home holds it off with Quick
      // Start+ off, the owner's preference is kept in home.json.
      lunaCachedFn('com.webos.service.settings/getSystemSettings',
           { category: 'general', keys: ['homeAutoLaunch'] }, 60000, function (ha) {
        var hal = ha && ha.returnValue !== false && ha.settings && ha.settings.homeAutoLaunch;
        if (hal === 'on' || hal === 'off' || hal === true || hal === false) {
          out.homeAutoLaunch = !!(homeModule && homeModule.autoLaunchHeld()) || hal === 'on' || hal === true;
        }

        connectionStatus(function (cm) {
          var w = cm && cm.wifi;
          out.ssid = (w && w.ssid) ? w.ssid : null;

          lunaCachedFn('com.webos.service.tv.display/getDimmingStatus', {}, 15000, function (dim) {
            out.dimming = (dim && dim.status) || null;
            wifiPercent(out, done);
          });
        });
      });
    });
  });
}

/*
 * The TV's network connection. webOS 2 (a 55EG910V, 2.2.3) names the method
 * getstatus, in lower case, and answers getStatus with "Unknown method".
 */
var connectionMethod = 'getStatus';
function connectionStatus(cb) {
  lunaCachedFn('com.palm.connectionmanager/' + connectionMethod, {}, 60000, function (cm) {
    if (connectionMethod === 'getStatus' && cm && cm.returnValue === false && /unknown method/i.test(String(cm.errorText || ''))) {
      connectionMethod = 'getstatus';
      return connectionStatus(cb);
    }
    cb(cm);
  });
}

/*
 * webOS 2's Wi-Fi driver leaves /proc/net/wireless at zero (a 55EG910V, 2.2.3),
 * and com.palm.wifi, whose method is getstatus there too, has the signal as a
 * percentage. Later TVs have it in dBm and are not asked.
 */
function wifiPercent(out, cb) {
  if (out.wifi || !out.ssid || connectionMethod !== 'getstatus') return cb();
  lunaCachedFn('com.palm.wifi/getstatus', {}, 15000, function (r) {
    var level = r && r.returnValue !== false && r.networkInfo && r.networkInfo.signalLevel;
    if (typeof level === 'number' && level > 0 && level <= 100) out.wifiPercent = level;
    cb();
  });
}

// A sound system's own level over ARC, where Show the sound system's volume
// follows it (lib/speakerbar.js); null while not known, -1 where none is followed.
var soundSystemLevelFn = function () { return -1; };
/** @type {function(): ({level: number | null, muted: boolean} | null)} */
var directVolumeFn = function () { return null; };

function readSoundAndMediaStats(out, done) {
  lunaCachedFn('com.webos.audio/getSoundOut', {}, 10000, function (sound) {
    if (sound) {
      out.volume = sound.volume;
      out.muted = !!sound.muted;
    }
    masterVolume(function (vs) {
      // With an eARC soundbar controlling the volume, getSoundOut reports 0 and
      // the newer service has the soundbar's level (#406).
      if (vs) {
        if (typeof vs.volume === 'number') out.volume = vs.volume;
        if (vs.volumeSyncable === true) out.volume_syncable = true;
        if (typeof vs.muteStatus === 'boolean') out.muted = vs.muteStatus;
      }
      if (sound || vs) out.audio_output = audioOutput(vs, sound);
      out.volume_control = routedVolumeControl(vs, sound);
      if (out.volume_control !== 'level') out.volume = null;
      lunaCachedFn('com.webos.service.settings/getSystemSettings',
        { category: 'sound', keys: ['soundOutput', 'soundMode'] }, 15000,
        function (snd) {
          var rawSnd = (snd && snd.settings && snd.settings.soundOutput) ? snd.settings.soundOutput : (sound && sound.scenario ? sound.scenario : 'tv_speaker');
          out.sound = {
            output: formatSoundOutput(rawSnd),
            output_raw: rawSnd,
            bt_audio: btAudio,
            mode: (snd && snd.settings && snd.settings.soundMode) || 'standard'
          };
          // The format of what is playing, from an app or an input alike; none
          // while nothing plays. The last answer goes out and the next is asked
          // for behind it: waiting on the answer only some collections got it,
          // and the dashboard's line came and went every few seconds.
          var refreshAmstSoundInput = function () {
            var amst = audio.amstAudioInput();
            if (amst.readable) {
              lastSoundInput = amst.input ? { codec: amst.input.codec, codec_raw: amst.codecRaw } : null;
            }
          };
          if (soundFormatSupported === false) refreshAmstSoundInput();
          if (lastSoundInput) out.sound.input = lastSoundInput;
          lunaCachedFn('com.webos.service.audio/tv/getAudioInputProperty', {}, 3000, function (ap) {
            if (ap && ap.returnValue === false && /Unknown method/i.test(String(ap.errorText || ''))) soundFormatSupported = false;
            if (!ap || ap.returnValue === false) {
              if (soundFormatSupported === false) refreshAmstSoundInput();
              return;
            }
            soundFormatSupported = true;
            var prop = Array.isArray(ap.audioInputProperty) ? ap.audioInputProperty[0] : null;
            var codec = prop ? names.audioCodec(prop.codec) : null;
            if (!codec) {
              // Only inspect /proc/aaudio when audiod reports an active pipeline
              // with an unreported codec (e.g. "(null)"), not when idle or "none".
              var rawLower = prop && typeof prop.codec === 'string' ? prop.codec.trim().toLowerCase() : '';
              var aa = rawLower && rawLower !== 'none' ? audio.aaudioDecoderInput(false) : null;
              lastSoundInput = aa ? { codec: aa.input.codec, codec_raw: aa.codecRaw } : null;
              return;
            }
            if (audio.appSendsMat(ap)) {
              lastSoundInput = { codec: names.audioCodec('mat').display, codec_raw: 'mat' };
              return;
            }
            var input = { codec: codec.display, codec_raw: String(prop.codec) };
            var immersive = names.audioImmersive(prop.immersive);
            if (immersive) {
              input.immersive = immersive.display;
              input.immersive_raw = String(prop.immersive);
            }
            lastSoundInput = input;
          });
          // Not waited for: the list changes rarely, and Home Assistant reads
          // the last one, which a later collection brings.
          soundOutputs(rawSnd, function (ids) {
            if (out.sound && ids.length) {
              out.sound.outputs = ids.map(function (id) { return { id: id, name: names.soundOutput(id).display }; });
            }
          });

          readMediaState(function (media) {
            if (media && media.state !== 'idle') {
              out.media = media;
              noteMediaSeen();
            } else if (media && hasMediaState) {
              // The media service answered with nothing playing (a screen saver,
              // the home screen): idle, where no answer at all stays unknown.
              out.media = media;
            }
            done();
          });
        }
      );
    });
  });
}

function applyForegroundApp(out, app, receiverMap, hdmiStatus) {
  var inputShown = false;
  if (app && app.appId) {
    var shortApp = inputKey(app.appId);
    out.app = shortApp;
    out.app_id = app.appId;
    // Inputs by the names given them in the TV's settings, apps by
    // their titles; the id only when neither is known.
    var isInput = inputNameMap[shortApp] && inputNameMap[shortApp] !== shortApp;
    out.app_name = inputNameMap[shortApp] || appTitles[app.appId] || BUILTIN_APP_TITLES[app.appId] || shortApp;
    out.display_title = isInput ? names.inputTitle(shortApp, inputNameMap[shortApp]) : out.app_name;

    var hdmiOnScreen = names.hdmiPort(shortApp);
    var isScreenOff = out.screenSaver || (out.powerState && (out.powerState.screenOn === false || String(out.powerState.raw || out.powerState.state || '').toLowerCase() === 'off'));
    if (hdmiOnScreen !== null && !isScreenOff) {
      inputShown = true;
      var sigObj = getHdmiSignal(hdmiOnScreen, receiverMap, hdmiStatus);
      out.signal = sigObj ? sigObj.signal : null;
      out.signal_timing = sigObj ? sigObj.timing : null;
      out.hdmi_diag = sigObj ? sigObj.diag : null;
      if (out.hdmi_diag) noteHdmiSeen(out.hdmi_diag);
    } else {
      out.signal = null;
      out.signal_timing = null;
      out.hdmi_diag = null;
    }
  } else if (app && app.appId === '') {
    out.signal = null;
    out.signal_timing = null;
    out.hdmi_diag = null;
  }
  if (out.screenSaver || (out.powerState && (out.powerState.screenOn === false || String(out.powerState.raw || out.powerState.state || '').toLowerCase() === 'off'))) {
    out.signal = null;
    out.signal_timing = null;
    out.hdmi_diag = null;
  }
  // Nothing is on the screen to refresh while it is off, though the TV counts on.
  var lit = !!out.powerState && out.powerState.systemOn !== false && out.powerState.screenOn !== false;
  out.screen_refresh_hz = lit ? evenRate.rate() : null;
  return inputShown;
}

function readForegroundAndPictureStats(out, receiverMap, hdmiStatus, done) {
  lunaCachedFn('com.webos.applicationManager/getForegroundAppInfo', {}, 4000, function (app) {
    var inputShown = applyForegroundApp(out, app, receiverMap, hdmiStatus);
    sourceFrameRate(app, inputShown, function (fr) {
      // With VRR off it is the signal's own rate. LG gives the mode's, which
      // is not the rate sent under QMS (measuredRate).
      if (fr && fr.hz > 0 && (fr.vrr_type || 'off') === 'off' && out.signal_timing && out.signal_timing.refresh_hz &&
          !(out.hdmi_diag && out.hdmi_diag.vrr)) fr.hz = out.signal_timing.refresh_hz;
      out.source_frame_rate = fr;
      lunaCachedFn('com.webos.service.videooutput/getStatus', {}, 4000, function (vo) {
        out.signal_format = signalFormat(vo);
        lunaCachedFn('com.webos.service.settings/getSystemSettings',
          { category: 'picture', keys: ['backlight', 'pictureMode', 'energySaving', 'screenShift', 'logoLuminanceAdjust'] },
          10000, function (pic) {
            var isGallery = !!((pic && pic.dimension && pic.dimension.input === 'gallery') ||
                               (app && typeof app.appId === 'string' && /^com\.webos\.app\.(i?gallery|galleryplus)\b/.test(app.appId)));
            if (pic && pic.settings) {
              var rawDr = (pic.dimension && pic.dimension.dynamicRange) ? pic.dimension.dynamicRange : null;
              var rawMode = isGallery ? 'gallery' : (pic.settings.pictureMode || 'standard');
              out.picture = {
                dynamicRange: formatDynamicRange(rawDr),
                // As the TV gave it, null where it gave none, which the
                // display string above shows as SDR.
                dynamicRange_raw: rawDr,
                mode: formatPicMode(rawMode),
                mode_raw: rawMode,
                backlight: toInt(pic.settings.backlight, 50),
                // As read, null where the TV gave none rather than the 50
                // the dashboards show.
                backlight_raw: toInt(pic.settings.backlight, null),
                energySaving: pic.settings.energySaving || 'off',
                screenShift: pic.settings.screenShift || 'off',
                logoLuminanceAdjust: pic.settings.logoLuminanceAdjust || 'off',
                modes: []
              };
            }
            function afterModes(modes) {
              if (out.picture) out.picture.modes = modes;
              finishStats(out, pic, done);
            }
            if (isGallery) {
              afterModes([]);
            } else {
              pictureModes(afterModes);
            }
          }
        );
      });
    });
  });
}

function finishStats(out, pic, flushStats) {
  if (out.lightSensor && !lightIsLive(pic && pic.settings && pic.settings.energySaving, out.lightSensor.lux)) out.lightSensor = null;
  refreshInstalledApps(function (apps) {
    out.apps = apps || [];
    out.privacy = {
      adblock: {
        enabled: privacyModule ? privacyModule.isAdBlockActive() : false,
        count: (privacyModule && privacyModule.adBlockList) ? privacyModule.adBlockList('full').length : 0
      }
    };
    if (!oledModule) {
      out.capabilities = {
        oled: false,
        thermal: THERMAL_PRESENT,
        emmcWear: EMMC_WEAR_PRESENT,
        signalInfo: signalInfoSupported()
      };
      out.oled = null;
      return flushStats(out);
    }
    oledModule.detectOled(function (oledPanel) {
      out.capabilities = {
        oled: oledPanel,
        thermal: THERMAL_PRESENT,
        emmcWear: EMMC_WEAR_PRESENT,
        signalInfo: signalInfoSupported()
      };
      if (!oledPanel) {
        out.oled = null;
        return flushStats(out);
      }
      oledModule.refreshOledStats((pic && pic.settings) ? pic.settings : null, out.powerState, function (oledData) {
        out.oled = oledData;
        flushStats(out);
      });
    });
  });
}


/*
 * The frame rate of the HDMI source on screen, from game.js. Off an input, or
 * with the screen off, its bind is dropped; a failed foreground read leaves it.
 */
function sourceFrameRate(app, inputShown, cb) {
  if (!gameModule || !app || typeof app.appId !== 'string') return cb(null);
  gameModule.read(inputShown ? app.appId : '', function (r) {
    cb(r ? { hz: r.frameRate, vrr_type: r.vrrType, port: r.port } : null);
  });
}

/*
 * The newer audio service's volumeStatus, cached like the other reads. A TV
 * without it (a B8, webOS 4, says "Unknown method") is not asked again: each
 * question starts a luna-send.
 */
var masterVolumeSupported = null;
function masterVolume(cb) {
  if (masterVolumeSupported === false) return cb(null);
  lunaCachedFn('com.webos.service.audio/master/getVolume', {}, 10000, function (r, raw) {
    // A refusal can arrive unparsed, as luna-send's text only.
    if (/unknown (method|service)/i.test(String((r && r.errorText) || raw || ''))) masterVolumeSupported = false;
    var vs = r && r.returnValue !== false && r.volumeStatus;
    if (vs && typeof vs === 'object') masterVolumeSupported = true;
    cb(vs && typeof vs === 'object' ? vs : null);
  });
}

/*
 * Whether the TV has LG's Always-on, from whether its settings service
 * describes the setting: a C2 (webOS 9.2) does; a B8 (webOS 4.4) has an
 * alwaysOn value but answers "no result in DB" for its description. Asked
 * once, as it cannot change. cb(true|false).
 */
var alwaysOnSupport = null;
var alwaysOnWaiters = null;
function alwaysOnSupported(cb) {
  cb = cb || function () {};
  if (alwaysOnSupport !== null || !lunaFn) return cb(alwaysOnSupport === true);
  if (alwaysOnWaiters) return alwaysOnWaiters.push(cb);
  alwaysOnWaiters = [cb];
  lunaFn('com.webos.service.settings/getSystemSettingDesc', { category: 'general', keys: ['alwaysOn'] }, function (r, raw) {
    var desc = r && r.returnValue !== false && Array.isArray(r.results) ? r.results[0] : null;
    // Remembered only once the TV has answered either way, not after a timeout.
    if (desc) alwaysOnSupport = !(desc.ui && desc.ui.visible === false);
    else if (r || /no result/i.test(String(raw || ''))) alwaysOnSupport = false;
    var waiting = alwaysOnWaiters;
    alwaysOnWaiters = null;
    for (var i = 0; i < waiting.length; i++) waiting[i](alwaysOnSupport === true);
  });
}

function getCapabilities(extra) {
  extra = extra || {};
  return {
    // With a remote paired, Home Assistant keeps its battery sensor, unknown until
    // the remote is first read, rather than losing it at each start.
    hasRemoteInfo: !!remoteInfo(),
    hasPnwash: fs.existsSync('/mnt/lg/cmn_data/pnwash/completedOffRsCount'),
    hasCell: !!(HARDWARE_INFO && HARDWARE_INFO.cell),
    hasHdmiProc: fs.existsSync('/proc/lg/hdmi20') || fs.existsSync('/proc/lgtv-driver/hdmi_status') ||
      fs.existsSync('/proc/lgtv-driver/hdmi_status/hdmi.p0'),
    hasMediaState: hasMediaState,
    hasHdrStatus: fs.existsSync('/proc/lg/pe/hdr_status'),
    socArch: HARDWARE_INFO && HARDWARE_INFO.socArch,
    hasLogoLight: hasLogoLight,
    hasOnTimer: powerTimersSeen ? !!powerTimersSeen.on : null,
    hasOffTimer: powerTimersSeen ? !!powerTimersSeen.off : null,
    thermalPresent: THERMAL_PRESENT,
    emmcWearPresent: EMMC_WEAR_PRESENT,
    hasLightSensor: hasLightSensor,
    updateCheck: !!extra.updateCheck,
    hdmiSeen: hdmiSeen,
    hasGpuClock: gpuClockMhz() !== null,
    isOled: !!extra.isOled,
    hasRemoteButtons: !!extra.hasRemoteButtons,
    hasMappedRemoteButtons: !!extra.hasMappedRemoteButtons,
    watchHistory: !!extra.watchHistory,
    hasSoundFormat: soundFormatSupported === true,
    hasGsrStressCount: (oledModule && typeof oledModule.hasGsrStressCount === 'function')
      ? oledModule.hasGsrStressCount() : null,
    userEntities: extra.userEntities || {}
  };
}

// An HDMI input's name, with its port where the name is not just that: "PC (HDMI2)". Null for anything else.
function inputTitle(key) {
  var name = /^hdmi\d$/.test(key) ? inputNameMap[key] : null;
  if (!name) return null;
  return name.replace(/\s/g, '').toLowerCase() === key ? name : names.inputTitle(key, name);
}

// An app's title, by its full id, once the installed apps have been read.
function appTitle(appId) {
  return appTitles[appId] || BUILTIN_APP_TITLES[appId] || null;
}

function getInstalledApps() {
  return installedApps;
}

function getPictureModes() {
  return lastPicModes;
}

function hasSoundFormat() {
  return soundFormatSupported === true;
}

function getSoundOutputs() {
  return lastSoundOutputs;
}

function getCapabilitySignature() {
  var cap = [];
  for (var hs in hdmiSeen) cap.push(hs);
  if (hasMediaState) cap.push('play_state');
  if (hasLightSensor) cap.push('light_sensor');
  if (powerTimersSeen) {
    cap.push('timers_read');
    if (powerTimersSeen.on) cap.push('on_timer');
    if (powerTimersSeen.off) cap.push('off_timer');
  }
  var gsrStress = (oledModule && typeof oledModule.hasGsrStressCount === 'function')
    ? oledModule.hasGsrStressCount() : null;
  if (gsrStress !== null) cap.push(gsrStress ? 'gsr_stress' : 'no_gsr_stress');
  return cap.sort().join(',');
}

module.exports = {
  THERMAL_PRESENT: THERMAL_PRESENT,
  EMMC_WEAR_PRESENT: EMMC_WEAR_PRESENT,
  HARDWARE_INFO: HARDWARE_INFO,
  inputNameMap: inputNameMap,
  inputKey: inputKey,
  init: init,
  meminfo: meminfo,
  emmcInfo: emmcInfo,
  emmcFromCard: emmcFromCard,
  emmcFromRegisters: emmcFromRegisters,
  onlineCpus: onlineCpus,
  presentCpus: presentCpus,
  socTemp: socTemp,
  statCpu: statCpu,
  alwaysOnSupported: alwaysOnSupported,
  cpuSincePublish: cpuSincePublish,
  socMhz: socMhz,
  socHz: socHz,
  cpuTimes: cpuTimes,
  gpuClockMhz: gpuClockMhz,
  swapBacking: swapBacking,
  wifi: wifi,
  macAddress: macAddress,
  reverseName: reverseName,
  localHostname: localHostname,
  localName: localName,
  netBytes: netBytes,
  getVideoSignal: getVideoSignal,
  readRemoteInfo: readRemoteInfo,
  remoteInfo: remoteInfo,
  parseRemoteInfo: parseRemoteInfo,
  getActiveHdmiDiagnostics: getActiveHdmiDiagnostics,
  getHdmiSignal: getHdmiSignal,
  measuredRate: measuredRate,
  hdmiReceiverMap: hdmiReceiverMap,
  hdmiLinks: hdmiLinks,
  hdmiSources: hdmiSources,
  hdmiSignalByInput: hdmiSignalByInput,
  readHdmiStatus: readHdmiStatus,
  getPictureEngineInfo: getPictureEngineInfo,
  signalFormat: signalFormat,
  formatSoundOutput: formatSoundOutput,
  masterVolume: masterVolume,
  offeredSoundOutputs: offeredSoundOutputs,
  getSoundOutputs: getSoundOutputs,
  readSoundOutputs: soundOutputs,
  hasSoundFormat: hasSoundFormat,
  volumeControl: volumeControl,
  routedVolumeControl: routedVolumeControl,
  noteVolumeRefused: noteVolumeRefused,
  formatPicMode: formatPicMode,
  formatDynamicRange: formatDynamicRange,
  pictureModes: pictureModes,
  refreshInputNames: refreshInputNames,
  expireInputNames: function () { lastInputScan = 0; refreshInputNames(); },
  refreshInstalledApps: refreshInstalledApps,
  getInstalledApps: getInstalledApps,
  appTitle: appTitle,
  inputTitle: inputTitle,
  getPictureModes: getPictureModes,
  getCapabilitySignature: getCapabilitySignature,
  loadHdmiSeen: loadHdmiSeen,
  noteHdmiSeen: noteHdmiSeen,
  appStorage: appStorage,
  hdmiPorts: hdmiPorts,
  hdmiInputs: hdmiInputs,
  parseTiming: parseTiming,
  readHdmiReceiverStatus: readHdmiReceiverStatus,
  hdmiEarcPort: hdmiEarcPort,
  collectProcesses: collectProcesses,
  parseProcesses: parseProcesses,
  cpuProcessRows: cpuProcessRows,
  labelProcesses: labelProcesses,
  collectCpuProcesses: collectCpuProcesses,
  detectWebosVersion: detectWebosVersion,
  isWebosLite: isWebosLite,
  detectHardwareInfo: detectHardwareInfo,
  detectDeviceInfo: detectDeviceInfo,
  detectFrontLights: detectFrontLights,
  detectLogoLight: detectFrontLights,
  collectStats: collectStats,
  readMediaState: readMediaState,
  clearCache: clearCache,
  expireStats: expireStats,
  getCapabilities: getCapabilities
};
