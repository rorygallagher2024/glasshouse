'use strict';
/*
 * test/test-tv-updater.js - LG's updater held down beside blocked updates
 * (#2506): only while they are blocked, and let go when they are allowed.
 */
var assert = require('assert');
var controls = require('../server/lib/controls');
var routes = require('../server/lib/routes');

console.log('Running test-tv-updater.js ...');

var blocked = false, stopped = false, has = true, calls = [];
var services = {
  available: function (id) { return id === 'lgupdater' && has; },
  isDisabled: function (id) { return id === 'lgupdater' && stopped; },
  switchHidden: function (id, off, cb) { calls.push(id + ':' + off); stopped = off; cb({ ok: true }); }
};
var privacy = {
  tvUpdatesBlocked: function () { return blocked; },
  setTvUpdatesBlocked: function (on, cb) { blocked = on; cb({ ok: true }); }
};
routes.init({ updater: { updateSummary: function () { return { ok: true }; } }, privacy: privacy, services: services });
controls.init({ config: { allowControl: true }, privacy: privacy, services: services, updateSummary: routes.updateSummary });

function act(action, value) {
  var out = null;
  controls.doControl(action, value, function (r) { out = r; });
  assert.ok(out, action + ' answers');
  return out;
}

assert.strictEqual(act('stopTvUpdater', true).error, 'only while TV updates are blocked');
assert.deepEqual(calls, []);

act('blockTvUpdates', true);
assert.deepEqual(calls, [], 'blocking updates alone leaves the updater running');
var r = act('stopTvUpdater', true);
assert.strictEqual(r.tvUpdaterStopped, true);
assert.strictEqual(r.tvUpdatesBlocked, true);

r = act('blockTvUpdates', false);
assert.deepEqual(calls, ['lgupdater:true', 'lgupdater:false'], 'allowing updates lets it run again');
assert.strictEqual(r.tvUpdaterStopped, false);

act('blockTvUpdates', true);
act('stopTvUpdater', true);
assert.strictEqual(act('stopTvUpdater', false).tvUpdaterStopped, false, 'switched off by itself, updates stay blocked');
assert.strictEqual(blocked, true);

has = false;
assert.strictEqual(act('stopTvUpdater', true).error, 'not on this TV');
assert.strictEqual(routes.updateSummary().tvUpdaterStopped, null);

console.log('test-tv-updater.js passed');
process.exit(0);
