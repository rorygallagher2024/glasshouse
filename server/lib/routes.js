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
var lutSlots = require('./lutslots');
var localAddress4 = require('./util').localAddress4;
var localAddress6 = require('./util').localAddress6;
var listenDualStack = require('./util').listenDualStack;
var allocBuffer = require('./util').allocBuffer;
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
/** @type {typeof import('./soundbar')} */
var soundbar = require('./soundbar');
var soundbarChanging = false;
/** @type {typeof import('./sonos')} */
var sonos = require('./sonos');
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
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml'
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
/** @type {typeof import('./controls')} */
var controlsModule = null;
/** @type {typeof import('./pointer')} */
var pointerModule = null;
/** @type {typeof import('./telemetry')} */
var telemetryModule = null;
/** @type {typeof import('./oled')} */
var oledModule = null;
/** @type {typeof import('./privacy')} */
var privacyModule = null;
/** @type {typeof import('./local-connectivity') | null} */
var localConnectivityModule = null;
/** @type {typeof import('./lgsettings')} */
var lgSettingsModule = null;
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
/** @type {typeof import('./ask')} */
var askModule = null;
/** @type {typeof import('./hacamera')} */
var haCameraModule = null;
/** @type {typeof import('./dlna-renderer') | null} */
var dlnaRendererModule = null;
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
var UI_ETAG = null;
// Where the gzipped page is kept between starts (loadUI), or null for none.
var uiCacheDir = null;
var UI_MISSING = 'ui.html';   // the file named by the missing-assets page
var ASSET_CACHE = {};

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
 * own exposure defeats the point of setting them. The one exception is host,
 * from the TV itself during setup - see setNetworkAccess. Experimental feature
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
  if (!configFilePath || !fs.existsSync(configFilePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configFilePath, 'utf8'));
  } catch (e) {
    console.error('config: could not read ' + configFilePath + ': ' + e.message);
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

function handleSonos(req, res) {
  function reply(status, reason, device) {
    var paired = config.sonos || {};
    send(res, status, JSON.stringify({ ok: !reason, reason: reason || null,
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
      sonosChanging = true;
      writeSettings({ sonos: next }, function (err) {
        sonosChanging = false;
        if (err) return reply(500, 'save');
        config.sonos = next;
        status(next || {});
      });
    }
    if (body.action === 'forget') return save(null);
    if (body.action === 'connect') {
      sonosChanging = true;
      return sonos.identify(body.host, function (err, info) {
        if (!err) return save({ host: info.host, id: info.id });
        sonosChanging = false;
        reply(err === 'address' ? 400 : 502, err);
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
    out.mqtt.entities[cat] = typeof me[cat] === 'boolean' ? me[cat] : true;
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
  return { errors: errors, value: out };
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

var simulatedSetupState = {};

function resetSimulatedSetup() {
  simulatedSetupState = { network: null, alwaysReady: null, homeAssistant: null };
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
function preloadWithIcons(cb) {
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
  });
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
  try { return { gz: fs.readFileSync(path.join(uiCacheDir, UI_CACHE_GZ)), etag: meta.etag }; } catch (e) { return null; }
}

function writeUiCache(gz, etag, parts) {
  if (!uiCacheDir) return;
  var sources = uiSources(parts);
  if (!sources) return;
  var gzFile = path.join(uiCacheDir, UI_CACHE_GZ), metaFile = path.join(uiCacheDir, UI_CACHE_META);
  try {
    // The page first, then what it was made from: a start between the two finds no match.
    try { fs.unlinkSync(metaFile); } catch (e) {}
    fs.writeFileSync(gzFile + '.tmp', gz);
    fs.renameSync(gzFile + '.tmp', gzFile);
    fs.writeFileSync(metaFile + '.tmp', JSON.stringify({ sources: sources, etag: etag, parts: parts }));
    fs.renameSync(metaFile + '.tmp', metaFile);
  } catch (e) {
    console.error('assets: could not keep the gzipped page: ' + e.message);
  }
}

function readJsonSafe(f) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; }
}

// Called only where something will serve it: not with the web dashboard off,
// nor for a one-shot run such as --update.
function loadUI() {
  var f = assetPath('ui.html');
  if (!f) {
    console.error('assets: ui.html not found in ' + assetDirsList.join(', ') +
                  ' - the dashboard will report it is missing');
    return;
  }
  var kept = readUiCache();
  if (kept) {
    UI_HTML = null;
    UI_HTML_GZ = kept.gz;
    UI_ETAG = kept.etag;
    console.log('assets: serving ui.html from ' + f + ' (' + Math.round(UI_HTML_GZ.length / 1024) + ' KB compressed, kept from an earlier start)');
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
      UI_HTML_GZ = zlib.gzipSync(UI_HTML);
      // Sent gzipped from here on, and unzipped for the rare client that will not take it.
      UI_HTML = null;
      writeUiCache(UI_HTML_GZ, UI_ETAG, parts);
      console.log('assets: serving ui.html from ' + f + ' (' + Math.round(UI_HTML_GZ.length / 1024) + ' KB compressed)');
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
  // LG's own switch for store apps updating by themselves; null where the TV has none.
  s.appAutoUpdate = controlsModule && controlsModule.appAutoUpdate ? controlsModule.appAutoUpdate() : null;
  s.devtools = devtools.status();
  s.allowNetworkDebugger = !!(config && config.allowNetworkDebugger);
  s.allowTileHiding = !!(appsModule && appsModule.tileHidingAllowed && appsModule.tileHidingAllowed());
  s.allowExperimentalScreensavers = !!(screensaversModule && screensaversModule.allowedAnyway && screensaversModule.allowedAnyway());
  s.palmbus = palmbusInfoFn ? palmbusInfoFn() : null;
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

function send(res, code, body, type) {
  if (!type || type.indexOf('application/json') === 0) {
    body = say.translateBody(body, res && res.glasshouseLang);
  }
  /*
   * No Access-Control-Allow-Origin. The telemetry includes what is currently
   * playing, the model, panel hours and usage, and a wildcard here let any
   * site the user happened to visit read all of it from their browser. The
   * dashboard is same-origin, so it needs no CORS grant.
   */
  res.writeHead(code, {
    'Content-Type': type || 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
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
  if (!config.token || !config.readToken) return false;
  var bearer = /^Bearer\s+(\S+)$/i.exec((req && req.headers && req.headers.authorization) || '');
  if (bearer && readTokenMatches(bearer[1])) return true;
  return !!(q && readTokenMatches(q.k));
}

function authed(q, req) {
  if (!config.token) return true;
  // RFC 7235 makes the scheme case-insensitive. Any other Authorization
  // header is ignored, so it neither allows nor refuses a valid ?k=.
  var bearer = /^Bearer\s+(\S+)$/i.exec((req && req.headers && req.headers.authorization) || '');
  if (bearer && tokenMatches(bearer[1])) return true;
  if (q && tokenMatches(q.k)) return true;
  if (tokenMatches(cookieToken(req))) return true;
  // The on-TV dashboard app fetches from localhost and has no way to carry a
  // token (there is no login prompt on a TV remote).  A process on the TV
  // already has root, so the token adds nothing for local requests.
  return !!(req && fromTV(req));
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
// there, which has root already. Nothing on the network can present as this.
function fromTV(req) {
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
function postGuard(req, res, wantType, exact) {
  var ctype = String(req.headers['content-type'] || '').toLowerCase();
  if (exact ? ctype !== wantType : ctype.indexOf(wantType) !== 0) {
    send(res, 415, JSON.stringify({ ok: false, error: 'Content-Type must be ' + wantType }));
    return false;
  }
  var origin = req.headers.origin;
  if (origin) {
    var hostHdr = String(req.headers.host || '');
    var oHost = String(origin).replace(/^https?:\/\//, '');
    // An app's own page on the TV, such as an add-on's, is on file://: webOS 4
    // sends "file://<app id>" (a B8), webOS 9 no Origin at all (a C2). A
    // browser elsewhere preflights a JSON POST from a file:// page, which is
    // never approved, and only a request from the TV itself gets past here.
    var tvApp = (origin === 'null' || /^file:\/\//.test(origin)) && fromTV(req);
    if (oHost !== hostHdr && !tvApp) {
      send(res, 403, JSON.stringify({ ok: false, error: 'cross-origin request refused' }));
      return false;
    }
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
 * the owner opted in: apps.sideload in config.json (file-only), a token (the
 * owner has taken on access control), or a request from the TV itself. The
 * answer says which, so the page can explain how to turn it on.
 */
function sideloadVia(req) {
  if (config.apps && config.apps.sideload === true) return 'config';
  if (config.token) return 'token';
  if (fromTV(req)) return 'tv';
  return null;
}

function sideloadRefused(res) {
  installError(res, msg('srv.install.sideloadOff',
    'installing from a URL or a file is off; set "apps": {"sideload": true} in config.json, set a token, or use the TV\'s web browser'), 403);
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

function handleInstallRoute(req, res, u, pathname) {
  if (!config.allowControl) return installError(res, msg('srv.controlsOff', 'controls disabled in config'), 403);

  if (pathname === '/api/apps/catalog' && req.method === 'GET') {
    return repoModule.getCatalog(!!(u.query && u.query.force), function (r) {
      send(res, 200, JSON.stringify(r));
    });
  }
  if (pathname === '/api/apps/install/status' && req.method === 'GET') {
    var st = installerModule.status();
    st.ok = true;
    st.writable = !!config.allowControl;
    var via = sideloadVia(req);
    st.sideload = via !== null;
    st.sideloadVia = via;
    return send(res, 200, JSON.stringify(st));
  }
  if (req.method !== 'POST') return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));

  if (pathname === '/api/apps/install/fetch') {
    return readJsonBody(req, res, function (body) {
      if (typeof body.id !== 'string' || !body.id) return installError(res, msg('srv.install.idRequired', 'an app id is required'));
      var from = typeof body.repo === 'string' && body.repo ? body.repo : null;
      repoModule.findPackage(body.id, from, function (err, pkg) {
        if (err) return installError(res, err.message);
        installerModule.start({ source: 'catalog', pkg: pkg, auto: body.auto === true }, installReply(res));
      });
    });
  }
  if (pathname === '/api/apps/install/url') {
    if (!sideloadVia(req)) return sideloadRefused(res);
    return readJsonBody(req, res, function (body) {
      var err = fetchLib.validateUrl(body.url);
      if (err) return installError(res, err);
      var sha = body.sha256;
      if (sha !== undefined && sha !== null && sha !== '' && !/^[0-9a-f]{64}$/i.test(String(sha))) {
        return installError(res, msg('srv.install.badHash', 'the sha256 hash must be 64 hexadecimal digits'));
      }
      installerModule.start({ source: 'url', url: body.url, sha256: sha || null }, installReply(res));
    });
  }
  if (pathname === '/api/apps/install/upload') {
    if (!sideloadVia(req)) return sideloadRefused(res);
    return handleUpload(req, res);
  }
  if (pathname === '/api/apps/install/confirm') {
    return readJsonBody(req, res, function (body) {
      installerModule.confirm({
        jobId: body.jobId, elevate: body.elevate === true, confirmRoot: body.confirmRoot,
        replaceStore: body.replaceStore === true
      }, installReply(res));
    });
  }
  if (pathname === '/api/apps/install/cancel') {
    return readJsonBody(req, res, function (body) {
      installerModule.cancel(body.jobId, function (err) {
        if (err) return installError(res, String(err));
        send(res, 200, JSON.stringify({ ok: true }));
      });
    });
  }
  if (pathname === '/api/apps/install/repos') {
    // A catalog is trusted to offer packages, as a URL install is, so adding
    // or removing one needs what a URL install needs.
    if (!sideloadVia(req)) return sideloadRefused(res);
    return readJsonBody(req, res, function (body) {
      var list = repoModule.repoUrls().slice(1);
      function save(next) {
        config.apps = config.apps || {};
        config.apps.repos = next;
        writeSettings({ apps: { repos: next } }, function (err) {
          if (err) return installError(res, err.message);
          repoModule.forget();
          send(res, 200, JSON.stringify({ ok: true, repos: next }));
        });
      }
      if (body.action === 'remove') {
        var at = list.indexOf(body.url);
        if (at < 0) return installError(res, msg('srv.repo.notAdded', 'that catalog is not one added here'));
        list.splice(at, 1);
        console.log('apps: catalog removed: ' + body.url);
        return save(list);
      }
      if (body.action !== 'add') return installError(res, msg('srv.repo.badAction', 'action must be add or remove'));
      if (list.length >= MAX_REPOS) {
        return installError(res, msg('srv.repo.tooMany', 'at most {n} catalogs can be added', { n: MAX_REPOS }));
      }
      repoModule.checkCatalog(body.url, function (err, found) {
        if (err) return installError(res, err.message);
        if (found === repoModule.DEFAULT_REPO || list.indexOf(found) >= 0) {
          return installError(res, msg('srv.repo.already', 'that catalog is already listed'));
        }
        list.push(found);
        console.warn('security: catalog added from dashboard: ' + found);
        save(list);
      });
    });
  }
  if (pathname === '/api/apps/install/sideload') {
    return readJsonBody(req, res, function (body) {
      var enable = body.enabled === true;
      config.apps = config.apps || {};
      config.apps.sideload = enable;
      writeSettings({ apps: { sideload: enable } }, function (err) {
        if (err) return installError(res, err.message);
        if (enable) {
          console.warn('security: apps.sideload enabled from dashboard; arbitrary IPK installations allowed');
        } else {
          console.log('apps: apps.sideload disabled');
        }
        send(res, 200, JSON.stringify({ ok: true, sideload: enable, sideloadVia: sideloadVia(req) }));
      });
    });
  }
  return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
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
      enabled: haCfg.enabled !== false,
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
      entities: {
        controls: !mc.entities || mc.entities.controls !== false,
        oled: !mc.entities || mc.entities.oled !== false,
        video: !mc.entities || mc.entities.video !== false,
        system: !mc.entities || mc.entities.system !== false,
        diagnostics: !mc.entities || mc.entities.diagnostics !== false,
        disabled: (mc.entities && Array.isArray(mc.entities.disabled)) ? mc.entities.disabled : []
      },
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
// Only the TV's Home page needs a wheel stream when webOS hides its cursor.
var wheelStream = null;
function homeWheel(step) {
  if (barPressModule && barPressModule.anyShown()) return;
  if (wheelStream && !wheelStream.finished && homeModule.wheelActive()) {
    wheelStream.write('data: ' + step + '\n\n');
  }
}

function handleHomeRoute(req, res, u, pathname) {
  function reply(r) { send(res, r && r.ok === false ? 400 : 200, JSON.stringify(r)); }
  if (req.method === 'GET') {
    if (pathname === '/api/home/wheel') {
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false }));
      if (wheelStream) wheelStream.end();
      wheelStream = res;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      if (req.socket) req.socket.setTimeout(0);
      res.on('close', function () { if (wheelStream === res) wheelStream = null; });
      return res.write('retry: 1500\n\n');
    }
    // ?with=catalogue,channels adds what the TV app's Home section lists, and
    // lghome LG's Home's own options, in one answer.
    if (pathname === '/api/home') {
      var wants = String((u.query && u.query['with']) || '').split(',');
      return homeModule.status(function (st) {
        st.writable = !!config.allowControl || fromTV(req);
        st.tvUpdatesBlocked = !!(privacyModule && privacyModule.tvUpdatesBlocked && privacyModule.tvUpdatesBlocked());
        st.launchers = homeLauncherModule ? homeLauncherModule.status() : null;
        if (st.launchers && st.launchers.launchers && catalogModule && catalogModule.entryInfo) {
          for (var li = 0; li < st.launchers.launchers.length; li++) {
            var ln = st.launchers.launchers[li];
            if (ln && ln.id && ln.id.indexOf('community-') === 0) {
              var info = catalogModule.entryInfo('launcher', ln.id.slice('community-'.length));
              if (!ln.preview && info.previewUrl) ln.preview = info.previewUrl;
              if (!ln.description && info.description) ln.description = info.description;
            }
          }
        }
        st.bar = homebarModule ? homebarModule.status() : null;
        st.launcherUpload = sideloadVia(req) !== null;
        // What the Home pane draws its colour previews' clock as.
        st.clockHour12 = clockHour12();
        // The Home tab also holds LG's Home's layout and hidden system apps, so
        // it is there wherever either is, Glasshouse Home or not (a B8).
        st.lgHomeAvailable = lgHomeLayoutAvailable() || tileHidingAvailable();
        // Open Home at power-on is on the Home tab too, wherever LG has it.
        if (st.lgHomeAvailable || st.homeAutoLaunch !== undefined) st.available = true;
        // Search's Jellyfin servers: their addresses and names, never their keys,
        // and whether the TV has the app their titles open in.
        homeModule.search.jellyfinSettings(function (jf) {
          st.searchJellyfin = jf;
          withLgHome(afterLgHome);
        });
        function afterLgHome() {
          if (wants.indexOf('catalogue') === -1) return reply(st);
          homeModule.catalogue(function (c) {
            st.catalogue = c;
            if (wants.indexOf('channels') === -1) return reply(st);
            homeModule.channelList(function (list) {
              st.channels = list;
              reply(st);
            });
          });
        }
        function withLgHome(next) {
          if (wants.indexOf('lghome') === -1 || !st.lgHomeAvailable) return next();
          lgHomeOptions(st.enabled, function (lg) {
            st.lgHome = lg;
            next();
          });
        }
      });
    }
    if (pathname === '/api/home/catalogue') {
      return homeModule.catalogueReply(function (c) {
        if (c && typeof c === 'object') c.clockHour12 = clockHour12();
        reply(c);
      }, { iptvOnly: !!(u.query && u.query.mode === 'iptv') });
    }
    if (pathname === '/api/home/channels') {
      return homeModule.channelList(function (list) { reply({ ok: true, channels: list, tuner: !!list }); });
    }
    // A custom launcher's own saved values (Glasshouse.storage).
    if (pathname === '/api/home/store' && homeLauncherModule) return homeLauncherModule.store(reply);
    if (pathname === '/api/home/guide') return homeModule.guide(function (g) { reply({ ok: true, guide: g }); });
    if (pathname === '/api/home/now') {
      // homeInFront: Glasshouse Bar, opened by a remote key, does nothing over Glasshouse Home (#1499).
      return homeModule.now(function (r) {
        if (r && typeof r === 'object' && typeof homeModule.viewInFront === 'function') r.homeInFront = homeModule.viewInFront();
        reply(r);
      });
    }
    // Glasshouse Bar's page, as it opens: whether LG's Home is drawn under it, to be covered.
    if (pathname === '/api/home/bar-open') return reply({ ok: true, lgHomeUnder: homeModule.barOpened(), clockHour12: clockHour12(), showClock: typeof homeModule.layout === 'function' ? homeModule.layout().homeBarClock !== false : true });
    if (pathname === '/api/home/wake-focus') {
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false }));
      if (homeModule && homeModule.wakeFocusReported) homeModule.wakeFocusReported();
      return send(res, 200, JSON.stringify({ ok: true }));
    }
    if (pathname === '/api/home/weather') return homeModule.weather(reply);
    if (pathname === '/api/home/info') return homeModule.info(reply);
    if (pathname === '/api/home/weather/places') {
      return homeModule.weatherPlaces(String(u.query && u.query.q || ''), String(u.query && u.query.lang || ''), reply);
    }
    if (pathname === '/api/home/picture') {
      return homePictureModule.picture(String(u.query && u.query.kind || ''), Number(u.query && u.query.port), reply,
        String(u.query && u.query.app || ''));
    }
    if (pathname === '/api/home/signal') return homePictureModule.signal(Number(u.query && u.query.port), reply);
    if (pathname === '/api/home/wallpaper') {
      var wallpaper = homeModule.wallpaperPath(String(u.query && u.query.slot || ''), String(u.query && u.query.id || ''));
      if (!wallpaper) return send(res, 404, JSON.stringify({ ok: false, error: 'no wallpaper uploaded' }));
      return sendIconFile(req, res, wallpaper, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      }, 'image/jpeg');
    }
    if (pathname === '/api/home/recents') return homeModule.recentApps.list(reply);
    if (pathname === '/api/home/recents/image') {
      var snapshot = homeModule.recentApps.imagePath(u.query && u.query.id);
      if (!snapshot) return send(res, 404, JSON.stringify({ ok: false, error: 'no picture' }));
      return sendIconFile(req, res, snapshot, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      }, /\.png$/i.test(snapshot) ? 'image/png' : 'image/jpeg', 'private, no-cache');
    }
    if (pathname === '/api/home/card-icon') {
      var cardPath = homeModule.cardIconPath(u.query && u.query.name);
      if (!cardPath) return send(res, 404, JSON.stringify({ ok: false, error: 'icon not found' }));
      return sendIconFile(req, res, cardPath, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      }, 'image/png');
    }
    if (pathname === '/api/home/nav-sound') {
      var navSound = homeModule.navSoundFile(u.query && u.query.name);
      if (!navSound) return send(res, 404, JSON.stringify({ ok: false, error: 'no sound' }));
      return sendIconFile(req, res, navSound.path, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      }, navSound.type, 'no-cache');
    }
    if (pathname === '/api/home/card-icons') {
      return reply({ ok: true, names: homeModule.cardIconNames() });
    }
    if (pathname === '/api/home/icon') {
      return homeModule.iconPath(u.query && u.query.id, function (iconPath) {
        if (!iconPath) return send(res, 404, JSON.stringify({ ok: false, error: 'icon not found' }));
        sendIconFile(req, res, iconPath, function (status, error) {
          send(res, status, JSON.stringify({ ok: false, error: error }));
        });
      });
    }
  }
  if (req.method === 'POST') {
    if (!config.allowControl && !fromTV(req)) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (pathname === '/api/home/launcher/wallpaper' && homeLauncherModule) {
      if (!postGuard(req, res, 'image/jpeg', true)) return;
      return homeLauncherModule.setWallpaper(String(u.query && u.query.revision || ''), req, function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        reply(r);
      });
    }
    if (pathname === '/api/home/wallpapers/upload') {
      if (!postGuard(req, res, 'image/jpeg', true)) return;
      return homeModule.uploadWallpaper(String(u.query && u.query.slot || ''), req, function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        reply(r);
      });
    }
    if (pathname === '/api/home/card-icons/upload') {
      if (!postGuard(req, res, 'image/png', true)) return;
      return homeModule.uploadCardIcon(String(u.query && u.query.name || ''), req, function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        reply(r);
      });
    }
    if (pathname === '/api/home/card-icons/remove') {
      return readJsonBody(req, res, function (body) {
        homeModule.removeCardIcon(String(body && body.name || ''), function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); });
      }, 1024);
    }
    if (pathname === '/api/home/nav-sound/upload') {
      if (!postGuard(req, res, 'application/octet-stream', true)) return;
      return homeModule.uploadNavSound(req, function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        reply(r);
      });
    }
    if (pathname === '/api/home/nav-sound/remove') {
      return readJsonBody(req, res, function () { homeModule.removeNavSound(reply); }, 1024);
    }
    if (pathname === '/api/home/launcher/upload' && homeLauncherModule) {
      // It runs as the TV's Home app, so it is held to what a sideloaded package is.
      if (!sideloadVia(req)) return sideloadRefused(res);
      if (!postGuard(req, res, 'application/octet-stream', true)) return;
      return homeLauncherModule.upload(req, String(u.query && u.query.name || ''), function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        reply(r);
      });
    }
    if (pathname === '/api/home/beat') {
      if (!postGuard(req, res, 'application/json', false)) return;
      return readJsonBody(req, res, function (body) {
        // The hour cycle the view's clock draws, which follows the TV's setting.
        var beatBody = homeModule.beat(body);
        beatBody.clockHour12 = clockHour12();
        // Which page belongs in Home's place: the page in it reloads when this changes.
        beatBody.launcher = homeLauncherModule ? homeLauncherModule.revision() : '';
        // Changes when the dashboard saves the launcher's settings, for Glasshouse.storage.onChange.
        if (homeLauncherModule) beatBody.launcherSettings = homeLauncherModule.settingsRevision();
        reply(beatBody);
      });
    }
    // A launcher's values, up to its store's cap in one go rather than the usual 8 KB.
    if (pathname === '/api/home/store' && homeLauncherModule) {
      return readJsonBody(req, res, function (body) { homeLauncherModule.setStore(body, reply); }, homeLauncherModule.MAX_STORE + 1024);
    }
    if (pathname === '/api/home/wallpapers') {
      return readJsonBody(req, res, function (body) { homeModule.setWallpapers(body, reply); }, 128 * 1024);
    }
    return readJsonBody(req, res, function (body) {
      if (pathname === '/api/home/layout') return homeModule.setLayout(body, reply);
      if (pathname === '/api/home/hidden') return homeModule.setHidden(body, reply);
      if (pathname === '/api/home/start-layout') return homeModule.setHideLgHomeAtStart(body, reply);
      if (pathname === '/api/home/keep-lg-auto-launch') return homeModule.setKeepLgAutoLaunch(body, reply);
      if (pathname === '/api/home/start-on-home') return homeModule.setStartOnHome(body, reply);
      // Glasshouse Bar leaves LG's Home its place, so it is switched off. On
      // takeover TVs, enable Glasshouse Home first so the Home key is not
      // briefly handed back to LG's Home before takeover mounts it.
      if (pathname === '/api/home/enable') {
        if (!homebarModule || !homebarModule.enabled()) return homeModule.enable(reply);
        if (typeof homeModule.isStandalone === 'function' && !homeModule.isStandalone()) {
          return homeModule.enable(function (r) {
            if (!r.ok) return reply(r);
            homebarModule.disable(function (br) {
              if (!br.ok) return homeModule.disable(function () { reply(br); });
              reply(r);
            });
          });
        }
        return homebarModule.disable(function (r) { if (!r.ok) return reply(r); homeModule.enable(reply); });
      }
      if (pathname === '/api/home/bar' && homebarModule) {
        return body && body.on ? homebarModule.enable(reply) : homebarModule.disable(reply);
      }
      if (pathname === '/api/home/disable') return homeModule.disable(reply);
      if (pathname === '/api/home/open') return homeModule.open(body, reply);
      if (pathname === '/api/home/idle-saver') return homeModule.startIdleSaver(reply);
      if (pathname === '/api/home/launcher' && homeLauncherModule) {
        if (body.accent !== undefined) return homeLauncherModule.setAccent(body.revision, body.accent, reply);
        if (body.settings !== undefined) return homeLauncherModule.setSettings(body.revision, body.settings, reply);
        if (typeof body.restoreWallpaper === 'string') return homeLauncherModule.setWallpaper(body.restoreWallpaper, null, reply);
        if (typeof body.address === 'string') return homeLauncherModule.setAddress(body.address, reply);
        if (typeof body.remove === 'string') return homeLauncherModule.remove(body.remove, reply);
        if (typeof body.choose === 'string' || body.choose === false) return homeLauncherModule.choose(body.choose, reply);
        return reply({ ok: false, error: 'address, remove or choose expected' });
      }
      if (pathname === '/api/home/search') return homeModule.search.find(body && body.query, reply);
      if (pathname === '/api/home/search/open') return homeModule.search.open(body, reply);
      if (pathname === '/api/home/search/jellyfin') return homeModule.search.jellyfin.save(body, reply);
      if (pathname === '/api/home/recents') {
        var recentApps = homeModule.recentApps, recentId = body && typeof body.id === 'string' ? body.id : '';
        if (body && body.action === 'open') return recentApps.open(recentId, reply);
        if (body && body.action === 'close') return recentApps.close(recentId, reply);
        if (body && body.action === 'closeAll') return recentApps.closeAll(reply);
        return reply({ ok: false, error: 'action must be open, close or closeAll' });
      }
      send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    });
  }
  send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
}

