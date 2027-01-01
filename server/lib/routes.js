// Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
var fs = require('fs');
var path = require('path');
var os = require('os');
var net = require('net');
var url = require('url');
var zlib = require('zlib');
var crypto = require('crypto');
var http = require('http');
var say = require('./say');
var fastscreen = require('./fastscreen');
var fullscreen = require('./fullscreen');
var routesHome = require('./routes-home');
var routesMedia = require('./routes-media');
var routesHa = require('./routes-ha');
var routesApps = require('./routes-apps');
var routesSystem = require('./routes-system');
var lutSlots = require('./lutslots');
var localAddress4 = require('./util').localAddress4;
var localAddress6 = require('./util').localAddress6;
var listenDualStack = require('./util').listenDualStack;
var allocBuffer = require('./util').allocBuffer;
var toBuffer = require('./util').toBuffer;
var hostPort = require('./util').hostPort;
var sendIconFile = require('./iconserver').sendIconFile;
var artModule = require('./art');
var writeJsonAtomic = require('./util').writeJsonAtomic;
var unlinkQuiet = require('./util').unlinkQuiet;
var existsQuiet = require('./util').existsQuiet;
var msg = say.msg;
var ha = require('./ha');
var fetchLib = require('./fetch');
var devtools = require('./devtools');
var names = require('./names');
var nosignal = require('./nosignal');
var signin = require('./signin');
/** @type {typeof import('./soundbar')} */
var soundbar = require('./soundbar');
var soundbarChanging = false;
/** @type {typeof import('./sonos')} */
var sonos = require('./sonos');
/** @type {typeof import('./bosesetup')} */
var boseSetup = require('./bosesetup');
/** @type {typeof import('./soundsystem')} */
var soundSystem = require('./soundsystem');
/** @type {typeof import('./sonosfind')} */
var sonosFind = require('./sonosfind');
var sonosChanging = false;
// The Sonos part of the TV's Audio page, from the last read. A poll answers
// with it at once and starts the next read, so a bar that is off the network
// never holds up the TV's readings.
var sonosLast = null;
var sonosReading = false;

var HA_CATEGORIES = ha.HA_CATEGORIES;
var HA_ENTITIES = ha.HA_ENTITIES;

var MIME = {
  '.html': 'text/html; charset=utf-8',
  '.qml': 'text/plain; charset=utf-8',
  '.otf': 'font/otf', '.ttf': 'font/ttf', '.woff2': 'font/woff2',
  '.css': 'text/css; charset=utf-8', '.js': 'application/javascript',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4'
};

/**
 * @param {string|undefined} reqUrl
 * @returns {{ pathname: string, query: Object.<string, any> }}
 */
function parseUrl(reqUrl) {
  if (typeof URL === 'function') {
    try {
      var p = new URL(reqUrl || '/', 'http://127.0.0.1');
      /** @type {Object.<string, any>} */
      var q = {};
      p.searchParams.forEach(function (v, k) { q[k] = v; });
      return { pathname: p.pathname, query: q };
    } catch (e) {}
  }
  return url.parse(reqUrl || '/', true);
}

var config = {};
var configFilePath = '';
var configUnavailable = false;
/** @type {typeof import('./controls')} */
var controlsModule = null;
/** @type {typeof import('./pointer')} */
var pointerModule = null;
/** @type {typeof import('./telemetry')} */
var telemetryModule = null;
var usbPowerModule = null;
var inputTypeModule = null;
/** @type {typeof import('./oled')} */
var oledModule = null;
/** @type {typeof import('./privacy')} */
var privacyModule = null;
/** @type {typeof import('./local-connectivity') | null} */
var localConnectivityModule = null;
/** @type {typeof import('./lgsettings')} */
var lgSettingsModule = null;
/** @type {typeof import('./saved-pictures')} */
var savedPicturesModule = null;
/** @type {typeof import('./audio')} */
var audioModule = null;
var signalModule = null;
var scopesModule = null;
/** @type {typeof import('./btaudio')} */
var btAudioModule = null;
/** @type {typeof import('./game')} */
var gameModule = null;
/** @type {typeof import('./apps')} */
var appsModule = null;
/** @type {typeof import('./pushedapps') | null} */
var pushedAppsModule = null;
/** @type {typeof import('./services')} */
var servicesModule = null;
/** @type {typeof import('./preload')} */
var preloadModule = null;
/** @type {typeof import('./appdns')} */
var appDnsModule = null;
/** @type {typeof import('./appvpn')} */
var appVpnModule = null;
/** @type {typeof import('./network') | null} */
var networkModule = null;
/** @type {typeof import('./quickaccess')} */
var quickAccessModule = null;
/** @type {typeof import('./remotekeys')} */
var remoteKeysModule = null;
/** @type {typeof import('./remotedetect')} */
var remoteDetectModule = null;
/** @type {typeof import('./homescreen')} */
var homeScreenModule = null;
/** @type {typeof import('./home')} */
var homeModule = null;
/** @type {typeof import('./news')} */
var newsModule = null;
/** @type {typeof import('./clock')} */
var clockModule = null;
/** @type {typeof import('./home-picture')} */
var homePictureModule = null;
/** @type {typeof import('./home-launcher')} */
var homeLauncherModule = null;
/** @type {typeof import('./homebar') | null} */
var homebarModule = null;
/** @type {typeof import('./iptv')} */
var iptvModule = null;
/** @type {typeof import('./screensavers')} */
var screensaversModule = null;
/** @type {typeof import('./audiolevels')} */
var audioLevelsModule = null;
var saverUpFn = function () { return false; };
/** @type {typeof import('./haentity')} */
var haEntityModule = null;
var haVoiceModule = require('./havoice');
var volumeOverlayModule = require('./volumeoverlay');
/** @type {typeof import('./habar') | null} */
var haBarModule = null;
/** @type {typeof import('./settingsbar') | null} */
var settingsBarModule = null;
/** @type {typeof import('./recommended') | null} */
var recommendedModule = null;
/** @type {typeof import('./inputbar')} */
var inputBarModule = null;
/** @type {typeof import('./inputbanner')} */
var inputBannerModule = null;
/** @type {typeof import('./inputapps') | null} */
var inputAppsModule = null;
/** @type {typeof import('./ask')} */
var askModule = null;
/** @type {typeof import('./sideload') | null} */
var sideloadModule = null;
/** @type {typeof import('./hacamera')} */
var haCameraModule = null;
/** @type {typeof import('./updater')} */
var updaterModule = null;
/** @type {typeof import('./logs')} */
var logsModule = null;
var debugConfigured = false;
var tvAppFn = null;
var restartSelfFn = null;
/** @type {typeof import('./repo')} */
var repoModule = null;
/** @type {typeof import('./catalog') | null} */
var catalogModule = null;
/** @type {typeof import('./addons') | null} */
var addonsModule = null;
/** @type {typeof import('./installer')} */
var installerModule = null;
/** @type {typeof import('./prometheus')} */
var prometheusModule = null;
/** @type {typeof import('./syslog')} */
var syslogModule = null;
/** @type {typeof import('./ntp')} */
var ntpModule = null;
/** @type {typeof import('./history')} */
var historyModule = null;
var perfHistoryModule = null;
var barPressModule = null;
// The palmbus switch's state and report links (palmbusInfo in tvweb.js).
var palmbusInfoFn = null;
var storageScanModule = null;
/** @type {typeof import('./sysinfo')} */
var sysinfoModule = null;
/** @type {typeof import('./screencolour')} */
var screenColourModule = null;
/** @type {typeof import('./power')} */
var powerModule = null;

/** @type {typeof import('./sshkeys')} */
var sshKeysModule = null;
/** @type {typeof import('./screentime')} */
var screentimeModule = null;
var idlePowerOffModule = null;
/** @type {typeof import('./chime') | null} */
var chimeModule = null;
/** @type {typeof import('./backup')} */
var backupModule = null;
/** @type {typeof import('./screenshots')} */
var screenshotsModule = null;
var fromHbcFn = null;
var tileHidingOffMsg = '';
var assetPathFn = null;
var assetDirsList = [];
var lunaFn = null;
var getMqttStatusFn = null;
var mqttTryFn = null;
var piccapStatusFn = function (cb) { cb(null); };
var huesyncStatusFn = function (cb) { cb(null); };
// Whether LG's on-screen keyboard is up: true, false, or null where the TV does not say.
var keyboardUpFn = function () { return null; };
var appsChangedFn = function () {};
var versionStr = '';
// With the commit of a git build: what a person reads, and what tells one
// build's assets from another's in an ETag.
var displayVersionStr = '';

// ---------------------------------------------------------------- first-run setup
/*
 * Setup screens on the TV: opening the dashboard to the network and connecting
 * Home Assistant. An installer that leaves SETUP_PENDING shows them at first
 * launch; the Settings tab offers the same afterwards. Everything here is
 * reachable only from the TV (fromTV), and through its own endpoint rather
 * than the control actions, which MQTT and the
 * network can reach: whoever holds the remote is the owner, a phone on the
 * network is not.
 */
var SETUP_PENDING = '/var/lib/tvweb/.setup-pending';
/*
 * Home Assistant is set up on a phone, not typed with a remote. With the
 * dashboard closed the phone cannot reach it, so a second, short-lived
 * listener opens beside it serving only that one form, behind a one-time code
 * carried in the QR code. It closes when the form is sent, after ten minutes,
 * or when the TV leaves the screen - whichever is first.
 */
var HANDOFF = { server: null, code: null, timer: null };
var HANDOFF_MS = 10 * 60 * 1000;

// The page as sent: gzipped where node can, with the text kept only where it cannot.
var UI_HTML = null;
var UI_HTML_GZ = null;
var UI_HTML_GZ_FILE = null;
var UI_ETAG = null;
// Put together at the first request, where node cannot keep the page gzipped between starts (loadUI).
var uiLater = false;
// Where the gzipped page is kept between starts (loadUI), or null for none.
var uiCacheDir = null;
var UI_MISSING = 'ui.html';   // the file named by the missing-assets page
var ASSET_CACHE = {};
// Only etags and a bounded LRU of gzipped network copies stay in RAM; raw
// buffers are read from the OS page cache instead of pinned indefinitely.
// Idle gzip buffers expire after five minutes while keeping their etag for 304.
var DEFAULT_ASSET_GZ_MAX = 1024 * 1024;
var DEFAULT_ASSET_GZ_TTL_MS = 5 * 60 * 1000;
var assetGzMaxBytes = DEFAULT_ASSET_GZ_MAX;
var assetGzTtlMs = DEFAULT_ASSET_GZ_TTL_MS;
var assetGzBytes = 0;
var assetGzOrder = [];
var assetGzTimer = null;
var nowFn = function () { return Date.now(); };

function resetAssetCache() {
  if (assetGzTimer) {
    clearTimeout(assetGzTimer);
    assetGzTimer = null;
  }
  ASSET_CACHE = {};
  assetGzBytes = 0;
  assetGzOrder = [];
}

function scheduleAssetGzSweep() {
  if (assetGzTimer) {
    clearTimeout(assetGzTimer);
    assetGzTimer = null;
  }
  if (!assetGzOrder.length || !(assetGzTtlMs > 0)) return;
  var oldest = ASSET_CACHE[assetGzOrder[0]];
  var elapsed = nowFn() - ((oldest && oldest.gzAt) || 0);
  var delay = Math.max(1, assetGzTtlMs - elapsed);
  assetGzTimer = setTimeout(sweepAssetGz, delay);
  if (assetGzTimer.unref) assetGzTimer.unref();
}

function sweepAssetGz() {
  assetGzTimer = null;
  var now = nowFn();
  while (assetGzOrder.length) {
    var oldFile = assetGzOrder[0];
    var oldEntry = ASSET_CACHE[oldFile];
    if (!oldEntry || !oldEntry.gz) {
      assetGzOrder.shift();
      continue;
    }
    if (now - (oldEntry.gzAt || 0) < assetGzTtlMs) break;
    assetGzOrder.shift();
    assetGzBytes -= oldEntry.gz.length;
    oldEntry.gz = undefined;
    oldEntry.gzAt = 0;
  }
  scheduleAssetGzSweep();
}

function touchAssetGz(file) {
  var idx = assetGzOrder.indexOf(file);
  if (idx !== -1) assetGzOrder.splice(idx, 1);
  assetGzOrder.push(file);
  var entry = ASSET_CACHE[file];
  if (entry) entry.gzAt = nowFn();
  scheduleAssetGzSweep();
}

function cacheAssetGz(file, entry, gz) {
  var prevIdx = assetGzOrder.indexOf(file);
  if (prevIdx !== -1) {
    if (entry.gz) assetGzBytes -= entry.gz.length;
    assetGzOrder.splice(prevIdx, 1);
  }
  if (gz === null) {
    entry.gz = null;
    entry.gzAt = 0;
    scheduleAssetGzSweep();
    return;
  }
  if (!gz || gz.length > assetGzMaxBytes) {
    entry.gz = undefined;
    entry.gzAt = 0;
    scheduleAssetGzSweep();
    return;
  }
  while (assetGzOrder.length && assetGzBytes + gz.length > assetGzMaxBytes) {
    var oldFile = assetGzOrder.shift();
    var oldEntry = ASSET_CACHE[oldFile];
    if (oldEntry && oldEntry.gz) {
      assetGzBytes -= oldEntry.gz.length;
      oldEntry.gz = undefined;
      oldEntry.gzAt = 0;
    }
  }
  entry.gz = gz;
  entry.gzAt = nowFn();
  assetGzOrder.push(file);
  assetGzBytes += gz.length;
  scheduleAssetGzSweep();
}

// What tvweb.js passes to init(). Called as given: a module left unwired fails
// at the call, where it shows, rather than answering with empty data.
function assetPath(rel) { return assetPathFn(rel); }
function fromHomebrewChannel() { return fromHbcFn(); }
function tvApp(action, cb) { return tvAppFn(action, cb); }
function restartSelf() { return restartSelfFn(); }

/*
 * The restart paths below write the config and answer before restarting, so
 * an install at work has to be refused before the write; restartSelf in
 * tvweb.js refuses too, for the callers that do not come through here. A
 * preview waiting for confirmation is not at work.
 */
/*
 * Restarts after the answer has gone out. An install can start in the moment
 * between the check above and the restart, which would then be refused and the
 * saved settings never applied, so the restart waits for it instead.
 */
function restartSoon(ms, what) {
  var told = false;
  setTimeout(function again() {
    if (installerModule && installerModule.isWorking()) {
      if (!told) console.log(what + ': restart waits for the install to finish');
      told = true;
      return setTimeout(again, 2000);
    }
    if (!restartSelf()) console.error(what + ': could not restart - restart manually to apply');
  }, ms);
}

