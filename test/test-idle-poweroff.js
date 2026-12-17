/**
 * test/test-idle-poweroff.js - Power off when the remote isn't used
 */

var assert = require('assert');
var idle = require('../server/lib/idlepoweroff');
var StateManager = require('../server/lib/state').StateManager;

console.log('Running test-idle-poweroff.js ...');

var MIN = 60000;

function setup(settings, opts) {
  opts = opts || {};
  var states = new StateManager();
  states.update('power', 'state', opts.state || 'Active');
  states.update('power', 'systemOn', opts.state ? opts.state === 'Active' : true);
  states.update('picture', 'pictureMode', opts.pictureMode || 'standard');
  var config = { allowPower: opts.allowPower !== false };
  if (settings) config.idlePowerOff = settings;
  var clock = { t: 1000000 };
  var calls = [], waiting = [], checks = [], watched = [];
  idle.init({
    config: config,
    liveState: { state: states },
    control: function (action, value, cb) { calls.push({ action: action, value: value }); cb({ ok: true }); },
    supported: function () { return opts.supported !== false; },
    watchKeys: function (on) { watched.push(on); },
    now: function () { return clock.t; },
    later: function (fn, ms) {
      var entry = { fn: fn, ms: ms, cancelled: false };
      waiting.push(entry);
      return function () { entry.cancelled = true; };
    },
    every: function (fn, ms) {
      var entry = { fn: fn, ms: ms, cancelled: false };
      checks.push(entry);
      return function () { entry.cancelled = true; };
    }
  });
  idle.start();
  return {
    config: config, states: states, calls: calls, watched: watched,
    pass: function (ms) { clock.t += ms; },
    check: function () { checks.filter(function (c) { return !c.cancelled; }).forEach(function (c) { c.fn(); }); },
    live: function () { return waiting.filter(function (w) { return !w.cancelled; }); },
    checking: function () { return checks.filter(function (c) { return !c.cancelled; }).length; },
    actions: function () { return calls.map(function (c) { return c.action; }); }
  };
}

(function testOffByDefault() {
  var t = setup(null);
  assert.strictEqual(idle.status().active, false);
  assert.strictEqual(t.checking(), 0, 'no checks while off');
  assert.deepStrictEqual(t.watched, [], 'the remote reader is not asked for');
  t.pass(600 * MIN);
  t.check();
  assert.deepStrictEqual(t.calls, []);
  console.log('  ✓ off until set, with nothing running');
})();

(function testWarnsThenSwitchesOff() {
  var t = setup({ minutes: 30 });
  assert.deepStrictEqual(t.watched, [true], 'the remote reader runs while it is on');
  t.pass(28 * MIN);
  t.check();
  assert.deepStrictEqual(t.calls, [], 'nothing before the last minute');
  t.pass(MIN);
  t.check();
  assert.deepStrictEqual(t.actions(), ['toast'], 'a toast a minute before');
  assert.ok(/30 minutes/.test(t.calls[0].value), 'the toast says how long');
  t.check();
  assert.strictEqual(t.actions().length, 1, 'one toast, not one each check');
  assert.strictEqual(t.live().length, 1);
  assert.strictEqual(t.live()[0].ms, MIN);
  t.live()[0].fn();
  assert.deepStrictEqual(t.actions(), ['toast', 'powerOff']);
  console.log('  ✓ a toast a minute before, then standby');
})();

(function testAKeyKeepsItOn() {
  var t = setup({ minutes: 30 });
  t.pass(29 * MIN);
  t.check();
  var wait = t.live()[0];
  idle.keyPressed(28);
  assert.strictEqual(t.live().length, 0, 'a key calls the warning off');
  wait.fn();
  assert.deepStrictEqual(t.actions(), ['toast'], 'and the TV stays on');
  t.pass(28 * MIN);
  t.check();
  assert.deepStrictEqual(t.actions(), ['toast'], 'the wait started again from the key');
  console.log('  ✓ any key keeps the TV on and starts the wait again');
})();

(function testVolumeKeys() {
  var t = setup({ minutes: 30 });
  t.pass(20 * MIN);
  idle.keyPressed(115);
  t.pass(20 * MIN);
  t.check();
  assert.deepStrictEqual(t.calls, [], 'volume counts by default');

  t = setup({ minutes: 30, volumeCounts: false });
  t.pass(20 * MIN);
  idle.keyPressed(115);
  idle.keyPressed(113);
  t.pass(9 * MIN);
  t.check();
  assert.deepStrictEqual(t.actions(), ['toast'], 'volume and mute do not count when set so');
  idle.keyPressed(114);
  assert.strictEqual(t.live().length, 1, 'nor do they call the warning off');
  idle.keyPressed(28);
  assert.strictEqual(t.live().length, 0, 'another key still does');
  console.log('  ✓ volume and mute count as use unless switched off');
})();

