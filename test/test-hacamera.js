/**
 * test/test-hacamera.js - A camera card sent to command/haCamera opens the
 * camera app, installed the first time, and its button, Back, its time
 * running out or a newer card each end it with one event; the camera is
 * handed out only for the card's own token while it stands.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');

// Timers are kept rather than run, so the server's own timeout fires when
// the test says.
var timers = [];
global.setTimeout = function (fn, ms) { var t = { fn: fn, ms: ms, unref: function () {} }; timers.push(t); return t; };
global.clearTimeout = function (t) { var i = timers.indexOf(t); if (i !== -1) timers.splice(i, 1); };

var haCamera = require('../server/lib/hacamera');

console.log('Running test-hacamera.js ...');

var launches = [], events = [], appActions = [], installedNow = false, refuseLaunch = false;
function tok() { return launches[launches.length - 1].params.token; }
haCamera.init({
  luna: function (uri, params, cb) {
    if (uri === 'com.webos.applicationManager/launch') launches.push(params);
    cb(refuseLaunch ? { returnValue: false, errorText: 'no' } : { returnValue: true });
  },
  tvApp: function (action, cb) {
    appActions.push(action);
    if (action === 'status') return cb({ ok: true, installed: installedNow });
    if (action === 'install') { installedNow = true; return cb({ ok: true }); }
  },
  publish: function (ev) { events.push(ev); }
});

// Parsing: a camera is required; no default buttons; top-right by default.
var p = haCamera.parse({ title: 'Door', camera: 'Camera.Front_Door' }).card;
assert.strictEqual(p.camera, 'camera.front_door');
assert.strictEqual(p.options.length, 0);
assert.strictEqual(p.position, 'top-right');
assert.strictEqual(p.timeout, 30);
assert.strictEqual(p.id, 'camera');
assert.strictEqual(haCamera.parse({ camera: 'camera.x', position: 'bottom-left' }).card.position, 'bottom-left');
assert.strictEqual(haCamera.parse({ camera: 'camera.x', position: 'middle' }).card.position, 'top-right');
// Large unless compact is asked for.
assert.strictEqual(p.size, 'large');
assert.strictEqual(haCamera.parse({ camera: 'camera.x', size: 'Compact' }).card.size, 'compact');
assert.strictEqual(haCamera.parse({ camera: 'camera.x', size: 'tiny' }).card.size, 'large');
// The button that starts the timeout again is there unless turned off.
assert.strictEqual(p.extend, true);
assert.strictEqual(haCamera.parse({ camera: 'camera.x', extend: false }).card.extend, false);
assert.strictEqual(p.video, true);
assert.strictEqual(haCamera.parse({ camera: 'camera.x', video: false }).card.video, false, 'stills alone');
// The remote is ignored for keyDelay seconds: none unless asked, at most 10.
assert.strictEqual(p.keyDelay, 0);
assert.strictEqual(haCamera.parse({ camera: 'camera.x', keyDelay: 3 }).card.keyDelay, 3);
assert.strictEqual(haCamera.parse({ camera: 'camera.x', keyDelay: 99 }).card.keyDelay, 10);
assert.strictEqual(haCamera.parse({ camera: 'camera.x', keyDelay: 'no' }).card.keyDelay, 0);
// A missing or wrong camera leaves the card without a picture, not unsent.
var typo = haCamera.parse({ title: 'Door', camera: 'Camera.Front Door' });
assert.strictEqual(typo.card.camera, '');
assert.ok(/not a camera entity/.test(typo.warning));
assert.strictEqual(haCamera.parse({ title: 'Door' }).card.camera, '');
assert.strictEqual(haCamera.parse({ title: 'Door' }).warning, 'no camera');
assert.strictEqual(haCamera.parse({ title: 'Door', camera: 'light.porch' }).card.camera, '', 'only a camera entity');
assert.strictEqual(haCamera.parse({ title: 'Door', camera: 'camera.x/../../api' }).card.camera, '');
assert.strictEqual(haCamera.parse({ title: 'Door', camera: 'camera.x' }).warning, '');
assert.ok(haCamera.parse({ camera: 'light.porch' }).error, 'nothing to show at all');
assert.ok(haCamera.parse('{nope').error);
var many = haCamera.parse({ camera: 'camera.x', options: ['a', 'b', 'c', 'd', 'e'], timeout: 9999, focus: 3 }).card;
assert.strictEqual(many.options.length, 4);
assert.strictEqual(many.timeout, 600);
assert.strictEqual(many.focus, 3);
console.log('  ✓ a wrong camera leaves the card without a picture; no default buttons; top-right unless told');

// First card: installed, then launched; the camera is for its token only.
var result = null;
haCamera.show(JSON.stringify({ id: 'doorbell', title: 'Door', camera: 'camera.front',
  options: [{ id: 'unlock', label: 'Unlock' }, { id: 'dismiss', label: 'Dismiss' }], focus: 1 }),
  function (r) { result = r; });
assert.deepEqual(result, { ok: true });
assert.deepEqual(appActions, ['status', 'install']);
assert.strictEqual(launches[0].id, haCamera.APP);
var token = tok();
assert.ok(/^[0-9a-f]{32}$/.test(token));
assert.strictEqual(haCamera.current(), null, 'no token, no card');
assert.strictEqual(haCamera.busy(), true, 'a card is up');
assert.strictEqual(haCamera.current(token).focus, 1);
assert.strictEqual(haCamera.current(token).camera, undefined, 'the page is not told the entity');
assert.strictEqual(haCamera.current(token).size, 'large', 'the page is told the size');
assert.strictEqual(haCamera.current(token).extend, true, 'and whether its time can be extended');
assert.strictEqual(haCamera.current(token).video, true, 'and whether it may play video');
assert.strictEqual(haCamera.current(token).keyDelay, 0, 'and how long it ignores the remote');
assert.strictEqual(haCamera.cameraFor(token), 'camera.front');
assert.strictEqual(haCamera.cameraFor('0000'), '');
// The HLS stream's folder goes with the card, for its token only.
haCamera.setHls('0000', '/api/hls/bad/');
assert.strictEqual(haCamera.hlsFor(token), '');
haCamera.setHls(token, '/api/hls/abc/');
assert.strictEqual(haCamera.hlsFor(token), '/api/hls/abc/');
assert.strictEqual(haCamera.hlsFor('0000'), '');
assert.strictEqual(haCamera.firstSegment(token), true, 'the first segment is logged');
assert.strictEqual(haCamera.firstSegment(token), false, 'once');
// The restart button: the server's own end moves with it.
var backstopBefore = timers.filter(function (t) { return t.ms === 30 * 1000 + 5000; })[0];
assert.strictEqual(haCamera.restart('0000'), false, 'not for another token');
assert.strictEqual(haCamera.restart(token), true);
assert.strictEqual(timers.indexOf(backstopBefore), -1, 'the old end is dropped');
assert.strictEqual(timers[timers.length - 1].ms, 30 * 1000 + 5000, 'a whole timeout again');
console.log('  \u2713 the HLS stream and the restart button are the card\'s own, for its token only');
// A WebRTC session goes with the card too, and ends with it.
var rtcEmit = null, rtcStopped = 0;
assert.strictEqual(haCamera.startWebRtc('0000', function () { return function () {}; }), null, 'not for another token');
var rtc = haCamera.startWebRtc(token, function (onEvent) { rtcEmit = onEvent; return function () { rtcStopped++; }; });
assert.ok(rtc && haCamera.webRtcFor(token) === rtc);
assert.strictEqual(haCamera.webRtcFor('0000'), null);
var early = 0;
rtc.early.push(function () { early++; });
var woken = 0;
rtc.waiting.push(function () { woken++; });
rtcEmit({ type: 'session', session_id: 'S1' });
assert.strictEqual(rtc.sessionId, 'S1');
assert.strictEqual(early, 1, 'candidates held until the session is known go then');
assert.strictEqual(woken, 1, 'a waiting poll is answered');
rtcEmit({ type: 'answer', answer: 'v=0' });
assert.deepEqual(rtc.events.map(function (e) { return e.type; }), ['session', 'answer']);
console.log('  \u2713 a WebRTC session is the card\'s own, its events kept for the page');
assert.strictEqual(haCamera.answer(token, 'nope'), false, 'an option the card does not have');
assert.strictEqual(haCamera.answer(token, 'unlock'), true);
assert.deepEqual(events, [{ event_type: 'answer', id: 'doorbell', choice: 'unlock', label: 'Unlock' }]);
assert.strictEqual(haCamera.cameraFor(token), '', 'nothing once the card has ended');
assert.strictEqual(rtcStopped, 1, 'the WebRTC session ends with the card');
assert.strictEqual(haCamera.webRtcFor(token), null);
assert.strictEqual(haCamera.busy(), false, 'and no card is up');
assert.strictEqual(haCamera.answer(token, 'unlock'), false, 'answered once');
console.log('  ✓ a button press is published once, and the camera ends with the card');

// A valid token cannot extend a card that left out the restart button.
haCamera.show({ id: 'fixed', camera: 'camera.front', options: ['OK'], extend: false });
assert.strictEqual(haCamera.current(tok()).extend, false);
var fixedEnd = timers[timers.length - 1];
assert.strictEqual(haCamera.restart(tok()), false);
assert.strictEqual(timers[timers.length - 1], fixedEnd, 'the original timeout stays armed');
haCamera.answer(tok(), '', 'dismissed');

// A compact card reaches the page as compact.
haCamera.show({ id: 'compact', camera: 'camera.front', size: 'compact' });
assert.strictEqual(haCamera.current(tok()).size, 'compact');
haCamera.answer(tok(), '', 'dismissed');
events = [];
console.log('  ✓ the page is told the card\'s size');

// Installed already: launched at once. A newer card replaces it.
events = [];
appActions = [];
haCamera.show({ id: 'one', camera: 'camera.a' });
var first = tok();
haCamera.show({ id: 'two', camera: 'camera.b' });
assert.deepEqual(appActions, [], 'looked at once only');
assert.deepEqual(events, [{ event_type: 'replaced', id: 'one' }]);
assert.strictEqual(haCamera.cameraFor(first), '');
assert.strictEqual(haCamera.answer(tok(), '', 'dismissed'), true);
assert.deepEqual(events[1], { event_type: 'dismissed', id: 'two' });
console.log('  ✓ a newer card replaces the one up, and Back dismisses');

// Left alone, the server's own backstop ends it.
events = [];
timers = [];
haCamera.show({ id: 'lost', camera: 'camera.a', timeout: 10 });
assert.strictEqual(timers[0].ms, 15000);
timers.shift().fn();
assert.deepEqual(events, [{ event_type: 'timeout', id: 'lost' }]);
console.log('  ✓ a card left alone times out');

// Taken away from Home Assistant, and a launch the TV refuses.
events = [];
haCamera.show({ id: 'door', camera: 'camera.a' });
assert.strictEqual(haCamera.close('other'), false);
assert.strictEqual(haCamera.close('door'), true);
refuseLaunch = true;
haCamera.show({ id: 'nope', camera: 'camera.a' }, function (r) { result = r; });
assert.strictEqual(result.ok, false);
assert.deepEqual(events, [{ event_type: 'closed', id: 'door' }, { event_type: 'failed', id: 'nope' }]);
console.log('  ✓ haCameraClose takes the card away, and a refused launch is failed');

// A question going up ends the card at once, as the TV closes its window.
events = [];
refuseLaunch = false;
var shown = 0;
haCamera.init({ onShow: function () { shown++; } });
haCamera.show({ id: 'door', camera: 'camera.a' });
assert.strictEqual(shown, 1, 'the question up is told to give way');
assert.strictEqual(haCamera.replace(), true);
assert.strictEqual(haCamera.replace(), false);
assert.deepEqual(events, [{ event_type: 'replaced', id: 'door' }]);
console.log('  ✓ a card gives way to a question with replaced');

// Without Home Assistant's API there would be no picture: refused, and told.
events = [];
launches = [];
refuseLaunch = false;
haCamera.init({ haReady: function () { return false; } });
haCamera.show({ id: 'noha', camera: 'camera.a' }, function (r) { result = r; });
assert.strictEqual(result.ok, false);
assert.strictEqual(launches.length, 0);
assert.deepEqual(events, [{ event_type: 'failed', id: 'noha' }]);
console.log('  ✓ a card is refused while Home Assistant\'s API is not set up');

// A wrong camera name still shows the card, without a picture: Home
// Assistant's API is not needed for it, and the stream has nothing to serve.
events = [];
launches = [];
haCamera.show({ id: 'typo', title: 'Door', camera: 'camera.Front Door', options: ['Unlock'] }, function (r) { result = r; });
assert.strictEqual(result.ok, true);
assert.strictEqual(launches.length, 1);
var typoToken = launches[0].params.token;
assert.strictEqual(haCamera.current(typoToken).picture, false);
assert.strictEqual(haCamera.current(typoToken).title, 'Door');
assert.strictEqual(haCamera.cameraFor(typoToken), '');
assert.strictEqual(haCamera.answer(typoToken, 'Unlock'), true);
assert.deepEqual(events, [{ event_type: 'answer', id: 'typo', choice: 'Unlock', label: 'Unlock' }]);
console.log('  ✓ a card with a wrong camera name is shown without a picture and answered as usual');

// A camera watched from the Home Assistant bar: the camera alone, titled,
// large or full screen, for ten minutes, and nothing told to Home Assistant
// whatever becomes of it, as Home Assistant asked for no card.
haCamera.init({ haReady: function () { return true; } });
assert.strictEqual(haCamera.parse({ camera: 'camera.x', size: 'full' }).card.size, 'full');
events = [];
launches = [];
haCamera.watch('camera.street', 'Street', true, function (r) { result = r; });
assert.strictEqual(result.ok, true);
var watchToken = launches[0].params.token;
var watching = haCamera.current(watchToken);
assert.strictEqual(watching.size, 'full');
assert.strictEqual(watching.title, 'Street');
assert.strictEqual(watching.picture, true);
assert.strictEqual(watching.options.length, 0);
assert.strictEqual(watching.timeout, 3600);
assert.strictEqual(watching.watch, true, 'the page shows no countdown');
assert.strictEqual(haCamera.answer(watchToken, '', 'dismissed'), true);
haCamera.watch('camera.street', 'Street', false, function () {});
assert.strictEqual(haCamera.current(launches[1].params.token).size, 'large');
// A doorbell's card in its place is Home Assistant's, and told as usual.
haCamera.show({ id: 'door', camera: 'camera.a' });
assert.strictEqual(haCamera.close('door'), true);
assert.deepEqual(events, [{ event_type: 'closed', id: 'door' }], 'the watched cards were not published');
console.log('  \u2713 a camera watched from the bar opens large or full screen, and Home Assistant hears nothing of it');

// Video in the card: webOS 4-7 uses native <video> (WebRTC in pop-ups and full
// screen, HLS in full screen); webOS 8+ (Chromium 94) decodes onto a canvas.
haCamera.init({ webos: '3.9.0' });
assert.strictEqual(haCamera.videoOnTv(), false);
assert.strictEqual(haCamera.canvasVideoOnTv(), false);
haCamera.init({ webos: '4.4.3' });
assert.strictEqual(haCamera.videoOnTv(), true);
assert.strictEqual(haCamera.canvasVideoOnTv(), false);
haCamera.init({ webos: '8.0.0' });
assert.strictEqual(haCamera.videoOnTv(), true);
assert.strictEqual(haCamera.canvasVideoOnTv(), true);
haCamera.init({ webos: '9.2.2' });
assert.strictEqual(haCamera.videoOnTv(), true);
assert.strictEqual(haCamera.canvasVideoOnTv(), true);
console.log('  \u2713 a TV plays camera video from webOS 4 (native) and canvas-decoded from webOS 8');

// Live MJPEG indicator turns true only once multiple multipart frames arrive.
launches = [];
haCamera.show({ id: 'mjpeg', camera: 'camera.a' });
var mjpegTok = tok();
assert.strictEqual(haCamera.current(mjpegTok).live, false, 'not live before frames arrive');
haCamera.noteMjpegFrame('0000');
assert.strictEqual(haCamera.current(mjpegTok).live, false, 'ignores other tokens');
haCamera.noteMjpegFrame(mjpegTok);
assert.strictEqual(haCamera.current(mjpegTok).live, false, 'one frame is still a single still');
haCamera.noteMjpegFrame(mjpegTok);
assert.strictEqual(haCamera.current(mjpegTok).live, true, 'two frames mark the MJPEG stream live');
haCamera.close('mjpeg');
console.log('  \u2713 MJPEG stream marks the card live once multiple frames are relayed');

// The screen saver is held back for as long as a card is up, and no longer.
var holds = [], vetoes = [];
haCamera.init({ busSubscribe: function (uri, payload, onMessage) {
  var held = { uri: uri, ask: onMessage, stopped: false };
  holds.push(held);
  return { stop: function () { held.stopped = true; } };
} });
haCamera.watch('camera.street', 'Street', true, function () {});
assert.strictEqual(holds.length, 1);
assert.strictEqual(holds[0].uri, 'com.webos.service.tvpower/power/registerScreenSaverRequest');
holds[0].ask({ state: 'Request Screen Saver', timestamp: '42' }, function (uri, payload) { vetoes.push([uri, payload]); });
assert.deepEqual(vetoes, [['com.webos.service.tvpower/power/responseScreenSaverRequest',
  { clientName: 'glasshouse-camera', ack: false, timestamp: '42' }]]);
assert.strictEqual(holds[0].stopped, false);
haCamera.close();
assert.strictEqual(holds[0].stopped, true, 'closing the card lets the screen saver start again');
haCamera.init({ busSubscribe: null });
console.log('  \u2713 the screen saver waits while a camera is up');

// The TV closes an overlay after two minutes without a press: the limit is
// raised for a card that stands longer, and put back as it goes.
var limit = 120000, limits = [];
haCamera.init({ luna: function (uri, params, cb) {
  if (/\/launch$/.test(uri)) launches.push(params);
  if (/getConfigs$/.test(uri)) return cb({ configs: { 'com.webos.surfacemanager.userActivityTimeout': limit } });
  if (/setConfigs$/.test(uri)) {
    limit = params.configs['com.webos.surfacemanager.userActivityTimeout'];
    limits.push(limit);
  }
  cb({ returnValue: true });
} });
haCamera.show({ camera: 'camera.door', timeout: 30 }, function () {});
haCamera.close();
assert.deepEqual(limits, [], 'a short card needs no change');
haCamera.watch('camera.street', 'Street', true, function () {});
assert.ok(limit > 600000);
haCamera.close();
assert.strictEqual(limit, 120000);
console.log('  \u2713 a camera being watched is not closed by the TV');

// Another app opened over the camera closes its page without a word: both are
// given back after a few seconds, and taken again if the page asks again.
holds = [];
haCamera.init({ busSubscribe: function (uri, payload, onMessage) {
  var held = { stopped: false };
  holds.push(held);
  return { stop: function () { held.stopped = true; } };
} });
function silences() { return timers.filter(function (t) { return t.ms === 5000; }); }
haCamera.watch('camera.street', 'Street', true, function () {});
assert.strictEqual(silences().length, 0, 'a page still opening is not silent');
haCamera.current(tok());
haCamera.current(tok());
assert.strictEqual(silences().length, 1, 'each word from the page starts the wait again');
assert.strictEqual(holds[0].stopped, false);
silences()[0].fn();
assert.strictEqual(holds[0].stopped, true, 'the screen saver may start again');
assert.strictEqual(limit, 120000, 'and the TV has its own limit back');
assert.strictEqual(haCamera.busy(), false, 'no card is in the way of a question');
assert.ok(haCamera.current(tok()), 'the card itself still stands');
assert.strictEqual(holds.length, 2, 'a page heard again holds the screen saver again');
assert.strictEqual(holds[1].stopped, false);
assert.ok(limit > 600000);
assert.strictEqual(haCamera.busy(), true);
haCamera.close();
assert.strictEqual(holds[1].stopped, true);
assert.strictEqual(limit, 120000);

// A page that never opens, as with Back pressed at once, asks for nothing.
haCamera.watch('camera.street', 'Street', true, function () {});
assert.ok(limit > 600000);
var opening = timers.filter(function (t) { return t.ms === 30000; });
assert.strictEqual(opening.length, 1);
opening[0].fn();
assert.strictEqual(holds[2].stopped, true, 'the screen saver may start');
assert.strictEqual(limit, 120000);
haCamera.close();
haCamera.init({ busSubscribe: null });
console.log('  \u2713 a camera another app covers lets go of the screen saver and the TV\'s limit');

console.log('\nALL test-hacamera.js assertions passed!\n');
