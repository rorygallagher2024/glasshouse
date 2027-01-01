// Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
var fs = require('fs');
var path = require('path');
var toInt = require('./util').toInt;
var allocBuffer = require('./util').allocBuffer;
var monotonicMs = require('./util').monotonicMs;
var listenDualStack = require('./util').listenDualStack;
var execFile = require('./children').execFile;
var say = require('./say');
var keyguard = require('./keyguard');
var fastscreen = require('./fastscreen');
var fullscreen = require('./fullscreen');
var switchOff = require('./switchoff');
var msg = say.msg;
var timers = require('./timers');
var saverPowerOff = require('./saverpoweroff');
var muteDim = require('./mutedim');
var nosignal = require('./nosignal');
var clock = require('./clock');
var names = require('./names');
var browsers = require('./browsers');
var typing = require('./typing');
var barPress = require('./barpress');
var chime = require('./chime');
/** @type {typeof import('./speakerbar') | null} */
var speakerBar = null;
/** @type {typeof import('./networkvolume') | null} */
var networkVolume = null;
var paceVolumeStep;

/*
 * Measured on a B8 against the built-in player, watching playStateNow move:
 * KEY_PAUSE pauses, KEY_PLAY resumes, and KEY_PLAYPAUSE, KEY_PAUSECD and
 * KEY_PLAYCD do nothing at all. Pause was previously sent as KEY_PAUSECD,
 * which is why it never worked.
 *
 * Over CEC to an external box, KEY_PLAY behaves as a toggle instead.
 *
 * On a C1 (webOS 6.4) KEY_PLAYPAUSE never reaches a web app either, while
 * KEY_PAUSE and KEY_PLAY arrive as keyCode 19 and 415.
 */
var RCU_KEY_CODES = {
  play: 207,
  pause: 119,
  stop: 128,
  fastForward: 208,
  fastforward: 208,
  rewind: 168,
  // The remote's CH+ and CH-: Live TV changes channel, and so does IPTV in Home.
  channelUp: 402,
  channelDown: 403
};

/*
 * Remote navigation. Sent through the network input service rather than written
 * to /dev/input: it is a service call, and the TV accepts it whatever is in the
 * foreground.
 *
 * Arrows and enter are the standard evdev codes. Back is LG's own - 412, the
 * IR_KEY_BACK in /usr/share/X11/xkb/keycodes/lg less the 8 that xkb adds - and
 * measured on a C2 it is the one that acts; evdev's 158 is taken as a dismissal
 * rather than a step back. The service refuses anything above about 512, which
 * rules out the rest of LG's table. Home is launched as com.webos.app.home on
 * webOS 6+ and falls back to injectKey(125) for the webOS 3-5 ribbon.
 */
var RCU_KEYS = {
  up: 103,
  down: 108,
  left: 105,
  right: 106,
  ok: 28,
  back: 412,
  // IR_KEY_MENU (147) less the 8 xkb adds: LG's quick settings, as the
  // remote's Settings button opens them (a C2, webOS 9.2).
  settings: 139,
  // The rest of the remote, each the xkb code less 8, as they arrive on a C2
  // (webOS 9.2) and a B8 (4.4). Sent here they pass the key filter, so a key
  // given another job under Remote keys does that job.
  channelup: 402,
  channeldown: 403,
  red: 398,
  green: 399,
  yellow: 400,
  blue: 401,
  guide: 362,
  info: 358,
  1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 0: 11
};

// List, 795 in LG's table less the 8 xkb adds.
var LIST_KEY = 787;

// Whether the paired remote sends its Guide button's press and hold the other way round (lib/remotekeys).
var guideSwappedFn = function () { return false; };
var expectEnergySavingFn = function () {};

// What one Keyboard Text entry may insert into the focused field.
var KEYBOARD_TEXT_MAX = 100;
// The dashboard's keyboard box: enough for a web address.
var SEND_TEXT_MAX = 500;

// The remote's volume keys: evdev codes, IR_KEY_VOL_UP and IR_KEY_VOL_DOWN in
// /usr/share/X11/xkb/keycodes/lg less the 8 that xkb adds.
var KEY_VOLUMEUP = 115;
var KEY_VOLUMEDOWN = 114;

// KEY_BACK. Used to dismiss a screen saver, which consumes the first key it
// gets, so nothing behind it sees this.
var KEY_BACK = 158;

// How long after a power request its state is read back.
var POWER_SETTLE_MS = 1500;

var SLEEP_TIMER_VALUES = ['off', '10', '30', '60', '90', '120'];
var ENERGY_SAVING_VALUES = names.ENERGY_SAVING_STEPS;
// The screen was turned off from the energy saving steps.
var offFromStep = false;
var LOGO_DIMMING_VALUES = Object.keys(names.LOGO_DIMMING);

var luna = null;
/*
 * LG's own switch for updating store apps by themselves, option.appUpdateMode,
 * 'auto' or 'manual' ('manual' as LG ships it). LG's menus hide it; its apps
 * screen reads it (com.webos.app.homeconnect, a C2 on webOS 9.2.2). null where
 * not read yet or where the TV has no such setting. With Glasshouse Home in
 * LG's Home's place, LG's Home cannot ask about a pending update when an app
 * is opened (#1927), so updating by themselves keeps them from waiting.
 */
var appUpdateMode = null;
// luna's callUrgent: remote key presses go ahead of telemetry's queued reads.
var lunaUrgent = null;
var clearLunaCache = function () {};
var config = {};
/** @type {typeof import('./telemetry')} */
var telemetry = null;
/** @type {typeof import('./oled')} */
var oled = null;
/** @type {typeof import('./privacy')} */
var privacy = null;
/** @type {ReturnType<typeof import('./piccap').init>} */
var piccap = null;
/** @type {ReturnType<typeof import('./huesync').init>} */
var huesync = null;
/** @type {typeof import('./services')} */
var servicesModule = null;
/** @type {typeof import('./screensavers')} */
var screensavers = null;
/** @type {typeof import('./inputbar')} */
var inputBar = null;
/** @type {typeof import('./apps')} */
var appsModule = null;
/** @type {typeof import('./lgsettings')} */
var lgSettings = null;
/** @type {typeof import('./btaudio') | null} */
var btAudio = null;
/** @type {typeof import('./saved-pictures')} */
var savedPictures = null;
/** @type {typeof import('./updater')} */
var updater = null;
/** @type {typeof import('./updateask')} */
var updateAsk = null;
/** @type {any} */
var autoUpdate = null;
/** @type {typeof import('./inputbanner')} */
var inputBanner = null;
var inputApps = null;
/** @type {typeof import('./devtools')} */
var devtoolsModule = null;
/** @type {typeof import('./ntp')} */
var ntpModule = null;
/** @type {typeof import('./history')} */
var historyModule = null;
/** @type {typeof import('./backup')} */
var backupModule = null;
/** @type {typeof import('./resettime')} */
var resettimeModule = null;
/** @type {typeof import('./home')} */
var homeModule = null;
var btStandbyModule = null;
var usbPowerModule = null;
/** @type {typeof import('./inputtype')} */
var inputTypeModule = null;
/** @type {typeof import('./homebar')} */
var homeBarModule = null;
/** @type {typeof import('./remotekeys') | null} */
var remoteKeysModule = null;
var republishDiscoveryFn = null;
var deviceNameChangedFn = null;
var tvAppFn = null;
var restartSelfFn = null;
var updateSummaryFn = null;
var fromHbcFn = null;
var inputMap = null;
var browserAppId = null;
var toastSourceId = null;
// Icons for notify: <name>.png here, beside config.json, so updates keep them.
var toastIconDir = path.join(__dirname, '..', 'toast-icons');
var tileHidingOffMsg = null;
var writeSettingsFn = null;
var pointerChangedFn = function () {};
var outputPreferenceChangedFn = function () {};
// Whether LG's on-screen keyboard is up, from the live window list.
var keyboardVisibleFn = function () { return false; };
// Whether lib/homerelay holds the remotes (webOS 2 and 3), "LGE RCU" with them.
var relayHoldsFn = function () { return false; };

var rcuDevicePath = null;
// LG's toast types (SystemUI/Notification/Toast.qml): standard is the plain
// toast at the bottom and has no icon slot; advanced is the same toast with a
// 66 icon; light is the small one at the top right with a 36 icon.
var TOAST_TYPES = ['standard', 'advanced', 'light'];

/*
 * A toast's luna payload. A string is the message of a standard toast. An
 * object { type, text } is a notification, whose text may open with an icon:
 * ":washer:" names a PNG in toastIconDir, ":@/usr/palm/.../icon.png:" is any
 * image on the TV. The compositor only loads icons from local files, and LG's
 * own toasts pass absolute paths too.
 */
function toastParams(value) {
  var note = value && typeof value === 'object' ? value : { text: value };
  var text = String(note.text || '');
  var params = { sourceId: toastSourceId };
  var iconMatch = typeof value === 'object' ? /^:(@\/[^:]+|[a-z0-9_-]+):\s*/i.exec(text) : null;
  if (iconMatch) {
    text = text.substring(iconMatch[0].length);
    var iconPath = iconMatch[1].charAt(0) === '@' ? iconMatch[1].substring(1)
      : path.join(toastIconDir, iconMatch[1] + '.png');
    if (fs.existsSync(iconPath)) params.iconUrl = iconPath;
    else console.error('toast: no icon at ' + iconPath);
  }
  if (note.type && note.type !== 'standard') params.type = note.type;
  params.message = (text || 'hello').slice(0, 120);
  return params;
}

/*
 * Where an injected key goes. While lib/homerelay runs it holds "LGE RCU"
 * (EVIOCGRAB), so a key written there reaches only the relay, and LG's Home
 * never opened for a held Home or the LG Home tile (a B6, webOS 3.4.3,
 * #2252). "Smart Remote RCU Input" is not held, and a Home (125) written
 * there opened LG's ribbon without remotebuttons hearing a press.
 */
function getRcuDevicePath() {
  if (relayHoldsFn()) {
    try {
      var held = /Name="Smart Remote RCU Input"[\s\S]*?Handlers=[^\n]*?(event\d+)/.exec(fs.readFileSync('/proc/bus/input/devices', 'utf8'));
      if (held && held[1]) return '/dev/input/' + held[1];
    } catch (e) {}
  }
  if (rcuDevicePath) return rcuDevicePath;
  try {
    var devices = fs.readFileSync('/proc/bus/input/devices', 'utf8');
    var m = /Name="LGE RCU"[\s\S]*?Handlers=[^\n]*?(event\d+)/.exec(devices);
    if (!m) m = /Name="Smart Remote RCU Input"[\s\S]*?Handlers=[^\n]*?(event\d+)/.exec(devices);
    if (m && m[1]) {
      rcuDevicePath = '/dev/input/' + m[1];
      return rcuDevicePath;
    }
  } catch (e) {}
  rcuDevicePath = '/dev/input/event1';
  return rcuDevicePath;
}

/*
 * The keys pressed from here lately, by code: the remote's own device shows
 * them as its presses, and a screenshot is only for the remote in someone's
 * hand (tvweb.js onPhysicalKey), not for whatever app asked for the key.
 */
var INJECTED_MS = 3000;
var injectedAt = {};
function justInjected(code) {
  return injectedAt[code] !== undefined && monotonicMs() - injectedAt[code] < INJECTED_MS;
}

