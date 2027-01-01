/**
 * test/test-mutedim.js - the picture darkened while the sound is muted
 */
require('./fake-clock').install();

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var muteDim = require('../server/lib/mutedim');
var StateManager = require('../server/lib/state').StateManager;

console.log('Running test-mutedim.js ...');

var dir = path.join(os.tmpdir(), 'glasshouse-mutedim-' + process.pid);
var file = path.join(dir, muteDim.FILE);
fs.mkdirSync(dir);
process.on('exit', function () {
  try { fs.unlinkSync(file); } catch (e) {}
  try { fs.rmdirSync(dir); } catch (e) {}
});

// Longer than a picture change takes to settle.
var LONG = 2000;

/*
 * A TV that keeps a brightness for each input and picture mode, as LG's does.
 * named false: it answers a write that names its picture, and changes nothing.
 */
function fakeTv() {
  var state = new StateManager();
  var tv = {
    levels: { 'hdmi1|cinema': 80, 'hdmi2|game': 60 },
    shown: 'hdmi1|cinema',
    named: true,
    answers: true,
    writes: 0,
    groups: {},
    config: { muteDim: true },
    state: state
  };
  function report() {
    state.update('picture', 'pictureMode', tv.shown.split('|')[1]);
    state.update('picture', 'backlight', tv.levels[tv.shown]);
  }
  tv.luna = function (uri, payload, cb) {
    process.nextTick(function () {
      if (!tv.answers) return cb(null);
      var d = payload.dimension;
      var key = d ? d.input + '|' + d.pictureMode : tv.shown;
      if (/getSystemSettings$/.test(uri)) {
        return cb({ returnValue: true, settings: { backlight: tv.levels[key], pictureMode: key.split('|')[1] },
          dimension: { input: key.split('|')[0], pictureMode: key.split('|')[1], dynamicRange: 'sdr' } });
      }
      tv.writes++;
      if (!d || tv.named) tv.levels[key] = Number(payload.settings.backlight);
      cb({ returnValue: true });
      report();
    });
  };
  tv.mute = function (on) { state.update('audio', 'muted', on); };
  tv.power = function (on) { state.update('power', 'systemOn', on); };
  tv.show = function (key) { tv.shown = key; report(); };
  tv.set = function (level) { tv.levels[tv.shown] = level; report(); };
  // The server started, with whatever the last one left in its file.
  tv.serve = function () {
    muteDim.init({
      receiver: tv.receiver, config: tv.config, luna: tv.luna, stateDir: dir,
      liveState: {
        state: state,
        startGroup: function (g) { tv.groups[g] = (tv.groups[g] || 0) + 1; },
        stopGroup: function (g) { tv.groups[g]--; }
      }
    });
    muteDim.start();
  };
  return tv;
}

function saved() {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

// Each step is followed by a wait, so its calls and timers are all done.
function play(steps, done) {
  var step = steps.shift();
  if (!step) return done();
  step();
  setTimeout(function () { play(steps, done); }, LONG);
}

var tests = [];
function test(name, build) { tests.push({ name: name, build: build }); }

test('muting lowers the brightness to 1 and unmuting puts it back', function (tv) {
  return [
    function () { tv.serve(); },
    function () { assert.deepEqual(tv.groups, { audio: 1, picture: 1 }, 'followed without a broker'); tv.mute(true); },
    function () {
      assert.strictEqual(tv.levels['hdmi1|cinema'], 1);
      assert.deepEqual(saved(), [{ input: 'hdmi1', pictureMode: 'cinema', level: 80, dimmed: 1 }]);
      tv.mute(false);
    },
    function () {
      assert.strictEqual(tv.levels['hdmi1|cinema'], 80);
      assert.strictEqual(saved(), null);
    }
  ];
});

test('it dims without waiting, and a mute undone at once ends bright', function (tv) {
  return [
    function () { tv.serve(); },
    function () {
      tv.mute(true);
      setTimeout(function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 1); tv.mute(false); tv.mute(true); tv.mute(false); }, 1);
    },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 80); assert.strictEqual(saved(), null); }
  ];
});

test('switched off, muting changes nothing and nothing is followed', function (tv) {
  tv.config.muteDim = false;
  return [
    function () { tv.serve(); tv.mute(true); },
    function () { assert.strictEqual(tv.writes, 0); assert.deepEqual(tv.groups, {}); }
  ];
});

test('an input change while muted dims the new one, and unmuting puts both back', function (tv) {
  return [
    function () { tv.serve(); tv.mute(true); },
    function () { tv.show('hdmi2|game'); },
    function () { assert.strictEqual(tv.levels['hdmi2|game'], 1); assert.strictEqual(saved().length, 2); tv.mute(false); },
    function () {
      assert.strictEqual(tv.levels['hdmi1|cinema'], 80);
      assert.strictEqual(tv.levels['hdmi2|game'], 60);
      assert.strictEqual(saved(), null);
    }
  ];
});

