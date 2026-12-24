/**
 * test/test-tvchannels.js - lib/tvchannels gives Home Assistant the TV's own
 * channels as a select's options, says which is on in LG's Live TV or in
 * Glasshouse, and puts one on by its option, number or name.
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var tv = require('../server/lib/tvchannels');

console.log('Running test-tvchannels.js ...');

var answers = [], reads = 0, live = null, played = [], playing = null, here = {}, changed = 0, now = 1e12;
var home = {
  tvChannels: function (cb) { reads++; cb(answers.length > 1 ? answers.shift() : answers[0]); },
  liveChannel: function () { return live; },
  playChannel: function (pl, key, cb) { played.push(pl + ':' + key); cb({ ok: true }); }
};
var iptv = {
  tunerId: 'p0', nowPlaying: function () { return playing; },
  tunerChannelId: function (id) { return id === 'p0:t1' ? '1_101' : null; },
  tunerHereItem: function (id) { return here[id] || null; }
};
function start(list, retry) {
  answers = list; reads = 0; changed = 0;
  tv.init({ home: home, iptv: iptv, onList: function () { changed++; }, now: function () { return now; }, retryMs: retry || 5 });
  tv.read();
}
var LIST = [
  { id: '1_101', number: '101', name: 'BBC One HD' }, { id: '1_102', number: '102', name: 'BBC  Two' },
  { id: '2_5', number: '', name: 'ITV1' }, { id: '2_6', number: '', name: 'ITV1' }, { id: '2_7', number: '', name: 'None' },
  { id: 'ip1', number: '9001', name: 'LG Channels News', ip: true }, { id: '1_700', number: '700', name: 'Radio 4', radio: true }
];

start([LIST]);
assert.deepEqual(tv.options(), ['101 BBC One HD', '102 BBC Two', 'ITV1', 'ITV1 (4)', 'None (5)', '700 Radio 4']);
assert.strictEqual(changed, 1);
tv.read();
assert.strictEqual(changed, 1, 'the same list again is no change');
console.log('  ✓ every option is different, and LG Channels are left out');

assert.strictEqual(tv.state(), 'None');
live = '1_102';
assert.strictEqual(tv.state(), '102 BBC Two');
playing = { id: 'p0:t1', pl: 'p0' };
assert.strictEqual(tv.state(), '101 BBC One HD', 'one of the TV\'s channels playing in Glasshouse');
playing = { id: 'p9:x', pl: 'p9' };
assert.strictEqual(tv.state(), 'None', 'an internet channel is none of the TV\'s');
playing = null;
reads = 0;
live = '3_1';
assert.strictEqual(tv.state(), 'None');
assert.strictEqual(reads, 0, 'read a moment ago');
now += 11 * 60000;
answers = [LIST.concat([{ id: '3_1', number: '3', name: 'New' }])];
tv.state();
assert.strictEqual(reads, 1, 'a channel the list lacks has it read again');
assert.strictEqual(tv.state(), '3 New');
assert.strictEqual(changed, 2);
console.log('  ✓ the channel on is named, and one found since is looked up');

var tuned = [], said = null;
function lg(id, cb) { tuned.push(id); cb({ ok: true }); }
function result(r) { said = r; }
['102 BBC Two', '101', 'bbc one hd', '2_6'].forEach(function (v) { tv.tune(v, lg, result); assert.strictEqual(said.ok, true); });
assert.deepEqual(tuned, ['1_102', '1_101', '1_101', '2_6']);
['', 'BBC', '9001', null].forEach(function (v) { tv.tune(v, lg, result); assert.strictEqual(said.ok, false); });
assert.strictEqual(tuned.length, 4, 'nothing opened for one it does not have');
here['1_101'] = 'p0:t1';
tv.tune('101', lg, result);
assert.deepEqual(played, ['p0:t1']);
assert.strictEqual(tuned.length, 4, 'in Glasshouse where its owner watches them there');
console.log('  ✓ a channel is put on by its option, number, name or id');

// A TV still starting answers with nothing: asked again, and none after that is none.
start([null, [], LIST]);
assert.strictEqual(tv.known(), false);
setTimeout(function () {
  assert.strictEqual(tv.options().length, 6);
  start([[]]);
  setTimeout(function () {
    assert.strictEqual(reads, 4);
    assert.strictEqual(tv.known(), true);
    assert.deepEqual(tv.options(), []);
    start([null]);
    setTimeout(function () {
      assert.strictEqual(tv.known(), false, 'no answer is not the same as none');
      console.log('  ✓ an empty answer is asked again a few times');
      console.log('test-tvchannels.js passed');
    }, 120);
  }, 120);
}, 120);
