/*
 * lib/iptvstart.js - Start on Glasshouse IPTV: the TV opens Glasshouse IPTV
 * when it is switched on, with Glasshouse Home on or off
 *
 * The TV starts on its last input, and an app can be one (lib/homeinput). The
 * same input's app that opens Glasshouse Home opens Glasshouse IPTV here
 * (open, asked for through home.js openFromInput).
 *
 * It is the last input only while the TV is off. Left as the last input while
 * the TV is on, the TV would open it again each time an app closes, wherever
 * an app that closes goes back to the last input (webOS 4, and Glasshouse Bar
 * on any version), and it would open IPTV again. So the last physical input is
 * put back once IPTV is in front, or settleMs after the TV is on where
 * something else opened. Not sooner: opening the input's app makes it the last
 * input, and the TV brought its page to the front after the launch of IPTV
 * was answered (a C1, webOS 6.5.3). It is put back again checkMs later. Where
 * it could not be, an ask that comes as IPTV is left opens the last physical
 * input instead.
 *
 * start.js, beside the input's page, names what the page opens by itself
 * where the server does not answer in time: slow to start, stopped, or gone
 * along with root.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');

var LIVE_TV = 'com.webos.app.livetv';
var IPTV_APP = 'com.tvweb.iptv';
var SETTLE_MS = 30000;
var CHECK_MS = 3000;
// An ask this soon after the last is the page still in front while IPTV opens.
var OPENING_MS = 5000;
// An input asking this soon after IPTV was in front was opened by the TV as IPTV closed.
var LEFT_MS = 10000;
/*
 * An ask older than this is one the page has given up on (after 2 s): a server
 * held up for over a minute found them all waiting, and opened IPTV over what
 * the page had opened itself.
 */
var STALE_MS = 3000;
// A restart of the TV asked for and not come by then is not coming.
var RESTART_MS = 60000;
// How often the TV is asked for its power state while the page asks in standby.
var POWER_READ_MS = 10000;

/** @type {typeof import('./homeinput') | null} */
var input = null;
var launchFn = function (id, params, cb) { cb({ ok: false }); };
var wantedFn = function () { return false; };
var installedFn = function (cb) { cb(null); };
var readPowerFn = function (cb) { cb(null); };
var pageDir = null;
var settleMs = SETTLE_MS;
var openingMs = OPENING_MS;
var checkMs = CHECK_MS;
var restartMs = RESTART_MS;
var now = Date.now;

var tvOn = true;           // on, the picture off or not; not in standby
var powerReadAt = 0;
var readOff = false;       // whether that read said standby
var openedAt = 0;          // since the TV was last switched on, or 0
var seen = false;          // IPTV has been in front since
var leftAt = 0;            // when IPTV was last left with the TV on
var front = '';
var pageShown = false;     // the input's page has been in front, so it is the last input
var timer = null;
var checkTimer = null;
var restartTimer = null;   // set while the TV is about to restart

function fallbackApp() { return input.physicalApp() || LIVE_TV; }

// What the input's page opens where the server does not answer, or no file with Start on Glasshouse IPTV off.
function writePage() {
  if (!pageDir) return;
  var file = path.join(pageDir, 'start.js');
  try {
    if (!wantedFn()) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return;
    }
    if (!fs.existsSync(path.join(pageDir, 'index.html'))) return;
    var text = 'window.glasshouseStart = ' + JSON.stringify({ fallback: fallbackApp() }) + ';\n';
    var had = null;
    try { had = fs.readFileSync(file, 'utf8'); } catch (e) { /* not written yet */ }
    if (had === text) return;
    fs.writeFileSync(file + '.new', text);
    // Readable by the TV's web user whatever the umask.
    fs.chmodSync(file + '.new', 420); // 0644
    fs.renameSync(file + '.new', file);
  } catch (e) { console.error('iptvstart: could not write ' + file + ': ' + e.message); }
}

function release() {
  // The TV starts on the last input after a restart as well.
  if (restartTimer) return;
  input.restoreLast(function (ok) {
    if (!ok) console.error('iptvstart: the last input could not be put back');
    // Switched off or restarting meanwhile.
    if ((!tvOn || restartTimer) && wantedFn()) return input.keepLast(writePage);
    writePage();
  });
}

// The last physical input put back in a while, unless the input's page is still waiting in front.
function settle() {
  clearTimeout(timer);
  timer = setTimeout(function () {
    timer = null;
    if (wantedFn() && tvOn && input.added() && front !== input.APP) release();
  }, settleMs);
  if (timer.unref) timer.unref();
}

// The input was added or taken away.
function synced() {
  writePage();
  if (!wantedFn()) return;
  if (!tvOn) return input.keepLast(writePage);
  settle();
  // Adding the input can have made it the last one.
  pageShown = true;
  if (front) foreground(front);
}

// On or in standby. The picture switched off alone is neither: IPTV is still in front.
function power(on) {
  if (on === tvOn) return;
  tvOn = on;
  if (on) {
    if (wantedFn()) settle();
    return;
  }
  clearTimeout(timer);
  timer = null;
  clearTimeout(checkTimer);
  checkTimer = null;
  openedAt = 0;
  leftAt = 0;
  // The last physical input is read on the way.
  if (wantedFn() && input.added()) input.keepLast(writePage);
}

