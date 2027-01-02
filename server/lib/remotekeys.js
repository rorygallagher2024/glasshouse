/*
 * lib/remotekeys.js - what the remote's keys do: a key opens an app, an input
 * or an add-on, sends a media key, takes a screenshot, does nothing, or stays
 * as LG has it
 *
 * The compositor (surface-manager) turns remote keys into actions through a
 * chain of JavaScript filters named by the configd key
 * com.webos.surfacemanager.keyFilters: an ordered list of { file, handler }
 * pairs, with LG's own in /usr/lib/qt5/qml/KeyFilters/. Each handler receives
 * the key, pressed/repeat flags and, where supported, the device id. It
 * returns KeyPolicy.NextPolicy to let the next filter see the key, Accepted to
 * consume it, or NotAccepted to pass it to the app in front. The Netflix and
 * Prime Video buttons, Guide, Input, Live TV and the rest are those filters'
 * cases, so this is where a key is changed, in JavaScript, with nothing
 * injected into any process.
 *
 * Changing the chain makes the compositor destroy every loaded filter and
 * build them again, LG's included, and as LG's set themselves up again the
 * quick settings open: on a TV in Game mode, the Game Dashboard appears on
 * screen (a C2, webOS 9.2.2). So the chain is written only to put this
 * filter in or take it out. Which key does what is the configd value
 * glasshouse.remoteKeys, { keys: { name: id } }, which the filter subscribes
 * to: a change there applies at once, with nothing reloaded. configd keeps
 * both values across reboots, so the keys work from boot, before the server
 * starts. configd cannot delete a value, so after restore-keys an empty
 * glasshouse.remoteKeys stays, read by nothing.
 *
 * The keys set here are kept in /var/lib/tvweb/remotekeys.json and copied to
 * configd. The filter, the same file whatever is set, is put first in the chain
 * when a key is first set and stays there while Glasshouse is installed: a key
 * not set falls through to LG's filters untouched, so with every key as LG has
 * it the TV behaves as LG made it. A key that is set never reaches LG's
 * handler: pressed, it opens what was chosen, or nothing; its release is
 * consumed too, as some of LG's handlers act on the release. `node
 * remotekeys.js --restore` (tvwebctl restore-keys) takes the filter out of the
 * chain and deletes it.
 *
 * A key is offered only where this TV's own filter files name it, since LG's
 * key names differ by model and region (a C5 has a Disney+ button, a CX does
 * not). Home, Back, volume, mute and power are not offered: the first two are
 * what the dashboard's own controls depend on, and the rest the microcontroller
 * handles before any filter sees them. The channel keys are offered where a
 * filter names them (appLaunch.js does on an OLED48C56LB, webOS 10.3.0); a key
 * that is set is accepted by the filter, so only As LG has it keeps LG's channel
 * change. Where no filter names them, as on a B8 (webOS 4.4), the TV's WebOS
 * module defining them is enough (fromPlugin).
 *
 * Home: earlier builds of Glasshouse Home pointed it at their own app, kept
 * beside the keys as `home`; lib/home.js clears it. Glasshouse Home now runs
 * under LG's Home's id, mounted by the boot hook about 25 s into a cold start,
 * so while it is on `starting` holds a message instead: until the app manager
 * reports LG's Home as Glasshouse Home's web app, the filter keeps the Home key
 * from LG's filters and shows the message as a toast, and once it does it
 * opens Home. The filter loads from configd before any of Glasshouse's own
 * code runs, so this is the earliest Glasshouse can answer a key.
 *
 * webOS 11 (a C5 on 11.2.0) has a Weston compositor whose key filters are
 * native libraries, named by com.webos.surfacemanager.keyFiltersCpp: there is
 * no KeyFilters directory and no JavaScript to put first. Glasshouse stages
 * bin/libglasshouse-keys.so (lib/nativekeyfilter.js) at index 0 of that chain
 * with no compositor restart, reading config.bin and answering matched key
 * events over an AF_UNIX socket in /run/tvweb/keyfilter (failing open to LG if
 * the server is stopped or slow). Streaming buttons' entries in LG's
 * other.mapping_info stay synced so presses with the screen off do not wake
 * straight into LG's app; see watchLg and nudgedList. Legacy overrides from
 * earlier builds (remotekeys-lg.json, remotekeys-toasts-off, libguidepatch-*
 * bind-mounts and glasshouse_keys.json) are cleaned up on upgrade.
 *
 * webOS 2 has no key filters of either kind. There the Magic Remote's buttons
 * pass through a small program (lib/homerelay), which holds back the ones set
 * here and tells this server of each press, and the server opens what was
 * chosen (relayKey). LG never sees such a press. A standard remote's buttons
 * cannot be passed through on those TVs, so they stay LG's.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var listApps = require('./util').listApps;
var readJson = require('./util').readJson;
var writeJsonAtomic = require('./util').writeJsonAtomic;
var path = require('path');
var msg = require('./say').msg;
var allocBuffer = require('./util').allocBuffer;
var execFile = require('./children').execFile;
var signalInfoSupported = require('./util').signalInfoSupported;
/** @type {typeof import('./nativekeyfilter')} */
var nativeKeyFilter = require('./nativekeyfilter');
var guideReturnApps = require('./names').GUIDE_RETURN_APPS;
var levelBar = require('./levelbar');
var volumeOverlay = require('./volumeoverlay');
var voiceCard = require('./voicecard');
var frameCounter = require('./framecounter');
var barSpinner = require('./barspinner');
var remotes = require('./remotes');
var barPress = require('./barpress');

var CONFIG_KEY = 'com.webos.surfacemanager.keyFilters';
// What each key does, read by the filter; see the header.
var MAP_KEY = 'glasshouse.remoteKeys';
var LG_FILTERS_DIR = '/usr/lib/qt5/qml/KeyFilters';
var HANDLER = 'handleGlasshouseKeys';
/*
 * How long after the filter loads Home is held for Glasshouse Home. A cold
 * start on a G3 (webOS 9.2.2) has it in place by about 28 s. After this Home
 * goes on to LG's filters, which open whatever has LG's Home's id, so a TV
 * where Glasshouse no longer runs still reaches a Home. Counted with the
 * compositor's genericTimer: the clock jumps from 2023 when the TV sets it.
 */
var HOLD_LIMIT_MS = 90000;
/*
 * How long a key with something set for holding it is held before that
 * happens. Such a key acts on its press only once it is let go, as only then
 * is it known not to be a hold; a key with no hold set still acts at once.
 */
var KEY_HOLD_MS = 600;
// The highest Linux key code networkinput's sendKeyCode takes: 1037 (Netflix) is "invalid key" (a B8, webOS 4.4.3).
var SEND_KEY_MAX = 511;
var LIVE_TV = 'com.webos.app.livetv';
// LG's Home, which opens Glasshouse Home while that holds its place. Not a tile
// on the Home screen, so not among the apps, and offered on its own.
var HOME_APP = 'com.webos.app.home';
// Glasshouse's input bar, an overlay app (assets/inputbar-app/).
var appSwitcher = require('./app-switcher');
var INPUT_BAR = 'com.tvweb.inputbar';
var HOME_BAR = 'com.tvweb.homebar';
var HA_BAR = 'com.tvweb.habar';
var SETTINGS_BAR = 'com.tvweb.settingsbar';
var INPUT_BAR_DIR = '/media/developer/apps/usr/palm/applications/' + INPUT_BAR;
var HOME_BAR_DIR = '/media/developer/apps/usr/palm/applications/' + HOME_BAR;
// The separate app earlier Glasshouse Home builds installed, now removed; a key
// still set to it opened nothing, and is moved to HOME_APP at start.
var LEGACY_HOME_APP = 'com.tvweb.home';
// LG's input switcher, as the remote's Input and ? buttons open it (a C5,
// webOS 11.2.0): a choice of its own where the TV has it. Launched with no
// parameters it shows the same list.
var INPUT_SWITCHER = 'com.webos.app.quickinputpicker';
var APP_PREFIX = 'com.webos.app.';
// HDMI input apps are com.webos.app.hdmi1 to this many, which the filter checks
// for the window in front, so Play / Pause can send OK to a device over CEC.
var HDMI_INPUT_COUNT = 4;
/*
 * A key set to a media control holds MEDIA_PREFIX and the control's name in
 * place of an app id: no app id has a colon. The filter sends the control's
 * Linux key code through the network input service, whose keys go through the
 * filter chain like the remote's own (TV-RESEARCH.md), so the app in front
 * gets it as a play or pause key; no media key is one this filter takes. The
 * codes are controls.js's RCU_KEY_CODES, measured on a B8. Volume up and down
 * are the codes controls.js sends for one step, which a receiver on HDMI ARC
 * follows too; they repeat while the key is held, as the remote's own do.
 * Mute is KEY_MUTE, a toggle like the remote's. Each worked on a C3 (webOS
 * 10.2.2). OK is KEY_ENTER, which opened the tile in focus in Glasshouse Bar
 * on a C2 (webOS 9.2.2): for a remote whose OK is the scroll wheel's press
 * (#1513). Play / Pause sends pause while com.webos.media, or acb on webOS 4
 * (a B8), reports the foreground player playing and play for any other player
 * state, followed through a subscription the filter opens only while a key is
 * set to it, pressed or held. Off a player it
 * sends OK on an HDMI input, where that reaches the device over CEC (an Apple TV
 * toggles play/pause on Select), and play elsewhere, so it never selects a
 * focused item on the home screen or in a dialog. On webOS 11 the native
 * Weston key filter forwards matched keys to this server, which sends them
 * the same way.
 */
var MEDIA_PREFIX = 'media:';
var MEDIA_CODES = {
  up: 103, down: 108, left: 105, right: 106, ok: 28,
  play: 207, pause: 119, stop: 128, rewind: 168, fastForward: 208,
  volumeUp: 115, volumeDown: 114, mute: 113,
  red: 398, green: 399, yellow: 400, blue: 401
};
var MEDIA_ACTIONS = ['up', 'down', 'left', 'right', 'ok', 'play', 'pause', 'playpause', 'stop', 'rewind', 'fastForward', 'volumeUp', 'volumeDown', 'mute', 'red', 'green', 'yellow', 'blue'];
var COLOR_MEDIA_ACTIONS = ['red', 'green', 'yellow', 'blue'];
function isColorMedia(id) {
  return typeof id === 'string' && id.indexOf(MEDIA_PREFIX) === 0 &&
    COLOR_MEDIA_ACTIONS.indexOf(id.substring(MEDIA_PREFIX.length)) !== -1;
}
var MEDIA_REPEATS = { up: true, down: true, left: true, right: true, volumeUp: true, volumeDown: true };
var NUMBER_PAD = { num2: 'media:up', num4: 'media:left', num5: 'media:ok', num6: 'media:right', num8: 'media:down' };
/*
 * Screen off, as the dashboard's: tvpower's turnOffScreen blanks the panel and
 * any key brings the picture back (#1085). The key's own release brought it
 * back on a C2 (webOS 9.2.2) when the press blanked it, so it is blanked on the
 * release, and only where the press found the picture on: a press while it is
 * off wakes it, and its release must not blank it again. The state is followed
 * through a tvpower subscription, as asking at the press answered after the
 * TV had woken.
 */
var SCREEN_OFF = 'action:screenOff';
/*
 * Panel brightness (OLED light, or the backlight on an LCD) up or down one
 * step per press. Where the JavaScript filter runs, it steps it itself and
 * repeats while the key is held; on webOS 11 the native Weston key filter
 * sends presses and repeats to this server, which steps backlight and launches
 * the level bar.
 */
var BRIGHTNESS_UP = 'action:brightnessUp';
var BRIGHTNESS_DOWN = 'action:brightnessDown';
var BRIGHTNESS_DEFAULT_STEP = 10;
var BRIGHTNESS_MAX_STEP = 50;
var BRIGHTNESS_DELTAS = {};
BRIGHTNESS_DELTAS[BRIGHTNESS_UP] = 1;
BRIGHTNESS_DELTAS[BRIGHTNESS_DOWN] = -1;
function isBrightnessAction(id) {
  return Object.prototype.hasOwnProperty.call(BRIGHTNESS_DELTAS, id);
}
/*
 * PicCap capture on or off: toggles org.webosbrew.piccap.service between
 * start and stop. Offered where PicCap is installed on webOS 3 and later.
 */
var PICCAP_TOGGLE = 'action:piccap';
/*
 * The sound moved to the next of the outputs ticked on the Remote tab
 * (lib/soundkey.js). The filter only tells the server of the press.
 */
var SOUND_OUTPUT = 'action:soundOutput';
/*
 * AirPlay's page, opened by the server as LG's Home Hub does (openAirPlay in
 * lib/home.js); launching its app can leave a blank screen (#3099). The filter
 * only tells the server of the press, as on webOS 4 it hears no answer.
 */
var AIRPLAY_ACTION = 'action:airplay';
var AIRPLAY_APP = 'airplay';
// Wait for release to avoid sending more key events as standby starts.
var POWER_OFF = 'action:powerOff';
/*
 * Home Assistant: report the selected press or hold through the server to
 * MQTT. The filter consumes the key so LG does not also act on it.
 */
var HOME_ASSISTANT = 'action:homeAssistant';
/*
 * The Glasshouse IPTV guide: while Glasshouse Home's own view is in Home's
 * place, the key opens Home as the Home key does, with { glasshouse: 'guide' },
 * and the view opens its guide; otherwise it opens the Glasshouse IPTV app
 * (com.tvweb.iptv, homeGuideAppFn). LG's filters otherwise take the Guide key
 * for LG's own broadcast guide, and the page never sees it (G3, webOS 9.2.2).
 * Offered where there is an IPTV playlist (lib/iptv) and the guide can open.
 */
var HOME_GUIDE = 'action:homeGuide';
var IPTV_ONLY = 'action:iptvGuideOnly';
// Programme details in Glasshouse's player and guide.
var PROGRAMME_INFO = 'action:programmeInfo';
/*
 * LG's own signal info overlay (the hidden VRR / HDMI info, which the Green
 * key opens when pressed 7 times), opened as LG's does: tvhotkey's
 * "freesync-info" launch. A press while it is up cycles its corner. The
 * remapped Green key no longer reaches LG's 7-press counter, so this puts it
 * on any key (#832).
 */
var SIGNAL_INFO_ACTION = 'action:signalInfo';
var SIGNAL_INFO_APP = 'com.webos.app.tvhotkey';
/*
 * Home Assistant voice (lib/havoice): held down, the key listens through the
 * remote's microphone and Home Assistant's Assist acts on what is said; the
 * filter draws the card (lib/voicecard) and posts the press and release to the
 * server. Offered where the filter runs, LG's voice input is on the TV and
 * Home Assistant is set up.
 */
var HA_VOICE = 'action:haVoice';
/*
 * An add-on (lib/addons): ADDON_PREFIX and its id, or its id, a colon and one
 * of the actions its addon.json declares. The filter launches the add-on's
 * app itself, with { action } as its parameters where one is named, as
 * POST /api/addons/open does. On webOS 11 the native key filter forwards the
 * press to this server, which launches the add-on the same way. A key
 * set to an add-on that has been removed, or that the catalog has revoked, is
 * left to LG and shows as not set; the choice stays saved, and acts again
 * should the add-on come back (availabilityChanged).
 */
var ADDON_PREFIX = 'addon:';
var ADDON_APP_PREFIX = 'com.tvweb.addon.';
var remoteButtons = require('./remotebuttons');

// webOS 11's native key filters; see the header.
var HOME_KEY_CODE = 773;
var HOME_BAR_HOLD_MS = 800;
/*
 * Linux evdev codes (LG's xkb table less 8, confirmed on OLED65C45LA, webOS
 * 11.2.0) used by the native Weston key filter when the TV's xkb key table is
 * missing or omits an entry.
 */
var NATIVE_FALLBACK_CODES = {
  netflix: 1037, amazon: 1038, disneyplus: 1042, lgchannels: 1043, rakutentv: 1044, new: 1116,
  movies: 1083, hulu: 1095, iplayer: 1130, freeviewplay: 1099, slingtv: 1107, globoplay: 1045,
  shahid: 1092, ivi: 1039, okko: 1047, kinopoisk: 1088, shop: 1112, alexa: 1086,
  stan: 1111, googleassistant: 1117, yandex: 1114, voice: 428, apps: 1098, homehub: 1023, multikey: 1124,
  screenremote: 994, teletext: 779, textoption: 780, livezoom: 1027, ad: 829, programlist: 787, dash: 771,
  channelup: 402, channeldown: 403, previouschannel: 772, guide: 362, input: 241, settings: 139,
  livetv: 377, search: 217, info: 358, help: 934, red: 398, green: 399, yellow: 400, blue: 401,
  vkvideo: 1125, premier: 1126, youtube: 1137
};
var settingsBarReadAheadFn = function () {};
var nativeRawTable = null;
var nativeTargets = {};
var nativeKeyDown = {};
var nativePressState = {};
var nativeHoldTimers = {};
var nativeHoldFired = {};
var nativeHaHoldActive = {};
var nativeRepeatCount = {};
var nativeScreenOffArm = {};
var nativePowerOffArm = {};
var nativeHomeHoldTimer = null;
var nativeHomeDown = false;
var nativeHomePressSeq = 0;
var nativeHoldMs = KEY_HOLD_MS;
var nativeHomeHoldMs = HOME_BAR_HOLD_MS;
/** @type {function(function(): void, number): any} */
var nativeHoldSetTimeout = function (fn, ms) { return setTimeout(fn, ms); };
/** @type {function(any): void} */
var nativeHoldClearTimeout = function (t) { clearTimeout(t); };
var nativeInfoPress = 0;
var nativeGuidePress = 0;
var nativeHomeBarRepairing = false;
/** @type {function(): boolean} */
var nativeKeyFilterAllowedFn = function () { return true; };
var nativeApplySeq = 0;
var nativeFilterFailed = false; // the filter was wanted and did not start
var nativeBrightnessBusy = false;
var nativeBrightnessPending = 0;

// Defer a hold-timer firing past the loop's poll and close phases so a queued
// release or socket EOF/close cancels the hold first. Two setImmediate turns
// guarantee poll + close have run on every Node/libuv version without relying
// on setTimeout(fn, 0) + unref(), which in Node 0.10-8.12 can compute a 0 ms
// delay across a millisecond tick and fire in the same uv__run_timers pass.
function deferNativeHold(fn) {
  setImmediate(function () {
    setImmediate(fn);
  });
}

function clearNativeTimers() {
  Object.keys(nativeHoldTimers).forEach(function (c) { nativeHoldClearTimeout(nativeHoldTimers[c]); });
  Object.keys(nativeHaHoldActive).forEach(function (c) {
    var tHa = Object.prototype.hasOwnProperty.call(nativeTargets, c) ? nativeTargets[c] : null;
    if (tHa) onHomeAssistantButton(tHa.key, 'hold_stop');
  });
  nativeHoldTimers = {};
  nativeKeyDown = {};
  nativePressState = {};
  nativeHoldFired = {};
  nativeHaHoldActive = {};
  nativeRepeatCount = {};
  nativeScreenOffArm = {};
  nativePowerOffArm = {};
  nativeBrightnessBusy = false;
  nativeBrightnessPending = 0;
  if (nativeHomeHoldTimer) { nativeHoldClearTimeout(nativeHomeHoldTimer); nativeHomeHoldTimer = null; }
  nativeHomeDown = false;
  nativeHomePressSeq++;
}

function nativeFilterPossible() {
  return nativeKeyFilter.installed() && !relayOn() && !keysOnTv() &&
    (nativeFilters === true || (nativeFilters === null && webosMajor >= 11));
}

// **Full remote keys (webOS 11)** on the Server tab is on unless switched off.
function nativeFilterAvailable() {
  return nativeKeyFilterAllowedFn() && nativeFilterPossible();
}

function readRawKeyTable() {
  if (nativeRawTable) return nativeRawTable;
  var out = {};
  var text = '';
  try { text = fs.readFileSync(keyTablePath, 'utf8'); } catch (e) { nativeRawTable = out; return out; }
  text.split('\n').forEach(function (line) {
    var m = /<([A-Za-z0-9_]+)>\s*=\s*(\d+)\s*;/.exec(line);
    if (m) out[m[1]] = parseInt(m[2], 10);
  });
  nativeRawTable = out;
  return out;
}

function nativeCodeFor(def) {
  if (!def) return 0;
  if (def.number) return (Number(def.key.slice(3)) + 9) % 10 + 2;
  if (def.qtKey) return FKEY_CODES[Number(def.key.slice(4)) - 1];
  var raw = readRawKeyTable();
  if (def.lg && raw[def.lg] > 8) return raw[def.lg] - 8;
  return NATIVE_FALLBACK_CODES[def.key] || 0;
}

// Programme info is local to IPTV and Home. Elsewhere LG must be able
// to replay the original button, including when it was assigned as a hold.
function canReplayNativeKey(def) {
  var code = nativeCodeFor(def);
  return code > 0 && code <= SEND_KEY_MAX;
}

// Keep older assignments on disk, but leave unsupported buttons with LG.
function omitUnreplayableInfo(map) {
  Object.keys(map).forEach(function (key) {
    if (map[key] === PROGRAMME_INFO && !canReplayNativeKey(keyByName(key))) delete map[key];
  });
}

function nativeFilterKeys() {
  return KEYS.filter(function (k) { return nativeCodeFor(k) > 0; });
}

var NATIVE_FILTERS_KEY = 'com.webos.surfacemanager.keyFiltersCpp';
var KEY_ACTION_PREFIX = 'com.webos.keyaction.';
// Keys skipped when syncing LG's other.mapping_info wake list.
var MAPPING_SKIP = { guide: true, homehub: true, channelup: true, channeldown: true };
var urgentLuna = null;
var OTHER_CATEGORY = 'other';
var MAPPING_KEY = 'mapping_info';

/*
 * The keys that can be changed, in the order shown. Each is a symbol the
 * compositor's filters match on; the title is what the remote prints. The
 * Amazon button is Alexa on some remotes, and the Prime Video button on most.
 */
/*
 * lg: LG's name for the button in its key table (/usr/share/X11/xkb/keycodes/lg),
 * where the TV's code is the Linux input code + 8 and the comment names the Qt
 * key the filters see. log: the button_type lginput2 logs for a press, where
 * seen. keyTable: offered only where the TV's key table maps lg to the
 * symbol. docs/development/remote-keys.md is made from these (scripts/gen-remote-keys-doc.js).
 *
 * regions: the countries (smartServiceCountryCode2) whose remotes have the
 * key. LG ships one filter set to many regions, so a UK C2 names Hulu and Sling
 * TV too; the dashboard keeps a key from elsewhere out of the way.
 */
var KEYS = [
  { key: 'netflix', lg: 'IR_KEY_NETFLIX', log: 'KEY_NETFLIX', symbol: 'WebOS.Key_webOS_Netflix', title: 'Netflix' },
  { key: 'amazon', lg: 'IR_KEY_AMAZON', log: 'KEY_AMAZON', symbol: 'WebOS.Key_webOS_Amazon', title: 'Prime Video' },
  { key: 'disneyplus', lg: 'IR_KEY_DISNEYPLUS', log: 'KEY_DISNEY', symbol: 'WebOS.Key_webOS_Disneyplus', title: 'Disney+' },
  { key: 'lgchannels', lg: 'IR_KEY_LGCHANNELS', log: 'KEY_LGCHANNELS', symbol: 'WebOS.Key_webOS_LGChannels', title: 'LG Channels' },
  // The TV button among the streaming buttons of a standard remote (Linux 1116
  // on a 32LM637BPLA). LG's list calls it new and opens LG Channels from it, or
  // the store where that is not installed. Not livetv, which is IR_KEY_TV.
  { key: 'new', lg: 'IR_KEY_NEW', symbol: 'WebOS.Key_webOS_New', title: 'TV (LG Channels)' },
  { key: 'rakutentv', lg: 'IR_KEY_RAKUTENTV', log: 'KEY_RAKUTEN', symbol: 'WebOS.Key_webOS_RakutenTV', title: 'Rakuten TV' },
  // The Movies button on 2020 remotes (the MR20's white MOVIES key). LG's
  // filters open whichever film store the region has from it, a hotkey id
  // from the settings service, under the key it called USP on 2019 sets.
  { key: 'movies', lg: 'IR_KEY_USP', symbol: 'WebOS.Key_webOS_USP', title: 'Movies' },
  { key: 'hulu', lg: 'IR_KEY_HULU', symbol: 'WebOS.Key_webOS_Hulu', title: 'Hulu', regions: ['us'] },
  { key: 'iplayer', lg: 'IR_KEY_IPLAYER', symbol: 'WebOS.Key_webOS_IPlayer', title: 'BBC iPlayer', regions: ['gb'] },
  { key: 'freeviewplay', lg: 'IR_KEY_FREEVIEWPLAY', symbol: 'WebOS.Key_webOS_FreeviewPlay', title: 'Freeview Play', regions: ['gb'] },
  { key: 'slingtv', lg: 'IR_KEY_SLINGTV', symbol: 'WebOS.Key_webOS_SlingTV', title: 'Sling TV', regions: ['us'] },
  { key: 'globoplay', lg: 'IR_KEY_GLOBOPLAY', symbol: 'WebOS.Key_webOS_Globoplay', title: 'Globoplay', regions: ['br'] },
  { key: 'shahid', lg: 'IR_KEY_SHAHID', symbol: 'WebOS.Key_webOS_Shahid', title: 'Shahid', regions: ['ae'] },
  // Verified in a C3's webOS 11 mapping_info, and in appLaunch.js / xkb keycodes
  // on an OLED48C3RLA (webOS 10.3.1, fw 33.31.68) and an OLED42C24LA (webOS 9.2.2) (#2003).
  { key: 'ivi', lg: 'IR_KEY_IVI', symbol: 'WebOS.Key_webOS_IVI', title: 'Ivi', regions: ['ru', 'by', 'kz'] },
  { key: 'okko', lg: 'IR_KEY_OKKO', symbol: 'WebOS.Key_webOS_Okko', title: 'Okko', regions: ['ru', 'by', 'kz'] },
  { key: 'kinopoisk', lg: 'IR_KEY_KINOPOISK', symbol: 'WebOS.Key_webOS_Kinopoisk', title: 'Kinopoisk', regions: ['ru', 'by', 'kz'] },
  { key: 'shop', lg: 'IR_KEY_SHOP', symbol: 'WebOS.Key_webOS_Shop', title: 'LG Shop', regions: ['ru', 'by', 'kz'] },
  // Verified in an OLED48C6PSA's webOS 11 mapping_info (#1738); older Qt key symbols are unverified.
  { key: 'stan', title: 'Stan', nativeMapping: true },
  { key: 'youtube', log: 'KEY_YOUTUBE', title: 'YouTube', nativeMapping: true },
  // Verified in an OLED55C6RLA's webOS 11 mapping_info, with the MR26GA's Video and Premier buttons.
  { key: 'vkvideo', title: 'VK Video', nativeMapping: true },
  { key: 'premier', title: 'Premier', nativeMapping: true },
  // The voice assistants' own buttons on recent Magic Remotes: LG's filters
  // launch Alexa or the Google Assistant on a press, as for a streaming
  // button. The microphone button (Key_webOS_Voice) drives voice control; set
  // to anything else, a press and a hold both do that instead, and voice
  // control comes back with LG's own (a CX, webOS 5.5).
  { key: 'alexa', lg: 'IR_KEY_ALEXA', log: 'KEY_ALEXAVOICE', symbol: 'WebOS.Key_webOS_ALEXA', title: 'Alexa' },
  { key: 'googleassistant', lg: 'IR_KEY_GOOGLEVOICE', symbol: 'WebOS.Key_webOS_GoogleVoice', title: 'Google Assistant' },
  { key: 'yandex', lg: 'IR_KEY_YANDEX', symbol: 'WebOS.Key_webOS_Yandex', title: 'Yandex Alice', regions: ['ru', 'by', 'kz'] },
  { key: 'voice', lg: 'RF_KEY_VOICE', log: 'KEY_VOICE', symbol: 'WebOS.Key_webOS_Voice', title: 'Microphone', replacesVoice: true },
  { key: 'apps', lg: 'IR_KEY_APPS', symbol: 'WebOS.Key_webOS_Apps', title: 'Apps' },
  // Home Hub is the MR25's house-in-a-circle button (IR 1031); the ? button
  // (IR 1132) is LG's custom button, with an action of its own when held.
  //
  // Home Hub and ? are also filter keys where LG's JavaScript filters name
  // them, as appLaunch.js does on an OLED48C56LB (webOS 10.3.0): Home Hub as
  // Qt.Key_Video, opening the app LG sets for it (inputHubAction) or the input
  // picker; ? opening the accessibility menu on a press and its overlay on a
  // 2 s hold. Set there, a key takes both press and hold, as the microphone
  // does, as on webOS 11 through the native key filter.
  //
  // Qt.Key_Video is a plain Qt key that another firmware could give another
  // button, so Home Hub is offered only where LG's key table
  // (/usr/share/X11/xkb/keycodes/lg) gives it to the Home Hub button, named
  // lg: keyTable.
  { key: 'homehub', log: 'KEY_HOMEDASHBOARD', symbol: 'Qt.Key_Video', lg: 'IR_KEY_INPUT_HUB', keyTable: true, title: 'Home Hub' },
  { key: 'multikey', lg: 'IR_KEY_MULTIKEY', log: 'KEY_MULTIKEY', symbol: 'WebOS.Key_webOS_Multikey', title: '? button' },
  // The 123 button, a filter key only: appLaunch.js on an OLED48C56LB (webOS
  // 10.3.0) shows LG's on-screen remote on a press (systemUIManager,
  // com.webos.app.screenremote: user manual, Sport, Quick Help and the colour
  // keys), hands it to YouTube and apps that ask for it, and a hold toggles
  // audio description. Set, the filter takes all of that.
  // fromPlugin: also where LG's filters leave it out, as on a B8 (webOS 4.4),
  // whose MR18 sends it (Linux code 994) to no filter of LG's.
  { key: 'screenremote', lg: 'IR_KEY_SCREEN_REMOTE', log: 'KEY_SCREEN_REMOTE', symbol: 'WebOS.Key_webOS_ScreenRemote', title: '123 button', filterOnly: true, fromPlugin: true },
  // Buttons of remotes sold with a tuner, read on a B8 (webOS 4.4.3) with an
  // MR18: Text and T.Opt are teletext's (Linux 779 and 780), which LG answers
  // with "This function is not available" outside Live TV with teletext, and
  // Live Zoom (1027) and AD, audio description. Offered where the TV's WebOS
  // module defines the key, as LG's filters name only some of them.
  { key: 'teletext', lg: 'IR_KEY_TELETEXT', symbol: 'WebOS.Key_webOS_Teletext', title: 'Text', filterOnly: true, fromPlugin: true },
  { key: 'textoption', lg: 'IR_KEY_TEXTOPTION', symbol: 'WebOS.Key_webOS_TextOption', title: 'T.Opt', filterOnly: true, fromPlugin: true },
  { key: 'livezoom', lg: 'IR_KEY_LIVE_ZOOM', symbol: 'WebOS.Key_webOS_LiveZoom', title: 'Live Zoom', filterOnly: true, fromPlugin: true },
  { key: 'stb', log: 'KEY_STB_POWER', title: 'STB Power', filterOnly: true },
  { key: 'ad', lg: 'IR_KEY_AD', symbol: 'WebOS.Key_webOS_AudioDescription', title: 'AD', filterOnly: true, fromPlugin: true },
  // List / Guide beside 0 on remotes such as the MR21GC (Linux 787, XKB 795).
  { key: 'programlist', lg: 'IR_KEY_PRLIST', symbol: 'WebOS.Key_webOS_ProgramList', title: 'List / Guide', filterOnly: true, fromPlugin: true },
  // Minus / List on some MR21s, LG's key for the dash in a channel number
  // (Linux 771, XKB 779, #3159). Held, that remote sends Guide in its place, so
  // the filter never sees it stay down.
  { key: 'dash', lg: 'IR_KEY_DASH', symbol: 'WebOS.Key_webOS_ChannelDash', title: 'Minus / List', filterOnly: true, fromPlugin: true },
  // The number keys. LG's own filter (systemUi.js handleMagicNumber) times
  // each: a press is passed on as the digit, and a 1 s hold opens what Quick
  // Access sets for it. Set here, the filter takes the key before LG's, so it
  // no longer types its digit or opens its Quick Access. Offered where LG's
  // filters handle number keys at all.
  { key: 'num1', symbol: 'Qt.Key_1', title: '1', filterOnly: true, number: true },
  { key: 'num2', symbol: 'Qt.Key_2', title: '2', filterOnly: true, number: true },
  { key: 'num3', symbol: 'Qt.Key_3', title: '3', filterOnly: true, number: true },
  { key: 'num4', symbol: 'Qt.Key_4', title: '4', filterOnly: true, number: true },
  { key: 'num5', symbol: 'Qt.Key_5', title: '5', filterOnly: true, number: true },
  { key: 'num6', symbol: 'Qt.Key_6', title: '6', filterOnly: true, number: true },
  { key: 'num7', symbol: 'Qt.Key_7', title: '7', filterOnly: true, number: true },
  { key: 'num8', symbol: 'Qt.Key_8', title: '8', filterOnly: true, number: true },
  { key: 'num9', symbol: 'Qt.Key_9', title: '9', filterOnly: true, number: true },
  { key: 'num0', symbol: 'Qt.Key_0', title: '0', filterOnly: true, number: true },
  // The channel rocker. On webOS 10 and below the JavaScript key filter names
  // it (symbol), where a key that is set is accepted and so no longer changes
  // the channel; on webOS 11 the native Weston key filter takes its code (402, 403).
  // fromPlugin: offered too where LG's filters leave the key out but the
  // TV's WebOS module defines it, as on a B8 (webOS 4.4), whose filters name
  // no channel key though every LG remote has them.
  { key: 'channelup', lg: 'IR_KEY_CH_UP', log: 'KEY_CHANNELUP', symbol: 'WebOS.Key_webOS_ChannelUp', title: 'Channel up', fromPlugin: true },
  { key: 'channeldown', lg: 'IR_KEY_CH_DOWN', log: 'KEY_CHANNELDOWN', symbol: 'WebOS.Key_webOS_ChannelDown', title: 'Channel down', fromPlugin: true },
  // The previous-channel button, on no LG Magic Remote but sent by universal
  // remotes (infrared code 26, Linux 772, LG's FLASHBACK). Left on LG's own, it
  // reaches Live TV, and an app's page as key code 1007.
  { key: 'previouschannel', lg: 'IR_KEY_FLASHBACK', symbol: 'WebOS.Key_webOS_ChannelBack', title: 'Previous channel', filterOnly: true, fromPlugin: true },
  { key: 'recent', symbol: 'WebOS.Key_webOS_Recent', title: 'Recent', filterOnly: true },
  // heldSymbol: a Magic Remote times these itself and, held, sends another key
  // in place of the button's own (an MR22N's Guide sends List, its Settings
  // LG's all settings key), so the filter never sees the button stay down.
  // An MR21N sends the two the other way round: remotes.json's swappedHolds.
  { key: 'guide', lg: 'IR_KEY_GUIDE', log: 'KEY_GUIDE', symbol: 'WebOS.Key_webOS_TVGuide', title: 'Guide', heldSymbol: 'WebOS.Key_webOS_ProgramList' },
  { key: 'input', lg: 'IR_KEY_TV_VIDEO', symbol: 'WebOS.Key_webOS_InputSource', title: 'Input', heldSymbol: 'Qt.Key_Video' },
  { key: 'settings', lg: 'IR_KEY_MENU', symbol: 'WebOS.Key_webOS_Settings', title: 'Settings', heldSymbol: 'Qt.Key_Option' },
  { key: 'livetv', lg: 'IR_KEY_TV', symbol: 'WebOS.Key_webOS_InputTV', title: 'TV' },
  { key: 'search', lg: 'IR_KEY_SEARCH', symbol: 'Qt.Key_Search', title: 'Search' },
  { key: 'info', lg: 'IR_KEY_INFO', symbol: 'WebOS.Key_webOS_Info', title: 'Info' },
  { key: 'help', lg: 'IR_KEY_EMANUAL', symbol: 'Qt.Key_Help', title: 'Help' },
  { key: 'red', lg: 'IR_KEY_RED', symbol: 'WebOS.Key_webOS_Red', title: 'Red', color: true },
  { key: 'green', lg: 'IR_KEY_GREEN', symbol: 'WebOS.Key_webOS_Green', title: 'Green', color: true },
  { key: 'yellow', lg: 'IR_KEY_YELLOW', symbol: 'WebOS.Key_webOS_Yellow', title: 'Yellow', color: true },
  { key: 'blue', lg: 'IR_KEY_BLUE', symbol: 'WebOS.Key_webOS_Blue', title: 'Blue', color: true },
  /*
   * A USB keyboard's F-keys: the top row's own keys on a full-size keyboard, or
   * held with Fn on a compact one whose top row sends media keys. The TV hands
   * them to the filter under Qt's own names, so they need no measuring.
   *
   * An assigned key is consumed here before LG's own filters, which matters on
   * F2, F4, F5, F7 and F10 to F12: LG would otherwise open the inputs panel,
   * Home, quick settings or LG Channels, or change the volume.
   *
   * There is no Ctrl set. A press of Ctrl+F6 reaches the filter as Meta and D,
   * and Ctrl+F5 as a single code of its own, so the TV rewrites the chord before
   * any filter runs and the F-key is never seen. Measured on a 43UR78006LK.
   *
   * A compact keyboard's top row without Fn is not these keys: F1 sends Browser
   * Back and the rest send browser and media codes, which the TV renames before the filter
   * sees them (bare F1 arrives as WebOS.Key_webOS_CursorHide), so they are left
   * out. Offered on webOS 4 to 10 via the JavaScript filter (qtKey) and on
   * webOS 11 via the native key filter (FKEY_CODES).
   */
  { key: 'kbdF1', symbol: 'Qt.Key_F1', title: 'F1', qtKey: true },
  { key: 'kbdF2', symbol: 'Qt.Key_F2', title: 'F2', qtKey: true },
  { key: 'kbdF3', symbol: 'Qt.Key_F3', title: 'F3', qtKey: true },
  { key: 'kbdF4', symbol: 'Qt.Key_F4', title: 'F4', qtKey: true },
  { key: 'kbdF5', symbol: 'Qt.Key_F5', title: 'F5', qtKey: true },
  { key: 'kbdF6', symbol: 'Qt.Key_F6', title: 'F6', qtKey: true },
  { key: 'kbdF7', symbol: 'Qt.Key_F7', title: 'F7', qtKey: true },
  { key: 'kbdF8', symbol: 'Qt.Key_F8', title: 'F8', qtKey: true },
  { key: 'kbdF9', symbol: 'Qt.Key_F9', title: 'F9', qtKey: true },
  { key: 'kbdF10', symbol: 'Qt.Key_F10', title: 'F10', qtKey: true },
  { key: 'kbdF11', symbol: 'Qt.Key_F11', title: 'F11', qtKey: true },
  { key: 'kbdF12', symbol: 'Qt.Key_F12', title: 'F12', qtKey: true }
];