/*
 * A file a worker checked, piped unread: a logo (its type from its first
 * bytes) or a guide shard. Never cached by a shared cache: a logo names the
 * owner's provider.
 */
function pipeIptvFile(req, res, file, type) {
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    function go(contentType) {
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': st.size, 'Cache-Control': 'private, max-age=3600' });
      if (req.method === 'HEAD') return res.end();
      var stream = fs.createReadStream(file);
      stream.on('error', function () { res.end(); });
      stream.pipe(res);
    }
    if (type) return go(type);
    fs.open(file, 'r', function (e, fd) {
      if (e) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
      var head = allocBuffer(12);
      fs.read(fd, head, 0, 12, 0, function () {
        fs.close(fd, function () {});
        var t = head[0] === 0x89 && head[1] === 0x50 ? 'image/png' : head[0] === 0xff && head[1] === 0xd8 ? 'image/jpeg'
          : head.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null;
        if (!t) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
        go(t);
      });
    });
  });
}

/*
 * A file with byte ranges, as a player seeking in a recording asks for it.
 * One range, as players send; anything else is the whole file.
 */
function pipeRange(req, res, file, type) {
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    var m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    var from = 0, to = st.size - 1, partial = false;
    if (m && (m[1] || m[2]) && st.size > 0) {
      if (m[1]) { from = parseInt(m[1], 10); if (m[2]) to = Math.min(to, parseInt(m[2], 10)); }
      else from = Math.max(0, st.size - parseInt(m[2], 10));
      if (!(from <= to)) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + st.size });
        return res.end();
      }
      partial = true;
    }
    var head = { 'Content-Type': type, 'Content-Length': st.size ? to - from + 1 : 0, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    if (partial) head['Content-Range'] = 'bytes ' + from + '-' + to + '/' + st.size;
    res.writeHead(partial ? 206 : 200, head);
    if (req.method === 'HEAD' || !st.size) return res.end();
    var stream = fs.createReadStream(file, { start: from, end: to });
    stream.on('error', function () { res.end(); });
    res.on('close', function () { try { stream.destroy(); } catch (e) {} });
    stream.pipe(res);
  });
}

/*
 * IPTV (lib/iptv). Nothing here carries a playlist's URL, user name
 * or password back, except the play URL, which only the TV itself is given:
 * Home plays it in its own <video>.
 */
