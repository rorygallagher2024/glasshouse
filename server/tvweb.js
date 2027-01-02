/*
 * tvweb.js - on-TV monitor + control web server for a rooted LG webOS TV.
 * Verified on OLED65B8SLC / webOS 4.4.3.
 *
 * IMPORTANT: the TV ships node v0.12.2 (2015). This file must stay ES5 -
 * no arrow functions, no const/let, no template literals, no async/await,
 * no Object.assign; scripts/check-es5.py enforces it. The dashboard in
 * assets/ui.html is NOT restricted: it runs in a browser, not on the TV.
 *
 * Run:  node tvweb.js
 */

/*
 * Bump on release, and tag the release to match: the dashboard turns this into
 * a link to /releases/tag/v<version>, so a value with no tag behind it gives a
 * 404 rather than a wrong page.
 *
 * Keep it near the top. The updater already installed on a TV reads only the
 * first 4096 bytes of a downloaded tvweb.js for this line (up to 0.82.2), and
 * refuses a release where it is further down (#586).
 */
var TVWEB_VERSION = '0.206.0';

var http = require('http');
var fs = require('fs');
var toInt = require('./lib/util').toInt;
var readTrimmed = require('./lib/util').readTrimmed;
var readJson = require('./lib/util').readJson;
var writeJsonAtomic = require('./lib/util').writeJsonAtomic;
var existsQuiet = require('./lib/util').existsQuiet;
var browsers = require('./lib/browsers');
var listenDualStack = require('./lib/util').listenDualStack;
var hostPort = require('./lib/util').hostPort;
var url = require('url');
var net = require('net');
var tls = require('tls');
var child_process = require('child_process');
var os = require('os');
var crypto = require('crypto');
var path = require('path');
var execFile = require('./lib/children').execFile;
var zlib = require('zlib');
var MiniMQTT = require('./lib/mqtt');
var ha = require('./lib/ha');
var updater = require('./lib/updater');
var fetchLib = require('./lib/fetch');
var children = require('./lib/children');
var repo = require('./lib/repo');
var catalogModule = require('./lib/catalog');
var addons = require('./lib/addons');
var installer = require('./lib/installer');
var privacy = require('./lib/privacy');
var devtools = require('./lib/devtools');
var oled = require('./lib/oled');
var screensavers = require('./lib/screensavers');
var audioLevels = require('./lib/audiolevels');
var haEntity = require('./lib/haentity');
var idlesaver = require('./lib/idlesaver');
var nosignal = require('./lib/nosignal');
var appsModule = require('./lib/apps');
var appSize = require('./lib/appsize');
var pushedApps = require('./lib/pushedapps');
var btStandby = require('./lib/btstandby');
var usbPower = require('./lib/usbpower');
var fastScreen = require('./lib/fastscreen');
var fullscreen = require('./lib/fullscreen');
var evenRate = require('./lib/evenrate');
var previewMute = require('./lib/preview-mute');
var tunerSubtitles = require('./lib/tuner-subtitles');
var inputType = require('./lib/inputtype');
var signin = require('./lib/signin');
var iconServer = require('./lib/iconserver');
var samrescan = require('./lib/samrescan');
var servicesModule = require('./lib/services');
var haVoice = require('./lib/havoice');
var tvSpeaker = require('./lib/tvspeaker');
var chime = require('./lib/chime');
var nowPlaying = require('./lib/nowplaying');
var preload = require('./lib/preload');
var appDns = require('./lib/appdns');
var appVpn = require('./lib/appvpn');
var networkManager = require('./lib/network');
var appHosts = require('./lib/apphosts');
var localConnectivity = require('./lib/local-connectivity');
var doh = require('./lib/doh');
var quickAccess = require('./lib/quickaccess');
var remoteKeys = require('./lib/remotekeys');
var cecVolume = require('./lib/cecvolume');
var cecDevice = require('./lib/cecdevice');
var receiverLevel = require('./lib/receiverlevel');
var speakerBar = require('./lib/speakerbar');
var networkVolume = require('./lib/networkvolume');
var volumeOverlay = require('./lib/volumeoverlay');
/** @type {typeof import('./lib/tvvolume')} */
var tvVolume = require('./lib/tvvolume');
var inputBar = require('./lib/inputbar');
var askQuestion = require('./lib/ask');
var haCamera = require('./lib/hacamera');
var updateAsk = require('./lib/updateask');
var autoUpdate = require('./lib/autoupdate');
var sideload = require('./lib/sideload');
var inputBanner = require('./lib/inputbanner');
var switchOff = require('./lib/switchoff');
var inputApps = require('./lib/inputapps');
var compat = require('./lib/compat');

/*
 * This TV, for lib/compat's table and the report links it gives where a
 * feature is untried here. The model reads "webOS TV" until it is detected.
 */
function compatTv() {
  var dev = CONFIG.device || {};
  return {
    webos: telemetry.detectWebosVersion(),
    model: dev.model && dev.model !== 'webOS TV' ? dev.model : null,
    firmware: dev.sw_version || null,
    glasshouse: TVWEB_DISPLAY_VERSION
  };
}
var homebar = require('./lib/homebar');
var barPress = require('./lib/barpress');
var haBar = require('./lib/habar');
var settingsBar = require('./lib/settingsbar');
var overlayRetire = require('./lib/overlay-retire');
var recommended = require('./lib/recommended');
var clockFormat = require('./lib/clock');
var homeScreen = require('./lib/homescreen');
/*
 * Glasshouse Home is loaded apart from the rest: one of its files missing from
 * /var/lib/tvweb stopped the whole server starting, the dashboard and MQTT
 * with it (#865). Without it the server runs with LG's Home.
 */
/** @type {typeof import('./lib/home')} */
var glasshouseHome = null;
/** @type {typeof import('./lib/home-picture')} */
var homePicture = null;
/** @type {typeof import('./lib/home-launcher')} */
var homeLauncher = null;
// IPTV on Glasshouse Home (lib/iptv): where Home runs, and nowhere else.
/** @type {ReturnType<typeof import('./lib/iptv-idle').open>} */
var iptv = null;
var iptvLineupChanged = function () { mqttBridge.onIptvLineupChanged(); };
var iptvFrontChanged = function () { mqttBridge.onIptvFrontChanged(); };
try {
  glasshouseHome = require('./lib/home');
  homePicture = require('./lib/home-picture');
  homeLauncher = require('./lib/home-launcher');
  iptv = require('./lib/iptv-idle').open(__dirname);
} catch (e) {
  glasshouseHome = null;
  homePicture = null;
  homeLauncher = null;
  iptv = null;
  console.error('home: Glasshouse Home could not be loaded, running without it: ' + e.message);
}
var telemetry = require('./lib/telemetry');
var signal = require('./lib/signal');
var scopes = require('./lib/scopes');
var controls = require('./lib/controls');
var pointer = require('./lib/pointer');
var routes = require('./lib/routes');
var prometheus = require('./lib/prometheus');
var stateModule = require('./lib/state');
var mqttStateModule = require('./lib/mqtt-state');
var mqttBridge = require('./lib/mqtt-bridge');
var reconnectStatus = require('./lib/reconnect-status');
var topics = require('./lib/topics');
var notifications = require('./lib/notifications');
var lunaTransport = require('./lib/luna');
var say = require('./lib/say');
var lgSettings = require('./lib/lgsettings');
var soundKey = require('./lib/soundkey');
var savedPictures = require('./lib/saved-pictures');
var testCards = require('./lib/testcards');
var pictureTimes = require('./lib/picture-times');
var bootHook = require('./lib/boothook');
var game = require('./lib/game');
var piccapTransport = require('./lib/piccap');
var audioCapabilities = require('./lib/audio');
var btAudio = require('./lib/btaudio');
var huesyncTransport = require('./lib/huesync');
var remotebuttons = require('./lib/remotebuttons');
var homerelay = require('./lib/homerelay');
var remoteDetect = require('./lib/remotedetect');
var logsModule = require('./lib/logs');
var syslogForwarder = require('./lib/syslog');
var ntpClient = require('./lib/ntp');
var history = require('./lib/history');
var perfHistory = require('./lib/perfhistory');
var storageScan = require('./lib/storagescan');
var sysinfo = require('./lib/sysinfo');
var screenColour = require('./lib/screencolour');
var sshKeys = require('./lib/sshkeys');
var screentime = require('./lib/screentime');
var saverPowerOff = require('./lib/saverpoweroff');
var idlePowerOff = require('./lib/idlepoweroff');
var muteDim = require('./lib/mutedim');
var remoteBattery = require('./lib/remotebattery');
var backup = require('./lib/backup');
var backupParts = require('./lib/backup-parts');
var resettime = require('./lib/resettime');
var power = require('./lib/power');
var names = require('./lib/names');
var shotAccess = require('./lib/shotaccess');
var screenshots = require('./lib/screenshots');
var msg = say.msg;
var luna = lunaTransport.call;

var _origLog = console.log;
var _origWarn = console.warn || console.log;
var _origErr = console.error;
var _origDbg = console.debug || console.log;

function getActiveLogLevel() {
  if (process.env.TVWEB_LOG_LEVEL) return process.env.TVWEB_LOG_LEVEL;
  if (typeof CONFIG !== 'undefined' && CONFIG && CONFIG.logging && CONFIG.logging.level) {
    return CONFIG.logging.level;
  }
  return 'info';
}

function logStamp(fn, levelTag, args) {
  var activeLevel = levelTag === 'DBG' && logsModule.debugRemaining(Date.now()) ? 'debug' : getActiveLogLevel();
  if (!logsModule.shouldLog(levelTag, activeLevel)) {
    return;
  }
  var iso = new Date().toISOString();
  var up = typeof os.uptime === 'function' ? os.uptime().toFixed(3) : null;
  var pfx = iso + (up !== null ? ' [' + up + ']' : '') + ' [' + levelTag + ']';
  var a = Array.prototype.slice.call(args);
  if (a.length > 0 && typeof a[0] === 'string') {
    a[0] = pfx + ' ' + a[0];
  } else {
    a.unshift(pfx);
  }
  fn.apply(console, a);
}
console.log = function () { logStamp(_origLog, 'INFO', arguments); };
console.warn = function () { logStamp(_origWarn, 'WARN', arguments); };
console.error = function () { logStamp(_origErr, 'ERR', arguments); };
console.debug = function () { logStamp(_origDbg, 'DBG', arguments); };

if (typeof process !== 'undefined' && process.on) {
  process.on('uncaughtException', function (err) {
    try {
      var lines = logsModule.formatFatalError(err);
      for (var i = 0; i < lines.length; i++) {
        console.error(lines[i]);
      }
    } catch (e) {
      _origErr.call(console, 'fatal: crash handler error: ' + (e && e.message));
    }
    process.exit(1);
  });
  if (typeof process.on === 'function') {
    process.on('unhandledRejection', function (reason) {
      try {
        var lines = logsModule.formatFatalError(reason);
        for (var i = 0; i < lines.length; i++) {
          console.error(lines[i]);
        }
      } catch (e) {}
    });
  }
}

// What a person is shown: the same, plus the commit when deploy.sh installed it
// from a git clone. Anything that compares versions uses TVWEB_VERSION.
var TVWEB_DISPLAY_VERSION = updater.displayVersion(TVWEB_VERSION, __dirname);

// ---------------------------------------------------------------- config
/** @type {any} */
var CONFIG = {
  // The dashboard. Turn this off if you drive everything from Home Assistant:
  // it is an unauthenticated control endpoint unless `token` is set, and an
  // MQTT-only install has no reason to expose one.  { "web": { "enabled": false } }
  web: { enabled: true },

  // Server logging verbosity: 'quiet', 'info' (default), or 'debug'.
  //   'quiet': suppress routine info logs; only log warnings and errors
  //   'info': standard operational logs
  //   'debug': verbose diagnostics and details
  logging: { level: 'info' },

  port: 8080,           // dashboard port
  host: '::',           // '0.0.0.0' for IPv4 only, '127.0.0.1' to keep it TV-local only

  // Anyone who can reach this port can use the controls below.
  allowControl: true,   // volume, screen off/on, input switching, toast

  // Power off / power on / reboot. On like the other controls: who on the
  // network can use any of them is decided by opening the dashboard to the
  // network in setup, and by `token`. { "allowPower": false } in config.json
  // hides and refuses them.
  allowPower: true,

  // Optional shared secret. If non-empty, every /api/ request must carry
  // ?k=<token>. Keeps casual LAN devices out.
  token: '',

  // A second token that may only read (GET/HEAD on a short list of /api/
  // paths): monitoring needs the TV's state, not its power switch. File-only,
  // like token, and ignored without one (normalizeReadToken).
  readToken: '',

  // Custom screen savers are held back on webOS 12 and later, where they are
  // untried (#366, #768). Set here or from the Server tab. It was named
  // allowOnWebos10 until 0.105, and migrateConfigFile() renames that.
  allowExperimentalScreensavers: false,
  // Every button on webOS 11, through the native key filter (lib/nativekeyfilter.js): false to leave the remote to LG.
  allowNativeKeyFilter: true,
  // Experimental: 120 frames a second, "all", or true without the pages (lib/fastscreen.js).
  screen120Hz: false,
  // The TV moved from 50 to 60 frames a second before a radio station's drawing (lib/evenrate.js).
  radio60Hz: false,
  // One-shot luna calls through LG's palmbus binding rather than a luna-send
  // process each (lib/palmbus.js): true or false, or null for the default,
  // on where lib/compat lists the TV's webOS version as tried.
  lunaViaPalmbus: null,
  pointer: { enabled: true, transport: 'websocket', updatesPerSecond: 120 },

  // Hiding built-in system tiles is experimental: restarting the app manager
  // mid-boot can lock up the display engine on some TVs, leaving the picture
  // black (#366). Off by default; set here or from the Server tab.
  allowTileHiding: false,

  // The web app debugger (port 9998) is closed to the network unless this is
  // set, for inspecting Homebrew apps with ares-inspect. File-only, like
  // `token`: it widens who can run code on the TV.
  allowNetworkDebugger: false,

  // Installed apps' icons, read-only and unauthenticated, at
  // http://<tv>:<port + 2>/icons/<appId>.png, for a launcher on another
  // device. Also switched from the MQTT tab.
  iconServer: false,

  // Nightly refresh reboot: align tvpowerd's 24-hour reboot with the nightly
  // power-down window to avoid the 4-hour drop to cold Power Off (#1288).
  nightlyRefresh: false,

  // For testing the first-run setup wizard UI without touching TV settings or restarting.
  emulateSetup: false,

  // PicCap is offered where it is installed; its Home Assistant entity is
  // switched off like any other.
  piccap: { pollIntervalMs: 30000 },

  // Hue Sync likewise: offered where its app is installed.
  huesync: { pollIntervalMs: 30000 },

  // Home Assistant & MQTT Integration
  mqtt: {
    // Off until a broker is configured. Shipping an address here would point
    // every install at whatever happens to be at that IP on the user's LAN.
    enabled: false,
    host: '',
    // null means "pick by transport": 1883 plain, 8883 with tls. A literal
    // 1883 here would survive the config merge and silently defeat that.
    port: null,
    // Encrypt the broker connection. Without this the username and password
    // cross the network in cleartext. Port defaults to 8883 when enabled.
    tls: false,
    tlsRejectUnauthorized: true,
    username: '',
    password: '',
    topicPrefix: 'lgtv',
    discoveryPrefix: 'homeassistant',
    telemetryIntervalMs: 10000,
    // A real media_player card, through a separate custom integration
    // (grzegorz914/homeassistant-mqtt-media-player) most owners do not have
    // installed - see docs/HOME-ASSISTANT.md. The MQTT tab's Media player switch.
    universalMediaPlayer: false,
    entities: {
      controls: true,
      oled: true,
      video: true,
      system: true,
      diagnostics: true,
      // The advanced settings categories stay off until turned on on the MQTT tab.
      picture_settings: false,
      sound_settings: false,
      input_settings: false,
      other_settings: false,
      disabled: []
    }
  },

  /*
   * Forwarding the logs the Tools tab shows to a syslog server, as RFC 5424
   * over UDP. Off while server is empty. hostname is what the TV sends as,
   * the device name when empty. sources takes 'system', 'glasshouse'
   * and 'kernel'; the kernel's means running dmesg every 30 seconds. redact
   * takes addresses, credentials and the like out, as the Tools tab's copy
   * and export do.
   */
  syslog: {
    server: '',
    port: 514,
    hostname: '',
    sources: ['system', 'glasshouse'],
    redact: true
  },

  /*
   * Setting the TV's clock from an NTP server, hourly and when the TV switches
   * on. Off while server is empty.
   */
  ntp: {
    server: '',
    port: 123
  },

  /*
   * Watch time: how long the screen is on, per app and input, kept in
   * /var/lib/tvweb/history for 13 months. Off by default, as it records what
   * the household watches.
   */
  history: {
    enabled: false
  },

  /*
   * A backup of the settings each day, as the Server tab's Download backup
   * makes, kept in /var/lib/tvweb/backups for the last 7 days. Off by default.
   */
  backup: {
    daily: false
  },

  /*
   * Screen-time limits, counted by watch time: a daily total in minutes (0
   * for none), a bedtime from bedtimeStart to bedtimeEnd ('HH:MM', TV time),
   * and apps, minutes a day by app or input. action is what the TV does at
   * the daily limit or bedtime (off, screenOff or warn), appAction what an
   * app does at its own (home, off, screenOff or warn).
   */
  screenTime: {
    enabled: false,
    dailyMinutes: 0,
    bedtimeStart: '',
    bedtimeEnd: '',
    action: 'off',
    appAction: 'home',
    apps: {}
  },

  device: {
    id: 'lg_tv',
    name: '',
    model: '',
    manufacturer: 'LG'
  },

  /*
   * Release checks. Off by default: this is the only thing here that makes the
   * TV talk to anything off the LAN, and a project whose point is reducing what
   * the set reaches out to should not start doing it unasked. The dashboard's
   * Check now button and `tvwebctl update` work either way - those are the
   * owner asking. With this on, the check also feeds Home Assistant's update
   * entity.
   */
  update: {
    check: false,
    intervalHours: 24,
    /*
     * Path to a TLS-capable curl or wget. Normally left blank: the probe looks
     * in the usual places. Set it when a rooted client lives somewhere else.
     */
    client: ''
  },

  // Screenshot retention target in MiB; the newest capture is always kept.
  screenshots: { enabled: false, maxMiB: 32 }
};

