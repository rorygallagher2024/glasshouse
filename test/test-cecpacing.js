'use strict';

var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var controls = require('../server/lib/controls');
var device = require('../server/lib/cecdevice');
var util = require('../server/lib/util');
require('./fake-clock').install();

var child, sent = [], replies = [];
device.init({
  pathsReady: function () { return true; },
  probe: function (done) { done('R'); },
  launch: function () {
    child = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdin.end = function () {};
    child.stdout = new EventEmitter();
    return child;
  }
});
device.detect();
controls.init({
  config: {allowControl: true}, paceVolumeStep: device.paceVolumeStep,
  luna: function (uri, params, done) {
    sent.push(params.keyCode);
    done({returnValue: true});
  }
});
function step(n) {
  controls.doControl('volumeStep', n, function (result) { replies.push(result.ok); });
}
function data(bytes) { child.stdout.emit('data', util.toBuffer(bytes)); }
function start() { device.start({onLevel: function () {}}); }
step(1);
start();
step(-1);
step(-1);
assert.deepEqual(sent, [115, 114, 114], 'no monitor or old helper sends immediately');
sent = [];
replies = [];
data([80, 0]);
step(-1);
step(1);
step(-1);
assert.deepEqual(sent, [114], 'Luna success alone cannot release the next step');
data([82, 0, 75, 66, 75, 66, 76, 19, 82]);
assert.deepEqual(sent, [114], 'ignore unmatched release, repeats, report and split record');
data([0]);
assert.deepEqual(sent, [114, 115]);
data([75, 65, 82, 0]);
assert.deepEqual(sent, [114, 115, 114]);
assert.deepEqual(replies, [true, true, true]);
step(1);
device.stop();
assert.deepEqual(replies, [true, true, true, false], 'cancel on leaving ARC');
var old = child;
start();
data([80, 0, 75, 66]);
sent = [];
replies = [];
for (var i = 0; i < 5; i++) step(-1);
assert.deepEqual(replies, [false], 'bounded backlog while the physical key is down');
old.stdout.emit('data', util.toBuffer([82, 0]));
assert.deepEqual(sent, []);
data([82, 0]);
assert.deepEqual(sent, [114]);
device.stop();
assert.deepEqual(replies, [false, true, false, false, false]);
start();
data([80, 0]);
sent = [];
replies = [];
for (i = 0; i < 5; i++) step(-1);
for (i = 1; i <= 5; i++) {
  assert.strictEqual(sent.length, i);
  data([75, 66, 82, 0]);
}
assert.deepEqual(replies, [true, true, true, true, true]);
sent = [];
step(1);
step(-1);
assert.deepEqual(sent, [115]);
setTimeout(function () {
  assert.deepEqual(sent, [115, 114], 'missing feedback cannot wedge the queue or replay a step');
  data([75, 66]);
  replies = [];
  step(1);
  var hold = setInterval(function () { data([75, 66]); }, 250);
  setTimeout(function () {
    clearInterval(hold);
    data([82, 0]);
    assert.deepEqual(replies, [false], 'a held remote key expires queued taps');
    assert.deepEqual(sent, [115, 114]);
    device.stop();
    console.log('test-cecpacing.js passed');
  }, 2100);
}, 1500);
