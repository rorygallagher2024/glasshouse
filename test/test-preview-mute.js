/**
 * test/test-preview-mute.js - webOS 4 plays a preview's sound whatever the
 * <video>'s muted says, so Home has the TV mute the stream (lib/preview-mute)
 *
 * Runs followMuted from home.html with a <video>, timers and replies of its own.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var previewMute = require('../server/lib/preview-mute');

console.log('Running test-preview-mute.js ...');

var src = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home.html'), 'utf8');
function between(a, b) {
  var i = src.indexOf(a), j = src.indexOf(b, i);
  assert.ok(i !== -1 && j !== -1, a.trim() + ' is in home.html');
  return src.slice(i, j);
}

// supported: whether the TV needs it. type: the <source> open in the <video>.
function setup(supported, type) {
  var t = { timers: [], posts: [], on: {} };
  t.v = { muted: true, mediaId: 'stream-one', firstChild: { getAttribute: function () { return type; } },
    addEventListener: function (name, fn) { t.on[name] = fn; } };
  // As in test-home-video-idle.js: a closure, not a vm context (Node 0.10).
  new Function('$', 'data', 'postJson', 'setTimeout', 'clearTimeout',
    between('  var STREAM_MUTE_AT_MS', '  // A preview already playing takes'))(
    function () { return t.v; }, { supported: { streamMute: supported } },
    function (url, body, cb) { assert.strictEqual(url, '/api/home/preview-mute'); t.posts.push({ body: body, cb: cb }); },
    function (fn, ms) { t.timers.push({ fn: fn, ms: ms }); return t.timers.length; },
    function () { t.timers = []; });
  t.tick = function () { t.timers.shift().fn(); };
  t.sound = function (muted) { t.v.muted = muted; t.on.volumechange(); };
  return t;
}

['service/webos-broadcast', 'service/webos-external'].forEach(function (type) {
  var a = setup(true, type);
  a.on.playing();
  assert.strictEqual(a.posts.length, 0, 'not as it starts, when the TV would lose it');
  assert.ok(a.timers[0].ms >= 200 && a.timers[0].ms < 500, 'after the TV has joined the sound, before it is heard');
  a.tick();
  assert.deepEqual(a.posts[0].body, { media: 'stream-one', muted: true });
  a.posts[0].cb({ ok: true });
  a.tick();
  assert.strictEqual(a.posts.length, 2, 'sent again, as the first can be lost');
  a.posts[1].cb({ ok: true });
  a.sound(false);
  assert.strictEqual(a.timers.length, 0, 'nothing left to come');
  assert.deepEqual(a.posts[2].body, { media: 'stream-one', muted: false }, 'full screen, or Preview sound on: heard');
  a.on.playing();
  assert.strictEqual(a.posts.length, 3, 'given back once');
  a.sound(true);
  a.tick();
  assert.strictEqual(a.posts[3].body.muted, true, 'and muted again');
});
console.log('  \u2713 a channel\'s or input\'s preview is muted as it plays, and heard again');

var b = setup(true, 'service/webos-broadcast');
b.on.playing();
b.tick();
b.sound(false);
assert.strictEqual(b.posts.length, 1);
b.posts[0].cb({ ok: true });
assert.deepEqual(b.posts[1].body, { media: 'stream-one', muted: false }, 'a mute that lands late is taken back');

var c = setup(true, 'service/webos-broadcast');
c.on.playing();
c.tick();
c.v.mediaId = 'stream-two';
c.posts[0].cb({ ok: true });
c.sound(false);
assert.strictEqual(c.posts.length, 1, 'the stream before is gone, and its mute with it');
console.log('  \u2713 full screen, or the next channel, while the mute was asked for');

[setup(undefined, 'service/webos-broadcast'), setup(true, 'application/x-mpegURL')].forEach(function (d) {
  d.on.playing();
  assert.strictEqual(d.timers.length, 0, 'a browser that mutes by itself, or an internet stream');
});
console.log('  \u2713 only where the TV needs it, for a channel or input');

var calls = [], answer = { returnValue: true }, said = [];
function say(r) { said.push(r.ok); }
previewMute.init({ luna: function (uri, params, cb) { calls.push({ uri: uri, params: params }); cb(answer); } });
var media = 'a4Dc9988e157aFcE0e9BB9f7fBE35e5';
previewMute.set(media, true, say);
previewMute.set(media, false, say);
answer = { returnValue: false, errorText: 'Invalid Context' };
previewMute.set(media, false, say);
previewMute.set('not an id', true, say);
assert.deepEqual(said, [true, true, false, false]);
assert.deepEqual(calls.map(function (x) { return x.uri; }), ['com.webos.service.tv.avblock/startMute', 'com.webos.service.tv.avblock/stopMute', 'com.webos.service.tv.avblock/stopMute']);
assert.deepEqual(calls[0].params, { context: media, muteOwner: 'glasshouse-preview', audio: true, video: false }, 'its sound alone');
console.log('  \u2713 the TV is asked for that stream\'s sound alone');

console.log('test-preview-mute.js passed');