function injectKey(code, pressed, delayMs) {
  // Null while only the remote may press keys (lib/keyguard.js).
  var gone = keyguard.start();
  if (!gone) { if (pressed) pressed(false); return; }
  var cb = function (ok) {
    gone();
    if (pressed) pressed(ok);
  };
  var fd = null;
  var dev = getRcuDevicePath();
  try {
    fd = fs.openSync(dev, 'w');
  } catch (e) {
    if (dev !== '/dev/input/event1') {
      try { fd = fs.openSync('/dev/input/event1', 'w'); } catch (e2) {}
    }
    if (!fd) {
      if (cb) cb(false);
      return;
    }
  }
  var delay = (typeof delayMs === 'number') ? Math.max(10, Math.min(2000, delayMs)) : 50;
  injectedAt[code] = monotonicMs();
  function makeEv(type, c, val) {
    var b = allocBuffer(16);
    b.writeUInt16LE(type, 8);
    b.writeUInt16LE(c, 10);
    b.writeInt32LE(val, 12);
    return b;
  }
  try {
    fs.writeSync(fd, makeEv(1, code, 1), 0, 16, null);
    fs.writeSync(fd, makeEv(0, 0, 0), 0, 16, null);
    setTimeout(function () {
      try {
        fs.writeSync(fd, makeEv(1, code, 0), 0, 16, null);
        fs.writeSync(fd, makeEv(0, 0, 0), 0, 16, null);
        fs.closeSync(fd);
        if (cb) cb(true);
      } catch (e2) {
        if (cb) cb(false);
      }
    }, delay);
  } catch (e) {
    try { fs.closeSync(fd); } catch (e3) {}
    if (cb) cb(false);
  }
}

/*
 * No key toggles the built-in player, so this asks what it is doing and sends
 * the other one. An external input reports "playing" whatever the box on the
 * end is doing, and KEY_PLAY is a toggle over CEC, so that path just sends it;
 * so does nothing playing. An app with no media pipe (one playing through Web
 * Audio) can't be read, so it gets pause and play in turn.
 */
function sendPlayPause(cb) {
  telemetry.readMediaState(function (media, noPipe) {
    if (noPipe) return sendUnreadPlayPause(cb);
    lastUnreadKey = null;
    var playing = !!(media && media.state === 'playing' && media.playerType !== 'external input');
    sendMediaKey(playing ? 'pause' : 'play', cb);
  }, true);
}

/*
 * The key Play / Pause last sent with no pipe to read, and to which app. Pause
 * comes first, as Play / Pause is mostly pressed on something playing, and
 * again for another app. com.webos.media gives nothing for an external input
 * either, so one in front keeps KEY_PLAY.
 */
var lastUnreadKey = null;
var lastUnreadApp = null;
function sendUnreadPlayPause(cb) {
  luna('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
    var app = fg && fg.appId;
    if (names.isInputAppId(app)) return sendMediaKey('play', cb);
    lastUnreadKey = lastUnreadKey === 'pause' && lastUnreadApp === app ? 'play' : 'pause';
    lastUnreadApp = app;
    sendMediaKey(lastUnreadKey, cb);
  });
}

function sendMediaKey(cmd, cb) {
  if (cmd === 'playPause' || cmd === 'playpause') return sendPlayPause(cb);
  var code = RCU_KEY_CODES[cmd];
  if (!code) {
    if (cb) cb(false);
    return;
  }
  injectKey(code, cb);
}

// What tvweb.js passes to init(). Called as given: a module left unwired fails
// at the call, where it shows, rather than answering as though it had worked.
function isFromHbc() { return fromHbcFn(); }
function getUpdateSummary() { return updateSummaryFn(); }

function readAppUpdateMode(cb) {
  cb = typeof cb === 'function' ? cb : function () {};
  if (!luna) return cb(appUpdateMode);
  luna('com.webos.settingsservice/getSystemSettings', { category: 'option', keys: ['appUpdateMode'] }, function (r) {
    var v = r && r.settings && r.settings.appUpdateMode;
    appUpdateMode = v === 'auto' || v === 'manual' ? v : null;
    cb(appUpdateMode);
  });
}

// Whether store apps update by themselves, as last read (read again for the next ask); null where unknown.
function appAutoUpdate() {
  readAppUpdateMode();
  return appUpdateMode === null ? null : appUpdateMode === 'auto';
}

/*
 * Writes ntp settings and restarts the client with them. The answer waits for
 * its first sync, so the Server tab shows straight away whether the server
 * answered.
 */
function saveNtp(patch, cb) {
  writeSettingsFn({ ntp: patch }, function (err) {
    if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
    if (config) {
      config.ntp = config.ntp || {};
      for (var k in patch) config.ntp[k] = patch[k];
    }
    if (!ntpModule.start(function () { cb(getUpdateSummary()); })) cb(getUpdateSummary());
  });
}
function doRestartSelf() { return restartSelfFn(); }
/** Whether nothing on this TV is listening on the port; cb(free). */
function portIsFree(port, cb) {
  var probe = require('net').createServer();
  var host = (config && config.host) || '::';
  listenDualStack(probe, port, host, function (err) {
    if (err) return cb(false);
    probe.close(function () { cb(true); });
  });
}

function doTvApp(action, cb) { return tvAppFn(action, cb); }

function imeResult(r) {
  return { ok: !!(r && r.returnValue), error: r && r.errorText, method: 'ime' };
}

// Deletes delCount characters, then types typed, through LG's input method.
function typeThroughIme(typed, delCount, cb) {
  var insertRest = function () {
    if (!typed) return cb({ ok: true, method: 'ime' });
    lunaUrgent('com.webos.service.ime/insertText', { text: typed }, function (r) { cb(imeResult(r)); });
  };
  if (delCount <= 0) return insertRest();
  lunaUrgent('com.webos.service.ime/deleteCharacters', { count: delCount }, function (r) {
    if (!r || !r.returnValue) return cb(imeResult(r));
    insertRest();
  });
}

/*
 * The audio service's answer to a volume or mute change, as ok. A refusal
 * for where the sound goes now is passed to telemetry, which stops offering
 * the volume there.
 */
function imeAnswer(cb) {
  return function (r) { cb({ ok: !!(r && r.returnValue), error: r && r.errorText }); };
}

/*
 * Presses the keys in order, each once the one before has been taken: the
 * order a field sees is the order of the calls. Stops at the first refusal and
 * says how many went through.
 */
var KEY_PRESS_GAP_MS = 60;

function pressKeyCodes(keyCodes, cb) {
  var pressed = 0;
  var pressNext = function () {
    if (pressed >= keyCodes.length) return cb({ ok: true, sent: pressed });
    lunaUrgent('com.webos.service.networkinput/test/sendKeyCode',
               { keyCode: keyCodes[pressed] }, function (r) {
      if (!r || !r.returnValue) {
        return cb({ ok: false, error: (r && r.errorText) || msg('srv.typing.keyRefused', 'the TV did not take the key press'), sent: pressed });
      }
      pressed++;
      // Back to back, Nuvio Legacy lost a letter now and then (webOS 4.10).
      setTimeout(pressNext, KEY_PRESS_GAP_MS);
    });
  };
  pressNext();
}

// How long the choice of where the keyboard box types holds: it costs a few
// service calls, and a field does not move between two letters.
var TYPING_ROUTE_TTL_MS = 2000;
var typingRoute = null;
var typingRouteAt = 0;

function foregroundAppId(cb) {
  lunaUrgent('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
    cb(fg && fg.returnValue !== false && fg.appId ? String(fg.appId) : '');
  });
}

/*
 * Where the keyboard box types now: { method: 'ime' | 'page' | 'keys', ... }.
 *  - ime: LG's input method, when it has a field in focus (the remote keyboard
 *    answers focus true, or on webOS 6+ LG's keyboard window is up), and when
 *    the foreground app cannot be told.
 *  - page: the foreground web app's page, through the web app debugger.
 *  - keys: key presses on the network input, for native apps.
 *  - none: a web app whose page cannot be reached, as without Developer Mode,
 *    where the web app debugger does not run, or an app on Cobalt, YouTube's
 *    engine, a native app on a C2 (webOS 9.2.2). Neither took any of the key
 *    presses, so they are not sent and the box says so.
 * registerRemoteKeyboard is asked as a one-answer call: its subscription ends
 * with the call, so nothing is left registered.
 */
function chooseTypingRoute(cb) {
  if (typingRoute && monotonicMs() - typingRouteAt < TYPING_ROUTE_TTL_MS) return cb(typingRoute);
  var choose = function (route) {
    typingRoute = route;
    typingRouteAt = monotonicMs();
    cb(route);
  };
  if (keyboardVisibleFn()) return choose({ method: 'ime' });
  lunaUrgent('com.webos.service.ime/registerRemoteKeyboard', { subscribe: true }, function (r) {
    if (r && r.currentWidget && r.currentWidget.focus === true) return choose({ method: 'ime' });
    foregroundAppId(function (appId) {
      if (!appId) return choose({ method: 'ime' });
      typing.listPages(function (pages) {
        var page = typing.pickPage(pages, appId);
        if (page) return choose({ method: 'page', pageUrl: page.webSocketDebuggerUrl });
        lunaUrgent('com.webos.applicationManager/getAppInfo', { id: appId }, function (info) {
          var isWebApp = !!(info && info.appInfo && info.appInfo.type === 'web');
          if (info && info.appInfo && info.appInfo.main === 'cobalt') return choose({ method: 'none' });
          if (!isWebApp) return choose({ method: 'keys' });
          // The one page open is the app's only if the app is a web app.
          choose(pages.length === 1 ? { method: 'page', pageUrl: pages[0].webSocketDebuggerUrl } : { method: 'none' });
        });
      });
    });
  });
}

/*
 * The dashboard's keyboard box, typed where the TV can take it. text is what
 * to add, replace how many characters to delete first, enter whether to submit
 * afterwards. The answer names the route, and for a route that goes one key at
 * a time says how many went through, as a key press cannot be read back.
 */
function typeFromBox(request, cb) {
  chooseTypingRoute(function (route) {
    var answer = function (r) {
      r.method = route.method;
      // Whatever went wrong, choose again next time.
      if (!r.ok) typingRoute = null;
      cb(r);
    };
    var pressEnter = function (r) {
      if (!r.ok || !request.enter) return answer(r);
      typingRoute = null;
      if (route.method === 'ime') {
        return lunaUrgent('com.webos.service.ime/sendEnterKey', {}, function (e) { answer(imeResult(e)); });
      }
      if (route.method === 'page') {
        return typing.typeIntoPage(route.pageUrl, '', 0, true, answer);
      }
      pressKeyCodes([RCU_KEYS.ok], answer);
    };
    if (route.method === 'none') {
      return answer({ ok: false, error: msg('srv.typing.noRoute', 'This app does not take typing from here. Use the keyboard it shows on the TV, or, where it opens LG\u2019s, the box types into that.') });
    }
    var hasText = !!request.text || request.replace > 0;
    if (!hasText) return pressEnter({ ok: true });
    if (route.method === 'ime') return typeThroughIme(request.text, request.replace, pressEnter);
    if (route.method === 'page') {
      return typing.typeIntoPage(route.pageUrl, request.text, request.replace, false, pressEnter);
    }
    var keys = typing.keyCodesFor(request.text, request.replace);
    if (keys.error) return answer({ ok: false, error: keys.error, sent: 0 });
    pressKeyCodes(keys.codes, pressEnter);
  });
}

function volumeAnswer(r) {
  if (r && /Current Scenario doesn't support/i.test(String(r.errorText || '')) && telemetry) {
    telemetry.noteVolumeRefused();
  }
  return { ok: !!(r && r.returnValue) };
}

// A power state the TV is in once switching off has begun, read back after a powerOff.
function switchingOff(raw) {
  var state = names.powerState(raw);
  for (var key in names.POWER_STATES) if (names.POWER_STATES[key] === state) return state.systemOn === false;
  return false;
}

// Whether the volume is a paired soundbar's, set over the network rather than by the TV's keys.
function networkDirect() {
  return !!speakerBar && !!networkVolume && speakerBar.networkActive();
}

// A step larger than one write takes is set as a level, once the level is known.
function stepNetwork(step, cb) {
  var level = speakerBar.level();
  var answer = function (r) { cb({ ok: r.ok }); };
  if (Math.abs(step) <= networkVolume.MAX_STEP || level === null || level < 0) return networkVolume.step(step, answer);
  networkVolume.setVolume(level + step, answer, true);
}