/* Scanned before loadConfig so --config can point at an alternative file:
   handy for a second TV, or for testing without touching the live config. */
function argvConfigPath() {
  var a = process.argv.slice(2);
  for (var i = 0; i < a.length; i++) {
    if (a[i] === '--config' && a[i + 1]) return a[i + 1];
  }
  return null;
}

/*
 * Where a settings write goes. Set to whichever file loadConfig() actually
 * read; when none exists yet (a fresh install) it stays at the install path,
 * so the first save from the dashboard creates the file the boot hook reads.
 */
var CONFIG_FILE = '/var/lib/tvweb/config.json';

var configUnavailable = false;

function configObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Only a missing default file means a fresh install. In particular, existsSync
// also returns false for permission errors. A broken link is still a saved choice.
function readStartupConfig(file, optional) {
  try { fs.lstatSync(file); } catch (err) {
    if (optional && err.code === 'ENOENT') return null;
    throw err;
  }
  var cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!configObject(cfg) ||
      (cfg.host !== undefined && (typeof cfg.host !== 'string' || !cfg.host.trim())) ||
      (cfg.token !== undefined && typeof cfg.token !== 'string') ||
      (cfg.allowControl !== undefined && typeof cfg.allowControl !== 'boolean') ||
      (cfg.allowPower !== undefined && typeof cfg.allowPower !== 'boolean') ||
      (cfg.web !== undefined && (!configObject(cfg.web) ||
        (cfg.web.enabled !== undefined && typeof cfg.web.enabled !== 'boolean')))) {
    throw new Error('invalid access settings');
  }
  return cfg;
}

function normalizeReadToken(cfg) {
  var reason = null;
  if (typeof cfg.readToken !== 'string') reason = 'not a string';
  else if (!cfg.readToken) return null;
  else if (cfg.readToken.length < 16) reason = 'shorter than 16 characters';
  else if (cfg.readToken === cfg.token) reason = 'same as token';
  if (!reason) return null;
  cfg.readToken = '';
  console.warn('security: readToken ignored: ' + reason);
  return reason;
}

function loadConfig() {
  var override = argvConfigPath();
  var paths = override ? [override] : ['/var/lib/tvweb/config.json', './config.json'];
  if (override) CONFIG_FILE = override;
  for (var i = 0; i < paths.length; i++) {
    try {
      var userConf = readStartupConfig(paths[i], !override);
      if (userConf) {
        for (var k in userConf) {
          if (configObject(userConf[k])) {
            CONFIG[k] = CONFIG[k] || {};
            for (var sk in userConf[k]) {
              CONFIG[k][sk] = userConf[k][sk];
            }
          } else {
            CONFIG[k] = userConf[k];
          }
        }
        if (CONFIG.mqtt) {
          var me = CONFIG.mqtt.entities;
          if (!me || typeof me !== 'object') me = CONFIG.mqtt.entities = {};
          var cats = ['controls', 'oled', 'video', 'system', 'diagnostics'];
          for (var c = 0; c < cats.length; c++) {
            if (typeof me[cats[c]] !== 'boolean') me[cats[c]] = true;
          }
          if (!Array.isArray(me.disabled)) me.disabled = [];
        }
        /*
         * The file holds broker credentials in plaintext. Default webOS perms
         * leave it world-readable (0644), and TV apps run as wam/nobody - so
         * tighten it to owner-only. Note this is mitigation, not a fix: while
         * the homebrew root telnet on port 23 is open, nothing on this TV is
         * secret. Use a dedicated, ACL-restricted broker user.
         */
        try {
          var mode = fs.statSync(paths[i]).mode & parseInt('777', 8);
          if (mode !== parseInt('600', 8)) {
            fs.chmodSync(paths[i], parseInt('600', 8));
            console.log('config: tightened permissions on ' + paths[i] + ' to 0600');
          }
        } catch (e) {
          console.warn('config: could not chmod ' + paths[i] + ': ' + e.message);
        }
        CONFIG_FILE = paths[i];
        console.log('config: loaded ' + paths[i]);
        break;
      }
    } catch (e) {
      // A parser error can quote the file, including credentials.
      CONFIG_FILE = paths[i];
      configUnavailable = true;
      console.error('config: cannot load ' + CONFIG_FILE + '. Dashboard restricted to this TV. Correct the file and restart Glasshouse.');
      return;
    }
  }
  normalizeReadToken(CONFIG);
}
loadConfig();
// Old config keys folded or preserved on upgrade.
(function migrateConfigFile() {
  if (configUnavailable) return;
  var raw = readJson(CONFIG_FILE, null);
  if (!raw) return;
  try {
    var changed = false;
    if (piccapTransport.migrateConfig(raw)) {
      changed = true;
      piccapTransport.migrateConfig(CONFIG);
      console.log('config: piccap.enabled replaced by the PicCap Capture entity setting');
    }
    if (appsModule.migrateConfig(raw)) {
      changed = true;
      CONFIG.allowTileHiding = true;
      console.log('config: existing tile hiding preserved (allowTileHiding: true)');
    }
    // After tile hiding's step, which reads the old name. Held back only past
    // webOS 11 now, so the name no longer said what it covers.
    if ('allowOnWebos10' in raw) {
      if (!('allowExperimentalScreensavers' in raw)) raw.allowExperimentalScreensavers = raw.allowOnWebos10 === true;
      delete raw.allowOnWebos10;
      CONFIG.allowExperimentalScreensavers = raw.allowExperimentalScreensavers === true;
      delete CONFIG.allowOnWebos10;
      changed = true;
      console.log('config: allowOnWebos10 renamed allowExperimentalScreensavers');
    }
    if (!changed) return;
    writeJsonAtomic(CONFIG_FILE, raw, parseInt('600', 8));
  } catch (e) {}
})();

/*
 * Command-line overrides, applied after the config file so they always win.
 * Mainly so a second instance can be run alongside the live one for preview
 * without stealing its port or double-publishing MQTT discovery:
 *   node tvweb.js --port 8081 --no-mqtt
 */
(function applyArgv() {
  var a = process.argv.slice(2);
  for (var i = 0; i < a.length; i++) {
    if (a[i] === '--port' && a[i + 1]) CONFIG.port = parseInt(a[++i], 10) || CONFIG.port;
    else if (a[i] === '--host' && a[i + 1]) CONFIG.host = a[++i];
    else if (a[i] === '--config') i++;   // consumed before loadConfig
    else if (a[i] === '--no-mqtt') { CONFIG.mqtt = CONFIG.mqtt || {}; CONFIG.mqtt.enabled = false; }
    else if (a[i] === '--no-control') CONFIG.allowControl = false;
    else if (a[i] === '--log-level' && a[i + 1]) {
      CONFIG.logging = CONFIG.logging || {};
      CONFIG.logging.level = a[++i].toLowerCase();
    }
    else if (a[i] === '--quiet' || a[i] === '-q') {
      CONFIG.logging = CONFIG.logging || {};
      CONFIG.logging.level = 'quiet';
    }
    else if (a[i] === '--debug' || a[i] === '-d') {
      CONFIG.logging = CONFIG.logging || {};
      CONFIG.logging.level = 'debug';
    }
    else if (a[i] === '--emulate-setup' || a[i] === '--demo-setup') {
      CONFIG.emulateSetup = true;
    }
  }
})();
// Keep Home and the watchdog running, even if a preview supplied --host.
if (configUnavailable) {
  CONFIG.host = '127.0.0.1';
  CONFIG.allowControl = false;
  CONFIG.allowPower = false;
}
// At the debug level each luna call is logged as it starts and ends, flushed
// to disk, for a TV that restarts itself (#746).
lunaTransport.setDebug(getActiveLogLevel() === 'debug', logsModule.sampleDebugCall);
// What the Server tab shows of it, with the links to report how it went where it is untried.
function palmbusInfo() {
  var st = lunaTransport.palmbusStatus();
  var tv = compatTv();
  tv.extra = 'Through luna-send instead: ' + (st.lunaSend.length ? st.lunaSend.map(function (e) { return e.method + ' (' + e.why + ')'; }).join('; ') : 'none') +
             (st.off ? '\nSwitched off: ' + st.off : '');
  var c = compat.info('palmbus', tv);
  st.standing = c.standing;
  st.webos = c.webos;
  if (st.available && c.report) st.report = c.report;
  return st;
}

/*
 * One-shot modes, behind `tvwebctl update` and `tvwebctl rollback`. They run
 * the updater and exit rather than starting the server, so a release is
 * installed by the same code whether the request came from the dashboard, Home
 * Assistant or a shell - and so an upgrade works on an install with the
 * dashboard switched off and the server not running.
 */
var CLI_MODE = null;
var CLI_FORCE = false;
(function cliMode() {
  var a = process.argv.slice(2);
  for (var i = 0; i < a.length; i++) {
    if (a[i] === '--update') CLI_MODE = 'update';
    else if (a[i] === '--check-update') CLI_MODE = 'check';
    else if (a[i] === '--rollback') CLI_MODE = 'rollback';
    else if (a[i] === '--force' || a[i] === '-f') CLI_FORCE = true;
  }
})();

updater.init({ config: CONFIG, version: TVWEB_VERSION, displayVersion: TVWEB_DISPLAY_VERSION, installDir: __dirname });

/*
 * Not for a one-shot run such as --update, which exits 3 when there is nothing
 * newer and would be taken for a server that stopped without exiting.
 */
if (!CLI_MODE) {
  var palmbusOn = lunaTransport.configurePalmbus({
    setting: typeof CONFIG.lunaViaPalmbus === 'boolean' ? CONFIG.lunaViaPalmbus : null,
    tried: compat.standing('palmbus', telemetry.detectWebosVersion()) === 'tried',
    stateDir: __dirname,
    version: TVWEB_DISPLAY_VERSION,
    boot: require('./lib/util').tvStartId()
  });
  if (palmbusOn) {
    console.log('luna: one-shot calls through palmbus (' +
                (typeof CONFIG.lunaViaPalmbus === 'boolean' ? 'switched on' : 'on by default on this webOS version') + ')');
  }
}


// ---------------------------------------------------------------- helpers
var TOAST_SOURCE = 'com.webos.app.home';
var BROWSER_APP = 'com.webos.app.browser';

/*
 * Cached luna reads: see createCache in lib/luna.js. Any successful control
 * clears the lot, so a setting the user just changed is never served from
 * cache; a live event clears only the reads it bears on (LIVE_STALE).
 */
var lunaCacheObj = lunaTransport.createCache(luna);

function lunaCached(uri, payload, ttlMs, cb) { lunaCacheObj.get(uri, payload, liveTtl(uri, payload, ttlMs), cb); }

/*
 * Reads a live subscription reports in full, by cache key. While each named
 * subscription is up, a change it reports clears the read (LIVE_STALE), so
 * the read is kept a minute rather than asked again every few seconds. With
 * MQTT on, telemetry asked these every 10 s: most of the 80 to 100 luna-send
 * processes a minute an idle TV started (a B8 and a C2). The minute bounds
 * what an event the TV never sends costs.
 */
var LIVE_KEPT_MS = 60000;
var LIVE_COVERS = [
  { key: 'com.webos.service.tvpower/power/getPowerState|{}', groups: ['power'] },
  { key: 'com.webos.applicationManager/getForegroundAppInfo|{}', groups: ['application'] },
  { key: 'com.webos.service.settings/getSystemSettings|{"category":"picture","keys":["backlight","pictureMode","energySaving","screenShift","logoLuminanceAdjust"]}', groups: ['picture'] },
  // The modes on offer follow the source and its dynamic range, which moves
  // the picture mode the picture subscription reports.
  { key: 'com.webos.service.settings/getSystemSettingValues|{"category":"picture","key":"pictureMode"}', groups: ['picture', 'application'] },
  { key: 'com.webos.audio/getSoundOut|{}', groups: ['audio'] },
  { key: 'com.webos.service.audio/master/getVolume|{}', groups: ['audio'] }
];

function liveTtl(uri, payload, ttlMs) {
  if (ttlMs >= LIVE_KEPT_MS || typeof liveState === 'undefined') return ttlMs;
  var key = uri + '|' + JSON.stringify(payload || {});
  for (var i = 0; i < LIVE_COVERS.length; i++) {
    if (LIVE_COVERS[i].key !== key) continue;
    return LIVE_COVERS[i].groups.every(liveState.isLive) ? LIVE_KEPT_MS : ttlMs;
  }
  return ttlMs;
}

function clearLunaCache(match) { lunaCacheObj.forget(match); }

/*
 * The cached reads each live subscription makes stale, by substring of the
 * cache key. A source change also moves the picture settings' dimension and
 * the picture modes on offer, which follow the dynamic range of what is on,
 * and the source's frame rate, whose pipeline id can come back the same.
 */
var LIVE_STALE = {
  power: ['com.webos.service.tvpower/power/getPowerState'],
  audio: ['com.webos.audio/', 'com.webos.service.audio/', '"category":"sound"'],
  application: ['getForegroundAppInfo', '"category":"picture"', '"category":"dimensionInfo"', 'getVRRInfo'],
  picture: ['"category":"picture"', '"category":"dimensionInfo"']
};

lgSettings.init({ luna: luna, lunaCached: lunaCached, clearLunaCache: clearLunaCache,
  masterVolume: telemetry.masterVolume, stateDir: __dirname, webosVersion: telemetry.detectWebosVersion(),
  expectEnergySaving: function () { if (notificationState) notificationState.expectEnergySaving(); } });