/*
 * webOS 2: the buttons that can be held back, by their Linux input code (each
 * one less by 8 than in LG's key table), all among those a Magic Remote says it
 * can send on a 55EG910V (webOS 2.2.3). Back, OK, the arrows, volume, mute and
 * power are not, and the program refuses them too.
 */
var RELAY_CODES = {
  voice: 428, screenremote: 994, guide: 362, programlist: 787, input: 241, settings: 139, info: 358, help: 934,
  channelup: 402, channeldown: 403, red: 398, green: 399, yellow: 400, blue: 401, teletext: 779, textoption: 780, ad: 829
};
// { offered(), hold(codes) }, lib/homerelay's, or null.
var relay = null;
// Linux code -> { key, id } of the buttons held back now.
var relayTargets = {};

function relayOn() { return !!relay && !!relay.offered(); }

var lunaFn = null;
// Told when a key is set to open the input bar (lib/inputbar.js preloads it).
var keySetFn = null;
/** @type {function(boolean): void} */
var speakerBarChangedFn = function () {}; // told when the speaker bar is switched on or off
var tvVolumeBarChangedFn = function () {}; // told when the TV's own volume in the overlay is switched on or off
/** @type {function(number, function(Object): void): void} */
var speakerOverlayFn = function (level, cb) { cb({ ok: false }); }; // draws a level in the overlay (webOS 11)
var haVoiceAvailableFn = function () { return false; };
// Whether the TV's hotkey app has the signal info overlay (util.signalInfoSupported).
var signalInfoFn = function () { return false; };
// Whether the TV keeps LG's CEC log, where a sound system's level is read
// (lib/cecvolume): not on webOS 4 (a B8) or 5 (a CX).
var cecLogFn = function () { return true; };
// Whether a network soundbar is paired, which gives its own level where there is no log (lib/networkvolume).
var soundbarPairedFn = function () { return false; };
// Whether the Linux CEC monitor works, which reads the level where there is neither (lib/cecdevice).
var cecMonitorFn = function () { return false; };
var haVoiceChangedFn = function (on) { return on; }; // told whether a key is set to Home Assistant voice, after each save
// Installs or removes the input bar's app, (action, cb) as tvweb.js's tvApp;
// null where this server cannot.
var barAppFn = null;
// Whether a further press closes the input bar, as the Inputs tab sets it.
var inputBarPressClosesFn = function () { return false; };
// Whether this TV is offered the input bar (lib/inputbar.js allowed).
var barAllowedFn = function () { return false; };
/*
 * Glasshouse Bar on a key, beside Glasshouse Home (#1499): its app installed
 * or removed as the input bar's, offered where the bars are, lib/homebar told
 * when a key is set to it so it keeps it loaded, and its app left on the TV
 * while the Bar is the launcher.
 */
var homeBarAppFn = null;
var homeBarAllowedFn = function () { return false; };
var homeBarKeySetFn = null;
var homeBarLauncherFn = function () { return false; };
// Whether Glasshouse Home has the Home key open Glasshouse Bar over an app or an input (lib/home.js opensBar).
var homeOpensBarFn = function () { return false; };
// Whether Glasshouse Home shows TV & Radio, where the Home key opens the Bar too (lib/home.js tvUp).
var homeTvFn = function () { return false; };
// Whether Glasshouse Home's own view is in front (lib/home.js viewInFront).
var homeInFrontFn = function () { return false; };
var haBarAppFn = null;
var haBarAllowedFn = function () { return false; };
var haBarKeySetFn = null;
var haBarKeptFn = function () { return false; };
var settingsBarAppFn = null;
var settingsBarAllowedFn = function () { return false; };
var settingsBarKeySetFn = null;
// Whether the bar's app can be put on this TV and kept loaded, which the brightness keys' on-screen level needs.
function barAvailable() { return !!barAppFn && barAllowedFn(); }
var inputNames = null;
var stateDir = '/var/lib/tvweb';
var filtersDir = LG_FILTERS_DIR;
// The QML module that defines WebOS.Key_webOS_*, for keys LG's own filters do
// not name (fromPlugin).
var WEBOS_PLUGIN = '/usr/lib/qt5/qml/WebOS/Global/libwebosglobalplugin.so';
var webosPlugin = WEBOS_PLUGIN;
var tvKeys = null;      // the symbols this TV's filters name, read once
var LG_KEY_TABLE = '/usr/share/X11/xkb/keycodes/lg';
var keyTablePath = LG_KEY_TABLE;
var nativeFilters = null; // whether configd names native filters, once answered
var nativeFilterInChain = false; // whether configd's keyFiltersCpp includes our handler
// LG's own volume view in the compositor. Glasshouse's volume looks stand in for
// it and read the level from the same audio service, so they are offered only
// where this file is and reads LS.audioService.volume (webOS 4 builds its views
// into the compositor, and webOS 11's Weston has none).
var STARFISH_VOLUME = '/usr/lib/qml/WebOSCompositor/views/volume/StarfishVolume.qml';
var starfishVolume = STARFISH_VOLUME;
var starfishVolumeFound = null;
var readPictureFn = null;   // lib/telemetry's getPictureEngineInfo, for HDR
var surfaceToneFn = function () { return 'graphite'; }; // the Appearance tab's colour
var transparentBarsFn = function () { return false; };
var noticesFn = function () { return false; }; // whether LG's notices take the bars' look
var switcherFound = null; // whether the TV has INPUT_SWITCHER, once answered
var SubscriptionCtor = null; // luna.Subscription, to follow LG's settings
/** @type {typeof import('./services') | null} */
var servicesModule = null;  // to switch LG's voice assistant off and on
// Whether MQTT is on, for the Home Assistant choice.
var homeAssistantOn = function () { return false; };
var onHomeAssistantButton = function (_button, _action) {};
var homeAssistantHolds = {};
var homeAssistantHoldHistory = {};
var homeAssistantHoldOrder = [];
var homeAssistantSequences = {};
var homeAssistantSequenceOrder = [];
// An IPTV playlist, and a way to open its guide: the guide is a key's choice.
/** @type {function(): boolean} */
var homeGuideOn = function () { return false; };
// The app the filter opens for the guide where Glasshouse Home's view is not in
// Home's place (the Glasshouse IPTV app), and how it is put on the TV.
var homeGuideAppFn = function () { return ''; };
var homeGuidePrepareFn = function (cb) { cb(true); };
// Whether LG's Home's id opens Glasshouse Home, as on webOS 7 and later while it is on.
var homeIsGlasshouseFn = function () { return false; };
// PicCap installed on webOS 3+: Ambient light toggle is a key's choice.
/** @type {function(): boolean} */
var piccapOn = function () { return false; };
var soundKey = null;
// lib/addons, for the add-ons a key can open; null where there is none.
/** @type {typeof import('./addons') | null} */
var addonsModule = null;
var screenshotsOn = function () { return false; };
var muteDimOn = function () { return false; };
var takeScreenshot = function (id) {};
var stbSettingsDir;
var watchStb = function (on) {};
/** @type {function(boolean): void} */
var watchScreenshotKeys = function () {};
var screenshotCodes = null;
var screenshotTargets = {};
var piccapToggleFn = null;
// The server's port, for the filter to ask it to toggle PicCap.
var serverPort = 8080;
var piccapToggleBusy = false;
// Told when the compositor was restarted for a change to LG's key handler, so Glasshouse Home's view can be opened again.
var compositorRestartedFn = function () {};
var compositorRestartingFn = function () {};
var reapplyDelayMs = 1000;
// The LG remotes in use, as cb({ auto: catalogue entries (null for one not catalogued), detected: what lib/remotedetect found }).
var detectRemotesFn = null;
// The catalogue entry of the remote paired now, or null.
var pairedRemoteFn = function () { return null; };

function init(opts) {
  opts = opts || {};
  homeAdjustStepFn = opts.homeAdjustStep || null;
  homeAdjust = false;
  homeAdjustId = '';
  lunaFn = opts.luna || null;
  urgentLuna = opts.lunaUrgent || opts.luna || null;
  relay = opts.relay || null;
  relayTargets = {};
  keySetFn = typeof opts.onInputBarKey === 'function' ? opts.onInputBarKey : null;
  tvVolumeBarChangedFn = typeof opts.tvVolumeBarChanged === 'function' ? opts.tvVolumeBarChanged : function () {};
  speakerBarChangedFn = typeof opts.speakerBarChanged === 'function' ? opts.speakerBarChanged : function () {};
  speakerOverlayFn = typeof opts.speakerOverlay === 'function' ? opts.speakerOverlay : function (level, cb) { cb({ ok: false }); };
  haVoiceAvailableFn = typeof opts.haVoiceAvailable === 'function' ? opts.haVoiceAvailable : function () { return false; };
  signalInfoFn = typeof opts.signalInfo === 'function' ? opts.signalInfo : function () { return signalInfoSupported(); };
  cecLogFn = typeof opts.cecLog === 'function' ? opts.cecLog : function () { return true; };
  soundbarPairedFn = typeof opts.soundbarPaired === 'function' ? opts.soundbarPaired : function () { return false; };
  cecMonitorFn = typeof opts.cecMonitor === 'function' ? opts.cecMonitor : function () { return false; };
  haVoiceChangedFn = typeof opts.haVoiceChanged === 'function' ? opts.haVoiceChanged : function (on) { return on; };
  starfishVolume = opts.starfishVolume || STARFISH_VOLUME;
  starfishVolumeFound = null;
  readPictureFn = typeof opts.readPicture === 'function' ? opts.readPicture : null;
  surfaceToneFn = typeof opts.surfaceTone === 'function' ? opts.surfaceTone : function () { return 'graphite'; };
  transparentBarsFn = typeof opts.transparentBars === 'function' ? opts.transparentBars : function () { return false; };
  noticesFn = typeof opts.notices === 'function' ? opts.notices : function () { return false; };
  barAppFn = typeof opts.inputBarApp === 'function' ? opts.inputBarApp : null;
  barAllowedFn = typeof opts.inputBarAllowed === 'function' ? opts.inputBarAllowed : function () { return false; };
  inputBarPressClosesFn = typeof opts.inputBarPressCloses === 'function' ? opts.inputBarPressCloses : function () { return false; };
  homeBarAppFn = typeof opts.homeBarApp === 'function' ? opts.homeBarApp : null;
  homeBarAllowedFn = typeof opts.homeBarAllowed === 'function' ? opts.homeBarAllowed : function () { return false; };
  homeBarKeySetFn = typeof opts.onHomeBarKey === 'function' ? opts.onHomeBarKey : null;
  homeBarLauncherFn = typeof opts.homeBarLauncher === 'function' ? opts.homeBarLauncher : function () { return false; };
  homeOpensBarFn = typeof opts.homeOpensBar === 'function' ? opts.homeOpensBar : function () { return false; };
  homeTvFn = typeof opts.homeTv === 'function' ? opts.homeTv : function () { return false; };
  homeInFrontFn = typeof opts.homeInFront === 'function' ? opts.homeInFront : function () { return false; };
  haBarAppFn = typeof opts.haBarApp === 'function' ? opts.haBarApp : null;
  haBarAllowedFn = typeof opts.haBarAllowed === 'function' ? opts.haBarAllowed : function () { return false; };
  haBarKeySetFn = typeof opts.onHaBarKey === 'function' ? opts.onHaBarKey : null;
  haBarKeptFn = typeof opts.haBarKept === 'function' ? opts.haBarKept : function () { return false; };
  settingsBarAppFn = typeof opts.settingsBarApp === 'function' ? opts.settingsBarApp : null;
  settingsBarAllowedFn = typeof opts.settingsBarAllowed === 'function' ? opts.settingsBarAllowed : function () { return false; };
  settingsBarKeySetFn = typeof opts.onSettingsBarKey === 'function' ? opts.onSettingsBarKey : null;
  settingsBarReadAheadFn = typeof opts.settingsBarReadAhead === 'function' ? opts.settingsBarReadAhead : function () {};
  inputNames = opts.inputNames || {};
  if (opts.stateDir) stateDir = opts.stateDir;
  handBackCodes = null;
  nativeRawTable = null;
  nativeTargets = {};
  clearNativeTimers();
  nativeHoldMs = opts.nativeHoldMs || KEY_HOLD_MS;
  nativeHomeHoldMs = opts.nativeHomeHoldMs || HOME_BAR_HOLD_MS;
  nativeHoldSetTimeout = typeof opts.nativeHoldSetTimeout === 'function'
    ? opts.nativeHoldSetTimeout
    : function (fn, ms) { return setTimeout(fn, ms); };
  nativeHoldClearTimeout = typeof opts.nativeHoldClearTimeout === 'function'
    ? opts.nativeHoldClearTimeout
    : function (t) { clearTimeout(t); };
  nativeInfoPress = 0;
  nativeHomeBarRepairing = false;
  nativeKeyFilterAllowedFn = opts.nativeKeyFilterAllowed || function () { return true; };
  nativeFilterFailed = false;
  handBackFn = opts.injectKey || null;
  appSwitcher.configure(idsInUse());
  guideExecFn = opts.guideExec || execFile;
  guideMountInfo = opts.guideMountInfo || '/proc/self/mountinfo';
  profileOverrideDir = opts.profileOverrideDir || PROFILE_OVERRIDE_DIR;
  nativeKeyFilter.init({ luna: lunaFn, stateDir: stateDir, binPath: opts.nativeKeyFilterBin,
    configPath: opts.nativeKeyFilterConfig, sockPath: opts.nativeKeyFilterSock,
    passMs: opts.nativeKeyFilterPassMs, onKey: handleNativeFilterEvent,
    onCancel: cancelNativeFilterPress, needsRelease: needsNativeFilterRelease });
  filtersDir = opts.filtersDir || LG_FILTERS_DIR;
  keyTablePath = opts.keyTablePath || LG_KEY_TABLE;
  webosPlugin = opts.webosPlugin || WEBOS_PLUGIN;
  tvKeys = null;
  nativeFilters = null;
  nativeFilterInChain = false;
  screenOffReapplyMs = Array.isArray(opts.screenOffReapplyMs) ? opts.screenOffReapplyMs : SCREEN_OFF_REAPPLY_MS;
  clearScreenOffReapply();
  switcherFound = null;
  watchLg(false);
  reapplied = [];
  SubscriptionCtor = opts.subscription || null;
  levelBar.init({ luna: lunaFn, subscription: SubscriptionCtor, readStyle: brightnessBarStyle, idleMs: opts.backlightIdleMs });
  followHdr();
  if (toastsTimer) { clearTimeout(toastsTimer); toastsTimer = null; }
  servicesModule = opts.services || null;
  homeAssistantOn = opts.homeAssistant || function () { return false; };
  onHomeAssistantButton = opts.onHomeAssistantButton || function () {};
  homeAssistantHolds = {};
  homeAssistantHoldHistory = {};
  homeAssistantHoldOrder = [];
  homeAssistantSequences = {};
  homeAssistantSequenceOrder = [];
  homeGuideOn = opts.homeGuide || function () { return false; };
  homeGuideAppFn = opts.homeGuideApp || function () { return ''; };
  homeGuidePrepareFn = opts.prepareHomeGuide || function (cb) { cb(true); };
  homeIsGlasshouseFn = opts.homeIsGlasshouse || function () { return false; };
  soundKey = opts.soundKey || null;
  piccapOn = typeof opts.piccap === 'function' ? opts.piccap : function () { return false; };
  addonsModule = opts.addons || null;
  // Screenshots are off until switched on on the Tools tab (lib/screenshots.js).
  screenshotsOn = typeof opts.screenshots === 'function' ? opts.screenshots : function () { return false; };
  muteDimOn = typeof opts.muteDim === 'function' ? opts.muteDim : function () { return false; };
  takeScreenshot = opts.takeScreenshot || function () {};
  stbSettingsDir = opts.stbSettingsDir || '/mnt/lg/cmn_data/irdbmanager/setting';
  watchStb = opts.watchStb || function () {};
  watchScreenshotKeys = opts.watchScreenshotKeys || function () {};
  screenshotCodes = null;
  screenshotTargets = {};
  piccapToggleFn = typeof opts.togglePiccap === 'function' ? opts.togglePiccap : null;
  serverPort = parseInt(opts.port, 10) || 8080;
  webosMajor = parseInt(opts.webosVersion, 10) || 0;
  holdFirstMs = opts.holdFirstMs || HOLD_FIRST_MS;
  holdRepeatMs = opts.holdRepeatMs || HOLD_REPEAT_MS;
  stopHold();
  piccapToggleBusy = false;
  compositorRestartedFn = opts.compositorRestarted || function () {};
  compositorRestartingFn = opts.compositorRestarting || function () {};
  detectRemotesFn = typeof opts.detectRemotes === 'function' ? opts.detectRemotes : null;
  pairedRemoteFn = typeof opts.pairedRemote === 'function' ? opts.pairedRemote : function () { return null; };
  lastSwaps = null;
  if (typeof opts.reapplyDelayMs === 'number') reapplyDelayMs = opts.reapplyDelayMs;
  powerTimers.forEach(function (t) { clearTimeout(t); });
  powerTimers = [];
  lastPowerState = null;
  screenOffSeq = {};
  guidePatchDeferred = false;
  guidePatchDeferredApp = '';
  guidePatchDeferLogged = false;
  clearTimeout(guidePatchTimer);
  guidePatchFront = '';
  guidePatchRetriesMs = opts.guidePatchRetriesMs || GUIDE_PATCH_RETRIES_MS;
  powerRechecksMs = opts.powerRechecksMs || POWER_RECHECKS_MS;
  if (lunaFn && fs.existsSync(toastsMarker())) unmuteToasts();
}

// The TV's country as privacy.js learns it, or '' before it has.
function country() {
  try { return fs.readFileSync(path.join(stateDir, 'country'), 'utf8').trim().toLowerCase(); } catch (e) { return ''; }
}

function mapFile() { return path.join(stateDir, 'remotekeys.json'); }
function filterFile() { return path.join(stateDir, 'remotekeys-filter.js'); }
function lgFile() { return path.join(stateDir, 'remotekeys-lg.json'); }

// Every key that can be set, by name, with the title it has on the Remote tab: what the remote catalogue's key ids refer to.
function keyTitles() {
  var out = {};
  KEYS.forEach(function (k) { out[k.key] = k.title; });
  return out;
}

function keyByName(name) {
  for (var i = 0; i < KEYS.length; i++) if (KEYS[i].key === name) return KEYS[i];
  return null;
}

/*
 * The keys this TV's filters name. The compositor's enum may know more, but
 * a key its filters never match on is not one its remotes send. The four
 * colour keys are offered together when any one of them is named: webOS 4's
 * filters only have cases for Yellow and Blue, passing Red and Green straight
 * to the app in front.
 */
// A filter symbol as LG's key table names its Qt key: Qt.Key_Video is Key_Video, WebOS.Key_webOS_Guide Key_webOS_Guide.
function qtName(symbol) {
  return String(symbol || '').replace(/^(Qt|WebOS)\./, '');
}

/*
 * LG's key table, as { button name: { code, qt } }: lines such as
 * "<IR_KEY_INPUT_HUB> = 1031; // Qt::Key_Video=0x010000f3". Empty where the
 * file cannot be read.
 */
function readKeyTable(file) {
  var out = {};
  var text = '';
  try { text = fs.readFileSync(file || keyTablePath, 'utf8'); } catch (e) { return out; }
  text.split('\n').forEach(function (line) {
    var m = /<([A-Za-z0-9_]+)>\s*=\s*(\d+)\s*;\s*\/\/\s*Qt::(\w+)\s*=/.exec(line);
    if (m) out[m[1]] = { code: parseInt(m[2], 10), qt: m[3] };
  });
  return out;
}

function screenshotKeyCodes() {
  if (screenshotCodes) return screenshotCodes;
  var codes = {}, table = readKeyTable();
  Object.keys(remoteButtons.BUTTON_CODES).forEach(function (code) {
    if (+code <= 65535) codes[code] = remoteButtons.BUTTON_CODES[code];
  });
  KEYS.forEach(function (key) {
    // KEY_1 through KEY_0 are 2 through 11 in evdev. LG's XKB table adds 8.
    if (key.number) codes[(Number(key.key.slice(3)) + 9) % 10 + 2] = key.key;
    if (table[key.lg] && table[key.lg].qt === qtName(key.symbol) && table[key.lg].code >= 8) {
      codes[table[key.lg].code - 8] = key.key;
    }
  });
  screenshotCodes = codes;
  return codes;
}

function isScreenshot(id) {
  return typeof id === 'string' && id.indexOf('capture:') === 0;
}

function isAddon(id) {
  return typeof id === 'string' && id.indexOf(ADDON_PREFIX) === 0;
}

// An add-on choice's add-on id and action: { id, action }, action '' for none.
function addonParts(id) {
  var rest = id.slice(ADDON_PREFIX.length), at = rest.indexOf(':');
  return at === -1 ? { id: rest, action: '' } : { id: rest.slice(0, at), action: rest.slice(at + 1) };
}

// What an id opens: { id, params }, the app's id and its launch parameters,
// which only an add-on's action has. Any id but an add-on's is an app's own.
function addonLaunch(id) {
  if (!isAddon(id)) return { id: id };
  var parts = addonParts(id), launch = { id: ADDON_APP_PREFIX + parts.id };
  if (parts.action) launch.params = { action: parts.action };
  return launch;
}

// The installed add-ons a key can open: those the catalog has not revoked.
function usableAddons() {
  if (!addonsModule) return [];
  var list = [];
  try { list = addonsModule.list(); } catch (e) { return []; }
  return list.filter(function (a) { return a && !a.revoked; });
}

// Whether an add-on choice is one this TV can act on now: installed, not revoked, and with that action.
function addonUsable(id) {
  var p = addonParts(id);
  return usableAddons().some(function (a) {
    return a.id === p.id && (!p.action || (a.actions || []).some(function (x) { return x.id === p.action; }));
  });
}

/*
 * The add-ons a key can open: each one, and each action it declares. An
 * action's label is its addon.json's, in every language that gives (label),
 * for the page to show in its own.
 */
function addonChoices() {
  var out = [];
  usableAddons().forEach(function (a) {
    var app = a.app || ADDON_APP_PREFIX + a.id, name = a.title || a.id;
    out.push({ id: ADDON_PREFIX + a.id, title: name, kind: 'addon', app: app, addonTitle: name });
    (a.actions || []).forEach(function (x) {
      var label = (x.label && x.label.en) || x.id;
      out.push({ id: ADDON_PREFIX + a.id + ':' + x.id, kind: 'addon', app: app, addonTitle: name, label: x.label || { en: label },
        title: msg('srv.remoteKeys.addonAction', '{addon}: {action}', { addon: name, action: label }) });
    });
  });
  return out;
}

// The MR18 input service checks this profile before sending infrared power.
// Only a readable directory with no profile establishes that the button is free.
function stbAvailable() {
  if (webosMajor !== 4) return false;
  var remote = pairedRemoteFn();
  if (!remote || remote.id !== 'MR18') return false;
  try { return fs.readdirSync(stbSettingsDir).indexOf('oss_setting_info_stb.txt') === -1; }
  catch (e) { return false; }
}

function stbAction() {
  var id = keyAction('stb');
  if (id === undefined || !stbAvailable()) return undefined;
  return inEffect({ stb: id }).stb;
}

function runStbAction(id) {
  if (id && id === stbAction()) executeNativeAction('stb', id, 1021);
}

function canCaptureKey(key) {
  if (key === 'stb') return true;
  var codes = screenshotKeyCodes();
  return Object.keys(codes).some(function (code) { return codes[code] === key; });
}

function followScreenshotKeys(map) {
  watchStb(webosMajor === 4 && map.stb !== undefined);
  screenshotTargets = {};
  if (screenshotsOn() && Object.keys(map).some(function (key) { return isScreenshot(map[key]); })) {
    var codes = screenshotKeyCodes();
    Object.keys(codes).forEach(function (code) {
      if (isScreenshot(map[codes[code]])) screenshotTargets[code] = codes[code];
    });
  }
  watchScreenshotKeys(Object.keys(screenshotTargets).length > 0);
}

function handleScreenshotKey(code) {
  var key = screenshotTargets[code];
  if (!key || !screenshotsOn()) return;
  var id = activeMap()[key];
  if (isScreenshot(id)) takeScreenshot(id);
}

function keysOnTv() {
  if (tvKeys) return tvKeys;
  var src = '';
  var jsFilters = false;
  try {
    fs.readdirSync(filtersDir).forEach(function (f) {
      if (/\.js$/.test(f)) {
        src += fs.readFileSync(path.join(filtersDir, f), 'utf8') + '\n';
        jsFilters = true;
      }
    });
  } catch (e) {
    return null;
  }
  var hasColor = KEYS.some(function (k) { return k.color && src.indexOf(k.symbol) !== -1; });
  var plugin = null;
  // Whether the WebOS module defines a key's name, read once and only if needed.
  function inPlugin(symbol) {
    if (plugin === null) {
      try { plugin = fs.readFileSync(webosPlugin).toString('binary'); } catch (e) { plugin = ''; }
    }
    return plugin.indexOf(symbol.replace(/^WebOS\./, '') + '\u0000') !== -1;
  }
  var table = null;
  tvKeys = KEYS.filter(function (k) {
    if (k.nativeMapping || k.key === 'stb') return false;
    if (k.keyTable) {
      // A plain Qt key: only where this firmware gives it to that button.
      if (src.indexOf(k.symbol) === -1) return false;
      if (!table) table = readKeyTable();
      return !!(table[k.lg] && table[k.lg].qt === qtName(k.symbol));
    }
    // A keyboard's spare keys have no case in LG's own files, so they are
    // offered wherever the JavaScript filter runs, which is what reaches them.
    if (k.qtKey) return jsFilters;
    // Number keys: where LG's filters handle them (Qt.Key_1 to Qt.Key_9 as a range).
    if (k.number) return src.indexOf('Qt.Key_1') !== -1;
    if ((k.color && hasColor) || src.indexOf(k.symbol) !== -1) return true;
    return !!k.fromPlugin && inPlugin(k.symbol);
  });
  return tvKeys;
}

// The app the Home key opens, set by Glasshouse Home, or ''.
function readHome() {
  try {
    var j = JSON.parse(fs.readFileSync(mapFile(), 'utf8'));
    return j && typeof j.home === 'string' ? j.home : '';
  } catch (e) {
    return '';
  }
}

// What is set, as { key: id } with '' for a key that does nothing.
function readMap() {
  try {
    var j = JSON.parse(fs.readFileSync(mapFile(), 'utf8'));
    if (!j || typeof j.keys !== 'object') return {};
    var out = {};
    Object.keys(j.keys).forEach(function (k) {
      if (keyByName(k) && typeof j.keys[k] === 'string') out[k] = j.keys[k];
    });
    return out;
  } catch (e) {
    return {};
  }
}

/*
 * What holding a key does, as { key: id }, kept beside what pressing it does.
 * Only where the JavaScript filter runs, which sees a key go down and up.
 */
function readHolds() {
  var out = {};
  try {
    var j = JSON.parse(fs.readFileSync(mapFile(), 'utf8'));
    var holds = j && j.holds && typeof j.holds === 'object' ? j.holds : {};
    Object.keys(holds).forEach(function (k) {
      if (keyByName(k) && typeof holds[k] === 'string' && holds[k]) out[k] = holds[k];
    });
  } catch (e) {}
  return out;
}

// The switch covers five presses and their holds. Keep the owner's choices
// in place for backups and for the apps they need, even while covered.
function numberPadOffered(forBackup) {
  if (forBackup ? nativeFilterPossible() : nativeFilterAvailable()) return true;
  var keys = keysOnTv();
  return !!keys && Object.keys(NUMBER_PAD).every(function (key) { return keys.indexOf(keyByName(key)) !== -1; });
}

function numberPadOn(forBackup) {
  return (readJson(mapFile(), null) || {}).numberPad === true && numberPadOffered(forBackup);
}

function activeMap() {
  var map = readMap();
  if (numberPadOn()) Object.keys(NUMBER_PAD).forEach(function (key) { map[key] = NUMBER_PAD[key]; });
  return map;
}

function activeHolds() {
  var holds = readHolds();
  if (numberPadOn()) Object.keys(NUMBER_PAD).forEach(function (key) { delete holds[key]; });
  return holds;
}

// Only the assignments being replaced have to match the confirmation.
// A button set to do nothing ('') is a choice, too.
function numberPadAssignments(map, holds, qa) {
  var assigned = {};
  Object.keys(NUMBER_PAD).forEach(function (key) {
    if (map[key] !== undefined || holds[key]) assigned[key] = { press: map[key] === undefined ? null : map[key], hold: holds[key] || '' };
  });
  // A Quick Access title may be translated for the page. Compare the
  // underlying app and channel only where the key still types its digit.
  ((qa && qa.keys) || []).forEach(function (k) {
    var key = 'num' + k.key;
    if (NUMBER_PAD[key] && !assigned[key] && k.id) assigned[key] = { quickAccess: k.id, channel: k.channel || '' };
  });
  return assigned;
}

