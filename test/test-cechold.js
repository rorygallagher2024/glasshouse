'use strict';

var assert = require('assert');
var clock = require('./fake-clock');
var levels = require('../server/lib/ceclevel');
clock.install();

// The C1 displays a prediction after 250 ms. A receiver can still be
// answering earlier presses while the key continues to repeat.
function hold(direction) {
  var shown = [];
  var tracker = levels.create({onLevel: function (r) { shown.push(r.level); }});
  function key() { tracker.receive({step: direction}); }
  function report(n) { tracker.receive(levels.status(30 + n * direction)); }
  report(0);
  key();
  setTimeout(key, 180);
  setTimeout(key, 360);
  setTimeout(key, 540);
  setTimeout(function () { report(2); }, 920);
  setTimeout(key, 1100);
  setTimeout(key, 1350);
  setTimeout(key, 1600);
  setTimeout(function () { report(5); }, 1800);
  setTimeout(function () {
    for (var i = 1; i < shown.length; i++) {
      assert((shown[i] - shown[i - 1]) * direction >= 0, 'reversed while held: ' + shown);
    }
    assert.strictEqual(shown[shown.length - 1], 30 + direction * 7);
  }, 2100);
  setTimeout(function () {
    assert.strictEqual(shown[shown.length - 1], 30 + direction * 5, 'settle once after release');
    tracker.stop();
  }, 2510);
}
// A hold can accelerate even when an isolated press moves just one level.
function tapAfterHold(direction) {
  var shown = [];
  var tracker = levels.create({onLevel: function (r) { shown.push(r.level); }});
  var start = direction > 0 ? 12 : 32;
  tracker.receive(levels.status(start + direction * 16));
  for (var i = 0; i < 8; i++) tracker.receive({step: -direction});
  tracker.receive(levels.status(start));
  tracker.receive({step: direction});
  setTimeout(function () {
    assert.strictEqual(shown[shown.length - 1], start + direction, 'one tap after a hold');
    tracker.receive(levels.status(start + direction));
    assert.deepEqual(shown.slice(1), [start, start + direction, start + direction]);
    tracker.stop();
  }, 920);
}
// The C1 reported 14 after one + from 13, then 13 after one -.
// A two-level estimate must not hide the evidence that corrects it.
function correctDoubleStep(direction) {
  var shown = [];
  var tracker = levels.create({onLevel: function (r) { shown.push(r.level); }});
  tracker.receive(levels.status(5));
  for (var i = 1; i <= 4; i++) {
    tracker.receive({step: 1});
    tracker.receive(levels.status(5 + 2 * i));
  }
  assert.strictEqual(tracker.stepSize(), 2);
  tracker.receive({step: direction});
  setTimeout(function () {
    assert.strictEqual(shown.pop(), 13 + 2 * direction);
    tracker.receive(levels.status(13 + direction));
    assert.strictEqual(tracker.stepSize(), 1);
    assert.strictEqual(shown.pop(), 13 + direction);
    tracker.receive({step: -direction});
  }, 920);
  setTimeout(function () {
    assert.strictEqual(shown.pop(), 13);
    tracker.stop();
  }, 1300);
}
// Like a Denon, the receiver reports whole levels, 400 ms after
// each half step. Check both the learned step and the bar during a hold.
function slowHalfStep(direction, group, wait) {
  var shown = [];
  var tracker = levels.create({learnedWaitMs: wait, onLevel: function (r) { shown.push(r.level); }});
  var level = 30 - 8 * direction;
  tracker.receive(levels.status(level));
  function press() {
    level += direction / 2;
    var answer = Math.floor(level);
    tracker.receive({step: direction});
    setTimeout(function () { tracker.receive(levels.status(answer)); }, 400);
  }
  var at = 0;
  for (var i = 0; i < 16; i++) {
    setTimeout(press, at);
    at += (i + 1) % group ? 220 : 1200;
  }
  setTimeout(function () {
    assert.strictEqual(tracker.stepSize(), 0.5, 'half steps in groups of ' + group);
    assert.strictEqual(shown[shown.length - 1], 30);
    shown = [];
    for (var j = 0; j < 16; j++) setTimeout(press, j * 220);
  }, at);
  setTimeout(function () {
    shown.forEach(function (n) { assert((n - level) * direction <= 0, 'overshoot: ' + shown); });
    assert.strictEqual(shown[shown.length - 1], level);
    tracker.stop();
  }, at + 16 * 220 + 1200);
}

// A soundbar can skip repeats. One partial reply cannot establish a half step.
function mergedHold() {
  var tracker = levels.create({});
  tracker.receive(levels.status(30));
  for (var i = 0; i < 8; i++) tracker.receive({step: 1});
  setTimeout(function () { tracker.receive(levels.status(34)); }, 400);
  setTimeout(function () {
    assert.strictEqual(tracker.stepSize(), 1);
    tracker.stop();
  }, 1200);
}

// A key nothing answered, then the receiver's own remote the other way: each step shows as it is reported.
function ownRemote(direction, keys) {
  var shown = [];
  var tracker = levels.create({onLevel: function (r) { shown.push(r.level); }});
  tracker.receive(levels.status(30));
  for (var i = 0; i < keys; i++) tracker.receive({step: direction});
  function report(n) {
    tracker.receive(levels.status(30 - n * direction));
    assert.strictEqual(shown[shown.length - 1], 30 - n * direction, 'step ' + n + ' of the receiver\'s own remote');
  }
  [1, 2, 3, 4].forEach(function (n) { setTimeout(function () { report(n); }, 1500 + n * 400); });
  setTimeout(function () { tracker.stop(); }, 4500);
}
// The receiver goes no louder than 80. A key there is answered with the same level.
function loudest() {
  var shown = [];
  var tracker = levels.create({onLevel: function (r) { shown.push(r.level); }});
  function report() { tracker.receive(levels.status(80)); }
  report();
  tracker.receive({step: 1});
  setTimeout(function () {
    report();
    assert.strictEqual(shown[shown.length - 1], 80, 'one key');
  }, 920);
  setTimeout(function () {
    for (var i = 0; i < 6; i++) {
      setTimeout(function () { tracker.receive({step: 1}); }, i * 220);
      setTimeout(report, 920 + i * 220);
    }
  }, 3000);
  setTimeout(function () {
    assert.strictEqual(shown[shown.length - 1], 80, 'a held key, before it settles');
    tracker.stop();
  }, 3000 + 920 + 3 * 220 + 10);
}

[1, -1].forEach(function (direction) {
  ownRemote(direction, 1);
  ownRemote(direction, 3);
  slowHalfStep(direction, 1, 250);
  slowHalfStep(direction, 4, 250);
  slowHalfStep(direction, 16, 250);
  slowHalfStep(direction, 1, 0);
});
loudest();
mergedHold();
correctDoubleStep(1);
correctDoubleStep(-1);
tapAfterHold(1);
tapAfterHold(-1);
hold(1);
hold(-1);
process.on('beforeExit', function () { console.log('test-cechold.js passed'); });