function installBusyRefusal(res) {
  if (!installerModule || !installerModule.isWorking()) return false;
  send(res, 409, JSON.stringify({
    ok: false,
    error: msg('srv.install.busy.restart', 'an install is in progress; restart when it has finished')
  }));
  return true;
}
function doControl(action, value, cb) { return controlsModule.doControl(action, value, cb); }
function luna(uri, payload, cb) { return lunaFn(uri, payload, cb); }
function getMqttStatus() { return getMqttStatusFn(); }

function setupPending() {
  if (config && config.emulateSetup) return true;
  return existsQuiet(SETUP_PENDING);
}

/*
 * Settings the dashboard is allowed to write. Security-sensitive settings in
 * config.json (port, host, allowControl, allowPower, token, readToken) stay file-only:
 * those decide who may reach this server at all, and a UI that can widen its
 * own exposure defeats the point of setting them. The exceptions are host,
 * from the TV itself during setup - see setNetworkAccess - and readToken, which
 * whoever holds token can generate or remove - see setReadToken. Experimental feature
 * toggles (allowTileHiding, allowExperimentalScreensavers), allowNetworkDebugger and
 * prometheus.enabled are writable from the Server tab, and iconServer from the
 * MQTT tab: its port answers nothing but the icons the dashboard serves.
 */
/*
 * config.json as it is on disk, {} where there is none yet, or null where it
 * is there but cannot be read. A writer given null refuses: writing a setting
 * into {} would replace the whole file with that one setting.
 */
function readConfigFile() {
  if (configUnavailable) return null;
  if (!configFilePath || !fs.existsSync(configFilePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configFilePath, 'utf8'));
  } catch (e) {
    console.error('config: could not read ' + configFilePath);
    return null;
  }
}

function unreadableConfigError() {
  return new Error(msg('srv.configUnreadable', '{file} could not be read, so it was left as it is. Correct it, or remove it to start again, then restart Glasshouse.', { file: configFilePath }));
}

function soundbarSelection() {
  var target = config.soundbar || {};
  return { host: target.host || '', id: target.id || '', writable: !!config.allowControl };
}

function soundbarEvents(req, res) {
  if (req.method !== 'GET') return send(res, 405, JSON.stringify({ ok: false }));
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
  var closed = false, heartbeat, unsubscribe;
  function cleanup() {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    if (unsubscribe) unsubscribe();
  }
  function writable() {
    if (!res.writable || res.finished) cleanup();
    return !closed;
  }
  // Since Node 16, request close can mean that the GET finished reading
  // while its response stream is still open. Older TV runtimes signal a disconnect.
  req.on('close', function () {
    if (parseInt(process.versions.node, 10) < 16 || !req.socket || req.socket.destroyed) cleanup();
  });
  res.on('close', cleanup);
  res.on('finish', cleanup);
  if (!writable()) return;
  res.write('retry: 1500\n\nevent: selection\ndata: ' + JSON.stringify(soundbarSelection()) + '\n\n');
  if (!writable()) return;
  if (!config.soundbar || !config.soundbar.id) return res.end();
  heartbeat = setInterval(function () { if (writable()) res.write(': keepalive\n\n'); }, 20000);
  if (heartbeat.unref) heartbeat.unref();
  unsubscribe = soundbar.watch(config.soundbar, function (reason, device) {
    if (!writable()) return;
    if (reason) {
      cleanup();
      return res.end('event: fault\ndata: ' + JSON.stringify(reason) + '\n\n');
    }
    res.write('data: ' + JSON.stringify(device) + '\n\n');
  });
  // watch can report a failed address before returning its unsubscribe function.
  if (closed) unsubscribe();
}

function handleSoundbar(req, res) {
  function reply(status, error, current) {
    var result = soundbarSelection();
    send(res, status, JSON.stringify({ host: result.host, id: result.id, writable: result.writable,
      ok: !error, reason: error, device: current || null }));
  }
  if (req.method === 'GET') {
    if (!config.soundbar || !config.soundbar.host) return reply(200);
    return soundbar.request(config.soundbar, null, function (err, current) {
      reply(err ? 502 : 200, err, current);
    });
  }
  if (req.method !== 'POST') return reply(405, 'method');
  if (!config.allowControl) return reply(403, 'disabled');
  return readJsonBody(req, res, function (body) {
    if (soundbarChanging) return reply(409, 'busy');
    var target = config.soundbar || {};
    if (body.id !== (target.id || '')) return reply(409, 'identity');
    function save(selection, current) {
      writeSettings({ soundbar: selection }, function (err) {
        soundbarChanging = false;
        if (err) return reply(500, 'save');
        config.soundbar = selection;
        if (target.id && (!selection || target.id !== selection.id || target.host !== selection.host)) soundbar.forget(target);
        reply(200, null, current);
      });
    }
    var forgetting = body.action === 'forget';
    var pairing = body.action === 'connect';
    if (!forgetting && !pairing && (body.action !== 'set' || !target.id)) return reply(400, 'invalid');
    soundbarChanging = true;
    if (forgetting) return save(null);
    function done(err, current) {
      if (!err && pairing) return save({ host: current.host, id: current.id }, current);
      soundbarChanging = false;
      reply(err === 'address' || err === 'invalid' ? 400 : err ? 502 : 200, err, current);
    }
    if (!pairing) return soundbar.request(target, body, done);
    // Connecting again to the selected bar reads through its open session rather
    // than opening a second socket. Another bar now at that address fails the
    // identity check there and is then paired on its own.
    if (!target.id || target.host !== body.host) return soundbar.request({ host: body.host }, null, done);
    soundbar.request(target, null, function (err, current) {
      if (err === 'identity') return soundbar.request({ host: body.host }, null, done);
      done(err, current);
    });
  });
}

function keepSonos(target, err, device) {
  if (target === config.sonos) sonosLast = { id: target.id, device: err ? null : device };
}

// One read at a time; a caller that finds one running is not waited for.
function readSonos(target, done) {
  if (sonosReading) return done && done();
  sonosReading = true;
  sonos.status(target, function (err, device) {
    sonosReading = false;
    keepSonos(target, err, device);
    if (done) done();
  });
}

function saveSonos(next, done) {
  sonosChanging = true;
  writeSettings({ sonos: next }, function (err) {
    sonosChanging = false;
    if (err) return done(err);
    config.sonos = next;
    if (remoteKeysModule) remoteKeysModule.soundSystemChanged();
    done(null);
  });
}

// The router can give the paired soundbar another address, which is then the one saved.
function followSonos(target) {
  if (target !== config.sonos) return;
  sonosFind.lookAgain(target, function (device) {
    if (target !== config.sonos || sonosChanging) return;
    saveSonos({ host: device.host, id: device.id }, function (err) {
      console.log('sonos: the soundbar is now at ' + device.host + (err ? ', which could not be saved' : ''));
    });
  });
}

// Which network soundbar is the TV's, for the Audio tab.
function handleSoundSystem(req, res) {
  function reply(status, reason) {
    send(res, status, JSON.stringify({ ok: !reason, reason: reason || null,
      make: soundSystem.chosen(config), writable: !!config.allowControl }));
  }
  if (req.method === 'GET') return reply(200);
  if (req.method !== 'POST') return reply(405, 'method');
  if (!config.allowControl || !hostAllowed(req)) return reply(403, 'disabled');
  return readJsonBody(req, res, function (body) {
    if (!body || !soundSystem.valid(body.make)) return reply(400, 'invalid');
    writeSettings({ soundSystem: body.make }, function (err) {
      if (err) return reply(500, 'save');
      config.soundSystem = body.make;
      boseSetup.setSelected(body.make === 'bose');
      if (remoteKeysModule) remoteKeysModule.soundSystemChanged();
      reply(200);
    });
  }, 512);
}

function handleBose(req, res) {
  boseSetup.handle(req, res, {send: send, readJsonBody: readJsonBody, hostAllowed: hostAllowed,
    writable: !!config.allowControl});
}

function sonosChoice(device) {
  return { host: device.host, name: device.room, pname: device.model };
}

function handleSonos(req, res) {
  function reply(status, reason, device, list) {
    var paired = config.sonos || {};
    send(res, status, JSON.stringify({ ok: !reason, reason: reason || null, list: list || [],
      host: paired.host || '', id: paired.id || '', writable: !!config.allowControl, device: device || null }));
  }
  function status(target) {
    if (!target.id) return reply(200);
    sonos.status(target, function (err, device) {
      if (target !== config.sonos) return reply(409, 'busy');
      keepSonos(target, err, device);
      reply(err ? 502 : 200, err, device);
    });
  }
  if (req.method === 'GET') return status(config.sonos || {});
  if (req.method !== 'POST') return reply(405, 'method');
  if (!config.allowControl || !hostAllowed(req)) return reply(403, 'disabled');
  return readJsonBody(req, res, function (body) {
    var target = config.sonos || {};
    if (body.id !== (target.id || '') || sonosChanging) return reply(409, 'busy');
    function save(next) {
      saveSonos(next, function (err) {
        if (err) return reply(500, 'save');
        status(next || {});
      });
    }
    if (body.action === 'forget') return save(null);
    if (body.action === 'find') {
      return sonosFind.soundbars(function (found) {
        reply(200, found.length ? null : 'notFound', null, found.map(sonosChoice));
      });
    }
    if (body.action === 'connect') {
      sonosChanging = true;
      return sonosFind.choose(String(body.host || '').trim(), target, function (err, found) {
        if (!err) return save({ host: found.host, id: found.id });
        sonosChanging = false;
        if (err === 'several') return reply(200, err, null, found.map(sonosChoice));
        reply(err === 'address' ? 400 : err === 'notFound' ? 200 : 502, err);
      });
    }
    if (body.action !== 'set' || !target.id) return reply(400, 'invalid');
    sonosChanging = true;
    sonos.setMode(target, body.mode, body.enabled, function (err) {
      sonosChanging = false;
      if (err) return reply(err === 'invalid' ? 400 : 502, err);
      status(target);
    });
  }, 512);
}

// The No Signal screen's state, with a picture for each installed screen:
// its own preview file, else the catalog's picture of it.
function noSignalStatus() {
  var st = nosignal.status();
  var list = (st && st.customScreens) || [];
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    if (s && !s.preview && s.id && catalogModule && catalogModule.previewUrl) {
      var prev = catalogModule.previewUrl('nosignal', s.id);
      if (prev) s.preview = prev;
    }
  }
  return st;
}

function trimmedString(v) { return typeof v === 'string' ? v.trim() : ''; }

/*
 * A topic segment ends up in every topic this bridge publishes. MQTT wildcards
 * and a trailing slash would produce topics Home Assistant silently never
 * matches, which looks like a broken bridge rather than a bad prefix.
 */
