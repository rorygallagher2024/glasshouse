'use strict';
var assert = require('assert');
var live = require('../server/lib/state').init({});
var watch = require('../server/lib/addon-events').watch;
var config = { allowControl: true };
var received = [];
var changes = [];
var power = live.groups.power;
var application = live.groups.application;
var hdmi = 'com.webos.app.hdmi';

// Feed the real subscription handlers without starting luna-send.
[power, application].forEach(function (group) {
  group.subscription.start = function () {};
  group.start();
});
require('./fake-clock').install();
watch({ liveState: live, config: config, delay: 10, addons: {
  APP_PREFIX: 'com.tvweb.addon.',
  powerChanged: function (change) { changes.push(change); },
  sourceChanged: function (id, port) { received.push([id, port]); }
} });

function app(id) { application._message({ appId: id }); }
function state(value) { power._message({ state: value }); }

state('Active');
app('first');
app('first');
setTimeout(function () {
  assert.deepEqual(received, [], 'the first answer and repeats are silent');
  app(hdmi + '1');
  app(hdmi + '2');
  app(hdmi + '2');
}, 20);
setTimeout(function () {
  assert.deepEqual(received, [[hdmi + '2', 2]]);
  app('com.tvweb.addon.other');
  app(hdmi + '2');
}, 40);
setTimeout(function () {
  assert.strictEqual(received.length, 1, 'returning from an add-on does not loop');
  app('player');
}, 60);
setTimeout(function () {
  assert.deepEqual(received.pop(), ['player', null]);
  app('cancelled');
  state('Active Standby');
  app('asleep');
  state('Active');
  app('pending');
  application.subscription.handlers.close(1, null);
}, 80);
setTimeout(function () {
  app('replacement');
  app('invalid?query');
}, 100);
setTimeout(function () {
  app('blocked');
  config.allowControl = false;
}, 120);
setTimeout(function () {
  config.allowControl = true;
  app('com.tvweb.addon.other');
}, 140);
setTimeout(function () {
  assert.strictEqual(received.length, 1, 'no stale, disabled, invalid or add-on events');
  assert.deepEqual(changes, ['standby', 'wake']);
  changes.length = 0;
  state('Screen Saver');
  state('ScreenOff');
  state('Active');
  state('Processing');
  state('unknown');
  state('On');
  assert.deepEqual(changes, [], 'picture and transient states are silent');
  state('Request Power Off');
  state('Prepare Suspend');
  state('Active Standby');
  state('Suspend');
  state('Prepared');
  state('Active');
  state('Active');
  assert.deepEqual(changes, ['standby', 'wake'], 'one event per transition');
  changes.length = 0;
  power.subscription.handlers.close(1, null);
  state('Active Standby');
  state('Standby');
  assert.deepEqual(changes, [], 'no standby on reconnect');
  state('Active');
  assert.deepEqual(changes, ['wake']);
  changes.length = 0;
  config.allowControl = false;
  state('Active Standby');
  state('Active');
  config.allowControl = true;
  state('Active');
  power.subscription.handlers.close(1, null);
  state('Prepared');
  state('Active');
  assert.deepEqual(changes, [], 'no catch-up or invented wake on a cold start');
  testStartupEvents();
}, 160);

function testStartupEvents() {
  var fs = require('fs');
  var os = require('os');
  var path = require('path');
  var tmpFile = path.join(os.tmpdir(), 'glasshouse-startup-' + process.pid + '-' + Date.now());
  function makeRunner(opts) {
    var l = require('../server/lib/state').init({});
    var p = l.groups.power, a = l.groups.application;
    [p, a].forEach(function (g) { g.subscription.start = function () {}; g.start(); });
    var startups = [], powerEvs = [];
    watch({
      liveState: l,
      config: opts.config || { allowControl: true },
      delay: 10,
      bootId: function () { return opts.bootId; },
      startupFile: tmpFile,
      power: opts.power,
      addons: {
        APP_PREFIX: 'com.tvweb.addon.',
        powerChanged: function (c) { powerEvs.push(c); },
        powerStarted: function (r) { startups.push(r); },
        sourceChanged: function () {}
      }
    });
    return { power: p, startups: startups, powerEvs: powerEvs };
  }

  try { fs.unlinkSync(tmpFile); } catch (e) {}
  var r1 = makeRunner({ bootId: 'boot-1 m1', power: { whenReady: function (cb) { cb({ onReason: 'remoteKey' }); } } });
  r1.power._message({ state: 'Active' });
  assert.deepEqual(r1.startups, ['remoteKey'], 'cold boot while active sends startup with onReason');
  assert.deepEqual(r1.powerEvs, [], 'cold boot does not send wake');

  // Reconnect in same process does not re-send startup.
  r1.power.subscription.handlers.close(1, null);
  r1.power._message({ state: 'Active' });
  assert.deepEqual(r1.startups, ['remoteKey'], 'reconnect does not re-send startup');

  // Glasshouse restart in same TV boot does not re-send startup.
  var r2 = makeRunner({ bootId: 'boot-1 m1', power: { whenReady: function (cb) { cb({ onReason: 'remoteKey' }); } } });
  r2.power._message({ state: 'Active' });
  assert.deepEqual(r2.startups, [], 'restart in same boot skips startup');

  // New TV boot starting in Active Standby skips startup, and later wake sends wake only.
  var r3 = makeRunner({ bootId: 'boot-2 m2', power: { whenReady: function (cb) { cb({ onReason: 'alwaysOn' }); } } });
  r3.power._message({ state: 'Active Standby' });
  assert.deepEqual(r3.startups, [], 'boot into standby skips startup');
  r3.power._message({ state: 'Active' });
  assert.deepEqual(r3.startups, [], 'waking after boot into standby does not send startup');
  assert.deepEqual(r3.powerEvs, ['wake'], 'normal wake still sends one wake');

  // Missing reason passes null; disabled controls skip startup.
  var r4 = makeRunner({ bootId: 'boot-3 m3', power: { whenReady: function (cb) { cb({ onReason: null }); } } });
  r4.power._message({ state: 'Active' });
  assert.deepEqual(r4.startups, [null], 'missing reason passes null');

  var r5 = makeRunner({ bootId: 'boot-4 m4', config: { allowControl: false }, power: { whenReady: function (cb) { cb({ onReason: 'remoteKey' }); } } });
  r5.power._message({ state: 'Active' });
  assert.deepEqual(r5.startups, [], 'disabled controls skip startup');

  try { fs.unlinkSync(tmpFile); } catch (e) {}
  console.log('test-addon-events.js passed');
}
