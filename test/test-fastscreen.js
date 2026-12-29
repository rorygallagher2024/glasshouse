/**
 * test/test-fastscreen.js - 120 frames a second (screen120Hz): only where the
 * driver is the one known, parts started again in standby only, and left off
 * after a freeze
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var fast = require('../server/lib/fastscreen');

// A clock of the test's own, so that a busy computer changes nothing.
var now = 0, timers = [];
global.setTimeout = function (fn, ms) { var t = { at: now + ms, fn: fn }; timers.push(t); return t; };
global.clearTimeout = function (t) { timers = timers.filter(function (x) { return x !== t; }); };
function pass(ms) {
  var end = now + ms;
  for (;;) {
    var due = timers.filter(function (t) { return t.at <= end; }).sort(function (a, b) { return a.at - b.at; })[0];
    if (!due) break;
    clearTimeout(due);
    now = due.at;
    due.fn();
  }
  now = end;
}

console.log('Running test-fastscreen.js ...');

var root = path.join(os.tmpdir(), 'fastscreen-' + process.pid + '-' + Date.now());
var run = path.join(root, 'run'), units = path.join(run, 'units'), script = path.join(root, 'webapp-mgr.sh'), state = path.join(root, 'screen-120hz.json');
var winScript = path.join(root, 'surface-manager.sh');
var westonIni = path.join(root, 'weston.ini');
var westonUserIni = path.join(root, 'user-weston.ini');
var windows = path.join(units, 'surface-manager-daemon.service.d', 'glasshouse-120hz.conf');
var pages = path.join(units, 'webapp-mgr.service.d', 'glasshouse-120hz.conf');
var runWestonIni = path.join(run, 'glasshouse-weston.ini');
var runWinScript = path.join(run, 'glasshouse-surface-manager.sh');
var WESTON_SH = '#!/bin/sh\nWESTON_INI_FILE="/var/luna/preferences/weston.ini"\nexec /usr/bin/surface-manager -c${WESTON_INI_FILE}\n';
var PELAGIA = '    NumberAnimation on elapsed { from: 0; to: 628.31853; duration: 628319; loops: Animation.Infinite }\n';
// number: what the driver divides by. refuses: fastscreen.py does not know the driver.
var calls = [], number = 2, refuses = false, restaged = 0;

function rm(d) {
  if (!fs.existsSync(d)) return;
  if (fs.statSync(d).isDirectory()) { fs.readdirSync(d).forEach(function (f) { rm(path.join(d, f)); }); fs.rmdirSync(d); } else fs.unlinkSync(d);
}
function fresh() {
  rm(root);
  fs.mkdirSync(root);
  fs.mkdirSync(run);
  fs.writeFileSync(script, '#!/bin/sh\nexport WAM_EXTRA_FLAGS=""\nexec wam $WAM_EXTRA_FLAGS\n');
  calls = [];
  number = 2;
  refuses = false;
  restaged = 0;
}
function start(setting, more) {
  var o = { setting: setting, stateDir: root, runDir: run, unitsDir: units, pagesScript: script,
    windowsScript: winScript, westonIni: westonIni, westonUserIni: westonUserIni, python: script, startId: 'one', onChanged: function () { restaged++; },
    startMs: 5, trialMs: 10000, standbyMs: 5, betweenMs: 5,
    exec: function (file, args, opts, cb) {
      var n = Number(args[1]);
      calls.push(file === 'systemctl' ? args.join(' ') : n ? 'number ' + n : 'look');
      if (file !== 'systemctl' && !refuses && n) number = n;
      setTimeout(function () {
        if (file === 'systemctl') return cb(null, '');
        cb(refuses ? new Error('another driver') : null, refuses ? '' : 'number ' + number + '\n');
      }, 1);
    } };
  Object.keys(more || {}).forEach(function (k) { o[k] = more[k]; });
  fast.init(o);
}
function kept() { try { return JSON.parse(fs.readFileSync(state, 'utf8')); } catch (e) { return {}; } }

var steps = [
  ['off, the driver is looked at and nothing is changed', function () { fresh(); start(false); }, function () {
    assert.deepEqual(calls, ['look']);
    assert.deepEqual(fast.status(), { offered: true, on: false, stopped: false, pending: '' });
    assert.strictEqual(fast.saver(PELAGIA), PELAGIA);
  }],
  ['a TV with another driver is not offered it', function () { fresh(); refuses = true; start(false); }, function () { assert.strictEqual(fast.status().offered, false); }],
  ['nor a 60 Hz panel, whose number is 1 already', function () { fresh(); number = 1; start(false); }, function () { assert.strictEqual(fast.status().offered, false); }],
  ['nor a TV without Python', function () { fresh(); start(false, { python: '/nowhere/python3' }); }, function () { assert.deepEqual(calls, []); assert.strictEqual(fast.status().offered, false); }],
  ['any other value is off', function () { fresh(); start('yes'); }, function () { assert.deepEqual(calls, ['look']); }],
  ['on, the number is changed on trial, and nothing is started again while the TV is on', function () {
    fresh(); start(true); fast.powerChanged('Active');
  }, function () {
    assert.deepEqual(calls, ['number 1']);
    assert.deepEqual(kept(), { trying: 'one' });
    var qml = fast.saver(PELAGIA);
    assert(/onFrameSwapped/.test(qml) && /% 628\.31853;/.test(qml) && !/NumberAnimation/.test(qml), qml);
  }],
  ['the window system is started again in standby, and once only', function () {
    fast.powerChanged('Active Standby');
  }, function () {
    assert.deepEqual(calls, ['number 1', 'daemon-reload', 'restart surface-manager-daemon.service']);
    assert(/QT_QPA_UPDATE_IDLE_TIME=0/.test(fs.readFileSync(windows, 'utf8')));
    assert(!fs.existsSync(pages));
    fast.powerChanged('Active'); fast.powerChanged('Active Standby');
  }],
  ['a second standby starts nothing again', function () {}, function () { assert.strictEqual(calls.length, 3); }],
  ['taken out, the number goes back', function () { calls = []; start(false); }, function () {
    assert.deepEqual(calls, ['number 2']);
    assert.deepEqual(kept(), {});
  }],
  ['a TV woken at once is left as it is', function () { fresh(); start(true, { standbyMs: 40 }); setTimeout(function () { fast.powerChanged('Active Standby'); fast.powerChanged('Active'); }, 20); }, function () {
    assert.deepEqual(calls, ['number 1']);
  }],
  ['a TV in standby before the number was changed is not missed', function () { fresh(); start(true, { startMs: 40 }); fast.powerChanged('Active Standby'); }, function () {
    assert.deepEqual(calls, ['number 1', 'daemon-reload', 'restart surface-manager-daemon.service']);
  }],
  ['with "all", the web engine follows the window system', function () {
    fresh(); start('all'); setTimeout(function () { fast.powerChanged('Active Standby'); }, 20);
  }, function () {
    assert.deepEqual(calls, ['number 1', 'daemon-reload', 'restart surface-manager-daemon.service', 'daemon-reload', 'restart webapp-mgr.service']);
    assert(/ExecStart=\nExecStart=.*glasshouse-webapp-mgr\.sh\n/.test(fs.readFileSync(pages, 'utf8')));
    assert(/WAM_EXTRA_FLAGS="--disable-frame-rate-limit"/.test(fs.readFileSync(path.join(run, 'glasshouse-webapp-mgr.sh'), 'utf8')));
  }],
  ['a start script that is not the one known is not used', function () {
    fresh(); fs.writeFileSync(script, '#!/bin/sh\nexec wam\n'); start('all'); setTimeout(function () { fast.powerChanged('Active Standby'); }, 20);
  }, function () { assert(!fs.existsSync(pages)); assert.strictEqual(calls.indexOf('restart webapp-mgr.service'), -1); }],
  ['a number that could not be changed starts nothing again', function () {
    fresh(); refuses = true; start(true); setTimeout(function () { fast.powerChanged('Active Standby'); fast.status(); }, 20);
  }, function () { assert.deepEqual(calls, ['number 1', 'look']); assert.deepEqual(kept(), {}); assert.strictEqual(fast.status().pending, 'failed'); }],
  ['the switch puts it on at once, and draws the screen saver again', function () {
    fresh(); start(false); setTimeout(function () { fast.set('all'); }, 40);
  }, function () {
    assert.deepEqual(calls, ['look', 'number 1']);
    assert.strictEqual(restaged, 1);
    assert.deepEqual(fast.status(), { offered: true, on: true, stopped: false, pending: 'standby' });
    fast.powerChanged('Active Standby');
  }],
  ['with nothing left to do after a standby', function () {}, function () { assert.strictEqual(fast.status().pending, ''); calls = []; fast.set(false); }],
  ['and off again, the rest waits for a restart of the TV', function () {}, function () {
    assert.deepEqual(calls, ['number 2']);
    assert.strictEqual(restaged, 2);
    assert.deepEqual(fast.status(), { offered: true, on: false, stopped: false, pending: 'restart' });
  }],
  ['a TV restarted while on trial is left alone', function () {
    fresh(); fs.writeFileSync(state, JSON.stringify({ trying: 'one' })); start(true, { startId: 'two' });
  }, function () {
    assert.deepEqual(calls, []);
    assert.deepEqual(kept(), { stopped: true });
    assert.strictEqual(fast.saver(PELAGIA), PELAGIA);
    assert.deepEqual(fast.status(), { offered: true, on: false, stopped: true, pending: '' });
    calls = [];
    start(true, { startId: 'three' });
  }],
  ['and stays so at the next start', function () {}, function () { assert.strictEqual(calls.indexOf('number 1'), -1); fast.set('all'); }],
  ['until it is switched on again', function () {}, function () { assert(calls.indexOf('number 1') !== -1); assert.strictEqual(fast.status().stopped, false); }],
  ['Glasshouse alone starting again is not a freeze', function () {
    fresh(); fs.writeFileSync(state, JSON.stringify({ trying: 'one' })); start(true);
  }, function () { assert.deepEqual(calls, ['number 1']); }],
  ['the trial ends once the TV has lived with it', function () { fresh(); start(true, { trialMs: 20 }); }, function () { assert.deepEqual(kept(), {}); }],
  ['on Weston, writes repaint-window=16 to a /run copy of weston.ini and restarts the compositor', function () {
    fresh();
    fs.writeFileSync(winScript, WESTON_SH);
    fs.writeFileSync(westonIni, '[core]\nidle-time=0\n\n[shell]\nname=starfish\n');
    start(true);
    setTimeout(function () { fast.powerChanged('Active Standby'); }, 20);
  }, function () {
    assert.deepEqual(calls, ['number 1', 'daemon-reload', 'restart surface-manager-daemon.service']);
    assert(!fs.existsSync(pages));
    var ini = fs.readFileSync(runWestonIni, 'utf8');
    assert.strictEqual(ini, '[core]\nrepaint-window=16\nidle-time=0\n\n[shell]\nname=starfish\n');
    var sh = fs.readFileSync(runWinScript, 'utf8');
    assert(sh.indexOf('WESTON_INI_FILE="' + runWestonIni + '"') !== -1, sh);
    assert((fs.statSync(runWinScript).mode & parseInt('100', 8)) !== 0);
    assert(/ExecStart=\nExecStart=.*glasshouse-surface-manager\.sh\n/.test(fs.readFileSync(windows, 'utf8')));
  }],
  ['on Weston, prefers the user weston.ini and replaces its repaint-window without touching it', function () {
    fresh();
    var userOrig = '[core]\nrepaint-window=7\ncustom=1\n\n[shell]\nname=starfish\n';
    fs.writeFileSync(winScript, WESTON_SH);
    fs.writeFileSync(westonIni, '[core]\nidle-time=0\n');
    fs.writeFileSync(westonUserIni, userOrig);
    start(true);
    setTimeout(function () { fast.powerChanged('Active Standby'); }, 20);
  }, function () {
    var ini = fs.readFileSync(runWestonIni, 'utf8');
    assert.strictEqual(ini, '[core]\nrepaint-window=16\ncustom=1\n\n[shell]\nname=starfish\n');
    assert.strictEqual(ini.match(/repaint-window=/g).length, 1);
    assert.strictEqual(fs.readFileSync(westonUserIni, 'utf8'), '[core]\nrepaint-window=7\ncustom=1\n\n[shell]\nname=starfish\n');
  }],
  ['on Weston, prepends a [core] section when weston.ini has none', function () {
    fresh();
    fs.writeFileSync(winScript, WESTON_SH);
    fs.writeFileSync(westonIni, '[shell]\nname=starfish\n');
    start(true);
    setTimeout(function () { fast.powerChanged('Active Standby'); }, 20);
  }, function () {
    assert.strictEqual(fs.readFileSync(runWestonIni, 'utf8'), '[core]\nrepaint-window=16\n[shell]\nname=starfish\n');
  }],
  ['on Weston with "all", the web engine follows the compositor', function () {
    fresh();
    fs.writeFileSync(winScript, WESTON_SH);
    fs.writeFileSync(westonIni, '[core]\nidle-time=0\n');
    start('all');
    setTimeout(function () { fast.powerChanged('Active Standby'); }, 20);
  }, function () {
    assert.deepEqual(calls, ['number 1', 'daemon-reload', 'restart surface-manager-daemon.service', 'daemon-reload', 'restart webapp-mgr.service']);
    assert(/ExecStart=\nExecStart=.*glasshouse-surface-manager\.sh\n/.test(fs.readFileSync(windows, 'utf8')));
    assert(/ExecStart=\nExecStart=.*glasshouse-webapp-mgr\.sh\n/.test(fs.readFileSync(pages, 'utf8')));
    assert(/WAM_EXTRA_FLAGS="--disable-frame-rate-limit"/.test(fs.readFileSync(path.join(run, 'glasshouse-webapp-mgr.sh'), 'utf8')));
  }],
  ['on Weston, an unrecognized surface-manager.sh is not used', function () {
    fresh();
    fs.writeFileSync(winScript, '#!/bin/sh\nexec /usr/bin/surface-manager\n');
    fs.writeFileSync(westonIni, '[core]\nidle-time=0\n');
    start('all');
    setTimeout(function () { fast.powerChanged('Active Standby'); }, 20);
  }, function () {
    assert(!fs.existsSync(windows));
    assert(!fs.existsSync(pages));
    assert.strictEqual(calls.indexOf('restart surface-manager-daemon.service'), -1);
    assert.strictEqual(calls.indexOf('restart webapp-mgr.service'), -1);
  }]
];

steps.forEach(function (step) {
  step[1]();
  pass(120);
  step[2]();
  console.log('  ✓ ' + step[0]);
});
['pelagia', 'tesseract', 'fireworks'].forEach(function (id) {
  var qml = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'screensavers', id, 'main.qml'), 'utf8');
  assert(/onFrameSwapped/.test(fast.saver(qml)), id + ' is moved on every picture');
});
console.log('  ✓ the screen savers it is for are changed');
fast.init({ setting: false, stateDir: root, runDir: run, unitsDir: units, exec: function () {} });
rm(root);
console.log('test-fastscreen.js passed');
