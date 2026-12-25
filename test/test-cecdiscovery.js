'use strict';

var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var clock = require('./fake-clock');
var device = require('../server/lib/cecdevice');
var bar = require('../server/lib/speakerbar');
var util = require('../server/lib/util');
clock.install();

var present = false, log = false, paired = false, mode = '', probes = 0;
var output, child, launches = 0, ended = 0, muted = [];
function launch() {
  launches++;
  child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.write = function () { assert.fail('passive reader sent a command'); };
  child.stdin.end = function () { ended++; };
  return child;
}
function Subscription(uri, payload, app, handlers) { output = handlers.message; }
Subscription.prototype.start = Subscription.prototype.stop = function () {};
function source() {
  return {
    active: false, target: function () { return paired; }, hasLog: function () { return log; },
    start: function (opts) { this.active = true; this.report = opts.onLevel; },
    stop: function () { this.active = false; }
  };
}
var lg = source(), sonos = source();
device.init({
  pathsReady: function () { return present; },
  probe: function (done) { probes++; done(mode); },
  changed: bar.refresh, launch: launch
});
bar.init({cecVolume: lg, sonosVolume: sonos, device: device, subscription: Subscription,
  muted: function (level) { muted.push(level); },
  enabled: function () { return log || paired || device.available(); }});
device.watch(lg.hasLog);
assert.strictEqual(probes, 0);
present = true;
device.detect();
device.detect();
assert.strictEqual(probes, 1, 'a failed probe backs off');
present = false;
device.detect();
mode = 'R';
present = true;
device.detect();
device.detect();
assert.strictEqual(probes, 2, 'successful probe is cached');
output({settings: {soundOutput: 'tv_speaker'}});
assert.strictEqual(launches, 0);
output({settings: {soundOutput: 'external_arc'}});
assert.strictEqual(launches, 1);
child.stdout.emit('data', util.toBuffer([75, 65, 76, 127, 76]));
assert.strictEqual(bar.keySeen(), true);
assert.strictEqual(bar.level(), null, 'no estimate before a valid report');
child.stdout.emit('data', util.toBuffer([28, 76, 156]));
assert.strictEqual(bar.level(), 28);
assert.deepEqual(muted, [28]);
var old = child;
output({settings: {soundOutput: 'tv_speaker'}});
assert.strictEqual(ended, 1);
output({settings: {soundOutput: 'external_arc'}});
old.stdout.emit('data', util.toBuffer([76, 29]));
assert.strictEqual(bar.level(), null, 'the previous session cannot seed the next');
child.emit('exit', 1);
assert.strictEqual(device.available(), false);
present = false;
device.detect();
present = true;
device.detect();
assert.strictEqual(launches, 2);
output({settings: {soundOutput: 'external_arc'}});
assert.strictEqual(launches, 3);
paired = true;
bar.refresh();
assert(sonos.active);
assert.strictEqual(ended, 3);
paired = false;
bar.refresh();
assert.strictEqual(launches, 4);
log = true;
setTimeout(function () {
  assert(lg.active, 'a late LG log replaces the monitor');
  assert.strictEqual(ended, 4);
  paired = true;
  bar.refresh();
  assert(lg.active && !sonos.active);
  bar.stop();
  backsOff();
}, 10001);

// A reader that starts and stops at once: how often the volume bar comes and goes.
function backsOff() {
  var starts = [], t0 = Date.now(), quits = true;
  device.init({
    pathsReady: function () { return true; },
    probe: function (done) { done('R'); },
    changed: function () {
      if (!device.available()) return;
      starts.push(Math.round((Date.now() - t0) / 60000));
      device.start({onLevel: function () {}});
      var c = child;
      if (quits) setTimeout(function () { c.emit('exit', 1); }, 100);
    },
    launch: launch
  });
  device.watch(function () { return false; });
  setTimeout(function () {
    // Every ten seconds the wait is looked at, so each is a little longer than asked.
    assert(starts.length <= 12, 'in four hours: ' + starts);
    assert(starts[3] <= 4, 'a minute apart at first: ' + starts);
    assert(starts[starts.length - 1] - starts[starts.length - 2] >= 60, 'an hour apart in the end: ' + starts);
    quits = false;
  }, 4 * 3600000);
  setTimeout(function () {
    // Running by now: a loss after a long run starts again from a minute.
    assert(device.available());
    var n = starts.length;
    child.emit('exit', 1);
    setTimeout(function () {
      assert.strictEqual(starts.length, n + 1, 'back in a minute after a long run');
      device.init({pathsReady: function () { return false; }});
      console.log('test-cecdiscovery.js passed');
    }, 75000);
  }, 6 * 3600000);
}