test('a TV that only changes the picture on screen gets the other back when it is shown', function (tv) {
  tv.named = false;
  return [
    function () { tv.serve(); tv.mute(true); },
    function () { tv.show('hdmi2|game'); },
    function () { tv.mute(false); },
    function () {
      assert.strictEqual(tv.levels['hdmi2|game'], 60);
      assert.strictEqual(tv.levels['hdmi1|cinema'], 1, 'the write named it, and did nothing');
      assert.strictEqual(saved().length, 1, 'so it is still held');
      tv.show('hdmi1|cinema');
    },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 80); assert.strictEqual(saved(), null); }
  ];
});

test('a brightness set while dimmed is kept, and not dimmed again until the next mute', function (tv) {
  return [
    function () { tv.serve(); tv.mute(true); },
    function () { tv.set(40); },
    function () {
      assert.strictEqual(saved(), null);
      tv.set(45);
    },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 45); tv.mute(false); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 45); tv.mute(true); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 1); tv.mute(false); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 45); }
  ];
});

test('a brightness already at 1 or below is left alone', function (tv) {
  tv.levels['hdmi1|cinema'] = 0;
  return [
    function () { tv.serve(); tv.mute(true); },
    function () { assert.strictEqual(tv.writes, 0); assert.strictEqual(saved(), null); }
  ];
});

test('a server that stopped while muted puts it back at the next start, also when switched off since', function (tv) {
  return [
    function () { tv.serve(); tv.mute(true); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 1); tv.config.muteDim = false; tv.serve(); },
    function () {
      assert.strictEqual(tv.levels['hdmi1|cinema'], 80);
      assert.strictEqual(saved(), null);
    }
  ];
});

test('a TV not answering at the start is asked again', function (tv) {
  fs.writeFileSync(file, JSON.stringify([{ input: 'hdmi1', pictureMode: 'cinema', level: 80, dimmed: 1 }]));
  tv.levels['hdmi1|cinema'] = 1;
  tv.answers = false;
  return [
    function () { tv.serve(); },
    function () { assert.strictEqual(saved().length, 1); tv.answers = true; },
    // It is asked every 10 s.
    function () {}, function () {}, function () {}, function () {}, function () {},
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 80); assert.strictEqual(saved(), null); }
  ];
});

test('switching the TV off while muted puts it back, and switching it on dims it again', function (tv) {
  return [
    function () { tv.serve(); tv.power(true); tv.mute(true); },
    function () { tv.power(false); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 80); tv.power(true); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 1); tv.mute(false); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 80); }
  ];
});

test('switching the setting off while muted puts it back', function (tv) {
  return [
    function () { tv.serve(); tv.mute(true); },
    function () { tv.config.muteDim = false; muteDim.apply(); },
    function () {
      assert.strictEqual(tv.levels['hdmi1|cinema'], 80);
      assert.deepEqual(tv.groups, { audio: 0, picture: 0 });
    }
  ];
});

test('nothing is lowered where what it was cannot be saved', function (tv) {
  return [
    function () { tv.serve(); fs.mkdirSync(file + '.tmp'); tv.mute(true); },
    function () { fs.rmdirSync(file + '.tmp'); assert.strictEqual(tv.writes, 0); }
  ];
});

test('a receiver can mute and unmute without changing TV mute', function (tv) {
  var on = false, checks = 0;
  tv.receiver = {
    muted: function () { return on; },
    checkMute: function () {
      checks++;
      setTimeout(function () { on = false; muteDim.receiverChanged(); }, 50);
    }
  };
  return [
    function () { tv.serve(); on = true; muteDim.receiverChanged(); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 1); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 80); },
    function () { assert.strictEqual(checks, 1, 'stop checking once the receiver unmutes'); }
  ];
});

test('losing the receiver respects TV mute, and disabling dimming stops checks', function (tv) {
  var on = true, checks = 0;
  tv.receiver = { muted: function () { return on; }, checkMute: function () { checks++; } };
  return [
    function () { tv.serve(); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 1); tv.mute(true); on = false; muteDim.receiverChanged(); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 1); tv.mute(false); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 80); on = true; muteDim.receiverChanged(); },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 1); on = false; muteDim.receiverChanged(); },
    function () {
      assert.strictEqual(tv.levels['hdmi1|cinema'], 80);
      tv.config.muteDim = false; muteDim.apply(); on = true; muteDim.receiverChanged(); checks = 0;
    },
    function () { assert.strictEqual(tv.levels['hdmi1|cinema'], 80); },
    function () { assert.strictEqual(checks, 0); }
  ];
});

(function next() {
  var t = tests.shift();
  if (!t) return console.log('All mutedim tests passed.');
  try { fs.unlinkSync(file); } catch (e) {}
  play(t.build(fakeTv()), function () {
    console.log('  ✓ ' + t.name);
    next();
  });
})();