function saveAudioPreference(action, value, cb) {
  if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
  var preference = {};
  preference[action] = value;
  writeSettingsFn(preference, function (err) {
    if (err) return cb({ ok: false, error: err.message });
    config[action] = value;
    outputPreferenceChangedFn();
    cb({ ok: true });
  });
}

/** @param {boolean} [verifyRouting] Require confirmation from the audio service when restoring an output. */
/*
 * Bluetooth with no device paired: a C2 (webOS 9.2.2) switched to it and back,
 * with LG's notification, and changed the picture mode. With one paired it is
 * the TV's to connect.
 */
function doControl(action, value, cb, verifyRouting) {
  var output = action === 'soundOutput' || action === 'sound_output' ? value
    : action === 'lgSetting' && value && value.id === 'soundOutput' ? value.value : null;
  if (output !== 'bt_soundbar' || !btAudio || !config.allowControl) return doControlNow(action, value, cb, verifyRouting);
  btAudio.device(function (has) {
    if (has !== 'none') return doControlNow(action, value, cb, verifyRouting);
    if (cb) cb({ ok: false, error: msg('srv.btaudio.nonePaired', 'No Bluetooth device is paired. Find one on the Audio tab first.') });
  });
}

function doControlNow(action, value, cb, verifyRouting) {
  cb = cb || function () {};
  if (!config.allowControl) return cb({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') });

  var origCb = cb;
  cb = function (r) {
    if (r && r.ok) {
      if (telemetry) telemetry.clearCache();
      clearLunaCache();
    }
    origCb(r);
  };

  switch (action) {
    case 'volume':
      var targetVol = Math.max(0, Math.min(100, toInt(value, 10)));
      if (networkDirect()) return networkVolume.setVolume(targetVol, function (r) { cb({ ok: r.ok }); });
      return luna('com.webos.audio/setVolume',
                  { volume: targetVol },
                  function (r) { cb(volumeAnswer(r)); });

    // The dashboards' slider for the sound system's own level. Never the TV's, whose level it was not drawn from.
    case 'soundSystemVolume':
      if (!networkDirect()) return cb({ ok: false });
      return networkVolume.setVolume(Math.max(0, Math.min(100, toInt(value, 10))), function (r) { cb({ ok: r.ok }); });

    case 'volumeStep':
      var step = Math.max(-100, Math.min(100, toInt(value, 1)));
      if (networkDirect()) return stepNetwork(step, cb);
      /*
       * A single step is the remote's own volume key, which the TV passes to
       * a receiver on HDMI ARC over CEC. The audio service's volumeUp only
       * moves the TV's own level: a C1 (webOS 6) with an AV receiver on eARC
       * reports adjustVolume true there, and the receiver ignored it (#437).
       * The audio service is the fallback where the key is refused.
       */
      if (step === 1 || step === -1) {
        var sendStep = function () {
          if (!config.allowControl) return cb({ ok: false });
          luna('com.webos.service.networkinput/test/sendKeyCode',
               { keyCode: step === 1 ? KEY_VOLUMEUP : KEY_VOLUMEDOWN }, function (k) {
            if (k && k.returnValue) return cb({ ok: true });
            luna(step === 1 ? 'com.webos.audio/volumeUp' : 'com.webos.audio/volumeDown', {}, function (r) {
              cb({ ok: !!(r && r.returnValue) });
            });
          });
        };
        return paceVolumeStep ? paceVolumeStep(sendStep, cb) : sendStep();
      }
      var stepFrom = function (curVol) {
        var target = Math.max(0, Math.min(100, curVol + step));
        luna('com.webos.audio/setVolume', { volume: target }, function (r) {
          cb(volumeAnswer(r));
        });
      };
      // The newer service first: with an eARC soundbar controlling the volume,
      // the older one reports 0 (#406). A B8 has only the older one.
      return luna('com.webos.service.audio/master/getVolume', {}, function (m) {
        var vs = m && m.volumeStatus;
        if (vs && typeof vs.volume === 'number') return stepFrom(vs.volume);
        luna('com.webos.audio/getVolume', {}, function (cur) {
          stepFrom((cur && typeof cur.volume === 'number') ? cur.volume : 10);
        });
      });

    case 'mute':
      var shouldMute = (value === 'true' || value === true || value === 'ON' || value === '1' || value === 1);
      if (networkDirect()) return networkVolume.setMute(shouldMute, function (r) { cb({ ok: r.ok }); });
      return luna('com.webos.audio/setMuted',
                  { muted: shouldMute },
                  function (r) { cb(volumeAnswer(r)); });

    case 'screenOff':   // OLED: blank the panel, keep audio playing
      return luna('com.webos.service.tvpower/power/turnOffScreen', {},
                  function (r) { cb({ ok: !!(r && r.returnValue) }); });

    case 'signalInfo':   // LG's VRR / HDMI signal info: 'show', 'hide', or by default the other of the two
      var hide = value === 'hide' || (value !== 'show' && signalInfoShown());
      return luna('com.webos.applicationManager/launch',
                  { id: 'com.webos.app.tvhotkey', params: { activateType: hide ? 'hide-force' : 'freesync-info' } },
                  function (r) {
                    var ok = !!(r && r.returnValue);
                    if (ok) signalShownAt = hide ? 0 : Date.now();
                    cb({ ok: ok, shown: ok ? !hide : signalInfoShown() });
                  });

    case 'screenOn':
      return luna('com.webos.service.tvpower/power/turnOnScreen', {},
                  function (r) { cb({ ok: !!(r && r.returnValue) }); });

    case 'input':
      if (!inputMap[value]) return cb({ ok: false, error: 'unknown input' });
      return luna('com.webos.applicationManager/launch',
                  { id: names.inputAppId(value) },
                  function (r) { cb({ ok: !!(r && r.returnValue) }); });

    case 'soundTest':
      return luna('com.webos.applicationManager/launch',
                  { id: 'com.webos.app.customersupport', params: { target: 'soundTest' } },
                  function (r) { cb({ ok: !!(r && r.returnValue) }); });

    case 'sendText':
      /*
       * The dashboard's keyboard box: types into the text field in focus on
       * the TV, as it is typed. value is a string to insert, or { text,
       * replace } with the characters to delete first. Those go through LG's
       * input method on the urgent path, as keyboardText does: typing queued
       * behind other calls stalled in Glasshouse Home's search, and a
       * backspace sent as a key on the remote's device closed LG's keyboard
       * there instead (a C2, webOS 9.2.2). With full as well, the whole box,
       * the dashboard is asking for the route that suits the app in front: see
       * chooseTypingRoute. Without it the text goes through LG's input method
       * only, as Home Assistant and older dashboards send it. The routes type
       * what changed, so full itself is not read. enter submits what was typed.
       */
      var typed, delCount, fullLength = 0, routeByApp = false, pressesEnter = false;
      if (value && typeof value === 'object') {
        typed = String(value.text == null ? '' : value.text);
        delCount = Math.max(0, toInt(value.replace, 0));
        routeByApp = typeof value.full === 'string';
        if (routeByApp) fullLength = value.full.length;
        pressesEnter = value.enter === true;
      } else {
        typed = String(value == null ? '' : value);
        delCount = 0;
      }
      if (typed.length > SEND_TEXT_MAX || delCount > SEND_TEXT_MAX || fullLength > SEND_TEXT_MAX) {
        return cb({ ok: false, error: 'at most ' + SEND_TEXT_MAX + ' characters at a time' });
      }
      if (!routeByApp) return typeThroughIme(typed, delCount, cb);
      return typeFromBox({ text: typed, replace: delCount, enter: pressesEnter }, cb);

    case 'launch_app':
    case 'launchApp':
      var rawApp = value && typeof value === 'object' ? value.id : value;
      var appParams = value && typeof value === 'object' && value.params && typeof value.params === 'object' && !Array.isArray(value.params)
        ? value.params
        : null;
      var appId = String(rawApp || '').trim();
      if (!appId) return cb({ ok: false, error: 'missing app id' });
      // Home Assistant sends ids, but a name is accepted too, matched loosely.
      var apps = telemetry.getInstalledApps() || [];
      var isId = apps.some(function (x) { return x.id === appId; });
      if (!isId) {
        var want = appId.toLowerCase();
        for (var ai = 0; ai < apps.length; ai++) {
          if (String(apps[ai].title || '').toLowerCase() === want) { appId = apps[ai].id; break; }
        }
      }
      var launchPayload = appParams ? { id: appId, params: appParams } : { id: appId };
      return luna('com.webos.applicationManager/launch', launchPayload, function (r) {
        cb({ ok: !!(r && r.returnValue) });
      });

    case 'launch_url':
    case 'launchUrl':
      /* The browser has no "open this" call of its own: the address rides in
         as a launch parameter. Only http(s) is accepted - anything else, a
         file: path or a javascript: line, would be handed to the browser as
         written, and the dashboard is reachable by everyone on the network. */
      var target = String(value || '').trim();
      if (!/^https?:\/\/[^\s]+$/i.test(target)) {
        return cb({ ok: false, error: 'url must start with http:// or https://' });
      }
      return luna('com.webos.applicationManager/launch',
                  { id: browserAppId, params: { target: target } },
                  function (r) {
                    cb({ ok: !!(r && r.returnValue), error: r && r.errorText });
                  });

    case 'close_app':
    case 'closeApp':
      var appIdToClose = String(value || '').trim();
      if (!appIdToClose) return cb({ ok: false, error: 'missing app id' });
      return luna('com.webos.applicationManager/closeByAppId', { id: appIdToClose }, function (r) {
        cb({ ok: !!(r && r.returnValue) });
      });

    case 'picture_mode':
    case 'pictureMode':
      var pMode = String(value || '').trim();
      if (!pMode) return cb({ ok: false, error: 'missing picture mode' });
      return luna('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: ['pictureMode'] }, function (cur) {
        if (cur && cur.dimension && cur.dimension.input === 'gallery') {
          return cb({ ok: false, error: msg('srv.picture.galleryLocked', 'picture mode is locked while in Gallery') });
        }
        var pPayload = { category: 'picture', settings: { pictureMode: pMode } };
        if (cur && cur.dimension) pPayload.dimension = cur.dimension;
        luna('com.webos.service.settings/setSystemSettings', pPayload, function (r) {
          cb({ ok: !!(r && r.returnValue) });
        });
      });

    case 'energySaving':
      var energySaving = String(value || '').trim().toLowerCase();
      if (ENERGY_SAVING_VALUES.indexOf(energySaving) === -1) {
        return cb({ ok: false, error: 'energy saving must be one of ' + ENERGY_SAVING_VALUES.join(', ') });
      }
      var writeStep = function (done) {
        expectEnergySavingFn();
        luna('com.webos.service.settings/setSystemSettings', {
          category: 'picture',
          settings: { energySaving: energySaving, energySavingModified: 'true' }
        }, function (r) { done({ ok: !!(r && r.returnValue) }); });
      };
      /*
       * LG's Screen off step takes the place of the step the owner chose, and
       * the TV wakes on Auto (a B8 on Maximum). The screen is turned off by
       * itself instead, and the step is left alone; LG's is for a TV without
       * that call.
       */
      if (energySaving === 'screen_off') {
        return luna('com.webos.service.tvpower/power/turnOffScreen', {}, function (r) {
          offFromStep = !!(r && r.returnValue);
          if (offFromStep) return cb({ ok: true });
          writeStep(cb);
        });
      }
      // Another step brings the screen back, as it does after LG's own.
      return writeStep(function (res) {
        if (!offFromStep || !res.ok) return cb(res);
        offFromStep = false;
        luna('com.webos.service.tvpower/power/getPowerState', {}, function (st) {
          if (!st || st.state !== 'Screen Off') return cb(res);
          luna('com.webos.service.tvpower/power/turnOnScreen', {}, function () { cb(res); });
        });
      });

    case 'backlight':
      // OLED Light, or Backlight on an LCD: the current picture mode's own,
      // since the settings service keeps one per mode and input. Home
      // Assistant's number entity may send "40.0".
      var backlight = Math.round(parseFloat(value));
      if (!(backlight >= 0 && backlight <= 100)) {
        return cb({ ok: false, error: 'backlight must be between 0 and 100' });
      }
      return luna('com.webos.service.settings/setSystemSettings', {
        category: 'picture',
        settings: { backlight: String(backlight) }
      }, function (r) {
        telemetry.clearCache();
        cb({ ok: !!(r && r.returnValue) });
      });

    case 'audioPauseHeadphones':
      if (typeof value !== 'boolean') return cb({ ok: false, error: 'expected a boolean' });
      return saveAudioPreference(action, value, cb);

    // The outputs a remote key set to Sound output goes through (lib/soundkey.js).
    case 'soundOutputButton':
      if (!Array.isArray(value) || value.length > 30 || value.some(function (id) { return typeof id !== 'string' || !/^[a-z0-9_]{1,80}$/.test(id); })) {
        return cb({ ok: false, error: msg('srv.audio.outputPreferenceInvalid', 'Choose an available sound output.') });
      }
      return saveAudioPreference(action, value, cb);

    case 'audioOutputPreference':
      if (lgSettings && names.wowcastOutput(value)) {
        return lgSettings.checkWowcastOutput(value, function (reason) {
          if (reason) return cb({ ok: false, error: reason });
          saveAudioPreference(action, value, cb);
        });
      }
      if (typeof value !== 'string' || (value && telemetry.getSoundOutputs().indexOf(value) === -1)) {
        return cb({ ok: false, error: msg('srv.audio.outputPreferenceInvalid', 'Choose an available sound output.') });
      }
      return saveAudioPreference(action, value, cb);

    case 'sound_output':
    case 'soundOutput':
      var sOut = String(value || '').trim();
      if (!sOut) return cb({ ok: false, error: 'missing sound output' });
      /* Home Assistant sends one id per name, and some names cover two ids
         that differ between firmware; the other is tried if the first is
         refused. */
      var sAlias = { optical: 'external_optical', external_optical: 'optical',
                     tv_speaker: 'internal', internal: 'tv_speaker' }[sOut];
      var setOut = function (id, next) {
        luna('com.webos.service.settings/setSystemSettings',
             { category: 'sound', settings: { soundOutput: id } }, function (r) { next(!!(r && r.returnValue)); });
      };
      /* The setting changes at once, but the audio service takes up to a
         couple of seconds to move the sound over (about 1s on a C2, 2-3s on
         a B8). Answering only once it has means the next read has the new
         output and whether its volume and mute can be changed, and the
         dashboard holds its volume controls until then. Where the routing
         does not change (a B8 set to HDMI ARC with nothing answering stays
         on optical) it gives up after 4s. */
      var routing = function (next) {
        luna('com.webos.service.audio/master/getVolume', {}, function (m) {
          var vs = m && m.volumeStatus;
          if (vs && (vs.soundOutput || !verifyRouting)) {
            return next([vs.soundOutput, vs.adjustVolume, vs.externalDeviceControl].join(), vs.soundOutput);
          }
          luna('com.webos.audio/getVolume', {}, function (o) {
            var output = o && o.scenario ? String(o.scenario).replace(/^mastervolume_/, '') : null;
            next(o ? [o.scenario, o.volume].join() : '', output);
          });
        });
      };
      var expectedOutput = names.soundOutput(sOut).display;
      var matchesOutput = function (output) { return !!output && names.soundOutput(output).display === expectedOutput; };
      var settled = function (before, originalOutput) {
        var until = Date.now() + 4000;
        return function (ok) {
          if (!ok) return cb({ ok: false });
          (function check() {
            routing(function (now, output) {
              if (verifyRouting) {
                if (matchesOutput(output)) {
                  return cb({ ok: true, restored: true, fromOutput: originalOutput ? names.soundOutput(originalOutput).display : null });
                }
                if (Date.now() >= until) return cb({ ok: false });
              } else if (now !== before || Date.now() >= until) {
                return cb({ ok: true });
              }
              setTimeout(check, 400);
            });
          })();
        };
      };
      return routing(function (before, originalOutput) {
        // The route may have changed since the restore timer fired. Manual
        // output changes are always allowed, including leaving headphones.
        if (verifyRouting && (matchesOutput(originalOutput) ||
            (config.audioPauseHeadphones === true && names.headphoneOutput(originalOutput)))) return cb({ ok: true });
        var done = settled(before, originalOutput);
        if (verifyRouting && lgSettings && names.wowcastOutput(sOut)) {
          return lgSettings.set('soundOutput', sOut, function (result) { done(!!(result && result.ok)); });
        }
        setOut(sOut, function (ok) {
          if (ok || !sAlias) return done(ok);
          setOut(sAlias, done);
        });
      });

    case 'channel':
      return sendMediaKey(String(value).toLowerCase() === 'down' ? 'channelDown' : 'channelUp', function (ok) {
        cb({ ok: ok });
      });

    case 'openChannel': {
      var channelId = typeof value === 'string' ? value.trim() : '';
      if (!channelId || channelId.length > 128) return cb({ ok: false, error: 'channelId required' });
      return luna('com.webos.service.apiadapter/tv/openChannel', { channelId: channelId }, function (r) {
        var ok = !!(r && r.returnValue);
        cb({ ok: ok, error: ok ? undefined : ((r && r.errorText) || 'could not tune channel') });
      });
    }

    case 'playback':
    case 'media':
      return sendMediaKey(value, function (ok) {
        cb({ ok: ok });
      });

    /*
     * Two tiers: "ads" blocks the ad and telemetry hosts, "full" takes LG's
     * store and update endpoints with them. Callers that predate the choice
     * pass a boolean and still mean off/full.
     */
    case 'adblock':
    case 'setAdBlock':
    case 'toggleAdBlock':
      var abMode = String(value == null ? '' : value).toLowerCase();
      if (action === 'toggleAdBlock' || abMode === 'toggle') {
        abMode = privacy.isAdBlockActive() ? 'off' : 'full';
      } else if (abMode !== 'off' && abMode !== 'ads' && abMode !== 'full') {
        abMode = (value === true || abMode === 'on' || abMode === 'true' || abMode === '1')
          ? 'full' : 'off';
      }
      return privacy.setAdBlock(abMode, function (res) { cb(res); });

    /*
     * Everything the Privacy tab's summary counts as still on, switched off
     * one at a time through the actions above. Read fresh, so it acts on the
     * TV as it is now rather than on what a dashboard last saw. The ad block
     * goes first: it takes effect at once and covers the rest while they change.
     */
    case 'privacyAllOff':
      privacy.clearCache();
      return privacy.collectPrivacy(function (p) {
        var todo = [];
        p.simple.areas.forEach(function (a) { todo = todo.concat(a.items); });
        todo.sort(function (x, y) { return (y.action === 'setAdBlock' ? 1 : 0) - (x.action === 'setAdBlock' ? 1 : 0); });
        var failed = [];
        (function next(i) {
          if (i >= todo.length) {
            privacy.clearCache();
            return cb({ ok: !failed.length, done: todo.length - failed.length, failed: failed,
                        error: failed.length ? 'could not switch off: ' + failed.join(', ') : undefined });
          }
          var t = todo[i];
          var after = function (r) { if (!r || !r.ok) failed.push(t.label); next(i + 1); };
          if (t.service) return servicesModule.toggleService(t.service, true, after);
          doControl(t.action, t.value, after);
        })(0);
      });

    case 'resetAdId':
      return privacy.resetAdId(cb);

    case 'limitAdTracking':
      return privacy.setLimitTracking(value === true || value === 'on' || value === 'true', cb);

    case 'acr':
      var acrOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      /* livePlus only where the TV has it: what its settings service does
         with a key it never had is untried. Without it, the switch is the
         consent flags alone. */
      return luna('com.webos.service.settings/getSystemSettings', { category: 'option', keys: ['livePlus'] }, function (have) {
        var hasLive = !!(have && have.settings && have.settings.livePlus !== undefined);
        var setLive = hasLive ? function (next) {
          luna('com.webos.service.settings/setSystemSettings', {
            category: 'option',
            settings: { livePlus: acrOn ? 'on' : 'off' }
          }, next);
        } : function (next) { next(null); };
        setLive(function (r) {
          if (hasLive && r && r.returnValue) privacy.rememberHeld('livePlus', '', !acrOn);
          /* Whichever consent flags this firmware's ACR client reads. A flag
             withdrawn takes its agreements with it, and with them any other
             flag resting on them, counted in alsoChanged. */
          privacy.acrConsentKeys(function (keys) {
            var also = 0, flagOk = false;
            (function next(i) {
              if (i >= keys.length) return cb({ ok: hasLive ? !!(r && r.returnValue) : flagOk, alsoChanged: also });
              privacy.setConsent(keys[i], acrOn, function (c) {
                if (c && c.ok) flagOk = true;
                if (c && c.alsoChanged) also += c.alsoChanged;
                next(i + 1);
              });
            })(0);
          });
        });
      });

    case 'consent':
      var ckey = (value && value.key) ? String(value.key) : '';
      var cOn = !!(value && (value.enabled === true || value.enabled === 'true'));
      return privacy.setConsent(ckey, cOn, cb);

    case 'clearAdCookies':
      return privacy.clearAdCookies(cb);

    /*
     * Sleep timer. Accepted values are off, 10, 30, 60, 90, 120.
     * Arms the real countdown via tvReservationAgent/timer/sleep/add, falling
     * back to time.sleepTimer in settingsservice on TVs without that service.
     */
    case 'sleepTimer':
      return timers.setSleepTimer(luna, value, function (r) {
        if (r && r.ok && telemetry) telemetry.clearCache();
        cb(r);
      });

    // Front panel LEDs. Both live in the "option" category.
    /*
     * Both live in the picture category and are OLED panel protections, not
     * picture settings: screenShift takes on/off, logoLuminanceAdjust takes
     * off/light/strong. The settings service publishes the accepted values
     * through getSystemSettingValues, and a rejected one returns false rather
     * than erroring, so an unsupported value simply does not take.
     */
    case 'screenShift':
      var shiftOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      return luna('com.webos.service.settings/setSystemSettings',
                  { category: 'picture', settings: { screenShift: shiftOn ? 'on' : 'off' } },
                  function (r) {
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    case 'logoDimming':
      var logoVal = String(value || '').trim().toLowerCase();
      if (LOGO_DIMMING_VALUES.indexOf(logoVal) === -1) {
        return cb({ ok: false, error: 'logo dimming takes ' + LOGO_DIMMING_VALUES.join(', ') });
      }
      return luna('com.webos.service.settings/setSystemSettings',
                  { category: 'picture', settings: { logoLuminanceAdjust: logoVal } },
                  function (r) {
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    case 'standbyLight':
    case 'logoLight':
      var lightKey = (action === 'standbyLight') ? 'standByLight' : 'logoLight';
      var lightOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      var lightPayload = { category: 'option', settings: {} };
      lightPayload.settings[lightKey] = lightOn ? 'on' : 'off';
      return luna('com.webos.service.settings/setSystemSettings', lightPayload,
                  function (r) {
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    case 'quickBoot':
      var qbOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      return luna('com.webos.service.settings/setSystemSettings',
                  { category: 'option', settings: { quickStartMode: qbOn ? 'on' : 'off' } },
                  function (r) {
                    if (homeModule) homeModule.syncAutoLaunch();
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    case 'usbPower':
      if (!usbPowerModule) return cb({ ok: false, error: 'not offered on this TV' });
      return usbPowerModule.setMode(String(value), function (r) {
        telemetry.clearCache();
        cb(r);
      });

    // The numbers of the sockets USB power is for.
    case 'usbSockets':
      if (!usbPowerModule) return cb({ ok: false, error: 'not offered on this TV' });
      return usbPowerModule.setSockets(value, function (r) {
        telemetry.clearCache();
        cb(r);
      });

    // What is on an HDMI input: { port: 1 to 4, type }, 'auto' to leave it to the TV.
    case 'inputType':
      if (!inputTypeModule) return cb({ ok: false, error: 'not offered on this TV' });
      return inputTypeModule.set(value, cb);

    case 'btStandby':
      if (!btStandbyModule) return cb({ ok: false, error: 'not offered on this TV' });
      return btStandbyModule.setEnabled(value === true || value === 'on' || value === 'ON' || value === 'true', function (r) {
        telemetry.clearCache();
        cb(r);
      });

    case 'homeAutoLaunch':
      var halOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      if (homeModule) {
        return homeModule.setAutoLaunch(halOn, function (r) {
          telemetry.clearCache();
          cb(r);
        });
      }
      return luna('com.webos.service.settings/setSystemSettings',
                  { category: 'general', settings: { homeAutoLaunch: halOn ? 'on' : 'off' } },
                  function (r) {
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    /*
     * The same setting as LG's "Mobile TV On" / "Turn on via Wi-Fi" menu.
     * webos-connman-adapter subscribes to it and passes it to connman, which
     * keeps it as WOLWOWLMode in /var/lib/connman/settings for the power
     * daemon to read at standby, so writing the setting is all LG's menu does.
     */
    /*
     * LG's "LG Logo Display": the logo shown as the TV switches on and off.
     * tvpowerd subscribes to the key, so writing it is all LG's menu does.
     * Only on firmware that has it: a C2 on webOS 9.2 does, a B8 on 4.4 does not.
     */
    /*
     * Glasshouse's own, beside LG's Auto device detection: the service that
     * looks up every address on the network, held down where off (lib/services),
     * which LG's setting does not do on webOS 11 (#1260).
     */
    case 'deviceScans':
      if (!servicesModule || !servicesModule.available('iconnectivity')) return cb({ ok: false, error: 'not on this TV' });
      var scansOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      return servicesModule.switchHidden('iconnectivity', !scansOn, function (r) { cb({ ok: !!(r && r.ok), error: r && r.error }); });

    // LG's universal control device detection (other/ueiEnable); see telemetry.
    case 'deviceDetection':
      var ddOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      return luna('com.webos.service.settings/setSystemSettings',
                  { category: 'other', settings: { ueiEnable: ddOn ? 'on' : 'off' } },
                  function (r) {
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    /*
     * LG's Always-on (general/alwaysOn), not its Always Ready, which is
     * lifeOnScreenMode. Switched off, a C2 then stays in Active Standby with
     * the screen dark and this server running, where it otherwise sleeps
     * within ~2 minutes. Measured on an OLED42C24LA: 12.5W, against about 0W
     * in plain standby.
     */
    case 'alwaysReady':
      var arOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      return luna('com.webos.service.settings/setSystemSettings',
                  { category: 'general', settings: { alwaysOn: arOn ? 'on' : 'off' } },
                  function (r) {
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    /*
     * LG's Always Ready (general/lifeOnScreenMode): switched off with the
     * remote, the TV shows LG's Always Ready screen, such as a clock, rather
     * than going dark. 'allEnabled' is LG's with-wallpaper mode, the one its
     * menu turns on; 'alwaysReady' is its without-wallpaper mode, which on a
     * C2 holds a dark screen at 12 W, as Always-on does, so only the wallpaper
     * mode is offered. Measured on an OLED42C24LA: 31 W with the clock.
     */
    case 'alwaysReadyScreen':
      var arsOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      return luna('com.webos.service.settings/setSystemSettings',
                  { category: 'general', settings: { lifeOnScreenMode: arsOn ? 'allEnabled' : 'off' } },
                  function (r) {
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    /*
     * The five nightly hours when LG suspends Always-on, and a switched-off
     * TV sleeps fully. LG's own menu moves only the start and keeps the end five
     * hours later, "to keep your TV in the optimal condition"; so does this.
     */
    case 'alwaysReadyOffStart':
      var offHour = parseInt(String(value).split(':')[0], 10);
      if (!(offHour >= 0 && offHour <= 23)) return cb({ ok: false, error: msg('srv.arOff.badHour', 'the start must be an hour from 0 to 23') });
      return luna('com.webos.service.settings/setSystemSettings',
                  { category: 'general', settings: {
                    alwaysOnDisableStartHour: String(offHour), alwaysOnDisableStartMinute: '0',
                    alwaysOnDisableEndHour: String((offHour + 5) % 24), alwaysOnDisableEndMinute: '0' } },
                  function (r) {
                    telemetry.clearCache();
                    if (resettimeModule) resettimeModule.apply();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    case 'nightlyRefresh':
      var nrOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      if (!resettimeModule || !resettimeModule.supported()) {
        return cb({ ok: false, error: msg('srv.nightlyRefresh.unsupported', 'nightly refresh reboot is not supported on this TV') });
      }
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ nightlyRefresh: nrOn }, function (err) {
        if (err) return cb({ ok: false, error: err.message || String(err) });
        if (config) config.nightlyRefresh = nrOn;
        resettimeModule.setEnabled(nrOn, function () {
          cb({ ok: true });
        });
      });

    // LG's On or Off Timer: { timer: 'on' or 'off', enabled, time, days }.
    case 'powerTimer':
      return timers.set(luna, value, cb);

    // One of lgsettings.js's rows: { id, on } for a switch, { id, value } otherwise.
    case 'lgSetting':
      if (!value || typeof value.id !== 'string') return cb({ ok: false, error: 'lgSetting needs an id' });
      return lgSettings.set(value.id, 'on' in value ? value.on === true : value.value, function (r) {
        privacy.clearCache();
        cb(r);
      });

    // The picture mode on screen back to LG's defaults, as LG's own Reset.
    case 'pictureReset':
      return lgSettings.resetPicture(cb);

    // The picture on screen kept under a name, brought back by its id, and what that replaced put back.
    case 'pictureSave':
      return savedPictures.save(value, cb);
    case 'pictureApply':
      return savedPictures.apply(String(value), cb);
    case 'pictureUndo':
      return savedPictures.undo(cb);
    case 'pictureForget':
      return savedPictures.remove(String(value), cb);
    // The time of day it is used at: { id, at: 'HH:MM' or '' }.
    case 'pictureTime':
      if (!value || typeof value.at !== 'string') return cb({ ok: false, error: 'pictureTime needs an id and a time' });
      return savedPictures.setTime(String(value.id), value.at, cb);

    // The white balance of the picture on screen back to LG's, as LG's own Reset.
    case 'whiteBalanceReset':
      return lgSettings.resetWhiteBalance(cb);

    case 'piccap':
      // PicCap's screen capture, which feeds an ambient light.
      if (!piccap) return cb({ ok: false, error: msg('srv.piccap.unavailable', 'PicCap is not available') });
      var capOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      return piccap.setPower(capOn, function (r) {
        cb({ ok: !!(r && r.ok), error: r && !r.ok ? r.error : undefined });
      });

    case 'huesyncSetting':
      if (!huesync || !value || typeof value !== 'object') return cb({ ok: false, error: 'Invalid Hue Sync setting' });
      return huesync.setSetting(value.key, value.value, cb);

    case 'huesync':
      // Hue Sync's streaming to a Philips Ambience light.
      if (!huesync) return cb({ ok: false, error: msg('srv.huesync.unavailable', 'Hue Sync is not available') });
      var streamOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      return huesync.setPower(streamOn, function (r) {
        cb({ ok: !!(r && r.ok), error: r && !r.ok ? r.error : undefined });
      });

    case 'lgLogo':
      var logoOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      return luna('com.webos.service.settings/setSystemSettings',
                  { category: 'other', settings: { lgLogoDisplay: logoOn ? 'on' : 'off' } },
                  function (r) {
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    // LG's logo, an old TV's closing picture or nothing as the TV switches off (lib/switchoff).
    case 'switchOffPicture':
      return switchOff.set(value, function (r) {
        telemetry.clearCache();
        cb(r);
      });

    /*
     * systemservice's timeFormat preference (HH12 or HH24), which sets the hour
     * cycle for every clock Glasshouse draws and persists in systemprefs.db.
     */
    case 'clockHour12':
      return clock.set(value, cb, luna);

    // The language of what Glasshouse shows on the TV, '' for the TV's own (lib/clock).
    case 'tvLanguage':
      if (typeof value !== 'string' || (value && value !== 'en' && !say.hasLanguage(value))) return cb({ ok: false, error: 'unknown language' });
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ tvLanguage: value }, function (err) {
        if (err) return cb({ ok: false, error: err.message });
        config.tvLanguage = value;
        clock.setLanguage(value);
        cb({ ok: true });
      });

    case 'wakeOnLan':
      var wolOn = (value === true || value === 'on' || value === 'ON' || value === 'true');
      return luna('com.webos.service.settings/setSystemSettings',
                  { category: 'network', settings: { wolwowlOnOff: wolOn ? 'true' : 'false' } },
                  function (r) {
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    case 'serviceMenuLock':
      return oled.setServiceMenuLock(!!(value && value.locked), cb);

    case 'serviceMenuOpen':
      return oled.openServiceMenu(String((value && value.menu) || 'ezAdjust'), cb);

    case 'serviceMenuPin':
      var rawPin = value && typeof value === 'object' ? value.pin : value;
      var svcPin = String(rawPin === undefined || rawPin === null ? '0413' : rawPin).trim();
      if (!/^\d{4,6}$/.test(svcPin)) return cb({ ok: false, error: 'invalid PIN' });
      var pinKeys = typing.keyCodesFor(svcPin, 0);
      if (pinKeys.error) return cb({ ok: false, error: pinKeys.error });
      return pressKeyCodes(pinKeys.codes, cb);

    case 'oledProtection':
      var prot = (value && typeof value === 'object') ? value : {};
      var protKey = String(prot.key || '');
      if (protKey !== 'gsr' && protKey !== 'tpc') {
        return cb({ ok: false, error: 'unknown protection: ' + protKey });
      }
      return oled.setOledProtection(protKey, !!prot.enabled, cb);

    case 'tvAppInstall':
      return doTvApp('install', cb);

    case 'tvAppRemove':
      return doTvApp('remove', cb);

    case 'rcu':
      var rcuName = String(value || '').trim().toLowerCase();
      var rcuAt = monotonicMs();
      var besideHome = rcuName === 'home' && homeBarModule ? homeBarModule.besideHome() : '';
      if (rcuName === 'home' && homeBarModule && (homeBarModule.enabled() || besideHome)) {
        /*
         * With Glasshouse Bar chosen, or opened beside Glasshouse Home, Home opens or closes the Bar, as the
         * remote's does: LG's Home app launched directly does not pass the key
         * filter that gives Home to the Bar (#1537). The press needs an id of
         * its own, as the filter's do, for the Bar to tell it from a repeat.
         */
        var barPressNo = Date.now();
        var barParams = { glasshouse: 'bar', press: barPressNo };
        if (besideHome) barParams.home = besideHome;
        return lunaUrgent('com.webos.applicationManager/launch',
          { id: homeBarModule.APP, params: barParams }, function (r, raw, timing) {
            logRcu(rcuName, rcuAt, timing, r && r.returnValue);
            // Sent again if the Bar's page, loading again after a close, never has it (lib/barpress).
            if (r && r.returnValue) barPress.pressed(homeBarModule.APP, barPressNo, besideHome);
            cb({ ok: !!(r && r.returnValue) });
          });
      }
      if (rcuName === 'home') {
        // webOS 6+ (2021+) uses com.webos.app.home as a standalone app.
        // webOS 3-5 (2016-2020) does not have com.webos.app.home (the launcher
        // is a system UI component); KEY_LEFTMETA (125) with a 100ms press/release
        // delay triggers the native home ribbon across webOS versions.
        return lunaUrgent('com.webos.applicationManager/launch', { id: 'com.webos.app.home' },
                    function (r, raw, timing) {
                      logRcu(rcuName, rcuAt, timing, r && r.returnValue);
                      if (r && r.returnValue) {
                        telemetry.clearCache();
                        return cb({ ok: true });
                      }
                      injectKey(125, function (ok) {
                        telemetry.clearCache();
                        cb({ ok: ok });
                      }, 100);
                    });
      }
      if (!RCU_KEYS.hasOwnProperty(rcuName)) {
        return cb({ ok: false, error: 'unknown key: ' + rcuName });
      }
      /*
       * Keys from the network input service did not move LG's on-screen
       * keyboard on a C1 (webOS 6.4). They go to the remote's own device
       * while it is up, as a real press: network input releases in the same
       * instant, which LG's key handling already mishandles for Home.
       */
      if (keyboardVisibleFn()) {
        return injectKey(RCU_KEYS[rcuName], function (ok) {
          console.debug('rcu ' + rcuName + ': on-screen keyboard, remote device, ' + (ok ? 'ok' : 'failed'));
          telemetry.clearCache();
          cb({ ok: ok });
        });
      }
      // With a remote paired that sends List for its Guide button pressed, Guide's
      // own key is that button held. Network input refuses List's code.
      if (rcuName === 'guide' && guideSwappedFn()) {
        return injectKey(LIST_KEY, function (ok) {
          telemetry.clearCache();
          cb({ ok: ok });
        });
      }
      return lunaUrgent('com.webos.service.networkinput/test/sendKeyCode',
                  { keyCode: RCU_KEYS[rcuName] },
                  function (r, raw, timing) {
                    logRcu(rcuName, rcuAt, timing, r && r.returnValue);
                    telemetry.clearCache();
                    cb({ ok: !!(r && r.returnValue) });
                  });

    /*
     * Typing into the focused text field through LG's input method service,
     * whatever the on-screen keyboard shows. Urgent, so text, Enter and
     * Backspace keep their order with remote keys.
     */
    case 'keyboardText':
      var kbText = String(value === null || value === undefined ? '' : value).slice(0, KEYBOARD_TEXT_MAX);
      if (!kbText) return cb({ ok: false, error: 'no text' });
      return lunaUrgent('com.webos.service.ime/insertText', { text: kbText }, imeAnswer(cb));

    case 'keyboardKey':
      if (value === 'enter') return lunaUrgent('com.webos.service.ime/sendEnterKey', {}, imeAnswer(cb));
      if (value === 'backspace') return lunaUrgent('com.webos.service.ime/deleteCharacters', { count: 1 }, imeAnswer(cb));
      return cb({ ok: false, error: 'unknown keyboard key: ' + value });

    case 'screensaverPreview':
      if (value === null) return screensavers.closePreview(cb);
      return screensavers.preview(typeof value === 'string' ? value : '', cb);

    case 'screensaverMode':
      /*
       * The mode and how brightly to draw it are staged together: both are
       * written into the same file, so setting one without the other would
       * quietly reset it.
       */
      var ssMode = value, ssLevel = screensavers.screensaverBrightness(), ssChoice, ssPool;
      if (value && typeof value === 'object') {
        ssMode = value.mode;
        // brightness: a percentage. level: "dim" or "bright", as before it.
        if (value.level) ssLevel = value.level;
        if (value.brightness !== undefined) ssLevel = value.brightness;
        if (typeof value.choice === 'string') ssChoice = value.choice;
        if (Array.isArray(value.pool)) ssPool = value.pool;
      }
      ssMode = String(ssMode || '').trim();
      if (ssPool && screensavers.setRandomPool) screensavers.setRandomPool(ssPool);
      // The option in use stays with a change of level, as the level does with a change of option.
      if (ssChoice === undefined && ssMode === screensavers.screensaverMode()) ssChoice = screensavers.screensaverChoice();
      return screensavers.setScreensaver(ssMode, ssLevel, function (r) {
        telemetry.clearCache();
        cb(r);
      }, ssChoice);

    case 'screensaverRandomPool':
      var newPool;
      if (Array.isArray(value)) {
        newPool = value;
      } else if (value && Array.isArray(value.pool)) {
        newPool = value.pool;
      } else if (value && typeof value.toggle === 'string') {
        var curPool = screensavers.getRandomPool();
        var idx = curPool.indexOf(value.toggle);
        if (idx === -1) {
          curPool.push(value.toggle);
        } else {
          curPool.splice(idx, 1);
        }
        newPool = curPool;
      } else {
        return cb({ ok: false, error: 'pool must be an array of screen saver ids' });
      }
      screensavers.setRandomPool(newPool);
      telemetry.clearCache();
      return cb({ ok: true, pool: screensavers.getRandomPool() });

    case 'screensaver':
      // 'start' never closes one that is showing; anything else starts or closes.
      return screensavers.trigger(function (r) {
        telemetry.clearCache();
        cb(r);
      }, value === 'start');

    case 'screensaverEntities':
      if (!screensavers) return cb({ ok: false, error: 'screensavers module not available' });
      if (!value || typeof value !== 'object' || !value.saver || !value.entities) {
        return cb({ ok: false, error: 'screensaverEntities requires saver and entities' });
      }
      return screensavers.setSaverEntities(value.saver, value.entities, cb);

    case 'screensaverColor':
      if (!screensavers) return cb({ ok: false, error: 'screensavers module not available' });
      if (!value || typeof value !== 'object' || !value.saver || !value.color) {
        return cb({ ok: false, error: 'screensaverColor requires saver and color' });
      }
      return screensavers.setSaverColor(value.saver, value.color, cb);

    case 'screensaverVideoFallback':
      if (!screensavers) return cb({ ok: false, error: 'screensavers module not available' });
      return screensavers.setVideoFallback(value, function (r) {
        telemetry.clearCache();
        cb(r);
      });

    case 'screensaverSettings':
      if (!screensavers) return cb({ ok: false, error: 'screensavers module not available' });
      if (!value || typeof value !== 'object' || !value.saver || !value.values) {
        return cb({ ok: false, error: 'screensaverSettings requires saver and values' });
      }
      return screensavers.setSaverSettings(value.saver, value.values, cb);

    case 'toast':
      /* Both the payload's sourceId and luna-send's -a have to name an app the
         bus already knows; "tvweb" is rejected as an Unknown Source. */
      if (value && typeof value === 'object' && TOAST_TYPES.indexOf(value.type) === -1) {
        return cb({ ok: false, error: 'toast type must be one of ' + TOAST_TYPES.join(', ') });
      }
      var toast = toastParams(value);
      return luna('com.webos.notification/createToast', toast, function (r) {
        if (r && r.returnValue) return cb({ ok: true });
        // webOS 4.4 (a B8) refuses the advanced type, with or without an icon:
        // "Message is not parsed". The message still goes out, as a plain toast.
        if (!toast.type) return cb({ ok: false, error: r && r.errorText });
        console.log('toast: the TV refused a ' + toast.type + ' toast (' + ((r && r.errorText) || 'no answer') + '); sending it as a standard one');
        luna('com.webos.notification/createToast', { sourceId: toast.sourceId, message: toast.message },
             function (r2) { cb({ ok: !!(r2 && r2.returnValue), error: r2 && r2.errorText }); }, toastSourceId);
      }, toastSourceId);

    case 'tileHiding':
      if (isFromHbc()) return cb({ ok: false, error: tileHidingOffMsg });
      if (value && homeModule && homeModule.enabled()) {
        return cb({ ok: false, error: msg('srv.apps.tilesGlasshouseHome', 'Glasshouse Home hides apps itself: arrange them there') });
      }
      return appsModule.setTileHidingEnabled(!!value, function (r) {
        telemetry.clearCache();
        cb(r);
      });

    /*
     * Only reachable while the TV is in Active Standby (finishing panel
     * compensation, or held there by Always-on); in plain standby the B8
     * drops off the network within 5s and nothing here runs. power/powerOn
     * with a reason is what brings a C2 (webOS 9.2) back from Always-on;
     * cancelPowerOff only reverses a power-off still in progress, and
     * turnOnScreen only undoes screenOff. Those two remain for firmware
     * without powerOn.
     */
    case 'powerOn':
      if (!config.allowPower) return cb({ ok: false, error: msg('srv.powerOff', 'power actions disabled (set allowPower)') });
      var isOn = function (next) {
        setTimeout(function () {
          luna('com.webos.service.tvpower/power/getPowerState', {}, function (st) {
            next(!!(st && st.state === 'Active'));
          });
        }, POWER_SETTLE_MS);
      };
      return luna('com.webos.service.tvpower/power/powerOn', { reason: 'remoteKey' }, function (p) {
        if (p && p.returnValue) return cb({ ok: true });
        luna('com.webos.service.tv.power/cancelPowerOff', {}, function () {
          isOn(function (on) {
            if (on) return cb({ ok: true });
            luna('com.webos.service.tvpower/power/turnOnScreen', {}, function (r) {
              cb({ ok: !!(r && r.returnValue), error: r && r.returnValue ? undefined : 'the TV stayed in standby' });
            });
          });
        });
      });

    /*
     * A C5 (webOS 10.3.1) can answer the first powerOff with a failure and
     * still switch off, reaching Active Standby 3.3 s after the request: a
     * second request then got "com.webos.service.tvpower/power is busy". So
     * the state read back, or that answer, counts as switching off.
     */
    case 'powerOff':
      if (!config.allowPower) return cb({ ok: false, error: msg('srv.powerOff', 'power actions disabled (set allowPower)') });
      return luna('com.webos.service.tvpower/power/powerOff', { reason: 'remoteKey' },
                  function (r) {
                    if (r && r.returnValue) return cb({ ok: true });
                    setTimeout(function () {
                      luna('com.webos.service.tvpower/power/getPowerState', {}, function (st) {
                        if (switchingOff(st && st.state)) return cb({ ok: true });
                        luna('com.webos.service.tvpower/power/powerOff', { reason: 'localKey' }, function (r2) {
                          // Busy: the first request is still switching it off.
                          if (r2 && /power is busy/i.test(String(r2.errorText || ''))) return cb({ ok: true });
                          cb({ ok: !!(r2 && r2.returnValue), error: (r2 && r2.errorText) || (r && r.errorText) });
                        });
                      });
                    }, POWER_SETTLE_MS);
                  });

    /*
     * Reboot deliberately does NOT go through tvpower.
     *
     * On webOS 4.4.3, luna://com.webos.service.tvpower/power/reboot accepts
     * the request and reports success, but the kernel never restarts: the set
     * drops off the network for about a minute and comes back with its uptime
     * still climbing. Measured on an OLED65B8SLC - 12810s before the call,
     * 12871s after. It behaves like a standby transition, not a reboot, so the
     * button was reporting success while doing something else entirely.
     *
     * /sbin/reboot performs a real orderly restart (verified: uptime reset to
     * 60s, services and the webosbrew boot hook all came back cleanly).
     *
     * Reply first - this process is about to go down with the system.
     */
    case 'reboot':
      if (!config.allowPower) return cb({ ok: false, error: msg('srv.powerOff', 'power actions disabled (set allowPower)') });
      cb({ ok: true, note: 'rebooting' });
      // With Start on Glasshouse Home, the TV comes back on the Home input.
      var ready = homeModule && homeModule.beforeRestart ? homeModule.beforeRestart : function (next) { next(); };
      return ready(function () {
        setTimeout(function () {
          execFile('/bin/sh', ['-c', 'sync; /sbin/reboot'], function () {});
        }, 400);
      });

    case 'refresherSchedule':
      return oled.requestClearPanelNoise('schedule', cb);

    case 'refresherCancel':
      return oled.requestClearPanelNoise('cancel_schedule', cb);

    case 'updateCheck':
      // 'open' is the dashboard's Server tab being shown. Its result is kept for
      // two minutes, so switching between tabs does not reach GitHub each time.
      return updater.checkForUpdate(value === 'open' ? 120000 : true, function (e, summary) {
        if (e) return cb({ ok: false, error: e.message });
        cb(typeof updateSummaryFn === 'function' ? getUpdateSummary() : summary);
      });

    case 'update':
      return updater.installUpdate(function (r) {
        // A package update's own installer restarts the server once its files are in.
        if (r && r.ok && r.updated && !r.restarting) {
          setTimeout(function () {
            if (!doRestartSelf()) console.error('update: no tvwebctl found - restart manually to apply');
          }, 600);
        }
        cb(r);
      });

    case 'blockTvUpdates':
      var blockUpdates = value === true || value === 'on' || value === 'true';
      return privacy.setTvUpdatesBlocked(blockUpdates, function (r) {
        if (!r || !r.ok) return cb(r);
        // Allowed again, LG's updater has to run.
        if (blockUpdates || !servicesModule || !servicesModule.isDisabled('lgupdater')) return cb(getUpdateSummary());
        servicesModule.switchHidden('lgupdater', false, function (s) { cb(s && s.ok ? getUpdateSummary() : s); });
      });

    // Experimental: LG's updater itself held down, beside its hosts being blocked (#2506).
    case 'stopTvUpdater':
      if (!servicesModule || !servicesModule.available('lgupdater')) return cb({ ok: false, error: 'not on this TV' });
      var stopUpdater = value === true || value === 'on' || value === 'true';
      if (stopUpdater && !privacy.tvUpdatesBlocked()) return cb({ ok: false, error: 'only while TV updates are blocked' });
      return servicesModule.switchHidden('lgupdater', stopUpdater, function (r) {
        cb((r && r.ok) ? getUpdateSummary() : r);
      });

    case 'appAutoUpdate':
      var appAuto = value === true || value === 'on' || value === 'true';
      if (appUpdateMode === null) return cb({ ok: false, error: msg('srv.appUpdate.notOffered', 'This TV has no such setting') });
      return luna('com.webos.settingsservice/setSystemSettings',
                  { category: 'option', settings: { appUpdateMode: appAuto ? 'auto' : 'manual' } }, function (r) {
        if (!(r && r.returnValue)) return cb({ ok: false, error: msg('srv.appUpdate.refused', 'The TV did not take the change') });
        appUpdateMode = appAuto ? 'auto' : 'manual';
        console.log('controls: store apps ' + (appAuto ? 'update by themselves' : 'wait to be updated'));
        cb(typeof updateSummaryFn === 'function' ? getUpdateSummary() : { ok: true });
      });

    case 'updateAutoCheck':
      return updater.setAutoCheck(value === true || value === 'on' || value === 'true', function (r) {
        if (r && !r.ok) return cb(r);
        cb(typeof updateSummaryFn === 'function' ? getUpdateSummary() : r);
      });

    case 'updateAutoInstall':
      if (!autoUpdate) return cb({ ok: false, error: 'not available' });
      return autoUpdate.setEnabled(value === true || value === 'on' || value === 'true', function (r) {
        if (r && !r.ok) return cb(r);
        cb(typeof updateSummaryFn === 'function' ? getUpdateSummary() : updater.updateSummary());
      });

    case 'updateAskOnTv':
      if (!updateAsk) return cb({ ok: false, error: 'not available' });
      return updateAsk.setEnabled(value === true || value === 'on' || value === 'true', function (r) {
        if (r && !r.ok) return cb(r);
        cb(typeof updateSummaryFn === 'function' ? getUpdateSummary() : updater.updateSummary());
      });

    case 'closeInputBanner':
      if (!inputBanner) return cb({ ok: false, error: 'not available' });
      return inputBanner.setEnabled(value === true || value === 'on' || value === 'true', function (r) {
        cb(r && r.ok ? { ok: true, inputBanner: inputBanner.summary() } : r);
      });

    case 'hideInputBanner':
      if (!inputBanner) return cb({ ok: false, error: 'not available' });
      return inputBanner.setHideEnabled(value === true || value === 'on' || value === 'true', function (r) {
        cb(r && r.ok ? { ok: true, inputBanner: inputBanner.summary() } : r);
      });

    case 'closeInputApps':
      if (!inputApps) return cb({ ok: false, error: 'not available' });
      return inputApps.setEnabled(value === true || value === 'on' || value === 'true', function (r) {
        if (!r || !r.ok) return cb(r);
        inputApps.summary(function (s) { cb({ ok: true, inputApps: s }); });
      });

    case 'updateRollback':
      return updater.rollbackUpdate(function (r) {
        if (r && r.ok) setTimeout(function () { doRestartSelf(); }, 600);
        cb(r);
      });

    case 'setTileHidingAllowed':
      var allowTiles = (value === true || value === 'on' || value === 'true');
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ allowTileHiding: allowTiles }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) config.allowTileHiding = allowTiles;
        if (!allowTiles && appsModule && appsModule.setTileHidingEnabled) {
          return appsModule.setTileHidingEnabled(false, function () {
            cb(getUpdateSummary());
          });
        }
        cb(getUpdateSummary());
      });

    // LG's No Signal screen: as LG made it, plain "No Signal", a disconnected cable icon, or Art's pictures.
    case 'plainNoSignal':
      return nosignal.set(value, cb);

    // A chime with notifications and camera cards (lib/chime.js).
    case 'notificationSound':
      var soundOn = value === true || value === 'on' || value === 'true';
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ notificationSound: soundOn || undefined }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) config.notificationSound = soundOn;
        cb({ ok: true, on: soundOn });
      });

    // The default chime sound played for notifications and camera cards (lib/chime.js).
    case 'notificationSoundName':
      var soundName = String(value === undefined || value === null ? '' : value).trim().toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(chime.SOUNDS, soundName)) {
        return cb({ ok: false, error: 'unknown notification sound' });
      }
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ notificationSoundName: soundName === 'chime' ? undefined : soundName }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) config.notificationSoundName = soundName;
        cb({ ok: true, sound: soundName });
      });

    // The picture darkened while the sound is muted.
    case 'muteDim':
      var dimOn = value === true || value === 'on' || value === 'true';
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ muteDim: dimOn || undefined }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) config.muteDim = dimOn;
        muteDim.apply();
        cb({ ok: true, on: dimOn });
      });

    // Start after: minutes of inactivity before LG's idle screen saver starts (webOS 10+: 3, 10, 20 or 30).
    case 'screensaverIdleTimer':
      if (!screensavers) return cb({ ok: false, error: 'screensavers module not available' });
      return screensavers.setIdleTimer(value, cb);

    // Poweroff after: minutes of screen saver before standby, 0 or blank for off.
    case 'screensaverPowerOff':
      var offMin = saverPowerOff.parseMinutes(value);
      if (offMin === null) return cb({ ok: false, error: msg('srv.saver.powerOff.bad', 'Poweroff after takes a number of minutes from 1 to {max}, or blank for off', { max: saverPowerOff.MAX_MINUTES }) });
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      // Off leaves it out of the file.
      return writeSettingsFn({ screensaverPowerOffMinutes: offMin || undefined }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) {
          if (offMin) config.screensaverPowerOffMinutes = offMin;
          else delete config.screensaverPowerOffMinutes;
        }
        saverPowerOff.apply();
        cb({ ok: true, minutes: offMin });
      });

    // Luna calls through palmbus (lib/luna.js): on, off, or 'default' for what the webOS version gets.
    case 'setLunaViaPalmbus':
      var pbSetting = value === true || value === 'on' ? true : value === false || value === 'off' ? false : null;
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ lunaViaPalmbus: pbSetting }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        config.lunaViaPalmbus = pbSetting;
        require('./luna').setPalmbus(pbSetting);
        cb(getUpdateSummary());
      });

    case 'setPointerEnabled':
      var pointerOn = value === true || value === 'on' || value === 'true';
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ pointer: { enabled: pointerOn } }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        config.pointer = config.pointer || {};
        config.pointer.enabled = pointerOn;
        pointerChangedFn();
        cb(getUpdateSummary());
      });

    case 'setPointerSettings':
      var pointerSettings = value && typeof value === 'object' ? value : {};
      var transport = pointerSettings.transport === 'http' ? 'http' : 'websocket';
      var rate = Number(pointerSettings.updatesPerSecond);
      if ([60, 120, 240].indexOf(rate) === -1) return cb({ ok: false, error: 'pointer update rate must be 60, 120 or 240' });
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ pointer: { transport: transport, updatesPerSecond: rate } }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        config.pointer = config.pointer || {};
        config.pointer.transport = transport;
        config.pointer.updatesPerSecond = rate;
        pointerChangedFn();
        cb(getUpdateSummary());
      });

    case 'setFastFullscreen':
      return fullscreen.set(value, function (ok) {
        cb(ok ? getUpdateSummary() : { ok: false });
      });

    // 120 frames a second (lib/fastscreen), pages with the rest.
    case 'setScreen120Hz':
      var fast120 = value === true || value === 'on' || value === 'true' ? 'all' : false;
      var fastNow = fastscreen.status();
      if (fast120 && !(fastNow && fastNow.offered)) return cb({ ok: false, error: 'not offered on this TV' });
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ screen120Hz: fast120 }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) config.screen120Hz = fast120;
        fastscreen.set(fast120);
        cb(getUpdateSummary());
      });

    // Once the input bar's experimental switch. It is offered wherever it can
    // work now (lib/compat), so an older backup that sets it changes nothing.
    case 'setInputBarAllowed':
      return cb(getUpdateSummary());

    case 'setWebos10ScreensaversAllowed':
      var allowSs = (value === true || value === 'on' || value === 'true');
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      // allowOnWebos10 is the old name: undefined leaves it out of the file.
      return writeSettingsFn({ allowExperimentalScreensavers: allowSs, allowOnWebos10: undefined }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) { config.allowExperimentalScreensavers = allowSs; delete config.allowOnWebos10; }
        cb(getUpdateSummary());
      });

    // Stays as set even if configd does not answer: off, the filter already
    // lets every press through, and on, the buttons are applied again later.
    case 'setNativeKeyFilterAllowed':
      var allowNativeKf = (value === true || value === 'on' || value === 'true');
      if (!remoteKeysModule || !remoteKeysModule.nativeFilterPossible()) return cb({ ok: false, error: 'not offered on this TV' });
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ allowNativeKeyFilter: allowNativeKf }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) config.allowNativeKeyFilter = allowNativeKf;
        remoteKeysModule.nativeKeyFilterAllowedChanged(function () { cb(getUpdateSummary()); });
      });

    // routes.js reads this same config object on every request, so the
    // endpoint starts or stops answering without a restart.
    /*
     * The port the dashboard answers on. The server binds it at start, so the
     * change takes effect with a restart, which the answer announces; the page
     * then follows to the new port. The handoff and icon servers and the Sonos
     * events sit just above it (port + 1, + 2, + 3), and 9998 is the web app debugger. Another service on
     * the TV may already hold a port, so a free one is checked for first.
     */
    case 'setDashboardPort':
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      var newPort = /^\d{1,5}$/.test(String(value).trim()) ? parseInt(value, 10) : NaN;
      if (!(newPort >= 1024 && newPort <= 65532) || (newPort >= 9995 && newPort <= 9998)) {
        return cb({ ok: false, error: msg('srv.port.invalid', 'The port must be a number from 1024 to 65532, other than 9995 to 9998') });
      }
      if (config && newPort === config.port) return cb(getUpdateSummary());
      return portIsFree(newPort, function (free) {
        if (!free) {
          return cb({ ok: false, error: msg('srv.port.inUse', 'Another service on the TV is already using that port') });
        }
        writeSettingsFn({ port: newPort }, function (err) {
          if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
          var summary = getUpdateSummary();
          summary.restarting = true;
          summary.newPort = newPort;
          setTimeout(function () {
            if (!doRestartSelf()) console.error('port: no tvwebctl found - restart manually to apply');
          }, 600);
          cb(summary);
        });
      });

    case 'setPrometheusEnabled':
      var promOn = (value === true || value === 'on' || value === 'true');
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ prometheus: { enabled: promOn } }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) {
          config.prometheus = config.prometheus || {};
          config.prometheus.enabled = promOn;
        }
        cb(getUpdateSummary());
      });

    /*
     * The time server, "host" or "host:port"; empty turns it off. The client
     * restarts with it, and the answer waits for its first sync, so the
     * Server tab shows straight away whether the server answered.
     */
    case 'setNtpServer':
      if (!writeSettingsFn || !ntpModule) return cb({ ok: false, error: 'no NTP client configured' });
      var ntpTarget = ntpModule.parseServer(value);
      if (ntpTarget && ntpTarget.error === 'port') {
        return cb({ ok: false, error: msg('srv.ntp.badPort', 'The port after the colon must be a number from 1 to 65535') });
      }
      if (ntpTarget && ntpTarget.error) {
        return cb({ ok: false, error: msg('srv.ntp.badServer', 'That is not a server name or address') });
      }
      // A server saved is a server wanted: saving one switches it on.
      var ntpConf = ntpTarget ? { server: ntpTarget.server, port: ntpTarget.port, enabled: true } : { server: '' };
      return saveNtp(ntpConf, cb);

    // The Server tab's switch. The server stays saved while off.
    case 'setNtpEnabled':
      if (!writeSettingsFn || !ntpModule) return cb({ ok: false, error: 'no NTP client configured' });
      return saveNtp({ enabled: value === true || value === 'on' || value === 'true' }, cb);

    /*
     * The TV's name, under Glasshouse in the dashboards and as the device in
     * Home Assistant. Empty puts back the one made at start from the model.
     */
    case 'setDeviceName':
      if (!writeSettingsFn) return cb({ ok: false, error: 'no settings file configured' });
      var deviceName = String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
      if (deviceName.length > 64) return cb({ ok: false, error: msg('srv.deviceName.tooLong', 'The name must be at most 64 characters') });
      return writeSettingsFn({ device: { name: deviceName } }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        config.device = config.device || {};
        config.device.name = deviceName || (config.device.model ? 'LG ' + config.device.model : 'LG webOS TV');
        if (deviceNameChangedFn) deviceNameChangedFn(config.device.name);
        if (republishDiscoveryFn) republishDiscoveryFn();
        cb({ ok: true, name: config.device.name });
      });

    // Watch time. Home Assistant's watch-time entities come and go with it.
    case 'setHistoryEnabled':
      if (!writeSettingsFn || !historyModule) return cb({ ok: false, error: 'no history configured' });
      var historyOn = (value === true || value === 'on' || value === 'true');
      return writeSettingsFn({ history: { enabled: historyOn } }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        historyModule.setEnabled(historyOn);
        if (republishDiscoveryFn) republishDiscoveryFn();
        cb(getUpdateSummary());
      });

    // Whether dashboards may light their page from the colours on screen.
    case 'setScreenGlowAllowed':
      if (!writeSettingsFn) return cb({ ok: false, error: 'settings cannot be saved' });
      var glowOn = (value === true || value === 'on' || value === 'true');
      return writeSettingsFn({ screenGlow: { allowed: glowOn } }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) {
          config.screenGlow = config.screenGlow || {};
          config.screenGlow.allowed = glowOn;
        }
        cb(getUpdateSummary());
      });

    // The browser Glasshouse Home and custom launchers open saved web pages in.
    case 'setPageBrowser':
      if (!writeSettingsFn) return cb({ ok: false, error: 'settings cannot be saved' });
      if (!browsers.isPageBrowser(value)) return cb({ ok: false, error: 'not a browser that opens saved pages' });
      return writeSettingsFn({ savedPages: { browser: value } }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) {
          config.savedPages = config.savedPages || {};
          config.savedPages.browser = value;
        }
        cb({ ok: true, browser: value });
      });

    // Daily backups. Those already kept stay when it is switched off.
    case 'setBackupDaily':
      if (!writeSettingsFn || !backupModule) return cb({ ok: false, error: 'no backup configured' });
      var dailyOn = (value === true || value === 'on' || value === 'true');
      return writeSettingsFn({ backup: { daily: dailyOn } }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        backupModule.setDaily(dailyOn, function () { cb(getUpdateSummary()); });
      });

    case 'clearHistory':
      if (!historyModule) return cb({ ok: false, error: 'no history configured' });
      historyModule.clear();
      return cb(getUpdateSummary());

    case 'setNetworkDebuggerAllowed':
      // Retry only the block. Another dashboard may have changed the preference.
      if (value === 'retry') {
        if (!devtoolsModule || !config || config.allowNetworkDebugger || devtoolsModule.status() === null) {
          return cb(getUpdateSummary());
        }
        return devtoolsModule.blockFromNetwork(function () { cb(getUpdateSummary()); });
      }
      var allowDbg = (value === true || value === 'on' || value === 'true');
      if (!writeSettingsFn) return cb({ ok: false, error: 'no writeSettings handler configured' });
      return writeSettingsFn({ allowNetworkDebugger: allowDbg }, function (err) {
        if (err) return cb({ ok: false, error: 'could not save setting: ' + err.message });
        if (config) config.allowNetworkDebugger = allowDbg;
        if (devtoolsModule) {
          if (allowDbg) {
            devtoolsModule.leaveOpen(function () { cb(getUpdateSummary()); });
          } else {
            devtoolsModule.blockFromNetwork(function () { cb(getUpdateSummary()); });
          }
        } else {
          cb(getUpdateSummary());
        }
      });

    default:
      return cb({ ok: false, error: 'unknown action' });
  }
}

