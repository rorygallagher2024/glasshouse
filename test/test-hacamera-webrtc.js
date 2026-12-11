/*
 * test/test-hacamera-webrtc.js - the camera card's WebRTC player, in a fake
 * browser: it is offered only where the TV can read a track's frames, sends
 * its offer and candidates to the server, applies Home Assistant's answer
 * and candidates from the poll, draws the frames, and gives up once.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-hacamera-webrtc.js ...');

// The player runs in the TV's browser (Chrome 94 or later, which has
// Promise); node 0.10 has none to fake it with.
if (typeof Promise === 'undefined') {
  console.log('  - skipped: this node has no Promise');
  console.log('ALL test-hacamera-webrtc.js assertions passed!');
  process.exit(0);
}

var SRC = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'hacamera-webrtc.js'), 'utf8');

// A fake browser: XHR answered by `routes`, a peer connection, and a track
// processor whose reads take frames pushed with `frame()`.
function browser(routes) {
  var w = { console: { log: function () {} }, setTimeout: setTimeout, clearTimeout: clearTimeout,
    setInterval: setInterval, clearInterval: clearInterval, posts: [], pcs: [], drawn: 0 };
  function XHR() {}
  XHR.prototype.open = function (method, url) { this.method = method; this.url = url; };
  XHR.prototype.setRequestHeader = function () {};
  XHR.prototype.abort = function () { this.aborted = true; };
  XHR.prototype.send = function (body) {
    var x = this;
    if (body) w.posts.push({ url: x.url, body: JSON.parse(body) });
    var route = routes(x.method, x.url.split('?')[0], x.url, body && JSON.parse(body));
    if (route === undefined) return;
    setTimeout(function () { if (x.aborted) return; x.responseText = JSON.stringify(route); x.onload(); }, 1);
  };
  w.XMLHttpRequest = XHR;
  function PC(config) {
    this.config = config;
    this.transceivers = [];
    this.remote = null;
    this.candidates = [];
    this.closed = false;
    this.connectionState = 'new';
    w.pcs.push(this);
  }
  PC.prototype.addTransceiver = function (kind, init) { this.transceivers.push(kind + ':' + init.direction); };
  PC.prototype.createDataChannel = function () {};
  PC.prototype.createOffer = function () { return Promise.resolve({ type: 'offer', sdp: 'v=0 tv' }); };
  PC.prototype.setLocalDescription = function () {
    var pc = this;
    // A candidate gathered before the offer has gone to the server.
    setTimeout(function () { pc.onicecandidate({ candidate: { candidate: 'candidate:tv1', sdpMid: '0', sdpMLineIndex: 0 } }); }, 0);
    return Promise.resolve();
  };
  PC.prototype.setRemoteDescription = function (d) { this.remote = d; return Promise.resolve(); };
  PC.prototype.addIceCandidate = function (c) { this.candidates.push(c); return Promise.resolve(); };
  PC.prototype.close = function () { this.closed = true; };
  w.RTCPeerConnection = PC;
  var pendingRead = null, queue = [];
  w.frame = function (f) {
    if (pendingRead) { var r = pendingRead; pendingRead = null; r({ done: false, value: f }); } else queue.push(f);
  };
  w.MediaStreamTrackProcessor = function () {
    this.readable = { getReader: function () {
      return {
        read: function () { return new Promise(function (resolve) { if (queue.length) resolve({ done: false, value: queue.shift() }); else pendingRead = resolve; }); },
        cancel: function () { w.cancelled = true; }
      };
    } };
  };
  w.VideoFrame = function () {};
  w.CameraLive = { renderer: function () { return function (f, cb) { f.close(); w.drawn++; cb(true); }; } };
  w.window = w;
  vm.runInNewContext(SRC, w);
  return w;
}

function fakeFrame() { return { displayWidth: 1536, displayHeight: 1536, close: function () { this.closed = true; } }; }

function waitFor(cond, cb, n) {
  n = n || 0;
  if (cond()) return cb();
  if (n > 400) throw new Error('timed out waiting');
  setTimeout(function () { waitFor(cond, cb, n + 1); }, 5);
}

// 1. Offered only with WebRTC, frame reads and VideoFrame.
(function () {
  var w = browser(function () {});
  assert.strictEqual(w.CameraWebRtc.available(), true);
  delete w.MediaStreamTrackProcessor;
  assert.strictEqual(w.CameraWebRtc.available(), false, 'no frame reads (webOS 4 and older): the stills');
  console.log('  ✓ offered only where the TV can read a track\'s frames');
})();

// 2. A session: config, offer, candidates both ways, the answer, frames drawn.
function testSession(done) {
  var polls = 0;
  var w = browser(function (method, p, url) {
    if (p === '/api/hacamera/webrtc-config') return { ok: true, config: { configuration: { iceServers: [{ urls: 'stun:x' }] } } };
    if (p === '/api/hacamera/webrtc-offer') return { ok: true };
    if (p === '/api/hacamera/webrtc-candidate') return { ok: true };
    if (p === '/api/hacamera/webrtc-events') {
      polls++;
      if (polls === 1) {
        assert.ok(/from=0/.test(url));
        return { ok: true, next: 3, ended: false, events: [
          { type: 'session', session_id: 'S1' },
          { type: 'answer', answer: 'v=0 ha' },
          { type: 'candidate', candidate: { candidate: 'candidate:ha1', sdpMLineIndex: 0 } }] };
      }
      assert.ok(/from=3/.test(url), 'the poll goes on from the last event');
      return undefined;
    }
  });
  var size = null, first = 0, failed = 0;
  var canvas = { width: 0, height: 0 };
  var player = new w.CameraWebRtc.Player({ canvas: canvas, token: 'tok',
    onSize: function (a, b) { size = [a, b]; canvas.width = 680; canvas.height = 680; },
    onFirstFrame: function () { first++; }, onFail: function () { failed++; } });
  waitFor(function () { return w.pcs[0] && w.pcs[0].remote && w.pcs[0].candidates.length === 1; }, function () {
    var pc = w.pcs[0];
    assert.strictEqual(pc.config.iceServers[0].urls, 'stun:x', 'Home Assistant\'s ICE servers');
    assert.deepEqual(pc.transceivers, ['audio:recvonly', 'video:recvonly']);
    var offer = w.posts.filter(function (x) { return x.url === '/api/hacamera/webrtc-offer'; })[0];
    assert.deepEqual(offer.body, { token: 'tok', offer: 'v=0 tv' });
    assert.deepEqual(pc.remote, { type: 'answer', sdp: 'v=0 ha' });
    assert.strictEqual(pc.candidates[0].candidate, 'candidate:ha1');
    waitFor(function () { return w.posts.some(function (x) { return x.url === '/api/hacamera/webrtc-candidate'; }); }, function () {
      var cand = w.posts.filter(function (x) { return x.url === '/api/hacamera/webrtc-candidate'; })[0];
      assert.strictEqual(cand.body.candidate.candidate, 'candidate:tv1', 'a candidate gathered before the offer goes after it');
      console.log('  ✓ the offer and candidates go to the server; Home Assistant\'s answer and candidates are applied');
      pc.ontrack({ track: { kind: 'video' } });
      w.frame(fakeFrame());
      waitFor(function () { return first === 1; }, function () {
        assert.deepEqual(size, [1536, 1536], 'the picture\'s shape from the first frame');
        w.frame(fakeFrame());
        waitFor(function () { return w.drawn === 2; }, function () {
          assert.strictEqual(first, 1, 'the first frame is reported once');
          console.log('  ✓ the track\'s frames are drawn on the canvas');
          pc.connectionState = 'failed';
          pc.onconnectionstatechange();
          pc.onconnectionstatechange();
          assert.strictEqual(failed, 1, 'gives up once');
          assert.strictEqual(pc.closed, true, 'and closes the connection');
          assert.strictEqual(w.cancelled, true, 'and stops reading frames');
          player.stop();
          console.log('  ✓ a failed connection gives up once and lets go of everything');
          done();
        });
      });
    });
  });
}

// 3. Home Assistant refusing the session (an error event) gives up.
function testRefused(done) {
  var w = browser(function (method, p) {
    if (p === '/api/hacamera/webrtc-config') return { ok: false };
    if (p === '/api/hacamera/webrtc-offer') return { ok: true };
    if (p === '/api/hacamera/webrtc-candidate') return { ok: true };
    if (p === '/api/hacamera/webrtc-events') return { ok: true, next: 1, ended: false, events: [{ type: 'error', code: 'webrtc_offer_failed', message: 'Camera offline' }] };
  });
  var failed = 0;
  new w.CameraWebRtc.Player({ canvas: {}, token: 'tok', onSize: function () {}, onFirstFrame: function () {}, onFail: function () { failed++; } });
  waitFor(function () { return failed === 1; }, function () {
    assert.deepEqual(w.pcs[0].config, {}, 'no client config: the browser\'s own ICE defaults');
    console.log('  ✓ Home Assistant refusing the session leaves the stills');
    done();
  });
}

testSession(function () {
  testRefused(function () {
    console.log('ALL test-hacamera-webrtc.js assertions passed!');
    process.exit(0);
  });
});
