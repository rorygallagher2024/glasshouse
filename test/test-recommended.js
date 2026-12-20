/**
 * test/test-recommended.js - Capability-aware recommended first-run preset (lib/recommended.js)
 *
 * Strict ES5: runs on node 0.10 / 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var recommended = require('../server/lib/recommended');

console.log('Running test-recommended.js ...');

function makeTempDir(prefix) {
  var d = path.join(os.tmpdir(), prefix + process.pid + '-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
  fs.mkdirSync(d);
  return d;
}

var dir = makeTempDir('tvweb-rec-');
var calls = [];
var doneCount = 0;

function makeOpts(overrides) {
  overrides = overrides || {};
  return {
    stateDir: dir,
    home: { enabled: function () { return !!overrides.homeOn; } },
    homebar: {
      status: function () { return { offered: overrides.hbOffered !== false, native: !!overrides.hbNative }; },
      enabled: function () { return !!overrides.hbOn; },
      enable: function (cb) { calls.push('homeBar'); cb({ ok: true }); }
    },
    inputBar: { allowed: function () { return overrides.inputAllowed !== false; } },
    settingsBar: { allowed: function () { return overrides.settingsAllowed !== false; } },
    remoteKeys: {
      hasCustomKeys: function () { return !!overrides.hasKeys; },
      setRemoteKey: function (key, action, id, cb) { calls.push('key:' + key + ':' + id); cb({ ok: true }); }
    },
    privacy: { adBlockMode: function () { return overrides.adblock || 'off'; } },
    screensavers: {
      screensaverList: function () { return { ok: true, held: !!overrides.saverHeld, modes: overrides.noClock ? [] : [{ id: 'clock', available: true }] }; },
      screensaverMode: function () { return overrides.saver || 'stock'; },
      setScreensaver: function (mode, level, cb) { calls.push('saver:' + mode + ':' + level); cb({ ok: true }); }
    },
    controls: {
      doControl: function (action, val, cb) { calls.push('ctl:' + action + (val !== null && val !== undefined ? ':' + val : '')); cb({ ok: true }); }
    },
    onDone: function () { doneCount++; }
  };
}

// 1. Fresh webOS 4-10 TV gets all 5 base recommended items, plus alwaysReady when supported.
recommended.init(makeOpts());
var st = recommended.status(false, false);
assert.strictEqual(st.eligible, true);
assert.deepEqual(st.items.map(function (i) { return i.id; }), ['homeBar', 'inputBar', 'settingsBar', 'privacy', 'screensaver']);
var stAR = recommended.status(false, true);
assert.deepEqual(stAR.items.map(function (i) { return i.id; }), ['homeBar', 'inputBar', 'settingsBar', 'privacy', 'screensaver', 'alwaysReady']);
assert.strictEqual(stAR.items[5].checked, true);
console.log('  ✓ webOS 4-10 fresh install offers base 5 items, plus alwaysReady when supported');

// 2. webOS 11 (native homebar / no JS key filter bars) offers privacy + clock screensaver (+ alwaysReady if supported).
recommended.init(makeOpts({ hbNative: true, inputAllowed: false, settingsAllowed: false }));
var st11 = recommended.status(false, true);
assert.strictEqual(st11.eligible, true);
assert.deepEqual(st11.items.map(function (i) { return i.id; }), ['privacy', 'screensaver', 'alwaysReady']);
console.log('  ✓ webOS 11 omits key-filter overlay bars from one-click setup');

// 3. Already customised via web dashboard skips recommended setup automatically.
[
  { homeOn: true },
  { hbOn: true },
  { hasKeys: true },
  { saver: 'clock' },
  { adblock: 'ads' }
].forEach(function (ov) {
  recommended.init(makeOpts(ov));
  var s = recommended.status(false);
  assert.strictEqual(s.customised, true);
  assert.strictEqual(s.eligible, false);
});
console.log('  ✓ already-customised TV skips recommended setup');

// 4. Demo mode still reports eligible without writing disk state.
recommended.init(makeOpts({ homeOn: true }));
assert.strictEqual(recommended.status(true).eligible, true);
var demoRes = null;
recommended.apply(['privacy'], function (r) { demoRes = r; }, true);
assert.strictEqual(demoRes.ok, true);
assert.deepEqual(demoRes.applied, ['privacy']);
assert.strictEqual(calls.length, 0, 'demo apply does not call TV controls');
console.log('  ✓ demo mode previews without side effects');

// 5. Real apply executes sequentially, records dismissal, and calls onDone.
recommended.init(makeOpts());
var applyRes = null;
recommended.apply(['homeBar', 'inputBar', 'settingsBar', 'privacy', 'screensaver', 'alwaysReady'], function (r) { applyRes = r; }, false, true);
assert.strictEqual(applyRes.ok, true);
assert.deepEqual(applyRes.applied, ['homeBar', 'inputBar', 'settingsBar', 'privacy', 'screensaver', 'alwaysReady']);
assert.deepEqual(calls, [
  'homeBar',
  'key:input:com.tvweb.inputbar',
  'key:settings:com.tvweb.settingsbar',
  'ctl:privacyAllOff',
  'saver:clock:dim',
  'ctl:alwaysReady:true'
]);
assert.strictEqual(doneCount, 1);
assert.strictEqual(recommended.status(false).eligible, false, 'not eligible again after apply');
console.log('  ✓ apply runs items sequentially and marks setup complete');

// 6. Dismiss permanently hides recommended setup on a fresh dir.
var dir2 = makeTempDir('tvweb-rec2-');
var o2 = makeOpts();
o2.stateDir = dir2;
recommended.init(o2);
assert.strictEqual(recommended.status(false).eligible, true);
recommended.dismiss();
assert.strictEqual(recommended.status(false).eligible, false);
assert.strictEqual(recommended.status(false).dismissed, true);
console.log('  ✓ dismiss hides recommended setup permanently');

// Clean up temp dirs.
[dir, dir2].forEach(function (d) {
  fs.readdirSync(d).forEach(function (f) { fs.unlinkSync(path.join(d, f)); });
  fs.rmdirSync(d);
});

console.log('test-recommended.js: all passed');
