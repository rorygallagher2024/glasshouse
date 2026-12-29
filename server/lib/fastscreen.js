/*
 * lib/fastscreen.js - 120 frames a second on a 120 Hz panel ("screen120Hz")
 *
 * LG's graphics driver shows a new picture of the menus, pages and screen
 * savers on every second refresh of a 120 Hz panel only. The number it divides
 * by is in the running kernel's memory and nowhere else, so that is where it is
 * changed. See "The refresh rate of pages and menus" in TV-RESEARCH.md.
 *
 * Off unless chosen, with the switch on the Server tab or in config.json:
 *   "screen120Hz": "all"  pages, screen savers and the TV's own menus. The web
 *                         engine then draws every app as fast as it can.
 *   "screen120Hz": true   without the pages, and with the web engine as it was
 *
 * Offered only where fastscreen.py knows the driver by its own instructions.
 *
 * Nothing here outlives a restart of the TV: the number is in memory, and the
 * rest in /run. The window system and the web engine have to be started again
 * for the full rate, which closes what is on the screen, so that waits until
 * the TV is in standby.
 *
 * A TV that is restarted soon after a change had probably stopped. That is
 * noted before each change, and the next start leaves everything alone until it
 * is switched on again.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var execFile = require('./children').execFile;
var util = require('./util');

var STATE_FILE = 'screen-120hz.json';
var PYTHON = '/usr/bin/python3';
// Long enough after a start to take the setting out again.
var START_MS = 60000;
// A change the TV has lived with this long is no longer on trial.
var TRIAL_MS = 120000;
// LG's own work as the TV goes to standby is over by then.
var STANDBY_MS = 30000;
// Between the window system's start and the web engine's, which needs it.
var BETWEEN_MS = 8000;
// How often Qt's animations move a screen saver, too seldom for 120.
var MOVES = /^([ \t]*)NumberAnimation on elapsed \{ from: 0; to: ([0-9.]+); duration: \d+; loops: Animation\.Infinite \}$/m;

// Finds the number in the running kernel, and changes it. Nothing is written unless all of it is as expected.
var SCRIPT = path.join(__dirname, 'fastscreen.py');

var WINDOWS = 'surface-manager-daemon.service';
var PAGES = 'webapp-mgr.service';
var FLAG = '--disable-frame-rate-limit';
var WESTON_ANCHOR = 'WESTON_INI_FILE="/var/luna/preferences/weston.ini"';
// lg1kdrm reports 60 Hz modes, so Weston schedules each repaint at
// stamp + 16.67 ms - repaint-window; 16 leaves 7.67 ms per 120 Hz refresh
// while staying above its -1 ms late-frame skip threshold.
var REPAINT_WINDOW = 16;

var level = 0;
// What fastscreen.py found: the number as it is, 0 for a TV it is not for, null until it has been asked.
var found = null;
var asking = false;
var python = PYTHON;
var changed = function () {};
var dirs = {};
var times = {};
var execFn = execFile;
var startId = '';
var saved = {};
var applied = false;
var failed = false;
var restarting = false;
var inStandby = false;
var startTimer = null;
var trialTimer = null;
var standbyTimer = null;

function stateFile() { return path.join(dirs.state, STATE_FILE); }
function dropIn(service) { return path.join(dirs.units, service + '.d', 'glasshouse-120hz.conf'); }
function startScript() { return path.join(dirs.run, 'glasshouse-webapp-mgr.sh'); }
function windowsStartScript() { return path.join(dirs.run, 'glasshouse-surface-manager.sh'); }
function westonRunIni() { return path.join(dirs.run, 'glasshouse-weston.ini'); }
function isWeston() { return util.existsQuiet(dirs.westonIni) && util.existsQuiet(dirs.windowsScript); }
// Here once the number was changed, and gone with a restart of the TV as the number is.
function changedFile() { return path.join(dirs.run, 'glasshouse-120hz'); }
function keep(timer) { if (timer.unref) timer.unref(); return timer; }

function save(next) {
  saved = next;
  if (!Object.keys(next).length) { util.unlinkQuiet(stateFile()); return true; }
  try {
    util.writeJsonAtomic(stateFile(), next);
    // On the disk before the change it is about.
    var fd = fs.openSync(stateFile(), 'r');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    return true;
  } catch (e) {
    console.error('120hz: ' + e.message);
    return false;
  }
}

// Noted before a change, and taken back once the TV has lived with it.
function onTrial() {
  clearTimeout(trialTimer);
  if (!save({ trying: startId })) return false;
  trialTimer = keep(setTimeout(function () { save({}); }, times.trial));
  return true;
}

// n: 1 or 2, or 0 to read it. cb(the number), 0 where it was not found or not changed.
function divider(n, cb) {
  if (!util.existsQuiet(python)) { found = 0; return cb(0); }
  execFn(python, [SCRIPT].concat(n ? [String(n)] : []), { timeout: 15000 }, function (err, out) {
    var m = /^number ([12])\s*$/.exec(String(out || ''));
    var is = m ? Number(m[1]) : 0;
    if (n && is !== n) console.error('120hz: not changed: ' + (err ? String(err.message).trim().split('\n').pop() : String(out).trim()));
    // One read after a refusal is no worse than the one before it.
    if (!n || is) found = is;
    cb(n && is !== n ? 0 : is);
  });
}

function begin() {
  failed = false;
  if (!onTrial()) return;
  divider(1, function (is) {
    // Switched off again meanwhile.
    if (!level) return;
    applied = is === 1;
    failed = !applied;
    if (failed) { clearTimeout(trialTimer); save({}); return; }
    try { fs.writeFileSync(changedFile(), ''); } catch (e) { console.error('120hz: ' + e.message); }
    console.log('120hz: on for the menus and screen savers' + (ready() ? '' : ', at the full rate once the TV has been in standby'));
    waitInStandby();
  });
}

function windowsReady() { return util.existsQuiet(dropIn(WINDOWS)); }
function pagesReady() { return level < 2 || util.existsQuiet(dropIn(PAGES)); }
function ready() { return windowsReady() && pagesReady(); }

function systemctl(args, cb) {
  execFn('systemctl', args, { timeout: 30000 }, function (err) {
    if (err) console.error('120hz: systemctl ' + args.join(' ') + ': ' + String(err.message).trim().split('\n').pop());
    cb(!err);
  });
}

function writeDropIn(service, text) {
  util.mkdirp(path.dirname(dropIn(service)));
  fs.writeFileSync(dropIn(service), text);
}

function withRepaintWindow(ini, ms) {
  var text = String(ini || '');
  var lines = text.split('\n');
  var core = -1;
  var i;
  for (i = 0; i < lines.length; i++) {
    if (/^\s*\[core\]\s*$/.test(lines[i])) { core = i; break; }
  }
  if (core === -1) return '[core]\nrepaint-window=' + ms + '\n' + text;
  for (i = core + 1; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i])) break;
    if (/^\s*repaint-window\s*=/.test(lines[i])) {
      lines[i] = 'repaint-window=' + ms;
      return lines.join('\n');
    }
  }
  lines.splice(core + 1, 0, 'repaint-window=' + ms);
  return lines.join('\n');
}

function prepareWeston() {
  var script = fs.readFileSync(dirs.windowsScript, 'utf8');
  if (script.split(WESTON_ANCHOR).length !== 2) {
    console.error('120hz: LG\'s start script for the window system is not the one known');
    return false;
  }
  var srcIni = util.existsQuiet(dirs.westonUserIni) ? dirs.westonUserIni : dirs.westonIni;
  fs.writeFileSync(westonRunIni(), withRepaintWindow(fs.readFileSync(srcIni, 'utf8'), REPAINT_WINDOW));
  fs.writeFileSync(windowsStartScript(), script.replace(WESTON_ANCHOR, 'WESTON_INI_FILE="' + westonRunIni() + '"'));
  fs.chmodSync(windowsStartScript(), parseInt('755', 8));
  writeDropIn(WINDOWS, '[Service]\nExecStart=\nExecStart=' + windowsStartScript() + '\n');
  return true;
}

function restartWindows(cb) {
  if (windowsReady()) return cb(true);
  if (isWeston()) {
    if (!prepareWeston()) return cb(false);
  } else {
    writeDropIn(WINDOWS, '[Service]\nEnvironment=QT_QPA_UPDATE_IDLE_TIME=0\n');
  }
  systemctl(['daemon-reload'], function (ok) {
    if (!ok) return cb(false);
    systemctl(['restart', WINDOWS], cb);
  });
}

// LG's start script empties WAM_EXTRA_FLAGS itself, so a copy of it is run with the option in.
function restartPages(cb) {
  if (pagesReady()) return cb(true);
  var empty = 'export WAM_EXTRA_FLAGS=""';
  var script = fs.readFileSync(dirs.pagesScript, 'utf8');
  if (script.split(empty).length !== 2) { console.error('120hz: LG\'s start script for pages is not the one known'); return cb(false); }
  fs.writeFileSync(startScript(), script.replace(empty, 'export WAM_EXTRA_FLAGS="' + FLAG + '"'));
  fs.chmodSync(startScript(), parseInt('755', 8));
  writeDropIn(PAGES, '[Service]\nExecStart=\nExecStart=' + startScript() + '\n');
  systemctl(['daemon-reload'], function (ok) {
    if (!ok) return cb(false);
    systemctl(['restart', PAGES], cb);
  });
}

// The window system first: with the web engine first, no channel would play.
function restartBoth() {
  if (restarting || ready() || !onTrial()) return;
  restarting = true;
  var waited = windowsReady() ? 0 : times.between;
  function done(ok) {
    restarting = false;
    if (ok) console.log('120hz: the window system' + (level > 1 ? ' and the web engine were' : ' was') + ' started again in standby');
  }
  try {
    restartWindows(function (ok) {
      if (!ok || level < 2) return done(ok);
      keep(setTimeout(function () {
        try { restartPages(done); } catch (e) { console.error('120hz: ' + e.message); done(false); }
      }, waited));
    });
  } catch (e) { console.error('120hz: ' + e.message); done(false); }
}

// The TV's power state as it changes, and as first read at the server's start.
function powerChanged(state) {
  inStandby = state === 'Active Standby';
  waitInStandby();
}

// The TV may be in standby before the number is changed, or after.
function waitInStandby() {
  clearTimeout(standbyTimer);
  if (applied && inStandby) standbyTimer = keep(setTimeout(restartBoth, times.standby));
}

/*
 * A screen saver moved by the clock on every picture shown, for the one line
 * the built-in ones have for it. The timer starts it, and again if it stops.
 */