function setNumberPad(on, confirmed, cb, qa) {
  if (!lunaFn || !numberPadOffered()) return cb({ ok: false, error: msg('srv.remoteKeys.badKey', 'This TV does not have that key') });
  if (typeof on !== 'boolean') return cb({ ok: false, error: msg('srv.remoteKeys.badSpeakerBar', 'On or off expected') });
  if (on === numberPadOn()) return cb({ ok: true });
  var map = readMap(), holds = readHolds();
  if (on && !sameValue(confirmed || {}, numberPadAssignments(map, holds, qa))) {
    return cb({ ok: false, error: msg('srv.remoteKeys.numberPadChanged', 'The number keys have changed. Check their assignments and try again.') });
  }
  // Reapply the previous switch state if configd refused it. Keep any
  // other changes made while we waited for its reply.
  save(map, function (r) {
    if (r.ok || numberPadOn() !== on) return cb(r);
    save(readMap(), function () { cb(r); }, undefined, undefined, readHolds(), !on);
  }, undefined, undefined, holds, on);
}

// Every id a press or a hold is set to.
function idsInUse() {
  var map = readMap(), holds = readHolds();
  return Object.keys(map).map(function (k) { return map[k]; })
    .concat(Object.keys(holds).map(function (k) { return holds[k]; }));
}

/*
 * What a key does all the while it is held, or as soon as it goes down: a key
 * pressed for one of these has no hold of its own, and none is set to a hold.
 * Brightness, arrows and volume repeat, voice listens until the key is let go, and
 * screenshots read the press from the remote itself.
 */
function usesHold(id) {
  return isBrightnessAction(id) || id === HA_VOICE || isScreenshot(id) ||
    (typeof id === 'string' && id.indexOf(MEDIA_PREFIX) === 0 &&
      Object.prototype.hasOwnProperty.call(MEDIA_REPEATS, id.substring(MEDIA_PREFIX.length)));
}

// The Linux code a key's press is handed back to LG with, or 0 where it is not known.
var FKEY_CODES = [59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 87, 88];
var handBackCodes = null;
function handBackCode(name) {
  if (!handBackCodes) {
    handBackCodes = {};
    var table = readKeyTable();
    KEYS.forEach(function (k) {
      if (!k.symbol) return;
      if (k.number) { handBackCodes[k.key] = (Number(k.key.slice(3)) + 9) % 10 + 2; return; }
      if (k.qtKey) { handBackCodes[k.key] = FKEY_CODES[Number(k.key.slice(4)) - 1]; return; }
      var entry = table[k.lg], qt = qtName(k.symbol);
      if (!entry || entry.qt !== qt) {
        entry = null;
        Object.keys(table).forEach(function (n) { if (!entry && table[n].qt === qt) entry = table[n]; });
      }
      if (entry && entry.code > 8) handBackCodes[k.key] = entry.code - 8;
    });
  }
  return handBackCodes[name] || 0;
}

/*
 * Whether a key can be given a hold, beside what pressing it is set to
 * (undefined for LG's own). LG's own microphone key listens while it is held.
 * The numbers 1 to 9 as LG has them are held for its Quick Access
 * (lib/quickaccess.js); set to something else, the filter takes the key and
 * the hold is one of these.
 */
function canHold(def, press, isNativeFilter) {
  if (def.key === 'stb') return false;
  if (press === undefined) {
    if (def.replacesVoice || (def.number && def.key !== 'num0')) return false;
    return isNativeFilter ? canReplayNativeKey(def) : handBackCode(def.key) > 0;
  }
  return !usesHold(press);
}

// The holds that still go with what each key's press does.
function fittingHolds(holds, map, isNativeFilter) {
  var out = {};
  Object.keys(holds).forEach(function (k) {
    var def = keyByName(k);
    if (def && holds[k] && canHold(def, Object.prototype.hasOwnProperty.call(map, k) ? map[k] : undefined, isNativeFilter)) out[k] = holds[k];
  });
  return out;
}

// The toast for Home while Glasshouse Home is not yet in place, or ''.
function readStarting() {
  try {
    var j = JSON.parse(fs.readFileSync(mapFile(), 'utf8'));
    return j && typeof j.starting === 'string' ? j.starting : '';
  } catch (e) {
    return '';
  }
}

// The points one brightness press moves, as set on the Remote tab, or 0 where it was not set.
function readStoredBrightnessStep() {
  try {
    var j = JSON.parse(fs.readFileSync(mapFile(), 'utf8'));
    var n = j && j.brightnessStep;
    return typeof n === 'number' && n >= 1 && n <= BRIGHTNESS_MAX_STEP ? n : 0;
  } catch (e) {
    return 0;
  }
}

function brightnessStep() {
  return readStoredBrightnessStep() || BRIGHTNESS_DEFAULT_STEP;
}

/*
 * How the level bar looks: 'lg', a vertical bar at the right edge laid out like
 * the TV's own volume bar, 'horizontal', a pill low on the screen, 'vertical',
 * the same pill upright at the right edge, or 'none', no bar at all. All but
 * 'lg' are kept in the file, so a TV left on the default holds none.
 */
function readStoredBarStyle() {
  try {
    var j = JSON.parse(fs.readFileSync(mapFile(), 'utf8'));
    return j && (j.brightnessBarStyle === 'horizontal' || j.brightnessBarStyle === 'vertical' || j.brightnessBarStyle === 'none') ? j.brightnessBarStyle : '';
  } catch (e) {
    return '';
  }
}

// Whether an ARC receiver's volume is drawn as the volume bar (lib/speakerbar.js), kept with the keys.
function readStoredSpeakerBar() {
  try {
    var j = JSON.parse(fs.readFileSync(mapFile(), 'utf8'));
    return !!(j && j.speakerVolumeBar === true);
  } catch (e) {
    return false;
  }
}

/*
 * Where the filter's bar can draw a sound system's level and there is a source
 * for it. A webOS 4 TV can have a Sonos paired or a CEC adapter to monitor, but
 * its compositor keeps its volume view compiled in and has nowhere for the bar,
 * so that is checked for.
 */
function speakerBarOffered() {
  return barAvailable() && (cecLogFn() || ((soundbarPairedFn() || cecMonitorFn()) && volumeViewFound()));
}

// On, and where the filter's bar can draw it (the filter in the compositor, not webOS 11's native filters).
function speakerBarOn() {
  return readStoredSpeakerBar() && speakerBarOffered();
}

// Where webOS 11's native filters leave that bar nowhere to be drawn, the
// bar's app draws the level in an overlay instead (lib/volumeoverlay.js).
// The overlay itself: all the TV's own volume needs.
function overlayOffered() {
  return nativeFilters === true && !!barAppFn;
}

function speakerOverlayOffered() {
  return overlayOffered() && (cecLogFn() || soundbarPairedFn() || cecMonitorFn());
}

function speakerOverlayOn() {
  return readStoredSpeakerBar() && speakerOverlayOffered();
}

// Whether the TV's own volume is drawn in the overlay (lib/tvvolume.js).
function tvVolumeBarOn() {
  return readStoredVolume().tvBar && overlayOffered();
}

// On, one way or the other: what lib/speakerbar follows the receiver for.
function speakerBarWanted() {
  return speakerBarOn() || speakerOverlayOn();
}

function brightnessBarStyle() {
  return readStoredBarStyle() || 'lg';
}

/*
 * The TV's own volume: 'lg' (LG's bar, the default), 'dial', 'slim' or 'glass'
 * (lib/levelbar's looks in its place), kept in the file as volumeStyle unless
 * it is 'lg'; on webOS 11, whether the overlay draws it, tvVolumeBar in the file; and whether they are dimmed in HDR, on unless volumeHdrDim is
 * false in the file.
 */
// The looks of the volume in the overlay (lib/volumeoverlay.js): the upright pill, or the dial in one of two places.
var OVERLAY_STYLES = ['vertical', 'dial', 'dial-corner'];

function readStoredVolume() {
  try {
    var j = JSON.parse(fs.readFileSync(mapFile(), 'utf8'));
    return {
      style: j && (j.volumeStyle === 'dial' || j.volumeStyle === 'slim' || j.volumeStyle === 'glass') ? j.volumeStyle : '',
      overlayStyle: j && OVERLAY_STYLES.indexOf(j.overlayStyle) !== -1 ? j.overlayStyle : '',
      hdrDim: !(j && j.volumeHdrDim === false),
      tvBar: !!(j && j.tvVolumeBar === true)
    };
  } catch (e) {
    return { style: '', overlayStyle: '', hdrDim: true, tvBar: false };
  }
}

// Whether LG's volume view is a file the filter's bar can stand beside, read once.
function volumeViewFound() {
  if (starfishVolumeFound === null) {
    try { starfishVolumeFound = /LS\.audioService\.volume\b/.test(fs.readFileSync(starfishVolume, 'utf8')); }
    catch (e) { starfishVolumeFound = false; }
  }
  return starfishVolumeFound;
}

// Where Glasshouse's volume looks can be drawn.
function volumeStyleOffered() {
  return barAvailable() && nativeFilters !== true && volumeViewFound();
}

function volumeStyle() {
  return readStoredVolume().style || 'lg';
}

// A look other than LG's chosen, where it can be drawn.
function volumeDisplayOn() {
  return volumeStyle() !== 'lg' && volumeStyleOffered();
}

/*
 * The frame rate on screen during a game (lib/framecounter): 'left' or 'right',
 * the top corner it shows in, or '' while it is off. Kept in the file, and drawn
 * where Glasshouse's volume looks can be. It keeps the filter in the chain, even
 * with no key set.
 */
function readStoredCounter() {
  try {
    var j = JSON.parse(fs.readFileSync(mapFile(), 'utf8'));
    return j && frameCounter.isCorner(j.frameCounter) ? j.frameCounter : '';
  } catch (e) {
    return '';
  }
}

function counterOn() { return !!readStoredCounter() && volumeStyleOffered(); }

// cb({ offered, corner }).
function getFrameCounter(cb) {
  if (!lunaFn) return cb({ offered: false, corner: '' });
  offeredKeys(function (keys, kind) {
    cb({ offered: !!keys && kind !== 'native' && volumeStyleOffered(), corner: readStoredCounter() });
  });
}

// value is 'left', 'right' or 'off'. cb({ ok, error }).
function setFrameCounter(value, cb) {
  if (value !== 'off' && !frameCounter.isCorner(value)) return cb({ ok: false, error: 'off, left or right expected' });
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  if (value !== 'off' && !volumeStyleOffered()) return cb({ ok: false, error: msg('srv.remoteKeys.noVolumeStyle', 'This TV cannot show it') });
  try {
    writeMap(readMap(), readHome(), readStarting(), undefined, undefined, undefined, undefined, undefined, value === 'off' ? '' : value);
  } catch (e) {
    return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
  }
  applyAny(function (ok) {
    cb(ok ? { ok: true } : { ok: false, error: msg('srv.remoteKeys.chainFailed', 'The TV did not take the change') });
  });
}

// The Appearance tab's colour, put on what draws the level bar: nothing for graphite.
function addTone(to) {
  var tone = surfaceToneFn();
  if (tone === 'blue-grey') to.blueGrey = true;
  else if (tone === 'black') to.black = true;
}

/*
 * The Appearance tab's colour changed: the filter's level bar takes it from
 * the next time it shows. Only the configd value is written, and only where
 * something draws that bar, or LG's notices take it too; webOS 11's is given
 * the colour at each launch.
 */
function surfaceToneChanged() {
  if (!lunaFn) return;
  var map = readMap();
  if (!volumeDisplayOn() && !speakerBarOn() && !noticesFn() && !Object.keys(map).some(function (k) { return isBrightnessAction(map[k]); })) return;
  hasNativeFilters(function (yes) {
    if (yes) return;
    writeKeys(activeMap(), function (ok) {
      if (!ok) console.log('remotekeys: the TV did not take the volume display\'s colour');
    }, readHome(), readStarting());
  });
}

// The Appearance tab's switch for LG's notices: the filter goes in for it even with no key set.
function noticesChanged() {
  if (!lunaFn) return;
  applyAny(function (ok) {
    if (!ok) console.log('remotekeys: the TV did not take the look of its notices');
  });
}

/*
 * Whether a further press closes the input bar changed: the filter hands it to
 * the bar the other way from now on. Only where a key opens the bar, and not on
 * webOS 11, whose bar's page goes by the setting itself.
 */
function inputBarPressChanged() {
  if (!lunaFn || !opensInputBar()) return;
  hasNativeFilters(function (yes) {
    if (yes) return;
    writeKeys(activeMap(), function (ok) {
      if (!ok) console.log('remotekeys: the TV did not take what a further press does to the input bar');
    }, readHome(), readStarting());
  });
}

// The server follows HDR only while the dial or slim bar is chosen and dimming is on.
function followHdr() {
  levelBar.watchHdr(volumeDisplayOn() && readStoredVolume().hdrDim && readPictureFn ? readPictureFn : null);
}

// An external speaker's level, for the filter's bar: only where that bar can be
// drawn (the filter in the compositor, not webOS 11's native filters). muted: true draws it as muted.
// quiet: true hands it on for the next key, without drawing it.
function setSpeakerVolume(level, cb, muted, quiet) {
  if (speakerOverlayOn() && quiet) return (cb || function () {})({ ok: false });
  if (speakerOverlayOn()) return speakerOverlayFn(level, cb || function () {});
  if (!speakerBarOn()) return (cb || function () {})({ ok: false });
  levelBar.setSpeakerVolume(level, cb, muted, quiet);
}

// What the bar's app is launched with to show a Brightness key's level.
function brightnessParams(level) {
  /** @type {{glasshouse: string, kind: string, level: number, style: string, blueGrey?: boolean, black?: boolean}} */
  var params = { glasshouse: 'osd', kind: 'brightness', level: level, style: brightnessBarStyle() };
  addTone(params);
  return params;
}

// A Brightness key shows a level bar unless the style is 'none'.
function levelBarShown() {
  return brightnessBarStyle() !== 'none';
}

// Whether a key set to id needs the bar's app: it opens the bar, or shows a
// level bar, which a TV with the input bar app shows (webOS 4 to 11).
function needsBarApp(id) {
  return id === INPUT_BAR || id === appSwitcher.action || (isBrightnessAction(id) && levelBarShown() && (barAvailable() || (nativeFilterAvailable() && !!barAppFn))) ||
    // webOS 4's filter cannot draw the voice card, so the bar's app does (lib/voicecard).
    (id === HA_VOICE && webosMajor === 4);
}

/*
 * Switches drawing an ARC receiver's volume as the volume bar on or off. On
 * puts the filter in the chain, even with no key set; off leaves it as the
 * keys need it, and the filter stops taking LG's volume bar's place at once.
 * cb({ ok }).
 */
function setSpeakerVolumeBar(on, cb) {
  if (typeof on !== 'boolean') return cb({ ok: false, error: msg('srv.remoteKeys.badSpeakerBar', 'On or off expected') });
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  if (on && !speakerBarOffered() && !speakerOverlayOffered()) return cb({ ok: false, error: msg('srv.remoteKeys.noSpeakerBar', 'This TV cannot show it') });
  try {
    writeMap(readMap(), readHome(), readStarting(), undefined, undefined, undefined, on);
  } catch (e) {
    return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
  }
  applyAny(function (ok) {
    speakerBarChangedFn(speakerBarWanted());
    followHdr();
    cb(ok ? { ok: true } : { ok: false, error: msg('srv.remoteKeys.chainFailed', 'The TV did not take the change') });
  });
}

// Reapply a stored choice when the log, monitor or paired receiver changes.
function soundSystemChanged() {
  if (!lunaFn || !readStoredSpeakerBar()) return;
  applyAny(function (ok) {
    if (!ok) console.log('remotekeys: the TV did not take the sound system volume change');
    speakerBarChangedFn(speakerBarWanted());
  });
}

function speakerOverlayStyle() {
  return readStoredVolume().overlayStyle || 'vertical';
}

// tvBar: whether the TV's own speakers use it too; left as it is unless given.
function setOverlayStyle(value, cb, tvBar) {
  if (OVERLAY_STYLES.indexOf(value) === -1) {
    return cb({ ok: false, error: msg('srv.remoteKeys.badOverlayStyle', 'The volume display must be vertical, dial or dial-corner') });
  }
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  if (tvBar !== undefined && typeof tvBar !== 'boolean') return cb({ ok: false, error: msg('srv.remoteKeys.badSpeakerBar', 'On or off expected') });
  if (!overlayOffered()) return cb({ ok: false, error: msg('srv.remoteKeys.noVolumeStyle', 'This TV cannot show it') });
  var cur = readStoredVolume();
  cur.overlayStyle = value === 'vertical' ? '' : value;
  if (tvBar !== undefined) cur.tvBar = tvBar;
  saveOverlay(cur, function (r) {
    if (r.ok && tvBar !== undefined) tvVolumeBarChangedFn();
    cb(r);
  });
}

// The overlay shares the file with the remote keys but needs no change to LG's key filters.
function saveOverlay(volume, cb) {
  try {
    writeMap(readMap(), readHome(), readStarting(), undefined, undefined, undefined, undefined, volume);
  } catch (e) {
    return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
  }
  cb({ ok: true });
}

/*
 * The TV's own volume look, from the Audio tab: 'lg', 'dial', 'slim' or 'glass'.
 * A look of Glasshouse's puts the filter in the chain, even with no key set.
 * cb({ ok, error }).
 */
function setVolumeStyle(value, cb) {
  if (!levelBar.isVolumeStyle(value)) return cb({ ok: false, error: msg('srv.remoteKeys.badVolumeStyle', 'The volume display must be one of the looks offered') });
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  if (value !== 'lg' && !volumeStyleOffered()) return cb({ ok: false, error: msg('srv.remoteKeys.noVolumeStyle', 'This TV cannot show it') });
  var cur = readStoredVolume();
  saveVolume({ style: value === 'lg' ? '' : value, overlayStyle: cur.overlayStyle, hdrDim: cur.hdrDim, tvBar: cur.tvBar }, cb);
}

// Whether the overlay draws the TV's own volume in place of LG's bar, on webOS 11. cb({ ok, error }).
function setTvVolumeBar(on, cb) {
  if (typeof on !== 'boolean') return cb({ ok: false, error: msg('srv.remoteKeys.badSpeakerBar', 'On or off expected') });
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  if (on && !overlayOffered()) return cb({ ok: false, error: msg('srv.remoteKeys.noVolumeStyle', 'This TV cannot show it') });
  var cur = readStoredVolume();
  cur.tvBar = on;
  saveOverlay(cur, function (r) {
    if (r.ok) tvVolumeBarChangedFn();
    cb(r);
  });
}

// Whether Glasshouse's volume looks are dimmed in HDR. cb({ ok, error }).
function setVolumeHdrDim(on, cb) {
  if (typeof on !== 'boolean') return cb({ ok: false, error: msg('srv.remoteKeys.badSpeakerBar', 'On or off expected') });
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  var cur = readStoredVolume();
  saveVolume({ style: cur.style, overlayStyle: cur.overlayStyle, hdrDim: on, tvBar: cur.tvBar }, cb);
}

function saveVolume(volume, cb) {
  try {
    writeMap(readMap(), readHome(), readStarting(), undefined, undefined, undefined, undefined, volume);
  } catch (e) {
    return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
  }
  applyAny(function (ok) {
    followHdr();
    cb(ok ? { ok: true } : { ok: false, error: msg('srv.remoteKeys.chainFailed', 'The TV did not take the change') });
  });
}

/*
 * Which remotes the Remote tab is for: { mode: 'auto' } (the remote paired or
 * seen in use lately, folding what it does not have) or { mode: 'all' }
 * (every key shown). Kept in the map's file, as `remotes`, only when it is
 * not automatic.
 */
function readRemoteSelection() {
  try {
    var j = JSON.parse(fs.readFileSync(mapFile(), 'utf8'));
    var r = j && j.remotes;
    if (r && r.mode === 'all') return { mode: 'all' };
  } catch (e) { /* none kept */ }
  return { mode: 'auto' };
}

