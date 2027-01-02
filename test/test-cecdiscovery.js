'use strict';

var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var clock = require('./fake-clock');
var device = require('../server/lib/cecdevice');
var bar = require('../server/lib/speakerbar');
var util = require('../server/lib/util');
clock.install();

var present = false, log = false, paired = false, mode = '', probes = 0;
var enabled = true, closeOutput;
var output, child, launches = 0, ended = 0, muted = [];
var argsSeen = [], readings = [];
function launch(args) {
  argsSeen.push(args);
  launches++;
  child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.write = function () { assert.fail('unexpected command on stdin'); };
  child.stdin.end = function () { ended++; };
  return child;
}
function Subscription(uri, payload, app, handlers) {
  output = handlers.message;
  closeOutput = handlers.close;
}
Subscription.prototype.start = Subscription.prototype.stop = function () {};
var quiet = false; // the Sonos has stopped answering
function source() {
  return {
    active: false, target: function () { return paired; }, hasLog: function () { return log; },
    isReady: function () { return !!paired && !quiet; }, giveUp: function () { return true; }, watchKeys: function () {}, check: function (cb) { cb(true); }, targetChanged: function () { return false; },
    start: function (opts) { this.active = true; this.report = opts.onLevel; },
    stop: function () { this.active = false; }, powerChanged: function () {}
  };
}
var lg = source(), sonos = source();
device.init({
  pathsReady: function () { return present; },
  probe: function (done) { probes++; done(mode); },
  changed: bar.refresh, launch: launch
});
bar.init({cecVolume: lg, networkVolume: sonos, device: device, subscription: Subscription,
  setLevel: function (level, mute, quiet) { if (level >= 0) readings.push([level, !!mute, !!quiet]); },
  muted: function (level) { muted.push(level); },
  enabled: function () { return enabled && (log || paired || device.available()); }});
device.watch(lg.hasLog);
assert.strictEqual(probes, 0);
present = true;
device.detect();
device.detect();
assert.strictEqual(probes, 1, 'a failed probe backs off');
present = false;
device.detect();
mode = 'Q';
present = true;
device.detect();
device.detect();
assert.strictEqual(probes, 2, 'successful probe is cached');
output({settings: {soundOutput: 'tv_speaker'}});
assert.strictEqual(launches, 0);
output({settings: {soundOutput: 'external_arc'}});
output({settings: {soundOutput: 'external_arc'}});
bar.refresh();
assert.strictEqual(launches, 0, 'ARC before the first power reply must not send Give Audio Status');
bar.powerChanged('Active Standby');
output({settings: {soundOutput: 'external_arc'}});
bar.powerChanged('Suspend');
bar.powerChanged('Prepared');
assert.strictEqual(launches, 0, 'wait for the TV to finish waking');
bar.powerChanged('Active');
bar.powerChanged('Active');
bar.powerChanged('Screen Off');
bar.powerChanged('Screen Saver');
bar.powerChanged('Active');
assert.strictEqual(launches, 1);
assert.deepEqual(argsSeen[0], ['--initial']);
child.stdout.emit('data', util.toBuffer([75, 65, 76, 127, 76]));
assert.strictEqual(bar.keySeen(), true);
assert.strictEqual(bar.level(), null, 'no estimate before a valid report');
child.stdout.emit('data', util.toBuffer([25, 76, 153]));
assert.strictEqual(bar.level(), 25);
assert.deepEqual(muted, [25]);
assert.deepEqual(readings, [[25, false, false]], 'a key before the answer still draws the bar');
var old = child;
output({settings: {soundOutput: 'tv_speaker'}});
assert.strictEqual(ended, 1);
output({settings: {soundOutput: 'external_arc'}});
old.stdout.emit('data', util.toBuffer([76, 29]));
assert.strictEqual(bar.level(), null, 'the previous session cannot seed the next');
assert.deepEqual(argsSeen[1], ['--initial'], 'ask again on return to ARC');
child.stdout.emit('data', util.toBuffer([76, 127, 76, 128]));
assert.strictEqual(bar.level(), 0);
assert.deepEqual(readings[1], [0, true, true], 'seed mute and zero without drawing');
child.stdout.emit('data', util.toBuffer([76, 12]));
assert.deepEqual(readings[2], [12, false, false], 'a change from muted zero draws the bar');
child.emit('exit', 1);
assert.strictEqual(device.available(), false);
present = false;
device.detect();
present = true;
device.detect();
assert.strictEqual(launches, 2);
output({settings: {soundOutput: 'external_arc'}});
assert.strictEqual(launches, 3);
assert.deepEqual(argsSeen[2], ['--initial'], 'ask again after a reader failure');
paired = true;
bar.refresh();
assert(sonos.active);
assert.strictEqual(ended, 3);
paired = false;
bar.refresh();
assert.strictEqual(launches, 4);
assert.deepEqual(argsSeen[3], ['--initial'], 'ask again when the monitor takes over from Sonos');
clock.block(1600);
child.stdout.emit('data', util.toBuffer([76, 127, 76, 25]));
assert.deepEqual(readings[3], [25, false, true], 'a late reply after an unknown level stays quiet');
child.stdout.emit('data', util.toBuffer([76, 25]));
assert.deepEqual(readings[4], [25, false, true], 'a duplicate startup report stays quiet');
clock.block(3401);
child.stdout.emit('data', util.toBuffer([76, 25]));
assert.deepEqual(readings[5], [25, false, false], 'duplicates draw after five seconds');
enabled = false;
bar.refresh();
enabled = true;
bar.refresh();
output({settings: {soundOutput: 'external_arc'}});
assert.strictEqual(bar.level(), null);
assert.deepEqual(argsSeen[4], ['--initial'], 'ask again after re-enabling the bar on ARC');
child.stdout.emit('data', util.toBuffer([76, 25]));
assert.strictEqual(bar.level(), 25);
child.stdout.emit('data', util.toBuffer([76, 127, 76, 27, 76, 27]));
assert.deepEqual(readings.slice(6), [[25, false, true], [27, false, false], [27, false, true]],
  'unknown status preserves the last level and only the change draws');