savedPictures.init({ luna: luna, lunaCached: lunaCached, clearLunaCache: clearLunaCache, stateDir: __dirname,
  homePlace: function () { return glasshouseHome && glasshouseHome.sunPlace ? glasshouseHome.sunPlace() : null; } });
testCards.init({ luna: luna, lunaCached: lunaCached, install: function (cb) { tvApp('install', cb, 'testcard-app'); } });
audioCapabilities.init({ luna: luna, lunaCached: lunaCached, clearLunaCache: clearLunaCache, hdmiReceiverMap: telemetry.hdmiReceiverMap });
btAudio.init({ luna: luna, clearLunaCache: clearLunaCache });
game.init({ lunaCached: lunaCached, inputKey: telemetry.inputKey });
appHosts.init({});
privacy.init({ stateDir: __dirname, luna: luna, lunaCached: lunaCached, config: CONFIG, lgSettings: lgSettings, services: servicesModule, appHosts: CLI_MODE ? null : appHosts });
oled.init({ luna: luna, lunaFirst: lunaTransport.callFirst, config: CONFIG });
audioLevels.init({ webos: telemetry.detectWebosVersion() });
screenColour.init({ luna: luna });
samrescan.init({ luna: luna });
appSize.init({ luna: luna, stateDir: __dirname, webosVersion: telemetry.detectWebosVersion() });
appsModule.init({ luna: luna, config: CONFIG, webosVersion: telemetry.detectWebosVersion() });
iconServer.init({ config: CONFIG, apps: appsModule, iptv: iptv });

// The IPTV channel playing full screen, as the media player shows it.
// The last channel played, kept while IPTV stays in front after its stream stops.
var lastPlayedChannel = null;
function playingChannel(c) {
  if (c) {
    lastPlayedChannel = { id: c.id, name: c.name, logoUrl: iconServer.logoUrl(c.pl, c.logo), programme: c.programme, at: c.at, pausable: c.pausable };
    return lastPlayedChannel;
  }
  if (!iptv || !iptv.inFront()) {
    lastPlayedChannel = null;
    return null;
  }
  /*
   * IPTV in front with no stream on, its guide open or a channel
   * stopped: still the source, with the channels to pick from. The last
   * channel stays as the title and picture, without the programme it had,
   * which has moved on.
   */
  var last = lastPlayedChannel;
  return { id: last ? last.id : null, name: last ? last.name : null, logoUrl: last ? last.logoUrl : null,
           programme: null, at: Date.now(), pausable: false };
}
servicesModule.init({ stateDir: __dirname, luna: luna,
  // The remote's microphone stays on, with LG's voice assistant off, while a key is set to Home Assistant voice.
  kept: function () { return remoteKeys.haVoiceOn() || haVoice.micOn() ? ['voiceinput.service'] : []; } });
preload.init({ luna: luna, stateDir: __dirname });
doh.init({});
appDns.init({ luna: luna, stateDir: __dirname, doh: doh });
appVpn.init({ luna: luna });
networkManager.init({ luna: luna, stateDir: __dirname });
quickAccess.init({
  luna: luna,
  inputNames: telemetry.inputNameMap,
  haBarAllowed: function () { return haBar.available(); },
  haBarApp: function (action, cb) { tvApp(action, cb, 'habar-app'); },
  onHaBarKey: function () { haBar.keySet(); }
});
remoteDetect.init({ pairing: telemetry.remoteInfo, stateDir: __dirname });
// The remotes in use (paired, or seen lately, as Automatic reads them) and what was found, for the Remote tab.
function detectRemotes(cb) {
  remoteDetect.detect(function (found) {
    cb({ auto: remoteDetect.autoSelected(found, Date.now()), detected: found.remotes });
  });
}
/** @type {typeof import('./lib/bose')} */
var boseDriver = require('./lib/bose');
/** @type {typeof import('./lib/bosesetup')} */
var boseSetup = require('./lib/bosesetup');
/** @type {typeof import('./lib/soundsystem')} */
var soundSystem = require('./lib/soundsystem');
if (!CLI_MODE) {
  // Before there was a selector, a saved Bose pairing took precedence.
  boseSetup.init({ selected: !soundSystem.valid(CONFIG.soundSystem) || CONFIG.soundSystem === 'bose',
    file: __dirname + '/bose.json', ready: speakerBar.retryNetwork, waiting: speakerBar.checkNetwork, control: speakerBar.control,
    changed: function () { remoteKeys.soundSystemChanged(); } });
}
/** @type {typeof import('./lib/bosenotice')} */
var boseNotice = require('./lib/bosenotice');
// The soundbar chosen on the Audio tab whose volume is set over the network, or null.
function pairedSoundbar() {
  return soundSystem.volumeTarget(CONFIG);
}
// Set up screenshot settings before the remote keys start following them.
screenshots.init({
  dashboardToken: !!CONFIG.token,
  maxMiB: CONFIG.screenshots && CONFIG.screenshots.maxMiB,
  enabled: !!(CONFIG.screenshots && CONFIG.screenshots.enabled === true),
  luna: luna,
  toast: function (message) {
    doControl('toast', say.forLocale(message, clockFormat.qtLocale()), function () {});
  },
  writeSettings: routes.writeSettings,
  onChange: remoteKeys.screenshotsChanged
});
cecDevice.init({ changed: function () { remoteKeys.soundSystemChanged(); } });
function onWebos2() { return /^2\./.test(String(telemetry.detectWebosVersion() || '')); }
remoteKeys.init({ nativeKeyFilterAllowed: function () { return CONFIG.allowNativeKeyFilter !== false; }, cecLog: cecVolume.hasLog, cecMonitor: function () { return cecDevice.available() || receiverLevel.available(); }, soundbarPaired: function () { return !!pairedSoundbar(); }, muteDim: function () { return CONFIG.muteDim === true; }, screenshots: function () { return screenshots.isEnabled(); }, detectRemotes: detectRemotes, pairedRemote: remoteDetect.pairedRemote, luna: luna, addons: addons, subscription: lunaTransport.Subscription, services: servicesModule, inputNames: telemetry.inputNameMap, stateDir: __dirname,
  // Whether the picture is HDR, for Glasshouse's volume looks to be dimmed.
  readPicture: telemetry.getPictureEngineInfo,
  // The Appearance tab's colour, for the volume and Brightness displays.
  surfaceTone: function () { return glasshouseHome ? glasshouseHome.surfaceTone() : 'graphite'; },
  transparentBars: function () { return !!glasshouseHome && glasshouseHome.transparentBars(); },
  notices: function () { return !!glasshouseHome && glasshouseHome.styleNotices(); },
  port: CONFIG.port,
  // webOS 2: the Magic Remote's buttons, held back by the program its Home button goes through.
  relay: { offered: function () { return onWebos2() && homerelay.canHoldKeys(); }, hold: homerelay.holdKeys,
    opensSettings: function () { settingsBar.readAhead(); } },
  injectKey: controls.injectKey,
  webosVersion: telemetry.detectWebosVersion(),
  takeScreenshot: screenshots.take,
  watchStb: function (on) {
    if (!notificationState || CLI_MODE) return;
    notificationState.watchStb(on);
    remotebuttons.want('stb', on);
  },
  watchScreenshotKeys: function (on) { remotebuttons.want('screenshots', on); },
  lunaUrgent: lunaTransport.callUrgent,
  // The Guide key can open Glasshouse's IPTV guide: on Glasshouse Home when it
  // is active, or in the standalone Glasshouse IPTV app (com.tvweb.iptv) when
  // Glasshouse Bar, Minimal, a custom launcher or LG's Home is active.
  homeGuide: function () { return !!(glasshouseHome && iptv && iptv.hasPlaylists() && glasshouseHome.canOpenInternetTv()); },
  homeGuideApp: function () {
    if (!glasshouseHome) return '';
    return glasshouseHome.homeViewInUse() ? '' : glasshouseHome.IPTV_APP;
  },
  prepareHomeGuide: function (cb) {
    if (!glasshouseHome) return cb(false);
    if (glasshouseHome.homeViewInUse()) return cb(true);
    glasshouseHome.ensureIptvApp(cb);
  },
  homeIsGlasshouse: function () { return !!(glasshouseHome && glasshouseHome.enabled() && !glasshouseHome.isStandalone()); },
  // PicCap capture on or off, offered where PicCap is installed on webOS 3+.
  soundKey: soundKey,
  piccap: function () { return !!(piccap && piccap.isInstalled()); },
  togglePiccap: function (cb) { if (piccap) piccap.toggle(cb); },
  // The compositor restarts for a change to LG's key handler: Glasshouse Home's view, or the input that was in front, is opened afresh.
  compositorRestarting: function () { if (glasshouseHome) glasshouseHome.compositorRestarting(); },
  compositorRestarted: function () { if (glasshouseHome) glasshouseHome.reopenAfterCompositor(); },
  homeAssistant: function () { return !!(CONFIG.mqtt && CONFIG.mqtt.enabled && CONFIG.mqtt.host); },
  onHomeAssistantButton: function (button, action) { mqttBridge.onRemoteButton(button, null, action); },
  // The input bar: offered where lib/inputbar.js allows it, its app installed
  // when a key is set to it, and preloaded from then on.
  inputBarAllowed: function () { return inputBar.allowed(); },
  inputBarPressCloses: function () { return !!glasshouseHome && glasshouseHome.inputBarPressCloses(); },
  // Kept for the voice card on webOS 11 once no key needs it.
  inputBarApp: function (action, cb) {
    if (action === 'remove' && haVoice.micOn()) return cb({ ok: true });
    tvApp(action, cb, 'inputbar-app');
  },
  onInputBarKey: function () { inputBar.poke(); },
  // Glasshouse Bar on a key beside Glasshouse Home (#1499): offered where the
  // Bar is, its app installed for the key unless the Bar is the launcher.
  homeBarAllowed: function () { return inputBar.allowed(); },
  homeBarApp: function (action, cb) { tvApp(action, cb, 'homebar-app'); },
  homeBarLauncher: function () { return homebar.keepsApp(); },
  homeOpensBar: function () { return !!glasshouseHome && glasshouseHome.opensBar(); },
  homeTv: function () { return !!glasshouseHome && glasshouseHome.tvUp(); },
  homeInFront: function () {
    if (glasshouseHome && glasshouseHome.viewInFront()) return true;
    if (!liveState || !glasshouseHome || !glasshouseHome.enabled()) return false;
    var snap = liveState.state.snapshot();
    return (snap.surface && snap.surface.control_app_id === 'com.webos.app.home') ||
      (snap.focus && snap.focus.control_app_id === 'com.webos.app.home');
  },
  onHomeBarKey: function () { homebar.keySet(); },
  haBarAllowed: function () { return haBar.available(); },
  haBarApp: function (action, cb) { tvApp(action, cb, 'habar-app'); },
  haBarKept: function () {
    return quickAccess.opensHaBar() ||
      !!(glasshouseHome && glasshouseHome.haBarInHomeBar() && (homebar.enabled() || remoteKeys.opensHomeBar()));
  },
  onHaBarKey: function () { haBar.keySet(); },
  settingsBarAllowed: function () { return settingsBar.allowed(); },
  settingsBarApp: function (action, cb) { tvApp(action, cb, 'settingsbar-app'); },
  onSettingsBarKey: function () { settingsBar.poke(); },
  settingsBarReadAhead: function () { settingsBar.readAhead(); },
  // The receiver's volume bar switched on or off on the Audio tab.
  speakerBarChanged: function () { speakerBar.refresh(); },
  // The TV's own volume in the overlay, on webOS 11.
  tvVolumeBarChanged: function () { tvVolume.refresh(); },
  speakerOverlay: function (level, cb) { volumeOverlay.show(level, false, cb); },
  // Home Assistant voice: offered where it can work, and the microphone kept on while a key is set to it.
  haVoiceAvailable: function () { return haVoice.available(); },
  haVoiceChanged: function (on) { servicesModule.applyKept(); return on; },
  // A channel key set to Brightness, on webOS 11, while Glasshouse Home has a Home Assistant tile that steps in focus.
  homeAdjustStep: function (id, dir, cb) {
    haBar.act(id, 'step', dir, function (r) { cb(r && r.ok ? r.tile : null); });
  } });
// An ARC receiver's level, from LG's CEC log or a paired Sonos, drawn by the remote key filter's
// bar in place of LG's, which over ARC shows only the first. Only while switched on.
// On webOS 11, where that bar cannot be drawn, the input bar's app draws the
// level in an overlay (lib/volumeoverlay.js), with LG's bar hidden for as long.
volumeOverlay.init({ luna: luna, lunaUrgent: lunaTransport.callUrgent, stateDir: __dirname, keySeen: speakerBar.keySeen,
  style: remoteKeys.speakerOverlayStyle,
  surfaceTone: function () { return glasshouseHome ? glasshouseHome.surfaceTone() : 'graphite'; },
  installApp: function (action, cb) { tvApp(action, cb, 'inputbar-app'); } });
// The remote's volume keys go to a paired soundbar through lib/homerelay. Not on webOS 2 and 3, where it is Home's.
var relayTakesVolume = parseInt(String(telemetry.detectWebosVersion() || ''), 10) >= 5;
/** @type {typeof import('./lib/sonosevents')} */
var sonosEvents = require('./lib/sonosevents');
sonosEvents.init({ config: CONFIG });
var sonos = require('./lib/sonos');
var sonosDriver = { volume: sonos.volume, setVolume: sonos.setVolume, setRelativeVolume: sonos.setRelativeVolume,
  setMute: sonos.setMute, subscribe: sonosEvents.subscribe, cecStep: sonos.cecStep };
networkVolume.init({ driverFor: function (target) { return target.make === 'bose' ? boseDriver : sonosDriver; }, subscription: lunaTransport.Subscription, target: pairedSoundbar });
function followVolumeKeys() {
  var handler = speakerBar.receiverKeys();
  muteDim.receiverChanged();
  homerelay.wantVolume(relayTakesVolume && (!!handler || speakerBar.networkActive()), handler);
}
speakerBar.init({ receiver: receiverLevel, address: require('./lib/util').localAddress4, device: cecDevice, cecVolume: cecVolume, networkVolume: networkVolume, subscription: lunaTransport.Subscription,
  setLevel: function (level, muted, quiet, network) {
    remoteKeys.setSpeakerVolume(level, null, muted, quiet);
    followVolumeKeys();
    // Home Assistant shows the soundbar's level, or the TV's again.
    if (network || level < 0) tvChanged({ group: 'audio' });
  },
  enabled: remoteKeys.speakerBarWanted,
  following: function (on) {
    volumeOverlay.following(on && remoteKeys.speakerOverlayOn());
    followVolumeKeys();
  },
  muted: function (level, network, external) {
    if (external) followVolumeKeys();
    if (network) tvChanged({ group: 'audio' });
    if (remoteKeys.speakerOverlayOn()) volumeOverlay.show(level, true);
    else if (network || external) remoteKeys.setSpeakerVolume(level, null, true);
  },
  muteKey: function (level, muted) { if (remoteKeys.speakerOverlayOn()) volumeOverlay.show(level, muted); },
  lost: volumeOverlay.lost,
  // The overlay shows a key at once when the step is known: a Sonos Beam reports 0.3 to 0.5 s after it.
  learnedWaitMs: function () { return remoteKeys.speakerOverlayOn() ? 0 : undefined; } });
speakerBar.refresh();
tvVolume.init({ subscription: lunaTransport.Subscription, enabled: remoteKeys.tvVolumeBarOn,
  following: volumeOverlay.followingTv, show: volumeOverlay.showTv });