// step, style, selection, speakerBar, volume ({ style, overlayStyle, hdrDim, tvBar }) and counter are kept as they were in the file unless one is given ('' for the default step or style).
function writeMap(map, home, starting, step, style, selection, speakerBar, volume, counter, holds, numberPad) {
  if (numberPad === undefined) numberPad = numberPadOn(true);
  holds = fittingHolds(holds || readHolds(), map, nativeFilterPossible());
  levelBar.forgetStyle();
  if (step === undefined) step = readStoredBrightnessStep();
  if (style === undefined) style = readStoredBarStyle();
  if (selection === undefined) selection = readRemoteSelection();
  if (speakerBar === undefined) speakerBar = readStoredSpeakerBar();
  if (volume === undefined) volume = readStoredVolume();
  if (counter === undefined) counter = readStoredCounter();
  if (!numberPad && !Object.keys(map).length && !Object.keys(holds).length && !home && !starting && !step && !style && selection.mode === 'auto' && !speakerBar &&
      !volume.style && !volume.overlayStyle && volume.hdrDim && !volume.tvBar && !counter) {
    try { fs.unlinkSync(mapFile()); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    appSwitcher.configure([]);
    return;
  }
  var j = { keys: map, updated: new Date().toISOString() };
  if (Object.keys(holds).length) j.holds = holds;
  if (numberPad) j.numberPad = true;
  if (home) j.home = home;
  if (starting) j.starting = starting;
  if (step) j.brightnessStep = step;
  if (style) j.brightnessBarStyle = style;
  if (selection.mode !== 'auto') j.remotes = selection;
  if (speakerBar) j.speakerVolumeBar = true;
  if (volume.style) j.volumeStyle = volume.style;
  if (volume.overlayStyle) j.overlayStyle = volume.overlayStyle;
  if (!volume.hdrDim) j.volumeHdrDim = false;
  if (volume.tvBar) j.tvVolumeBar = true;
  if (counter) j.frameCounter = counter;
  writeJsonAtomic(mapFile(), j);
  appSwitcher.configure(idsInUse());
}

/*
 * The filter the compositor loads. The same file whatever is set: it names
 * every key that can be set, and learns which are set, and to what, from
 * configd. Plain ES5, as the compositor's own filters are, using only what
 * they use (lunaCall, applicationManager, KeyPolicy and the key enums).
 */
function filterSource() {
  var lines = [
    '/* Written by Glasshouse: the remote keys set on its Remote tab, read from the',
    ' * configd value ' + MAP_KEY + '. First in ' + CONFIG_KEY + ',',
    ' * so a key set there never reaches LG\'s filters. */',
    'var glasshouseKeyIds = {};',
    'var glasshouseIptvPress = false;',
    'var glasshouseCodes = {};',
    'var glasshouseButtonNames = {};',
    'var glasshouseHaHolds = {};',
    'var glasshouseHaSession = Date.now() + ":" + Math.floor(Math.random() * 1000000000);',
    'var glasshouseHaSequence = 0;',
    '// What holding a key does, the code its short press is handed back to LG with, and the keys now down.',
    'var glasshouseHoldIds = {};',
    'var glasshouseHoldCodes = {};',
    'var glasshouseHoldDown = {};',
    '// Holds by the key a remote sends for a button held, and those now down.',
    'var glasshouseHeldIds = {};',
    'var glasshouseHeldDown = {};',
    '// Glasshouse Home: the toast for Home until it is in place, and whether it is.',
    'var glasshouseStarting = "";',
    'var glasshouseHomeReady = false;',
    'var glasshouseHoldingHome = false;',
    'var glasshouseHoldOver = false;',
    'var glasshouseMediaCodes = ' + JSON.stringify(MEDIA_CODES) + ';',
    'var glasshouseMediaRepeats = ' + JSON.stringify(MEDIA_REPEATS) + ';',
    '// tvpower\'s state, and whether the Screen off key went down with the picture on.',
    'var glasshousePowerState = "Active";',
    'var glasshouseScreenOffArmed = false;',
    'var glasshousePowerOffArmed = {};',
    'var glasshouseBarPress = 0;',
    'var glasshouseGuidePress = 0;',
    'var glasshouseBrightnessStep = ' + BRIGHTNESS_DEFAULT_STEP + ';',
    'var glasshousePiccapBusy = false;',
    // Glasshouse Home has a Home Assistant tile in focus that steps: Channel
    // up and down set to Brightness go to Home instead, while it is in front.
    'var glasshouseHomeAdjust = false;',
    'var glasshouseInputBarPressCloses = false;',
    'var glasshouseGuideApp = "";',
    'var glasshouseInfoOnHome = false;',
    'var glasshouseInfoPress = 0;',
    'var glasshouseChannelCodes = {};',
    'var glasshousePiccapRun = 0;',
    voiceCard.filterSource(serverPort, INPUT_BAR),
    frameCounter.filterSource(serverPort),
    barSpinner.filterSource(SETTINGS_BAR),
    '// The foreground player\'s playState, for a Play / Pause key, followed only',
    '// once a key is set to one (the services are left alone otherwise), and the',
    '// service that answers.',
    'var glasshousePlayState = "";',
    'var glasshousePlayStateWatched = false;',
    'var glasshousePlayStateFrom = "";',
    '// An HDMI input in front, as acb says it.',
    'var glasshousePlayStateHdmi = false;',
    '',
    '// Key code by name; a name this firmware lacks is left out.',
    'function glasshouseKeyCodes() {',
    '    var codes = {};'
  ];
  KEYS.forEach(function (k) {
    if (k.nativeMapping || k.key === 'stb') return;
    lines.push('    try { codes[' + JSON.stringify(k.key) + '] = ' + k.symbol + '; } catch (e) {}');
  });
  lines.push(
    '    return codes;',
    '}',
    '',
    '// The key a remote sends in place of a button held, by the button\'s name.',
    'function glasshouseHeldCodes() {',
    '    var codes = {};'
  );
  KEYS.forEach(function (k) {
    if (k.heldSymbol) lines.push('    try { codes[' + JSON.stringify(k.key) + '] = ' + k.heldSymbol + '; } catch (e) {}');
  });
  lines.push(
    '    return codes;',
    '}',
    '',
    'function glasshouseKeysChanged(payload) {',
    '    try {',
    '        var r = typeof payload === "string" ? JSON.parse(payload) : payload;',
    '        var value = (r && r.configs && r.configs[' + JSON.stringify(MAP_KEY) + ']) || {};',
    '        var set = value.keys || {};',
    '        var codes = glasshouseKeyCodes(), ids = {}, names = {};',
    '        for (var buttonName in codes) { if (codes.hasOwnProperty(buttonName)) names[codes[buttonName]] = buttonName; }',
    '        for (var name in set) {',
    '            if (set.hasOwnProperty(name) && codes[name] !== undefined && typeof set[name] === "string") ids[codes[name]] = set[name];',
    '        }',
    '        // Home, only while Glasshouse Home sets it.',
    '        if (typeof value.home === "string" && value.home) ids[Qt.Key_Super_L] = value.home;',
    '        var holds = value.holds || {}, backs = value.holdCodes || {}, holdIds = {}, holdCodes = {};',
    '        for (var held in holds) {',
    '            if (!holds.hasOwnProperty(held) || codes[held] === undefined || typeof holds[held] !== "string") continue;',
    '            holdIds[codes[held]] = holds[held];',
    '            if (typeof backs[held] === "number") holdCodes[codes[held]] = backs[held];',
    '        }',
    '        // A key set to something itself, press or hold, keeps that.',
    '        var sends = glasshouseHeldCodes(), heldIds = {};',
    '        for (var button in sends) {',
    '            var sent = sends[button];',
    '            if (sent === undefined || !holdIds.hasOwnProperty(codes[button])) continue;',
    '            if (!ids.hasOwnProperty(sent) && !holdIds.hasOwnProperty(sent)) { heldIds[sent] = holdIds[codes[button]]; names[sent] = button; }',
    '        }',
    '        // A remote that sends a button\'s own key when held, and the other when pressed.',
    '        var swapped = value.swapped || [];',
    '        for (var i = 0; i < swapped.length; i++) {',
    '            var own = codes[swapped[i]], pressSends = sends[swapped[i]];',
    '            if (own === undefined || pressSends === undefined) continue;',
    '            delete heldIds[pressSends];',
    '            names[pressSends] = swapped[i];',
    '            // With the press set and no hold, the hold is None: LG gets neither.',
    '            if (holdIds.hasOwnProperty(own)) heldIds[own] = holdIds[own];',
    '            else if (ids.hasOwnProperty(own)) heldIds[own] = "";',
    '            if (ids.hasOwnProperty(own)) ids[pressSends] = ids[own];',
    '            delete holdIds[own];',
    '            delete holdCodes[own];',
    '            delete ids[own];',
    '        }',
    '        glasshouseHeldIds = heldIds;',
    '        glasshouseHoldIds = holdIds;',
    '        glasshouseHoldCodes = holdCodes;',
    '        glasshouseKeyIds = ids;',
    '        glasshouseCodes = codes;',
    '        if (glasshouseSetTo(' + JSON.stringify(MEDIA_PREFIX + 'playpause') + ', [ids, holdIds, heldIds])) glasshouseWatchPlayState();',
    '        glasshouseButtonNames = names;',
    '        glasshouseHomeAdjust = value.homeAdjust === true;',
    '        glasshouseHomeBar = value.homeBar === true;',
    '        glasshouseHomeTv = value.homeTv === true;',
    '        glasshouseInputBarPressCloses = value.inputBarPressCloses === true;',
    '        glasshouseGuideApp = typeof value.guideApp === "string" ? value.guideApp : "";',
    '        glasshouseInfoOnHome = value.infoOnHome === true;',
    '        glasshouseChannelCodes = {};',
    '        if (codes.channelup !== undefined) glasshouseChannelCodes[codes.channelup] = true;',
    '        if (codes.channeldown !== undefined) glasshouseChannelCodes[codes.channeldown] = true;',
    '        glasshousePowerOffArmed = {};',
    '        glasshouseStarting = typeof value.starting === "string" ? value.starting : "";',
    levelBar.filterConfig(),
    voiceCard.filterConfig(),
    frameCounter.filterConfig(),
    '        glasshouseBrightnessServer = value.serverHolds === true;',
    '        glasshouseBrightnessStep = typeof value.brightnessStep === "number" && value.brightnessStep >= 1 ? value.brightnessStep : ' + BRIGHTNESS_DEFAULT_STEP + ';',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; keys left as they were");',
    '    }',
    '}',
    '',
    // The page is told at each press, as one can come before it has read the setting,
    // with the press's number, as webOS 4.4.3 hands the page a relaunch twice.
    'function glasshouseInputBarParams() { return glasshouseInputBarPressCloses ? JSON.stringify({ "pressCloses": true, "press": ++glasshouseBarPress }) : "{}"; }',
    // Whether the input bar is the window in front, by the compositor's own
    // helpers as LG's appLaunch.js uses them on webOS 6. Where they are missing
    // the bar is opened again, and the page moves on at the relaunch instead.
    'function glasshouseBarInFront() {',
    '    try {',
    '        return typeof global !== "undefined" && typeof global.isForegroundApp === "function" &&',
    '            typeof global.sendKeyToFocusWindow === "function" && global.isForegroundApp(' + JSON.stringify(INPUT_BAR) + ') === true;',
    '    } catch (e) {',
    '        return false;',
    '    }',
    '}',
    '',
    // Glasshouse Home in front: LG's Home's id where it runs under it, or its own app's on webOS 4.
    'function glasshouseHomeInFront(id) {',
    '    try {',
    '        return typeof global !== "undefined" && typeof global.isForegroundApp === "function" &&',
    '            global.isForegroundApp(id || glasshouseKeyIds[Qt.Key_Super_L] || ' + JSON.stringify(HOME_APP) + ') === true;',
    '    } catch (e) {',
    '        return false;',
    '    }',
    '}',
    '',
    // At launch the filter knows which app the key was pressed over.
    'function glasshouseGuideParams(params) {',
    '    params.glasshouse = "guide";',
    '    params.press = Date.now() + ":" + (++glasshouseGuidePress);',
    '    var apps = ' + JSON.stringify(guideReturnApps) + ';',
    '    for (var i = 0; i < apps.length; i++) {',
    '        if (glasshouseHomeInFront(apps[i])) { params.from = apps[i]; break; }',
    '    }',
    '    return JSON.stringify(params);',
    '}',
    '',
    // The standalone Home app can still show the guide on webOS 4 with Home off.
    // LG's Home shares its id with Glasshouse Home only in takeover mode.
    'function glasshouseInfoTarget() {',
    '    if (glasshouseHomeInFront("com.tvweb.iptv")) return "com.tvweb.iptv";',
    '    if (glasshouseHomeInFront(' + JSON.stringify(LEGACY_HOME_APP) + ')) return ' + JSON.stringify(LEGACY_HOME_APP) + ';',
    '    if (glasshouseInfoOnHome && glasshouseHomeInFront(' + JSON.stringify(HOME_APP) + ')) return ' + JSON.stringify(HOME_APP) + ';',
    '    return "";',
    '}',
    '',
    // One step of the panel brightness, as lib/remotekeys.js's stepBrightness does it.
    // The streaming buttons send no auto-repeat (a press and a release only, read
    // from the remote's input device on an MR25GA), so a held key repeats here:
    // the next step follows 0.4 s after the first and then every 0.1 s, each only
    // once the last is written, until the release or the end of the range.
    'var glasshouseBrightnessBusy = false;',
    'var glasshouseBrightnessHeld = 0;',
    'var glasshouseBrightnessSteps = 0;',
    'var glasshouseBrightnessRun = 0;',
    'var glasshouseBrightnessPress = 0;',
    'var glasshouseBrightnessPending = [];',
    // The level this press last wrote, so its repeats while the key is held skip the read (-1: none).
    'var glasshouseBrightnessLevel = -1;',
    // On webOS 4 the server holds the key (brightnessHoldFromFilter), as the filter never hears its answers.
    'var glasshouseBrightnessServer = false;',
    // The bar's app shows the new level (assets/inputbar-app), opened once for each press (lib/levelbar.js):
    levelBar.filterShow(INPUT_BAR),
    'function glasshouseBrightnessKey(direction, pressed, autoRepeat) {',
    '    if (glasshouseBrightnessServer) return glasshouseBrightnessTell(direction, pressed, autoRepeat);',
    '    if (!pressed) { glasshouseBrightnessHeld = 0; glasshouseBrightnessLevel = -1; return; }',
    '    if (autoRepeat) return;',
    '    glasshouseBrightnessHeld = direction;',
    '    glasshouseBrightnessSteps = 0;',
    '    glasshouseBrightnessLevel = -1;',
    '    glasshouseBrightnessRequest(direction, ++glasshouseBrightnessPress);',
    '}',
    // webOS 4: an XMLHttpRequest from the filter reaches the server, but its
    // onreadystatechange never runs (an OLED65B8SLC, 4.4.3), so the filter
    // only says when the key goes down and up, and the server steps it, repeats
    // it while held and opens the bar. The key sends no auto-repeat there.
    'function glasshouseBrightnessTell(direction, pressed, autoRepeat) {',
    '    if (autoRepeat) return;',
    '    var body = pressed ? { "delta": direction * glasshouseBrightnessStep, "press": ++glasshouseBrightnessPress } : { "release": glasshouseBrightnessPress };',
    '    glasshouseBrightnessHeld = pressed ? direction : 0;',
    '    try {',
    '        var x = new XMLHttpRequest();',
    '        x.open("POST", "http://127.0.0.1:' + serverPort + '/api/remotekeys/brightness/hold");',
    '        x.setRequestHeader("Content-Type", "application/json");',
    '        x.send(JSON.stringify(body));',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; brightness not changed");',
    '    }',
    '}',
    // A press while a step is still being written waits its turn, so quick taps each count.
    'function glasshouseBrightnessRequest(direction, press) {',
    '    if (glasshouseBrightnessBusy) {',
    '        if (glasshouseBrightnessPending.length < 5) glasshouseBrightnessPending.push({ direction: direction, press: press });',
    '        return;',
    '    }',
    '    glasshouseBrightness(direction, press);',
    '}',
    // Goes on while this press is still the key held down, a held key being
    // stopped after 6 s should its release never arrive. A timer left from an
    // earlier press finds another press current and does nothing.
    'function glasshouseBrightnessNext(direction, atEnd, press) {',
    '    glasshouseBrightnessBusy = false;',
    '    if (glasshouseBrightnessPending.length) {',
    '        var queued = glasshouseBrightnessPending.shift();',
    '        glasshouseBrightness(queued.direction, queued.press);',
    '        return;',
    '    }',
    '    if (atEnd || glasshouseBrightnessHeld !== direction || press !== glasshouseBrightnessPress || ++glasshouseBrightnessSteps > 60) return;',
    '    try {',
    '        genericTimer.set(glasshouseBrightnessSteps === 1 ? 400 : 100, function () {',
    '            if (glasshouseBrightnessHeld === direction && press === glasshouseBrightnessPress) glasshouseBrightnessRequest(direction, press);',
    '        });',
    '    } catch (e) {}',
    '}',
    'function glasshouseBrightness(direction, press) {',
    '    var delta = direction * glasshouseBrightnessStep;',
    '    glasshouseBrightnessBusy = true;',
    '    var run = ++glasshouseBrightnessRun;',
    '    try { genericTimer.set(1500, function () { if (run === glasshouseBrightnessRun) glasshouseBrightnessBusy = false; }); } catch (e) {}',
    // A repeat of the press still held goes on from the level it wrote; the press itself, and each new one, reads.
    '    var known = glasshouseBrightnessLevel >= 0 && glasshouseBrightnessSteps > 0 && press === glasshouseBrightnessPress ? glasshouseBrightnessLevel : -1;',
    '    glasshouseBrightnessAsk(direction, press, delta, known);',
    '}',
    // The server steps it, with its own luna calls: on webOS 4 lunaCall.send
    // cancels its request a moment after sending it and never calls back, so
    // the level could not be read here (#1815). Here only where the server
    // does not answer, as on webOS 5 and later the compositor's calls work.
    'function glasshouseBrightnessAsk(direction, press, delta, known) {',
    '    try {',
    '        var x = new XMLHttpRequest();',
    '        x.onreadystatechange = function () {',
    '            if (x.readyState !== 4) return;',
    '            var r = null;',
    '            try { r = JSON.parse(x.responseText); } catch (e) {}',
    '            if (x.status === 200 && r && r.ok && typeof r.level === "number") {',
    '                glasshouseBrightnessLevel = r.level;',
    '                glasshouseBrightnessShow(r.level, press);',
    '                glasshouseBrightnessNext(direction, r.unchanged === true || r.level === 0 || r.level === 100, press);',
    '                return;',
    '            }',
    '            glasshouseBrightnessHere(direction, press, delta, known);',
    '        };',
    '        x.open("POST", "http://127.0.0.1:' + serverPort + '/api/remotekeys/brightness");',
    '        x.setRequestHeader("Content-Type", "application/json");',
    '        x.send(JSON.stringify({ "delta": delta, "from": known >= 0 ? known : null }));',
    '    } catch (e) {',
    '        glasshouseBrightnessHere(direction, press, delta, known);',
    '    }',
    '}',
    'function glasshouseBrightnessHere(direction, press, delta, known) {',
    '    if (known >= 0) return glasshouseBrightnessWrite(direction, press, delta, known);',
    '    lunaCall.send("com.webos.service.settings", "/getSystemSettings", JSON.stringify({ "category": "picture", "keys": ["backlight"] }), function (payload) {',
    '        try {',
    '            var r = typeof payload === "string" ? JSON.parse(payload) : payload;',
    '            glasshouseBrightnessWrite(direction, press, delta, r && r.settings ? Math.round(parseFloat(r.settings.backlight)) : NaN);',
    '        } catch (e) {',
    '            glasshouseBrightnessBusy = false;',
    '            console.warn("glasshouse keyfilter: " + e);',
    '        }',
    '    });',
    '}',
    'function glasshouseBrightnessWrite(direction, press, delta, current) {',
    '    try {',
    '        var level = Math.max(0, Math.min(100, current + delta));',
    '        if (isNaN(current)) { glasshouseBrightnessLevel = -1; glasshouseBrightnessNext(direction, true, press); return; }',
    '        if (level === current) { glasshouseBrightnessLevel = current; glasshouseBrightnessShow(current, press); glasshouseBrightnessNext(direction, true, press); return; }',
    '        lunaCall.send("com.webos.service.settings", "/setSystemSettings", JSON.stringify({ "category": "picture", "settings": { "backlight": String(level) } }), function () {',
    '            glasshouseBrightnessLevel = level;',
    '            glasshouseBrightnessShow(level, press);',
    '            glasshouseBrightnessNext(direction, level === 0 || level === 100, press);',
    '        });',
    '    } catch (e) {',
    '        glasshouseBrightnessBusy = false;',
    '        console.warn("glasshouse keyfilter: " + e);',
    '    }',
    '}',
    '',
    'function glasshousePowerChanged(payload) {',
    '    try {',
    '        var r = typeof payload === "string" ? JSON.parse(payload) : payload;',
    '        if (r && typeof r.state === "string") glasshousePowerState = r.state;',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e);',
    '    }',
    '}',
    '',
    '// Down with the picture on, the release blanks it; down with it off, the key only wakes it.',
    'function glasshouseScreenOffKey(pressed, autoRepeat) {',
    '    if (pressed) {',
    '        if (!autoRepeat) glasshouseScreenOffArmed = glasshousePowerState === "Active";',
    '        return;',
    '    }',
    '    if (!glasshouseScreenOffArmed) return;',
    '    glasshouseScreenOffArmed = false;',
    '    lunaCall.send("com.webos.service.tvpower", "/power/turnOffScreen", "{}", function () {});',
    '}',
    '',
    // Glasshouse's server toggles PicCap, as its dashboard does: the compositor
    // may not be let call PicCap's service itself (#1757, an OLED65B29LA on
    // webOS 10.3). Only where the server does not answer is PicCap asked here.
    'function glasshouseTogglePiccap() {',
    '    if (glasshousePiccapBusy) return;',
    '    glasshousePiccapBusy = true;',
    '    var run = ++glasshousePiccapRun;',
    '    try { genericTimer.set(2000, function () { if (run === glasshousePiccapRun) glasshousePiccapBusy = false; }); } catch (e) {}',
    '    try {',
    '        var x = new XMLHttpRequest();',
    '        x.onreadystatechange = function () {',
    '            if (x.readyState !== 4) return;',
    '            if (x.status === 200) { glasshousePiccapBusy = false; return; }',
    '            glasshouseTogglePiccapHere();',
    '        };',
    '        x.open("POST", "http://127.0.0.1:' + serverPort + '/api/remotekeys/piccap");',
    '        x.setRequestHeader("Content-Type", "application/json");',
    '        x.send("{}");',
    '    } catch (e) {',
    '        glasshouseTogglePiccapHere();',
    '    }',
    '}',
    // A bar's page loading again after a close loses a press made meanwhile,
    // though the launch is accepted: the server launches it again where the
    // page does not say it had it (lib/barpress.js).
    'function glasshouseTellBarPress(id, press, home) { glasshouseTell("/api/bar/press", { "app": id, "press": press, "home": home }); }',
    // A bar opened by a key, or closed where it is up. home: Glasshouse Home's id, where
    // it is the Home key that opens Glasshouse Bar, which goes on to Home at a further press.
    'function glasshouseOpenBar(id, home) {',
    '    applicationManager.launch(id, JSON.stringify({ "glasshouse": "bar", "press": ++glasshouseBarPress, "home": home }));',
    '    glasshouseBarSpinnerShow(id);',
    '    glasshouseTellBarPress(id, glasshouseBarPress, home);',
    '}',
    'function glasshouseTell(where, body) {',
    '    try {',
    '        var x = new XMLHttpRequest();',
    '        x.open("POST", "http://127.0.0.1:' + serverPort + '" + where);',
    '        x.setRequestHeader("Content-Type", "application/json");',
    '        x.send(JSON.stringify(body));',
    '    } catch (e) {}',
    '}',
    'function glasshouseTogglePiccapHere() {',
    '    lunaCall.send("org.webosbrew.piccap.service", "/status", "{}", function (payload) {',
    '        try {',
    '            var r = typeof payload === "string" ? JSON.parse(payload) : payload;',
    '            if (!r || r.returnValue === false || typeof r.isRunning !== "boolean") {',
    '                glasshousePiccapBusy = false;',
    '                return;',
    '            }',
    '            lunaCall.send("org.webosbrew.piccap.service", r.isRunning ? "/stop" : "/start", "{}", function () {',
    '                glasshousePiccapBusy = false;',
    '            });',
    '        } catch (e) {',
    '            glasshousePiccapBusy = false;',
    '            console.warn("glasshouse keyfilter: " + e);',
    '        }',
    '    });',
    '}',
    '',
    'var glasshousePassCode = 0;',
    'var glasshousePassUntil = 0;',
    'function glasshouseSendKey(code) {',
    '    lunaCall.send("com.webos.service.networkinput", "/test/sendKeyCode", JSON.stringify({ "keyCode": code }), function () {});',
    '}',
    '',
    'function glasshouseSetTo(id, maps) {',
    '    for (var i = 0; i < maps.length; i++) {',
    '        for (var code in maps[i]) if (maps[i].hasOwnProperty(code) && maps[i][code] === id) return true;',
    '    }',
    '    return false;',
    '}',
    '',
    '// What the foreground player is doing; empty off a player. acb (webOS 4) also',
    '// lists live TV and an HDMI input, always as playing: neither is a player here.',
    'function glasshousePlayStateIn(r) {',
    '    glasshousePlayStateHdmi = false;',
    '    var info = r.foregroundAppInfo && r.foregroundAppInfo[0];',
    '    if (info) return info.playState ? String(info.playState) : "";',
    '    var acbs = r.acbs || [];',
    '    for (var i = 0; i < acbs.length; i++) {',
    '        if (acbs[i].playerType === "external input") glasshousePlayStateHdmi = true;',
    '        else if (acbs[i].playerType !== "tv") return String(acbs[i].playStateNow || "");',
    '    }',
    '    return "";',
    '}',
    '',
    '// A dropped subscription (returnValue or subscribed false, as when the service',
    '// restarts) forgets the state and lets the next press subscribe afresh, so a',
    '// player last seen playing does not send pause for ever.',
    'function glasshousePlayStateChanged(from, payload) {',
    '    if (glasshousePlayStateFrom && glasshousePlayStateFrom !== from) return;',
    '    try {',
    '        var r = typeof payload === "string" ? JSON.parse(payload) : payload;',
    '        if (!r || r.returnValue === false || r.subscribed === false) {',
    '            glasshousePlayState = "";',
    '            glasshousePlayStateHdmi = false;',
    '            glasshousePlayStateFrom = "";',
    '            glasshousePlayStateWatched = false;',
    '            return;',
    '        }',
    '        glasshousePlayStateFrom = from;',
    '        glasshousePlayState = glasshousePlayStateIn(r);',
    '    } catch (e) {}',
    '}',
    '',
    'function glasshouseFollowPlayState(from) {',
    '    lunaCall.subscribe(from, "/getForegroundAppInfo", JSON.stringify({ "subscribe": true }),',
    '        function (payload) { glasshousePlayStateChanged(from, payload); }, true);',
    '}',
    '',
    '// Opened the first time a key is set to Play / Pause, and again from the next',
    '// press after a drop; the guard keeps it to one. Both services are asked, as a',
    '// TV has the call in one of them (webOS 4 in acb), and a webOS 4 filter hears',
    '// nothing at all where the call is not there.',
    'function glasshouseWatchPlayState() {',
    '    if (glasshousePlayStateWatched || glasshousePlayStateFrom) return;',
    '    glasshousePlayStateWatched = true;',
    '    try {',
    '        glasshouseFollowPlayState("com.webos.media");',
    '        glasshouseFollowPlayState("com.webos.service.acb");',
    '    } catch (e) {',
    '        glasshousePlayStateWatched = false;',
    '        console.warn("glasshouse keyfilter: " + e + "; play state not followed");',
    '    }',
    '}',
    '',
    '// An HDMI input in front, by the compositor\'s own helper as the others here do,',
    '// or by acb on webOS 4, whose compositor has none.',
    '// There is no player of the TV\'s there, so Play / Pause has no state to go by, and',
    '// OK reaches the device over CEC (an Apple TV toggles play/pause on Select).',
    'function glasshouseHdmiInFront() {',
    '    if (glasshousePlayStateHdmi) return true;',
    '    try {',
    '        if (typeof global === "undefined" || typeof global.isForegroundApp !== "function") return false;',
    '        for (var i = 1; i <= ' + HDMI_INPUT_COUNT + '; i++) {',
    '            if (global.isForegroundApp("com.webos.app.hdmi" + i) === true) return true;',
    '        }',
    '    } catch (e) {}',
    '    return false;',
    '}',
    '',
    '// Sends the media key a key is set to, by its name after ' + JSON.stringify(MEDIA_PREFIX) + '.',
    '// Play / Pause sends pause only while the foreground player is playing; every',
    '// other player state (paused, buffering, loaded, stopped) sends play. Off a',
    '// player it sends OK on an HDMI input, where that reaches the device, and play',
    '// elsewhere, so it never selects a focused item on the home screen or a dialog.',
    '// It also re-arms the subscription, in case a drop cleared it.',
    'function glasshouseMedia(name) {',
    '    if (name === "playpause") {',
    '        glasshouseWatchPlayState();',
    '        if (glasshousePlayState === "playing") name = "pause";',
    '        else if (glasshousePlayState) name = "play";',
    '        else name = glasshouseHdmiInFront() ? "ok" : "play";',
    '    }',
    '    if (!glasshouseMediaCodes.hasOwnProperty(name)) return;',
    '    // Colour keys can also be in glasshouseKeyIds; pass the injected key through once.',
    '    if (glasshouseCodes && glasshouseCodes.hasOwnProperty(name)) {',
    '        glasshousePassCode = glasshouseCodes[name];',
    '        glasshousePassUntil = Date.now() + 500;',
    '    }',
    '    glasshouseSendKey(glasshouseMediaCodes[name]);',
    '}',
    '',
    '// Opens Home once the app manager runs Glasshouse Home under its id, and',
    '// says it is starting until then. The key has been kept from LG\'s filters.',
    'function glasshouseHomePressed() {',
    '    lunaCall.send("com.webos.applicationManager", "/getAppInfo", JSON.stringify({ "id": "com.webos.app.home" }), function (payload) {',
    '        try {',
    '            var r = typeof payload === "string" ? JSON.parse(payload) : payload;',
    '            if (r && r.appInfo && r.appInfo.type === "web") {',
    '                glasshouseHomeReady = true;',
    '                applicationManager.launch("com.webos.app.home", JSON.stringify({ "activateType": "home", "launchType": "homeKey" }));',
    '                return;',
    '            }',
    '            lunaCall.send("com.webos.notification", "/createToast",',
    '                JSON.stringify({ "sourceId": lunaCall.appId, "message": glasshouseStarting }), function () {});',
    '        } catch (e) {',
    '            console.warn("glasshouse keyfilter: " + e);',
    '        }',
    '    });',
    '}',
    '',
    'function init() {',
    '    try {',
    '        genericTimer.set(' + HOLD_LIMIT_MS + ', function () { glasshouseHoldOver = true; });',
    '    } catch (e) {',
    '        glasshouseHoldOver = true;',
    '        console.warn("glasshouse keyfilter: " + e + "; Home not held");',
    '    }',
    '    try {',
    '        lunaCall.subscribe("com.webos.service.config", "/getConfigs",',
    '            JSON.stringify({ "configNames": [' + JSON.stringify(MAP_KEY) + '], "subscribe": true }), glasshouseKeysChanged, true);',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; no keys set");',
    '    }',
    levelBar.filterInit(),
    voiceCard.filterInit(),
    '    try {',
    '        lunaCall.subscribe("com.webos.service.tvpower", "/power/getPowerState",',
    '            JSON.stringify({ "subscribe": true }), glasshousePowerChanged, true);',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; power state not followed");',
    '    }',
    '}',
    '',
    // What a key does, by what it is set to: the press, its repeats and the release.
    // webOS 4 delivers these requests without returning replies to the filter.
    // Pair each hold so the server can also accept a stop arriving first.
    'function glasshouseHaKey(key, pressed, autoRepeat, action) {',
    '    if (autoRepeat) return;',
    '    var button = glasshouseButtonNames[key];',
    '    if (pressed) {',
    '        if (action === "hold") {',
    '            if (glasshouseHaHolds.hasOwnProperty(key)) return;',
    '            var hold = { button: button, id: glasshouseHaSession + ":" + (++glasshouseHaSequence) };',
    '            glasshouseHaHolds[key] = hold;',
    '            glasshouseTell("/api/remotekeys/home-assistant", { button: button, action: "hold_start", hold: hold.id });',
    '        } else glasshouseTell("/api/remotekeys/home-assistant", { button: button, action: "press" });',
    '    } else if (glasshouseHaHolds.hasOwnProperty(key)) {',
    '        var released = glasshouseHaHolds[key];',
    '        delete glasshouseHaHolds[key];',
    '        glasshouseTell("/api/remotekeys/home-assistant", { button: released.button, action: "hold_stop", hold: released.id });',
    '    }',
    '}',
    '',
    'function glasshouseAct(key, id, pressed, autoRepeat, action) {',
    '    if (id.indexOf(' + JSON.stringify(MEDIA_PREFIX) + ') === 0) {',
    '        var media = id.substring(' + MEDIA_PREFIX.length + ');',
    '        if (pressed && (!autoRepeat || glasshouseMediaRepeats.hasOwnProperty(media))) {',
    '            if (!autoRepeat) console.info("glasshouse keyfilter: key", key, "sends", id);',
    '            glasshouseMedia(media);',
    '        }',
    '    } else if (id === ' + JSON.stringify(HA_VOICE) + ') {',
    '        if (pressed && !autoRepeat) console.info("glasshouse keyfilter: key", key, "listens for Home Assistant");',
    '        glasshouseVoiceKey(pressed, autoRepeat);',
    '    } else if (id.indexOf(' + JSON.stringify(ADDON_PREFIX) + ') === 0) {',
    '        if (pressed && !autoRepeat) {',
    '            var addon = id.substring(' + ADDON_PREFIX.length + ').split(":");',
    '            console.info("glasshouse keyfilter: key", key, "opens add-on", id);',
    '            applicationManager.launch(' + JSON.stringify(ADDON_APP_PREFIX) + ' + addon[0], JSON.stringify(addon[1] ? { "action": addon[1] } : {}));',
    '        }',
    '    } else if (id === ' + JSON.stringify(HOME_ASSISTANT) + ') {',
    '        glasshouseHaKey(key, pressed, autoRepeat, action);',
    '    } else if (id.indexOf("capture:") === 0) {',
    '        // Glasshouse reads the press from the remote itself.',
    '    } else if (id === ' + JSON.stringify(HOME_GUIDE) + ') {',
    '        if (pressed && !autoRepeat) {',
    '            console.info("glasshouse keyfilter: key", key, "opens Glasshouse Home\'s guide");',
    // webOS 4 uses Glasshouse Home's standalone app, named by the server, as
    // the Home key may open Glasshouse Bar or LG's Home instead.
    // Keep Guide in the standalone IPTV app when it already owns the picture.
    '            var guideTarget = glasshouseHomeInFront("com.tvweb.iptv") ? "com.tvweb.iptv" : glasshouseGuideApp;',
    '            applicationManager.launch(guideTarget || glasshouseKeyIds[Qt.Key_Super_L] || ' + JSON.stringify(HOME_APP) + ', glasshouseGuideParams({ "activateType": "home", "launchType": "homeKey" }));',
    '        }',
    '    } else if (id === ' + JSON.stringify(PROGRAMME_INFO) + ') {',
    '        var infoTarget = glasshouseInfoTarget();',
    '        if (!infoTarget) return KeyPolicy.NextPolicy;',
    '        if (pressed && !autoRepeat) {',
    '            glasshouseInfoPress = Math.max(Date.now(), glasshouseInfoPress + 1);',
    '            applicationManager.launch(infoTarget, JSON.stringify({ "activateType": "home", "launchType": "homeKey", "glasshouse": "info", "press": glasshouseInfoPress }));',
    '        }',
    '    } else if (id === ' + JSON.stringify(SIGNAL_INFO_ACTION) + ') {',
    '        if (pressed && !autoRepeat) {',
    '            console.info("glasshouse keyfilter: key", key, "opens LG\'s signal info");',
    '            applicationManager.launch(' + JSON.stringify(SIGNAL_INFO_APP) + ', JSON.stringify({ "activateType": "freesync-info" }));',
    '        }',
    '    } else if (id === ' + JSON.stringify(SCREEN_OFF) + ') {',
    '        if (!pressed && glasshouseScreenOffArmed) console.info("glasshouse keyfilter: key", key, "turns the screen off");',
    '        glasshouseScreenOffKey(pressed, autoRepeat);',
    '    } else if (id === ' + JSON.stringify(BRIGHTNESS_UP) + ' || id === ' + JSON.stringify(BRIGHTNESS_DOWN) + ') {',
    '        if (glasshouseHomeAdjust && glasshouseChannelCodes[key] && glasshouseHomeInFront()) {',
    '            glasshouseBrightnessHeld = 0;',
    '            return KeyPolicy.NextPolicy;',
    '        }',
    '        glasshouseBrightnessKey(id === ' + JSON.stringify(BRIGHTNESS_UP) + ' ? 1 : -1, pressed, autoRepeat);',
    '    } else if (id === ' + JSON.stringify(AIRPLAY_ACTION) + ') {',
    '        if (pressed && !autoRepeat) {',
    '            console.info("glasshouse keyfilter: key", key, "opens AirPlay");',
    '            glasshouseTell("/api/remotekeys/airplay", {});',
    '        }',
    '    } else if (id === ' + JSON.stringify(SOUND_OUTPUT) + ') {',
    '        if (pressed && !autoRepeat) {',
    '            console.info("glasshouse keyfilter: key", key, "changes the sound output");',
    '            glasshouseTell("/api/remotekeys/sound-output", {});',
    '        }',
    '    } else if (id === ' + JSON.stringify(PICCAP_TOGGLE) + ') {',
    '        if (pressed && !autoRepeat) {',
    '            console.info("glasshouse keyfilter: key", key, "toggles PicCap");',
    '            glasshouseTogglePiccap();',
    '        }',
    '    } else if (id === ' + JSON.stringify(POWER_OFF) + ') {',
    '        if (pressed && !autoRepeat) {',
    '            var state = glasshousePowerState.toLowerCase().replace(/[\\s_-]/g, "");',
    '            glasshousePowerOffArmed[key] = state === "active" || state === "on" || state === "screenoff" || state === "screensaver";',
    '        } else if (!pressed && glasshousePowerOffArmed[key]) {',
    '            delete glasshousePowerOffArmed[key];',
    '            lunaCall.send("com.webos.service.tvpower", "/power/powerOff", JSON.stringify({ "reason": "remoteKey" }), function () {});',
    '        }',
    '    } else if (id === ' + JSON.stringify(appSwitcher.action) + ') {',
    '        if (pressed && !autoRepeat) applicationManager.launch(' + JSON.stringify(INPUT_BAR) + ', JSON.stringify({ "glasshouse": "switcher" }));',
    '    } else if (id === ' + JSON.stringify(INPUT_BAR) + ' && glasshouseBarInFront()) {',
    // Relaunching a window already on screen redraws it, which shows as a
    // flash, so a further press goes to the bar as Right (Linux KEY_RIGHT 106,
    // as LG's appLaunch.js names it), which moves it to the next input.
    // Set to close it instead, the press is a relaunch, which the page closes
    // at: as a key it could not be told from the Right button's.
    '        if (!glasshouseInputBarPressCloses) { if (!autoRepeat) global.sendKeyToFocusWindow(Qt.Key_Right, pressed, 106); }',
    '        else if (pressed && !autoRepeat) applicationManager.launch(id, glasshouseInputBarParams());',
    '    } else if (pressed && !autoRepeat && id) {',
    '        console.info("glasshouse keyfilter: key", key, "opens", id);',
    // Home opened as the Home key opens it, so Glasshouse Home opens as Home;
    // Glasshouse Bar carries a per-press sequence number so duplicate relaunches
    // can be dropped without swallowing rapid open/close toggles.
    '        var glasshouseBar = id === ' + JSON.stringify(HOME_BAR) + ' || id === ' + JSON.stringify(HA_BAR) + ' || id === ' + JSON.stringify(SETTINGS_BAR) + ';',
    '        if (glasshouseBar) glasshouseOpenBar(id);',
    '        else applicationManager.launch(id, id === ' + JSON.stringify(HOME_APP),
    '            ? JSON.stringify({ "activateType": "home", "launchType": "homeKey" })',
    '            : (id === ' + JSON.stringify(INPUT_BAR) + ' ? glasshouseInputBarParams() : "{}"));',
    '        if (id === ' + JSON.stringify(INPUT_BAR) + ') glasshouseBarSpinnerShow(id);',
    '    }',
    '    return KeyPolicy.Accepted;',
    '}',
    '',
    // A key with a hold set: nothing on the way down, as it may be a hold. Held
    // long enough, it does what the hold is set to, whose release is the key's
    // own, so Screen off and Power off still act when it is let go. Let go
    // before, it does what its press does, LG's own included.
    'function glasshouseHoldKey(key, pressed, autoRepeat) {',
    '    if (pressed) {',
    '        if (autoRepeat) return;',
    '        var down = { id: glasshouseHoldIds[key], fired: false, timer: -1 };',
    '        glasshouseHoldDown[key] = down;',
    '        try {',
    '            down.timer = genericTimer.set(' + KEY_HOLD_MS + ', function () {',
    '                if (glasshouseHoldDown[key] !== down) return;',
    '                down.fired = true;',
    '                try {',
    '                    console.info("glasshouse keyfilter: key", key, "held");',
    '                    glasshouseAct(key, down.id, true, false, "hold");',
    '                } catch (e) {',
    '                    console.warn("glasshouse keyfilter: " + e + "; hold not done");',
    '                }',
    '            });',
    '        } catch (e) {',
    '            console.warn("glasshouse keyfilter: " + e + "; no hold");',
    '        }',
    '        return;',
    '    }',
    '    var was = glasshouseHoldDown[key];',
    '    delete glasshouseHoldDown[key];',
    '    if (was.fired) {',
    '        glasshouseAct(key, was.id, false, false);',
    '        return;',
    '    }',
    '    try { genericTimer.cancel(was.timer); } catch (e) {}',
    '    if (glasshouseKeyIds.hasOwnProperty(key)) {',
    '        glasshouseAct(key, glasshouseKeyIds[key], true, false);',
    '        glasshouseAct(key, glasshouseKeyIds[key], false, false);',
    '    } else {',
    '        glasshouseHandBack(key);',
    '    }',
    '    // The server leaves out the raw press of a button whose hold is Home Assistant\'s, as it comes before the hold is known.',
    '    if (was.id === ' + JSON.stringify(HOME_ASSISTANT) + ' && glasshouseKeyIds[key] !== was.id) glasshouseHaKey(key, true, false, "press");',
    '}',
    '',
    // A short press of a key LG still has: pressed again for LG's filters, and
    // let through by this one. The network input service takes only the lower
    // codes, so the server writes the rest to the remote's own input device.
    'function glasshouseHandBack(key) {',
    '    var code = glasshouseHoldCodes[key];',
    '    if (!code) return;',
    '    glasshousePassCode = key;',
    '    glasshousePassUntil = Date.now() + 1500;',
    '    if (code <= ' + SEND_KEY_MAX + ') return glasshouseSendKey(code);',
    '    var x = new XMLHttpRequest();',
    '    x.open("POST", "http://127.0.0.1:' + serverPort + '/api/remotekeys/handback");',
    '    x.setRequestHeader("Content-Type", "application/json");',
    '    x.send(JSON.stringify({ "code": code }));',
    '}',
    '',
    // The Home key over an app or an input, where Glasshouse Home has it open Glasshouse
    // Bar, and over TV & Radio, which Home draws itself (glasshouseHomeTv). With Home's
    // rows in front the key does what it does without the Bar. Where the
    // compositor cannot say (webOS 4), the Bar's page asks the server and opens Home itself.
    // A press that ends a screen saver, or lights a dark screen, is left as it was. The
    // release and the repeats go where the press went.
    'var glasshouseHomeBar = false;',
    'var glasshouseHomeTv = false;',
    'var glasshouseHomeBarDown = false;',
    'function glasshouseHomeToBar(pressed, autoRepeat) {',
    '    var kept = glasshouseHomeBarDown;',
    '    if (!pressed) glasshouseHomeBarDown = false;',
    '    if (!pressed || autoRepeat) return kept;',
    '    glasshouseHomeBarDown = glasshouseHomeBar && glasshousePowerState === "Active" && (glasshouseHomeTv || !glasshouseHomeInFront());',
    '    if (!glasshouseHomeBarDown) return false;',
    '    console.info("glasshouse keyfilter: Home opens Glasshouse Bar");',
    '    glasshouseOpenBar(' + JSON.stringify(HOME_BAR) + ', glasshouseKeyIds[Qt.Key_Super_L] || ' + JSON.stringify(HOME_APP) + ');',
    '    return true;',
    '}',
    '',
    // First in the chain, it sees every key, the arrows and OK included: an
    // error here must hand the key on to LG's filters, never stop the chain.
    'function ' + HANDLER + '(key, pressed, autoRepeat) {',
    '    try {',
    '        // A Home press sent over the network arrives as Key_Meta (webOS 10.3.1, #2713).',
    '        var home = key === Qt.Key_Super_L || key === Qt.Key_Meta;',
    '        if (pressed && !autoRepeat && glasshouseHaHolds.hasOwnProperty(key)) glasshouseHaKey(key, false, false, "hold");',
    '        // LG\'s filters open Home on the release, so a release whose press was kept',
    '        // here is kept too, even where Home has opened in between.',
    '        if (home && !pressed && glasshouseHoldingHome) {',
    '            glasshouseHoldingHome = false;',
    '            return KeyPolicy.Accepted;',
    '        }',
    '        if (home && pressed && glasshouseStarting && !glasshouseHomeReady && !glasshouseHoldOver) {',
    '            glasshouseHoldingHome = true;',
    '            if (!autoRepeat) glasshouseHomePressed();',
    '            return KeyPolicy.Accepted;',
    '        }',
    '        if (glasshousePassCode && key === glasshousePassCode && Date.now() < glasshousePassUntil) {',
    '            if (!pressed) glasshousePassCode = 0;',
    '            return KeyPolicy.NextPolicy;',
    '        }',
    // Pair the release with its press even if focus or the saved mapping changes.
    '        if (key === glasshouseCodes.guide) {',
    '            if (!pressed && glasshouseIptvPress) {',
    '                glasshouseIptvPress = false;',
    '                return KeyPolicy.Accepted;',
    '            }',
    '            if (autoRepeat && glasshouseIptvPress) return KeyPolicy.Accepted;',
    '            if (pressed && !autoRepeat) glasshouseIptvPress = false;',
    '        }',
    '        if (pressed ? glasshouseHeldIds.hasOwnProperty(key) : glasshouseHeldDown.hasOwnProperty(key)) {',
    '            if (pressed && autoRepeat) return KeyPolicy.Accepted;',
    '            var heldId = pressed ? glasshouseHeldIds[key] : glasshouseHeldDown[key];',
    '            if (pressed) glasshouseHeldDown[key] = heldId;',
    '            else delete glasshouseHeldDown[key];',
    '            if (pressed) console.info("glasshouse keyfilter: key", key, "sent for a button held");',
    '            glasshouseAct(key, heldId, pressed, false, "hold");',
    '            return KeyPolicy.Accepted;',
    '        }',
    '        if (pressed ? glasshouseHoldIds.hasOwnProperty(key) : glasshouseHoldDown.hasOwnProperty(key)) {',
    '            glasshouseHoldKey(key, pressed, autoRepeat);',
    '            return KeyPolicy.Accepted;',
    '        }',
    '        if (home && glasshouseHomeToBar(pressed, autoRepeat)) return KeyPolicy.Accepted;',
    '        if (!glasshouseKeyIds.hasOwnProperty(key)) return KeyPolicy.NextPolicy;',
    '        var id = glasshouseKeyIds[key];',
    '        if (id === ' + JSON.stringify(IPTV_ONLY) + ') {',
    '            if (key !== glasshouseCodes.guide || !pressed || autoRepeat || !glasshouseHomeInFront("com.tvweb.iptv")) return KeyPolicy.NextPolicy;',
    '            applicationManager.launch("com.tvweb.iptv", glasshouseGuideParams({}));',
    '            glasshouseIptvPress = true;',
    '            return KeyPolicy.Accepted;',
    '        }',
    '        return glasshouseAct(key, id, pressed, autoRepeat);',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; key passed on");',
    '        return KeyPolicy.NextPolicy;',
    '    }',
    '}',
    ''
  );
  return lines.join('\n');
}

