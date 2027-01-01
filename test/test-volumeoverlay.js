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

var dir, calls, installs, timers, installed, installOk, tvOn, keySeen, tone = 'graphite', runs = 0;
function luna(uri, payload, cb) { calls.push({ uri: uri, payload: payload }); cb({ returnValue: true }); }
function start() {
  // Node 0.10 and 0.12 have no mkdtempSync: a count, as two steps can start in one millisecond and share a folder.
  dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'gh-volov-')) : path.join(os.tmpdir(), 'gh-volov-' + process.pid + '-' + Date.now() + '-' + (++runs));
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  calls = []; installs = []; timers = []; installed = false; installOk = true; tvOn = true; keySeen = true;
  overlay.init({ luna: luna, stateDir: dir, on: function () { return tvOn; }, keySeen: function () { return keySeen; }, surfaceTone: function () { return tone; },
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

step('nothing is drawn, hidden or installed until the sound goes out over ARC', function () {
  start();
  overlay.show(12, false, function (r) { assert.strictEqual(r.ok, false); });
  assert.deepEqual(calls, []);
  assert.deepEqual(installs, []);
  assert.strictEqual(overlay.hidden(), false);
});

step('over ARC, the app is installed once, and LG\'s bar is hidden and marked once the sound system reports a level', function () {
  start();
  overlay.following(true);
  overlay.following(true);
  assert.deepEqual(installs, ['status', 'install']);
  assert.deepEqual(configWrites(), [], 'LG\'s bar kept until a level comes (#2251)');
  assert.strictEqual(overlay.hidden(), false);
  overlay.show(20, false);
  overlay.show(21, false);
  assert.deepEqual(configWrites(), [false]);
  assert.strictEqual(overlay.hidden(), true);
});

step('a sound system that reports no level leaves LG\'s bar alone', function () {
  start();
  installed = true;
  overlay.following(true);
  timers.forEach(function (t) { t.fn(); });
  overlay.following(false);
  assert.deepEqual(configWrites(), []);
  assert.strictEqual(overlay.hidden(), false);
});

step('a level reported before the TV has logged a volume key is not drawn, and LG\'s bar kept until one is', function () {
  start();
  installed = true;
  keySeen = false;
  overlay.following(true);
  overlay.show(10, false, function (r) { assert.strictEqual(r.ok, false); });
  overlay.show(10, true);
  assert.deepEqual(launches(), [], 'no second bar beside LG\'s (#2296)');
  assert.deepEqual(configWrites(), []);
  assert.strictEqual(overlay.hidden(), false);
  keySeen = true;
  overlay.show(11, false);
  assert.strictEqual(launches().length, 1, 'drawn from the first key on');
  assert.deepEqual(configWrites(), [false]);
  assert.strictEqual(overlay.hidden(), true);
});

step('a level launches the app with it, a muted one says so, and it is loaded again after', function () {
  start();
  installed = true;
  overlay.following(true);
  overlay.show(24, false, function (r) { assert.strictEqual(r.ok, true); });
  overlay.show(24, true);
  var shown = launches();
  assert.deepEqual(shown[0], { id: overlay.APP, params: { glasshouse: 'osd', what: 'volume', level: 24, style: 'vertical', seq: 1 } });
  assert.strictEqual(shown[1].params.muted, true);
  tone = 'blue-grey';
  overlay.show(25, false);
  assert.strictEqual(launches().pop().params.blueGrey, true, 'the Appearance tab\'s colour goes with it');
  tone = 'black';
  overlay.show(26, false);
  assert.strictEqual(launches().pop().params.black, true, 'black too');
  assert.strictEqual(launches().pop().params.blueGrey, undefined);
  tone = 'graphite';
  timers[timers.length - 1].fn();
  assert.deepEqual(launches()[4], { id: overlay.APP, params: { glasshouse: 'osd', what: 'volume', ready: true, seq: 4 } }, 'its window open again for the next key');
  overlay.show(-1, false, function (r) { assert.strictEqual(r.ok, false, 'a cleared level draws nothing'); });
  assert.strictEqual(launches().length, 5);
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
  overlay.show(30, false);
  overlay.following(false);
  assert.deepEqual(configWrites(), [false, true]);
  assert.strictEqual(overlay.hidden(), false);
  var before = launches().length;
  overlay.show(30, false);
  assert.strictEqual(launches().length, before, 'and levels are no longer drawn');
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

step('LG\'s bar left hidden by a server that was killed is put back as following starts, until keys are seen again', function () {
  start();
  installed = true;
  keySeen = false;
  fs.writeFileSync(path.join(dir, 'volume-osd-hidden'), '');
  overlay.following(true);
  overlay.show(10, false);
  assert.deepEqual(configWrites(), [true]);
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

step('a sound system that stops answering has LG\'s bar back until it answers again', function () {
  start();
  overlay.following(true);
  overlay.lost();
  assert.strictEqual(overlay.hidden(dir), false);
  overlay.show(14, false);
  assert.strictEqual(overlay.hidden(dir), true);
  overlay.lost();
  assert.strictEqual(overlay.hidden(dir), false);
  overlay.show(15, false);
  assert.strictEqual(overlay.hidden(dir), true);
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

step('passes the chosen overlay style (vertical pill or dial) when launching', function () {
  var style = 'dial';
  overlay.init({
    luna: luna, stateDir: dir, keySeen: function () { return keySeen; },
    style: function () { return style; },
    installApp: function (action, cb) { calls.push({ install: action }); installCb = cb; },
    setTimeout: function (fn, ms) { var t = { fn: fn, ms: ms }; timers.push(t); return t; }
  });
  calls = [];
  timers = [];
  overlay.following(true);
  installCb({ installed: true });
  overlay.show(24, false);
  var launch = calls.filter(function (c) { return c.uri === 'com.webos.applicationManager/launch'; }).pop();
  assert.strictEqual(launch.payload.params.style, 'dial');
  style = 'vertical';
  overlay.show(25, false);
  launch = calls.filter(function (c) { return c.uri === 'com.webos.applicationManager/launch'; }).pop();
  assert.strictEqual(launch.payload.params.style, 'vertical');
});

// The page's connection: what was written to it, and whether it was ended.
function fakePage() {
  var res = new (require('events').EventEmitter)();
  res.sent = [];
  res.ended = false;
  res.write = function (s) { res.sent.push(s); };
  res.end = function (s) { if (s) res.sent.push(s); res.ended = true; };
  res.levels = function () {
    return res.sent.filter(function (s) { return /^data: /.test(s); }).map(function (s) { return JSON.parse(s.slice(6)); });
  };
  return res;
}
function following() {
  start();
  installed = true;
  overlay.following(true);
  overlay.show(20, false);
  timers = [];
}

step('with the page connected, levels go to it with no launch, starting with the last one', function () {
  following();
  var page = fakePage();
  overlay.attach(page);
  assert.deepEqual(page.levels(), [launches()[0].params], 'the one launched, by the same number');
  overlay.show(21, false, function (r) { assert.strictEqual(r.ok, true); });
  overlay.show(21, true);
  assert.strictEqual(launches().length, 1);
  assert.deepEqual(page.levels().map(function (p) { return [p.level, !!p.muted, p.seq]; }), [[20, false, 1], [21, false, 2], [21, true, 3]]);
});

step('the window closes as the TV goes off, and opens again once it is on, not over a screen saver', function () {
  following();
  var page = fakePage();
  overlay.attach(page);
  overlay.powerChanged('Screen Saver');
  assert.ok(!page.ended, 'one already open stays');
  overlay.powerChanged('Active Standby');
  assert.ok(page.ended && /^event: close/.test(page.sent[page.sent.length - 1]));
  function runTimers() { var due = timers; timers = []; due.forEach(function (t) { t.fn(); }); }
  runTimers();
  assert.strictEqual(launches().length, 1, 'nothing while it is off');
  overlay.powerChanged('Screen Saver');
  overlay.show(20, false);
  runTimers();
  assert.deepEqual(launches().pop(), { id: overlay.APP, preload: 'full' }, 'only loaded over a screen saver');
  overlay.powerChanged('Active');
  runTimers();
  assert.strictEqual(launches().pop().params.ready, true);
});

step('a window whose page never connects is given up, and the app only kept loaded', function () {
  following();
  overlay.powerChanged('Screen Saver');
  overlay.powerChanged('Active');
  var guard = 0;
  while (timers.length && guard++ < 20) timers.shift().fn();
  var made = launches().slice(1);
  assert.strictEqual(made.filter(function (l) { return l.params; }).length, 4);
  assert.deepEqual(made[made.length - 1], { id: overlay.APP, preload: 'full' });
});

step('no window is opened ahead where the TV has logged no volume key', function () {
  start();
  installed = true;
  keySeen = false;
  overlay.following(true);
  timers.shift().fn();
  assert.deepEqual(launches(), [{ id: overlay.APP, preload: 'full' }]);
});

step('a page that goes away has the next level launched, and an older one going does not end a newer one', function () {
  following();
  var first = fakePage(), second = fakePage();
  overlay.attach(first);
  overlay.attach(second);
  assert.ok(first.ended);
  first.emit('close');
  overlay.show(21, false);
  assert.strictEqual(second.levels().pop().level, 21);
  second.emit('close');
  overlay.show(22, false);
  assert.strictEqual(launches().pop().params.level, 22);
});

step('a window that takes a key all the same is closed and no longer kept up', function () {
  following();
  var page = fakePage();
  overlay.attach(page);
  overlay.keyTaken();
  overlay.keyTaken();
  assert.ok(page.ended);
  timers.forEach(function (t) { t.fn(); });
  assert.deepEqual(launches().pop(), { id: overlay.APP, preload: 'full' }, 'only loaded');
  overlay.show(22, false);
  assert.strictEqual(launches().pop().params.level, 22, 'each level is a launch');
  timers = [];
  var again = fakePage();
  overlay.attach(again);
  assert.ok(again.ended && /^event: close/.test(again.sent[0]), 'its page told to close by itself');
  assert.strictEqual(timers.length, 0);
});

step('a page connecting once the TV is off is told to close', function () {
  following();
  overlay.powerChanged('Active Standby');
  var page = fakePage();
  overlay.attach(page);
  assert.ok(page.ended && /^event: close/.test(page.sent[0]));
});

step('leaving ARC closes the window', function () {
  following();
  var page = fakePage();
  overlay.attach(page);
  overlay.following(false);
  assert.ok(page.ended);
  var late = fakePage();
  overlay.attach(late);
  assert.ok(late.ended, 'nor is one that connects after kept');
});

step('a level is launched ahead of the calls waiting', function () {
  start();
  var urgent = [];
  overlay.init({ luna: luna, lunaUrgent: function (uri, payload) { urgent.push(payload.params.level); }, stateDir: dir,
    installApp: function (action, cb) { cb({ ok: true, supported: true, installed: true }); },
    setTimeout: function (fn, ms) { return { fn: fn, ms: ms }; } });
  overlay.following(true);
  overlay.show(20, false);
  assert.deepEqual(urgent, [20]);
});

// The TV's own speakers (lib/tvvolume.js).
step('the TV\'s own level is drawn with no volume key logged, and LG\'s bar hidden before the first key, once the window is up', function () {
  start();
  installed = true;
  keySeen = false;
  overlay.followingTv(true);
  timers.shift().fn();
  assert.strictEqual(launches()[0].params.ready, true);
  assert.deepEqual(configWrites(), [], 'LG\'s bar kept until there is a window');
  var page = fakePage();
  overlay.attach(page);
  assert.deepEqual(configWrites(), [false]);
  assert.strictEqual(overlay.hidden(), true);
  overlay.showTv(6, false);
  assert.strictEqual(page.levels().pop().level, 6);
  tone = 'blue-grey';
  overlay.showTv(6, false);
  assert.strictEqual(page.levels().pop().blueGrey, true);
  tone = 'black';
  overlay.showTv(6, false);
  assert.strictEqual(page.levels().pop().black, true);
  tone = 'graphite';
  overlay.showTv(6, false);
  var graphite = page.levels().pop();
  assert.strictEqual(graphite.black, undefined);
  assert.strictEqual(graphite.blueGrey, undefined);
  overlay.show(40, false, function (r) { assert.strictEqual(r.ok, false, 'a sound system\'s level is not the speakers\''); });
  overlay.followingTv(false);
  assert.deepEqual(configWrites(), [false, true]);
  assert.strictEqual(overlay.hidden(), false);
  assert.ok(page.ended);
});

step('where the app cannot be launched the TV keeps LG\'s bar for its own level', function () {
  start();
  installed = true;
  var refuse = true;
  overlay.init({ luna: luna, lunaUrgent: function (uri, payload, cb) { cb({ returnValue: !refuse }); }, stateDir: dir,
    installApp: function (action, cb) { cb({ ok: true, supported: true, installed: true }); },
    setTimeout: function (fn, ms) { return { fn: fn, ms: ms }; } });
  overlay.followingTv(true);
  overlay.showTv(6, false, function (r) { assert.strictEqual(r.ok, false); });
  assert.deepEqual(configWrites(), []);
  refuse = false;
  overlay.showTv(7, false);
  assert.deepEqual(configWrites(), [false], 'hidden once a launch works');
  refuse = true;
  overlay.showTv(8, false);
  assert.deepEqual(configWrites(), [false, true], 'and back once one does not');
});

step('a late launch failure from ARC cannot bring back LG over the TV speakers', function () {
  start();
  var reply;
  overlay.init({ luna: luna, lunaUrgent: function (uri, payload, cb) { reply = cb; }, stateDir: dir,
    setTimeout: function (fn, ms) { return { fn: fn, ms: ms }; } });
  overlay.following(true);
  overlay.show(20, false);
  var arcReply = reply;
  overlay.followingTv(true);
  overlay.following(false);
  overlay.showTv(5, false);
  var tvReply = reply;
  tvReply({ returnValue: true });
  assert.strictEqual(overlay.hidden(), true);
  arcReply({ returnValue: false });
  assert.strictEqual(overlay.hidden(), true);
});

step('the sound moving to ARC has LG\'s bar back until the sound system reports, and moving to the speakers keeps the window', function () {
  start();
  installed = true;
  overlay.followingTv(true);
  var page = fakePage();
  overlay.attach(page);
  overlay.following(true);
  overlay.followingTv(false);
  assert.deepEqual(configWrites(), [false, true]);
  assert.ok(!page.ended);
  overlay.show(20, false);
  assert.deepEqual(configWrites(), [false, true, false]);
  overlay.followingTv(true);
  overlay.following(false);
  overlay.lost(); // A late report from the sound system.
  assert.strictEqual(overlay.hidden(), true, 'losing ARC leaves the TV speakers in charge');
  assert.ok(!page.ended);
  overlay.showTv(5, false);
  assert.strictEqual(page.levels().pop().level, 5);
});

step('the TV\'s own level changed while it is off opens nothing', function () {
  start();
  installed = true;
  overlay.followingTv(true);
  overlay.powerChanged('Active Standby');
  overlay.showTv(9, false, function (r) { assert.strictEqual(r.ok, false); });
  assert.deepEqual(launches(), []);
});

step('waking the TV does not replay the level from before standby', function () {
  start();
  installed = true;
  overlay.followingTv(true);
  overlay.attach(fakePage());
  overlay.showTv(12, false);
  overlay.powerChanged('Active Standby');
  overlay.powerChanged('Active');
  var page = fakePage();
  overlay.attach(page);
  assert.deepEqual(page.levels(), []);
  overlay.showTv(13, false);
  assert.strictEqual(page.levels().pop().level, 13);
});

steps.forEach(function (s) { s.fn(); console.log('  ✓ ' + s.name); });
console.log('test-volumeoverlay.js passed');
