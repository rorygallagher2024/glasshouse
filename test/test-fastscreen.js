/**
 * test/test-fastscreen.js - 120 frames a second (screen120Hz): only where it
 * was tried, parts started again in standby only, and left off after a freeze
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var fast = require('../server/lib/fastscreen');

console.log('Running test-fastscreen.js ...');

var root = path.join(os.tmpdir(), 'fastscreen-' + process.pid + '-' + Date.now());
var run = path.join(root, 'run'), units = path.join(run, 'units'), script = path.join(root, 'webapp-mgr.sh'), state = path.join(root, 'screen-120hz.json');
var KNOWN = Object.keys(fast.KERNELS)[0];
var windows = path.join(units, 'surface-manager-daemon.service.d', 'glasshouse-120hz.conf');
var pages = path.join(units, 'webapp-mgr.service.d', 'glasshouse-120hz.conf');
var PELAGIA = '    NumberAnimation on elapsed { from: 0; to: 628.31853; duration: 628319; loops: Animation.Infinite }\n';
var calls = [], answer = 'ok\n';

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
  answer = 'ok\n';
}
function start(setting, more) {
  var o = { setting: setting, stateDir: root, runDir: run, unitsDir: units, pagesScript: script, python: script, release: KNOWN, startId: 'one',
    startMs: 5, trialMs: 10000, standbyMs: 5, betweenMs: 5,
    exec: function (file, args, opts, cb) {
      calls.push(file === 'systemctl' ? args.join(' ') : 'number ' + args[args.length - 1]);
      setTimeout(function () { cb(null, file === 'systemctl' ? '' : answer); }, 1);
    } };
  Object.keys(more || {}).forEach(function (k) { o[k] = more[k]; });
  fast.init(o);
}
function kept() { try { return JSON.parse(fs.readFileSync(state, 'utf8')); } catch (e) { return {}; } }

var steps = [
  ['off, nothing is run or changed', function () { fresh(); start(false); }, function () {
    assert.deepEqual(calls, []);
    assert.strictEqual(fast.saver(PELAGIA), PELAGIA);
  }],
  ['another kernel is left alone', function () { fresh(); start(true, { release: '4.4.84-1' }); }, function () {
    assert.deepEqual(calls, []);
    assert.strictEqual(fast.saver(PELAGIA), PELAGIA);
  }],
  ['any other value is off', function () { fresh(); start('yes'); }, function () { assert.deepEqual(calls, []); }],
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
    fresh(); answer = 'not kept\n'; start(true); setTimeout(function () { fast.powerChanged('Active Standby'); }, 20);
  }, function () { assert.deepEqual(calls, ['number 1']); assert.deepEqual(kept(), {}); }],
  ['a TV restarted while on trial is left alone', function () {
    fresh(); fs.writeFileSync(state, JSON.stringify({ trying: 'one' })); start(true, { startId: 'two' });
  }, function () {
    assert.deepEqual(calls, []);
    assert.deepEqual(kept(), { stopped: true });
    assert.strictEqual(fast.saver(PELAGIA), PELAGIA);
    start(true, { startId: 'three' });
  }],
  ['and stays so at the next start', function () {}, function () { assert.deepEqual(calls, []); start(false); }],
  ['until the setting was taken out', function () { start(true, { startId: 'three' }); }, function () { assert.deepEqual(calls, ['number 1']); }],
  ['Glasshouse alone starting again is not a freeze', function () {
    fresh(); fs.writeFileSync(state, JSON.stringify({ trying: 'one' })); start(true);
  }, function () { assert.deepEqual(calls, ['number 1']); }],
  ['the trial ends once the TV has lived with it', function () { fresh(); start(true, { trialMs: 20 }); }, function () { assert.deepEqual(kept(), {}); }]
];

(function next(i) {
  if (i === steps.length) {
    ['pelagia', 'tesseract', 'fireworks'].forEach(function (id) {
      var qml = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'screensavers', id, 'main.qml'), 'utf8');
      assert(/onFrameSwapped/.test(fast.saver(qml)), id + ' is moved on every picture');
    });
    console.log('  ✓ the screen savers it is for are changed');
    fast.init({ setting: false, stateDir: root, runDir: run, unitsDir: units, exec: function () {} });
    rm(root);
    console.log('test-fastscreen.js passed');
    return process.exit(0);
  }
  steps[i][1]();
  setTimeout(function () { steps[i][2](); console.log('  ✓ ' + steps[i][0]); next(i + 1); }, 120);
})(0);
