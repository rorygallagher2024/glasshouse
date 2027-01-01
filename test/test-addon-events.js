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
  console.log('test-addon-events.js passed');
}, 160);
