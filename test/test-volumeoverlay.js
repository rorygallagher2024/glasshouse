/**
 * test/test-volumeoverlay.js - a sound system's volume in an overlay on webOS
 * 11: LG's volume bar is hidden only while the sound goes out over ARC and put
 * back after, a marker lets a later start or the uninstall put it back, the
 * bar's app is installed once and kept loaded, and a level launches it
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var overlay = require('../server/lib/volumeoverlay');

console.log('Running test-volumeoverlay.js ...');

var dir, calls, installs, timers, installed, installOk, tvOn;
function luna(uri, payload, cb) { calls.push({ uri: uri, payload: payload }); cb({ returnValue: true }); }
function start() {
  dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'gh-volov-')) : path.join(os.tmpdir(), 'gh-volov-' + process.pid + '-' + Date.now());
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  calls = []; installs = []; timers = []; installed = false; installOk = true; tvOn = true;
  overlay.init({ luna: luna, stateDir: dir, on: function () { return tvOn; },
    installApp: function (action, cb) {
      installs.push(action);
      if (action === 'status') return cb({ ok: true, supported: true, installed: installed });
      installed = installOk;
      cb({ ok: installOk });
    },
    setTimeout: function (fn, ms) { var t = { fn: fn, ms: ms }; timers.push(t); return t; } });
}
function configWrites() {
  return calls.filter(function (c) { return /setConfigs$/.test(c.uri); }).map(function (c) { return c.payload.configs[overlay.OSD_KEY]; });
}
function launches() {
  return calls.filter(function (c) { return /applicationManager\/launch$/.test(c.uri); }).map(function (c) { return c.payload; });
}

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }

step('the look chosen goes with each level, the pill as the app\'s vertical, and the notice with its words', function () {
  start();
  var look = 'ring';
  overlay.init({ luna: luna, stateDir: dir, style: function () { return look; }, label: function () { return 'Ljudsystem'; },
    installApp: function (action, cb) { installed = true; cb({ ok: true, supported: true, installed: true }); },
    setTimeout: function (fn, ms) { var t = { fn: fn, ms: ms }; timers.push(t); return t; } });
  overlay.following(true);
  overlay.show(40, false);
  look = 'notice';
  overlay.show(41, false);
  look = 'pill';
  overlay.show(42, false);
  var shown = launches().filter(function (l) { return l.params; });
  assert.strictEqual(shown[0].params.style, 'ring');
  assert.strictEqual(shown[0].params.label, undefined, 'words only for the notice');
  assert.strictEqual(shown[1].params.style, 'notice');
  assert.strictEqual(shown[1].params.label, 'Ljudsystem');
  assert.strictEqual(shown[2].params.style, 'vertical');
});

step('nothing is drawn, hidden or installed until the sound goes out over ARC', function () {
  start();
  overlay.show(12, false, function (r) { assert.strictEqual(r.ok, false); });
  assert.deepEqual(calls, []);
  assert.deepEqual(installs, []);
  assert.strictEqual(overlay.hidden(), false);
});

step('over ARC, LG\'s bar is hidden and marked, and the app installed once', function () {
  start();
  overlay.following(true);
  overlay.following(true);
  assert.deepEqual(configWrites(), [false]);
  assert.strictEqual(overlay.hidden(), true);
  assert.deepEqual(installs, ['status', 'install']);
});

step('a level launches the app with it, a muted one says so, and it is loaded again after', function () {
  start();
  installed = true;
  overlay.following(true);
  overlay.show(24, false, function (r) { assert.strictEqual(r.ok, true); });
  overlay.show(24, true);
  var shown = launches();
  assert.deepEqual(shown[0], { id: overlay.APP, params: { glasshouse: 'osd', what: 'volume', level: 24, style: 'vertical' } });
  assert.strictEqual(shown[1].params.muted, true);
  timers[timers.length - 1].fn();
  assert.deepEqual(launches()[2], { id: overlay.APP, preload: 'full' });
  overlay.show(-1, false, function (r) { assert.strictEqual(r.ok, false, 'a cleared level draws nothing'); });
  assert.strictEqual(launches().length, 3);
});

step('with the TV off nothing is launched', function () {
  start();
  installed = true;
  overlay.following(true);
  tvOn = false;
  overlay.show(30, false);
  timers.forEach(function (t) { t.fn(); });
  assert.deepEqual(launches(), []);
});

step('leaving ARC puts LG\'s bar back and clears the marker', function () {
  start();
  installed = true;
  overlay.following(true);
  overlay.following(false);
  assert.deepEqual(configWrites(), [false, true]);
  assert.strictEqual(overlay.hidden(), false);
  overlay.show(30, false);
  assert.deepEqual(launches(), [], 'and levels are no longer drawn');
});

step('a marker left by a server that was killed puts LG\'s bar back, by this module or the uninstall', function () {
  start();
  overlay.showLgBar(function (ok) { assert.strictEqual(ok, true); });
  assert.deepEqual(configWrites(), [], 'nothing to put back without a marker');
  fs.writeFileSync(path.join(dir, 'volume-osd-hidden'), '');
  var own = [];
  overlay.restoreLgBar(function (uri, payload, cb) { own.push(payload); cb({ returnValue: false }); }, dir, function (ok) { assert.strictEqual(ok, false); });
  assert.strictEqual(overlay.hidden(), true, 'kept while the TV did not take it');
  overlay.restoreLgBar(function (uri, payload, cb) { own.push(payload); cb({ returnValue: true }); }, dir, function (ok) { assert.strictEqual(ok, true); });
  assert.strictEqual(own[1].configs[overlay.OSD_KEY], true);
  assert.strictEqual(overlay.hidden(), false);
});

step('an app that will not install is tried again while still wanted, and then given up', function () {
  start();
  installOk = false;
  overlay.following(true);
  assert.deepEqual(installs, ['status', 'install']);
  var guard = 0;
  while (timers.length && guard++ < 10) timers.shift().fn();
  assert.strictEqual(installs.filter(function (a) { return a === 'install'; }).length, 4);
});

step('a busy installer, as the server brings its apps up to date, is waited out without being given up', function () {
  start();
  var busyFor = 6, asked = [];
  overlay.init({ luna: luna, stateDir: dir, on: function () { return true; },
    installApp: function (action, cb) {
      asked.push(action);
      if (busyFor > 0) { busyFor--; return cb({ ok: false, error: 'an install is in progress; try again when it has finished' }); }
      if (action === 'status') return cb({ ok: true, supported: true, installed: true });
      cb({ ok: true });
    },
    setTimeout: function (fn, ms) { var t = { fn: fn, ms: ms }; timers.push(t); return t; } });
  overlay.following(true);
  var guard = 0;
  while (timers.length && guard++ < 20) timers.shift().fn();
  assert.strictEqual(asked.filter(function (a) { return a === 'status'; }).length, 7, 'asked again each time, past the four tries');
  overlay.show(20, false, function (r) { assert.strictEqual(r.ok, true); });
});

step('an installer busy for good, or a status call that keeps failing, is given up after 10 minutes', function () {
  start();
  var asked = 0, logged = [], log = console.log;
  overlay.init({ luna: luna, stateDir: dir, on: function () { return true; },
    installApp: function (action, cb) { asked++; cb(asked % 2 ? { ok: false, error: 'an install is in progress' } : null); },
    setTimeout: function (fn, ms) { var t = { fn: fn, ms: ms }; timers.push(t); return t; } });
  console.log = function (line) { logged.push(line); };
  try {
    overlay.following(true);
    var guard = 0;
    while (timers.length && guard++ < 100) timers.shift().fn();
  } finally { console.log = log; }
  assert.strictEqual(asked, 40, 'forty waits of 15 s');
  assert.strictEqual(timers.length, 0, 'and no more');
  assert.ok(logged.some(function (l) { return /stayed busy for 10 minutes/.test(l); }), 'with a line in the log');
});

step('a level is tried before the app is known to be there, and a refused launch has it put on the TV', function () {
  start();
  var refuse = true;
  overlay.init({ luna: function (uri, payload, cb) { calls.push({ uri: uri, payload: payload }); cb({ returnValue: !(refuse && /launch$/.test(uri) && payload.params) }); },
    stateDir: dir, on: function () { return true; },
    installApp: function (action, cb) { installs.push(action); cb(action === 'status' ? { ok: true, supported: true, installed: false } : { ok: true }); },
    setTimeout: function (fn, ms) { var t = { fn: fn, ms: ms }; timers.push(t); return t; } });
  overlay.following(true);
  installs = [];
  overlay.show(14, false, function (r) { assert.strictEqual(r.ok, false); });
  assert.deepEqual(installs, ['status', 'install'], 'put on the TV after the refusal');
  refuse = false;
  overlay.show(16, false, function (r) { assert.strictEqual(r.ok, true); });
});

step('a key the bar took is sent on once its window is gone, and only one that moves or chooses', function () {
  start();
  var answers = [];
  overlay.passKey(461, function (r) { answers.push(r.ok); });
  assert.deepEqual(calls, [], 'not while the window closes');
  timers.shift().fn();
  assert.deepEqual(calls[0], { uri: 'com.webos.service.networkinput/test/sendKeyCode', payload: { keyCode: 412 } }, 'Back');
  overlay.passKey(13);
  timers.shift().fn();
  assert.strictEqual(calls[1].payload.keyCode, 28, 'OK');
  overlay.passKey(415, function (r) { answers.push(r.ok); });
  assert.strictEqual(timers.length, 0, 'a key it has no code for is dropped');
  assert.deepEqual(answers, [true, false]);
});

steps.forEach(function (s) { s.fn(); console.log('  ✓ ' + s.name); });
console.log('test-volumeoverlay.js passed');
