/**
 * test/test-game.js - The source's frame rate: the Game tab's stream and the
 * stats' cached one-shot read, sharing one bind.
 */

// Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
var assert = require('assert');
var events = require('events');
var luna = require('../server/lib/luna');

console.log('Running test-game.js ...');

var BIND = 'com.webos.service.utp.extinputs/bind';
var VRR = 'com.webos.service.utp.extinputs/getVRRInfo';

// Subscriptions stand in for luna-send children: the test sends their replies.
var subs = [];
luna.Subscription = function (uri, payload, appId, handlers) {
  this.uri = uri;
  this.payload = payload;
  this.handlers = handlers;
  this.running = false;
  subs.push(this);
};
luna.Subscription.prototype.start = function () { this.running = true; };
luna.Subscription.prototype.stop = function () { this.running = false; };
function running(uri) {
  return subs.filter(function (s) { return s.running && s.uri === uri; });
}

// Timers run when the test says, so the 15 s idle drop needs no waiting.
var timers = [];
var realSetTimeout = global.setTimeout;
var realClearTimeout = global.clearTimeout;
global.setTimeout = function (fn, ms) { var t = { fn: fn, ms: ms }; timers.push(t); return t; };
global.clearTimeout = function (t) { var i = timers.indexOf(t); if (i !== -1) timers.splice(i, 1); };
function fire(ms) {
  timers.filter(function (t) { return t.ms === ms; }).forEach(function (t) { global.clearTimeout(t); t.fn(); });
}

// One-shot calls go through the real cache, as tvweb.js wires it.
var calls = [];
var replies = {};
var cache = luna.createCache(function (uri, payload, cb) {
  calls.push({ uri: uri, payload: payload });
  cb(replies[payload.pipelineId] || null, '');
});
var ttls = [];
var game = require('../server/lib/game');
var names = require('../server/lib/names');
// A G5 (webOS 10) reported HDMI 3 under another app id: here HDMI 4 is also
// com.example.hdmi4, as telemetry's inputKey maps it.
game.init({
  lunaCached: function (uri, payload, ttl, cb) { ttls.push(ttl); cache.get(uri, payload, ttl, cb); },
  inputKey: function (appId) { return names.shortAppId(appId, { 'com.example.hdmi4': 'hdmi4' }); }
});

var HDMI4 = 'com.webos.app.hdmi4';
function readNow(appId) {
  var got;
  game.read(appId, function (r) { got = r; });
  return got;
}

// 1. The stats read binds, waits for the pipeline, and asks once per TTL
(function testOneShot() {
  var got = 'pending';
  game.read(HDMI4, function (r) { got = r; });
  assert.strictEqual(running(BIND).length, 1, 'an input on screen holds the bind');
  assert.strictEqual(got, 'pending', 'the read waits for the bind\'s first reply');
  replies.p1 = { returnValue: true, port: 'HDMI4', pipelineId: 'p1', vrrInfo: { frameRate: 119, vrrType: 'gsync' } };
  running(BIND)[0].handlers.message({ returnValue: true, broadcastId: 'p1' });
  assert.deepEqual(got, { frameRate: 119, vrrType: 'gsync', port: 'HDMI4' });
  assert.deepEqual(calls, [{ uri: VRR, payload: { pipelineId: 'p1', mode: 'GameOptimizer' } }]);
  assert.ok(ttls[0] > 0 && ttls[0] <= 5000, 'a few seconds of cache');
  assert.strictEqual(running(VRR).length, 0, 'the stats never start the stream');

  assert.deepEqual(readNow(HDMI4), got);
  assert.strictEqual(calls.length, 1, 'a second read within the TTL is served from the cache');
  assert.deepEqual(readNow('com.example.hdmi4'), got, 'HDMI 4 under another app id is still HDMI 4');
  // HDMI 4's pipeline reporting behind HDMI 2 is not HDMI 2's reading.
  assert.strictEqual(readNow('com.webos.app.hdmi2'), null);
  assert.strictEqual(running(BIND).length, 1, 'still the one bind');
  console.log('  ✓ the stats read is one cached call on the bound pipeline');
})();