function handleIptvRoute(req, res, u, pathname) {
  function reply(r) { send(res, r && r.ok === false ? 400 : 200, JSON.stringify(r)); }
  var qs = u.query || {};
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (pathname === '/api/iptv/playlists') {
      var st = iptvModule.status();
      // Whether this page may change anything: the POSTs below say the same.
      st.writable = !!(config.allowControl || fromTV(req));
      st.canOpen = !!(homeModule && homeModule.canOpenInternetTv && homeModule.canOpenInternetTv());
      st.tvOn = !homeModule || !homeModule.tvAwake || homeModule.tvAwake();
      st.nowPlaying = iptvModule.nowPlaying ? iptvModule.nowPlaying() : null;
      return reply(st);
    }
    if (pathname === '/api/iptv/app') {
      if (!homeModule || !homeModule.iptvAppStatus) return reply({ ok: true, supported: false, installed: false });
      return homeModule.iptvAppStatus(reply);
    }
    if (pathname === '/api/iptv/groups') return iptvModule.groups(String(qs.pl || ''), reply);
    if (pathname === '/api/iptv/browse') {
      return iptvModule.browse(String(qs.pl || ''), qs.group === undefined ? null : String(qs.group), +qs.page || 0, reply, +qs.size || 0, String(qs.quality || ''), String(qs.region || ''));
    }
    if (pathname === '/api/iptv/lineup') return reply(iptvModule.lineup());
    if (pathname === '/api/iptv/health') return reply({ ok: true, health: iptvModule.healthStatus() });
    // Home's search: channels and programmes from the guide, never a link.
    if (pathname === '/api/iptv/find') return iptvModule.find(String(qs.q || ''), reply);
    // Home's Sport row: the events the lineup's event channels are named after.
    if (pathname === '/api/iptv/events') return reply(iptvModule.events());
    if (pathname === '/api/iptv/reminders') return reply({ ok: true, reminders: iptvModule.reminders() });
    if (pathname === '/api/iptv/recordings') return reply(iptvModule.recordings());
    if (pathname === '/api/iptv/recording') {
      // A recording's file from the stick, for Home's player, which seeks in it by byte range.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      var recFile = iptvModule.recordingFile(String(qs.rid || ''), String(qs.part || '1'));
      if (!recFile) return send(res, 404, JSON.stringify({ ok: false, error: 'no recording' }));
      return pipeRange(req, res, recFile, 'video/mp2t');
    }
    if (pathname === '/api/iptv/search') return iptvModule.search(String(qs.pl || ''), String(qs.q || ''), String(qs.group || ''), reply, String(qs.quality || ''),
      { page: +qs.page || 0, size: +qs.size || 0, region: String(qs.region || '') });
    if (pathname === '/api/iptv/guide') {
      var nn = iptvModule.nowNext();
      return reply({ ok: true, guide: nn.guide, nextChange: nn.nextChange });
    }
    if (pathname === '/api/iptv/logo') {
      var logo = iptvModule.logoPath(String(qs.pl || ''), String(qs.id || ''));
      if (!logo) return send(res, 404, JSON.stringify({ ok: false, error: 'no logo' }));
      return pipeIptvFile(req, res, logo, null);
    }
    if (pathname === '/api/iptv/schedule') {
      var shard = iptvModule.schedulePath(String(qs.pl || ''), String(qs.key || ''), String(qs.day || ''));
      if (!shard) return send(res, 404, JSON.stringify({ ok: false, error: 'no schedule' }));
      return pipeIptvFile(req, res, shard, 'application/json');
    }
    if (pathname === '/api/iptv/stream') {
      // The play URL carries the login on Xtream: for the TV's own Home only.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      // full=1: the full-screen player, which may play a recording it can pause (lib/iptv-timeshift);
      // as=hls, ts or transcode: another kind of stream for the channel, for this play only;
      // audio=PID or lang=ISO 639: a tuner channel's sound track (lib/iptv-tsaudio).
      return iptvModule.playUrl(String(qs.pl || ''), String(qs.key || ''), qs.full === '1', function (stream) {
        if (!stream) return send(res, 404, JSON.stringify({ ok: false, error: 'no-stream' }));
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        if (stream.error) return res.end(JSON.stringify({ ok: false, error: stream.error }));
        res.end(JSON.stringify({ ok: true, url: stream.url, format: stream.format, hdhomerun: stream.hdhomerun, account: stream.account, maxConnections: stream.maxConnections,
          switchable: stream.switchable, timeshift: stream.timeshift === true, relay: stream.relay || null, tracks: stream.tracks || null,
          output: stream.output || null, outputs: stream.outputs || null, radio: stream.radio === true, bitrate: stream.bitrate || 0, codec: stream.codec || '' }));
      }, qs.as === 'hls' || qs.as === 'ts' || qs.as === 'transcode' ? qs.as : '', { audio: qs.audio, lang: qs.lang }, qs.retry === '1');
    }
    if (pathname === '/api/iptv/tracks') {
      // A tuner channel's sound tracks, as the relay read them: { audio: [{ pid, lang, codec, ad }], chosen }.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      var tracks = iptvModule.tracks(String(qs.pl || ''), String(qs.key || ''));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(tracks ? { ok: true, audio: tracks.audio, chosen: tracks.chosen, text: tracks.text || [] } : { ok: false, error: 'not-yet' }));
    }
    if (pathname === '/api/iptv/subs') {
      // A tuner channel's teletext subtitles after since, with the relay's clock (lib/iptv-teletext).
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      var subs = iptvModule.subtitles(String(qs.pl || ''), String(qs.key || ''), String(qs.page || ''), parseInt(qs.since, 10) || 0);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(subs ? { ok: true, cues: subs.cues, base: subs.base, latest: subs.latest, run: subs.run } : { ok: false, error: 'not-yet' }));
    }
    if (pathname === '/api/iptv/catchup') {
      // A programme from the channel's archive: its address carries the login, as the play link's does.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      return iptvModule.catchupUrl(String(qs.pl || ''), String(qs.key || ''), Number(qs.start), Number(qs.end), function (stream) {
        if (!stream) return send(res, 404, JSON.stringify({ ok: false, error: 'no-archive' }));
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, url: stream.url, format: stream.format, account: stream.account, maxConnections: stream.maxConnections }));
      });
    }
    if (pathname === '/api/iptv/relay') {
      // A channel's stream, with a tuner's login or for Home's own player: for the TV's own Home only, like the play link.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      return iptvModule.relay(String(qs.pl || ''), String(qs.key || ''), req, res, qs.as === 'hls' || qs.as === 'ts' || qs.as === 'transcode' ? qs.as : '',
        iptvModule.soundPick({ audio: qs.audio, lang: qs.lang }));
    }
    if (pathname === '/api/iptv/timeshift') {
      if (qs.pl === undefined) return iptvModule.timeshiftStatus(reply);
      var ts = iptvModule.timeshiftStats(String(qs.pl || ''), String(qs.key || ''));
      return reply(ts ? { ok: true, behind: ts.behind, capacity: ts.capacity, kept: ts.kept } : { ok: true, behind: null, capacity: null, kept: null });
    }
  }
  if (req.method === 'POST') {
    if (!config.allowControl && !fromTV(req)) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    // A lineup edit can name up to 2,000 channels with their names and groups.
    return readJsonBody(req, res, function (body) {
      if (pathname === '/api/iptv/playlists') return iptvModule.playlistsAction(body, reply);
      if (pathname === '/api/iptv/selection') return iptvModule.setSelection(body, reply);
      if (pathname === '/api/iptv/lineup') return iptvModule.setLineup(body, reply);
      if (pathname === '/api/iptv/reminder') return reply(iptvModule.setReminder(body));
      if (pathname === '/api/iptv/record') {
        if (body && body.action === 'remove') return reply(iptvModule.removeRecording(body));
        if (body && body.action === 'stop') return reply(iptvModule.stopRecording(body));
        if (body && body.action === 'series') return iptvModule.setSeries(body, reply);
        if (body && body.action === 'margins') return reply(iptvModule.setRecordMargins(body));
        return iptvModule.addRecording(body, reply);
      }
      // Clearing the PIN is the dashboards' alone: Home, on the TV, may only check it or set the first.
      if (pathname === '/api/iptv/pin') return reply(iptvModule.pinAction(body, !fromTV(req)));
      if (pathname === '/api/iptv/lease') return reply(iptvModule.lease(body && body.on === true, body && body.full === true, body && body.open === true, body && body.radio === true));
      if (pathname === '/api/iptv/event') return reply(iptvModule.streamEvent(body));
      if (pathname === '/api/iptv/output') return reply(iptvModule.setOutput(body));
      if (pathname === '/api/iptv/timeshift') return reply(iptvModule.setTimeshift(body));
      if (pathname === '/api/iptv/events') return reply(iptvModule.setEvents(body));
      if (pathname === '/api/iptv/check') return iptvModule.checkStream(String(body && body.pl || ''), String(body && body.key || ''), reply);
      if (pathname === '/api/iptv/health') return iptvModule.checkLineup(reply);
      if (pathname === '/api/iptv/open') {
        if (!iptvModule.hasPlaylists()) return reply({ ok: false, error: msg('srv.iptv.noPlaylists', 'no playlists added') });
        var launcherOn = !!(homeLauncherModule && homeLauncherModule.status().chosen);
        if (!homeModule || !homeModule.openInternetTv) {
          return reply({ ok: false, error: msg('srv.home.notInUse', 'Glasshouse Home is not in use') });
        }
        return homeModule.openInternetTv(reply, { standalone: launcherOn });
      }
      if (pathname === '/api/iptv/play') {
        var playPl = String((body && body.pl) || '');
        var playKey = String((body && body.key) || '');
        if ((!playPl || !playKey) && body && typeof body.id === 'string') {
          var cut = body.id.indexOf(':');
          if (cut > 0) { playPl = body.id.slice(0, cut); playKey = body.id.slice(cut + 1); }
        }
        var chId = playPl + ':' + playKey;
        var luPlay = iptvModule.lineup();
        var chPlay = (luPlay && luPlay.channels || []).filter(function (c) { return c.id === chId; })[0];
        if (!chPlay) return reply({ ok: false, error: msg('srv.iptv.unknownChannel', 'channel not in lineup') });
        if (chPlay.unplayable) return reply({ ok: false, error: msg('srv.iptv.unplayableChannel', 'This channel cannot be played on the TV') });
        var launcherOnPlay = !!(homeLauncherModule && homeLauncherModule.status().chosen);
        if (!homeModule || !homeModule.playChannel) {
          return reply({ ok: false, error: msg('srv.home.notInUse', 'Glasshouse Home is not in use') });
        }
        return homeModule.playChannel(playPl, playKey, reply, { standalone: launcherOnPlay });
      }
      if (pathname === '/api/iptv/app') {
        if (!homeModule || !homeModule.iptvAppAction) return reply({ ok: false, error: msg('srv.iptv.appUnsupported', 'not supported on this TV') });
        return homeModule.iptvAppAction(String(body && body.action || ''), reply);
      }
      send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    }, pathname === '/api/iptv/lineup' ? 524288 : 8192);
  }
  send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
}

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
    var coding = parts[0].replace(/^\s+|\s+$/g, '').toLowerCase();
    if (coding !== 'gzip' && coding !== '*') continue;
    var quality = 1;
    for (var j = 1; j < parts.length; j++) {
      var parameter = parts[j].replace(/^\s+|\s+$/g, '');
      if (!/^q\s*=/i.test(parameter)) continue;
      var value = parameter.slice(parameter.indexOf('=') + 1).replace(/^\s+|\s+$/g, '');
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

function handleRequest(req, res) {
  var u = parseUrl(req.url);
  var pathname = u.pathname;
  var readOnly = false;
  /** @type {any} */ (res).glasshouseLang = say.langOf(req);

  if (pathname.indexOf('/dlna/') === 0 && dlnaRendererModule) {
    if (dlnaRendererModule.handleHttp(pathname, req, res)) return;
  }

  if (pathname === '/' || pathname === '/index.html') {
    if (UI_HTML || UI_HTML_GZ) {
      var gzip = !!UI_HTML_GZ && acceptsGzip(req.headers && req.headers['accept-encoding']);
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
      var uiBody = gzip ? UI_HTML_GZ : (UI_HTML !== null ? UI_HTML : zlib.gunzipSync(UI_HTML_GZ));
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
    // The strings and their translations change with each release as the pages
    // do, so a day-old copy beside a new page would show text the page no
    // longer has, or miss text it now does.
    // So is the script a custom launcher is given: a launcher written for a
    // newer one calls what an older copy lacks, and the playlist order Home calls.
    // So are IPTV's files, which Home hands its own functions to as it loads them,
    // and the entity card Home and the Home Assistant bar build from their own:
    // held a day, an older card met a newer page and its sliders took half the card.
    var fresh = playlistAsset || ext === '.html' || ext === '.json' ||
      /(^|\/)(i18n|home-kit|video-order|home-iptv|home-iptv-ui|iptv-names|iptv-finder|dashboard-iptv|ha-card)\.js$|(^|\/)(home-iptv|iptv-finder|ha-card)\.css$/.test(file);
    var cacheHdr = fresh ? 'no-cache' : 'public, max-age=86400';
    var respondWithEntry = function (entry) {
      var etag = entry.etag || '"' + (displayVersionStr || '1') + '-' + entry.raw.length.toString(16) + '"';
      var assetHeaders = { 'ETag': etag, 'Cache-Control': cacheHdr };
      // Packaged TV overlay apps (file://) load bundled fonts over loopback.
      if (ext === '.ttf' && fromTV(req)) assetHeaders['Access-Control-Allow-Origin'] = '*';
      if (compressible) assetHeaders['Vary'] = 'Accept-Encoding';
      if (req.headers && req.headers['if-none-match'] === etag) {
        res.writeHead(304, assetHeaders);
        return res.end();
      }
      /*
       * Only for a browser elsewhere on the network. The TV's own pages come
       * over loopback, where fewer bytes save nothing, and gzipSync holds this
       * thread: 126 to 161 ms for a translation file and 78 ms for home.html on
       * a B8 (webOS 4.4.3, node 0.12.2), once each after a start. So it is done
       * when a request from the network first asks for it, not as a file is read.
       */
      var wantGz = compressible && !fromTV(req) && acceptsGzip(req.headers && req.headers['accept-encoding']);
      if (wantGz && entry.gz === undefined) entry.gz = gzipAsset(file, entry.raw);
      var useGz = wantGz && !!entry.gz;
      var outBuf = useGz ? entry.gz : entry.raw;
      assetHeaders['Content-Type'] = mime;
      assetHeaders['Content-Length'] = outBuf.length;
      if (useGz) assetHeaders['Content-Encoding'] = 'gzip';
      res.writeHead(200, assetHeaders);
      res.end(outBuf);
    };
    if (!playlistAsset && ASSET_CACHE[file]) {
      return respondWithEntry(ASSET_CACHE[file]);
    }
    return fs.readFile(file, function (e, buf) {
      if (e) return send(res, 500, JSON.stringify({ ok: false, error: 'read failed' }));
      // gz: undefined until a request from the network wants it, then the
      // compressed copy, or null where gzip saves nothing.
      // A local playlist may change without a release or a server restart.
      // Its length alone cannot distinguish replacement stream addresses.
      var entry = { raw: buf, gz: undefined,
        etag: playlistAsset ? '"' + crypto.createHash('sha256').update(buf).digest('hex') + '"' : null };
      if (!playlistAsset) ASSET_CACHE[file] = entry;
      respondWithEntry(entry);
    });
  }

  if (needsAllowedHost(pathname) && !hostAllowed(req)) {
    return send(res, 403, JSON.stringify({
      ok: false,
      error: msg('srv.install.hostRefused', 'this address is not allowed to install apps; add the name to apps.hosts in config.json, or use the TV\'s IP address')
    }));
  }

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

  if (pathname === '/api/caps') {
    // Glasshouse Home's page waiting for the server (lib/home.js watchStart).
    if (u.query && u.query.from === 'home' && fromTV(req) && homeModule) homeModule.pageAlive();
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

  if (pathname === '/api/audio/sonos') return handleSonos(req, res);
  if (pathname === '/api/audio/soundbar') return handleSoundbar(req, res);
  if (pathname === '/api/audio/soundbar/events') return soundbarEvents(req, res);

  // Add-on API level 1: the output and formats, without names or addresses.
  if (pathname === '/api/audio/now' && req.method === 'GET' && audioModule) {
    return audioModule.status(function (r) { send(res, 200, JSON.stringify(audioModule.summary(r))); });
  }
  if (pathname === '/api/audio' && audioModule) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      function sendAudioResult(result) {
        if (readOnly && result.sonos && typeof result.sonos === 'object') {
          // A Sonos id embeds its MAC; network identity stays with the main token.
          var safeResult = {};
          for (var resultKey in result) {
            if (Object.prototype.hasOwnProperty.call(result, resultKey)) safeResult[resultKey] = result[resultKey];
          }
          var safeSonos = {};
          for (var sonosKey in result.sonos) {
            if (Object.prototype.hasOwnProperty.call(result.sonos, sonosKey) && sonosKey !== 'id') {
              safeSonos[sonosKey] = result.sonos[sonosKey];
            }
          }
          safeResult.sonos = safeSonos;
          result = safeResult;
        }
        return send(res, 200, JSON.stringify(result));
      }
      function sendWithSoundSettings(result) {
        lgSettingsModule.collect(['sound', 'hdmi'], function (settings) {
          result.lgSettings = settings.rows;
          result.inputs = telemetryModule.inputNameMap;
          result.outputPreference = config.audioOutputPreference || '';
          result.pauseHeadphones = config.audioPauseHeadphones === true;
          result.outputPreferenceChoices = (telemetryModule && telemetryModule.getSoundOutputs ? telemetryModule.getSoundOutputs() : []).map(function (id) {
            return { id: id, title: names.soundOutput(id).display };
          });
          var target = config.sonos;
          if (u.query.sonos === '1' && target && target.id) {
            // Only the first read after pairing is waited for.
            if (!sonosLast || sonosLast.id !== target.id) {
              return readSonos(target, function () {
                if (sonosLast && sonosLast.id === target.id) result.sonos = sonosLast;
                sendAudioResult(result);
              });
            }
            result.sonos = sonosLast;
            readSonos(target);
          }
          sendAudioResult(result);
        });
      }
      var writable = !!config.allowControl;
      // The web dashboard shows settings while the slower ARC read is pending.
      if (u.query.with === 'settings-only') return sendWithSoundSettings({
        ok: true, writable: writable, soundTestAvailable: audioModule.soundTestAvailable()
      });
      return audioModule.status(function (r) {
        r.writable = writable;
        if (u.query.with === 'settings') return sendWithSoundSettings(r);
        sendAudioResult(r);
      });
    }
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'method not allowed' }));
    if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    return readJsonBody(req, res, function (body) {
      if (body && (body.outputPreference !== undefined || body.pauseHeadphones !== undefined)) {
        var pause = body.pauseHeadphones !== undefined;
        return controlsModule.doControl(pause ? 'audioPauseHeadphones' : 'audioOutputPreference', pause ? body.pauseHeadphones : body.outputPreference, function (r) {
          send(res, r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (!hostAllowed(req)) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.audio.hostRefused', 'Use the TV address to change the DTS override.') }));
      audioModule.setOverride(body && body.enabled, function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); });
    });
  }

  // Paired Bluetooth audio devices: read when the Audio tab opens or is
  // refreshed, and connected or disconnected on request. Never polled.
  if (pathname === '/api/audio/bluetooth') {
    if (!btAudioModule) return send(res, 503, JSON.stringify({ ok: false, error: 'bluetooth audio module unavailable' }));
    if (req.method === 'GET') {
      return btAudioModule.list(function (r) {
        r.writable = !!config.allowControl;
        send(res, r.ok ? 200 : 502, JSON.stringify(r));
      });
    }
    if (req.method === 'POST') {
      if (!config.allowControl) {
        return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
      }
      return readJsonBody(req, res, function (body) {
        btAudioModule.act(body.action, body.address, function (status, r) {
          send(res, status, JSON.stringify(r));
        });
      });
    }
    return send(res, 405, JSON.stringify({ ok: false, error: 'method not allowed' }));
  }

  // The Inputs tab: the No Signal screen and where the input bar stands.
  if (pathname === '/api/inputs') {
    return send(res, 200, JSON.stringify({
      ok: true,
      writable: !!config.allowControl,
      noSignal: noSignalStatus(),
      inputBar: inputBarModule ? inputBarModule.summary() : null,
      inputBanner: inputBannerModule ? inputBannerModule.summary() : null
    }));
  }

  /* The News screen saver's headlines, from the feeds on the Home tab, with
     its note worded in the TV's menu language. */
  if (pathname === '/api/news' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (!newsModule || !homeModule) return send(res, 503, JSON.stringify({ ok: false, error: 'news is not available' }));
    var newsLocale = clockModule && clockModule.qtLocale ? clockModule.qtLocale() : '';
    var newsLang = newsLocale ? say.langOfLocale(newsLocale) : res.glasshouseLang;
    var newsFeedList = homeModule.newsFeeds();
    return newsModule.headlines(newsFeedList, function (r) {
      /** @type {any} */ (r).speed = homeModule.newsSpeed();
      /** @type {any} */ (r).flipMs = homeModule.newsFlipMs();
      /** @type {any} */ (r).note = r.items.length ? ''
        : !newsFeedList.length ? msg('home.news.noFeeds', 'Add news feeds on the Screensaver tab')
        : msg('home.news.none', 'No headlines yet');
      /** @type {any} */ (res).glasshouseLang = newsLang;
      send(res, 200, JSON.stringify(r));
    });
  }

  // Each news feed's state for the dashboard: read now if it is due.
  if (pathname === '/api/news/status' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (!newsModule || !homeModule) return send(res, 503, JSON.stringify({ ok: false, error: 'news is not available' }));
    return newsModule.status(homeModule.newsFeeds(), function (list) {
      send(res, 200, JSON.stringify({ ok: true, feeds: list }));
    });
  }

  // For a screen saver that plays video: whether an app holds the decoder (#1599).
  if (pathname === '/api/screensaver/video-busy' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return screensaversModule.videoBusy(function (r) { send(res, 200, JSON.stringify(r)); });
  }

  // Live No Signal mode polled by the mounted Screensaver.qml while active so
  // switching No Signal screens takes effect without restarting inputcommon.
  if (pathname === '/api/nosignal/live' && req.method === 'GET' && nosignal) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return send(res, 200, JSON.stringify(nosignal.live()));
  }

  /* The Art screen saver's pictures (lib/art). next is what the screen saver
     asks for each picture; image serves one, the owner's or one fetched. */
  // Whether Next or Previous was asked for, polled by the views on screen.
  if (pathname === '/api/art/command' && req.method === 'GET') {
    return send(res, 200, JSON.stringify(artModule.poll(String(u.query && u.query.view || ''))));
  }
  if (pathname === '/api/art/next' && req.method === 'GET') {
    var artDir = String(u.query && u.query.dir || '');
    return artModule.next(function (r) {
      if (r.ok) {
        r.image = '/api/art/image?id=' + encodeURIComponent(r.id) + (config.token ? '&k=' + encodeURIComponent(config.token) : '');
      }
      send(res, 200, JSON.stringify(r));
    }, artDir === 'prev' ? 'prev' : 'next');
  }
  if (pathname === '/api/art/image' && req.method === 'GET') {
    var artFile = artModule.image(String(u.query && u.query.id || ''));
    if (!artFile) return send(res, 404, JSON.stringify({ ok: false, error: 'no such picture' }));
    return sendIconFile(req, res, artFile, function (status, error) {
      send(res, status, JSON.stringify({ ok: false, error: error }));
    }, 'image/jpeg');
  }
  // Media servers on the network, and one's folders, to add one to Art.
  if (pathname === '/api/art/servers' && req.method === 'GET') {
    return artModule.findServers(function (r) { send(res, 200, JSON.stringify(r)); });
  }
  if (pathname === '/api/art/browse' && req.method === 'GET') {
    return artModule.browseFolder(String(u.query && u.query.udn || ''), String(u.query && u.query.id || '0'), function (r) {
      send(res, r.ok ? 200 : 400, JSON.stringify(r));
    });
  }
  if (pathname === '/api/art' && req.method === 'GET') {
    var artStatus = artModule.status();
    artStatus.writable = !!config.allowControl || fromTV(req);
    return send(res, 200, JSON.stringify(artStatus));
  }
  if ((pathname === '/api/art' || pathname === '/api/art/upload') && req.method === 'POST') {
    if (!config.allowControl && !fromTV(req)) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (pathname === '/api/art/upload') {
      if (!postGuard(req, res, 'image/jpeg', true)) return;
      return artModule.upload(req, String(u.query && u.query.name || ''), function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        send(res, 200, JSON.stringify(r));
      });
    }
    return readJsonBody(req, res, function (body) {
      function done(r) { send(res, r && r.ok === false ? 400 : 200, JSON.stringify(r)); }
      if (body && body.removeAll === true) return artModule.remove(undefined, done);
      if (body && body.addFolder && typeof body.addFolder === 'object') {
        return artModule.addFolder(String(body.addFolder.udn || ''), String(body.addFolder.id || ''), String(body.addFolder.title || ''), done);
      }
      if (body && typeof body.removeFolder === 'string') return artModule.removeFolder(body.removeFolder, done);
      if (body && typeof body.go === 'string') return artModule.go(body.go, done);
      if (body && typeof body.remove === 'string') return artModule.remove(body.remove, done);
      if (body && body.label && typeof body.label === 'object') return artModule.setLabel(String(body.label.id || ''), body.label, done);
      artModule.save(body && body.settings, done);
    }, 4096);
  }

  if (pathname === '/api/screensaver/preview' && req.method === 'GET') {
    var prevHit = screensaversModule.previewFile(String((u.query && u.query.id) || ''));
    if (!prevHit) return send(res, 404, JSON.stringify({ ok: false, error: 'no preview' }));
    return sendIconFile(req, res, prevHit.file, function (status, error) {
      send(res, status, JSON.stringify({ ok: false, error: error }));
    }, prevHit.mime);
  }

  if (pathname === '/api/nosignal/preview' && req.method === 'GET') {
    var nsPrevHit = nosignal.previewFile(String((u.query && u.query.id) || ''));
    if (!nsPrevHit) return send(res, 404, JSON.stringify({ ok: false, error: 'no preview' }));
    return sendIconFile(req, res, nsPrevHit.file, function (status, error) {
      send(res, status, JSON.stringify({ ok: false, error: error }));
    }, nsPrevHit.mime);
  }

  if (pathname === '/api/screensaver') {
    var ssList = screensaversModule.screensaverList();
    if (catalogModule && catalogModule.previewUrl && ssList && ssList.modes) {
      for (var sm = 0; sm < ssList.modes.length; sm++) {
        var sMode = ssList.modes[sm];
        if (sMode && !sMode.preview && sMode.id && sMode.id.indexOf('user-') === 0) {
          var commPrev = catalogModule.previewUrl('screensaver', sMode.id.slice(5));
          if (commPrev) sMode.preview = commPrev;
        }
      }
    }
    ssList.noSignal = noSignalStatus();
    return send(res, 200, JSON.stringify(ssList));
  }

  if (pathname === '/api/community' && req.method === 'GET' && catalogModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return catalogModule.list({
      kind: u.query && u.query.kind,
      refresh: u.query && u.query.refresh === '1',
      sideloadVia: sideloadVia(req)
    }, function (r) {
      send(res, r.ok ? 200 : 500, JSON.stringify(r));
    });
  }
  if ((pathname === '/api/community/install' || pathname === '/api/community/remove') && catalogModule) {
    if (!postGuard(req, res, 'application/json', true)) return;
    return readJsonBody(req, res, function (body) {
      var kind = body && body.kind;
      if (pathname === '/api/community/install') {
        if (body && typeof body.url === 'string' && body.url.trim()) {
          if (!sideloadVia(req)) return sideloadRefused(res);
          return catalogModule.installFromUrl(kind, body.url, function (r) {
            send(res, r.ok ? 200 : 400, JSON.stringify(r));
          });
        }
        return catalogModule.installFromCatalog(kind, body && body.id, function (r) {
          send(res, r.ok ? 200 : 400, JSON.stringify(r));
        }, body && body.permissions);
      }
      return catalogModule.remove(kind, body && body.id, function (r) {
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
      });
    }, 4096);
  }

  /*
   * Add-ons (lib/addons.js). GET /api/addons lists the installed ones with
   * their settings and actions; GET /api/addons/settings?id= is what an add-on
   * reads its settings from (add-on API level 1); POST /api/addons/settings
   * saves them from the dashboard, and POST /api/addons/open opens one.
   */
  if (pathname === '/api/addons' && req.method === 'GET' && addonsModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return send(res, 200, JSON.stringify({ ok: true, api: addonsModule.API_LEVEL, addons: addonsModule.list(),
      writable: !!config.allowControl }));
  }
  if (pathname === '/api/addons/settings' && req.method === 'GET' && addonsModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    var addonValues = addonsModule.values(u.query && u.query.id);
    if (!addonValues) return send(res, 404, JSON.stringify({ ok: false, error: msg('srv.addons.unknown', 'That add-on is not installed.') }));
    return send(res, 200, JSON.stringify({ ok: true, values: addonValues }));
  }
  /*
   * Add-on API level 2. GET /api/signal is what the picture's signal is.
   * GET /api/addons/scopes?addon=<id>&kind=<kinds> is a scope of the screen
   * for an add-on with its permission (scopes.permissionFor) while its window
   * is on screen (addons.allowed).
   */
  if (pathname === '/api/signal' && req.method === 'GET' && signalModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return signalModule.read(function (r) { send(res, r.ok ? 200 : 503, JSON.stringify(r)); });
  }
  if (pathname === '/api/addons/scopes' && req.method === 'GET' && addonsModule && scopesModule && signalModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    var scopeAddon = u.query && typeof u.query.addon === 'string' ? u.query.addon : '';
    var scopeKind = u.query && typeof u.query.kind === 'string' ? u.query.kind : 'waveform';
    return addonsModule.allowed(scopeAddon, scopesModule.permissionFor(scopeKind), function (ok) {
      if (!ok) {
        return send(res, 403, JSON.stringify({ ok: false, reason: 'permission',
          error: msg('srv.addons.notAllowed', 'Only an add-on with that permission can do that, while it is on the screen.') }));
      }
      signalModule.read(function (sr) {
        var sig = sr.ok ? sr.signal : {};
        scopesModule.read(scopeKind, { hdr: sig.hdr, colorimetry: sig.colorimetry }, function (r) {
          send(res, r.ok ? 200 : r.reason === 'bad' ? 400 : 503, JSON.stringify(r));
        });
      });
    });
  }
  if ((pathname === '/api/addons/settings' || pathname === '/api/addons/open') && req.method === 'POST' && addonsModule) {
    if (!postGuard(req, res, 'application/json', false)) return;
    if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    return readJsonBody(req, res, function (body) {
      var addonId = body && typeof body.id === 'string' ? body.id : '';
      var addonDone = function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); };
      if (pathname === '/api/addons/open') {
        return addonsModule.open(addonId, body && typeof body.action === 'string' ? body.action : '', addonDone);
      }
      addonsModule.setSettings(addonId, body && body.settings, addonDone);
    }, 16384);
  }

  /* Everything the staged screen saver declared, in one answer. The saver is
     handed this one address instead of a URL per value, so a saver with eight
     readings makes one request. Only what that saver declared is served, and
     the client never names an entity. */
  if (pathname === '/api/homeassistant' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (!haEntityModule) return send(res, 503, JSON.stringify({ ok: false, error: 'Home Assistant is not configured' }));
    var haDeclared = screensaversModule ? screensaversModule.screensaverEntities() : null;
    var haNames = [];
    for (var haKey in haDeclared) {
      if (!Object.prototype.hasOwnProperty.call(haDeclared, haKey)) continue;
      if (haDeclared[haKey]) haNames.push(haKey);
    }
    if (!haNames.length) {
      return send(res, 200, JSON.stringify({ ok: true, entities: {} }));
    }
    if (!haEntityModule.configured()) {
      return send(res, 200, JSON.stringify({ ok: false, configured: false, entities: {} }));
    }

    var haIds = [];
    var haByName = {};
    for (var hn = 0; hn < haNames.length; hn++) {
      var haName = haNames[hn];
      var haId = haDeclared[haName];
      haByName[haName] = haId;
      if (haIds.indexOf(haId) === -1) haIds.push(haId);
    }

    return haEntityModule.readMany(haIds, function (r) {
      var haEntities = {};
      var haErrors = {};
      for (var i = 0; i < haNames.length; i++) {
        var name = haNames[i];
        var id = haByName[name];
        if (r.entities && r.entities[id]) {
          haEntities[name] = {
            id: id,
            state: r.entities[id].state,
            attributes: r.entities[id].attributes,
            updated: r.entities[id].updated,
            label: screensaversModule.screensaverEntityLabel(id) || undefined
          };
        } else {
          haErrors[name] = (r.errors && r.errors[id]) || 'no answer from Home Assistant';
        }
      }
      send(res, 200, JSON.stringify({
        ok: true,
        entities: haEntities,
        errors: Object.keys(haErrors).length ? haErrors : undefined
      }));
    });
  }

  /* A screen saver's own Home Assistant readings. The saver's saver.json names
     the entities it draws and the server hands it one address per name; this
     serves those and nothing else while that saver is on the TV, so a QML file
     on the TV cannot ask for anything it did not declare. */
  if (pathname.indexOf('/api/entity/') === 0) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (!haEntityModule) {
      return send(res, 503, JSON.stringify({ ok: false, error: 'Home Assistant is not configured' }));
    }
    var wanted = '';
    try { wanted = decodeURIComponent(pathname.slice('/api/entity/'.length)); } catch (e) {}
    var declared = screensaversModule ? screensaversModule.screensaverEntities() : null;
    var allowedId = false;
    for (var key in declared) {
      if (Object.prototype.hasOwnProperty.call(declared, key) && declared[key] === wanted) allowedId = true;
    }
    if (!allowedId) {
      return send(res, 404, JSON.stringify({
        ok: false,
        error: 'the screen saver on the TV does not declare ' + wanted.slice(0, 80)
      }));
    }
    return haEntityModule.read(wanted, function (r) {
      if (r && r.ok && screensaversModule) {
        var customLbl = screensaversModule.screensaverEntityLabel(wanted);
        if (customLbl) r.label = customLbl;
      }
      send(res, r.ok ? 200 : 502, JSON.stringify(r));
    });
  }

  // The Home Assistant tab's Try it buttons: a notification or a question sent
  // through the broker to this TV's own command topic, as Home Assistant would.
  if (pathname === '/api/mqtt/try' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      var kind = body && body.kind;
      if (kind !== 'notify' && kind !== 'ask') return send(res, 400, JSON.stringify({ ok: false, error: 'unknown kind' }));
      if (!mqttTryFn) return send(res, 503, JSON.stringify({ ok: false, error: msg('srv.mqtt.tryOffline', 'Not connected to the broker.') }));
      mqttTryFn(kind, function (r) { send(res, r.ok ? 200 : 409, JSON.stringify(r)); });
    });
  }

  if (pathname === '/api/ha/test' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!haEntityModule) return send(res, 503, JSON.stringify({ ok: false, error: 'Home Assistant module not loaded' }));
      var testOpts = { url: body && body.url, token: body && body.token };
      if (body && typeof body.tlsRejectUnauthorized === 'boolean') testOpts.tlsRejectUnauthorized = body.tlsRejectUnauthorized;
      haEntityModule.test(testOpts, function (r) {
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/ha/save' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!haEntityModule) return send(res, 503, JSON.stringify({ ok: false, error: 'Home Assistant module not loaded' }));
      var haSaved = validateHaSettings(body);
      if (haSaved.errors.length) {
        return send(res, 400, JSON.stringify({ ok: false, error: haSaved.errors.join('; ') }));
      }
      if (installBusyRefusal(res)) return;
      writeSettings({ homeAssistant: haSaved.value }, function (err) {
        if (err) {
          return send(res, 500, JSON.stringify({ ok: false, error: 'could not write ' + configFilePath + ': ' + err.message }));
        }
        applyHaConfig(haSaved.value);
        console.log('config: saved Home Assistant API settings to ' + configFilePath);
        send(res, 200, JSON.stringify({
          ok: true,
          enabled: config.homeAssistant.enabled !== false,
          url: config.homeAssistant.url || '',
          tokenSet: !!(config.homeAssistant.token),
          tlsRejectUnauthorized: config.homeAssistant.tlsRejectUnauthorized !== false,
          configured: haEntityModule.configured(),
          status: (typeof haEntityModule.status === 'function') ? haEntityModule.status() : null
        }));
      });
    });
  }

  if (pathname === '/api/ha/entities' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!haEntityModule || !haEntityModule.configured()) {
      return send(res, 200, JSON.stringify({ ok: true, configured: false, entities: [] }));
    }
    return haEntityModule.list(function (r) {
      send(res, r.ok ? 200 : 502, JSON.stringify({
        ok: !!r.ok,
        configured: true,
        entities: r.entities || [],
        // Whether this TV plays a camera's video, for the picker's labels.
        tvVideo: !!(haCameraModule && haCameraModule.videoOnTv && haCameraModule.videoOnTv()),
        tvVideoNativeOnly: !!(haCameraModule && haCameraModule.videoOnTv && haCameraModule.videoOnTv() &&
          haCameraModule.canvasVideoOnTv && !haCameraModule.canvasVideoOnTv()),
        error: r.error
      }));
    });
  }

  if (pathname === '/api/ha/bar' && req.method === 'GET' && haBarModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    var haBarCfg = haBarModule.listConfig();
    return send(res, 200, JSON.stringify({
      ok: true,
      configured: !!(haEntityModule && haEntityModule.configured()),
      inHomeBar: !!(homeModule && homeModule.haBarInHomeBar()),
      homeBarOffered: !!(homebarModule && homebarModule.status().offered),
      entities: haBarCfg.entities,
      showHints: haBarCfg.showHints
    }));
  }

  if (pathname === '/api/ha/bar' && req.method === 'POST' && haBarModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      var saved;
      if (body && body.entities !== undefined) {
        saved = haBarModule.saveConfig(body.entities, typeof body.showHints === 'boolean' ? { showHints: body.showHints } : null);
      } else if (body && typeof body.showHints === 'boolean') {
        saved = haBarModule.setOptions({ showHints: body.showHints });
      } else {
        saved = haBarModule.saveConfig(body && body.entities);
      }
      if (saved.ok && saved.entities && saved.entities.length && homeModule && homeModule.haBarInHomeBar() && haBarModule.sync) {
        haBarModule.sync();
      }
      send(res, saved.ok ? 200 : 400, JSON.stringify(saved));
    });
  }

  if (pathname === '/api/ha/bar/open' && req.method === 'POST' && haBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!fromTV(req) && !config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return haBarModule.open(function (r) {
      send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false, error: 'failed' }));
    });
  }

  if (pathname === '/api/ha/bar/state' && req.method === 'GET' && haBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    var barLocale = barAsks(u, res);
    return haBarModule.state(function (r) {
      if (r && homeModule && homeModule.surfaceTone) r.surfaceTone = homeModule.surfaceTone();
      if (r && barLocale !== null) r.text = haBarModule.barText(barLocale);
      send(res, 200, JSON.stringify(r || { ok: false, error: 'failed' }));
    });
  }
  // The bar's page asks this while out of sight, without Home Assistant being asked.
  if (pathname === '/api/ha/bar/page' && req.method === 'GET' && haBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return send(res, 200, JSON.stringify({ ok: true, page: haBarModule.pageVersion() }));
  }

  // Glasshouse Home: a Home Assistant tile that steps is in focus, so Channel
  // up and down set to Brightness go to Home (lib/remotekeys.js). The TV's own pages only.
  if (pathname === '/api/home/ha-keys' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    // The tile last stepped by a channel key on webOS 11, which Home shows.
    if (req.method === 'GET') return send(res, 200, JSON.stringify({ ok: true, last: remoteKeysModule.homeAdjustLast() }));
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false }));
    return readJsonBody(req, res, function (body) {
      remoteKeysModule.setHomeAdjust(!!(body && body.on === true), function (r) { send(res, 200, JSON.stringify(r)); },
        body && typeof body.id === 'string' ? body.id : '');
    });
  }
  // A press the key filter launched a bar for, and a bar's page taking one (lib/barpress). The TV only.
  if (pathname === '/api/bar/press' && req.method === 'POST' && barPressModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      var ok = barPressModule.pressed(body && body.app, body && body.press);
      send(res, ok ? 200 : 400, JSON.stringify({ ok: ok }));
    });
  }
  if (pathname === '/api/bar/seen' && req.method === 'GET' && barPressModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    barPressModule.seen(String(u.query.app || ''), Number(u.query.press));
    return send(res, 200, JSON.stringify({ ok: true }));
  }
  if (pathname === '/api/bar/closed' && req.method === 'GET' && barPressModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    barPressModule.closed(String(u.query.app || ''), Number(u.query.press));
    return send(res, 200, JSON.stringify({ ok: true }));
  }
  // The key filter's Brightness keys: a step made here, as the compositor's own call cannot read the level on webOS 4 (#1815). The TV only.
  if (pathname === '/api/remotekeys/brightness' && req.method === 'POST' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      remoteKeysModule.brightnessFromFilter(body && body.delta, body && body.from, function (r) {
        send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false }));
      });
    });
  }
  // The key filter's Brightness keys on webOS 4: down and up, the key held here, as the filter hears no answer there. The TV only.
  if (pathname === '/api/remotekeys/brightness/hold' && req.method === 'POST' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      remoteKeysModule.brightnessHoldFromFilter(body, function (r) { send(res, r && r.ok ? 200 : 400, JSON.stringify(r || { ok: false })); });
    });
  }
  // The key filter's Ambient light key: PicCap toggled here, as the dashboard does. The TV only.
  if (pathname === '/api/remotekeys/piccap' && req.method === 'POST' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return remoteKeysModule.piccapFromFilter(function (r) { send(res, 200, JSON.stringify(r)); });
  }
  // The day behind an entity card's graph, for an entity on the bar.
  if (pathname === '/api/ha/bar/history' && req.method === 'GET' && haBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return haBarModule.history(String(u.query.id || ''), function (r) {
      send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false, error: 'failed' }));
    });
  }
  if (pathname === '/api/ha/bar/act' && req.method === 'POST' && haBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!fromTV(req) && !config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    barAsks(u, res);
    return readJsonBody(req, res, function (body) {
      haBarModule.act(body && body.id, body && body.action, body && body.value, body && body.prevState, function (r) {
        send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false, error: 'failed' }));
      });
    });
  }

  if (pathname === '/api/settingsbar' && req.method === 'GET' && settingsBarModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return send(res, 200, JSON.stringify({
      ok: true,
      settingsBar: settingsBarModule.summary(),
      writable: !!config.allowControl
    }));
  }
  if (pathname === '/api/settingsbar/page' && req.method === 'GET' && settingsBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return send(res, 200, JSON.stringify({ ok: true, page: settingsBarModule.pageVersion() }));
  }
  if (pathname === '/api/settingsbar/state' && req.method === 'GET' && settingsBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    var sbLocale = barAsks(u, res);
    return settingsBarModule.state(function (r) {
      if (r && sbLocale !== null) r.text = settingsBarModule.barText(sbLocale);
      send(res, 200, JSON.stringify(r || { ok: false, error: 'failed' }));
    });
  }
  if (pathname === '/api/settingsbar/act' && req.method === 'POST' && settingsBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!fromTV(req) && !config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    barAsks(u, res);
    return readJsonBody(req, res, function (body) {
      settingsBarModule.act(body, function (r) {
        send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false, error: 'failed' }));
      });
    });
  }
  if (pathname === '/api/settingsbar/open' && req.method === 'POST' && settingsBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!fromTV(req) && !config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return settingsBarModule.open(function (r) {
      send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false, error: 'failed' }));
    });
  }

  if (pathname === '/api/hdmi') {
    return telemetryModule.hdmiInputs(function (r) { send(res, 200, JSON.stringify(r)); });
  }

  if (pathname === '/api/servicemenu') {
    return oledModule.serviceMenuState(function (r) { send(res, 200, JSON.stringify(r)); });
  }

  if (pathname === '/api/logs/power-timeouts') {
    if (!logsModule || typeof logsModule.getPowerTimeouts !== 'function') {
      return send(res, 503, JSON.stringify({ ok: false, error: 'logs module unavailable' }));
    }
    return logsModule.getPowerTimeouts({
      redact: u.query.redact === '1' || u.query.redact === 'true'
    }, function (err, result) {
      if (err) return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      send(res, 200, JSON.stringify(result));
    });
  }

  if (pathname === '/api/logs/debug' && req.method === 'POST' && logsModule) {
    if (!config.allowControl || debugConfigured) return send(res, 403, JSON.stringify({ ok: false }));
    return readJsonBody(req, res, function (body) {
      if (!body || !logsModule.setDebugMinutes(body.minutes, Date.now())) return send(res, 400, JSON.stringify({ ok: false }));
      console.log('logs: temporary debug logging ' + (body.minutes ? 'on for ' + body.minutes + ' min' : 'off'));
      send(res, 200, JSON.stringify({ ok: true, debugMs: logsModule.debugRemaining(Date.now()) }));
    });
  }

  if (pathname === '/api/logs') {
    if (!logsModule) return send(res, 503, JSON.stringify({ ok: false, error: 'logs module unavailable' }));
    var sourcesParam = u.query.sources ? String(u.query.sources).split(',') : null;
    var limitParam = u.query.limit ? parseInt(u.query.limit, 10) : 100;
    var filterParam = u.query.filter ? String(u.query.filter) : '';
    var redactParam = u.query.redact === '1' || u.query.redact === 'true';
    return logsModule.getLogs({
      sources: sourcesParam,
      limit: limitParam,
      filter: filterParam,
      since: u.query.since ? String(u.query.since) : '',
      redact: redactParam
    }, function (err, result) {
      if (err) return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      result.debugMs = logsModule.debugRemaining(Date.now());
      result.debugConfigured = debugConfigured;
      result.debugAllowed = !!config.allowControl;
      send(res, 200, JSON.stringify(result));
    });
  }

  if (pathname === '/api/screenshots' || pathname === '/api/screenshots/image') {
    if (!screenshotsModule) return send(res, 503, JSON.stringify({ ok: false, error: 'screenshots module unavailable' }));
    var shotsOn = screenshotsModule.isEnabled();
    /*
     * A screenshot shows what was on the TV, perhaps someone else's: it is seen
     * on the TV itself, or elsewhere only with the dashboard's token set (the
     * /api/ gate above has checked it). Never by anyone who can reach the port.
     * The switch itself shows nothing, so it follows controls like any other.
     */
    var shotsHere = fromTV(req) || !!config.token;
    if (pathname === '/api/screenshots' && req.method === 'POST') {
      return readJsonBody(req, res, function (body) {
        if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
        function done(r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); }
        // The switch shows nothing, so any dashboard with controls may change it.
        if (body && body.action === 'enable') return screenshotsModule.setEnabled(body.on === true, done);
        if (!shotsHere) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.screenshots.notHere', 'Screenshots can be seen on the TV itself, or from here once the dashboard has a token') }));
        if (!screenshotsModule.isEnabled()) return done({ ok: false, error: msg('srv.screenshots.off', 'Screenshots are switched off') });
        if (body && body.action === 'delete') return screenshotsModule.remove(body.id, done);
        if (body && body.action === 'clear') return screenshotsModule.clear(done);
        done({ ok: false, error: 'enable, delete or clear expected' });
      });
    }
    if (pathname === '/api/screenshots' && req.method === 'GET' && (!shotsOn || !shotsHere)) {
      return send(res, 200, JSON.stringify({ ok: true, enabled: shotsOn, supported: true, here: shotsHere,
        disablePending: screenshotsModule.isDisablePending(), writable: !!config.allowControl, screenshots: [] }));
    }
    if (!shotsOn || !shotsHere) return send(res, shotsOn ? 403 : 404, JSON.stringify({ ok: false, error: shotsOn ? msg('srv.screenshots.notHere', 'Screenshots can be seen on the TV itself, or from here once the dashboard has a token') : msg('srv.screenshots.off', 'Screenshots are switched off') }));
    if (pathname === '/api/screenshots/image' && (req.method === 'GET' || req.method === 'HEAD')) {
      return screenshotsModule.openImage(u.query.id, function (image) {
        if (!image.ok) return send(res, 404, JSON.stringify(image));
        if (res.finished || (req.connection && req.connection.destroyed)) return fs.close(image.fd, function () {});
        var headers = {
          'Content-Type': 'image/png', 'Content-Length': image.size,
          'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer'
        };
        if (req.method === 'HEAD') return fs.close(image.fd, function () { res.writeHead(200, headers); res.end(); });
        var stream = fs.createReadStream(image.path, { fd: image.fd, autoClose: true });
        stream.on('error', function () { res.destroy(); });
        res.on('close', function () { stream.destroy(); });
        res.writeHead(200, headers);
        stream.pipe(res);
      });
    }
    if (pathname === '/api/screenshots' && req.method === 'GET') {
      return screenshotsModule.list(function (r) {
        r.writable = !!config.allowControl;
        r.enabled = true;
        r.supported = true;
        r.here = true;
        send(res, r.ok ? 200 : 500, JSON.stringify(r));
      });
    }
    return send(res, 405, JSON.stringify({ ok: false, error: 'method not allowed' }));
  }

  if (pathname === '/api/setup/recommended' && recommendedModule) {
    var recDemo = isSetupEmulated(u.query);
    if (!fromTV(req) && !authed(u.query, req) && !recDemo) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (req.method === 'GET') {
      return checkAlwaysOnSupport(function (hasAR) {
        var rst = recommendedModule.status(recDemo, hasAR || recDemo);
        rst.writable = !!config.allowControl;
        send(res, 200, JSON.stringify(rst));
      });
    }
    if (req.method === 'POST') {
      if (!recDemo && !config.allowControl) {
        return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
      }
      return readJsonBody(req, res, function (body) {
        var bDemo = recDemo || isSetupEmulated(u.query, body);
        if (body && body.dismiss) {
          if (bDemo) return send(res, 200, JSON.stringify({ ok: true, demo: true }));
          return recommendedModule.dismiss(function (r) { send(res, 200, JSON.stringify(r || { ok: true })); });
        }
        return checkAlwaysOnSupport(function (hasAR) {
          recommendedModule.apply(body && Array.isArray(body.ids) ? body.ids : null, function (r) {
            send(res, r && r.ok ? 200 : 500, JSON.stringify(r || { ok: false, error: 'failed' }));
          }, bDemo, hasAR || bDemo);
        });
      });
    }
    return send(res, 405, JSON.stringify({ ok: false, error: 'GET or POST' }));
  }

  // First-run setup and the TV's own settings. The TV only: see fromTV.
  if (pathname === '/api/setup') {
    var isDemo = isSetupEmulated(u.query);
    if (!fromTV(req) && !isDemo) return send(res, 403, JSON.stringify({ ok: false, error: 'only from the TV itself' }));
    if (req.method === 'GET') {
      /*
       * Setup offers Always-on only on a TV that has it (a C2 on webOS 9.2
       * does, a B8 on 4.4 does not). A B8 still answers for the alwaysOn value,
       * so whether the TV has the feature is telemetry's alwaysOnSupported.
       */
      return checkAlwaysOnSupport(function (has) {
        var st = setupState(isDemo, has || isDemo);
        if (!has && !isDemo) return send(res, 200, JSON.stringify(st));
        if (isDemo) {
          if (st.alwaysReady === undefined) st.alwaysReady = true;
          return send(res, 200, JSON.stringify(st));
        }
        luna('com.webos.service.settings/getSystemSettings',
             { category: 'general', keys: ['alwaysOn'] }, function (r) {
          var ar = r && r.returnValue !== false && r.settings && r.settings.alwaysOn;
          if (ar !== undefined && ar !== null) st.alwaysReady = ar === 'on' || ar === true;
          send(res, 200, JSON.stringify(st));
        });
      });
    }
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'GET or POST' }));
    if (String(req.headers['content-type'] || '').toLowerCase().indexOf('application/json') !== 0) {
      return send(res, 415, JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
    }
    var stBody = '';
    req.on('data', function (d) { stBody += d; if (stBody.length > 1024) req.destroy(); });
    req.on('end', function () {
      var a = null;
      try { a = JSON.parse(stBody); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      var actionDemo = isDemo || isSetupEmulated(u.query, a);
      if (actionDemo) {
        if (a.action === 'network') {
          simulatedSetupState.network = !!a.open;
          return send(res, 200, JSON.stringify({ ok: true, restarting: false, demo: true }));
        }
        if (a.action === 'alwaysReady') {
          simulatedSetupState.alwaysReady = !!a.on;
          return send(res, 200, JSON.stringify({ ok: true, demo: true }));
        }
        if (a.action === 'handoff') {
          var dummyUrl = (lanOrigin() || 'http://' + hostPort(localAddress4() || '192.168.1.131', config.port || 8080)) + '/?c=demo';
          return send(res, 200, JSON.stringify({ ok: true, url: dummyUrl, demo: true }));
        }
        if (a.action === 'handoffStop') {
          return send(res, 200, JSON.stringify({ ok: true, demo: true }));
        }
        if (a.action === 'recommended') {
          if (!recommendedModule) return send(res, 200, JSON.stringify({ ok: true, applied: [], failed: [], demo: true }));
          return checkAlwaysOnSupport(function (hasAR) {
            recommendedModule.apply(Array.isArray(a.ids) ? a.ids : null, function (r) {
              if (r && r.applied && r.applied.indexOf('alwaysReady') !== -1) simulatedSetupState.alwaysReady = true;
              send(res, 200, JSON.stringify(r));
            }, true, hasAR || true);
          });
        }
        if (a.action === 'recommendedDismiss') {
          return send(res, 200, JSON.stringify({ ok: true, demo: true }));
        }
        if (a.action === 'done') {
          return send(res, 200, JSON.stringify({ ok: true, demo: true }));
        }
        return send(res, 400, JSON.stringify({ ok: false, error: 'unknown action' }));
      }
      if (!config.allowControl && a.action !== 'done') {
        return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
      }
      if (a.action === 'network') {
        if (installBusyRefusal(res)) return;
        var open = !!a.open;
        if (open === networkOpen()) return send(res, 200, JSON.stringify({ ok: true, restarting: false }));
        return setNetworkAccess(open, function (err) {
          if (err) return send(res, 500, JSON.stringify({ ok: false, error: msg('srv.saveSettingFailed.plain', 'could not save the setting') }));
          console.log('setup: dashboard ' + (open ? 'opened to the network' : 'closed to this TV') + ', restarting');
          /*
           * Answer before restarting: the restart kills this process, and the
           * browser needs the result to know the save itself succeeded.
           */
          send(res, 200, JSON.stringify({ ok: true, restarting: true }));
          restartSoon(250, 'setup');
        });
      }
      if (a.action === 'alwaysReady') {
        return doControl('alwaysReady', !!a.on, function (r) {
          send(res, r && r.ok ? 200 : 500, JSON.stringify(r && r.ok ? { ok: true } : { ok: false, error: msg('srv.tvRefused', 'the TV would not change it') }));
        });
      }
      if (a.action === 'handoff') {
        return startHandoff(function (err, link) {
          if (err) return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
          send(res, 200, JSON.stringify({ ok: true, url: link }));
        });
      }
      if (a.action === 'handoffStop') {
        stopHandoff();
        return send(res, 200, JSON.stringify({ ok: true }));
      }
      if (a.action === 'recommended' && recommendedModule) {
        return checkAlwaysOnSupport(function (hasAR) {
          recommendedModule.apply(Array.isArray(a.ids) ? a.ids : null, function (r) {
            send(res, r && r.ok ? 200 : 500, JSON.stringify(r || { ok: false, error: 'failed' }));
          }, false, hasAR);
        });
      }
      if (a.action === 'recommendedDismiss' && recommendedModule) {
        return recommendedModule.dismiss(function (r) {
          send(res, 200, JSON.stringify(r || { ok: true }));
        });
      }
      if (a.action === 'done') {
        unlinkQuiet(SETUP_PENDING);
        return send(res, 200, JSON.stringify({ ok: true }));
      }
      send(res, 400, JSON.stringify({ ok: false, error: 'unknown action' }));
    });
    return;
  }

  if (pathname === '/api/tvapp') {
    return tvApp('status', function (r) {
      if (r && r.ok) r.writable = config.allowControl;
      send(res, 200, JSON.stringify(r));
    });
  }

  // Stored picture-calibration files (size and checksum only), where the TV has them.
  if (pathname === '/api/lutslots') {
    return lutSlots.readSlots(function (r) {
      send(res, 200, JSON.stringify({ ok: true, available: !!r.available, slots: r.slots || [] }));
    });
  }

  // getExternalPqData as a modern LG answers it, from the stored slot files. The
  // reply carries table bytes, so it is behind auth and is not logged.
  if (pathname === '/api/externalpq/getExternalPqData' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return readJsonBody(req, res, function (body) {
      lutSlots.readTable(body && body.command, body && body.picMode, body && body.profileNo, body && body.colorSpace, function (r) {
        send(res, 200, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/oledcare') {
    return telemetryModule.collectStats(function (st) {
      var oledData = (st && st.oled) || {};
      send(res, 200, JSON.stringify({
        ok: true,
        isOled: !!(st && st.oled),
        available: !!(st && st.oled),
        // Whether this TV has the service the service menu goes through.
        serviceControls: oledModule.oledProtControllable(),
        writable: config.allowControl,
        // null where the TV says nothing; oled.js has the precedence.
        gsr: (oledData.gsr_enabled === undefined) ? null : oledData.gsr_enabled,
        tpc: (oledData.tpc_enabled === undefined) ? null : oledData.tpc_enabled,
        gsrStressCount: (oledData.gsr_stress_count === undefined) ? null : oledData.gsr_stress_count,
        screenShift: oledData.screen_shift || null,
        logoDimming: oledData.logo_dimming || null,
        // The panel's own wear figures, which belong beside the switches
        // that decide how hard it is worked.
        panelHours: (oledData.panel_hours === undefined) ? null : oledData.panel_hours,
        hoursUntilComp: (oledData.hours_until_comp === undefined) ? null : oledData.hours_until_comp,
        compInterval: (oledData.comp_interval_hours === undefined) ? 4 : oledData.comp_interval_hours,
        hoursUntilRefresher: (oledData.hours_until_refresher === undefined) ? null : oledData.hours_until_refresher,
        refresherInterval: (oledData.refresher_interval_hours === undefined) ? 2000 : oledData.refresher_interval_hours,
        compStatus: oledData.comp_status || null,
        refresherStatus: oledData.refresher_status || null,
        compCycles: (oledData.comp_cycles === undefined) ? null : oledData.comp_cycles,
        refresherCycles: (oledData.refresher_cycles === undefined) ? null : oledData.refresher_cycles,
        failureAlerts: (oledData.failure_alerts === undefined) ? null : oledData.failure_alerts
      }));
    });
  }

  // Watch time, by UTC hour, for the last days (35 unless asked, at most 400).
  if (pathname === '/api/history' && historyModule) {
    var historyDays = parseInt(u.query.days, 10);
    if (!(historyDays >= 1 && historyDays <= 400)) historyDays = 35;
    var historyNow = Date.now();
    var historyReply = historyModule.query(historyNow - historyDays * 86400000, historyNow);
    historyReply.ok = true;
    return send(res, 200, JSON.stringify(historyReply));
  }

  /*
   * The keys that may log in as root over SSH: GET lists them, POST adds one,
   * removes one or deletes the file. A key is a way in that outlasts this
   * server, so changing them needs a token, which every /api/ request has
   * then been checked for. A request from the TV itself is not enough: a page
   * in its browser reached through a rebinding name, or any app on the TV,
   * comes from 127.0.0.1 too, and a key added that way is root.
   */
  if (pathname === '/api/ssh' && sshKeysModule) {
    var sshNeedsToken = !config.token;
    if (req.method !== 'POST') {
      return sshKeysModule.status(function (r) {
        r.writable = !!config.allowControl && !sshNeedsToken;
        r.needsToken = !!config.allowControl && sshNeedsToken;
        // A key's comment is often its owner's address: only for whoever could change the keys.
        if (sshNeedsToken) {
          (r.keys || []).forEach(function (k) { delete k.comment; delete k.options; });
        }
        send(res, 200, JSON.stringify(r));
      });
    }
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (sshNeedsToken) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.ssh.needsToken', 'Changing SSH keys needs a token in config.json.') }));
    }
    return readJsonBody(req, res, function (body) {
      var sshReply = function (r) {
        if (r.ok) r.writable = true;
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
      };
      if (body.action === 'add') return sshKeysModule.add(body.key, sshReply);
      if (body.action === 'remove') return sshKeysModule.remove(String(body.fingerprint || ''), sshReply);
      if (body.action === 'deleteFile') return sshKeysModule.deleteFile(sshReply);
      send(res, 400, JSON.stringify({ ok: false, error: 'unknown action' }));
    });
  }
  // Screen-time limits: GET for the Advanced tab, POST to change any of the settings.
  if (pathname === '/api/screentime' && screentimeModule) {
    if (req.method !== 'POST') {
      var stReply = screentimeModule.status(Date.now());
      stReply.ok = true;
      stReply.writable = !!config.allowControl;
      return send(res, 200, JSON.stringify(stReply));
    }
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      var st = screentimeModule.validate(body);
      if (st.error) return send(res, 400, JSON.stringify({ ok: false, error: st.error }));
      writeSettings({ screenTime: st.value }, function (err) {
        if (err) return send(res, 500, JSON.stringify({ ok: false, error: 'could not save setting: ' + err.message }));
        screentimeModule.apply(st.value);
        var stSaved = screentimeModule.status(Date.now());
        stSaved.ok = true;
        stSaved.writable = true;
        send(res, 200, JSON.stringify(stSaved));
      });
    });
  }

  // Power off when the remote isn't used (lib/idlepoweroff).
  if (pathname === '/api/idlepoweroff' && idlePowerOffModule) {
    if (req.method !== 'POST') {
      var ipReply = idlePowerOffModule.status();
      ipReply.ok = true;
      ipReply.writable = !!config.allowControl;
      return send(res, 200, JSON.stringify(ipReply));
    }
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      var ip = idlePowerOffModule.validate(body);
      if (ip.error) return send(res, 400, JSON.stringify({ ok: false, error: ip.error }));
      writeSettings({ idlePowerOff: ip.value }, function (err) {
        if (err) return send(res, 500, JSON.stringify({ ok: false, error: 'could not save setting: ' + err.message }));
        config.idlePowerOff = ip.value;
        idlePowerOffModule.apply();
        var ipSaved = idlePowerOffModule.status();
        ipSaved.ok = true;
        ipSaved.writable = true;
        send(res, 200, JSON.stringify(ipSaved));
      });
    });
  }

  // The Performance view's charts: the processor, memory, network and
  // temperature over the last 5 minutes, hour or day.
  // The System info view's fixed facts, and how the TV has been powered on.
  if (pathname === '/api/sysinfo' && sysinfoModule) {
    var si = {};
    var facts = sysinfoModule.read();
    for (var sk in facts) si[sk] = facts[sk];
    si.ok = true;
    si.powerOns = powerModule && typeof powerModule.powerOns === 'function' ? powerModule.powerOns() : null;
    return send(res, 200, JSON.stringify(si));
  }
  // The colours on screen, for the dashboard's glow: colours only, no picture.
  if (pathname === '/api/screen-colour' && screenColourModule) {
    if (!screenGlowAllowed()) return send(res, 200, JSON.stringify({ ok: false, off: true }));
    /*
     * PicCap and Hue Sync stream from the TV's capture hardware themselves, and
     * a capture of ours beside theirs could stall their stream. While either is
     * capturing, the glow waits. Their status is asked as the stats ask it for
     * the Ambient Light tab, from the same caches.
     */
    return piccapStatusFn(function (pc) {
      huesyncStatusFn(function (hs) {
        var busy = pc && pc.running ? 'piccap' : hs && hs.streaming ? 'huesync' : null;
        if (busy) return send(res, 200, JSON.stringify({ ok: false, busy: busy }));
        screenColourModule.read(function (c) { send(res, 200, JSON.stringify(c)); });
      });
    });
  }
  if (pathname === '/api/storage' && storageScanModule) {
    // A rescan only by POST, so a page load never forces one.
    return storageScanModule.query(req.method === 'POST', function (d) { send(res, 200, JSON.stringify(d)); });
  }
  if (pathname === '/api/tv-activity' && perfHistoryModule && (req.method === 'GET' || req.method === 'HEAD')) {
    return send(res, 200, JSON.stringify(perfHistoryModule.activity()));
  }
  if (pathname === '/api/perf' && perfHistoryModule) {
    return send(res, 200, JSON.stringify(perfHistoryModule.query(String(u.query.range || '5m'))));
  }

  if (pathname === '/api/cpu') {
    return telemetryModule.collectCpuProcesses(function (r) { send(res, 200, JSON.stringify(r)); });
  }

  if (pathname === '/api/processes') {
    var allProcesses = u.query.all === '1' || u.query.all === 'true';
    return telemetryModule.collectProcesses(allProcesses, function (r) { send(res, 200, JSON.stringify(r)); });
  }

  // LG's Game Optimizer settings, for the game input and genre in use, and
  // the picture mode, since LG applies them only in its Game Optimizer mode.
  if (pathname === '/api/game') {
    return lgSettingsModule.collect('game', function (g) {
      if (!g.rows.length) return send(res, 200, JSON.stringify({ ok: true, available: false }));
      lunaFn('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: ['pictureMode'] }, function (p) {
        send(res, 200, JSON.stringify({
          ok: true, available: true, rows: g.rows,
          input: g.dimensions.other ? g.dimensions.other.gameInput : null,
          pictureMode: (p && p.settings && p.settings.pictureMode) || null
        }));
      });
    });
  }

  /*
   * The Picture tabs: LG's picture settings for the picture on screen, and the
   * input, picture mode and dynamic range they belong to. Read fresh enough to
   * follow a change made with the remote while the tab is open.
   */
  if (pathname === '/api/picture/export') {
    if (req.method !== 'GET') return send(res, 405, JSON.stringify({ ok: false, error: 'GET required' }));
    return lgSettingsModule.exportPicture(function (r) {
      send(res, r.ok === false ? 503 : 200, JSON.stringify(r));
    });
  }

  if (pathname === '/api/picture') {
    return lgSettingsModule.collect('picture', function (r) {
      // available false where the TV offers none: both dashboards then leave the tab out.
      send(res, 200, JSON.stringify({ ok: true, available: r.rows.length > 0, writable: !!config.allowControl, rows: r.rows,
        dimension: r.dimensions.picture || null, inputs: telemetryModule.inputNameMap }));
    }, 4000);
  }

  // Rows of lgsettings.js for the dashboards: ?section=sound,devices.
  if (pathname === '/api/lgsettings') {
    var secs = String(u.query.section || '').split(',').filter(Boolean);
    return lgSettingsModule.collect(secs, function (r) {
      // The names the TV gives its inputs, for the HDMI table.
      r.inputs = telemetryModule.inputNameMap;
      send(res, 200, JSON.stringify(r));
    });
  }

  // Polled once a second while the Game tab is open; see game.js. The input's
  // pipeline keeps running, and reporting, behind an app, so a reading counts
  // only while that input is the app on screen.
  if (pathname === '/api/game/fps') {
    var fps = gameModule.frameRate();
    return lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
      var inputKey = (telemetryModule && telemetryModule.inputKey) || names.shortAppId;
      var onScreen = !!(fps.port && fg && fg.appId && names.hdmiKeyForPortId(fps.port) === inputKey(fg.appId));
      send(res, 200, JSON.stringify({ ok: true, fps: onScreen ? fps : { frameRate: 0, vrrType: 'off', port: null } }));
    });
  }

  /*
   * The owner's own hosts list for the ad blocker: { mode, text } uploads one,
   * { mode } changes how it is used, { clear: true } removes it. Larger than
   * /api/control takes, so a route of its own, held to the same rules.
   */
  if (pathname === '/api/adblock/custom' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (!postGuard(req, res, 'application/json', false)) return;
    var cbody = '';
    var ctoo = false;
    req.on('data', function (d) {
      cbody += d;
      if (cbody.length > 1048576) { ctoo = true; req.destroy(); }
    });
    req.on('end', function () {
      if (ctoo) return;
      var cj = null;
      try { cj = JSON.parse(cbody); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      if (!cj || typeof cj !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      privacyModule.setCustomHosts(cj, function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); });
    });
    return;
  }

  if (pathname === '/api/local-connectivity') {
    var localCheck = localConnectivityModule;
    if (!localCheck || !localCheck.supported) return send(res, req.method === 'GET' ? 200 : 405, JSON.stringify({ supported: false, dnsOnly: !!(localCheck && localCheck.dnsOnly) }));
    if (req.method === 'GET' && u.query.details === '1') {
      return localCheck.connectionDetails().then(function (service) {
        send(res, 200, JSON.stringify({service:service}));
      });
    }
    function localReply() {
      localCheck.readNetwork().then(function (network) {
        var out = { writable: !!config.allowControl, network: network };
        var st = localCheck.status();
        var keys = Object.keys(st);
        for (var i = 0; i < keys.length; i++) out[keys[i]] = st[keys[i]];
        send(res, 200, JSON.stringify(out));
      });
    }
    if (req.method === 'GET') return localReply();
    if (req.method !== 'POST') return send(res, 405, '{}');
    if (!config.allowControl) return send(res, 403, '{}');
    return readJsonBody(req, res, function (body) {
      if (Object.keys(body).length === 1 && ('testUrl' in body || 'customUrl' in body)) {
        if (!localCheck.customSupported) return send(res, 405, '{}');
        var test = 'testUrl' in body;
        var url;
        try { url = localCheck.checkedUrl(test ? body.testUrl : body.customUrl); }
        catch (_) { return send(res, 400, JSON.stringify({ok:false,reason:'url'})); }
        if (test) return localCheck.testUrl(url).then(function (result) {
          send(res, 200, JSON.stringify(result));
        }).catch(function () { send(res, 502, '{}'); });
        var applying;
        try { applying = localCheck.set(true, url); }
        catch (_) { return send(res, 500, '{}'); }
        return Promise.resolve(applying).then(localReply, function () { send(res, 500, '{}'); });
      }
      if (body.check === true && Object.keys(body).length === 1) {
        return localCheck.forceCheck().then(function (code) {
          if (code === 200) return localReply();
          send(res, code, '{}');
        }).catch(function () { send(res, 502, '{}'); });
      }
      if (typeof body.enabled !== 'boolean' || Object.keys(body).length !== 1) return send(res, 400, '{}');
      var updating;
      try { updating = localCheck.set(body.enabled); }
      catch (e) { return send(res, 500, JSON.stringify({error:e.message})); }
      return Promise.resolve(updating).then(localReply, function (e) {
        send(res, 500, JSON.stringify({error: (e && e.message) || 'failed'}));
      });
    }, 4096);
  }

  if (pathname === '/api/privacy') {
    return privacyModule.collectPrivacy(function (pv) { send(res, 200, JSON.stringify(pv)); });
  }

  if (isInstallRoute(pathname)) return handleInstallRoute(req, res, u, pathname);

  if (pathname === '/api/apps' && req.method === 'GET') {
    return appsModule.getApps(function (d) {
      d.tileHidingAvailable = tileHidingAvailable();
      if (!d.tileHidingAvailable) { d.systemTiles = []; d.tileHidingEnabled = false; d.hiddenCount = 0; }
      d.tileHidingHeld = false;
      d.tileHidingOverridden = false;
      d.pushedApps = pushedAppsModule ? pushedAppsModule.status() : null;
      if (d.pushedApps && privacyModule) d.pushedApps.adblockFull = privacyModule.adBlockMode() === 'full';
      servicesModule.getServices(function (sRes) {
        if (sRes && sRes.services) d.services = sRes.services;
        if (!preloadModule) return send(res, 200, JSON.stringify(d));
        preloadWithIcons(function (pRes) {
          d.preload = (pRes && pRes.apps) || [];
          if (!quickAccessModule) return send(res, 200, JSON.stringify(d));
          quickAccessModule.getQuickAccess(function (qa) {
            d.quickAccess = qa && qa.supported ? qa : null;
            if (!remoteKeysModule) return send(res, 200, JSON.stringify(d));
            remoteKeysModule.getRemoteKeys(function (rk) {
              d.remoteKeys = rk && rk.supported ? rk : null;
              if (!appDnsModule) return send(res, 200, JSON.stringify(d));
              appDnsModule.getAppDns(function (ad) {
                d.appDns = ad && ad.supported ? ad.apps : null;
                send(res, 200, JSON.stringify(d));
              });
            });
          });
        });
      });
    });
  }

  if (pathname === '/api/apps/icon' && (req.method === 'GET' || req.method === 'HEAD')) {
    var iconAppId = u.query && u.query.id;
    return appsModule.getIconPath(iconAppId, function (iconPath) {
      if (!iconPath) return send(res, 404, JSON.stringify({ ok: false, error: 'icon not found' }));
      sendIconFile(req, res, iconPath, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      });
    });
  }

  if (pathname === '/api/apps/add-page' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.addSavedPage(body && body.address, body && body.title, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/remove-page' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.removeSavedPage(body && body.launchPointId, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  // /api/apps/rename is the name it had in 0.55.0, when only the title changed.
  if ((pathname === '/api/apps/edit-page' || pathname === '/api/apps/rename') && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.editSavedPage(body && body.launchPointId, body && body.title, body && body.address, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/uninstall' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.uninstallApp(body.id, function (r) {
        if (r && r.ok) {
          if (pushedAppsModule) pushedAppsModule.forget(body.id);
          appsChangedFn();
        }
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/pushed-apps' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      if (!pushedAppsModule) return send(res, 503, JSON.stringify({ ok: false, error: 'pushed apps module unavailable' }));
      pushedAppsModule.setEnabled(!!(body && body.enabled), function (r) {
        if (r && r.ok && r.status && privacyModule) r.status.adblockFull = privacyModule.adBlockMode() === 'full';
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/close' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.closeRunningApp(body || {}, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if ((pathname === '/api/apps/hide' || pathname === '/api/apps/unhide') && fromHomebrewChannel()) {
    return send(res, 400, JSON.stringify({ ok: false, error: tileHidingOffMsg }));
  }
  if (pathname === '/api/apps/hide' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.hideTile(body.id, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/unhide' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.unhideTile(body.id, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/unhide-all' && req.method === 'POST') {
    return readJsonBody(req, res, function () {
      appsModule.unhideAllTiles(function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/tile-hiding' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      if (body && body.enabled && homeModule && homeModule.enabled()) {
        return send(res, 400, JSON.stringify({ ok: false, error: msg('srv.apps.tilesGlasshouseHome', 'Glasshouse Home hides apps itself: arrange them there') }));
      }
      appsModule.setTileHidingEnabled(body && body.enabled, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/services' && req.method === 'GET') {
    return servicesModule.getServices(function (d) { send(res, 200, JSON.stringify(d)); });
  }

  // Home Assistant voice: the key filter's press and release of a key set to it (lib/havoice).
  // The Home Assistant tab's Voice section.
  if (pathname === '/api/havoice/settings' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return haVoiceModule.status(function (st) {
      st.writable = !!config.allowControl;
      send(res, 200, JSON.stringify(st));
    });
  }
  if (pathname === '/api/havoice/settings' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      function done(r) { send(res, r && r.ok ? 200 : 400, JSON.stringify(r)); }
      if (body && typeof body.on === 'boolean') return haVoiceModule.setOn(body.on, done);
      if (body && typeof body.pipeline === 'string') return haVoiceModule.setPipeline(body.pipeline, done);
      if (body && typeof body.mediaPlayer === 'string') return haVoiceModule.setMediaPlayer(body.mediaPlayer, done);
      if (body && typeof body.briefCard === 'boolean') return haVoiceModule.setBriefCard(body.briefCard, done);
      done({ ok: false, error: 'on, pipeline, mediaPlayer or briefCard expected' });
    });
  }
  // A key the sound system's volume bar took on webOS 11, sent on to the app under it (lib/volumeoverlay).
  if (pathname === '/api/volumeoverlay/key' && req.method === 'POST') {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      volumeOverlayModule.passKey(body && body.keyCode, function (r) { send(res, 200, JSON.stringify(r)); });
    });
  }
  // Glasshouse Home's input asking for Home, as the TV starts or brings it to the front (lib/homeinput).
  if (pathname === '/api/home/from-input' && req.method === 'POST') {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    if (!homeModule) return send(res, 200, JSON.stringify({ ok: false, off: true }));
    return readJsonBody(req, res, function () {
      homeModule.openFromInput(function (r) { send(res, 200, JSON.stringify(r)); });
    });
  }
  // The voice card's state, for the input bar's app that draws it where the key filter cannot (webOS 4).
  if (pathname === '/api/havoice/card' && req.method === 'GET') {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return send(res, 200, JSON.stringify(haVoiceModule.cardState()));
  }
  if (pathname === '/api/havoice' && req.method === 'POST') {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      var done = function (r) { send(res, r && r.ok ? 200 : 400, JSON.stringify(r)); };
      if (body && typeof body.press === 'number') return haVoiceModule.press(body.press, done);
      if (body && typeof body.release === 'number') return haVoiceModule.release(body.release, done);
      send(res, 400, JSON.stringify({ ok: false, error: 'press or release expected' }));
    });
  }

  if (pathname === '/api/services/toggle' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      servicesModule.toggleService(body && body.id, !!(body && body.disabled), function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/homescreen/banner' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (!postGuard(req, res, 'image/jpeg', true)) return;
    if (!homeScreenModule) return refuseUpload(req, res, 'home screen module unavailable', 503);
    return homeScreenModule.uploadBanner(req, function (r) {
      if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
      send(res, 200, JSON.stringify(r));
    });
  }

  if (pathname === '/api/homescreen' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!homeScreenModule) return send(res, 503, JSON.stringify({ ok: false, error: 'home screen module unavailable' }));
      function done(r) { send(res, r && r.ok ? 200 : 400, JSON.stringify(r)); }
      body = body || {};
      if (typeof body.allow === 'boolean') {
        var allowHome = body.allow;
        return writeSettings({ allowHomeLayout: allowHome }, function (err) {
          if (err) return done({ ok: false, error: 'could not save setting: ' + err.message });
          config.allowHomeLayout = allowHome;
          homeScreenModule.allowChanged(allowHome, done);
        });
      }
      if (body.restore === true) return homeScreenModule.restore(done);
      if (typeof body.part === 'string') return homeScreenModule.setPart(body.part, !!body.shown, done);
      if (typeof body.banner === 'string') return homeScreenModule.setBanner(body.banner, done);
      if (typeof body.input === 'string') return homeScreenModule.setInput(body.input, !!body.onHome, done);
      done({ ok: false, error: 'part, banner, input or restore expected' });
    });
  }

  // The question app (lib/ask.js), only from the TV and only with the
  // question's token. The card is worded in the TV's language: it shows over
  // the picture, not on a dashboard that says which it wants.
  if ((pathname === '/api/ask/current' || pathname === '/api/ask/answer' || pathname === '/api/ask/progress') && askModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'only from the TV' }));
    if (pathname === '/api/ask/current' || pathname === '/api/ask/progress') {
      var askLang = tvLang();
      if (askLang) /** @type {any} */ (res).glasshouseLang = askLang;
      var askToken = String((u.query || {}).token || '');
      if (pathname === '/api/ask/progress') {
        return send(res, 200, JSON.stringify({ ok: true, progress: askModule.progressFor(askToken) }));
      }
      return send(res, 200, JSON.stringify({ ok: true, question: askModule.current(askToken) }));
    }
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
    return readJsonBody(req, res, function (body) {
      var answerToken = String(body.token || '');
      var taken = askModule.answer(answerToken, String(body.choice || ''), String(body.how || ''));
      // The answer set something going that the card follows.
      send(res, 200, JSON.stringify({ ok: true, taken: taken, progress: !!askModule.progressFor(answerToken) }));
    });
  }

  // DLNA MediaRenderer (lib/dlna-renderer.js): player endpoints are TV-only;
  // status and config are for the Audio tab.
  if (pathname.indexOf('/api/dlna/') === 0 && dlnaRendererModule) {
    if (pathname === '/api/dlna/player') {
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'only from the TV' }));
      return send(res, 200, JSON.stringify(dlnaRendererModule.playerState()));
    }
    if (pathname === '/api/dlna/art') {
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'only from the TV' }));
      return dlnaRendererModule.proxyArt(req, res);
    }
    if (pathname === '/api/dlna/report' && req.method === 'POST') {
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'only from the TV' }));
      return readJsonBody(req, res, function (body) {
        send(res, 200, JSON.stringify(dlnaRendererModule.report(body)));
      });
    }
    if (pathname === '/api/dlna/status') {
      if (!authed(u.query, req) && !fromTV(req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
      return send(res, 200, JSON.stringify({ ok: true, status: dlnaRendererModule.status(), writable: !!config.allowControl }));
    }
    if (pathname === '/api/dlna/config' && req.method === 'POST') {
      if (!authed(u.query, req) && !fromTV(req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
      if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: 'control disabled' }));
      var dorigin = req.headers.origin;
      if (dorigin && String(dorigin).replace(/^https?:\/\//, '') !== String(req.headers.host || '')) {
        return send(res, 403, JSON.stringify({ ok: false, error: 'cross-origin request refused' }));
      }
      return readJsonBody(req, res, function (body) {
        dlnaRendererModule.configure(body || {}, function (st) {
          send(res, 200, JSON.stringify({ ok: true, status: st }));
        });
      });
    }
  }

  // The camera app (lib/hacamera.js), only from the TV and only with the
  // card's token. The stream is Home Assistant's, asked for with the token
  // in config.json, which the page never sees.
  if (pathname.indexOf('/api/hacamera/') === 0 && haCameraModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'only from the TV' }));
    // A file of the HLS stream, asked for by the TV's player with the card's
    // token in the path, as the playlists name their files relative to it.
    var hlsPath = /^\/api\/hacamera\/hls\/([0-9a-f]+)\/(.+)$/.exec(pathname);
    if (hlsPath) {
      var hlsFolder = haCameraModule.hlsFor(hlsPath[1]);
      if (!hlsFolder || !haEntityModule) return send(res, 404, JSON.stringify({ ok: false, error: 'no stream for this card' }));
      // Once a card, the first segment the player takes: the video runs.
      if (/^segment\//.test(hlsPath[2]) && haCameraModule.firstSegment(hlsPath[1])) {
        console.log('hacamera: ' + haCameraModule.cameraFor(hlsPath[1]) + ': playing Home Assistant\'s HLS video');
      }
      return haEntityModule.relayHls(hlsFolder, hlsPath[2], u.query || {}, req, res);
    }
    var camToken = String((u.query || {}).token || '');
    if (pathname === '/api/hacamera/current') {
      return send(res, 200, JSON.stringify({ ok: true, card: haCameraModule.current(camToken) }));
    }
    if (pathname === '/api/hacamera/stream') {
      var camEntity = haCameraModule.cameraFor(camToken);
      if (!camEntity) return send(res, 404, JSON.stringify({ ok: false, error: 'no camera for this card' }));
      if (!haEntityModule) return send(res, 503, JSON.stringify({ ok: false, error: 'Home Assistant API not set up' }));
      // Ended with its card, should the page be slow to close.
      var camWatch = setInterval(function () {
        if (haCameraModule.cameraFor(camToken) !== camEntity) { clearInterval(camWatch); res.end(); }
      }, 2000);
      res.on('close', function () { clearInterval(camWatch); });
      res.on('finish', function () { clearInterval(camWatch); });
      return haEntityModule.streamCamera(camEntity, req, res, function (err) {
        if (err) { clearInterval(camWatch); console.log('hacamera: ' + camEntity + ': ' + err); }
      }, function () {
        haCameraModule.noteMjpegFrame(camToken);
      });
    }
    // Home Assistant's HLS stream of the card's camera, the page's video once
    // it runs. The address handed back is this server's, under the card's token.
    if (pathname === '/api/hacamera/hls-start') {
      var hlsEntity = haCameraModule.cameraFor(camToken);
      if (!hlsEntity || !haEntityModule) return send(res, 200, JSON.stringify({ ok: false }));
      return haEntityModule.cameraHls(hlsEntity, function (err, folder) {
        if (err || haCameraModule.cameraFor(camToken) !== hlsEntity) {
          if (err) console.log('hacamera: ' + hlsEntity + ': no HLS stream: ' + err);
          return send(res, 200, JSON.stringify({ ok: false }));
        }
        haCameraModule.setHls(camToken, folder);
        console.log('hacamera: ' + hlsEntity + ': Home Assistant started its HLS stream');
        send(res, 200, JSON.stringify({ ok: true, url: '/api/hacamera/hls/' + camToken + '/master_playlist.m3u8' }));
      });
    }
    // How Home Assistant can play the card's camera: a camera it offers
    // WebRTC for plays that way first, as on its dashboard.
    if (pathname === '/api/hacamera/stream-types') {
      var typesEntity = haCameraModule.cameraFor(camToken);
      if (!typesEntity || !haEntityModule) return send(res, 200, JSON.stringify({ ok: false }));
      return haEntityModule.cameraStreamTypes(typesEntity, function (err, types) {
        if (err) console.log('hacamera: ' + typesEntity + ': no stream types: ' + err);
        send(res, 200, JSON.stringify(err ? { ok: false } : { ok: true, types: types }));
      });
    }
    // WebRTC, for a camera Home Assistant has no HLS stream for (a Ring live
    // view) or offers WebRTC for: the ICE servers, the page's offer, its
    // candidates, and a poll for Home Assistant's answer and candidates.
    if (pathname === '/api/hacamera/webrtc-config') {
      var cfgEntity = haCameraModule.cameraFor(camToken);
      if (!cfgEntity || !haEntityModule) return send(res, 200, JSON.stringify({ ok: false }));
      return haEntityModule.cameraWebRtcConfig(cfgEntity, function (err, result) {
        if (err) console.log('hacamera: ' + cfgEntity + ': no WebRTC client config: ' + err);
        send(res, 200, JSON.stringify(err ? { ok: false, error: err } : { ok: true, config: result || {} }));
      });
    }
    if (pathname === '/api/hacamera/webrtc-offer') {
      if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
      return readJsonBody(req, res, function (body) {
        var offerToken = String(body.token || '');
        var offerEntity = haCameraModule.cameraFor(offerToken);
        if (!offerEntity || !haEntityModule || typeof body.offer !== 'string') return send(res, 200, JSON.stringify({ ok: false }));
        var rtc = haCameraModule.startWebRtc(offerToken, function (onEvent) {
          return haEntityModule.cameraWebRtc(offerEntity, body.offer, onEvent);
        });
        console.log('hacamera: ' + offerEntity + ': WebRTC offer sent to Home Assistant');
        send(res, 200, JSON.stringify({ ok: !!rtc }));
      });
    }
    if (pathname === '/api/hacamera/webrtc-candidate') {
      if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
      return readJsonBody(req, res, function (body) {
        var candToken = String(body.token || '');
        var candRtc = haCameraModule.webRtcFor(candToken);
        var candEntity = haCameraModule.cameraFor(candToken);
        if (!candRtc || !body.candidate || typeof body.candidate !== 'object') return send(res, 200, JSON.stringify({ ok: false }));
        var sendIt = function () { haEntityModule.cameraWebRtcCandidate(candEntity, candRtc.sessionId, body.candidate); };
        if (candRtc.sessionId) sendIt(); else candRtc.early.push(sendIt);
        send(res, 200, JSON.stringify({ ok: true }));
      });
    }
    // Long poll: the events from 'from' on, or waits up to 10 s for one.
    if (pathname === '/api/hacamera/webrtc-events') {
      var evRtc = haCameraModule.webRtcFor(camToken);
      if (!evRtc) return send(res, 200, JSON.stringify({ ok: false, ended: true }));
      var from = Math.max(0, parseInt((u.query || {}).from, 10) || 0);
      var answered = false;
      var answerEvents = function () {
        if (answered) return;
        answered = true;
        send(res, 200, JSON.stringify({ ok: true, events: evRtc.events.slice(from), next: evRtc.events.length,
          ended: haCameraModule.webRtcFor(camToken) !== evRtc }));
      };
      if (evRtc.events.length > from) return answerEvents();
      var evTimer = setTimeout(answerEvents, 10000);
      return evRtc.waiting.push(function () { clearTimeout(evTimer); answerEvents(); });
    }
    if (pathname === '/api/hacamera/restart') {
      if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
      return readJsonBody(req, res, function (body) {
        send(res, 200, JSON.stringify({ ok: haCameraModule.restart(String(body.token || '')) }));
      });
    }
    if (pathname === '/api/hacamera/answer') {
      if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
      return readJsonBody(req, res, function (body) {
        var taken = haCameraModule.answer(String(body.token || ''), String(body.choice || ''), String(body.how || ''));
        send(res, 200, JSON.stringify({ ok: true, taken: taken }));
      });
    }
  }

  if (pathname.indexOf('/api/home/') === 0 || pathname === '/api/home') {
    if (homeModule) return handleHomeRoute(req, res, u, pathname);
  }

  if (pathname.indexOf('/api/iptv/') === 0 && iptvModule) return handleIptvRoute(req, res, u, pathname);

  if (pathname === '/api/quickaccess' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!quickAccessModule) return send(res, 503, JSON.stringify({ ok: false, error: 'quick access module unavailable' }));
      var reply = function (r) { send(res, r && r.ok ? 200 : 400, JSON.stringify(r)); };
      // { key, lg: true }: the key as LG has it (#1539).
      if (body && body.lg === true) return quickAccessModule.resetQuickAccess(body.key, reply);
      quickAccessModule.setQuickAccess(body && body.key, body && body.id, reply);
    });
  }

  if (pathname === '/api/remote/available' && req.method === 'GET') {
    var remoteAvailable = function (available) {
      send(res, 200, JSON.stringify({ ok: true, available: available }));
    };
    var checkRemoteKeys = function () {
      if (!remoteKeysModule) return remoteAvailable(false);
      remoteKeysModule.isSupported(remoteAvailable);
    };
    if (!quickAccessModule) return checkRemoteKeys();
    return quickAccessModule.isSupported(function (supported) {
      if (supported) return remoteAvailable(true);
      checkRemoteKeys();
    });
  }

  // What the remote's keys do, on its own for the Home tab's Guide button choice.
  // The LG remotes in use with this TV, for the Remote tab.
  if (pathname === '/api/remotes' && req.method === 'GET') {
    if (!remoteDetectModule) return send(res, 200, JSON.stringify({ ok: true, remotes: [], devices: [] }));
    return remoteDetectModule.detect(function (r) {
      send(res, 200, JSON.stringify({ ok: true, remotes: r.remotes, devices: r.devices }));
    }, req.url.indexOf('fresh=1') !== -1);
  }
  if (pathname === '/api/remotekeys' && req.method === 'GET') {
    if (!remoteKeysModule) return send(res, 200, JSON.stringify({ ok: true, supported: false }));
    return remoteKeysModule.getRemoteKeys(function (rk) {
      // Whether a key can be set, so a page that asks for the keys alone still
      // knows if the tiles should be live.
      if (rk) rk.writable = !!config.allowControl;
      send(res, 200, JSON.stringify(rk || { ok: true, supported: false }));
    });
  }
  // The bar's page asks for it while a Brightness key is held.
  if (pathname === '/api/remotekeys/brightness' && req.method === 'GET') {
    if (!remoteKeysModule) return send(res, 200, JSON.stringify({ ok: false }));
    return remoteKeysModule.getBrightness(function (r) { send(res, 200, JSON.stringify(r)); });
  }
  if (pathname === '/api/remotekeys' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!remoteKeysModule) return send(res, 503, JSON.stringify({ ok: false, error: 'remote keys module unavailable' }));
      if (body && body.brightnessStep !== undefined) {
        return remoteKeysModule.setBrightnessStep(body.brightnessStep, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.brightnessBarStyle !== undefined) {
        return remoteKeysModule.setBrightnessBarStyle(body.brightnessBarStyle, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.volumeStyle !== undefined) {
        return remoteKeysModule.setVolumeStyle(body.volumeStyle, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.volumeHdrDim !== undefined) {
        return remoteKeysModule.setVolumeHdrDim(body.volumeHdrDim, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.speakerVolumeBar !== undefined) {
        return remoteKeysModule.setSpeakerVolumeBar(body.speakerVolumeBar, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.remotes !== undefined) {
        return remoteKeysModule.setRemoteSelection(body.remotes && body.remotes.mode, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      remoteKeysModule.setRemoteKey(body && body.key, body && body.action, body && body.id, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/preload/toggle' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!preloadModule) return send(res, 503, JSON.stringify({ ok: false, error: 'preload module unavailable' }));
      preloadModule.setPreloadOff(body && body.id, !!(body && body.off), function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/appdns' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!appDnsModule) return send(res, 503, JSON.stringify({ ok: false, error: 'per-app DNS unavailable' }));
      appDnsModule.setAppDns(body && body.id, body && body.servers, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  // While switched off the endpoint does not exist: it falls through to the 404.
  if (pathname === '/api/prometheus/metrics' && prometheusEnabled()) {
    return telemetryModule.collectStats(function (s) {
      var forwarded = syslogModule ? syslogModule.getCounters() : null;
      var clock = ntpModule ? ntpModule.getStatus() : null;
      var watched = historyModule && historyModule.status().running ? historyModule.totals() : null;
      send(res, 200, prometheusModule.render(s, versionStr, forwarded, clock, watched), 'text/plain; version=0.0.4; charset=utf-8');
    });
  }

  // The sound output's levels, for the Music Highway screen saver, which
  // asks several times a second while it shows.
  if (pathname === '/api/audio/levels' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (!audioLevelsModule) return send(res, 503, JSON.stringify({ ok: false, error: 'audio levels not available' }));
    return send(res, 200, JSON.stringify(audioLevelsModule.read()));
  }

  if (pathname === '/api/stats') {
    return telemetryModule.collectStats(function (s) {
      // PicCap's capture and Hue Sync's streaming, where installed, for the
      // Ambient Light tab.
      piccapStatusFn(function (pc) {
        huesyncStatusFn(function (hs) {
          var keyboardUp = keyboardUpFn();
          // Network device scans, Glasshouse's beside LG's Auto device detection: on unless held down.
          var scans = servicesModule && servicesModule.available('iconnectivity') ? !servicesModule.isDisabled('iconnectivity') : undefined;
          if (!pc && !hs && !clockModule && keyboardUp === null && scans === undefined && u.query.with !== 'settings') {
            return send(res, 200, JSON.stringify(readOnly ? withoutNetworkIdentity(s) : s));
          }
          // Copied, since s is telemetry's cache.
          var copy = {};
          for (var k in s) copy[k] = s[k];
          if (clockModule) copy.clockHour12 = clockHour12();
          if (pc) { pc.writable = config.allowControl === true; copy.piccapCapture = pc; }
          if (hs) { hs.writable = config.allowControl === true; copy.huesyncStreaming = hs; }
          if (scans !== undefined) copy.deviceScans = scans;
          // For the Control tab's keyboard box.
          if (keyboardUp !== null) copy.keyboardUp = keyboardUp;
          if (u.query.with !== 'settings') {
            return send(res, 200, JSON.stringify(readOnly ? withoutNetworkIdentity(copy) : copy));
          }
          // The TV dashboard's System page, which reads one endpoint, also
          // lists the sound and SIMPLINK settings.
          lgSettingsModule.collect(['sound', 'hdmi', 'devices'], function (ls) {
            copy.lgSettings = ls.rows;
            send(res, 200, JSON.stringify(readOnly ? withoutNetworkIdentity(copy) : copy));
          });
        });
      });
    });
  }

  /* Reports what is known, and never checks on its own: the dashboard polls
     this, and a poll that reached GitHub would be a request per viewer. */
  if (pathname === '/api/update') {
    return send(res, 200, JSON.stringify(updateSummary()));
  }

  if (pathname === '/api/settings' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return send(res, 200, JSON.stringify(getSettingsPayload()));
  }

  // The apps a restored backup listed that this TV still lacks, for the Apps tab.
  if (pathname === '/api/backup/apps' && req.method === 'GET' && backupModule) {
    return backupModule.pendingApps(function (apps) { send(res, 200, JSON.stringify({ ok: true, apps: apps })); });
  }
  if (pathname === '/api/backup/apps/clear' && req.method === 'POST' && backupModule) {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    backupModule.clearPendingApps();
    return send(res, 200, JSON.stringify({ ok: true, apps: [] }));
  }

  // A daily backup kept on the TV, by name, saved by the browser as a file.
  if (pathname === '/api/backup/saved' && req.method === 'GET' && backupModule) {
    var savedBackup = backupModule.readSaved(String(u.query.name || ''));
    if (savedBackup === null) return send(res, 404, JSON.stringify({ ok: false, error: 'no such backup' }));
    return send(res, 200, savedBackup);
  }

  // A backup of the TV's settings, saved by the browser as a file.
  if (pathname === '/api/backup' && req.method === 'GET' && backupModule) {
    return backupModule.create(function (b) { send(res, 200, JSON.stringify(b)); });
  }

  /*
   * Restoring one changes LG's settings, so it is held to what saving the
   * dashboard's settings is: controls on, JSON, and from this origin.
   */
  if (pathname === '/api/backup' && req.method === 'POST' && backupModule) {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (String(req.headers['content-type'] || '').toLowerCase().indexOf('application/json') !== 0) {
      return send(res, 415, JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
    }
    var borigin = req.headers.origin;
    if (borigin && String(borigin).replace(/^https?:\/\//, '') !== String(req.headers.host || '')) {
      return send(res, 403, JSON.stringify({ ok: false, error: 'cross-origin request refused' }));
    }
    var bbody = '';
    req.on('data', function (d) {
      bbody += d;
      if (bbody.length > 65536) req.destroy();
    });
    req.on('end', function () {
      var b = null;
      try { b = JSON.parse(bbody); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      if (installBusyRefusal(res)) return;
      backupModule.restore(b, function (r) {
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        if (r.restart) restartSoon(250, 'backup');
      });
    });
    return;
  }

  if (pathname === '/api/settings' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    var sctype = String(req.headers['content-type'] || '').toLowerCase();
    if (sctype.indexOf('application/json') !== 0) {
      return send(res, 415, JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
    }
    var sorigin = req.headers.origin;
    if (sorigin && String(sorigin).replace(/^https?:\/\//, '') !== String(req.headers.host || '')) {
      return send(res, 403, JSON.stringify({ ok: false, error: 'cross-origin request refused' }));
    }
    var sbody = '';
    req.on('data', function (d) {
      sbody += d;
      if (sbody.length > 8192) req.destroy();
    });
    req.on('end', function () {
      var j = null;
      try { j = JSON.parse(sbody); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      var v = validateSettings(j);
      if (v.errors.length) {
        return send(res, 400, JSON.stringify({ ok: false, error: v.errors.join('; ') }));
      }
      if (installBusyRefusal(res)) return;
      writeSettings(v.value, function (err) {
        if (err) {
          return send(res, 500, JSON.stringify({ ok: false, error: 'could not write ' + configFilePath + ': ' + err.message }));
        }
        applyHaConfig(v.value.homeAssistant);
        console.log('config: saved to ' + configFilePath + ', restarting to apply');
        send(res, 200, JSON.stringify({ ok: true, restarting: true }));
        restartSoon(250, 'settings');
      });
    });
    return;
  }

  if (pathname === '/api/control' && req.method === 'POST') {
    if (!postGuard(req, res, 'application/json', false)) return;
    var body = '';
    req.on('data', function (d) {
      body += d;
      if (body.length > 4096) req.destroy();   // do not buffer junk
    });
    req.on('end', function () {
      var j = null;
      try { j = JSON.parse(body); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      if (!j || typeof j !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      // A command from the dashboard is someone using the TV.
      if (idlePowerOffModule) idlePowerOffModule.used();
      doControl(j.action, j.value, function (r) { send(res, 200, JSON.stringify(r)); });
    });
    return;
  }

  send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
}

function init(opts) {
  opts = opts || {};
  if (opts.config) config = opts.config;
  if (opts.configFile) configFilePath = opts.configFile;
  if (opts.controls) controlsModule = opts.controls;
  if (opts.pointer) pointerModule = opts.pointer;
  if (opts.telemetry) telemetryModule = opts.telemetry;
  if (opts.oled) oledModule = opts.oled;
  if (opts.privacy) privacyModule = opts.privacy;
  if (opts.localConnectivity) localConnectivityModule = opts.localConnectivity;
  if (opts.lgSettings) lgSettingsModule = opts.lgSettings;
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
  if (opts.quickAccess) quickAccessModule = opts.quickAccess;
  if (opts.remoteKeys) remoteKeysModule = opts.remoteKeys;
  if (opts.remoteDetect) remoteDetectModule = opts.remoteDetect;
  if (opts.soundbar) soundbar = opts.soundbar;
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
  if (opts.haEntity) haEntityModule = opts.haEntity;
  if (opts.haBar) haBarModule = opts.haBar;
  if (opts.settingsBar) settingsBarModule = opts.settingsBar;
  if (opts.recommended) recommendedModule = opts.recommended;
  if (opts.inputBar) inputBarModule = opts.inputBar;
  if (opts.inputBanner) inputBannerModule = opts.inputBanner;
  if (opts.ask) askModule = opts.ask;
  if (opts.haCamera) haCameraModule = opts.haCamera;
  if (opts.dlnaRenderer) dlnaRendererModule = opts.dlnaRenderer;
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
  if (opts.backup) backupModule = opts.backup;
  if (opts.fromHomebrewChannel) fromHbcFn = opts.fromHomebrewChannel;
  if (opts.tileHidingOff) tileHidingOffMsg = opts.tileHidingOff;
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
  loadUI: loadUI,
  inlineUI: inlineUI,
  updateSummary: updateSummary,
  missingAssetsPage: missingAssetsPage,
  parseUrl: parseUrl,
  MIME: MIME
};