function readChain(cb) {
  lunaFn('com.webos.service.config/getConfigs', { configNames: [CONFIG_KEY] }, function (r) {
    var list = r && r.configs && r.configs[CONFIG_KEY];
    cb(Array.isArray(list) ? list : null);
  });
}

// The buttons whose press and hold the paired remote sends the other way round (swappedHolds in remotes.json).
function pairedSwaps() {
  var remote = pairedRemoteFn();
  return (remote && remote.swappedHolds) || [];
}

/*
 * Those of them to put right, out of the ones set here. A sent key set to
 * something itself (List / Guide) keeps that, and its button is then left as
 * the TV reports it. So is a button whose press is one that cannot have a hold
 * beside it: a screenshot follows the button's own key in the TV's log, and
 * Home Assistant voice listens while that key is down.
 */
function swappedButtons(map, holds) {
  // A press set to do nothing is '', and is set.
  function isSet(name) { return map[name] !== undefined || !!holds[name]; }
  return pairedSwaps().filter(function (name) {
    var def = keyByName(name);
    if (!def || !def.heldSymbol || !isSet(name) || usesHold(map[name])) return false;
    return !KEYS.some(function (k) { return k.symbol === def.heldSymbol && isSet(k.key); });
  });
}

// Whether a press of this button reaches the filter as the key the remote sends for it held.
function pressSwapped(name) {
  return nativeFilters !== true && swappedButtons(readMap(), readHolds()).indexOf(name) !== -1;
}

// Whether the key is only what the paired remote sends for a press of a button
// it swaps, so that the button's own row covers it. One already set stays.
function coveredBySwap(k, swaps, map, holds) {
  if (map[k.key] !== undefined || holds[k.key]) return false;
  return swaps.some(function (name) { return keyByName(name).heldSymbol === k.symbol && !usesHold(map[name]); });
}

// What each key does, for the filter. cb(ok).
function writeKeys(map, cb, home, starting) {
  var configs = {};
  // The whole value is replaced on each write, so leaving one out clears it.
  var value = { keys: inEffect(map) };
  delete value.keys.stb;
  var holds = inEffect(fittingHolds(activeHolds(), map)), holdNames = Object.keys(holds);
  if (holdNames.length) {
    value.holds = holds;
    value.holdCodes = {};
    holdNames.forEach(function (k) { if (handBackCode(k)) value.holdCodes[k] = handBackCode(k); });
  }
  var swapped = swappedButtons(value.keys, holds);
  if (swapped.length) value.swapped = swapped;
  if (home) value.home = home;
  if (starting) value.starting = starting;
  var step = readStoredBrightnessStep();
  if (step) value.brightnessStep = step;
  if (homeAdjust) value.homeAdjust = true;
  if (homeToBar()) {
    value.homeBar = true;
    if (homeTvFn()) value.homeTv = true;
  }
  var guideApp = homeGuideAppFn();
  var hasGuideKey = Object.keys(value.keys).some(function (k) { return value.keys[k] === HOME_GUIDE; }) ||
    holdNames.some(function (k) { return holds[k] === HOME_GUIDE; });
  if (guideApp && hasGuideKey) value.guideApp = guideApp;
  if (!guideApp && homeIsGlasshouseFn() && (Object.keys(value.keys).some(function (k) { return value.keys[k] === PROGRAMME_INFO; }) ||
    holdNames.some(function (k) { return holds[k] === PROGRAMME_INFO; }))) value.infoOnHome = true;
  if (levelBarShown() && barAvailable() && Object.keys(map).some(function (k) { return isBrightnessAction(map[k]); })) value.osd = true;
  var barStyle = readStoredBarStyle();
  if (barStyle === 'horizontal' || barStyle === 'vertical') value.osdStyle = barStyle;
  if (speakerBarOn()) value.speakerBar = true;
  if (volumeDisplayOn()) value.volumeStyle = volumeStyle();
  if (noticesFn()) {
    value.notices = true;
    if (transparentBarsFn()) value.noticesTransparent = true;
  }
  if (!readStoredVolume().hdrDim) value.volumeHdrDim = false;
  addTone(value);
  if (inputBarPressClosesFn()) value.inputBarPressCloses = true;
  if (counterOn()) value.frameCounter = readStoredCounter();
  if (serverHolds()) value.serverHolds = true;
  if (Object.keys(value.keys).some(function (k) { return value.keys[k] === HA_VOICE; })) {
    value.voiceLabels = {
      listening: msg('srv.haVoice.listening', 'Listening\u2026'),
      thinking: msg('srv.haVoice.thinking', 'Thinking\u2026')
    };
  }
  configs[MAP_KEY] = value;
  lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function (r) {
    cb(!!(r && r.returnValue));
  });
}

/*
 * The keys as the filter is to act on them: one set to Glasshouse Home's
 * guide is left to LG while Glasshouse Home is off or has no playlist, as it
 * would only open Home, and an Ambient light key is left alone when PicCap is
 * removed. The choice stays saved, and acts again once it is back (availabilityChanged).
 */
function inEffect(map, isNativeFilter) {
  var out = {}, on = null, piccap = null;
  for (var k in map) {
    if (!Object.prototype.hasOwnProperty.call(map, k)) continue;
    if (map[k] === HOME_GUIDE || map[k] === IPTV_ONLY || map[k] === PROGRAMME_INFO) {
      if (on === null) on = homeGuideOn();
      if (!on) continue;
    }
    if (map[k] === PICCAP_TOGGLE) {
      if (piccap === null) piccap = piccapOn();
      if (!piccap) continue;
    }
    if (isScreenshot(map[k]) && (!screenshotsOn() || !(isNativeFilter ? nativeCodeFor(keyByName(k)) > 0 : canCaptureKey(k)))) continue;
    if (isAddon(map[k]) && !addonUsable(map[k])) continue;
    out[k] = map[k];
  }
  return out;
}

// Glasshouse Home, its playlists, or PicCap came or went: keys set to them follow.
var lastHomeGuide = null;
var lastHomeGuideApp = null;
// The buttons the paired remote swaps, when last looked.
var lastSwaps = null;
var lastPiccap = null;
var lastAddons = null;
function availabilityChanged() {
  // A remote that sends its buttons another way round was paired, or gave way to one that does not.
  var swaps = pairedSwaps().join(','), swapsChanged = lastSwaps !== null && swaps !== lastSwaps && nativeFilters !== true;
  lastSwaps = swaps;
  var on = homeGuideOn(), app = on ? homeGuideAppFn() : '', pOn = piccapOn();
  // The add-on choices this TV can act on, as one string to compare.
  var addonSig = addonChoices().map(function (c) { return c.id; }).join(',');
  var addonsChanged = lastAddons !== null && addonSig !== lastAddons;
  lastAddons = addonSig;
  if (on === lastHomeGuide && app === lastHomeGuideApp && pOn === lastPiccap && !addonsChanged && !swapsChanged) return;
  var firstGuide = lastHomeGuide === null && on !== lastHomeGuide;
  var guideChanged = on !== lastHomeGuide || app !== lastHomeGuideApp;
  lastHomeGuide = on;
  lastHomeGuideApp = app;
  lastPiccap = pOn;
  var ids = idsInUse();
  var setGuide = ids.indexOf(HOME_GUIDE) !== -1, setPiccap = ids.indexOf(PICCAP_TOGGLE) !== -1, setAddon = ids.some(isAddon);
  if ((!setGuide && ids.indexOf(IPTV_ONLY) === -1 && ids.indexOf(PROGRAMME_INFO) === -1 && !setPiccap && !(setAddon && addonsChanged) && !(swapsChanged && ids.length)) || !lunaFn) return;
  // Home's app, for a guide that became available (webOS 4, Home off): put on the TV should it be missing.
  if (setGuide && on && guideChanged && homeGuideAppFn()) return homeGuidePrepareFn(function () { applyAny(said); });
  applyAny(said);
  function said(ok) {
    if (guideChanged && !(firstGuide && on && ok)) {
      console.log('remotekeys: Guide ' + (on ? 'opens Glasshouse Home\'s guide' : 'left to LG while Glasshouse Home\'s guide is unavailable') + (ok ? '' : ' (not applied)'));
    }
  }
}

function writeChain(list, cb) {
  var configs = {};
  configs[CONFIG_KEY] = list;
  lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function (r) {
    cb(!!(r && r.returnValue));
  });
}

function ours(entry) {
  return !!entry && entry.file === filterFile();
}

function withoutOurs(list) {
  return list.filter(function (e) { return !ours(e); });
}

/*
 * Puts the TV as the map says. The keys go to configd, where the filter reads
 * them at once. The chain is written only when the filter has to go in (the
 * first key set, or after a configd reset) or its file has changed (a
 * Glasshouse update): each chain write reloads every filter, LG's included,
 * which opens the Game Dashboard on a TV in Game mode. With no key set and the
 * filter not in the chain, it is not put in. cb(ok).
 */
function apply(cb) {
  var map = activeMap();
  var home = readHome();
  var starting = readStarting();
  readChain(function (list) {
    if (!list) return cb(false);
    var inChain = list.some(ours);
    // Nothing set and nothing installed: configd is not written, as it can
    // never forget the value again, and a TV that never sets a key keeps none.
    if (!Object.keys(map).length && !Object.keys(readHolds()).length && !home && !starting && !inChain && !homeToBar() && !speakerBarOn() && !volumeDisplayOn() && !noticesFn() && !counterOn()) {
      followScreenshotKeys(map);
      return applyFilterTable(function () { cb(true); });
    }
    var src = filterSource();
    var current = null;
    try { current = fs.readFileSync(filterFile(), 'utf8'); } catch (e) {}
    var changed = current !== src;
    // The new file is written only once the filter is out of the chain, or
    // was never in it, so that putting it in is what follows. Written while
    // the chain still named it, a server that stopped before rewriting the
    // chain left the compositor running the old filter for good: the next
    // start found the file already current and wrote nothing (an
    // OLED65B8SLC, webOS 4.4.3, after an update).
    function writeFile() {
      if (!changed) return true;
      try {
        fs.writeFileSync(filterFile(), src, 'utf8');
        return true;
      } catch (e) {
        console.log('remotekeys: could not write ' + filterFile() + ': ' + e.message);
        return false;
      }
    }
    if (!inChain && !writeFile()) return cb(false);
    writeKeys(map, function (ok) {
      if (!ok) return cb(false);
      var rest = withoutOurs(list);
      var full = [{ file: filterFile(), handler: HANDLER }].concat(rest);
      // LG's list of streaming buttons follows; a failure there is logged, and does not undo the filter.
      var withTable = function (ok2) {
        // Start evdev capture only once the old capture code is out of the chain.
        if (ok2) followScreenshotKeys(activeMap());
        applyFilterTable(function (okTable) {
          if (!okTable) console.log('remotekeys: LG\'s list of streaming buttons could not be set');
          cb(ok2);
        });
      };
      var done = function (ok2) {
        if (ok2) console.log('remotekeys: filter first in the chain');
        withTable(ok2);
      };
      if (!inChain) return writeChain(full, done);
      if (!changed) return withTable(true);
      // configd tells the compositor nothing when the same list is written
      // again, so a changed file takes the entry out and back in (a CX kept
      // running the old file through two rewrites of it).
      writeChain(rest, function (ok2) {
        if (!ok2) return cb(false);
        if (!writeFile()) return cb(false);
        writeChain(full, done);
      });
    }, home, starting);
  });
}

// Whether configd names native key filters (webOS 11). cb(found).
function hasNativeFilters(cb) {
  if (nativeFilters !== null) return cb(nativeFilters);
  lunaFn('com.webos.service.config/getConfigs', { configNames: [NATIVE_FILTERS_KEY] }, function (r) {
    var list = r && r.configs && r.configs[NATIVE_FILTERS_KEY];
    var found = Array.isArray(list) && list.length > 0;
    // A failed call is asked again; an answer without the value is kept.
    if (r && r.returnValue) {
      nativeFilters = found;
      nativeFilterInChain = found && nativeKeyFilter.inChain(list);
    }
    cb(found);
  });
}

// LG's values as they were before Glasshouse changed them, and what it last
// wrote over each, by kind: mapping (the streaming buttons), actions (configd
// key actions) and settings (the ? button), each beside its ...Written.
// services holds each of LG's services Glasshouse has switched off, and
// blocks each app it has blocked, as true.
var LG_KINDS = ['mapping', 'actions', 'settings', 'services', 'blocks'];

function readLg() {
  var out = {};
  LG_KINDS.forEach(function (k) { out[k] = {}; out[k + 'Written'] = {}; });
  try {
    var j = JSON.parse(fs.readFileSync(lgFile(), 'utf8'));
    Object.keys(out).forEach(function (k) { if (j && j[k] && typeof j[k] === 'object') out[k] = j[k]; });
  } catch (e) {}
  return out;
}

// Whether any of LG's values of these kinds (all by default) is changed.
function lgHolds(lg, kinds) {
  return (kinds || LG_KINDS).some(function (k) { return Object.keys(lg[k]).length > 0; });
}

function writeLg(lg) {
  if (!lgHolds(lg)) {
    try { fs.unlinkSync(lgFile()); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return;
  }
  fs.writeFileSync(lgFile(), JSON.stringify(lg, null, 2) + '\n', 'utf8');
}

// JSON with keys sorted, so two values compare whatever order they came in.
function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canonical(v[k]); }).join(',') + '}';
}

function sameValue(a, b) { return canonical(a) === canonical(b); }

function copyValue(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

// The settings service's streaming buttons list (other.mapping_info), or null.
function readMapping(cb) {
  lunaFn('com.webos.settingsservice/getSystemSettings', { category: OTHER_CATEGORY, keys: [MAPPING_KEY] }, function (r) {
    var list = r && r.settings && r.settings[MAPPING_KEY];
    cb(Array.isArray(list) ? list : null);
  });
}

function writeSettings(settings, cb) {
  lunaFn('com.webos.settingsservice/setSystemSettings', { category: OTHER_CATEGORY, settings: settings }, function (r) {
    cb(!!(r && r.returnValue));
  });
}

/*
 * Where the JavaScript or native key filter runs, a streaming button set here
 * is answered by the filter while the picture is on, and LG's own handler never
 * sees it. With the screen off the press goes to LG's wake path instead: about
 * 200 ms after it, as the screen wakes, sam logs a launch of the app LG's list
 * names for the button, from com.webos.platformstarfish with mode hotKey,
 * whatever the filter would have done (a C5, webOS 10.3.0, Nothing set for LG
 * Channels). With that entry switched off the same press only woke the TV. So
 * the list is set to match: an app or an input the key opens is launched from
 * it, and any other choice (Nothing, an action, a media key, one of Glasshouse's
 * bars) switches the entry off.
 */
function opensApp(id) {
  if (!id) return false;
  if (id.indexOf('action:') === 0 || id.indexOf(MEDIA_PREFIX) === 0 || isAddon(id) || isScreenshot(id)) return false;
  return id !== INPUT_BAR && id !== HOME_BAR && id !== HA_BAR && id !== SETTINGS_BAR && id !== INPUT_SWITCHER;
}

function filterMappingWanted(map, key, lgEntry) {
  if (!Object.prototype.hasOwnProperty.call(map, key)) return undefined;
  if (opensApp(map[key])) return { launch_param: null, app_id: map[key], isActive: true };
  var off = copyValue(lgEntry);
  off.isActive = false;
  return off;
}

/*
 * One of LG's values as the map wants it. saved and written are lg's records
 * for its kind; wanted(lgValue) is the value wanted, or undefined for LG's
 * own. Returns the value to write, or undefined where it is already right.
 */
function reconcile(name, current, wanted, saved, written) {
  var had = Object.prototype.hasOwnProperty.call(saved, name);
  // Neither as last written nor as wanted: LG has written its own since.
  var lgWrote = had && !sameValue(current, written[name]);
  var lgValue = had && !lgWrote ? saved[name] : current;
  var want = wanted(lgValue);
  if (want === undefined) {
    delete saved[name];
    delete written[name];
    return had && !sameValue(lgValue, current) ? lgValue : undefined;
  }
  if (lgWrote && sameValue(current, want)) return undefined;
  saved[name] = copyValue(lgValue);
  written[name] = copyValue(want);
  return sameValue(want, current) ? undefined : want;
}

/*
 * One-time cleanup of legacy lib/guidepatch.js bind-mounts and its profile
 * override file from earlier webOS 11 releases. On webOS 11, restarting
 * surface-manager while Live TV is in front (restarting legacy-broadcast-dvb)
 * or while an app holds the hardware video/audio decoder (connectedSource:
 * "VDEC" in videooutput/getStatus, seen with ipla / Glasshouse IPTV on an
 * OLED65C45LA, 43.21.96) can leak the hardware audio decoder (lgadec: "audio
 * device is not opened"), locking out playback across apps until a reboot
 * (#2422). Defer unmounting and restarting until Live TV or VDEC playback ends
 * (foregroundChanged or the next check).
 */
var GUIDE_PATCH_PREFIX = 'libguidepatch-';
var GUIDE_PATCH_COMPOSITOR = 'surface-manager-daemon.service';
var GUIDE_PATCH_EXEC_MS = 30000;
var PROFILE_OVERRIDE_DIR = '/var/webos-profile/override';
var PROFILE_OVERRIDE_FILE = 'glasshouse_keys.json';
var guideExecFn = execFile;
var guideMountInfo = '/proc/self/mountinfo';
var profileOverrideDir = PROFILE_OVERRIDE_DIR;
var guidePatchDeferred = false;
var guidePatchDeferredApp = '';
var guidePatchDeferLogged = false;
// An app just left can hold the decoder a little longer: asked again this long after each try.
var GUIDE_PATCH_RETRIES_MS = [3000, 10000, 30000];
var guidePatchRetriesMs = GUIDE_PATCH_RETRIES_MS;
var guidePatchTimer = null;
var guidePatchFront = '';

function mountedLegacyGuidePatches() {
  var text = '';
  try { text = fs.readFileSync(guideMountInfo, 'utf8'); } catch (e) { return []; }
  var out = [];
  text.split('\n').forEach(function (line) {
    var f = line.split(' ');
    if (f.length < 5) return;
    var name = path.basename(f[3].replace(/\/\/deleted$/, ''));
    if (name.indexOf(GUIDE_PATCH_PREFIX) === 0) out.push({ name: name, target: f[4] });
  });
  return out;
}

function dropLegacyGuidePatchFiles(keepNames) {
  try {
    fs.readdirSync(stateDir).forEach(function (name) {
      if (name.indexOf(GUIDE_PATCH_PREFIX) === 0 && keepNames.indexOf(name) === -1) {
        try { fs.unlinkSync(path.join(stateDir, name)); } catch (e) {}
      }
    });
  } catch (e) {}
}

function removeLegacyProfileOverride(cb) {
  var overrideFile = path.join(profileOverrideDir, PROFILE_OVERRIDE_FILE);
  if (!fs.existsSync(overrideFile)) return cb();
  try { fs.unlinkSync(overrideFile); } catch (e) {}
  if (!lunaFn) return cb();
  lunaFn('com.webos.service.systemprofile/debug/rescan', {}, function () { cb(); });
}

function withForeground(cb) {
  if (!lunaFn) return cb('');
  (urgentLuna || lunaFn)('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
    cb(fg && typeof fg.appId === 'string' ? fg.appId : '');
  });
}

function withVideoDecoder(cb) {
  if (!lunaFn) return cb('');
  lunaFn('com.webos.service.videooutput/getStatus', {}, function (r) {
    var list = r && Array.isArray(r.video) ? r.video : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].connected === true && list[i].connectedSource === 'VDEC') {
        return cb(typeof list[i].appId === 'string' && list[i].appId && list[i].appId !== 'unknown' ? list[i].appId : 'VDEC');
      }
    }
    cb('');
  });
}

function foregroundChanged(appId) {
  if (typeof appId !== 'string') return;
  guidePatchFront = appId;
  clearTimeout(guidePatchTimer);
  if (!guidePatchDeferred || appId === LIVE_TV) return;
  if (guidePatchDeferredApp && appId === guidePatchDeferredApp) return;
  guidePatchDeferred = false;
  guidePatchDeferredApp = '';
  recheckDeferred(0);
}

// Not tried again once the app that holds the decoder, or Live TV, is back in front.
function recheckDeferred(tries) {
  recheckNative(function () {
    if (!guidePatchDeferred || tries >= guidePatchRetriesMs.length) return;
    if (guidePatchFront === guidePatchDeferredApp || guidePatchFront === LIVE_TV) return;
    clearTimeout(guidePatchTimer);
    guidePatchTimer = setTimeout(function () { recheckDeferred(tries + 1); }, guidePatchRetriesMs[tries]);
    if (guidePatchTimer.unref) guidePatchTimer.unref();
  });
}

function withGuidePatchRestartGuard(skipDefer, run, onDeferred) {
  if (skipDefer) return run();
  withForeground(function (front) {
    if (front === LIVE_TV) {
      guidePatchDeferred = true;
      guidePatchDeferredApp = LIVE_TV;
      if (!guidePatchDeferLogged) {
        guidePatchDeferLogged = true;
        console.log('remotekeys: Live TV is in front; deferring LG key handler restart until Live TV closes (#2422)');
      }
      return onDeferred();
    }
    withVideoDecoder(function (vdecApp) {
      if (vdecApp) {
        guidePatchDeferred = true;
        guidePatchDeferredApp = vdecApp;
        if (!guidePatchDeferLogged) {
          guidePatchDeferLogged = true;
          console.log('remotekeys: ' + vdecApp + ' is using the video decoder; deferring LG key handler restart until playback stops (#2422)');
        }
        return onDeferred();
      }
      guidePatchDeferred = false;
      guidePatchDeferredApp = '';
      guidePatchDeferLogged = false;
      run();
    });
  });
}

function cleanupLegacyGuidePatch(skipDefer, cb) {
  var mounted = mountedLegacyGuidePatches();
  dropLegacyGuidePatchFiles(mounted.map(function (m) { return m.name; }));
  removeLegacyProfileOverride(function () {
    if (!mounted.length) {
      guidePatchDeferred = false;
      guidePatchDeferredApp = '';
      guidePatchDeferLogged = false;
      return cb();
    }
    withGuidePatchRestartGuard(skipDefer, function () {
      (function unmountNext(i) {
        if (i === mounted.length) {
          dropLegacyGuidePatchFiles([]);
          compositorRestartingFn();
          return guideExecFn('systemctl', ['restart', GUIDE_PATCH_COMPOSITOR], { timeout: GUIDE_PATCH_EXEC_MS }, function (err) {
            if (err) console.log('remotekeys: could not restart compositor after removing legacy key handler: ' + err.message);
            compositorRestartedFn();
            cb();
          });
        }
        guideExecFn('umount', ['-l', mounted[i].target], { timeout: GUIDE_PATCH_EXEC_MS }, function () {
          unmountNext(i + 1);
        });
      })(0);
    }, cb);
  });
}

/*
 * After a wake, LG's launch library can act on a list of its own rather than
 * the one the settings service holds: on a C6 (webOS 11, 43.11.77) a Netflix
 * button set to Nothing opened Netflix after some hours in standby, though
 * mapping_info still said Nothing, until the key was changed and changed back
 * (#1671). So the list is written twice: each button Glasshouse holds with its
 * launch_param changed, then as it should be, both changes the library is told
 * of. A button set to Nothing stays off in both. The list as first written, or
 * null where Glasshouse holds none of its buttons.
 */
function nudgedList(list, lg) {
  var held = false;
  var out = copyValue(list);
  (out || []).forEach(function (entry) {
    Object.keys(entry || {}).forEach(function (name) {
      if (!Object.prototype.hasOwnProperty.call(lg.mappingWritten, name)) return;
      var e = entry[name];
      if (!e || typeof e !== 'object') return;
      e.launch_param = e.launch_param === null ? '' : null;
      held = true;
    });
  });
  return held ? out : null;
}

/*
 * Sets LG's streaming button list to the keys set here, where the JavaScript
 * or native filter runs, and puts back what LG had for a key no longer set.
 * LG's own entries are kept in remotekeys-lg.json, and the list is followed
 * (watchLg). A TV with no such list has nothing to wake into an app, and is
 * left alone. mapOverride {} puts LG's all back. One runs at a time, as each
 * reads the list and writes it whole. cb(ok, wrote).
 */
var tableQueue = [];
function applyFilterTable(cb, mapOverride, refresh) {
  tableQueue.push({ cb: cb, map: mapOverride, refresh: !!refresh });
  if (tableQueue.length === 1) applyFilterTableNext();
}

function applyFilterTableNext() {
  var job = tableQueue[0];
  if (!job) return;
  applyFilterTableNow(function (ok, wrote) {
    tableQueue.shift();
    applyFilterTableNext();
    job.cb(ok, !!wrote);
  }, job.map, job.refresh);
}

function applyFilterTableNow(cb, mapOverride, refresh) {
  var map = mapOverride || readMap();
  if (!mapOverride && nativeFilterPossible()) {
    if (nativeFilterFailed || !nativeFilterAvailable()) map = streamingOnly(inEffect(map, true));
    else omitUnreplayableInfo(map);
  }
  var lg = readLg();
  if (!Object.keys(map).length && !Object.keys(lg.mapping).length) {
    watchLg(false);
    return cb(true, false);
  }
  readMapping(function (list) {
    if (!list) return cb(true, false);
    var nextList = copyValue(list);
    var changed = [];
    nextList.forEach(function (entry) {
      Object.keys(entry || {}).forEach(function (name) {
        var def = keyByName(name);
        if (!def || MAPPING_SKIP[name]) return;
        var v = reconcile(name, entry[name], function (lgEntry) { return filterMappingWanted(map, name, lgEntry); },
          lg.mapping, lg.mappingWritten);
        if (v !== undefined) { entry[name] = v; changed.push(name); }
      });
    });
    var nudged = refresh && !changed.length && nativeFilters === true ? nudgedList(nextList, lg) : null;
    var finish = function (ok) {
      if (!ok) return cb(false, changed.length > 0 || !!nudged);
      try {
        writeLg(lg);
      } catch (e) {
        console.log('remotekeys: could not write ' + lgFile() + ': ' + e.message);
        return cb(false, changed.length > 0 || !!nudged);
      }
      watchLg(lgHolds(lg, ['mapping']));
      if (changed.length) console.log('remotekeys: LG\'s list of streaming buttons changed for ' + changed.join(', ') + ', which it opens an app from while the screen is off');
      cb(true, changed.length > 0 || !!nudged);
    };
    if (nudged) {
      var both = {};
      both[MAPPING_KEY] = nudged;
      return writeSettings(both, function (ok) {
        if (!ok) return cb(false, false);
        var settings = {};
        settings[MAPPING_KEY] = nextList;
        writeSettings(settings, function (ok2) {
          if (!ok2) return cb(false, true);
          refreshed = true;
          finish(true);
        });
      });
    }
    if (!changed.length) return finish(true);
    var settings = {};
    settings[MAPPING_KEY] = nextList;
    writeSettings(settings, finish);
  });
}

// Releases one app left blocked in legacy remotekeys-lg.json, and hides its
// launch point again where a forced block took a hidden one away. cb(done).
function releaseApp(id, entry, cb) {
  lunaFn('com.webos.applicationManager/releaseBlockSystemApp', { id: id }, function (r) {
    if (!(r && r.returnValue)) return cb(false);
    if (!entry || entry.hidden !== true) return cb(true);
    lunaFn('com.webos.applicationManager/updateLaunchPoint', { launchPointId: id + '_default', hidden: true }, function (u) {
      if (!(u && u.returnValue)) console.error('remotekeys: could not hide ' + id + ' again after its release');
      cb(true);
    });
  });
}

var toastsTimer = null;

function toastsMarker() { return path.join(stateDir, 'remotekeys-toasts-off'); }

function unmuteToasts() {
  toastsTimer = null;
  lunaFn('com.webos.notification/enable', {}, function (r) {
    if (r && r.returnValue) {
      try { fs.unlinkSync(toastsMarker()); } catch (e) {}
    } else {
      console.log('remotekeys: toasts could not be switched back on; trying again');
      toastsTimer = setTimeout(unmuteToasts, 5000);
    }
  });
}

// Does what a pressed button is set to.
function answer(button, id) {
  if (!id || !lunaFn) return;
  if (id === SCREEN_OFF) return screenOffFromPress(button);
  if (id === PICCAP_TOGGLE) return togglePiccapFromPress();
  if (id === SOUND_OUTPUT) return soundOutputFromPress();
  if (id === AIRPLAY_ACTION) return openAirPlayFromPress();
  if (isScreenshot(id)) return takeScreenshot(id);
  if (Object.prototype.hasOwnProperty.call(BRIGHTNESS_DELTAS, id)) {
    if (homeAdjustPress(button, BRIGHTNESS_DELTAS[id])) return;
    return stepBrightness(BRIGHTNESS_DELTAS[id] * brightnessStep());
  }
  if (isColorMedia(id)) {
    var colorCode = MEDIA_CODES[id.substring(MEDIA_PREFIX.length)];
    lunaFn('com.webos.service.networkinput/test/sendKeyCode', { keyCode: colorCode }, function () {});
    return;
  }
  lunaFn('com.webos.applicationManager/launch', addonLaunch(id), function (r) {
    if (!(r && r.returnValue)) console.log('remotekeys: ' + button + ' could not open ' + id);
  });
}

/*
 * webOS 2: a button held back went down or came up. A bar is opened as the key
 * filter opens it, with a number of its own for each press (lib/barpress), so
 * a further press moves or closes it.
 */
function relayKey(code, down) {
  var t = Object.prototype.hasOwnProperty.call(relayTargets, code) ? relayTargets[code] : null;
  if (!t || !down || !t.id || !lunaFn) return;
  var press = Date.now(), launch = null;
  if (t.id === INPUT_BAR) {
    launch = { id: INPUT_BAR, params: { press: press } };
    if (inputBarPressClosesFn()) launch.params.pressCloses = true;
  } else if (t.id === HOME_BAR || t.id === HA_BAR || t.id === SETTINGS_BAR) {
    launch = { id: t.id, params: { glasshouse: 'bar', press: press } };
    if (t.id === SETTINGS_BAR && relay.opensSettings) relay.opensSettings();
  } else if (t.id === HOME_GUIDE) {
    launch = { id: homeGuideAppFn(), params: { activateType: 'home', launchType: 'homeKey', glasshouse: 'guide' } };
  }
  if (!launch) return answer(t.key, t.id);
  (urgentLuna || lunaFn)('com.webos.applicationManager/launch', launch, function (r) {
    if (!(r && r.returnValue)) console.log('remotekeys: ' + t.key + ' could not open ' + launch.id);
  });
  if (launch.params.glasshouse === 'bar') barPress.pressed(launch.id, press);
}

// The buttons set here held back, and no others. cb(true).
function applyRelay(cb, mapOverride) {
  var map = inEffect(mapOverride || activeMap());
  relayTargets = {};
  Object.keys(RELAY_CODES).forEach(function (k) {
    if (Object.prototype.hasOwnProperty.call(map, k)) relayTargets[RELAY_CODES[k]] = { key: k, id: map[k] };
  });
  relay.hold(Object.keys(relayTargets).map(Number));
  cb(true);
}

function startRelayKeys() {
  if (lunaFn && relayOn()) applyRelay(function () {});
}

/*
 * A Brightness key's step, asked of the server by the filter (routes.js):
 * on webOS 4 the compositor's lunaCall.send cancels its request a moment after
 * sending it and never calls back, so the filter could not read the level, and
 * the key did nothing (an OLED65B8SLC and a 65SK8100PLA, firmware 05.50.70,
 * #1815). from is the level the filter knows, for a step of a key held down,
 * or null to read it. cb({ ok, level, unchanged }).
 */
function brightnessFromFilter(delta, from, cb) {
  cb = cb || function () {};
  if (!lunaFn) return cb({ ok: false, error: 'no luna' });
  delta = Math.max(-100, Math.min(100, Math.round(Number(delta) || 0)));
  function write(current) {
    var level = Math.max(0, Math.min(100, current + delta));
    if (level === current) return cb({ ok: true, level: current, unchanged: true });
    lunaFn('com.webos.service.settings/setSystemSettings', { category: 'picture', settings: { backlight: String(level) } }, function (w) {
      if (!(w && w.returnValue)) {
        console.log('remotekeys: brightness could not be set to ' + level);
        return cb({ ok: false, error: 'not set', level: current });
      }
      cb({ ok: true, level: level });
    });
  }
  if (typeof from === 'number' && from >= 0 && from <= 100) return write(Math.round(from));
  lunaFn('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: ['backlight'] }, function (r) {
    var current = r && r.settings ? parseFloat(r.settings.backlight) : NaN;
    if (isNaN(current)) {
      console.log('remotekeys: brightness not changed: the TV did not give its level');
      return cb({ ok: false, error: 'the TV did not give its level' });
    }
    write(Math.round(current));
  });
}

/*
 * A Brightness key on webOS 4, held here (routes.js). The filter's
 * XMLHttpRequest reaches the server there, but its answer never reaches the
 * filter, so the filter could not repeat a held key or open the bar: a press
 * moved the brightness one step, with no bar (an OLED65B8SLC, 4.4.3, #1815).
 * The filter says when the key goes down, { delta, press }, and up,
 * { release: press }, each sent without waiting; the two can arrive in either
 * order. A press steps at once, then 0.4 s later and every 0.1 s while held,
 * as the filter does on webOS 5 to 10, until its release, the end of the range
 * or 60 steps. Quick presses each count, a step at a time. The bar's app opens
 * once for each press with the level, and its page follows the level.
 */
var HOLD_FIRST_MS = 400;
var HOLD_REPEAT_MS = 100;
var HOLD_MAX_STEPS = 60;
var webosMajor = 0;
var holdFirstMs = HOLD_FIRST_MS;
var holdRepeatMs = HOLD_REPEAT_MS;
var hold = null;          // the press held: { press, delta, steps, level, timer, released, shown }
var holdReleased = 0;     // a release that came before its press
var holdBusy = false;
var holdQueue = [];

// Whether the server holds Brightness keys for the filter: webOS 4 only.
function serverHolds() {
  return webosMajor === 4;
}

function stopHold() {
  if (hold) {
    hold.released = true;
    if (hold.timer) clearTimeout(hold.timer);
    hold.timer = null;
  }
  hold = null;
}

