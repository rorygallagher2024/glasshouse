/*
 * test/test-inputtype.js - the type of the device on an HDMI input: set on the
 * TV with the input's own name, kept, and set again once the TV has forgotten it
 */
'use strict';
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var inputType = require('../server/lib/inputtype');

console.log('Running test-inputtype.js ...');

var dir = path.join(os.tmpdir(), 'inputtype-' + process.pid);
fs.mkdirSync(dir);
var file = path.join(dir, 'input-types.json');

// A TV as a C4 (webOS 10) is: a type puts the port's other two settings back to its own.
var icons, labels, other, sets, refuses, subs;
function reset() {
  icons = { 1: 'HDMI_1.png', 2: 'ps3.png', 3: 'HDMI_3.png', 4: 'HDMI_4.png' };
  labels = { 1: 'Study', 2: 'PlayStation', 3: 'HDMI 3', 4: 'HDMI 4' };
  other = { '444BypassHDMI1': 'on', '444BypassHDMI2': 'off', gameMode: { hdmi1: 'on', hdmi2: 'on', hdmi3: 'off', hdmi4: 'off' } };
  sets = [];
  refuses = false;
  subs = [];
}
function report() {
  return { returnValue: true, devices: [{ id: 'AV_1', icon: 'av.png' }].concat([1, 2, 3, 4].map(function (p) {
    return { id: 'HDMI_' + p, icon: icons[p], label: labels[p], iconPrefix: '/nowhere/' };
  })) };
}
function luna(uri, p, cb) {
  setTimeout(function () {
    if (/getAllInputStatus$/.test(uri)) return cb(report());
    if (/getSystemSettings$/.test(uri)) return cb({ returnValue: true, settings: JSON.parse(JSON.stringify(other)) });
    if (/setSystemSettings$/.test(uri)) {
      Object.keys(p.settings).forEach(function (k) { other[k] = p.settings[k]; });
      return cb({ returnValue: true });
    }
    assert(/setDeviceInfo$/.test(uri), uri);
    sets.push(p);
    if (refuses) return cb({ returnValue: true });
    var port = Number(p.id.slice(5));
    icons[port] = p.icon;
    labels[port] = p.label;
    other['444BypassHDMI' + port] = 'off';
    if (typeof other.gameMode === 'string') {
      var g = JSON.parse(other.gameMode);
      g['hdmi' + port] = 'off';
      other.gameMode = JSON.stringify(g);
    } else other.gameMode['hdmi' + port] = 'off';
    cb({ returnValue: true });
  }, 0);
}
function Sub(uri, payload, app, h) { this.h = h; this.on = false; subs.push(this); }
Sub.prototype.start = function () { this.on = true; };
Sub.prototype.stop = function () { this.on = false; };
function running() { return subs.filter(function (s) { return s.on; }); }
function tell() { running().forEach(function (s) { s.h.message(report()); }); }

function begin() { inputType.init({ luna: luna, Subscription: Sub, stateDir: dir, settleMs: 5, calmMs: 10 }); inputType.start(); }
function kept() { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null; }
function port(st, n) { return st.ports.filter(function (p) { return p.port === n; })[0]; }

