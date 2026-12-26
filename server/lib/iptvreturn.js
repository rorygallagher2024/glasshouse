'use strict';
/*
 * lib/iptvreturn.js - an app that closes going back to the Glasshouse IPTV
 * channel it was opened over
 *
 * Glasshouse IPTV is an app to the TV, not an input, so where an app that
 * closes goes back to the last input (lib/homebar syncLastApp), one opened
 * over a channel in it went to LG's Live TV or an HDMI input. The channel is
 * opened again instead, at once on the app's close: sam opens nothing itself
 * while another app is starting, so no input shows first (webOS 5 and 6,
 * lib/home.js appLifeEvent, which calls this with sam's events).
 *
 * An app may also leave without closing: YouTube on Back and Netflix stay
 * running, and sam opens the last input over them. So Glasshouse IPTV is the
 * TV's last input while such an app is in front (holdLastInput), and sam opens
 * it straight away. Netflix on Exit has sam open the last physical input right
 * after it: nothing in sam's events tells that from an input someone chose, so
 * its log line is read (samLaunchedAsLast) and the channel opened over it.
 *
 * Only an app opened straight from the channel, or from a launcher or bar
 * opened over it within LAUNCHER_MS, goes back to it, or one opened from
 * Glasshouse Home that soon after a channel played there. Glasshouse IPTV closed
 * by its viewer is left closed.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var allocBuffer = require('./util').allocBuffer;

// The player stops as its page is hidden, which can come before the app over it is in front.
var STOPPED_MS = 3000;
// A launcher in front longer than this and the channel is no longer what the app was opened over.
var LAUNCHER_MS = 60000;
// sam wrote its line 2 to 11 ms before the launch event (a C1, webOS 6.5.3).
var LINE_MS = 3000;
var LINE_TAIL = 64 * 1024;
// LG's own apps and Glasshouse's: an input opened from one, such as LG's Home Dashboard, was chosen there.
var CHOOSES_INPUTS = /^com\.(webos|palm|tvweb)\./;
var SAM_LAUNCH = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?)\d*Z .*?NL_APP_LAUNCH_BEGIN.*?(\{.*\})/;

var playingFn = function () { return null; };
var isPlayerFn = function (id) { return false; };
var isLauncherFn = function (id) { return false; };
var isInputFn = function (id) { return false; };
var now = Date.now;
var systemLog = '/var/log/messages';

var front = '';
var frontAt = 0;       // when it came there
var playerClosedAt = 0;   // when a player's app was last closed by its viewer
var channel = null;   // { app, id, at }: the channel left, the app that played it, and when
var over = '';        // the app opened over it

function forget() {
  channel = null;
  over = '';
}

// The channel on in the app left, up to when id was launched, startedAgo ms before (undefined where unknown).
function leftPlaying(startedAgo) {
  var p = isPlayerFn(front) ? playingFn() : null;
  // Closed since it came up: the player's word that it stopped may be late or lost.
  if (p && p.shownAgo > now() - playerClosedAt) p = null;
  var limit = startedAgo === undefined ? STOPPED_MS : startedAgo;
  // Glasshouse Home plays channels and is the launcher too: going back to its rows stops the channel
  // with no app change, and an app chosen there within a minute still opens over it.
  if (p && isLauncherFn(front) && p.stoppedAgo > limit) {
    // One that came on before Home did was not played here, though Glasshouse IPTV can tell of its stop only
    // after. Home's player may be up just before sam says Home is in front. A channel already remembered from the app before keeps that app.
    if (!(p.shownAgo < now() - frontAt + STOPPED_MS) || (channel && channel.id === p.id && now() - channel.at <= LAUNCHER_MS)) return null;
    limit = LAUNCHER_MS;
  }
  if (!p || p.stoppedAgo > limit) return null;
  return { app: front, id: p.id, at: now() - p.stoppedAgo };
}

// id came to the front. Overlays and the screen saver are left out by the caller.
function foreground(id, startedAgo) {
  if (!id || id === front) return;
  var left = leftPlaying(startedAgo), fromLauncher = isLauncherFn(front);
  front = id;
  frontAt = now();
  if (isInputFn(id) || (isPlayerFn(id) && !isLauncherFn(id))) return forget();
  if (left) channel = left;
  else if (!fromLauncher || over || (channel && now() - channel.at > LAUNCHER_MS)) forget();
  over = channel && !isLauncherFn(id) ? id : '';
}

// What Glasshouse IPTV is launched with to play the channel 'playlist:key'.
function playParams(id) {
  var cut = id.indexOf(':');
  return { glasshouse: 'play', pl: id.slice(0, cut), key: id.slice(cut + 1) };
}

/*
 * The app in front closed: the channel it was opened over, { app, params },
 * once, or null. starting: whether another app is starting. Glasshouse IPTV
 * closes itself for that one, often before it is in front (a C1, webOS 6.5.3:
 * 0.2 s after its launch, 0.9 s before), and has then not been left by its viewer.
 */
