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
var TVWEB_VERSION = '0.184.0';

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
var execFile = child_process.execFile;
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
var pushedApps = require('./lib/pushedapps');
var btStandby = require('./lib/btstandby');
var iconServer = require('./lib/iconserver');
var samrescan = require('./lib/samrescan');
var servicesModule = require('./lib/services');
var haVoice = require('./lib/havoice');
var preload = require('./lib/preload');
var appDns = require('./lib/appdns');
var appHosts = require('./lib/apphosts');
var localConnectivity = require('./lib/local-connectivity');
var doh = require('./lib/doh');
var quickAccess = require('./lib/quickaccess');
var remoteKeys = require('./lib/remotekeys');
var cecVolume = require('./lib/cecvolume');
var speakerBar = require('./lib/speakerbar');
var volumeOverlay = require('./lib/volumeoverlay');
var inputBar = require('./lib/inputbar');
var askQuestion = require('./lib/ask');
var haCamera = require('./lib/hacamera');
var dlnaRenderer = require('./lib/dlna-renderer');
var updateAsk = require('./lib/updateask');
var inputBanner = require('./lib/inputbanner');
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
/** @type {typeof import('./lib/iptv')} */
var iptv = null;
var iptvLineupChanged = function () {};   // set once MQTT is up
var iptvFrontChanged = function () {};
try {
  glasshouseHome = require('./lib/home');
  homePicture = require('./lib/home-picture');
  homeLauncher = require('./lib/home-launcher');
  iptv = require('./lib/iptv');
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
var reconnectStatus = require('./lib/reconnect-status');
var topics = require('./lib/topics');
var notifications = require('./lib/notifications');
var lunaTransport = require('./lib/luna');
var say = require('./lib/say');
var lgSettings = require('./lib/lgsettings');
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
var remoteBattery = require('./lib/remotebattery');
var backup = require('./lib/backup');
var backupParts = require('./lib/backup-parts');
var resettime = require('./lib/resettime');
var power = require('./lib/power');
var names = require('./lib/names');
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
   * The dashboard's screen glow: whether a dashboard may read the colours on
   * screen (lib/screencolour.js) to light its page. Each browser switches the
   * glow on for itself; off here, none can.
   */
  screenGlow: {
    allowed: true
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

function normalizeReadToken(cfg) {
  var reason = null;
  if (typeof cfg.readToken !== 'string') reason = 'not a string';
  else if (!cfg.readToken) return null;
  else if (!cfg.token) reason = 'no token set';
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
      if (fs.existsSync(paths[i])) {
        var raw = fs.readFileSync(paths[i], 'utf8');
        var userConf = JSON.parse(raw);
        for (var k in userConf) {
          if (typeof userConf[k] === 'object' && userConf[k] !== null && !Array.isArray(userConf[k])) {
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
      console.warn('config: error reading ' + paths[i] + ': ' + e.message);
    }
  }
  normalizeReadToken(CONFIG);
}
loadConfig();
// Old config keys folded or preserved on upgrade.
(function migrateConfigFile() {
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
  var palmbusBoot = '';
  try { palmbusBoot = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch (e) {}
  var palmbusOn = lunaTransport.configurePalmbus({
    setting: typeof CONFIG.lunaViaPalmbus === 'boolean' ? CONFIG.lunaViaPalmbus : null,
    tried: compat.standing('palmbus', telemetry.detectWebosVersion()) === 'tried',
    stateDir: __dirname,
    version: TVWEB_DISPLAY_VERSION,
    boot: palmbusBoot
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

lgSettings.init({ luna: luna, lunaCached: lunaCached, clearLunaCache: clearLunaCache, stateDir: __dirname });
audioCapabilities.init({ luna: luna, lunaCached: lunaCached, clearLunaCache: clearLunaCache, hdmiReceiverMap: telemetry.hdmiReceiverMap });
btAudio.init({ luna: luna, clearLunaCache: clearLunaCache });
game.init({ lunaCached: lunaCached, inputKey: telemetry.inputKey });
appHosts.init({});
privacy.init({ stateDir: __dirname, luna: luna, lunaCached: lunaCached, config: CONFIG, lgSettings: lgSettings, services: servicesModule, appHosts: CLI_MODE ? null : appHosts });
oled.init({ luna: luna, lunaFirst: lunaTransport.callFirst, config: CONFIG });
screenColour.init({ luna: luna });
samrescan.init({ luna: luna });
appsModule.init({ luna: luna, config: CONFIG });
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
  kept: function () { return remoteKeys.haVoiceOn() ? ['voiceinput.service'] : []; } });
preload.init({ luna: luna, stateDir: __dirname });
doh.init({});
appDns.init({ luna: luna, stateDir: __dirname, doh: doh });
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
// Set up screenshot settings before the remote keys start following them.
screenshots.init({
  maxMiB: CONFIG.screenshots && CONFIG.screenshots.maxMiB,
  enabled: !!(CONFIG.screenshots && CONFIG.screenshots.enabled === true),
  luna: luna,
  toast: function (message) {
    doControl('toast', say.forLocale(message, clockFormat.qtLocale()), function () {});
  },
  writeSettings: routes.writeSettings,
  onChange: remoteKeys.screenshotsChanged
});
remoteKeys.init({ cecLog: cecVolume.hasLog, screenshots: function () { return screenshots.isEnabled(); }, detectRemotes: detectRemotes, luna: luna, addons: addons, subscription: lunaTransport.Subscription, services: servicesModule, inputNames: telemetry.inputNameMap, stateDir: __dirname,
  // Whether the picture is HDR, for Glasshouse's volume looks to be dimmed.
  readPicture: telemetry.getPictureEngineInfo,
  port: CONFIG.port,
  webosVersion: telemetry.detectWebosVersion(),
  takeScreenshot: screenshots.take,
  watchScreenshotKeys: function (on) { remotebuttons.want('screenshots', on); },
  lunaUrgent: lunaTransport.callUrgent,
  colorButtonsSupported: function () { return remotebuttons.findRcuDevices().length > 0; },
  watchColorButtons: function (on) { remotebuttons.want('remoteKeys', on); },
  channelButtonsSupported: function () { return remotebuttons.findRcuDevices().length > 0; },
  watchChannelButtons: function (on) { remotebuttons.want('remoteKeysChannel', on); },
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
  piccap: function () { return !!(piccap && piccap.isInstalled()); },
  togglePiccap: function (cb) { if (piccap) piccap.toggle(cb); },
  // The compositor restarts for a change to LG's key handler: Glasshouse Home's view is opened afresh.
  compositorRestarted: function () { if (glasshouseHome) glasshouseHome.reopenAfterCompositor(); },
  homeAssistant: function () { return !!(CONFIG.mqtt && CONFIG.mqtt.enabled && CONFIG.mqtt.host); },
  // The input bar: offered where lib/inputbar.js allows it, its app installed
  // when a key is set to it, and preloaded from then on.
  inputBarAllowed: function () { return inputBar.allowed(); },
  inputBarApp: function (action, cb) { tvApp(action, cb, 'inputbar-app'); },
  onInputBarKey: function () { inputBar.poke(); },
  // Glasshouse Bar on a key beside Glasshouse Home (#1499): offered where the
  // Bar is, its app installed for the key unless the Bar is the launcher.
  homeBarAllowed: function () { return inputBar.allowed(); },
  homeBarApp: function (action, cb) { tvApp(action, cb, 'homebar-app'); },
  homeBarLauncher: function () { return homebar.enabled(); },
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
  // The receiver's volume bar switched on or off on the Remote tab.
  speakerBarChanged: function () { speakerBar.refresh(); },
  speakerOverlay: function (level, cb) { volumeOverlay.show(level, false, cb); },
  // Home Assistant voice: offered where it can work, and the microphone kept on while a key is set to it.
  haVoiceAvailable: function () { return haVoice.available(); },
  haVoiceChanged: function (on) { servicesModule.applyKept(); return on; },
  // A channel key set to Brightness, on webOS 11, while Glasshouse Home has a Home Assistant tile that steps in focus.
  homeAdjustStep: function (id, dir, cb) {
    haBar.act(id, 'step', dir, function (r) { cb(r && r.ok ? r.tile : null); });
  } });
// An ARC receiver's level, from LG's CEC log, drawn by the remote key filter's
// bar in place of LG's, which over ARC shows only the first. Only while switched on.
// On webOS 11, where that bar cannot be drawn, the input bar's app draws the
// level in an overlay (lib/volumeoverlay.js), with LG's bar hidden for as long.
volumeOverlay.init({ luna: luna, stateDir: __dirname,
  installApp: function (action, cb) { tvApp(action, cb, 'inputbar-app'); } });
speakerBar.init({ cecVolume: cecVolume, subscription: lunaTransport.Subscription,
  setLevel: function (level) { remoteKeys.setSpeakerVolume(level); },
  enabled: remoteKeys.speakerBarWanted,
  following: function (on) { volumeOverlay.following(on && remoteKeys.speakerOverlayOn()); },
  muted: function (level) { if (remoteKeys.speakerOverlayOn()) volumeOverlay.show(level, true); },
  // The overlay shows a key at once when the step is known: a Sonos Beam reports 0.3 to 0.5 s after it.
  learnedWaitMs: function () { return remoteKeys.speakerOverlayOn() ? 0 : undefined; } });
speakerBar.refresh();
if (!CLI_MODE) {
  // Whether this is webOS 11 is configd's to answer, so the overlay's setting is read again once it has;
  // and LG's bar is put back where a server that was killed left it hidden.
  // configd can refuse while the TV is still starting, which left the overlay off until
  // the setting was switched off and on: asked again every 10 s until it answers.
  var nativeTries = 0;
  (function askNative() {
    remoteKeys.hasNativeFilters(function () {
      if (!remoteKeys.nativeFiltersKnown() && ++nativeTries < 30) return setTimeout(askNative, 10000);
      speakerBar.refresh();
    });
  })();
  setTimeout(function () { if (!volumeOverlay.isActive()) volumeOverlay.showLgBar(); }, 20000);
}
// A question on the screen from Home Assistant; the answer goes back to MQTT
// once the bridge is up (onAskAnswer is set in setupHomeAssistant).
var onAskAnswer = null;
askQuestion.init({
  luna: luna,
  tvApp: function (action, cb) { tvApp(action, cb, 'ask-app'); },
  // A question opening closes the camera card's window: tell Home Assistant now.
  onShow: function () { haCamera.replace(); },
  publish: function (ev) {
    console.log('ask: ' + ev.id + ' ' + ev.event_type + (ev.choice ? ' ' + ev.choice : ''));
    // Glasshouse's own question about a release is not Home Assistant's.
    if (updateAsk.onAskEvent(ev)) return;
    if (onReminderAnswer(ev)) return;
    if (onAskAnswer) onAskAnswer(ev);
  }
});

// A Home Assistant camera on the screen, as for a doorbell; what became of
// the card goes back to MQTT once the bridge is up (set in setupHomeAssistant).
var onCameraEvent = null;
haCamera.init({
  luna: luna,
  tvApp: function (action, cb) { tvApp(action, cb, 'hacamera-app'); },
  haReady: function () { return haEntity.configured(); },
  webos: telemetry.detectWebosVersion(),
  // A camera card opening closes the question's window: tell Home Assistant now.
  onShow: function () { askQuestion.replace(); },
  publish: function (ev) {
    console.log('hacamera: ' + ev.id + ' ' + ev.event_type + (ev.choice ? ' ' + ev.choice : ''));
    if (onCameraEvent) onCameraEvent(ev);
  }
});

dlnaRenderer.init({
  config: CONFIG.dlnaRenderer || {},
  luna: luna,
  tvApp: function (action, cb) { tvApp(action, cb, 'dlna-app'); },
  saveConfig: function (next) {
    CONFIG.dlnaRenderer = next;
    try {
      var raw = readJson(CONFIG_FILE, {}) || {};
      raw.dlnaRenderer = next;
      writeJsonAtomic(CONFIG_FILE, raw, parseInt('600', 8));
    } catch (e) {}
  },
  getPort: function () { return CONFIG.port || 8080; },
  getDefaultName: function () {
    var m = (compatTv && compatTv().model) || '';
    return m && m !== 'webOS TV' ? ('Glasshouse (' + m + ')') : 'Glasshouse TV';
  },
  getVolume: function (cb) {
    var snap = liveState ? liveState.state.snapshot() : {};
    var vol = snap.audio && typeof snap.audio.volume === 'number' ? snap.audio.volume : 25;
    var muted = !!(snap.audio && snap.audio.muted);
    cb(vol, muted);
  },
  setVolume: function (vol, cb) {
    controls.doControl('volume', vol, function () { if (cb) cb(true); });
  },
  setMute: function (muted, cb) {
    controls.doControl('mute', !!muted, function () { if (cb) cb(true); });
  },
  isStandby: function () {
    var snap = liveState ? liveState.state.snapshot() : {};
    return !!(snap.power && snap.power.systemOn === false);
  },
  wake: function (cb) {
    controls.doControl('powerOn', true, function () { if (cb) cb(true); });
  }
});

inputBar.init({
  luna: luna,
  webosVersion: telemetry.detectWebosVersion(),
  wanted: remoteKeys.opensInputBar,
  native: remoteKeys.nativeInputBar,
  tvInfo: compatTv,
  // liveState is set up further on; the bar only asks once started.
  on: function () { return !liveState || (liveState.state.snapshot().power || {}).systemOn !== false; }
});

settingsBar.init({
  luna: luna,
  lgsettings: lgSettings,
  controls: controls,
  home: glasshouseHome,
  webosVersion: telemetry.detectWebosVersion(),
  wanted: remoteKeys.opensSettingsBar,
  tvInfo: compatTv,
  clockHour12: clockFormat.hour12,
  inputNames: telemetry.inputNameMap,
  on: function () { return !liveState || (liveState.state.snapshot().power || {}).systemOn !== false; }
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
homebar.init({
  luna: luna,
  stateDir: __dirname,
  app: function (action, cb) { tvApp(action, cb, 'homebar-app'); },
  setHomeKey: remoteKeys.setHome,
  allowed: function () { return inputBar.allowed(); },
  native: remoteKeys.nativeHomeBar,
  nativeOn: remoteKeys.nativeHomeBarOn,
  applyKeys: remoteKeys.ensure,
  standing: function () { return inputBar.standing(); },
  compat: function () { return compat.info('inputBar', compatTv(), 'Glasshouse Bar'); },
  on: function () { return !liveState || (liveState.state.snapshot().power || {}).systemOn !== false; },
  byKey: remoteKeys.opensHomeBar,
  homeInFront: function () { return !!(glasshouseHome && glasshouseHome.viewInFront()); },
  lastCardApp: function () { return glasshouseHome ? glasshouseHome.lastCardApp() : ''; },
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
clockFormat.init({ luna: luna, onChange: function () { screensavers.restageScreensaver(); } });
// The reads a screen saver's own values come from: the token stays here, in
// config.json, and the saver only ever sees this server's address.
haEntity.init({ config: CONFIG, stateDir: __dirname });
haVoice.init({ luna: luna, subscription: lunaTransport.Subscription, ha: haEntity, remoteKeys: remoteKeys, stateDir: __dirname });
// Once at the start: the boot may have started the microphone without what it needs beside it.
servicesModule.applyKept(null, true);
haBar.init({
  luna: luna,
  stateDir: __dirname,
  haEntity: haEntity,
  hour12: clockFormat.hour12,
  showClock: function () { return !glasshouseHome || glasshouseHome.layout().homeBarClock !== false; },
  app: function (action, cb) { tvApp(action, cb, 'habar-app'); },
  camera: haCamera,
  on: function () { return !liveState || (liveState.state.snapshot().power || {}).systemOn !== false; },
  byKey: function () {
    return remoteKeys.opensHaBar() || quickAccess.opensHaBar() ||
      !!(glasshouseHome && glasshouseHome.haBarInHomeBar() && (homebar.enabled() || remoteKeys.opensHomeBar()));
  }
});
screensavers.init({
  luna: luna,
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
  haEntity: haEntity,
  installPreviewApp: function (runtime, cb) { tvApp('install', cb, 'saver-preview-' + runtime + '-app'); },
  // The News saver's feeds are those on the Home tab.
  newsFeeds: glasshouseHome ? function () { return glasshouseHome.newsFeeds(); } : undefined
});
idlesaver.init({ luna: luna, mediaState: telemetry.readMediaState,
  homeVideoBackground: function () { return !!(glasshouseHome && glasshouseHome.videoBackgroundActive()); },
  watching: function () { return !!(iptv && iptv.watching()); } });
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
telemetry.init({
  btStandby: btStandby,
  // The sound system's own level in place of the TV's count, while it is followed.
  soundSystemLevel: function () { return speakerBar.level(); },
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
var tvChanged = function () {};

// Set once MQTT is up: PicCap appearing or going changes the discovery.
var piccapChanged = function () {};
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
var huesyncChanged = function () {};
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

var notificationState = notifications.init({ luna: luna });

// ---------------------------------------------------------------- controls

// Hiding tiles restarts the app manager at boot, the kind of step that can
// make a boot fail, which the Homebrew Channel asks its apps not to risk.
// Doing it later would let the tiles show after every cold boot, so installs
// from there go without it.
var TILE_HIDING_OFF = 'hiding home-screen tiles is not available when installed from the Homebrew Channel';

var republishDiscovery = function () {};
var onRemoteButton = function (button, code) {
  console.log('remotebuttons: ' + button + ' button pressed (code ' + code + ')');
};

// The Magic Remote's Home on webOS 2 and 3, taken before LG's ribbon (#1522).
homerelay.init({
  onHome: function (down) {
    if (glasshouseHome) glasshouseHome.homeKey(down, 'relay');
  }
});

remotebuttons.init({
  onPhysicalKey: remoteKeys.handleScreenshotKey,
  onButton: function (button, code) {
    remoteKeys.handleColorButton(button, code);
    remoteKeys.handleChannelButton(button, code);
    onRemoteButton(button, code);
  },
  onHomeKey: function (down) {
    if (glasshouseHome) glasshouseHome.homeKey(down);
  },
  onAnyKey: function (code) {
    screensavers.keyPressed(code);
    require('./lib/art').keyPressed(code);
    idlePowerOff.keyPressed(code);
  },
  onWheel: function (step) {
    idlePowerOff.used();
    routes.homeWheel(step);
  },
  onPointer: function () {
    screensavers.pointerUsed();
  }
});

if (!CLI_MODE) remoteKeys.startColorButtons();
if (!CLI_MODE) remoteKeys.startChannelButtons();

controls.init({
  luna: luna,
  btStandby: btStandby,
  relayHolds: function () { return homerelay.running(); },
  inputBar: inputBar,
  homeBar: homebar,
  lunaUrgent: lunaTransport.callUrgent,
  piccap: piccap,
  huesync: huesync,
  clearLunaCache: clearLunaCache,
  config: CONFIG,
  pointerChanged: function () { if (!pointer.isEnabled()) pointer.stop(); },
  outputPreferenceChanged: audioCapabilities.refreshOutputPreference,
  telemetry: telemetry,
  oled: oled,
  privacy: privacy,
  services: servicesModule,
  screensavers: screensavers,
  apps: appsModule,
  lgSettings: lgSettings,
  updater: updater,
  updateAsk: updateAsk,
  inputBanner: inputBanner,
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
  onRestored: function (event) {
    if (!activeMqttClient || !activeMqttClient.connected) return;
    activeMqttClient.publish(activeMqttTopics.eventsSoundOutputRestored, JSON.stringify(event), false);
  }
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
      // The live owner stops the guard and verifies recovery before any file disappears.
      remoteKeys.restore(function (keys) {
        if (!keys) return console.error('uninstall: remote key restore failed; server kept for retry');
        forgetHomeAssistant(function () {
        // Add-ons work only through this server, so they go with it.
        addons.removeAll(function (gone, kept) {
          if (kept.length) console.error('uninstall: could not remove add-ons ' + kept.join(', '));
          // LG's block list outlives the server, so its entries come off it first.
          localConnectivity.stop();
          servicesModule.releaseBlocked();
          // A stub stays mounted over LG's program, even with its file deleted, until unmounted.
          var unstub = servicesModule.stubTargets().map(function (t) { return 'umount ' + JSON.stringify(t) + ' 2>/dev/null; '; }).join('');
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
}

// appDir: another app the same script installs, Glasshouse Home's.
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
  execFile('/bin/sh', args, { timeout: 90000 }, function (err, stdout) {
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
function pictureOnChanged(raw) {
  var state = (raw && typeof raw === 'object') ? (raw.raw || raw.state || raw) : raw;
  var mapped = power.mapState(state);
  var saver = power.isScreenSaver(mapped);
  var on = !!mapped.screenOn && !saver;
  if (!mapped.screenOn && !saver) pictureOffSince = true;
  if (on && !pictureOn && pictureOffSince) {
    pictureOffSince = false;
    updateAsk.onWake();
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
// LG's input banner closed for the remote to reach an HDMI device at once (Inputs tab).
inputBanner.init({ config: CONFIG, luna: luna, writeSettings: routes.writeSettings });
inputBanner.apply();

// Bare in the user agent: a catalog has no use for the commit.
fetchLib.init({ config: CONFIG, version: TVWEB_VERSION });
repo.init({ config: CONFIG, luna: luna, fetch: fetchLib });
addons.init({ luna: luna, installer: installer, stateDir: __dirname });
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
var publishNow = function () {};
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
  pointer: pointer,
  inputBar: inputBar,
  settingsBar: settingsBar,
  recommended: recommended,
  inputBanner: inputBanner,
  ask: askQuestion,
  haCamera: haCamera,
  dlnaRenderer: dlnaRenderer,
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
  controls: controls,
  telemetry: telemetry,
  oled: oled,
  privacy: privacy,
  localConnectivity: localConnectivity,
  lgSettings: lgSettings,
  game: game,
  apps: appsModule,
  pushedApps: pushedApps,
  services: servicesModule,
  preload: preload,
  appDns: appDns,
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
  getMqttStatus: function () {
    if (activeMqttClient && activeMqttClient.connected && activeMqttClient.latencyMs != null) {
      MQTT_STATUS.latencyMs = activeMqttClient.latencyMs;
    } else {
      MQTT_STATUS.latencyMs = null;
    }
    return MQTT_STATUS;
  },
  // The Home Assistant tab's Try it: a notification or a question published to
  // this TV's own command topic, so it comes back through the broker as one
  // from Home Assistant would.
  mqttTry: function (kind, cb) {
    var c = activeMqttClient;
    if (!c || !c.connected || !activeMqttTopics) {
      return cb({ ok: false, error: msg('srv.mqtt.tryOffline', 'Not connected to the broker.') });
    }
    if (kind === 'ask') {
      c.publish(activeMqttTopics.command('ask'), JSON.stringify({
        id: 'glasshouse-test',
        title: msg('srv.mqtt.tryAskTitle', 'Can you see this question?'),
        message: msg('srv.mqtt.tryAskMessage', 'A test from Glasshouse, sent through your MQTT broker. Answer it with the remote.'),
        timeout: 30
      }), false);
    } else {
      c.publish(activeMqttTopics.command('notify'),
        msg('srv.mqtt.tryNotify', 'This came through your MQTT broker, as one from Home Assistant would.'), false);
    }
    cb({ ok: true });
  },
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
  resettime: resettime,
  haBar: haBar,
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
                ', auth: ' + (CONFIG.token ? (CONFIG.readToken ? 'token + read token' : 'token') : 'none') + ')');
    if (CONFIG.apps && CONFIG.apps.sideload === true && !CONFIG.token) {
      console.warn('security: apps.sideload is on and no token is set; anyone who can reach port ' +
                    CONFIG.port + ' can install a package from a URL or a file');
    }
    oled.detectOled(function () {});   // resolve and log panel type up front
    telemetry.detectLogoLight(function () {});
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
      tvApp('refresh', function (r) {
        if (r && r.refreshed && r.ok) console.log('tvapp: refreshed to current release');
      });
    }
    // The input bar's app carries its page, so it is brought up to this
    // release however Glasshouse was updated. One that is not installed is
    // left alone: it is installed when a key is set to it.
    tvApp('refresh', function (r) {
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
                  }, 'settingsbar-app');
                }, 'iptv-app');
              }, 'wakefocus-app');
            }, 'hacamera-app');
          }, 'habar-app');
        }, 'ask-app');
      }, 'homebar-app');
    }, 'inputbar-app');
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
var MQTT_STATUS = {
  state: 'disabled',   // disabled | connecting | connected | error
  broker: '',
  tls: false,
  detail: '',
  since: Date.now(),
  lastPublish: 0
};
var activeMqttClient = null;
var activeMqttTopics = null;

function mqttStatus(state, detail) {
  if (MQTT_STATUS.state !== state) MQTT_STATUS.since = Date.now();
  MQTT_STATUS.state = state;
  MQTT_STATUS.detail = detail || '';
}

var forgetHomeAssistant = function (cb) { cb(); };

function setupHomeAssistant() {
  if (!CONFIG.mqtt || !CONFIG.mqtt.enabled || !CONFIG.mqtt.host) {
    console.log('mqtt: disabled (no host configured)');
    mqttStatus('disabled', CONFIG.mqtt && CONFIG.mqtt.enabled ? 'no broker address set' : '');
    return;
  }

  var pfx = CONFIG.mqtt.topicPrefix || 'lgtv';
  var discPfx = CONFIG.mqtt.discoveryPrefix || 'homeassistant';
  var devId = (CONFIG.device && CONFIG.device.id) || 'lg_b8_tv';
  console.log('mqtt: device id "' + devId + '", topic prefix "' + pfx + '"');
  var mqttTopics = topics(pfx);

  var devInfo = {
    identifiers: [devId],
    name: (CONFIG.device && CONFIG.device.name) || 'LG webOS TV',
    model: (CONFIG.device && CONFIG.device.model) || 'webOS TV',
    manufacturer: (CONFIG.device && CONFIG.device.manufacturer) || 'LG',
    sw_version: (CONFIG.device && CONFIG.device.sw_version) || 'webOS (tvweb)'
  };

  var useTls = !!CONFIG.mqtt.tls;
  var mqttClient = new MiniMQTT({
    host: CONFIG.mqtt.host,
    port: CONFIG.mqtt.port || (useTls ? 8883 : 1883),
    tls: useTls,
    tlsRejectUnauthorized: CONFIG.mqtt.tlsRejectUnauthorized !== false,
    username: CONFIG.mqtt.username || null,
    password: CONFIG.mqtt.password || null,
    clientId: (CONFIG.mqtt.clientId || (devId + '_tvweb')),
    /*
     * A TV without an Active Standby stage (an LCD, and an OLED not running
     * panel care) goes from Active straight to Suspend: the system sleeps
     * within milliseconds, too soon for the "off" setTvOff publishes to
     * leave, and the broker's will is the only word of it. The default (60s)
     * keepalive leaves that up to a minute and a half behind.
     */
    keepAlive: 10,
    // "offline" while the TV is on, a server that is gone: setTvOff makes it "asleep" as the TV switches off.
    will: {
      topic: mqttTopics.status,
      payload: 'offline',
      retain: true
    }
  });
  activeMqttClient = mqttClient;
  activeMqttTopics = mqttTopics;
  piccap.attachMqtt({ client: mqttClient, prefix: pfx, allowControl: CONFIG.allowControl });
  huesync.attachMqtt({ client: mqttClient, prefix: pfx, allowControl: CONFIG.allowControl });
  piccapChanged = function () {
    requestDiscoveryRepublish('PicCap status');
  };
  huesyncChanged = function () {
    requestDiscoveryRepublish('Hue Sync status');
  };
  republishDiscovery = function () {
    requestDiscoveryRepublish('configuration');
  };
  onRemoteButton = function (button, code) {
    console.log('remotebuttons: ' + button + ' button pressed (code ' + code + ')');
    if (!mqttClient || !mqttClient.connected) return;
    var payload = JSON.stringify({
      event_type: button,
      button: button
    });
    mqttClient.publish(mqttTopics.eventsButton, payload, false);
  };
  onAskAnswer = function (ev) {
    if (!mqttClient || !mqttClient.connected) return;
    mqttClient.publish(mqttTopics.eventsAsk, JSON.stringify(ev), false);
  };
  onCameraEvent = function (ev) {
    if (!mqttClient || !mqttClient.connected) return;
    mqttClient.publish(mqttTopics.eventsHaCamera, JSON.stringify(ev), false);
  };
  if (remotebuttons.isSupported()) {
    remotebuttons.want('mqtt', true);
  }

  MQTT_STATUS.broker = hostPort(CONFIG.mqtt.host, mqttClient.opts.port);
  MQTT_STATUS.tls = useTls;
  mqttStatus('connecting', '');

  var stateMqtt = mqttStateModule.init({
    client: mqttClient,
    prefix: pfx
  });
  stateMqtt.attach(liveState.state);

  // Every retained topic published, so an uninstall can clear them all:
  // discovery, which is what Home Assistant's entities come from, and the
  // state, update and status the broker would otherwise keep for good.
  var retained = {};
  var publishRaw = mqttClient.publish;
  mqttClient.publish = function (topic, message, retain) {
    if (retain) retained[topic] = message !== '';
    return publishRaw.call(mqttClient, topic, message, retain);
  };

  var discoveryDebounceTimer = null;
  var discoveryReasons = [];

  function requestDiscoveryRepublish(reason) {
    if (!mqttClient || !mqttClient.connected) return;
    if (reason && discoveryReasons.indexOf(reason) === -1) {
      discoveryReasons.push(reason);
    }
    if (discoveryDebounceTimer) clearTimeout(discoveryDebounceTimer);
    discoveryDebounceTimer = setTimeout(function () {
      discoveryDebounceTimer = null;
      var reasons = discoveryReasons.slice();
      discoveryReasons = [];
      if (reasons.length) {
        console.log('mqtt: ' + reasons.join(', ') + ' changed - republishing discovery');
      }
      publishDiscovery();
    }, 400);
  }

  /*
   * IPTV's lineup for the media player's browser, with each channel's
   * logo. The set last published is kept to tell a lineup that changed from
   * the guide moving on, which also reports a change.
   */
  var channelsSig = null;
  function playableChannels() {
    if (!iptv || !(CONFIG.mqtt && CONFIG.mqtt.universalMediaPlayer)) return [];
    var list = iptv.haChannels().map(function (c) {
      var item = { id: c.id, name: c.name };
      var logo = iconServer.logoUrl(c.pl, c.logo);
      if (logo) item.image = logo;
      return item;
    });
    channelsSig = JSON.stringify(list);
    return list;
  }
  // IPTV coming to the front or leaving it affects the channel sensors and media player.
  iptvFrontChanged = function () { setTimeout(publishTelemetry, 300); };
  iptvLineupChanged = function () {
    if (!iptv || !(CONFIG.mqtt && CONFIG.mqtt.universalMediaPlayer)) return;
    var before = channelsSig;
    var now = JSON.stringify(iptv.haChannels().map(function (c) { return { id: c.id, name: c.name, image: iconServer.logoUrl(c.pl, c.logo) || undefined }; }));
    if (before !== null && now !== before) requestDiscoveryRepublish('IPTV channels');
  };

  function publishDiscovery() {
    // The Server tab renames the TV without a restart.
    devInfo.name = (CONFIG.device && CONFIG.device.name) || devInfo.name;
    ha.clearRetired(function (topic, payload, retain) {
      mqttClient.publish(topic, payload, retain);
    }, discPfx, devId);

    var universalMediaPlayer = !!(CONFIG.mqtt && CONFIG.mqtt.universalMediaPlayer);
    // media_player.config lives on its own single-level topic (see the
    // publish loop below), so turning the setting off must clear it there
    // too, or a retained config from while it was on would linger.
    if (!universalMediaPlayer) {
      mqttClient.publish(discPfx + '/media_player/' + devId + '/config', '', true);
    }

    var entities = ha.buildEntities({
      pfx: pfx,
      installedApps: telemetry.getInstalledApps(),
      channels: playableChannels(),
      inputNames: telemetry.inputNameMap,
      pictureModes: telemetry.getPictureModes(),
      soundOutputs: telemetry.getSoundOutputs(),
      lgRows: lgsRows,
      allowPower: CONFIG.allowPower,
      isOled: oled.getIsOled(),
      piccap: piccapWanted() && piccap.getState() !== null,
      huesync: huesyncWanted() && huesync.getState() !== null,
      huesyncSettings: huesync.getSettings(),
      iconBaseUrl: iconServer.baseUrl(),
      universalMediaPlayer: universalMediaPlayer,
      mac: devInfo.connections && devInfo.connections[0][1]
    });

    entities = ha.filterWithholds(entities, {
      discPfx: discPfx,
      devId: devId,
      // Withheld entities are cleared only once the TV's capabilities are known.
      publishFn: capsSettled ? function (topic, payload, retain) {
        mqttClient.publish(topic, payload, retain);
      } : null,
      capabilities: telemetry.getCapabilities({
        updateCheck: !!(CONFIG.update && CONFIG.update.check),
        isOled: oled.getIsOled(),
        hasRemoteButtons: remotebuttons.isSupported(),
        watchHistory: history.status().running,
        userEntities: (CONFIG.mqtt && CONFIG.mqtt.entities) || {}
      })
    });

    // Settings unsupported after an upgrade/removal must not leave retained controls.
    ha.HA_ENTITIES.forEach(function (entry) {
      if (!capsSettled || entry.id.indexOf('huesync_') !== 0) return;
      if (!entities.some(function (entity) { return entity.id === entry.id; })) {
        mqttClient.publish(discPfx + '/' + entry.type + '/' + devId + '/' + entry.id + '/config', '', true);
      }
    });

    for (var i = 0; i < entities.length; i++) {
      var item = entities[i];
      var conf = item.payload;
      conf.unique_id = devId + '_' + item.id;
      conf.default_entity_id = ha.defaultEntityId(item.type, devId, item.id);
      conf.device = devInfo;
      ha.withAvailability(item, mqttTopics.status);

      /*
       * grzegorz914/homeassistant-mqtt-media-player subscribes to
       * <prefix>/media_player/+/config (one level, its own object id), not
       * Home Assistant's own two-level <prefix>/<component>/<node>/<object>/
       * config - the generic shape below would never match its subscription.
       */
      var discTopic = item.type === 'media_player'
        ? discPfx + '/media_player/' + devId + '/config'
        : discPfx + '/' + item.type + '/' + devId + '/' + item.id + '/config';
      mqttClient.publish(discTopic, JSON.stringify(conf), true);
    }
    console.log('mqtt: published ' + entities.length + ' Home Assistant discovery entities');
  }

  /*
   * Retained and on its own topic rather than folded into the telemetry
   * payload: Home Assistant's update entity reads the whole message as its
   * state, and this changes once a day at most while telemetry goes out every
   * few seconds.
   */
  /*
   * What the releases since the installed one bring, newest first, as whole
   * summaries: Home Assistant caps release_summary at 255 characters and drops
   * the message whole if it is longer.
   */
  function haReleaseSummary(whatsNew) {
    var out = '';
    for (var i = 0; i < whatsNew.length; i++) {
      var line = (whatsNew.length > 1 ? 'v' + whatsNew[i].version + ': ' : '') + whatsNew[i].summary;
      var next = out ? out + '\n\n' + line : line;
      if (next.length > 255) return out || line.slice(0, 254) + '\u2026';
      out = next;
    }
    return out;
  }

  function publishUpdate() {
    if (!mqttClient.connected) return;
    var upd = updater.UPDATE;
    var state = {
      // Bare: Home Assistant compares it with latest_version.
      installed_version: TVWEB_VERSION,
      title: 'Server',
      in_progress: !!upd.busy
    };
    // Left out until known rather than null, which Home Assistant rejects with
    // the whole message: before the first check, 2 minutes after start (#586).
    if (upd.latest) state.latest_version = upd.latest;
    if (upd.url) state.release_url = upd.url;
    var summary = haReleaseSummary(upd.whatsNew || []);
    if (summary) state.release_summary = summary;
    mqttClient.publish(mqttTopics.update, JSON.stringify(state), true);
  }
  updater.setPublishHandler(publishUpdate, publishDiscovery);

  // Empty retained messages remove the entities from Home Assistant, rather
  // than leaving them unavailable, and clear the rest the broker keeps. The
  // clean disconnect stops the broker publishing the "offline" will after.
  // The client has no publish acknowledgement, so this waits a moment for the
  // messages to leave.
  forgetHomeAssistant = function (cb) {
    remotebuttons.want('mqtt', false);
    if (!mqttClient.connected) return cb();
    var topics = Object.keys(retained).filter(function (t) { return retained[t]; });
    topics.forEach(function (t) { mqttClient.publish(t, '', true); });
    console.log('mqtt: cleared ' + topics.length + ' retained topics, removing this TV from Home Assistant');
    setTimeout(function () { mqttClient.disconnect(); setTimeout(cb, 500); }, 1500);
  };

  var lastPicSig = '';
  var lastSoundSig = '';
  var lastSoundFormatCap = false;
  publishNow = function () { publishTelemetry(); };

  /*
   * A change the TV reports itself - an input or app, the picture, the volume
   * - goes to Home Assistant at once rather than at the next telemetry tick
   * (#465). Changes close together go out as one, since holding the volume key
   * sends many, and publishes stay 1.5s apart: each reads a few dozen things
   * from the TV. A change during a publish goes out after it, as that publish
   * may have read the value from before. Power has its own path, setTvOff.
   */
  var pusher = mqttStateModule.changePublisher({
    settleMs: 300, gapMs: 1500, publish: function () { publishTelemetry(); }
  });
  tvChanged = function (ev) {
    if (ev.group !== 'power' && mqttClient.connected) pusher.changed();
  };
  var lastAppSig = '';
  // The input chosen from Home Assistant, { id, until }, while the TV switches.
  var pendingInput = null;
  // The last telemetry published, to say a chosen input in at once.
  var lastPub = null;
  var lastInputSig = '';
  var lastCapSig = '';
  /*
   * Whether a telemetry read has finished since the connection, so that what
   * the TV can do is known. Until then nothing is cleared from Home Assistant:
   * its entities from before the restart are retained on the broker, and an
   * entity withheld only because its capability had not been read yet, such
   * as Sound Format on a C2 (webOS 9.2), was taken away and put back 2 s later.
   */
  var capsSettled = false;

  /*
   * Switched off is a state of the TV, not a loss of it. While the TV is off
   * but still up (Active Standby, for Always-on or panel compensation) the
   * status reads "off"; once it sleeps the broker publishes the will,
   * "asleep". Readings stay available through both and show a switched-off
   * TV. Controls stay available while "off", since the server can still act,
   * and not while "asleep", when a command would reach nothing. While the TV
   * is on, a dropped connection means the server died: the will is "offline".
   */
  var tvOff = false;
  function statusPayload() { return tvOff ? 'off' : 'online'; }
  var statusOnReconnect = reconnectStatus.create({
    isOff: function () { return tvOff; },
    publish: function () { if (mqttClient.connected) mqttClient.publish(mqttTopics.status, statusPayload(), true); }
  });
  function setTvOff(off) {
    if (off === tvOff) return;
    tvOff = off;
    statusOnReconnect.cancel();
    console.log('mqtt: TV switched ' + (off ? 'off' : 'on') + ' - status ' + statusPayload());
    if (mqttClient.connected) mqttClient.publish(mqttTopics.status, statusPayload(), true);
    /*
     * The will follows the switch, straight after the status and ahead of the
     * rest: a TV that goes from Active to Suspend at once is asleep within
     * milliseconds, and each step before this one is a step it may not finish.
     * A will is fixed when the connection is made, so this reconnects, and the
     * telemetry and the rest go out from the reconnect.
     */
    mqttClient.setWill(off ? 'asleep' : 'offline');
    if (mqttClient.connected) {
      publishTelemetry();
      piccap.refreshAndPublishState();
      huesync.refreshAndPublishState();
    }
  }
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'systemOn' && typeof ev.value === 'boolean') setTvOff(!ev.value);
  });
  // The power group starts before the bridge, which waits for device
  // detection, and its first answer can come before this listener: a server
  // started in standby then reported the TV on, and missed the switch-on.
  var startPower = liveState.state.snapshot().power;
  if (startPower && typeof startPower.systemOn === 'boolean') setTvOff(!startPower.systemOn);

  /*
   * While the TV is off but still up, readings change little and nothing is
   * watching them closely, so they go out once a minute rather than every
   * telemetryIntervalMs. Switching on or off still publishes at once.
   */
  var OFF_INTERVAL_MS = 60000;
  // Kept on disk as well, so a server started while the TV is off, after a
  // deploy or a reboot into standby, still knows what was last on screen.
  var LAST_APP_FILE = '/var/lib/tvweb/last_app.json';
  var lastApp = null, lastAppId = null;
  try {
    var la = JSON.parse(fs.readFileSync(LAST_APP_FILE, 'utf8'));
    lastApp = la.app || null;
    lastAppId = la.app_id || null;
  } catch (e) {}
  var lastPublish = 0;
  function tickTelemetry() {
    if (!mqttClient.connected) return;
    if (tvOff && Date.now() - lastPublish < OFF_INTERVAL_MS) return;
    publishTelemetry();
  }

  /*
   * LG's own settings for Home Assistant, from lgsettings.js. An HDMI input's
   * are not published (see ha.js). The rows decide which entities exist and
   * a select's options, so a change in them means republishing discovery.
   */
  var LGS_SECTIONS = ['sound', 'devices', 'game', 'promotions', 'picture'];
  var lgsRows = [];
  var lastLgsSig = '';

  function publishTelemetry() {
    if (!mqttClient.connected) return;
    lastPublish = Date.now();
    pusher.started();
    /*
     * Not while a status is queued after a reconnect: a TV that sleeps a moment
     * later keeps what it wrote in its send buffer and sends it as it wakes, so
     * an off written here ahead of the queued one reached the broker just before
     * the on (an OLED48CX8LC, a second of off on waking).
     */
    if (!statusOnReconnect.pending()) mqttClient.publish(mqttTopics.status, statusPayload(), true);
    // The descriptions for ten minutes: re-read with the values, they were
    // a fifth of the luna-send processes an idle TV with MQTT started.
    lgSettings.collect(LGS_SECTIONS, function (ls) {
    telemetry.collectStats(function(s) {
      // No collection has finished yet, as when the first after a cold boot
      // runs past its limit. Retained, the stand-in would replace every
      // reading Home Assistant has with an empty one, so the last stays.
      if (s.ok === false) {
        pusher.finished();
        return;
      }
      // Over the whole interval since the last publish, whoever else reads.
      var cpuOwn = telemetry.cpuSincePublish(s.coresTotal);
      if (cpuOwn !== null) s.load = cpuOwn;
      s.lgs = {};
      ls.rows.forEach(function (r) { s.lgs[r.id] = r.type === 'switch' ? r.on : r.value; });
      var lgsSig = ls.rows.filter(function (r) {
        return ha.LG_SETTING_ENTITIES.some(function (e) { return e.row === r.id; });
      }).map(function (r) {
        return r.id + (r.choices ? ':' + r.choices.map(function (c) { return c.value; }).join('|') : '');
      }).join(',');
      if (lgsSig !== lastLgsSig) {
        lastLgsSig = lgsSig;
        lgsRows = ls.rows;
        if (lastLgsSig) {
          requestDiscoveryRepublish('LG settings');
        }
      }
      liveState.reconcile(s);
      s.tvOff = tvOff;
      s.watch = history.summary();
      /*
       * Switched off, the TV has no foreground app, which left Input Source
       * and Launch App reading unknown. They keep the last input and app
       * instead, as the TV itself does when it comes back on. Only the
       * published copy is filled in: the state cache above stays as reported.
       */
      var piccapState = piccap.getState();
      if (piccapState) s.piccap = { power: piccapState.isRunning };
      var huesyncState = huesync.getState();
      if (huesyncState) s.huesync = { streaming: huesyncState.isStreaming };
      if (!tvOff) {
        if ((s.app && s.app !== lastApp) || (s.app_id && s.app_id !== lastAppId)) {
          lastApp = s.app || lastApp;
          lastAppId = s.app_id || lastAppId;
          try {
            fs.writeFileSync(LAST_APP_FILE, JSON.stringify({ app: lastApp, app_id: lastAppId }), 'utf8');
          } catch (e) {}
        }
      } else {
        if (!s.app && lastApp) s.app = lastApp;
        if (!s.app_id && lastAppId) s.app_id = lastAppId;
      }
      /*
       * Retained, so Home Assistant restarting reads the TV as it last was
       * rather than every entity as unknown. Without the installed apps, the
       * temperature history or the CPU times: no entity reads them, the app select's
       * options travel in discovery, and Home Assistant runs every entity's
       * template over the whole message, so its size is paid for once per
       * entity on each publish.
       */
      var pub = {};
      for (var pk in s) if (pk !== 'apps' && pk !== 'temps' && pk !== 'cpuTimes') pub[pk] = s[pk];
      /*
       * What Input Source shows: the input just chosen, until the TV reports it
       * or 10 s have passed. A B8 (webOS 4.4) took about 4 s to switch and
       * meanwhile reported the input it was leaving, so the select jumped back
       * to that before showing the new one.
       */
      if (pendingInput && (s.app === pendingInput.id || Date.now() > pendingInput.until)) pendingInput = null;
      pub.input_source = pendingInput ? pendingInput.id : s.app;
      var currentChannel = iptv && iptv.nowPlaying();
      pub.tvActivity = ha.tvActivityState(s, currentChannel);
      lastPub = pub;
      mqttClient.publish(mqttTopics.telemetry, JSON.stringify(pub), true);
      if (CONFIG.mqtt.universalMediaPlayer) {
        mqttClient.publish(mqttTopics.state('media_player'), JSON.stringify(ha.mediaPlayerState(pub, iconServer.baseUrl(), playingChannel(currentChannel))), true);
      }
      MQTT_STATUS.lastPublish = Date.now();
      pusher.finished();
      /*
       * The picture modes a set will accept change with the source's dynamic
       * range, and a select whose options cannot be applied is worse than no
       * select - Home Assistant would offer SDR modes against Dolby Vision
       * content and every one of them would be refused. The options live in
       * the discovery payload, so a changed set means republishing it.
       */
      var sig = ((s.picture && s.picture.modes) || []).map(function (m) {
        return m.value;
      }).join(',');
      if (sig && sig !== lastPicSig) {
        lastPicSig = sig;
        requestDiscoveryRepublish('picture modes');
      }
      // The Sound Output select's options are the outputs the TV offers, also
      // in discovery: the first answer replaces the list of every output.
      var soundSig = telemetry.getSoundOutputs().join(',');
      if (soundSig && soundSig !== lastSoundSig) {
        lastSoundSig = soundSig;
        requestDiscoveryRepublish('sound outputs');
      }
      // The Sound Format sensor appears once the TV has answered the call.
      var soundFormatCap = telemetry.hasSoundFormat();
      if (soundFormatCap && !lastSoundFormatCap) {
        lastSoundFormatCap = true;
        requestDiscoveryRepublish('sound format');
      }
      // Input Source's options are the names the TV's settings give its HDMI
      // inputs, also in discovery. A renamed input updates the selector.
      var inNames = telemetry.inputNameMap;
      var inputSig = Object.keys(inNames).sort().map(function (k) {
        return k + '=' + inNames[k];
      }).join(',');
      if (inputSig !== lastInputSig) {
        lastInputSig = inputSig;
        requestDiscoveryRepublish('input names');
      }
      // Launch App's options are the installed apps, and live in discovery too.
      var appSig = telemetry.getInstalledApps().map(function (a) { return a.id; }).sort().join(',');
      if (appSig && appSig !== lastAppSig) {
        var hadApps = lastAppSig;
        lastAppSig = appSig;
        if (hadApps) {
          requestDiscoveryRepublish('installed apps');
        }
      }
      /*
       * The HDMI diagnostics and the play state only appear once a source has
       * been active, so a set that started on the Home screen looks incapable
       * at first connect. Publishing again each time one of them shows for the
       * first time turns that entity on; nothing is ever unlatched, so this
       * settles rather than flapping.
       */
      /*
       * The network address goes into the device's own record, where Home
       * Assistant shows it and its Wake-on-LAN integration can take it from:
       * the one way to reach the TV once it is asleep. Discovery is sent
       * again the first time it is known.
       */
      if (s.mac && !devInfo.connections) {
        devInfo.connections = [['mac', s.mac]];
        requestDiscoveryRepublish('network address');
      }
      var cap = telemetry.getCapabilitySignature();
      if (cap !== lastCapSig || !capsSettled) {
        lastCapSig = cap;
        capsSettled = true;
        requestDiscoveryRepublish('capabilities');
      }
    });
    }, 0, 600000);
  }

  mqttClient.on('connect', function() {
    mqttStatus('connected', '');
    flushMqttErrorRepeats();
    console.log('mqtt: connected to ' + hostPort(CONFIG.mqtt.host, mqttClient.opts.port) +
                (useTls ? ' (tls)' : ' (plaintext)'));
    statusOnReconnect.connected();
    // Republish the in-memory state because broker retention is not assumed.
    stateMqtt.publishSnapshot();
    // Do not assert a guessed screen state before the TV reports one.
    // Resolve the panel type first: publishDiscovery filters on it, and on a
    // first connect it would otherwise still be undetermined.
    // The app select's options come from listApps, which on a first connect
    // has not been scanned yet - without this it publishes the fallback list.
    // Each read through the luna queue's first lane: behind the start's other
    // calls, the first discovery came 6 s after the connection on a B8.
    oled.detectOled(function (isOled) {
      var afterOled = function () {
        telemetry.detectLogoLight(function () {
          telemetry.refreshInstalledApps(function () {
            // The Input Source select's options are the names the TV gives its
            // HDMI inputs, so read them before publishing its discovery.
            telemetry.refreshInputNames(function () { publishDiscovery(); }, true);
          }, true);
        }, true);
      };
      if (isOled && oled.hasGsrStressCount() === null) oled.readOledProtections(afterOled, true);
      else afterOled();
    });
    mqttClient.subscribe(mqttTopics.commands + '#');
    publishTelemetry();
    piccap.refreshAndPublishState(true);
    huesync.refreshAndPublishState(true);
    publishUpdate();
  });

  /*
   * One JSON command from the media_player integration (see ha.js,
   * mediaPlayerConfig): {key: value}, one key at a time. Most of its keys are
   * already a doControl action name, by design - power, screen and playback
   * are the only ones that need translating into one of doControl's own.
   */
  function handleMediaPlayerCommand(key, value) {
    var controlAction = key, controlValue = value;
    // An item picked in the media browser: the integration sends it as play_media once a channel is listed.
    if (key === 'playMedia') {
      var pick = value && typeof value === 'object' ? value : {};
      var pickId = String(pick.id || '');
      if (pick.type === 'channel') {
        var colon = pickId.indexOf(':');
        return glasshouseHome.playChannel(pickId.slice(0, colon), pickId.slice(colon + 1), function (r) {
          if (!r || r.ok === false) console.error('mqtt: could not play channel ' + pickId + ': ' + ((r && r.error) || 'unknown error'));
          setTimeout(publishTelemetry, 1500);
        });
      }
      if (pick.type === 'app') { controlAction = 'launch_app'; controlValue = pickId; }
      else return console.error('mqtt: media player cannot play ' + String(pick.type));
    } else if (key === 'openInternetTv') {
      return glasshouseHome.openInternetTv(function (r) {
        if (!r || r.ok === false) console.error('mqtt: could not open IPTV: ' + ((r && r.error) || 'unknown error'));
        setTimeout(publishTelemetry, 1500);
      });
    } else if (key === 'power') { controlAction = value ? 'powerOn' : 'powerOff'; controlValue = null; }
    else if (key === 'screen') { controlAction = value ? 'screenOn' : 'screenOff'; controlValue = null; }
    // The TV's Sound Mode row, the same lgsettings action the native Sound Mode select sends.
    else if (key === 'soundMode') { controlAction = 'lgSetting'; controlValue = { id: 'soundMode', value: value }; }
    doControl(controlAction, controlValue, function (r) {
      if (!r || r.ok === false) {
        console.error('mqtt: media player command ' + key + ' failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
      }
      setTimeout(publishTelemetry, 400);
    });
  }

  mqttClient.on('message', function(topic, payload) {
    if (topic.indexOf(mqttTopics.commands) !== 0) return;
    // A command from Home Assistant is someone using the TV.
    idlePowerOff.used();
    var action = topic.substring(mqttTopics.commands.length);
    var val = payload ? payload.trim() : '';
    // Typed text can be a password, so only its length is logged.
    console.log('mqtt: command received: ' + action + ' -> ' +
                (action === 'keyboardText' ? (payload || '').length + ' characters' : val));
    if (action === 'input' && val) {
      pendingInput = { id: val, until: Date.now() + 10000 };
      /*
       * Said at once, not at the next telemetry: Home Assistant shows the
       * choice, then puts back the state it last heard until a new one comes,
       * and while it shows the old input, choosing that again sends nothing.
       */
      if (lastPub) {
        lastPub.input_source = val;
        mqttClient.publish(mqttTopics.telemetry, JSON.stringify(lastPub), true);
      }
    }

    if (piccap.handleMqttCommand(action, val)) return;
    if (huesync.handleMqttCommand(action, val)) return;

    // A held arrow sends a stream of keys, and a telemetry read after each one
    // would queue a dozen luna calls per key. A key that changes the app
    // reaches Home Assistant through the foreground-app subscription.
    if (action === 'rcu' || action === 'keyboardKey') {
      doControl(action, val, function () {});
      return;
    }

    // Untrimmed: a space typed at either end is part of the text.
    if (action === 'keyboardText') {
      doControl(action, payload || '', function () {});
      return;
    }

    if (action === 'screen') {
      var turnOff = (val.toUpperCase() === 'OFF');
      doControl(turnOff ? 'screenOff' : 'screenOn', null, function() {});
      return;
    }

    if (action === 'reboot') {
      doControl('reboot', null, function (r) {
        if (!r || r.ok === false) {
          console.error('mqtt: reboot failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        } else {
          console.log('mqtt: reboot initiated');
        }
      });
      return;
    }

    if (action === 'powerOff') {
      doControl('powerOff', null, function (r) {
        if (!r || r.ok === false) {
          console.error('mqtt: powerOff failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        } else {
          console.log('mqtt: powerOff initiated');
        }
      });
      return;
    }

    if (action === 'powerOn') {
      doControl('powerOn', null, function (r) {
        if (!r || r.ok === false) {
          console.error('mqtt: powerOn failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        } else {
          console.log('mqtt: powerOn initiated');
        }
      });
      return;
    }

    if (action === 'mute') {
      doControl('mute', val.toUpperCase() === 'ON', function (r) {
        if (!r || r.ok === false) {
          console.error('mqtt: mute change failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        }
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    if (action === 'volume') {
      doControl('volume', toInt(val, 10), function (r) {
        if (!r || r.ok === false) {
          console.error('mqtt: volume change failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        }
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    if (action === 'input') {
      doControl('input', val.toLowerCase().replace(/\s+/g, ''), function() {
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    // LG's On or Off Timer, switched on or off: powerTimer/on or powerTimer/off.
    if (action === 'powerTimer/on' || action === 'powerTimer/off') {
      doControl('powerTimer', { timer: action.substring(11), enabled: val.toUpperCase() === 'ON' }, function (r) {
        if (!r || !r.ok) {
          console.error('mqtt: ' + action + ' failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        }
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    // One of LG's own settings: lgs/<row>, as ha.js publishes them.
    if (action.indexOf('lgs/') === 0) {
      var lgsRow = action.substring(4);
      var lgsCur = lgsRows.filter(function (r) { return r.id === lgsRow; })[0];
      if (!lgsCur) return;
      var lgsVal = lgsCur.type === 'switch' ? { id: lgsRow, on: val.toUpperCase() === 'ON' }
                 : lgsCur.type === 'number' ? { id: lgsRow, value: toInt(val, lgsCur.value) }
                 : { id: lgsRow, value: val };
      doControl('lgSetting', lgsVal, function (r) {
        if (!r || !r.ok) {
          console.error('mqtt: ' + lgsRow + ' failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        }
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    if (action === 'weather') {
      // Cached for Glasshouse Home to poll; nothing on the TV to control.
      if (glasshouseHome) glasshouseHome.setWeather(val);
      return;
    }

    // Lines under Glasshouse Home's clock, kept like the weather.
    if (action === 'homeInfo') {
      if (glasshouseHome) glasshouseHome.setHomeInfo(val);
      return;
    }
    if (action === 'homeBoard') {
      if (glasshouseHome) glasshouseHome.setHomeBoard(val);
      return;
    }

    if (action === 'toast') {
      doControl('toast', val, function() {});
      return;
    }

    // A question with buttons (lib/ask.js), answered on events/ask.
    // Refused with controls off, as doControl refuses the other commands: it
    // installs and opens an app.
    if (action === 'ask') {
      if (!CONFIG.allowControl) return console.error('mqtt: ask failed: ' + msg('srv.controlsOff', 'controls disabled in config'));
      askQuestion.ask(val, function (r) {
        if (!r || !r.ok) console.error('mqtt: ask failed: ' + ((r && r.error) || 'unknown error'));
      });
      return;
    }
    if (action === 'askClose') {
      askQuestion.close(val);
      return;
    }

    // A Home Assistant camera on the screen (lib/hacamera.js), what became
    // of it on events/haCamera. Refused with controls off, as ask is.
    if (action === 'haCamera') {
      if (!CONFIG.allowControl) return console.error('mqtt: haCamera failed: ' + msg('srv.controlsOff', 'controls disabled in config'));
      haCamera.show(val, function (r) {
        if (!r || !r.ok) console.error('mqtt: haCamera failed: ' + ((r && r.error) || 'unknown error'));
      });
      return;
    }
    if (action === 'haCameraClose') {
      haCamera.close(val);
      return;
    }

    // notify/<type>, the text optionally opening with ":icon:".
    if (action === 'notify' || action.indexOf('notify/') === 0) {
      doControl('toast', { type: action.substring(7) || 'standard', text: val }, function (r) {
        if (!r || !r.ok) console.error('mqtt: ' + action + ' failed: ' + ((r && r.error) || 'unknown error'));
      });
      return;
    }

    if (action === 'update') {
      // Home Assistant's update entity sends `install`. Anything else on this
      // topic is read as a request to look rather than to install, so an
      // automation can refresh the entity without upgrading the TV.
      if (val.toLowerCase() !== 'install') {
        doControl('updateCheck', null, function () {});
        return;
      }
      doControl('update', null, function (r) {
        if (!r || !r.ok) {
          console.error('mqtt: update failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        } else {
          console.log('mqtt: update initiated');
        }
      });
      return;
    }

    if (action === 'refresher') {
      var sch = (val.toLowerCase() === 'schedule' || val.toLowerCase() === 'on');
      doControl(sch ? 'refresherSchedule' : 'refresherCancel', null, function() {
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    if (action === 'media_player') {
      if (!CONFIG.mqtt.universalMediaPlayer) return;
      var mpCommand;
      try {
        mpCommand = JSON.parse(String(payload));
      } catch (e) {
        console.error('mqtt: media player command was not valid JSON: ' + e.message);
        return;
      }
      for (var mpKey in mpCommand) handleMediaPlayerCommand(mpKey, mpCommand[mpKey]);
      return;
    }

    doControl(action, val, function() {
      setTimeout(publishTelemetry, 400);
    });
  });

  /*
   * A connection attempt fails every 5 seconds while the broker is
   * unreachable, and each one arrives here with the same message. Logging all
   * of them wrote ~17,000 identical lines a day to flash for as long as the
   * outage lasted. Repeats are counted instead, and the total is reported once
   * the message changes or the client connects - the fact worth having is how
   * long it went on, not each attempt.
   */
  var lastMqttError = null;
  var mqttErrorRepeats = 0;

  function flushMqttErrorRepeats() {
    if (mqttErrorRepeats) {
      console.error('mqtt: last error repeated ' + mqttErrorRepeats + ' more time' +
                    (mqttErrorRepeats === 1 ? '' : 's'));
      mqttErrorRepeats = 0;
    }
    lastMqttError = null;
  }

  mqttClient.on('error', function(err) {
    mqttStatus('error', err.message);
    if (err.message === lastMqttError) { mqttErrorRepeats++; return; }
    flushMqttErrorRepeats();
    lastMqttError = err.message;
    console.error('mqtt: ' + err.message);
  });

  /* A socket error destroys the socket, so 'close' follows it. The error text
     is the part worth reporting, so it stands until the next connect. */
  mqttClient.on('close', function() {
    if (MQTT_STATUS.state !== 'error') mqttStatus('connecting', msg('srv.mqtt.dropped', 'connection dropped, retrying'));
  });

  process.on('SIGTERM', function() {
    pointer.stop();
    remotebuttons.stop();
    iconServer.stop();
    if (mqttClient) mqttClient.disconnect();
    process.exit(0);
  });
  process.on('SIGINT', function() {
    pointer.stop();
    remotebuttons.stop();
    iconServer.stop();
    if (mqttClient) mqttClient.disconnect();
    process.exit(0);
  });

  var intervalMs = CONFIG.mqtt.telemetryIntervalMs || 10000;
  setInterval(tickTelemetry, intervalMs);

  liveState.start();
  liveState.startGroup('surface');
  liveState.startGroup('focus');
  liveState.startGroup('keyboard');
  notificationState.start();
  mqttClient.connect();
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
  child_process.execFile(process.execPath, [script, '--release'], { timeout: 90000 }, function (err, out, errOut) {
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
function askReminder(r) {
  /*
   * The TV on, as live state has it: pictureOn is known only from the first
   * change of power state after the server starts, so a reminder after an
   * update or a restart was taken for one with the screen off (a C6).
   */
  var tvOn = !liveState || (liveState.state.snapshot().power || {}).systemOn !== false;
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
  if (r && ev.event_type === 'answer' && ev.choice === 'watch' && glasshouseHome) {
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
    Subscription: lunaTransport.Subscription,
    busSubscribe: lunaTransport.busSubscribe,
    onChange: function () { iptvLineupChanged(); },
    onFront: function () { iptvFrontChanged(); },
    onReminder: askReminder,
    // File-only, for the emulator: how long after start overdue jobs wait.
    catchupMs: CONFIG.iptv && typeof CONFIG.iptv.catchupMs === 'number' ? CONFIG.iptv.catchupMs : undefined,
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
    // webOS 11 with the Home key changed: LG's Home stays drawn under Glasshouse Bar unless it is closed.
    lgHomeUnderBar: remoteKeys.nativeHomeBarOn,
    screensavers: screensavers,
    weather: weather,
    news: news,
    haEntity: haEntity,
    haBar: haBar,
    ensureHaBarApp: function () { tvApp('install', function () {}, 'habar-app'); },
    ensureWakeFocusApp: function () { tvApp('install', function () {}, 'wakefocus-app'); },
    cardShowing: function () { return askQuestion.busy() || haCamera.busy(); },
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
    setHomeKey: remoteKeys.setHome,
    homeKeyApp: remoteKeys.homeApp,
    setStarting: remoteKeys.setStarting,
    readsHomeKey: function () { return remotebuttons.isSupported(); },
    homeRelay: homerelay,
    build: TVWEB_DISPLAY_VERSION + '@' + Date.now(),
    homeKeys: function (on) {
      if (remotebuttons.isSupported()) remotebuttons.want('home', on);
      homePicture.want('home', on);
      // What is in front, which the MQTT bridge starts only with a broker.
      if (on !== homeWatchesForeground) liveState[on ? 'startGroup' : 'stopGroup']('application');
      homeWatchesForeground = on;
    },
    pictureDetails: function (on) { homePicture.want('details', on); },
    onDeviceNames: function () { telemetry.expireInputNames(); },
    handOverTileHiding: function (hide) { appsModule.handOverToHome(hide); }
  });
  homeLauncher.init({
    stateDir: __dirname,
    version: TVWEB_DISPLAY_VERSION,
    changed: function () { if (glasshouseHome) glasshouseHome.launcherChanged(); }
  });
  // Its app packages its loading page and splash at install, so it is
  // brought up to this release, once it is not in front.
  glasshouseHome.start(function () { glasshouseHome.refreshApp(); });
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

  screensavers.restageScreensaver();
  screensavers.adoptLaunched();
  screensavers.clearOldPreviews();

  // Started here so its start positions are taken now; without a hostname in
  // config it sends nothing until it has the device name to send as.
  syslogForwarder.init({ config: CONFIG });
  syslogForwarder.start();
  power.init({ luna: luna, syslog: syslogForwarder, historyFile: '/var/lib/tvweb/power-ons.json',
    seedFrom: ['/var/lib/tvweb/tvweb.log.1', '/var/lib/tvweb/tvweb.log'] });
  power.start();
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'state') {
      power.stateChanged(ev.value);
      resettime.apply();
    }
  });
  liveState.groups.power.onReply = function (response) {
    try { idlesaver.powerReply(response); } catch (e) { console.error('idlesaver: ' + e.message); }
    if (glasshouseHome) {
      try { glasshouseHome.powerReply(response); } catch (e) { console.error('home: ' + e.message); }
    }
  };
  // Its own start, as the MQTT bridge starts every group only with a broker.
  liveState.startGroup('power');
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'systemOn' && ev.value === true) setTimeout(refreshHomeTitles, 20000);
    if (homePicture && ev.group === 'power' && ev.key === 'systemOn') homePicture.want('tv', ev.value !== false);
    // LG puts its own streaming buttons back around each change, not always announced.
    if (ev.group === 'power' && ev.key === 'state') remoteKeys.powerChanged(ev.value);
    if (ev.group === 'power' && ev.key === 'state') btStandby.powerChanged(ev.value);
    if (ev.group === 'surface' && ev.key === 'control_app_id' && ev.value === 'com.webos.app.home') refreshHomeTitles();
  });

  ntpClient.init({ config: CONFIG, luna: luna });
  ntpClient.start();

  history.init({ config: CONFIG, luna: luna, liveState: liveState, appTitle: telemetry.appTitle });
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
    speakerBar.shutdown();
    if (process.listeners('SIGTERM').length === 1) process.exit(0);
  });
  process.on('SIGINT', function () {
    history.flush();
    if (glasshouseHome) glasshouseHome.flush();
    if (iptv) iptv.stop();
    pushedApps.stop();
    speakerBar.shutdown();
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
  haBar.start();
  settingsBar.start();
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'systemOn' && ev.value === true) { inputBar.poke(); homebar.poke(); haBar.poke(); settingsBar.poke(); }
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