var steps = [
  function nothingKept(next) {
    reset();
    begin();
    assert.strictEqual(subs.length, 0, 'the TV is not watched with nothing to keep');
    icons[4] = 'pc.png';
    inputType.status(function (st) {
      assert.deepEqual(st.choices.map(function (c) { return c.value; }), ['pc', 'gameconsole', 'settopbox', 'streamingbox', 'bluray', 'hometheater']);
      assert.deepEqual(port(st, 1), { port: 1, value: 'auto', tv: '' });
      assert.deepEqual(port(st, 4), { port: 4, value: 'auto', tv: 'pc' }, 'one picked in LG\'s menu is said');
      next();
    });
  },
  function picked(next) {
    reset();
    inputType.set({ port: 1, type: 'pc' }, function (r) {
      assert(r.ok);
      assert.deepEqual(sets, [{ id: 'HDMI_1', icon: 'pc.png', label: 'Study' }], 'with the name the input has');
      assert.strictEqual(other['444BypassHDMI1'], 'off', 'a type just picked brings the TV\'s own settings for it');
      assert.deepEqual(kept(), { 1: { type: 'pc', label: 'Study' } });
      assert.strictEqual(running().length, 1);
      next();
    });
  },
  function forgotten(next) {
    other['444BypassHDMI1'] = 'on';
    other.gameMode.hdmi1 = 'on';
    tell();
    // Unplugged: the TV reports it more than once.
    icons[1] = 'HDMI_1.png';
    labels[1] = 'HDMI 1';
    sets = [];
    tell(); tell();
    setTimeout(function () {
      assert.deepEqual(sets, [{ id: 'HDMI_1', icon: 'pc.png', label: 'Study' }], 'once, and with its name');
      assert.strictEqual(other['444BypassHDMI1'], 'on', 'what it had is put back');
      assert.deepEqual(other.gameMode, { hdmi1: 'on', hdmi2: 'on', hdmi3: 'off', hdmi4: 'off' });
      next();
    }, 120);
  },
  function gameModeAsText(next) {
    other.gameMode = JSON.stringify({ hdmi1: 'on', hdmi2: 'on', hdmi3: 'off', hdmi4: 'off' });
    icons[1] = 'HDMI_1.png';
    tell();
    setTimeout(function () {
      assert.strictEqual(icons[1], 'pc.png');
      assert.strictEqual(other.gameMode, JSON.stringify({ hdmi1: 'on', hdmi2: 'on', hdmi3: 'off', hdmi4: 'off' }), 'text stays text');
      next();
    }, 120);
  },
  function anotherDevice(next) {
    sets = [];
    icons[1] = 'gameconsole.png';
    tell();
    setTimeout(function () {
      assert.deepEqual(sets, [], 'a device that names itself is left as it is');
      next();
    }, 60);
  },
  function renamed(next) {
    icons[1] = 'pc.png';
    labels[1] = 'Desk';
    tell();
    assert.strictEqual(kept()[1].label, 'Desk');
    next();
  },
  function restarted(next) {
    icons[1] = 'HDMI_1.png';
    sets = [];
    begin();
    tell();
    setTimeout(function () {
      assert.strictEqual(icons[1], 'pc.png', 'forgotten while Glasshouse was not running');
      next();
    }, 120);
  },
  function keepsUndoing(next) {
    refuses = true;
    sets = [];
    begin();
    var n = 0;
    (function again() {
      icons[1] = 'HDMI_1.png';
      tell();
      if (++n < 12) return setTimeout(again, 40);
      assert.strictEqual(sets.length, 3, 'a TV that will not keep it is left alone, not ' + sets.length);
      refuses = false;
      next();
    })();
  },
  function toAuto(next) {
    begin();
    icons[1] = 'pc.png';
    sets = [];
    inputType.set({ port: 1, type: 'auto' }, function (r) {
      assert(r.ok);
      assert.deepEqual(sets, [{ id: 'HDMI_1', icon: 'HDMI_1.png', label: 'Desk' }]);
      assert.strictEqual(kept(), null);
      assert.strictEqual(running().length, 0, 'no longer watched');
      next();
    });
  },
  function refused(next) {
    reset();
    refuses = true;
    inputType.set({ port: 3, type: 'bluray' }, function (r) {
      assert(!r.ok && r.error);
      assert.strictEqual(kept(), null);
      refuses = false;
      next();
    });
  },
  function badValues(next) {
    var bad = [null, {}, { port: 5, type: 'pc' }, { port: '1', type: 'pc' }, { port: 1, type: '../x' }, { port: 1 }], left = bad.length;
    bad.forEach(function (v) { inputType.set(v, function (r) { assert(!r.ok); if (!--left) next(); }); });
  },
  function noTypes(next) {
    inputType.init({ luna: function (u, p, cb) { cb({ returnValue: true, devices: [{ id: 'HDMI_1', label: 'HDMI 1' }] }); }, Subscription: Sub, stateDir: dir });
    inputType.status(function (st) { assert.strictEqual(st, null, 'a TV with no types gets no choice'); next(); });
  }
];

(function run(i) {
  if (i === steps.length) {
    inputType.stop();
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(dir);
    return console.log('test-inputtype.js passed');
  }
  steps[i](function () { run(i + 1); });
})(0);
