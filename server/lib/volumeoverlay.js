/*
 * lib/volumeoverlay.js - a sound system's volume in an overlay, on webOS 11
 *
 * On webOS 11 surface-manager loads no JS key filters, so lib/levelbar's bar,
 * which lib/speakerbar draws an ARC receiver's volume with, has nowhere to be
 * drawn. The receiver's levels are in LG's CEC log there all the same
 * (lib/cecvolume.js), and the input bar's app (assets/inputbar-app/) draws a
 * level in an overlay window, as it does for a Brightness key: each level
 * launches it with the level, and it is kept loaded between levels. Measured
 * on a C6 (webOS 11.1) with a Sonos Beam: a <Report Audio Status> within half
 * a second of each press, and the launch answered in 40 to 100 ms.
 *
 * LG's own volume bar would show over it, without the level over ARC, so the
 * configd value com.webos.surfacemanager.volumeOSD is set false while the
 * sound goes out over ARC with the setting on, and true again when either
 * ends. It is hidden, and a level drawn, only once the sound system has
 * reported one and the TV has logged sending it a volume key: with an LG SC9S
 * soundbar on a C2 (webOS 11.2) the TV logs no keys and the soundbar reports
 * only some presses, so LG's bar is left to show alone (#2251, #2296). A file beside the config marks it hidden, so a server that was killed,
 * or the restore before uninstalling, puts LG's bar back.
 *
 * The launch is slow, on a C3 (webOS 11.2) about 40 ms of LG's launcher for
 * each level and 120 ms where the window has to come up, so the window is
 * opened before any key, drawing nothing and taking no keys, and its page
 * connects here (attach). Levels go down that connection, drawn 8 to 37 ms
 * after the command. It stays up while the sound goes out over ARC and the TV
 * is on, and the page never ends it, so no level is sent to a window about to
 * close. One the TV closed is opened again. Without the connection, each level
 * is a launch and the page closes itself: so too on a TV where the window took
 * a key all the same (keyTaken), as one always up would take them all.
 *
 * The TV's own speakers' level is drawn the same way, with its own setting
 * (lib/tvvolume.js). The TV always reports that one, so LG's bar is hidden as
 * soon as the window is up or a launch was answered, before the first key, and
 * is back where a launch fails.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var names = require('./names');

var APP = 'com.tvweb.inputbar';
var OSD_KEY = 'com.webos.surfacemanager.volumeOSD';
var MARKER = 'volume-osd-hidden';
// The app closes 1.8 s after its last level; loaded again once it has.
var OPEN_AFTER_MS = 2600;
// Once the page's connection has ended: its window is gone 170 ms later.
var OPEN_AFTER_END_MS = 500;
// After the TV is on again, or its screen saver has ended.
var OPEN_AFTER_ON_MS = 300;
// A window opened whose page did not connect, as while the app shows Home
// Assistant voice's card, is opened again this long after, OPEN_TRIES times.
var OPEN_AGAIN_MS = 8000;
var OPEN_TRIES = 4;
var CLOSE_EVENT = 'event: close\ndata: {}\n\n';
var INSTALL_RETRY_MS = 15000;
/*
 * A key pressed while the bar is up reaches the bar's window, not the app
 * under it (YouTube's Back only closed the bar, a C6 on webOS 11.1). The bar
 * closes at once and the key is sent on to the TV once its window is gone:
 * the remote's keys that move or choose, by the network input's codes.
 */
var PASS_KEYS = { 38: 103, 40: 108, 37: 105, 39: 106, 13: 28, 461: 412 };
var PASS_AFTER_MS = 250;
var INSTALL_TRIES = 4;
// A busy installer, or a status call that fails, is waited out for 10 minutes (40 waits of INSTALL_RETRY_MS).
var BUSY_TRIES = 40;