if (!CLI_MODE) {
  cecDevice.watch(cecVolume.hasLog);
  // Whether this is webOS 11 is configd's to answer, so the overlay's setting is read again once it has;
  // and LG's bar is put back where a server that was killed left it hidden.
  // configd can refuse while the TV is still starting, which left the overlay off until
  // the setting was switched off and on: asked again every 10 s until it answers.
  var nativeTries = 0;
  (function askNative() {
    remoteKeys.hasNativeFilters(function () {
      if (!remoteKeys.nativeFiltersKnown() && ++nativeTries < 30) return setTimeout(askNative, 10000);
      speakerBar.refresh();
      tvVolume.refresh();
    });
  })();
  setTimeout(function () { if (!volumeOverlay.isActive()) volumeOverlay.showLgBar(); }, 20000);
}
// A question on the screen from Home Assistant; the answer goes back to MQTT
// once the bridge is up (onAskAnswer is set in setupHomeAssistant).
var onAskAnswer = function (ev) { mqttBridge.onAskAnswer(ev); };
askQuestion.init({
  luna: luna,
  tvApp: function (action, cb) { tvApp(action, cb, 'ask-app'); },
  // A question opening closes the camera card's window: tell Home Assistant now.
  onShow: function () { haCamera.replace(); },
  publish: function (ev) {
    console.log('ask: ' + ev.id + ' ' + ev.event_type + (ev.choice ? ' ' + ev.choice : ''));
    // Glasshouse's own question about a release is not Home Assistant's.
    if (updateAsk.onAskEvent(ev)) return;
    if (shotAccess.onAskEvent(ev)) return;
    if (sideload.onAskEvent(ev)) return;
    if (haVoice.onAskEvent(ev)) return;
    if (onReminderAnswer(ev)) return;
    if (onAskAnswer) onAskAnswer(ev);
  }
});

// The sound with notifications and camera cards.
chime.init({ config: CONFIG, tvSpeaker: tvSpeaker, tvOn: function () { return tvIsOn(); } });

// A Home Assistant camera on the screen, as for a doorbell; what became of
// the card goes back to MQTT once the bridge is up (set in setupHomeAssistant).
var onCameraEvent = function (ev) { mqttBridge.onCameraEvent(ev); };
haCamera.init({
  luna: luna,
  Subscription: lunaTransport.Subscription,
  busSubscribe: lunaTransport.busSubscribe,
  tvApp: function (action, cb) { tvApp(action, cb, 'hacamera-app'); },
  haReady: function () { return haEntity.configured(); },
  webos: telemetry.detectWebosVersion(),
  stateFile: path.join(__dirname, 'hacamera.json'),
  software: function () { return CONFIG.device && CONFIG.device.sw_version; },
  // A camera card opening closes the question's window: tell Home Assistant now.
  onShow: function () { askQuestion.replace(); },
  chime: chime.play,
  publish: function (ev) {
    console.log('hacamera: ' + ev.id + ' ' + ev.event_type + (ev.choice ? ' ' + ev.choice : ''));
    if (onCameraEvent) onCameraEvent(ev);
  }
});

/*
 * Whether the bars are to be kept loaded: the TV on, with no screen saver up.
 * Short of memory under one, the TV closes them, and loading them again only
 * has it close them again. Those it leaves alone stay loaded.
 */
var BARS_AFTER_SAVER_MS = 1000;
var saverLaunched = false;
function saverUp() {
  return saverLaunched || power.isScreenSaver(power.mapState((liveState.state.snapshot().power || {}).state));
}
function barsWanted() {
  if (!liveState) return true;
  return (liveState.state.snapshot().power || {}).systemOn !== false && !saverUp();
}
function pokeBars(ms) {
  inputBar.poke(ms);
  homebar.poke(ms);
  haBar.poke(ms);
  settingsBar.poke(ms);
}

function nativeKeysAllowed() {
  return !remoteKeys.nativeFilterPossible() || remoteKeys.nativeInputBar();
}

inputBar.init({
  luna: luna,
  webosVersion: telemetry.detectWebosVersion(),
  wanted: remoteKeys.opensInputBar,
  native: function () { return remoteKeys.nativeInputBar() || remoteKeys.relayOn(); },
  keysAllowed: nativeKeysAllowed,
  voice: function () { return haVoice.micOn(); },
  tvInfo: compatTv,
  // liveState is set up further on; the bar only asks once started.
  on: barsWanted
});

settingsBar.init({
  luna: luna,
  game: game,
  frameCounter: { get: remoteKeys.getFrameCounter, set: remoteKeys.setFrameCounter },
  lgsettings: lgSettings,
  controls: controls,
  btAudio: btAudio,
  home: glasshouseHome,
  webosVersion: telemetry.detectWebosVersion(),
  wanted: remoteKeys.opensSettingsBar,
  relay: remoteKeys.relayOn,
  native: remoteKeys.nativeSettingsBar,
  keysAllowed: nativeKeysAllowed,
  stateDir: __dirname,
  signalInfo: require('./lib/util').signalInfoSupported,
  tvInfo: compatTv,
  clockHour12: clockFormat.hour12,
  inputNames: telemetry.inputNameMap,
  on: barsWanted
});

recommended.init({
  stateDir: __dirname,
  home: glasshouseHome,
  homebar: homebar,
  inputBar: inputBar,
  settingsBar: settingsBar,
  remoteKeys: remoteKeys,
  privacy: privacy,
  screensavers: screensavers,
  controls: controls,
  onDone: function () {
    try { fs.unlinkSync(path.join(__dirname, '.setup-pending')); } catch (e) {}
  }
});
// What the TV says for a Home press before the server is up (early-home.sh), in its language.
var noticeWanted = { home: false, bar: false };
function earlyNotice(who, on) {
  if (who) noticeWanted[who] = !!on;
  homerelay.setNotice(TOAST_SOURCE, !noticeWanted.home && !noticeWanted.bar ? '' :
    say.textForLocale('srv.homebar.starting', 'Glasshouse is starting. It opens as soon as it is ready.', clockFormat.qtLocale()));
}

// A button LG never sees, pressed under a screen saver or with the screen off: it brings the picture back, and that is all.
function wakesPicture() {
  if (!liveState) return false;
  if (saverUp()) { screensavers.trigger(function () {}); return true; }
  var p = power.mapState((liveState.state.snapshot().power || {}).state);
  if (p.systemOn === false || p.screenOn !== false) return false;
  luna('com.webos.service.tvpower/power/turnOnScreen', {}, function () {});
  return true;
}

homebar.init({
  luna: luna,
  stateDir: __dirname,
  app: function (action, cb) { tvApp(action, cb, 'homebar-app'); },
  setHomeKey: remoteKeys.setHome,
  allowed: function () { return inputBar.allowed(); },
  native: remoteKeys.nativeHomeBar,
  nativeOn: remoteKeys.nativeHomeBarOn,
  applyKeys: remoteKeys.ensure,
  // webOS 2 has no key filters: the Magic Remote's Home is taken for it instead.
  relay: function () { return onWebos2() && homerelay.installed(); },
  relayWant: function (on) { homerelay.want(on, 'bar'); earlyNotice('bar', on); },
  usePress: wakesPicture,
  openLgHome: function () { controls.injectKey(125, function () {}, 100); },
  lunaUrgent: lunaTransport.callUrgent,
  standing: function () { return compat.standing('homeBar', telemetry.detectWebosVersion()); },
  compat: function () { return compat.info('homeBar', compatTv()); },
  on: barsWanted,
  byKey: remoteKeys.opensHomeBar,
  homeToInput: function () { return !!(glasshouseHome && glasshouseHome.closesToLastInput()); },
  homeInFront: function () { return !!(glasshouseHome && glasshouseHome.viewInFront()); },
  lastCardApp: function () { return glasshouseHome ? glasshouseHome.lastCardApp() : ''; },
  barHome: function () { return glasshouseHome ? glasshouseHome.barHome() : ''; },
  // Glasshouse Home, or a launcher in its place, off first: LG's Home keeps its place.
  homeOff: function (cb) {
    if (!glasshouseHome || !glasshouseHome.enabled()) return cb({ ok: true });
    glasshouseHome.disable(cb);
  }
});
homeScreen.init({ luna: luna, config: CONFIG, inputNames: telemetry.inputNameMap, stateDir: __dirname, webosVersion: telemetry.detectWebosVersion() });
// webOS 10's layout is an overlay mount, gone after a restart of the TV.
homeScreen.reapply();
// The TV's own 12 or 24 hour setting, for every clock Glasshouse draws. A
// change restages a clock screen saver, which has it written into its file.
clockFormat.init({ language: CONFIG.tvLanguage, luna: luna, onChange: function () { screensavers.restageScreensaver(); earlyNotice(); } });
// The reads a screen saver's own values come from: the token stays here, in
// config.json, and the saver only ever sees this server's address.
haEntity.init({ config: CONFIG, stateDir: __dirname,
  tvMqttId: function () { return (remoteKeys.haVoiceOn() || haVoice.micOn()) && CONFIG.mqtt && CONFIG.mqtt.enabled ? CONFIG.device && CONFIG.device.id : ''; } });
haVoice.init({ luna: luna, subscription: lunaTransport.Subscription, ha: haEntity, remoteKeys: remoteKeys, stateDir: __dirname, ask: askQuestion,
  tvSpeaker: tvSpeaker,
  // webOS 11, with no JS key filter: the microphone button from the remote's
  // input device, and the card in the input bar's app (lib/havoice).
  native: function () {
    return parseInt(telemetry.detectWebosVersion(), 10) >= 11 && !remoteKeys.haVoiceKeyable() && remotebuttons.isSupported();
  },
  watchMic: function (on) { remotebuttons.want('havoice', on); servicesModule.applyKept(); },
  openCard: openVoiceCard,
  // Switched on: its app put on the TV now and loaded, not at the first press.
  prepareCard: function () { tvApp('install', function (r) { if (r && r.ok) inputBar.appInstalled(); }, 'inputbar-app'); } });

// The voice card on webOS 11: the input bar's app, put on the TV here if it is not there.
function openVoiceCard() {
  var params = { id: 'com.tvweb.inputbar', params: { glasshouse: 'voice' } };
  luna('com.webos.applicationManager/launch', params, function (r) {
    if (r && r.returnValue) return;
    tvApp('install', function (i) {
      if (i && i.ok) {
        luna('com.webos.applicationManager/launch', params, function () {});
        inputBar.appInstalled();
      } else console.log('havoice: the card\'s app could not be put on the TV');
    }, 'inputbar-app');
  });
}
// Once at the start: the boot may have started the microphone without what it needs beside it.
servicesModule.applyKept(null, true);
haBar.init({
  luna: luna,
  stateDir: __dirname,
  haEntity: haEntity,
  hour12: clockFormat.hour12,
  showClock: function () { return !glasshouseHome || glasshouseHome.barClock(); },
  app: function (action, cb) { tvApp(action, cb, 'habar-app'); },
  camera: haCamera,
  on: barsWanted,
  loadsAhead: function () { return compat.loadsAhead(telemetry.detectWebosVersion()); },
  byKey: function () {
    return remoteKeys.opensHaBar() || quickAccess.opensHaBar() ||
      !!(glasshouseHome && glasshouseHome.haBarInHomeBar() && (homebar.enabled() || remoteKeys.opensHomeBar()));
  }
});
// The Now playing card over the screen saver: written into it again when it is switched on or off.
nowPlaying.init({ ha: haEntity, stateDir: __dirname, onChanged: function () { screensavers.restageScreensaver(); } });
if (!CLI_MODE) fullscreen.init({ execFile: execFile });
// Before the screen savers, which it changes as they are written out.
fastScreen.init({ setting: CONFIG.screen120Hz, stateDir: __dirname, onChanged: function () { screensavers.restageScreensaver(); } });
evenRate.init({ setting: CONFIG.radio60Hz });
previewMute.init({ luna: luna });
tunerSubtitles.init({ luna: luna, webosVersion: telemetry.detectWebosVersion() });
screensavers.init({
  luna: luna, busSubscribe: lunaTransport.busSubscribe,
  nowPlaying: nowPlaying,
  hour12: clockFormat.hour12,
  qtLocale: clockFormat.qtLocale,
  webosVersion: telemetry.detectWebosVersion(),
  config: CONFIG,
  injectKey: controls.injectKey,
  KEY_BACK: controls.KEY_BACK,
  inputKey: telemetry.inputKey,
  watchKeys: function (on) { if (!on || remotebuttons.isSupported()) remotebuttons.want('screensaver', on); },
  watchPointer: function (on) { if (!on || remotebuttons.isSupported()) remotebuttons.want('saverPointer', on); },
  mediaState: telemetry.readMediaState,
  homeVideoBackground: function () { return !!(glasshouseHome && glasshouseHome.videoBackgroundActive()); },
  radio: function () { return !!(iptv && iptv.radioUnderSaver()); },
  haEntity: haEntity,
  installPreviewApp: function (runtime, cb) { tvApp('install', cb, 'saver-preview-' + runtime + '-app'); },
  // The News saver's feeds are those on the Home tab.
  newsFeeds: glasshouseHome ? function () { return glasshouseHome.newsFeeds(); } : undefined
});
idlesaver.init({ luna: luna, directActive: screensavers.directActive, mediaState: telemetry.readMediaState,
  homeVideoBackground: function () { return !!(glasshouseHome && glasshouseHome.videoBackgroundActive()); },
  watching: function () { return !!(iptv && iptv.watching()); },
  radio: function () { return !!(iptv && iptv.radioUnderSaver()); } });
// The Art screen saver's settings and the paintings it fetched ahead.
require('./lib/art').init({
  // The remote's left and right step the pictures on the No Signal screen.
  watchKeys: function (on) { if (!on || remotebuttons.isSupported()) remotebuttons.want('art', on); }
});
// A mount does not outlive a reboot: the plain No Signal screen is mounted again.
nosignal.init({ luna: luna, config: CONFIG, inputNames: telemetry.inputNameMap,
  // A screen saver shown for No Signal is drawn at the level it is as the screen saver.
  saverLevel: function () { return screensavers.tunedLevel(screensavers.screensaverBrightness()); },
  // A folder an update left behind under an old name is not offered, as the Screensaver tab leaves it out.
  skipSavers: Object.keys(screensavers.RENAMED).concat(screensavers.RETIRED_BUILTINS) });
nosignal.apply();
btStandby.init({ stateDir: __dirname, webosVersion: telemetry.detectWebosVersion() });
usbPower.init({ stateDir: __dirname });
inputType.init({ luna: luna, Subscription: lunaTransport.Subscription, stateDir: __dirname });
signin.init({ stateDir: __dirname });
telemetry.init({
  btStandby: btStandby,
  usbPower: usbPower,
  // The sound system's own level in place of the TV's count, while it is followed.
  soundSystemLevel: function () { return speakerBar.level(); },
  directVolume: speakerBar.directVolume,
  luna: luna,
  lunaFirst: lunaTransport.callFirst,
  lunaCached: lunaCached,
  config: CONFIG,
  oled: oled,
  privacy: privacy,
  screensavers: screensavers,
  game: game,
  power: power,
  resettime: resettime,
  remoteBattery: remoteBattery,
  home: glasshouseHome,
  onSiliconInfo: function () { republishDiscovery(); },
  tvwebVersion: TVWEB_DISPLAY_VERSION
});
telemetry.emmcFromCard(function (read) { if (read) republishDiscovery(); });
resettime.init({ luna: luna, config: CONFIG, alwaysOnSupported: telemetry.alwaysOnSupported });

var liveState = stateModule.init({
  keepApplication: true,
  inputNameMap: telemetry.inputNameMap,
  inputKey: telemetry.inputKey,
  formatSoundOutput: telemetry.formatSoundOutput,
  clearCache: function (group) {
    telemetry.expireStats();
    clearLunaCache(LIVE_STALE[group]);
  },
  onTvChange: function (ev) {
    // Leaving an input drops game.js's bind, without waiting for someone to ask.
    if (ev.group === 'application' && ev.key === 'app_id') {
      game.appChanged(ev.value);
      inputBanner.onAppChanged(ev.value, ev.snapshot);
      inputApps.onAppChanged(ev.value);
      remoteKeys.foregroundChanged(ev.value);
    }
    if (ev.group === 'power' && ev.key === 'state') {
      screensavers.onPowerChange(ev.value);
      pictureOnChanged(ev.value);
    }
    tvChanged(ev);
  }
});
// Set once MQTT is up: publishes a change the TV reports without waiting.
/** @type {function(Object): void} */
var tvChanged = function (ev) { mqttBridge.onTvChanged(ev); };

