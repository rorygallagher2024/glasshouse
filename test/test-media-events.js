/**
 * test/test-media-events.js - video.onplaying and the like for webOS 2's
 * browser, which has none (server/assets/media-events.js).
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var mediaEvents = require('../server/assets/media-events');

console.log('Running test-media-events.js ...');

function Video() { this.heard = {}; this.videoWidth = 0; this.videoHeight = 0; }
Video.prototype.onpause = null;
Video.prototype.addEventListener = function (name, fn) { (this.heard[name] = this.heard[name] || []).push(fn); };
Video.prototype.send = function (name) { var v = this; (v.heard[name] || []).forEach(function (fn) { fn.call(v, { type: name }); }); };
mediaEvents.add(Video.prototype);

var a = new Video(), b = new Video(), got = [];
assert.strictEqual(a.onplaying, null);
a.onplaying = function (e) { got.push('one ' + e.type + ' ' + (this === a)); };
a.send('playing');
a.onplaying = function () { got.push('two'); };
a.send('playing');
b.send('playing');
assert.deepEqual(got, ['one playing true', 'two'], 'the handler set last, on its own video only, called once each time');
assert.strictEqual(a.heard.playing.length, 1, 'one listener, however often it is set');
// As the player hands its handler on: v.ontimeupdate = v.onplaying.
a.ontimeupdate = a.onplaying;
a.send('timeupdate');
assert.strictEqual(got.length, 3);
a.onplaying = a.ontimeupdate = null;
a.send('playing');
a.send('timeupdate');
assert.strictEqual(got.length, 3, 'null takes it off');
console.log('  \u2713 a handler set as a property hears its event');

var sizes = 0;
a.onresize = function () { sizes++; };
a.videoWidth = 704; a.videoHeight = 396;
a.send('timeupdate'); a.send('timeupdate');
assert.strictEqual(sizes, 1, 'the size, once');
a.videoWidth = 1280; a.videoHeight = 720;
a.send('timeupdate');
assert.strictEqual(sizes, 2);
console.log('  \u2713 a new picture size is told, though the browser sends no resize');

b.onpause = function () {};
assert.ok(!b.heard.pause, 'a handler the browser has is left to it');
['home.html', 'hacamera.html'].forEach(function (page) {
  var text = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', page), 'utf8');
  assert.ok(text.indexOf("if (!('onplaying' in document.createElement('video')))") !== -1, page + ' loads it only where it is missing');
});
console.log('  \u2713 later browsers keep their own and load nothing');
console.log('ALL test-media-events.js assertions passed!\n');
