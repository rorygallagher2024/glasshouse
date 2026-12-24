/*
 * lib/fastscreen.js - 120 frames a second on a 120 Hz panel ("screen120Hz")
 *
 * LG's graphics driver shows a new picture of the menus, pages and screen
 * savers on every second refresh of a 120 Hz panel only. The number it divides
 * by is in the running kernel's memory and nowhere else, so that is where it is
 * changed. See "The refresh rate of pages and menus" in TV-RESEARCH.md.
 *
 * Off unless config.json says so, and not offered anywhere:
 *   "screen120Hz": true   screen savers and the TV's own menus
 *   "screen120Hz": "all"  pages too, with the radio visual among them. The web
 *                         engine then draws every app as fast as it can.
 *
 * Nothing here outlives a restart of the TV: the number is in memory, and the
 * rest in /run. The window system and the web engine have to be started again
 * for the full rate, which closes what is on the screen, so that waits until
 * the TV is in standby.
 *
 * A TV that is restarted soon after a change had probably stopped. That is
 * noted before each change, and the next start leaves everything alone until
 * the setting has been taken out once.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var os = require('os');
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

/*
 * The kernels this was tried on, by release: where the driver keeps the number
 * and its count of refreshes, with one function's address to know the build by.
 */
var KERNELS = {
  // OLED42C24LA, webOS 9.2.2.
  '5.4.268-320': { sync: 'ffffffc0109b41e0', code: 'ffffffc010088000', divider: 'ffffffc0122f0df0', count: 'ffffffc0126947c8' }
};

// Prints "ok" once the number is as asked. Nothing is written unless all of it is as expected.
var SCRIPT = [
  'import mmap, os, struct, sys, time',
  'sync, code, divider, count = [int(a, 16) for a in sys.argv[1:5]]',
  'want = int(sys.argv[5])',
  'names = [l.split() for l in open("/proc/kallsyms")]',
  'if [int(n[0], 16) for n in names if len(n) == 3 and n[2] == "FBDEV_SyncWithVsync"] != [sync]:',
  '    sys.exit("another kernel")',
  'parts = dict((l.strip().split(" : ")[1], [int(a, 16) for a in l.strip().split(" : ")[0].split("-")]) for l in open("/proc/iomem"))',
  'base = parts["Kernel code"][0]',
  'low, high = parts["Kernel data"]',
  'place = divider - code + base',
  'if not (low <= place <= high - 4) or place & 3:',
  '    sys.exit("not in the kernel\'s data")',
  'fd = os.open("/dev/mem", os.O_RDWR)',
  'def page(a, prot):',
  '    p = a - code + base',
  '    return mmap.mmap(fd, 4096, mmap.MAP_SHARED, prot, offset=p & ~4095), p & 4095',
  'm, at = page(divider, mmap.PROT_READ | mmap.PROT_WRITE)',
  'c, cat = page(count, mmap.PROT_READ)',
  'read = lambda m, o: struct.unpack("<I", m[o:o + 4])[0]',
  'if read(m, at) not in (1, 2):',
  '    sys.exit("the number is neither 1 nor 2")',
  'if read(m, at) != want:',
  '    first = read(c, cat)',
  '    time.sleep(1)',
  '    if not 45 <= read(c, cat) - first <= 130:',
  '        sys.exit("the refreshes are not counted there")',
  '    memoryview(m).cast("I")[at // 4] = want',
  'print("ok" if read(m, at) == want else "not kept")'
].join('\n');

var WINDOWS = 'surface-manager-daemon.service';
var PAGES = 'webapp-mgr.service';
var FLAG = '--disable-frame-rate-limit';

var level = 0;
var kernel = null;
var dirs = {};
var times = {};
var execFn = execFile;
var startId = '';
var saved = {};
var applied = false;
var restarting = false;
var inStandby = false;
var startTimer = null;
var trialTimer = null;
var standbyTimer = null;

function stateFile() { return path.join(dirs.state, STATE_FILE); }
function dropIn(service) { return path.join(dirs.units, service + '.d', 'glasshouse-120hz.conf'); }
function startScript() { return path.join(dirs.run, 'glasshouse-webapp-mgr.sh'); }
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

function setDivider(n, cb) {
  execFn(PYTHON, ['-c', SCRIPT, kernel.sync, kernel.code, kernel.divider, kernel.count, String(n)], { timeout: 15000 }, function (err, out) {
    if (!err && String(out).trim() === 'ok') return cb(true);
    console.error('120hz: not changed: ' + (err ? String(err.message).trim().split('\n').pop() : String(out).trim()));
    cb(false);
  });
}

function begin() {
  if (!onTrial()) return;
  setDivider(1, function (ok) {
    applied = ok;
    if (!ok) { clearTimeout(trialTimer); save({}); return; }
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

function restartWindows(cb) {
  if (windowsReady()) return cb(true);
  writeDropIn(WINDOWS, '[Service]\nEnvironment=QT_QPA_UPDATE_IDLE_TIME=0\n');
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

function init(opts) {
  opts = opts || {};
  clearTimeout(startTimer);
  clearTimeout(trialTimer);
  clearTimeout(standbyTimer);
  dirs = {
    state: opts.stateDir || '/var/lib/tvweb',
    run: opts.runDir || '/run',
    units: opts.unitsDir || '/run/systemd/system',
    pagesScript: opts.pagesScript || '/etc/systemd/system/scripts/webapp-mgr.sh'
  };
  times = {
    start: opts.startMs === undefined ? START_MS : opts.startMs,
    trial: opts.trialMs === undefined ? TRIAL_MS : opts.trialMs,
    standby: opts.standbyMs === undefined ? STANDBY_MS : opts.standbyMs,
    between: opts.betweenMs === undefined ? BETWEEN_MS : opts.betweenMs
  };
  execFn = opts.exec || execFile;
  startId = opts.startId || util.tvStartId();
  applied = false;
  restarting = false;
  inStandby = false;
  kernel = null;
  level = opts.setting === true ? 1 : opts.setting === 'all' ? 2 : 0;
  saved = util.readJson(stateFile(), null) || {};
  if (!level) {
    if (Object.keys(saved).length) save({});
    // Switched off since: the number goes back now, the rest as the TV restarts.
    kernel = util.existsQuiet(changedFile()) && KERNELS[opts.release || os.release()] || null;
    if (kernel) {
      setDivider(2, function (ok) {
        if (!ok) return;
        util.unlinkQuiet(changedFile());
        console.log('120hz: off' + (windowsReady() ? '; restart the TV to put the rest back' : ''));
      });
    }
    return;
  }
  if (saved.trying && !util.sameTvStart(saved.trying, startId)) save({ stopped: true });
  if (saved.stopped) {
    level = 0;
    console.error('120hz: left off, as the TV was restarted soon after it was last switched on. To try again, take screen120Hz out of config.json, start Glasshouse, and put it back.');
    return;
  }
  var release = opts.release || os.release();
  kernel = KERNELS[release] || null;
  if (!kernel || !util.existsQuiet(opts.python || PYTHON)) {
    level = 0;
    console.error('120hz: not known for this TV (kernel ' + release + ')');
    return;
  }
  startTimer = keep(setTimeout(begin, times.start));
}

module.exports = {
  init: init,
  powerChanged: powerChanged,
  saver: saver,
  KERNELS: KERNELS
};