// 2. The Game tab's stream shares the bind, and serves the stats while it runs
(function testStream() {
  game.frameRate();
  var stream = running(VRR);
  assert.strictEqual(stream.length, 1);
  assert.deepEqual(stream[0].payload, { subscribe: true, pipelineId: 'p1', mode: 'GameOptimizer', interval: 1000 });
  assert.strictEqual(running(BIND).length, 1, 'no second bind');
  stream[0].handlers.message({ returnValue: true, port: 'HDMI4', vrrInfo: { frameRate: 40, vrrType: 'gsync' } });
  assert.deepEqual(game.frameRate(), { frameRate: 40, vrrType: 'gsync', port: 'HDMI4' });

  cache.forget();
  var before = calls.length;
  assert.deepEqual(readNow(HDMI4), { frameRate: 40, vrrType: 'gsync', port: 'HDMI4' });
  assert.strictEqual(calls.length, before, 'no one-shot call while the stream runs');

  // Off the input the stats have no reading; the stream still holds the bind.
  assert.strictEqual(readNow('com.webos.app.netflix'), null);
  assert.strictEqual(running(BIND).length, 1);
  fire(15000);
  assert.strictEqual(running(VRR).length, 0, 'the stream stops 15 s after the last request');
  assert.strictEqual(running(BIND).length, 0, 'and with no input on screen, the bind goes too');
  console.log('  ✓ the Game tab\'s stream shares the bind and serves the stats while it runs');
})();

// 3. Leaving the input drops the bind without waiting for a read
(function testAppChanged() {
  cache.forget();
  readNow(HDMI4);
  running(BIND)[0].handlers.message({ returnValue: true, broadcastId: 'p2' });
  assert.strictEqual(running(BIND).length, 1);
  game.appChanged('com.webos.app.hdmi1');
  assert.strictEqual(running(BIND).length, 1, 'another input keeps it');
  game.appChanged('com.webos.app.netflix');
  assert.strictEqual(running(BIND).length, 0);
  game.appChanged(HDMI4);
  assert.strictEqual(running(BIND).length, 0, 'a switch to an input alone does not bind');

  // With no source change reported (no MQTT), the stats' hold lapses five
  // minutes after their last read; each read starts the five minutes again.
  readNow(HDMI4);
  running(BIND)[0].handlers.message({ returnValue: true, broadcastId: 'p2' });
  readNow(HDMI4);
  assert.strictEqual(timers.filter(function (t) { return t.ms === 300000; }).length, 1);
  fire(300000);
  assert.strictEqual(running(BIND).length, 0);

  // A bind that never answers leaves the read empty after its wait.
  var got = 'pending';
  game.read(HDMI4, function (r) { got = r; });
  fire(1500);
  assert.strictEqual(got, null);
  console.log('  ✓ the bind is held only while an input is on screen');
})();

// 3a. A TV that lets the wait run out (a B8, webOS 4.4) is not waited for at
// every read after it, until it answers
(function testSilentBind() {
  assert.strictEqual(readNow(HDMI4), null, 'the next read does not wait');
  assert.strictEqual(timers.filter(function (t) { return t.ms === 1500; }).length, 0);
  assert.strictEqual(running(BIND).length, 1, 'the bind stays open for a late answer');

  // Nor does the first read of a new bind, after leaving the input.
  game.appChanged('com.webos.app.netflix');
  assert.strictEqual(readNow(HDMI4), null);
  assert.strictEqual(running(BIND).length, 1);

  cache.forget();
  replies.late = { returnValue: true, port: 'HDMI4', vrrInfo: { frameRate: 50, vrrType: 'off' } };
  running(BIND)[0].handlers.message({ returnValue: true, broadcastId: 'late' });
  assert.deepEqual(readNow(HDMI4), { frameRate: 50, vrrType: 'off', port: 'HDMI4' }, 'a late answer is used');

  // It answered, so the next bind is waited for again.
  game.appChanged('com.webos.app.netflix');
  var got = 'pending';
  game.read(HDMI4, function (r) { got = r; });
  assert.strictEqual(got, 'pending');
  running(BIND)[0].handlers.message({ returnValue: true, broadcastId: 'late' });
  assert.strictEqual(got.frameRate, 50);
  game.stop();
  console.log('  ✓ a TV that never answers the bind is waited for once');
})();

