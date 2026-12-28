/**
 * test/test-saver-idle-timer.js - LG's idle screen saver timer (webOS 10+)
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var screensavers = require('../server/lib/screensavers');

console.log('Running test-saver-idle-timer.js ...');

var calls = [];
var settingsReply = null;
var writeHandler = null;

function setup() {
  calls = [];
  screensavers.init({
    luna: function (uri, params, cb) {
      calls.push({ uri: uri, params: params });
      if (/getSystemSettings$/.test(uri)) return cb(settingsReply);
      if (/setSystemSettings$/.test(uri)) return cb(writeHandler ? writeHandler(params) : { returnValue: true });
      cb({ returnValue: true });
    },
    config: { allowControl: true }
  });
}

// 1. Reads string value + user flag, caches repeat reads, writes string + user flag.
setup();
settingsReply = { returnValue: true, settings: { screenSaverTimer: '10', checkChangedScreenSaverTimerByUser: 'default' } };
screensavers.readIdleTimer(function (n) {
  assert.strictEqual(n, 10);
  assert.strictEqual(calls.length, 1);
  screensavers.readIdleTimer(function (n2) {
    assert.strictEqual(n2, 10);
    assert.strictEqual(calls.length, 1, 'cached within TTL');
  });
});

screensavers.setIdleTimer(3, function (r) {
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.minutes, 3);
  assert.deepEqual(calls[calls.length - 1], {
    uri: 'com.webos.service.settings/setSystemSettings',
    params: { category: 'option', settings: { screenSaverTimer: '3', checkChangedScreenSaverTimerByUser: 'user' } }
  });
});
screensavers.readIdleTimer(function (n) {
  assert.strictEqual(n, 3, 'cache updated after write');
});
console.log('  ✓ reads, caches, and writes option.screenSaverTimer with user flag');

// 2. Falls back to writing screenSaverTimer alone if combined write is refused.
setup();
settingsReply = { returnValue: true, settings: { screenSaverTimer: '30', checkChangedScreenSaverTimerByUser: 'default' } };
screensavers.readIdleTimer(function (n) { assert.strictEqual(n, 30); });
writeHandler = function (params) {
  return params.settings.checkChangedScreenSaverTimerByUser ? { returnValue: false } : { returnValue: true };
};
screensavers.setIdleTimer('20', function (r) {
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.minutes, 20);
  assert.deepEqual(calls[calls.length - 1].params, { category: 'option', settings: { screenSaverTimer: '20' } });
});
writeHandler = null;
console.log('  ✓ falls back to screenSaverTimer alone when user flag write is refused');

// 3. Preserves numeric type when TV returns a number.
setup();
settingsReply = { returnValue: true, settings: { screenSaverTimer: 10 } };
screensavers.readIdleTimer(function (n) { assert.strictEqual(n, 10); });
screensavers.setIdleTimer(30, function (r) {
  assert.strictEqual(r.ok, true);
  assert.deepEqual(calls[calls.length - 1].params, { category: 'option', settings: { screenSaverTimer: 30 } });
});
console.log('  ✓ preserves numeric type when returned by the TV');

// 4. Rejects values outside LG's four allowed choices without calling Luna.
setup();
['0', '2', '4', '15', '60', 'abc', '', null, undefined].forEach(function (bad) {
  var before = calls.length;
  screensavers.setIdleTimer(bad, function (r) {
    assert.strictEqual(r.ok, false, 'rejects ' + JSON.stringify(bad));
    assert.strictEqual(calls.length, before, 'does not call Luna for ' + JSON.stringify(bad));
  });
});
console.log('  ✓ rejects values outside 3, 10, 20 and 30 minutes');

// 5. Marks unsupported TVs (webOS 2-9) cleanly and skips repeat Luna calls.
setup();
settingsReply = { returnValue: false, errorText: 'There is no matched result from DB' };
screensavers.readIdleTimer(function (n) {
  assert.strictEqual(n, null);
  assert.strictEqual(calls.length, 1);
  screensavers.readIdleTimer(function (n2) {
    assert.strictEqual(n2, null);
    assert.strictEqual(calls.length, 1, 'does not re-query once unsupported');
  });
});
console.log('  ✓ returns null and stops querying on TVs without option.screenSaverTimer');

console.log('ALL test-saver-idle-timer.js assertions passed!\n');
