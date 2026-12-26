/**
 * test/test-home-tuner-mute.js - webOS 4 plays a tuner preview's sound
 * whatever the <video>'s muted says, so Home has the TV mute the stream
 *
 * Runs muteTuner from home.html with a <video>, timers and replies of its own.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');

console.log('Running test-home-tuner-mute.js ...');

var src = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home.html'), 'utf8');
function between(a, b) {
  var i = src.indexOf(a), j = src.indexOf(b, i);
  assert.ok(i !== -1 && j !== -1, a.trim() + ' is in home.html');
  return src.slice(i, j);
}

// old: webOS 4. type: the <source> open in the <video>.
function setup(old, type) {
  var t = { timers: [], posts: [], v: { muted: true, mediaId: '', firstChild: { getAttribute: function () { return type || 'service/webos-broadcast'; } } } };
  // As in test-home-video-idle.js: a closure, not a vm context (Node 0.10).
  t.mute = new Function('$', 'oldBroadcast', 'postJson', 'setTimeout', 'clearTimeout',
    between('  var TUNER_MUTE_MS', '  // A preview already playing takes') + 'return muteTuner;')(
    function () { return t.v; }, function () { return old; },
    function (url, body, cb) { assert.strictEqual(url, '/api/iptv/tuner-mute'); t.posts.push({ body: body, cb: cb }); },
    function (fn) { t.timers.push(fn); return t.timers.length; }, function () { t.timers = []; });
  t.tick = function () { var due = t.timers; t.timers = []; due.forEach(function (fn) { fn(); }); };
  return t;
}

var a = setup(true);
a.mute();
assert.strictEqual(a.posts.length, 0, 'the stream has no id yet');
a.v.mediaId = 'stream-one';
a.tick();
assert.deepEqual(a.posts[0].body, { media: 'stream-one', muted: true });
a.posts[0].cb({ ok: false });
a.tick();
assert.strictEqual(a.posts.length, 2, 'refused as it opens: asked again');
a.posts[1].cb({ ok: true });
a.tick();
a.mute();
assert.strictEqual(a.posts.length, 2, 'asked no more once muted');
a.v.muted = false;
a.mute();
assert.deepEqual(a.posts[2].body, { media: 'stream-one', muted: false }, 'full screen, or Preview sound on: heard');
a.mute();
assert.strictEqual(a.posts.length, 3, 'given back once');
console.log('  \u2713 a tuner preview is muted once the TV knows it, and heard again');

var b = setup(true);
b.v.mediaId = 'stream-two';
b.mute();
b.v.muted = false;
b.mute();
assert.strictEqual(b.posts.length, 1);
b.posts[0].cb({ ok: true });
assert.deepEqual(b.posts[1].body, { media: 'stream-two', muted: false }, 'a mute that lands late is taken back');
console.log('  \u2713 opened full screen while the mute was asked for');

var c = setup(true);
c.v.mediaId = 'stream-three';
c.mute();
c.posts[0].cb({ ok: false, never: true });
c.tick();
c.mute();
assert.strictEqual(c.posts.length, 1, 'a TV without the call is not asked again');
[setup(false), setup(true, 'service/webos-external')].forEach(function (d) {
  d.v.mediaId = 'stream-four';
  d.mute();
  assert.strictEqual(d.posts.length, 0, 'a newer TV mutes by itself, and an input is not a tuner');
});
console.log('  \u2713 asked only of webOS 4, for a tuner');

console.log('test-home-tuner-mute.js passed');
