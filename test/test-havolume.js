/**
 * test/test-havolume.js - a read-only Home Assistant media-player volume source
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var haVolume = require('../server/lib/havolume');

var listener = null;
var stopped = false;
var configured = true;
var entity = 'media_player.denon';
var haEntity = {
  configured: function () { return configured; },
  watchState: function (id, onState) {
    assert.strictEqual(id, 'media_player.denon');
    listener = onState;
    return function () { stopped = true; };
  }
};

var reports = [];
haVolume.init({ haEntity: haEntity, entity: function () { return entity; }, readMs: 0 });
assert.strictEqual(haVolume.target(), 'media_player.denon');
haVolume.start({ onLevel: function (report) { reports.push(report); } });
assert.ok(listener, 'the source watches pushed entity states');

listener({ ok: true, state: 'playing', attributes: { volume_level: 0.456, is_volume_muted: true } });
assert.deepEqual(reports, [{ level: 45.6, muted: true }]);
listener({ ok: true, state: 'playing', attributes: { volume_level: 0.456, is_volume_muted: true } });
assert.strictEqual(reports.length, 1, 'identical reports are deduplicated');
listener({ ok: true, state: 'playing', attributes: { volume_level: 0.5, is_volume_muted: false } });
assert.deepEqual(reports[1], { level: 50, muted: false });

entity = 'light.denon';
assert.strictEqual(haVolume.targetChanged(), true, 'entity changes trigger source selection again');
haVolume.stop();
assert.strictEqual(stopped, true, 'stopping removes the HA listener');

entity = 'media_player.denon';
configured = false;
assert.strictEqual(haVolume.target(), '', 'the source is unavailable without HA credentials');
console.log('test-havolume.js passed');