function closed(id, starting) {
  if (starting && id === front && isPlayerFn(id)) return null;
  if (isPlayerFn(id)) playerClosedAt = now();
  var back = channel && over === id ? channel : null;
  if (front === id) front = '';
  forget();
  if (!back) return null;
  return { app: back.app, params: playParams(back.id) };
}

// The app opened over a channel, while it is in front and has not closed: { app, from, params }, or null.
function waiting() {
  return channel && over && front === over ? { app: channel.app, from: over, params: playParams(channel.id) } : null;
}

/*
 * Whether sam itself just launched id, as the last input for an app that
 * left: true, false where someone chose it, or null where the log does not say.
 * from: the app being left, which may open the input itself as it closes
 * (Netflix and YouTube on a CX, webOS 5.6.2), with eim repeating that launch.
 */
function samLaunchedAsLast(id, from) {
  var text = '', m, last = null, previous = null, launch;
  try {
    var fd = fs.openSync(systemLog, 'r');
    try {
      var size = fs.fstatSync(fd).size, len = Math.min(size, LINE_TAIL);
      var buf = allocBuffer(len);
      fs.readSync(fd, buf, 0, len, size - len);
      text = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch (e) { return null; }
  // Line by line, from the start of each: a search over the whole text took seconds on a long line.
  text.split('\n').forEach(function (line) {
    m = SAM_LAUNCH.exec(line);
    if (!m) return;
    previous = last;
    last = m;
  });
  if (!last) return null;
  try { launch = JSON.parse(last[2]); } catch (e) { return null; }
  var ago = now() - Date.parse(last[1] + 'Z');
  if (launch.app_id !== id || !(Math.abs(ago) < LINE_MS)) return null;
  if (launch.caller_app_id === 'last_input_handler') return true;
  if (!from || CHOOSES_INPUTS.test(from)) return false;
  if (launch.caller_id !== 'com.webos.service.eim') return launch.caller_id === from;
  if (!previous) return false;
  try { launch = JSON.parse(previous[2]); } catch (e) { return false; }
  return launch.app_id === id && launch.caller_id === from && now() - Date.parse(previous[1] + 'Z') < LINE_MS;
}

/*
 * Glasshouse IPTV as the TV's last input (hold), or the one before it again.
 * eim takes an app that is no input of its own (a C1, webOS 6.5.3), and sets
 * the last input itself once an input is opened, which is then left alone.
 * So it is put back only RELEASE_MS after the app is no longer in front,
 * unless now: the TV going off starts on its last input. One call runs at a
 * time, and the last state asked for is the one reached.
 */
var RELEASE_MS = 1000;
var RELEASE_TRIES = 5;
var EIM = 'com.webos.service.eim/';
// Where neither eim nor anything seen names one: every TV has this.
var ANY_INPUT = { type: 'HDMI_1', appId: 'com.webos.app.hdmi1' };

var releaseMs = RELEASE_MS;
var releaseTimer = null;
var lunaFn = null;
var inputThereFn = function (appId) { return true; };
var held = false;     // null where not known
var wantHeld = false, busy = false;
var tries = 0, generation = 0;
var waiters = [];     // told once a release is done or given up
var markerFile = null;
var before = null;    // { type, appId }: the last input before Glasshouse IPTV

function holdLastInput(app, hold, now) {
  if (hold) {
    clearTimeout(releaseTimer);
    releaseTimer = null;
    return reach(app, true);
  }
  if (held === false && !wantHeld) return released();
  if (releaseTimer && !now) return;
  tries = RELEASE_TRIES;
  releaseSoon(app, now);
}

function releaseSoon(app, now) {
  clearTimeout(releaseTimer);
  releaseTimer = null;
  if (now) return reach(app, false);
  releaseTimer = setTimeout(function () {
    releaseTimer = null;
    reach(app, false);
  }, releaseMs);
  if (releaseTimer.unref) releaseTimer.unref();
}

function released() {
  waiters.splice(0).forEach(function (cb) { cb(); });
}

function reach(app, hold) {
  wantHeld = hold;
  if (busy || !lunaFn) return;
  if (held === hold) return hold ? undefined : released();
  busy = true;
  var asked = generation;
  setHeld(app, hold, asked, function (ok) {
    busy = false;
    held = ok ? hold : null;
    // Left to lib/homeinput meanwhile (leaveLastInput).
    if (asked !== generation && !wantHeld) {
      held = null;
      return released();
    }
    if (wantHeld !== hold) return reach(app, wantHeld);
    if (hold) return;
    if (ok || --tries <= 0) return released();
    releaseSoon(app, false);
  });
}

function setHeld(app, hold, asked, done) {
  lunaFn(EIM + 'getLastInput', {}, function (last) {
    if (!last || typeof last.lastSourceAppId !== 'string' || asked !== generation) return done(false);
    if ((last.lastSourceAppId === app) === hold) {
      mark(hold);
      return done(true);
    }
    if (hold) mark(true);
    if (hold) before = last.lastSourceId && last.lastSourceAppId ? { type: last.lastSourceId, appId: last.lastSourceAppId } : null;
    var to = hold ? { type: 'MVPD_IP', appId: app } : inputBefore(last);
    lunaFn(EIM + 'setLastInput', to, function (r) {
      var ok = !!(r && r.returnValue);
      if (ok && !hold) mark(false);
      if (!ok && !hold) before = null;
      if (!ok) console.error('iptvreturn: the TV would not make ' + to.appId + ' its last input');
      done(ok);
    });
  });
}

// The file beside the server saying there is one to put back, for the next start and tvwebctl.
function mark(on) {
  if (!markerFile) return;
  try {
    if (on) fs.writeFileSync(markerFile, '');
    else if (fs.existsSync(markerFile)) fs.unlinkSync(markerFile);
  } catch (e) { console.error('iptvreturn: could not ' + (on ? 'write ' : 'remove ') + markerFile + ': ' + e.message); }
}

function inputBefore(last) {
  if (before && inputThereFn(before.appId)) return before;
  return last.physicalLastSourceId && last.physicalLastSourceAppId
    ? { type: last.physicalLastSourceId, appId: last.physicalLastSourceAppId } : ANY_INPUT;
}

// The last input is about to be set by lib/homeinput as the TV goes off: nothing written over it.
function leaveLastInput() {
  clearTimeout(releaseTimer);
  releaseTimer = null;
  if (held === false && !wantHeld && !busy) return;
  generation++;
  wantHeld = false;
  tries = 0;
  held = null;
}

// Put back at once, cb() once done: Glasshouse is being removed.
function releaseLastInput(app, cb) {
  if (!lunaFn) return cb();
  waiters.push(cb);
  holdLastInput(app, false, true);
}

// Left as the last input by a server that stopped meanwhile.
function releaseLeftOver(app) {
  if (!markerFile || !fs.existsSync(markerFile)) return;
  held = null;
  before = null;
  holdLastInput(app, false);
}

/*
 * opts.playing(): { id: 'playlist:key', stoppedAgo } of the channel on full
 * screen, 0 ms ago while it is on, or the last one; opts.isPlayer(app),
 * opts.isLauncher(app), opts.isInput(app);
 * opts.now; opts.systemLog; opts.luna(uri, params, cb);
 * opts.inputThere(app): whether an input that was the last one still is there;
 * opts.releaseMs; opts.marker: the file for one to put back.
 */
function init(opts) {
  playingFn = opts.playing;
  isPlayerFn = opts.isPlayer;
  isLauncherFn = opts.isLauncher;
  isInputFn = opts.isInput;
  now = opts.now || Date.now;
  systemLog = opts.systemLog || '/var/log/messages';
  lunaFn = opts.luna || null;
  releaseMs = typeof opts.releaseMs === 'number' ? opts.releaseMs : RELEASE_MS;
  clearTimeout(releaseTimer);
  releaseTimer = null;
  markerFile = opts.marker || null;
  inputThereFn = opts.inputThere || function () { return true; };
  held = wantHeld = busy = false;
  tries = 0;
  generation++;
  waiters = [];
  before = null;
  front = '';
  frontAt = playerClosedAt = 0;
  forget();
}

module.exports = {
  init: init,
  foreground: foreground,
  closed: closed,
  waiting: waiting,
  samLaunchedAsLast: samLaunchedAsLast,
  holdLastInput: holdLastInput,
  leaveLastInput: leaveLastInput,
  releaseLastInput: releaseLastInput,
  releaseLeftOver: releaseLeftOver,
  // Nothing from before counts: the TV went off.
  forget: function () { frontAt = now(); forget(); }
};