function badTopic(v) {
  return !v || /[#+\s]/.test(v) || v.charAt(0) === '/' || v.charAt(v.length - 1) === '/';
}

function validateSettings(j) {
  var m = (j && j.mqtt) || {};
  var d = (j && j.device) || {};
  var out = { mqtt: {}, device: {} }, e = [];

  out.mqtt.enabled = !!m.enabled;
  out.mqtt.host = trimmedString(m.host);
  if (out.mqtt.enabled && !out.mqtt.host) e.push('a broker address is required to enable MQTT');

  if (m.port === null || m.port === undefined || m.port === '') {
    out.mqtt.port = null;
  } else {
    var port = parseInt(m.port, 10);
    if (!(port >= 1 && port <= 65535)) e.push('port must be between 1 and 65535');
    else out.mqtt.port = port;
  }

  out.mqtt.tls = !!m.tls;
  out.mqtt.tlsRejectUnauthorized = m.tlsRejectUnauthorized !== false;
  out.mqtt.username = trimmedString(m.username);

  /*
   * The password is never sent to the browser, so an absent field means
   * "unchanged" rather than "clear it". Clearing needs an explicit "".
   */
  if (typeof m.password === 'string') out.mqtt.password = m.password;
  // The saved password goes only to the broker it was saved for, and not in
  // the clear where it was sent encrypted, as with Home Assistant's token.
  var savedMqtt = config.mqtt || {};
  var savedMqttPort = savedMqtt.port || (savedMqtt.tls ? 8883 : 1883);
  var nextMqttPort = out.mqtt.port || (out.mqtt.tls ? 8883 : 1883);
  var switchingTlsOnDefault = !savedMqtt.tls && out.mqtt.tls && !savedMqtt.port && !out.mqtt.port;
  if (out.mqtt.host && out.mqtt.password === undefined && savedMqtt.password &&
      (out.mqtt.host !== trimmedString(savedMqtt.host) || (nextMqttPort !== savedMqttPort && !switchingTlsOnDefault) || (savedMqtt.tls && !out.mqtt.tls))) {
    e.push(msg('srv.mqtt.passwordForNewAddress', 'Enter the password too when you change the broker address or switch TLS off.'));
  } else if (out.mqtt.host && out.mqtt.password === undefined && savedMqtt.password &&
      savedMqtt.tls && savedMqtt.tlsRejectUnauthorized !== false && !out.mqtt.tlsRejectUnauthorized) {
    // Unchecked, anyone in between can pose as the broker and be given it.
    e.push(msg('srv.mqtt.passwordForUnchecked', 'Enter the password too when you switch the certificate check off.'));
  }

  out.mqtt.topicPrefix = trimmedString(m.topicPrefix) || 'lgtv';
  if (badTopic(out.mqtt.topicPrefix)) e.push('topic prefix cannot contain +, # or spaces, or start or end with /');
  out.mqtt.discoveryPrefix = trimmedString(m.discoveryPrefix) || 'homeassistant';
  if (badTopic(out.mqtt.discoveryPrefix)) e.push('discovery prefix cannot contain +, # or spaces, or start or end with /');

  var iv = parseInt(m.telemetryIntervalMs, 10);
  if (!(iv >= 1000 && iv <= 600000)) e.push('telemetry interval must be between 1000 and 600000 ms');
  else out.mqtt.telemetryIntervalMs = iv;

  // The media_player entity, for owners with the separate integration that reads it. A form without it keeps what is saved.
  if (typeof m.universalMediaPlayer === 'boolean') out.mqtt.universalMediaPlayer = m.universalMediaPlayer;

  out.mqtt.entities = {};
  var me = (m && m.entities) || {};
  for (var c = 0; c < HA_CATEGORIES.length; c++) {
    var cat = HA_CATEGORIES[c].id;
    out.mqtt.entities[cat] = typeof me[cat] === 'boolean' ? me[cat] : !HA_CATEGORIES[c].offByDefault;
  }
  out.mqtt.entities.disabled = Array.isArray(me.disabled) ? me.disabled.filter(function (id) {
    return typeof id === 'string' && /^[a-z0-9_.]{1,64}$/.test(id);
  }) : [];

  /*
   * The device id keys every discovery topic and every entity id in Home
   * Assistant. Changing it orphans the old entities rather than renaming them.
   */
  out.device.id = trimmedString(d.id);
  if (!/^[a-z0-9_]{1,64}$/.test(out.device.id)) e.push('device id must be 1-64 characters of a-z, 0-9 or _');
  // The Server tab sets the name; a form without it keeps the one saved.
  if (typeof d.name === 'string') out.device.name = trimmedString(d.name);

  // Saved with the MQTT form, whose Launch App select lists the icons' addresses.
  if (j && typeof j.iconServer === 'boolean') out.iconServer = j.iconServer;

  if (j && j.homeAssistant) {
    var haRes = validateHaSettings(j.homeAssistant);
    for (var hi = 0; hi < haRes.errors.length; hi++) e.push(haRes.errors[hi]);
    out.homeAssistant = haRes.value;
  }

  return { errors: e, value: out };
}

function validateHaSettings(haObj) {
  var errors = [];
  var out = {};
  if (!haObj || typeof haObj !== 'object') return { errors: ['homeAssistant must be an object'], value: out };
  if (typeof haObj.enabled === 'boolean') out.enabled = haObj.enabled;
  if (typeof haObj.url === 'string') {
    var haUrl = trimmedString(haObj.url).replace(/\/+$/, '');
    if (haUrl && !/^https?:\/\//i.test(haUrl)) {
      errors.push('Home Assistant URL must start with http:// or https://');
    } else {
      out.url = haUrl;
    }
  }
  if (typeof haObj.token === 'string') {
    var haTok = trimmedString(haObj.token);
    if (haTok || haObj.clearToken) out.token = haTok;
  }
  if (typeof haObj.tlsRejectUnauthorized === 'boolean') out.tlsRejectUnauthorized = haObj.tlsRejectUnauthorized;
  // The saved token goes only to the address it was saved for: another one
  // brings its own, as a test of it does (lib/haentity test).
  var savedHa = config.homeAssistant || {};
  if (out.url && out.token === undefined && savedHa.token && out.url !== savedHaUrl()) {
    errors.push(msg('srv.ha.tokenForNewAddress', 'Enter the token too when you change the Home Assistant address.'));
  } else if (out.token === undefined && savedHa.token && out.tlsRejectUnauthorized === false &&
      savedHa.tlsRejectUnauthorized !== false && /^https:/i.test(savedHaUrl())) {
    errors.push(msg('srv.ha.tokenForUnchecked', 'Enter the token too when you switch the certificate check off.'));
  }
  return { errors: errors, value: out };
}

function savedHaUrl() {
  return trimmedString((config.homeAssistant || {}).url).replace(/\/+$/, '');
}

/*
 * What Home Assistant holds is not for every app on the TV, such as an
 * add-on: none of Glasshouse's own screens there reads the whole list of
 * entities or changes the connection, so those are refused to the TV, by
 * localhost or its own network address. The dashboard's token does not change
 * that: /api/caps gives it to the TV, for its QR codes.
 */
function madeOnTv(req) {
  var c = (req && (req.connection || req.socket)) || {};
  return fromTV(req) || (!!c.remoteAddress && c.remoteAddress === c.localAddress);
}
// A changed address, token or certificate check; the switch alone is not one.
function changesHaConnection(value) {
  if (!value) return false;
  var saved = config.homeAssistant || {};
  return (value.url !== undefined && value.url !== savedHaUrl()) || value.token !== undefined ||
    (value.tlsRejectUnauthorized !== undefined && value.tlsRejectUnauthorized !== (saved.tlsRejectUnauthorized !== false));
}
function refuseHaOnTv(res) {
  send(res, 403, JSON.stringify({ ok: false, error: msg('srv.ha.notOnTv', 'Open the dashboard on a phone or computer to do this.') }));
}

function applyHaConfig(haPatch) {
  if (!haPatch) return;
  config.homeAssistant = config.homeAssistant || {};
  if (haPatch.enabled !== undefined) config.homeAssistant.enabled = haPatch.enabled;
  if (haPatch.url !== undefined) config.homeAssistant.url = haPatch.url;
  if (haPatch.token !== undefined) config.homeAssistant.token = haPatch.token;
  if (haPatch.tlsRejectUnauthorized !== undefined) config.homeAssistant.tlsRejectUnauthorized = haPatch.tlsRejectUnauthorized;
  if (haEntityModule) haEntityModule.update(config.homeAssistant);
}

function writeSettings(patch, cb) {
  var file = readConfigFile();
  if (!file) return cb(unreadableConfigError());
  for (var section in patch) {
    if (patch[section] !== null && typeof patch[section] === 'object' && !Array.isArray(patch[section])) {
      file[section] = file[section] || {};
      for (var k in patch[section]) file[section][k] = patch[section][k];
    } else {
      file[section] = patch[section];
    }
  }
  try {
    if (!configFilePath) return cb(new Error('no config file path configured'));
    writeJsonAtomic(configFilePath, file, parseInt('600', 8));
  } catch (err) {
    return cb(err);
  }
  cb(null);
}

/*
 * host is file-only everywhere else so a page cannot widen its own exposure.
 * This is the one writer, and only the TV can reach it.
 */
function setNetworkAccess(open, cb) {
  var file = readConfigFile();
  if (!file) return cb(unreadableConfigError());
  // Unset, host defaults to dual-stack '::'.
  if (open) delete file.host;
  else file.host = '127.0.0.1';
  try {
    if (!configFilePath) return cb(new Error('no config file path configured'));
    writeJsonAtomic(configFilePath, file, parseInt('600', 8));
  } catch (err) { return cb(err); }
  cb(null);
}

/*
 * Saves the read token, or takes it out of config.json where value is ''.
 * In use at once, with no restart: readAuthed compares with config.
 */
function setReadToken(value, cb) {
  var file = readConfigFile();
  if (!file) return cb(unreadableConfigError());
  if (value) file.readToken = value;
  else delete file.readToken;
  try {
    if (!configFilePath) return cb(new Error('no config file path configured'));
    writeJsonAtomic(configFilePath, file, parseInt('600', 8));
  } catch (err) { return cb(err); }
  config.readToken = value;
  cb(null);
}

// Whether the dashboard answers on the network, or only on the TV itself.
function networkOpen() {
  return !/^(127\.|::1$|localhost$)/.test(String(config.host));
}

/*
 * The address a phone on the same network can reach this server at. The TV app
 * only ever sees localhost, so it cannot work this out for itself, and a QR
 * code of "localhost" would be useless to the person holding the phone.
 */
function lanOrigin() {
  // Bound to loopback, the server answers nothing on the network, so any LAN
  // address handed to a phone would be a dead link.
  if (!networkOpen()) return null;
  var ip4 = localAddress4();
  return ip4 ? 'http://' + hostPort(ip4, config.port) : null;
}

// Off only where switched off on the Server tab.
function screenGlowAllowed() {
  return !(config.screenGlow && config.screenGlow.allowed === false);
}

function prometheusEnabled() {
  return !!(config.prometheus && config.prometheus.enabled === true);
}

// Whether the clocks draw 12-hour time, as the TV's own setting has it (lib/clock).
function clockHour12() {
  return !!(clockModule && clockModule.hour12());
}

function handoffPort() { return (config.port || 8080) + 1; }

function stopHandoff() {
  if (HANDOFF.timer) clearTimeout(HANDOFF.timer);
  if (HANDOFF.server) { try { HANDOFF.server.close(); } catch (e) {} }
  HANDOFF.server = HANDOFF.code = HANDOFF.timer = null;
}

function handoffUrl() {
  var ip4 = localAddress4();
  return ip4 && HANDOFF.code ? 'http://' + hostPort(ip4, handoffPort()) + '/?c=' + HANDOFF.code : null;
}

/*
 * A TV set up from a phone has had no chance to pick a device id or topic
 * prefix, and the defaults are the same on every TV: a second TV would take
 * over the first one's entities in Home Assistant. So one that has neither
 * saved gets its own, from its model and the end of its network address, which
 * also tells two TVs of the same model apart.
 */
function ownIdentity() {
  var file = readConfigFile();
  // Unreadable, it may well hold an identity: none is made up over it.
  if (!file) return null;
  var fm = file.mqtt || {};
  // One already set up keeps what it has, defaults included: its entities in
  // Home Assistant are named from it.
  if ((file.device && file.device.id) || fm.topicPrefix || fm.host) return null;
  var model = String((config.device && config.device.model) || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!model || model === 'webostv') model = 'tv';
  var mac = '', ifaces = {};
  try { ifaces = os.networkInterfaces() || {}; } catch (e) {}
  var ip4 = localAddress4();
  for (var name in ifaces) {
    (ifaces[name] || []).forEach(function (a) { if (a.address === ip4 && a.mac) mac = a.mac; });
  }
  var tail = mac.replace(/[^0-9a-f]/gi, '').slice(-4).toLowerCase();
  var key = (model + (tail ? '_' + tail : '')).slice(0, 40);
  return { id: 'lg_' + key, prefix: 'lgtv_' + key };
}

var simulatedSetupState = { network: null, alwaysReady: null, homeAssistant: null };

// Cleared in place: lib/routes-system holds the same object.
function resetSimulatedSetup() {
  simulatedSetupState.network = null;
  simulatedSetupState.alwaysReady = null;
  simulatedSetupState.homeAssistant = null;
}

function isSetupEmulated(query, body) {
  if (config && config.emulateSetup) return true;
  if (query && (query.demo === '1' || query.demo === 'true')) return true;
  if (body && (body.demo === true || body.demo === '1')) return true;
  return false;
}

function checkAlwaysOnSupport(cb) {
  if (telemetryModule && typeof telemetryModule.alwaysOnSupported === 'function') {
    return telemetryModule.alwaysOnSupported(cb);
  }
  cb(false);
}

function setupState(isDemo, hasAlwaysOn) {
  var m = config.mqtt || {};
  var mqttStat = getMqttStatus();
  var open = networkOpen();
  if (isDemo && simulatedSetupState.network !== null && simulatedSetupState.network !== undefined) {
    open = simulatedSetupState.network;
  }
  var ip4 = localAddress4(), ip6 = localAddress6();
  var name = telemetryModule ? telemetryModule.localName(ip4, ip6) : null;
  // The TV app shows the address and the name each with the port, as a
  // browser on a phone would open them.
  var addr = ip4 ? hostPort(ip4, config.port) : (isDemo ? hostPort('192.168.1.131', config.port || 8080) : null);
  var devInfo = (config && config.device) || null;
  var devLabel = devInfo && (devInfo.name || devInfo.model);
  var st = {
    ok: true,
    needed: setupPending(),
    writable: config.allowControl,
    network: open,
    token: !!config.token,
    password: signin.on(),
    address: addr,
    address6: ip6 ? hostPort(ip6, config.port) : null,
    hostname: name ? hostPort(name, config.port) : null,
    dashboardUrl: open && addr ? 'http://' + addr + '/' : null,
    model: (devLabel && devLabel !== 'webOS TV' ? devLabel : null) || (isDemo ? 'LG OLED' : null),
    webos: telemetryModule && typeof telemetryModule.detectWebosVersion === 'function' ? telemetryModule.detectWebosVersion() : null,
    recommended: recommendedModule ? recommendedModule.status(isDemo, !!hasAlwaysOn) : null,
    homeAssistant: (isDemo && simulatedSetupState.homeAssistant) ? simulatedSetupState.homeAssistant : { configured: !!(m.enabled && m.host), state: mqttStat.state },
    handoff: HANDOFF.server ? handoffUrl() : (isDemo ? 'http://' + hostPort(ip4 || '192.168.1.131', config.port || 8080) + '/?c=demo' : null)
  };
  if (isDemo) {
    st.demo = true;
    if (simulatedSetupState.alwaysReady !== null && simulatedSetupState.alwaysReady !== undefined) {
      st.alwaysReady = simulatedSetupState.alwaysReady;
    }
  }
  return st;
}

/*
 * The phone's link while setup hands off to it: every request carries the
 * one-time code. The page asks for its translation with that code too: without
 * it i18n.js was refused, the page had no t(), and Save threw before sending
 * anything (#1039).
 */
function handoffRequest(req, res) {
  var u = parseUrl(req.url);
  if (!HANDOFF.code || u.query.c !== HANDOFF.code) {
    return send(res, 403, 'This link has expired. Start again on the TV.', 'text/plain; charset=utf-8');
  }
  if (u.pathname === '/' && req.method === 'GET') {
    var page = assetPath('setup-phone.html');
    if (!page) return send(res, 404, 'setup page missing', 'text/plain');
    return fs.readFile(page, function (err, buf) {
      if (err) return send(res, 500, 'could not read the setup page', 'text/plain');
      send(res, 200, buf.toString('utf8').replace('src="/assets/i18n.js"', 'src="/assets/i18n.js?c=' + HANDOFF.code + '"'),
           'text/html; charset=utf-8');
    });
  }
  if (req.method === 'GET' && (u.pathname === '/assets/i18n.js' || /^\/assets\/i18n\/[a-z]{2}\.json$/.test(u.pathname))) {
    var file = assetPath(u.pathname.slice('/assets/'.length));
    if (!file) return send(res, 404, 'not found', 'text/plain');
    return fs.readFile(file, function (err, buf) {
      if (err) return send(res, 404, 'not found', 'text/plain');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(buf);
    });
  }
  if (u.pathname === '/mqtt' && req.method === 'POST') {
    if (String(req.headers['content-type'] || '').indexOf('application/json') !== 0) {
      return send(res, 415, JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
    }
    var body = '';
    req.on('data', function (d) { body += d; if (body.length > 4096) req.destroy(); });
    req.on('end', function () {
      var p = null;
      try { p = JSON.parse(body); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      // The phone supplies the broker; everything else keeps its current value.
      var cur = config.mqtt || {}, dev = config.device || {};
      var own = ownIdentity();
      var v = validateSettings({
        mqtt: {
          enabled: true, host: p.host, port: p.port, tls: !!p.tls,
          tlsRejectUnauthorized: cur.tlsRejectUnauthorized !== false,
          username: p.username, password: typeof p.password === 'string' ? p.password : '',
          topicPrefix: own ? own.prefix : cur.topicPrefix, discoveryPrefix: cur.discoveryPrefix,
          telemetryIntervalMs: cur.telemetryIntervalMs || 10000, entities: cur.entities
        },
        device: own ? { id: own.id, name: dev.name } : { id: dev.id, name: dev.name }
      });
      if (v.errors.length) {
        return send(res, 400, JSON.stringify({ ok: false, error: v.errors.join('; ') }));
      }
      if (installBusyRefusal(res)) return;
      writeSettings(v.value, function (err) {
        if (err) return send(res, 500, JSON.stringify({ ok: false, error: msg('srv.saveSettingsFailed', 'could not save the settings') }));
        console.log('setup: Home Assistant broker set from a phone, restarting to connect');
        send(res, 200, JSON.stringify({ ok: true }));
        stopHandoff();   // the code is spent
        restartSoon(300, 'setup');
      });
    });
    return;
  }
  send(res, 404, 'not found', 'text/plain');
}

function startHandoff(cb) {
  if (HANDOFF.server) return cb(null, handoffUrl());
  if (!localAddress4()) return cb(new Error(msg('srv.setup.noAddress', 'this TV has no network address')));
  var code = crypto.randomBytes(8).toString('hex');
  var srv = http.createServer(handoffRequest);
  // IPv4-only if the dashboard is; dual-stack otherwise, even when the
  // dashboard is loopback-only, since the phone connects over the LAN.
  var host = config.host === '0.0.0.0' ? '0.0.0.0' : '::';
  listenDualStack(srv, handoffPort(), host, function (err) {
    if (err) {
      console.error('setup: could not open the phone link: ' + err.message);
      return cb(err);
    }
    srv.on('error', function (e) {
      console.error('setup: phone link failed: ' + e.message);
      stopHandoff();
    });
    HANDOFF.server = srv;
    HANDOFF.code = code;
    HANDOFF.timer = setTimeout(stopHandoff, HANDOFF_MS);
    cb(null, handoffUrl());
  });
}

/*
 * Shown in place of the dashboard when its asset is missing. Deliberately
 * plain and self-contained: it names what is absent and where it was looked
 * for, because the fix is a redeploy and the reader needs to know that rather
 * than be shown numbers. The API and the MQTT bridge are unaffected, so it
 * says that too before anyone assumes the whole server is down.
 */
function missingAssetsPage() {
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>Glasshouse &middot; dashboard assets missing</title>',
    '<style>',
    'body{background:#000;color:rgba(255,255,255,.8);margin:0;padding:8vw 6vw;',
    '  font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}',
    'h1{font-size:19px;font-weight:500;color:#fff;margin:0 0 18px}',
    'p{margin:0 0 14px;max-width:62ch}',
    'code{background:rgba(255,255,255,.08);padding:2px 6px;border-radius:3px;',
    '  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}',
    'ul{margin:0 0 14px;padding-left:20px}',
    '.dim{color:rgba(255,255,255,.5);font-size:13px}',
    '</style></head><body>',
    '<h1>Dashboard assets are missing</h1>',
    '<p><code>' + UI_MISSING + '</code> was not found. The server is running normally &mdash;',
    'the JSON API and the Home Assistant MQTT bridge are unaffected &mdash; but it',
    'has no dashboard to serve.</p>',
    '<p>Looked in:</p><ul>',
    assetDirsList.map(function (d) {
      return '<li><code>' + d.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</code></li>';
    }).join(''),
    '</ul>',
    '<p>Deploying again restores it: <code>./server/deploy.sh &lt;tv-ip&gt;</code>.</p>',
    '<p class="dim">tvweb ' + displayVersionStr + '</p>',
    '</body></html>'
  ].join('\n');
}

/*
 * The apps LG keeps ready, each marked noIcon where it has none to show, such
 * as Yandex Alice on a C2, so the page does not ask for one and get a 404.
 */
function preloadWithIcons(cb, snapshot) {
  preloadModule.getPreload(function (pRes) {
    var apps = (pRes && pRes.apps) || [];
    var left = apps.length;
    if (!left) return cb(pRes);
    apps.forEach(function (a) {
      appsModule.getIconPath(a.id, function (p) {
        if (!p) a.noIcon = true;
        if (--left === 0) cb(pRes);
      });
    });
  }, snapshot);
}

/*
 * ui.html names its stylesheet and scripts under assets/ui/, and they are put
 * back inline here, so the browser still gets one page in one gzipped response
 * that is never cached apart from it. The scripts become a single <script> in
 * the order listed, so they behave as one script: a function declared in any
 * of them can be called from the others. Returns the page, or null with
 * UI_MISSING set to the part that could not be read.
 *
 * A line may end in CR LF: Git for Windows checks ui.html out that way, and
 * deploy.sh copies it as it is. Matched on LF alone, the page went out with
 * its scripts left as files, which a browser keeps from before an update, so
 * the dashboard showed new controls driven by old script.
 */
function inlineUI(html, used) {
  var missing = null;
  function part(rel) {
    if (used) used.push(rel);
    var f = assetPath(rel);
    if (f) {
      try { return fs.readFileSync(f, 'utf8'); } catch (e) {}
    }
    if (!missing) missing = rel;
    return '';
  }
  html = html.replace(/<link rel="stylesheet" href="\/assets\/(ui\/[\w-]+\.css)">\r?\n/g, function (m, rel) {
    return '<style>\n' + part(rel) + '</style>\n';
  });
  html = html.replace(/(?:<script src="\/assets\/ui\/[\w-]+\.js"><\/script>\r?\n)+/g, function (run) {
    var scripts = run.match(/ui\/[\w-]+\.js/g);
    return '<script>\n' + scripts.map(part).join('') + '</script>\n';
  });
  if (missing) { UI_MISSING = missing; return null; }
  return html;
}

/*
 * The page put together is 1.35 million characters, kept by V8 at two bytes
 * each, and gzipping it took 0.4 s on a B8 (node 0.12) at every start, with
 * 3.7 MB more held for good: node 0.12 keeps its heap at its peak. So the
 * gzipped page is kept on disk, made once for each set of files it is made
 * from, and a start that finds it reads 340 KB and makes nothing.
 *
 * The files are told apart by their bytes, read as buffers and never as text,
 * with where each was found, the version and how they are put together.
 */
var UI_CACHE_GZ = 'ui-page.gz';
var UI_CACHE_META = 'ui-page.json';

function uiSources(parts) {
  var hash = crypto.createHash('sha1');
  hash.update(versionStr + '\n' + inlineUI.toString() + '\n');
  var files = ['ui.html'].concat(parts);
  for (var i = 0; i < files.length; i++) {
    var f = assetPath(files[i]);
    if (!f) return null;
    try { hash.update(f + '\n'); hash.update(fs.readFileSync(f)); } catch (e) { return null; }
  }
  return hash.digest('hex');
}

function readUiCache() {
  if (!uiCacheDir || typeof zlib.gzipSync !== 'function') return null;
  var meta = readJsonSafe(path.join(uiCacheDir, UI_CACHE_META));
  if (!meta || typeof meta.sources !== 'string' || typeof meta.etag !== 'string' || !Array.isArray(meta.parts)) return null;
  if (uiSources(meta.parts) !== meta.sources) return null;
  var gzFile = path.join(uiCacheDir, UI_CACHE_GZ);
  try {
    var st = fs.statSync(gzFile);
    if (st.isFile() && st.size > 0) return { file: gzFile, size: st.size, etag: meta.etag };
  } catch (e) {}
  return null;
}

function writeUiCache(gz, etag, parts) {
  if (!uiCacheDir) return null;
  var sources = uiSources(parts);
  if (!sources) return null;
  var gzFile = path.join(uiCacheDir, UI_CACHE_GZ), metaFile = path.join(uiCacheDir, UI_CACHE_META);
  try {
    // The page first, then what it was made from: a start between the two finds no match.
    try { fs.unlinkSync(metaFile); } catch (e) {}
    fs.writeFileSync(gzFile + '.tmp', gz);
    fs.renameSync(gzFile + '.tmp', gzFile);
    fs.writeFileSync(metaFile + '.tmp', JSON.stringify({ sources: sources, etag: etag, parts: parts }));
    fs.renameSync(metaFile + '.tmp', metaFile);
    return gzFile;
  } catch (e) {
    console.error('assets: could not keep the gzipped page: ' + e.message);
    return null;
  }
}

function readUiGz() {
  if (UI_HTML_GZ) return UI_HTML_GZ;
  if (!UI_HTML_GZ_FILE) return null;
  try { return fs.readFileSync(UI_HTML_GZ_FILE); } catch (e) {
    UI_HTML_GZ_FILE = null;
    loadUI(true);
    if (UI_HTML_GZ) return UI_HTML_GZ;
    if (UI_HTML_GZ_FILE) {
      try { return fs.readFileSync(UI_HTML_GZ_FILE); } catch (e2) {}
    }
    return null;
  }
}

function readJsonSafe(f) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; }
}