// Set once MQTT is up: PicCap appearing or going changes the discovery.
var piccapChanged = function () { mqttBridge.onPiccapChanged(); };
/*
 * Asks PicCap only where it is installed, and for Home Assistant only while
 * its PicCap Capture entity is on: each check starts a luna-send.
 */
function piccapWanted() {
  var ents = (CONFIG.mqtt && CONFIG.mqtt.entities) || {};
  var off = ents.disabled || [];
  return ents.controls !== false && off.indexOf('piccap') === -1 && off.indexOf('switch.piccap') === -1;
}
var piccap = piccapTransport.init({
  luna: luna,
  pollIntervalMs: CONFIG.piccap && CONFIG.piccap.pollIntervalMs,
  webosVersion: telemetry.detectWebosVersion(),
  wanted: piccapWanted,
  onAvailableChange: function () { piccapChanged(); }
});

// Set once MQTT is up: Hue Sync appearing or going changes the discovery.
var huesyncChanged = function () { mqttBridge.onHuesyncChanged(); };
/*
 * Asks Hue Sync only where its app is installed, and for Home Assistant only
 * while its Hue Sync entity is wanted: each check starts a luna-send.
 */
function huesyncWanted() {
  var ents = (CONFIG.mqtt && CONFIG.mqtt.entities) || {};
  var off = ents.disabled || [];
  return ents.controls !== false && off.indexOf('huesync') === -1 && off.indexOf('switch.huesync') === -1;
}
var huesync = huesyncTransport.init({
  luna: luna,
  Subscription: lunaTransport.Subscription,
  pollIntervalMs: CONFIG.huesync && CONFIG.huesync.pollIntervalMs,
  wanted: huesyncWanted,
  onAvailableChange: function () { huesyncChanged(); }
});

var notificationState = notifications.init({ luna: luna,
  stbAction: remoteKeys.stbAction, runStbAction: remoteKeys.runStbAction });

// ---------------------------------------------------------------- controls

// Hiding tiles restarts the app manager at boot, the kind of step that can
// make a boot fail, which the Homebrew Channel asks its apps not to risk.
// Doing it later would let the tiles show after every cold boot, so installs
// from there go without it.
var TILE_HIDING_OFF = 'hiding home-screen tiles is not available when installed from the Homebrew Channel';

var republishDiscovery = function () { mqttBridge.republishDiscovery(); };
var onRemoteButton = function (button, code) { mqttBridge.onRemoteButton(button, code); };

// A key of the remote went down (Linux key code).
function anyKeyPressed(code) {
  screensavers.keyPressed(code);
  require('./lib/art').keyPressed(code);
  idlePowerOff.keyPressed(code);
  if (code === 115) mqttBridge.onRemoteButton('volume_up', code, 'press');
  else if (code === 114) mqttBridge.onRemoteButton('volume_down', code, 'press');
  else if (code === 113) mqttBridge.onRemoteButton('mute', code, 'press');
}

// The Magic Remote's Home on webOS 2 and 3, taken before LG's ribbon (#1522), and the volume keys for a Sonos.
homerelay.init({
  early: onWebos2,
  onHome: function (down) {
    if (glasshouseHome) glasshouseHome.homeKey(down, 'relay');
    homebar.homeKey(down);
  },
  onKey: function (code, down) {
    if (down) {
      idlePowerOff.keyPressed(code);
      if (wakesPicture()) return;
    }
    remoteKeys.relayKey(code, down);
  },
  onVolume: function (dir, handler) {
    // The TV and remotebuttons never see these.
    anyKeyPressed(dir === 0 ? 113 : dir > 0 ? 115 : 114);
    if (screensavers.volumeKeyTaken()) return;
    if (handler) return handler(dir);
    if (speakerBar.networkActive()) return networkVolume.step(dir);
    // Taken as the soundbar was given up on: back to the TV, which sends it over CEC.
    speakerBar.checkNetwork();
    doControl('volumeStep', dir);
  }
});

remotebuttons.init({
  onPhysicalKey: function (code, name) {
    if (controls.justInjected(code)) return;
    if (code === 1021 && /^LGE M-RCU - Builtin /.test(name)) notificationState.stbPress();
    else remoteKeys.handleScreenshotKey(code);
  },
  relayHolds: homerelay.holds,
  onButton: function (button, code) {
    if (remoteKeys.wasHandedBack(code)) return;
    if (!remoteKeys.homeAssistantMapped(button)) onRemoteButton(button, code);
  },
  onHomeKey: function (down) {
    if (glasshouseHome) glasshouseHome.homeKey(down);
  },
  onMicKey: function (down) { haVoice.micKey(down); },
  onAnyKey: anyKeyPressed,
  onWheel: function (step) {
    idlePowerOff.used();
    routes.homeWheel(step);
  },
  onPointer: function () {
    screensavers.pointerUsed();
  }
});

if (!CLI_MODE) haVoice.start();
if (!CLI_MODE) remoteKeys.startRelayKeys();

controls.init({
  paceVolumeStep: cecDevice.paceVolumeStep,
  btAudio: btAudio,
  luna: luna,
  expectEnergySaving: function () { if (notificationState) notificationState.expectEnergySaving(); },
  btStandby: btStandby,
  usbPower: usbPower,
  inputType: inputType,
  relayHolds: function () { return homerelay.running(); },
  guideSwapped: function () { return remoteKeys.pressSwapped('guide'); },
  inputBar: inputBar,
  homeBar: homebar,
  remoteKeys: remoteKeys,
  lunaUrgent: lunaTransport.callUrgent,
  piccap: piccap,
  huesync: huesync,
  clearLunaCache: clearLunaCache,
  config: CONFIG,
  pointerChanged: function () { if (!pointer.isEnabled()) pointer.stop(); },
  outputPreferenceChanged: audioCapabilities.refreshOutputPreference,
  telemetry: telemetry,
  speakerBar: speakerBar,
  networkVolume: networkVolume,
  oled: oled,
  privacy: privacy,
  services: servicesModule,
  screensavers: screensavers,
  apps: appsModule,
  lgSettings: lgSettings,
  savedPictures: savedPictures,
  testCards: testCards,
  updater: updater,
  updateAsk: updateAsk,
  autoUpdate: autoUpdate,
  inputBanner: inputBanner,
  inputApps: inputApps,
  devtools: devtools,
  ntp: ntpClient,
  history: history,
  backup: backup,
  resettime: resettime,
  home: glasshouseHome,
  republishDiscovery: function () { republishDiscovery(); },
  deviceNameChanged: function (name) { syslogForwarder.setHostname(name); },
  tvApp: tvApp,
  restartSelf: restartSelf,
  updateSummary: routes.updateSummary,
  writeSettings: routes.writeSettings,
  fromHomebrewChannel: fromHomebrewChannel,
  inputs: names.INPUTS,
  browserApp: BROWSER_APP,
  toastSource: TOAST_SOURCE,
  tileHidingOff: TILE_HIDING_OFF,
  keyboardVisible: function () {
    var kb = liveState.state.snapshot().keyboard;
    return !!(kb && kb.keyboard_visible === true);
  }
});

var doControl = controls.doControl;
if (!CLI_MODE) audioCapabilities.initOutputPreference({
  config: CONFIG,
  state: liveState,
  control: doControl,
  onRestored: function (event) { mqttBridge.publishSoundOutputRestored(event); }
});
if (!CLI_MODE) soundKey.init({
  config: CONFIG,
  luna: luna,
  control: doControl,
  chosen: audioCapabilities.chooseOutput,
  offered: function (cb) { telemetry.readSoundOutputs(null, cb); },
  toast: function (text) { doControl('toast', say.forLocale(text, clockFormat.qtLocale()), function () {}); }
});



// ------------------------------------------------------- external assets
/*
 * The UI is authored as a real HTML file (assets/ui.html) rather than a JS
 * string array, so it can be edited and diffed like a web page.
 *
 * A second complete dashboard used to live here as a fallback for a missing
 * asset. Nothing kept the two in step and it drifted two rewrites behind -
 * different readouts, its own copy of the render logic, no version footer -
 * so the working dashboard it promised was a misleading one, and an install
 * broken in a way nobody would notice. Now a missing asset says so.
 */
var WEB_ENABLED = !(CONFIG.web && CONFIG.web.enabled === false);

var ASSET_DIRS = [
  path.join(__dirname, 'assets'),
  '/var/lib/tvweb/assets'
];

function assetPath(rel) {
  // Reject traversal before touching the filesystem.
  if (rel.indexOf('\0') !== -1) return null;
  var clean = path.normalize(rel).replace(/^(\.\.[\/\\])+/, '');
  if (clean.indexOf('..') !== -1) return null;
  for (var i = 0; i < ASSET_DIRS.length; i++) {
    var full = path.join(ASSET_DIRS[i], clean);
    if (full.indexOf(ASSET_DIRS[i]) !== 0) continue;   // outside the root
    try { if (fs.existsSync(full) && fs.statSync(full).isFile()) return full; }
    catch (e) {}
  }
  return null;
}

// Translations sit beside the pages, which load the same files.
say.init(path.join(path.dirname(assetPath('i18n.js') || path.join(ASSET_DIRS[0], 'i18n.js')), 'i18n'));

// ---------------------------------------------------------------- TV app
/*
 * The app that puts this dashboard on the TV's own screen. Installing it is a
 * packaging job for shell, so it lives in a script beside the app's files and
 * its result is read back here. An absent script - an older deploy, or a TV
 * that will not take an unsigned app - reports unsupported, and the dashboard
 * hides the control rather than offering something that cannot work.
 */
// Put in place by the app the Homebrew Channel installs, rather than deploy.sh.
var HBC_MARK = '/var/lib/tvweb/.from-homebrew-channel';
function fromHomebrewChannel() {
  return existsQuiet(HBC_MARK);
}

/*
 * The Homebrew Channel only replaces or removes the app; the server is ours to
 * keep in step with it. A newer copy inside the app is installed without
 * waiting for someone to open the app, so a TV used only from Home Assistant
 * still updates. An app that has gone takes the server with it.
 *
 * The directory has to be missing on two checks in a row and the app manager
 * has to deny knowing the app before anything is removed: an update in
 * progress can briefly leave the directory absent. The boot hook is a link
 * into the app, so after an uninstall nothing starts at boot even if this
 * never gets to run.
 */
var HBC_APP_DEFAULT = '/media/developer/apps/usr/palm/applications/io.github.rorygallagher2024.lg-webos-dashboard';
var HBC_CHECK_MS = 5 * 60000;
var hbcMissing = 0, hbcTried = null;

function hbcAppDir() {
  return readTrimmed(HBC_MARK) || HBC_APP_DEFAULT;
}

// Detached: it restarts the server once the files are in place.
function runHomebrewChannelInstaller() {
  try {
    child_process.spawn('/bin/sh', [path.join(hbcAppDir(), 'payload/install.sh')], {
      detached: true, stdio: 'ignore'
    }).unref();
  } catch (e) {
    console.error('update: could not run the app\'s installer: ' + e.message);
  }
}

function checkHomebrewChannelApp() {
  if (!fromHomebrewChannel()) return;
  var dir = hbcAppDir();
  if (fs.existsSync(dir)) {
    hbcMissing = 0;
    var src = '';
    try { src = fs.readFileSync(path.join(dir, 'payload/server/tvweb.js'), 'utf8'); } catch (e) {}
    var m = /^var TVWEB_VERSION = '([^']+)';/m.exec(src);
    var carried = m && m[1];
    if (!carried || carried === hbcTried || !updater.verNewer(carried, TVWEB_VERSION)) return;
    hbcTried = carried;
    console.log('update: the Homebrew Channel app carries v' + carried + ', installing it');
    runHomebrewChannelInstaller();
    return;
  }
  if (!fs.existsSync(path.dirname(dir)) || ++hbcMissing < 2) return;
  // Only the app manager's own "no such app" counts - "Invalid appId
  // specified" on webOS 4.4 and 9.2 alike - never a refusal for another reason
  // such as permissions. Read from the raw reply, since luna-send can exit
  // non-zero on the refusal itself.
  luna('com.webos.applicationManager/getAppInfo', { id: path.basename(dir) }, function (res, raw) {
    try { res = res || JSON.parse(raw); } catch (e) { res = null; }
    if (!res || res.returnValue !== false || !/Invalid appId/i.test(String(res.errorText))) return;
    console.log('uninstall: the Homebrew Channel app is gone, restoring Home before removing the server');
    // Inline rather than a script, since the files it deletes include every
    // script there is. 20-services.sh holds down the services switched off in
    // the dashboard, and they come back once it goes. Home and remote keys are
    // restored before deletion: the compositor's key filter chain is kept by configd, and would go on
    // naming a filter file deleted here.
    var rule = devtools.RULE.join(' ');
    // Unloaded, it cannot say whether it holds LG's Home's place, so the server is kept.
    if (!glasshouseHome) return console.error('uninstall: Glasshouse Home is not loaded; server kept for retry');
    glasshouseHome.uninstall(function (restored) {
      if (!restored.ok) return console.error('uninstall: Home restore failed: ' + restored.error);
      // Quick Access keys as LG had them; one LG will not take is logged, as
      // it leaves nothing of Glasshouse's behind.
      quickAccess.restore(function (qaOk) {
      if (!qaOk) console.error('uninstall: a Quick Access key could not be put back');
      homebar.restoreLastApp(function () {
      // The live owner stops the guard and verifies recovery before any file disappears.
      remoteKeys.restore(function (keys) {
        if (!keys) return console.error('uninstall: remote key restore failed; server kept for retry');
        appsModule.restoreTilesForUninstall(function (tiles) {
          if (!tiles || !tiles.ok) return console.error('uninstall: system tile restore failed: ' + ((tiles && tiles.error) || 'unknown error') + '; server kept for retry');
          fullscreen.uninstall(function (released) {
            if (!released) return console.error('uninstall: fullscreen restore failed; server kept for retry');
            mqttBridge.forget(function () {
              // Add-ons work only through this server, so they go with it.
              addons.removeAll(function (gone, kept) {
                if (kept.length) console.error('uninstall: could not remove add-ons ' + kept.join(', '));
                // LG's block list outlives the server, so its entries come off it first.
                localConnectivity.stop();
                servicesModule.releaseBlocked();
                servicesModule.endAnswering();
                // A stub stays mounted over LG's program, even with its file deleted, until unmounted.
                var unstub = servicesModule.stubTargets().map(function (t) { return 'umount -l ' + JSON.stringify(t) + ' 2>/dev/null; '; }).join('');
                child_process.spawn('/bin/sh', ['-c',
                  '/var/lib/tvweb/tvwebctl stop >/dev/null 2>&1; ' + unstub +
                  'rm -rf /var/lib/tvweb /media/developer/temp/glasshouse-install; ' +
                  'PATH=/usr/sbin:/sbin:$PATH; iptables -D ' + rule + ' 2>/dev/null; ip6tables -D ' + rule + ' 2>/dev/null; ' +
                  'cd /var/lib/webosbrew/init.d && rm -f 50-tvweb 20-services.sh 20-tvweb-services; ' +
                  'rm -f /var/lib/webosbrew/tvweb-boot.log /var/lib/webosbrew/tvweb-boot.log.old'
                ], { detached: true, stdio: 'ignore' }).unref();
              });
            });
          });
        });
      });
      });
      });
    });
  });
}

// appDir: another app the same script installs, Glasshouse Home's.
/*
 * Glasshouse's apps on the TV brought up to this release. That matters after an
 * update, not at each switch-on, when webOS 2 is busy for minutes (a 55EG910V,
 * 2.2.3): there it waits until the TV has been on for ten.
 */
function refreshAtStart(cb, appDir) {
  var wait = onWebos2() ? 600 - os.uptime() : 0;
  if (wait <= 0) return tvApp('refresh', cb, appDir);
  var t = setTimeout(function () { tvApp('refresh', cb, appDir); }, wait * 1000);
  if (t.unref) t.unref();
}

