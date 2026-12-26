/**
 * test/test-home-stream-mute.js - webOS 4 plays a preview's sound
 * whatever the <video>'s muted says, so Home has the TV mute the stream
 *
 * Runs muteStream from home.html with a <video>, timers and replies of its own.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');

console.log('Running test-home-stream-mute.js ...');

var src = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home.html'), 'utf8');
function between(a, b) {
  var i = src.indexOf(a), j = src.indexOf(b, i);
  assert.ok(i !== -1 && j !== -1, a.trim() + ' is in home.html');
  return src.slice(i, j);
}

// webos: the TV's version. type: the <source> open in the <video>.
function setup(webos, type) {
  var t = { timers: [], posts: [], v: { muted: true, mediaId: '', firstChild: { getAttribute: function () { return type || 'service/webos-broadcast'; } },
    addEventListener: function (name, fn) { assert.strictEqual(name, 'playing'); t.playing = fn; } } };
  // As in test-home-video-idle.js: a closure, not a vm context (Node 0.10).
  t.mute = new Function('$', 'data', 'postJson', 'setTimeout', 'clearTimeout',
    between('  var STREAM_MUTE_AT_MS', '  // A preview already playing takes') + 'return muteStream;')(
    function () { return t.v; }, { supported: { webos: webos } },
    function (url, body, cb) { assert.strictEqual(url, '/api/iptv/stream-mute'); t.posts.push({ body: body, cb: cb }); },
    function (fn, ms) { t.timers.push({ fn: fn, ms: ms }); return fn; },
    function (id) { t.timers = t.timers.filter(function (x) { return x.fn !== id; }); });
  t.tick = function () { t.timers.shift().fn(); };
  return t;
}

var a = setup('4.4.3');
a.v.mediaId = 'stream-one';
a.playing();
assert.strictEqual(a.posts.length, 0, 'not as it starts, when the TV would lose it');
assert.ok(a.timers[0].ms >= 200 && a.timers[a.timers.length - 1].ms < 1200, 'after the TV has joined the sound, before it is heard');
a.tick();
assert.deepEqual(a.posts[0].body, { media: 'stream-one', muted: true });
a.posts[0].cb({ ok: true });
a.tick();
assert.strictEqual(a.posts.length, 2, 'sent again, as the first can be lost');
a.posts[1].cb({ ok: true });
a.v.muted = false;
a.mute();
assert.strictEqual(a.timers.length, 0, 'nothing left to come');
assert.deepEqual(a.posts[2].body, { media: 'stream-one', muted: false }, 'full screen, or Preview sound on: heard');
a.mute();
assert.strictEqual(a.posts.length, 3, 'given back once');
console.log('  \u2713 a tuner preview is muted as it plays, and heard again');

var b = setup('4.4.3');
b.v.mediaId = 'stream-two';
b.playing();
b.tick();
b.v.muted = false;
b.mute();
assert.strictEqual(b.posts.length, 1);
b.posts[0].cb({ ok: true });
assert.deepEqual(b.posts[1].body, { media: 'stream-two', muted: false }, 'a mute that lands late is taken back');
console.log('  \u2713 opened full screen while the mute was asked for');

var e = setup('4.4.3', 'service/webos-external');
e.v.mediaId = 'stream-hdmi';
e.playing();
e.tick();
assert.deepEqual(e.posts[0].body, { media: 'stream-hdmi', muted: true }, 'an HDMI input too');

var c = setup('4.4.3');
c.v.mediaId = 'stream-three';
c.playing();
c.tick();
c.posts[0].cb({ ok: false, never: true });
c.tick();
c.playing();
assert.strictEqual(c.posts.length, 1, 'a TV without the call is not asked again');
assert.strictEqual(c.timers.length, 0);
[setup('3.9.0'), setup('5.3.0'), setup('9.2.2'), setup('4.4.3', 'application/x-mpegURL')].forEach(function (d) {
  d.v.mediaId = 'stream-four';
  d.playing();
  assert.strictEqual(d.timers.length, 0, 'no other webOS, and no internet stream');
});
console.log('  \u2713 asked only of webOS 4, for a channel or input');

console.log('test-home-stream-mute.js passed');