function saver(qml) {
  if (!level) return qml;
  return qml.replace(MOVES, function (line, indent, to) {
    return indent + 'property real began: Date.now()\n' +
      indent + 'onFrameSwapped: { elapsed = (Date.now() - began) / 1000 % ' + to + '; win.update() }\n' +
      indent + 'Timer { interval: 500; repeat: true; running: true; onTriggered: win.update() }';
  });
}

// Whether this TV has the driver: read once, a minute after the start or when the Server tab first asks.
function look() {
  if (found !== null || asking) return;
  asking = true;
  divider(0, function () { asking = false; });
}

/*
 * For the Server tab, with its other settings. A 60 Hz panel's number is 1
 * from the start, with nothing to gain. pending: what the full rate, or all of
 * it going back, still waits for.
 */
function status() {
  if (!dirs.run) return null;
  look();
  var ours = util.existsQuiet(changedFile());
  return {
    offered: level > 0 || !!saved.stopped || found === 2 || (found === 1 && ours),
    on: level > 0,
    stopped: !!saved.stopped,
    pending: level > 0 ? (failed ? 'failed' : ready() ? '' : 'standby') : ready() || windowsReady() ? 'restart' : ''
  };
}

function levelOf(setting) { return setting === true ? 1 : setting === 'all' ? 2 : 0; }

