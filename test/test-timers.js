/**
 * test/test-timers.js - LG's On and Off Timers
 */

var assert = require('assert');
var timers = require('../server/lib/timers');

console.log('Running test-timers.js ...');

// As a C2 (webOS 9.2) reports them, with LG's range for the hour running to 24.
var c2 = {
  onTimerEnable: 'on', onTimerHour: '7', onTimerMinute: '5', onTimerWeekday: '62',
  onTimerAppId: 'com.webos.app.livetv', onTimerChannel: 'noChannel',
  offTimerEnable: 'off', offTimerHour: '24', offTimerMinute: '0', offTimerWeekday: '0',
  sleepTimer: 'off'
};
var t = timers.fromSettings(c2);
assert.deepEqual(t.on, { enabled: true, time: '07:05', days: [1, 2, 3, 4, 5] });
assert.deepEqual(t.off, { enabled: false, time: '00:00', days: [] });
console.log('  ✓ days come from a Sunday-first bitmask, 0 being once');

assert.strictEqual(timers.fromSettings({ sleepTimer: 'off' }), undefined);
assert.strictEqual(timers.fromSettings(null), undefined);
console.log('  ✓ a TV without the timers has none');

function fakeLuna(stored, homeApp) {
  var writes = [];
  var fn = function (uri, payload, cb) {
    if (/getSystemSettings$/.test(uri)) return cb({ returnValue: true, settings: stored });
    if (/getAppInfo$/.test(uri)) return cb({ returnValue: !!homeApp });
    writes.push(payload.settings);
    cb({ returnValue: true });
  };
  fn.writes = writes;
  return fn;
}

// c2's Off Timer is off, its On Timer on.
var luna = fakeLuna(c2, true);
timers.set(luna, { timer: 'off', time: '23:30', days: [0, 6] }, function (r) {
  assert.ok(r.ok);
  assert.deepEqual(luna.writes, [{ offTimerHour: '23', offTimerMinute: '30', offTimerWeekday: '65' }]);
});
console.log('  ✓ a timer that is off has its time and days stored, and stays off');

luna = fakeLuna(c2, true);
timers.set(luna, { timer: 'on', time: '06:45' }, function (r) {
  assert.ok(r.ok);
  assert.deepEqual(luna.writes, [{ onTimerEnable: 'off' }, { onTimerHour: '6', onTimerMinute: '45', onTimerAppId: 'com.webos.app.home' },
                                 { onTimerEnable: 'on' }]);
});
console.log('  ✓ a timer that is on is switched off, changed and switched on again, so LG\'s scheduler takes the change');

luna = fakeLuna(c2, true);
timers.set(luna, { timer: 'off', enabled: true }, function (r) {
  assert.ok(r.ok);
  assert.deepEqual(luna.writes, [{ offTimerEnable: 'off' }, { offTimerEnable: 'on' }]);
});
console.log('  ✓ switching a timer on arms it from off');

luna = fakeLuna(c2, true);
timers.set(luna, { timer: 'on', enabled: false }, function (r) {
  assert.ok(r.ok);
  assert.deepEqual(luna.writes, [{ onTimerEnable: 'off' }]);
});
console.log('  ✓ switching a timer off is one write');

var untuned = { onTimerEnable: 'off', onTimerAppId: 'com.webos.app.livetv', onTimerChannel: 'noChannel' };
luna = fakeLuna(untuned, true);
timers.set(luna, { timer: 'on', enabled: true }, function (r) {
  assert.ok(r.ok);
  assert.deepEqual(luna.writes, [{ onTimerEnable: 'off' }, { onTimerAppId: 'com.webos.app.home' }, { onTimerEnable: 'on' }]);
});
console.log('  ✓ switched on while set to Live TV with no channel, it turns the TV on to Home');

luna = fakeLuna(untuned, false);
timers.set(luna, { timer: 'on', enabled: true }, function (r) {
  assert.ok(r.ok);
  assert.deepEqual(luna.writes, [{ onTimerEnable: 'off' }, { onTimerEnable: 'on' }]);
});
console.log('  ✓ without a Home app (webOS 3-5), it is switched on as set, as LG\'s own menu does');

luna = fakeLuna({ onTimerEnable: 'off', onTimerAppId: 'com.webos.app.hdmi2', onTimerChannel: 'noChannel' }, true);
timers.set(luna, { timer: 'on', enabled: true }, function (r) {
  assert.deepEqual(luna.writes, [{ onTimerEnable: 'off' }, { onTimerEnable: 'on' }]);
});
console.log('  ✓ an input already chosen is kept');

