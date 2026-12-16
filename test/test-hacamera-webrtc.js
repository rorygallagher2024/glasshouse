/*
 * test/test-hacamera-webrtc.js - the camera card's WebRTC player, in a fake
 * browser: it is offered only where the TV can read a track's frames, sends
 * its offer and candidates to the server, applies Home Assistant's answer
 * and candidates from the poll, draws the frames (read from the track, or
 * decoded here from the connection's encoded frames), and gives up once.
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
function browser(routes, opts) {
  opts = opts || {};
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
  if (opts.encoded) {
    // Encoded insertable streams: frames pushed with `encoded()`, decoded by
    // a VideoDecoder that outputs a frame per chunk once `decodeNow()` runs.
    var encPending = null, encQueue = [];
    w.encoded = function (f) {
      if (encPending) { var r = encPending; encPending = null; r({ done: false, value: f }); } else encQueue.push(f);
    };
    w.encodedReader = { cancelled: false };
    w.RTCRtpReceiver = function () {};
    w.RTCRtpReceiver.prototype.createEncodedStreams = function () {};
    w.receiver = {
      getParameters: function () { return { codecs: [
        { payloadType: 96, mimeType: 'video/H264', sdpFmtpLine: 'packetization-mode=1;profile-level-id=42001f' },
        { payloadType: 98, mimeType: 'video/VP8' }] }; },
      createEncodedStreams: function () {
        return { writable: {}, readable: { getReader: function () {
          return {
            read: function () { return new Promise(function (resolve) { if (encQueue.length) resolve({ done: false, value: encQueue.shift() }); else encPending = resolve; }); },
            cancel: function () { w.encodedReader.cancelled = true; }
          };
        } } };
      }
    };
    w.sound = { piped: 0, createEncodedStreams: function () {
      return { writable: 'W', readable: { pipeTo: function (to) { assert.strictEqual(to, 'W'); w.sound.piped++; return Promise.resolve(); } } };
    } };
    w.chunks = [];
    w.decoders = [];
    w.EncodedVideoChunk = function (init) { this.type = init.type; this.timestamp = init.timestamp; this.data = init.data; };
    w.VideoDecoder = function (init) {
      this.init = init; this.state = 'unconfigured'; this.decodeQueueSize = 0; this.closed = false;
      w.decoders.push(this);
    };
    w.VideoDecoder.prototype.configure = function (c) { this.config = c; this.state = 'configured'; };
    w.VideoDecoder.prototype.decode = function (chunk) { w.chunks.push(chunk); this.init.output(fakeFrame()); };
    w.VideoDecoder.prototype.close = function () { this.closed = true; this.state = 'closed'; };
    w.CameraLive.available = function () { return true; };
    w.CameraLive.decoderConfig = function (codec, desc, cb) {
      w.asked = codec;
      setTimeout(function () { cb(codec === 'avc1.badbad' ? null : { codec: codec, hardwareAcceleration: 'prefer-software' }); }, 5);
    };
  }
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
  w = browser(function () {}, { encoded: true });
  delete w.MediaStreamTrackProcessor;
  assert.strictEqual(w.CameraWebRtc.available(), true, 'encoded frames and WebCodecs are enough');
  w.CameraLive.available = function () { return false; };
  assert.strictEqual(w.CameraWebRtc.available(), false, 'not without WebCodecs');
  console.log('  ✓ offered where the TV hands over encoded frames and can decode them');
})();

// 1b. Codec strings for WebCodecs, from the negotiated codec.
(function () {
  var c = browser(function () {}).CameraWebRtc.codecString;
  assert.strictEqual(c({ mimeType: 'video/H264', sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4D001F' }), 'avc1.4d001f');
  assert.strictEqual(c({ mimeType: 'video/H264', sdpFmtpLine: 'packetization-mode=1' }), 'avc1.42e01f', 'H.264 without a profile: baseline');
  assert.strictEqual(c({ mimeType: 'video/VP8' }), 'vp8');
  assert.strictEqual(c({ mimeType: 'video/VP9' }), 'vp09.00.10.08');
  assert.strictEqual(c({ mimeType: 'video/AV1' }), 'av01.0.04M.08');
  assert.strictEqual(c({ mimeType: 'video/H265' }), '', 'a codec the card does not decode');
  assert.strictEqual(c(null), '');
  console.log('  ✓ the negotiated codec as a WebCodecs codec string');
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

// 4. Encoded frames: the connection asks for them, decoding starts at a key
// frame (held while the decoder is set up), the decoded frames are drawn,
// deltas are dropped while the decoder is behind, and the sound passes through.
function testEncoded(done) {
  var w = browser(function (method, p) {
    if (p === '/api/hacamera/webrtc-config') return { ok: true, config: { configuration: { iceServers: [{ urls: 'stun:x' }] } } };
    if (p === '/api/hacamera/webrtc-offer') return { ok: true };
    if (p === '/api/hacamera/webrtc-candidate') return { ok: true };
    if (p === '/api/hacamera/webrtc-events') return undefined;
  }, { encoded: true });
  var logs = [];
  w.console.log = function (m) { logs.push(String(m)); };
  var size = null, first = 0, failed = 0;
  var canvas = { width: 680, height: 680 };
  var player = new w.CameraWebRtc.Player({ canvas: canvas, token: 'tok', firstFrameMs: 8000,
    onSize: function (a, b) { size = [a, b]; }, onFirstFrame: function () { first++; }, onFail: function () { failed++; } });
  function enc(type, ts) { return { type: type, timestamp: ts, data: 'd' + ts, getMetadata: function () { return { payloadType: 96 }; } }; }
  waitFor(function () { return w.pcs[0]; }, function () {
    var pc = w.pcs[0];
    assert.strictEqual(pc.config.encodedInsertableStreams, true, 'the connection hands over encoded frames');
    assert.strictEqual(pc.config.iceServers[0].urls, 'stun:x', 'with Home Assistant\'s ICE servers');
    pc.ontrack({ track: { kind: 'audio' }, receiver: w.sound });
    pc.ontrack({ track: { kind: 'video' }, receiver: w.receiver });
    assert.strictEqual(w.sound.piped, 1, 'the sound\'s frames are passed on');
    w.encoded(enc('delta', 100));
    w.encoded(enc('key', 1000));
    w.encoded(enc('delta', 4000));
    waitFor(function () { return first === 1; }, function () {
      assert.strictEqual(w.asked, 'avc1.42001f', 'the decoder for the frame\'s codec');
      assert.deepEqual(w.chunks.map(function (c) { return c.type + ':' + c.timestamp; }), ['key:0', 'delta:33333'],
        'from the key frame on, the held frames decoded, timestamps in microseconds');
      assert.strictEqual(w.chunks[0].data, 'd1000');
      assert.deepEqual(size, [1536, 1536]);
      assert.ok(logs.some(function (m) { return /decoding avc1\.42001f \(prefer-software\)/.test(m); }));
      assert.ok(logs.some(function (m) { return /first frame 680x680, decoded here/.test(m); }));
      console.log('  ✓ encoded frames are decoded here from a key frame and drawn');
      var d = w.decoders[0];
      d.decodeQueueSize = 7;
      w.encoded(enc('delta', 7000));
      setTimeout(function () {
        d.decodeQueueSize = 0;
        player.lastFrameAt = 0;
        w.encoded(enc('delta', 10000));
        waitFor(function () { return player.lastFrameAt > 0; }, function () {
          w.encoded(enc('key', 13000));
          waitFor(function () { return w.chunks.length >= 3; }, function () {
            assert.strictEqual(w.chunks.length, 3);
            assert.strictEqual(w.chunks[2].type, 'key', 'a decoder behind drops the frames up to the next key frame');
            assert.strictEqual(w.chunks[2].timestamp, 133333);
            console.log('  ✓ a decoder that falls behind skips to the next key frame without stalling');
            player.stop();
            assert.strictEqual(d.closed, true, 'stopping closes the decoder');
            assert.strictEqual(w.encodedReader.cancelled, true, 'and stops reading');
            assert.strictEqual(pc.closed, true);
            assert.strictEqual(failed, 0);
            console.log('  ✓ stopping lets go of the decoder');
            done();
          });
        });
      }, 30);
    });
  });
}

// 5. Unmatched payload type fails cleanly rather than guessing the first codec.
function testEncodedUnknownPayload(done) {
  var w = browser(function (method, p) {
    if (p === '/api/hacamera/webrtc-config') return { ok: true, config: {} };
    if (p === '/api/hacamera/webrtc-offer') return { ok: true };
    if (p === '/api/hacamera/webrtc-candidate') return { ok: true };
    if (p === '/api/hacamera/webrtc-events') return undefined;
  }, { encoded: true });
  var failed = 0;
  new w.CameraWebRtc.Player({ canvas: { width: 680, height: 680 }, token: 'tok',
    onSize: function () {}, onFirstFrame: function () {}, onFail: function () { failed++; } });
  waitFor(function () { return w.pcs[0]; }, function () {
    w.pcs[0].ontrack({ track: { kind: 'video' }, receiver: w.receiver });
    w.encoded({ type: 'key', timestamp: 1000, data: 'd', getMetadata: function () { return { payloadType: 99 }; } });
    waitFor(function () { return failed === 1; }, function () {
      assert.strictEqual(w.decoders.length, 0, 'no decoder configured for an unmatched payload type');
      console.log('  ✓ an unmatched payload type fails rather than guessing');
      done();
    });
  });
}

testSession(function () {
  testEncoded(function () {
    testEncodedUnknownPayload(function () {
      testRefused(function () {
        console.log('ALL test-hacamera-webrtc.js assertions passed!');
        process.exit(0);
      });
    });
  });
});