function tvApp(action, cb, appDir) {
  if (installer.isWorking()) {
    return cb({ ok: false, error: msg('srv.install.busy.tvApp', 'an install is in progress; try again when it has finished') });
  }
  var script = assetPath('dashboard-app/install-app.sh');
  if (!script) return cb({ ok: true, supported: false, installed: false });
  var args = [script, action];
  if (appDir) {
    var dir = assetPath(appDir + '/appinfo.json');
    if (!dir) return cb({ ok: true, supported: false, installed: false });
    args.push(path.dirname(dir));
  }
  // Spares the script a start of Node to read it from config.json.
  /** @type {any} */
  var env = {};
  Object.keys(process.env).forEach(function (k) { env[k] = process.env[k]; });
  env.TVWEB_PORT = String(CONFIG.port);
  execFile('/bin/sh', args, { timeout: 90000, env: env }, function (err, stdout) {
    var out = String(stdout || '').trim();
    var last = out.split('\n').pop();
    try { return cb(JSON.parse(last)); }
    catch (e) {
      // install prints a sentence rather than JSON, so read its wording.
      if (action === 'install' || action === 'refresh') {
        return cb({ ok: /added to the home screen/.test(out), refreshed: action === 'refresh' });
      }
      return cb({ ok: !err, error: err ? err.message : 'unreadable result' });
    }
  });
}

// ---------------------------------------------------------------- server
/*
 * MQTT is wired up once at startup - the client, its keepalive, the telemetry
 * timer and every discovery topic close over the config that was current then.
 * Restarting the process is the one way to apply new broker settings that
 * cannot leave a half-migrated bridge behind.
 */
function restartSelf() {
  // Every restart path ends here. A restart mid-install would leave the
  // package half-written and the job unreported.
  if (installer.isWorking()) {
    console.error('server: restart refused: ' + msg('srv.install.busy.restart', 'an install is in progress; restart when it has finished'));
    return false;
  }
  var ctl = [path.join(__dirname, 'tvwebctl'), '/var/lib/tvweb/tvwebctl'];
  for (var i = 0; i < ctl.length; i++) {
    if (!fs.existsSync(ctl[i])) continue;
    try {
      child_process.spawn('/bin/sh', [ctl[i], 'restart'], {
        detached: true, stdio: 'ignore'
      }).unref();
      return true;
    } catch (e) {
      console.error('server: restart failed: ' + e.message);
    }
  }
  return false;
}

updater.init({
  config: CONFIG,
  version: TVWEB_VERSION,
  displayVersion: TVWEB_DISPLAY_VERSION,
  installDir: __dirname,
  writeSettings: routes.writeSettings,
  viaHomebrewChannel: fromHomebrewChannel,
  installerBusy: installer.isWorking,
  installPackage: installer.installOwnPackage,
  // Marked as tried so the periodic check does not start a second installer
  // run over the same staging directory while this one is copying.
  afterPackage: function (ver) { hbcTried = ver; runHomebrewChannelInstaller(); }
});

// Whether the picture is on, not a screen saver, as tvpower last said.
var pictureOn = false;
// Off since the picture was last on: a screen saver ending is not a wake.
var pictureOffSince = true;
var firstPicture = true;
function pictureOnChanged(raw) {
  var state = (raw && typeof raw === 'object') ? (raw.raw || raw.state || raw) : raw;
  var mapped = power.mapState(state);
  var saver = power.isScreenSaver(mapped);
  var on = !!mapped.screenOn && !saver;
  if (!mapped.screenOn && !saver) {
    pictureOffSince = true;
    // Started in Active Standby: the picture coming on is a wake, not the server's start.
    firstPicture = false;
  }
  // The TV itself off, not only its picture.
  if (!mapped.systemOn) autoUpdate.onOff();
  if (on && !pictureOn && pictureOffSince) {
    pictureOffSince = false;
    updateAsk.onWake();
    autoUpdate.onWake(firstPicture && os.uptime() < 600);
    boseNotice.onWake();
    // Its sign-in first, which the read needs. The server's own start has renewed it already.
    var bar = boseSetup.target();
    if (!firstPicture && bar && bar.onWake) bar.onWake();
    firstPicture = false;
    networkVolume.woke();
    // With no network yet, or no Internet to renew the sign-in over, the keys are the TV's from the first.
    speakerBar.checkNetwork();
  }
  pictureOn = on;
}
// A new release asked about on the TV after a wake, where switched on on the Server tab.
updateAsk.init({
  config: CONFIG,
  updater: updater,
  ask: askQuestion,
  writeSettings: routes.writeSettings,
  install: function (cb) { doControl('update', null, cb); },
  // In the TV's language: a toast has no page to translate it.
  toast: function (text) {
    doControl('toast', say.forLocale(text, clockFormat.qtLocale()), function (r) {
      if (!r || !r.ok) console.error('update: toast failed: ' + ((r && r.error) || 'no answer'));
    });
  },
  screenOn: function () { return pictureOn; }
});
// Or installed without asking, where that is switched on, while nobody is using the TV.
autoUpdate.init({
  config: CONFIG,
  updater: updater,
  writeSettings: routes.writeSettings,
  install: function (version, cb) {
    updater.installUpdate({ version: version }, function (r) {
      // A package's own installer restarts the server.
      if (r && r.ok && r.updated && !r.restarting) restartSelf();
      cb(r);
    });
  },
  toast: function (text) { doControl('toast', say.forLocale(text, clockFormat.qtLocale()), function () {}); },
  busy: function () { return installer.isWorking() || !!(iptv && (iptv.watching() || iptv.recordingWithin(30 * 60000))); }
});
shotAccess.init({
  stateDir: __dirname,
  ask: askQuestion.ask,
  ready: function () {
    var p = liveState && liveState.state.snapshot().power;
    return screenshots.isEnabled() && !!p && p.systemOn === true && p.screenOn !== false;
  },
  busy: function () { return askQuestion.busy() || haCamera.busy(); }
});
// A Bose sign-in that ran out, said on the TV after a wake.
boseNotice.init({
  setup: {
    untold: function () { return soundSystem.chosen(CONFIG) === 'bose' && boseSetup.untold(); },
    told: boseSetup.told
  },
  toast: function (text, cb) { doControl('toast', say.forLocale(text, clockFormat.qtLocale()), cb); },
  screenOn: function () { return pictureOn; }
});
// Packages from anywhere, allowed on the TV's own screen (Apps tab).
sideload.init({
  config: CONFIG,
  ask: askQuestion,
  writeSettings: routes.writeSettings,
  screenOn: tvIsOn,
  otherCard: function () { return haCamera.busy(); }
});
// LG's input banner closed for the remote to reach an HDMI device at once (Inputs tab).
inputBanner.init({ config: CONFIG, luna: luna, writeSettings: routes.writeSettings });
inputBanner.apply();
// An old TV's closing picture in place of LG's logo as the TV switches off (System tab).
switchOff.init({ config: CONFIG, luna: luna, writeSettings: routes.writeSettings, stateDir: __dirname });
switchOff.apply();
// LG's HDMI and Live TV apps closed once off screen a while, where switched on (Apps tab).
inputApps.init({
  config: CONFIG,
  luna: luna,
  writeSettings: routes.writeSettings,
  tvInfo: compatTv,
  tvOn: function () { return (liveState.state.snapshot().power || {}).systemOn !== false; },
  channelsHere: function () { return !!iptv && iptv.tunerHere(); }
});
inputApps.start();

// Bare in the user agent: a catalog has no use for the commit.
fetchLib.init({ config: CONFIG, version: TVWEB_VERSION });
repo.init({ config: CONFIG, luna: luna, fetch: fetchLib });
addons.init({ luna: luna, installer: installer, stateDir: __dirname,
  receiverSaved: function (done) {
    if (!receiverLevel.controllable() || speakerBar.level() === -1 || speakerBar.networkActive()) return done();
    homerelay.afterReceiverStart(done);
  },
  receiverChanged: function (target, allowed) {
    var had = receiverLevel.configured();
    if (target && target.control && (!relayTakesVolume || !homerelay.canMute())) target.control = null;
    receiverLevel.configure(target, lunaTransport.Subscription, allowed);
    if (had || receiverLevel.available()) {
      if (had) followVolumeKeys();
      remoteKeys.soundSystemChanged();
    }
  } });
// Add-on API level 2: the signal, and scopes for add-ons with the screen permission.
signal.init({
  stats: function (cb) { telemetry.collectStats(cb); },
  // The picture details come from Glasshouse Home's reader, once that has started.
  picture: function (kind, port, cb) {
    if (!homePicture) return cb(null);
    try { homePicture.picture(kind, port, cb); } catch (e) { cb(null); }
  }
});
// No capture in game mode or beside PicCap's and Hue Sync's own (lib/scopes).
var scopesGuard = null;
scopes.init({
  luna: luna,
  blocked: function (cb) {
    if (!scopesGuard) scopesGuard = scopes.guard({ piccap: piccap, huesync: huesync, luna: luna, signalFormat: telemetry.signalFormat });
    scopesGuard(cb);
  }
});
catalogModule.init({ config: CONFIG, fetch: fetchLib, screensavers: screensavers, homeLauncher: homeLauncher, nosignal: nosignal, audioLevels: audioLevels, addons: addons, version: TVWEB_VERSION, webosVersion: telemetry.detectWebosVersion(), stateDir: __dirname });
addons.refreshReceiver();
installer.init({
  config: CONFIG,
  luna: luna,
  apps: appsModule,
  fetch: fetchLib,
  updaterBusy: updater.isBusy,
  onInstalled: function () {
    appsChanged();
    appsModule.refreshLauncher();
  }
});
if (!CLI_MODE) installer.recover();

/*
 * An app removed from the dashboard is read off the list at once rather than
 * at the next minute's scan, and with MQTT on the next publish carries it to
 * Home Assistant's Launch App. publishNow is set once MQTT is up.
 */
var publishNow = function () { mqttBridge.publishNow(); };
function appsChanged() {
  telemetry.clearCache();
  telemetry.refreshInstalledApps(function () { publishNow(); });
}

pushedApps.init({
  luna: luna,
  config: CONFIG,
  stateDir: __dirname,
  uninstall: appsModule.uninstallApp,
  isProtected: appsModule.isProtected,
  onRemoved: function () { appsChanged(); }
});

pointer.init({ luna: luna, hasService: lunaTransport.hasService, config: CONFIG,
  onActivity: function () { screensavers.pointerUsed(); },
  authed: function (req) { return routes.authed(url.parse(req.url || '/', true).query, req); } });
barPress.init({
  luna: luna,
  // webOS 2 loads a bar's page at its press, in 2 s or more: not sent again before then.
  retryAtMs: onWebos2() ? [2500, 5000, 8000] : undefined,
  foreground: function () { return (liveState.state.snapshot().application || {}).app || ''; }
});
routes.init({
  signal: signal,
  scopes: scopes,
  // Where the gzipped dashboard page is kept between starts.
  stateDir: __dirname,
  barPress: barPress,
  palmbus: palmbusInfo,
  config: CONFIG,
  audioLevels: audioLevels,
  saverUp: function () { return !!liveState && saverUp(); },
  pointer: pointer,
  inputBar: inputBar,
  settingsBar: settingsBar,
  recommended: recommended,
  inputBanner: inputBanner,
  inputApps: inputApps,
  ask: askQuestion,
  sideload: sideload,
  haCamera: haCamera,
  chime: chime,
  audio: audioCapabilities,
  btAudio: btAudio,
  clock: clockFormat,
  // The News screen saver's reads; given their fetch with Home's, below.
  news: require('./lib/news'),
  piccapStatus: piccap.status,
  huesyncStatus: huesync.status,
  keyboardUp: function () {
    var kb = liveState.state.snapshot().keyboard;
    return kb && typeof kb.keyboard_visible === 'boolean' ? kb.keyboard_visible : null;
  },
  repo: repo,
  catalog: catalogModule,
  addons: addons,
  installer: installer,
  prometheus: prometheus,
  syslog: syslogForwarder,
  ntp: ntpClient,
  history: history,
  perfHistory: perfHistory,
  storageScan: storageScan,
  sysinfo: sysinfo,
  screenColour: screenColour,
  power: power,
  sshKeys: sshKeys,
  screentime: screentime,
  idlePowerOff: idlePowerOff,
  backup: backup,
  configFile: CONFIG_FILE,
  configUnavailable: configUnavailable,
  controls: controls,
  telemetry: telemetry,
  usbPower: usbPower,
  inputType: inputType,
  oled: oled,
  privacy: privacy,
  localConnectivity: localConnectivity,
  lgSettings: lgSettings,
  savedPictures: savedPictures,
  testCards: testCards,
  game: game,
  apps: appsModule,
  pushedApps: pushedApps,
  services: servicesModule,
  preload: preload,
  appDns: appDns,
  appVpn: appVpn,
  networkManager: networkManager,
  quickAccess: quickAccess,
  remoteKeys: remoteKeys,
  remoteDetect: remoteDetect,
  homeScreen: homeScreen,
  home: glasshouseHome,
  homePicture: homePicture,
  homeLauncher: homeLauncher,
  homebar: homebar,
  iptv: iptv,
  screensavers: screensavers,
  haEntity: haEntity,
  haBar: haBar,
  updater: updater,
  tvApp: tvApp,
  restartSelf: restartSelf,
  fromHomebrewChannel: fromHomebrewChannel,
  tileHidingOff: TILE_HIDING_OFF,
  assetPath: assetPath,
  assetDirs: ASSET_DIRS,
  luna: luna,
  getMqttStatus: function () { return mqttBridge.getStatus(); },
  // The Home Assistant tab's Try it: a notification or a question published to
  // this TV's own command topic, so it comes back through the broker as one
  // from Home Assistant would.
  mqttTry: function (kind, cb) { mqttBridge.mqttTry(kind, cb); },
  appsChanged: appsChanged,
  logs: logsModule,
  debugConfigured: getActiveLogLevel() === 'debug',
  version: TVWEB_VERSION,
  displayVersion: TVWEB_DISPLAY_VERSION,
  screenshots: screenshots
});

backupParts.init({
  luna: luna,
  control: controls.doControl,
  config: CONFIG,
  privacy: privacy,
  services: servicesModule,
  remoteKeys: remoteKeys,
  quickAccess: quickAccess,
  screensavers: screensavers,
  apps: appsModule,
  home: glasshouseHome,
  iptv: iptv,
  resettime: resettime,
  haBar: haBar,
  settingsBar: settingsBar,
  addons: addons,
  alwaysOnSupported: telemetry.alwaysOnSupported
});

backup.init({
  parts: backupParts,
  lgSettings: lgSettings,
  home: glasshouseHome,
  config: CONFIG,
  writeSettings: routes.writeSettings,
  about: function () { return { model: CONFIG.device && CONFIG.device.model, version: TVWEB_DISPLAY_VERSION }; },
  luna: luna,
  repo: repo,
  // The Homebrew Channel and Glasshouse's own apps are on any TV restoring one.
  keepApp: function (id) {
    return installer.SELF_UPDATING.indexOf(id) === -1 && !appsModule.PROTECTED_APP_IDS[id];
  }
});
if (!CLI_MODE) backup.startDaily();

if (WEB_ENABLED && !CLI_MODE) routes.loadUI();   // otherwise nothing will serve it

var server = http.createServer(routes.handleRequest);
server.on('upgrade', function (req, socket, head) {
  if (!pointer.handleUpgrade(req, socket, head)) socket.destroy();
});

var webEnabled = WEB_ENABLED;
var mqttEnabled = !!(CONFIG.mqtt && CONFIG.mqtt.enabled && CONFIG.mqtt.host);

/*
 * Refuse to sit there looking healthy while doing nothing. With both the
 * dashboard and the MQTT bridge switched off there is no reason for the
 * process to exist, and a silent no-op is harder to diagnose than an exit.
 */
if (!CLI_MODE && !webEnabled && !mqttEnabled) {
  console.error('server: web.enabled is false and mqtt is not configured; enable one in config.json');
  process.exit(1);
}