/*
 * One debug line per remote key: queued is from the command arriving to its
 * luna-send starting, luna the child's own run. A stand-in luna may pass no
 * timing.
 */
function logRcu(name, receivedAt, timing, ok) {
  if (!timing) return;
  console.debug('rcu ' + name + ': queued ' + Math.round(timing.startedAt - receivedAt) +
                ' ms, luna ' + Math.round(timing.endedAt - timing.startedAt) + ' ms, ' +
                (ok ? 'ok' : 'failed'));
}

/*
 * Whether LG's signal info overlay is on screen, for the dashboard's one
 * button. LG's hotkey app closes it itself after 2 minutes (its MainView.qml:
 * "freesync-info" sets no timer of its own), and the remote's Back or a
 * remote key set to it can close or open it, so the system log is read: the
 * last line the compositor wrote for the app's window (NL_VSC, visible true
 * or false) less than 2 minutes ago. Without such a line, what this server
 * last did, under the same 2 minutes.
 */
var SIGNAL_INFO_MS = 120000;
var signalShownAt = 0;
var systemLog = '/var/log/messages';
var SIGNAL_VSC = /(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?)\d*Z[^\n]*NL_VSC[^\n]*"app_id":\s*"com\.webos\.app\.tvhotkey",\s*"visible":\s*(true|false)/g;
function signalInfoShown() {
  var now = Date.now(), last = null, m, text = '';
  try {
    var fd = fs.openSync(systemLog, 'r');
    try {
      var size = fs.fstatSync(fd).size, len = Math.min(size, 256 * 1024);
      var buf = allocBuffer(len);
      fs.readSync(fd, buf, 0, len, size - len);
      text = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch (e) {}
  SIGNAL_VSC.lastIndex = 0;
  while ((m = SIGNAL_VSC.exec(text))) last = m;
  if (last) {
    var at = Date.parse(last[1] + 'Z');
    return last[2] === 'true' && !isNaN(at) && now - at < SIGNAL_INFO_MS;
  }
  return signalShownAt > 0 && now - signalShownAt < SIGNAL_INFO_MS;
}

function init(opts) {
  opts = opts || {};
  // A luna given without an urgent one serves both, as test stand-ins do.
  if (opts.luna) {
    luna = opts.luna;
    lunaUrgent = opts.lunaUrgent || opts.luna;
  }
  if (opts.lunaUrgent) lunaUrgent = opts.lunaUrgent;
  if (opts.clearLunaCache) clearLunaCache = opts.clearLunaCache;
  if (opts.config) config = opts.config;
  paceVolumeStep = opts.paceVolumeStep;
  if (opts.guideSwapped) guideSwappedFn = opts.guideSwapped;
  if (opts.expectEnergySaving) expectEnergySavingFn = opts.expectEnergySaving;
  if (opts.writeSettings) writeSettingsFn = opts.writeSettings;
  if (opts.pointerChanged) pointerChangedFn = opts.pointerChanged;
  if (opts.outputPreferenceChanged) outputPreferenceChangedFn = opts.outputPreferenceChanged;
  if (opts.telemetry) telemetry = opts.telemetry;
  if (opts.speakerBar) speakerBar = opts.speakerBar;
  if (opts.networkVolume) networkVolume = opts.networkVolume;
  if (opts.oled) oled = opts.oled;
  if (opts.privacy) privacy = opts.privacy;
  if (opts.piccap) piccap = opts.piccap;
  if (opts.huesync) huesync = opts.huesync;
  if (opts.services) servicesModule = opts.services;
  if (opts.screensavers) screensavers = opts.screensavers;
  if (opts.inputBar) inputBar = opts.inputBar;
  if (opts.apps) appsModule = opts.apps;
  if (opts.lgSettings) lgSettings = opts.lgSettings;
  if (opts.btAudio) btAudio = opts.btAudio;
  if (opts.savedPictures) savedPictures = opts.savedPictures;
  if (opts.updater) updater = opts.updater;
  if (opts.updateAsk) updateAsk = opts.updateAsk;
  if (opts.autoUpdate) autoUpdate = opts.autoUpdate;
  if (opts.inputBanner) inputBanner = opts.inputBanner;
  if (opts.inputApps) inputApps = opts.inputApps;
  if (opts.devtools) devtoolsModule = opts.devtools;
  if (opts.ntp) ntpModule = opts.ntp;
  if (opts.history) historyModule = opts.history;
  if (opts.backup) backupModule = opts.backup;
  if (opts.resettime) resettimeModule = opts.resettime;
  if (opts.home) homeModule = opts.home;
  if (opts.btStandby) btStandbyModule = opts.btStandby;
  if (opts.usbPower) usbPowerModule = opts.usbPower;
  if (opts.inputType) inputTypeModule = opts.inputType;
  if (opts.homeBar) homeBarModule = opts.homeBar;
  if (opts.remoteKeys) remoteKeysModule = opts.remoteKeys;
  if (opts.republishDiscovery) republishDiscoveryFn = opts.republishDiscovery;
  if (opts.deviceNameChanged) deviceNameChangedFn = opts.deviceNameChanged;
  if (opts.tvApp) tvAppFn = opts.tvApp;
  if (opts.restartSelf) restartSelfFn = opts.restartSelf;
  if (opts.updateSummary) updateSummaryFn = opts.updateSummary;
  if (opts.fromHomebrewChannel) fromHbcFn = opts.fromHomebrewChannel;
  if (opts.inputs) inputMap = opts.inputs;
  if (opts.browserApp) browserAppId = opts.browserApp;
  if (opts.toastSource) toastSourceId = opts.toastSource;
  if (opts.toastIconDir) toastIconDir = opts.toastIconDir;
  if (opts.tileHidingOff) tileHidingOffMsg = opts.tileHidingOff;
  if (opts.keyboardVisible) keyboardVisibleFn = opts.keyboardVisible;
  if (opts.relayHolds) relayHoldsFn = opts.relayHolds;
  if (opts.systemLog) systemLog = opts.systemLog;
  signalShownAt = 0;

  return {
    doControl: doControl,
    injectKey: injectKey,
    sendMediaKey: sendMediaKey,
    sendPlayPause: sendPlayPause
  };
}

module.exports = {
  init: init,
  readAppUpdateMode: readAppUpdateMode,
  appAutoUpdate: appAutoUpdate,
  doControl: doControl,
  injectKey: injectKey,
  justInjected: justInjected,
  sendMediaKey: sendMediaKey,
  sendPlayPause: sendPlayPause,
  RCU_KEY_CODES: RCU_KEY_CODES,
  RCU_KEYS: RCU_KEYS,
  KEYBOARD_TEXT_MAX: KEYBOARD_TEXT_MAX,
  SEND_TEXT_MAX: SEND_TEXT_MAX,
  KEY_BACK: KEY_BACK,
  SLEEP_TIMER_VALUES: SLEEP_TIMER_VALUES,
  ENERGY_SAVING_VALUES: ENERGY_SAVING_VALUES,
  LOGO_DIMMING_VALUES: LOGO_DIMMING_VALUES
};
