/**
 * test/test-receiverlevel.js - a receiver whose volume an add-on reads
 * (lib/receiverlevel.js): ahead of HDMI-CEC while it answers, CEC while it does
 * not, and back to it once it does (lib/speakerbar.js)
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var http = require('http');
var EventEmitter = require('events').EventEmitter;
var receiverLevel = require('../server/lib/receiverlevel');
var speakerBar = require('../server/lib/speakerbar');

console.log('Running test-receiverlevel.js ...');

// Timers run only when a test says so.
var realSet = global.setTimeout, realClear = global.clearTimeout, timers = [];
global.setTimeout = function (fn, ms) {
  var t = { fn: fn, ms: ms, unref: function () {} };
  timers.push(t);
  return t;
};
global.clearTimeout = function (t) { timers = timers.filter(function (x) { return x !== t; }); };
function fire(ms) {
  var due = timers.filter(function (t) { return t.ms === ms; });
  timers = timers.filter(function (t) { return t.ms !== ms; });
  due.forEach(function (t) { t.fn(); });
  return due.length;
}

var subs = [];
function FakeSub(uri, payload, appId, handlers) { this.uri = uri; this.handlers = handlers; subs.push(this); }
FakeSub.prototype.start = FakeSub.prototype.stop = function () {};
function last(part) { return subs.filter(function (s) { return s.uri.indexOf(part) !== -1; }).pop(); }

// The receiver: its volume, or null while it does not answer.
var volume = 38;
http.get = function (opts, cb) {
  var req = new EventEmitter();
  req.abort = function () {};
  if (volume === null) { process.nextTick(function () { req.emit('error', new Error('unreachable')); }); return req; }
  var res = new EventEmitter();
  res.statusCode = 200;
  res.setEncoding = function () {};
  var xml = '<r><Level><value>' + volume + '</value></Level><Muted><value>off</value></Muted></r>';
  process.nextTick(function () { cb(res); res.emit('data', xml); res.emit('end'); });
  return req;
};
var PROFILE = { id: 'denon', ip: '192.168.77.20', xml: { port: 8080, path: '/status.xml', volume: 'Level', mute: 'Muted', value: 'value', offset: 0 } };

// A CEC monitor the TV has, which may never give a level, as on a CX (webOS 5.6.2).
var cec = { on: true, following: false, available: function () { return this.on; }, start: function (o) { this.following = true; this.onLevel = o.onLevel; },
  stop: function () { this.following = false; } };
var logReader = { start: function () {}, stop: function () {} };
var levels, lost;
function start(network) {
  subs = []; timers = []; levels = []; lost = 0; volume = 38; cec.on = true;
  receiverLevel.configure(PROFILE, FakeSub, function () { return true; });
  speakerBar.init({ cecVolume: logReader, device: cec, receiver: receiverLevel, networkVolume: network, subscription: FakeSub,
    setLevel: function (l) { levels.push(l); }, enabled: function () { return true; }, lost: function () { lost++; } });
  speakerBar.powerChanged('Active');
  speakerBar.refresh();
  last('getSystemSettings').handlers.message({ settings: { soundOutput: 'external_arc' } });
}
// A volume key on the TV, and the read that follows it.
function key(n) { last('getVolume').handlers.message({ volumeStatus: { soundOutput: 'external_arc', volume: n, cause: 'volumeUp' } }); }
function read(n, cb) { key(n); fire(90); realSet(cb, 5); }

function ahead(next) {
  start();
  assert.strictEqual(cec.following, false, 'the silent monitor is not followed');
  key(1);
  realSet(function () {
    assert.deepEqual(levels, [38]);
    volume = 37.5;
    read(2, function () {
      assert.deepEqual(levels, [38, 37.5]);
      console.log('  \u2713 the receiver gives the level ahead of a CEC monitor, half steps too');
      next();
    });
  }, 5);
}

function fallsBack(next) {
  volume = null;
  read(3, function () {
    assert.strictEqual(cec.following, false, 'one missed answer is allowed');
    read(4, function () {
      assert.strictEqual(cec.following, true, 'CEC takes over at the second');
      assert.ok(lost > 0, 'LG\'s bar shows meanwhile');
      cec.onLevel({ level: 20 });
      assert.strictEqual(levels[levels.length - 1], 20, 'a CEC level counts');
      assert.strictEqual(fire(3000), 1, 'asked again after 3 s');
      realSet(function () {
        assert.strictEqual(cec.following, true, 'still not answering');
        volume = 30;
        assert.strictEqual(fire(6000), 1, 'then after twice as long');
        realSet(function () {
          assert.strictEqual(cec.following, false, 'back to the receiver once it answers');
          key(5);
          realSet(function () {
            assert.strictEqual(levels[levels.length - 1], 30);
            console.log('  \u2713 CEC takes over while it does not answer, and it is asked again');
            next();
          }, 5);
        }, 5);
      }, 5);
    });
  });
}

function offAtFirst(next) {
  start();
  volume = null;
  key(1);
  realSet(function () {
    assert.strictEqual(cec.following, true, 'one that never answered is given up at once');
    speakerBar.powerChanged('Active Standby');
    assert.strictEqual(cec.following, false);
    speakerBar.powerChanged('Active');
    assert.strictEqual(cec.following, false, 'the receiver is asked first at a wake');
    start();
    cec.on = false;
    volume = null;
    key(1);
    realSet(function () {
      volume = 25;
      read(2, function () {
        assert.strictEqual(levels[levels.length - 1], 25, 'with no CEC, the next key reads it again');
        console.log('  \u2713 one that is off at first, and a wake');
        next();
      });
    }, 5);
  }, 5);
}

function soundbarFirst(next) {
  var bar = { target: function () { return { ip: '192.168.77.30' }; }, isReady: function () { return true; }, start: function () { this.following = true; },
    stop: function () { this.following = false; }, watchKeys: function () {}, powerChanged: function () {}, targetChanged: function () { return false; } };
  start(bar);
  assert.strictEqual(bar.following, true);
  bar.isReady = function () { return false; };
  speakerBar.checkNetwork();
  assert.strictEqual(cec.following, true, 'CEC stands in for a soundbar, not the receiver');
  console.log('  \u2713 a paired soundbar comes first');
  next();
}

ahead(function () { fallsBack(function () { offAtFirst(function () { soundbarFirst(function () {
  speakerBar.stop();
  global.setTimeout = realSet;
  global.clearTimeout = realClear;
  console.log('test-receiverlevel.js passed');
}); }); }); });