privacy.checkBootAdBlock(CLI_MODE);
if (!CLI_MODE) localConnectivity.start(luna);
if (!CLI_MODE) {
  // Put back the table where another tool took it off (#1716), and keep LG's
  // update check off while TV updates are blocked (#1363).
  setInterval(function () { privacy.keepTable(); }, 60000);
  privacy.checkUpdateSetting();
}
if (!CLI_MODE) {
  if (CONFIG.allowNetworkDebugger) devtools.leaveOpen();
  else devtools.blockFromNetwork();
}

if (!CLI_MODE) servicesModule.startEnforcing();
if (!CLI_MODE) appDns.start();
if (!CLI_MODE) appVpn.start();
if (!CLI_MODE) appsModule.syncLauncherPort(CONFIG.port);
if (!CLI_MODE) pushedApps.start();
// Discovery carries the icons' address once the server is listening.
if (!CLI_MODE) iconServer.start(function (err, started) { if (started) republishDiscovery(); });
// Late, so configd is up after a boot.
if (!CLI_MODE) {
  var preloadTimer = setTimeout(function () { preload.reapply(); }, 60000);
  if (preloadTimer.unref) preloadTimer.unref();
  var keysTimer = setTimeout(function () { remoteKeys.ensure(); }, 60000);
  if (keysTimer.unref) keysTimer.unref();
  var heldTimer = setTimeout(function () { lgSettings.reapply(); privacy.reapplyHeld(); }, 60000);
  if (heldTimer.unref) heldTimer.unref();
  // LG's switch for store apps updating by themselves, for the Advanced tab.
  var appUpdateTimer = setTimeout(function () { controls.readAppUpdateMode(); }, 5000);
  if (appUpdateTimer.unref) appUpdateTimer.unref();
  var heldRecheck = setInterval(function () { lgSettings.reapply(); privacy.reapplyHeld(); resettime.apply(); }, 60 * 60000);
  if (heldRecheck.unref) heldRecheck.unref();
  var keysRecheck = setInterval(function () { remoteKeys.recheckNative(); }, remoteKeys.RECHECK_MS);
  if (keysRecheck.unref) keysRecheck.unref();
}

/* Glasshouse's apps on the TV, brought up to this release at start. */
function refreshApps() {
  if (fromHomebrewChannel()) {
    // The Homebrew Channel app is the tile, so the one deploy.sh added goes.
    // Boot is the moment to do it: nothing is open, and it is never removed
    // while open. Once it is gone this finds nothing to do.
    tvApp('retire', function (r) {
      if (r && r.retired) console.log('tvapp: old tile removed; Homebrew Channel replaces it');
    });
  } else {
    // The home-screen app packages its own loading screen, name and icons at
    // install - the dashboard itself is served fresh - so bring those up to
    // date with this release. A removed app is left removed.
    refreshAtStart(function (r) {
      if (r && r.refreshed && r.ok) console.log('tvapp: refreshed to current release');
    });
  }
  // The input bar's app carries its page, so it is brought up to this
  // release however Glasshouse was updated. One that is not installed is
  // left alone: it is installed when a key is set to it.
  refreshAtStart(function (r) {
    if (r && r.refreshed && r.ok) console.log('inputbar: app refreshed to current release');
    inputBar.poke();
    // One at a time: the installer takes one job.
    tvApp('refresh', function (r2) {
      if (r2 && r2.refreshed && r2.ok) console.log('homebar: app refreshed to current release');
      // A reinstall closes the copy kept loaded, so it is loaded again now
      // rather than at the first press.
      homebar.poke();
      // The question app, installed at the first question.
      tvApp('refresh', function (r3) {
        if (r3 && r3.refreshed && r3.ok) console.log('ask: app refreshed to current release');
        if (r3 && r3.refreshed) askQuestion.forgetInstalled();
        tvApp('refresh', function (r4) {
          if (r4 && r4.refreshed && r4.ok) console.log('habar: app refreshed to current release');
          haBar.poke();
          // The camera app, installed at the first camera card.
          tvApp('refresh', function (r5) {
            if (r5 && r5.refreshed && r5.ok) console.log('hacamera: app refreshed to current release');
            if (r5 && r5.refreshed) haCamera.forgetInstalled();
            tvApp('refresh', function (r6) {
              if (r6 && r6.refreshed && r6.ok) console.log('home: blank window app refreshed to current release');
              tvApp('refresh', function (r7) {
                if (r7 && r7.refreshed && r7.ok) console.log('iptv: standalone app refreshed to current release');
                tvApp('refresh', function (r8) {
                  if (r8 && r8.refreshed && r8.ok) console.log('settingsbar: app refreshed to current release');
                  settingsBar.poke();
                  // Where a build put the bars in one shared app, theirs come back.
                  overlayRetire.run({ luna: luna, app: tvApp, haBarWanted: remoteKeys.opensHaBar }, function (r) {
                    if (!r.installed.length) return;
                    pokeBars();
                  });
                }, 'settingsbar-app');
              }, 'iptv-app');
            }, 'wakefocus-app');
          }, 'hacamera-app');
        }, 'habar-app');
      }, 'ask-app');
    }, 'homebar-app');
  }, 'inputbar-app');
}

if (CLI_MODE) {
  // A one-shot run installs a release and exits: no listener, no bridge, no
  // timers, and nothing that would fight the server already running.
} else if (webEnabled) {
  listenDualStack(server, CONFIG.port, CONFIG.host, function (err, took, fellBack) {
    if (err) throw err;
    console.log('server: listening on ' + hostPort(took, CONFIG.port) +
                (fellBack ? ' (IPv4 only, [::] gave ' + fellBack.code + ')' : '') +
                ' (control: ' + (CONFIG.allowControl ? 'on' : 'off') +
                ', power: ' + (CONFIG.allowPower ? 'on' : 'off') +
                ', auth: ' + ([signin.on() && 'password', CONFIG.token && 'token', (CONFIG.token || signin.on()) && CONFIG.readToken && 'read token']
                  .filter(Boolean).join(' + ') || 'none') + ')');
    if (CONFIG.apps && CONFIG.apps.sideload === true && !CONFIG.token) {
      console.warn('security: apps.sideload is on and no token is set; anyone who can reach port ' +
                    CONFIG.port + ' can install a package from a URL or a file');
    }
    oled.detectOled(function () {});   // resolve and log panel type up front
    telemetry.detectLogoLight(function () {});
    // Before the apps are compared with this release, as it changes what they should be.
    appSize.detect(function (changed) {
      if (changed) {
        appsModule.syncLauncherAppinfo();
        if (glasshouseHome) glasshouseHome.appSizeChanged();
      }
      refreshApps();
    });
  });
} else {
  console.log('server: web dashboard disabled (web.enabled: false) - mqtt bridge only');
  oled.detectOled(function () {});
}

if (!CLI_MODE) {
  setTimeout(checkHomebrewChannelApp, 60000);
  setInterval(checkHomebrewChannelApp, HBC_CHECK_MS);
}

// ---------------------------------------------------------------- Home Assistant Integration

/*
 * What the dashboard reports about the bridge. The MQTT client is wired up
 * once at startup against the config as it was then, so this is the only way
 * to tell whether the broker settings on screen are the ones actually running.
 */
function setupHomeAssistant() {
  mqttBridge.init({
    config: CONFIG,
    version: TVWEB_VERSION,
    luna: luna,
    controls: controls,
    doControl: doControl,
    telemetry: telemetry,
    liveState: liveState,
    directVolume: speakerBar.directVolume,
    notificationState: notificationState,
    oled: oled,
    game: game,
    lgSettings: lgSettings,
    savedPictures: savedPictures,
    history: history,
    idlePowerOff: idlePowerOff,
    power: power,
    piccap: piccap,
    huesync: huesync,
    pointer: pointer,
    remotebuttons: remotebuttons,
    remoteKeys: remoteKeys,
    iconServer: iconServer,
    updater: updater,
    askQuestion: askQuestion,
    haCamera: haCamera,
    chime: chime,
    addons: addons,
    glasshouseHome: glasshouseHome,
    iptv: iptv,
    playingChannel: playingChannel,
    piccapWanted: piccapWanted,
    huesyncWanted: huesyncWanted,
    toInt: toInt,
    hostPort: hostPort
  });
  mqttBridge.start();
}

/*
 * Liveness marker for the watchdog in tvwebctl.
 *
 * A wedged server keeps its port open and its process alive, so "is it
 * listening" proves nothing: on 2026-09-09 the loop froze inside libuv's
 * spawn path - a forked child deadlocked on a futex before reaching exec, so
 * the parent blocked forever reading the 4-byte exec-error pipe - and the
 * dashboard, MQTT and everything else stopped while the process looked fine.
 * A timer that stops firing is the signal that catches it. /var/run is tmpfs,
 * so this costs no flash writes.
 */
var BEAT_FILE = '/var/run/tvweb.beat';

/* Seconds, not milliseconds: the watchdog is busybox ash, whose arithmetic is
   32-bit, and a 13-digit millisecond stamp overflows it into nonsense. */
function heartbeat() {
  fs.writeFile(BEAT_FILE, String(Math.floor(Date.now() / 1000)), function () {});
  screenshots.cleanup();
}

/*
 * Where Glasshouse Home did not load, the boot hook may already have put it in
 * LG's Home's place, and Home would open a page this server no longer serves.
 * LG's Home is put back as the boot hook does when sam refuses the takeover.
 * Nothing can be done where home-takeover.js is the file missing.
 */
function releaseUnloadedHome() {
  var script = path.join(__dirname, 'lib', 'home-takeover.js');
  if (!fs.existsSync(script)) return console.error('home: lib/home-takeover.js is missing too; LG\'s Home not checked');
  execFile(process.execPath, [script, '--release'], { timeout: 90000 }, function (err, out, errOut) {
    var said = String(out || '').trim() || String(errOut || '').trim();
    if (err) console.error('home: could not give LG\'s Home its place back: ' + (said || err.message));
    else console.log(said || 'home: LG\'s Home is in its place');
  });
}

/*
 * A programme the owner asked to be reminded of starts in a minute: asked on
 * the TV, Watch playing its channel on Glasshouse Home. Not asked with the
 * screen off; nor over another question, whose place it would take.
 */
var REMINDER_ASK = 'iptv-reminder';
var reminderAsked = null;
/*
 * The TV on, as live state has it: pictureOn is known only from the first
 * change of power state after the server starts, so a reminder after an
 * update or a restart was taken for one with the screen off (a C6).
 */
function tvIsOn() {
  return !liveState || (liveState.state.snapshot().power || {}).systemOn !== false;
}
function askReminder(r) {
  var tvOn = tvIsOn();
  // Nor over a camera card, such as a doorbell's, which the question would close.
  var cardUp = askQuestion.busy() || haCamera.busy();
  if (!tvOn || cardUp) {
    console.log('iptv: reminder for ' + r.id + ' not asked: ' + (tvOn ? 'a question or camera card is up' : 'the TV is off'));
    return;
  }
  reminderAsked = r;
  var at = new Date(r.start), hours = at.getHours(), mins = (at.getMinutes() < 10 ? '0' : '') + at.getMinutes();
  // In the TV's own 12 or 24 hour time, as every clock Glasshouse draws.
  var time = clockFormat.hour12()
    ? ((hours % 12) || 12) + ':' + mins + ' ' + (hours < 12 ? msg('common.am', 'AM') : msg('common.pm', 'PM'))
    : (hours < 10 ? '0' : '') + hours + ':' + mins;
  askQuestion.ask({
    id: REMINDER_ASK,
    title: r.title,
    message: r.channel ? msg('srv.iptv.reminderOn', 'Starts at {time} on {channel}', { time: time, channel: r.channel })
      : msg('srv.iptv.reminderAt', 'Starts at {time}', { time: time }),
    // Record only where the channel has the MPEG-TS stream a recording writes.
    options: [{ id: 'watch', label: msg('srv.iptv.reminderWatch', 'Watch') }]
      .concat(r.recordable ? [{ id: 'record', label: msg('srv.iptv.reminderRecord', 'Record') }] : [])
      .concat([{ id: 'later', label: msg('srv.iptv.reminderNo', 'Not now') }]),
    timeout: 120
  }, function (res) {
    if (!res || !res.ok) reminderAsked = null;
  });
}

// The answer to a reminder, which goes no further (it is not Home Assistant's).
function onReminderAnswer(ev) {
  if (!ev || ev.id !== REMINDER_ASK) return false;
  var r = reminderAsked;
  reminderAsked = null;
  if (r && ev.event_type === 'answer' && ev.choice === 'watch' && r.pl === iptv.tunerId && !(glasshouseHome && iptv.tunerPlaysHere(r.key))) {
    // One of the TV's own channels: LG's Live TV. One locked with the PIN is opened from the guide, which asks for it.
    iptv.openTuner(r.key, '', function (res) {
      if (res && res.ok) return;
      if (res && res.error === 'pin' && glasshouseHome) return glasshouseHome.openInternetTv(function () {});
      console.error('iptv: reminder could not open ' + r.id + ': ' + ((res && res.error) || 'no answer'));
    });
  } else if (r && ev.event_type === 'answer' && ev.choice === 'watch' && glasshouseHome) {
    glasshouseHome.playChannel(r.pl, r.key, function (res) {
      if (!res || !res.ok) console.error('iptv: reminder could not play ' + r.id + ': ' + ((res && res.error) || 'no answer'));
    });
  }
  // Recorded to the USB stick instead, and said in a toast either way: nothing else shows it was taken.
  if (r && ev.event_type === 'answer' && ev.choice === 'record') {
    iptv.addRecording({ id: r.id, start: r.start, end: r.end, title: r.title }, function (res) {
      // Already set to record is as good as set now.
      var ok = !!(res && (res.ok || res.error === 'already'));
      if (!ok) console.error('iptv: reminder could not record ' + r.id + ': ' + ((res && res.error) || 'no answer'));
      var text = ok ? msg('srv.iptv.reminderRecording', '{title} will be recorded to the USB stick', { title: r.title })
        : res && res.error === 'no-stick' ? msg('srv.iptv.reminderNoStick', '{title} is not recorded: no USB stick with room', { title: r.title })
          : msg('srv.iptv.reminderNoRecord', '{title} could not be recorded', { title: r.title });
      // In the TV's language: a toast has no page to translate it.
      doControl('toast', say.forLocale(text, clockFormat.qtLocale()), function () {});
    });
  }
  return true;
}