// The TV is about to restart, its last input made this one by the caller: not put back before then.
function restarting() {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(function () {
    restartTimer = null;
    if (tvOn && wantedFn()) settle();
  }, restartMs);
  if (restartTimer.unref) restartTimer.unref();
}

function foreground(id) {
  if (front === IPTV_APP && id !== IPTV_APP && tvOn) leftAt = now();
  front = id;
  if (id === IPTV_APP && openedAt) seen = true;
  if (id === input.APP) pageShown = true;
  if (!tvOn || !wantedFn() || !id || id === input.APP) return;
  // At a switch-on something else can be in front for a moment first, so only IPTV or an app after the page.
  if (!pageShown && !(id === IPTV_APP && openedAt)) return;
  pageShown = false;
  releaseAndCheck();
}

function releaseAndCheck() {
  release();
  clearTimeout(checkTimer);
  checkTimer = setTimeout(function () {
    checkTimer = null;
    if (tvOn && wantedFn() && front !== input.APP) release();
  }, checkMs);
  if (checkTimer.unref) checkTimer.unref();
}

// Not before IPTV was in front: it can be slow to open, and still be named there from before standby.
// With no physical input known none was put back, so every later ask can be the TV's own.
function justLeft() {
  return openedAt > 0 && seen && (!input.physicalApp() || front === IPTV_APP || (leftAt > 0 && now() - leftAt < LEFT_MS));
}

// The TV's own answer, as a change of its power state can be missed.
function askedInStandby(cb) {
  // With no answer from the TV the page keeps to its own time limit.
  function wait() { cb(readOff ? { ok: true, wait: true, asleep: true } : { ok: true, wait: true }); }
  if (powerReadAt && now() - powerReadAt < POWER_READ_MS) return wait();
  powerReadAt = now();
  readPowerFn(function (on) {
    readOff = on === false;
    if (on !== true) return wait();
    power(true);
    open(cb);
  });
}

// The input's page asks, at askedAt by the TV's clock. cb({ ok, wait, asleep, opened }), as home.js openFromInput.
function open(cb, askedAt) {
  if (typeof askedAt === 'number' && now() - askedAt > STALE_MS) return cb({ ok: true, wait: true });
  // The TV can open its last input on the way into standby.
  if (!tvOn) return askedInStandby(cb);
  if (openedAt && now() - openedAt < openingMs) return cb({ ok: true, wait: true });
  if (justLeft()) return openFallback('Glasshouse IPTV was just left', cb);
  // Before the answer: the page can ask twice at once, as it loads and as it is shown.
  var before = openedAt;
  openedAt = now();
  seen = false;
  leftAt = 0;
  launchFn(IPTV_APP, null, function (r) {
    if (!r || !r.ok) {
      openedAt = before;
      return refused(cb);
    }
    console.log('iptvstart: opened Glasshouse IPTV');
    // Again as it comes to the front (foreground).
    releaseAndCheck();
    cb({ ok: true, opened: true });
  });
}

// Tried again, unless the app is no longer on the TV.
function refused(cb) {
  installedFn(function (installed) {
    if (installed === false) return openFallback('Glasshouse IPTV is not on the TV', cb);
    cb({ ok: true, wait: true });
  });
}

function openFallback(why, cb) {
  var id = fallbackApp();
  launchFn(id, null, function (r) {
    if (!r || !r.ok) return cb({ ok: true, wait: true });
    console.log('iptvstart: ' + why + '; opened ' + id);
    releaseAndCheck();
    cb({ ok: true, opened: true });
  });
}

/*
 * opts.input: lib/homeinput; opts.launch(id, params, cb); opts.wanted():
 * Start on Glasshouse IPTV is on and in use; opts.installed(cb): whether IPTV's
 * app is on the TV, null where unknown; opts.readPower(cb): whether the TV is
 * on, read now; opts.pageDir: the input's app on the TV.
 */
function init(opts) {
  clearTimeout(timer);
  clearTimeout(checkTimer);
  clearTimeout(restartTimer);
  timer = checkTimer = restartTimer = null;
  pageShown = false;
  input = opts.input;
  launchFn = opts.launch;
  wantedFn = opts.wanted;
  installedFn = opts.installed;
  readPowerFn = opts.readPower;
  pageDir = opts.pageDir || null;
  settleMs = typeof opts.settleMs === 'number' ? opts.settleMs : SETTLE_MS;
  openingMs = typeof opts.openingMs === 'number' ? opts.openingMs : OPENING_MS;
  checkMs = typeof opts.checkMs === 'number' ? opts.checkMs : CHECK_MS;
  restartMs = typeof opts.restartMs === 'number' ? opts.restartMs : RESTART_MS;
  now = opts.now || Date.now;
  tvOn = true;
  powerReadAt = 0;
  readOff = false;
  seen = false;
  openedAt = 0;
  leftAt = 0;
  front = '';
}

module.exports = { init: init, synced: synced, power: power, restarting: restarting, foreground: foreground, open: open };