// 3b. An input change disconnects the old pipeline and announces no new one:
// the bind is dropped, and the next reader binds afresh
(function testInputSwitch() {
  cache.forget();
  readNow(HDMI4);
  var first = running(BIND)[0];
  replies.p4 = { returnValue: true, port: 'HDMI4', vrrInfo: { frameRate: 119, vrrType: 'gsync' } };
  first.handlers.message({ returnValue: true, broadcastId: 'p4' });
  assert.strictEqual(readNow(HDMI4).frameRate, 119);

  first.handlers.message({ returnValue: true, broadcastId: 'p4', binded: false, status: 'disconnected' });
  assert.strictEqual(running(BIND).length, 0, 'the dead pipeline\'s bind is dropped');
  var got = 'pending';
  game.read('com.webos.app.hdmi1', function (r) { got = r; });
  var second = running(BIND)[0];
  assert.ok(second && second !== first, 'the next read binds afresh');
  replies.p5 = { returnValue: true, port: 'HDMI1', vrrInfo: { frameRate: 60, vrrType: 'off' } };
  second.handlers.message({ returnValue: true, broadcastId: 'p5' });
  assert.deepEqual(got, { frameRate: 60, vrrType: 'off', port: 'HDMI1' });
  assert.strictEqual(calls[calls.length - 1].payload.pipelineId, 'p5');

  // The stream likewise: dropped with the pipeline, and on the next request
  // started on the new one.
  game.frameRate();
  assert.strictEqual(running(VRR)[0].payload.pipelineId, 'p5');
  second.handlers.message({ returnValue: true, broadcastId: 'p5', binded: false, status: 'disconnected' });
  assert.strictEqual(running(VRR).length, 0);
  assert.strictEqual(running(BIND).length, 0);
  assert.deepEqual(game.frameRate(), { frameRate: 0, vrrType: 'off', port: null });
  var third = running(BIND)[0];
  assert.ok(third && third !== second);
  third.handlers.message({ returnValue: true, broadcastId: 'p6' });
  assert.strictEqual(running(VRR).length, 1);
  assert.strictEqual(running(VRR)[0].payload.pipelineId, 'p6');
  game.stop();
  console.log('  ✓ an input change drops the dead pipeline, and the next reader binds afresh');
})();

// 4. The route keeps its shape, from the stream
(function testRoute() {
  var routes = require('../server/lib/routes');
  var fg = 'com.webos.app.netflix';
  routes.init({
    config: { token: '', web: { enabled: true } },
    game: game,
    luna: function (uri, payload, cb) { cb({ returnValue: true, appId: fg }); }
  });
  function get(cb) {
    var req = new events.EventEmitter();
    req.url = '/api/game/fps';
    req.method = 'GET';
    req.headers = {};
    req.connection = { remoteAddress: '127.0.0.1' };
    var res = {
      setHeader: function () {},
      writeHead: function (code) { res.statusCode = code; },
      end: function (body) { cb(JSON.parse(String(body))); }
    };
    routes.handleRequest(req, res);
  }
  var bodies = [];
  get(function (b) { bodies.push(b); });
  running(BIND)[0].handlers.message({ returnValue: true, broadcastId: 'p3' });
  running(VRR)[0].handlers.message({ returnValue: true, port: 'HDMI4', vrrInfo: { frameRate: 119, vrrType: 'gsync' } });
  get(function (b) { bodies.push(b); });
  fg = HDMI4;
  get(function (b) { bodies.push(b); });
  assert.deepEqual(bodies, [
    { ok: true, fps: { frameRate: 0, vrrType: 'off', port: null } },
    { ok: true, fps: { frameRate: 0, vrrType: 'off', port: null } },
    { ok: true, fps: { frameRate: 119, vrrType: 'gsync', port: 'HDMI4' } }
  ]);
  game.stop();
  console.log('  ✓ /api/game/fps keeps its shape, from the stream');
})();

// 5. A TV without the service is not asked again
(function testUnsupported() {
  readNow(HDMI4);
  running(BIND)[0].handlers.message({ returnValue: false, errorCode: -1, errorText: 'Unknown method "bind" for category "/"' });
  assert.strictEqual(running(BIND).length, 0);
  var count = subs.length;
  assert.strictEqual(readNow(HDMI4), null);
  game.frameRate();
  assert.strictEqual(subs.length, count, 'no new luna-send');
  console.log('  ✓ a TV without the service is not asked again');
})();

// 6. webOS 5 lists the rate and type as strings
(function testSublists() {
  delete require.cache[require.resolve('../server/lib/game')];
  game = require('../server/lib/game');
  game.init({ lunaCached: function (uri, payload, ttl, cb) { cache.get(uri, payload, ttl, cb); } });
  cache.forget();
  // As a CX (webOS 5.6) answers with a 4K60 source on HDMI 4.
  replies.w1 = { returnValue: true, port: 'HDMI4', pipelineId: 'w1', vrrInfo: {
    sublist_1: '60.0Hz', sublist_2: 'FIXED', sublist_3: '3840 x 2160P@60', sublist_4: 'YCBCR422 8b TM HDR10  ',
    sublist_5: '', sublist_6: '', sublist_7: '', sublist_8: '', sublist_9: '', sublist_10: '' } };
  var got = 'pending';
  game.read(HDMI4, function (r) { got = r; });
  running(BIND)[0].handlers.message({ returnValue: true, broadcastId: 'w1' });
  assert.deepEqual(got, { frameRate: 60, vrrType: 'off', port: 'HDMI4' });

  game.frameRate();
  running(VRR)[0].handlers.message(replies.w1);
  assert.deepEqual(game.frameRate(), { frameRate: 60, vrrType: 'off', port: 'HDMI4' });
  game.stop();
  console.log('  ✓ webOS 5\'s sublist strings give the rate, and FIXED reads as off');
})();