// Called only where something will serve it: not with the web dashboard off,
// nor for a one-shot run such as --update.
function loadUI(now) {
  /*
   * Node 0.10 has no gzipSync, so it can keep nothing between starts. Putting the
   * page together took 0.4 s of each start on a 55EG910V (webOS 2.2.3), with the
   * whole text held after, for a dashboard that may not be opened. So it waits for
   * the first request.
   */
  uiLater = now !== true && typeof zlib.gzipSync !== 'function';
  if (uiLater) return;
  var f = assetPath('ui.html');
  if (!f) {
    console.error('assets: ui.html not found in ' + assetDirsList.join(', ') +
                  ' - the dashboard will report it is missing');
    return;
  }
  var kept = readUiCache();
  if (kept) {
    UI_HTML = null;
    UI_HTML_GZ = null;
    UI_HTML_GZ_FILE = kept.file;
    UI_ETAG = kept.etag;
    console.log('assets: serving ui.html from ' + f + ' (' + Math.round(kept.size / 1024) + ' KB compressed, kept from an earlier start)');
    return;
  }
  try {
    var parts = [];
    var page = inlineUI(fs.readFileSync(f, 'utf8'), parts);
    if (!page) {
      console.error('assets: ' + UI_MISSING + ' not found in ' + assetDirsList.join(', ') +
                    ' - the dashboard will report it is missing');
      return;
    }
    UI_HTML = page;
    UI_HTML_GZ = null;
    UI_HTML_GZ_FILE = null;
    // From the content, not the version: a deploy of uncommitted changes keeps
    // the version, and browsers would go on showing the page before them.
    UI_ETAG = '"' + crypto.createHash('sha1').update(page, 'utf8').digest('hex').slice(0, 16) + '"';
    /*
     * On this thread rather than zlib's worker pool. Node 0.12's process
     * spawning can deadlock (see lunaCached), and startup launches luna-send
     * repeatedly while an async compression would still be running: the one
     * startup seen to stall, on a B8 straight after an update, stopped with
     * this compression unfinished.
     */
    try {
      var gzBuf = zlib.gzipSync(UI_HTML);
      // Sent gzipped from disk where stateDir is writable, or kept in memory otherwise.
      UI_HTML = null;
      var saved = writeUiCache(gzBuf, UI_ETAG, parts);
      if (saved) {
        UI_HTML_GZ = null;
        UI_HTML_GZ_FILE = saved;
      } else {
        UI_HTML_GZ = gzBuf;
        UI_HTML_GZ_FILE = null;
      }
      console.log('assets: serving ui.html from ' + f + ' (' + Math.round(gzBuf.length / 1024) + ' KB compressed)');
    } catch (ze) {
      console.log('assets: serving ui.html from ' + f);
    }
  } catch (e) {
    console.error('assets: could not read ui.html: ' + e.message);
  }
}

// ---------------------------------------------------------------- server
// The TV's own software updates sit beside Glasshouse's in both dashboards,
// with whether the web app debugger is closed to the network.
function updateSummary() {
  var s = updaterModule.updateSummary();
  s.tvUpdatesBlocked = privacyModule.tvUpdatesBlocked();
  // Whether LG's updater itself is held down; null where the TV has none to hold.
  s.tvUpdaterStopped = servicesModule && servicesModule.available && servicesModule.available('lgupdater') ? servicesModule.isDisabled('lgupdater') : null;
  // LG's own switch for store apps updating by themselves; null where the TV has none.
  s.appAutoUpdate = controlsModule && controlsModule.appAutoUpdate ? controlsModule.appAutoUpdate() : null;
  s.devtools = devtools.status();
  s.allowNetworkDebugger = !!(config && config.allowNetworkDebugger);
  // null where the TV has no way to hide them (webOS 10) or needs no experimental switch (webOS 11), and the switch is left out.
  var tileHidingNoSwitch = appsModule && (
    (appsModule.tileHidingExperimental && !appsModule.tileHidingExperimental()) ||
    (!appsModule.tileHidingExperimental && appsModule.tileHidingPossible && !appsModule.tileHidingPossible())
  );
  s.allowTileHiding = tileHidingNoSwitch ? null
    : !!(appsModule && appsModule.tileHidingAllowed && appsModule.tileHidingAllowed());
  s.allowExperimentalScreensavers = !!(screensaversModule && screensaversModule.allowedAnyway && screensaversModule.allowedAnyway());
  // null where the native key filter cannot run on this TV, and the switch is left out.
  s.allowNativeKeyFilter = remoteKeysModule && remoteKeysModule.nativeFilterPossible && remoteKeysModule.nativeFilterPossible()
    ? !!(config && config.allowNativeKeyFilter === true)
    : null;
  s.palmbus = palmbusInfoFn ? palmbusInfoFn() : null;
  s.screen120 = fastscreen.status();
  s.fastFullscreen = fullscreen.status();
  s.pointer = {
    supported: !!(pointerModule && pointerModule.isSupported()),
    enabled: !!(pointerModule && pointerModule.isEnabled()),
    transport: config.pointer && config.pointer.transport || 'websocket',
    updatesPerSecond: config.pointer && config.pointer.updatesPerSecond || 120
  };
  // Where the Server tab offers the input bar's switch: where it is experimental.
  s.inputBar = inputBarModule ? inputBarModule.summary() : null;
  // Where the Server tab offers the switch: custom screen savers are experimental there.
  s.isWebos10 = !!(screensaversModule && screensaversModule.experimental && screensaversModule.experimental());
  s.homeLayout = homeScreenModule ? homeScreenModule.experimental() : null;
  s.prometheusEnabled = prometheusEnabled();
  s.screenGlowAllowed = screenGlowAllowed();
  // Where the TV has no capture service, the glow is not offered; null while unknown.
  s.screenGlowSupported = screenColourModule ? screenColourModule.supported() : false;
  s.clockHour12 = clockHour12();
  s.watchHistory = historyModule ? historyModule.status() : null;
  s.backupDaily = backupModule ? backupModule.dailyStatus() : null;
  s.ntp = ntpModule ? ntpModule.getStatus() : null;
  // What is saved, on or off, so the switch can show a server kept while off.
  var ntpConf = (config && config.ntp) || {};
  s.ntpSettings = {
    server: typeof ntpConf.server === 'string' ? ntpConf.server.trim() : '',
    port: ntpConf.port || 123,
    enabled: !!(ntpConf.server && String(ntpConf.server).trim()) && ntpConf.enabled !== false
  };
  s.syslog = syslogModule && syslogModule.getStatus ? syslogModule.getStatus() : null;
  var mem = null;
  try {
    if (typeof process !== 'undefined' && process.memoryUsage) {
      mem = process.memoryUsage();
    }
  } catch (e) {}
  s.daemon = {
    uptime: (typeof process !== 'undefined' && process.uptime) ? Math.floor(process.uptime()) : null,
    pid: (typeof process !== 'undefined' && process.pid) ? process.pid : null,
    port: (config && config.port) || 8080,
    rss: (mem && typeof mem.rss === 'number') ? mem.rss : null,
    heapUsed: (mem && typeof mem.heapUsed === 'number') ? mem.heapUsed : null,
    heapTotal: (mem && typeof mem.heapTotal === 'number') ? mem.heapTotal : null
  };
  return s;
}

