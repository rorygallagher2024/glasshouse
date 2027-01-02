/*
 * lib/home.js - Glasshouse Home: a home screen of Glasshouse's own in place
 * of LG's, and the way back to LG's
 *
 * Switched on, Glasshouse Home's app runs under LG's Home's id
 * (lib/home-takeover), so everything the TV opens as Home opens it. Everything
 * it shows comes from here: the TV's launch points for the Apps row, EIM's
 * CEC devices for the Inputs row, and the tuner's channel list for the
 * Channels row. The layout the dashboard's Home tab and the view's arrange
 * mode edit is one file, /var/lib/tvweb/home.json.
 *
 * Three ways lead back to LG's Home without switching anything off: the view's
 * LG Home tile, holding the remote's Home button, and the view not answering.
 * Each puts LG's app back in its place and opens it; Glasshouse Home takes
 * the place again once something else is in front, or on a short press of
 * Home.
 *
 * Earlier builds made a separate app (com.tvweb.home) the TV's Home
 * through its settings, and kept a snapshot of them. What those left behind
 * is undone once at start (cleanLegacy).
 *
 * Run as `node home.js --restore` (tvwebctl restore-glasshouse-home), it puts
 * LG's Home back without the server, for an SSH session.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var crypto = require('crypto');
var path = require('path');
var execFile = require('./children').execFile;
var say = require('./say');
var evenrate = require('./evenrate');
var msg = say.msg;
var clock = require('./clock');
var names = require('./names');
var browsers = require('./browsers');
var writeJsonAtomic = require('./util').writeJsonAtomic;
var hexColor = require('./util').hexColor;
var wallpapers = require('./home-wallpapers');
var takeover = require('./home-takeover');
var bootHook = require('./boothook');
var early = require('./home-early');
var bootwake = require('./bootwake');
var compat = require('./compat');
var homeInput = require('./homeinput');
var iptvStart = require('./iptvstart');
var iptvReturn = require('./iptvreturn');
var recent = require('./home-recent');
var recentApps = require('./home-recent-apps');
var appSwitcher = require('./app-switcher');
var search = require('./home-search');
var recommended = require('./home-recommended');
var runningApps = require('./running');
var screensaversModule = null;

// The separate app earlier builds installed: removed, and its settings undone.
var HOME_APP = 'com.tvweb.home';
// Where the developer install service puts an app (install-app.sh APPDIR).
var APPS_DIR = '/media/developer/apps/usr/palm/applications';
var IPTV_APP = 'com.tvweb.iptv';
var HA_BAR_APP = 'com.tvweb.habar';
var LG_HOME = takeover.LG_HOME;
var LIVE_TV = 'com.webos.app.livetv';
// What a CX (webOS 5.6.2) has as defaultApps.home, so the Home key opens it.
var LG_FULLHOME = 'com.webos.app.fullhome';
var SETTINGS = 'com.webos.service.settings/';

// rec, the apps' recommendations, sits under the Apps row it follows and is not arranged tile by tile.
// iptv, IPTV (lib/iptv), holds the channels added from the owner's
// playlists, in the order of its selection.json rather than home.json's.
// radio holds the radio stations among them, in a row of their own.
// ha, the optional Home Assistant row, reads lib/habar's entity list.
var ROWS = ['app', 'rec', 'dev', 'ch', 'sport', 'iptv', 'radio', 'ha'];
// How a row is ordered: as arranged ('custom'), the tile opened last first
// ('recent'), or, the Channels row only, those watched last first and the rest shuffled ('shuffle').
var SORTS = ['custom', 'recent', 'shuffle'];
var SHOW_KEYS = ['showClock', 'showLastOn', 'showAppCount', 'showAppLabels', 'showCec', 'showTvLogos', 'showPointer'];
var RADIO_SCREENS = { nowPlaying: true, wireframe: true, waveform: true, logo: true, text: true, black: true };
function normalizeRadioScreen(v, fallback) {
  if (v === 'glow') return 'nowPlaying';
  return typeof v === 'string' && RADIO_SCREENS[v] ? v : fallback;
}
// Where the weather badge's weather comes from: nowhere, Home Assistant's pushes, or Open-Meteo.
var WEATHER_SOURCES = ['off', 'ha', 'internet'];
// Its temperatures: in the unit they come in, or always in Celsius or Fahrenheit.
var WEATHER_UNITS = ['auto', 'C', 'F'];
// Where the lines beside the clock come from: nowhere, Home Assistant
// entities chosen on the dashboard, or lines Home Assistant sends.
var INFO_SOURCES = ['off', 'entities', 'ha'];
// Whether the board beside them shows: off, or a board Home Assistant sends.
var BOARD_SOURCES = ['off', 'ha'];
// What follows the clock along the top, in the order the view shows it.
var TOP_ITEMS = ['weather', 'info', 'board'];

// Each of TOP_ITEMS once: those saved in their order, any missing after them.
function topOrderOf(raw) {
  var out = [];
  (isArray(raw) ? raw : []).forEach(function (id) {
    if (TOP_ITEMS.indexOf(id) !== -1 && out.indexOf(id) === -1) out.push(id);
  });
  TOP_ITEMS.forEach(function (id) { if (out.indexOf(id) === -1) out.push(id); });
  return out;
}
var newsLib = require('./news');
/** @type {typeof import('./news')} */
var newsModule = null;
// The Magic Remote's battery beside the date: never, only once it is low, or always.
var REMOTE_BATTERY = ['off', 'low', 'always'];
// At or under this, the badge shows in 'low' and is drawn as low. A remote
// that gives only HIGH, MID or LOW is low at LOW (lib/remotebattery).
var REMOTE_BATTERY_LOW = 20;
var REMOTE_BATTERY_STEPS = ['high', 'mid', 'low'];
// The live preview beside the clock: 356x200, 512x288 or 640x360 on the 1920x1080 view.
var PREVIEW_SIZES = ['small', 'medium', 'large'];
// Where the clock sits in the top strip: auto is each view's own place (left, or
// right in Alternative View).
var CLOCK_POSITIONS = ['auto', 'left', 'center', 'right'];
// The outline of the apps' icons: auto is Glasshouse Home's own rounded square.
var ICON_SHAPES = ['auto', 'square', 'squircle', 'circle', 'leaf', 'arch', 'drop'];
// Each kind of motion on the view, on unless switched off: the wallpaper's
// slow drift and its cross-fade between parts of the day, rows easing to the
// chosen tile, and Recent apps, search and the folder sliding in.
var MOTION_KEYS = ['wallDrift', 'wallCrossfade', 'smoothScroll', 'slidePanels'];
// Snow falling over the wallpaper: never, only in December, while the weather on Home is snowy, or always.
var SNOW_MODES = ['off', 'december', 'weather', 'on'];
// An input opened from its tile is recorded as that device, not as the whole input.
var TILE_OPEN_MS = 15000;
/*
 * LG's own promotions and hardware-dependent apps, hidden until shown. Ids as
 * a G3 (webOS 9.2) lists them: LG Channels, Sports, Always Ready, Alexa and
 * Camera.
 */
var PROMO_APPS = ['com.webos.app.lgchannels', 'com.webos.app.sportsteamsettings',
  'com.webos.app.lifeonscreen', 'amazon.alexa.view', 'com.webos.app.camera'];
// The view's own way back to LG's Home: last in the Apps row. It can be
// hidden like any app; the remote's Home button still leads back.
var LG_HOME_TILE = 'lg-home';
var MORE_APPS_TILE = 'more-apps';
/*
 * A web page saved to the Home screen is a bookmark of a browser (lib/browsers),
 * with its address in the bookmark's target. Its tile id is this and its launch
 * point id: several pages share a browser's app id, and no app id has a colon.
 */
var PAGE_PREFIX = 'page:';
// The browser saved pages open in, from config.json (lib/browsers).
var pageBrowserFn = function () { return browsers.LG_BROWSER; };
// The moving backgrounds the view can draw in place of the wallpaper pictures.
var WALL_ANIMS = ['off', 'waves', 'particles', 'aquarium', 'aurora', 'glow', 'stars', 'ripples'];
// How many minutes each picture of the shuffled collection stays (lib/home-wallpapers).
var SHUFFLE_MINUTES = [1, 5, 10, 15, 30, 60];
// The moving backgrounds' colours: auto follows the part of the day; a preset
// or custom is a background colour and a colour for the light drawn over it.
var ANIM_THEMES = [
  { id: 'auto' },
  { id: 'blue', sky: '#0a1f5c', light: '#4f8dff' },
  { id: 'sunset', sky: '#3a0f3d', light: '#ff8a4c' },
  { id: 'emerald', sky: '#04342e', light: '#3ee0b0' },
  { id: 'ember', sky: '#3a0808', light: '#ff5a3c' },
  { id: 'silver', sky: '#15181e', light: '#d8dee8' }
];
var HEX_COLOUR = /^#[0-9a-f]{6}$/i;
// The Inputs row's tile for the TV's own tuner, which opens Live TV or its last channel in Glasshouse (tunerTile).
var TUNER_TILE = 'tv';
// The guide to the TV's own channels, beside the TV's tile (guideTile).
var GUIDE_TILE = 'tv-guide';
/*
 * LG's notifications and search, reached from its Home's sidebar and from no
 * other screen. Neither has a launch point, so the Apps row lists them from
 * sam. Search's own icon on a G3 (webOS 9.2) is a pair of arrows, so its tile
 * shows a letter instead.
 */
var AIRPLAY_APP = 'airplay';
var LG_SIDEBAR_APPS = [
  { id: 'com.webos.app.notificationcenter', icon: true, overlay: true },
  { id: 'com.webos.app.voice', icon: false, overlay: true },
  /*
   * AirPlay has no launch point on webOS 9 (a C2, 9.2.2) or 10 (a B4, 10.3.2),
   * where only LG's Home Hub opens it, and on webOS 4 its tile is a bookmark,
   * which this list leaves out. Its page also holds AirPlay's settings (#1435).
   */
  { id: AIRPLAY_APP, icon: true, overlay: false }
];
var MAX_CHANNELS = 40;
/*
 * The power-on reasons bootd opens Home for while auto launch is on: LG's
 * com.webos.service.tvpower.fullHomeBootingPowerOnReasons on a G5 (webOS
 * 10.3.1). webOS 9 has no such value (a G3), and opened Home on remoteKey.
 */
var FULL_HOME_REASONS = ['aiKey', 'lastPowerOn', 'localKey', 'remoteKey', 'seniorHelp'];
/*
 * After a wake, how long the TV is given to put the last input in front before
 * Glasshouse Home is opened over it. A CX (webOS 5.6.2) woken by the remote key
 * had eim launch the input again 2.9 s in; Home opened at 1.4 s showed for about
 * 2 s and was then covered, so it is opened after that.
 */
var WAKE_SETTLE_MS = 4500;
/*
 * webOS 5 and 6: how long LG's Home, which bootd opens itself at a wake from
 * Quick Start+, stays in front before Glasshouse Home is opened over it
 * (lgHomeAtWake). Nothing takes the screen back from it there as the input
 * does elsewhere, so the wait for the input is not needed.
 */
var LG_HOME_WAKE_MS = 1000;
// How long after opening it Home is opened once more if the input comes back in front.
var WAKE_REOPEN_MS = 4000;
// After a wake on webOS 11, how long the view is left before it is opened
// again, and how long it stays closed: the times the reporter's script used.
var WAKE11_REOPEN_MS = 4000;
var WAKE11_CLOSED_MS = 2000;
// Refocus Home: a blank overlay, opened this long after the
// screen is on, so the compositor hands it the keyboard and then Home when it
// closes. The Home Assistant bar, kept loaded, open 2 s and closed with
// closeByAppId, brought the remote control back on a C5. A web app's first
// launch there got no window, a second one did: the overlay is loaded as the
// TV goes to standby, or launched twice where it is not.
var WAKE_FIXES = ['off', 'reopen', 'focus'];
var WAKE_FOCUS_APP = 'com.tvweb.wakefocus';
var WAKE_FOCUS_MS = 250;
// Loaded, its window showed 46 to 115 ms after the launch.
var WAKE_FOCUS_HOLD_MS = 250;
var WAKE_FOCUS_RELAUNCH_MS = 1000;
// After the compositor restarted (legacy key handler cleanup), how long before the view is closed and opened again: the compositor is up by then.
var COMPOSITOR_UP_MS = 8000;
var compositorUpMs = COMPOSITOR_UP_MS;
var compositorTimer = null;
var inputBeforeRestart = '';   // the input in front as the compositor was restarted
var compositorReopenTimer = null;
/*
 * How long sam may name nothing in front, with the TV on, before the windows
 * on screen are read (#2029).
 */
var NOTHING_FRONT_MS = 10000;
var nothingFrontMs = NOTHING_FRONT_MS;
var nothingTimer = null;
var nothingReopenTimer = null;
/*
 * Where giving LG's Home its place back restarts sam (webOS 5 and 6), the TV's
 * last-input handler puts the input or app back over LG's Home about 3 s later
 * (a C1, webOS 6.4.0): that once is part of the restart, not a choice.
 */
var ESCAPE_REOPEN_MS = 8000;
var escapeReopen = null;
/*
 * Colours for Glasshouse Home's text and accent, chosen by both dashboards.
 * The one marked own is the view's built-in look, saved as none chosen. Every
 * pair keeps light text on black. The accent marks what was last on and
 * arranging and, once colours are chosen, frames the focused tile.
 */
var COLOUR_PRESETS = [
  { id: 'pure', text: '#ffffff', accent: '#ffffff' },
  { id: 'warm', text: '#ece7df', accent: '#e9ad55', own: true },
  { id: 'glasshouse', text: '#ece7df', accent: '#30de61' },
  { id: 'white', text: '#f4f4f4', accent: '#8fb8ff' },
  { id: 'ice', text: '#d4e6f4', accent: '#5fc4ee' },
  { id: 'rose', text: '#f4dcdc', accent: '#ec7f8c' },
  { id: 'lilac', text: '#e0d9f6', accent: '#a98ff0' }
];
/*
 * Tile highlight colours offered on the TV app (any #rrggbb can be picked on
 * the browser dashboard). Default (null) uses the view's built-in charcoal fill
 * (#141310).
 */
var HIGHLIGHT_PRESETS = [
  { id: 'default', colour: null },
  { id: 'charcoal', colour: '#141310' },
  { id: 'slate', colour: '#1c2430' },
  { id: 'navy', colour: '#12223d' },
  { id: 'forest', colour: '#142b1d' },
  { id: 'wine', colour: '#2d1620' },
  { id: 'plum', colour: '#221930' }
];
var COLOUR_RE = /^#[0-9a-f]{6}$/;
/*
 * Visual starting points offered at the top of the Home tab. A preset writes
 * only layout and appearance settings, leaving apps, inputs, channels,
 * wallpapers, which rows are shown and startup workarounds untouched. Classic
 * is the layout Glasshouse Home starts with.
 */
var PRESET_KEYS = [
  'view', 'rowsBottom', 'centerRows', 'clockPosition', 'iconShape',
  'showClock', 'showLastOn', 'showAppCount', 'showAppLabels',
  'appCards', 'cardFade', 'focusPulse', 'livePreview', 'picture',
  'darkening'
];
var LAYOUT_PRESETS = [
  {
    id: 'classic',
    settings: {
      view: 'standard', rowsBottom: false, centerRows: false,
      clockPosition: 'auto', iconShape: 'auto',
      showClock: true, showLastOn: true, showAppCount: true, showAppLabels: true,
      appCards: false, cardFade: 20, focusPulse: false,
      livePreview: false, picture: false, darkening: 100
    }
  },
  {
    id: 'dock',
    settings: {
      view: 'standard', rowsBottom: true, centerRows: true,
      clockPosition: 'center', iconShape: 'squircle',
      showClock: true, showLastOn: false, showAppCount: false, showAppLabels: false,
      appCards: false, cardFade: 20, focusPulse: false,
      livePreview: false, picture: false, darkening: 45
    }
  },
  {
    id: 'cards',
    settings: {
      view: 'standard', rowsBottom: false, centerRows: false,
      clockPosition: 'left', iconShape: 'auto',
      showClock: true, showLastOn: true, showAppCount: false, showAppLabels: false,
      appCards: true, cardFade: 40, focusPulse: true,
      livePreview: false, picture: false, darkening: 75
    }
  },
  {
    id: 'full',
    settings: {
      view: 'standard', rowsBottom: false, centerRows: false,
      clockPosition: 'left', iconShape: 'auto',
      showClock: true, showLastOn: true, showAppCount: true, showAppLabels: true,
      appCards: false, cardFade: 20, focusPulse: false,
      livePreview: true, picture: true, darkening: 100
    }
  }
];

function clonePresetSettings(src, withHaRow) {
  var out = {};
  PRESET_KEYS.forEach(function (k) {
    out[k] = src[k];
  });
  if (withHaRow) out.haRow = true;
  return out;
}

function findLayoutPreset(id) {
  for (var i = 0; i < LAYOUT_PRESETS.length; i++) {
    if (LAYOUT_PRESETS[i].id === id) return LAYOUT_PRESETS[i];
  }
  return null;
}

function layoutPresetsInfo() {
  var haAvail = haBarAvailable();
  return LAYOUT_PRESETS.map(function (p) {
    return {
      id: p.id,
      settings: clonePresetSettings(p.settings, p.id === 'full' && haAvail)
    };
  });
}

function snapshotPreset(c) {
  var out = {};
  PRESET_KEYS.forEach(function (k) {
    out[k] = c[k];
  });
  out.haRow = c.haRow === true;
  return out;
}

// The settings earlier builds changed, as their snapshot kept them.
var LEGACY_INPUT_KEYS = ['lastInputApp', 'physicalLastInputApp'];

/*
 * The view says it is alive every 5 s; twice that with none, after a first
 * beat, is a dead view. Its page waits on black for the server after a cold
 * start, so before the first beat the wait is longer.
 */
var BEAT_GRACE_MS = 10000;
var FIRST_BEAT_GRACE_MS = 20000;
/*
 * Timers stop while the TV is suspended and the wall clock does not, so a
 * heartbeat check this much later than it was set for has slept with the TV.
 * Set before a suspend, it fires as the TV resumes, before the view can beat
 * and sometimes before the screen is reported on (a 75QNED80ARA, webOS 10.3.2,
 * #1277).
 */
var BEAT_LATE_MS = 5000;
// Holding Home this long opens LG's Home.
var HOLD_MS = 1200;
// For a release lib/homerelay sent that a busy server has yet to read.
var LATE_RELEASE_MS = 100;
var holdMs = HOLD_MS;
/*
 * webOS 5 and 6: how long LG's Home, opened by the TV, stays in front before
 * Glasshouse Home covers it, where the close of the app before it was missed
 * (appLifeEvent) or Glasshouse Home itself closed. While it starts, LG's Home takes the screen back
 * about 0.5 s after it is covered; on a C1 (webOS 6.5.3) covering it at once
 * drew up to seven swaps after one app closed, and 0.6 s drew none in 12
 * (#1454).
 */
var LG_HOME_SETTLE_MS = 600;
var lgHomeSettleMs = LG_HOME_SETTLE_MS;
var coverTimer = null;
// webOS 5 and 6: sam's app life events, for the app in front closing.
var lifeSub = null;
/*
 * The app in front by those events, and the apps starting (launch or splash
 * seen, not yet in front, in the background or gone), each with when it
 * started. A preload sends "preload" and "background", never "launch".
 */
var lifeFront = '';
var overlays = {};          // apps sam put in front as overlay windows
var startingApps = {};
var appLaunches = {};       // the first launch or splash of each app not yet in front, for iptvReturn
var STARTING_MS = 5000;
// An app not in front this long after its launch never came; its next launch counts afresh.
var LAUNCHED_MS = 30000;
/*
 * The channel an app that closed (from) goes back to, { app, params, from, input, launched, at }, until
 * something is in front. Glasshouse IPTV can still be running behind the app,
 * closing itself as it is launched: on a C1 (webOS 6.5.3) its close came 40 ms
 * after the launch and before it was in front, and the TV opened an input 2 s
 * later. It is opened once more, REOPEN_MS on, when the old page has gone.
 */
var goingBack = null;
// A channel's app not in front by then never came.
var GOING_BACK_MS = 10000;
// The input sam opened as an app left, which the channel is opened over: { id, app, params, at, opened, front }.
var openedOver = null;
// sam put it in front 0.5 s after the channel's app, launched after it (once in 16 on a C1, webOS 6.5.3).
var INPUT_LATE_MS = 3000;
var lifeClosed = '';       // the app whose close came last, its stop still to come
var lifeLeft = { id: '', at: 0 };   // the app last sent to the background, and when
// RetroArch and Prime Video stopped 0.1 to 0.3 s after going to the background (a C1, webOS 6.5.3).
var STOP_AFTER_MS = 3000;
// The second look for sam's log line, before the input it launches is in front (0.2 s after).
var LINE_WAIT_MS = 80;
var lineTimer = null;
// The TV opened Glasshouse IPTV as the last input until this: on the channel, whatever it opens on otherwise.
var onLastChannelUntil = 0;
var LAST_CHANNEL_MS = 20000;
var REOPEN_MS = 700;
var reopenMs = REOPEN_MS;
var reopenTimer = null;
var SAVER_APP = 'com.webos.app.screensaver';
/*
 * When tvpower began switching the TV off, 0 otherwise. Its steps keep state
 * Active, and the app in front closes 0.2 to 1.5 s after the first of them
 * (a C1, webOS 6.5.3); state Suspend comes 1.7 s after it.
 */
var switchingOffAt = 0;
var SWITCH_OFF_MS = 10000;
var SWITCH_OFF_STEPS = ['Request Power Off', 'Request Active Standby', 'Request Suspend', 'Prepare Suspend'];
// While tvpower is starting a screen saver, its state is still Active.
var saverStartingAt = 0;
var SAVER_STEPS = ['Request Screen Saver', 'Screen Saver Ready'];
/*
 * A short Home press has the view in front within 0.1 s (a G3, webOS 9.2.2; a
 * G5, webOS 10.3.1), and it beats as it shows. No beat this long after, and
 * WebAppMgr not running, the press opened nothing. With WebAppMgr running the
 * page may still be loading from cold: the first press after a reboot took up
 * to 13 s on a CX (webOS 5.6.2), so there the wait runs to the first beat's.
 */
var OPEN_GRACE_MS = 5000;
// Written by the boot hook when it opens the view; /tmp is empty at each boot.
var BOOT_OPENED_FILE = '/tmp/glasshouse-home-opened-at-boot';
var bootOpenedFile = BOOT_OPENED_FILE;
/*
 * Opened at boot or after a wake: the page that loads the view asks every
 * 0.6 s whether the server is up, so none in 20 s means it never ran. Once it
 * has, a slow TV's first load is waited for.
 */
var PAGE_SIGN_MS = 20000;
var PAGE_LOAD_MS = 90000;
var pageSignMs = PAGE_SIGN_MS, pageLoadMs = PAGE_LOAD_MS;
var pageSeenAt = 0;
var slowOpenMs = FIRST_BEAT_GRACE_MS;
var beatGraceMs = BEAT_GRACE_MS;
var firstBeatGraceMs = FIRST_BEAT_GRACE_MS;
/*
 * WebAppMgr runs every web app, the view among them. On a G4 (webOS 11.2.0) it
 * was stopped by a SIGTERM from outside, and its unit restarts only on a
 * failure, so it stayed down: each Home press had sam launch the view and
 * nothing drew it.
 */
var WAM_EXE = 'WebAppMgr';
var WAM_UNIT = 'webapp-mgr.service';
var SYSTEMCTLS = ['/bin/systemctl', '/usr/bin/systemctl'];
var GUIDE_TTL_MS = 60000;
var LIST_TTL_MS = 30000;
/*
 * The tuner's channels, read again less often: they change only with a
 * retune, and a satellite list took 3.6 s to read (65SM8500PLA, webOS 4.10.1),
 * which a request waits for once the list is out of date.
 */
var CHANNELS_TTL_MS = 600000;

var lunaFn = null;
// lib/luna's callHeld, for a launch sam holds while it asks about an update; null where not given.
var lunaHeldFn = null;
// lib/privacy's blockedBy: whether the Privacy tab's blocker stops a host.
var blockedByFn = null;
/** @type {null | function(): {calls: Object<string, number>, subscriptions: Object<string, number>}} */
var lunaStatsFn = null;
var lunaStatsAtBeat = null;
var liveState = null;
/** @type {typeof import('./iptv')} */
var iptvModule = null;
var historyModule = null;
var stateDir = '/var/lib/tvweb';
var webosVersion = null;
// A webOS TV Lite build (os_info.json's webos_name), where the takeover is refused.
var webosLite = false;
var samrescanMod = null;
/*
 * LG's Flutter Home (webOS 11) kept from coming back while Glasshouse
 * Home has its place. On a G3 (webOS 11.2.0, #1042) the preload manager started
 * a new flutter-client for com.webos.app.home a minute or two after the
 * takeover stopped LG's, with sam already reading the web app: Home presses
 * then began launches that never drew. While the place is held, the preload
 * manager is told not to keep LG's Home loaded (its setPreloadPolicy, not
 * configd, so a TV restarted without Glasshouse Home has LG's as it was), and
 * an LG Home that starts anyway is stopped. Both are undone with the place.
 * The policy is also needed on webOS 10, see preloadHeld().
 */
var LG_HOME_WATCH_MS = 10000;
// The policy is told again once a minute: the preload manager loses it when it restarts.
var LG_PRELOAD_EVERY = 6;
var LG_PRELOAD_RETRY_MS = 10000;
var lgHomeWatchMs = LG_HOME_WATCH_MS;
var preloadRetryMs = LG_PRELOAD_RETRY_MS;
var lgHomeWatch = null;
var preloadRetryTimer = null;
var lgHomeTicks = 0;
var lgHomeHeld = false;
var lgHomeReleasePending = false;
var installFn = null;
var iptvAppFn = null;
// tvApp(action, cb) for assets/home-input-app (lib/homeinput).
var homeInputAppFn = null;
// Whether a launcher (Minimal or the owner's own) is chosen in Glasshouse Home's place (lib/home-launcher).
// launcherTitleFn: that launcher's name, or null.
var launcherTitleFn = function () { return null; };
var launcherChosenFn = function () { return false; };
var injectKeyFn = null;
var hdmiInputsFn = null;
/** @type {null | function(function(Object<string, {powered: boolean, locked: boolean}>): void): void} */
var hdmiSignalFn = null;
var procDir = '/proc';
var execFn = execFile;
var systemctlPath = '';
// Starts and stops reading the remote's Home button (lib/remotebuttons).
/** @type {function(boolean): void} */
var homeKeysFn = function () {};
/** @type {(hide: (ids: string[]) => void) => void} */
var handOverFn = function () {};
/** @type {function(): void} */
var onDeviceNamesFn = function () {};
var onSurfaceToneFn = function () {};
var onNoticesFn = function () {};
// Told when a further press starts or stops closing the input bar: the key filter is given it.
var onInputBarPressFn = function () {};
var onHomeOpensBarFn = function () {};
var onTvUpFn = function () {};
// Told whether the plate's picture details are on, at start and on each change.
/** @type {function(boolean): void} */
var pictureDetailsFn = function () {};
/*
 * Points the remote's Home key at an app through the compositor's key filter
 * (lib/remotekeys), or gives it back to LG's filters with ''. Earlier builds
 * pointed it at their app; only cleanLegacy calls it now.
 * @type {function(string, function(Object): void): void}
 */
// The TV, for the compatibility table and its report links: { webos, model, firmware, glasshouse }.
var tvInfoFn = function () { return { webos: webosVersion }; };
// The paired remote's battery, null with none paired: { level: 0 to 100 or
// null, step: 'high', 'mid', 'low' or null, status: as the Remote section's
// batteryStatus }.
var remoteBatteryFn = function () { return null; };
var setHomeKeyFn = function (id, cb) { cb({ ok: true, none: true }); };
// Whether the remote's keys can be read (lib/remotebuttons), for webOS 3's Home button.
var readsHomeKeyFn = function () { return false; };
/*
 * The toast the remote key filter shows for Home until Glasshouse Home is in
 * place after a cold start (lib/remotekeys setStarting), or '' while it is off.
 * @type {function(string, function(Object): void): void}
 */
var setStartingFn = function (text, cb) { cb({ ok: true, none: true }); };
// The app the Home key opens through that filter, '' where LG's filters have it.
/** @type {function(): string} */
var homeKeyAppFn = function () { return ''; };
// What opens after an app closes set as closesToLastInput() says (lib/homebar syncLastApp).
var syncLastAppFn = function (cb) { cb(true, false); };
// Whether an app that closes goes back to the last input, with Glasshouse Bar or closesToLastInput().
var closesToInputFn = function () { return false; };
// Whether the TV has taken it since the server started.
var lastInputSetFn = function () { return false; };
// This release, which the view compares to reload itself after an update.
var buildId = '';
var nowMs = Date.now;

var config = null;
var configMtime = 0;
var wasEnabled = false;
// LG's Home is in its place, opened by one of the ways back to it.
var escaped = false;
var foreground = '';
var nativeGuideOrigin = null;
var NATIVE_GUIDE_ORIGIN_MS = 5000;
// When something other than the view last came to the front, for the open watch.
var otherOpenedAt = 0;
// When the view last opened a tile: the owner's own choice, which a wake's own opening of Home must not undo.
var viewOpenedAt = 0;
var viewOpenedSinceStandby = false;
/*
 * An app opened from the view, and when. Hidden for it, the view stops beating
 * while the app has no window in front yet: Nuvio on a 55NANO756PR (webOS
 * 6.5.3) showed LG's loading screen for about 6.5 s, and the view, taken for
 * hung 6 s after the open, was opened again over it, which ended Nuvio's
 * launch (#1408). Until the app is in front, or this long after the open, a
 * view that stops beating is waited for.
 */
var LAUNCH_GRACE_MS = 30000;
var launchedAt = 0;
var lastSource = null;
var SKIP_CARD_APPS = {
  'com.webos.app.home': true, 'com.tvweb.home': true, 'com.tvweb.homebar': true,
  'com.tvweb.inputbar': true, 'com.tvweb.habar': true, 'com.tvweb.settingsbar': true, 'com.tvweb.ask': true, 'com.tvweb.hacamera': true,
  'com.tvweb.wakefocus': true, 'com.webos.app.screensaver': true, 'com.tvweb.homeinput': true
};
var lastCard = '';
var BACK_ACTIONS = ['switcher', 'last', 'none'];
// When each app and input last came to the front, to sort the last IPTV channel in among them.
var cardTimes = Object.create(null);
var previousCard = '';
// What ha.js's 'weather' text entity last received over MQTT (setWeather
// below), kept in home-weather.json so a restart does not hide it.
var weatherPush = null;
/** @type {typeof import('./weather')} */
var weatherModule = null;
/*
 * A push older than this is not shown. Home Assistant pushes when the weather
 * changes, and the docs' automation also every 30 minutes, so this only hides
 * weather that has stopped coming.
 */
var WEATHER_STALE_MS = 3 * 3600000;
// The longest city and condition shown, so one long name cannot push the clock aside.
var WEATHER_TEXT_MAX = 40;
var beatTimer = null;
var lastBeatAt = 0;
var tvUp = false; // the view shows TV & Radio, its guide or a channel, as its heartbeats say
// What the view last said of itself, with its heartbeat: whether its page had
// the keyboard's focus and was visible (#1122).
var viewFocus = null;
var wake11Timer = null;
var preloadRefusalLogged = false;
// Heartbeats since the server started, so one after a press can be told apart.
var beats = 0;
var holdTimer = null;
var homeDownAt = 0;
// The press now down came through lib/homerelay, so LG's ribbon did not open for it.
var homeDownFromRelay = false;
// Pressed while the TV was starting, before this was: Home opens for it once it is.
var pressedEarly = false;
var homeDownOnView = false; // Glasshouse Home was in front as the Home key went down
// lib/homerelay, which takes the Magic Remote's Home on webOS 2 and 3.
/** @type {{want: function(boolean): void, running: function(): boolean, available: function(): boolean, status: function(): {state: string}}} */
var homeRelayModule = { want: function () {}, running: function () { return false; }, available: function () { return false; }, status: function () { return { state: 'off' }; } };
// After a short Home press, the check that the view came to the front.
var openTimer = null;
var openGen = 0;   // a newer watchOpen, or stopOpenWatch, ends an older one's window check
// WebAppMgr being started again for a view that did not draw.
var recovering = false;
var powerActive = true;
// Times the screen has gone off since the server started: the view keeps its
// search open over an app only while this has not changed.
var sleeps = 0;
// tvpower's raw state, null until the first reading.
var powerState = null;
/*
 * A Home press that ends the screen saver opens nothing: the TV only takes the
 * screen saver down (a B4, webOS 10.3.2, #1377). Taken for a press that opens
 * Home, it waited for a beat that never came and opened LG's Home over the app
 * 20 s later. tvpowerd reported the screen saver over 170 ms after the button,
 * so a press also counts if the screen saver ended up to this long before it.
 */
var SAVER_PRESS_MS = 1000;
var saverEndedAt = 0;
var homeDownInSaver = false;
var wakeTimer = null;
var wakeRequest = null;
// The close-then-open still to finish, cleared when the wake is cancelled.
var wakeOpen = null;
// Home opened over the input after a wake, until the input has had its chance to take it back.
var wakeReopen = null;
var wakeSettleMs = WAKE_SETTLE_MS;
var lgHomeWakeMs = LG_HOME_WAKE_MS;
var guideCache = { at: 0, data: {}, key: '' };
var listCache = {};
var changing = false;
var defaultHomeBusy = false;
var defaultHomeAgain = false;
var defaultHomeWaiting = [];
var settingsQueue = [];
var settingsBusy = false;
var autoLaunchBusy = false;
var autoLaunchAgain = false;
var autoLaunchWaiting = [];
var switchBusy = false;
var switchWant = null;
var switchWaiting = [];
var legacyAppPending = false;
var legacyAppRemoving = false;
// The standalone app (webOS 3-6) brought up to this release: a reinstall closes
// it if open, and there it is the home screen, so it waits until it is not.
var appRefreshPending = false;
var appRefreshing = false;
var appRefreshTimer = null;
var APP_REFRESH_RETRY_MS = 60000;
var appRefreshRetryMs = APP_REFRESH_RETRY_MS;
/*
 * Standalone Home (com.tvweb.home, webOS 2-6 and webOS 7/10 TVs that cannot
 * use takeover) is kept loaded in the background while Glasshouse Home is on
 * and the TV is on, as the bars are, so the first Home press after a boot or
 * close opens it without a cold web-app start (#1698).
 */
var HOME_PRELOAD_AFTER_CLOSE_MS = 1200;
var HOME_PRELOAD_AFTER_START_MS = 5000;
var HOME_PRELOAD_AFTER_SWITCH_ON_MS = 5000;
var HOME_PRELOAD_MAX_FAILURES = 5;
var homePreloadAfterCloseMs = HOME_PRELOAD_AFTER_CLOSE_MS;
var homePreloadAfterStartMs = HOME_PRELOAD_AFTER_START_MS;
var homePreloadAfterSwitchOnMs = HOME_PRELOAD_AFTER_SWITCH_ON_MS;
var homeRunning = null;
var homeRunningSub = null;
var homePreloadTimer = null;
var homePreloadFailures = 0;

function shouldPreloadHome() {
  return isStandalone() && readConfig().enabled && powerActive && powerState !== 'Screen Saver' && !appRefreshPending && !appRefreshing;
}

function saverBusy() {
  if (powerState === 'Screen Saver') return true;
  if (screensaversModule && screensaversModule.launchedShowing()) return true;
  return saverStartingAt > 0 && nowMs() - saverStartingAt < SWITCH_OFF_MS;
}

function stopHomePreload() {
  clearTimeout(homePreloadTimer);
  homePreloadTimer = null;
}

function scheduleHomePreload(ms) {
  stopHomePreload();
  if (!shouldPreloadHome() || homePreloadFailures >= HOME_PRELOAD_MAX_FAILURES) return;
  homePreloadTimer = setTimeout(ensureHomePreload, ms);
  if (homePreloadTimer.unref) homePreloadTimer.unref();
}

function ensureHomePreload() {
  homePreloadTimer = null;
  if (homePreloadFailures >= HOME_PRELOAD_MAX_FAILURES || homeRunning !== false || !shouldPreloadHome()) return;
  /*
   * The TV closes Home 0.2 to 0.5 s into switching off and suspends at 1.7 s, its
   * state Active until then (a C1, webOS 6.5.3): loaded after that close, it would
   * be starting as the TV suspends. Same while a screen saver is starting or
   * showing: preloading Home then competes with com.webos.app.screensaver.
   * Asked again later, for a TV that stays on.
   */
  if (switchingOff() || saverBusy()) return scheduleHomePreload(homePreloadAfterSwitchOnMs);
  var wait = runningApps.beginPreload(HOME_APP);
  if (wait) return scheduleHomePreload(wait);
  luna('com.webos.applicationManager/launch', { id: HOME_APP, preload: 'full', params: { preload: true } }, function (r) {
    if (r && r.returnValue) { homePreloadFailures = 0; return; }
    runningApps.resetPreload(HOME_APP);
    homePreloadFailures++;
    console.log('home: preload refused: ' + ((r && (r.errorText || r.errorCode)) || 'no answer') +
      (homePreloadFailures >= HOME_PRELOAD_MAX_FAILURES ? '; not trying again' : ''));
    if (homePreloadFailures < HOME_PRELOAD_MAX_FAILURES) scheduleHomePreload(2000 * homePreloadFailures * 5);
  });
}

function homeRunningChanged(r) {
  if (!r || !Array.isArray(r.running)) return;
  var now = r.running.some(function (a) { return a && a.id === HOME_APP; });
  var was = homeRunning;
  homeRunning = now;
  if (now) {
    stopHomePreload();
  } else if (was !== false) {
    // Power changes, screen savers and app refreshes can close Home deliberately.
    if (switchingOff() || !shouldPreloadHome() || powerState === 'Screen Saver' ||
        (screensaversModule && screensaversModule.launchedShowing())) runningApps.resetPreload(HOME_APP);
    scheduleHomePreload(was ? runningApps.reloadAfter(HOME_APP, homePreloadAfterCloseMs) : homePreloadAfterCloseMs);
  }
}

function watchHomeRunning() {
  if (homeRunningSub || !Subscription || !isStandalone()) return;
  homeRunningSub = runningApps.watch(homeRunningChanged, Subscription);
}
// The input app a device tile opened last, and when: { app, at }.
var tileInput = null;
// While the channel Live TV was left on is read, what waits for it; null otherwise.
var channelReading = null;

function configFile() { return path.join(stateDir, 'home.json'); }
// While this file exists, the view measures its frames and sends them with
// each beat, and they are logged (docs/development/testing.md, scripts/tv.sh frames).
function traceFile() { return path.join(stateDir, 'home-trace'); }
// "reload" in the trace file reloads the view once, for timing a cold start
// (tv.sh frames cold): closing LG's Home app on webOS 9 relaunches the page
// rather than loading it again.
function traceReloadAsked() {
  var file = traceFile();
  try {
    if (fs.readFileSync(file, 'utf8').trim() !== 'reload') return false;
    fs.writeFileSync(file, '');
    return true;
  } catch (e) { return false; }
}
// "probe <names>" in the trace file has the view add a probe-<name> class for
// each, which switches part of the snow off or changes it, to time each part
// (tv.sh frames snow).
function traceProbe() {
  try {
    var m = /^probe ([a-z ]*)$/.exec(fs.readFileSync(traceFile(), 'utf8').trim());
    return m ? m[1] : undefined;
  } catch (e) { return undefined; }
}

function luna(uri, payload, cb) {
  if (!lunaFn) return cb(null);
  lunaFn(uri, payload, function (r, raw) { cb(r || null, raw); });
}

// ---------------------------------------------------------------- config

function isArray(v) { return Object.prototype.toString.call(v) === '[object Array]'; }

function stringList(v, max) {
  var out = [];
  if (!isArray(v)) return out;
  for (var i = 0; i < v.length && out.length < (max || 500); i++) {
    if (typeof v[i] === 'string' && v[i] && v[i].length <= 200 && out.indexOf(v[i]) === -1) out.push(v[i]);
  }
  return out;
}

function guideOpenTab(v) {
  return typeof v === 'string' && v.length <= 200 ? v : '';
}

function defaults() {
  return {
    enabled: false,
    restorePending: false,
    rows: ROWS.slice(),
    order: { app: [], dev: [], ch: [], rec: [], iptv: [], radio: [], ha: [], sport: [] },
    sort: { app: 'custom', dev: 'custom', ch: 'custom', rec: 'custom', iptv: 'custom', radio: 'custom', ha: 'custom', sport: 'custom' },
    hidden: { app: PROMO_APPS.slice(), dev: [], ch: [], rec: [], iptv: [], radio: [], ha: [], sport: [] },
    // Whole rows left off the view, whatever their tiles. They still show
    // while arranging, so that they can be moved.
    hiddenRows: [],
    // Apps moved off the Apps row into its More apps tile, in no order of
    // their own: the folder shows them in the row's.
    folder: [],
    excludedRecents: [],
    channels: [],
    hintSeen: false,
    searchHintSeen: false,
    // Back on Glasshouse Home: 'switcher', 'last' (straight to what was on) or 'none'.
    backAction: 'switcher',
    backAsk: false,
    switcherInputs: true,
    // Off until asked for: the switcher stays as it was.
    switcherChannel: false,
    // The plate describing the picture of what was last on: detail many
    // won't want on a home screen, so it waits to be switched on.
    picture: false,
    // A live picture of the input or channel whose tile is in focus: off
    // until switched on, as it moves the TV's HDMI receiver or a tuner.
    livePreview: false,
    // What the view shows beyond the rows: the clock and date, the last
    // source in the top strip and on its input's tile, the "n of total"
    // beside Apps, and each CEC device's address. On unless switched off, as
    // before they could be.
    showClock: true,
    showLastOn: true,
    showAppCount: true,
    showAppLabels: true,
    showCec: true,
    showTvLogos: true,
    playbackBanner: 'standard',
    guideView: 'compact',
    guideTextSize: 'standard',
    guidePreview: 'home',
    // IPTV logos in their own colours rather than warm white, as chosen.
    tvLogoColours: false,
    // The channel plays on behind the guide: true, false, or 'appearance',
    // while the Appearance tab's Transparency is on.
    guideOverlay: /** @type {boolean|string} */ ('appearance'),
    // The same three for seeing it through the player's banner, channel list and menus.
    menuOverlay: /** @type {boolean|string} */ ('appearance'),
    // The Glasshouse IPTV app opens on the channel last watched, not the guide.
    iptvOpenLast: false,
    // Back in that app goes to the channel watched before, and from the guide to the channel.
    iptvBackPrevious: false,
    guideTabOrder: [],
    guideTabHidden: [],
    guideOpenTab: '',
    radioScreen: 'nowPlaying',
    radioSaver: false,
    // The Magic Remote's pointer on the view (#1212).
    showPointer: true,
    wheelDirection: 'horizontal',
    // webOS 11's fix for an unresponsive remote control after a wake: off, reopen or focus.
    remoteWakeFix: 'focus',
    // Where the weather comes from, and the place Open-Meteo is asked about.
    weather: 'ha',
    weatherPlace: null,
    weatherUnit: 'auto',
    // The lines beside the clock, and the entities they read.
    info: 'entities',
    infoLines: [],
    board: 'off',
    topOrder: TOP_ITEMS.slice(),
    // The news strip along the bottom, and the feeds it and the News screen
    // saver read.
    news: false,
    // The board running in the strip along the bottom instead of beside the lines.
    boardStrip: false,
    newsFeeds: [],
    // How fast the strip and the News screen saver run: slow or normal.
    newsSpeed: 'slow',
    // One headline at a time (flip), or running right to left (scroll).
    newsStyle: 'flip',
    // The live preview kept on what was last on whenever the view is on
    // screen, rather than only while a tile is chosen.
    previewAlways: false,
    // The live preview in the tile it shows, rather than beside the clock.
    previewInTile: false,
    // Its size beside the clock, one of PREVIEW_SIZES.
    previewSize: 'small',
    // The remote's battery beside the date, one of REMOTE_BATTERY: shown once
    // it is low unless chosen otherwise.
    remoteBattery: 'low',
    // The live preview's sound: muted unless switched on, as Home is often
    // passed through on the way to something else.
    previewSound: false,
    // A moving background drawn by the view in place of the pictures: off,
    // or one of WALL_ANIMS.
    wallAnim: 'off',
    // Their colours: one of ANIM_THEMES' ids, or custom with animSky and animLight.
    animTheme: 'auto',
    animSky: '#0a1f5c',
    animLight: '#4f8dff',
    // With the owner's pictures shuffled, the minutes each stays before the next.
    wallShuffleMinutes: 10,
    // The rows centred below the top strip, or along the bottom as on LG's Home.
    rowsBottom: false,
    // The tiles of a row that fits on screen centred across it, rather than from the left.
    centerRows: false,
    // Rows too tall for the screen start some way below the top strip rather than right under it.
    clockGap: false,
    // One of CLOCK_POSITIONS.
    clockPosition: 'auto',
    // One of ICON_SHAPES.
    iconShape: 'auto',
    // standard, or alternative: a smaller clock on the right, and the rows
    // as rounded, translucent tiles without their titles.
    view: 'standard',
    // Search on the view (lib/home-search): off by default, so nothing typed reaches LG unless switched on.
    search: false,
    // Search as a bar at the top in the middle, rather than left of the rows.
    searchTop: false,
    // The Recommended row (lib/home-recommended): off by default, as its
    // pictures come from the apps' own servers.
    recommended: false,
    // Opt-in Home Assistant bar integrations sharing habar.json.
    haRow: false,
    haBarInHomeBar: false,
    // Clock above the right end of Glasshouse Bar: on by default.
    homeBarClock: true,
    homeBarInputs: true,
    // Glasshouse Bar's own order of apps and inputs, and those it leaves out. Empty: as Home's rows have them.
    barOrder: [],
    barHidden: [],
    // The Home key opens Glasshouse Bar over an app or an input, and Glasshouse Home at a further press.
    homeOpensBar: false,
    surfaceTone: 'graphite',
    // The view fading in as it comes on screen, and out as a tile opens.
    fade: false,
    // One of SNOW_MODES.
    snow: 'off',
    // Snow settles on the tiles while it falls on Home.
    snowSettle: true,
    wallDrift: true,
    wallCrossfade: true,
    smoothScroll: true,
    slidePanels: true,
    // Inputs with nothing plugged in left out of the Inputs row, rather than
    // shown greyed out.
    hideUnused: false,
    // Discovered DLNA media servers shown alongside inputs; off by default so
    // speakers and network devices do not clutter the list unless wanted.
    showMediaServers: false,
    // Custom names keyed by device id (e.g. 'hdmi2:apple-tv' or 'hdmi1').
    deviceNames: {},
    // Custom app labels keyed by app id.
    appNames: {},
    // Apps as wide cards with a logo from the card icon folder (CARD_ICON_DIR)
    // rather than square icons, the card in focus pulsing, and a click as
    // focus moves: each off until switched on.
    appCards: false,
    // The square icons edge to edge in their tiles.
    appIconFill: false,
    focusPulse: false,
    // IPTV and radio channels as square icon tiles, like apps, instead of
    // channel cards with their current and next programme.
    squareChannels: false,
    // The sound as focus moves: off, click, rollover or own (lib navSoundFile).
    navSound: 'off',
    // The same as the sound for the Magic Remote's pointer and wheel (navSound is the keys').
    pointerSound: 'off',
    // How see-through the cards not in focus are, in percent: 0 is solid.
    cardFade: 20,
    // The card icon chosen for an app, by name, keyed by app id: in place of
    // the one matched by its title.
    appIcons: {},
    // All bars share the original Input Bar key so existing preferences survive upgrades.
    inputBarTransparent: false,
    // The bars, Glasshouse Settings and TV & Radio's banner, channel list and menus slide in. Off as it comes, and null in the layout sent out where it is not offered (compat.animates).
    animateOverlays: false,
    // LG's own notices in the bars' look, offered as above (compat.stylesNotices).
    styleNotices: false,
    // Stepping through the input bar only picks an input, and OK switches to
    // it, rather than the TV switching a second after the last step (#1532).
    inputBarSwitchOnOk: false,
    // A further press of the key that opened the input bar closes it, rather
    // than moving to the next input.
    inputBarPressCloses: false,
    inputBarPrevious: false,
    // How strongly the wallpaper is darkened behind the text and rows, in
    // percent of the view's own darkening; 0 leaves the picture as it is.
    darkening: 100,
    // { text, accent } as #rrggbb, or null for the view's own colours. Pure
    // white until one is chosen.
    colours: { text: '#ffffff', accent: '#ffffff' },
    // Tile highlight fill colour as #rrggbb, or null for the view's own fill.
    tileHighlight: null,
    // LG's Home opens only when chosen: not as the TV starts, on holding Home, or in
    // place of a view that is not answering. null until chosen (start, below).
    hideLgHome: null,
    // Let LG's Home open at power-on: LG's own Open Home at power-on left as the owner has it, with Quick Start+ off too (#895).
    keepLgAutoLaunch: false,
    // Start on Glasshouse Home: it is one of the TV's inputs and its last one (lib/homeinput). Experimental.
    startOnHome: false,
    // Start on Glasshouse IPTV (lib/iptvstart), one or the other with startOnHome. Experimental.
    startOnIptv: false,
    // webOS 5 and 6: an app that closes goes back to the last input, not to Glasshouse Home (#2720).
    closeToLastInput: false,
    // LG's Home auto launch as it was before Glasshouse Home switched it off,
    // null while it has not, and LG's mark of whether the owner chose it.
    lgAutoLaunch: null,
    lgAutoLaunchCheck: null,
    // defaultApps.home as it was before Glasshouse Home held it at LG's Home, null while it has not.
    lgDefaultHome: null,
    snapshot: null
  };
}

// Pixels a second for the running strip at each speed.
var NEWS_SPEEDS = { slow: 60, normal: 100 };

/*
 * A layout as stored or as sent, made whole: every row once, in a known
 * order, and lists of strings. What it cannot use is
 * dropped rather than refused, so a file from another version still loads.
 */
function normalise(raw) {
  var d = defaults();
  if (!raw || typeof raw !== 'object') return d;
  var rows = stringList(raw.rows).filter(function (r) { return ROWS.indexOf(r) !== -1; });
  // A layout from before the Radio row had its stations on IPTV's: the new row follows it, in place, order and switch.
  var splitsRadio = rows.indexOf('radio') === -1 && rows.indexOf('iptv') !== -1;
  if (splitsRadio) rows.splice(rows.indexOf('iptv') + 1, 0, 'radio');
  ROWS.forEach(function (r) {
    if (rows.indexOf(r) !== -1) return;
    // A layout saved before the Recommended row gets it under Apps, whose cards it shows,
    // and one from before the Sport row gets it above IPTV, whose channels it opens.
    rows.splice(r === 'rec' ? rows.indexOf('app') + 1 : r === 'sport' && rows.indexOf('iptv') !== -1 ? rows.indexOf('iptv') : rows.length, 0, r);
  });
  d.rows = rows;
  d.hiddenRows = stringList(raw.hiddenRows).filter(function (r) { return ROWS.indexOf(r) !== -1; });
  if (splitsRadio && d.hiddenRows.indexOf('iptv') !== -1 && d.hiddenRows.indexOf('radio') === -1) d.hiddenRows.push('radio');
  ROWS.forEach(function (r) {
    if (raw.order && typeof raw.order === 'object') d.order[r] = stringList(raw.order[r]);
    if (raw.sort && typeof raw.sort === 'object' && SORTS.indexOf(raw.sort[r]) !== -1 &&
        (raw.sort[r] !== 'shuffle' || r === 'ch')) d.sort[r] = raw.sort[r];
    if (raw.hidden && typeof raw.hidden === 'object') {
      d.hidden[r] = stringList(raw.hidden[r]);
    }
  });
  /*
   * Channels are added and removed rather than hidden, and their list is
   * their order. A file from before that keeps a hidden channel off the row
   * by removing it, and its moved order becomes the list's.
   */
  var chOrder = d.order.ch, chHidden = d.hidden.ch;
  d.channels = ordered(chOrder, stringList(raw.channels, MAX_CHANNELS))
    .filter(function (id) { return chHidden.indexOf(id) === -1; });
  d.order.ch = [];
  d.hidden.ch = [];
  // IPTV's channels are added and removed in lib/iptv, whose list is the order.
  d.order.iptv = [];
  d.hidden.iptv = [];
  d.order.radio = [];
  d.hidden.radio = [];
  if (splitsRadio) d.sort.radio = d.sort.iptv;
  // The Sport row is the day's events: nothing in it is arranged or hidden.
  d.order.sport = [];
  d.hidden.sport = [];
  // A hidden app shows nowhere, so it is not also in the folder.
  var appHidden = d.hidden.app;
  d.folder = stringList(raw.folder).filter(function (id) { return appHidden.indexOf(id) === -1; });
  d.excludedRecents = stringList(raw.excludedRecents);
  d.enabled = raw.enabled === true;
  d.restorePending = raw.restorePending === true;
  d.hintSeen = raw.hintSeen === true;
  d.searchHintSeen = raw.searchHintSeen === true;
  if (BACK_ACTIONS.indexOf(raw.backAction) !== -1) d.backAction = raw.backAction;
  d.backAsk = raw.backAsk === true;
  d.switcherInputs = raw.switcherInputs !== false;
  d.switcherChannel = raw.switcherChannel === true;
  d.picture = raw.picture === true;
  d.livePreview = raw.livePreview === true;
  if (raw.wheelDirection === 'vertical') d.wheelDirection = 'vertical';
  SHOW_KEYS.forEach(function (k) { d[k] = raw[k] !== false; });
  // Before the choice, a Weather switch: off, or Home Assistant's.
  d.weather = WEATHER_SOURCES.indexOf(raw.weather) !== -1 ? raw.weather : raw.showWeather === false ? 'off' : 'ha';
  d.weatherPlace = weatherPlaceOf(raw.weatherPlace);
  d.weatherUnit = WEATHER_UNITS.indexOf(raw.weatherUnit) !== -1 ? raw.weatherUnit : 'auto';
  d.info = INFO_SOURCES.indexOf(raw.info) !== -1 ? raw.info : 'entities';
  d.infoLines = infoLinesOf(raw.infoLines);
  d.board = BOARD_SOURCES.indexOf(raw.board) !== -1 ? raw.board : 'off';
  d.topOrder = topOrderOf(raw.topOrder);
  d.news = raw.news === true;
  d.boardStrip = raw.boardStrip === true;
  d.newsFeeds = newsLib.feedsOf(raw.newsFeeds);
  d.newsSpeed = raw.newsSpeed === 'normal' || raw.newsSpeed === 'fast' ? 'normal' : 'slow';
  d.newsStyle = raw.newsStyle === 'scroll' ? 'scroll' : 'flip';
  d.rowsBottom = raw.rowsBottom === true;
  d.centerRows = raw.centerRows === true;
  d.clockGap = raw.clockGap === true;
  d.clockPosition = CLOCK_POSITIONS.indexOf(raw.clockPosition) !== -1 ? raw.clockPosition : 'auto';
  d.iconShape = ICON_SHAPES.indexOf(raw.iconShape) !== -1 ? raw.iconShape : 'auto';
  if (raw.playbackBanner === 'black') d.playbackBanner = 'black';
  if (raw.guideTextSize === 'large' || raw.guideTextSize === 'extraLarge') d.guideTextSize = raw.guideTextSize;
  if (raw.guideView === 'detailed') d.guideView = raw.guideView;
  if (raw.guidePreview === 'on' || raw.guidePreview === 'off') d.guidePreview = raw.guidePreview;
  // A file from before the third choice keeps what it had, off where it had none.
  d.guideOverlay = raw.guideOverlay === 'appearance' ? 'appearance' : raw.guideOverlay === true;
  if (typeof raw.menuOverlay === 'boolean') d.menuOverlay = raw.menuOverlay;
  d.iptvOpenLast = raw.iptvOpenLast === true;
  d.iptvBackPrevious = raw.iptvBackPrevious === true;
  d.guideTabOrder = stringList(raw.guideTabOrder, 100);
  d.guideTabHidden = stringList(raw.guideTabHidden, 100);
  d.guideOpenTab = guideOpenTab(raw.guideOpenTab);
  d.radioScreen = normalizeRadioScreen(raw.radioScreen, 'nowPlaying');
  d.radioSaver = raw.radioSaver === true;
  d.tvLogoColours = raw.tvLogoColours === true;
  /*
   * Before 0.164.0 every save stored the switch before it, reopenAfterWake,
   * as true, its default, so true says nothing of a choice; false was one and
   * stays Off. 0.164.0 took true for Reopen Home, which so came to almost
   * every TV: a Reopen Home saved without remoteWakeFixSettled is moved to
   * Refocus Home once, and one chosen after that is kept (#1122).
   */
  var wakeFix = raw.remoteWakeFix;
  if (wakeFix === undefined && raw.reopenAfterWake === false) wakeFix = 'off';
  if (wakeFix === 'reopen' && raw.remoteWakeFixSettled !== true) wakeFix = 'focus';
  if (WAKE_FIXES.indexOf(wakeFix) !== -1) d.remoteWakeFix = wakeFix;
  d.remoteWakeFixSettled = true;
  d.view = raw.view === 'alternative' ? 'alternative' : 'standard';
  d.previewAlways = raw.previewAlways === true;
  d.previewInTile = raw.previewInTile === true;
  d.previewSize = PREVIEW_SIZES.indexOf(raw.previewSize) !== -1 ? raw.previewSize : 'small';
  d.remoteBattery = REMOTE_BATTERY.indexOf(raw.remoteBattery) !== -1 ? raw.remoteBattery : 'low';
  d.previewSound = raw.previewSound === true;
  d.wallAnim = WALL_ANIMS.indexOf(raw.wallAnim) !== -1 ? raw.wallAnim : 'off';
  d.animTheme = raw.animTheme === 'custom' || ANIM_THEMES.some(function (th) { return th.id === raw.animTheme; }) ? raw.animTheme : 'auto';
  d.animSky = HEX_COLOUR.test(raw.animSky) ? String(raw.animSky).toLowerCase() : d.animSky;
  d.animLight = HEX_COLOUR.test(raw.animLight) ? String(raw.animLight).toLowerCase() : d.animLight;
  d.wallShuffleMinutes = SHUFFLE_MINUTES.indexOf(raw.wallShuffleMinutes) !== -1 ? raw.wallShuffleMinutes : d.wallShuffleMinutes;
  d.search = raw.search === true;
  d.searchTop = raw.searchTop === true;
  d.recommended = raw.recommended === true;
  d.haRow = raw.haRow === true;
  d.haBarInHomeBar = raw.haBarInHomeBar === true;
  d.homeBarClock = raw.homeBarClock !== false;
  d.homeBarInputs = raw.homeBarInputs !== false;
  d.barOrder = stringList(raw.barOrder);
  d.barHidden = stringList(raw.barHidden);
  d.homeOpensBar = raw.homeOpensBar === true;
  if (raw.surfaceTone === 'blue-grey' || raw.surfaceTone === 'black') d.surfaceTone = raw.surfaceTone;
  // Its cards come and go with the apps' lists, so it keeps no order of its own.
  d.order.rec = [];
  d.sort.rec = 'custom';
  d.hidden.rec = [];
  // Entities and order come from habar.json, and haRow controls visibility.
  d.order.ha = [];
  d.sort.ha = 'custom';
  d.hidden.ha = [];
  d.fade = raw.fade === true;
  d.snow = SNOW_MODES.indexOf(raw.snow) !== -1 ? raw.snow : 'off';
  d.snowSettle = raw.snowSettle !== false;
  MOTION_KEYS.forEach(function (k) { d[k] = raw[k] !== false; });
  d.darkening = validDarkening(raw.darkening);
  d.hideUnused = raw.hideUnused === true;
  d.showMediaServers = raw.showMediaServers === true;
  d.deviceNames = validDeviceNames(raw.deviceNames);
  d.appNames = validAppNames(raw.appNames);
  d.appCards = raw.appCards === true;
  d.appIconFill = raw.appIconFill === true;
  d.focusPulse = raw.focusPulse === true;
  d.squareChannels = raw.squareChannels === true;
  // true, from before there was a choice, is the click.
  d.navSound = NAV_SOUNDS.indexOf(raw.navSound) !== -1 ? raw.navSound : raw.navSound === true ? 'click' : 'off';
  // One sound for both until the pointer's is chosen.
  d.pointerSound = NAV_SOUNDS.indexOf(raw.pointerSound) !== -1 ? raw.pointerSound : d.navSound;
  d.cardFade = validCardFade(raw.cardFade);
  d.appIcons = validAppIcons(raw.appIcons);
  d.inputBarTransparent = raw.inputBarTransparent === true;
  d.animateOverlays = raw.animateOverlays === true;
  d.styleNotices = raw.styleNotices === true;
  d.inputBarSwitchOnOk = raw.inputBarSwitchOnOk === true;
  d.inputBarPressCloses = raw.inputBarPressCloses === true;
  d.inputBarPrevious = raw.inputBarPrevious === true;
  // null, saved, is the view's own look; none saved keeps the default.
  if (Object.prototype.hasOwnProperty.call(raw, 'colours')) d.colours = validColours(raw.colours);
  d.tileHighlight = validHexColour(raw.tileHighlight);
  // Up to 0.202.0 a choice for the TV's start alone, hideLgHomeAtStart.
  var hideLg = raw.hideLgHome === undefined ? raw.hideLgHomeAtStart : raw.hideLgHome;
  if (typeof hideLg === 'boolean') d.hideLgHome = hideLg;
  if (typeof raw.keepLgAutoLaunch === 'boolean') d.keepLgAutoLaunch = raw.keepLgAutoLaunch;
  if (typeof raw.startOnHome === 'boolean') d.startOnHome = raw.startOnHome;
  if (typeof raw.startOnIptv === 'boolean') d.startOnIptv = raw.startOnIptv;
  if (typeof raw.closeToLastInput === 'boolean') d.closeToLastInput = raw.closeToLastInput;
  if (typeof raw.lgAutoLaunch === 'string' && raw.lgAutoLaunch) d.lgAutoLaunch = raw.lgAutoLaunch;
  if (typeof raw.lgAutoLaunchCheck === 'string' && raw.lgAutoLaunchCheck) d.lgAutoLaunchCheck = raw.lgAutoLaunchCheck;
  if (typeof raw.lgDefaultHome === 'string' && raw.lgDefaultHome) d.lgDefaultHome = raw.lgDefaultHome;
  d.snapshot = validSnapshot(raw.snapshot) ? raw.snapshot : null;
  return d;
}

function validDarkening(v) {
  var n = typeof v === 'number' ? Math.round(v) : NaN;
  return n >= 0 && n <= 100 ? n : 100;
}

// 0 to 90 in steps of 10; anything else is the default, 20.
function validCardFade(v) {
  return typeof v === 'number' && v >= 0 && v <= 90 && v % 10 === 0 ? v : 20;
}

function validHexColour(v) {
  if (typeof v !== 'string') return null;
  var s = v.toLowerCase();
  return COLOUR_RE.test(s) ? s : null;
}

function validColours(v) {
  if (!v || typeof v !== 'object') return null;
  var text = validHexColour(v.text), accent = validHexColour(v.accent);
  return text && accent ? { text: text, accent: accent } : null;
}

function validCustomNames(v, base, maxKeys) {
  var out = {};
  if (base && typeof base === 'object') {
    Object.keys(base).forEach(function (k) { out[k] = base[k]; });
  }
  if (!v || typeof v !== 'object' || isArray(v)) return out;
  Object.keys(v).forEach(function (k) {
    if (typeof k !== 'string' || !k || k.length > 200) return;
    var val = v[k];
    if (val === null || val === '') {
      delete out[k];
      return;
    }
    if (typeof val !== 'string') return;
    val = val.replace(/\s+/g, ' ').trim();
    if (!val) delete out[k];
    else if (Object.keys(out).length < maxKeys || Object.prototype.hasOwnProperty.call(out, k)) {
      out[k] = val.slice(0, 60);
    }
  });
  return out;
}

function validDeviceNames(v, base) { return validCustomNames(v, base, 32); }

// Card icon names keyed by app id; null or '' removes one.
var CARD_ICON_NAME = /^[a-z0-9_]{1,80}$/;
function validAppIcons(v, base) {
  var out = {};
  if (base && typeof base === 'object') Object.keys(base).forEach(function (k) { out[k] = base[k]; });
  if (!v || typeof v !== 'object' || isArray(v)) return out;
  Object.keys(v).forEach(function (k) {
    if (!k || k.length > 200) return;
    var val = v[k];
    if (val === null || val === '') return delete out[k];
    if (typeof val === 'string' && CARD_ICON_NAME.test(val) &&
        (Object.keys(out).length < 200 || Object.prototype.hasOwnProperty.call(out, k))) out[k] = val;
  });
  return out;
}
function validAppNames(v, base) { return validCustomNames(v, base, 200); }

function validSnapshot(s) {
  return !!(s && typeof s === 'object' && s.settings && typeof s.settings === 'object' &&
            typeof s.takenAt === 'number');
}

/*
 * Read again whenever the file changes, so `tvwebctl restore-glasshouse-home`
 * run over SSH beside a running server is seen by it too.
 */
function readConfig() {
  var mtime = 0;
  try { mtime = fs.statSync(configFile()).mtime.getTime(); } catch (e) {}
  if (config && mtime === configMtime) return config;
  var raw = null;
  try { raw = JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch (e) {}
  var before = config;
  config = normalise(raw);
  configMtime = mtime;
  if (!before || before.picture !== config.picture) pictureDetailsFn(config.picture);
  // tvwebctl restore-glasshouse-home, run beside the server, switches it off here.
  if (wasEnabled && !config.enabled) {
    console.log('home: switched off in home.json');
    wasEnabled = false;
    escaped = false;
    stopBeatWatch();
    homeKeys(false);
    syncLastAppFn(function () {});
  }
  return config;
}

/*
 * Changes whenever home.json does, from either dashboard, the view itself or
 * an edit over SSH: the view reloads its layout when its heartbeat brings a
 * new one, so a change made elsewhere shows while it is on screen.
 */
// The view reloads when this changes, so it also follows the ad blocker
// blocking or freeing LG's search, which is not saved in the layout.
// IPTV's revision too: a playlist read, a guide or a channel added.
// And card icons or the own sound added or removed (mediaRevision).
function layoutVersion() {
  readConfig();
  return String(configMtime) + (search.unavailable() ? '-search-blocked' : '') +
    (iptvModule ? '-tv' + iptvModule.revision() : '') +
    (listsRevision ? '-lists' + listsRevision : '') +
    (mediaRevision ? '-media' + mediaRevision : '');
}

function saveConfig() {
  try {
    writeJsonAtomic(configFile(), config, 384);
    try { configMtime = fs.statSync(configFile()).mtime.getTime(); } catch (e) {}
    return true;
  } catch (e) {
    console.error('home: could not save home.json: ' + e.message);
    return false;
  }
}

/*
 * Ids in the saved order that are still there, then any new ones in their
 * default order: a newly installed app or a newly connected device appears
 * at the end of its row.
 */
function ordered(saved, available) {
  var kept = saved.filter(function (id) { return available.indexOf(id) !== -1; });
  return kept.concat(available.filter(function (id) { return kept.indexOf(id) === -1; }));
}

// A row named in what was sent replaces that row's list; the others are kept.
function perRow(sent, kept) {
  var out = {};
  ROWS.forEach(function (r) {
    out[r] = sent && typeof sent === 'object' && sent[r] !== undefined ? sent[r] : kept[r];
  });
  return out;
}

// Apps added to the Apps row's hidden ones: those tile hiding hid, as it is
// handed to Glasshouse Home (handOverToHome in lib/apps.js).
function hideApps(ids) {
  var c = readConfig(), have = c.hidden.app, kept = c.folder || [];
  // An app put in More apps was chosen to stay reachable.
  var add = ids.filter(function (id) { return have.indexOf(id) === -1 && kept.indexOf(id) === -1; });
  if (add.length) setLayout({ hidden: { app: have.concat(add) } }, function () {});
}

// Hide or show one app or input in the shared Home layout (Glasshouse.setHidden).
function setHidden(body, cb) {
  if (!body || typeof body !== 'object') return cb({ ok: false, error: msg('srv.home.layoutExpected', 'layout expected') });
  var row = body.kind === 'app' || body.kind === 'dev' ? body.kind : null;
  var id = typeof body.id === 'string' ? body.id : '';
  if (!row || !id) return cb({ ok: false, error: msg('srv.home.unknownTile', 'that is not on Glasshouse Home') });
  var c = readConfig();
  var list = (c.hidden[row] || []).slice();
  var idx = list.indexOf(id);
  if (body.hidden) {
    if (idx === -1) list.push(id);
  } else {
    if (idx !== -1) list.splice(idx, 1);
  }
  var patch = {};
  patch[row] = list;
  setLayout({ hidden: patch }, cb);
}

// The layout the dashboard and the view's arrange mode send.
function setLayout(body, cb) {
  var c = readConfig();
  if (!body || typeof body !== 'object') return cb({ ok: false, error: msg('srv.home.layoutExpected', 'layout expected') });
  var previous = null;
  if (body.preset !== undefined) {
    var preset = findLayoutPreset(body.preset);
    if (!preset) return cb({ ok: false, error: msg('srv.home.presetUnknown', 'unknown layout preset') });
    previous = snapshotPreset(c);
    var merged = {};
    Object.keys(body).forEach(function (k) { if (k !== 'preset') merged[k] = body[k]; });
    var presetSettings = clonePresetSettings(preset.settings, preset.id === 'full' && haBarAvailable());
    Object.keys(presetSettings).forEach(function (k) { merged[k] = presetSettings[k]; });
    body = merged;
  }
  var next = normalise({
    enabled: c.enabled,
    restorePending: c.restorePending,
    snapshot: c.snapshot,
    hideLgHome: c.hideLgHome,
    keepLgAutoLaunch: c.keepLgAutoLaunch,
    startOnHome: c.startOnHome,
    startOnIptv: c.startOnIptv,
    closeToLastInput: c.closeToLastInput,
    lgAutoLaunch: c.lgAutoLaunch,
    lgAutoLaunchCheck: c.lgAutoLaunchCheck,
    rows: body.rows !== undefined ? body.rows : c.rows,
    order: perRow(body.order, c.order),
    sort: perRow(body.sort, c.sort),
    hidden: perRow(body.hidden, c.hidden),
    hiddenRows: body.hiddenRows !== undefined ? body.hiddenRows : c.hiddenRows,
    folder: body.folder !== undefined ? body.folder : c.folder,
    excludedRecents: body.excludedRecents !== undefined ? body.excludedRecents : c.excludedRecents,
    // A moved Channels row reorders the channels themselves.
    channels: ordered(body.order && isArray(body.order.ch) ? body.order.ch : [],
                      body.channels !== undefined ? stringList(body.channels, MAX_CHANNELS) : c.channels),
    hintSeen: body.hintSeen !== undefined ? body.hintSeen : c.hintSeen,
    searchHintSeen: body.searchHintSeen !== undefined ? body.searchHintSeen : c.searchHintSeen,
    backAction: BACK_ACTIONS.indexOf(body.backAction) !== -1 ? body.backAction : c.backAction,
    backAsk: typeof body.backAsk === 'boolean' ? body.backAsk : c.backAsk,
    switcherInputs: typeof body.switcherInputs === 'boolean' ? body.switcherInputs : c.switcherInputs,
    switcherChannel: typeof body.switcherChannel === 'boolean' ? body.switcherChannel : c.switcherChannel,
    picture: typeof body.picture === 'boolean' ? body.picture : c.picture,
    livePreview: typeof body.livePreview === 'boolean' ? body.livePreview : c.livePreview,
    showClock: typeof body.showClock === 'boolean' ? body.showClock : c.showClock,
    rowsBottom: typeof body.rowsBottom === 'boolean' ? body.rowsBottom : c.rowsBottom,
    centerRows: typeof body.centerRows === 'boolean' ? body.centerRows : c.centerRows,
    clockGap: typeof body.clockGap === 'boolean' ? body.clockGap : c.clockGap,
    clockPosition: body.clockPosition !== undefined ? body.clockPosition : c.clockPosition,
    iconShape: body.iconShape !== undefined ? body.iconShape : c.iconShape,
    view: body.view !== undefined ? body.view : c.view,
    showLastOn: typeof body.showLastOn === 'boolean' ? body.showLastOn : c.showLastOn,
    showAppCount: typeof body.showAppCount === 'boolean' ? body.showAppCount : c.showAppCount,
    showAppLabels: typeof body.showAppLabels === 'boolean' ? body.showAppLabels : c.showAppLabels,
    showCec: typeof body.showCec === 'boolean' ? body.showCec : c.showCec,
    showTvLogos: typeof body.showTvLogos === 'boolean' ? body.showTvLogos : c.showTvLogos,
    // Its own choice until 0.192.0, now the Appearance tab's Black: a banner kept black from then goes with the next colour chosen.
    playbackBanner: body.playbackBanner !== undefined ? body.playbackBanner : body.surfaceTone === undefined ? c.playbackBanner : 'standard',
    guideTextSize: body.guideTextSize === undefined ? c.guideTextSize : body.guideTextSize,
    guideView: body.guideView === undefined ? c.guideView : body.guideView,
    guidePreview: body.guidePreview === undefined ? c.guidePreview : body.guidePreview,
    tvLogoColours: typeof body.tvLogoColours === 'boolean' ? body.tvLogoColours : c.tvLogoColours,
    guideOverlay: typeof body.guideOverlay === 'boolean' || body.guideOverlay === 'appearance' ? body.guideOverlay : c.guideOverlay,
    menuOverlay: typeof body.menuOverlay === 'boolean' || body.menuOverlay === 'appearance' ? body.menuOverlay : c.menuOverlay,
    iptvOpenLast: typeof body.iptvOpenLast === 'boolean' ? body.iptvOpenLast : c.iptvOpenLast,
    iptvBackPrevious: typeof body.iptvBackPrevious === 'boolean' ? body.iptvBackPrevious : c.iptvBackPrevious,
    guideTabOrder: body.guideTabOrder !== undefined ? stringList(body.guideTabOrder, 100) : c.guideTabOrder,
    guideTabHidden: body.guideTabHidden !== undefined ? stringList(body.guideTabHidden, 100) : c.guideTabHidden,
    guideOpenTab: body.guideOpenTab !== undefined ? guideOpenTab(body.guideOpenTab) : c.guideOpenTab,
    radioScreen: normalizeRadioScreen(body.radioScreen, c.radioScreen),
    radioSaver: typeof body.radioSaver === 'boolean' ? body.radioSaver : c.radioSaver,
    wheelDirection: ['horizontal', 'vertical'].indexOf(body.wheelDirection) !== -1 ? body.wheelDirection : c.wheelDirection,
    showPointer: typeof body.showPointer === 'boolean' ? body.showPointer : c.showPointer,
    remoteWakeFix: WAKE_FIXES.indexOf(body.remoteWakeFix) !== -1 ? body.remoteWakeFix : c.remoteWakeFix,
    remoteWakeFixSettled: true,
    // showWeather is the switch an older dashboard still sends.
    weather: body.weather !== undefined ? body.weather
      : typeof body.showWeather === 'boolean' ? (body.showWeather ? 'ha' : 'off') : c.weather,
    weatherPlace: body.weatherPlace !== undefined ? body.weatherPlace : c.weatherPlace,
    weatherUnit: WEATHER_UNITS.indexOf(body.weatherUnit) !== -1 ? body.weatherUnit : c.weatherUnit,
    info: body.info !== undefined ? body.info : c.info,
    infoLines: body.infoLines !== undefined ? body.infoLines : c.infoLines,
    board: body.board !== undefined ? body.board : c.board,
    topOrder: body.topOrder !== undefined ? body.topOrder : c.topOrder,
    news: typeof body.news === 'boolean' ? body.news : c.news,
    boardStrip: typeof body.boardStrip === 'boolean' ? body.boardStrip : c.boardStrip,
    newsFeeds: body.newsFeeds !== undefined ? body.newsFeeds : c.newsFeeds,
    newsSpeed: body.newsSpeed !== undefined ? body.newsSpeed : c.newsSpeed,
    newsStyle: body.newsStyle !== undefined ? body.newsStyle : c.newsStyle,
    previewAlways: typeof body.previewAlways === 'boolean' ? body.previewAlways : c.previewAlways,
    previewInTile: typeof body.previewInTile === 'boolean' ? body.previewInTile : c.previewInTile,
    previewSize: body.previewSize !== undefined ? body.previewSize : c.previewSize,
    remoteBattery: body.remoteBattery !== undefined ? body.remoteBattery : c.remoteBattery,
    previewSound: typeof body.previewSound === 'boolean' ? body.previewSound : c.previewSound,
    wallAnim: body.wallAnim !== undefined ? body.wallAnim : c.wallAnim,
    animTheme: body.animTheme !== undefined ? body.animTheme : c.animTheme,
    animSky: body.animSky !== undefined ? body.animSky : c.animSky,
    animLight: body.animLight !== undefined ? body.animLight : c.animLight,
    wallShuffleMinutes: body.wallShuffleMinutes !== undefined ? body.wallShuffleMinutes : c.wallShuffleMinutes,
    search: typeof body.search === 'boolean' ? body.search : c.search,
    searchTop: typeof body.searchTop === 'boolean' ? body.searchTop : c.searchTop,
    recommended: typeof body.recommended === 'boolean' ? body.recommended : c.recommended,
    haRow: typeof body.haRow === 'boolean' ? body.haRow : c.haRow,
    haBarInHomeBar: typeof body.haBarInHomeBar === 'boolean' ? body.haBarInHomeBar : c.haBarInHomeBar,
    surfaceTone: body.surfaceTone === undefined ? c.surfaceTone : body.surfaceTone,
    homeBarClock: typeof body.homeBarClock === 'boolean' ? body.homeBarClock : c.homeBarClock,
    homeBarInputs: typeof body.homeBarInputs === 'boolean' ? body.homeBarInputs : c.homeBarInputs,
    barOrder: body.barOrder !== undefined ? body.barOrder : c.barOrder,
    barHidden: body.barHidden !== undefined ? body.barHidden : c.barHidden,
    homeOpensBar: typeof body.homeOpensBar === 'boolean' ? body.homeOpensBar : c.homeOpensBar,
    fade: typeof body.fade === 'boolean' ? body.fade : c.fade,
    snow: SNOW_MODES.indexOf(body.snow) !== -1 ? body.snow : c.snow,
    snowSettle: typeof body.snowSettle === 'boolean' ? body.snowSettle : c.snowSettle,
    wallDrift: typeof body.wallDrift === 'boolean' ? body.wallDrift : c.wallDrift,
    wallCrossfade: typeof body.wallCrossfade === 'boolean' ? body.wallCrossfade : c.wallCrossfade,
    smoothScroll: typeof body.smoothScroll === 'boolean' ? body.smoothScroll : c.smoothScroll,
    slidePanels: typeof body.slidePanels === 'boolean' ? body.slidePanels : c.slidePanels,
    darkening: body.darkening !== undefined ? body.darkening : c.darkening,
    hideUnused: typeof body.hideUnused === 'boolean' ? body.hideUnused : c.hideUnused,
    showMediaServers: typeof body.showMediaServers === 'boolean' ? body.showMediaServers : c.showMediaServers,
    deviceNames: body.deviceNames !== undefined ? oneNamePerPort(validDeviceNames(body.deviceNames, c.deviceNames), body.deviceNames) : c.deviceNames,
    appNames: body.appNames !== undefined ? validAppNames(body.appNames, c.appNames) : c.appNames,
    appCards: typeof body.appCards === 'boolean' ? body.appCards : c.appCards,
    appIconFill: typeof body.appIconFill === 'boolean' ? body.appIconFill : c.appIconFill,
    focusPulse: typeof body.focusPulse === 'boolean' ? body.focusPulse : c.focusPulse,
    squareChannels: typeof body.squareChannels === 'boolean' ? body.squareChannels : c.squareChannels,
    navSound: body.navSound !== undefined ? body.navSound : c.navSound,
    pointerSound: body.pointerSound !== undefined ? body.pointerSound : c.pointerSound,
    cardFade: body.cardFade !== undefined ? body.cardFade : c.cardFade,
    appIcons: body.appIcons !== undefined ? validAppIcons(body.appIcons, c.appIcons) : c.appIcons,
    inputBarTransparent: typeof body.inputBarTransparent === 'boolean' ? body.inputBarTransparent : c.inputBarTransparent,
    animateOverlays: typeof body.animateOverlays === 'boolean' ? body.animateOverlays : c.animateOverlays,
    styleNotices: typeof body.styleNotices === 'boolean' ? body.styleNotices : c.styleNotices,
    inputBarPrevious: typeof body.inputBarPrevious === 'boolean' ? body.inputBarPrevious : c.inputBarPrevious,
    inputBarSwitchOnOk: typeof body.inputBarSwitchOnOk === 'boolean' ? body.inputBarSwitchOnOk : c.inputBarSwitchOnOk,
    inputBarPressCloses: typeof body.inputBarPressCloses === 'boolean' ? body.inputBarPressCloses : c.inputBarPressCloses,
    // null puts the view's own colours back.
    colours: body.colours !== undefined ? body.colours : c.colours,
    tileHighlight: body.tileHighlight !== undefined ? body.tileHighlight : c.tileHighlight
  });
  // A moved or emptied IPTV or Radio row reorders, or removes from, its channels.
  if (iptvModule && body.order && (isArray(body.order.iptv) || isArray(body.order.radio))) {
    iptvModule.setOrder(joinedOrder(iptvModule.rowItems(), body.order));
  }
  if (body.haRow === true) next.hiddenRows = next.hiddenRows.filter(function (r) { return r !== 'ha'; });
  if (body.reset === true) {
    var d = defaults();
    next.rows = d.rows;
    next.order = d.order;
    next.sort = d.sort;
    next.hidden = d.hidden;
    next.hiddenRows = d.hiddenRows;
    next.folder = d.folder;
    next.barOrder = d.barOrder;
    next.barHidden = d.barHidden;
  }
  config = next;
  if (!saveConfig()) {
    config = c;
    return cb({ ok: false, error: msg('srv.home.saveFailed', 'could not save the layout') });
  }
  if (!config.inputBarPrevious) previousCard = '';
  if (c.picture !== config.picture) pictureDetailsFn(config.picture);
  if (JSON.stringify(c.deviceNames) !== JSON.stringify(config.deviceNames)) onDeviceNamesFn();
  if (c.surfaceTone !== config.surfaceTone || (config.styleNotices && c.inputBarTransparent !== config.inputBarTransparent)) onSurfaceToneFn();
  if (c.styleNotices !== config.styleNotices) onNoticesFn();
  if (c.inputBarPressCloses !== config.inputBarPressCloses) onInputBarPressFn();
  if (c.enabled && c.homeOpensBar !== config.homeOpensBar) onHomeOpensBarFn();
  if (config.weather === 'internet') setTimeout(internetWeatherTick, 0);
  if (JSON.stringify(c.infoLines) !== JSON.stringify(config.infoLines)) { entityInfo = null; entityInfoAt = 0; }
  if (!c.haBarInHomeBar && config.haBarInHomeBar && haBarAppFn) haBarAppFn();
  if (config.remoteWakeFix === 'focus' && c.remoteWakeFix !== 'focus') ensureWakeFocusApp();
  if (c.haBarInHomeBar !== config.haBarInHomeBar && haBarModule && haBarModule.sync) haBarModule.sync();
  // A row back in its own order keeps no record of what was opened.
  ROWS.forEach(function (r) { if (!byLastOpened(config, r)) recent.forget(r); });
  var reply = { ok: true, layout: layoutOf(config), layoutVersion: layoutVersion() };
  if (previous) reply.previous = previous;
  cb(reply);
}

/*
 * An input's settings follow it whether the TV lists its port's device or
 * not. A port's tile is hdmiN until a CEC device on it is listed, and
 * hdmiN:<device> after, and many devices drop off the list when switched off,
 * so a setting kept under one ID was lost under the other: a hidden input
 * came back, a moved one went to the end (#1462). Where a port has one tile,
 * a setting under any ID on that port is that tile's; with several (a console
 * behind a receiver) each keeps its own. Nothing saved is rewritten: the IDs
 * are read this way, and a change saves the ones on screen.
 */
function hdmiPort(id) {
  var m = /^(hdmi\d+)(?::|$)/.exec(String(id || ''));
  return m ? m[1] : null;
}

// The devices as last read, for the layout handed out without reading them again.
function knownDevices() {
  var hit = listCache.dev;
  return (hit && hit.value) || savedList('dev') || [];
}

// The tile of each HDMI port that has exactly one.
function soleTiles(devs) {
  var count = {}, only = {}, out = {};
  (devs || []).forEach(function (d) {
    if (!d || d.appId || d.tuner || !/^hdmi\d+$/.test(String(d.input))) return;
    count[d.input] = (count[d.input] || 0) + 1;
    only[d.input] = d.id;
  });
  Object.keys(count).forEach(function (p) { if (count[p] === 1) out[p] = only[p]; });
  return out;
}

// A list of tile IDs as the tiles on screen now name them.
function devIdsNow(ids, devs) {
  devs = devs || knownDevices();
  var listed = {}, sole = soleTiles(devs), out = [];
  devs.forEach(function (d) { if (d && d.id) listed[d.id] = true; });
  (ids || []).forEach(function (id) {
    var port = listed[id] ? null : hdmiPort(id);
    var now = port && sole[port] ? sole[port] : id;
    if (out.indexOf(now) === -1) out.push(now);
  });
  return out;
}

// Custom names, keyed as the tiles on screen now are; a name kept under the tile's own ID wins.
function devNamesNow(names, devs) {
  devs = devs || knownDevices();
  var listed = {}, sole = soleTiles(devs), out = {};
  devs.forEach(function (d) { if (d && d.id) listed[d.id] = true; });
  Object.keys(names || {}).forEach(function (id) {
    var port = listed[id] ? null : hdmiPort(id);
    var now = port && sole[port] ? sole[port] : id;
    if (now === id || !Object.prototype.hasOwnProperty.call(names, now)) out[now] = names[id];
  });
  return out;
}

/*
 * A name set for a port's only tile replaces one kept under the port's other
 * ID: renamed while its device is listed, it would otherwise show its old
 * name again once the device dropped off.
 */
function oneNamePerPort(names, sent) {
  var sole = soleTiles(knownDevices());
  Object.keys(sent || {}).forEach(function (id) {
    var port = hdmiPort(id);
    if (!port || sole[port] !== id) return;
    Object.keys(names).forEach(function (k) {
      if (k !== id && hdmiPort(k) === port) delete names[k];
    });
  });
  return names;
}

function withDevIdsNow(lists) {
  var out = {};
  Object.keys(lists || {}).forEach(function (k) { out[k] = lists[k]; });
  if (lists && Array.isArray(lists.dev)) out.dev = devIdsNow(lists.dev);
  return out;
}

function layoutOf(c) {
  // Keep a saved link while another launcher is selected. The standalone
  // guide must not start a stream because an inactive Home had previews on.
  var guideHome = !!c.enabled && !launcherChosenFn();
  return { rows: c.rows, order: withDevIdsNow(c.order), sort: c.sort, hidden: withDevIdsNow(c.hidden), hiddenRows: c.hiddenRows, folder: c.folder, channels: c.channels, hintSeen: c.hintSeen,
    excludedRecents: c.excludedRecents,
    searchHintSeen: c.searchHintSeen, backAction: c.backAction, backAsk: c.backAsk, switcherInputs: c.switcherInputs, switcherChannel: c.switcherChannel, picture: c.picture, livePreview: c.livePreview, search: c.search, searchTop: c.searchTop, recommended: c.recommended,
    haRow: c.haRow === true, haBarInHomeBar: c.haBarInHomeBar === true, homeBarClock: c.homeBarClock !== false, homeBarInputs: c.homeBarInputs !== false, barOrder: devIdsNow(c.barOrder), barHidden: devIdsNow(c.barHidden), homeOpensBar: c.homeOpensBar === true,
    fade: c.fade, snow: c.snow, snowSettle: c.snowSettle, wallDrift: c.wallDrift, wallCrossfade: c.wallCrossfade, smoothScroll: c.smoothScroll, slidePanels: c.slidePanels,
    darkening: c.darkening, hideUnused: c.hideUnused, showMediaServers: c.showMediaServers, deviceNames: devNamesNow(c.deviceNames), appNames: c.appNames, appCards: c.appCards, appIconFill: c.appIconFill, focusPulse: c.focusPulse, squareChannels: c.squareChannels, navSound: c.navSound, pointerSound: c.pointerSound, ownSound: ownSoundInfo(), cardFade: c.cardFade, appIcons: c.appIcons, inputBarTransparent: c.inputBarTransparent, animateOverlays: compat.animates(webosVersion) ? c.animateOverlays : null, styleNotices: compat.stylesNotices(webosVersion) ? c.styleNotices : null, inputBarPressCloses: c.inputBarPressCloses, inputBarSwitchOnOk: c.inputBarSwitchOnOk, inputBarPrevious: c.inputBarPrevious, showClock: c.showClock, rowsBottom: c.rowsBottom, centerRows: c.centerRows, clockPosition: c.clockPosition, iconShape: c.iconShape, view: c.view,
    showLastOn: c.showLastOn, showAppCount: c.showAppCount, showAppLabels: c.showAppLabels, showCec: c.showCec, showTvLogos: c.showTvLogos, tvLogoColours: c.tvLogoColours, guideOverlay: c.guideOverlay, menuOverlay: c.menuOverlay, iptvOpenLast: c.iptvOpenLast, iptvBackPrevious: c.iptvBackPrevious, guideTabOrder: c.guideTabOrder, guideTabHidden: c.guideTabHidden, guideOpenTab: c.guideOpenTab, radioScreen: c.radioScreen, radioSaver: c.radioSaver, showPointer: c.showPointer, wheelDirection: c.wheelDirection, remoteWakeFix: c.remoteWakeFix, weather: c.weather, weatherPlace: c.weatherPlace, weatherUnit: c.weatherUnit, info: c.info, infoLines: c.infoLines, board: c.board, topOrder: c.topOrder, boardStrip: c.boardStrip, news: c.news, newsFeeds: c.newsFeeds, newsSpeed: c.newsSpeed, newsStyle: c.newsStyle, previewAlways: c.previewAlways, previewInTile: c.previewInTile, previewSize: c.previewSize, previewSound: c.previewSound, wallAnim: c.wallAnim,
    remoteBattery: c.remoteBattery,
    clockGap: c.clockGap,
    animTheme: c.animTheme, animSky: c.animSky, animLight: c.animLight, animThemes: ANIM_THEMES,
    guideHome: guideHome,
    playbackBanner: c.playbackBanner,
    guideView: c.guideView,
    guideTextSize: c.guideTextSize,
    guidePreview: !guideHome && c.guidePreview === 'home' ? 'off' : c.guidePreview,
    surfaceTone: c.surfaceTone,
    wallShuffleMinutes: c.wallShuffleMinutes, shuffleMinutes: SHUFFLE_MINUTES, colours: c.colours,
    tileHighlight: c.tileHighlight,
    // Not saved: { host, by } while the ad blocker leaves nothing to search (lib/home-search).
    searchBlocked: search.unavailable() };
}

// ---------------------------------------------------------------- card icons

/*
 * Wide logos for the apps as cards: PNGs the owner puts in this folder, named
 * for the app (netflix.png, youtube_music.png). Drawn on a dark 16:9 card, so
 * 320 by 180 with a light logo on a clear background suits them best.
 */
function cardIconDir() { return path.join(stateDir, 'home-icons'); }
// A hyphen keeps per-app tiles out of the title-matched card library.
var TILE_ICON_NAME = /^tile-[a-zA-Z0-9._-]{1,128}$/;
var cardIconCache = { mtime: -1, names: [], tiles: [] };
function cardIconNames() {
  var mtime = 0;
  try { mtime = fs.statSync(cardIconDir()).mtime.getTime(); } catch (e) { mtime = 0; }
  if (mtime === cardIconCache.mtime) return cardIconCache.names;
  var names = [], tiles = [];
  if (mtime) {
    try {
      names = fs.readdirSync(cardIconDir()).map(function (f) {
        if (/\.png$/.test(f) && TILE_ICON_NAME.test(f.slice(0, -4))) tiles.push(f.slice(0, -4));
        var m = /^([a-z0-9_]{1,80})\.png$/.exec(f);
        return m ? m[1] : null;
      }).filter(Boolean).sort();
    } catch (e2) { names = []; }
  }
  cardIconCache = { mtime: mtime, names: names, tiles: tiles };
  return names;
}

// An app's title as its card icon is named: "YouTube Music" is youtube_music, "A&E" a_and_e.
function cardIconKey(title) {
  return String(title || '').toLowerCase().replace(/&/g, ' and ').replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/*
 * The card icon for an app: the one chosen for it, else the first of its
 * titles (as renamed, then its own) found by name, then a part of its app
 * id where a title has that word, then a title's first word of four
 * letters or more ("Spotify - Music and Podcasts" as spotify). null where
 * none is found.
 */
function cardIconFor(appId, titles, chosen) {
  var available = cardIconNames();
  if (!available.length) return null;
  function has(n) { return !!n && available.indexOf(n) !== -1; }
  if (has(chosen)) return chosen;
  var keys = [];
  (titles || []).forEach(function (t) { var k = cardIconKey(t); if (k) keys.push(k); });
  // A part of its app id, only where a title has that word too: LG's Apps is
  // com.webos.app.discovery, and "MBC Shahid" is net.mbc.shahid-lgapp.
  var titleWords = '_' + keys.join('_') + '_';
  cardIconKey(appId).split('_').forEach(function (part) {
    if (part.length >= 3 && titleWords.indexOf('_' + part + '_') !== -1 && keys.indexOf(part) === -1) keys.push(part);
  });
  (titles || []).forEach(function (t) {
    var first = cardIconKey(t).split('_')[0];
    if (first && first.length >= 4) keys.push(first);
  });
  for (var i = 0; i < keys.length; i++) if (has(keys[i])) return keys[i];
  return null;
}

/*
 * The sound as focus moves: Glasshouse's click or rollover (assets/sounds,
 * Kenney's CC0 UI Audio), or the owner's own, nav.ogg, nav.wav or nav.mp3 in
 * the home-sounds folder. null for off, or an own sound not there.
 */
var NAV_SOUNDS = ['off', 'click', 'rollover', 'own'];
var NAV_SOUND_TYPES = [['ogg', 'audio/ogg'], ['wav', 'audio/wav'], ['mp3', 'audio/mpeg']];
function navSoundFile(name) {
  if (name === 'click' || name === 'rollover') {
    return { path: path.join(__dirname, '..', 'assets', 'sounds', name + '.wav'), type: 'audio/wav' };
  }
  if (name !== 'own') return null;
  for (var i = 0; i < NAV_SOUND_TYPES.length; i++) {
    var file = path.join(stateDir, 'home-sounds', 'nav.' + NAV_SOUND_TYPES[i][0]);
    if (fs.existsSync(file)) return { path: file, type: NAV_SOUND_TYPES[i][1] };
  }
  return null;
}

// The file for a card icon by name, or null.
function cardIconPath(name) {
  name = String(name || '');
  if (cardIconNames().indexOf(name) === -1 && cardIconCache.tiles.indexOf(name) === -1) return null;
  return path.join(cardIconDir(), name + '.png');
}

// A card icon's address, with its file's time and size so a replaced one is fetched again.
function cardIconUrl(name) {
  var st = null;
  try { st = fs.statSync(path.join(cardIconDir(), name + '.png')); } catch (e) {}
  return '/api/home/card-icon?name=' + name + (st ? '&v=' + Number(st.mtime) + '-' + st.size : '');
}

/*
 * Card icons and the own sound added or removed from a dashboard. Counted into
 * layoutVersion, so Home loads again with them.
 */
var mediaRevision = 0;

// A pack of a thousand wide logos is about 16 MB.
var MAX_CARD_ICONS_BYTES = 64 * 1024 * 1024;
var MAX_CARD_ICON_BYTES = 1024 * 1024;
var MAX_NAV_SOUND_BYTES = 512 * 1024;

// A whole upload of at most max bytes that states its size, or an error kind.
function receiveUpload(req, max, cb) {
  var length = String(req.headers['content-length'] || '');
  if (req.headers['transfer-encoding'] || !/^\d{1,8}$/.test(length) || +length < 1 || +length > max) return cb('size');
  var chunks = [], got = 0, done = false;
  var timer = setTimeout(function () { finish('timeout'); }, 30000);
  function finish(kind, buf) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    cb(kind, buf);
  }
  req.on('aborted', function () { finish('aborted'); });
  req.on('error', function () { finish('aborted'); });
  req.on('data', function (chunk) {
    if (done) return;
    got += chunk.length;
    if (got > +length) return finish('size');
    chunks.push(chunk);
  });
  req.on('end', function () { if (got === +length) finish(null, Buffer.concat(chunks)); else finish('size'); });
}

// Written beside its place first, then moved there: a half-written file is never served.
function writeUpload(dir, file, buf, cb) {
  try { if (!fs.existsSync(dir)) fs.mkdirSync(dir); } catch (e) { return cb(e); }
  var staging = file + '.part';
  fs.writeFile(staging, buf, { mode: parseInt('644', 8) }, function (err) {
    if (err) { try { fs.unlinkSync(staging); } catch (e2) {} return cb(err); }
    fs.rename(staging, file, function (err2) {
      if (err2) { try { fs.unlinkSync(staging); } catch (e3) {} }
      cb(err2);
    });
  });
}

// The card icons' size on the TV, less the one an upload of that name replaces.
function cardIconBytes(except) {
  var total = 0;
  cardIconNames().concat(cardIconCache.tiles).forEach(function (n) {
    if (n === except) return;
    try { total += fs.statSync(path.join(cardIconDir(), n + '.png')).size; } catch (e) {}
  });
  return total;
}

// A PNG whose header says 1 to 1280 by 1 to 720 pixels.
function validCardPng(buf) {
  if (buf.length < 33) return false;
  var sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (var i = 0; i < 8; i++) if (buf[i] !== sig[i]) return false;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return false;
  var w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  return w >= 1 && w <= 1280 && h >= 1 && h <= 720;
}

/*
 * A card icon from a dashboard, under the name given (its app's title as a
 * card icon name), replacing one of that name. The dashboard draws it on a
 * clear 16:9 PNG first.
 */
function uploadCardIcon(name, req, cb) {
  name = String(name || '');
  if (!CARD_ICON_NAME.test(name) && !TILE_ICON_NAME.test(name)) return cb({ ok: false, error: 'invalid card icon name' });
  receiveUpload(req, MAX_CARD_ICON_BYTES, function (kind, buf) {
    if (kind === 'aborted') return;
    if (kind === 'timeout') return cb({ ok: false, status: 408, error: msg('srv.home.uploadTimeout', 'The upload timed out.') });
    if (kind || !validCardPng(buf)) {
      return cb({ ok: false, status: kind ? 413 : 400, error: msg('srv.home.cardIconImage', 'A card icon must be a PNG of at most 1280 × 720 pixels and 1 MB.') });
    }
    if (cardIconBytes(name) + buf.length > MAX_CARD_ICONS_BYTES) {
      return cb({ ok: false, status: 409, error: msg('srv.home.cardIconsFull', 'The card icons take {max} MB, all there is room for. Remove some to add another.', { max: MAX_CARD_ICONS_BYTES / 1048576 }) });
    }
    writeUpload(cardIconDir(), path.join(cardIconDir(), name + '.png'), buf, function (err) {
      if (err) return cb({ ok: false, status: 500, error: err.message });
      mediaRevision++;
      cardIconCache.mtime = -1;
      cb({ ok: true, name: name, names: cardIconNames() });
    });
  });
}

// A card icon removed, and any app's choice of it with it.
function removeCardIcon(name, cb) {
  var file = cardIconPath(name);
  if (!file) return cb({ ok: false, error: 'icon not found' });
  try { fs.unlinkSync(file); } catch (e) { return cb({ ok: false, error: e.message }); }
  mediaRevision++;
  // The folder's time can stay the same within a millisecond of the upload.
  cardIconCache.mtime = -1;
  var c = readConfig(), icons = {}, changed = false;
  Object.keys(c.appIcons || {}).forEach(function (id) {
    if (c.appIcons[id] === name) changed = true; else icons[id] = c.appIcons[id];
  });
  if (changed) { c.appIcons = icons; saveConfig(); }
  cb({ ok: true, names: cardIconNames() });
}

// The kind of sound file by its first bytes: an Ogg page, a RIFF WAVE, or MP3 (a tag or a frame).
function navSoundKind(buf) {
  if (buf.length < 12) return null;
  if (buf.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 255 && (buf[1] & 224) === 224)) return 'mp3';
  return null;
}

function removeNavSoundFiles() {
  NAV_SOUND_TYPES.forEach(function (t) {
    try { fs.unlinkSync(path.join(stateDir, 'home-sounds', 'nav.' + t[0])); } catch (e) {}
  });
}

// The own sound from a dashboard, in place of the last, whichever its kind.
function uploadNavSound(req, cb) {
  receiveUpload(req, MAX_NAV_SOUND_BYTES, function (kind, buf) {
    if (kind === 'aborted') return;
    if (kind === 'timeout') return cb({ ok: false, status: 408, error: msg('srv.home.uploadTimeout', 'The upload timed out.') });
    var ext = kind ? null : navSoundKind(buf);
    if (!ext) return cb({ ok: false, status: kind ? 413 : 400, error: msg('srv.home.navSoundFile', 'The sound must be an OGG, WAV or MP3 file of at most 512 KB.') });
    var dir = path.join(stateDir, 'home-sounds');
    writeUpload(dir, path.join(dir, 'nav.' + ext + '.new'), buf, function (err) {
      if (err) return cb({ ok: false, status: 500, error: err.message });
      removeNavSoundFiles();
      fs.rename(path.join(dir, 'nav.' + ext + '.new'), path.join(dir, 'nav.' + ext), function (err2) {
        if (err2) return cb({ ok: false, status: 500, error: err2.message });
        mediaRevision++;
        cb({ ok: true, ownSound: ownSoundInfo() });
      });
    });
  });
}

function removeNavSound(cb) {
  removeNavSoundFiles();
  mediaRevision++;
  cb({ ok: true, ownSound: null });
}

// The own sound as Home and the dashboard see it: its kind, size and a revision, or null.
function ownSoundInfo() {
  var f = navSoundFile('own');
  if (!f) return null;
  var st = null;
  try { st = fs.statSync(f.path); } catch (e) { return null; }
  return { type: f.type, size: st.size, rev: Number(st.mtime) + '-' + st.size };
}

// ---------------------------------------------------------------- what it shows

/*
 * The lists the rows are built from, as last read, in home-lists.json. Every
 * child start waits its turn just after the server starts (lib/children), so
 * a view opened then waited on them: 7.9 s for the first catalogue on a B8
 * (webOS 4.4.3) against 0.75 s later. Once a list is known, in memory or
 * saved, it is answered at once and read again behind it when older than its
 * time to live; a catalogue waiting on the reads was 0.5 s on a G3 (webOS
 * 9.2.2), ten luna-send children in turn. A change bumps layoutVersion, so
 * the view reloads on its next heartbeat.
 */
var savedLists = null;
var listsRevision = 0;
// The callers waiting on each list's read, while one is out.
var listLoading = {};
/*
 * A read behind a reply starts this long after it: a return asks for what is
 * on and the picture beside the catalogue, and with the reads queued ahead
 * of them (lib/children) /api/home/now went from 18 to 68 ms on a G3 (webOS
 * 9.2.2).
 */
var REVALIDATE_DELAY_MS = 1500;
var revalidateDelayMs = REVALIDATE_DELAY_MS;
var revalidating = {};
function behindReply(key, read) {
  if (revalidating[key]) return;
  if (!revalidateDelayMs) return read();
  revalidating[key] = setTimeout(function () {
    delete revalidating[key];
    read();
  }, revalidateDelayMs);
}

function listsFile() { return path.join(stateDir, 'home-lists.json'); }

function savedList(key) {
  if (savedLists === null) {
    try { savedLists = JSON.parse(fs.readFileSync(listsFile(), 'utf8')) || {}; } catch (e) { savedLists = {}; }
  }
  return savedLists[key] || null;
}

// True when the list differs from the one saved.
function saveList(key, value) {
  savedList(key);
  if (JSON.stringify(savedLists[key]) === JSON.stringify(value)) return false;
  savedLists[key] = value;
  try {
    writeJsonAtomic(listsFile(), savedLists, 384);
  } catch (e) {
    console.error('home: could not save home-lists.json: ' + e.message);
  }
  return true;
}

function cached(key, ttl, load, cb, allowStale) {
  var hit = listCache[key];
  if (hit && nowMs() - hit.at < ttl) return cb(hit.value);
  var known = hit ? hit.value : savedList(key);
  if (!known || (hit && !allowStale)) return readList(key, load, cb);
  cb(known);
  behindReply(key, function () {
    var current = listCache[key];
    if (!current || nowMs() - current.at >= ttl) readList(key, load, null);
  });
}

// One read of a list at a time; a failed read keeps the list as it was.
function readList(key, load, cb) {
  if (listLoading[key]) { if (cb) listLoading[key].push(cb); return; }
  listLoading[key] = cb ? [cb] : [];
  load(function (value) {
    var waiting = listLoading[key];
    delete listLoading[key];
    if (value) {
      var known = savedList(key) !== null;
      listCache[key] = { at: nowMs(), value: value };
      // A read of a list already known ran behind a reply that answered from
      // memory, so a change reloads the view on its next heartbeat.
      if (saveList(key, value) && known) listsRevision++;
    }
    var answer = value || (listCache[key] ? listCache[key].value : savedList(key));
    waiting.forEach(function (fn) { fn(answer || null); });
  });
}

var isInputApp = names.isInputAppId;

// entry with the colour its app gives for behind its icon, where it gives one.
function withColor(entry, info) {
  var color = hexColor(info.iconColor) || hexColor(info.bgColor);
  if (color) entry.color = color;
  return entry;
}

/*
 * The apps on LG's Home, in its order, as { id, title, icon, color }, with each saved
 * web page as an app of its own that has its address as page. Input tiles are
 * bookmarks too, left out: the Inputs row has the inputs. An app the Apps tab
 * hides has visible false in its appinfo and no launch point; one reporting
 * visible false is skipped all the same.
 */
function launchPoints(cb, allowStale) {
  cached('lp', LIST_TTL_MS, function (done) {
    luna('com.webos.applicationManager/listLaunchPoints', {}, function (r) {
      if (!r || !isArray(r.launchPoints)) return done(null);
      var out = [];
      r.launchPoints.forEach(function (p) {
        if (!p || typeof p.id !== 'string' || p.visible === false) return;
        if (p.lptype === 'bookmark') {
          var target = browsers.isSavedPage(p) && p.params && p.params.target;
          if (typeof target !== 'string' || !target || p.launchPointId == null) return;
          out.push(withColor({ id: PAGE_PREFIX + p.launchPointId, title: String(p.title || target),
                               icon: p.largeIcon || p.icon || '', page: target, browser: p.id }, p));
          return;
        }
        if (p.id === HOME_APP || p.id === LG_HOME || p.id === HA_BAR_APP || isInputApp(p.id)) return;
        out.push(withColor({ id: p.id, title: String(p.title || p.id), icon: p.largeIcon || p.icon || '' }, p));
      });
      sidebarApps(LG_SIDEBAR_APPS.slice(), out, done);
    });
  }, cb, allowStale);
}

// Each of LG_SIDEBAR_APPS that this TV has and has no tile for, on the end of the list.
function sidebarApps(todo, out, done) {
  var app = todo.shift();
  if (!app) return done(out);
  luna('com.webos.applicationManager/getAppInfo', { id: app.id }, function (r) {
    var info = r && r.returnValue && r.appInfo;
    var listed = out.some(function (a) { return a.id === app.id; });
    if (info && info.id === app.id && !listed) {
      var file = info.mediumLargeIcon || info.icon;
      var icon = app.icon && file && info.folderPath ? info.folderPath + '/' + file : '';
      var entry = withColor({ id: app.id, title: String(info.title || app.id), icon: icon }, info);
      // Notifications and voice open over Home rather than in its place, so the view stays as it is.
      if (app.overlay) entry.overlay = true;
      out.push(entry);
    }
    sidebarApps(todo, out, done);
  });
}

// Apps used most, first, from the screen time history where it is kept.
function byUse(apps) {
  if (!historyModule || !historyModule.enabled || !historyModule.enabled()) return apps;
  var totals = historyModule.totals() || {};
  var use = function (a) { return totals[names.shortAppId(a.id)] || 0; };
  return apps.map(function (a, i) { return { a: a, i: i }; })
    .sort(function (x, y) { return use(y.a) - use(x.a) || x.i - y.i; })
    .map(function (x) { return x.a; });
}

function cecAddress(n) {
  if (typeof n !== 'number' || n < 0 || n > 0xffff) return null;
  return [(n >> 12) & 15, (n >> 8) & 15, (n >> 4) & 15, n & 15].join('.');
}

function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

/*
 * Every HDMI input the TV has: one entry per CEC device behind an input with
 * something plugged in, from EIM's SIMPLINK entries, one for the input itself
 * where nothing on it speaks CEC, and one marked unused for an input with
 * nothing plugged in, which the view shows greyed out. A device behind another (a console through a receiver) says
 * which: depth 2 under depth 1 on the same port. The G3 reports connected
 * true for every port, so the plug is hdmiPlugIn, where it is given.
 */
/*
 * eim on webOS 4 (a B8, 4.4.3) names neither hdmiPlugIn nor connected, so
 * every port read as plugged in. The Metrics tab's reading of the ports is
 * used there instead: a CEC device behind the port, or a link on it.
 */
function pluggedPorts(devs, cb) {
  // webOS 2 (a 55EG910V, 2.2.3) says activate where later versions say connected.
  if (/^2\./.test(String(webosVersion || ''))) {
    devs.forEach(function (d) { if (d && d.connected === undefined && typeof d.activate === 'boolean') d.connected = d.activate; });
  }
  var told = devs.some(function (d) { return d && (typeof d.hdmiPlugIn === 'boolean' || typeof d.connected === 'boolean'); });
  if (told || !hdmiInputsFn) return cb(null);
  hdmiInputsFn(function (r) {
    if (!r || !r.ok || !isArray(r.inputs)) return cb(null);
    var plugged = {};
    r.inputs.forEach(function (i) { if (i && i.id) plugged[i.id] = !!(i.deviceSeen || i.signal); });
    cb(plugged);
  });
}

function namedDevices(c, list) {
  var custom = devNamesNow((c && c.deviceNames) || {}, list);
  var byPortDefault = {};
  list.forEach(function (d) {
    if (d.id && d.port && custom[d.id] && d.name) byPortDefault[d.port + ':' + d.name] = custom[d.id];
  });
  return list.map(function (d) {
    var customName = custom[d.id];
    var renamed = !!(customName && customName !== d.name);
    var via = d.via && byPortDefault[d.port + ':' + d.via] ? byPortDefault[d.port + ':' + d.via] : d.via;
    if (!renamed && via === d.via) return d;
    var copy = {
      id: d.id,
      name: renamed ? customName : d.name,
      input: d.input,
      port: d.port,
      via: via,
      address: d.address
    };
    if (renamed) copy.defaultName = d.name;
    if (d.unused) copy.unused = true;
    if (d.uniqueId !== undefined) copy.uniqueId = d.uniqueId;
    if (d.cecIds) copy.cecIds = d.cecIds;
    if (d.kind) copy.kind = d.kind;
    if (d.appId) copy.appId = d.appId;
    if (d.params) copy.params = d.params;
    if (d.deviceId) copy.deviceId = d.deviceId;
    return copy;
  });
}

/*
 * The owner's own pictures in place of the inputs' line icons, kept with the
 * app icons as tile-input.<id>. As with a name, one set while a port's device
 * was listed stays with the port's only tile when the device drops off, and
 * the other way round.
 */
var INPUT_PICTURE = 'tile-input.';
function inputPictureName(id) { return (INPUT_PICTURE + String(id).replace(/[^a-zA-Z0-9._-]/g, '.')).slice(0, 128); }
function withPictures(list) {
  cardIconNames();
  var have = cardIconCache.tiles.filter(function (n) { return n.indexOf(INPUT_PICTURE) === 0; });
  if (!have.length) return list;
  var sole = soleTiles(list);
  return list.map(function (d) {
    var own = inputPictureName(d.id), port = hdmiPort(d.id);
    var name = have.indexOf(own) !== -1 ? own : port && sole[port] === d.id ? have.filter(function (n) {
      return n === INPUT_PICTURE + port || n.indexOf(INPUT_PICTURE + port + '.') === 0;
    })[0] : null;
    if (!name) return d;
    var copy = {};
    Object.keys(d).forEach(function (k) { copy[k] = d[k]; });
    copy.picture = cardIconUrl(name);
    return copy;
  });
}

// A C1 lists the STR-AN1000 twice on one port, as a tuner and an audio
// system (#929). Either logical address can be selected. Use the audio
// system (5) to wake it. A name alone can belong to several players.
function cecSources(d) {
  var list = [], seen = Object.create(null);
  (d && isArray(d.subList) ? d.subList : []).forEach(function (s) {
    if (!s || s.id !== 'SIMPLINK' || typeof s.osdName !== 'string') return;
    var name = s.osdName.replace(/\s+/g, ' ').trim();
    if (!name) return;
    var n = s.physicalAddress;
    var key = typeof n === 'number' && n > 0 && n < 0xffff && n % 1 === 0 &&
      n + ':' + s.depth + ':' + name;
    var item = key && seen[key];
    if (item) return addCecRole(item, s.uniqueId);
    item = { name: name, depth: s.depth, address: cecAddress(n), uniqueId: s.uniqueId };
    list.push(item);
    if (key) seen[key] = item;
  });
  return list;
}

function addCecRole(item, id) {
  if (item.uniqueId === id || !validCecId(id)) return;
  if (validCecId(item.uniqueId)) {
    if (!item.cecIds) item.cecIds = [item.uniqueId];
    if (item.cecIds.indexOf(id) < 0) item.cecIds.push(id);
    if (id !== 5) return;
  }
  item.uniqueId = id;
}

function validCecId(id) {
  return typeof id === 'number' && id > 0 && id < 15 && id % 1 === 0;
}

function portName(key, d) {
  var custom = readConfig().deviceNames;
  if (!custom || !key) return null;
  if (custom[key]) return custom[key];
  var subs = cecSources(d);
  if (subs.length === 1) {
    var devId = key + ':' + slug(subs[0].name);
    if (custom[devId]) return custom[devId];
  }
  return null;
}

function appInfo(id, cb) {
  luna('com.webos.applicationManager/getAppInfo', { id: id }, function (r) {
    cb(r && r.returnValue && r.appInfo && r.appInfo.id === id ? r.appInfo : null);
  });
}

function firstAppInfo(ids, cb) {
  var i = 0;
  (function next() {
    if (i >= ids.length) return cb(null);
    appInfo(ids[i++], function (info) {
      if (info) return cb(info);
      next();
    });
  })();
}

var SKIP_DMS_MODELS = ['LG TV Plus ContentDirectory service', 'LG ThinQ ContentDirectory service'];
var MAX_TILE_ID = 200;

/*
 * Keep USB/DMS tile ids within the 200-character limit enforced on saved
 * lists, names and recent-use maps (webOS reports some USB drives with 244+
 * character hex deviceIds), while leaving shorter ids unchanged.
 */
function extraDeviceId(kind, deviceId) {
  var part = slug(deviceId);
  var full = kind + ':' + part;
  if (part && full.length <= MAX_TILE_ID) return full;
  var hash = crypto.createHash('sha1').update(String(deviceId)).digest('hex').slice(0, 12);
  var budget = MAX_TILE_ID - kind.length - 1 - hash.length - 1;
  var prefix = part.slice(0, Math.max(0, budget)).replace(/-+$/, '');
  return kind + ':' + (prefix ? prefix + '-' : '') + hash;
}

function extraDevices(cb) {
  luna('com.webos.service.attachedstoragemanager/listDevices', { deviceType: ['usb', 'dms'] }, function (r) {
    var raw = (r && isArray(r.devices) ? r.devices : []).filter(function (d) {
      return d && (d.deviceType === 'usb' || d.deviceType === 'dms') && typeof d.deviceId === 'string' && d.deviceId &&
        SKIP_DMS_MODELS.indexOf(d.modelDescription) === -1;
    });
    var needMedia = raw.length > 0;
    firstAppInfo(needMedia ? ['com.webos.app.mediadiscovery', 'com.webos.app.photovideo'] : [], function (mediaInfo) {
      var mediaApp = (mediaInfo && mediaInfo.id) || 'com.webos.app.mediadiscovery';
      var out = raw.map(function (d) {
        var kind = d.deviceType;
        var label = String(d.deviceName || d.modelDescription || (kind === 'usb' ? 'USB' : 'Media Server')).replace(/\s+/g, ' ').trim();
        return {
          id: extraDeviceId(kind, d.deviceId),
          name: label,
          input: kind,
          kind: kind,
          deviceId: d.deviceId,
          appId: mediaApp,
          port: 0,
          via: null,
          address: typeof d.ipAddress === 'string' && d.ipAddress ? d.ipAddress : null
        };
      });
      // In a stable order: the storage manager lists media servers in a new
      // order at each read (eight Sonos speakers, a G3 on webOS 9.2.2), and a
      // reordered list is a changed one, which reloads the view.
      out.sort(function (x, y) { return x.id < y.id ? -1 : x.id > y.id ? 1 : 0; });
      appInfo(AIRPLAY_APP, function (ap) {
        if (ap) out.push({ id: 'airplay', name: 'AirPlay', input: 'airplay', kind: 'airplay', appId: AIRPLAY_APP, port: 0, via: null, address: null });
        firstAppInfo([HOME_HUB, 'com.webos.app.inputmgr'], function (hub) {
          homeHubGuide(hub, function (guide) {
            if (guide) {
              out.push({ id: 'screenshare', name: 'Screen Share', input: 'screenshare', kind: 'screenshare', appId: HOME_HUB,
                         params: { actionType: 'mobileGuide' }, port: 0, via: null, address: null });
            }
            if (hub) out.push({ id: 'allinputs', name: 'All Inputs', input: 'allinputs', kind: 'allinputs', appId: hub.id, port: 0, via: null, address: null });
            cb(out);
          });
        });
      });
    });
  });
}

/*
 * Screen Share is LG's Miracast app, which runs only while a phone is
 * connected: launched on its own it closes within 3 s (a C2, 9.2.2; a CX, a
 * C5, #1500, #1502). LG's Home Hub opens its Screen Share guide instead, at
 * actionType "mobileGuide", which its script names where it has the guide (a
 * C2's). The tile is that, and is offered only where Home Hub has it.
 */
var HOME_HUB = 'com.webos.app.homeconnect';
var homeHubMain = '/usr/palm/applications/' + HOME_HUB + '/main.js';
var hubGuideKnown = null;
function homeHubGuide(hub, cb) {
  if (!hub || hub.id !== HOME_HUB) return cb(false);
  if (hubGuideKnown !== null) return cb(hubGuideKnown);
  fs.readFile(homeHubMain, 'utf8', function (err, text) {
    hubGuideKnown = !err && text.indexOf('"mobileGuide"') !== -1;
    cb(hubGuideKnown);
  });
}

function devices(cb, allowStale) {
  cached('dev', LIST_TTL_MS, function (done) {
    luna('com.webos.service.eim/getAllInputStatus', {}, function (r) {
      if (!r || !isArray(r.devices)) return done(null);
      pluggedPorts(r.devices, function (portsPlugged) {
        var hdmi = listDevices(r.devices, portsPlugged);
        extraDevices(function (extra) { done(hdmi.concat(extra)); });
      });
    });
  }, function (list) {
    if (!list) return cb(null);
    var c = readConfig();
    if (!c.showMediaServers) list = list.filter(function (d) { return d.kind !== 'dms'; });
    cb(withPictures(namedDevices(c, list)));
  }, allowStale);
}

/*
 * An AV or Component input, as eim names them on a 32LM637B (webOS 4.5):
 * AV_1 and COMP_1, opened by their own apps, com.webos.app.externalinput.av1
 * and com.webos.app.externalinput.component, with `connected` saying whether
 * anything is plugged in (#1468). null for anything else.
 */
function analogInput(d) {
  var m = d && typeof d.id === 'string' && /^(AV|COMP)_(\d)$/.exec(d.id);
  if (!m || typeof d.appId !== 'string' || !d.appId) return null;
  var kind = m[1] === 'AV' ? 'av' : 'component';
  var input = (kind === 'av' ? 'av' : 'comp') + m[2];
  var name = String(d.label || (kind === 'av' ? 'AV' : 'Component')).replace(/\s+/g, ' ').trim();
  var out = { id: input, name: name, input: input, kind: kind, appId: d.appId, port: 0, via: null, address: null };
  if (d.connected === false) out.unused = true;
  return out;
}

function listDevices(devs, portsPlugged) {
  var out = [];
  devs.forEach(function (d) {
    var analog = analogInput(d);
    if (analog) return out.push(analog);
    var m = d && typeof d.id === 'string' && /^HDMI_(\d)$/.exec(d.id);
    if (!m) return;
    var plugged = typeof d.hdmiPlugIn === 'boolean' ? d.hdmiPlugIn
      : portsPlugged && Object.prototype.hasOwnProperty.call(portsPlugged, d.id) ? portsPlugged[d.id]
      : d.connected !== false;
    var port = +m[1];
    var input = 'hdmi' + port;
    if (!plugged) {
      out.push({ id: input, name: 'HDMI ' + port, input: input, port: port, via: null, address: null, unused: true });
      return;
    }
    var subs = cecSources(d);
    if (!subs.length) {
      out.push({ id: input, name: String(d.label || ('HDMI ' + port)), input: input, port: port, via: null, address: null });
      return;
    }
    var top = null;
    subs.forEach(function (s) { if (s.depth === 1 && !top) top = s.name; });
    subs.forEach(function (s) {
      var tile = {
        id: input + ':' + slug(s.name),
        name: s.name,
        input: input,
        port: port,
        via: s.depth > 1 && top && top !== s.name ? top : null,
        address: s.address,
        uniqueId: s.uniqueId
      };
      if (s.cecIds) tile.cecIds = s.cecIds;
      out.push(tile);
    });
  });
  return out;
}

/*
 * The tuner's channels as { id, number, name, radio }, in the TV's order, or
 * null where it gave none. On a G3 (webOS 9.2) the full list is the API
 * adapter's tv/getChannelList, the method behind SSAP's ssap://tv/getChannelList.
 * On a NANO81 (webOS 6.5.3) that lists none of its IP channels, LG Channels'
 * among them, which only the guide service's getChannelList lists, and only
 * when asked for channelMode IP. Those are marked ip, and left out while the
 * Privacy tab blocks LG Channels: an owner who blocked LG's services gets no
 * row of them. Left out as the list is read too, so a block takes effect at
 * once rather than when the list is next read from the TV.
 */
function channelList(cb, allowStale) {
  cached('ch', CHANNELS_TTL_MS, function (done) {
    luna('com.webos.service.apiadapter/tv/getChannelList', {}, function (r) {
      var tuned = r && r.returnValue !== false && isArray(r.channelList) ? r.channelList : null;
      if (lgChannelsBlocked()) return done(tuned ? channelsFrom(tuned, []) : null);
      luna('com.webos.service.iepg/getChannelList', { channelMode: 'IP' }, function (ip) {
        var more = ip && ip.returnValue !== false && isArray(ip.channelList) ? ip.channelList : null;
        if (!tuned && !more) return done(null);
        done(channelsFrom(tuned || [], more || []));
      });
    });
  }, function (list) { cb(list && lgChannelsBlocked() ? withoutIp(list) : list); }, allowStale);
}

function channelsFrom(tuned, ip) {
  var out = [], seen = {};
  tuned.concat(ip).forEach(function (c, i) {
    if (!c || typeof c.channelId !== 'string' || seen[c.channelId] === true || c.skipped === true || c.Invisible === true) return;
    seen[c.channelId] = true;
    var ch = {
      id: c.channelId,
      number: String(c.channelNumber || ''),
      name: String(c.channelName || '').trim(),
      radio: c.Radio === true
    };
    if (i >= tuned.length) ch.ip = true;
    out.push(ch);
  });
  return out;
}

function withoutIp(list) {
  return list.filter(function (ch) { return !ch.ip; });
}

/*
 * Whether the Privacy tab's blocker stops LG Channels: its own hosts, in the
 * Everything tier or the owner's list (lib/privacy).
 */
var LG_CHANNELS_HOSTS = ['lgechannel.com', 'bss.lgechannel.com', 'lgchhomeapp.lgtvcommon.com'];
function lgChannelsBlocked() {
  if (!blockedByFn) return false;
  for (var i = 0; i < LG_CHANNELS_HOSTS.length; i++) if (blockedByFn(LG_CHANNELS_HOSTS[i])) return true;
  return false;
}

function catalogue(cb) {
  if (channelReading || foreground === LIVE_TV) return noteLiveChannel(function () { rows(cb); });
  rows(cb);
}

/*
 * The view's catalogue: the rows, and beside them what viewStatus() gives
 * and layoutVersion. rev is a hash of all of it but onTv (channelOnTv), which
 * nothing drawn shows, and layoutVersion, which moves with every IPTV
 * programme boundary while the rows carry no programmes: a view that has this rev already has nothing to draw again.
 */
/**
 * @param {function(Object): void} cb
 * @param {{ iptvOnly?: boolean }=} opts
 */
function catalogueReply(cb, opts) {
  // A list can change while the reply is being built. Its newer version must
  // still reach the view at the next beat if this reply used the old list.
  var version = layoutVersion();
  if (opts && opts.iptvOnly) {
    var st = viewStatus();
    var tv = iptvModule ? iptvModule.rowItems() : [];
    if (nowMs() < onLastChannelUntil) st.layout.iptvOpenLast = true;
    var slim = {
      ok: true,
      apps: [],
      devs: [],
      ch: [],
      rec: [],
      iptv: tv,
      iptvStatus: iptvModule ? iptvModule.rowStatus() : null, radio60: evenrate.on(),
      order: { app: [], dev: [], ch: [], rec: [], iptv: rowIds(tv, false), radio: rowIds(tv, true), ha: [] },
      sources: { iptv: iptvModule ? iptvModule.hasPlaylists() : false },
      layout: st.layout,
      enabled: st.enabled,
      supported: st.supported,
      wallpapers: null,
      text: {}
    };
    return tileChannelItem(function (last) {
      slim.lastTv = last;
      slim.rev = crypto.createHash('sha1').update(JSON.stringify(slim)).digest('hex').slice(0, 16);
      slim.layoutVersion = version;
      channelOnTv(function (id) {
        slim.onTv = id;
        cb(slim);
      });
    });
  }
  catalogue(function (c) {
    markNoSignal(c, function () {
      var st = viewStatus();
      c.ok = true;
      c.layout = st.layout;
      c.enabled = st.enabled;
      c.supported = st.supported;
      c.wallpapers = st.wallpapers;
      c.text = catalogueText();
      c.rev = crypto.createHash('sha1').update(JSON.stringify(c)).digest('hex').slice(0, 16);
      c.layoutVersion = version;
      channelOnTv(function (id) {
        c.onTv = id;
        cb(c);
        if (st.enabled) early.note(c);
      });
    });
  });
}

/*
 * Names the catalogue's devices carry in English, and the device kinds the
 * bars name, in the TV's menu language: Glasshouse Bar, the input bar and the
 * launchers are files on the TV, or pages opened from them, that load no
 * translation of their own. Glasshouse Home translates them itself.
 */
function catalogueText() {
  var locale = clock.qtLocale();
  return {
    backTo: say.textForLocale('inputs.bar.backTo', 'Back to', locale),
    allInputs: say.textForLocale('inputs.kind.allinputs', 'All inputs', locale),
    screenShare: say.textForLocale('inputs.kind.screenshare', 'Screen Share', locale),
    component: say.textForLocale('inputs.kind.component', 'Component', locale),
    mediaServer: say.textForLocale('inputs.kind.dms', 'Media server', locale),
    eject: say.textForLocale('inputs.bar.eject', 'Eject', locale),
    ejecting: say.textForLocale('inputs.bar.ejecting', 'Ejecting\u2026', locale),
    ejected: say.textForLocale('inputs.bar.ejected', 'Safe to remove', locale),
    ejectFailed: say.textForLocale('inputs.bar.ejectFailed', 'Could not eject', locale),
    lgHome: say.textForLocale('home.lgHome', 'LG Home', locale),
    moreApps: say.textForLocale('home.folder.title', 'More apps', locale)
  };
}

/*
 * The Inputs tab's state for each HDMI input agrees with the HDMI view:
 * plugged in by the TV's input service, but with no picture coming in, it is
 * no signal, not connected. A source's +5V on the cable is not enough: a
 * MacBook asleep on a C2's HDMI 2 kept it up, with no link, while the HDMI
 * view said "Device seen, no signal", and so does every input with the TV
 * off. Connected takes the receiver's link (PHY lock). On copies: the
 * devices are the cached list itself, and a flag set on it would be saved to
 * home-lists.json and differ from every fresh read, reloading the view each
 * time the list was read again.
 */
function markNoSignal(c, done) {
  if (!c || !isArray(c.devices) || !hdmiSignalFn) return done();
  hdmiSignalFn(function (byInput) {
    c.devices = c.devices.map(function (d) {
      var sig = d && !d.unused && !d.kind && d.port ? byInput[d.port] : null;
      if (!sig || sig.locked) return d;
      var copy = {};
      Object.keys(d).forEach(function (k) { copy[k] = d[k]; });
      copy.noSignal = true;
      return copy;
    });
    done();
  });
}

function rows(cb) {
  var c = readConfig();
  launchPoints(function (apps) {
    devices(function (hdmi) {
      channelList(function (chans) {
        tunerTile(chans, function (tuner) {
          var devs = hdmi || tuner ? (tuner ? withPictures([tuner]) : []).concat(hdmi || []) : null;
          recommendedCards(c, function (recs) { cb(build(c, apps, devs, chans, recs, iptvModule ? iptvModule.rowItems() : null)); });
        });
      }, true);
    }, true);
  }, true);
}

// A channel for the Channels row, with its id in the guide as plays where the view is to play it itself.
function playsIn(ch) {
  var id = iptvModule && iptvModule.tunerHereItem ? iptvModule.tunerHereItem(ch.id) : null;
  if (!id) return ch;
  var out = /** @type {any} */ ({});
  Object.keys(ch).forEach(function (k) { out[k] = ch[k]; });
  out.plays = id;
  if (iptvModule.tunerLocked && iptvModule.tunerLocked(id)) out.locked = true;
  return out;
}

/*
 * The tiles Glasshouse Bar can show, in its order (barOrder), those left out
 * of it (barHidden) included. A tile that order does not have goes after the
 * one it follows by default: the apps, More apps, the inputs, Home Assistant.
 */
function barTiles(c, order, devs) {
  var tiles = [], folded = false, inputs = {};
  order.app.forEach(function (id) {
    if (c.hidden.app.indexOf(id) !== -1 || id.indexOf('page:') === 0 || (id === LG_HOME_TILE && c.enabled)) return;
    if (c.folder.indexOf(id) !== -1) folded = true;
    else tiles.push(id);
  });
  if (folded) tiles.push(MORE_APPS_TILE);
  devs.forEach(function (d) { if (!d.unused || !c.hideUnused) inputs[d.id] = true; });
  var hidden = devIdsNow(c.hidden.dev, devs);
  if (c.homeBarInputs) {
    order.dev.forEach(function (id) {
      if (inputs[id] === true && hidden.indexOf(id) === -1 && order.app.indexOf(id) === -1) tiles.push(id);
    });
  }
  if (haBarAvailable() && c.haBarInHomeBar) tiles.push(HA_BAR_APP);
  var out = devIdsNow(c.barOrder, devs).filter(function (id) { return tiles.indexOf(id) !== -1; });
  tiles.forEach(function (id, i) {
    if (out.indexOf(id) === -1) out.splice(i ? out.indexOf(tiles[i - 1]) + 1 : 0, 0, id);
  });
  return out;
}

function build(c, apps, devs, chans, recs, tv) {
  var appList = byUse(apps || []);
  var appIds = appList.map(function (a) { return a.id; }).concat([LG_HOME_TILE]);
  var devIds = (devs || []).map(function (d) { return d.id; });
  var guide = guideTile();
  if (guide) devIds.push(guide.id);
  var picked = [];
  (chans || []).forEach(function (ch) { if (c.channels.indexOf(ch.id) !== -1) picked.push(ch); });
  picked.sort(function (a, b) { return c.channels.indexOf(a.id) - c.channels.indexOf(b.id); });
  // With none picked, a shuffled row draws from every channel but radio.
  if (c.sort.ch === 'shuffle') {
    picked = watchedThenShuffled(picked.length ? picked : (chans || []).filter(function (ch) { return !ch.radio; }));
  }
  var order = {
    app: ordered(c.order.app, appIds),
    dev: guideByTv(c.order.dev, tunerFirst(c.order.dev, ordered(devIdsNow(c.order.dev, devs || []), devIds))),
    ch: picked.map(function (p) { return p.id; }),
    rec: [],
    iptv: rowIds(tv, false),
    radio: rowIds(tv, true),
    ha: [],
    sport: []
  };
  ROWS.forEach(function (r) { if (c.sort[r] === 'recent') order[r] = lastOpenedFirst(r, order[r]); });
  // Each app's cards together, in the Apps row's order; an app hidden there,
  // or not on the TV, shows none.
  var all = recs || [];
  var cards = all.filter(function (r) {
    return order.app.indexOf(r.app) !== -1 && c.hidden.app.indexOf(r.app) === -1;
  });
  cards.sort(function (a, b) {
    return order.app.indexOf(a.app) - order.app.indexOf(b.app) || all.indexOf(a) - all.indexOf(b);
  });
  order.rec = cards.map(function (r) { return r.id; });
  cardIconNames();
  return {
    apps: appList.map(function (a) {
      var custom = c.appNames && c.appNames[a.id];
      var app = { id: a.id, title: custom || a.title, icon: a.icon ? '/api/home/icon?id=' + encodeURIComponent(a.id) : null };
      if (a.icon && a.color) app.color = a.color;
      var card = cardIconFor(a.id, [custom, a.title], c.appIcons && c.appIcons[a.id]);
      if (card) app.card = cardIconUrl(card);
      var tile = 'tile-' + a.id;
      if (!c.appCards && cardIconCache.tiles.indexOf(tile) !== -1) {
        app.icon = cardIconUrl(tile);
        app.customIcon = true;
        delete app.color;
      }
      if (custom && custom !== a.title) {
        app.defaultTitle = a.title;
        app.renamed = true;
      }
      if (a.overlay) app.overlay = true;
      return app;
    }),
    devices: devs || [],
    guideTile: guide,
    channels: picked.map(withLogo).map(playsIn),
    recommended: cards,
    iptv: tv || [],
    iptvStatus: iptvModule ? iptvModule.rowStatus() : null, radio60: evenrate.on(),
    haBarAvailable: haBarAvailable(),
    haBarCount: haBarCount(),
    haBar: !!(haBarAvailable() && c.haBarInHomeBar === true),
    barHome: barHomeTarget(),
    order: order,
    bar: barTiles(c, order, devs || []),
    // recommended: false while the row is off, null when the TV gave no list.
    sources: { apps: !!apps, devices: !!devs, channels: chans ? chans.length : null,
      recommended: c.recommended ? (recs ? recs.length : null) : false,
      iptv: iptvModule ? iptvModule.onHome() : false }
  };
}

// A channel with the logo the TV or lib/iptv-logos has for it. A copy, as the list is kept.
function withLogo(ch) {
  var logo = iptvModule && iptvModule.tunerLogo ? iptvModule.tunerLogo(ch.id) : null;
  if (!logo) return ch;
  var out = { logo: logo };
  Object.keys(ch).forEach(function (k) { out[k] = ch[k]; });
  return out;
}

// The apps' cards while the row is switched on; null when the TV gave none.
function recommendedCards(c, cb) {
  if (!c.recommended) return cb([]);
  cached('rec', LIST_TTL_MS, function (done) { recommended.cards(done); }, cb, true);
}

/*
 * The TV's own tuner as a tile in the Inputs row, with the channel it was
 * last on, or null on a TV with no channels tuned. Opening it opens Live TV,
 * or, in the view, that channel where the TV's own channels play in Glasshouse.
 * opens names the app the bars open for it instead, where the owner has the
 * TV's own channels play in Glasshouse.
 */
function tunerTile(chans, cb) {
  if (!chans || !chans.length) return cb(null);
  tileChannelId(function (chId) {
    /** @type {any} */
    var hit = null;
    chans.forEach(function (ch) { if (ch.id === chId) hit = ch; });
    /** @type {any} */
    var tile = { id: TUNER_TILE, name: 'TV', input: 'tv', tuner: true, port: 0, via: null, address: null,
      channel: hit ? playsIn({ id: hit.id, number: hit.number, name: hit.name }) : null };
    if (iptvAppFn && iptvModule && iptvModule.tunerHere && iptvModule.tunerHere()) tile.opens = IPTV_APP;
    cb(tile);
  });
}

/*
 * The channel the TV's tile names, previews and opens, by the TV's own id.
 * With LG's Live TV chosen that is the one LG was last on. Where the channels
 * play in Glasshouse it is one that plays there: LG's if its Live TV was in
 * front since, else the last one watched in Glasshouse, else LG's. null where
 * there is none, and the tile opens the guide.
 */
function tileChannelId(cb) {
  var iptv = iptvModule;
  if (!iptv || !iptv.tunerHere || !iptv.tunerHere()) return lastChannelId(cb);
  var last = iptv.lastTv(), lgLater = !!liveTvAt && (foreground === LIVE_TV || liveTvAt > last.at);
  if (last.id && !iptv.tunerHereItem(last.id)) last.id = null;
  if (last.id && !lgLater) return cb(last.id);
  lastChannelId(function (id) { cb(id && iptv.tunerHereItem(id) ? id : last.id); });
}

// The same by the guide's id, for the Glasshouse IPTV app, which has no tile.
function tileChannelItem(cb) {
  if (!iptvModule || !iptvModule.tunerHere || !iptvModule.tunerHere()) return cb(null);
  soon(tileChannelId, function (id) { cb(id && iptvModule ? iptvModule.tunerHereItem(id) : null); });
}

// A channel started in Glasshouse's player. One of the TV's own is the one its tile opens from now on.
function watched(id, cb) {
  if (!iptvModule || !iptvModule.watchedTv(String(id || ''))) return cb({ ok: false });
  channelList(function (chans) {
    tunerTile(chans, function (tile) { cb({ ok: true, channel: tile ? tile.channel : null }); });
  }, true);
}

/*
 * The guide's tile in the Inputs row, for a TV whose own channels are in the
 * guide while Home has no IPTV row: that row ends in a guide tile of its own.
 * It is no input, so it is sent beside the devices rather than among them: the
 * bars and the launchers, which open what they list as inputs, leave it out.
 */
function guideTile() {
  var st = iptvModule && !iptvModule.onHome() ? iptvModule.rowStatus() : null;
  return st && st.tuner ? { id: GUIDE_TILE, name: 'TV Guide', kind: 'guide' } : null;
}

// Beside the TV's tile until it is moved, rather than last.
function guideByTv(saved, order) {
  var i = order.indexOf(GUIDE_TILE);
  if (i === -1 || saved.indexOf(GUIDE_TILE) !== -1) return order;
  var rest = order.slice(0, i).concat(order.slice(i + 1));
  rest.splice(rest.indexOf(TUNER_TILE) + 1, 0, GUIDE_TILE);
  return rest;
}

// The TV's tile goes first in a row arranged before it existed, rather than last.
function tunerFirst(saved, order) {
  var i = order.indexOf(TUNER_TILE);
  if (i <= 0 || saved.indexOf(TUNER_TILE) !== -1) return order;
  return [TUNER_TILE].concat(order.slice(0, i), order.slice(i + 1));
}

// The ids of IPTV's channels on Home's IPTV row, or of the stations on its Radio row.
function rowIds(items, radio) {
  return (items || []).filter(function (it) { return !!it.radio === radio; }).map(function (it) { return it.id; });
}

/*
 * The two rows are one list in lib/iptv. A row sent takes the places its
 * channels have there, in the order sent, and the other row's stay as they
 * are; one left out is taken off Home.
 */
function joinedOrder(items, sent) {
  var given = { iptv: isArray(sent.iptv) ? stringList(sent.iptv, 100) : null, radio: isArray(sent.radio) ? stringList(sent.radio, 100) : null };
  var out = [];
  items.forEach(function (it) {
    var next = given[it.radio ? 'radio' : 'iptv'];
    var id = next ? next.shift() : it.id;
    if (id) out.push(id);
  });
  return out.concat(given.iptv || [], given.radio || []);
}

/*
 * A row's ids, the one opened last first. Those never opened since the row
 * was set to Last opened follow in the row's own order, and the LG Home tile
 * stays last. An input opened from the TV rather than from its tile counts
 * for every device on it.
 */
function lastOpenedFirst(row, ids) {
  // A station is noted as opened as any of IPTV's channels is.
  var times = recent.of(row === 'radio' ? 'iptv' : row);
  var timeOf = function (id) {
    var t = times[id] || 0;
    if (row !== 'dev') return t;
    // An input opened from the TV is stamped as its port, and counts for every
    // device on it; a port's own tile counts its device's, from before it went.
    var port = id.split(':')[0];
    Object.keys(times).forEach(function (k) {
      if (k === port || (id === port && k.indexOf(port + ':') === 0)) t = Math.max(t, times[k] || 0);
    });
    return t;
  };
  var sorted = ids.filter(function (id) { return id !== LG_HOME_TILE; })
    .map(function (id, i) { return { id: id, i: i, t: timeOf(id) }; })
    .sort(function (x, y) { return y.t - x.t || x.i - y.i; })
    .map(function (x) { return x.id; });
  if (ids.indexOf(LG_HOME_TILE) !== -1) sorted.push(LG_HOME_TILE);
  return sorted;
}

/*
 * The Channels row set to Last watched, then random: the channels watched
 * last first, the most recent first, then the rest in an order that changes
 * once a day, so the row stays put between reads. As many as a row holds.
 */
function watchedThenShuffled(chans) {
  var times = recent.of('ch');
  var d = new Date(nowMs());
  var day = '|' + d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
  return chans.map(function (ch) { return { ch: ch, t: times[ch.id] || 0, k: fnv(ch.id + day) }; })
    .sort(function (x, y) { return y.t - x.t || x.k - y.k; })
    .slice(0, MAX_CHANNELS)
    .map(function (x) { return x.ch; });
}

// FNV-1a, 32 bits: the multiply by its prime as shifts, which stay exact.
function fnv(s) {
  var h = 0x811c9dc5;
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
  }
  return h;
}

// A row whose tiles opened are recorded: Last opened, and the Channels row's Last watched, then random.
// IPTV's record holds the Radio row's stations too, so either row keeps it.
function byLastOpened(c, row) {
  return c.sort[row] === 'recent' || c.sort[row] === 'shuffle' || (row === 'iptv' && c.sort.radio === 'recent');
}

// Recorded only for such a row, and only while Glasshouse Home is on.
function noteOpened(row, id) {
  var c = readConfig();
  if (c.enabled && byLastOpened(c, row)) recent.stamp(row, id);
}

/*
 * What sam puts in front, opened from the view or not: an app, an HDMI input,
 * or, on leaving Live TV, the channel it was on.
 */
function noteForeground(was, id) {
  if (was === LIVE_TV && id !== LIVE_TV) noteLiveChannel(function () {});
  if (!id || id === HOME_APP || id === LG_HOME) return;
  if (id === LIVE_TV && was !== LIVE_TV) noteOpened('dev', TUNER_TILE);
  var m = /^com\.webos\.app\.hdmi(\d)$/.exec(id);
  if (m) {
    var fromTile = tileInput && tileInput.app === id && nowMs() - tileInput.at < TILE_OPEN_MS;
    tileInput = null;
    if (!fromTile) noteOpened('dev', 'hdmi' + m[1]);
    return;
  }
  if (!isInputApp(id)) noteOpened('app', id);
}

/*
 * The channel Live TV was last on. It changes only in Live TV, so it is read
 * afresh while Live TV is in front or as it leaves, and otherwise answered
 * from the last read. One read at a time, shared by every caller.
 */
var lastChannel = null;
var lastChannelGen = 0;
var lastChannelReads = null;
function lastChannelId(cb) {
  if (lastChannel && (foreground !== LIVE_TV || lastChannel.followed)) return cb(lastChannel.id);
  var gen = lastChannelGen;
  if (lastChannelReads && lastChannelReads.gen === gen) return lastChannelReads.waiting.push(cb);
  var mine = { gen: gen, waiting: [cb] };
  lastChannelReads = mine;
  luna('com.webos.service.utp.boot/getLastChannelId', {}, function (r) {
    var id = r && typeof r.channelId === 'string' ? r.channelId : null;
    // A refused read is not "no channel", and one started before Live TV left must not stand for after.
    if (r && r.returnValue !== false && gen === lastChannelGen) lastChannel = { id: id };
    if (lastChannelReads === mine) lastChannelReads = null;
    mine.waiting.forEach(function (fn) { fn(id); });
  });
}

/*
 * The guide's id of the channel LG's Live TV is on, or was on just before
 * the guide or Glasshouse Home opened over it, for the guide to open on; null
 * after anything else, a channel played in Glasshouse included. The view
 * waits for this, so not for long.
 */
var ON_TV_WAIT_MS = 300;
var liveTvAt = 0;
function channelOnTv(cb) {
  if (!iptvModule || !iptvModule.tunerItem || !liveTvAt || (foreground !== LIVE_TV && iptvModule.playedAt() >= liveTvAt)) return cb(null);
  soon(lastChannelId, function (id) { cb(id && iptvModule ? iptvModule.tunerItem(id) : null); });
}

// What read answers, or null where it takes longer than the view can wait.
function soon(read, cb) {
  var timer = setTimeout(function () { answer(null); }, ON_TV_WAIT_MS);
  function answer(id) {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    cb(id);
  }
  read(answer);
}

/*
 * The channel Live TV is on, recorded as opened. A channel changed within
 * Live TV changes nothing in front, so it is read as Live TV leaves, and
 * when the view asks for its rows while Live TV is still in front: on a G3
 * (webOS 9.2) the view asks about 0.2 s before sam names it.
 */
function noteLiveChannel(cb) {
  if (channelReading) return channelReading.push(cb);
  var c = readConfig();
  if (!c.enabled || !byLastOpened(c, 'ch')) return cb();
  channelReading = [cb];
  lastChannelId(function (id) {
    if (id) noteOpened('ch', id);
    var waiting = channelReading;
    channelReading = null;
    waiting.forEach(function (fn) { fn(); });
  });
}

/*
 * While Live TV is in front, the API adapter's tv/getCurrentChannel with
 * subscribe names each channel it tunes. On a NANO81 (webOS 6.5.3) utp names
 * cable channel 1 while an IP channel plays, and the adapter answers "There
 * is no active broadcast" from about 0.5 s after Live TV leaves. Subscribed
 * as Live TV opens, before it plays, the adapter there answered once with
 * "com.webos.service.utp/bind returns invalid result" and then sent nothing
 * more, so a refusal is followed by a subscription made again. An OLED65B8SLC
 * (webOS 4.4.3) has no utp.boot, and the adapter stops answering there as soon
 * as anything covers Live TV: following it is the only way to know.
 */
// Whether someone besides Home follows Live TV's channel (Home Assistant), and who hears it changed or was left.
var channelWantedFn = function () { return false; };
/** @type {function(): void} */
var channelChangedFn = function () {};
// The id of the channel LG's Live TV shows now, or null with something else in front.
function liveChannel() {
  return foreground === LIVE_TV && lastChannel && lastChannel.followed ? lastChannel.id : null;
}
var CHANNEL_RETRIES = 10;
var CHANNEL_RETRY_MS = 1000;
var channelRetryMs = CHANNEL_RETRY_MS;
var Subscription = null;
var channelSub = null;
var channelRetry = null;
var channelRetries = 0;
function followLiveChannel(on) {
  if (!on) {
    clearTimeout(channelRetry);
    channelRetry = null;
    channelRetries = 0;
  }
  if (channelSub && !on) {
    channelSub.stop();
    channelSub = null;
  }
  if (!on || channelSub || !Subscription) return;
  var sub = channelSub = new Subscription('com.webos.service.apiadapter/tv/getCurrentChannel', { subscribe: true }, null, {});
  sub.handlers.message = function (r) {
    if (sub !== channelSub || foreground !== LIVE_TV) return;
    if (!r || r.returnValue === false) return refollowLiveChannel();
    if (typeof r.channelId !== 'string') return;
    channelRetries = 0;
    var moved = !lastChannel || !lastChannel.followed || lastChannel.id !== r.channelId;
    lastChannel = { id: r.channelId, followed: true };
    lastChannelGen++;
    if (moved) channelChangedFn();
    noteOpened('ch', r.channelId);
  };
  sub.start();
}

function refollowLiveChannel() {
  if (channelRetry || channelRetries >= CHANNEL_RETRIES) return;
  channelRetries++;
  channelSub.stop();
  channelSub = null;
  channelRetry = setTimeout(function () {
    channelRetry = null;
    if (foreground === LIVE_TV) followLiveChannel(true);
  }, channelRetryMs);
}

function iconPath(id, cb) {
  launchPoints(function (apps) {
    /** @type {any} */
    var hit = null;
    (apps || []).forEach(function (a) { if (a.id === id) hit = a.icon; });
    // The path is the app's own word for its icon: only an image is served.
    cb(hit && /\.png$/i.test(hit) ? hit : null);
  });
}

// The same picture as on the app's tile: its own from the card icons folder, else the app's.
function earlyIcon(id, cb) {
  var own = readConfig().appCards ? null : cardIconPath('tile-' + id);
  if (own) return cb(own);
  iconPath(id, cb);
}

/*
 * What is on now on each picked channel, where the tuner's guide has it. On a
 * G3 (webOS 9.2) the API adapter's tv/getChannelCurrentProgramInfo answers for
 * any channel once something has been tuned since the TV started, and has no
 * programme before that; a channel without one shows its number and name. The
 * guide has no "next" on that call, so none is shown.
 */
/*
 * A read is one luna call per picked channel in turn, 0.5 s for nine on a G3
 * (webOS 9.2.2), and the view asks every minute. A read under a minute old is
 * answered as it is. An older one is answered at once, and read again behind
 * it, only while it has a programme on for every channel; otherwise the reply
 * waits for the read. LG can answer with no programme for a channel for
 * minutes (BBC One for about ten on a G3, webOS 9.2.2), and an answer from
 * memory would leave it showing nothing a minute after LG has one.
 */
var guideReads = null;
function guide(cb) {
  var ids = readConfig().channels.slice(0, MAX_CHANNELS);
  var key = JSON.stringify(ids);
  var same = guideCache.at && guideCache.key === key;
  if (same && nowMs() - guideCache.at < GUIDE_TTL_MS) return cb(guideCache.data);
  if (same && guideComplete(guideCache.data, ids)) {
    cb(guideCache.data);
    behindReply('guide', function () {
      var cur = readConfig().channels.slice(0, MAX_CHANNELS);
      var curKey = JSON.stringify(cur);
      if (guideCache.at && guideCache.key === curKey && nowMs() - guideCache.at < GUIDE_TTL_MS) return;
      readGuide(cur, null);
    });
    return;
  }
  readGuide(ids, cb);
}

function guideComplete(data, ids) {
  var now = nowMs();
  return ids.every(function (id) {
    return data[id] && data[id].length && data[id].every(function (p) { return p.end > now; });
  });
}

function readGuide(ids, cb) {
  var key = JSON.stringify(ids);
  if (guideReads && guideReads.key === key) { if (cb) guideReads.waiting.push(cb); return; }
  var mine = { key: key, waiting: cb ? [cb] : [] };
  guideReads = mine;
  var out = {};
  var i = 0;
  (function next() {
    if (i >= ids.length) {
      // Do not overwrite the cache if the picked channels changed during this read.
      if (guideReads === mine) {
        if (JSON.stringify(readConfig().channels.slice(0, MAX_CHANNELS)) === key) {
          guideCache = { at: nowMs(), data: out, key: key };
        }
        guideReads = null;
      }
      return mine.waiting.forEach(function (fn) { fn(out); });
    }
    var id = ids[i++];
    luna('com.webos.service.apiadapter/tv/getChannelCurrentProgramInfo', { channelId: id }, function (r) {
      var show = programme(r);
      if (show) out[id] = [show];
      next();
    });
  })();
}

// "2026,10,17,13,40,00": startTime and endTime are UTC; the local* pair is the TV's zone.
function guideTime(v) {
  var parts = typeof v === 'string' ? v.split(',') : [];
  if (parts.length < 5) return null;
  var t = Date.UTC(+parts[0], +parts[1] - 1, +parts[2], +parts[3], +parts[4], +(parts[5] || 0));
  return isNaN(t) ? null : t;
}

// The programme in a guide answer, if it is on now.
function programme(r) {
  if (!r || r.returnValue === false) return null;
  var title = String(r.programName || '').trim();
  var start = guideTime(r.startTime), end = guideTime(r.endTime), now = nowMs();
  if (!title || start === null || end === null || start > now || end <= now) return null;
  return { title: title, start: start, end: end };
}

/*
 * The uniqueId of the CEC device the TV last selected on an HDMI port, or
 * null. Read fresh, not from the device list's cache: it changes as soon as a
 * tile or LG's input picker selects another device behind a receiver.
 */
function selectedOnPort(port, cb) {
  luna('com.webos.service.eim/getAllInputStatus', {}, function (r) {
    var picked = null;
    (r && isArray(r.devices) ? r.devices : []).forEach(function (d) {
      if (d && d.id === 'HDMI_' + port && typeof d.lastUniqueId === 'number' && d.lastUniqueId > 0) picked = d.lastUniqueId;
    });
    cb(picked);
  });
}

/*
 * The weather badge's last pushed value (text.lg_tv_weather's command
 * topic, dispatched by tvweb.js). The payload is the JSON an automation
 * sends: {"condition":"partlycloudy","temp":14.2,"city":"Conflans"}. city
 * is optional, shown under the temperature when present. A malformed or
 * non-numeric push is dropped rather than shown, so a bad automation
 * leaves the badge hidden instead of wrong.
 */
function weatherFile() { return path.join(stateDir, 'home-weather.json'); }

function weatherText(v) {
  if (typeof v !== 'string') return null;
  var t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, WEATHER_TEXT_MAX) : null;
}

// The unit named in a push, as Home Assistant's temperature_unit gives it, or null.
function weatherUnitOf(v) {
  var m = /^\s*\u00b0?\s*([CF])\s*$/i.exec(typeof v === 'string' ? v : '');
  return m ? m[1].toUpperCase() : null;
}

// An empty push, or {}, takes the badge away at once.
function setWeather(raw) {
  var text = String(raw == null ? '' : raw).trim();
  if (!text || text === '{}') {
    weatherPush = null;
    try { fs.unlinkSync(weatherFile()); } catch (e) {}
    return;
  }
  var parsed = null;
  try { parsed = JSON.parse(text); } catch (e) { /* ignored: not JSON, badge stays as it was */ }
  if (!parsed || typeof parsed.temp !== 'number' || !isFinite(parsed.temp)) return;
  weatherPush = { condition: weatherText(parsed.condition), temp: parsed.temp, unit: weatherUnitOf(parsed.unit), city: weatherText(parsed.city), at: nowMs() };
  try {
    writeJsonAtomic(weatherFile(), weatherPush, 384);
  } catch (e) {
    console.error('home: could not keep the weather: ' + e.message);
  }
}

/*
 * Lines from Home Assistant under the clock: text.lg_tv_home_info's command
 * topic, dispatched by tvweb.js. The payload is a JSON list an automation
 * sends, each line an icon, a label and a value:
 *   [{"icon":"trash","label":"Bin 1","value":"in 4 days"}]
 * Shown until the next push; an empty push, or [], takes them away. A push
 * that is not such a list is dropped and leaves the lines as they were.
 */
var HOME_INFO_MAX = 4;
var HOME_INFO_LABEL_MAX = 32;
var HOME_INFO_VALUE_MAX = 40;
var homeInfo = [];

function homeInfoFile() { return path.join(stateDir, 'home-info.json'); }

function homeInfoText(v, max) {
  if (typeof v === 'number' && isFinite(v)) v = String(v);
  if (typeof v !== 'string') return '';
  return v.replace(/\s+/g, ' ').trim().slice(0, max);
}

// "mdi:trash-can" and "trash-can" alike: the view draws the names it knows.
function homeInfoIcon(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/^mdi:/, '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
}

// A pushed list of lines, at most max of them, or null where it is not one.
function homeInfoLines(list, max, labelMax) {
  if (!isArray(list)) return null;
  var lines = [];
  list.forEach(function (item) {
    if (lines.length >= max || !item || typeof item !== 'object') return;
    var line = { icon: homeInfoIcon(item.icon), label: homeInfoText(item.label, labelMax),
                 value: homeInfoText(item.value, HOME_INFO_VALUE_MAX) };
    if (line.label || line.value) lines.push(line);
  });
  return lines;
}

function setHomeInfo(raw) {
  var text = String(raw == null ? '' : raw).trim();
  var parsed = null;
  if (text) {
    try { parsed = JSON.parse(text); } catch (e) { return; }
    if (parsed && !isArray(parsed) && isArray(parsed.items)) parsed = parsed.items;
    if (!isArray(parsed)) return;
  }
  var lines = [];
  (parsed || []).forEach(function (item) {
    if (lines.length >= HOME_INFO_MAX || !item || typeof item !== 'object') return;
    var line = { icon: homeInfoIcon(item.icon), label: homeInfoText(item.label, HOME_INFO_LABEL_MAX),
                 value: homeInfoText(item.value, HOME_INFO_VALUE_MAX) };
    if (line.label || line.value) lines.push(line);
  });
  homeInfo = lines;
  try {
    if (lines.length) writeJsonAtomic(homeInfoFile(), lines, 384);
    else fs.unlinkSync(homeInfoFile());
  } catch (e) {
    if (lines.length) console.error('home: could not keep the info lines: ' + e.message);
  }
}

function loadHomeInfo() {
  var lines = null;
  try { lines = JSON.parse(fs.readFileSync(homeInfoFile(), 'utf8')); } catch (e) {}
  homeInfo = isArray(lines) ? lines.slice(0, HOME_INFO_MAX) : [];
}

/*
 * Lines from entities chosen on the dashboard: an entity, optionally one of
 * its attributes in place of its state, a label in place of its name and a
 * few words before the value ("collected", "arrives"). Read through Home
 * Assistant's API (lib/haentity) while the view is in front, at most every
 * ENTITY_INFO_MS, or ENTITY_INFO_LIVE_MS where Home Assistant pushes changes,
 * and kept as last read when a read fails. The view formats
 * the value: a date as today, tomorrow or a weekday, a number with its unit.
 */
var ENTITY_INFO_MS = 30000;
// Answered from lib/haentity's cache, with no request to Home Assistant. Under
// the view's 5 s heartbeat, so each one reads again.
var ENTITY_INFO_LIVE_MS = 4000;
var INFO_ENTITY_RE = /^[a-z0-9_]+\.[a-z0-9_]+$/;
/** @type {typeof import('./haentity')} */
var haEntityModule = null;
/** @type {typeof import('./habar') | null} */
var haBarModule = null;
var haBarAppFn = null;
var wakeFocusAppFn = null;
// Whether a question or camera card (lib/ask, lib/hacamera) is up.
var cardShowingFn = function () { return false; };
var wakeFocusMs = WAKE_FOCUS_MS;
var wakeFocusHoldMs = WAKE_FOCUS_HOLD_MS;
var wakeFocusRelaunchMs = WAKE_FOCUS_RELAUNCH_MS;
function haBarAvailable() { return !!(haBarModule && haBarModule.available()); }
function haBarCount() { return haBarModule ? haBarModule.listConfig().entities.length : 0; }
function haBarInHomeBar() { return readConfig().haBarInHomeBar === true; }
var entityInfo = null;     // [{ icon, label, before, v, unit }] as last read
var entityInfoAt = 0;
var entityInfoReading = false;
// Whether the MQTT bridge is set up, so lines can be sent from Home Assistant.
var mqttOnFn = function () { return false; };

function infoLinesOf(raw) {
  var out = [];
  (isArray(raw) ? raw : []).forEach(function (l) {
    if (out.length >= HOME_INFO_MAX || !l || typeof l !== 'object') return;
    var entity = String(l.entity || '').trim().toLowerCase();
    if (!INFO_ENTITY_RE.test(entity)) return;
    var attribute = homeInfoText(l.attribute, 64).replace(/[^A-Za-z0-9_]/g, '');
    out.push({ entity: entity, attribute: attribute, label: homeInfoText(l.label, HOME_INFO_LABEL_MAX),
               before: homeInfoText(l.before, 24) });
  });
  return out;
}

// An icon for an entity without its own, from what it measures.
var INFO_CLASS_ICONS = { battery: 'battery', temperature: 'thermometer', timestamp: 'calendar', date: 'calendar',
  monetary: 'cash', energy: 'flash', power: 'flash', distance: 'car' };

function entityLine(cfgLine, read) {
  var attrs = read ? read.attributes || {} : {};
  var raw = !read ? null : cfgLine.attribute ? attrs[cfgLine.attribute] : read.state;
  if (raw !== null && raw !== undefined && typeof raw === 'object') raw = null;
  return {
    icon: homeInfoIcon(attrs.icon) || INFO_CLASS_ICONS[attrs.device_class] || '',
    label: cfgLine.label || homeInfoText(attrs.friendly_name, HOME_INFO_LABEL_MAX) || cfgLine.entity,
    before: cfgLine.before,
    v: raw === null || raw === undefined ? '' : homeInfoText(raw, HOME_INFO_VALUE_MAX),
    unit: cfgLine.attribute ? '' : homeInfoText(attrs.unit_of_measurement, 12)
  };
}

function entityInfoMs() {
  var st = haEntityModule && typeof haEntityModule.status === 'function' ? haEntityModule.status() : null;
  return st && st.updateMode === 'websocket' && st.wsConnected === true ? ENTITY_INFO_LIVE_MS : ENTITY_INFO_MS;
}

function refreshEntityInfo() {
  var c = readConfig();
  if (c.info !== 'entities' || !c.infoLines.length || !haEntityModule || !haEntityModule.configured()) return;
  if (entityInfoReading || nowMs() - entityInfoAt < entityInfoMs()) return;
  entityInfoReading = true;
  var wanted = c.infoLines;
  var ids = [];
  wanted.forEach(function (l) { if (ids.indexOf(l.entity) === -1) ids.push(l.entity); });
  haEntityModule.readMany(ids, function (r) {
    entityInfoReading = false;
    entityInfoAt = nowMs();
    if (JSON.stringify(readConfig().infoLines) !== JSON.stringify(wanted)) return;
    var before = entityInfo || [];
    entityInfo = wanted.map(function (l, i) {
      var read = r && r.entities ? r.entities[l.entity] : null;
      // A read that failed keeps the line as it was rather than blanking it.
      return read || !before[i] ? entityLine(l, read) : before[i];
    });
  });
}

// The lines the view shows, from the chosen source.
function currentInfo() {
  var c = readConfig();
  // Lines sent while MQTT was set up are not left on screen once it is not.
  if (c.info === 'ha') return mqttOnFn() ? homeInfo : [];
  if (c.info === 'entities') return haEntityModule && haEntityModule.configured() ? entityInfo || [] : [];
  return [];
}

/*
 * A board beside them: a title and a longer list the view shows a few lines
 * at a time. text.lg_tv_home_board's command topic:
 *   {"title":"Football today","minutes":10,"lines":[{"label":"Arsenal 2-1 Chelsea","value":"67'"}]}
 * Live results go stale, so it is not kept across a restart, and with
 * minutes it is taken away that long after the last push, as when Home
 * Assistant stops sending. An empty push takes it away at once.
 */
var HOME_BOARD_MAX = 20;
var HOME_BOARD_LABEL_MAX = 48;
var HOME_BOARD_TITLE_MAX = 40;
var homeBoard = null;

function setHomeBoard(raw) {
  var text = String(raw == null ? '' : raw).trim();
  if (!text) { homeBoard = null; return; }
  var parsed = null;
  try { parsed = JSON.parse(text); } catch (e) { return; }
  var lines = homeInfoLines(parsed && !isArray(parsed) ? parsed.lines : parsed, HOME_BOARD_MAX, HOME_BOARD_LABEL_MAX);
  if (!lines) return;
  var title = parsed && !isArray(parsed) ? homeInfoText(parsed.title, HOME_BOARD_TITLE_MAX) : '';
  var minutes = parsed && !isArray(parsed) && typeof parsed.minutes === 'number' && parsed.minutes > 0 ? parsed.minutes : 0;
  homeBoard = title || lines.length ? { title: title, lines: lines, until: minutes ? nowMs() + minutes * 60000 : 0 } : null;
}

function currentBoard() {
  var c = readConfig();
  // As the lines: a board sent while MQTT was set up goes once it is not.
  if (c.board === 'ha') {
    if (!homeBoard || !mqttOnFn()) return null;
    if (homeBoard.until && nowMs() > homeBoard.until) { homeBoard = null; return null; }
    return { title: homeBoard.title, lines: homeBoard.lines };
  }
  return null;
}

function info(cb) {
  refreshEntityInfo();
  refreshNews();
  cb({ ok: true, lines: currentInfo(), board: currentBoard(), news: currentNews() });
}

// The feeds due a read, fetched in the background while the strip is shown.
function refreshNews() {
  var c = readConfig();
  if (!c.news || !c.newsFeeds.length || !newsModule || !powerActive) return;
  newsModule.refresh(c.newsFeeds);
}

// The strip's headlines as last read, or null with the strip off.
function currentNews() {
  var c = readConfig();
  if (!c.news || !c.newsFeeds.length || !newsModule) return null;
  return newsModule.cached(c.newsFeeds).items;
}

function loadWeather() {
  var w = null;
  try { w = JSON.parse(fs.readFileSync(weatherFile(), 'utf8')); } catch (e) {}
  weatherPush = w && typeof w.temp === 'number' && typeof w.at === 'number' ? w : null;
}

// A place as the dashboard chose it from Open-Meteo's search, or null.
function weatherPlaceOf(v) {
  if (!v || typeof v !== 'object' || typeof v.name !== 'string' || !v.name.trim()) return null;
  var lat = Number(v.lat), lon = Number(v.lon);
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {
    name: v.name.trim().slice(0, 80),
    admin: typeof v.admin === 'string' ? v.admin.slice(0, 80) : '',
    country: typeof v.country === 'string' ? v.country.slice(0, 80) : '',
    countryCode: /^[A-Za-z]{2}$/.test(v.countryCode || '') ? v.countryCode.toUpperCase() : '',
    lat: Math.round(lat * 10000) / 10000,
    lon: Math.round(lon * 10000) / 10000
  };
}

// The weather's place for following the sun elsewhere, or null. live while the
// weather is shown for it.
function sunPlace() {
  var c = readConfig(), p = c.weatherPlace;
  return p && { latitude: p.lat, longitude: p.lon, name: p.name, live: c.weather === 'internet' };
}

function placeKey(place) { return place ? place.lat + ',' + place.lon : ''; }

/*
 * Open-Meteo's weather for the chosen place: asked for again once it is 30
 * minutes old, only while the screen is on, and kept in
 * home-weather-internet.json so a restart shows it at once.
 */
var INTERNET_WEATHER_MS = 30 * 60000;
// After a failure, the next try waits this long rather than a minute.
var INTERNET_RETRY_MS = 5 * 60000;
var internetWeather = null;
var internetFetching = false;
var internetFailedAt = 0;
var internetTimer = null;
var weatherWakeMs = 2000;

function internetWeatherFile() { return path.join(stateDir, 'home-weather-internet.json'); }

function internetWeatherTick() {
  var c = readConfig();
  if (c.weather !== 'internet' || !c.weatherPlace || !weatherModule || internetFetching || !powerActive) return;
  var key = placeKey(c.weatherPlace);
  var fresh = internetWeather && internetWeather.place === key && nowMs() - internetWeather.at < INTERNET_WEATHER_MS;
  if (fresh || nowMs() - internetFailedAt < INTERNET_RETRY_MS) return;
  internetFetching = true;
  var place = c.weatherPlace;
  weatherModule.current(place, function (err, w) {
    internetFetching = false;
    if (err) {
      internetFailedAt = nowMs();
      return console.error('home: could not read the weather from Open-Meteo: ' + err.message);
    }
    internetFailedAt = 0;
    internetWeather = { condition: w.condition, temp: w.temp, unit: w.unit, high: w.high, low: w.low, rain: w.rain, city: place.name, place: key, at: nowMs() };
    try { writeJsonAtomic(internetWeatherFile(), internetWeather, 384); } catch (e) {}
  });
}

function loadInternetWeather() {
  var w = null;
  try { w = JSON.parse(fs.readFileSync(internetWeatherFile(), 'utf8')); } catch (e) {}
  internetWeather = w && typeof w.temp === 'number' && typeof w.at === 'number' && typeof w.place === 'string' ? w : null;
  internetFailedAt = 0;
  if (internetTimer) clearInterval(internetTimer);
  internetTimer = setInterval(internetWeatherTick, 60000);
  if (internetTimer.unref) internetTimer.unref();
}

// Places for the dashboard to choose from, by name.
function weatherPlaces(query, lang, cb) {
  if (!weatherModule) return cb({ ok: false, error: 'weather is not available' });
  weatherModule.search(query, lang, function (err, places) {
    if (err) return cb({ ok: false, error: msg('srv.home.weatherSearchFailed', 'Open-Meteo could not be reached') });
    cb({ ok: true, places: places });
  });
}

function numberOrNull(n) { return typeof n === 'number' && isFinite(n) ? n : null; }

// The temperatures in the unit chosen. Those whose own unit is not known stay as they came.
function inChosenUnit(w) {
  var want = readConfig().weatherUnit;
  if (want === 'auto' || !w.unit || w.unit === want) return w;
  ['temp', 'high', 'low'].forEach(function (k) {
    if (w[k] === null) return;
    var n = want === 'F' ? w[k] * 9 / 5 + 32 : (w[k] - 32) * 5 / 9;
    w[k] = Math.round(n * 10) / 10;
  });
  w.unit = want;
  return w;
}

/*
 * The weather to show, from the chosen source: null where it is off, where
 * nothing has come, or where what came is over 3 hours old. Home Assistant
 * gives nothing of the day, and its unit only where the push names one.
 */
function currentWeather() {
  var c = readConfig();
  if (c.weather === 'ha') {
    if (!weatherPush || nowMs() - weatherPush.at > WEATHER_STALE_MS) return null;
    return inChosenUnit({ condition: weatherPush.condition, temp: weatherPush.temp, city: weatherPush.city, source: 'ha',
                          unit: weatherPush.unit || null, high: null, low: null, rain: null });
  }
  if (c.weather === 'internet') {
    var w = internetWeather;
    if (!w || w.place !== placeKey(c.weatherPlace) || nowMs() - w.at > WEATHER_STALE_MS) return null;
    // One kept by an earlier version has only the unit.
    return inChosenUnit({ condition: w.condition, temp: w.temp, city: w.city, source: 'internet',
                          unit: w.unit || null, high: numberOrNull(w.high), low: numberOrNull(w.low), rain: numberOrNull(w.rain) });
  }
  return null;
}

function weather(cb) {
  var w = currentWeather();
  if (!w) return cb({ ok: false });
  cb({ ok: true, condition: w.condition, temp: w.temp, city: w.city, source: w.source,
       unit: w.unit, high: w.high, low: w.low, rain: w.rain });
}

/*
 * What was in front before the view: the top strip's "what is on". An input
 * names the device the TV last selected on it, or every device on it when
 * the TV has not said; Live TV, the channel it was last on.
 */
function now(cb) {
  if (!lastSource) return cb({ kind: null });
  var id = lastSource.appId, since = lastSource.at;
  var m = /^com\.webos\.app\.hdmi(\d)$/.exec(id);
  if (m) {
    var port = +m[1];
    return devices(function (devs) {
      selectedOnPort(port, function (picked) {
        var on = (devs || []).filter(function (d) { return d.port === port; });
        var chosen = on.filter(function (d) {
          return d.uniqueId === picked || (d.cecIds && d.cecIds.indexOf(picked) !== -1);
        });
        if (chosen.length) on = chosen;
        cb({
          kind: 'input', appId: id, since: since, port: port,
          // Under a Home screen or launcher, so not on screen: choosing it
          // in the input bar must still switch to it.
          behindHome: foreground === HOME_APP || foreground === LG_HOME,
          title: on.length ? on.map(function (d) { return d.name; }).join(' / ') : null,
          via: on.length === 1 ? on[0].via : null,
          devices: on.map(function (d) { return d.id; })
        });
      });
    }, true);
  }
  if (id === LIVE_TV) {
    var behind = foreground === HOME_APP || foreground === LG_HOME;
    return lastChannelId(function (chId) {
      channelList(function (chans) {
        /** @type {any} */
        var hit = null;
        (chans || []).forEach(function (c) { if (c.id === chId) hit = c; });
        if (!hit) return cb({ kind: 'channel', appId: id, since: since, behindHome: behind, channel: null });
        luna('com.webos.service.apiadapter/tv/getChannelCurrentProgramInfo', { channelId: hit.id }, function (p) {
          cb({ kind: 'channel', appId: id, since: since, behindHome: behind, channel: hit, programme: programme(p) });
        });
      }, true);
    });
  }
  launchPoints(function (apps) {
    var title = null, namesMap = readConfig().appNames || {};
    (apps || []).forEach(function (a) { if (a.id === id) title = namesMap[id] || a.title; });
    cb({ kind: 'app', appId: id, since: since, behindHome: foreground === HOME_APP || foreground === LG_HOME, title: title });
  }, true);
}

// ---------------------------------------------------------------- opening things

function launch(id, params, cb) {
  launchAnswered(id, params, function (result) { cb(result); });
}

// Calls back once an app may open: an app with a VPN waits for it (lib/appvpn).
var beforeLaunchFn = function (id, cb) { cb(); };

// launch, with the TV's own answer after the result, for a caller that acts on its errorCode.
function launchAnswered(id, params, cb) {
  var payload = { id: id };
  if (params) payload.params = params;
  beforeLaunchFn(id, function () { launchNow(id, payload, cb); });
}

function launchNow(id, payload, cb) {
  luna('com.webos.applicationManager/launch', payload, function (r) {
    if (r && r.returnValue) return cb({ ok: true }, r);
    // The TV's own reason, as an app waiting for an update in LG's store may be
    // refused, and Glasshouse Home has the place where LG's Home would ask (#1927).
    var why = r ? [r.errorCode, r.errorText].filter(function (v) { return v !== undefined && v !== null && v !== ''; }).join(' ') : '';
    console.error('home: ' + id + (r ? ' not opened: ' + (why || 'refused') : ': no answer to its launch'));
    cb({ ok: false, error: msg('srv.home.launchRefused', 'the TV would not open it') + (r && r.errorText ? ' (' + r.errorText + ')' : '') }, r);
  });
}

// launch's answers on a B4 (webOS 10.3.2): -102 "app is locked" while an install
// over the app runs, -203 "<id> is already launching" to a second press.
var APP_LOCKED = -102;
var APP_LAUNCHING = -203;

/*
 * A saved page, in the browser chosen on the Apps tab, at its address. Chromium
 * reads target as LG's browser does (lib/browsers). Where the chosen one does
 * not open, as once Chromium is uninstalled, the tile's own app does, as LG's
 * Home would open it. One locked while an update installs over it is not gone:
 * the page is left unopened, with the reason, rather than opened in the other.
 *
 * One still starting is not refused either: launch can take longer to answer
 * than a call waits (2 s), and the TV opens the browser all the same. Opening
 * the other then left the two to take the screen from each other (a B4, webOS
 * 10.3.2, with Chromium). A browser that is not installed is answered with an
 * error, not silence.
 */
function openPage(hit, cb) {
  var params = { target: hit.page };
  var chosen = pageBrowserFn();
  launchAnswered(chosen, params, function (r, answer) {
    if (r.ok) return cb(r);
    if (!answer || answer.errorCode === APP_LAUNCHING) {
      console.log('home: ' + chosen + ' taken as still starting');
      return cb({ ok: true });
    }
    if (chosen === hit.browser) return cb(r);
    if (answer.errorCode === APP_LOCKED) {
      return cb({ ok: false, error: msg('srv.home.browserUpdating', 'The browser is updating. Try again in a moment.') });
    }
    launch(hit.browser, params, cb);
  });
}

/*
 * An app opened from Home, asking about its update where one waits (#1927).
 * sam asks whether to update an app that has one waiting only when the launch
 * says checkUpdateOnLaunch, which LG's Home sends and a plain launch does not:
 * without it a C5 (webOS 11.2) did not open YouTube, with no question shown,
 * until LG's Home was opened. The apps with one waiting are those LG's own
 * apps screen reads, com.webos.service.pkgUpdate/statusAll (a C2, webOS 9.2.2).
 * sam holds that launch until its question is answered, so it is made apart
 * and the view is answered at once: Home comes back under the question, as
 * LG's does. Every other app is launched as before.
 */
var UPDATE_ASK_MS = 10 * 60000;
function launchApp(id, cb) {
  updatesWaiting(function (ids) {
    if (!ids[id] || !lunaHeldFn) return launch(id, null, cb);
    console.log('home: ' + id + ' has an update waiting; the TV asks about it');
    lunaHeldFn('com.webos.applicationManager/launch', { id: id, checkUpdateOnLaunch: true }, UPDATE_ASK_MS, function (r) {
      if (r && r.returnValue) return console.log('home: ' + id + ' opened after the TV asked about its update');
      if (r && r.errorCode === -313) return console.log('home: ' + id + ' not opened: its update was declined');
      // Not answered, or the flag not known here: opened as before.
      console.error('home: ' + id + ': the TV did not ask about its update (' +
        (r ? [r.errorCode, r.errorText].join(' ') : 'no answer') + '); opening it as it is');
      launch(id, null, function () {});
    });
    cb({ ok: false, asking: true, error: msg('srv.home.updateAsked', 'It has an update waiting. Answer the TV\'s question about it.') });
  });
}

// The apps with an update waiting, as { id: true }; none where the TV does not say.
function updatesWaiting(cb) {
  if (!lunaFn) return cb({});
  lunaFn('com.webos.service.pkgUpdate/statusAll', {}, function (r) {
    var out = {};
    var apps = r && r.returnValue !== false && r.status && Object.prototype.toString.call(r.status.apps) === '[object Array]' ? r.status.apps : [];
    apps.forEach(function (a) { if (a && typeof a.id === 'string') out[a.id] = true; });
    cb(out);
  });
}

/*
 * A tile drawn before the TV's list of its port changed, as hdmi4 once a CEC
 * device on it (hdmi4:xbox) is listed, or the other way round: the input on
 * the same port, and nothing else, until the view draws its tiles again
 * (#1462). With several devices on the port now, the port alone, with no
 * device chosen.
 */
function samePort(devs, id) {
  var m = /^(hdmi\d+)(?::|$)/.exec(String(id || ''));
  if (!m) return null;
  var onPort = (devs || []).filter(function (d) { return d && d.input === m[1] && !d.appId && d.kind !== 'airplay'; });
  if (!onPort.length) return null;
  console.log('home: tile ' + id + ' is no longer listed; opening ' + m[1] + ' instead');
  return onPort.length === 1 ? onPort[0] : { id: onPort[0].id, input: m[1] };
}

/*
 * AirPlay as LG's Home Hub opens it (webOS 10.3.2), and by launching its app
 * where the TV refuses that: both open the same page on a C2 (webOS 9.2.2).
 */
function openAirPlay(cb) {
  luna('airplay.service/showAirplayPage', {}, function (r) {
    if (r && r.returnValue) return cb({ ok: true });
    launch(AIRPLAY_APP, null, cb);
  });
}

/*
 * Whether the TV is switched on: IPTV is not opened on a TV in standby.
 */
function tvAwake() {
  if (!powerActive) return false;
  if (powerState !== null && !names.powerState(powerState).systemOn) return false;
  return true;
}

/*
 * Plays an IPTV channel full screen: on Glasshouse Home while its view is in
 * Home's place, or in the standalone Glasshouse IPTV app (com.tvweb.iptv) when
 * Home is off or a launcher (Minimal or the owner's own) is chosen, whose page
 * has no player and would replace Home's view at its first heartbeat.
 */
function playChannel(pl, key, cb, opts) {
  if (!/^[0-9A-Za-z_-]{1,40}$/.test(String(pl)) || !/^[a-z][0-9a-z]{1,24}$/.test(String(key))) {
    return cb({ ok: false, error: msg('srv.home.unknownTile', 'that is not on Glasshouse Home') });
  }
  if (!tvAwake()) return cb({ ok: false, error: msg('srv.iptv.tvStandby', 'The TV is in standby') });
  var on = homeViewInUse() && !(opts && opts.standalone);
  if (on) return launch(isStandalone() ? HOME_APP : LG_HOME, { glasshouse: 'play', pl: pl, key: key }, cb);
  if (iptvAppFn) {
    return ensureIptvApp(function (ok) {
      if (!ok) return cb({ ok: false, error: msg('srv.iptv.appInstallFailed', 'Glasshouse IPTV could not be put on the TV. Try again in a moment.') });
      launch(IPTV_APP, { glasshouse: 'play', pl: pl, key: key }, cb);
    });
  }
  return cb({ ok: false, error: msg('srv.home.notInUse', 'Glasshouse Home is not in use') });
}

// Whether Glasshouse Home's own view is what opens in Home's place.
function homeViewInUse() {
  return !!readConfig().enabled && !launcherChosenFn();
}

/*
 * Whether IPTV's guide can be opened on the TV right now: whenever Glasshouse
 * Home is on, via the standalone Glasshouse IPTV app (com.tvweb.iptv), or on
 * webOS 4 via Home's standalone app.
 */
function canOpenInternetTv() {
  return !!(readConfig().enabled || iptvAppFn || guideWithoutHome());
}

/*
 * Opens IPTV's guide: on Glasshouse Home while its view is in Home's place, or
 * in the standalone Glasshouse IPTV app (com.tvweb.iptv) when Home is off or a
 * launcher is chosen. Where that app cannot be put on the TV, webOS 4 opens
 * the guide in Home's own app instead, which closes once the guide is left.
 */
function openInternetTv(cb, opts) {
  if (!tvAwake()) return cb({ ok: false, error: msg('srv.iptv.tvStandby', 'The TV is in standby') });
  var on = homeViewInUse() && !(opts && opts.standalone);
  var params = { activateType: 'home', launchType: 'homeKey', glasshouse: 'guide' };
  function showGuide(id, args) {
    function open() { launch(id, args, cb); }
    // A dashboard click does not count as a key press. On the C2 use the
    // exact reset tvpower sends. Other versions may ignore the option and
    // remove the timer, so leave their screen saver alone.
    if (!opts || !opts.dashboard || webosVersion !== '9.2.2' || !lunaHeldFn || powerState !== 'Active') return open();
    lunaHeldFn('com.webos.service.nop/getTimerInfo', { subscribe: true }, 250, function (r) {
      if (!r || !r.returnValue || !isArray(r.timers) || !r.timers.some(function (timer) {
        return timer && timer.type === '[TIMER]ScreenSaver:180' && timer.repeat === true && timer.interval === 180;
      })) return open();
      lunaHeldFn('com.webos.service.nop/removeNopTimer', { timerId: '[TIMER]ScreenSaver:180', option: 'reset' }, 250, open);
    });
  }
  if (on) return showGuide(isStandalone() ? HOME_APP : LG_HOME, params);
  function inHomeApp(failed) {
    if (!guideWithoutHome()) return cb({ ok: false, error: failed || msg('srv.home.notInUse', 'Glasshouse Home is not in use') });
    ensureGuideApp(function (ok) {
      if (!ok) return cb({ ok: false, error: msg('srv.remoteKeys.homeGuideInstall', 'Glasshouse IPTV guide could not be put on the TV. Try again in a moment.') });
      showGuide(HOME_APP, params);
    });
  }
  if (!iptvAppFn) return inHomeApp();
  ensureIptvApp(function (ok) {
    if (ok) return showGuide(IPTV_APP, { glasshouse: 'guide' });
    inHomeApp(msg('srv.iptv.appInstallFailed', 'Glasshouse IPTV could not be put on the TV. Try again in a moment.'));
  });
}

/*
 * Opens a tile: { kind: 'app'|'dev'|'ch'|'lg', id }. Only what the catalogue
 * lists can be opened, so this is not a way to launch anything at all; 'back'
 * takes only the apps the guide returns to. A device opens its HDMI input with
 * LG's CEC selection parameters where known.
 */
function open(body, cb) {
  var kind = body && body.kind;
  var id = body && typeof body.id === 'string' ? body.id : '';
  if (kind === 'back' && names.GUIDE_RETURN_APPS.indexOf(id) === -1) {
    return cb({ ok: false, error: msg('srv.home.unknownTile', 'that is not on Glasshouse Home') });
  }
  console.log('home: open ' + kind + ' ' + id);
  // Only the view opens tiles: asked to, it is up, whether or not it beat first.
  beats++;
  /*
   * Picked on the view just after a wake, a C6 (webOS 11.1) went to HDMI 1 and
   * was then taken back to Home: the input coming to the front was taken for
   * the one bootd opens, and the reopening after the wake closed Home under
   * the launch. The owner's choice ends both. The page's escape when its
   * first load fails is no choice: the reopening may yet bring the page back.
   */
  if (!(body && body.recovery)) {
    viewOpenedAt = nowMs();
    viewOpenedSinceStandby = true;
    cancelWake('tile opened');
  }
  if (kind === 'lg' || (kind === 'app' && id === LG_HOME_TILE)) {
    /*
     * The page's escape when its first load fails. Not on webOS 4, where LG's
     * ribbon is a long press of Home away and is no takeover to undo: on a B8
     * (4.4.3) the page opened at boot before the server, and the escape put
     * LG's ribbon over it as the server came up.
     */
    if (body.recovery && (isStandalone() || lgHomeHidden() || !viewInFront())) return cb({ ok: true, done: false });
    return toLgHome('tile', cb);
  }
  if (kind === 'back') return openGuideOrigin(id, cb);
  if (kind === 'app') {
    return fromList(launchPoints, function (apps) { return byId(apps, id); }, function (hit) {
      if (!hit) return cb({ ok: false, error: msg('srv.home.unknownTile', 'that is not on Glasshouse Home') });
      if (hit.page) return openPage(hit, opened('app', id, cb));
      if (id === AIRPLAY_APP) return openAirPlay(opened('app', id, cb));
      launchApp(id, opened('app', id, cb));
    });
  }
  if (kind === 'dev' && id === GUIDE_TILE) {
    // The view opens the guide itself; opening it here only records it.
    if (!guideTile()) return cb({ ok: false, error: msg('srv.home.unknownTile', 'that is not on Glasshouse Home') });
    noteOpened('dev', id);
    return cb({ ok: true });
  }
  if (kind === 'dev' && id === TUNER_TILE) {
    return channelList(function (chans) {
      if (!chans || !chans.length) return cb({ ok: false, error: msg('srv.home.unknownTile', 'that is not on Glasshouse Home') });
      // The view opened it itself: only recorded here.
      if (body.here === true) {
        noteOpened('dev', TUNER_TILE);
        return cb({ ok: true });
      }
      launch(LIVE_TV, null, opened('dev', TUNER_TILE, cb));
    });
  }
  if (kind === 'dev') {
    return fromList(devices, function (devs, fresh) {
      var known = byId(devs, id);
      // One of several devices on a port, behind a receiver, is picked by an id the list has to have right.
      if (known && !fresh && devs.some(function (d) { return d !== known && d.port && d.port === known.port; })) return null;
      return known || (fresh ? samePort(devs, id) : null);
    }, function (hit) {
      if (!hit) return cb({ ok: false, error: msg('srv.home.unknownTile', 'that is not on Glasshouse Home') });
      if (hit.kind === 'airplay') return openAirPlay(opened('dev', hit.id, cb));
      if (hit.appId) return launch(hit.appId, hit.params || (hit.deviceId ? { requestDevice: hit.deviceId } : null), opened('dev', hit.id, cb));
      var input = { app: names.inputAppId(hit.input), at: nowMs() };
      tileInput = input;
      // LG's picker selects the source behind a receiver through this launch parameter.
      // The G3's IDs match CEC logical addresses (receiver 5, PS5 8): 0 is the
      // TV, 15 broadcast, and EIM reports -1 for none.
      var params = validCecId(hit.uniqueId) ?
        { id: 'uniqueId', value: String(hit.uniqueId) } : null;
      launch(input.app, params, function (r) {
        // A refused tile must not consume the next input switch from the remote.
        if (!r.ok && tileInput === input) tileInput = null;
        opened('dev', hit.id, cb)(r);
      });
    });
  }
  if (kind === 'ch') {
    return fromList(channelList, function (chans) { return byId(chans, id); }, function (hit) {
      if (!hit) return cb({ ok: false, error: msg('srv.home.unknownTile', 'that is not on Glasshouse Home') });
      // The view plays it itself (playsIn): only recorded here.
      if (body.here === true) {
        noteOpened('ch', hit.id);
        return cb({ ok: true });
      }
      // Live TV's launch parameters do not change the channel while it is
      // open; openChannel tunes, and brings Live TV to the front.
      luna('com.webos.service.apiadapter/tv/openChannel', { channelId: hit.id }, function (r) {
        opened('ch', hit.id, cb)({ ok: !!(r && r.returnValue), error: r && r.returnValue ? undefined : msg('srv.home.launchRefused', 'the TV would not open it') });
      });
    });
  }
  if (kind === 'iptv') {
    // The view plays the channel itself; opening it here only records it.
    var known = iptvModule && iptvModule.lineup().channels.some(function (t) { return t.id === id; });
    if (!known) return cb({ ok: false, error: msg('srv.home.unknownTile', 'that is not on Glasshouse Home') });
    noteOpened('iptv', id);
    return cb({ ok: true });
  }
  if (kind === 'rec') {
    if (!readConfig().recommended) return cb({ ok: false, error: msg('srv.home.unknownTile', 'that is not on Glasshouse Home') });
    // A card opens its app, which counts as opening the app's tile.
    return recommended.open(id, function (r) {
      if (r.ok) noteOpened('app', r.app);
      cb({ ok: r.ok, error: r.error });
    });
  }
  cb({ ok: false, error: 'kind must be app, dev, ch, iptv, rec, lg or back' });
}

// Returning to HDMI uses the input's app ID without a CEC device selection.
function openGuideOrigin(id, cb) {
  var input = /^com\.webos\.app\.hdmi[1-4]$/.test(id) ? { app: id, at: nowMs() } : null;
  if (input) tileInput = input;
  launch(id, null, function (r) {
    if (r.ok) launchedAt = nowMs();
    else if (input && tileInput === input) tileInput = null;
    cb(r);
  });
}

function byId(list, id) {
  return (list || []).filter(function (x) { return x && x.id === id; })[0] || null;
}

/*
 * What a tile opens, found in the list the view was drawn from, however old,
 * and read from the TV again only where it is not there. Reading the inputs
 * first held the switch back about 0.55 s on a B8 (webOS 4.4.3) whenever the
 * list was more than LIST_TTL_MS old. read is devices, launchPoints or
 * channelList; find(list, fresh) gives the item or null; cb(item or null).
 */
function fromList(read, find, cb) {
  read(function (list) {
    var hit = find(list, false);
    if (hit) return cb(hit);
    read(function (now) { cb(find(now, true)); });
  }, true);
}

// A USB drive's id for the dashboard: LG's own can hold the drive's serial number.
function driveKey(d) { return crypto.createHash('sha1').update(String(d.deviceId)).digest('hex').slice(0, 12); }

// The USB drives the TV can eject, for Inputs > Connections: cb([{ id, name }]).
function usbDrives(cb) {
  devices(function (devs) {
    cb((devs || []).filter(function (d) { return d && d.kind === 'usb' && d.deviceId; })
      .map(function (d) { return { id: driveKey(d), name: d.name }; }));
  });
}

/*
 * Ejects a USB drive in the device list, as LG's Home Hub does
 * (attachedstoragemanager/ejectDevice, read in its script on a C2, webOS
 * 9.2.2). Asked by the Input bar, whose page may not call that service, with
 * the list's id, and by the dashboard with usbDrives's.
 */
function ejectDrive(id, cb) {
  fromList(devices, function (devs) {
    return (devs || []).filter(function (d) { return d && d.kind === 'usb' && d.deviceId && (d.id === id || driveKey(d) === id); })[0] || null;
  }, function (drive) {
    if (!drive) return cb({ ok: false, error: 'no such drive' });
    luna('com.webos.service.attachedstoragemanager/ejectDevice', { deviceId: drive.deviceId }, function (r) {
      var ok = !!(r && r.returnValue);
      if (!ok) console.error('home: could not eject a drive: ' + (r && r.errorText || 'no answer'));
      // Off the kept list at once, so the next opening does not offer it again.
      else if (listCache.dev && isArray(listCache.dev.value)) {
        listCache.dev.value = listCache.dev.value.filter(function (d) { return d.id !== drive.id; });
        saveList('dev', listCache.dev.value);
      }
      cb({ ok: ok });
    });
  });
}

// A tile's callback that first records it as opened, if it opened.
function opened(row, id, cb) {
  return function (r) {
    if (r && r.ok) {
      noteOpened(row, id);
      launchedAt = nowMs();
    }
    cb(r);
  };
}

/*
 * LG's Home, by the LG Home tile, holding Home, or a view that is not
 * answering. Glasshouse Home takes its place again once something else is in
 * front, or on a short press of Home.
 */
function toLgHome(why, cb) {
  cb = cb || function () {};
  console.log('home: opening LG\'s Home (' + why + ')');
  /*
   * webOS 4: LG's ribbon opens over the view, which stays where it is.
   * Closing an app in front from outside made the B8 (webOS 4.4.3) relaunch
   * the last input mid-teardown, and HDMI then opened no more until a reboot.
   */
  if (isStandalone()) {
    escaped = true;
    stopBeatWatch();
    return setHomeKey('', function () {
      // webOS 3: a held Home itself opened LG's ribbon, unless the relay took
      // it. The LG Home tile has no press behind it (#2252).
      if (why === 'Home held' && homeKeyRead() && !homeDownFromRelay) return cb({ ok: true });
      readSettings(['defaultApps'], function (s) {
        var homeApp = (s && s.defaultApps && s.defaultApps.home) || '';
        if (homeApp && homeApp !== HOME_APP) {
          return launch(homeApp, null, function (r) {
            if (r && r.ok) return cb({ ok: true });
            if (!injectKeyFn) return cb({ ok: true });
            injectKeyFn(125, function (ok) { cb({ ok: !!ok }); }, 100);
          });
        }
        setTimeout(function () {
          if (!injectKeyFn) return cb({ ok: true });
          injectKeyFn(125, function (ok) { cb({ ok: !!ok }); }, 100);
        }, 300);
      });
    });
  }
  if (!readConfig().enabled) return launch(LG_HOME, null, cb);
  /*
   * Where the Home key opened com.webos.app.fullhome before Glasshouse Home
   * held it (a CX), that is LG's Home and runs beside the view: opened as it is,
   * with no release, which on webOS 5 restarts sam and has the TV's last input
   * handler put the input back over LG's Home a second later.
   */
  if (readConfig().lgDefaultHome === LG_FULLHOME) return launch(LG_FULLHOME, null, cb);
  // Started by sam from the copy (webOS 11), Glasshouse Home is LG's Home's app
  // until the TV restarts: opening LG's Home would open it again.
  takeover.runsStartCopy(function (runsCopy) {
    if (runsCopy) {
      console.log('home: LG\'s Home cannot open while sam runs Glasshouse Home in its place');
      return cb({ ok: false, error: msg('srv.home.lgHomeHidden', 'LG\u2019s Home cannot open until the TV has restarted.') });
    }
    escapeToLgHome(cb);
  });
}

function escapeToLgHome(cb) {
  escaped = true;
  stopBeatWatch();
  switchTo(false, function (r) {
    if (!r.ok) {
      console.error('home: ' + r.error);
      return cb(r);
    }
    escapeReopen = takeover.restartedSam() ? { until: nowMs() + ESCAPE_REOPEN_MS } : null;
    // Where the view was in front, the TV is opening LG's Home already.
    launch(LG_HOME, null, cb);
  });
}

// ---------------------------------------------------------------- the switch

/*
 * Taking LG's Home's place and giving it back, one at a time: a switch asked
 * for while one runs waits, and only the last one asked for runs.
 */
function switchTo(on, cb) {
  switchWant = on;
  switchWaiting.push(cb);
  if (switchBusy) return;
  switchBusy = true;
  (function run() {
    var want = switchWant;
    var batch = switchWaiting.splice(0, switchWaiting.length);
    function finish(r) {
      if (r.ok) holdLgHome(want);
      if (r.ok) {
        console.log('home: ' + (want ? 'Glasshouse Home is in LG\'s Home\'s place' : 'LG\'s Home is in its place'));
        if (want && viewInFront() && powerActive) watchBeat(firstBeatGraceMs);
      }
      batch.forEach(function (f) { f(r); });
      if (switchWaiting.length) return run();
      switchBusy = false;
    }
    if (isStandalone()) {
      if (want) {
        if (homeKeyRead() && !readsHomeKeyFn()) return finish({ ok: false, error: msg('srv.home.keyUnreadable', 'the remote\'s Home button cannot be read on this TV') });
        return ensureApp(function (ok) {
          if (!ok) return finish({ ok: false, error: msg('srv.home.installFailed', 'could not install Glasshouse Home app') });
          setHomeKey(HOME_APP, function (k) {
            if (!k || !k.ok) {
              return removeStandaloneApp(function () {
                finish({ ok: false, error: msg('srv.home.keyTargetFailed', 'could not set Home key target') });
              });
            }
            startingNotice(true, function () {
              finish({ ok: true });
            });
          });
        });
      }
      // The view closes itself when its heartbeat says it is off, as Back closes it.
      return setHomeKey('', function (k) {
        startingNotice(false, function () {
          finish({ ok: !!(k && k.ok) });
        });
      });
    }
    (want ? takeover.take : takeover.release)(function (r) {
      if (!r.ok || (want && !readConfig().enabled)) return finish(r);
      // The notice only says Glasshouse Home is on its way, so one the TV would
      // not take is logged (startingNotice) and the switch stands (#1498).
      startingNotice(want && readConfig().enabled, function () {
        finish(r);
      });
    });
  })();
}

// Where the preload manager was seen starting LG's Flutter Home again behind
// the view (#1042), which is then stopped.
function flutterHome() {
  return parseInt(String(webosVersion || ''), 10) >= 11;
}

/*
 * Where the preload manager is told not to keep LG's Home loaded. On a B4
 * (webOS 10.3.2) it launched com.webos.app.home three times in 90 s while an
 * app played a 4K stream with under 200 MB free, and the third brought
 * Glasshouse Home in front of the app, which was closed for memory minutes
 * later (#1372). With the policy off it launched no Home in nine minutes.
 * The standalone view (webOS 10 TV Lite) does not hold LG's Home's place, so
 * LG's Home is left loaded there.
 */
function preloadHeld() {
  return !isStandalone() && parseInt(String(webosVersion || ''), 10) >= 10;
}

function cancelPreloadRetry() {
  if (preloadRetryTimer) clearTimeout(preloadRetryTimer);
  preloadRetryTimer = null;
}

/*
 * webos-preload-manager queues setPreloadPolicy without replying while
 * tvpower/power2's preloadApp state is not ACTIVE (standby, early boot, or
 * right after surface-manager restarts, which restarts preload-manager.service).
 * Calls in standby wait for wake, and a single timeout while awake retries once
 * before logging an error.
 */
function preloadLgHome(enabled, retried) {
  cancelPreloadRetry();
  if (!powerActive) {
    if (enabled) lgHomeReleasePending = true;
    return;
  }
  if (enabled) lgHomeReleasePending = false;
  luna('com.webos.service.preloadmanager/setPreloadPolicy', { application: { id: LG_HOME, isEnabled: enabled } }, function (r) {
    if (r && r.returnValue !== false) return;
    if (!r && !powerActive) {
      if (enabled) lgHomeReleasePending = true;
      return;
    }
    if (!r && !retried) {
      preloadRetryTimer = setTimeout(function () {
        preloadRetryTimer = null;
        if (!powerActive) {
          if (enabled) lgHomeReleasePending = true;
          return;
        }
        if (enabled ? lgHomeHeld : !lgHomeHeld) return;
        preloadLgHome(enabled, true);
      }, preloadRetryMs);
      return;
    }
    // Refused every time on a C5 (webOS 11.2.0), where it is asked again each minute.
    if (!(enabled === false && preloadRefusalLogged)) {
      if (!enabled) preloadRefusalLogged = true;
      console.error('home: the preload manager did not take LG\'s Home ' + (enabled ? 'back' : 'off') +
                    (r && r.errorText ? ': ' + r.errorText : ''));
    }
  });
}

// LG's Home kept from coming back while Glasshouse Home has its place, or let back.
function holdLgHome(on) {
  if (!preloadHeld()) return;
  if (on) lgHomeReleasePending = false;
  if (on === lgHomeHeld) {
    if (on) preloadLgHome(false);
    return;
  }
  lgHomeHeld = on;
  if (lgHomeWatch) clearInterval(lgHomeWatch);
  lgHomeWatch = null;
  if (!on) return preloadLgHome(true);
  preloadLgHome(false);
  lgHomeTicks = 0;
  lgHomeWatch = setInterval(watchLgHome, lgHomeWatchMs);
}

function watchLgHome() {
  // Not while a switch runs: giving LG's Home its place back opens it.
  if (switchBusy || !switchWant || !takeover.mounted()) return;
  if (flutterHome() && takeover.stopLgHome()) console.log('home: LG\'s Home was started again behind Glasshouse Home; stopped it');
  // The preload manager can leave refresh requests pending in standby (#2018)
  // or while restarting with surface-manager.
  if (powerActive && !compositorTimer && ++lgHomeTicks % LG_PRELOAD_EVERY === 0) preloadLgHome(false);
}

// ---------------------------------------------------------------- settings

/*
 * A key the TV does not have fails the whole read but still answers the rest,
 * naming it in errorKey: webOS 7.6.0 (a 65UQ801C0SB) has no defaultApps. The
 * keys answered are used, and the missing ones read as unset.
 */
function readSettings(keys, cb) {
  luna(SETTINGS + 'getSystemSettings', { category: 'general', keys: keys }, function (r) {
    // A C1 (webOS 6.5.3) also answers this way, for defaultApps.
    var partial = r && r.returnValue === false && r.settings &&
      (isArray(r.errorKey) ? r.errorKey.length < keys.length : typeof r.errorKey === 'string');
    // A C1 on webOS 6.4.0 keeps no defaultApps at all, and says so this way.
    if (r && r.returnValue === false && !r.settings && /no matched result/i.test(String(r.errorText || ''))) return cb({});
    cb(r && (r.returnValue !== false || partial) && r.settings ? r.settings : null);
  });
}

function writeSettings(settings, cb) {
  settingsQueue.push({ settings: settings, cb: cb });
  nextSettingsWrite();
}

function nextSettingsWrite() {
  if (settingsBusy || !settingsQueue.length) return;
  settingsBusy = true;
  var job = settingsQueue.shift();
  luna(SETTINGS + 'setSystemSettings', { category: 'general', settings: job.settings }, function (r) {
    settingsBusy = false;
    job.cb(!!(r && r.returnValue));
    nextSettingsWrite();
  });
}

// Switching and layout saves can outlive another request from a dashboard.
function change(action, cb) {
  if (changing) return cb({ ok: false, error: msg('srv.home.busy', 'Glasshouse Home is being changed; try again when it has finished') });
  changing = true;
  action(function (r) {
    changing = false;
    cb(r);
  });
}

function copy(o) { return JSON.parse(JSON.stringify(o)); }

// webOS 2-6 run Glasshouse Home as a standalone app (com.tvweb.home) with the
// Home key directed to it by the remote key filter, avoiding the sam restarts
// of takeover that break Widevine DRM, ESN, and HDMI EDID audio on webOS 5 and 6.
// So does webOS 7 where it is a "webOS TV Lite" build (a 43UQ7500PSF on
// 7.6.0-1902): there the compositor closes com.webos.app.home as a relaunch
// of its full-screen card the moment the web app under LG's id is launched
// (StarfishViewStateController.qml, closeByAppId reason windowPolicy), before
// the page loads, so the takeover never shows. A webOS 10 TV Lite build (a
// 43UT80006LA on 10.3.0-2503) never shows it either: the view does not open
// within 20 s of Home, with Live TV left in front, while the standalone app
// opens. Lite builds of other versions keep the takeover until one is tried.
// And webOS 7 where sam can be made to read its apps again only by restarting
// it (an A2, OLED55A26LA, on 7.3.0: no profile.blockedAppList in its binary
// and no blockSystemApp). After that restart LG's video output service no
// longer follows the app in front, so each input's picture settings stopped
// being applied until a reboot (#1698).
// And webOS 8 from 8.4, where sam can block LG's Home and not release it, and
// has no list to be nudged with (a G3, OLED77G3PUA, on 8.4.0, #1493). A C3 on
// 8.3.1 took the takeover (#1368), so earlier builds keep it.
function isStandalone() {
  return /^[23456]\./.test(String(webosVersion || '')) || newerStandalone();
}

function newerStandalone() {
  var v = String(webosVersion || '');
  if (/^10\./.test(v)) return !!webosLite;
  if (/^8\.([4-9]|\d\d)/.test(v)) return true;
  if (!/^7\./.test(v)) return false;
  return webosLite || samCannotReread();
}

// Whether sam has neither the nudge nor the block and release (lib/samrescan),
// read once. false where that cannot be told.
var cannotReread = null;
function samCannotReread() {
  if (cannotReread !== null) return cannotReread;
  var r = samrescanMod;
  if (!r || typeof r.canRereadApp !== 'function' || typeof r.readsList !== 'function') return false;
  var reads = r.readsList();
  if (reads === null) return false;
  cannotReread = !reads && !r.canRereadApp();
  return cannotReread;
}

/*
 * webOS 3 has no remote key filters (a 60UJ6519-ZA on 3.9.3 had neither the
 * KeyFilters folders nor the configd key, #1222), so every Home press opens
 * LG's ribbon. The press is read from the remote instead (lib/remotebuttons),
 * and a short one opens the view over the ribbon; a held one leaves it.
 * webOS 2 works the same way (#1725).
 */
function homeKeyRead() {
  return /^[23]\./.test(String(webosVersion || ''));
}

/*
 * webOS 5 and 6 open LG's full-screen Home when an app closes, where webOS 4
 * shows the input behind it with LG's ribbon only on Home. The standalone
 * view does not hold LG's Home's place, so a C1 (webOS 6.5.3) showed LG's
 * Home after every app (#1454).
 */
function lgHomeOpensOnClose() {
  return /^[56]\./.test(String(webosVersion || '')) || newerStandalone();
}


/*
 * The remote's Home button watched (lib/remotebuttons) while Glasshouse Home
 * is on. On webOS 2 and 3 the Magic Remote's is also taken before LG's ribbon
 * (lib/homerelay), where the TV has the relay and the remote's two devices.
 */
function homeKeys(on) {
  homeKeysFn(on);
  homeRelayModule.want(homeKeyRead() && on);
}

// The Home key's target in the key filter, where the TV has one.
function setHomeKey(id, cb) {
  if (homeKeyRead()) return cb({ ok: true, none: true });
  setHomeKeyFn(id, cb);
}

/*
 * Whether Home's own app can show the IPTV guide while Home is switched off,
 * the fallback where the Glasshouse IPTV app cannot be put on the TV: where
 * Home is an app of its own whose closing goes back to the app before it
 * (webOS 4), not on webOS 5 and 6, which open LG's Home then. The view opens
 * for the guide only and closes once it is left.
 */
function guideWithoutHome() {
  return isStandalone() && !lgHomeOpensOnClose();
}

/*
 * Whether Back on Home closes it, for the input it was opened over (webOS 2
 * to 4). Not where the TV's last input is Home's own, as after switching on
 * with Start on Glasshouse Home: the TV then opens that input, and it opens
 * Home again (a B8, webOS 4.4.3). Back opens the app switcher there instead.
 */
function backLeaves(cb) {
  if (!isStandalone() || lgHomeOpensOnClose()) return cb(false);
  homeInput.isLast(function (last) { cb(!last); });
}

// Home's own app for that fallback, installing it first where Home is off
// and it was never put on the TV. cb(ok).
function ensureGuideApp(cb) {
  if (!isStandalone()) return cb(true);
  ensureApp(cb);
}

// Whether the standalone Glasshouse IPTV app (com.tvweb.iptv) is installed.
function iptvAppInstalled(cb) {
  if (!lunaFn) return cb(null);
  luna('com.webos.applicationManager/getAppInfo', { id: IPTV_APP }, function (r) {
    if (!r) return cb(null);
    cb(!!(r.returnValue && r.appInfo && r.appInfo.id === IPTV_APP));
  });
}

// Install com.tvweb.iptv when missing, so IPTV can open without Glasshouse Home. cb(ok).
function ensureIptvApp(cb) {
  if (!iptvAppFn) return cb(false);
  iptvAppInstalled(function (installed) {
    if (installed === true) return cb(true);
    iptvAppFn('install', function (r) {
      if (!r || !r.ok) return cb(false);
      iptvAppInstalled(function (now) { cb(now !== false); });
    });
  });
}

function iptvAppStatus(cb) {
  if (!iptvAppFn) return cb({ ok: true, supported: false, installed: false });
  iptvAppFn('status', function (r) {
    if (!r || typeof r !== 'object') return cb({ ok: true, supported: false, installed: false });
    var c = readConfig();
    r.startOnIptv = c.startOnIptv === true && homeInputTarget() !== 'home';
    r.startOnIptvAvailable = startOnIptvOffered();
    cb(r);
  });
}

function iptvAppAction(action, cb) {
  if (!iptvAppFn) return cb({ ok: false, error: msg('srv.iptv.appUnsupported', 'not supported on this TV') });
  if (action !== 'install' && action !== 'remove') return cb({ ok: false, error: 'action must be install or remove' });
  iptvAppFn(action, function (r) {
    if (!r || !r.ok) return cb({ ok: false, error: (r && r.error) || msg('srv.iptv.appInstallFailed', 'Glasshouse IPTV could not be put on the TV. Try again in a moment.') });
    // Gone, there is nothing left for the TV to start on.
    if (action === 'remove' && readConfig().startOnIptv) return setStartOnIptv({ startOnIptv: false }, done);
    done();
  });
  function done() {
    iptvAppStatus(function (st) {
      cb({ ok: true, supported: !!st.supported, installed: !!st.installed,
           startOnIptv: !!st.startOnIptv, startOnIptvAvailable: !!st.startOnIptvAvailable });
    });
  }
}

function isHomeInPlace() {
  // Mounted by the boot hook, sam may still open LG's until the hook has had it read the files again.
  return isStandalone() ? readConfig().enabled : takeover.mounted() && !bootHook.busy();
}

function supported() {
  var v = String(webosVersion || '');
  // Which versions it has been tried on, and which it cannot run on: lib/compat.
  var c = compat.info('home', tvInfoFn());
  if (c.standing === 'unsupported') return { ok: false, webos: v || null, reason: c.reason };
  var out = { ok: true, webos: v };
  // Untried: offered, with a warning and the links to report how it went.
  if (c.standing === 'untried') { out.untried = true; out.report = c.report; }
  // webOS 2 to 6 run it as an app of its own, beside LG's Home (isStandalone).
  if (isStandalone()) out.standalone = true;
  // webOS 5 and 6 open LG's Home when the view closes, so Back keeps it open.
  if (lgHomeOpensOnClose()) out.lgHomeOnClose = true;
  // A 55EG910V (webOS 2.2.3) runs it, slowly: the web dashboard says what is quicker there.
  if (/^2\./.test(v)) out.slow = msg('srv.home.slow', 'Glasshouse Home can be slow on webOS 2. Glasshouse Bar and Glasshouse Minimal are quicker.');
  // The live preview options (Preview sound, Keep the preview on, Preview in
  // the tile) are omitted on webOS 2 to 4, but for Preview sound on webOS 4.
  if (/^[234]\./.test(v)) out.previewOptions = false;
  if (/^4\./.test(v)) out.previewSound = true;
  // webOS 4's browser leaves a muted preview's sound on: Home mutes it (lib/preview-mute). Tried on no other.
  if (/^4\./.test(v)) out.streamMute = true;
  // On the C2's webOS 9 it has been in use longest; elsewhere it says it is experimental.
  if (!/^9\./.test(v)) out.experimental = true;
  return out;
}

/*
 * Switching on: the app's files staged and mounted over LG's Home, and sam
 * made to read them. Where the view cannot take the place, nothing is left
 * changed.
 */
function enable(cb) {
  var sup = supported();
  if (!sup.ok) return cb({ ok: false, error: sup.reason });
  var c = readConfig();
  if (c.restorePending) return cb({ ok: false, error: msg('srv.home.restoreFirst', 'LG\'s Home is not fully back yet; switch Glasshouse Home off again first') });
  escaped = false;
  switchTo(true, function (r) {
    if (!r.ok) return cb({ ok: false, error: msg('srv.home.setFailed', 'the TV would not make Glasshouse Home its Home') + ' (' + r.error + ')' });
    c = readConfig();
    c.enabled = true;
    if (!saveConfig()) {
      c.enabled = false;
      return switchTo(false, function () { cb({ ok: false, error: msg('srv.home.saveFailed', 'could not save the layout') }); });
    }
    wasEnabled = true;
    startingNotice(true);
    syncLgAutoLaunch();
    syncDefaultHome();
    syncWakeHome();
    if (flutterHome() && c.remoteWakeFix === 'focus') ensureWakeFocusApp();
    if (viewInFront() && powerActive) watchBeat(firstBeatGraceMs);
    syncHomeInput();
    syncLastAppFn(function () {});
    if (isStandalone()) {
      runningApps.resetPreload(HOME_APP);
      homePreloadFailures = 0;
      watchHomeRunning();
      scheduleHomePreload(homePreloadAfterStartMs);
    }
    console.log('home: Glasshouse Home switched on');
    cb({ ok: true });
  });
}

/*
 * Switching off: LG's Home back in its place. Recorded as pending first, so
 * one cut short is finished at the next start.
 */
function disable(cb) {
  var c = readConfig();
  var before = { enabled: c.enabled, restorePending: c.restorePending };
  c.enabled = false;
  c.restorePending = true;
  if (!saveConfig()) {
    c.enabled = before.enabled;
    c.restorePending = before.restorePending;
    return cb({ ok: false, error: msg('srv.home.saveFailed', 'could not save the layout') });
  }
  wasEnabled = false;
  escaped = false;
  // Off, the view closes itself on webOS 4, and the TV would open the input again and again.
  syncHomeInput();
  cancelWake('Home disabled');
  cancelCompositorReopen();
  stopNothingWatch();
  stopBeatWatch();
  stopHomePreload();
  syncWakeHome();
  // Refused, it is asked for again, and at the next start of the server (lib/homebar).
  syncLastAppFn(function () {});
  switchTo(false, function (r) {
    if (!r.ok) return cb({ ok: false, error: msg('srv.home.restoreFailed', 'the TV would not take its earlier Home settings back') + ' (' + r.error + ')' });
    syncLgAutoLaunch(function (restored) {
      if (!restored) return cb({ ok: false, error: msg('srv.home.restoreFailed', 'the TV would not take its earlier Home settings back') });
      syncDefaultHome(function (homeBack) {
        if (!homeBack) return cb({ ok: false, error: msg('srv.home.restoreFailed', 'the TV would not take its earlier Home settings back') });
        cleanLegacy(function (cleaned) {
          if (!cleaned) return cb({ ok: false, error: msg('srv.home.restoreFailed', 'the TV would not take its earlier Home settings back') });
          c = readConfig();
          c.restorePending = false;
          if (!saveConfig()) return cb({ ok: false, error: msg('srv.home.saveFailed', 'could not save the layout') });
          console.log('home: Glasshouse Home switched off');
          cb({ ok: true });
        });
      });
    });
  });
}

/*
 * Whether LG's Home starts on an empty layout, until Glasshouse Home takes its
 * place about 25 s into a cold start. Applied at once where Glasshouse Home
 * has the place, and otherwise the next time it takes it.
 */
function setKeepLgAutoLaunch(body, cb) {
  if (!body || typeof body.keepLgAutoLaunch !== 'boolean') return cb({ ok: false, error: 'keepLgAutoLaunch expected' });
  var c = readConfig();
  var before = c.keepLgAutoLaunch;
  c.keepLgAutoLaunch = body.keepLgAutoLaunch;
  if (!saveConfig()) {
    c.keepLgAutoLaunch = before;
    return cb({ ok: false, error: msg('srv.home.saveFailed', 'could not save the layout') });
  }
  syncLgAutoLaunch(function (ok) {
    if (!ok) return cb({ ok: false, error: msg('srv.home.autoLaunchFailed', 'the TV would not change Open Home at power-on') });
    console.log('home: LG\'s Home ' + (body.keepLgAutoLaunch ? 'may open at power-on, as its setting says' : 'kept from opening at power-on while Quick Start+ is off'));
    syncWakeHome();
    cb({ ok: true });
  });
}

/*
 * Start on Glasshouse Home (lib/homeinput): offered where Glasshouse Home is,
 * from webOS 4 to 11, and only with the input's app at hand. Tried on a B8
 * (webOS 4.4.3), a C2 (webOS 9.2.2) and a C4 (webOS 11.2.0); experimental,
 * and off unless chosen.
 */
function startOnHomeOffered() {
  return !!homeInputAppFn && supported().ok && inputVersion();
}

function inputVersion() { return /^(4|5|6|7|8|9|10|11)\./.test(String(webosVersion || '')); }

// Start on Glasshouse IPTV: the same input, on the same versions, with Glasshouse Home on or off.
function startOnIptvOffered() {
  return !!homeInputAppFn && !!iptvAppFn && inputVersion();
}

/*
 * Hide LG's Home: LG's Home opens only when chosen. Its auto launch is held off
 * (alwaysHoldsLgAutoLaunch), holding Home does nothing, and a view that is not
 * answering is opened again (reopenView). What the TV starts on is a choice of
 * its own (homeInputTarget). Not offered where Glasshouse Home runs beside
 * LG's: the TV itself opens LG's there.
 */
function hideLgHomeOffered() { return supported().ok && !isStandalone(); }
function lgHomeHidden() {
  var c = readConfig();
  return c.enabled === true && c.hideLgHome === true && hideLgHomeOffered();
}

var removing = false;      // being uninstalled: no input, whatever is chosen

// What the TV's input opens: 'home', 'iptv', or '' for no input.
function homeInputTarget() {
  var c = readConfig();
  if (removing) return '';
  // Both on, as before one switched the other off: Home, which it then was with Home on.
  if (c.enabled === true && c.startOnHome === true && startOnHomeOffered()) return 'home';
  return c.startOnIptv === true && startOnIptvOffered() ? 'iptv' : '';
}

function homeInputWanted() { return homeInputTarget() !== ''; }
function startsOnIptv() { return homeInputTarget() === 'iptv'; }

function syncHomeInput(cb) {
  homeInput.sync(homeInputWanted(), function (r) {
    if (!r.ok) console.error('home: the TV\'s input: ' + r.error);
    iptvStart.synced();
    if (cb) cb(r);
  });
}

// Another launcher chosen in Glasshouse Home's place: the TV's input is renamed after it.
function launcherChanged() {
  if (homeInputWanted()) syncHomeInput();
}

/*
 * After an app closes, the TV's last input rather than Glasshouse Home, as on
 * webOS 4: sam opens it itself with its setting for that changed (lib/homebar
 * syncLastApp), and appLifeEvent leaves the close to sam. Until the TV has
 * taken the setting, Glasshouse Home opens, as without this.
 */
function closeToLastInputOffered() { return /^[56]\./.test(String(webosVersion || '')); }

function closesToLastInput() {
  var c = readConfig();
  return c.enabled === true && c.closeToLastInput === true && closeToLastInputOffered();
}

function setCloseToLastInput(body, cb) {
  if (!body || typeof body.closeToLastInput !== 'boolean') return cb({ ok: false, error: 'closeToLastInput expected' });
  var on = body.closeToLastInput;
  if (on && !closeToLastInputOffered()) return cb({ ok: false, error: msg('srv.home.startOnHomeUnsupported', 'not offered on this TV') });
  var c = readConfig();
  var before = c.closeToLastInput;
  c.closeToLastInput = on;
  if (!saveConfig()) {
    c.closeToLastInput = before;
    return cb({ ok: false, error: msg('srv.home.saveFailed', 'could not save the layout') });
  }
  syncLastInput();
  syncLastAppFn(function (ok, set) {
    if (closesToLastInput() ? ok && set : ok) {
      console.log('home: an app that closes goes to ' + (on ? 'the last input' : 'Glasshouse Home'));
      return cb({ ok: true });
    }
    if (on) {
      readConfig().closeToLastInput = false;
      saveConfig();
      syncLastAppFn(function () {});
    }
    cb({ ok: false, error: msg('srv.home.closeToInputFailed', 'the TV would not change what opens after an app closes') });
  });
}

// With Glasshouse Home on, whether the TV may open Home at a start depends on what it starts on.
function startChanged() {
  if (!readConfig().enabled) return;
  syncLgAutoLaunch();
  syncWakeHome();
}

// The TV refused the start chosen: what it starts on is what it was, the other one if that was on.
function startAsBefore(onHome, onIptv) {
  var c = readConfig();
  c.startOnHome = onHome;
  c.startOnIptv = onIptv;
  saveConfig();
  syncHomeInput();
  startChanged();
}

function setStartOnHome(body, cb) {
  if (!body || typeof body.startOnHome !== 'boolean') return cb({ ok: false, error: 'startOnHome expected' });
  if (body.startOnHome && !startOnHomeOffered()) return cb({ ok: false, error: msg('srv.home.startOnHomeUnsupported', 'not offered on this TV') });
  var c = readConfig();
  var before = c.startOnHome, iptvBefore = c.startOnIptv;
  c.startOnHome = body.startOnHome;
  // One or the other: Home off again, the TV starts on its last input.
  if (body.startOnHome || before) c.startOnIptv = false;
  if (!saveConfig()) {
    c.startOnHome = before;
    c.startOnIptv = iptvBefore;
    return cb({ ok: false, error: msg('srv.home.saveFailed', 'could not save the layout') });
  }
  syncHomeInput(function (r) {
    if (!r.ok && body.startOnHome) {
      startAsBefore(false, iptvBefore);
      return cb({ ok: false, error: msg('srv.home.startOnHomeFailed', 'the TV would not take Glasshouse Home as an input') });
    }
    startChanged();
    console.log('home: the TV ' + (body.startOnHome ? 'starts on Glasshouse Home' : 'starts on its last input again'));
    cb({ ok: true });
  });
}

function setStartOnIptv(body, cb) {
  if (!body || typeof body.startOnIptv !== 'boolean') return cb({ ok: false, error: 'startOnIptv expected' });
  var on = body.startOnIptv;
  if (on && !startOnIptvOffered()) return cb({ ok: false, error: msg('srv.home.startOnHomeUnsupported', 'not offered on this TV') });
  if (!on) return store();
  ensureIptvApp(function (ok) {
    if (!ok) return cb({ ok: false, error: msg('srv.iptv.appInstallFailed', 'Glasshouse IPTV could not be put on the TV. Try again in a moment.') });
    store();
  });
  function store() {
    var c = readConfig();
    var before = c.startOnIptv, homeBefore = c.startOnHome;
    c.startOnIptv = on;
    if (on) c.startOnHome = false;
    if (!saveConfig()) {
      c.startOnIptv = before;
      c.startOnHome = homeBefore;
      return cb({ ok: false, error: msg('srv.home.saveFailed', 'could not save the layout') });
    }
    syncHomeInput(function (r) {
      if (!r.ok && on) {
        startAsBefore(homeBefore, false);
        return cb({ ok: false, error: msg('srv.home.startOnIptvFailed', 'the TV would not take Glasshouse IPTV as an input') });
      }
      startChanged();
      console.log('home: the TV ' + (on ? 'starts on Glasshouse IPTV' : 'starts on its last input again'));
      cb({ ok: true });
    });
  }
}

/*
 * The input's app (assets/home-input-app) asks for Glasshouse Home once the
 * server answers, and whenever the TV brings it to the front. wait: Home has
 * not its place yet, as early in a cold start; off: Start on Glasshouse Home
 * is not on, and the input is being taken away.
 */
/*
 * Before Glasshouse restarts the TV (the dashboard's Restart): a restart is
 * no switch-off, so the Home input is made the last input here too, or the TV
 * comes back on whatever input was in front. cb() either way, within
 * KEEP_INPUT_MS, as the restart goes ahead regardless.
 */
var KEEP_INPUT_MS = 3000;
function beforeRestart(cb) {
  var done = false;
  function finish() { if (!done) { done = true; cb(); } }
  var timer = setTimeout(finish, KEEP_INPUT_MS);
  if (!homeInputWanted() || !homeInput.added()) {
    return iptvReturn.releaseLastInput(IPTV_APP, function () { clearTimeout(timer); finish(); });
  }
  iptvReturn.leaveLastInput();
  if (startsOnIptv()) iptvStart.restarting();
  homeInput.keepLast(function (kept) {
    clearTimeout(timer);
    if (!kept) console.error('home: the TV would not make its Glasshouse input the last one before restarting');
    finish();
  });
}

// asked: { at }, when the page asked.
function openFromInput(cb, asked) {
  if (!homeInputWanted()) return cb({ ok: false, off: true });
  if (compositorTimer || compositorReopenTimer) return cb({ ok: true, wait: true });
  if (startsOnIptv()) return iptvStart.open(cb, asked && asked.at);
  if (isHomeInPlace()) return openNow();
  // At the first start after an update on webOS 11, sam may still run the copy
  // an earlier release left (lib/home-takeover), and nothing is mounted.
  if (isStandalone()) return cb({ ok: true, wait: true });
  takeover.runsStartCopy(function (runsCopy) {
    if (!runsCopy || bootHook.busy() || !homeInputWanted()) return cb({ ok: true, wait: true });
    openNow();
  });
  function openNow() {
    launch(isStandalone() ? HOME_APP : LG_HOME, null, function (r) {
      if (!r || !r.ok) return cb({ ok: true, wait: true });
      console.log('home: opened from the Glasshouse Home input');
      cb({ ok: true, opened: true });
    });
  }
}

function setHideLgHome(body, cb) {
  if (!body || typeof body.hideLgHome !== 'boolean') return cb({ ok: false, error: 'hideLgHome expected' });
  if (body.hideLgHome && !hideLgHomeOffered()) return cb({ ok: false, error: msg('srv.home.startOnHomeUnsupported', 'not offered on this TV') });
  var c = readConfig();
  var before = c.hideLgHome;
  c.hideLgHome = body.hideLgHome;
  if (!saveConfig()) {
    c.hideLgHome = before;
    return cb({ ok: false, error: msg('srv.home.saveFailed', 'could not save the layout') });
  }
  console.log('home: LG\'s Home ' + (body.hideLgHome ? 'hidden' : 'no longer hidden'));
  syncLgAutoLaunch(function (ok) {
    syncWakeHome();
    if (!ok) return cb({ ok: false, error: msg('srv.home.autoLaunchFailed', 'the TV would not change Open Home at power-on') });
    cb({ ok: true });
  });
}

/*
 * LG's Home auto launch off while Glasshouse Home is on and Quick Start+ is
 * off. Then every power-on is a cold start: with it on, bootd opens LG's Home
 * about 14 s in, and it is in front until the boot hook takes its place some
 * 25 s later; with it off, bootd opens the last input and LG's Home never comes
 * to the front (a G5, webOS 10.3.1). The owner's value is kept, and where it
 * was on the boot hook opens Glasshouse Home once in place. Switched back on in
 * LG's settings since, it is kept as on and off again. Writing it turns
 * checkHomeAutoLaunchValue from "default" to "user" (a G5, webOS 10.3.1), so
 * that is kept and put back too.
 *
 * With Quick Start+ on, a power-on resumes the TV with Glasshouse Home still in
 * place, and bootd opens it as Home only while auto launch is on (a G3, webOS
 * 9.2.2, and a G5, webOS 10.3.1), so there the owner's value is put back. Not
 * every TV does: a C4 (webOS 10.3.1) kept its last input in front with auto
 * launch on, at a wake from Active Standby and at the cold start after the
 * full power-off it makes 4 h after its last boot, so the boot hook and
 * powerStateChanged read LG's value too. Quick Start+ is read at each server
 * start and each switch on or off, so a change to it is followed.
 *
 * keepLgAutoLaunch leaves LG's value alone with Quick Start+ off too, for an
 * owner who would rather see LG's Home for those seconds than have the TV
 * start on its last input: an HDMI input chosen at power-on can wake the
 * device on it over HDMI-CEC (#895). The boot hook and the wake then read
 * LG's own value, as with Quick Start+ on.
 *
 * With Start on Glasshouse IPTV, or LG's Home hidden, it is held whatever
 * Quick Start+ and keepLgAutoLaunch say. bootd would open Home over IPTV, and
 * a TV with Quick Start+ on still makes a cold start now and then, at which
 * the Home it opens is LG's. Where the owner has Home open at power-on, the
 * boot hook and the wake path open Glasshouse Home, as with Quick Start+ off.
 */
/*
 * Some webOS 3 TVs have no Home auto launch of LG's (#2287), while others do (a
 * B7, 3.5). Without it Open Home at power-on is Glasshouse's own choice, kept
 * in lgAutoLaunch for the boot hook and the wake to read, as where LG's is held
 * off. cb(true) where the TV says it has none, which a failed read does not.
 */
function ownsPowerOnChoice(cb) {
  if (!/^3\./.test(String(webosVersion || ''))) return cb(false);
  luna(SETTINGS + 'getSystemSettings', { category: 'general', keys: ['homeAutoLaunch'] }, function (r) {
    if (!r) return cb(false);
    if (r.settings && r.settings.homeAutoLaunch !== undefined) return cb(false);
    cb(r.returnValue !== false && !!r.settings || [].concat(r.errorKey || []).indexOf('homeAutoLaunch') !== -1 ||
      /no matched result/i.test(String(r.errorText || '')));
  });
}

function alwaysHoldsLgAutoLaunch() {
  return startsOnIptv() || lgHomeHidden();
}

function holdsLgAutoLaunch(quickStart) {
  return alwaysHoldsLgAutoLaunch() ||
    (quickStart === 'off' && !readConfig().keepLgAutoLaunch);
}

function syncLgAutoLaunch(cb) {
  if (cb) autoLaunchWaiting.push(cb);
  if (autoLaunchBusy) {
    autoLaunchAgain = true;
    return;
  }
  autoLaunchBusy = true;
  function done(ok) {
    autoLaunchBusy = false;
    if (autoLaunchAgain) {
      autoLaunchAgain = false;
      return syncLgAutoLaunch();
    }
    var waiting = autoLaunchWaiting.splice(0, autoLaunchWaiting.length);
    waiting.forEach(function (fn) { fn(ok); });
  }
  ownsPowerOnChoice(function (own) {
    if (own) return done(true);   // nothing of LG's to hold or put back
    followLgAutoLaunch(done);
  });
}

function followLgAutoLaunch(done) {
  // A disable waits for an in-flight hold before restoring the saved value.
  if (!readConfig().enabled || (!escaped && !isHomeInPlace())) return restoreLgAutoLaunch(done);
  if (alwaysHoldsLgAutoLaunch()) return holdLgAutoLaunch(done);
  luna(SETTINGS + 'getSystemSettings', { category: 'option', keys: ['quickStartMode'] }, function (r) {
    var quickStart = r && r.settings && typeof r.settings.quickStartMode === 'string' ? r.settings.quickStartMode : '';
    if (!readConfig().enabled || (!escaped && !isHomeInPlace())) return restoreLgAutoLaunch(done);
    if (holdsLgAutoLaunch(quickStart)) return holdLgAutoLaunch(done);
    if (quickStart === 'on' || quickStart === 'off') return restoreLgAutoLaunch(done);
    // Unread, as just after a wake from Quick Start+ (a G3, webOS 9.2.2):
    // changing nothing keeps a Quick Start+ TV waking on Home.
    console.error('home: could not read Quick Start+; LG\'s Home auto launch left as it is');
    done(false);
  });
}

function holdLgAutoLaunch(cb) {
  cb = cb || function () {};
  readSettings(['homeAutoLaunch', 'checkHomeAutoLaunchValue'], function (s) {
    if (!readConfig().enabled || (!escaped && !isHomeInPlace())) return cb(true);
    var value = s && typeof s.homeAutoLaunch === 'string' ? s.homeAutoLaunch : '';
    if (!value) {
      console.error('home: could not read LG\'s Home auto launch');
      return cb(false);
    }
    var check = typeof s.checkHomeAutoLaunchValue === 'string' ? s.checkHomeAutoLaunchValue : null;
    var c = readConfig();
    if (value === 'off') return cb(true);
    /*
     * Off chosen on the dashboard stays off. A CX (webOS 5.6.2) read LG's
     * setting as on again at each start, which was then kept as the owner's
     * choice, so Open Home at power-on came back on after every reboot (#2048).
     */
    if (c.lgAutoLaunch === 'off') {
      return writeSettings({ homeAutoLaunch: 'off' }, function (ok) {
        if (!ok) console.log('home: could not switch LG\'s Home auto launch off');
        cb(ok);
      });
    }
    if (c.lgAutoLaunch === null || c.lgAutoLaunch === 'off') c.lgAutoLaunchCheck = check;
    c.lgAutoLaunch = value;
    if (!saveConfig()) return cb(false);
    writeSettings({ homeAutoLaunch: 'off' }, function (ok) {
      console.log(ok ? 'home: LG\'s Home auto launch switched off (was ' + value + ')'
                     : 'home: could not switch LG\'s Home auto launch off');
      cb(ok);
    });
  });
}

// LG's Home auto launch as the owner had it, once Glasshouse Home is off.
function restoreLgAutoLaunch(cb) {
  var c = readConfig();
  var value = c.lgAutoLaunch;
  if (value === null) return cb(true);
  var put = { homeAutoLaunch: value };
  if (c.lgAutoLaunchCheck !== null) put.checkHomeAutoLaunchValue = c.lgAutoLaunchCheck;
  writeSettings(put, function (ok) {
    if (!ok) {
      console.error('home: could not put LG\'s Home auto launch back');
      return cb(false);
    }
    c = readConfig();
    c.lgAutoLaunch = null;
    c.lgAutoLaunchCheck = null;
    if (!saveConfig()) return cb(false);
    console.log('home: LG\'s Home auto launch put back as ' + value);
    cb(true);
  });
}

/*
 * A CX (webOS 5.6.2) has defaultApps.home at com.webos.app.fullhome, LG's
 * full-screen Home, which the Home key opens (surfacemanager launches it as a
 * HOME window) rather than com.webos.app.home, whose place Glasshouse Home
 * takes: the first press showed LG's Home and only the second the view. While
 * Glasshouse Home has the place on webOS 5 and 6, the setting names
 * com.webos.app.home; the owner's value is kept as lgDefaultHome and put back
 * when it is off. A value that is anything else is left alone, and so is the
 * setting on other versions, where the Home key already reaches the view.
 */
function syncDefaultHome(cb) {
  cb = cb || function () {};
  if (isStandalone()) return cb(true);
  if (defaultHomeBusy) {
    defaultHomeAgain = true;
    defaultHomeWaiting.push(cb);
    return;
  }
  defaultHomeBusy = true;
  function done(ok) {
    defaultHomeBusy = false;
    var waiting = defaultHomeWaiting.splice(0, defaultHomeWaiting.length);
    if (defaultHomeAgain) {
      defaultHomeAgain = false;
      return syncDefaultHome(function (again) {
        cb(again);
        waiting.forEach(function (fn) { fn(again); });
      });
    }
    cb(ok);
    waiting.forEach(function (fn) { fn(ok); });
  }
  var holding = readConfig().enabled && (escaped || takeover.mounted());
  if (!holding) return restoreDefaultHome(done);
  if (!/^[56]\./.test(String(webosVersion || ''))) return done(true);
  readSettings(['defaultApps'], function (s) {
    if (!s) {
      console.error('home: could not read the Home key\'s target');
      return done(false);
    }
    var apps = s.defaultApps && typeof s.defaultApps === 'object' ? copy(s.defaultApps) : {};
    if (apps.home !== LG_FULLHOME) return done(true);
    var c = readConfig();
    c.lgDefaultHome = LG_FULLHOME;
    if (!saveConfig()) return done(false);
    apps.home = LG_HOME;
    writeSettings({ defaultApps: apps }, function (ok) {
      console.log(ok ? 'home: the Home key opens ' + LG_HOME + ' (was ' + LG_FULLHOME + ')'
                     : 'home: could not point the Home key at ' + LG_HOME);
      done(ok);
    });
  });
}

function restoreDefaultHome(cb) {
  var value = readConfig().lgDefaultHome;
  if (value === null) return cb(true);
  function forget() {
    var c = readConfig();
    c.lgDefaultHome = null;
    cb(saveConfig());
  }
  readSettings(['defaultApps'], function (s) {
    if (!s) {
      console.error('home: could not read the Home key\'s target');
      return cb(false);
    }
    var apps = s.defaultApps && typeof s.defaultApps === 'object' ? copy(s.defaultApps) : {};
    // Changed to something else since: the owner's choice stands.
    if (apps.home !== LG_HOME) return forget();
    apps.home = value;
    writeSettings({ defaultApps: apps }, function (ok) {
      if (!ok) {
        console.error('home: could not put the Home key\'s target back');
        return cb(false);
      }
      console.log('home: the Home key opens ' + value + ' again');
      forget();
    });
  });
}

function autoLaunchHeld() {
  return readConfig().lgAutoLaunch === 'on';
}

// The choice kept here on webOS 3, for the backup; undefined where none was made.
function ownPowerOnChoice() {
  var choice = readConfig().lgAutoLaunch;
  return /^3\./.test(String(webosVersion || '')) && choice !== null ? choice === 'on' : undefined;
}

/*
 * Changes the owner's Open Home at power-on choice. While Glasshouse Home is in
 * place with Quick Start+ off, LG's setting stays held at off and the choice is
 * kept in lgAutoLaunch for the boot hook, wake from Active Standby, and
 * restoration when Glasshouse Home is switched off.
 */
function setAutoLaunch(on, cb) {
  cb = cb || function () {};
  if (autoLaunchBusy) {
    autoLaunchWaiting.push(function () { setAutoLaunch(on, cb); });
    return;
  }
  autoLaunchBusy = true;
  var want = on === true || on === 'on';
  function finish(ok) {
    autoLaunchBusy = false;
    syncWakeHome();
    // Taken before cb, so a sync cb starts is not answered with this change's result.
    var again = autoLaunchAgain;
    autoLaunchAgain = false;
    var waiting = again ? [] : autoLaunchWaiting.splice(0, autoLaunchWaiting.length);
    cb({ ok: !!ok });
    if (again) return syncLgAutoLaunch();
    waiting.forEach(function (fn) { fn(ok); });
  }
  ownsPowerOnChoice(function (own) {
    if (!own) return setLgAutoLaunch(want, finish);
    var c = readConfig();
    c.lgAutoLaunch = want ? 'on' : 'off';
    c.lgAutoLaunchCheck = null;
    finish(saveConfig());
  });
}

function setLgAutoLaunch(want, finish) {
  var c = readConfig();
  if (!c.enabled || (!escaped && !isHomeInPlace())) {
    if (c.lgAutoLaunch !== null || c.lgAutoLaunchCheck !== null) {
      c.lgAutoLaunch = null;
      c.lgAutoLaunchCheck = null;
      if (!saveConfig()) return finish(false);
    }
    return writeSettings({ homeAutoLaunch: want ? 'on' : 'off' }, finish);
  }
  luna(SETTINGS + 'getSystemSettings', { category: 'option', keys: ['quickStartMode'] }, function (r) {
    var quickStart = r && r.settings && typeof r.settings.quickStartMode === 'string' ? r.settings.quickStartMode : '';
    var cur = readConfig();
    if (cur.enabled && (escaped || isHomeInPlace()) && holdsLgAutoLaunch(quickStart)) {
      // Off is kept as off, not as no choice, so LG's setting read at the next start does not replace it.
      cur.lgAutoLaunch = want ? 'on' : 'off';
      cur.lgAutoLaunchCheck = null;
      if (!saveConfig()) return finish(false);
      return writeSettings({ homeAutoLaunch: 'off' }, finish);
    }
    cur.lgAutoLaunch = null;
    cur.lgAutoLaunchCheck = null;
    if (!saveConfig()) return finish(false);
    writeSettings({ homeAutoLaunch: want ? 'on' : 'off' }, finish);
  });
}

/*
 * Not on webOS 4: the filter waits for LG's Home's id to be Glasshouse Home's
 * web app, which it never is there, so on a B8 (4.4.3) Home only said it was
 * starting for 90 s after a boot. The standalone app opens as soon as it is set.
 */
function startingNotice(on, cb) {
  if (homeKeyRead()) return cb ? cb({ ok: true, none: true }) : undefined;
  if (isStandalone()) on = false;
  var text = on ? msg('srv.home.startingToast', 'Glasshouse Home is starting. It opens in a few seconds.') : '';
  setStartingFn(text, function (r) {
    if (!r || !r.ok) console.error('home: could not ' + (on ? 'set' : 'clear') + ' the Home key\'s starting notice');
    if (cb) cb(r);
  });
}

// For the Homebrew Channel's removal: LG's Home back, and the old app gone.
function uninstall(cb) {
  removing = true;
  disable(function (r) {
    if (!r.ok) {
      removing = false;
      return cb(r);
    }
    // disable has asked for it already; waited for, as the server goes next.
    iptvReturn.releaseLastInput(IPTV_APP, function () { homeInput.sync(false, function () { removeLegacyApp(function () {
      if (!iptvAppFn) return cb({ ok: true });
      iptvAppInstalled(function (have) {
        if (have !== true) return cb({ ok: true });
        iptvAppFn('remove', function () { cb({ ok: true }); });
      });
    }); }); });
  });
}

// ---------------------------------------------------------------- what earlier builds left

function appInstalled(cb) {
  luna('com.webos.applicationManager/getAppInfo', { id: HOME_APP }, function (r, raw) {
    // A definite absent-app reply can accompany a non-zero luna-send exit.
    try { r = r || JSON.parse(raw); } catch (e) {}
    var installed = null;
    if (r && r.returnValue === true) installed = true;
    else if (r && r.returnValue === false && /Invalid appId/i.test(String(r.errorText))) installed = false;
    cb(installed);
  });
}

function ensureApp(cb) {
  appInstalled(function (have) {
    if (have === true || !installFn) return cb(have === true);
    installFn('install', function () {
      appInstalled(function (now) { cb(now === true); });
    });
  });
}

/*
 * After a switch-on that could not give the Home key to the app: left
 * installed, its tile only opened a page that closed itself at once, as
 * Glasshouse Home was off (a 60UJ6519 on webOS 3.9.3, #1222). The next switch
 * on installs it again.
 */
function removeStandaloneApp(cb) {
  if (!installFn) return cb();
  installFn('remove', function () {
    appInstalled(function (now) {
      if (now === false) console.log('home: Glasshouse Home\'s app removed, as it could not be the TV\'s Home');
      cb();
    });
  });
}

/*
 * Earlier builds set defaultApps.home and the start-up app to their own app,
 * and the remote's Home key to open it. Each that still names it is put back:
 * the start-up app as the snapshot had it, or Live TV.
 */
function cleanLegacy(cb) {
  if (isStandalone()) return cb(true);
  restoreLegacyScreenSaver(function (restored) {
    if (!restored) return cb(false);
    cleanLegacySettings(cb);
  });
}

function cleanLegacySettings(cb) {
  var c = readConfig();
  var snap = c.snapshot && c.snapshot.settings ? c.snapshot.settings : {};
  readSettings(['defaultApps'].concat(LEGACY_INPUT_KEYS), function (s) {
    if (!s) return cb(false);
    var put = {};
    if (s.defaultApps && typeof s.defaultApps === 'object' &&
        (s.defaultApps.home === HOME_APP || s.defaultApps.idleApp === HOME_APP)) {
      var apps = copy(s.defaultApps);
      ['home', 'idleApp'].forEach(function (key) {
        if (apps[key] !== HOME_APP) return;
        var saved = snap.defaultApps && snap.defaultApps[key];
        if (typeof saved === 'string' && saved && saved !== HOME_APP) apps[key] = saved;
        else delete apps[key];
      });
      put.defaultApps = apps;
    }
    LEGACY_INPUT_KEYS.forEach(function (k) {
      if (s[k] !== HOME_APP) return;
      put[k] = typeof snap[k] === 'string' && snap[k] && snap[k] !== HOME_APP ? snap[k] : LIVE_TV;
    });
    if (!Object.keys(put).length) return finishLegacy(c, cb);
    writeSettings(put, function (ok) {
      console.log(ok ? 'home: settings an earlier build changed put back (' + Object.keys(put).join(', ') + ')'
                     : 'home: could not put back the settings an earlier build changed');
      if (!ok) return cb(false);
      finishLegacy(c, cb);
    });
  });
}

function finishLegacy(c, cb) {
  function done() {
    if (c.snapshot) {
      c = readConfig();
      var snapshot = c.snapshot;
      c.snapshot = null;
      if (!saveConfig()) {
        c.snapshot = snapshot;
        return cb(false);
      }
    }
    legacyAppPending = true;
    tryRemoveLegacyApp();
    cb(true);
  }
  if (homeKeyAppFn() !== HOME_APP) return done();
  setHomeKey('', function (k) {
    if (!k || !k.ok) {
      console.error('home: the Home key still opens the old Glasshouse Home app');
      return cb(false);
    }
    done();
  });
}

/*
 * The old app, once nothing has it open. After a cold start the TV could have
 * opened it through its input app (com.webos.app.inputcommon), which sam then
 * names as its process and cannot close, and a removal waits on "app closing"
 * with the app locked until the TV restarts (a G3, webOS 9.2).
 */
function refreshApp() {
  if (!isStandalone() || !installFn) return;
  appRefreshPending = true;
  tryRefreshApp();
}

/* Another size to draw apps at (lib/appsize): the app installed again, or the
 * copy laid over LG's Home written again for the TV's next start. */
function appSizeChanged() {
  if (isStandalone()) return refreshApp();
  if (!takeover.mounted()) return;
  takeover.stage();
}

function tryRefreshApp() {
  if (!appRefreshPending || appRefreshing) return;
  clearTimeout(appRefreshTimer);
  appRefreshing = true;
  luna('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
    if (!fg || fg.appId === HOME_APP) {
      appRefreshing = false;
      appRefreshTimer = setTimeout(tryRefreshApp, appRefreshRetryMs);
      return;
    }
    installFn('refresh', function (r) {
      appRefreshing = false;
      appRefreshPending = false;
      if (r && r.refreshed && r.ok) {
        console.log('home: app refreshed to current release');
        // Its folder was replaced, the list for the next start with it.
        catalogueReply(function () {});
      }
      if (shouldPreloadHome() && homeRunning === false) scheduleHomePreload(homePreloadAfterCloseMs);
    });
  });
}

function tryRemoveLegacyApp() {
  if (isStandalone() || !legacyAppPending || legacyAppRemoving || !installFn) return;
  if (foreground === HOME_APP) return;
  legacyAppRemoving = true;
  appInstalled(function (installed) {
    if (installed !== true) {
      legacyAppRemoving = false;
      if (installed === false) legacyAppPending = false;
      return;
    }
    // Its appinfo keeps it running in the background, so on a G3 it stayed
    // until the TV restarted. Its page is closed through WebAppMgr, and the
    // removal still waits until sam no longer lists it.
    legacyAppRunning(function (running) {
      if (running !== true) return removeIfStopped(running);
      luna('com.palm.webappmanager/killApp', { appId: HOME_APP }, function () {
        legacyAppRunning(removeIfStopped);
      });
    });
  });
}

function removeIfStopped(running) {
  if (running !== false) {
    legacyAppRemoving = false;
    return;
  }
  removeLegacyApp(function () { legacyAppRemoving = false; });
}

// true or false, or null where sam's list could not be read.
function legacyAppRunning(cb) {
  luna('com.webos.applicationManager/running', {}, function (r) {
    var list = r && isArray(r.running) ? r.running : null;
    if (!list) return cb(null);
    cb(list.some(function (a) { return a && a.id === HOME_APP; }));
  });
}

function removeLegacyApp(cb) {
  if (!installFn) return cb();
  appInstalled(function (installed) {
    if (installed !== true) return cb();
    installFn('remove', function () {
      appInstalled(function (now) {
        if (now === false) {
          legacyAppPending = false;
          console.log('home: the old Glasshouse Home app removed');
        }
        cb();
      });
    });
  });
}

// ---------------------------------------------------------------- the view

function viewInFront() {
  var homeId = isStandalone() ? HOME_APP : LG_HOME;
  return foreground === homeId && !escaped && readConfig().enabled && isHomeInPlace();
}

// Home's muted wallpaper video is not watched content: let the TV's screen
// saver take over from Home when idle, then play the same playlist there.
function videoBackgroundActive() {
  return viewInFront() && config.wallAnim === 'off' && wallpapers.status().choice === 'video';
}

function stopBeatWatch() {
  if (beatTimer) clearTimeout(beatTimer);
  beatTimer = null;
}

function watchBeat(ms, coveredBy) {
  stopBeatWatch();
  var setAt = nowMs();
  beatTimer = setTimeout(function () {
    beatTimer = null;
    // Switched off into standby the view stops beating; nothing is on screen to replace.
    if (!viewInFront() || !powerActive) return;
    /*
     * Under the screen saver the view can stop beating altogether: a C2
     * (webOS 10.3.1) went quiet within seconds of it starting, and LG's Home,
     * opened in its place, ended the screen saver (#1605). That is no hang.
     * The check waits on, and the screen saver's end gives the view a first
     * beat's wait, which still catches a view that did hang (#1549).
     */
    if (viewCovered()) return watchBeat(beatGraceMs);
    if (nowMs() - setAt > ms + BEAT_LATE_MS) {
      console.log('home: heartbeat check held up by a suspend; waiting for the view');
      return watchBeat(firstBeatGraceMs);
    }
    function hung() {
      console.error('home: the Glasshouse Home view is not answering');
      recoverView('view not answering', false);
    }
    if (webAppMgrRunning() !== true) return hung();
    var starting = launchedAt ? LAUNCH_GRACE_MS - (nowMs() - launchedAt) : 0;
    if (starting > 0) {
      console.log('home: the view is hidden for an app still starting; waiting for it');
      return watchBeat(starting, coveredBy);
    }
    var checkedAtBeat = beats;
    behindAnother(function (app) {
      if (!viewInFront() || !powerActive || beats !== checkedAtBeat) return;
      if (!app && coveredBy) {
        // Uncovered, the view is given a first beat's wait, as after the screen saver.
        console.log('home: ' + coveredBy + ' closed; waiting for the view');
        return watchBeat(firstBeatGraceMs);
      }
      if (!app) return hung();
      if (app !== coveredBy) console.log('home: the view is behind ' + app + ', not hung');
      // An overlay can close without sam changing the foreground app.
      watchBeat(beatGraceMs, app);
    });
  }, ms);
}

/*
 * The app whose window is in front where the view's is not, or null. A C1
 * (webOS 6.4.0) brought an app back from Recent apps without sam naming it in
 * front. A C3's Guide focuses livemenu's overlay while sam and the card list
 * still name Home, so its overlay must also be checked for focus. LG's own
 * alerts and overlays count too (lgCover).
 */
function behindAnother(cb) {
  var homeId = isStandalone() ? HOME_APP : LG_HOME;
  foregroundWindows(function (windows) {
    if (!windows) return cb(null);
    if (!windows.some(function (w) { return w && w.appId === homeId; })) {
      var other = windows.filter(function (w) { return w && w.appId && w.windowType === '_WEBOS_WINDOW_TYPE_CARD'; })[0];
      if (other) return cb(other.appId);
    }
    lgCover(windows, homeId, cb);
  });
}

/*
 * The app of an LG alert or focused overlay in front of the view, or null.
 * On a C2 (webOS 9.2.2) the microphone button, with LG's voice terms not
 * accepted, put up an alert (com.webos.app.alert) that ignored Back, and its
 * button opened the terms in an overlay (com.webos.app.firstuse-overlay). The
 * view under either sent no beat, and was not hung. An alert covers whether
 * or not it has focus; an overlay only with focus, as the volume bar and
 * other unfocused overlays leave the view drawn.
 */
function lgCover(windows, homeId, cb) {
  var alert = windows.filter(function (w) {
    return w && w.appId && w.appId !== homeId && w.windowType === '_WEBOS_WINDOW_TYPE_ALERT';
  })[0];
  if (alert) return cb(alert.appId);
  var overlays = windows.filter(function (w) {
    return w && w.appId && w.appId !== homeId && w.windowType === '_WEBOS_WINDOW_TYPE_OVERLAY';
  });
  if (!overlays.length) return cb(null);
  luna('com.webos.surfacemanager/getFocusedWindowInfo', {}, function (focus) {
    var focused = focus && focus.returnValue !== false && isArray(focus.focusedWindowInfo) ? focus.focusedWindowInfo : [];
    var overlay = overlays.filter(function (w) {
      return focused.some(function (f) { return f && f.appId === w.appId; });
    })[0];
    cb(overlay ? overlay.appId : null);
  });
}

// The windows surface-manager has in front, or null where they cannot be read.
function foregroundWindows(cb) {
  luna('com.webos.surfacemanager/getForegroundWindowInfo', {}, function (r) {
    cb(r && r.returnValue !== false && isArray(r.windows) ? r.windows : null);
  });
}

/*
 * Whether the view is covered: by the screen saver, or on webOS 4 by whatever
 * is in front of the standalone app. Covered, the page rests: on a B8 (4.4.3)
 * its drifting wallpaper kept the web app manager at 34% under the screen
 * saver, which got 2% and stuttered.
 */
/*
 * Whether the remote's wheel, as remotebuttons reads it, goes to the page
 * (/api/home/wheel). To Home's view, which opens the stream only where the
 * browser's own wheel events do not serve: with the pointer off, in the
 * full-screen player and in a launcher that asked for the wheel. To the
 * Glasshouse IPTV app (com.tvweb.iptv) whatever the pointer: a B8 (webOS
 * 4.4.3) gave its page no wheel events while the pointer was hidden, so the
 * wheel did not move the guide there.
 */
function wheelActive() {
  if (!powerActive) return false;
  if (foreground === IPTV_APP) {
    return powerState !== 'Screen Saver' && !(screensaversModule && screensaversModule.launchedShowing());
  }
  return viewInFront() && !viewCovered();
}

function viewCovered(saverActive) {
  if (powerState === 'Screen Saver') return true;
  // The dashboard's manual start fallback launches the saver app directly.
  // On those TVs tvpower remains Active, so its state alone misses the cover.
  if (saverActive === undefined && screensaversModule) saverActive = screensaversModule.launchedShowing();
  if (saverActive) return true;
  return isStandalone() && !!foreground && foreground !== HOME_APP;
}

/*
 * How long the TV waits without a key before its idle screen saver, which the
 * view's video wallpaper stops just short of. Settings option.screenSaverTimer,
 * in minutes (3, 10, 20 or 30, set in LG's menu: a C5 and a G3, webOS 10.3).
 * null where the TV has no such setting (a CX keeps its time in configd),
 * and the view then keeps its own.
 */
var saverIdleMs = null, saverTimerReadAt = 0;
var SAVER_TIMER_READ_MS = 60000;
function checkSaverTimer() {
  var now = nowMs();
  if (saverTimerReadAt && now - saverTimerReadAt < SAVER_TIMER_READ_MS) return;
  saverTimerReadAt = now;
  luna(SETTINGS + 'getSystemSettings', { category: 'option', keys: ['screenSaverTimer'] }, function (r) {
    var minutes = r && r.returnValue !== false && r.settings ? parseInt(r.settings.screenSaverTimer, 10) : NaN;
    saverIdleMs = minutes > 0 ? minutes * 60000 : null;
  });
}

/*
 * The view's video wallpaper let go at the TV's screen saver time. The TV's
 * own timer does not run while a video plays: on a G3 (webOS 10.3) with it at
 * 10 minutes, no screen saver came in over a minute after the video stopped
 * at 10. So it is started here, as the dashboard's Start screen saver does.
 */
function startIdleSaver(cb) {
  if (!screensaversModule || !viewInFront() || powerState !== 'Active') return cb({ ok: false });
  console.log('home: the video background stopped at the TV\'s screen saver time; starting the screen saver');
  screensaversModule.trigger(function (r) { cb({ ok: !!(r && r.ok) }); }, true);
}

/*
 * Whether Home's video wallpaper reaches the screen. Reloaded as the screen
 * saver closed, its <video> went on playing with nothing on the main video
 * output (G3, webOS 10.3: videooutput listed no Home client until it was
 * loaded again). null where unknown or not wanted.
 */
var wallVideoOnScreen = null;
function checkWallVideoOutput() {
  if (!lunaFn || !videoBackgroundActive()) { wallVideoOnScreen = null; return; }
  lunaFn('com.webos.service.videooutput/getStatus', {}, function (r) {
    var sinks = r && Array.isArray(r.video) ? r.video : null;
    wallVideoOnScreen = sinks ? sinks.some(function (v) {
      return !!v && v.sink === 'MAIN' && v.connected === true && v.connectedSource === 'VDEC' &&
        (v.appId === HOME_APP || v.appId === LG_HOME);
    }) : null;
  });
}

// The luna-send children started since the last traced beat, by URI.
function logLunaSinceBeat() {
  if (!lunaStatsFn) return;
  var now = lunaStatsFn(), before = lunaStatsAtBeat;
  lunaStatsAtBeat = now;
  if (!before) return;
  var out = {};
  ['calls', 'subscriptions'].forEach(function (kind) {
    Object.keys(now[kind]).forEach(function (uri) {
      var n = now[kind][uri] - (before[kind][uri] || 0);
      if (n) out[(kind === 'subscriptions' ? 'sub ' : '') + uri] = n;
    });
  });
  console.log('home: luna ' + JSON.stringify(out));
}

// What tells a page left open to load again: a new release, or another language chosen on the TV app.
function pageBuild() { return buildId + (clock.language() ? '/' + clock.language() : ''); }

function beat(body) {
  if (body && body.iptvApp === true) {
    var iptvSaver = powerState === 'Screen Saver' || !!(screensaversModule && screensaversModule.launchedShowing());
    var iptvInFront = foreground === IPTV_APP;
    if (iptvModule && typeof body.iptv === 'boolean') iptvModule.front(body.iptv && iptvInFront);
    return { ok: true, enabled: true, standalone: true, front: iptvInFront,
             covered: iptvSaver || (!!foreground && foreground !== IPTV_APP),
             saver: iptvSaver, build: pageBuild(), layoutVersion: layoutVersion(),
             sleeps: sleeps, screenOff: !powerActive };
  }
  lastBeatAt = nowMs();
  if (body && body.perf && typeof body.perf === 'object') {
    console.log('home: frames ' + JSON.stringify(body.perf));
    logLunaSinceBeat();
  } else lunaStatsAtBeat = null;
  if (body && body.boot && typeof body.boot === 'object') console.log('home: boot ' + JSON.stringify(body.boot));
  if (body && typeof body.focused === 'boolean') {
    viewFocus = { focused: body.focused, visible: String(body.visible || ''), at: lastBeatAt };
  }
  // Whether IPTV is in front, its guide or a player: Home Assistant's media player shows IPTV then.
  if (iptvModule && body && typeof body.iptv === 'boolean') iptvModule.front(body.iptv && viewInFront());
  if (body && typeof body.iptv === 'boolean' && body.iptv !== tvUp) {
    tvUp = body.iptv;
    if (opensBar()) onTvUpFn();
  }
  beats++;
  if (viewInFront()) watchBeat(beatGraceMs);
  // Not viewInFront(): where sam runs the start copy (webOS 11) nothing is
  // mounted, and the lines would stay as first read.
  if (foreground === (isStandalone() ? HOME_APP : LG_HOME) && !escaped && readConfig().enabled) {
    refreshEntityInfo();
    refreshNews();
  }
  var saver = powerState === 'Screen Saver' || !!(screensaversModule && screensaversModule.launchedShowing());
  var guideFrom;
  if (body && body.nativeGuide === true && parseInt(webosVersion, 10) >= 11) {
    // The native key handler passes a fixed launch parameter. Its heartbeat
    // can arrive before the foreground subscription reports Home.
    if (names.GUIDE_RETURN_APPS.indexOf(foreground) !== -1) {
      guideFrom = foreground;
      nativeGuideOrigin = { id: foreground, at: lastBeatAt, consumed: true };
    } else {
      if (nativeGuideOrigin && !nativeGuideOrigin.consumed && lastBeatAt - nativeGuideOrigin.at < NATIVE_GUIDE_ORIGIN_MS) guideFrom = nativeGuideOrigin.id;
      nativeGuideOrigin = null;
    }
  }
  // As last seen: the reply does not wait for videooutput.
  var onScreen = wallVideoOnScreen;
  checkWallVideoOutput();
  checkSaverTimer();
  return { ok: true, guideFrom: guideFrom, wallVideoOnScreen: onScreen, saverIdleMs: saverIdleMs, enabled: readConfig().enabled, standalone: isStandalone(), covered: viewCovered(saver), saver: saver,
           build: pageBuild(), wheelDirection: config.wheelDirection, wallpapers: wallpapers.status(),
           layoutVersion: layoutVersion(), sleeps: sleeps, screenOff: !powerActive, trace: fs.existsSync(traceFile()), reload: traceReloadAsked() || undefined, probe: traceProbe(),
           // So a push shows within a heartbeat rather than at the next poll.
           weather: currentWeather(), remoteBattery: remoteBatteryBadge(), info: currentInfo(), board: currentBoard(), news: currentNews() };
}

/*
 * The remote's battery as the view's badge shows it, or null to hide it:
 * switched off, not yet read, or not low in 'low'. A remote that gives only a
 * step is shown by it (step), not by the percentage standing in for it. The
 * level is what lib/remotebattery last read, so this reads no Bluetooth of its own.
 */
function remoteBatteryBadge() {
  var choice = readConfig().remoteBattery;
  if (choice === 'off') return null;
  var b = remoteBatteryFn();
  var level = b && b.level;
  if (typeof level !== 'number' || !isFinite(level) || level < 0 || level > 100) return null;
  var step = REMOTE_BATTERY_STEPS.indexOf(b.step) !== -1 ? b.step : null;
  var low = step ? step === 'low' : level <= REMOTE_BATTERY_LOW;
  if (choice === 'low' && !low) return null;
  return step ? { level: null, step: step, low: low } : { level: Math.round(level), step: null, low: low };
}

// Whether the badge could ever show: a remote is paired and its battery read
// has not given up as unsupported. The dashboards offer the setting only then.
function remoteBatteryAvailable() {
  var b = remoteBatteryFn();
  return !!b && b.status !== 'unsupported';
}

/*
 * Glasshouse Bar opened over LG's Home on webOS 11: the compositor keeps LG's
 * Home drawn under the bar's transparent window, where webOS 5 sends it behind.
 * Closing it does not hold, sam opens it again within a second, so the bar
 * draws a black backdrop over it.
 */
var BAR_APP = 'com.tvweb.homebar';
var lgHomeUnderBarFn = function () { return false; };
// Closes Glasshouse Bar where it is on screen (lib/barpress.js dismiss).
var dismissBarFn = function (cb) { cb(); };
var barFromLgHome = false;
/*
 * Whether LG's Home is under the bar that has opened, and stays drawn there.
 * An overlay window may not take the front from LG's Home in sam's view, so
 * the front is not relied on alone.
 */
function barOpened() {
  if (!lgHomeUnderBarFn() || viewInFront() || readConfig().enabled) return false;
  return foreground === LG_HOME || (foreground === BAR_APP && barFromLgHome);
}

function isLgHome(id) { return id === LG_HOME || id === LG_FULLHOME; }

/*
 * On webOS 5 and 6 the TV's Home is still LG's, and with auto launch on bootd
 * opens it at a wake from Quick Start+ where it does not go back to the last
 * input (a C1 on 6.5.3; a 50NANO776PA on 6.4.0 went back to HDMI 3, with a
 * Chromecast, and not to HDMI 1). It comes to the front before the screen is
 * reported on, so the cover for LG's Home opened on its own (foregroundChanged)
 * does not see it, and it stayed until Home was pressed (#1592). After a wake
 * it counts as the input Glasshouse Home is opened over.
 */
function lgHomeAtWake(id) { return lgHomeOpensOnClose() && isLgHome(id); }

/*
 * What a wake opens Glasshouse Home over: the input in front, or LG's Home.
 * getForegroundAppInfo did not name LG's Home on the 50NANO776PA, and kept
 * naming the app or input before it, while sam's life events did (lifeFront).
 */
function wakeFront() {
  if (lgHomeAtWake(lifeFront)) return lifeFront;
  return isInputApp(foreground) ? foreground : '';
}

/*
 * Where Glasshouse Home is an app of its own and the TV puts the last input
 * back at a wake (webOS 2 to 4), the app named in front as the wake begins can
 * be Home from before the switch-off: on a B7 (webOS 3.5) the wake was decided
 * 1 ms in, with Home still named, and the TV then showed HDMI 1 (#2138). The
 * wake waits for the input the TV puts back, as for one named at once. Home
 * opened from a tile since standby still skips it.
 */
function homeFrontStaleAtWake() {
  return isStandalone() && !lgHomeOpensOnClose();
}

function wakeAfter(request, ms) {
  clearTimeout(wakeTimer);
  wakeTimer = setTimeout(request.settle, ms);
}

/*
 * What comes to the front while a wake waits. LG's Home is covered sooner
 * than an input (LG_HOME_WAKE_MS). An input after it takes its place, with the
 * full wait, as bootd or eim may put the input there yet; anything else ends
 * the wait.
 */
function wakeSeen(id) {
  var request = wakeRequest;
  if (!request || !id || !request.settle) return;
  if (lgHomeAtWake(id)) {
    request.input = id;
    if (!request.sooner && wakeTimer) {
      request.sooner = true;
      wakeAfter(request, lgHomeWakeMs);
    }
    return;
  }
  if (isInputApp(id) && (!request.input || lgHomeAtWake(request.input))) {
    request.input = id;
    if (request.sooner && wakeTimer) {
      request.sooner = false;
      wakeAfter(request, wakeSettleMs);
    }
    return;
  }
  if (request.input !== id) cancelWake('foreground changed');
}

/*
 * The IPTV app closes itself once another app covers it, except on webOS 2,
 * whose browser holds a covered page still: there the page kept its memory
 * (85 MB on a 55EG910V, 2.2.3) until it was opened again, so it is closed from here.
 */
var IPTV_CLOSE_MS = 30000, iptvCloseMs = IPTV_CLOSE_MS;
var iptvCloseTimer = null;
function closeCoveredIptv(was) {
  if (!/^2\./.test(String(webosVersion || ''))) return;
  if (foreground === IPTV_APP) { clearTimeout(iptvCloseTimer); iptvCloseTimer = null; return; }
  if (was !== IPTV_APP) return;
  clearTimeout(iptvCloseTimer);
  iptvCloseTimer = setTimeout(function closeIt() {
    // Under the screen saver it is still what is being watched.
    if (foreground === 'com.webos.app.screensaver' || powerState === 'Screen Saver') {
      iptvCloseTimer = setTimeout(closeIt, iptvCloseMs);
      return;
    }
    iptvCloseTimer = null;
    if (foreground !== IPTV_APP) luna('com.webos.applicationManager/closeByAppId', { id: IPTV_APP }, function () {});
  }, iptvCloseMs);
}

/*
 * The IPTV channel watched last, or null, and at: since when the viewer has it,
 * to compare with cardTimes. Home plays a channel without a change of app, so
 * that is when it came up. One watched in Glasshouse IPTV ran while that app
 * was in front: with no other app since, it is the latest there is.
 */
function channelLast() {
  var last = iptvModule && iptvModule.lastOnScreen && iptvModule.channelCard ? iptvModule.lastOnScreen() : null;
  if (!last || readConfig().excludedRecents.indexOf(IPTV_APP) !== -1) return null;
  var card = iptvModule.channelCard(last.id);
  if (!card) return null;
  var now = nowMs();
  var inApp = lastCard === IPTV_APP && now - last.stoppedAgo >= cardTimes[IPTV_APP];
  card.at = inApp ? now : now - last.shownAgo;
  return card;
}

function foregroundChanged(id) {
  var was = foreground;
  foreground = id;
  if (id === HOME_APP) runningApps.resetPreload(HOME_APP);
  if (id !== was) {
    closeCoveredIptv(was);
    var consumed = nativeGuideOrigin && nativeGuideOrigin.consumed && nativeGuideOrigin.id === was &&
      nowMs() - nativeGuideOrigin.at < NATIVE_GUIDE_ORIGIN_MS;
    nativeGuideOrigin = id === LG_HOME && !consumed && names.GUIDE_RETURN_APPS.indexOf(was) !== -1
      ? { id: was, at: nowMs(), consumed: false } : null;
  }
  iptvStart.foreground(id);
  if (was === LIVE_TV || id === LIVE_TV) liveTvAt = nowMs();
  if (id && id !== LIVE_TV && id !== IPTV_APP && !SKIP_CARD_APPS[id] && !OVER_LIVE_TV[id]) liveTvAt = 0;
  if (id !== was) watchNothingInFront();
  if (id && id !== was && !SKIP_CARD_APPS[id]) cardTimes[id] = nowMs();
  if (id === BAR_APP) barFromLgHome = was === LG_HOME || (was === BAR_APP && barFromLgHome);
  var homeId = isStandalone() ? HOME_APP : LG_HOME;
  if (wakeReopen) reopenAfterWake(was, id);
  if (id && id !== homeId && id !== was) otherOpenedAt = nowMs();
  // Leaving Glasshouse Home for an input is the owner's move, not a boot input
  // (except on webOS 5/6 when LG's Home is what the wake is waiting to cover,
  // and getForegroundAppInfo kept naming Glasshouse Home from before standby).
  if (id !== was) {
    if (was === homeId && !(wakeRequest && (lgHomeAtWake(wakeRequest.input) ||
        (wakeRequest.homeAtWake && !wakeRequest.input)))) cancelWake('left Home');
    else wakeSeen(id);
  }
  if (legacyAppPending) tryRemoveLegacyApp();
  if (appRefreshPending && id !== HOME_APP) tryRefreshApp();
  var settings = readConfig();
  // Home and overlays can appear between two sources. Keep only the last
  // distinct card in memory, even when the owner uses a different launcher.
  if (id && id !== lastCard && !SKIP_CARD_APPS[id]) {
    previousCard = settings.inputBarPrevious ? lastCard : '';
    lastCard = id;
  }
  // Once Home is in front the app it replaced is a background card.
  if (id === homeId || (id && !SKIP_CARD_APPS[id])) {
    appSwitcher.note(id === homeId ? '' : id, settings.enabled);
  }
  if (iptvModule && was === IPTV_APP && id !== IPTV_APP && !viewInFront()) iptvModule.front(false);
  if (id !== HOME_APP && id !== LG_HOME && id !== homeInput.APP && id) lastSource = { appId: id, at: nowMs() };
  // Live TV left, even with Glasshouse Home off: its channel may have changed,
  // unless it was followed there. Opened again, it is followed afresh.
  if (was === LIVE_TV && id !== LIVE_TV) {
    followLiveChannel(false);
    if (!lastChannel || !lastChannel.followed) lastChannel = null;
    lastChannelGen++;
    channelChangedFn();
  }
  if (id === LIVE_TV && was !== LIVE_TV && lastChannel) lastChannel = { id: lastChannel.id };
  // With Home off too where the guide has the TV's own channels, to open on the one being watched, and for Home Assistant.
  if (id === LIVE_TV && (settings.enabled || (iptvModule && iptvModule.tunerOn && iptvModule.tunerOn()) || channelWantedFn())) followLiveChannel(true);
  if (!settings.enabled) return;
  noteForeground(was, id);
  if (id === homeId) {
    if (isStandalone()) escaped = false;
    if (was !== homeId && viewInFront() && powerActive) watchBeat(firstBeatGraceMs);
    return;
  }
  stopBeatWatch();
  // LG's Home opened by the TV itself, not by one of the ways back to it,
  // which set escaped: Glasshouse Home is opened over it, as Home would.
  if (isStandalone() && lgHomeOpensOnClose() && !escaped && powerActive && isLgHome(id)) {
    clearTimeout(coverTimer);
    coverTimer = setTimeout(function () {
      coverTimer = null;
      if (!isLgHome(foreground) || escaped || !powerActive || !readConfig().enabled) return;
      console.log('home: LG\'s Home opened on its own (from ' + (was || 'nothing') + '); opening Glasshouse Home');
      launch(HOME_APP, null, function (r) {
        if (!r || !r.ok) console.error('home: could not open Glasshouse Home over LG\'s Home');
      });
    }, lgHomeSettleMs);
    return;
  }
  // sam names nothing in front for a moment between apps.
  if (!id || !escaped) return;
  // webOS 4: LG's ribbon opens over the view, so anything opened from it
  // comes after the view; Glasshouse Home has the Home key again.
  if (isStandalone()) {
    // webOS 5 and 6: LG's Home itself in front is the trip there, not an app after it.
    if (lgHomeOpensOnClose() && (id === LG_HOME || id === LG_FULLHOME)) return;
    escaped = false;
    setHomeKey(HOME_APP, function () {});
    return;
  }
  var reopen = escapeReopen;
  escapeReopen = null;
  if (reopen && nowMs() <= reopen.until) {
    console.log('home: opening LG\'s Home again, ' + id + ' took the screen back after sam restarted');
    return launch(LG_HOME, null, function (res) {
      if (!res.ok) console.error('home: could not open LG\'s Home again');
    });
  }
  escaped = false;
  switchTo(true, function (r) {
    if (!r.ok) console.error('home: could not take LG\'s Home\'s place again: ' + r.error);
  });
}

/*
 * Whether the Home key opens Glasshouse Bar over an app, an input or TV & Radio
 * (lib/remotekeys.js). Not while LG's Home, opened from here, is what an app of
 * its own has the key open.
 */
function opensBar() {
  var c = config || readConfig();
  return !!c.enabled && c.homeOpensBar === true && !(escaped && isStandalone());
}

// Glasshouse Home's app, for the Bar to go on to, where a Home press now opens the Bar; '' where it does not.
function barHome() {
  return opensBar() && (showsTv() || (!viewInFront() && !isLgHome(foreground))) ? (isStandalone() ? HOME_APP : LG_HOME) : '';
}

// Glasshouse Home's app id whenever Home button opens Glasshouse Bar is on, '' otherwise.
function barHomeTarget() {
  return opensBar() ? (isStandalone() ? HOME_APP : LG_HOME) : '';
}

// Glasshouse Home is in front with its guide or a channel up, where a Home press opens the Bar too.
function showsTv() { return tvUp && viewInFront(); }

// The remote's Home button, as remotebuttons or homerelay report it: held, LG's Home.
function homeKey(down, from) {
  var wasHeld = !holdTimer && homeDownAt && nowMs() - homeDownAt >= holdMs;
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = null;
  if (!lunaFn) {
    if (down) pressedEarly = true;
    return;
  }
  if (!readConfig().enabled) return;
  if (!down) {
    /*
     * A short press on LG's Home, opened by one of the ways back to it: the TV
     * opens LG's Home again, which changes nothing in front. Stopping LG's
     * Home once the view has its place makes the TV open the view.
     */
    var shortPress = homeDownAt && !wasHeld;
    var endedSaver = homeDownInSaver || (saverEndedAt > 0 && homeDownAt > 0 && saverEndedAt >= homeDownAt - SAVER_PRESS_MS);
    homeDownAt = 0;
    homeDownInSaver = false;
    if (shortPress && endedSaver) {
      console.log('home: the Home press ended the screen saver; the TV opens nothing for it');
      return;
    }
    if (shortPress && escaped) {
      escaped = false;
      if (opensBar()) dismissBarFn(function () {});
      if (isStandalone()) {
        setHomeKey(HOME_APP, function () {
          launch(HOME_APP, null, function () {});
        });
      } else if (foreground === LG_HOME) {
        switchTo(true, function () {});
      }
    } else if (shortPress && !escaped && homeKeyRead()) {
      console.log('home: the Home button was pressed; opening Glasshouse Home');
      launch(HOME_APP, null, function (r) {
        if (!r || !r.ok) console.error('home: could not open Glasshouse Home from the Home button');
      });
    } else if (shortPress && !escaped && isHomeInPlace() && (homeDownOnView || !opensBar())) {
      // Elsewhere the press may have opened Glasshouse Bar: a view that does not open is not missing then.
      /*
       * Pressed with the view already in front, the TV does nothing: on a C2
       * (webOS 9.2.2) surface-manager logged the key and launched nothing,
       * so the folder, guide or a playing channel stayed open (#1254). A
       * launch reaches the page as a relaunch, which closes them. webOS 4's
       * key filter launches the view on every press already.
       */
      if (!isStandalone() && foreground === LG_HOME) launch(LG_HOME, null, function () {});
      watchOpen(false, OPEN_GRACE_MS);
    }
    return;
  }
  homeDownAt = nowMs();
  homeDownOnView = viewInFront() && !(opensBar() && tvUp);
  homeDownFromRelay = from === 'relay';
  homeDownInSaver = powerState === 'Screen Saver';
  if (escaped) return;
  function held() {
    holdTimer = null;
    if (lgHomeHidden()) return console.log('home: Home held; LG\'s Home is hidden');
    // The press itself may have opened the Bar, which would stay over LG's Home.
    if (opensBar()) return dismissBarFn(function () { toLgHome('Home held'); });
    toLgHome('Home held');
  }
  // As for Glasshouse Bar (lib/homebar.js): a server busy for longer than holdMs
  // gets to this timer before a release that has long been sent.
  holdTimer = setTimeout(homeDownFromRelay ? function () { holdTimer = setTimeout(held, LATE_RELEASE_MS); } : held, holdMs);
}

/*
 * The input taking the screen back from Home right after a wake opened it (eim
 * launching it again) is answered once by opening Home again. Anything else in
 * front, or the time gone, ends the wait.
 */
function reopenAfterWake(was, id) {
  var reopen = wakeReopen;
  var homeId = isStandalone() ? HOME_APP : LG_HOME;
  if (nowMs() > reopen.until || (id && id !== homeId && id !== reopen.input)) {
    wakeReopen = null;
    return;
  }
  if (id !== reopen.input || was !== homeId) return;
  wakeReopen = null;
  var current = readConfig();
  if (!current.enabled || escaped || !powerActive || !isHomeInPlace()) return;
  console.log('home: opening Glasshouse Home again, ' + id + ' took the screen back after the wake');
  launch(homeId, null, function (res) {
    if (!res.ok) console.error('home: could not open Glasshouse Home again after the wake');
  });
}

/*
 * After a short Home press the view beats at once, opened or relaunched. sam
 * is no witness: with WebAppMgr stopped it kept naming the view in front
 * though nothing was drawn (a G4, webOS 11.2.0). Something else opened since
 * ends the watch: on a C2 (webOS 9.2.2) the view opened an input 2 s after a
 * press, and hidden before its next 5 s beat, sent none, so LG's Home opened
 * over the input 18 s later.
 */
function watchOpen(retried, ms) {
  stopOpenWatch();
  var initialForeground = foreground;
  var gen = openGen, beatsBefore = beats, since = nowMs(), coveredBy = null;
  var homeId = isStandalone() ? HOME_APP : LG_HOME;
  function stale() {
    return gen !== openGen || beats > beatsBefore || escaped || !powerActive || !readConfig().enabled;
  }
  function check(wait) {
    openTimer = setTimeout(function () {
      openTimer = null;
      if (stale()) return;
      if (otherOpenedAt > since && foreground !== homeId) return;
      var left = slowOpenMs - (nowMs() - since);
      if (!retried && left > 0 && webAppMgrRunning() !== false) return check(left);
      /*
       * LG's alert or overlay over the view holds its beats, and it is not
       * hung: the watch waits while one is up, and gives the view a first
       * beat's wait once it goes.
       */
      lgCovering(function (app, windows) {
        if (stale()) return;
        if (app) {
          if (coveredBy !== app) console.log('home: Glasshouse Home is behind ' + app + '; waiting for it to close');
          coveredBy = app;
          return check(beatGraceMs);
        }
        if (coveredBy) {
          console.log('home: ' + coveredBy + ' closed; waiting for Glasshouse Home');
          return watchOpen(retried, firstBeatGraceMs);
        }
        var now = nowMs();
        var running = webAppMgrRunning();
        // A window may still be listed after its page stops answering. Keep
        // only identifiers and types, never titles or launch parameters.
        console.warn('home: open timeout ' + JSON.stringify({
          elapsedMs: now - since,
          retried: retried,
          initialForeground: initialForeground,
          foreground: foreground,
          windows: windows && windows.filter(Boolean).map(function (w) {
            return { appId: w.appId, windowType: w.windowType };
          }),
          lastBeatAgoMs: lastBeatAt ? now - lastBeatAt : null,
          webAppMgrRunning: running
        }));
        recoverView('Glasshouse Home did not open', retried, running);
      });
    }, wait);
  }
  check(ms);
}

// lgCover for the windows in front now.
function lgCovering(cb) {
  var homeId = isStandalone() ? HOME_APP : LG_HOME;
  foregroundWindows(function (windows) {
    if (!windows) return cb(null, null);
    lgCover(windows, homeId, function (app) { cb(app, windows); });
  });
}

/*
 * A view that did not open or stopped beating. With WebAppMgr not running,
 * neither the view nor LG's Home drew (a G4, webOS 11.2.0), so WebAppMgr is
 * started and the view opened once more; otherwise, or after that, LG's Home
 * has the place.
 */
function recoverView(why, retried, running) {
  if (recovering) return;
  if (lgHomeHidden()) return reopenView(why);
  if (retried) return toLgHome(why);
  /*
   * webOS 4 has no WebAppMgr unit to start: sam starts it with the app. On a
   * B8 (4.4.3), the view not opening a minute after a boot was taken for that
   * and gave LG's ribbon the Home key. It is opened once more first.
   */
  if (isStandalone()) {
    recovering = true;
    console.error('home: ' + why + '; opening it again');
    /*
     * Closed first, so its page loads afresh: launched while running, the app
     * only comes to the front, and a custom launcher that went to another
     * site stayed there (a B8, 4.4.3). killApp closed it there; closeByAppId
     * leaves a web page in the background.
     */
    return luna('com.palm.webappmanager/killApp', { appId: HOME_APP }, function () {
      launch(HOME_APP, null, function () {
        recovering = false;
        stopBeatWatch();
        watchOpen(true, FIRST_BEAT_GRACE_MS);
      });
    });
  }
  if (running === undefined) running = webAppMgrRunning();
  if (running !== false) return toLgHome(why);
  recovering = true;
  console.error('home: ' + why + ': WebAppMgr is not running; starting it');
  startWebAppMgr(function (ok) {
    if (!ok) {
      recovering = false;
      return toLgHome('WebAppMgr would not start');
    }
    var homeId = isStandalone() ? HOME_APP : LG_HOME;
    launch(homeId, null, function () {
      recovering = false;
      // The page loads from cold, so its first beat is given the longer wait.
      stopBeatWatch();
      watchOpen(true, FIRST_BEAT_GRACE_MS);
    });
  });
}

/*
 * recoverView with LG's Home hidden: the view is closed and opened
 * afresh, WebAppMgr started first where it is not running. After
 * REOPEN_TRIES in a row the screen is left as it is until REOPEN_REST_MS has
 * passed without a failure, so a view that cannot load is not opened for ever.
 */
var REOPEN_TRIES = 3;
var REOPEN_REST_MS = 10 * 60 * 1000;
var reopenTries = 0, reopenFailedAt = 0;
function reopenView(why) {
  var now = nowMs();
  if (now - reopenFailedAt > REOPEN_REST_MS) reopenTries = 0;
  reopenFailedAt = now;
  if (reopenTries >= REOPEN_TRIES) {
    return console.error('home: ' + why + '; opened again ' + REOPEN_TRIES + ' times already, and LG\'s Home is hidden');
  }
  reopenTries++;
  recovering = true;
  console.error('home: ' + why + '; opening it again, try ' + reopenTries);
  function reopen() {
    luna('com.palm.webappmanager/killApp', { appId: LG_HOME }, function () {
      launch(LG_HOME, null, function () {
        recovering = false;
        stopBeatWatch();
        watchOpen(true, firstBeatGraceMs);
      });
    });
  }
  if (webAppMgrRunning() === false) return startWebAppMgr(reopen);
  reopen();
}

function stopOpenWatch() {
  openGen++;
  if (openTimer) clearTimeout(openTimer);
  openTimer = null;
}

// true or false, or null where the process list could not be read.
function webAppMgrRunning() {
  var pids;
  try { pids = fs.readdirSync(procDir); } catch (e) { return null; }
  return pids.some(function (d) {
    if (!/^\d+$/.test(d)) return false;
    try {
      var argv0 = fs.readFileSync(path.join(procDir, d, 'cmdline'), 'utf8').split('\0')[0];
      return path.basename(argv0) === WAM_EXE;
    } catch (e) { return false; }
  });
}

function startWebAppMgr(cb) {
  if (!systemctlPath) return cb(false);
  execFn(systemctlPath, ['start', WAM_UNIT], { timeout: 10000 }, function (err) {
    cb(!err && webAppMgrRunning() === true);
  });
}

function logSkippedWake(request, why) {
  console.log('home: wake skipped ' + JSON.stringify({
    why: why, elapsedMs: nowMs() - request.start, initialForeground: request.initialForeground,
    foreground: foreground, input: request.input, state: powerState,
    saverEndedAgoMs: request.saverEndedAgoMs, autoLaunch: request.autoLaunch, reason: request.reason
  }));
}

function cancelWake(why) {
  if (why && wakeRequest) logSkippedWake(wakeRequest, why);
  if (wakeTimer) clearTimeout(wakeTimer);
  wakeTimer = null;
  wakeRequest = null;
  wakeReopen = null;
  // A close started for this wake must not open Home after the wake is over.
  wakeOpen = null;
}

/*
 * Whether the owner has LG's Home open at power-on: auto launch held off for
 * them, or, where it is not held, LG's own value.
 */
function homeAtPowerOn(cb) {
  if (readConfig().lgAutoLaunch === 'on') return cb(true);
  readSettings(['homeAutoLaunch'], function (s) {
    var value = s && typeof s.homeAutoLaunch === 'string' ? s.homeAutoLaunch : '';
    if (value) return cb(value === 'on', false);
    ownsPowerOnChoice(function (own) {
      if (!own) console.error('home: could not read LG\'s Home auto launch after the wake');
      cb(false, !own);   // the choice kept here was on above, or is off
    });
  });
}

/*
 * Wake-on-LAN opens Home, as the remote's power key does, while Glasshouse Home
 * is on in LG's Home's place and the owner has Home open at power-on
 * (lib/bootwake) and does not start on Glasshouse IPTV; otherwise bootd has
 * LG's config. From the next boot.
 */
function syncWakeHome(cb) {
  cb = cb || function () {};
  function apply(appId) {
    var r = bootwake.sync(appId);
    if (r === 'written') console.log('home: Wake-on-LAN opens Home from the next start');
    else if (r === 'removed') console.log('home: Wake-on-LAN opens what LG chooses from the next start');
    else if (r === 'kept') console.log('home: bootd has a config of its own in /var/luna/preferences; left as it is');
    cb();
  }
  if (isStandalone() || !readConfig().enabled || startsOnIptv()) return apply(null);
  homeAtPowerOn(function (wanted, unreadable) { apply(readConfig().enabled && wanted ? LG_HOME : null); });
}

/*
 * Switched back on before the TV had powered off, it wakes from Active Standby
 * without a boot, so the boot hook does not run, and with auto launch held off
 * bootd opens the last input (a G3, webOS 9.2.2, off and on 6 s apart), as it
 * does with auto launch on and Quick Start+ on (a C4, webOS 10.3.1). Where the
 * owner has auto launch on, Glasshouse Home is opened over that input, as
 * bootd would have opened it. Where bootd opens Home itself, Home coming to
 * the front cancels this, and an open that still goes out finds it there. On
 * webOS 5 and 6 the Home bootd opens is LG's, and Glasshouse Home is opened
 * over it as over an input (lgHomeAtWake). With Start on Glasshouse IPTV no
 * input is covered, as the TV opens IPTV over it.
 */
function powerStateChanged(raw) {
  var was = powerState;
  powerState = String(raw || '');
  if (was === powerState) return;
  if (powerState === 'Screen Saver') stopHomePreload();
  if (was === 'Screen Saver') {
    saverEndedAt = nowMs();
    /*
     * The view can be slow to beat as the screen saver ends: a G5 (webOS
     * 11.2.0), short of memory with the live preview always on, missed one
     * and LG's Home took over (#1549). It is given the wait of a first beat.
     */
    if (viewInFront() && powerActive && beatTimer) watchBeat(firstBeatGraceMs);
    if (homeRunning === false && shouldPreloadHome()) scheduleHomePreload(homePreloadAfterCloseMs);
  }
  cancelWake('power state changed');
  if (!names.powerState(powerState).systemOn) {
    viewOpenedSinceStandby = false;
    iptvReturn.forget();
  }
  syncLastInput();
  if (was === null || names.powerState(was).systemOn || !names.powerState(powerState).systemOn) return;
  if (!readConfig().enabled) return;
  // Home already in front (with no LG Home to cover on webOS 5/6), or a tile
  // already opened from it while waking (#2004): do not arm a wake open, or
  // leaving Home for Live TV / HDMI within WAKE_SETTLE_MS would be mistaken
  // for a boot input and reopen Home over it.
  var homeId = isStandalone() ? HOME_APP : LG_HOME;
  var over = wakeFront();
  var start = nowMs();
  var request = {
    input: over, initialForeground: foreground, start: start,
    saverEndedAgoMs: saverEndedAt ? start - saverEndedAt : null,
    autoLaunch: null, reason: null
  };
  if (viewOpenedSinceStandby) return logSkippedWake(request, 'tile already opened');
  if (!over && foreground === homeId) {
    if (!homeFrontStaleAtWake()) return logSkippedWake(request, 'Home already in front');
    request.homeAtWake = true;
  }
  wakeRequest = request;
  function canOpen() {
    if (wakeRequest !== request) return false;
    var why = !readConfig().enabled ? 'Home disabled' :
      !names.powerState(powerState).systemOn ? 'TV off' :
      !powerActive ? 'screen off' : escaped ? 'LG Home requested' :
      !isHomeInPlace() ? 'Home unavailable' :
      startsOnIptv() && !lgHomeAtWake(request.input) ? 'starts on Glasshouse IPTV' :
      !request.input ? (request.homeAtWake ? 'Home already in front' : 'no input') :
      wakeFront() !== request.input ? 'input changed' : '';
    if (why) cancelWake(why);
    return !why;
  }
  request.settle = function () {
    wakeTimer = null;
    // LG's Home covered sooner while the screen is still reported off: the
    // rest of the wait is given once.
    if (request.sooner && !request.waited && !powerActive && wakeRequest === request) {
      request.waited = true;
      wakeAfter(request, Math.max(wakeSettleMs - lgHomeWakeMs, 0));
      return;
    }
    if (!canOpen()) return;
    homeAtPowerOn(function (wanted, unreadable) {
      if (wakeRequest !== request) return;
      request.autoLaunch = unreadable ? null : wanted;
      if (!wanted) return cancelWake(unreadable ? 'auto launch unreadable' : 'auto launch off');
      if (!canOpen()) return;
      luna('com.webos.service.tvpower/power/getPowerOnReason', {}, function (r) {
        if (wakeRequest !== request) return;
        var reason = r && typeof r.reason === 'string' ? r.reason : '';
        request.reason = reason;
        if (FULL_HOME_REASONS.indexOf(reason) === -1) return cancelWake('power-on reason');
        if (!canOpen()) return;
        var homeId = isStandalone() ? HOME_APP : LG_HOME;
        var over = request.input;
        cancelWake();
        console.log('home: opening Glasshouse Home over ' + over + ' after a wake by ' + reason);
        // Set after cancelWake, which drops a close still in flight.
        var mine = wakeOpen = { over: over };
        function opened(res) {
          if (!res.ok) return console.error('home: could not open Glasshouse Home after the wake');
          wakeReopen = { input: over, until: nowMs() + WAKE_REOPEN_MS };
          watchStart('after the wake', beats, nowMs());
        }
        function openNow() {
          if (wakeOpen !== mine) return;
          wakeOpen = null;
          launch(homeId, null, opened);
        }
        /*
         * The page that stayed through Active Standby keeps a video that
         * never plays again. On a CX (webOS 5.6.2) an IPTV stream then gave
         * up with no picture until killApp and a launch, which load a new
         * page. launch alone brings the old one forward. webOS 11 already
         * closes and opens the view after a wake. The close is asynchronous,
         * so a wake cancelled meanwhile does not open Home.
         */
        if (isStandalone() || flutterHome()) return openNow();
        luna('com.palm.webappmanager/killApp', { appId: homeId }, openNow);
      });
    });
  };
  wakeTimer = setTimeout(request.settle, wakeSettleMs);
  if (lgHomeAtWake(request.input)) wakeSeen(request.input);
}

function ensureWakeFocusApp() {
  if (wakeFocusAppFn) wakeFocusAppFn();
}

// The blank window tells the server whether it was shown before it closed.
// The blank window's page tells the server when its launch reaches it; one
// that never does by the close is logged then.
var wakeFocusSeen = true;
function wakeFocusReported() {
  wakeFocusSeen = true;
  console.log('home: the blank window after the wake was brought up');
}

function preloadWakeFocus() {
  if (!flutterHome() || !readConfig().enabled || readConfig().remoteWakeFix !== 'focus') return;
  luna('com.webos.applicationManager/launch', { id: WAKE_FOCUS_APP, preload: 'full' }, function (r) {
    if (r && r.returnValue) return;
    // Not installed where Refocus Home came by the move from Reopen Home, not by a choice made here.
    console.log('home: the TV would not load the blank window before the standby; installing it');
    ensureWakeFocusApp();
  });
}

function openWakeFocus() {
  console.log('home: opening a blank window after the wake so webOS 11 hands the remote control back');
  wakeFocusSeen = false;
  luna('com.webos.applicationManager/running', {}, function (r) {
    var loaded = !!(r && isArray(r.running) && r.running.some(function (a) { return a && a.id === WAKE_FOCUS_APP; }));
    launch(WAKE_FOCUS_APP, { glasshouse: 'wakefocus' }, function (res) {
      if (!res.ok) return console.error('home: could not open the blank window after the wake');
      if (loaded) return closeWakeFocusLater();
      console.log('home: the blank window was not loaded, so it is launched again');
      setTimeout(function () {
        launch(WAKE_FOCUS_APP, { glasshouse: 'wakefocus' }, closeWakeFocusLater);
      }, wakeFocusRelaunchMs);
    });
  });
}

function closeWakeFocusLater() {
  setTimeout(function () {
    if (!wakeFocusSeen) console.log('home: the blank window after the wake never showed, so it may not have taken the remote control');
    luna('com.webos.applicationManager/closeByAppId', { id: WAKE_FOCUS_APP }, function () {});
  }, wakeFocusHoldMs);
}

function describeViewFocus() {
  if (!viewFocus) return 'nothing of its focus';
  return (viewFocus.focused ? 'it had the focus' : 'it did not have the focus') +
    (viewFocus.visible ? ' and was ' + viewFocus.visible : '') +
    ', ' + Math.round((nowMs() - viewFocus.at) / 1000) + ' s before';
}

/*
 * A fix was needed on a C5 (firmware 43.21.77), and LG numbers firmware per
 * model year, so no number says another TV does not need one. A new TV starts
 * on focus, as does one whose home.json predates the switch; a TV that had the
 * switch on keeps reopen. Off skips it (a C3 on 44.00.92 kept the remote control with Home left as it was).
 * Which fix runs is read when its wait is up (#1122).
 */
function scheduleRemoteWakeFix() {
  var fix = readConfig().remoteWakeFix;
  if (!fix || fix === 'off') return;
  if (wake11Timer) clearTimeout(wake11Timer);
  var since = nowMs();
  wake11Timer = setTimeout(function () {
    wake11Timer = null;
    if (!powerActive || escaped || switchBusy || recovering || !readConfig().enabled) return;
    if (foreground !== LG_HOME || otherOpenedAt > since || viewOpenedAt > since) return;
    if (readConfig().remoteWakeFix !== fix) return;
    /*
     * Glasshouse Home is in LG's Home's place mounted, or, hidden while the TV
     * starts on webOS 11, as the copy sam started with, where nothing is
     * mounted. A C2 on webOS 11.2.0 with the copy kept the arrow keys from
     * Home after every wake, as no fix ran (#2228).
     */
    if (takeover.mounted()) return remoteWakeFixNow(fix);
    takeover.runsStartCopy(function (runsCopy) {
      if (!runsCopy || !powerActive || foreground !== LG_HOME || readConfig().remoteWakeFix !== fix) return;
      remoteWakeFixNow(fix);
    });
  }, fix === 'focus' ? wakeFocusMs : WAKE11_REOPEN_MS);
}

function remoteWakeFixNow(fix) {
  /*
   * A card already up, as from an automation that switches the TV on and
   * shows a doorbell's camera, is kept: on a C2 (webOS 9.2) the blank window
   * closed a question or camera card that was showing, and Home Assistant
   * heard nothing until its timeout. The card is an overlay too, and hands
   * the remote control back as it closes.
   */
  if (fix === 'focus' && cardShowingFn()) return console.log('home: no blank window after the wake, as a card is showing');
  if (fix === 'focus') return openWakeFocus();
  console.log('home: opening Glasshouse Home again after the wake, as webOS 11 leaves it without the remote control; ' +
              'the view last said ' + describeViewFocus());
  luna('com.webos.applicationManager/closeByAppId', { id: LG_HOME }, function () {
    setTimeout(function () {
      launch(LG_HOME, null, function (res) {
        if (!res.ok) console.error('home: could not open Glasshouse Home again after the wake');
      });
    }, WAKE11_CLOSED_MS);
  });
}

/*
 * The compositor was restarted under the open view (legacy key handler cleanup): the view's window went with it, sam still counts it as
 * running, and a launch only brings it to the front, so the view never
 * answers and LG's Home is given the place. Wait for the compositor to settle,
 * and reopen Home only if Home is still in front or no app/input is; leave an
 * HDMI input or other app undisturbed (#1867).
 */
function cancelCompositorReopen() {
  if (compositorTimer) clearTimeout(compositorTimer);
  compositorTimer = null;
  if (compositorReopenTimer) clearTimeout(compositorReopenTimer);
  compositorReopenTimer = null;
}

/*
 * Nothing on screen with the TV on. On a G4 (webOS 11.2) the web app manager
 * restarted about 50 s into a cold start, closing every web app, Home
 * included, and the TV stayed black until Home was pressed (#2029). The view
 * watch did not see it: sam named nothing in front, not Home. A C2 (webOS
 * 9.2.2) opened Home again by itself after the same restart.
 *
 * sam naming nothing is not enough: it can name nothing with Home on screen,
 * and for a moment between apps. So after NOTHING_FRONT_MS the compositor's
 * windows are read, and Home is opened only where none of them is an app or
 * Home (a card or Home window on the TV's panel). Where they cannot be read,
 * nothing is done. Only with Glasshouse Home in LG's Home's place, which is
 * what the Home key would open.
 */
function stopNothingWatch() {
  if (nothingTimer) clearTimeout(nothingTimer);
  nothingTimer = null;
  if (nothingReopenTimer) clearTimeout(nothingReopenTimer);
  nothingReopenTimer = null;
}

function nothingWatchWanted() {
  return !foreground && powerActive && !escaped && !recovering && !isStandalone() &&
    readConfig().enabled && takeover.mounted();
}

function watchNothingInFront() {
  if (nothingReopenTimer) return;
  if (nothingTimer) clearTimeout(nothingTimer);
  nothingTimer = null;
  if (!nothingWatchWanted()) return;
  nothingTimer = setTimeout(function () {
    nothingTimer = null;
    if (!nothingWatchWanted()) return;
    // Under the screen saver nothing else is meant to be in front.
    if (viewCovered()) return watchNothingInFront();
    luna('com.webos.surfacemanager/getForegroundWindowInfo', {}, function (r) {
      var windows = r && r.returnValue !== false && isArray(r.windows) ? r.windows : null;
      if (!windows || !nothingWatchWanted()) return;
      var shown = windows.some(function (w) {
        return w && w.appId && (w.displayId === undefined || w.displayId === 0) &&
          (w.windowType === '_WEBOS_WINDOW_TYPE_CARD' || w.windowType === '_WEBOS_WINDOW_TYPE_HOME');
      });
      if (shown) return;
      console.log('home: nothing on screen for ' + Math.round(nothingFrontMs / 1000) + ' s with the TV on; opening Glasshouse Home');
      // sam may still count Home as running, when a launch would only bring a window that is gone to the front.
      luna('com.webos.applicationManager/closeByAppId', { id: LG_HOME }, function (closed) {
        function reopen() {
          nothingReopenTimer = setTimeout(function () {
            nothingReopenTimer = null;
            if (!nothingWatchWanted()) return;
            launch(LG_HOME, null, function (res) {
              if (!res.ok) return console.error('home: could not open Glasshouse Home with nothing on screen');
              stopBeatWatch();
              watchOpen(true, FIRST_BEAT_GRACE_MS);
            });
          }, WAKE11_CLOSED_MS);
        }
        /*
         * Or it counts Home as closed while the web app manager still runs its
         * page, "app is not running" (a 55QNED82B, webOS 11.0.0, #2310): a
         * launch would only raise that page, which has no window.
         */
        if (closed && closed.returnValue === false) return luna('com.palm.webappmanager/killApp', { appId: LG_HOME }, reopen);
        reopen();
      });
    });
  }, nothingFrontMs);
}

// Just before legacy key handler cleanup restarts the compositor: the input in front, to go back to.
function compositorRestarting() {
  cancelPreloadRetry();
  inputBeforeRestart = isInputApp(foreground) && foreground !== LIVE_TV ? foreground : '';
}

/*
 * An input in front as the compositor restarts can lose its picture. On a G3
 * (webOS 11.2.0) sam then named either the input, with the screen black and
 * nothing connected to the main video output, or nothing at all, and LG's Home
 * was opened over it. Opened again, the input has its picture back. One whose
 * video is connected, or not known, is left alone. cb(whether it was opened).
 */
function reopenInput(input, front, cb) {
  if (!input || (front && front !== input) || (foreground && foreground !== input)) return cb(false);
  if (!front) return again();
  luna('com.webos.service.videooutput/getStatus', {}, function (r) {
    var main = r && isArray(r.video) ? r.video.filter(function (v) { return !!v && v.sink === 'MAIN'; })[0] : null;
    if (!main || main.connected !== false || !powerActive || (foreground && foreground !== input)) return cb(false);
    again();
  });
  function again() {
    console.log('home: opening ' + input + ' again after the compositor restarted');
    launch(input, null, function (r) { cb(!!r.ok); });
  }
}

function reopenAfterCompositor() {
  cancelCompositorReopen();
  var input = inputBeforeRestart;
  inputBeforeRestart = '';
  stopNothingWatch();
  var homeId = isStandalone() ? HOME_APP : LG_HOME;
  var wasFront = foreground;
  var hadView = viewInFront();
  if (readConfig().enabled && takeover.mounted()) {
    stopBeatWatch();
    stopOpenWatch();
  }
  compositorTimer = setTimeout(function () {
    compositorTimer = null;
    if (!powerActive) return;
    // preload-manager.service requires surface-manager.service, so a compositor restart resets its policy.
    if (lgHomeHeld) preloadLgHome(false);
    luna('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
      if (!powerActive) return;
      var front = (fg && typeof fg.appId === 'string') ? fg.appId : foreground;
      var curHome = isStandalone() ? HOME_APP : LG_HOME;
      reopenInput(input, front, function (opened) {
        if (!opened && powerActive) settle(front, curHome);
      });
    });
    function settle(front, curHome) {
      if (front === homeInput.APP && startsOnIptv()) {
        return iptvStart.open(function () {});
      }
      var onHomeInput = front === homeInput.APP && readConfig().enabled;
      var otherInFront = !!(front && front !== LG_HOME && front !== HOME_APP && !onHomeInput);
      if (otherInFront) {
        console.log('home: keeping ' + front + ' in front after the compositor restarted');
        if (readConfig().enabled && takeover.mounted() && (hadView || wasFront === curHome || wasFront === homeId)) {
          luna('com.webos.applicationManager/closeByAppId', { id: curHome }, function () {});
        }
        return;
      }
      if (!readConfig().enabled || !takeover.mounted()) {
        launch(LG_HOME, null, function (res) {
          if (!res.ok) console.error('home: could not open LG\'s Home after the compositor restarted');
        });
        return;
      }
      luna('com.webos.applicationManager/closeByAppId', { id: curHome }, function () {
        compositorReopenTimer = setTimeout(function () {
          compositorReopenTimer = null;
          if (!powerActive || !readConfig().enabled || !takeover.mounted()) return;
          if (foreground && foreground !== LG_HOME && foreground !== HOME_APP && foreground !== homeInput.APP) return;
          launch(curHome, null, function (res) {
            if (!res.ok) return console.error('home: could not open Glasshouse Home again after the compositor restarted');
            stopBeatWatch();
            watchOpen(true, FIRST_BEAT_GRACE_MS);
          });
        }, WAKE11_CLOSED_MS);
      });
    }
  }, compositorUpMs);
}

function powerChanged(active) {
  var was = powerActive;
  powerActive = active;
  // The internet weather is asked for only while the screen is on: back on, it
  // catches up once the network is back.
  if (!was && active) setTimeout(internetWeatherTick, weatherWakeMs);
  if (was && !active) sleeps++;
  if (!active && wake11Timer) {
    clearTimeout(wake11Timer);
    wake11Timer = null;
  }
  if (!was && active && flutterHome() && readConfig().enabled) scheduleRemoteWakeFix();
  if (!active) cancelWake('screen off');
  if (!active) cancelCompositorReopen();
  if (!active) stopNothingWatch();
  else watchNothingInFront();
  // Off, the view need not beat. A check its beats set in Active Standby is
  // caught as late when a suspend holds it up (watchBeat).
  if (was && !active) stopBeatWatch();
  if (!active) stopHomePreload();
  else if (!was && isStandalone() && readConfig().enabled) {
    runningApps.resetPreload(HOME_APP);
    homePreloadFailures = 0;
    watchHomeRunning();
    scheduleHomePreload(homePreloadAfterSwitchOnMs);
  }
  if (was && !active) preloadWakeFocus();
  // The TV starts on its last input: Home's, whatever was in front.
  if (was && !active && homeInputTarget() === 'home' && homeInput.added()) homeInput.keepLast();
  if (was !== active && readConfig().enabled) syncLgAutoLaunch();
  if (!active) cancelPreloadRetry();
  // The preload manager may have started over with the TV.
  if (!was && active) {
    if (lgHomeHeld) preloadLgHome(false);
    else if (lgHomeReleasePending) preloadLgHome(true);
  }
  syncLastInput();
}

/*
 * lgHomeAfterRestart: Glasshouse Home switched off while sam runs it from the
 * copy (webOS 11), so LG's Home is back only once the TV restarts.
 * active: also while switched on and sam runs the copy, where nothing is
 * mounted, as sam started Glasshouse Home in LG's Home's place itself.
 */
function status(cb) {
  takeover.runsStartCopy(function (runsCopy) {
    statusNow(function (out) {
      if (out && out.ok) {
        out.lgHomeAfterRestart = !!runsCopy && !out.enabled;
        if (runsCopy && out.enabled) out.active = true;
      }
      cb(out);
    });
  });
}

function statusNow(cb) {
  var sup = supported();
  takeover.samType(function (type) {
    ownsPowerOnChoice(function (ownPowerOn) {
    readSettings(['homeAutoLaunch'], function (s) {
    luna(SETTINGS + 'getSystemSettings', { category: 'option', keys: ['quickStartMode'] }, function (qs) {
      var hal = s && typeof s.homeAutoLaunch === 'string' ? s.homeAutoLaunch : '';
      var quickStart = qs && qs.settings && typeof qs.settings.quickStartMode === 'string' ? qs.settings.quickStartMode : '';
      var c = readConfig();
      var out = {
        ok: true,
        // What the lines beside the clock can come from: entities through the
        // Home Assistant API, and lines sent over MQTT.
        haLines: { api: !!(haEntityModule && haEntityModule.configured()), mqtt: !!mqttOnFn() },
        haBarAvailable: haBarAvailable(),
        haBarCount: haBarCount(),
        // Both dashboards leave Home out where it is false, as for other features a TV lacks.
        available: sup.ok || c.enabled || c.restorePending,
        supported: sup,
        enabled: c.enabled,
        restorePending: c.restorePending,
        // In LG's Home's place now; false while one of the ways back has LG's Home open.
        active: isHomeInPlace() && (isStandalone() ? true : type === 'web'),
        lgHomeOpen: escaped,
        hideLgHome: c.hideLgHome === true,
        hideLgHomeAvailable: hideLgHomeOffered(),
        keepLgAutoLaunch: c.keepLgAutoLaunch === true,
        // The choice matters only with Quick Start+ off, so the dashboards offer it only then.
        keepLgAutoLaunchAvailable: quickStart === 'off' && !lgHomeHidden(),
        startOnHome: c.startOnHome === true,
        startOnHomeAvailable: startOnHomeOffered(),
        closeToLastInput: c.closeToLastInput === true,
        closeToLastInputAvailable: closeToLastInputOffered(),
        // webOS 2 and 3 with a Magic Remote: its Home taken before LG's ribbon (lib/homerelay).
        magicRemoteRelay: homeKeyRead() ? homeRelayModule.status().state : null,
        remoteBatteryAvailable: remoteBatteryAvailable(),
        history: !!(historyModule && historyModule.enabled && historyModule.enabled()),
        wallpapers: wallpapers.status(),
        colourPresets: COLOUR_PRESETS,
        highlightPresets: HIGHLIGHT_PRESETS,
        layoutPresets: layoutPresetsInfo(),
        layout: layoutOf(c)
      };
      if (ownPowerOn) {
        // Without LG's setting only Glasshouse Home can open, so it is offered with that on.
        if (c.enabled) out.homeAutoLaunch = c.lgAutoLaunch === 'on';
      } else if (c.lgAutoLaunch === 'on' || c.lgAutoLaunch === 'off' || hal === 'on' || hal === 'off') {
        out.homeAutoLaunch = c.lgAutoLaunch === 'on' || (c.lgAutoLaunch !== 'off' && hal === 'on');
      }
      cb(out);
    });
    });
    });
  });
}

/*
 * What the view's catalogue carries beside the rows, without status()'s two
 * luna calls: just after a start they wait their turn behind every other
 * (lib/children), 3.7 s on a B8 (webOS 4.4.3).
 */
function viewStatus() {
  var c = readConfig();
  return { layout: layoutOf(c), enabled: c.enabled, supported: supported(), wallpapers: wallpapers.status() };
}

function init(opts) {
  opts = opts || {};
  screensaversModule = opts.screensavers || null;
  lunaFn = opts.luna || null;
  lunaHeldFn = typeof opts.lunaHeld === 'function' ? opts.lunaHeld : null;
  blockedByFn = typeof opts.blockedBy === 'function' ? opts.blockedBy : null;
  lunaStatsFn = opts.lunaStats || null;
  lunaStatsAtBeat = null;
  liveState = opts.liveState || null;
  historyModule = opts.history || null;
  iptvModule = opts.iptv || null;
  channelWantedFn = opts.channelWanted || function () { return false; };
  channelChangedFn = opts.channelChanged || function () {};
  pageBrowserFn = typeof opts.pageBrowser === 'function' ? opts.pageBrowser : function () { return browsers.LG_BROWSER; };
  beforeLaunchFn = typeof opts.beforeLaunch === 'function' ? opts.beforeLaunch : function (id, cb) { cb(); };
  if (opts.stateDir) stateDir = opts.stateDir;
  if (opts.homeHubMain) homeHubMain = opts.homeHubMain;
  hubGuideKnown = null;
  saverIdleMs = null;
  saverTimerReadAt = 0;
  wallpapers.init(stateDir);
  bootwake.init({ copyFile: path.join(stateDir, 'bootd-wake.json'), lgConf: opts.bootdConf, ownConf: opts.bootdOwnConf });
  recent.init(stateDir, opts.now);
  recentApps.init({ luna: lunaFn, launch: launchApp, excluded: function () { return readConfig().excludedRecents; } });
  recommended.init({ luna: lunaFn });
  search.init({ luna: lunaFn, Subscription: opts.Subscription, apps: launchPoints,
    opened: function (id) { noteOpened('app', id); }, enabled: function () { return readConfig().search; },
    blockedBy: opts.blockedBy, appInfoLaunch: isStandalone, jellyfin: { stateDir: stateDir } });
  takeover.init({
    luna: lunaFn,
    samrescan: opts.samrescan || null,
    stageDir: opts.takeoverDir || path.join(stateDir, 'home-takeover'),
    sourceDir: opts.appSource,
    port: opts.port,
    appDir: opts.lgHomeDir,
    procDir: opts.procDir,
    layoutDir: opts.lgLayoutDir,
    keptDir: path.join(stateDir, 'home-takeover-lg-layout'),
    checkpointDirs: opts.checkpointDirs,
    exec: opts.exec,
    kill: opts.kill,
    sysAppDir: opts.lgSysAppDir,
    blockFirst: function () { return /^1[01]\./.test(String(webosVersion || '')); },
    restartAllowed: function () { return /^7\./.test(String(webosVersion || '')); }
  });
  openedBeforeServer = false;
  early.init({
    dirs: [HOME_APP, homeInput.APP].map(function (id) { return path.join(opts.appsDir || APPS_DIR, id); }),
    icon: earlyIcon,
    delayMs: opts.earlyDelayMs
  });
  webosVersion = opts.webosVersion || null;
  iptvCloseMs = opts.iptvCloseMs || IPTV_CLOSE_MS;
  clearTimeout(iptvCloseTimer);
  webosLite = opts.webosLite === true;
  samrescanMod = opts.samrescan || null;
  cannotReread = null;
  lgHomeWatchMs = opts.lgHomeWatchMs || LG_HOME_WATCH_MS;
  preloadRetryMs = typeof opts.preloadRetryMs === 'number' ? opts.preloadRetryMs : LG_PRELOAD_RETRY_MS;
  cancelPreloadRetry();
  lgHomeReleasePending = false;
  preloadRefusalLogged = false;
  wakeSettleMs = typeof opts.wakeSettleMs === 'number' ? opts.wakeSettleMs : WAKE_SETTLE_MS;
  lgHomeWakeMs = typeof opts.lgHomeWakeMs === 'number' ? opts.lgHomeWakeMs : LG_HOME_WAKE_MS;
  revalidateDelayMs = typeof opts.revalidateDelayMs === 'number' ? opts.revalidateDelayMs : REVALIDATE_DELAY_MS;
  Object.keys(revalidating).forEach(function (k) { clearTimeout(revalidating[k]); });
  revalidating = {};
  installFn = opts.installApp || null;
  iptvAppFn = typeof opts.iptvApp === 'function' ? opts.iptvApp : null;
  homeInputAppFn = typeof opts.homeInputApp === 'function' ? opts.homeInputApp : null;
  launcherTitleFn = typeof opts.launcherTitle === 'function' ? opts.launcherTitle : function () { return null; };
  homeInput.init({
    luna: lunaFn,
    app: homeInputAppFn,
    stateDir: opts.homeInputDir || stateDir,
    // Named after what it opens: the launcher in Glasshouse Home's place, if one is chosen.
    label: function () { return startsOnIptv() ? 'Glasshouse IPTV' : launcherTitleFn() || 'Glasshouse Home'; },
    keepOnAdd: function () { return !startsOnIptv(); },
    removeApp: function () { return removing; }
  });
  removing = false;
  iptvStart.init({
    input: homeInput,
    launch: launch,
    wanted: startsOnIptv,
    installed: iptvAppInstalled,
    readPower: function (cb) {
      luna('com.webos.service.tvpower/power/getPowerState', {}, function (r) {
        cb(r && r.state ? names.powerState(r.state).systemOn : null);
      });
    },
    pageDir: path.join(opts.appsDir || APPS_DIR, homeInput.APP),
    settleMs: opts.iptvStartSettleMs,
    openingMs: opts.iptvStartOpeningMs,
    now: opts.now
  });
  launcherChosenFn = typeof opts.launcherChosen === 'function' ? opts.launcherChosen : function () { return false; };
  if (opts.injectKey) injectKeyFn = opts.injectKey;
  hdmiInputsFn = opts.hdmiInputs || null;
  hdmiSignalFn = opts.hdmiSignal || null;
  procDir = opts.procDir || '/proc';
  slowOpenMs = typeof opts.slowOpenMs === 'number' ? opts.slowOpenMs : FIRST_BEAT_GRACE_MS;
  beatGraceMs = opts.beatGraceMs || BEAT_GRACE_MS;
  weatherWakeMs = opts.weatherWakeMs !== undefined ? opts.weatherWakeMs : 2000;
  firstBeatGraceMs = opts.firstBeatGraceMs || FIRST_BEAT_GRACE_MS;
  bootOpenedFile = opts.bootOpenedFile || BOOT_OPENED_FILE;
  pageSignMs = opts.pageSignMs || PAGE_SIGN_MS;
  pageLoadMs = opts.pageLoadMs || PAGE_LOAD_MS;
  pageSeenAt = 0;
  execFn = opts.exec || execFile;
  if (typeof opts.lgHomeUnderBar === 'function') lgHomeUnderBarFn = opts.lgHomeUnderBar;
  if (typeof opts.dismissBar === 'function') dismissBarFn = opts.dismissBar;
  systemctlPath = opts.systemctl !== undefined ? opts.systemctl
    : SYSTEMCTLS.filter(function (p) { return fs.existsSync(p); })[0] || '';
  if (typeof opts.tvInfo === 'function') tvInfoFn = opts.tvInfo;
  remoteBatteryFn = typeof opts.remoteBattery === 'function' ? opts.remoteBattery : function () { return null; };
  homeKeysFn = opts.homeKeys || function () {};
  handOverFn = opts.handOverTileHiding || function () {};
  pictureDetailsFn = opts.pictureDetails || function () {};
  onDeviceNamesFn = opts.onDeviceNames || function () {};
  onSurfaceToneFn = opts.onSurfaceTone || function () {};
  onNoticesFn = opts.onNotices || function () {};
  onInputBarPressFn = opts.onInputBarPress || function () {};
  onHomeOpensBarFn = opts.onHomeOpensBar || function () {};
  onTvUpFn = opts.onTvUp || function () {};
  setHomeKeyFn = opts.setHomeKey || function (id, cb) { cb({ ok: true, none: true }); };
  readsHomeKeyFn = opts.readsHomeKey || function () { return false; };
  if (opts.homeRelay) homeRelayModule = opts.homeRelay;
  holdMs = opts.holdMs || HOLD_MS;
  lgHomeSettleMs = opts.lgHomeSettleMs || LG_HOME_SETTLE_MS;
  nothingFrontMs = opts.nothingFrontMs || NOTHING_FRONT_MS;
  compositorUpMs = opts.compositorUpMs || COMPOSITOR_UP_MS;
  homeKeyAppFn = opts.homeKeyApp || function () { return ''; };
  closesToInputFn = opts.closesToInput || closesToLastInput;
  iptvReturn.init({
    playing: function () { return iptvModule && iptvModule.lastOnScreen ? iptvModule.lastOnScreen() : null; },
    isPlayer: function (id) { return id === IPTV_APP || id === HOME_APP; },
    isLauncher: function (id) { return !!SKIP_CARD_APPS[id] || isLgHome(id); },
    isInput: isInputApp,
    now: function () { return nowMs(); },
    systemLog: opts.systemLog,
    luna: luna,
    inputThere: function (id) { return id !== homeInput.APP || homeInput.added(); },
    marker: path.join(opts.homeInputDir || stateDir, 'iptv-last-input'),
    releaseMs: opts.iptvReleaseMs
  });
  lastInputSetFn = opts.lastInputSet || function () { return false; };
  syncLastAppFn = opts.syncLastApp || function (cb) { cb(true, false); };
  setStartingFn = opts.setStarting || function (text, cb) { cb({ ok: true, none: true }); };
  buildId = opts.build || '';
  nowMs = opts.now || Date.now;
  loadWeather();
  loadHomeInfo();
  weatherModule = opts.weather || null;
  haEntityModule = opts.haEntity || null;
  haBarModule = opts.haBar || null;
  haBarAppFn = typeof opts.ensureHaBarApp === 'function' ? opts.ensureHaBarApp : null;
  wakeFocusAppFn = typeof opts.ensureWakeFocusApp === 'function' ? opts.ensureWakeFocusApp : null;
  cardShowingFn = typeof opts.cardShowing === 'function' ? opts.cardShowing : function () { return false; };
  wakeFocusMs = typeof opts.wakeFocusMs === 'number' ? opts.wakeFocusMs : WAKE_FOCUS_MS;
  wakeFocusHoldMs = typeof opts.wakeFocusHoldMs === 'number' ? opts.wakeFocusHoldMs : WAKE_FOCUS_HOLD_MS;
  wakeFocusRelaunchMs = typeof opts.wakeFocusRelaunchMs === 'number' ? opts.wakeFocusRelaunchMs : WAKE_FOCUS_RELAUNCH_MS;
  mqttOnFn = typeof opts.mqttOn === 'function' ? opts.mqttOn : function () { return false; };
  newsModule = opts.news || null;
  homeBoard = null;
  entityInfo = null;
  entityInfoAt = 0;
  entityInfoReading = false;
  loadInternetWeather();
  config = null;
  configMtime = 0;
  wasEnabled = false;
  escaped = false;
  foreground = '';
  nativeGuideOrigin = null;
  lastSource = null;
  lastCard = '';
  cardTimes = Object.create(null);
  previousCard = '';
  powerActive = true;
  powerState = null;
  viewOpenedAt = 0;
  viewOpenedSinceStandby = false;
  launchedAt = 0;
  saverEndedAt = 0;
  homeDownInSaver = false;
  lastBeatAt = 0;
  tvUp = false;
  wakeReopen = null;
  cancelCompositorReopen();
  stopNothingWatch();
  beats = 0;
  recovering = false;
  guideCache = { at: 0, data: {}, key: '' };
  guideReads = null;
  lastChannel = null;
  lastChannelGen = 0;
  lastChannelReads = null;
  followLiveChannel(false);
  Subscription = opts.Subscription || null;
  channelRetryMs = opts.channelRetryMs || CHANNEL_RETRY_MS;
  listCache = {};
  savedLists = null;
  listsRevision = 0;
  listLoading = {};
  changing = false;
  settingsQueue = [];
  settingsBusy = false;
  autoLaunchBusy = false;
  autoLaunchAgain = false;
  autoLaunchWaiting = [];
  defaultHomeBusy = false;
  defaultHomeAgain = false;
  defaultHomeWaiting = [];
  switchBusy = false;
  switchWant = null;
  switchWaiting = [];
  legacyAppPending = false;
  legacyAppRemoving = false;
  appRefreshPending = false;
  appRefreshing = false;
  clearTimeout(appRefreshTimer);
  appRefreshTimer = null;
  appRefreshRetryMs = opts.appRefreshRetryMs || APP_REFRESH_RETRY_MS;
  stopHomePreload();
  runningApps.resetPreload(HOME_APP);
  homeRunning = null;
  homeRunningSub = null;
  homePreloadFailures = 0;
  homePreloadAfterCloseMs = typeof opts.preloadDelayMs === 'number' ? opts.preloadDelayMs : HOME_PRELOAD_AFTER_CLOSE_MS;
  homePreloadAfterStartMs = typeof opts.preloadDelayMs === 'number' ? opts.preloadDelayMs : HOME_PRELOAD_AFTER_START_MS;
  homePreloadAfterSwitchOnMs = typeof opts.preloadDelayMs === 'number' ? opts.preloadDelayMs : HOME_PRELOAD_AFTER_SWITCH_ON_MS;
  tileInput = null;
  channelReading = null;
  if (liveState) {
    var snapPw = liveState.state && typeof liveState.state.snapshot === 'function'
      ? liveState.state.snapshot().power : null;
    if (snapPw && typeof snapPw.screenOn === 'boolean') powerActive = snapPw.screenOn;
    if (snapPw && snapPw.state) powerState = String(snapPw.state);
    liveState.state.onChange(function (ev) {
      if (ev.group === 'application' && ev.key === 'app_id') foregroundChanged(String(ev.value || ''));
      if (ev.group === 'power' && ev.key === 'screenOn') powerChanged(ev.value === true);
      if (ev.group === 'power' && ev.key === 'systemOn') iptvStart.power(ev.value === true);
      if (ev.group === 'power' && ev.key === 'state') powerStateChanged(ev.value);
    });
  }
  if (lifeSub) lifeSub.stop();
  lifeSub = null;
  lifeFront = '';
  lifeClosed = '';
  lifeLeft = { id: '', at: 0 };
  clearTimeout(lineTimer);
  onLastChannelUntil = 0;
  overlays = {};
  startingApps = {};
  appLaunches = {};
  goingBack = openedOver = null;
  clearTimeout(reopenTimer);
  reopenMs = typeof opts.iptvReopenMs === 'number' ? opts.iptvReopenMs : REOPEN_MS;
  switchingOffAt = 0;
  saverStartingAt = 0;
  if (opts.Subscription && isStandalone() && lgHomeOpensOnClose()) {
    lifeSub = new opts.Subscription('com.webos.applicationManager/getAppLifeEvents', { subscribe: true }, null, {});
    lifeSub.handlers.message = appLifeEvent;
    lifeSub.start();
    iptvReturn.releaseLeftOver(IPTV_APP);
  }
}

/*
 * webOS 5 and 6: the app in front closing. sam opens LG's Home about 1 s
 * later, unless another app is starting by then, so Glasshouse Home is opened
 * at once and LG's Home is not started at all. Left to sam: an app sent to
 * the background or closed behind another, a close while another app starts
 * (an app opening another and exiting), the screen saver ending, and the TV
 * switching off. The app in front is taken from these events, as
 * getForegroundAppInfo can name the one before for a moment. Also left to sam
 * where closeToLastInput has it open the last input instead.
 */
var OVER_LIVE_TV = { 'com.webos.app.livehbbtv': true };

// An event of the app that is going back to its channel, or another app in front (goingBack).
function followReturn(id, ev, overlay) {
  // The app that closed can be named in front once more in between, but is launched only by someone.
  if (ev === 'launch' && id !== IPTV_APP) clearTimeout(reopenTimer);
  var back = goingBack;
  if (!back) return;
  if (nowMs() - back.at > GOING_BACK_MS) { goingBack = null; return; }
  // What it is opened over is named in front twice at times (HDMI 1 on a C1, webOS 6.5.3).
  if (ev === 'foreground' && (id === back.from || id === back.input)) return;
  if ((ev === 'foreground' && !overlay) || (ev === 'launch' && id !== back.app)) { goingBack = null; return; }
  if (id !== back.app) return;
  if (ev === 'launch') back.launched = true;
  if (ev !== 'close' || !back.launched) return;
  goingBack = null;
  clearTimeout(reopenTimer);
  reopenTimer = setTimeout(function () {
    if (!powerActive || switchingOff() || otherStarting() || (lifeFront !== back.app && lifeFront !== back.from && lifeFront !== back.input)) return;
    console.log('home: ' + back.app + ' closed as it was opened; opening the channel again');
    launch(back.app, back.params, function (res) {
      if (!res || !res.ok) console.error('home: could not open the channel again');
    });
  }, reopenMs);
  if (reopenTimer.unref) reopenTimer.unref();
}

// The input the channel was opened over coming in front of it after all: the channel once more. Launched
// again, it was someone's choice.
function followInput(id, ev) {
  var over = openedOver;
  // Closed by its viewer: the input under it is where that leads.
  if (over && ev === 'close' && id === over.app && over.front && lifeFront === id) openedOver = null;
  if (!over || (ev !== 'launch' && ev !== 'foreground')) return;
  if (nowMs() - over.at > INPUT_LATE_MS || !returnsToChannel()) { openedOver = null; return; }
  if (id === over.app) {
    if (ev === 'launch') over.opened = true;
    else if (over.opened) over.front = true;
    return;
  }
  if (ev === 'foreground' && id === over.id && !over.front) return;
  openedOver = null;
  if (ev === 'launch' || id !== over.id) return;
  console.log('home: ' + id + ' came in front of the channel; opening it again');
  clearTimeout(reopenTimer);
  goingBack = { app: over.app, params: over.params, from: id, launched: false, at: nowMs() };
  launch(over.app, over.params, function (res) {
    if (!res || !res.ok) console.error('home: could not open the channel again');
  });
}

// Whether an app that leaves may go back to its channel at all.
function returnsToChannel() {
  return powerActive && !removing && !switchingOff() && powerState !== 'Screen Saver' && closeToLastInputOffered() && closesToInputFn();
}

// input: the one sam opened as the app left, which can be in front first.
function openChannel(channel, from, input) {
  console.log('home: ' + from + ' closed; going back to the channel it was opened over');
  goingBack = { app: channel.app, params: channel.params, from: from, input: input || '', launched: false, at: nowMs() };
  launch(channel.app, goingBack.params, function (res) {
    if (!res || !res.ok) console.error('home: could not go back to the channel after ' + from + ' closed');
  });
}

/*
 * An input, or Glasshouse IPTV, launched over an app opened over a channel.
 * Where sam did so because the app left: the channel instead of the input, and
 * Glasshouse IPTV opened again should it close itself just then (followReturn).
 */
function launchedOverApp(id, again) {
  clearTimeout(lineTimer);
  var app = iptvReturn.waiting();
  if (!app || !returnsToChannel()) return;
  var bySam = iptvReturn.samLaunchedAsLast(id, app.from);
  if (bySam === null && !again) {
    lineTimer = setTimeout(function () { launchedOverApp(id, true); }, LINE_WAIT_MS);
    if (lineTimer.unref) lineTimer.unref();
  }
  if (!bySam) return;
  if (id !== IPTV_APP) {
    openedOver = { id: id, app: app.app, params: app.params, at: nowMs(), opened: false, front: false };
    return openChannel(iptvReturn.closed(app.from), app.from, id);
  }
  console.log('home: ' + app.from + ' left; the TV opened Glasshouse IPTV');
  onLastChannelUntil = nowMs() + LAST_CHANNEL_MS;
  goingBack = { app: IPTV_APP, params: app.params, from: app.from, launched: true, at: nowMs() };
}

// Glasshouse IPTV as the TV's last input while an app opened over its channel is in front.
function syncLastInput() {
  if (!lifeSub) return;
  var app = iptvReturn.waiting();
  var hold = !!app && app.app === IPTV_APP && returnsToChannel();
  var goingOff = !powerActive || (powerState !== null && !names.powerState(powerState).systemOn);
  // The input the TV starts on is made the last one then (lib/homeinput).
  if (!hold && goingOff && homeInputWanted() && homeInput.added()) return iptvReturn.leaveLastInput();
  iptvReturn.holdLastInput(IPTV_APP, hold, goingOff);
}

function appLifeEvent(r) {
  if (!r || !r.appId) return;
  followApp(r);
  syncLastInput();
}

function followApp(r) {
  var id = r.appId;
  var ev = r.event;
  var overlay = r.windowType === '_WEBOS_WINDOW_TYPE_OVERLAY';
  followReturn(id, ev, overlay);
  if (!overlay) followInput(id, ev);
  // The first event since the server started: what was in front already.
  if (!lifeFront && foreground) iptvReturn.foreground(foreground);
  var startedAgo = appLaunches.hasOwnProperty(id) ? nowMs() - appLaunches[id] : undefined;
  if (ev === 'launch' || ev === 'splash') {
    if (startedAgo === undefined || startedAgo > LAUNCHED_MS) appLaunches[id] = nowMs();
  } else delete appLaunches[id];
  var starting = startingApps.hasOwnProperty(id);
  if (ev === 'launch' || ev === 'splash') startingApps[id] = nowMs();
  else if (ev === 'foreground' || ev === 'background' || ev === 'close' || ev === 'stop') delete startingApps[id];
  // An overlay (a volume popup, say) is drawn over the app in front and
  // closes back to it, so it never becomes the app in front.
  if (ev === 'foreground' && r.windowType === '_WEBOS_WINDOW_TYPE_OVERLAY') overlays[id] = true;
  else if (ev === 'foreground') {
    lifeFront = id;
    lifeClosed = '';
    delete overlays[id];
    if (id !== SAVER_APP) iptvReturn.foreground(id, startedAgo);
    // LG's Home after a wake is seen only here (wakeFront).
    if (lgHomeAtWake(id) || isInputApp(id)) wakeSeen(id);
  }
  if (ev === 'launch' && (isInputApp(id) || id === IPTV_APP)) launchedOverApp(id);
  if (ev === 'background') lifeLeft = { id: id, at: nowMs() };
  // RetroArch, a native app, sent background and stop as it quit, and no close (a C1, webOS 6.5.3).
  var stopped = ev === 'stop' && lifeClosed !== id && !starting &&
    lifeLeft.id === id && nowMs() - lifeLeft.at < STOP_AFTER_MS;
  if (ev === 'close') lifeClosed = id;
  if ((ev !== 'close' && !stopped) || overlays[id] || id !== (lifeFront || foreground)) return;
  if (id === HOME_APP || isLgHome(id) || id === SAVER_APP) return;
  var channel = iptvReturn.closed(id, otherStarting(true));
  /*
   * LG's HbbTV layer over Live TV is put in front as a channel's red-button
   * app, and closes back to Live TV, not LG's Home. On a 43UP80006LA (webOS
   * 6.5.3) holding Info closed it as LG's guide opened, and Glasshouse Home
   * opened over the guide (#2224).
   */
  if (OVER_LIVE_TV[id]) return;
  if (r.reason === 'powerOff' || switchingOff() || powerState === 'Screen Saver') return;
  if (!powerActive || otherStarting()) return;
  if (channel && returnsToChannel() && !otherStarting(true)) return openChannel(channel, id);
  if (stopped || escaped || !readConfig().enabled) return;
  if (closesToLastInput() && lastInputSetFn()) return;
  console.log('home: ' + id + ' closed (' + (r.reason || 'no reason') + '); opening Glasshouse Home before LG\'s Home');
  launch(HOME_APP, null, function (res) {
    if (!res || !res.ok) console.error('home: could not open Glasshouse Home after ' + id + ' closed');
  });
}

// lgHomeToo: LG's Home counts as well.
function otherStarting(lgHomeToo) {
  var now = nowMs();
  for (var id in startingApps) {
    if (!startingApps.hasOwnProperty(id)) continue;
    if (now - startingApps[id] > STARTING_MS) delete startingApps[id];
    else if (lgHomeToo || !isLgHome(id)) return true;
  }
  return false;
}

function switchingOff() {
  return switchingOffAt > 0 && nowMs() - switchingOffAt < SWITCH_OFF_MS;
}

// Every reply of tvpower's power state subscription, "processing" steps included.
function powerReply(r) {
  if (!r) return;
  if (r.state !== 'Active') {
    saverStartingAt = 0;
    return;
  }
  if (r.onOff === 'off' || SWITCH_OFF_STEPS.indexOf(r.processing) !== -1) {
    if (!switchingOffAt) switchingOffAt = nowMs();
  } else {
    switchingOffAt = 0;
  }
  if (SAVER_STEPS.indexOf(r.processing) !== -1) {
    if (!saverStartingAt) saverStartingAt = nowMs();
  } else {
    saverStartingAt = 0;
  }
}

/*
 * An earlier build switched the screen saver off while the view was in front
 * and kept screenSaverEnabled in the snapshot. It is put back once, as the
 * snapshot had it.
 */
function restoreLegacyScreenSaver(cb) {
  var c = readConfig();
  var saved = c.snapshot && c.snapshot.settings.screenSaverEnabled;
  if (saved === undefined || saved === null) return cb(true);
  writeSettings({ screenSaverEnabled: saved }, function (ok) {
    if (!ok) console.error('home: could not put the screen saver setting back');
    else console.log('home: screen saver setting put back as ' + saved);
    cb(ok);
  });
}

/*
 * At start: what earlier builds left undone, a switch-off cut short finished,
 * and the place taken where Glasshouse Home is on. The boot hook has usually
 * taken it already; taking it again restages the app's files for this release
 * and stops an LG Home that started before the hook.
 */
// done(), for tests, once what the start set going has finished.
function start(done) {
  done = done || function () {};
  cleanLegacy(function (cleaned) {
    if (!cleaned) return done();
    var c = readConfig();
    // Saved only where it differs from the default, so a start writes nothing otherwise.
    // An early release hid LG's Home as the TV started without a choice for it.
    if (c.hideLgHome === null && takeover.blankKept()) {
      c.hideLgHome = true;
      saveConfig();
    }
    /*
     * Switched on where it is not offered: a webOS 11 TV updated to webOS 12,
     * say, where lib/compat knows it not to work. LG's Home is put back
     * rather than taken where it cannot work.
     */
    if (c.enabled && !supported().ok) {
      console.log('home: not offered on this TV (' + supported().reason + '); switched off');
      return disable(function (r) { if (!r.ok) console.error('home: ' + r.error); done(); });
    }
    if (c.enabled) {
      homeKeys(true);
      handOverFn(hideApps);
      if (pressedEarly) { homeKey(true, 'relay'); homeKey(false, 'relay'); }
      pressedEarly = false;
    }
    function clearPreviousTakeover(next) {
      if (!isStandalone()) return next();
      if (!takeover.mounted() && !c.lgDefaultHome) return next();
      console.log('home: releasing previous takeover for standalone mode');
      takeover.release(function () {
        restoreDefaultHome(function () {
          c = readConfig();
          next();
        });
      });
    }
    clearPreviousTakeover(function () {
      if (c.restorePending || (!c.enabled && !isStandalone() && takeover.mounted())) {
        return disable(function (r) { if (!r.ok) console.error('home: ' + r.error); done(); });
      }
      startingNotice(c.enabled);
      // Off, but the Home key's target was never put back: a switch-off cut short.
      if (!c.enabled) {
        syncHomeInput();
        return takeover.dropStartCopy(function () {
          syncDefaultHome(function () { syncWakeHome(); done(); });
        });
      }
      wasEnabled = true;
      switchTo(true, function (r) {
        if (!r.ok) console.error('home: could not ' + (isStandalone() ? 'enable Glasshouse Home' : 'take LG\'s Home\'s place') + ': ' + r.error);
        if (r.ok) {
          watchBootOpen();
          if (isStandalone()) {
            homePreloadFailures = 0;
            watchHomeRunning();
            scheduleHomePreload(homePreloadAfterStartMs);
          }
        }
        var left = 3;
        function synced() { if (--left === 0) done(); }
        syncLgAutoLaunch(synced);
        syncDefaultHome(synced);
        syncWakeHome(synced);
        syncHomeInput();
      });
    });
  });
}

/*
 * The boot hook opened the view before this server started (50-tvweb.sh). Its
 * page waits for the server before loading the view, so the wait starts here,
 * and the page's probes and beats since this server started count.
 */
function watchBootOpen() {
  try { fs.unlinkSync(bootOpenedFile); } catch (e) { return; }
  if (openedBeforeServer) return;
  loadedBeforeServer = false;
  luna('com.palm.webappmanager/listRunningApps', {}, function (r) {
    var homeId = isStandalone() ? HOME_APP : LG_HOME;
    loadedBeforeServer = !!r && isArray(r.running) && r.running.some(function (a) { return a && a.id === homeId && Number(a.webprocessid) > 0; });
  });
  watchStart('at boot', 0, 0);
}

/*
 * The view opened by the boot hook or after a wake (#1042: a G3 on webOS
 * 11.2.0 stayed on its HDMI input after a launch sam accepted). A cold start
 * can be slow, so the page's own probes for the server (pageAlive) say it is
 * running: then it has PAGE_LOAD_MS to beat. With no probe or beat in
 * PAGE_SIGN_MS nothing ran, and WebAppMgr is started or LG's Home given the
 * place. Something else opened meanwhile, other than the input it was opened
 * over, ends the watch.
 */
function watchStart(when, beatsBefore, signSince) {
  stopOpenWatch();
  var since = nowMs(), over = foreground;
  var homeId = isStandalone() ? HOME_APP : LG_HOME;
  function check() {
    openTimer = setTimeout(function () {
      openTimer = null;
      var waited = nowMs() - since, alive = pageSeenAt > 0 && pageSeenAt >= signSince;
      if (beats > beatsBefore) return console.log('home: the view answered ' + Math.round(waited / 1000) + ' s after opening ' + when);
      if (escaped || !powerActive || !readConfig().enabled) return;
      if (foreground && foreground !== homeId && foreground !== over && !(over === '' && isInputApp(foreground))) return;
      if (waited < (alive ? pageLoadMs : pageSignMs)) return check();
      if (when === 'at boot' && !alive && loadedBeforeServer && foreground && foreground !== homeId) {
        return console.log('home: left for ' + foreground + ' before the server was up');
      }
      recoverView(alive ? 'Glasshouse Home loaded but did not answer ' + when : 'Glasshouse Home did not run ' + when, false);
    }, 1000);
  }
  check();
}

// The page Glasshouse Home opens as asking whether the server is up.
function pageAlive() { pageSeenAt = nowMs(); }

/*
 * Something was opened from that page before the server was up
 * (lib/home-early.js). The owner's choice, as a tile opened on the view is
 * (open()): Home is not brought back over it, nor LG's Home put in its place
 * because the view never beat.
 */
var openedBeforeServer = false;
/*
 * The page's process was there when the server came up. A page left for an
 * input cannot say so: webOS 4 stops the timers of one that is not on screen
 * (a B8, 4.4.3), and Home was opened over the input 20 s later.
 */
var loadedBeforeServer = false;
function openedEarly() {
  if (openedBeforeServer) return;
  openedBeforeServer = true;
  console.log('home: something was opened from Home before the server was up');
  viewOpenedAt = nowMs();
  viewOpenedSinceStandby = true;
  cancelWake('opened before the server was up');
  stopOpenWatch();
}

function stop() {
  early.stop();
  Object.keys(revalidating).forEach(function (k) { clearTimeout(revalidating[k]); });
  revalidating = {};
  if (internetTimer) clearInterval(internetTimer);
  internetTimer = null;
  if (lgHomeWatch) clearInterval(lgHomeWatch);
  lgHomeWatch = null;
  cancelPreloadRetry();
  lgHomeHeld = false;
  lgHomeReleasePending = false;
  cancelWake('server stopped');
  cancelCompositorReopen();
  stopNothingWatch();
  stopBeatWatch();
  stopOpenWatch();
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = null;
  clearTimeout(coverTimer);
  clearTimeout(lineTimer);
  clearTimeout(reopenTimer);
  coverTimer = null;
  if (lifeSub) lifeSub.stop();
  lifeSub = null;
  followLiveChannel(false);
  clearTimeout(appRefreshTimer);
  appRefreshTimer = null;
  homeKeys(false);
  recent.flush();
}

// The feeds, which the News screen saver shares.
function newsFeeds() { return readConfig().newsFeeds.slice(); }

function newsSpeed() { return NEWS_SPEEDS[readConfig().newsSpeed] || NEWS_SPEEDS.slow; }

// How long each headline shows when flipping, by the same choice.
var NEWS_FLIP_MS = { slow: 8000, normal: 6000 };

function newsFlipMs() { return readConfig().newsStyle === 'scroll' ? 0 : NEWS_FLIP_MS[readConfig().newsSpeed] || NEWS_FLIP_MS.slow; }

function setNewsFeeds(list, cb) { setLayout({ newsFeeds: list }, cb); }

module.exports = {
  LG_HOME: LG_HOME,
  newsFeeds: newsFeeds,
  newsSpeed: newsSpeed,
  newsFlipMs: newsFlipMs,
  setNewsFeeds: setNewsFeeds,

  viewInFront: viewInFront,
  wheelActive: wheelActive,
  barOpened: barOpened,
  compositorRestarting: compositorRestarting,
  reopenAfterCompositor: reopenAfterCompositor,
  playChannel: playChannel,
  watched: watched,
  tvChannels: function (cb) { channelList(cb); },
  liveChannel: liveChannel,
  // For a Live TV already in front as someone begins to want its channel.
  followChannel: function () { if (foreground === LIVE_TV && channelWantedFn()) followLiveChannel(true); },
  canOpenInternetTv: canOpenInternetTv,
  tvAwake: tvAwake,
  openInternetTv: openInternetTv,
  init: init,
  start: start,
  stop: stop,
  powerReply: powerReply,
  // What was opened, written now rather than after its short delay, as the server stops.
  flush: recent.flush,
  status: status,
  layoutPresets: layoutPresetsInfo,
  catalogue: catalogue,
  catalogueReply: catalogueReply,
  viewStatus: viewStatus,
  videoBackgroundActive: videoBackgroundActive,
  channelList: channelList,
  guide: guide,
  now: now,
  setWeather: setWeather,
  setHomeInfo: setHomeInfo,
  setHomeBoard: setHomeBoard,
  info: info,
  weatherPlaces: weatherPlaces,
  sunPlace: sunPlace,
  weather: weather,
  open: open,
  ejectDrive: ejectDrive,
  usbDrives: usbDrives,
  setLayout: function (body, cb) { change(function (done) { setLayout(body, done); }, cb); },
  // Kept while Glasshouse Bar is the launcher, though it does nothing then.
  opensBarFirst: function () { return readConfig().homeOpensBar === true; },
  setHideLgHome: function (body, cb) { change(function (done) { setHideLgHome(body, done); }, cb); },
  setKeepLgAutoLaunch: function (body, cb) { change(function (done) { setKeepLgAutoLaunch(body, done); }, cb); },
  enable: function (cb) {
    change(function (done) {
      enable(function (r) {
        if (r.ok) {
          homeKeys(true);
          handOverFn(hideApps);
          if (readConfig().homeOpensBar) onHomeOpensBarFn();
        }
        done(r);
      });
    }, cb);
  },
  disable: function (cb) { change(function (done) { disable(function (r) {
    homeKeys(false);
    if (readConfig().homeOpensBar) onHomeOpensBarFn();
    done(r);
  }); }, cb); },
  uninstall: function (cb) { change(uninstall, cb); },
  beat: beat,
  wakeFocusReported: wakeFocusReported,
  cardIconNames: cardIconNames,
  cardIconFor: cardIconFor,
  cardIconPath: cardIconPath,
  uploadCardIcon: uploadCardIcon,
  removeCardIcon: removeCardIcon,
  navSoundFile: navSoundFile,
  uploadNavSound: uploadNavSound,
  removeNavSound: removeNavSound,
  ownSoundInfo: ownSoundInfo,
  startIdleSaver: startIdleSaver,
  pageAlive: pageAlive,
  openedEarly: openedEarly,
  layoutVersion: layoutVersion,
  homeKey: homeKey,
  iconPath: iconPath,
  // Back on the view: the TV's recent apps (lib/home-recent-apps).
  recentApps: recentApps,
  switcher: function (cb, fromHome) {
    launchPoints(function (apps) {
      devices(function (devs) {
        var c = readConfig();
        appSwitcher.list({ apps: apps, devices: devs, layout: c, skip: SKIP_CARD_APPS,
          front: foreground, hidden: devIdsNow(c.hidden.dev, devs || []),
          fromHome: !!fromHome, channel: fromHome ? channelLast() : null, channelApp: IPTV_APP, cardTimes: cardTimes,
          legacy: /^4\./.test(String(webosVersion)), running: recentApps.running,
          canClose: require('./apps').isKillableRunningEntry
        }, cb);
      }, true);
    }, true);
  },
  // The view's search: films and series on the TV's apps (lib/home-search).
  search: search,
  wallpaperPath: wallpapers.image,
  uploadWallpaper: function (slot, req, cb) {
    var sup = supported();
    if (!sup.ok) return cb({ ok: false, error: sup.reason });
    wallpapers.upload(slot, req, cb);
  },
  setWallpapers: function (body, cb) {
    var sup = supported();
    if (!sup.ok) return cb({ ok: false, error: sup.reason });
    if (body && body.removeUploads === true) return wallpapers.removeUploads(cb);
    if (body && typeof body.remove === 'string') return wallpapers.removeUploads(cb, body.remove);
    // The shuffled collection: one picture, or every one.
    if (body && typeof body.removePicture === 'string') return wallpapers.removePictures(cb, body.removePicture);
    if (body && body.removePictures === true) return wallpapers.removePictures(cb);
    // The Video screen saver is staged with the playlist and its details filled in.
    var restaged = function (result) {
      if (result && result.ok && screensaversModule) screensaversModule.restageScreensaver(true);
      cb(result);
    };
    if (body && Array.isArray(body.videoUrls)) return wallpapers.setVideoSources(body.videoUrls, body.videoShuffle, restaged, body.videoStyle);
    if (body && (typeof body.videoShuffle === 'boolean' || (body.videoStyle && typeof body.videoStyle === 'object'))) {
      return wallpapers.setVideoOptions({ shuffle: body.videoShuffle, style: body.videoStyle }, restaged);
    }
    if (body && typeof body.choose === 'string') return wallpapers.choose(body.choose, cb);
    cb({ ok: false, error: 'removeUploads, remove, removePicture, removePictures, videoUrls, videoShuffle, videoStyle or choose expected' });
  },
  normalise: normalise,
  hideApps: hideApps,
  setHidden: setHidden,
  layout: function () { return layoutOf(readConfig()); },
  // The Home Assistant bar polls every second. Avoid a file stat and a full layout on each poll.
  // Black is always solid.
  smoothScroll: function () { return (config || readConfig()).smoothScroll !== false; },
  transparentBars: function () { var c = config || readConfig(); return c.inputBarTransparent && c.surfaceTone !== 'black'; },
  surfaceTone: function () { return (config || readConfig()).surfaceTone; },
  styleNotices: function () { return compat.stylesNotices(webosVersion) && (config || readConfig()).styleNotices; },
  animateOverlays: function () { return compat.animates(webosVersion) && (config || readConfig()).animateOverlays; },
  inputBarPressCloses: function () { return (config || readConfig()).inputBarPressCloses; },
  opensBar: opensBar,
  barHome: barHome,
  barHomeTarget: barHomeTarget,
  showsTv: showsTv,
  tvUp: function () { return tvUp; },
  barClock: function () { return (config || readConfig()).homeBarClock !== false; },
  programme: programme,
  enabled: function () { return readConfig().enabled; },
  isStandalone: isStandalone,
  replacesLgHome: function () { return !isStandalone() && takeover.mounted(); },
  guideWithoutHome: guideWithoutHome,
  backLeaves: backLeaves,
  homeViewInUse: homeViewInUse,
  ensureGuideApp: ensureGuideApp,
  ensureIptvApp: ensureIptvApp,
  iptvAppStatus: iptvAppStatus,
  iptvAppAction: iptvAppAction,
  HOME_APP: HOME_APP,
  IPTV_APP: IPTV_APP,
  previousInputBarCard: function () {
    if (!previousCard || foreground !== lastCard) return '';
    var c = readConfig();
    return c.inputBarPrevious && c.excludedRecents.indexOf(previousCard) < 0 &&
      c.hidden.app.indexOf(previousCard) < 0 ? previousCard : '';
  },
  lastCardApp: function () { return lastCard; },
  haBarInHomeBar: haBarInHomeBar,
  portName: portName,
  refreshApp: refreshApp,
  appSizeChanged: appSizeChanged,
  autoLaunchHeld: autoLaunchHeld,
  ownPowerOnChoice: ownPowerOnChoice,
  setAutoLaunch: setAutoLaunch,
  syncAutoLaunch: syncLgAutoLaunch,
  setStartOnHome: setStartOnHome,
  setCloseToLastInput: function (body, cb) { change(function (done) { setCloseToLastInput(body, done); }, cb); },
  closesToLastInput: closesToLastInput,
  setStartOnIptv: setStartOnIptv,
  launcherChanged: launcherChanged,
  openFromInput: openFromInput,
  beforeRestart: beforeRestart
};

// tvwebctl restore-glasshouse-home: no server running, so luna is found here.
if (require.main === module && process.argv[2] === '--restore') {
  var lunaTransport = require('./luna');
  var rescan = require('./samrescan');
  var remoteKeys = require('./remotekeys');
  var telemetry = require('./telemetry');
  var restoreStateDir = path.join(__dirname, '..');
  rescan.init({ luna: lunaTransport.call });
  remoteKeys.init({ luna: lunaTransport.call, stateDir: restoreStateDir });
  init({ luna: lunaTransport.call, samrescan: rescan, stateDir: restoreStateDir, webosVersion: telemetry.detectWebosVersion(),
    setStarting: remoteKeys.setStarting, setHomeKey: remoteKeys.setHome, homeKeyApp: remoteKeys.homeApp });
  disable(function (r) {
    console.log(r.ok ? 'home: LG\'s Home restored' : 'home: ' + r.error);
    process.exit(r.ok ? 0 : 1);
  });
}