var lunaFn = null;
var launchFn = null;       // luna, ahead of the calls waiting: someone pressed a key
var installFn = null;      // (action, cb): the input bar app's install script
var stateDir = null;
var onFn = function () { return true; };
var surfaceToneFn = function () { return 'graphite'; }; // the Appearance tab's colour
var styleFn = function () { return 'vertical'; };
var setTimer = setTimeout;
var arcOn = false;         // the sound goes out over ARC with the setting on
var tvOnly = false;        // the sound goes to the TV's own speakers, with theirs on
var active = '';           // whose level is drawn: 'arc', 'tv' or '' for none
var keySeenFn = function () { return true; }; // volume keys are known to reach the sound system (lib/speakerbar.js)
var heard = false;         // a level has come since then with keys logged, and LG's bar is hidden
var installed = false;
var installing = false;
var installTries = 0;
var busyTries = 0;
var timer = null;
var page = null;           // the response the page with its window up is listening on
var takesKeys = false;     // the window took a key it was set not to, so it is not kept up
var opened = 0;            // windows opened since a page last connected
var tvOn = true;
var picture = true;        // on, with its picture and no screen saver
// Counts the levels: one launched and also sent on the connection is drawn once, and never after a later one.
var seq = 0;
var lastParams = null;

function markerFile(dir) {
  return path.join(dir || stateDir || '.', MARKER);
}

function hidden(dir) {
  try { return fs.existsSync(markerFile(dir)); } catch (e) { return false; }
}

// LG's bar off: marked first, so a server killed before the answer still puts it back.
function hideLgBar() {
  try { fs.writeFileSync(markerFile(), ''); } catch (e) { return; }
  var configs = {};
  configs[OSD_KEY] = false;
  lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function () {});
}

/*
 * LG's bar back, where the marker in dir says it was hidden: at the server's
 * start after one that was killed, and before uninstalling, which has its own
 * luna call and never started this module. cb(ok).
 */
function restoreLgBar(luna, dir, cb) {
  cb = cb || function () {};
  if (!hidden(dir)) return cb(true);
  if (!luna) return cb(false);
  var configs = {};
  configs[OSD_KEY] = true;
  luna('com.webos.service.config/setConfigs', { configs: configs }, function (r) {
    var ok = !!(r && r.returnValue);
    // Hidden again while this was being answered: the marker is the later one's.
    if (ok && !(heard && lunaFn === luna)) { try { fs.unlinkSync(markerFile(dir)); } catch (e) {} }
    cb(ok);
  });
}

function showLgBar(cb) {
  restoreLgBar(lunaFn, stateDir, cb);
}

/*
 * The window opened ahead of the first key, drawing nothing. Not while the
 * picture is off or a screen saver shows, which a launch could end. seq is the
 * last level's, so that attach's copy of it is not drawn. Only loaded, with no
 * window, then, where volume keys may not reach the sound system, where the
 * window takes keys, and where no page connects.
 */
function open() {
  timer = null;
  if (!active || !installed || !onFn() || !tvOn || page) return;
  if (!picture || takesKeys || !keysReach() || opened >= OPEN_TRIES) {
    return lunaFn('com.webos.applicationManager/launch', { id: APP, preload: 'full' }, function () {});
  }
  opened++;
  lunaFn('com.webos.applicationManager/launch', { id: APP, params: { glasshouse: 'osd', what: 'volume', ready: true, seq: seq } }, function () {});
  openIn(OPEN_AGAIN_MS);
}

function openIn(ms) {
  clearTimeout(timer);
  timer = setTimer(open, ms);
  if (timer && timer.unref) timer.unref();
}

/*
 * The bar's app put on the TV where it is not. As the server starts, it
 * brings its other apps up to date one at a time, and the installer answers
 * busy meanwhile (ok false): that is waited out without counting as a try, or
 * the bar was given up before the installer was free and came back only when
 * the setting was switched off and on again. The wait has a limit of its own,
 * BUSY_TRIES, so an installer that never frees up is not asked for ever.
 */
function ensureApp() {
  if (installed || installing || !installFn) return;
  installing = true;
  installFn('status', function (s) {
    if (s && s.installed) return done(true);
    if (s && s.supported === false) return done(false, true);
    if (!s || s.ok === false) return done(false, false, true);
    installFn('install', function (r) { done(!!(r && r.ok), false, !!(r && r.ok === false && r.error && !r.refreshed && /progress|busy/i.test(r.error))); });
  });
  function done(ok, never, busy) {
    installing = false;
    installed = ok;
    if (ok) {
      installTries = 0;
      busyTries = 0;
      if (active) openIn(OPEN_AFTER_MS);
      return;
    }
    if (never) return console.log('volumeoverlay: the app cannot be put on this TV');
    if (!busy && ++installTries >= INSTALL_TRIES) return console.log('volumeoverlay: the app could not be put on the TV');
    if (busy && ++busyTries >= BUSY_TRIES) return console.log('volumeoverlay: the installer stayed busy for 10 minutes; the app was not put on the TV');
    var again = setTimer(function () { if (active) ensureApp(); }, INSTALL_RETRY_MS);
    if (again && again.unref) again.unref();
  }
}

