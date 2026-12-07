/**
 * test/test-app-update-mode.js - the Advanced tab's Update apps automatically
 * switch: LG's option.appUpdateMode read and written as 'auto' or 'manual',
 * and not offered where the TV has no such setting (#1927).
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var controls = require('../server/lib/controls');

console.log('Running test-app-update-mode.js ...');

var tv = { appUpdateMode: 'manual' };
var writes = [];
var refuse = false;
function luna(uri, payload, cb) {
  if (/getSystemSettings$/.test(uri)) {
    if (payload.category !== 'option' || payload.keys[0] !== 'appUpdateMode') return cb({ returnValue: false });
    if (!tv.hasOwnProperty('appUpdateMode')) return cb({ returnValue: false, errorKey: ['appUpdateMode'], settings: {} });
    return cb({ returnValue: true, settings: { appUpdateMode: tv.appUpdateMode } });
  }
  if (/setSystemSettings$/.test(uri)) {
    writes.push(payload);
    if (refuse) return cb({ returnValue: false });
    tv.appUpdateMode = payload.settings.appUpdateMode;
    return cb({ returnValue: true });
  }
  cb({ returnValue: false });
}
controls.init({ luna: luna, config: { allowControl: true }, updateSummary: function () { return { ok: true, appAutoUpdate: controls.appAutoUpdate() }; } });

controls.readAppUpdateMode(function (v) {
  assert.strictEqual(v, 'manual');
  assert.strictEqual(controls.appAutoUpdate(), false, 'manual, as LG ships it');

  controls.doControl('appAutoUpdate', true, function (r) {
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(writes[0], { category: 'option', settings: { appUpdateMode: 'auto' } });
    assert.strictEqual(controls.appAutoUpdate(), true);
    controls.doControl('appAutoUpdate', 'off', function (r2) {
      assert.ok(r2.ok, JSON.stringify(r2));
      assert.strictEqual(tv.appUpdateMode, 'manual');
      console.log('  ✓ switched on and off as auto and manual');

      refuse = true;
      controls.doControl('appAutoUpdate', true, function (r3) {
        assert.strictEqual(r3.ok, false, 'a refused write says so');
        assert.strictEqual(controls.appAutoUpdate(), false, 'and keeps the value read');
        refuse = false;
        console.log('  ✓ a write the TV refuses changes nothing');

        delete tv.appUpdateMode;
        controls.readAppUpdateMode(function (v2) {
          assert.strictEqual(v2, null);
          assert.strictEqual(controls.appAutoUpdate(), null, 'not offered');
          var before = writes.length;
          controls.doControl('appAutoUpdate', true, function (r4) {
            assert.strictEqual(r4.ok, false);
            assert.strictEqual(writes.length, before, 'nothing written where the TV has no such setting');
            console.log('  ✓ not offered, and nothing written, where the TV has no such setting');
            console.log('ALL test-app-update-mode.js assertions passed!\n');
          });
        });
      });
    });
  });
});