closeOutput();
output({settings: {soundOutput: 'external_arc'}});
assert.strictEqual(bar.level(), null);
assert.deepEqual(argsSeen[5], ['--initial'], 'ask again after renewing the output subscription');
child.stdout.emit('data', util.toBuffer([76, 25, 76, 153]));
assert.deepEqual(muted, [25, 25], 'a mute change at the same level uses the normal mute path');
assert.deepEqual(readings.slice(9), [[25, false, true]]);
var beforeStandby = child;
bar.powerChanged('Active Standby');
assert.strictEqual(ended, 6);
assert.strictEqual(bar.level(), null, 'forget the previous level across standby');
beforeStandby.stdout.emit('data', util.toBuffer([76, 19]));
assert.strictEqual(bar.level(), null);
closeOutput();
output({settings: {soundOutput: 'external_arc'}});
paired = true;
bar.refresh();
assert(sonos.active);
paired = false;
bar.refresh();
assert.strictEqual(launches, 6, 'output renewal and source changes cannot start the reader in standby');
bar.powerChanged('Active');
assert.strictEqual(launches, 7);
assert.deepEqual(argsSeen[6], ['--initial'], 'ask once on wake with ARC unchanged');
output({settings: {soundOutput: 'tv_speaker'}});
bar.powerChanged('Standby');
bar.powerChanged('Active');
assert.strictEqual(launches, 7, 'wake without ARC does not start the reader');
output({settings: {soundOutput: 'external_arc'}});
assert.deepEqual(argsSeen[7], ['--initial'], 'ARC after wake starts the reader');
log = true;
setTimeout(function () {
  assert(lg.active, 'a late LG log replaces the monitor');
  assert.strictEqual(ended, 8);
  bar.powerChanged('Active Standby');
  assert(lg.active, 'the power gate only applies to the Linux reader');
  paired = true;
  bar.refresh();
  assert(sonos.active && !lg.active, 'a Sonos that answers goes before the log');
  quiet = true;
  bar.refresh();
  assert(lg.active && !sonos.active, 'the log while it does not');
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
      device.start({onLevel: function (r) { assert(!r.quiet, 'monitor-only reports draw immediately'); }});
      assert.deepEqual(argsSeen[argsSeen.length - 1], [], 'a monitor-only helper takes no arguments');
      child.stdout.emit('data', util.toBuffer([76, 25]));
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