// Whether the volume keys are known to move the level drawn: the TV's own always do.
function keysReach() {
  return active === 'tv' || keySeenFn();
}

// The window is up, or a launch was answered: with the TV's own level, LG's bar need show no more.
function windowWorks() {
  if (active !== 'tv' || heard) return;
  heard = true;
  hideLgBar();
}

/*
 * The sound started or stopped going out over ARC with the setting on
 * (lib/speakerbar.js): LG's bar is hidden for as long, and the app made ready.
 */
function following(on) {
  arcOn = !!on;
  follow();
}

// The same for the TV's own speakers (lib/tvvolume.js).
function followingTv(on) {
  tvOnly = !!on;
  follow();
}

// The two outputs are followed by a subscription each, so both can be on for a moment as the sound moves: ARC goes first.
function follow() {
  var now = arcOn ? 'arc' : tvOnly ? 'tv' : '';
  if (now === active) return;
  active = now;
  // The last output's level is not this one's.
  lastParams = null;
  if (!lunaFn) return;
  console.log('volumeoverlay: ' + (now === 'arc' ? 'following the sound system over ARC' : now ? 'following the TV\'s own speakers' : 'LG\'s volume bar back'));
  // The window is up already: only LG's bar changes.
  if (now === 'tv' && page) return windowWorks();
  heard = false;
  if (now) {
    // Left hidden by a server that was killed: back until it is hidden afresh.
    showLgBar();
    installTries = 0;
    busyTries = 0;
    ensureApp();
    if (installed) openIn(OPEN_AFTER_MS);
  } else {
    endPage();
    clearTimeout(timer);
    timer = null;
    showLgBar();
  }
}

// The page told to close its window.
function endPage() {
  if (!page) return;
  var res = page;
  page = null;
  res.end(CLOSE_EVENT);
  if (active) openIn(OPEN_AFTER_END_MS);
}

function sendLevel(res) {
  res.write('data: ' + JSON.stringify(lastParams) + '\n\n');
}

/*
 * The page, its window now up, listening for the next levels on res, an open
 * event stream. It is sent the last level at once: one shown while it was
 * connecting may still be on its way through LG's launcher.
 */
function attach(res) {
  if (!active || takesKeys || !tvOn) return res.end(CLOSE_EVENT);
  windowWorks();
  if (page) page.end();
  page = res;
  opened = 0;
  res.on('close', function () {
    if (page !== res) return;
    page = null;
    if (active) openIn(OPEN_AFTER_END_MS);
  });
  if (lastParams) sendLevel(res);
}

// The page's window took a key though it was set to take none.
function keyTaken() {
  if (takesKeys) return;
  takesKeys = true;
  console.log('volumeoverlay: the window takes the remote\'s keys on this TV; opened only for each change');
  endPage();
}

// The TV's power state, as LG names it (lib/names.js).
function powerChanged(raw) {
  var state = names.powerState(raw);
  var now = state === names.POWER_STATES.active || state === names.POWER_STATES.on;
  tvOn = state.systemOn;
  if (!tvOn) {
    if (active === 'tv') lastParams = null;
    endPage();
  }
  if (now === picture) return;
  picture = now;
  if (now && active) openIn(OPEN_AFTER_ON_MS);
}

// The sound system stopped answering: LG's bar is back until it does again.
function lost() {
  if (active === 'arc') restoreIfHeard();
}

function restoreIfHeard() {
  if (!heard) return;
  heard = false;
  if (lunaFn) showLgBar();
}

// A key the bar's window took, by its DOM key code, sent on to what is under it. cb({ ok }).
function passKey(domCode, cb) {
  cb = cb || function () {};
  var code = PASS_KEYS[domCode];
  if (!code || !lunaFn) return cb({ ok: false });
  var t = setTimer(function () {
    lunaFn('com.webos.service.networkinput/test/sendKeyCode', { keyCode: code }, function (r) { cb({ ok: !!(r && r.returnValue) }); });
  }, PASS_AFTER_MS);
  if (t && t.unref) t.unref();
}