// 7. The last hour's frame rates, kept only while a page asks for them
(function testHistory() {
  delete require.cache[require.resolve('../server/lib/game')];
  game = require('../server/lib/game');
  game.init({ lunaCached: function (uri, payload, ttl, cb) { cache.get(uri, payload, ttl, cb); } });
  var realNow = Date.now, now = 1000000;
  Date.now = function () { return now * 1000; };
  function seen(rate, type) {
    running(VRR)[0].handlers.message({ returnValue: true, port: 'HDMI4', vrrInfo: { frameRate: rate, vrrType: type || 'gsync' } });
  }
  assert.deepEqual(game.live(HDMI4, -60).history, [], 'nothing yet');
  running(BIND)[0].handlers.message({ returnValue: true, broadcastId: 'h1' });
  game.live(HDMI4);
  seen(118.4);
  assert.ok(!('history' in game.live(HDMI4)), 'the readings only where asked for');
  game.live(HDMI4);
  assert.deepEqual(game.live(HDMI4, -60).history, [now, 118.4], 'two pages asking keep one reading a second');
  now++;
  seen(90);
  assert.deepEqual(game.live(HDMI4, now - 1), { ok: true, fps: { frameRate: 90, vrrType: 'gsync', port: 'HDMI4' }, at: now, history: [now, 90] },
    'only the ones since');
  now++;
  assert.deepEqual(game.live('youtube.leanback.v4', now - 1).history, [], 'not behind an app');
  now++;
  seen(60, 'off');
  assert.deepEqual(game.live(HDMI4, now - 1).history, [], 'nor the signal\'s rate without VRR');
  seen(100);
  for (var i = 0; i < 3700; i++) { now++; game.live(HDMI4); }
  var all = game.live(HDMI4, -999999).history;
  assert.strictEqual(all.length, 7200, 'an hour at most');
  assert.strictEqual(all[0], now - 3599);
  now += 7200;
  assert.deepEqual(game.live('youtube.leanback.v4', -999999).history, [], 'and none older than an hour');
  Date.now = realNow;
  game.stop();
  console.log('  ✓ the last hour of frame rates');
})();

(function testCounter() {
  var mode = 'cinema', got = null, asked = [];
  game.init({ lunaCached: function (uri, payload, ttl, cb) {
    asked.push(uri.split('/').pop());
    if (/getSystemSettings$/.test(uri)) return cb({ returnValue: true, settings: { pictureMode: mode } });
    if (/getForegroundAppInfo$/.test(uri)) return cb({ returnValue: true, appId: HDMI4 });
    cb(null);
  } });
  game.counter(function (r) { got = r; });
  assert.deepEqual(got, { ok: true, rate: 0, vrr: false }, 'nothing outside a Game picture mode');
  assert.deepEqual(asked, ['getSystemSettings'], 'and nothing more is asked');
  assert.strictEqual(running(BIND).length, 0);
  mode = 'game';
  game.counter(function () {});
  running(BIND)[0].handlers.message({ returnValue: true, broadcastId: 'c1' });
  running(VRR)[0].handlers.message({ returnValue: true, port: 'HDMI4', vrrInfo: { frameRate: 87.4, vrrType: 'freesync' } });
  game.counter(function (r) { got = r; });
  assert.deepEqual(got, { ok: true, rate: 87.4, vrr: true });
  running(VRR)[0].handlers.message({ returnValue: true, port: 'HDMI4', vrrInfo: { frameRate: 60, vrrType: 'off' } });
  game.counter(function (r) { got = r; });
  assert.deepEqual(got, { ok: true, rate: 60, vrr: false }, 'without VRR, the signal\'s rate');
  game.stop();
  console.log('  \u2713 the rate drawn on the TV');
})();

global.setTimeout = realSetTimeout;
global.clearTimeout = realClearTimeout;
console.log('ALL test-game.js assertions passed!\n');