function brightnessHoldFromFilter(body, cb) {
  cb = cb || function () {};
  body = body || {};
  if (!lunaFn) return cb({ ok: false, error: 'no luna' });
  if (typeof body.release === 'number') {
    if (hold && hold.press === body.release) stopHold();
    else holdReleased = body.release;
    return cb({ ok: true });
  }
  var delta = Math.max(-100, Math.min(100, Math.round(Number(body.delta) || 0)));
  var press = Number(body.press) || 0;
  if (!delta) return cb({ ok: false, error: 'no delta' });
  stopHold();
  var h = { press: press, delta: delta, steps: 0, level: -1, timer: null, released: press !== 0 && press === holdReleased, shown: false };
  if (h.released) holdReleased = 0;
  else hold = h;
  holdStep(h);
  cb({ ok: true });
}

function holdStep(h) {
  if (holdBusy) {
    if (holdQueue.length < 5) holdQueue.push(h);
    return;
  }
  holdBusy = true;
  brightnessFromFilter(h.delta, h.steps > 0 && h.level >= 0 ? h.level : null, function (r) {
    holdBusy = false;
    var ok = !!(r && r.ok && typeof r.level === 'number');
    if (ok) {
      h.level = r.level;
      holdShow(h);
    }
    if (holdQueue.length) return holdStep(holdQueue.shift());
    if (!ok || r.unchanged || r.level === 0 || r.level === 100) return;
    if (hold !== h || h.released || ++h.steps > HOLD_MAX_STEPS) return;
    h.timer = setTimeout(function () {
      h.timer = null;
      if (hold === h && !h.released) holdStep(h);
    }, h.steps === 1 ? holdFirstMs : holdRepeatMs);
  });
}

// The bar's app, opened once for each press, as the filter does where it hears the server.
function holdShow(h) {
  if (h.shown || !levelBarShown() || !barAvailable()) return;
  h.shown = true;
  lunaFn('com.webos.applicationManager/launch', { id: INPUT_BAR, params: brightnessParams(h.level) }, function (r) {
    if (!(r && r.returnValue)) console.log('remotekeys: the brightness bar could not be opened');
  });
}

// The filter's Ambient light key, asked of the server (routes.js). cb({ ok }).
/*
 * A short press of a key LG still has, which the filter kept while it might
 * have been a hold: pressed once more on the remote's own input device, for
 * the codes the network input service refuses. Only a key with a hold set.
 */
var handBackFn = null;
var handedBack = { code: 0, until: 0 };
function handBackFromFilter(code, cb) {
  cb = cb || function () {};
  var known = Object.keys(readHolds()).some(function (k) { return handBackCode(k) === code; });
  if (!known || !handBackFn) return cb({ ok: false, error: 'not a key with a hold' });
  handedBack = { code: code, until: Date.now() + 1000 };
  handBackFn(code, function (ok) { cb({ ok: !!ok }); }, 40);
}

// Whether a press read from the remote is one just handed back, whose first press was already counted. True once.
function wasHandedBack(code) {
  if (!code || handedBack.code !== code || Date.now() > handedBack.until) return false;
  handedBack = { code: 0, until: 0 };
  return true;
}

// A Sound output key's press, from the filter (routes-ha.js) or the log.
function soundOutputFromPress() {
  if (soundKey) soundKey.press();
}

function piccapFromFilter(cb) {
  cb = cb || function () {};
  if (!piccapToggleFn) return cb({ ok: false, error: msg('srv.piccap.unavailable', 'PicCap is not available') });
  console.log('remotekeys: a key toggles PicCap');
  piccapToggleFn(function (r) {
    if (!r || !r.ok) console.log('remotekeys: could not toggle PicCap' + (r && r.error ? ': ' + r.error : ''));
    cb(r || { ok: false });
  });
}

function togglePiccapFromPress() {
  if (piccapToggleBusy) return;
  piccapToggleBusy = true;
  function done(r) {
    piccapToggleBusy = false;
    if (!r || !r.ok) console.log('remotekeys: could not toggle PicCap' + (r && r.error ? ': ' + r.error : ''));
  }
  if (piccapToggleFn) return piccapToggleFn(done);
  lunaFn('org.webosbrew.piccap.service/status', {}, function (r) {
    if (!r || r.returnValue === false || typeof r.isRunning !== 'boolean') {
      return done({ ok: false, error: msg('srv.piccap.noAnswer', 'PicCap did not answer') });
    }
    lunaFn('org.webosbrew.piccap.service/' + (r.isRunning ? 'stop' : 'start'), {}, function (w) {
      done({ ok: !!(w && w.returnValue !== false) });
    });
  });
}

/*
 * One step of the current picture mode's brightness, read first since the
 * settings service keeps one value per mode and input (controls.js's
 * backlight). A channel key's presses and repeats can come faster than one is
 * read and written, so one runs at a time and those meanwhile are added up for the
 * next, never past the whole range.
 */
var brightnessBusy = false;
var brightnessPending = 0;
function stepBrightness(delta) {
  if (brightnessBusy) {
    brightnessPending = Math.max(-100, Math.min(100, brightnessPending + delta));
    return;
  }
  brightnessBusy = true;
  function next() {
    brightnessBusy = false;
    var more = brightnessPending;
    brightnessPending = 0;
    if (more) stepBrightness(more);
  }
  lunaFn('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: ['backlight'] }, function (r) {
    var current = r && r.settings ? parseFloat(r.settings.backlight) : NaN;
    if (isNaN(current)) { console.log('remotekeys: brightness not changed: the TV did not give its level'); return next(); }
    var level = Math.max(0, Math.min(100, Math.round(current) + delta));
    if (level === Math.round(current)) return next();
    lunaFn('com.webos.service.settings/setSystemSettings', { category: 'picture', settings: { backlight: String(level) } }, function (w) {
      if (!(w && w.returnValue)) console.log('remotekeys: brightness could not be set to ' + level);
      next();
    });
  });
}

/*
 * Only with the picture on: a press while it is off wakes it, and is left to.
 * A press while tvpower is still finishing a change, as just after a wake, or
 * while LG's screen saver is up, which the press ends, is tried again for
 * about 4 s: at 1.6 s about 1 press in 10 was still lost on a C5 (webOS
 * 11.2.0, #1143). Each press left alone is logged, to tell the rest apart.
 * Turning the screen off is a power change, at which LG writes its streaming
 * buttons back, so a quick second press opened LG's app, or its installer,
 * before the key was set again (#1143). For a while after, LG's writes are
 * answered at once, and the keys are set again unasked, as not every write is
 * announced.
 *
 * lginput2 logs the press as the button goes down, so on a press held a little
 * longer the screen goes off before the button is up, and the release brings
 * the picture back: on a C5 (webOS 11.2.0) 2 presses in 6 woke it 21 and 92 ms
 * after it went off, a black blink (#1143). Half a second after, a screen back
 * on with no new press of the button is turned off once more.
 */
var SCREEN_OFF_TRIES = 10;
var SCREEN_OFF_CHECK_MS = 500;
var SCREEN_OFF_RETRY_MS = 400;
var FAST_REAPPLY_MS = 100;
var FAST_REAPPLY_WINDOW_MS = 15000;
var SCREEN_OFF_REAPPLY_MS = [300, 1500];
var screenOffReapplyMs = SCREEN_OFF_REAPPLY_MS;
var screenOffReapplyTimers = [];
var screenOffAt = 0;
var screenOffSeq = {};

function clearScreenOffReapply() {
  screenOffReapplyTimers.forEach(function (t) { clearTimeout(t); });
  screenOffReapplyTimers = [];
}

function scheduleScreenOffReapply() {
  clearScreenOffReapply();
  if (nativeFilters !== true) return;
  screenOffReapplyMs.forEach(function (ms) {
    var t = setTimeout(function () {
      var idx = screenOffReapplyTimers.indexOf(t);
      if (idx !== -1) screenOffReapplyTimers.splice(idx, 1);
      applyFilterTable(function () {});
    }, ms);
    if (t.unref) t.unref();
    screenOffReapplyTimers.push(t);
  });
}

// again: the second try after a release woke the screen, which is not checked for once more.
function screenOffFromPress(button, tries, again) {
  tries = tries || 1;
  if (tries === 1 && !again) screenOffSeq[button] = (screenOffSeq[button] || 0) + 1;
  lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
    var state = pw && pw.state;
    if (state === 'Active' && !pw.processing) return screenOff(button, again);
    if (state !== 'Active' && state !== 'Screen Saver') {
      return again ? undefined : console.log('remotekeys: ' + button + ' left alone: the TV is ' + (state || 'not answering'));
    }
    if (tries < SCREEN_OFF_TRIES) return setTimeout(function () { screenOffFromPress(button, tries + 1, again); }, SCREEN_OFF_RETRY_MS);
    console.log('remotekeys: ' + button + ' left alone: the TV was still ' + (pw.processing ? 'busy with ' + pw.processing : state) + ' after ' + tries + ' tries');
  });
}

function screenOff(button, again) {
  lunaFn('com.webos.service.tvpower/power/turnOffScreen', {}, function (r) {
    if (!(r && r.returnValue)) return console.log('remotekeys: ' + button + ' could not turn the screen off');
    screenOffAt = Date.now();
    scheduleScreenOffReapply();
    if (again) return;
    var seq = screenOffSeq[button];
    setTimeout(function () {
      if (screenOffSeq[button] !== seq) return;
      lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
        if (!pw || pw.state !== 'Active') return;
        console.log('remotekeys: ' + button + ' woke the screen as it was let go; turned off again');
        // Through the press's retries, as tvpower can still be finishing the wake.
        screenOffFromPress(button, 1, true);
      });
    }, SCREEN_OFF_CHECK_MS);
  });
}

/*
 * LG writes its own streaming buttons' list back as the TV goes into standby
 * (a C5 on 11.2.0, 60 ms after Active Standby, and twice more as it comes
 * back on), and the settings service tells its subscribers. While one of LG's
 * settings is changed, Glasshouse subscribes and puts its own back a second
 * after any change. More than twelve such writes in a minute are left to the
 * half-hourly check, so Glasshouse and LG never take turns without end.
 */
var REAPPLY_LIMIT = 12;
var REAPPLY_WINDOW_MS = 60000;
var watcher = null;
var reapplyTimer = null;
var reapplied = [];

function watchLg(on) {
  if (!SubscriptionCtor) return;
  if (on && !watcher) {
    watcher = new SubscriptionCtor('com.webos.settingsservice/getSystemSettings',
      { category: OTHER_CATEGORY, keys: [MAPPING_KEY], subscribe: true }, null, { message: lgChanged });
    watcher.start();
  } else if (!on && watcher) {
    watcher.stop();
    watcher = null;
    if (reapplyTimer) { clearTimeout(reapplyTimer); reapplyTimer = null; }
  }
}

function lgChanged() {
  if (reapplyTimer) return;
  var fast = Date.now() - screenOffAt < FAST_REAPPLY_WINDOW_MS;
  reapplyTimer = setTimeout(function () {
    reapplyTimer = null;
    var now = Date.now();
    reapplied = reapplied.filter(function (t) { return t <= now && now - t < REAPPLY_WINDOW_MS; });
    if (reapplied.length >= REAPPLY_LIMIT) return;
    applyFilterTable(function (ok, wrote) {
      if (!wrote) return;
      reapplied.push(Date.now());
      console.log('remotekeys: LG put its keys back; set again' + (ok ? '' : ', and the TV did not take it'));
    });
  }, fast ? Math.min(FAST_REAPPLY_MS, reapplyDelayMs) : reapplyDelayMs);
}

/*
 * The keys this TV offers and how it changes them: cb(keys, kind) with kind
 * 'filter' for the JavaScript filter chain, 'nativeFilter' for the native
 * Weston key filter .so on webOS 11, 'relay' on webOS 2, or cb(null) where it
 * can change none.
 */
function offeredKeys(cb, forBackup) {
  if (relayOn()) return cb(KEYS.filter(function (k) { return !!RELAY_CODES[k.key]; }), 'relay');
  var onTv = keysOnTv();
  if (onTv && onTv.length) return cb(stbAvailable() ? onTv.concat(keyByName('stb')) : onTv, 'filter');
  hasNativeFilters(function (yes) {
    // Switched off, the choices are still there to be saved and restored.
    if (!yes || !(forBackup ? nativeFilterPossible() : nativeFilterAvailable())) return cb(null);
    cb(nativeFilterKeys(), 'nativeFilter');
  });
}

// Moves saved legacy webOS 11 'ai' and supported 'multikeyhold' assignments once.
function migrateLegacyKeys() {
  var map = readMap();
  var saved = readJson(mapFile(), null) || {};
  var savedKeys = saved.keys && typeof saved.keys === 'object' ? saved.keys : {};
  var holds = readHolds();
  var canHoldMultikey = canHold(keyByName('multikey'), map.multikey, true);
  var changed = false;
  var holdsChanged = false;
  if (typeof savedKeys.ai === 'string') {
    if (!Object.prototype.hasOwnProperty.call(map, 'voice')) map.voice = savedKeys.ai;
    delete map.ai;
    changed = true;
    console.log('remotekeys: moved ai key setting to voice for the native key filter');
  }
  if (typeof savedKeys.multikeyhold === 'string') {
    if (savedKeys.multikeyhold && !Object.prototype.hasOwnProperty.call(holds, 'multikey') && canHoldMultikey) {
      holds.multikey = savedKeys.multikeyhold;
      holdsChanged = true;
      console.log('remotekeys: moved multikeyhold key setting to holds.multikey for the native key filter');
    } else if (savedKeys.multikeyhold && !canHoldMultikey) {
      console.log('remotekeys: cleared unsupported legacy multikey hold for the native key filter');
    }
    delete map.multikeyhold;
    changed = true;
  }
  if (!changed) return;
  try {
    writeMap(map, readHome(), readStarting(), undefined, undefined, undefined, undefined, undefined, undefined, holdsChanged ? holds : undefined);
  } catch (e) {
    console.log('remotekeys: could not migrate legacy key settings: ' + e.message);
  }
}

// Restores legacy webOS 11 LG overrides (actions, settings, services, blocks), leaving mapping for applyFilterTable.
function cleanupLegacyLg(cb) {
  if (!lunaFn || !fs.existsSync(lgFile())) return cb();
  var lg = readLg();
  var actionNames = Object.keys(lg.actions);
  var settingNames = Object.keys(lg.settings);
  var serviceIds = Object.keys(lg.services);
  var blockIds = Object.keys(lg.blocks);
  if (!actionNames.length && !settingNames.length && !serviceIds.length && !blockIds.length) return cb();
  function restoreBlocks() {
    if (!blockIds.length) {
      try { writeLg(lg); } catch (e) {}
      return cb();
    }
    (function nextBlock(i) {
      if (i === blockIds.length) {
        try { writeLg(lg); } catch (e) {}
        return cb();
      }
      var id = blockIds[i];
      releaseApp(id, lg.blocks[id], function (done) {
        if (done) delete lg.blocks[id];
        nextBlock(i + 1);
      });
    })(0);
  }
  function restoreServices() {
    if (!serviceIds.length || !servicesModule) return restoreBlocks();
    (function nextService(i) {
      if (i === serviceIds.length) return restoreBlocks();
      var id = serviceIds[i];
      servicesModule.switchHidden(id, false, function (r) {
        if (r && r.ok) delete lg.services[id];
        nextService(i + 1);
      });
    })(0);
  }
  function restoreSettingsStep() {
    if (!settingNames.length) return restoreServices();
    var settings = {};
    settingNames.forEach(function (name) {
      settings[name] = copyValue(lg.settings[name]);
    });
    writeSettings(settings, function (ok) {
      if (ok) {
        settingNames.forEach(function (name) {
          delete lg.settings[name];
          delete lg.settingsWritten[name];
        });
      }
      restoreServices();
    });
  }
  if (!actionNames.length) return restoreSettingsStep();
  var configs = {};
  actionNames.forEach(function (name) {
    configs[KEY_ACTION_PREFIX + name] = copyValue(lg.actions[name]);
  });
  lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function (r) {
    if (r && r.returnValue) {
      actionNames.forEach(function (name) {
        delete lg.actions[name];
        delete lg.actionsWritten[name];
      });
    }
    restoreSettingsStep();
  });
}

function sameNativeTarget(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.key === b.key && a.id === b.id && a.holdId === b.holdId;
}

/*
 * The streaming buttons without the native key filter: LG's own list opens the
 * app each is set to, as it does while the screen is off. Any other choice
 * needs the filter, so its button is LG's again, and the choice stays saved.
 */
function streamingOnly(map) {
  var out = {};
  Object.keys(map).forEach(function (key) {
    if (map[key] === '' || opensApp(map[key])) out[key] = map[key];
  });
  return out;
}

// With the filter switched off, or not on this TV. Fails where nobody asked for it to be off.
function applyWithoutNativeFilter(cb, refresh) {
  function streaming() {
    applyFilterTable(function (ok, wrote) { cb(!!ok && !nativeKeyFilterAllowedFn(), wrote); }, undefined, refresh);
  }
  nativeApplySeq++;
  if (!nativeKeyFilter.hasRuntimeFiles() && !nativeFilterInChain) return streaming();
  nativeKeyFilter.restore(function (ok) {
    if (ok) nativeFilterInChain = false;
    streaming();
  });
}

// Switched on or off on the Server tab. The filter lets every press through as
// soon as its list is gone, whether or not configd answers. cb({ ok, applied }).
function nativeKeyFilterAllowedChanged(cb) {
  clearNativeTimers();
  if (!nativeFilterAvailable()) {
    clearScreenOffReapply();
    nativeTargets = {};
  }
  ensure(function (ok) { cb({ ok: true, applied: !!ok }); });
}


function applyNativeFilter(cb, mapOverride, refresh) {
  cb = cb || function () {};
  var seq = ++nativeApplySeq;
  if (!mapOverride) migrateLegacyKeys();
  var map = inEffect(mapOverride || activeMap(), true);
  omitUnreplayableInfo(map);
  var holds = fittingHolds(mapOverride ? {} : activeHolds(), map, true);
  omitUnreplayableInfo(holds);
  var nextTargets = {};
  var codes = [];
  KEYS.forEach(function (def) {
    var hasPress = Object.prototype.hasOwnProperty.call(map, def.key);
    var hasHold = Object.prototype.hasOwnProperty.call(holds, def.key);
    if (!hasPress && !hasHold) return;
    var code = nativeCodeFor(def);
    if (!code) return;
    nextTargets[code] = {
      key: def.key,
      id: hasPress ? map[def.key] : undefined,
      holdId: hasHold ? holds[def.key] : ''
    };
    if (codes.indexOf(code) === -1) codes.push(code);
  });
  var wantHome = !mapOverride && (homeBarLauncherFn() || homeToBar());
  if (wantHome && codes.indexOf(HOME_KEY_CODE) === -1) {
    codes.push(HOME_KEY_CODE);
  }
  Object.keys(nativeTargets).forEach(function (c) {
    var code = Number(c);
    if (!sameNativeTarget(nativeTargets[code], nextTargets[code])) cancelNativeFilterPress(code);
  });
  if (!wantHome) cancelNativeFilterPress(HOME_KEY_CODE);
  nativeTargets = nextTargets;
  nativeKeyFilter.setCodes(codes, function (ok) {
    if (seq !== nativeApplySeq && !nativeFilterAvailable()) return cb(false, false);
    if (!ok) {
      if (seq !== nativeApplySeq || mapOverride) return cb(false, false);
      console.log('remotekeys: the native key filter did not start, so only the streaming buttons that open an app are changed');
      nativeFilterFailed = true;
      return applyFilterTable(function (sOk, wrote) { cb(false, wrote); }, undefined, refresh);
    }
    nativeFilterFailed = false;
    if (codes.length > 0) nativeFilterInChain = true;
    followScreenshotKeys({});
    cleanupLegacyLg(function () {
      cleanupLegacyGuidePatch(!!mapOverride, function () {
        applyFilterTable(function (tOk, wrote) { cb(!!tOk, wrote); }, mapOverride ? {} : map, refresh);
      });
    });
  });
}

function sendMediaCode(mediaCode) {
  if (!lunaFn || !mediaCode) return;
  var send = urgentLuna || lunaFn;
  if (nativeKeyFilter.holdsCode(mediaCode)) {
    nativeKeyFilter.passThrough(mediaCode, function (done) {
      send('com.webos.service.networkinput/test/sendKeyCode', { keyCode: mediaCode }, function (r) {
        done(!!(r && r.returnValue));
      });
    });
  } else {
    send('com.webos.service.networkinput/test/sendKeyCode', { keyCode: mediaCode }, function () {});
  }
}

function triggerNativeScreenOff(key) {
  if (!lunaFn) return;
  lunaFn('com.webos.service.tvpower/power/turnOffScreen', {}, function (r) {
    if (!(r && r.returnValue)) return console.log('remotekeys: ' + key + ' could not turn the screen off');
    screenOffAt = Date.now();
    scheduleScreenOffReapply();
  });
}

function triggerNativePowerOff() {
  if (!lunaFn) return;
  lunaFn('com.webos.service.tvpower/power/powerOff', { reason: 'remoteKey' }, function () {});
}

function runNativeBrightnessStep(step) {
  if (nativeBrightnessBusy) {
    nativeBrightnessPending = Math.max(-100, Math.min(100, nativeBrightnessPending + step));
    return;
  }
  nativeBrightnessBusy = true;
  function next() {
    nativeBrightnessBusy = false;
    var more = nativeBrightnessPending;
    nativeBrightnessPending = 0;
    if (more) runNativeBrightnessStep(more);
  }
  lunaFn('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: ['backlight'] }, function (r) {
    var current = r && r.settings ? parseFloat(r.settings.backlight) : NaN;
    if (isNaN(current)) return next();
    var level = Math.max(0, Math.min(100, Math.round(current) + step));
    if (level !== Math.round(current)) {
      lunaFn('com.webos.service.settings/setSystemSettings', { category: 'picture', settings: { backlight: String(level) } }, function () {
        (urgentLuna || lunaFn)('com.webos.applicationManager/launch', { id: INPUT_BAR, params: brightnessParams(level) }, function () {});
        next();
      });
      return;
    }
    (urgentLuna || lunaFn)('com.webos.applicationManager/launch', { id: INPUT_BAR, params: brightnessParams(level) }, function () {});
    next();
  });
}

function stepNativeBrightness(key, delta) {
  if (homeAdjustPress(key, delta)) return;
  var step = delta * brightnessStep();
  if (!lunaFn) return;
  if (!levelBarShown() || !barAppFn) return stepBrightness(step);
  runNativeBrightnessStep(step);
}

// An AirPlay key's press, from the filter (routes-ha.js) or the native one.
function openAirPlayFromPress() {
  if (!lunaFn) return;
  lunaFn('airplay.service/showAirplayPage', {}, function (r) {
    if (r && r.returnValue) return;
    lunaFn('com.webos.applicationManager/launch', { id: AIRPLAY_APP }, function (lr) {
      if (!(lr && lr.returnValue)) console.log('remotekeys: could not open AirPlay');
    });
  });
}

// As glasshouseGuideParams in the JavaScript filter: a press ID, so the next
// press closes the guide, and the app to return to.
function openGuideFromPress(key, code) {
  var press = Date.now() + ':' + (++nativeGuidePress);
  withForeground(function (fg) {
    var params = { activateType: 'home', launchType: 'homeKey', glasshouse: 'guide', press: press };
    if (guideReturnApps.indexOf(fg) !== -1) params.from = fg;
    var app = fg === 'com.tvweb.iptv' ? fg : homeGuideAppFn() || HOME_APP;
    (urgentLuna || lunaFn)('com.webos.applicationManager/launch', { id: app, params: params }, function (r) {
      if (!(r && r.returnValue)) console.log('remotekeys: ' + key + ' (' + code + ') could not open ' + app);
    });
  });
}

function executeNativeAction(key, id, code) {
  if (!id || !lunaFn) return;
  var send = urgentLuna || lunaFn;
  var press = Date.now();
  if (id === SCREEN_OFF) {
    return screenOffFromPress(key);
  }
  if (id === POWER_OFF) {
    return lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
      var st = pw && pw.state;
      if (st === 'Active' || st === 'Screen Off' || st === 'Screen Saver') triggerNativePowerOff();
    });
  }
  if (id === HOME_ASSISTANT) {
    onHomeAssistantButton(key, 'press');
    return;
  }
  if (id === PICCAP_TOGGLE) return togglePiccapFromPress();
  if (id === SOUND_OUTPUT) return soundOutputFromPress();
  if (id === AIRPLAY_ACTION) return openAirPlayFromPress();
  if (isScreenshot(id)) return takeScreenshot(id);
  if (Object.prototype.hasOwnProperty.call(BRIGHTNESS_DELTAS, id)) {
    return stepNativeBrightness(key, BRIGHTNESS_DELTAS[id]);
  }
  if (id.indexOf(MEDIA_PREFIX) === 0) {
    var mediaName = id.slice(MEDIA_PREFIX.length);
    if (mediaName === 'playpause') {
      return withForeground(function (fg) {
        if (/^com\.webos\.app\.hdmi[1-4]$/.test(fg)) return sendMediaCode(MEDIA_CODES.ok);
        lunaFn('com.webos.media/getForegroundAppInfo', {}, function (m) {
          var playing = m && m.returnValue !== false && Array.isArray(m.foregroundAppInfo) &&
            m.foregroundAppInfo.some(function (player) { return player && player.playState === 'playing'; });
          sendMediaCode(playing ? MEDIA_CODES.pause : MEDIA_CODES.play);
        });
      });
    }
    return sendMediaCode(MEDIA_CODES[mediaName]);
  }
  var launch = null;
  if (id === INPUT_BAR) {
    launch = { id: INPUT_BAR, params: { press: press } };
    if (inputBarPressClosesFn()) launch.params.pressCloses = true;
  } else if (id === appSwitcher.action) {
    launch = { id: INPUT_BAR, params: { glasshouse: 'switcher' } };
  } else if (id === HOME_BAR || id === HA_BAR || id === SETTINGS_BAR) {
    launch = { id: id, params: { glasshouse: 'bar', press: press } };
    if (id === SETTINGS_BAR) settingsBarReadAheadFn();
  } else if (id === HOME_GUIDE) {
    return openGuideFromPress(key, code);
  } else if (id === PROGRAMME_INFO) {
    return withForeground(function (fg) {
      var guideApp = homeGuideAppFn();
      var target = '';
      if (fg === 'com.tvweb.iptv' || (guideApp && fg === guideApp)) target = fg;
      else if (fg === LEGACY_HOME_APP) target = LEGACY_HOME_APP;
      else if (homeIsGlasshouseFn() && (fg === HOME_APP || (!fg && homeInFrontFn()))) target = HOME_APP;
      if (!target) {
        if (code && code <= SEND_KEY_MAX) {
          nativeKeyFilter.passThrough(code, function (done) {
            send('com.webos.service.networkinput/test/sendKeyCode', { keyCode: code }, function (r) {
              done(!!(r && r.returnValue));
            });
          });
        }
        return;
      }
      nativeInfoPress = Math.max(press, nativeInfoPress + 1);
      var infoLaunch = { id: target, params: { activateType: 'home', launchType: 'homeKey', glasshouse: 'info', press: nativeInfoPress } };
      send('com.webos.applicationManager/launch', infoLaunch, function (r) {
        if (!(r && r.returnValue)) console.log('remotekeys: ' + key + ' (' + code + ') could not open ' + infoLaunch.id);
      });
    });
  } else if (id === HOME_APP) {
    launch = { id: HOME_APP, params: { activateType: 'home', launchType: 'homeKey' } };
  } else if (id === SIGNAL_INFO_ACTION) {
    launch = { id: SIGNAL_INFO_APP, params: { activateType: 'freesync-info' } };
  } else {
    launch = addonLaunch(id);
  }
  send('com.webos.applicationManager/launch', launch, function (r) {
    if (!(r && r.returnValue)) console.log('remotekeys: ' + key + ' (' + code + ') could not open ' + launch.id);
  });
  if (id === INPUT_BAR || id === HOME_BAR || id === HA_BAR || id === SETTINGS_BAR) barPress.pressed(id, press);
}

function needsNativeFilterRelease(code) {
  if (code === HOME_KEY_CODE && (homeBarLauncherFn() || homeToBar())) return true;
  var t = Object.prototype.hasOwnProperty.call(nativeTargets, code) ? nativeTargets[code] : null;
  if (!t) return false;
  return !!(t.holdId || t.id === HOME_ASSISTANT || t.id === SCREEN_OFF || t.id === POWER_OFF);
}

function cancelNativeFilterPress(code, pressState) {
  if (pressState && nativePressState[code] !== pressState) return;
  delete nativePressState[code];
  delete nativeKeyDown[code];
  delete nativeRepeatCount[code];
  delete nativeScreenOffArm[code];
  delete nativePowerOffArm[code];
  if (code === HOME_KEY_CODE) {
    nativeHomeDown = false;
    nativeHomePressSeq++;
    if (nativeHomeHoldTimer) { nativeHoldClearTimeout(nativeHomeHoldTimer); nativeHomeHoldTimer = null; }
    return;
  }
  if (nativeHoldTimers[code]) {
    nativeHoldClearTimeout(nativeHoldTimers[code]);
    delete nativeHoldTimers[code];
  }
  if (nativeHaHoldActive[code]) {
    delete nativeHaHoldActive[code];
    var tHa = Object.prototype.hasOwnProperty.call(nativeTargets, code) ? nativeTargets[code] : null;
    if (tHa) onHomeAssistantButton(tHa.key, 'hold_stop');
  }
  delete nativeHoldFired[code];
}

function launchNativeHomeBar(homeArg) {
  var press = Date.now();
  var params = { glasshouse: 'bar', press: press };
  if (homeArg) params.home = homeArg;
  (urgentLuna || lunaFn)('com.webos.applicationManager/launch', { id: HOME_BAR, params: params }, function (r) {
    if (r && r.returnValue) return;
    console.log('remotekeys: Home could not open ' + HOME_BAR + ': ' + ((r && (r.errorText || r.errorCode)) || 'no answer'));
    if (!homeBarAppFn || nativeHomeBarRepairing) return;
    nativeHomeBarRepairing = true;
    homeBarAppFn('install', function (inst) {
      nativeHomeBarRepairing = false;
      if (!(inst && inst.ok)) return;
      if (homeBarKeySetFn) homeBarKeySetFn();
      (urgentLuna || lunaFn)('com.webos.applicationManager/launch', { id: HOME_BAR, params: params }, function () {});
    });
  });
  barPress.pressed(HOME_BAR, press, homeArg);
  if (nativeHomeHoldTimer) nativeHoldClearTimeout(nativeHomeHoldTimer);
  if (!nativeHomeDown) return;
  var holdSeq = nativeHomePressSeq;
  var holdState = nativePressState[HOME_KEY_CODE] || null;
  nativeHomeHoldTimer = nativeHoldSetTimeout(function () {
    nativeHomeHoldTimer = null;
    function fire() {
      if (!nativeHomeDown || holdSeq !== nativeHomePressSeq) return;
      // Wait past poll and close via deferNativeHold when pressState exists so
      // a queued release or socket EOF from a lost release cancels the hold first.
      if (holdState && (holdState.cancelled || holdState.releasing || holdState.released)) return;
      barPress.dismiss(HOME_BAR, function () {
        (urgentLuna || lunaFn)('com.webos.applicationManager/launch', { id: HOME_APP, params: { activateType: 'home', launchType: 'homeKey' } }, function () {});
      });
    }
    if (holdState) deferNativeHold(fire);
    else fire();
  }, nativeHomeHoldMs);
  if (nativeHomeHoldTimer && nativeHomeHoldTimer.unref) nativeHomeHoldTimer.unref();
}

function nativeHomeOnlyInFront(fg) {
  var list = fg && Array.isArray(fg.foregroundAppInfo) ? fg.foregroundAppInfo : [];
  var cards = list.filter(function (w) {
    return w && (w.displayId === undefined || w.displayId === 0) &&
      (w.windowType === '_WEBOS_WINDOW_TYPE_CARD' || w.windowType === '_WEBOS_WINDOW_TYPE_HOME');
  });
  if (cards.length > 0) {
    return cards.some(function (w) { return w.appId === HOME_APP; }) &&
      !cards.some(function (w) { return w.appId && w.appId !== HOME_APP; });
  }
  return homeInFrontFn() || !!(fg && fg.appId === HOME_APP);
}

function handleNativeHomeEvent(ev, pressState) {
  if (!lunaFn) return;
  if (ev === 0) {
    nativeHomeDown = true;
    nativePressState[HOME_KEY_CODE] = pressState || null;
    var seq = ++nativeHomePressSeq;
    if (homeBarLauncherFn()) return launchNativeHomeBar('');
    if (homeTvFn() || barPress.anyShown()) return launchNativeHomeBar(HOME_APP);
    (urgentLuna || lunaFn)('com.webos.applicationManager/getForegroundAppInfo', { extraInfo: true }, function (fg) {
      if (seq !== nativeHomePressSeq) return;
      var list = fg && Array.isArray(fg.foregroundAppInfo) ? fg.foregroundAppInfo : [];
      var barOpen = barPress.anyShown() || list.some(function (w) { return w && w.appId === HOME_BAR; });
      if (!barOpen && !homeTvFn() && nativeHomeOnlyInFront(fg)) {
        if (nativeHomeHoldTimer) { nativeHoldClearTimeout(nativeHomeHoldTimer); nativeHomeHoldTimer = null; }
        (urgentLuna || lunaFn)('com.webos.applicationManager/launch', { id: HOME_APP, params: { activateType: 'home', launchType: 'homeKey' } }, function () {});
        return;
      }
      launchNativeHomeBar(HOME_APP);
    });
  } else if (ev === 1) {
    if (!nativeHomeDown) return;
    nativeHomeDown = false;
    delete nativePressState[HOME_KEY_CODE];
    if (nativeHomeHoldTimer) { nativeHoldClearTimeout(nativeHomeHoldTimer); nativeHomeHoldTimer = null; }
  }
}