// The setting as just saved by the switch. A TV thought to have frozen is tried again.
function set(setting) {
  var was = level;
  clearTimeout(startTimer);
  level = levelOf(setting);
  if (level) {
    if (saved.stopped) save({});
    if (applied) waitInStandby(); else begin();
  } else putBack();
  if (!was !== !level) changed();
}

// Switched off: the number goes back now, the rest as the TV restarts.
function putBack() {
  clearTimeout(standbyTimer);
  clearTimeout(trialTimer);
  applied = false;
  if (Object.keys(saved).length) save({});
  if (!util.existsQuiet(changedFile())) return;
  divider(2, function (is) {
    if (is !== 2 || level) return;
    util.unlinkQuiet(changedFile());
    console.log('120hz: off' + (windowsReady() ? '; restart the TV to put the rest back' : ''));
  });
}

function init(opts) {
  opts = opts || {};
  clearTimeout(startTimer);
  clearTimeout(trialTimer);
  clearTimeout(standbyTimer);
  dirs = {
    state: opts.stateDir || '/var/lib/tvweb',
    run: opts.runDir || '/run',
    units: opts.unitsDir || '/run/systemd/system',
    pagesScript: opts.pagesScript || '/etc/systemd/system/scripts/webapp-mgr.sh',
    windowsScript: opts.windowsScript || '/usr/bin/surface-manager.sh',
    westonIni: opts.westonIni || '/usr/share/weston/weston.ini',
    westonUserIni: opts.westonUserIni || '/var/luna/preferences/weston.ini'
  };
  times = {
    start: opts.startMs === undefined ? START_MS : opts.startMs,
    trial: opts.trialMs === undefined ? TRIAL_MS : opts.trialMs,
    standby: opts.standbyMs === undefined ? STANDBY_MS : opts.standbyMs,
    between: opts.betweenMs === undefined ? BETWEEN_MS : opts.betweenMs
  };
  execFn = opts.exec || execFile;
  python = opts.python || PYTHON;
  // Has the screen saver written out again, as it is drawn another way.
  changed = opts.onChanged || function () {};
  startId = opts.startId || util.tvStartId();
  applied = false;
  failed = false;
  restarting = false;
  inStandby = false;
  found = null;
  asking = false;
  level = levelOf(opts.setting);
  saved = util.readJson(stateFile(), null) || {};
  if (!level) { startTimer = keep(setTimeout(look, times.start)); return putBack(); }
  if (saved.trying && !util.sameTvStart(saved.trying, startId)) save({ stopped: true });
  if (saved.stopped) {
    level = 0;
    console.error('120hz: left off, as the TV was restarted soon after it was last switched on. Switch it on again on the Server tab to try once more.');
    return;
  }
  startTimer = keep(setTimeout(begin, times.start));
}

module.exports = {
  init: init,
  powerChanged: powerChanged,
  saver: saver,
  set: set,
  status: status
};