function send(res, code, body, type, cookie) {
  if (!type || type.indexOf('application/json') === 0) {
    body = say.translateBody(body, res && res.glasshouseLang);
  }
  /*
   * No Access-Control-Allow-Origin. The telemetry includes what is currently
   * playing, the model, panel hours and usage, and a wildcard here let any
   * site the user happened to visit read all of it from their browser. The
   * dashboard is same-origin, so it needs no CORS grant.
   */
  var headers = {
    'Content-Type': type || 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  };
  // A page open since before the password, or signed out elsewhere, goes to the sign-in page by this.
  if (code === 401 && signin.on()) headers['X-Glasshouse-Sign-In'] = '1';
  if (cookie) headers['Set-Cookie'] = cookie;
  res.writeHead(code, headers);
  res.end(body);
}

// Compares a presented token with the configured one in time that depends
// only on the configured token's length. node 0.12 has no
// crypto.timingSafeEqual. charCodeAt past the end is NaN, which | and ^ read
// as 0; the length check catches the difference.
function secretMatches(given, want) {
  if (typeof given !== 'string') return false;
  var diff = given.length ^ want.length;
  for (var i = 0; i < want.length; i++) diff |= given.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

function tokenMatches(given) {
  return secretMatches(given, config.token);
}

function readTokenMatches(given) {
  return !!config.readToken && secretMatches(given, config.readToken);
}

// The token from the tvweb_k cookie set on the first ?k= visit, or ''. Any
// client can send a cookie, so a value that is not valid percent-encoding is
// no cookie: decodeURIComponent throws on one, which would stop the server.
function cookieToken(req) {
  var h = req && req.headers && req.headers.cookie;
  if (typeof h !== 'string' || !h) return '';
  var m = /(?:^|;\s*)tvweb_k=([^;]+)/.exec(h);
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch (e) { return ''; }
}

// The read token comes as a header or ?k= only. The tvweb_k cookie is set
// for the main token alone, and monitors send a header.
function readAuthed(q, req) {
  if ((!config.token && !signin.on()) || !config.readToken) return false;
  var bearer = /^Bearer\s+(\S+)$/i.exec((req && req.headers && req.headers.authorization) || '');
  if (bearer && readTokenMatches(bearer[1])) return true;
  return !!(q && readTokenMatches(q.k));
}

function authed(q, req) {
  if (!config.token && !signin.on()) return !req || hostTrusted(req);
  if (config.token && carriesToken(q, req)) return true;
  if (signin.signedIn(req)) return true;
  // The on-TV dashboard app fetches from localhost and has no way to carry a
  // token (there is no login prompt on a TV remote).  A process on the TV
  // already has root, so the token adds nothing for local requests.
  return !!(req && fromTV(req));
}

// Whether the request brings the token itself, for what a password does not open.
function holdsToken(req) {
  return !!config.token && carriesToken(parseUrl(req.url || '').query, req);
}

function carriesToken(q, req) {
  // RFC 7235 makes the scheme case-insensitive. Any other Authorization
  // header is ignored, so it neither allows nor refuses a valid ?k=.
  var bearer = /^Bearer\s+(\S+)$/i.exec((req && req.headers && req.headers.authorization) || '');
  if (bearer && tokenMatches(bearer[1])) return true;
  if (q && tokenMatches(q.k)) return true;
  return tokenMatches(cookieToken(req));
}

/*
 * The password (lib/signin). GET says whether there is one, to whoever may use
 * the dashboard. POST { action }: 'in' is open to all, as it is the way in; the
 * rest need to be in already, and 'set' over a password and 'off' the password
 * itself, but for the TV, whose remote is the way back in when it is forgotten.
 *
 * A password opens the dashboard and no more: what asks for a token in
 * config.json (SSH keys, packages from anywhere) still does, since anyone on
 * the network can set the first password but not a token.
 */
function handleSignIn(req, res, u) {
  var from = String((req.connection && req.connection.remoteAddress) || '');
  function reply(r, cookie) {
    send(res, r.ok ? 200 : r.error === 'wait' ? 429 : r.error === 'save' ? 500 : 400,
         JSON.stringify(r.ok ? { ok: true } : { ok: false, error: r.error }), undefined, cookie);
  }
  function keyed(r) { reply(r, r.ok && r.key ? signin.cookie(r.key) : undefined); }
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'GET or POST' }));
  if (req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'not signed in' }));
    return send(res, 200, JSON.stringify({ ok: true, on: signin.on(), browsers: signin.browsers(), here: signin.signedIn(req),
      writable: !!config.allowControl, telnet: signin.telnetOpen() }));
  }
  readJsonBody(req, res, function (body) {
    if (body.action === 'in') {
      if (!signin.on()) return reply({ ok: true });
      return signin.signIn(body.password, from, keyed);
    }
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'not signed in' }));
    if (body.action === 'set') {
      if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
      return signin.set(body.password, body.current, from, function (r) { if (r.ok) cutOff(); keyed(r); });
    }
    if (body.action === 'off') {
      // hostAllowed: a page in the TV's browser under a name of its own is not the owner with the remote.
      return signin.off(body.current, fromTV(req) && hostAllowed(req), from, function (r) { reply(r, r.ok ? signin.cookie('') : undefined); });
    }
    if (body.action === 'out' || body.action === 'outAll') {
      if (!signin.signOut(req, body.action === 'outAll')) return reply({ ok: false, error: 'save' });
      cutOff();
      return reply({ ok: true }, signin.cookie(''));
    }
    reply({ ok: false, error: 'action' });
  });
}

/*
 * The read token. GET /api/token/read says whether there is one, never what it
 * is; POST .../generate makes one, in place of any before it, and gives it back
 * this once; POST .../remove takes it away.
 *
 * Changing it needs the main token itself. A browser signed in with the
 * password and the TV's own requests are refused: a read token outlasts a
 * change of password, and any app on the TV comes from 127.0.0.1.
 */
function handleReadToken(req, res, u, pathname) {
  var holdsToken = !!config.token && carriesToken(u.query, req);
  if (pathname === '/api/token/read') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, JSON.stringify({ ok: false, error: 'GET only' }));
    return send(res, 200, JSON.stringify({ ok: true, exists: !!config.readToken,
      writable: !!config.allowControl && holdsToken, needsToken: !!config.allowControl && !holdsToken }));
  }
  if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
  if (!holdsToken) return send(res, 401, JSON.stringify({ ok: false, error: 'bad or missing token' }));
  if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
  readJsonBody(req, res, function () {
    var made = pathname === '/api/token/read/generate' ? crypto.randomBytes(16).toString('hex') : '';
    setReadToken(made, function (err) {
      if (err) return send(res, 500, JSON.stringify({ ok: false, error: 'could not save setting: ' + err.message }));
      console.log('security: read token ' + (made ? 'generated' : 'removed') + ' from the dashboard');
      send(res, 200, JSON.stringify(made ? { ok: true, readToken: made } : { ok: true }));
    });
  });
}

// The pointer's sockets were let in once: closed, so those still signed in open theirs again.
function cutOff() { if (pointerModule && pointerModule.stop) pointerModule.stop(); }

// The sign-in page, in the dashboard's place until this browser is let in.
function sendSignInPage(res) {
  var page = assetPath('sign-in.html');
  if (!page) return send(res, 503, missingAssetsPage(), 'text/html; charset=utf-8');
  fs.readFile(page, 'utf8', function (err, text) {
    if (err) return send(res, 500, 'could not read the sign-in page', 'text/plain; charset=utf-8');
    send(res, 200, text, 'text/html; charset=utf-8');
  });
}

// The TV's menu language as a language file names it (sv, pt-br), or null
// with no file for it or before the TV has said.
function tvLang() {
  var locale = clockModule && clockModule.qtLocale ? String(clockModule.qtLocale() || '') : '';
  if (!locale) return null;
  var parts = locale.toLowerCase().split(/[_-]/);
  var ask = function (code) { return say.langOf({ headers: { 'x-glasshouse-lang': code } }); };
  return (parts[1] && ask(parts[0] + '-' + parts[1])) || ask(parts[0]);
}

// A request made on the TV itself - the on-TV app, or anything else running
// there, which has root already. Nothing on the network can present as this,
// and a website in the TV's browser under a name of its own is not it either.
function fromTV(req) {
  if (!req || !hostTrusted(req)) return false;
  var ra = (req && req.connection && req.connection.remoteAddress) ||
           (req && req.socket && req.socket.remoteAddress) || '';
  return ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
}

// What the read token may GET or HEAD; anything else under /api/ is 403.
// Exact paths, so a route added later stays closed until it is listed.
var READ_ROUTES = {
  // Basic liveness and cached TV state for monitoring.
  '/api/caps': true,
  '/api/stats': true,
  '/api/prometheus/metrics': true,
  '/api/update': true,
  '/api/perf': true,
  '/api/tv-activity': true,
  '/api/cpu': true,
  '/api/hdmi': true,
  '/api/usb': true,
  '/api/inputs': true,
  // Read-only audio, frame-rate and panel-health summaries.
  '/api/audio': true,
  '/api/game/fps': true,
  '/api/oledcare': true,
  // IPTV health counts expose no provider credentials.
  '/api/iptv/health': true,
  // These log views are forcibly redacted at the gate.
  '/api/logs': true,
  '/api/logs/power-timeouts': true,
  // Read-only history and screen-time status.
  '/api/history': true,
  '/api/screentime': true
};

// Monitors do not need network identity. Hostnames reverse-resolve addresses;
// /api/sysinfo stays with the main token too.
function withoutNetworkIdentity(stats) {
  if (!stats || typeof stats !== 'object') return stats;
  var copy = {};
  for (var key in stats) {
    if (!Object.prototype.hasOwnProperty.call(stats, key) ||
        key === 'mac' || key === 'address' || key === 'address6' ||
        key === 'ssid' || key === 'hostname') continue;
    copy[key] = stats[key];
  }
  if (stats.remote && typeof stats.remote === 'object') {
    var remote = {};
    for (var remoteKey in stats.remote) {
      if (Object.prototype.hasOwnProperty.call(stats.remote, remoteKey) && remoteKey !== 'mac') {
        remote[remoteKey] = stats.remote[remoteKey];
      }
    }
    copy.remote = remote;
  }
  return copy;
}

/*
 * CSRF guard shared by every POST that changes something. No CORS grant is
 * sent, so another site cannot read the reply - but a POST with a "simple"
 * content type (text/plain, form-urlencoded, multipart/form-data) is still
 * *delivered* without a preflight, and the TV has acted on it by the time the
 * response is discarded. Requiring a type outside that list forces a
 * preflight, which this server never approves, and rejecting cross-site
 * Origins closes the gap for anything that does slip through. `exact` demands
 * the type with no parameters. Sends the refusal and returns false.
 */