// Glasshouse Home started, where its files loaded.
function startGlasshouseHome() {
  homePicture.init({ telemetry: telemetry, oled: oled, luna: luna, Subscription: lunaTransport.Subscription });
  homePicture.want('tv', (liveState.state.snapshot().power || {}).systemOn !== false);
  var homeWatchesForeground = false;
  iptv.init({
    stateDir: __dirname,
    launch: children.launch,
    // The same curl or wget the updater found, then the usual places.
    clients: function () {
      var list = [fetchLib.client(), CONFIG.update && CONFIG.update.client];
      fetchLib.clientDirs().forEach(function (d) { list.push(d + '/curl', d + '/wget'); });
      return list.filter(function (c) { return typeof c === 'string' && c; });
    },
    version: TVWEB_VERSION,
    luna: luna,
    oldPlayer: /^2\./.test(String(telemetry.detectWebosVersion() || '')),
    // Logos for the TV's own channels (lib/iptv-logos).
    getJson: fetchLib.getJson,
    fetchFile: fetchLib.fetchLimited,
    // The TV's own channels in the IPTV guide: the versions their listings are known on, or are between.
    tunerSupported: function () { return /^(3|4|5|6|7|8|9|10|11)\./.test(String(telemetry.detectWebosVersion() || '')); },
    Subscription: lunaTransport.Subscription,
    busSubscribe: lunaTransport.busSubscribe,
    onChange: function () { iptvLineupChanged(); },
    onFront: function () { iptvFrontChanged(); },
    radioSaver: function () { return !!(glasshouseHome && glasshouseHome.layout().radioSaver); },
    onReminder: askReminder,
    // The TV's local time against UTC, in minutes, for a catch-up address naming the date and hour: the TV's
    // own clock where the history has read it, as node's time zone on the TV can be UTC.
    catchupOffset: function (ms) {
      var local = history.localNow();
      return local === null ? -new Date(ms).getTimezoneOffset() : Math.round((local - Date.now()) / 900000) * 15;
    },
    // How long after a start or a wake overdue jobs wait. Longer on webOS 2, where
    // reading a guide kept a 55EG910V busy for eight minutes. In the file, for the emulator.
    catchupMs: CONFIG.iptv && typeof CONFIG.iptv.catchupMs === 'number' ? CONFIG.iptv.catchupMs
      : onWebos2() ? 20 * 60000 : undefined,
    // File-only, for the emulator: where USB sticks are mounted, and the list of mounts.
    usbRoot: CONFIG.iptv && typeof CONFIG.iptv.usbRoot === 'string' ? CONFIG.iptv.usbRoot : undefined,
    mountsFile: CONFIG.iptv && typeof CONFIG.iptv.mountsFile === 'string' ? CONFIG.iptv.mountsFile : undefined
  });
  var weather = require('./lib/weather');
  weather.init({ getJson: fetchLib.getJson });
  var news = require('./lib/news');
  // A feed is stopped at its size limit as it downloads, not after (lib/fetch).
  news.init({ fetchFile: function (url, file, cb) { return fetchLib.fetchLimited(url, file, news.FEED_MAX_BYTES, cb); } });
  glasshouseHome.init({
    pageBrowser: function () { return browsers.chosen(CONFIG); },
    beforeLaunch: appVpn.beforeLaunch,
    // webOS 11 with the Home key changed: LG's Home stays drawn under Glasshouse Bar unless it is closed.
    lgHomeUnderBar: remoteKeys.nativeHomeBarOn,
    dismissBar: function (cb) { barPress.dismiss(homebar.APP, cb); },
    screensavers: screensavers,
    weather: weather,
    news: news,
    haEntity: haEntity,
    haBar: haBar,
    ensureHaBarApp: function () { tvApp('install', function () {}, 'habar-app'); },
    ensureWakeFocusApp: function () { tvApp('install', function () {}, 'wakefocus-app'); },
    cardShowing: function () { return askQuestion.busy() || haCamera.busy(); },
    // Home Assistant's Channel select shows what Live TV is on.
    channelWanted: function () { return mqttBridge.wantsTvChannel(); },
    channelChanged: function () { mqttBridge.onTvChannelChanged(); },
    mqttOn: function () { return !!(CONFIG.mqtt && CONFIG.mqtt.enabled && CONFIG.mqtt.host); },
    // What the dashboard's Remote section shows: the level, the step it stands
    // in for, and whether it can be read at all. null with no remote paired.
    remoteBattery: function () {
      var remote = telemetry.remoteInfo();
      return remote ? { level: remote.battery, step: remote.batteryStep, status: remote.batteryStatus } : null;
    },
    iptv: iptv,
    luna: luna,
    // A launch sam holds while it asks about the app's update.
    lunaHeld: lunaTransport.callHeld,
    lunaStats: lunaTransport.stats,
    Subscription: lunaTransport.Subscription,
    blockedBy: privacy.blockedBy,
    tvInfo: compatTv,
    liveState: liveState,
    history: history,
    stateDir: __dirname,
    webosVersion: telemetry.detectWebosVersion(),
    webosLite: telemetry.isWebosLite(),
    port: CONFIG.port,
    samrescan: samrescan,
    injectKey: controls.injectKey,
    // Which ports have something plugged in, where eim does not say (webOS 4).
    hdmiInputs: telemetry.hdmiInputs,
    hdmiSignal: telemetry.hdmiSignalByInput,
    // The standalone app on webOS 4, and removing the one earlier builds installed elsewhere.
    installApp: function (action, cb) { tvApp(action, cb, 'home-app'); },
    iptvApp: function (action, cb) { tvApp(action, cb, 'iptv-app'); },
    // Start on Glasshouse Home: its input's app (lib/homeinput); its marker beside tvwebctl.
    homeInputApp: function (action, cb) { tvApp(action, cb, 'home-input-app'); },
    homeInputDir: __dirname,
    launcherChosen: function () { return !!(homeLauncher && homeLauncher.chosen()); },
    launcherTitle: function () { return homeLauncher ? homeLauncher.chosenTitle() : null; },
    // What opens after an app closes: the setting is Glasshouse Bar's too, which keeps LG's value.
    syncLastApp: homebar.syncLastApp,
    lastInputSet: homebar.lastInputSet,
    closesToInput: homebar.lastInputWanted,
    setHomeKey: remoteKeys.setHome,
    homeKeyApp: remoteKeys.homeApp,
    setStarting: remoteKeys.setStarting,
    readsHomeKey: function () { return remotebuttons.isSupported(); },
    homeRelay: homerelay,
    build: TVWEB_DISPLAY_VERSION + '@' + Date.now(),
    homeKeys: function (on) {
      if (remotebuttons.isSupported()) remotebuttons.want('home', on);
      homePicture.want('home', on);
      earlyNotice('home', on);
      // What is in front, which the MQTT bridge starts only with a broker.
      if (on !== homeWatchesForeground) liveState[on ? 'startGroup' : 'stopGroup']('application');
      homeWatchesForeground = on;
    },
    pictureDetails: function (on) { homePicture.want('details', on); },
    onDeviceNames: function () { telemetry.expireInputNames(); },
    onSurfaceTone: remoteKeys.surfaceToneChanged,
    onNotices: remoteKeys.noticesChanged,
    onInputBarPress: remoteKeys.inputBarPressChanged,
    onHomeOpensBar: remoteKeys.homeOpensBarChanged,
    onTvUp: remoteKeys.homeTvChanged,
    handOverTileHiding: function (hide) { appsModule.handOverToHome(hide); }
  });
  homeLauncher.init({
    stateDir: __dirname,
    version: TVWEB_DISPLAY_VERSION,
    changed: function () { if (glasshouseHome) glasshouseHome.launcherChanged(); }
  });
  // Its app packages its loading page and splash at install, so it is
  // brought up to this release, once it is not in front.
  bootHook.after(function () { glasshouseHome.start(function () { glasshouseHome.refreshApp(); }); });
  iptv.start();
  // The Guide key set to the IPTV guide acts only while there is a playlist.
  remoteKeys.availabilityChanged();
  setInterval(remoteKeys.availabilityChanged, 30000);
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'systemOn' && ev.value === true) iptv.woke();
  });
}

if (!CLI_MODE) {
  heartbeat();
  clockFormat.refresh();
  setInterval(heartbeat, 20000);

  // HDMI tile titles on webOS 9's Home (lib/homescreen.js): EIM cannot be
  // subscribed to, so they are read again when Home opens, which is when they
  // show, and once CEC devices have had time to announce themselves after the
  // TV switches on. Never in standby.
  var refreshHomeTitles = function () {
    var p = liveState.state.snapshot().power;
    if (p && p.systemOn === false) return;
    homeScreen.refreshInputTitles();
  };
  refreshHomeTitles();

  bootHook.after(function () {
    screensavers.restageScreensaver();
    screensavers.adoptLaunched();
    screensavers.clearOldPreviews();
  });

  // Started here so its start positions are taken now; without a hostname in
  // config it sends nothing until it has the device name to send as.
  syslogForwarder.init({ config: CONFIG });
  syslogForwarder.start();
  power.init({ luna: luna, syslog: syslogForwarder, historyFile: '/var/lib/tvweb/power-ons.json',
    seedFrom: ['/var/lib/tvweb/tvweb.log.1', '/var/lib/tvweb/tvweb.log'] });
  power.start();
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'state') {
      speakerBar.powerChanged(ev.value);
      volumeOverlay.powerChanged(ev.value);
      power.stateChanged(ev.value);
      resettime.apply();
    }
  });
  liveState.groups.power.onReply = function (response) {
    try { screensavers.powerReply(response); } catch (e) { console.error('screensaver: ' + e.message); }
    try { idlesaver.powerReply(response); } catch (e) { console.error('idlesaver: ' + e.message); }
    if (glasshouseHome) {
      try { glasshouseHome.powerReply(response); } catch (e) { console.error('home: ' + e.message); }
    }
  };
  // Its own start, as the MQTT bridge starts every group only with a broker.
  require('./lib/addon-events').watch({ liveState: liveState, config: CONFIG, addons: addons });
  liveState.startGroup('power');
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'systemOn' && ev.value === true) setTimeout(refreshHomeTitles, 20000);
    if (homePicture && ev.group === 'power' && ev.key === 'systemOn') homePicture.want('tv', ev.value !== false);
    // LG puts its own streaming buttons back around each change, not always announced.
    if (ev.group === 'power' && ev.key === 'state') remoteKeys.powerChanged(ev.value);
    if (ev.group === 'power' && ev.key === 'state') btStandby.powerChanged(ev.value);
    if (ev.group === 'power' && ev.key === 'state') usbPower.powerChanged(ev.value);
    if (ev.group === 'power' && ev.key === 'state') fastScreen.powerChanged(ev.value);
    if (ev.group === 'surface' && ev.key === 'control_app_id' && ev.value === 'com.webos.app.home') refreshHomeTitles();
  });

  ntpClient.init({ config: CONFIG, luna: luna });
  ntpClient.start();

  history.init({ config: CONFIG, luna: luna, liveState: liveState, appTitle: telemetry.appTitle, inputTitle: telemetry.inputTitle });
  history.start();
  perfHistory.init({ liveState: liveState, appTitle: telemetry.appTitle, presentCpus: telemetry.presentCpus, socTemp: telemetry.socTemp, socMhz: telemetry.socMhz });
  perfHistory.start();
  liveState.startGroup('application');
  screensavers.onLaunchedChange(perfHistory.screensaverChanged);
  // The HDMI view's link error counts, kept from when a link comes up.
  require('./lib/hdmilink').startTally(telemetry.readHdmiReceiverStatus);
  storageScan.init({
    listApps: function (cb) {
      luna('com.webos.applicationManager/listApps', {}, function (res) { cb((res && res.apps) || []); });
    }
  });
  screentime.init({ config: CONFIG, liveState: liveState, control: controls.doControl, injectKey: controls.injectKey, keyBack: controls.KEY_BACK });
  screentime.start();
  saverPowerOff.init({ config: CONFIG, liveState: liveState, control: controls.doControl,
    launchedShowing: screensavers.launchedShowing, launchedRunning: screensavers.launchedRunning });
  screensavers.onLaunchedChange(saverPowerOff.launchedChanged);
  saverPowerOff.start();
  idlePowerOff.init({ config: CONFIG, liveState: liveState, control: controls.doControl,
    translate: function (text) { return say.forLocale(text, clockFormat.qtLocale()); },
    supported: remotebuttons.isSupported,
    watchKeys: function (on) { remotebuttons.want('idlePowerOff', on); } });
  idlePowerOff.start();
  muteDim.init({ config: CONFIG, liveState: liveState, luna: luna, stateDir: __dirname,
    receiver: { muted: speakerBar.receiverMuted, checkMute: receiverLevel.checkMute } });
  muteDim.start();
  inputType.start();
  pictureTimes.init({ luna: luna, saved: savedPictures, liveState: liveState });
  pictureTimes.start();

  if (glasshouseHome && homePicture) startGlasshouseHome();
  else releaseUnloadedHome();
  /*
   * Registered before the MQTT bridge's handlers, which exit, so it runs
   * first. With no bridge it is the only handler, and exits itself.
   */
  process.on('SIGTERM', function () {
    history.flush();
    if (glasshouseHome) glasshouseHome.flush();
    if (iptv) iptv.stop();
    pushedApps.stop();
    remoteKeys.stopNativeFilter();
    if (screensavers && screensavers.closeFallback) screensavers.closeFallback();
    speakerBar.shutdown();
    tvVolume.stop();
    if (process.listeners('SIGTERM').length === 1) process.exit(0);
  });
  process.on('SIGINT', function () {
    history.flush();
    if (glasshouseHome) glasshouseHome.flush();
    if (iptv) iptv.stop();
    pushedApps.stop();
    remoteKeys.stopNativeFilter();
    if (screensavers && screensavers.closeFallback) screensavers.closeFallback();
    speakerBar.shutdown();
    tvVolume.stop();
    if (process.listeners('SIGINT').length === 1) process.exit(0);
  });

  remoteBattery.init({
    luna: luna,
    stateDir: __dirname,
    webosVersion: telemetry.detectWebosVersion(),
    getRemoteInfo: telemetry.readRemoteInfo,
    onLevel: function (level) {
      console.log('remote: battery ' + level + '%');
      telemetry.expireStats();
    }
  });
  remoteBattery.start(function () {
    var p = liveState.state.snapshot().power;
    return !!(p && p.systemOn);
  });
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'systemOn' && ev.value === true) remoteBattery.poweredOn();
  });
  // Always, as a server set from the dashboard later starts the client then.
  // sync() does nothing while no server is set.
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'systemOn' && ev.value === true) ntpClient.sync();
  });
  // A C5 (webOS 10.3) has every app's preloading enabled again at each switch-on,
  // and LG's settings held off here may have been switched on again meanwhile.
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'systemOn' && ev.value === true) {
      preload.resend();
      lgSettings.reapply();
      privacy.reapplyHeld();
    }
  });
  // The input bar is preloaded while a remote key opens it and the TV is on.
  inputBar.start();
  homebar.start();
  if (onWebos2()) require('./lib/playercheck').start({ luna: luna });
  haBar.start();
  settingsBar.start();
  var saverWasUp = saverUp();
  function saverChanged() {
    var up = saverUp();
    if (saverWasUp && !up) pokeBars(BARS_AFTER_SAVER_MS);
    saverWasUp = up;
  }
  screensavers.onLaunchedChange(function (launched) { saverLaunched = launched; saverChanged(); });
  liveState.state.onChange(function (ev) {
    if (ev.group !== 'power') return;
    if (ev.key === 'state') saverChanged();
    if (ev.key === 'systemOn' && ev.value === true) {
      pokeBars();
      inputApps.start();
    }
  });

  telemetry.detectDeviceInfo(function() {
    syslogForwarder.setHostname(CONFIG.device && CONFIG.device.name);
    setupHomeAssistant();
  });

  // Not at startup: a reboot brings the whole house back at once, and nothing
  // about this is urgent.
  updater.scheduleUpdateChecks(120000);
}

/*
 * The one-shot modes. Last in the file so every function they use is defined,
 * and so nothing above has started a server this process is about to end.
 *
 * Exit 3 from --update means there was nothing newer, which tvwebctl reads as
 * "no restart needed" rather than as a failure.
 */
if (CLI_MODE === 'check') {
  updater.checkForUpdate(true, function (err, summary) {
    if (err) { console.error(err.message); process.exit(1); }
    console.log('installed v' + TVWEB_DISPLAY_VERSION + ', latest v' + summary.latest +
                (summary.available ? ' - update available' : ' - up to date'));
    process.exit(0);
  });
} else if (CLI_MODE === 'update') {
  updater.installUpdate({ force: CLI_FORCE }, function (r) {
    if (!r.ok) { console.error(r.error); process.exit(1); }
    if (!r.updated) { console.log(r.note + ' (v' + r.installed + ')'); process.exit(3); }
    // The app's installer restarts the server itself, after moving the files.
    if (r.restarting) { console.log('installed the v' + r.latest + ' package; its installer restarts the server'); process.exit(3); }
    console.log('installed v' + r.latest + ' over v' + r.installed + ', ' + r.files + ' files');
    process.exit(0);
  });
} else if (CLI_MODE === 'rollback') {
  updater.rollbackUpdate({ force: CLI_FORCE }, function (r) {
    if (!r.ok) { console.error(r.error); process.exit(1); }
    console.log('restored v' + r.restored + ', ' + r.files + ' files');
    process.exit(0);
  });
}