function handleNativeFilterEvent(code, ev, pressState) {
  if (!lunaFn) return;
  if (code === HOME_KEY_CODE && (homeBarLauncherFn() || homeToBar())) {
    return handleNativeHomeEvent(ev, pressState);
  }
  var t = Object.prototype.hasOwnProperty.call(nativeTargets, code) ? nativeTargets[code] : null;
  if (!t) return;
  if (t.holdId) {
  if (ev === 0 && screenOffSeq[t.key]) screenOffSeq[t.key]++;
    if (ev === 0) {
      if (nativeHoldTimers[code]) nativeHoldClearTimeout(nativeHoldTimers[code]);
      if (nativeHaHoldActive[code]) {
        delete nativeHaHoldActive[code];
        onHomeAssistantButton(t.key, 'hold_stop');
      }
      nativeKeyDown[code] = true;
      nativePressState[code] = pressState || null;
      nativeHoldFired[code] = false;
      var holdState = pressState || null;
      nativeHoldTimers[code] = nativeHoldSetTimeout(function () {
        delete nativeHoldTimers[code];
        function fire() {
          if (!nativeKeyDown[code]) return;
          if (holdState && nativePressState[code] !== holdState) return;
          if (holdState && (holdState.cancelled || holdState.releasing || holdState.released)) return;
          nativeHoldFired[code] = true;
          if (t.holdId === HOME_ASSISTANT) {
            nativeHaHoldActive[code] = true;
            onHomeAssistantButton(t.key, 'hold_start');
          } else {
            executeNativeAction(t.key, t.holdId, code);
          }
        }
        if (holdState) deferNativeHold(fire);
        else fire();
      }, nativeHoldMs);
      if (nativeHoldTimers[code] && nativeHoldTimers[code].unref) nativeHoldTimers[code].unref();
    } else if (ev === 1) {
      if (!nativeKeyDown[code]) return;
      delete nativeKeyDown[code];
      delete nativePressState[code];
      if (nativeHoldTimers[code]) {
        nativeHoldClearTimeout(nativeHoldTimers[code]);
        delete nativeHoldTimers[code];
      }
      if (nativeHoldFired[code]) {
        delete nativeHoldFired[code];
        if (nativeHaHoldActive[code]) {
          delete nativeHaHoldActive[code];
          onHomeAssistantButton(t.key, 'hold_stop');
        }
        return;
      }
      if (t.id !== undefined) {
        if (t.id) executeNativeAction(t.key, t.id, code);
      } else if (code <= SEND_KEY_MAX) {
        nativeKeyFilter.passThrough(code, function (done) {
          (urgentLuna || lunaFn)('com.webos.service.networkinput/test/sendKeyCode', { keyCode: code }, function (r) {
            done(!!(r && r.returnValue));
          });
        });
      }
    }
    return;
  }
  var id = t.id;
  if (!id) return;
  if (id === SCREEN_OFF) {
    if (ev === 0) {
      var sEntry = { pending: true, armed: false, released: false };
      nativePressState[code] = pressState || null;
      nativeScreenOffArm[code] = sEntry;
      lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
        if (nativeScreenOffArm[code] !== sEntry) return;
        sEntry.armed = !!(pw && pw.state === 'Active' && !pw.processing);
        sEntry.pending = false;
        if (sEntry.released) {
          delete nativeScreenOffArm[code];
          if (sEntry.armed) triggerNativeScreenOff(t.key);
        }
      });
    } else if (ev === 1) {
      var curS = nativeScreenOffArm[code];
      if (!curS) return;
      delete nativePressState[code];
      if (curS.pending) curS.released = true;
      else {
        delete nativeScreenOffArm[code];
        if (curS.armed) triggerNativeScreenOff(t.key);
      }
    }
    return;
  }
  if (id === POWER_OFF) {
    if (ev === 0) {
      var pEntry = { pending: true, armed: false, released: false };
      nativePressState[code] = pressState || null;
      nativePowerOffArm[code] = pEntry;
      lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
        if (nativePowerOffArm[code] !== pEntry) return;
        var st = pw && pw.state;
        pEntry.armed = (st === 'Active' || st === 'Screen Off' || st === 'Screen Saver');
        pEntry.pending = false;
        if (pEntry.released) {
          delete nativePowerOffArm[code];
          if (pEntry.armed) triggerNativePowerOff();
        }
      });
    } else if (ev === 1) {
      var curP = nativePowerOffArm[code];
      if (!curP) return;
      delete nativePressState[code];
      if (curP.pending) curP.released = true;
      else {
        delete nativePowerOffArm[code];
        if (curP.armed) triggerNativePowerOff();
      }
    }
    return;
  }
  if (id === HOME_ASSISTANT) {
    if (ev === 0) {
      if (nativeHoldTimers[code]) nativeHoldClearTimeout(nativeHoldTimers[code]);
      if (nativeHaHoldActive[code]) {
        delete nativeHaHoldActive[code];
        onHomeAssistantButton(t.key, 'hold_stop');
      }
      nativeKeyDown[code] = true;
      nativePressState[code] = pressState || null;
      nativeHoldFired[code] = false;
      var haHoldState = pressState || null;
      nativeHoldTimers[code] = nativeHoldSetTimeout(function () {
        delete nativeHoldTimers[code];
        function fireHa() {
          if (!nativeKeyDown[code]) return;
          if (haHoldState && nativePressState[code] !== haHoldState) return;
          if (haHoldState && (haHoldState.cancelled || haHoldState.releasing || haHoldState.released)) return;
          nativeHoldFired[code] = true;
          nativeHaHoldActive[code] = true;
          onHomeAssistantButton(t.key, 'hold_start');
        }
        if (haHoldState) deferNativeHold(fireHa);
        else fireHa();
      }, nativeHoldMs);
      if (nativeHoldTimers[code] && nativeHoldTimers[code].unref) nativeHoldTimers[code].unref();
    } else if (ev === 1) {
      if (!nativeKeyDown[code]) return;
      delete nativeKeyDown[code];
      delete nativePressState[code];
      if (nativeHoldTimers[code]) {
        nativeHoldClearTimeout(nativeHoldTimers[code]);
        delete nativeHoldTimers[code];
      }
      if (nativeHaHoldActive[code]) {
        delete nativeHaHoldActive[code];
        delete nativeHoldFired[code];
        onHomeAssistantButton(t.key, 'hold_stop');
      } else {
        delete nativeHoldFired[code];
        onHomeAssistantButton(t.key, 'press');
      }
    }
    return;
  }
  if (Object.prototype.hasOwnProperty.call(BRIGHTNESS_DELTAS, id)) {
    if (ev === 0) {
      nativeKeyDown[code] = true;
      nativeRepeatCount[code] = 0;
      stepNativeBrightness(t.key, BRIGHTNESS_DELTAS[id]);
    } else if (ev === 2) {
      if (!nativeKeyDown[code]) return;
      nativeRepeatCount[code] = (nativeRepeatCount[code] || 0) + 1;
      if ((nativeRepeatCount[code] - 1) % 4 === 0) stepNativeBrightness(t.key, BRIGHTNESS_DELTAS[id]);
    } else if (ev === 1) {
      delete nativeKeyDown[code];
      delete nativeRepeatCount[code];
    }
    return;
  }
  if (id.indexOf(MEDIA_PREFIX) === 0) {
    var mName = id.slice(MEDIA_PREFIX.length);
    if (ev === 0) {
      nativeKeyDown[code] = true;
      nativeRepeatCount[code] = 0;
      executeNativeAction(t.key, id, code);
    } else if (ev === 2 && MEDIA_REPEATS[mName]) {
      if (!nativeKeyDown[code]) return;
      nativeRepeatCount[code] = (nativeRepeatCount[code] || 0) + 1;
      if ((nativeRepeatCount[code] - 1) % 2 === 0) executeNativeAction(t.key, id, code);
    } else if (ev === 1) {
      delete nativeKeyDown[code];
      delete nativeRepeatCount[code];
    }
    return;
  }
  if (ev === 0) executeNativeAction(t.key, id, code);
}

// The inputs a key can open: each HDMI input the TV names, then Live TV.
function inputChoices() {
  var out = Object.keys(inputNames || {}).filter(function (k) { return /^hdmi[1-4]$/.test(k); }).sort()
    .map(function (k) { return { id: APP_PREFIX + k, title: inputNames[k] || k.toUpperCase(), kind: 'input' }; });
  out.push({ id: LIVE_TV, title: msg('srv.remoteKeys.liveTv', 'Live TV'), kind: 'input' });
  return out;
}

// LG's input switcher as a choice, where the TV has it: cb([choice]) or cb([]).
function switcherChoices(cb) {
  var choice = function () {
    return switcherFound ? [{ id: INPUT_SWITCHER, title: msg('srv.remoteKeys.inputSwitcher', 'Input switcher'), kind: 'switcher' }] : [];
  };
  if (switcherFound !== null) return cb(choice());
  lunaFn('com.webos.applicationManager/getAppInfo', { id: INPUT_SWITCHER }, function (r) {
    // An answer either way is kept; no answer is asked again.
    if (r) switcherFound = !!r.returnValue;
    cb(choice());
  });
}

function colorMediaTitles() {
  return {
    red: msg('srv.remoteKeys.red', 'Red'),
    green: msg('srv.remoteKeys.green', 'Green'),
    yellow: msg('srv.remoteKeys.yellow', 'Yellow'),
    blue: msg('srv.remoteKeys.blue', 'Blue')
  };
}

// The media controls a key can send, where the JavaScript filter runs.
function mediaChoices() {
  var colorTitles = colorMediaTitles();
  var titles = {
    up: msg('ctl.up', 'Up'),
    down: msg('ctl.down', 'Down'),
    left: msg('ctl.left', 'Left'),
    right: msg('ctl.right', 'Right'),
    ok: msg('srv.remoteKeys.ok', 'OK'),
    play: msg('srv.remoteKeys.play', 'Play'),
    pause: msg('srv.remoteKeys.pause', 'Pause'),
    playpause: msg('srv.remoteKeys.playPause', 'Play / Pause'),
    stop: msg('srv.remoteKeys.stop', 'Stop'),
    rewind: msg('srv.remoteKeys.rewind', 'Rewind'),
    fastForward: msg('srv.remoteKeys.fastForward', 'Fast forward'),
    volumeUp: msg('srv.remoteKeys.volumeUp', 'Volume up'),
    volumeDown: msg('srv.remoteKeys.volumeDown', 'Volume down'),
    mute: msg('srv.remoteKeys.mute', 'Mute'),
    red: colorTitles.red,
    green: colorTitles.green,
    yellow: colorTitles.yellow,
    blue: colorTitles.blue
  };
  return MEDIA_ACTIONS.map(function (a) { return { id: MEDIA_PREFIX + a, title: titles[a], kind: 'media' }; });
}

// AirPlay, only where the TV has it. LG's app lists leave it out, but the TV's own names it.
function airPlayChoices(apps) {
  return (apps || []).some(function (a) { return a && a.id === AIRPLAY_APP; }) ?
    [{ id: AIRPLAY_ACTION, title: 'AirPlay', kind: 'action' }] : [];
}

// Power, screen off and brightness where the JavaScript filter runs, and Home Assistant with MQTT on too.
function actionChoices(isNativeFilter) {
  var out = [
    { id: SCREEN_OFF, title: msg('srv.remoteKeys.screenOff', 'Screen off'), kind: 'action' },
    { id: POWER_OFF, title: msg('srv.remoteKeys.powerOff', 'Power off'), kind: 'action' },
    { id: BRIGHTNESS_UP, title: msg('srv.remoteKeys.brightnessUp', 'Brightness up'), kind: 'action' },
    { id: BRIGHTNESS_DOWN, title: msg('srv.remoteKeys.brightnessDown', 'Brightness down'), kind: 'action' }
  ];
  if (soundKey) out.push({ id: SOUND_OUTPUT, title: msg('srv.lgs.soundOutput', 'Sound output'), kind: 'action' });
  if (piccapOn()) out.push({ id: PICCAP_TOGGLE, title: msg('srv.remoteKeys.piccap', 'Ambient light'), kind: 'action' });
  if (homeAssistantOn()) out.push({ id: HOME_ASSISTANT, title: msg('srv.remoteKeys.homeAssistant', 'Home Assistant'), kind: 'ha' });
  if (signalInfoFn()) out.push({ id: SIGNAL_INFO_ACTION, title: msg('srv.remoteKeys.signalInfoAction', 'LG signal info (VRR, HDMI)'), kind: 'action' });
  if (homeGuideOn() && !isNativeFilter) out.push({ id: IPTV_ONLY, title: msg('srv.remoteKeys.iptvOnly', 'Guide only in Glasshouse IPTV'), kind: 'action' });
  if (homeGuideOn()) out.push({ id: HOME_GUIDE, title: msg('srv.remoteKeys.homeGuide', 'Glasshouse IPTV guide'), kind: 'action' });
  if (homeGuideOn()) out.push({ id: PROGRAMME_INFO, title: msg('srv.remoteKeys.programmeInfo', 'Programme info'), kind: 'action' });
  if (haVoiceAvailableFn() && !isNativeFilter) out.push({ id: HA_VOICE, title: msg('srv.remoteKeys.haVoice', 'Home Assistant voice'), kind: 'action' });
  return out;
}

// webOS 2's actions, for the buttons this server answers itself (relayKey).
function relayActionChoices() {
  var out = [
    { id: SCREEN_OFF, title: msg('srv.remoteKeys.screenOff', 'Screen off'), kind: 'action' },
    { id: BRIGHTNESS_UP, title: msg('srv.remoteKeys.brightnessUp', 'Brightness up'), kind: 'action' },
    { id: BRIGHTNESS_DOWN, title: msg('srv.remoteKeys.brightnessDown', 'Brightness down'), kind: 'action' }
  ];
  if (homeGuideOn() && homeGuideAppFn()) out.push({ id: HOME_GUIDE, title: msg('srv.remoteKeys.homeGuide', 'Glasshouse IPTV guide'), kind: 'action' });
  return out;
}

// Raw evdev reporting must not duplicate or precede the mapped action.
function homeAssistantMapped(button) {
  if (nativeFilters === true && !nativeFilterAvailable()) return false;
  var def = keyByName(button);
  if (!def) return false;
  var map = readMap(), holds = readHolds(), swaps = swappedButtons(map, holds);
  if (swaps.indexOf(button) !== -1) return holds[button] === HOME_ASSISTANT;
  if (map[button] !== undefined || holds[button]) {
    return map[button] === HOME_ASSISTANT || holds[button] === HOME_ASSISTANT;
  }
  // A held Input can arrive as Home Hub, unless that key has its own mapping.
  return KEYS.some(function (key) {
    if (key.heldSymbol !== def.symbol) return false;
    return (swaps.indexOf(key.key) !== -1 ? map[key.key] : holds[key.key]) === HOME_ASSISTANT;
  });
}

function homeAssistantSupported() {
  if (!homeAssistantOn()) return false;
  if (nativeFilterAvailable()) return true;
  if (nativeFilters === true) return false;
  var keys = keysOnTv();
  return !!(keys && keys.length);
}

// Keep only recent completed or out-of-order holds; remote events must not
// leave an unbounded history on the TV. Active holds are kept separately.
function rememberHomeAssistantHold(id, button, stoppedFirst) {
  if (!Object.prototype.hasOwnProperty.call(homeAssistantHoldHistory, id)) homeAssistantHoldOrder.push(id);
  homeAssistantHoldHistory[id] = { button: button, stoppedFirst: stoppedFirst };
  if (homeAssistantHoldOrder.length > 128) delete homeAssistantHoldHistory[homeAssistantHoldOrder.shift()];
}

function stopHomeAssistantHold(button) {
  var id = homeAssistantHolds[button];
  if (!id) return;
  delete homeAssistantHolds[button];
  rememberHomeAssistantHold(id, button, false);
  onHomeAssistantButton(button, 'hold_stop');
}

// Sequence numbers stop a delayed older hold from interrupting a newer one.
function acceptHomeAssistantSequence(button, holdId) {
  var parts = /^([0-9]+:[0-9]+):([1-9][0-9]*)$/.exec(holdId);
  if (!parts) return false;
  var sequence = Number(parts[2]), session = button + ':' + parts[1];
  if (!isFinite(sequence) || sequence > 9007199254740991) return false;
  if (homeAssistantSequences[session] > sequence) return false;
  if (!Object.prototype.hasOwnProperty.call(homeAssistantSequences, session)) homeAssistantSequenceOrder.push(session);
  homeAssistantSequences[session] = sequence;
  if (homeAssistantSequenceOrder.length > 128) delete homeAssistantSequences[homeAssistantSequenceOrder.shift()];
  return true;
}

function homeAssistantFromFilter(button, action, holdId) {
  if (!homeAssistantOn() || !keyByName(button)) return false;
  if (action === 'press') {
    // With only the hold set, a short press is passed on for the buttons reported without a mapping too.
    if (readMap()[button] !== HOME_ASSISTANT &&
        (readHolds()[button] !== HOME_ASSISTANT || remoteButtons.buttonNames().indexOf(button) === -1)) return false;
    onHomeAssistantButton(button, action);
    return true;
  }
  if ((action !== 'hold_start' && action !== 'hold_stop') ||
      typeof holdId !== 'string' || holdId.length > 128) return false;
  var active = homeAssistantHolds[button];
  if (action === 'hold_stop' && active === holdId) {
    stopHomeAssistantHold(button);
    return true;
  }
  if (!acceptHomeAssistantSequence(button, holdId)) return false;
  var previous = homeAssistantHoldHistory[holdId];
  if (previous && (previous.button !== button || !previous.stoppedFirst)) return false;
  if (readHolds()[button] !== HOME_ASSISTANT) return false;
  if (action === 'hold_stop') {
    if (previous) return false;
    rememberHomeAssistantHold(holdId, button, true);
    return true;
  }
  if (active === holdId) return false;
  // A new physical hold recovers from a lost stop for the previous one.
  stopHomeAssistantHold(button);
  homeAssistantHolds[button] = holdId;
  onHomeAssistantButton(button, 'hold_start');
  if (previous) stopHomeAssistantHold(button);
  return true;
}

// Home as a choice, where the JavaScript filter opens it as the Home key would,
// named by what it opens: Glasshouse Home where it runs under LG's Home's id,
// otherwise LG's own Home (webOS 3 to 6 list Glasshouse Home as its own app).
function homeChoices(native) {
  if (native) return [];
  var gh = !!homeIsGlasshouseFn();
  return [{ id: HOME_APP, title: gh ? msg('srv.remoteKeys.glasshouseHome', 'Glasshouse Home') : msg('srv.remoteKeys.lgHome', 'LG\'s Home'),
    kind: 'app', icon: gh ? 'glasshouse' : 'lgHome' }];
}

/*
 * The input bar as a choice, where this TV is offered it. Its app has no
 * tile, so it is not among appChoices; choosing it installs the app, and the
 * last key leaving it removes it. On webOS 4 to 10 the JavaScript filter
 * hands it further presses; on webOS 11 the native key filter forwards them
 * through this server. On webOS 2 the
 * server hands them over itself, and the app switcher, which shows LG's
 * pictures of recent apps, is left out: none are kept there.
 */
function barChoices(native, isNativeFilter) {
  var out = [], relayed = relayOn();
  if (relayed) native = false;
  if (!native && !!barAppFn && (relayed || isNativeFilter || barAllowedFn())) {
    out.push({ id: INPUT_BAR, title: msg('srv.remoteKeys.inputBar', 'Input bar'), kind: 'app' });
    if (!relayed) out.push({ id: appSwitcher.action, title: msg('srv.remoteKeys.appSwitcher', 'App switcher'), kind: 'app' });
  }
  // Opened as the Home key opens it when it is the launcher, with a press number.
  if (!native && !!homeBarAppFn && (relayed || isNativeFilter || homeBarAllowedFn())) out.push({ id: HOME_BAR, title: msg('srv.remoteKeys.homeBar', 'Glasshouse Bar'), kind: 'app' });
  if (!native && !!settingsBarAppFn && (isNativeFilter || settingsBarAllowedFn() || opensSettingsBar())) out.push({ id: SETTINGS_BAR, title: msg('srv.remoteKeys.settingsBar', 'Glasshouse Settings'), kind: 'app' });
  if (!!haBarAppFn && (isNativeFilter || haBarAllowedFn() || opensHaBar())) out.push({ id: HA_BAR, title: msg('srv.remoteKeys.haBar', 'Home Assistant bar'), kind: 'app' });
  return out;
}

// The bar's app, removed once no key opens the bar. Its answer is not waited
// for: the key is already set, and an app left behind does nothing.
function dropBarIfUnused(hadBar) {
  if (!hadBar || opensInputBar() || !barAppFn) return;
  barAppFn('remove', function (r) {
    if (!r || !r.ok) console.log('remotekeys: could not remove the input bar app: ' + ((r && r.error) || 'no answer'));
  });
}

// Whether the Home key opens Glasshouse Bar beside Glasshouse Home: through
// the JS key filter on webOS 4 to 10, or the native Weston key filter on webOS 11.
function homeToBar() {
  if (!homeBarAppFn || !homeOpensBarFn()) return false;
  if (nativeFilters === true || (!keysOnTv() && webosMajor >= 11)) return nativeFilterAvailable();
  return homeBarAllowedFn();
}

// Glasshouse Home's guide or a channel came up or went, for a Home press then.
function homeTvChanged() {
  if (lunaFn && nativeFilters !== true && homeToBar()) writeKeys(activeMap(), function () {}, readHome(), readStarting());
}

// Glasshouse Home's choice for the Home key changed, or Glasshouse Home was
// switched on or off with it made: the Bar's app put on the TV first, so the
// key never opens one that is not there, and removed once nothing opens it.
function homeOpensBarChanged() {
  if (!lunaFn) return;
  function run() {
    if (!homeToBar()) return applyAny(function () { dropHomeBarIfUnused(true); });
    homeBarAppFn('install', function (r) {
      if (!r || !r.ok) return console.log('remotekeys: Glasshouse Bar could not be put on the TV for the Home key: ' + ((r && r.error) || 'no answer'));
      applyAny(function (ok) {
        if (!ok) console.log('remotekeys: the TV did not take Glasshouse Bar for the Home key');
        if (homeBarKeySetFn) homeBarKeySetFn();
      });
    });
  }
  if (keysOnTv() || nativeFilters !== null) return run();
  hasNativeFilters(run);
}

// Glasshouse Bar's app, removed once no key opens it, unless it is the launcher.
function dropHomeBarIfUnused(hadBar) {
  if (!hadBar || opensHomeBar() || !homeBarAppFn || homeBarLauncherFn()) return;
  homeBarAppFn('remove', function (r) {
    if (!r || !r.ok) console.log('remotekeys: could not remove Glasshouse Bar\'s app: ' + ((r && r.error) || 'no answer'));
  });
}

function captureChoices() {
  if (!screenshotsOn()) return [];
  var titles = {
    DISPLAY: msg('tools.screenshots.display', 'Full screen'),
    VIDEO: msg('tools.screenshots.video', 'Video only'),
    GRAPHIC: msg('tools.screenshots.graphic', 'Graphics only')
  };
  var choices = [];
  ['1920x1080', '3840x2160', '960x540'].forEach(function (resolution) {
    Object.keys(titles).forEach(function (method) {
      choices.push({ id: 'capture:' + method + ':' + resolution, kind: 'capture',
        title: msg('srv.remoteKeys.screenshotResolution', 'Screenshot · {method} · {resolution}',
          { method: titles[method], resolution: resolution.replace('x', '×') }) });
    });
  });
  return choices;
}

// Home Assistant bar's app, removed once no key or Glasshouse Bar shortcut opens it.
function dropHaBarIfUnused(hadBar) {
  if (!hadBar || opensHaBar() || !haBarAppFn || haBarKeptFn()) return;
  haBarAppFn('remove', function (r) {
    if (!r || !r.ok) console.log('remotekeys: could not remove Home Assistant bar\'s app: ' + ((r && r.error) || 'no answer'));
  });
}

// Glasshouse Settings' app, removed once no key opens it.
function dropSettingsBarIfUnused(hadBar) {
  if (!hadBar || opensSettingsBar() || !settingsBarAppFn) return;
  settingsBarAppFn('remove', function (r) {
    if (!r || !r.ok) console.log('remotekeys: could not remove Glasshouse Settings\' app: ' + ((r && r.error) || 'no answer'));
  });
}

// The apps a key can open: those on the Home screen, by title.
function appChoices(apps) {
  var seen = {};
  return (apps || []).filter(function (a) {
    if (!a || !a.id || seen[a.id] || a.visible === false) return false;
    if (a.id === LIVE_TV || a.id === HA_BAR || a.id === SETTINGS_BAR || /^com\.webos\.app\.(hdmi|container)/.test(a.id)) return false;
    // An add-on is offered as one (addonChoices), which a revoked one is not.
    if (a.id.indexOf(ADDON_APP_PREFIX) === 0) return false;
    seen[a.id] = true;
    return true;
  }).map(function (a) {
    // The dashboard's app is titled Glasshouse, which reads as all of it beside Glasshouse Home.
    var title = a.id === 'com.tvweb.dashboard' ? msg('srv.remoteKeys.dashboard', 'Glasshouse dashboard') : (a.title || a.id);
    return { id: a.id, title: title, kind: 'app' };
  })
    .sort(function (x, y) { return x.title.toLowerCase() < y.title.toLowerCase() ? -1 : 1; });
}

function isSupported(cb) {
  if (!lunaFn) return cb(false);
  offeredKeys(function (keys) { cb(!!(keys && keys.length)); });
}

/*
 * The keys this TV has and what each does. cb({ ok, supported, keys, choices,
 * inChain }). A key's action is 'lg', 'nothing' or 'open' with the id and its
 * title; inChain says whether the compositor has the filter right now.
 */
function getRemoteKeys(cb, snapshot, forBackup) {
  if (!lunaFn) return cb({ ok: true, supported: false });
  offeredKeys(function (keys, kind) {
    if (!keys) return cb({ ok: true, supported: false });
    if (kind === 'nativeFilter') {
      return lunaFn('com.webos.service.config/getConfigs', { configNames: [nativeKeyFilter.CHAIN_KEY] }, function (r) {
        var list = r && r.configs && r.configs[nativeKeyFilter.CHAIN_KEY];
        describeKeys(keys, nativeKeyFilter.inChain(list), cb, snapshot, false, forBackup, true);
      });
    }
    if (kind === 'relay') return describeKeys(keys, false, cb, snapshot, true);
    readChain(function (list) {
      if (!list) return cb({ ok: true, supported: false });
      describeKeys(keys, list.some(ours), cb, snapshot, false, forBackup);
    });
  }, forBackup);
}

/*
 * How the volume shows on the TV, for the Audio tab. cb({ ok, ... }): the looks
 * need this TV's kind of key filter, and dimming while muted needs none.
 */
function getVolumeSettings(cb) {
  if (!lunaFn) return cb({ ok: true, muteDim: muteDimOn() });
  offeredKeys(function (keys, kind) {
    var native = kind !== 'filter';
    cb({
      ok: true,
      // The receiver's volume as the volume bar: offered where the same bar can draw it.
      speakerVolumeBar: readStoredSpeakerBar(),
      speakerBarOffered: !!keys && (native ? speakerOverlayOffered() : speakerBarOffered()),
      // Drawn in an overlay of its own (webOS 11) rather than in the TV's volume bar.
      speakerBarOverlay: native && speakerOverlayOffered(),
      overlayStyle: speakerOverlayStyle(),
      overlayStyleOffered: native && overlayOffered(),
      // The audio subscription needs no remappable keys or native filter plugin.
      tvVolumeBar: readStoredVolume().tvBar,
      tvVolumeBarOffered: native && overlayOffered(),
      // The TV's own volume in a look of Glasshouse's, where LG's volume view can be stood in for.
      volumeStyle: volumeStyle(),
      volumeHdrDim: readStoredVolume().hdrDim,
      volumeStyleOffered: !!keys && !native && volumeStyleOffered(),
      // Set through /api/control.
      muteDim: muteDimOn()
    });
  }, true);
}

// cb({ auto, detected }); empty where nothing says which remotes are in use, or the lookup fails.
function withDetectedRemotes(cb) {
  var none = { auto: [], detected: [] };
  if (!detectRemotesFn) return cb(none);
  var answered = false;
  try {
    detectRemotesFn(function (found) {
      if (answered) return;
      answered = true;
      cb(found && Array.isArray(found.auto) ? { auto: found.auto, detected: found.detected || [] } : none);
    });
  } catch (e) {
    if (!answered) { answered = true; cb(none); }
  }
}

function describeKeys(keys, inChain, cb, snapshot, isRelay, forBackup, isNativeFilter) {
  var relayed = !!isRelay;
  var nf = !!isNativeFilter;
  switcherChoices(function (switchers) {
    listApps(lunaFn, snapshot, function (apps) {
      var pad = !relayed && !forBackup && numberPadOffered();
      var on = pad && numberPadOn();
      var map = on ? activeMap() : readMap();
      if (nf && !forBackup) omitUnreplayableInfo(map);
      var holds = relayed ? {} : fittingHolds(on ? activeHolds() : readHolds(), map, nf);
      if (nf && !forBackup) omitUnreplayableInfo(holds);
      var titles = {};
      (apps || []).forEach(function (a) { if (a && a.id) titles[a.id] = a.title || a.id; });
      appChoices(apps).forEach(function (c) { titles[c.id] = c.title; });
      var inputs = inputChoices();
      var media = relayed ? relayActionChoices() : actionChoices(nf).concat(airPlayChoices(apps), mediaChoices(), captureChoices());
      var cc = country();
      titles[HOME_ASSISTANT] = msg('srv.remoteKeys.homeAssistant', 'Home Assistant');
      titles[IPTV_ONLY] = msg('srv.remoteKeys.iptvOnly', 'Guide only in Glasshouse IPTV');
      titles[HOME_GUIDE] = msg('srv.remoteKeys.homeGuide', 'Glasshouse IPTV guide');
      titles[PROGRAMME_INFO] = msg('srv.remoteKeys.programmeInfo', 'Programme info');
      titles[HA_VOICE] = msg('srv.remoteKeys.haVoice', 'Home Assistant voice');
      titles[INPUT_BAR] = msg('srv.remoteKeys.inputBar', 'Input bar');
      titles[SETTINGS_BAR] = msg('srv.remoteKeys.settingsBar', 'Glasshouse Settings');
      titles[PICCAP_TOGGLE] = msg('srv.remoteKeys.piccap', 'Ambient light');
      titles[AIRPLAY_ACTION] = 'AirPlay';
      var addons = addonChoices();
      switchers.concat(inputs, actionChoices(false), mediaChoices(), captureChoices(), homeChoices(false), barChoices(false, nf), addons).forEach(function (c) { titles[c.id] = c.title; });
      var swaps = relayed ? [] : pairedSwaps();
      var out = keys.filter(function (k) { return !coveredBySwap(k, swaps, map, holds); }).map(function (k) {
        // A key set to an add-on since removed or revoked is left to LG (inEffect), and shows so.
        var set = Object.prototype.hasOwnProperty.call(map, k.key) && !(isAddon(map[k.key]) && !titles[map[k.key]]);
        var id = set ? map[k.key] : null;
        var key = {
          key: k.key,
          title: k.key === 'recent' ? msg('srv.remoteKeys.recent', 'Recent') :
            k.key === 'previouschannel' ? msg('home.tv.previous', 'Previous channel') : k.title,
          action: !set ? 'lg' : (id ? 'open' : 'nothing'),
          id: id || '',
          opens: id ? (titles[id] || id) : '',
          elsewhere: !!(cc && k.regions && k.regions.indexOf(cc) === -1)
        };
        // What holding it does, where it can be given a hold: '' for none of its own.
        if (!relayed && canHold(k, set ? map[k.key] : undefined, nf)) {
          var held = holds[k.key] || '';
          if (isAddon(held) && !titles[held]) held = '';
          key.hold = { id: held, opens: held ? (titles[held] || held) : '' };
        }
        if (nf && !canReplayNativeKey(k)) key.noProgrammeInfo = true;
        // Set, a number key no longer types its digit or opens its Quick Access.
        if (k.number) key.numberKey = true;
        if (k.replacesVoice) key.replacesVoice = true;
        if (!relayed && homeAssistantOn()) key.homeAssistant = true;
        if (screenshotsOn() && (relayed || !(nf ? nativeCodeFor(k) > 0 : canCaptureKey(k.key)))) key.noCapture = true;
        return key;
      });
      withDetectedRemotes(function (found) {
        var choice = readRemoteSelection();
        // A keyboard's F-keys are on no remote, and never folded away as off one.
        var keyNames = out.filter(function (k) { var def = keyByName(k.key); return !(def && def.qtKey); })
          .map(function (k) { return k.key; });
        var autoOff = remotes.keysOffRemotes(found.auto, keyNames);
        // The remotes in use; all buttons is no remote, which folds nothing.
        var selected = choice.mode === 'all' ? [] : found.auto;
        // Keys on none of the remotes in use, only where every one is known: left off the page
        // entirely while folding (mode 'auto'), or shown apart under Buttons on other remotes
        // while it is off (mode 'all'), so a button a different remote might have stays reachable.
        out.forEach(function (k) { if (autoOff.indexOf(k.key) !== -1) k.offRemote = true; });
        // A key under the name the remote prints on it (the MR25GA's AI button is the microphone key), unless
        // another key already has that name.
        var taken = out.map(function (k) { return k.title; });
        out.forEach(function (k) {
          var label = remotes.labelFor(selected, k.key);
          if (label && label !== k.title && taken.indexOf(label) === -1) k.title = label;
        });
        /** @type {any} */
        var all = {
          ok: true, supported: true, keys: out, brightnessStep: brightnessStep(), brightnessBarStyle: brightnessBarStyle(),
          // Where a key filter runs and the bar's app can be put on the TV, which the level bar needs.
          brightnessBar: !relayed && (barAvailable() || (nf && !!barAppFn)),
          choices: switchers.concat(media, inputs, homeChoices(relayed), barChoices(relayed, nf), addons, appChoices(apps)).map(function (c) {
            // One a hold cannot be set to.
            if (!relayed && usesHold(c.id)) c.pressOnly = true;
            return c;
          }),
          numberPad: pad ? { on: on, assigned: on ? {} : numberPadAssignments(map, holds) } : null,
          native: relayed,
          // Only the Magic Remote's buttons can be changed (webOS 2).
          magicOnly: relayed,
          inChain: inChain,
          remotes: {
            mode: choice.mode,
            canFold: autoOff.length > 0,
            folding: choice.mode !== 'all' && autoOff.length > 0,
            // Why nothing is folded where it is not (for the page to say): 'none' no remote is known to be in use,
            // 'unknown' one is not in the catalogue, 'unfinished' one's list of buttons is not finished.
            why: autoOff.length > 0 || choice.mode === 'all' ? '' : !selected.length ? 'none'
              : selected.some(function (r) { return !r; }) ? 'unknown'
              : selected.some(function (r) { return r.complete !== true; }) ? 'unfinished' : '',
            selected: selected.filter(Boolean).map(function (r) {
              return { id: r.id, title: r.title, image: remotes.imageFile(r), numberKeys: typeof r.numberKeys === 'boolean' ? r.numberKeys : null };
            }),
            unknown: selected.filter(function (r) { return !r; }).length,
            // What is in use, for the page to show beside the switch.
            detected: found.detected.map(function (d) {
              return { name: d.name, id: d.id, title: d.title, image: d.image, current: !!d.current };
            })
          }
        };
        // The outputs to tick, once a key is set to change the sound output.
        if (!soundKey || idsInUse().indexOf(SOUND_OUTPUT) === -1) return cb(all);
        soundKey.choices(function (list) { all.soundOutputs = list; cb(all); });
      });
    });
  });
}