(function testDashboardAndHomeAssistant() {
  var t = setup({ minutes: 30 });
  t.pass(29 * MIN);
  t.check();
  idle.used();
  assert.strictEqual(t.live().length, 0);
  console.log('  ✓ a command from the dashboard or Home Assistant counts as use');
})();

(function testGameMode() {
  var t = setup({ minutes: 30 }, { pictureMode: 'game' });
  t.pass(120 * MIN);
  t.check();
  assert.deepStrictEqual(t.calls, [], 'kept on in Game mode');
  t.states.update('picture', 'pictureMode', 'standard');
  t.pass(29 * MIN);
  t.check();
  assert.deepStrictEqual(t.actions(), ['toast'], 'the wait counts from leaving Game mode');

  t = setup({ minutes: 30, skipGame: false }, { pictureMode: 'game' });
  t.pass(29 * MIN);
  t.check();
  assert.deepStrictEqual(t.actions(), ['toast'], 'unless switched off');
  t.states.update('picture', 'pictureMode', 'game');

  t = setup({ minutes: 30 });
  t.pass(29 * MIN);
  t.check();
  t.states.update('picture', 'pictureMode', 'game');
  t.live()[0].fn();
  assert.deepStrictEqual(t.actions(), ['toast'], 'a game started during the warning keeps it on');
  console.log('  ✓ kept on while the picture is in Game mode, unless switched off');
})();

(function testOnlyWhileOn() {
  var t = setup({ minutes: 30 });
  t.states.update('power', 'state', 'Active Standby');
  t.states.update('power', 'systemOn', false);
  t.pass(300 * MIN);
  t.check();
  assert.deepStrictEqual(t.calls, [], 'nothing in standby');
  t.states.update('power', 'state', 'Active');
  t.states.update('power', 'systemOn', true);
  t.pass(28 * MIN);
  t.check();
  assert.deepStrictEqual(t.calls, [], 'the wait counts from switching on');
  t.pass(MIN);
  t.check();
  assert.deepStrictEqual(t.actions(), ['toast']);
  t.states.update('power', 'systemOn', false);
  assert.strictEqual(t.live().length, 0, 'switched off during the warning: nothing left to do');

  t = setup({ minutes: 30 });
  t.states.update('power', 'state', 'Screen Off');
  t.pass(29 * MIN);
  t.check();
  assert.deepStrictEqual(t.actions(), ['toast'], 'counted with the screen off, as for music');
  console.log('  ✓ counted only while the TV is on, screen on or off');
})();

(function testRefusedWithoutPowerOrRemote() {
  var t = setup({ minutes: 30 }, { supported: false });
  assert.strictEqual(idle.status().active, false);
  assert.strictEqual(t.checking(), 0);
  assert.ok(idle.validate({ minutes: 30 }).error, 'refused where the remote cannot be read');
  assert.ok(!idle.validate({ minutes: 0 }).error, 'off is always allowed');

  t = setup({ minutes: 30 }, { allowPower: false });
  assert.strictEqual(idle.status().active, false);
  assert.ok(idle.validate({ minutes: 30 }).error, 'refused without allowPower');
  console.log('  ✓ not used where the remote cannot be read or power is not allowed');
})();

(function testValidate() {
  setup(null);
  assert.deepStrictEqual(idle.validate({ minutes: 60 }).value, { minutes: 60, volumeCounts: true, skipGame: true });
  assert.deepStrictEqual(idle.validate({ volumeCounts: false }).value, { minutes: 0, volumeCounts: false, skipGame: true });
  assert.ok(idle.validate({ minutes: 1441 }).error);
  assert.ok(idle.validate({ minutes: 1.5 }).error);
  assert.ok(idle.validate({ minutes: '60' }).error);
  assert.ok(idle.validate({ skipGame: 'yes' }).error);
  assert.ok(idle.validate({ other: 1 }).error);
  assert.ok(idle.validate(null).error);
  assert.ok(idle.validate([]).error);
  console.log('  ✓ settings are checked');
})();

(function testTurningOff() {
  var t = setup({ minutes: 30 });
  t.pass(29 * MIN);
  t.check();
  t.config.idlePowerOff = { minutes: 0 };
  idle.apply();
  assert.strictEqual(t.live().length, 0, 'the warning is called off');
  assert.strictEqual(t.checking(), 0, 'the checks stop');
  assert.deepStrictEqual(t.watched, [true, false], 'the remote reader is let go');
  console.log('  ✓ switching it off stops everything');
})();

console.log('ALL test-idle-poweroff.js assertions passed!');