// A sound system's level to draw, 0 to 100, muted or not. cb({ ok }).
function show(level, muted, cb) {
  draw('arc', level, muted, cb);
}

// The TV's own.
function showTv(level, muted, cb) {
  draw('tv', level, muted, cb);
}

function draw(whose, level, muted, cb) {
  cb = cb || function () {};
  if (active !== whose || !lunaFn || !onFn() || !(level >= 0)) return cb({ ok: false });
  // LG's bar is showing until then: a second one beside it, for the few presses
  // the sound system reports, only came and went (#2296).
  if (!heard && !keysReach()) return cb({ ok: false });
  // A launch while the TV is off, as Home Assistant sets its volume, could light the screen.
  if (whose === 'tv' && !tvOn) return cb({ ok: false });
  if (!heard && whose === 'arc') {
    heard = true;
    console.log('volumeoverlay: the sound system reports its level; LG\'s volume bar hidden');
    hideLgBar();
  }
  var params = { glasshouse: 'osd', what: 'volume', level: level, style: styleFn() };
  if (muted) params.muted = true;
  var tone = surfaceToneFn();
  if (tone === 'blue-grey') params.blueGrey = true;
  else if (tone === 'black') params.black = true;
  params.seq = ++seq;
  lastParams = params;
  if (page) {
    sendLevel(page);
    return cb({ ok: true });
  }
  if (opened >= OPEN_TRIES) opened = OPEN_TRIES - 1;
  // Tried even before the app is known to be there, as it usually is from before;
  // a launch it refuses has it put on the TV.
  launchFn('com.webos.applicationManager/launch', { id: APP, params: params }, function (r) {
    var ok = !!(r && r.returnValue);
    // A reply from the previous output must not change the current one's bar.
    if (whose !== active || lastParams !== params) return cb({ ok: ok });
    if (ok) { installed = true; windowWorks(); }
    else {
      installed = false;
      // Nothing draws the TV's own level: LG's bar does until the app is there.
      if (active === 'tv' && !page) restoreIfHeard();
      ensureApp();
    }
    cb({ ok: ok });
  });
  openIn(OPEN_AFTER_MS);
}

/*
 * opts.luna (call), opts.lunaUrgent (the same ahead of the queue),
 * opts.installApp(action, cb) the input bar app's install script,
 * opts.stateDir where the marker is kept, opts.on() whether the TV is on,
 * opts.keySeen() whether the TV logs the volume keys it sends the sound
 * system, opts.surfaceTone() the Appearance tab's colour, opts.setTimeout for
 * the tests.
 */
function init(opts) {
  opts = opts || {};
  clearTimeout(timer);
  timer = null;
  lunaFn = opts.luna || null;
  launchFn = opts.lunaUrgent || lunaFn;
  page = null;
  opened = 0;
  takesKeys = false;
  tvOn = true;
  picture = true;
  seq = 0;
  lastParams = null;
  installFn = opts.installApp || null;
  stateDir = opts.stateDir || null;
  onFn = typeof opts.on === 'function' ? opts.on : function () { return true; };
  keySeenFn = typeof opts.keySeen === 'function' ? opts.keySeen : function () { return true; };
  surfaceToneFn = typeof opts.surfaceTone === 'function' ? opts.surfaceTone : function () { return 'graphite'; };
  styleFn = typeof opts.style === 'function' ? opts.style : function () { return 'vertical'; };
  setTimer = opts.setTimeout || setTimeout;
  arcOn = false;
  tvOnly = false;
  active = '';
  heard = false;
  installed = false;
  installing = false;
  installTries = 0;
  busyTries = 0;
}

module.exports = {
  init: init,
  following: following,
  followingTv: followingTv,
  show: show,
  showTv: showTv,
  lost: lost,
  passKey: passKey,
  attach: attach,
  keyTaken: keyTaken,
  powerChanged: powerChanged,
  showLgBar: showLgBar,
  isActive: function () { return !!active; },
  restoreLgBar: restoreLgBar,
  hidden: hidden,
  APP: APP,
  OSD_KEY: OSD_KEY
};