/*
 * Sets a key: action 'lg' puts it back as LG has it, 'nothing' makes it do
 * nothing, 'open' opens id, an input, an app on the Home screen, an add-on or
 * one of its actions, or LG's input switcher, sends a media control, takes a screenshot or turns the TV or screen off where the
 * JavaScript filter runs. It takes
 * effect at once, through the filter's configd subscription or, on webOS 11,
 * LG's own values. hold: what holding the key does instead, where 'lg' takes the
 * hold away. cb({ ok, error }).
 */
function setRemoteKey(key, action, id, cb, hold, source) {
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  var def = keyByName(String(key || ''));
  offeredKeys(function (onTv, kind) {
    if (!def || !onTv || onTv.indexOf(def) === -1) {
      return cb({ ok: false, error: msg('srv.remoteKeys.badKey', 'This TV does not have that key') });
    }
    // A restore writes the same underlying choices that the backup read.
    // The active map still covers them until navigation is switched off.
    if (source !== 'backup' && NUMBER_PAD[def.key] && numberPadOn()) {
      return cb({ ok: false, error: msg('apps.remoteKeys.numberPadLocked', 'Turn off navigation to change these keys.') });
    }
    setOfferedKey(def, action, String(id || '').trim(), kind, cb, hold === true);
  }, source === 'backup');
}

function setOfferedKey(def, action, id, kind, cb, hold) {
  var map = readMap(), holds = readHolds();
  var isNativeFilter = kind === 'nativeFilter';
  var isFull = kind === 'filter' || isNativeFilter;
  // What is being set: the presses, or the holds.
  var target = hold ? holds : map;
  // A press can take the key's hold away with it (fittingHolds), so both count as they were.
  var had = [map[def.key], holds[def.key]];
  var hadBar = had.some(needsBarApp), hadHomeBar = had.indexOf(HOME_BAR) !== -1, hadHaBar = had.indexOf(HA_BAR) !== -1, hadSettingsBar = had.indexOf(SETTINGS_BAR) !== -1;
  if (hold && (!isFull || !canHold(def, Object.prototype.hasOwnProperty.call(map, def.key) ? map[def.key] : undefined, isNativeFilter))) {
    return cb({ ok: false, error: msg('srv.remoteKeys.noHold', 'Holding this button cannot be set') });
  }
  function saved(r) {
    if (r && r.ok) { dropBarIfUnused(hadBar); dropHomeBarIfUnused(hadHomeBar); dropHaBarIfUnused(hadHaBar); dropSettingsBarIfUnused(hadSettingsBar); }
    cb(r);
  }
  if (action === 'lg') {
    delete target[def.key];
    return save(map, saved, undefined, undefined, holds);
  }
  if (hold && (action !== 'open' || usesHold(id))) {
    return cb({ ok: false, error: msg('srv.remoteKeys.notOnHold', 'Holding a button cannot do that') });
  }
  if (action === 'nothing') {
    map[def.key] = '';
    return save(map, saved);
  }
  if (action !== 'open' || !id) return cb({ ok: false, error: 'lg, nothing or open expected' });
  switcherChoices(function (switchers) {
    listApps(lunaFn, null, function (apps) {
      if (!apps) return cb({ ok: false, error: msg('srv.remoteKeys.noApps', 'Could not read the TV\'s apps. Try again in a moment.') });
      var media = isFull
        ? actionChoices(isNativeFilter || def.key === 'stb').concat(airPlayChoices(apps), mediaChoices(), screenshotsOn() && (isNativeFilter ? nativeCodeFor(def) > 0 : canCaptureKey(def.key)) ? captureChoices() : [])
        : relayActionChoices();
      var allowed = switchers.concat(media, inputChoices(), homeChoices(!isFull), barChoices(!isFull, isNativeFilter), addonChoices(), appChoices(apps))
        .some(function (c) { return c.id === id; });
      if (id === PROGRAMME_INFO && isNativeFilter && !canReplayNativeKey(def)) allowed = false;
      if (id === IPTV_ONLY && (kind !== 'filter' || def.key !== 'guide')) allowed = false;
      if (!allowed && isAddon(id)) {
        // An add-on a key can open, asked for with an action its addon.json does not declare.
        var wanted = addonParts(id);
        var lacksAction = wanted.action && usableAddons().some(function (a) { return a.id === wanted.id; });
        return cb({ ok: false, error: lacksAction
          ? msg('srv.remoteKeys.unknownAddonAction', 'That add-on does not have that action')
          : msg('srv.remoteKeys.unknownAddon', 'That add-on is not on this TV') });
      }
      if (!allowed) return cb({ ok: false, error: msg('srv.remoteKeys.unknownApp', 'That app is not on this TV') });
      // The bar's app also shows the level a Brightness key has set, where the filter can open it.
      var wantsBar = id === INPUT_BAR || id === appSwitcher.action || (isBrightnessAction(id) && isFull && (barAvailable() || (isNativeFilter && !!barAppFn)) && levelBarShown());
      function store() {
        target[def.key] = id;
        save(map, function (r) {
          if (r && r.ok && wantsBar && keySetFn) keySetFn();
          if (r && r.ok && id === HOME_BAR && homeBarKeySetFn) homeBarKeySetFn();
          if (r && r.ok && id === HA_BAR && haBarKeySetFn) haBarKeySetFn();
          if (r && r.ok && id === SETTINGS_BAR && settingsBarKeySetFn) settingsBarKeySetFn();
          if (wantsBar) { if (r && r.ok) { dropHomeBarIfUnused(hadHomeBar); dropHaBarIfUnused(hadHaBar); dropSettingsBarIfUnused(hadSettingsBar); } return cb(r); }
          if (id === HOME_BAR) { if (r && r.ok) { dropBarIfUnused(hadBar); dropHaBarIfUnused(hadHaBar); dropSettingsBarIfUnused(hadSettingsBar); } return cb(r); }
          if (id === HA_BAR) { if (r && r.ok) { dropBarIfUnused(hadBar); dropHomeBarIfUnused(hadHomeBar); dropSettingsBarIfUnused(hadSettingsBar); } return cb(r); }
          if (id === SETTINGS_BAR) { if (r && r.ok) { dropBarIfUnused(hadBar); dropHomeBarIfUnused(hadHomeBar); dropHaBarIfUnused(hadHaBar); } return cb(r); }
          saved(r);
        }, undefined, undefined, holds);
      }
      // A bar's app goes on first, so a key is never set to an app that is not there.
      if (wantsBar) {
        return barAppFn('install', function (r) {
          if (!r || !r.ok) return cb({ ok: false, error: msg('srv.remoteKeys.inputBarInstall', 'The input bar could not be put on the TV. Try again in a moment.') });
          store();
        });
      }
      if (id === HOME_BAR && !homeBarLauncherFn()) {
        return homeBarAppFn('install', function (r) {
          if (!r || !r.ok) return cb({ ok: false, error: msg('srv.remoteKeys.homeBarInstall', 'Glasshouse Bar could not be put on the TV. Try again in a moment.') });
          store();
        });
      }
      if (id === HA_BAR && haBarAppFn) {
        return haBarAppFn('install', function (r) {
          if (!r || !r.ok) return cb({ ok: false, error: msg('srv.remoteKeys.haBarInstall', 'The Home Assistant bar could not be put on the TV. Try again in a moment.') });
          store();
        });
      }
      if (id === SETTINGS_BAR && settingsBarAppFn) {
        return settingsBarAppFn('install', function (r) {
          if (!r || !r.ok) return cb({ ok: false, error: msg('srv.remoteKeys.settingsBarInstall', 'Glasshouse Settings could not be put on the TV. Try again in a moment.') });
          store();
        });
      }
      // The guide's own app is put on the TV first where it never was.
      if (id === HOME_GUIDE && (isFull || kind === 'relay') && homeGuideAppFn()) {
        return homeGuidePrepareFn(function (ok) {
          if (!ok) return cb({ ok: false, error: msg('srv.remoteKeys.homeGuideInstall', 'Glasshouse IPTV guide could not be put on the TV. Try again in a moment.') });
          store();
        });
      }
      store();
    });
  });
}

// Every key back as LG has it, in one save; what else is kept with them (the
// brightness step, the volume's look, the Home button) stays. cb({ ok, error }).
function resetKeys(cb) {
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  var opened = idsInUse();
  save({}, function (r) {
    if (r && r.ok) {
      dropBarIfUnused(opened.some(needsBarApp));
      dropHomeBarIfUnused(opened.indexOf(HOME_BAR) !== -1);
      dropHaBarIfUnused(opened.indexOf(HA_BAR) !== -1);
      dropSettingsBarIfUnused(opened.indexOf(SETTINGS_BAR) !== -1);
    }
    cb(r);
  }, undefined, undefined, {}, false);
}

function save(map, cb, home, starting, holds, numberPad) {
  try {
    writeMap(map, home === undefined ? readHome() : home, starting === undefined ? readStarting() : starting,
      undefined, undefined, undefined, undefined, undefined, undefined, holds, numberPad);
  } catch (e) {
    return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
  }
  applyAny(function (ok) {
    haVoiceChangedFn(haVoiceOn());
    if (!ok) return cb({ ok: false, error: msg('srv.remoteKeys.chainFailed', 'The TV did not take the change') });
    cb({ ok: true });
  });
}

/*
 * Switching off stops the listener and puts screenshot keys back as LG has
 * them. cb(result).
 */
function screenshotsChanged(on, cb) {
  cb = cb || function () {};
  if (!on) {
    followScreenshotKeys({});
    var map = readMap();
    var dropped = false;
    Object.keys(map).forEach(function (k) {
      if (isScreenshot(map[k])) { delete map[k]; dropped = true; }
    });
    if (dropped) return save(map, cb);
  }
  applyAny(function (ok) {
    cb(ok ? { ok: true } : { ok: false, error: msg('srv.remoteKeys.chainFailed', 'The TV did not take the change') });
  });
}

// What a key is set to: undefined for LG's own, '' for nothing, or an id.
function keyAction(name) {
  var map = activeMap();
  return Object.prototype.hasOwnProperty.call(map, name) ? map[name] : undefined;
}

/*
 * Whether a key can be set to Home Assistant voice here: only where the TV's
 * key filters are JavaScript (webOS 4 to 10), which hold the key while it is
 * down and draw the card. webOS 11's native filters do neither.
 */
function haVoiceKeyable() {
  return !!keysOnTv();
}

// The keys set to Home Assistant voice, by name.
function haVoiceKeys() {
  var map = activeMap();
  return Object.keys(map).filter(function (k) { return map[k] === HA_VOICE; });
}

// Whether a key is set to Home Assistant voice where it can work.
function haVoiceOn() {
  var map = activeMap();
  return haVoiceAvailableFn() && Object.keys(map).some(function (k) { return map[k] === HA_VOICE; });
}

// apply() where this TV's filters are JavaScript, else applyNativeFilter() on webOS 11.
function applyAny(cb) {
  if (relayOn()) return applyRelay(cb);
  if (keysOnTv()) return apply(cb);
  hasNativeFilters(function (yes) {
    if (yes) return nativeFilterAvailable() ? applyNativeFilter(cb) : applyWithoutNativeFilter(cb);
    apply(cb);
  });
}

/*
 * The points one press of a Brightness key moves, a whole number from 1 to
 * BRIGHTNESS_MAX_STEP. Kept with the keys and sent to the filter with them.
 * cb({ ok, error }).
 */
/*
 * Glasshouse Home says whether a Home Assistant tile that steps, such as a
 * light's brightness, is in focus. While it is, and Home is in front, Channel
 * up and down set to Brightness reach Home, which steps the tile, as its hint
 * says; anywhere else they set the brightness. Kept in memory only, and only
 * the configd value is written. cb({ ok }).
 *
 * On webOS 4 to 10 the filter hands the keys to Home. On webOS 11 the native
 * key filter sends them to this server, which steps the tile Home named
 * instead of panel brightness, and Home reads the result from
 * homeAdjustLast().
 */
var homeAdjust = false;
var homeAdjustId = '';
var homeAdjustStepFn = null;
var homeAdjustLastStep = { seq: 0, tile: null };
function setHomeAdjust(on, cb, id) {
  cb = cb || function () {};
  on = on === true;
  var map = activeMap();
  // Only a Brightness key on a channel key has anything to hand over.
  if (on && !(isBrightnessAction(map.channelup) || isBrightnessAction(map.channeldown))) on = false;
  homeAdjustId = on && typeof id === 'string' ? id : '';
  if (on === homeAdjust) return cb({ ok: true, changed: false });
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  homeAdjust = on;
  function finish(native) {
    if (native) return cb({ ok: true, changed: true });
    writeKeys(map, function (ok) { cb({ ok: ok, changed: true }); }, readHome(), readStarting());
  }
  if (keysOnTv()) return finish(false);
  hasNativeFilters(finish);
}

// A channel key's press or repeat on webOS 11 while Home has a tile that steps in focus. True when taken.
function homeAdjustPress(button, delta) {
  if (!homeAdjust || !homeAdjustId || !homeAdjustStepFn || !CHANNEL_BUTTON_NAMES[button]) return false;
  homeAdjustStepFn(homeAdjustId, delta > 0 ? 1 : -1, function (tile) {
    if (tile) homeAdjustLastStep = { seq: homeAdjustLastStep.seq + 1, tile: tile };
  });
  return true;
}
var CHANNEL_BUTTON_NAMES = { channelup: true, channeldown: true };

// The tile last stepped that way, for Home to show: { seq, tile }.
function homeAdjustLast() { return homeAdjustLastStep; }

function setBrightnessStep(value, cb) {
  var step = Number(value);
  if (!(step >= 1 && step <= BRIGHTNESS_MAX_STEP && Math.floor(step) === step)) {
    return cb({ ok: false, error: msg('srv.remoteKeys.badStep', 'The step must be a whole number from 1 to {max}', { max: BRIGHTNESS_MAX_STEP }) });
  }
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  try {
    // The default is kept as nothing set, so a TV with no key set holds no file.
    writeMap(readMap(), readHome(), readStarting(), step === BRIGHTNESS_DEFAULT_STEP ? 0 : step);
  } catch (e) {
    return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
  }
  applyAny(function (ok) { cb(ok ? { ok: true } : { ok: false, error: msg('srv.remoteKeys.chainFailed', 'The TV did not take the change') }); });
}

// Whether a key is set to a Brightness action.
function brightnessKeySet() {
  var map = readMap();
  return Object.keys(map).some(function (k) { return isBrightnessAction(map[k]); });
}

/*
 * The level bar's look, from the Remote tab. cb({ ok, error }). 'none' takes
 * the bar's app off the TV where no other key needs it; a style that shows a
 * bar again puts it back first, so a Brightness key is never left to open an
 * app that is not there.
 */
function setBrightnessBarStyle(value, cb) {
  if (!levelBar.isStyle(value)) {
    return cb({ ok: false, error: msg('srv.remoteKeys.badBarStyle', 'The level bar style must be lg, horizontal, vertical or none') });
  }
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  var wasShown = levelBarShown();
  var willShow = value !== 'none';
  var canInstallBar = barAvailable() || (nativeFilterAvailable() && !!barAppFn);
  function save() {
    try {
      writeMap(readMap(), readHome(), readStarting(), undefined, value === 'lg' ? '' : value);
    } catch (e) {
      return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
    }
    applyAny(function (ok) {
      if (ok && wasShown && !willShow) dropBarIfUnused(true);
      if (ok && !wasShown && willShow && keySetFn && canInstallBar && brightnessKeySet()) keySetFn();
      cb(ok ? { ok: true } : { ok: false, error: msg('srv.remoteKeys.chainFailed', 'The TV did not take the change') });
    });
  }
  if (!wasShown && willShow && barAppFn && canInstallBar && brightnessKeySet()) {
    return barAppFn('install', function (r) {
      if (!r || !r.ok) return cb({ ok: false, error: msg('srv.remoteKeys.inputBarInstall', 'The input bar could not be put on the TV. Try again in a moment.') });
      save();
    });
  }
  save();
}

/*
 * The app the Home key opens, for Glasshouse Home, or '' to give Home back to
 * LG's filters. cb({ ok, error }).
 */
/*
 * Which remotes the tab is for: mode 'auto' or 'all'. Only the tab's own
 * choice changes: nothing is written to the TV. cb({ ok, error }).
 */
function setRemoteSelection(mode, cb) {
  var selection;
  if (mode === 'all') {
    selection = { mode: 'all' };
  } else if (mode === 'auto') {
    selection = { mode: 'auto' };
  } else {
    return cb({ ok: false, error: msg('srv.remoteKeys.badRemotes', 'Choose whether to show every button') });
  }
  try {
    writeMap(readMap(), readHome(), readStarting(), undefined, undefined, selection);
  } catch (e) {
    return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
  }
  cb({ ok: true });
}

function setHome(id, cb) {
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  id = String(id || '');
  function run(native) {
    if (native) {
      if (id) return cb({ ok: false, error: msg('srv.remoteKeys.chainFailed', 'The TV did not take the change') });
      if (!readHome()) return cb({ ok: true, unchanged: true });
      try { writeMap(readMap(), '', readStarting()); } catch (e) {
        return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
      }
      return cb({ ok: true });
    }
    save(readMap(), cb, id);
  }
  if (keysOnTv()) return run(false);
  hasNativeFilters(run);
}

/*
 * At the server's start: puts back what a configd reset or a missing file has
 * lost, and moves an older version of the filter to this one. Where all is in
 * place nothing is written to the chain, as a write would reload the
 * compositor's filters for nothing. cb(ok).
 */
function ensure(cb) {
  cb = cb || function () {};
  if (!lunaFn) return cb(false);
  moveLegacyHome();
  if (relayOn()) return applyRelay(cb);
  if (keysOnTv()) return apply(cb);
  hasNativeFilters(function (yes) {
    if (!yes) return cb(false);
    if (nativeFilterAvailable()) return applyNativeFilter(cb);
    applyWithoutNativeFilter(cb);
  });
}

// Keys an earlier build set to its separate Home app, set to LG's Home instead.
function moveLegacyHome() {
  var map = readMap(), moved = [];
  Object.keys(map).forEach(function (k) {
    if (map[k] === LEGACY_HOME_APP) { map[k] = HOME_APP; moved.push(k); }
  });
  if (!moved.length) return;
  try {
    writeMap(map, readHome(), readStarting());
    console.log('remotekeys: ' + moved.join(', ') + ' set to Home, from the Glasshouse Home app earlier builds installed');
  } catch (e) {
    console.error('remotekeys: could not move ' + moved.join(', ') + ' to Home: ' + e.message);
  }
}

/*
 * LG writes its list back as the TV goes into standby and as it comes back
 * on, and not every write reaches a subscriber: around one switch off and on
 * of a C5 (11.2.0) it wrote nine times, five of them unannounced, the last a
 * minute after the TV came on. So each change of power state is followed by
 * checks at once and from a few seconds to ten minutes after it, beside the
 * subscription.
 */
var POWER_RECHECKS_MS = [0, 3000, 15000, 60000, 180000, 600000];
var powerRechecksMs = POWER_RECHECKS_MS;
var powerTimers = [];
var lastPowerState = null;
// Set when a write after a wake has gone through, for its one log line.
var refreshed = false;

/*
 * state: the TV's power state now. Coming back on from standby, each check
 * writes the streaming buttons again even where they read as they should
 * (nudgedList).
 */
function powerChanged(state) {
  var woke = state === 'Active' && !!lastPowerState && lastPowerState !== 'Active' && lastPowerState !== 'Screen Saver';
  if (state) lastPowerState = state;
  powerTimers.forEach(function (t) { clearTimeout(t); });
  var logged = false;
  powerTimers = powerRechecksMs.map(function (ms) {
    return setTimeout(function () {
      refreshed = false;
      recheckNative(function (ok, wrote) {
        if (refreshed && !logged) {
          logged = true;
          console.log('remotekeys: streaming buttons written again after the wake' + (ok ? '' : ', and the TV did not take it'));
        } else if (wrote && !refreshed) {
          console.log('remotekeys: LG put its keys back at a power change; set again' + (ok ? '' : ', and the TV did not take it'));
        }
      }, woke);
    }, ms);
  });
}

/*
 * Every half hour: LG's server can send the streaming buttons' list again,
 * which puts back LG's apps. Reads only, unless a key set here has been changed
 * back. cb(ok).
 */
var RECHECK_MS = 30 * 60 * 1000;
function recheckNative(cb, refresh) {
  cb = cb || function () {};
  if (!lunaFn) return cb(false);
  if (relayOn()) return cb(true);
  if (keysOnTv()) return applyFilterTable(cb);
  hasNativeFilters(function (yes) {
    if (!yes) return cb(false);
    if (nativeFilterAvailable()) return applyNativeFilter(cb, undefined, refresh);
    applyWithoutNativeFilter(cb, refresh);
  });
}

/*
 * The toast for Home while Glasshouse Home is not yet in place after a cold
 * start, or '' while it is off. An unchanged map still reconciles configd:
 * the previous write may have failed after the map was saved. cb({ ok, error }).
 */
function setStarting(text, cb) {
  if (!lunaFn) return cb({ ok: false, error: 'no luna wrapper' });
  text = String(text || '');
  if (!text && !fs.existsSync(mapFile()) && !fs.existsSync(filterFile())) return cb({ ok: true, unchanged: true });
  function run(native) {
    // The starting notice belongs to the JavaScript filter only; CLI helpers
    // (home-takeover.js --release during tvwebctl stop, home.js --restore) must
    // not start a transient native key filter socket on webOS 11.
    if (native) return cb({ ok: true, unchanged: true });
    if (text === readStarting()) return applyAny(function (ok) { cb({ ok: ok }); });
    save(readMap(), cb, undefined, text);
  }
  if (keysOnTv()) return run(false);
  hasNativeFilters(run);
}

// Everything as LG has it: the map deleted, the keys emptied in configd (it
// cannot delete the value), and the filter out of the chain and deleted. On
// webOS 11, LG's values put back instead, and the map deleted once they are.
function restore(done) {
  // LG's volume bar back first, where the overlay had it hidden (lib/volumeoverlay.js).
  volumeOverlay.restoreLgBar(lunaFn, stateDir, function () {
    if (lunaFn && !relayOn() && !keysOnTv() && nativeFilters === null) {
      return hasNativeFilters(function (yes) { restoreKeys(done, yes); });
    }
    restoreKeys(done, nativeFilters === true);
  });
}

function restoreKeys(done, native) {
  // The input bar's app goes with the keys that opened it, where it is on the
  // TV. Best effort: an app left behind has no tile and nothing opens it.
  var barThere = opensInputBar() || fs.existsSync(INPUT_BAR_DIR);
  // Glasshouse Bar's app stays while it is the launcher: lib/homebar removes it then.
  var homeBarGoes = (opensHomeBar() || fs.existsSync(HOME_BAR_DIR)) && !homeBarLauncherFn();
  var haBarGoes = opensHaBar() && !haBarKeptFn();
  var settingsBarGoes = opensSettingsBar();
  function cb(ok) {
    // The saved shortcuts still need their bars if LG refused the restore.
    if (!ok) return done(false);
    followScreenshotKeys({});
    if (!lunaFn || (!barThere && !homeBarGoes && !haBarGoes && !settingsBarGoes)) return done(ok);
    var left = (barThere ? 1 : 0) + (homeBarGoes ? 1 : 0) + (haBarGoes ? 1 : 0) + (settingsBarGoes ? 1 : 0);
    var one = function () { if (--left === 0) done(ok); };
    if (barThere) lunaFn('com.webos.appInstallService/dev/remove', { id: INPUT_BAR }, one);
    if (homeBarGoes) lunaFn('com.webos.appInstallService/dev/remove', { id: HOME_BAR }, one);
    if (haBarGoes) lunaFn('com.webos.appInstallService/dev/remove', { id: HA_BAR }, one);
    if (settingsBarGoes) lunaFn('com.webos.appInstallService/dev/remove', { id: SETTINGS_BAR }, one);
  }
  if (relayOn()) {
    try { fs.unlinkSync(mapFile()); } catch (e) { if (e.code !== 'ENOENT') return cb(false); }
    appSwitcher.configure([]);
    return applyRelay(cb, {});
  }
  if (native || nativeFilterAvailable() || nativeKeyFilter.hasRuntimeFiles() || nativeFilterInChain) {
    clearNativeTimers();
    clearScreenOffReapply();
    return nativeKeyFilter.restore(function (kfOk) {
      if (kfOk) nativeFilterInChain = false;
      function finishNativeRestore(ok) {
        if (!(kfOk && ok)) return cb(false);
        try { fs.unlinkSync(mapFile()); } catch (e) { if (e.code !== 'ENOENT') return cb(false); }
        appSwitcher.configure([]);
        if (fs.existsSync(filterFile())) return restoreFilter(function (fOk) { cb(fOk); });
        cb(true);
      }
      function finishGuide(tOk) {
        cleanupLegacyGuidePatch(true, function () { finishNativeRestore(tOk); });
      }
      if (!lunaFn || !fs.existsSync(lgFile())) return finishGuide(true);
      cleanupLegacyLg(function () {
        applyFilterTable(finishGuide, {});
      });
    });
  }
  if (fs.existsSync(lgFile())) {
    if (!lunaFn) return cb(false);
    return applyFilterTable(function (ok) {
      if (!ok) return cb(false);
      try { fs.unlinkSync(mapFile()); } catch (e) { if (e.code !== 'ENOENT') return cb(false); }
      appSwitcher.configure([]);
      if (!fs.existsSync(filterFile())) return cb(true);
      restoreFilter(cb);
    }, {});
  }
  // A TV that never used the filter has nothing to restore, even without configd.
  if (!fs.existsSync(mapFile()) && !fs.existsSync(filterFile())) return cb(true);
  if (!lunaFn) return cb(false);
  restoreFilter(cb);
}

function restoreFilter(cb) {
  appSwitcher.configure([]);
  try { fs.unlinkSync(mapFile()); } catch (e) { if (e.code !== 'ENOENT') return cb(false); }
  followScreenshotKeys({});
  writeKeys({}, function (okKeys) {
    readChain(function (list) {
      if (!list) return cb(false);
      var rest = withoutOurs(list);
      var finish = function (ok) {
        if (ok) { try { fs.unlinkSync(filterFile()); } catch (e) {} }
        cb(ok && okKeys);
      };
      if (rest.length === list.length) return finish(true);
      writeChain(rest, function (ok) {
        if (ok) console.log('remotekeys: filter taken out of the chain');
        finish(ok);
      });
    });
  });
}

/*
 * Every key set to the input bar back to LG's, and its app removed: the
 * experimental switch turned off (lib/inputbar.js). cb(ok).
 */
function dropInputBar(cb) {
  var map = readMap(), holds = readHolds(), found = false;
  [map, holds].forEach(function (set) {
    Object.keys(set).forEach(function (k) {
      if (set[k] === INPUT_BAR || set[k] === appSwitcher.action) { delete set[k]; found = true; }
    });
  });
  if (!found) {
    if (barAppFn) return barAppFn('remove', function () { cb(true); });
    return cb(true);
  }
  save(map, function (r) {
    dropBarIfUnused(true);
    cb(!!(r && r.ok));
  }, undefined, undefined, holds);
}

// Whether a key is set to open the input bar, which lib/inputbar.js keeps loaded.
// Whether a key needs the bar's app: it opens the bar, or shows a Brightness key's level.
function opensInputBar() {
  return idsInUse().some(needsBarApp);
}

// Whether a key is set to open Glasshouse Bar, which lib/homebar.js keeps loaded.
function opensHomeBar() {
  return idsInUse().indexOf(HOME_BAR) !== -1 || homeToBar();
}

// Whether a key is set to open the Home Assistant bar, which lib/habar.js keeps loaded.
function opensHaBar() {
  return idsInUse().indexOf(HA_BAR) !== -1;
}

// Whether a key is set to open Glasshouse Settings, which lib/settingsbar.js keeps loaded.
function opensSettingsBar() {
  return idsInUse().indexOf(SETTINGS_BAR) !== -1;
}

function stopNativeFilter() {
  clearNativeTimers();
  clearScreenOffReapply();
  nativeKeyFilter.stop();
}

module.exports = {
  init: init,
  nativeFilterPossible: nativeFilterPossible,
  nativeKeyFilterAllowedChanged: nativeKeyFilterAllowedChanged,
  screenshotsChanged: screenshotsChanged,
  opensInputBar: opensInputBar,
  stopNativeFilter: stopNativeFilter,
  nativeInputBar: function () { return nativeFilterAvailable(); },
  nativeSettingsBar: function () { return nativeFilterAvailable(); },
  // Glasshouse Bar through the Home key of webOS 11, via the native key filter.
  nativeHomeBar: function () { return nativeFilterAvailable(); },
  nativeHomeBarOn: function () { return nativeFilterAvailable() && nativeKeyFilter.holdsCode(HOME_KEY_CODE); },
  opensHomeBar: opensHomeBar,
  homeOpensBarChanged: homeOpensBarChanged,
  homeTvChanged: homeTvChanged,
  opensHaBar: opensHaBar,
  opensSettingsBar: opensSettingsBar,
  hasCustomKeys: function () { return idsInUse().length > 0; },
  dropInputBar: dropInputBar,
  availabilityChanged: availabilityChanged,
  pressSwapped: pressSwapped,
  getRemoteKeys: getRemoteKeys,
  keyTitles: keyTitles,
  relayOn: relayOn,
  relayKey: relayKey,
  startRelayKeys: startRelayKeys,
  stbAction: stbAction,
  runStbAction: runStbAction,
  handleScreenshotKey: handleScreenshotKey,
  isSupported: isSupported,
  setRemoteKey: setRemoteKey,
  setNumberPad: setNumberPad,
  resetKeys: resetKeys,
  getVolumeSettings: getVolumeSettings,
  setHome: setHome,
  setBrightnessStep: setBrightnessStep,
  setHomeAdjust: setHomeAdjust,
  piccapFromFilter: piccapFromFilter,
  soundOutputFromPress: soundOutputFromPress,
  openAirPlayFromPress: openAirPlayFromPress,
  homeAssistantFromFilter: homeAssistantFromFilter,
  homeAssistantMapped: homeAssistantMapped,
  homeAssistantSupported: homeAssistantSupported,
  handBackFromFilter: handBackFromFilter,
  wasHandedBack: wasHandedBack,
  homeAdjustLast: homeAdjustLast,
  setBrightnessBarStyle: setBrightnessBarStyle,
  setSpeakerVolumeBar: setSpeakerVolumeBar,
  soundSystemChanged: soundSystemChanged,
  setVolumeStyle: setVolumeStyle,
  speakerOverlayStyle: speakerOverlayStyle,
  setOverlayStyle: setOverlayStyle,
  haVoiceOn: haVoiceOn,
  haVoiceKeys: haVoiceKeys,
  haVoiceKeyable: haVoiceKeyable,
  keyAction: keyAction,
  HA_VOICE: HA_VOICE,
  setVolumeHdrDim: setVolumeHdrDim,
  getFrameCounter: getFrameCounter,
  setFrameCounter: setFrameCounter,
  volumeDisplayOn: volumeDisplayOn,
  surfaceToneChanged: surfaceToneChanged,
  noticesChanged: noticesChanged,
  inputBarPressChanged: inputBarPressChanged,
  speakerBarOn: speakerBarOn,
  speakerOverlayOn: speakerOverlayOn,
  tvVolumeBarOn: tvVolumeBarOn,
  setTvVolumeBar: setTvVolumeBar,
  speakerBarWanted: speakerBarWanted,
  hasNativeFilters: hasNativeFilters,
  // Whether configd has answered which kind of key filters this TV has.
  nativeFiltersKnown: function () { return nativeFilters !== null; },
  getBrightness: levelBar.getBrightness,
  setSpeakerVolume: setSpeakerVolume,
  brightnessFromFilter: brightnessFromFilter,
  brightnessHoldFromFilter: brightnessHoldFromFilter,
  setRemoteSelection: setRemoteSelection,
  setStarting: setStarting,
  homeApp: readHome,
  ensure: ensure,
  recheckNative: recheckNative,
  powerChanged: powerChanged,
  foregroundChanged: foregroundChanged,
  RECHECK_MS: RECHECK_MS,
  restore: restore,
  filterSource: filterSource,
  KEYS: KEYS,
  readKeyTable: readKeyTable,
  qtName: qtName,
  // For docs/development/remote-keys.md and its test.
  nativeCodeFor: nativeCodeFor,
  CONFIG_KEY: CONFIG_KEY,
  MAP_KEY: MAP_KEY,
  HANDLER: HANDLER
};

// tvwebctl restore-keys: no server running, so luna is found here.
if (require.main === module && process.argv[2] === '--restore') {
  var lunaLib = require('./luna');
  var servicesLib = require('./services');
  servicesLib.init({ stateDir: path.join(__dirname, '..') });
  init({ luna: lunaLib.call || lunaLib, services: servicesLib, stateDir: path.join(__dirname, '..') });
  restore(function (ok) {
    console.log(ok ? 'remotekeys: keys as LG has them' : 'remotekeys: could not reach configd; the map file is deleted');
    process.exit(ok ? 0 : 1);
  });
}