function foreignOrigin(req) {
  var origin = req.headers.origin;
  if (!origin) return false;
  if (String(origin).replace(/^https?:\/\//, '') === String(req.headers.host || '')) return false;
  // An app's own page on the TV, such as an add-on's, is on file://: webOS 4
  // sends "file://<app id>" (a B8), webOS 9 no Origin at all (a C2). A
  // browser elsewhere preflights a JSON POST from a file:// page, which is
  // never approved, and only a request from the TV itself gets past here.
  if (!fromTV(req)) return true;
  if (/^file:\/\//.test(origin)) return false;
  return origin !== 'null' || beaconUnasked(req);
}

// Chromium 39 to 58 sends a beacon as JSON with no preflight, so "null" may be any
// website's sandboxed frame there. webOS 4 has Chromium 53, whose apps say file://.
function beaconUnasked(req) {
  var m = /\bChrom(?:e|ium)\/(\d+)/.exec(String(req.headers['user-agent'] || ''));
  return !!m && +m[1] >= 39 && +m[1] < 59;
}

function refuseOrigin(res) {
  send(res, 403, JSON.stringify({ ok: false, error: 'cross-origin request refused' }));
}

function postGuard(req, res, wantType, exact) {
  var ctype = String(req.headers['content-type'] || '').toLowerCase();
  if (exact ? ctype !== wantType : ctype.indexOf(wantType) !== 0) {
    send(res, 415, JSON.stringify({ ok: false, error: 'Content-Type must be ' + wantType }));
    return false;
  }
  if (foreignOrigin(req)) {
    refuseOrigin(res);
    return false;
  }
  return true;
}

function readJsonBody(req, res, cb, max) {
  if (!postGuard(req, res, 'application/json', false)) return;
  var body = '', tooBig = false;
  // A body in several chunks can split a character: decoding each chunk alone would garble it.
  req.setEncoding('utf8');
  req.on('data', function (d) {
    if (tooBig) return;
    body += d;
    // Read to the end and answer, rather than drop the connection: the page then says why.
    if (body.length > (max || 8192)) { tooBig = true; body = ''; }
  });
  req.on('end', function () {
    if (tooBig) return send(res, 413, JSON.stringify({ ok: false, error: 'too-big' }));
    var j = {};
    try { j = JSON.parse(body); } catch (e) {
      return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
    }
    if (!j || typeof j !== 'object') {
      return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
    }
    cb(j);
  });
}

/*
 * Installing a package is the most powerful thing the dashboard does, so the
 * Host header is checked before anything else. A page reached through a
 * rebinding name (attacker.example resolving to the TV's address) passes the
 * Origin == Host check and looks like a request from the TV itself; only a
 * name the owner listed in apps.hosts, an IP literal or localhost is served.
 */
function hostName(req) {
  var h = String((req.headers && req.headers.host) || '').toLowerCase();
  var m = /^\[([^\]]*)\](:\d*)?$/.exec(h);
  if (m) return m[1];
  var i = h.lastIndexOf(':');
  if (i !== -1 && h.indexOf(':') === i) h = h.slice(0, i);
  return h.replace(/\.$/, '');
}

function hostAllowed(req) {
  var h = hostName(req);
  if (!h) return false;
  if (net.isIP(h) || h === 'localhost') return true;
  var list = config.apps && config.apps.hosts;
  if (Object.prototype.toString.call(list) !== '[object Array]') return false;
  for (var i = 0; i < list.length; i++) {
    if (typeof list[i] === 'string' && list[i].toLowerCase().replace(/\.$/, '') === h) return true;
  }
  return false;
}

/*
 * Whether a request is for this TV by a name a website cannot have. A website
 * whose own name is made to lead to the TV's address (DNS rebinding) reads and
 * sends here as the dashboard does, from the browser of anyone at home who
 * opens it. Its name is always a public one, so an IP address, a name without
 * a dot and the endings kept for home networks are not it; nor is one listed in
 * apps.hosts. Browsers always say the name, so a request without one is a script.
 *
 * With a password or a token such a website gets no further than sign-in, so
 * another name, as behind a reverse proxy, is then served (nameRefused).
 * Installing keeps to hostAllowed, which takes no name that is not listed.
 */
var HOME_NAME = /^[^.]+$|\.(local|localhost|lan|home|internal|intranet|localdomain|home\.arpa|fritz\.box|ts\.net)$/;
function hostTrusted(req) {
  if (!req.headers || !req.headers.host) return true;
  return hostAllowed(req) || HOME_NAME.test(hostName(req));
}

function nameRefused(req) {
  return !config.token && !signin.on() && !hostTrusted(req);
}

function nameRefusedText() {
  return msg('srv.nameRefused', 'Glasshouse does not answer to this name without a password. Open it by the TV\'s IP address and set a password on the Server tab, or add the name to apps.hosts in config.json.');
}

// Catalogs that can be added from the dashboard, beside the Homebrew Channel's.
var MAX_REPOS = 10;

function isInstallRoute(pathname) {
  return pathname === '/api/apps/catalog' || pathname.indexOf('/api/apps/install/') === 0;
}

// A custom launcher runs as LG's Home app, so putting one in place is guarded as an install is.
function needsAllowedHost(pathname) {
  return isInstallRoute(pathname) || pathname.indexOf('/api/home/launcher') === 0 || pathname.indexOf('/api/community') === 0;
}

function installError(res, text, status) {
  send(res, status || 400, JSON.stringify({ ok: false, error: text }));
}

function installReply(res) {
  return function (err, snap) {
    if (err) return installError(res, String(err));
    send(res, 200, JSON.stringify({ ok: true, install: snap }));
  };
}

/*
 * URL and upload installs take a package from anywhere, so they are off unless
 * the owner opted in: apps.sideload in config.json (switched on from the TV's
 * screen, lib/sideload.js) or a request with the token. One from the TV itself
 * is not enough: the dashboard's pointer can work the TV's own browser. The
 * answer says which, so the page can explain how to turn it on.
 */
function sideloadVia(req) {
  if (config.apps && config.apps.sideload === true) return 'config';
  // Not from the TV, where /api/caps gives the token to any app that asks.
  if (holdsToken(req) && !madeOnTv(req)) return 'token';
  return null;
}

function sideloadRefused(res) {
  installError(res, msg('srv.install.sideloadOff',
    'installing from a URL or a file is off; it can be switched on on the Apps tab'), 403);
}

// Refused before the body is read, so the connection is closed rather than
// left to carry up to 512 MB that nobody wants.
function refuseUpload(req, res, text, status) {
  installError(res, text, status);
  if (typeof res.on === 'function') res.on('finish', function () { req.destroy(); });
}

function handleUpload(req, res) {
  if (!postGuard(req, res, 'application/octet-stream', true)) return;
  var cl = req.headers['content-length'];
  if (req.headers['transfer-encoding'] || cl === undefined) {
    return refuseUpload(req, res, msg('srv.install.upload.length', 'the upload must state its size in advance'), 411);
  }
  if (!/^\d{1,15}$/.test(String(cl)) || parseInt(cl, 10) <= 0) {
    return refuseUpload(req, res, msg('srv.install.upload.empty', 'the upload is empty or its size is not valid'), 400);
  }
  var len = parseInt(cl, 10);
  // Reserving space can outlast the connection; keep the abort before its reply.
  var endedEarly = false;
  req.on('aborted', function () { endedEarly = true; });
  req.on('close', function () { if (!req.complete) endedEarly = true; });
  installerModule.prepareUpload(len, function (err, file, status) {
    if (endedEarly) {
      if (file) installerModule.releaseUpload(file);
      return;
    }
    if (err) return refuseUpload(req, res, err, status || 400);
    var ws = fs.createWriteStream(file, { flags: 'wx', mode: parseInt('600', 8) });
    var got = 0, done = false;
    var sizeText = msg('srv.install.upload.size', 'the upload does not match its stated size');
    function discard() {
      if (done) return false;
      done = true;
      // A stream destroyed before its file has opened creates the file
      // afterwards, so it is removed again once the stream has closed.
      ws.once('close', function () { fs.unlink(file, function () {}); });
      // Node 0.12's destroy() leaves a pending open's descriptor alive.
      ws.once('open', function () { ws.close(); });
      try { ws.destroy(); } catch (e) {}
      installerModule.releaseUpload(file);
      return true;
    }
    function failWith(text, code) {
      if (discard()) refuseUpload(req, res, text, code);
    }
    req.on('data', function (chunk) {
      if (done) return;
      installerModule.touchUpload();
      got += chunk.length;
      if (got > len) return failWith(sizeText, 400);
      if (!ws.write(chunk) && typeof req.pause === 'function') {
        req.pause();
        ws.once('drain', function () { if (!done) req.resume(); });
      }
    });
    req.on('end', function () {
      if (done) return;
      if (got !== len) return failWith(sizeText, 400);
      ws.end();
    });
    ws.on('finish', function () {
      if (done) return;
      done = true;
      installerModule.start({ source: 'file', path: file }, function (e2, snap) {
        if (e2) installerModule.releaseUpload(file);
        installReply(res)(e2, snap);
      });
    });
    ws.on('error', function () {
      failWith(msg('srv.install.upload.failed', 'the upload could not be saved'), 500);
    });
    // A dropped connection ends the stream without 'end'.
    req.on('aborted', discard);
    req.on('close', function () { if (got !== len) discard(); });
  });
}


function getSettingsPayload() {
  var mc = config.mqtt || {};
  var haCfg = config.homeAssistant || {};
  var mqttStat = getMqttStatus();
  return {
    ok: true,
    writable: config.allowControl,
    configFile: configFilePath,
    iconServer: config.iconServer === true,
    homeAssistant: {
      enabled: typeof haCfg.enabled === 'boolean' ? haCfg.enabled : !!(haCfg.url || haCfg.token),
      url: haCfg.url || '',
      tokenSet: !!haCfg.token,
      tlsRejectUnauthorized: haCfg.tlsRejectUnauthorized !== false,
      configured: !!(haEntityModule && haEntityModule.configured()),
      status: (haEntityModule && typeof haEntityModule.status === 'function') ? haEntityModule.status() : null
    },
    mqtt: {
      enabled: !!mc.enabled,
      host: mc.host || '',
      port: mc.port === undefined ? null : mc.port,
      tls: !!mc.tls,
      tlsRejectUnauthorized: mc.tlsRejectUnauthorized !== false,
      username: mc.username || '',
      // The password is deliberately not returned; only whether one is set.
      passwordSet: !!mc.password,
      topicPrefix: mc.topicPrefix || 'lgtv',
      discoveryPrefix: mc.discoveryPrefix || 'homeassistant',
      telemetryIntervalMs: mc.telemetryIntervalMs || 10000,
      universalMediaPlayer: mc.universalMediaPlayer === true,
      entities: (function () {
        var ents = {};
        HA_CATEGORIES.forEach(function (c) {
          ents[c.id] = mc.entities && typeof mc.entities[c.id] === 'boolean' ? mc.entities[c.id] : !c.offByDefault;
        });
        ents.disabled = (mc.entities && Array.isArray(mc.entities.disabled)) ? mc.entities.disabled : [];
        return ents;
      })(),
      categories: HA_CATEGORIES,
      entityCatalogue: HA_ENTITIES
    },
    device: {
      id: (config.device && config.device.id) || '',
      name: (config.device && config.device.name) || ''
    },
    /* Ages rather than timestamps: the TV's clock is often minutes off the
       browser's, and a negative "last publish" reads as a fault. */
    status: {
      state: mqttStat.state,
      broker: mqttStat.broker,
      tls: mqttStat.tls,
      detail: mqttStat.detail,
      forMs: Date.now() - (mqttStat.since || Date.now()),
      lastPublishMs: mqttStat.lastPublish ? Date.now() - mqttStat.lastPublish : null,
      latencyMs: mqttStat.latencyMs || null
    }
  };
}

function tileHidingAvailable() {
  return !!(appsModule && appsModule.tileHidingAllowed && appsModule.tileHidingAllowed()) && !fromHomebrewChannel();
}

function lgHomeLayoutAvailable() { return !!(homeScreenModule && homeScreenModule.supported()); }

/*
 * LG's Home's options on the Home tab: its layout (lib/homescreen.js) and the
 * system apps hidden from it (lib/apps.js), in the fields the Apps tab used.
 */
function lgHomeOptions(glasshouseHome, cb) {
  var lg = { writable: !!config.allowControl, glasshouseHome: !!glasshouseHome, homeScreen: null,
    tileHidingAvailable: tileHidingAvailable(), tileHidingHeld: false, tileHidingOverridden: false,
    systemTiles: [], tileHidingEnabled: false, hiddenCount: 0 };
  function withLayout() {
    if (!lgHomeLayoutAvailable()) return cb(lg);
    homeScreenModule.getHomeScreen(function (hs) {
      lg.homeScreen = hs;
      cb(lg);
    });
  }
  // Glasshouse Home hides apps itself, and takes over what tile hiding hid.
  if (glasshouseHome) lg.tileHidingAvailable = false;
  if (!lg.tileHidingAvailable) return withLayout();
  appsModule.getApps(function (d) {
    lg.systemTiles = d.systemTiles || [];
    lg.hiddenCount = d.hiddenCount || 0;
    lg.tileHidingEnabled = !!d.tileHidingEnabled;
    lg.tileHidingNudge = d.tileHidingNudge;
    withLayout();
  });
}

/*
 * Glasshouse Home (lib/home.js). Its view runs on the TV and changes nothing
 * but the layout and what is open, so it needs no allowControl; anything from
 * the network does.
 */
// The stream itself is lib/routes-home's, which opens it.
function homeWheel(step) {
  if (barPressModule && barPressModule.anyShown()) return;
  if (homeModule.wheelActive()) routesHome.sendWheel(step);
}


/*
 * A file a worker checked, piped unread: a logo (its type from its first
 * bytes) or a guide shard. Never cached by a shared cache: a logo names the
 * owner's provider.
 */

/*
 * A file with byte ranges, as a player seeking in a recording asks for it.
 * One range, as players send; anything else is the whole file.
 */

/*
 * IPTV (lib/iptv). Nothing here carries a playlist's URL, user name
 * or password back, except the play URL, which only the TV itself is given:
 * Home plays it in its own <video>.
 */

// An asset's gzipped copy, or null where it is no smaller. On this thread
// rather than zlib's worker pool: see loadUI.
function gzipAsset(file, buf) {
  try {
    var gz = zlib.gzipSync(buf);
    return gz.length < buf.length ? gz : null;
  } catch (e) {
    console.warn('assets: could not gzip ' + file + ': ' + e.message + '; serving uncompressed');
    return null;
  }
}

function acceptsGzip(acceptEncoding) {
  if (!acceptEncoding) return false;
  var encodings = String(acceptEncoding).split(',');
  var wildcardAccepted = false;
  for (var i = 0; i < encodings.length; i++) {
    var parts = encodings[i].split(';');
    var coding = parts[0].trim().toLowerCase();
    if (coding !== 'gzip' && coding !== '*') continue;
    var quality = 1;
    for (var j = 1; j < parts.length; j++) {
      var parameter = parts[j].trim();
      if (!/^q\s*=/i.test(parameter)) continue;
      var value = parameter.slice(parameter.indexOf('=') + 1).trim();
      quality = /^(0(?:\.\d*)?|1(?:\.0*)?)$/.test(value) ? Number(value) : 0;
      break;
    }
    if (coding === 'gzip') return quality > 0;
    wildcardAccepted = quality > 0;
  }
  return wildcardAccepted;
}

/*
 * The Home Assistant bar (assets/habar.html, bar=1) loads no translation file,
 * so its answers come in the TV's menu language, as i18n.js would have picked
 * from the TV's browser. Glasshouse Home asks the same routes in its own
 * language. Returns the TV's locale for the bar, or null for anything else.
 */
function barAsks(u, res) {
  if (!u.query || u.query.bar !== '1') return null;
  var locale = clockModule && clockModule.qtLocale ? String(clockModule.qtLocale() || '') : '';
  var r = /** @type {any} */ (res);
  if (!r.glasshouseLang) r.glasshouseLang = say.langOfLocale(locale);
  return locale;
}

var NOT_HANDLED = {};

function handleStaticRoute(req, res, u, pathname) {
  if (pathname === '/' || pathname === '/index.html') {
    if (nameRefused(req)) return send(res, 403, nameRefusedText(), 'text/plain; charset=utf-8');
    if (signin.on() && !authed(u.query, req)) return sendSignInPage(res);
    if (uiLater) loadUI(true);
    if (UI_HTML || UI_HTML_GZ || UI_HTML_GZ_FILE) {
      var hasGz = !!(UI_HTML_GZ || UI_HTML_GZ_FILE);
      var gzip = hasGz && acceptsGzip(req.headers && req.headers['accept-encoding']);
      // no-cache, not no-store: the browser keeps the page and asks each
      // time, and an unchanged one comes back as a 304 with no body.
      var uiHeaders = {
        'Cache-Control': 'no-cache',
        'ETag': UI_ETAG,
        'Vary': 'Accept-Encoding'
      };
      // Set a cookie when ?k= carries the token, so standalone/PWA contexts
      // that do not share localStorage still authenticate on later visits.
      var qk = u.query && u.query.k;
      if (qk && config.token && tokenMatches(qk)) {
        uiHeaders['Set-Cookie'] = 'tvweb_k=' + encodeURIComponent(qk) + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000';
      }
      if (req.headers['if-none-match'] === UI_ETAG) {
        res.writeHead(304, uiHeaders);
        return res.end();
      }
      var uiBody;
      if (gzip) {
        uiBody = readUiGz();
        if (!uiBody) return send(res, 503, missingAssetsPage(), 'text/html; charset=utf-8');
      } else if (UI_HTML !== null) {
        uiBody = UI_HTML;
      } else {
        var gzRaw = readUiGz();
        if (!gzRaw) return send(res, 503, missingAssetsPage(), 'text/html; charset=utf-8');
        uiBody = zlib.gunzipSync(gzRaw);
      }
      uiHeaders['Content-Type'] = 'text/html; charset=utf-8';
      uiHeaders['Content-Length'] = typeof uiBody === 'string' ? Buffer.byteLength(uiBody) : uiBody.length;
      if (gzip) uiHeaders['Content-Encoding'] = 'gzip';
      uiHeaders['X-Content-Type-Options'] = 'nosniff';
      uiHeaders['Referrer-Policy'] = 'no-referrer';
      res.writeHead(200, uiHeaders);
      return res.end(uiBody);
    }
    // 503, not 200: the dashboard is genuinely unavailable, and a monitor
    // polling this should see that rather than a page that says so in prose.
    return send(res, 503, missingAssetsPage(), 'text/html; charset=utf-8');
  }

  /*
   * webOS 4's Home app is installed once and opens this page, as the copy in
   * LG's Home's place does, so a custom launcher in Glasshouse Home's place
   * is chosen here. Not for the Glasshouse IPTV app (mode=iptv), which opens
   * this page for IPTV alone, and is used just when a launcher is chosen.
   */
  if (pathname === '/assets/home.html' && homeLauncherModule && homeLauncherModule.chosen() &&
      homeModule && homeModule.enabled() && !(u.query && u.query.mode === 'iptv')) {
    res.writeHead(302, { 'Location': '/home/launcher/', 'Cache-Control': 'no-store' });
    return res.end();
  }

  // A custom launcher (lib/home-launcher), for the TV, or with the token: it may hold the owner's own addresses or keys.
  if ((pathname === '/home/launcher' || pathname.indexOf('/home/launcher/') === 0) && homeLauncherModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (pathname === '/home/launcher') {
      res.writeHead(301, { 'Location': '/home/launcher/' });
      return res.end();
    }
    var rel = pathname.slice('/home/launcher/'.length);
    try { rel = decodeURIComponent(rel); } catch (e) { rel = null; }
    var hit = rel === null ? null : homeLauncherModule.resolve(rel);
    if (!hit) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    if (hit.redirect) {
      res.writeHead(302, { 'Location': hit.redirect, 'Cache-Control': 'no-store' });
      return res.end();
    }
    var launcherHeaders = { 'Content-Type': hit.type, 'Cache-Control': 'no-cache' };
    if (hit.body !== undefined) {
      launcherHeaders['Content-Length'] = Buffer.byteLength(hit.body);
      res.writeHead(200, launcherHeaders);
      return res.end(req.method === 'HEAD' ? undefined : hit.body);
    }
    return fs.stat(hit.file, function (statErr, st) {
      if (statErr) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
      launcherHeaders['Content-Length'] = st.size;
      res.writeHead(200, launcherHeaders);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(hit.file).on('error', function () { res.end(); }).pipe(res);
    });
  }

  /*
   * An added screen saver's preview page (lib/screensavers), shown in a
   * sandboxed frame on the Screensaver tab. The sandbox in the header holds
   * where the address is opened by itself too: the page has an origin of its
   * own and may connect to nothing, so it can neither read nor control the TV.
   * No token is asked for, as the page's own requests for its pictures cannot
   * carry one, and its files are what anyone can download with the saver.
   */
  if (pathname.indexOf('/saver-preview/') === 0 && screensaversModule && (req.method === 'GET' || req.method === 'HEAD')) {
    var spParts = pathname.slice('/saver-preview/'.length).split('/');
    var spFile = screensaversModule.previewPageFile(spParts.shift() || '', spParts.join('/'));
    if (!spFile) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    return fs.readFile(spFile, function (spErr, spBuf) {
      if (spErr) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(spFile).toLowerCase()],
        'Content-Length': spBuf.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        // A font is only loaded across origins with this, and the page's is its own.
        'Access-Control-Allow-Origin': '*',
        'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-inline'; " +
          "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'; form-action 'none'"
      });
      res.end(req.method === 'HEAD' ? undefined : spBuf);
    });
  }

  // Community No Signal screens (lib/nosignal) served to com.webos.app.inputcommon over loopback (or with token).
  if (pathname.indexOf('/nosignal/') === 0 && nosignal) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    var nsParts = pathname.slice('/nosignal/'.length).split('/');
    var nsId = nsParts.shift() || '';
    var nsRel = nsParts.join('/');
    try { nsRel = decodeURIComponent(nsRel); } catch (e) { nsRel = ''; }
    var nsHit = nosignal.resolve(nsId, nsRel);
    if (!nsHit) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    var nsExt = path.extname(nsHit.file).toLowerCase();
    var nsHeaders = { 'Content-Type': MIME[nsExt] || 'application/octet-stream', 'Cache-Control': 'no-store' };
    // One of Glasshouse's screen savers, changed as it is sent (lib/nosignal saverQml).
    if (typeof nsHit.text === 'string') {
      nsHeaders['Content-Length'] = Buffer.byteLength(nsHit.text, 'utf8');
      res.writeHead(200, nsHeaders);
      return req.method === 'HEAD' ? res.end() : res.end(nsHit.text, 'utf8');
    }
    return fs.stat(nsHit.file, function (nsErr, nsSt) {
      if (nsErr) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
      nsHeaders['Content-Length'] = nsSt.size;
      res.writeHead(200, nsHeaders);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(nsHit.file).on('error', function () { res.end(); }).pipe(res);
    });
  }

  if (pathname.indexOf('/assets/') === 0) {
    var file = assetPath(pathname.slice('/assets/'.length));
    if (!file) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    var ext = path.extname(file).toLowerCase();
    var mime = MIME[ext] || 'application/octet-stream';
    var playlistAsset = ext === '.m3u' || ext === '.m3u8';
    // Node 0.10 has no gzipSync, and there nothing is compressed or varies.
    var compressible = (ext === '.html' || ext === '.css' || ext === '.js' || ext === '.json' || ext === '.svg') &&
      typeof zlib.gzipSync === 'function';
    // The scripts and styles a page loads change with each release as the pages
    // do, so a day-old copy beside a new page would show text the page no
    // longer has, or lack what it now calls: an older entity card's sliders
    // took half the card, and an older devicons.js drew an input's line icon
    // where the new page had its picture (#2631). So the browser asks each time,
    // and is told in a few bytes where nothing changed. The libraries in vendor/
    // do not go with the pages.
    var fresh = playlistAsset || ext === '.html' || ext === '.json' ||
      ((ext === '.js' || ext === '.css') && !/(^|[\/\\])vendor[\/\\]/.test(file));
    var cacheHdr = fresh ? 'no-cache' : 'public, max-age=86400';
    var assetHeadersFor = function (etag) {
      var assetHeaders = { 'ETag': etag, 'Cache-Control': cacheHdr };
      // Packaged TV overlay apps (file://) load bundled fonts over loopback.
      if (ext === '.ttf' && fromTV(req)) assetHeaders['Access-Control-Allow-Origin'] = '*';
      if (compressible) assetHeaders['Vary'] = 'Accept-Encoding';
      return assetHeaders;
    };
    var send304 = function (etag) {
      res.writeHead(304, assetHeadersFor(etag));
      return res.end();
    };
    var sendBuf = function (etag, outBuf, isGz) {
      var assetHeaders = assetHeadersFor(etag);
      assetHeaders['Content-Type'] = mime;
      assetHeaders['Content-Length'] = outBuf.length;
      if (isGz) assetHeaders['Content-Encoding'] = 'gzip';
      res.writeHead(200, assetHeaders);
      res.end(outBuf);
    };
    /*
     * Only for a browser elsewhere on the network. The TV's own pages come
     * over loopback, where fewer bytes save nothing, and gzipSync holds this
     * thread: 126 to 161 ms for a translation file and 78 ms for home.html on
     * a B8 (webOS 4.4.3, node 0.12.2), once each after a start. So it is done
     * when a request from the network first asks for it, not as a file is read.
     */
    var wantGz = compressible && !fromTV(req) && acceptsGzip(req.headers && req.headers['accept-encoding']);
    // The language chosen on the TV app, told to the TV's own pages in the script that loads their words.
    if (path.basename(file) === 'i18n.js' && fromTV(req) && clockModule) {
      var tvLanguage = clockModule.language();
      return fs.readFile(file, 'utf8', function (e, text) {
        if (e) return send(res, 500, JSON.stringify({ ok: false, error: 'read failed' }));
        var etag = '"' + (displayVersionStr || '1') + '-' + text.length.toString(16) + '-tv-' + tvLanguage + '"';
        if (req.headers && req.headers['if-none-match'] === etag) return send304(etag);
        sendBuf(etag, toBuffer('var GLASSHOUSE_LANG = ' + JSON.stringify(tvLanguage) + ';\n' + text), false);
      });
    }
    var ifNoneMatch = req.headers && req.headers['if-none-match'];
    var cached = !playlistAsset && Object.prototype.hasOwnProperty.call(ASSET_CACHE, file) ? ASSET_CACHE[file] : null;
    if (cached && ifNoneMatch === cached.etag) {
      return send304(cached.etag);
    }
    if (cached && wantGz && cached.gz) {
      touchAssetGz(file);
      return sendBuf(cached.etag, cached.gz, true);
    }
    return fs.readFile(file, function (e, buf) {
      if (e) return send(res, 500, JSON.stringify({ ok: false, error: 'read failed' }));
      // A local playlist may change without a release or a server restart.
      // Its length alone cannot distinguish replacement stream addresses.
      var etag = playlistAsset
        ? '"' + crypto.createHash('sha256').update(buf).digest('hex') + '"'
        : '"' + (displayVersionStr || '1') + '-' + buf.length.toString(16) + '"';
      var entry = null;
      if (!playlistAsset) {
        entry = Object.prototype.hasOwnProperty.call(ASSET_CACHE, file)
          ? ASSET_CACHE[file]
          : (ASSET_CACHE[file] = { etag: etag, gz: undefined });
        entry.etag = etag;
      }
      if (ifNoneMatch === etag) {
        return send304(etag);
      }
      if (wantGz && entry) {
        if (entry.gz === undefined) {
          cacheAssetGz(file, entry, gzipAsset(file, buf));
        } else if (entry.gz) {
          touchAssetGz(file);
        }
        if (entry.gz) return sendBuf(etag, entry.gz, true);
      }
      sendBuf(etag, buf, false);
    });
  }

  if (needsAllowedHost(pathname) && !hostAllowed(req)) {
    return send(res, 403, JSON.stringify({
      ok: false,
      error: msg('srv.install.hostRefused', 'this address is not allowed to install apps; add the name to apps.hosts in config.json, or use the TV\'s IP address')
    }));
  }

  return NOT_HANDLED;
}







