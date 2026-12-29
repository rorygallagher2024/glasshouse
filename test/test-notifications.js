/**
 * test/test-notifications.js - energy-saving confirmation popup is only
 * approved right after Glasshouse changes energySaving, never unsolicited;
 * plus qmlcheck network detection for JS fetch().
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var luna = require('../server/lib/luna');
var notifications = require('../server/lib/notifications');
var qmlcheck = require('../server/lib/qmlcheck');

console.log('Running test-notifications.js ...');

var lastSub = null;
var origSub = luna.Subscription;
luna.Subscription = function (uri, payload, caller, handlers) {
  this.uri = uri;
  this.payload = payload;
  this.caller = caller;
  this.handlers = handlers || {};
  this.started = false;
  lastSub = this;
};
luna.Subscription.prototype.start = function () { this.started = true; };
luna.Subscription.prototype.stop = function () { this.started = false; };

var now = 100000;
var sentKeys = [];
var state = notifications.init({
  now: function () { return now; },
  energySavingWindowMs: 5000,
  luna: function (uri, payload, cb) {
    sentKeys.push({ uri: uri, payload: payload });
    cb({ returnValue: true });
  }
});

var energyAlert = {
  alertAction: 'open',
  alertInfo: {
    sourceId: 'com.webos.service.tvservice.noti',
    modal: true,
    launchParams: '{"category":"picture","key":"energySaving"}'
  }
};

assert.strictEqual(notifications.matchesEnergySaving(energyAlert), true);

// Unsolicited popup (e.g. owner using LG Settings directly): ignored.
lastSub.handlers.message(energyAlert);
assert.strictEqual(sentKeys.length, 0, 'unsolicited energy-saving popup is ignored');

// After Glasshouse changes energySaving: approved once within the window.
state.expectEnergySaving();
lastSub.handlers.message(energyAlert);
assert.strictEqual(sentKeys.length, 1, 'expected energy-saving popup is approved');
assert.strictEqual(sentKeys[0].payload.keyCode, 28);

// A second popup right after is ignored (window cleared once handled).
lastSub.handlers.message(energyAlert);
assert.strictEqual(sentKeys.length, 1, 'second popup is not auto-approved');

// Expired window: ignored.
state.expectEnergySaving();
now += 6000;
lastSub.handlers.message(energyAlert);
assert.strictEqual(sentKeys.length, 1, 'expired energy-saving window is ignored');

var closed = [], ran = [], allowed = true;
var stb = notifications.init({
  now: function () { return now; },
  stbAction: function () { return allowed ? 'netflix' : undefined; },
  runStbAction: function (id) { ran.push(id); },
  luna: function (uri, payload, cb) {
    assert.strictEqual(uri, 'com.webos.notification/closeAlert');
    closed.push(payload.alertId);
    cb({ returnValue: closed.length !== 2 });
  }
});
var wizard = { alertAction: 'open', timestamp: now, alertInfo: {
  sourceId: 'com.webos.service.mrcu', modal: true, alertId: 'com.webos.service.mrcu-123',
  buttons: [{}, { action: { launchParams: { id: 'com.webos.app.connectionwizard', params: { type: 'urcu' } } } }]
} };
stb.watchStb(true);
lastSub.handlers.message(wizard);
assert.deepEqual(closed, []);
stb.stbPress();
assert.deepEqual(closed, ['com.webos.service.mrcu-123']);
assert.deepEqual(ran, ['netflix']);
stb.stbPress();
lastSub.handlers.message(energyAlert);
assert.strictEqual(closed.length, 1);
now += 1000;
wizard.timestamp = now;
lastSub.handlers.message(wizard);
assert.strictEqual(closed.length, 1, 'stale press');
stb.stbPress();
assert.strictEqual(closed.length, 2);
assert.strictEqual(ran.length, 1, 'close failed');
stb.stbPress();
allowed = false;
lastSub.handlers.message(wizard);
assert.strictEqual(closed.length, 2, 'profile changed');
stb.watchStb(false);
assert.strictEqual(lastSub.started, false);

// qmlcheck detects JS fetch() as reaching the network.
var reachesFetch = qmlcheck.reaches('function load() { fetch("/api/something"); }');
assert.ok(reachesFetch.some(function (m) { return /network/i.test(m); }), 'fetch() flagged as reaching the network');

luna.Subscription = origSub;
console.log('test-notifications.js passed');
