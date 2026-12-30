/**
 * test/test-playercheck.js - LG's video player on webOS 2 (lib/playercheck):
 * asked after the TV's apps change whether it still starts, with the service
 * hub reading its permissions again until it does, and nothing touched where
 * it works or could not be asked.
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var player = require('../server/lib/playercheck');

console.log('Running test-playercheck.js ...');

var brokenFor, rereads, loads, unloads, refuse, onLoad, watchers = [];
var logged = [], realLog = console.log, realError = console.error;

function luna(uri, payload, cb) {
  var name = uri.split('/').pop();
  setTimeout(function () {
    if (name === 'load') {
      if (refuse) return cb(null);
      loads++;
      assert.ok(/^file:\/\/.*click\.wav$/.test(payload.uri));
      if (onLoad) onLoad();
      return cb({ returnValue: true, mediaId: 'm' + loads });
    }
    if (name === 'unload') { unloads++; assert.strictEqual(payload.mediaId, 'm' + loads); return cb({ returnValue: true }); }
    // Another app's playback is listed too, and says nothing about ours.
    cb([{ id: 'tv', type: 'tv' }, { id: 'other', type: 'media', processState: 'media_loaded' },
      { id: 'm' + loads, type: 'media', processState: rereads < brokenFor ? 'starting' : 'running' }]);
  }, 0);
}
function exec(cmd, args, opts, cb) {
  assert.strictEqual(cmd, 'ls-control');
  assert.deepEqual(args, ['scan-services']);
  rereads++;
  setTimeout(cb, 0);
}

function reset(broken) { brokenFor = broken; rereads = loads = unloads = 0; refuse = false; onLoad = null; logged = []; }
console.log = console.error = function (s) { logged.push(String(s)); };

function until(ready, then) {
  var tries = 0;
  (function look() {
    if (ready()) return setTimeout(then, 40);
    if (++tries > 400) { console.log = realLog; throw new Error('timed out: ' + JSON.stringify([rereads, loads, unloads, logged])); }
    setTimeout(look, 5);
  })();
}

reset(0);
player.start({ luna: luna, exec: exec, delaysMs: 2, watch: function (dir, opts, cb) { watchers.push({ dir: dir, cb: cb }); return { on: function () {} }; } });

until(function () { return unloads === 1; }, function () {
  assert.deepEqual([rereads, loads, logged.length], [0, 1, 0], 'a working player is asked once at start, and left alone');
  assert.deepEqual(watchers.map(function (w) { return w.dir; }),
    ['/media/cryptofs/apps/usr/palm/applications', '/media/developer/apps/usr/palm/applications']);

  // One app's install is many changes in the folder.
  reset(3);
  watchers[0].cb(); watchers[0].cb(); watchers[1].cb();
  until(function () { return logged.length === 1; }, function () {
    assert.deepEqual([rereads, loads, unloads], [3, 4, 4], 'read again until the player starts, and every try unloaded');
    assert.ok(/starts again after 3/.test(logged[0]), logged[0]);

    reset(99);
    watchers[1].cb();
    until(function () { return logged.length === 1; }, function () {
      assert.deepEqual([rereads, unloads], [8, 9], 'given up after eight');
      assert.ok(/does not start/.test(logged[0]), logged[0]);

      reset(99); refuse = true;
      watchers[1].cb();
      setTimeout(function () {
        assert.deepEqual([rereads, logged.length], [0, 0], 'no answer from the TV is no reason to change anything');

        // Another app arrives while the player is being asked.
        reset(0);
        onLoad = function () { onLoad = null; player.check('meanwhile'); };
        watchers[0].cb();
        until(function () { return loads === 2 && unloads === 2; }, function () {
          assert.strictEqual(rereads, 0);
          console.log = realLog; console.error = realError;
          console.log('All playercheck tests passed');
        });
      }, 60);
    });
  });
});