function handleRequest(req, res) {
  var u = parseUrl(req.url);
  var pathname = u.pathname;
  var readOnly = false;
  /** @type {any} */ (res).glasshouseLang = say.langOf(req);

  if (handleStaticRoute(req, res, u, pathname) !== NOT_HANDLED) return;

  if (pathname.indexOf('/api/') === 0 && nameRefused(req)) {
    return send(res, 403, JSON.stringify({ ok: false, error: nameRefusedText() }));
  }

  // Every POST, those that read no body included.
  if (pathname.indexOf('/api/') === 0 && req.method === 'POST' && foreignOrigin(req)) return refuseOrigin(res);

  if (pathname === '/api/signin') return handleSignIn(req, res, u);

  if (pathname.indexOf('/api/') === 0 && !authed(u.query, req)) {
    if (!readAuthed(u.query, req)) {
      return send(res, 401, JSON.stringify({ ok: false, error: 'bad or missing token' }));
    }
    if ((req.method !== 'GET' && req.method !== 'HEAD') ||
        !Object.prototype.hasOwnProperty.call(READ_ROUTES, pathname)) {
      return send(res, 403, JSON.stringify({ ok: false, error: 'read-only token' }));
    }
    readOnly = true;
    // The read token never sees unredacted logs.
    if (pathname === '/api/logs' || pathname === '/api/logs/power-timeouts') u.query.redact = '1';
  }

  if (pathname === '/api/token/read' || pathname === '/api/token/read/generate' || pathname === '/api/token/read/remove') {
    return handleReadToken(req, res, u, pathname);
  }

  if (pathname === '/api/caps') {
    // Glasshouse Home's page waiting for the server (lib/home.js watchStart).
    if (u.query && u.query.from === 'home' && fromTV(req) && homeModule) {
      homeModule.pageAlive();
      if (u.query.opened === '1') homeModule.openedEarly();
    }
    var caps = {
      ok: true, allowControl: config.allowControl, allowPower: config.allowPower,
      // Bare: the Homebrew Channel app's launch page compares it with its own.
      origin: lanOrigin(), version: versionStr,
      fromHomebrewChannel: fromHomebrewChannel(), setupNeeded: setupPending(),
      // The hour cycle the dashboard's own clock draws.
      clockHour12: clockHour12(),
      pointer: !!(pointerModule && pointerModule.isEnabled()),
      pointerSupported: !!(pointerModule && pointerModule.isSupported()),
      pointerTransport: config.pointer && config.pointer.transport || 'websocket',
      pointerRate: config.pointer && config.pointer.updatesPerSecond || 120
    };
    // The token goes into the TV's QR codes, so a phone that scans one can use
    // what it opens. Only to the TV itself: whoever sees the screen holds the
    // remote, and the remote needs no token.
    if (config.token && fromTV(req)) caps.key = config.token;
    // For the TV app to say why it is restricted.
    if (configUnavailable && fromTV(req)) caps.configUnreadable = configFilePath;
    return send(res, 200, JSON.stringify(caps));
  }

  if (pathname === '/api/pointer') {
    if (!pointerModule || !pointerModule.isEnabled()) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'method not allowed' }));
    if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    return readJsonBody(req, res, function (body) {
      pointerModule.send(body, function (r) {
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (routesMedia.handleAudioAndMediaRoute(req, res, u, pathname, readOnly) !== NOT_HANDLED) return;
  if (routesHa.handleHaAndBarsRoute(req, res, u, pathname) !== NOT_HANDLED) return;
  if (routesSystem.handleDiagnosticsAndSetupRoute(req, res, u, pathname) !== NOT_HANDLED) return;
  if (routesMedia.handlePictureAndPrivacyRoute(req, res, u, pathname) !== NOT_HANDLED) return;

  if (isInstallRoute(pathname)) return routesHome.handleInstallRoute(req, res, u, pathname);

  if (routesApps.handleAppsAndOverlaysRoute(req, res, u, pathname) !== NOT_HANDLED) return;

  if (pathname.indexOf('/api/home/') === 0 || pathname === '/api/home') {
    if (homeModule) return routesHome.handleHomeRoute(req, res, u, pathname);
  }

  if (pathname.indexOf('/api/iptv/') === 0 && iptvModule) return routesHome.handleIptvRoute(req, res, u, pathname);

  if (routesSystem.handleRemotesAndSystemRoute(req, res, u, pathname, readOnly) !== NOT_HANDLED) return;

  send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
}

function init(opts) {
  opts = opts || {};
  if (opts.config) config = opts.config;
  if (opts.configFile) configFilePath = opts.configFile;
  configUnavailable = !!opts.configUnavailable;
  if (opts.controls) controlsModule = opts.controls;
  if (opts.pointer) pointerModule = opts.pointer;
  if (opts.telemetry) telemetryModule = opts.telemetry;
  if (opts.usbPower) usbPowerModule = opts.usbPower;
  if (opts.inputType) inputTypeModule = opts.inputType;
  if (opts.oled) oledModule = opts.oled;
  if (opts.privacy) privacyModule = opts.privacy;
  if (opts.localConnectivity) localConnectivityModule = opts.localConnectivity;
  if (opts.lgSettings) lgSettingsModule = opts.lgSettings;
  if (opts.savedPictures) savedPicturesModule = opts.savedPictures;
  if (opts.audio) audioModule = opts.audio;
  if (opts.signal) signalModule = opts.signal;
  if (opts.scopes) scopesModule = opts.scopes;
  if (opts.btAudio) btAudioModule = opts.btAudio;
  if (opts.game) gameModule = opts.game;
  if (opts.apps) appsModule = opts.apps;
  if (opts.pushedApps) pushedAppsModule = opts.pushedApps;
  if (opts.services) servicesModule = opts.services;
  if (opts.preload) preloadModule = opts.preload;
  if (opts.appDns) appDnsModule = opts.appDns;
  if (opts.appVpn) appVpnModule = opts.appVpn;
  if (opts.networkManager) networkModule = opts.networkManager;
  if (opts.quickAccess) quickAccessModule = opts.quickAccess;
  if (opts.remoteKeys) remoteKeysModule = opts.remoteKeys;
  if (opts.remoteDetect) remoteDetectModule = opts.remoteDetect;
  if (opts.soundbar) soundbar = opts.soundbar;
  sonos.init({ notReached: followSonos, reached: sonosFind.answered });
  if (opts.homeScreen) homeScreenModule = opts.homeScreen;
  if (opts.home) homeModule = opts.home;
  if (opts.news) newsModule = opts.news;
  if (opts.clock) clockModule = opts.clock;
  if (opts.homePicture) homePictureModule = opts.homePicture;
  if (opts.homeLauncher) homeLauncherModule = opts.homeLauncher;
  if (opts.homebar) homebarModule = opts.homebar;
  if (opts.iptv) iptvModule = opts.iptv;
  if (opts.screensavers) screensaversModule = opts.screensavers;
  if (opts.audioLevels) audioLevelsModule = opts.audioLevels;
  if (opts.saverUp) saverUpFn = opts.saverUp;
  if (opts.haEntity) haEntityModule = opts.haEntity;
  if (opts.haBar) haBarModule = opts.haBar;
  if (opts.settingsBar) settingsBarModule = opts.settingsBar;
  if (opts.recommended) recommendedModule = opts.recommended;
  if (opts.inputBar) inputBarModule = opts.inputBar;
  if (opts.inputBanner) inputBannerModule = opts.inputBanner;
  if (opts.inputApps) inputAppsModule = opts.inputApps;
  if (opts.ask) askModule = opts.ask;
  if (opts.sideload) sideloadModule = opts.sideload;
  if (opts.haCamera) haCameraModule = opts.haCamera;
  if (opts.updater) updaterModule = opts.updater;
  if (opts.logs) logsModule = opts.logs;
  debugConfigured = !!opts.debugConfigured;
  if (opts.tvApp) tvAppFn = opts.tvApp;
  if (opts.restartSelf) restartSelfFn = opts.restartSelf;
  if (opts.piccapStatus) piccapStatusFn = opts.piccapStatus;
  if (opts.huesyncStatus) huesyncStatusFn = opts.huesyncStatus;
  if (opts.keyboardUp) keyboardUpFn = opts.keyboardUp;
  if (opts.repo) repoModule = opts.repo;
  if (opts.catalog) catalogModule = opts.catalog;
  if (opts.addons) addonsModule = opts.addons;
  if (opts.installer) installerModule = opts.installer;
  if (opts.prometheus) prometheusModule = opts.prometheus;
  if (opts.syslog) syslogModule = opts.syslog;
  if (opts.ntp) ntpModule = opts.ntp;
  if (opts.history) historyModule = opts.history;
  if (opts.perfHistory) perfHistoryModule = opts.perfHistory;
  if (opts.barPress) barPressModule = opts.barPress;
  if (typeof opts.palmbus === 'function') palmbusInfoFn = opts.palmbus;
  if (opts.storageScan) storageScanModule = opts.storageScan;
  if (opts.sysinfo) sysinfoModule = opts.sysinfo;
  if (opts.screenColour) screenColourModule = opts.screenColour;
  if (opts.power) powerModule = opts.power;
  if (opts.sshKeys) sshKeysModule = opts.sshKeys;
  if (opts.screentime) screentimeModule = opts.screentime;
  if (opts.idlePowerOff) idlePowerOffModule = opts.idlePowerOff;
  if (opts.chime) chimeModule = opts.chime;
  if (opts.backup) backupModule = opts.backup;
  if (opts.fromHomebrewChannel) fromHbcFn = opts.fromHomebrewChannel;
  if (opts.tileHidingOff) tileHidingOffMsg = opts.tileHidingOff;
  resetAssetCache();
  assetGzMaxBytes = typeof opts.assetGzMaxBytes === 'number' && opts.assetGzMaxBytes >= 0
    ? opts.assetGzMaxBytes
    : DEFAULT_ASSET_GZ_MAX;
  assetGzTtlMs = typeof opts.assetGzTtlMs === 'number' && opts.assetGzTtlMs >= 0
    ? opts.assetGzTtlMs
    : DEFAULT_ASSET_GZ_TTL_MS;
  nowFn = typeof opts.now === 'function' ? opts.now : function () { return Date.now(); };
  if (opts.assetPath) assetPathFn = opts.assetPath;
  if (opts.assetDirs) assetDirsList = opts.assetDirs;
  if (opts.stateDir) uiCacheDir = opts.stateDir;
  if (opts.luna) lunaFn = opts.luna;
  if (opts.getMqttStatus) getMqttStatusFn = opts.getMqttStatus;
  if (opts.mqttTry) mqttTryFn = opts.mqttTry;
  if (opts.appsChanged) appsChangedFn = opts.appsChanged;
  if (opts.version) versionStr = displayVersionStr = opts.version;
  if (opts.displayVersion) displayVersionStr = opts.displayVersion;
  if (opts.screenshots) screenshotsModule = opts.screenshots;

  var subCtx = {
    MAX_REPOS: MAX_REPOS,
    NOT_HANDLED: NOT_HANDLED,
    SETUP_PENDING: SETUP_PENDING,
    addonsModule: addonsModule,
    appDnsModule: appDnsModule,
    appVpnModule: appVpnModule,
    networkModule: networkModule,
    applyHaConfig: applyHaConfig,
    appsChangedFn: appsChangedFn,
    appsModule: appsModule,
    artModule: artModule,
    askModule: askModule,
    audioLevelsModule: audioLevelsModule,
    saverUp: saverUpFn,
    audioModule: audioModule,
    authed: authed,
    backupModule: backupModule,
    barAsks: barAsks,
    barPressModule: barPressModule,
    btAudioModule: btAudioModule,
    catalogModule: catalogModule,
    checkAlwaysOnSupport: checkAlwaysOnSupport,
    clockHour12: clockHour12,
    clockModule: clockModule,
    config: config,
    configFilePath: configFilePath,
    controlsModule: controlsModule,
    debugConfigured: debugConfigured,
    doControl: doControl,
    fetchLib: fetchLib,
    fromHomebrewChannel: fromHomebrewChannel,
    fromTV: fromTV,
    gameModule: gameModule,
    getSettingsPayload: getSettingsPayload,
    getSonosLast: function () { return sonosLast; },
    haBarModule: haBarModule,
    haCameraModule: haCameraModule,
    haEntityModule: haEntityModule,
    haVoiceModule: haVoiceModule,
    handleSonos: handleSonos,
    handleBose: handleBose, handleSoundSystem: handleSoundSystem,
    handleSoundbar: handleSoundbar,
    handleUpload: handleUpload,
    historyModule: historyModule,
    homeLauncherModule: homeLauncherModule,
    homeModule: homeModule,
    homePictureModule: homePictureModule,
    homeScreenModule: homeScreenModule,
    homebarModule: homebarModule,
    hostAllowed: hostAllowed,
    hostPort: hostPort,
    huesyncStatusFn: huesyncStatusFn,
    idlePowerOffModule: idlePowerOffModule,
    chimeModule: chimeModule,
    inputBannerModule: inputBannerModule,
    inputAppsModule: inputAppsModule,
    inputBarModule: inputBarModule,
    installBusyRefusal: installBusyRefusal,
    installError: installError,
    installReply: installReply,
    installerModule: installerModule,
    iptvModule: iptvModule,
    isSetupEmulated: isSetupEmulated,
    keyboardUpFn: keyboardUpFn,
    lanOrigin: lanOrigin,
    lgHomeLayoutAvailable: lgHomeLayoutAvailable,
    lgHomeOptions: lgHomeOptions,
    lgSettingsModule: lgSettingsModule,
    savedPicturesModule: savedPicturesModule,
    localAddress4: localAddress4,
    localConnectivityModule: localConnectivityModule,
    logsModule: logsModule,
    luna: luna,
    lunaFn: lunaFn,
    lutSlots: lutSlots,
    mqttTryFn: mqttTryFn,
    networkOpen: networkOpen,
    newsModule: newsModule,
    noSignalStatus: noSignalStatus,
    nosignal: nosignal,
    ntpModule: ntpModule,
    oledModule: oledModule,
    perfHistoryModule: perfHistoryModule,
    piccapStatusFn: piccapStatusFn,
    postGuard: postGuard,
    powerModule: powerModule,
    preloadModule: preloadModule,
    preloadWithIcons: preloadWithIcons,
    privacyModule: privacyModule,
    prometheusEnabled: prometheusEnabled,
    prometheusModule: prometheusModule,
    pushedAppsModule: pushedAppsModule,
    quickAccessModule: quickAccessModule,
    readJsonBody: readJsonBody,
    readSonos: readSonos,
    recommendedModule: recommendedModule,
    refuseUpload: refuseUpload,
    remoteDetectModule: remoteDetectModule,
    remoteKeysModule: remoteKeysModule,
    repoModule: repoModule,
    restartSoon: restartSoon,
    scopesModule: scopesModule,
    screenColourModule: screenColourModule,
    screenGlowAllowed: screenGlowAllowed,
    screensaversModule: screensaversModule,
    screenshotsModule: screenshotsModule,
    screentimeModule: screentimeModule,
    send: send,
    sendIconFile: sendIconFile,
    servicesModule: servicesModule,
    setNetworkAccess: setNetworkAccess,
    settingsBarModule: settingsBarModule,
    setupState: setupState,
    sideloadRefused: sideloadRefused,
    sideloadVia: sideloadVia,
    sideloadModule: sideloadModule,
    holdsToken: holdsToken,
    signalModule: signalModule,
    simulatedSetupState: simulatedSetupState,
    sonos: sonos,
    soundbar: soundbar,
    soundbarEvents: soundbarEvents,
    sshKeysModule: sshKeysModule,
    startHandoff: startHandoff,
    stopHandoff: stopHandoff,
    storageScanModule: storageScanModule,
    sysinfoModule: sysinfoModule,
    syslogModule: syslogModule,
    telemetryModule: telemetryModule,
    usbPowerModule: usbPowerModule,
    inputTypeModule: inputTypeModule,
    tileHidingAvailable: tileHidingAvailable,
    tileHidingOffMsg: tileHidingOffMsg,
    tvApp: tvApp,
    tvLang: tvLang,
    unlinkQuiet: unlinkQuiet,
    updateSummary: updateSummary,
    validateHaSettings: validateHaSettings,
    madeOnTv: madeOnTv,
    changesHaConnection: changesHaConnection,
    refuseHaOnTv: refuseHaOnTv,
    validateSettings: validateSettings,
    versionStr: versionStr,
    volumeOverlayModule: volumeOverlayModule,
    withoutNetworkIdentity: withoutNetworkIdentity,
    writeSettings: writeSettings
  };
  routesHome.init(subCtx);
  routesMedia.init(subCtx);
  routesHa.init(subCtx);
  routesApps.init(subCtx);
  routesSystem.init(subCtx);

  return {
    handleRequest: handleRequest,
    send: send,
    readJsonBody: readJsonBody,
    authed: authed,
    fromTV: fromTV,
    validateSettings: validateSettings,
    writeSettings: writeSettings,
    readConfigFile: readConfigFile,
    localAddress4: localAddress4,
    networkOpen: networkOpen,
    lanOrigin: lanOrigin,
    setupPending: setupPending,
    setupState: setupState,
    startHandoff: startHandoff,
    stopHandoff: stopHandoff,
    setNetworkAccess: setNetworkAccess,
    loadUI: loadUI
  };
}

module.exports = {
  homeWheel: homeWheel,
  init: init,
  handleRequest: handleRequest,
  send: send,
  readJsonBody: readJsonBody,
  authed: authed,
  fromTV: fromTV,
  validateSettings: validateSettings,
  writeSettings: writeSettings,
  readConfigFile: readConfigFile,
  setNetworkAccess: setNetworkAccess,
  localAddress4: localAddress4,
  networkOpen: networkOpen,
  lanOrigin: lanOrigin,
  setupPending: setupPending,
  setupState: setupState,
  resetSimulatedSetup: resetSimulatedSetup,
  isSetupEmulated: isSetupEmulated,
  startHandoff: startHandoff,
  stopHandoff: stopHandoff,
  handoffRequest: handoffRequest,
  _setHandoffCode: function (c) { HANDOFF.code = c; },
  _assetCacheStats: function () {
    return {
      entries: Object.keys(ASSET_CACHE).length,
      gzEntries: assetGzOrder.length,
      gzBytes: assetGzBytes,
      uiBytes: (UI_HTML ? Buffer.byteLength(UI_HTML) : 0) + (UI_HTML_GZ ? UI_HTML_GZ.length : 0)
    };
  },
  loadUI: loadUI,
  inlineUI: inlineUI,
  updateSummary: updateSummary,
  missingAssetsPage: missingAssetsPage,
  parseUrl: parseUrl,
  MIME: MIME
};