[{ timer: 'on', time: '24:00' }, { timer: 'on', time: '7' }, { timer: 'on', days: [7] },
 { timer: 'on', days: '1' }, { timer: 'sleep', enabled: true }, { timer: 'on' }].forEach(function (bad) {
  luna = fakeLuna(c2, true);
  timers.set(luna, bad, function (r) { assert.ok(!r.ok, JSON.stringify(bad)); });
  assert.strictEqual(luna.writes.length, 0);
});
console.log('  ✓ bad times, days and timers are refused');

// Sleep timer: tvReservationAgent/timer/sleep/add + getRemainTime, with settingsservice fallback.
assert.strictEqual(timers.sleepFromRemain({ returnValue: true, sleepTimeSecond: 0 }), 'off');
assert.strictEqual(timers.sleepFromRemain({ returnValue: true, sleepTimeMinute: 0, sleepTimeSecond: 0 }), 'off');
assert.strictEqual(timers.sleepFromRemain({ returnValue: true, sleepTimeMinute: 0, sleepTimeSecond: 45 }), '10');
assert.strictEqual(timers.sleepFromRemain({ returnValue: true, sleepTimeMinute: 9, sleepTimeSecond: 58 }), '10');
assert.strictEqual(timers.sleepFromRemain({ returnValue: true, sleepTimeMinute: 28, sleepTimeSecond: 0 }), '30');
assert.strictEqual(timers.sleepFromRemain({ returnValue: true, sleepTimeMinute: 59, sleepTimeSecond: 59 }), '60');
assert.strictEqual(timers.sleepFromRemain({ returnValue: true, sleepTimeMinute: 180, sleepTimeSecond: 0 }), '120');
assert.strictEqual(timers.sleepFromRemain({ returnValue: false }), null);
assert.strictEqual(timers.sleepFromRemain(null), null);
assert.strictEqual(timers.sleepLeft({ returnValue: true, sleepTimeMinute: 119, sleepTimeSecond: 58 }), 7198);
assert.strictEqual(timers.sleepLeft({ returnValue: true, sleepTimeSecond: 45 }), 45);
assert.strictEqual(timers.sleepLeft({ returnValue: true, sleepTimeSecond: 0 }), null);
assert.strictEqual(timers.sleepLeft({ returnValue: false }), null);
assert.strictEqual(timers.sleepLeft(null), null);

var sleepCalls = [];
function sleepLuna(agentOk, remainReply, fallbackVal) {
  sleepCalls = [];
  return function (uri, params, cb) {
    sleepCalls.push({ uri: uri, params: params });
    if (uri === timers.SLEEP_ADD) return cb({ returnValue: !!agentOk });
    if (uri === timers.SLEEP_REMAIN) return cb(remainReply);
    if (/getSystemSettings$/.test(uri)) return cb({ returnValue: true, settings: { sleepTimer: fallbackVal || 'off' } });
    if (/setSystemSettings$/.test(uri)) return cb({ returnValue: true });
    cb({ returnValue: false });
  };
}

timers.setSleepTimer(sleepLuna(true), '30', function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(sleepCalls, [{ uri: timers.SLEEP_ADD, params: { sleepTimeMinute: '30' } }]);

timers.setSleepTimer(sleepLuna(true), 'off', function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(sleepCalls, [{ uri: timers.SLEEP_ADD, params: { sleepTimeMinute: '0' } }]);

timers.setSleepTimer(sleepLuna(false), '60', function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(sleepCalls, [
  { uri: timers.SLEEP_ADD, params: { sleepTimeMinute: '60' } },
  { uri: 'com.webos.service.settings/setSystemSettings', params: { category: 'time', settings: { sleepTimer: '60' } } }
]);

timers.setSleepTimer(sleepLuna(true), '15', function (r) {
  assert.strictEqual(r.ok, false);
  assert.strictEqual(sleepCalls.length, 0);
});

timers.getSleepTimer(sleepLuna(true, { returnValue: true, sleepTimeMinute: 29, sleepTimeSecond: 40 }), null, function (v) {
  assert.strictEqual(v, '30');
  assert.strictEqual(sleepCalls.length, 1);
});
timers.getSleepTimer(sleepLuna(false, { returnValue: false }, '60'), null, function (v) {
  assert.strictEqual(v, '60');
  assert.strictEqual(sleepCalls.length, 2);
});
timers.getSleepTimer(sleepLuna(false, { returnValue: false }), { sleepTimer: '90' }, function (v) {
  assert.strictEqual(v, '90');
  assert.strictEqual(sleepCalls.length, 1, 'uses pre-read fallback settings without another Luna call');
});
console.log('  ✓ sleep timer uses tvReservationAgent with settingsservice fallback');

console.log('ALL test-timers.js assertions passed!\n');
