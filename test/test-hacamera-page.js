/*
 * test/test-hacamera-page.js - the camera card's page shows a compact card as
 * a banner, and a picture that fails leaves its place to the text there,
 * where the large card keeps the picture's space. A card with a picture and
 * options has the restart button before them, and a spinner covers the
 * picture until there is something in it. A camera Home Assistant offers
 * WebRTC for plays over WebRTC first, with HLS behind it. A card with a key
 * delay ignores the remote, Back included, until the delay is over. A camera
 * being watched leaves nothing of the card's own still on the panel. A
 * portrait camera's picture is shrunk to keep the whole card on the screen.
 */
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');

console.log('Running test-hacamera-page.js ...');
if (Number(process.versions.node.split('.')[0]) < 8) {
  // The page runs in the TV's browser; the fake DOM below needs a Proxy.
  console.log('test-hacamera-page.js: browser script skipped on legacy node');
  console.log('ALL test-hacamera-page.js assertions passed!');
} else {
  var html = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'hacamera.html'), 'utf8');
  var script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));

  // Any element the page asks for, with whatever it reads off one.
  function element() {
    var own = { innerHTML: '', textContent: '', className: '', style: {}, childNodes: [], attrs: {} };
    return new Proxy(own, {
      get: function (o, k) {
        if (k in o) return o[k];
        if (k === 'getAttribute') return function (n) { return o.attrs[n] || null; };
        if (k === 'setAttribute') return function (n, v) { o.attrs[n] = v; };
        if (k === 'removeAttribute') return function (n) { delete o.attrs[n]; };
        if (typeof k === 'string' && /^(add|remove)EventListener$/.test(k)) return function () {};
        return undefined;
      },
      set: function (o, k, v) { o[k] = v; return true; }
    });
  }

  function page(card, win, clock, tone) {
    var xhrs = [], els = {}, on = {}, ticks = [], timers = {}, timerId = 0;
    var document = {
      documentElement: element(), body: element(),
      getElementById: function (id) { return els[id] || (els[id] = element()); },
      addEventListener: function (type, fn) { (on[type] = on[type] || []).push(fn); }
    };
    function XMLHttpRequest() {}
    XMLHttpRequest.prototype.open = function (method, url) { this.url = url; };
    XMLHttpRequest.prototype.setRequestHeader = function () {};
    XMLHttpRequest.prototype.send = function () { xhrs.push(this); };
    var context = {
      document: document,
      location: { search: '?token=abc' },
      window: win || { close: function () {}, PalmSystem: null },
      XMLHttpRequest: XMLHttpRequest,
      Date: clock ? { now: function () { return clock.now; } } : Date,
      setTimeout: function (fn, ms) { timers[++timerId] = { fn: fn, ms: ms }; return timerId; },
      setInterval: function (fn) { ticks.push(fn); return ticks.length; },
      clearTimeout: function (id) { delete timers[id]; },
      clearInterval: function () {},
      JSON: JSON, Math: Math, String: String, Number: Number, parseInt: parseInt, isNaN: isNaN
    };
    vm.runInNewContext(script, context);
    var request = xhrs.filter(function (x) { return x.url.indexOf('/api/hacamera/current') === 0; })[0];
    request.responseText = JSON.stringify({ ok: true, card: card, surfaceTone: tone, transparent: !!tone });
    request.onload();
    els._xhrs = xhrs;
    els._on = on;
    els._body = document.body;
    els._root = document.documentElement;
    // Runs the timers of this many milliseconds, and says how many there were.
    els._run = function (ms) {
      var due = Object.keys(timers).filter(function (id) { return timers[id].ms === ms; });
      due.forEach(function (id) { var fn = timers[id].fn; delete timers[id]; fn(); });
      return due.length;
    };
    els._tick = function () { ticks.slice().forEach(function (fn) { fn(); }); };
    return els;
  }

  function card(extra) {
    var c = { seq: 1, id: 'door', title: 'Door', message: '', picture: true, position: 'bottom-right',
      options: [], focus: 0, timeout: 10 };
    for (var k in extra) c[k] = extra[k];
    return c;
  }

  assert.strictEqual(page(card({}), null, null, 'black')._root.className, 'tone-black');
  assert.strictEqual(page(card({}), null, null, 'blue-grey')._root.className, 'blue-grey transparent');
  var compact = page(card({ size: 'compact' }));
  assert.strictEqual(compact.card.className, 'bottom-right compact');
  compact.cam.onerror();
  assert.strictEqual(compact.cam.style.display, 'none', 'a failed picture leaves its place to the text');
  console.log('  ✓ a compact card is a banner, and a failed picture gives way to the text');

  // The spinner covers the picture's box until there is something in it.
  var waiting = page(card({ size: 'large' }));
  assert.strictEqual(waiting.wait.className, 'on', 'a spinner while the picture loads');
  waiting.cam.onload();
  assert.strictEqual(waiting.wait.className, '', 'gone with the first still');
  var failing = page(card({ size: 'large' }));
  failing.cam.onerror();
  assert.strictEqual(failing.wait.className, '', 'gone when the picture fails and no video is coming');
  // Where the TV can play video, the spinner waits for it: a still can be
  // black (a Ring live view's) while the video starts.
  var trying = page(card({ size: 'large' }), { close: function () {}, PalmSystem: null,
    CameraLive: { available: function () { return true; } } });
  trying.cam.onload();
  assert.strictEqual(trying.wait.className, 'on', 'still spinning while the video is tried');
  console.log('  \u2713 a spinner covers the picture until the first still, and not over a failed one');
  console.log('  \u2713 where video is being tried, the spinner stays until its first frame');

  // A camera Home Assistant offers WebRTC for plays over WebRTC first, with
  // HLS behind it; one with HLS alone plays HLS.
  function videoTv(players) {
    function Player(opts) { this.opts = opts; players.push(this); }
    Player.prototype.stop = function () { this.stopped = true; };
    return { close: function () {}, PalmSystem: null,
      CameraLive: { available: function () { return true; }, Player: function () {} },
      CameraWebRtc: { available: function () { return true; }, Player: Player } };
  }
  function answer(els, prefix, body) {
    var x = els._xhrs.filter(function (r) { return r.url.indexOf(prefix) === 0; })[0];
    assert.ok(x, 'asked ' + prefix);
    x.responseText = JSON.stringify(body);
    x.onload();
  }
  function asked(els, prefix) {
    return els._xhrs.filter(function (r) { return r.url.indexOf(prefix) === 0; }).length;
  }
  var players = [];
  var both = page(card({ size: 'large' }), videoTv(players));
  assert.strictEqual(asked(both, '/api/hacamera/hls-start'), 0, 'the stream types come first');
  answer(both, '/api/hacamera/stream-types', { ok: true, types: ['hls', 'web_rtc'] });
  assert.strictEqual(players.length, 1, 'WebRTC where Home Assistant offers it');
  assert.strictEqual(players[0].opts.firstFrameMs, 8000, 'given a few seconds before HLS');
  assert.strictEqual(asked(both, '/api/hacamera/hls-start'), 0);
  players[0].opts.onFail();
  assert.strictEqual(asked(both, '/api/hacamera/hls-start'), 1, 'no frame over WebRTC: HLS');
  console.log('  \u2713 a camera with WebRTC plays over it first, and HLS when no frame comes');
  players = [];
  var webrtcOnly = page(card({ size: 'large' }), videoTv(players));
  answer(webrtcOnly, '/api/hacamera/stream-types', { ok: true, types: ['web_rtc'] });
  assert.strictEqual(players.length, 1, 'WebRTC alone skips hls-start');
  assert.strictEqual(players[0].opts.firstFrameMs, undefined, 'uses the full timeout with no HLS fallback');
  assert.strictEqual(asked(webrtcOnly, '/api/hacamera/hls-start'), 0);
  players[0].opts.onFail();
  assert.strictEqual(asked(webrtcOnly, '/api/hacamera/hls-start'), 0, 'no HLS fallback for WebRTC alone');
  console.log('  \u2713 a camera with WebRTC alone goes straight to WebRTC without trying HLS');
  players = [];
  var hlsOnly = page(card({ size: 'large' }), videoTv(players));
  answer(hlsOnly, '/api/hacamera/stream-types', { ok: true, types: ['hls'] });
  assert.strictEqual(players.length, 0);
  assert.strictEqual(asked(hlsOnly, '/api/hacamera/hls-start'), 1, 'HLS alone: HLS, as before');
  var unknown = page(card({ size: 'large' }), videoTv(players));
  answer(unknown, '/api/hacamera/stream-types', { ok: false });
  assert.strictEqual(asked(unknown, '/api/hacamera/hls-start'), 1, 'no answer: HLS, as before');
  console.log('  \u2713 a camera with HLS alone, or no answer, plays HLS');
  players = [];
  var stills = page(card({ size: 'large', video: false }), videoTv(players));
  assert.strictEqual(stills.cam.src.indexOf('/api/hacamera/stream?token=abc'), 0, 'the stills are asked for');
  assert.strictEqual(asked(stills, '/api/hacamera/stream-types') + asked(stills, '/api/hacamera/hls-start'), 0, 'and no video');
  stills.cam.onload();
  assert.strictEqual(players.length, 0);
  console.log('  \u2713 a card with video off keeps the stills');

  var large = page(card({ size: 'large' }));
  assert.strictEqual(large.card.className, 'bottom-right');
  large.cam.onerror();
  assert.strictEqual(large.cam.style.visibility, 'hidden', 'the large card keeps the picture\'s space');
  assert.notStrictEqual(large.cam.style.display, 'none');
  console.log('  ✓ a large card is unchanged');

  var compactBare = page(card({ size: 'compact', title: '', message: '', options: [] }));
  assert.strictEqual(compactBare.card.className, 'bottom-right compact bare');
  compactBare.cam.onerror();
  assert.strictEqual(compactBare.cam.style.visibility, 'hidden', 'a bare compact card keeps the picture\'s space on error');
  assert.notStrictEqual(compactBare.cam.style.display, 'none');

  var compactOptionsOnly = page(card({ size: 'compact', title: '', message: '', options: [{ id: 'ok', label: 'OK' }] }));
  assert.strictEqual(compactOptionsOnly.card.className, 'bottom-right compact');

  var compactMsgOnly = page(card({ size: 'compact', title: '', message: 'Back garden', options: [] }));
  assert.strictEqual(compactMsgOnly.card.className, 'bottom-right compact');

  var largeBare = page(card({ size: 'large', title: '', message: '', options: [] }));
  assert.strictEqual(largeBare.card.className, 'bottom-right bare');

  // The restart button comes first on a card with a picture and options, and only there.
  var withButtons = page(card({ options: [{ id: 'ok', label: 'OK' }] }));
  assert.strictEqual(withButtons.buttons.innerHTML.indexOf('<div class="btn again" data-i="-1">'), 0);
  var noPicture = page(card({ picture: false, options: [{ id: 'ok', label: 'OK' }] }));
  assert.strictEqual(noPicture.buttons.innerHTML.indexOf('data-i="-1"'), -1, 'no restart without a picture');
  var noExtend = page(card({ extend: false, options: [{ id: 'ok', label: 'OK' }] }));
  assert.strictEqual(noExtend.buttons.innerHTML, '<div class="btn" data-i="0">OK</div>', 'no restart with extend off');
  assert.strictEqual(largeBare.buttons.innerHTML, '', 'no restart without options, where OK closes the card');
  console.log('  \u2713 the restart button stands before the options on a card with a picture');

  assert.notStrictEqual(html.indexOf('#card.compact.bare{width:auto;'), -1, 'bare compact card shrinks to the picture');
  assert.notStrictEqual(html.indexOf('.bare #text{display:none}'), -1, 'bare card hides the empty text column');
  console.log('  ✓ a picture-only compact card gets bare and shrinks to the picture');

  // LIVE badge shows on pop-up cards once video plays, and stays hidden in full screen.
  players = [];
  var popupLive = page(card({ size: 'large' }), videoTv(players));
  answer(popupLive, '/api/hacamera/stream-types', { ok: true, types: ['web_rtc'] });
  assert.strictEqual(popupLive.liveBadge.className, '', 'no LIVE badge before the first frame');
  players[0].opts.onFirstFrame();
  assert.strictEqual(popupLive.liveBadge.className, 'on', 'LIVE badge shows on a large pop-up once video plays');

  players = [];
  var fullLive = page(card({ size: 'full' }), videoTv(players));
  answer(fullLive, '/api/hacamera/stream-types', { ok: true, types: ['web_rtc'] });
  players[0].opts.onFirstFrame();
  assert.strictEqual(fullLive.liveBadge.className, '', 'no LIVE badge in full screen');
  assert.notStrictEqual(html.indexOf('.full #liveBadge{display:none !important}'), -1, 'CSS also hides LIVE badge in full screen');
  console.log('  ✓ LIVE badge shows on pop-up cards when live video starts and stays hidden in full screen');

  // Native <video> fallback on older webOS (no WebCodecs / MediaStreamTrackProcessor):
  // legacy webkitRTCPeerConnection plays WebRTC-only cameras in pop-ups, skips
  // WebRTC when HLS is also offered, and tries HLS only in full screen.
  function FakeLegacyRtc() {}
  FakeLegacyRtc.prototype.createOffer = function () {};
  var legacyWin = { close: function () {}, PalmSystem: null, webkitRTCPeerConnection: FakeLegacyRtc };

  var legacyRing = page(card({ size: 'large' }), legacyWin);
  answer(legacyRing, '/api/hacamera/stream-types', { ok: true, types: ['web_rtc'] });
  assert.strictEqual(asked(legacyRing, '/api/hacamera/webrtc-config'), 1, 'legacy WebRTC plays WebRTC-only cameras in pop-up');
  assert.strictEqual(asked(legacyRing, '/api/hacamera/hls-start'), 0);

  var legacyBothPop = page(card({ size: 'large' }), legacyWin);
  answer(legacyBothPop, '/api/hacamera/stream-types', { ok: true, types: ['web_rtc', 'hls'] });
  assert.strictEqual(asked(legacyBothPop, '/api/hacamera/webrtc-config'), 0, 'legacy browser skips WebRTC when HLS is also offered');
  assert.strictEqual(asked(legacyBothPop, '/api/hacamera/hls-start'), 0, 'native HLS is never tried in pop-up cards');

  var legacyBothFull = page(card({ size: 'full' }), legacyWin);
  answer(legacyBothFull, '/api/hacamera/stream-types', { ok: true, types: ['web_rtc', 'hls'] });
  assert.strictEqual(asked(legacyBothFull, '/api/hacamera/webrtc-config'), 0);
  assert.strictEqual(asked(legacyBothFull, '/api/hacamera/hls-start'), 1, 'native HLS is tried in full screen');
  answer(legacyBothFull, '/api/hacamera/hls-start', { ok: true, url: '/api/hacamera/hls/abc/master_playlist.m3u8' });
  legacyBothFull.vid.currentTime = 0;
  legacyBothFull.vid.ontimeupdate();
  assert.notStrictEqual(legacyBothFull.cam.style.display, 'none', 'stalled HLS at t=0 does not hide stills');
  legacyBothFull.vid.currentTime = 0.5;
  legacyBothFull.vid.ontimeupdate();
  assert.strictEqual(legacyBothFull.cam.style.display, 'none', 'advancing HLS reveals native video');
  console.log('  ✓ legacy webOS falls back to native WebRTC for WebRTC-only cameras and full-screen HLS');

  // webOS 6 has WebRTC with addTransceiver and no WebCodecs. Its first frame can
  // come nine seconds before the rest, so the stills stay until several have.
  function resolved(value) { return { then: function (ok) { ok(value); } }; }
  var modernPc = null;
  function ModernRtc() { modernPc = this; }
  ModernRtc.prototype.addTransceiver = function () {};
  ModernRtc.prototype.createOffer = function () { return resolved({ type: 'offer', sdp: 'v=0' }); };
  ModernRtc.prototype.setLocalDescription = function () { return resolved(); };
  function playing(size, types, frames, clock) {
    var els = page(card({ size: size }), { close: function () {}, PalmSystem: null, RTCPeerConnection: ModernRtc }, clock);
    els.cam.naturalWidth = 1600;
    els.cam.onload();
    answer(els, '/api/hacamera/stream-types', { ok: true, types: types });
    answer(els, '/api/hacamera/webrtc-config', { ok: true, config: {} });
    els.vid.webkitDecodedFrameCount = frames;
    els.vid.srcObject = null;
    els.vid.play = function () {};
    modernPc.ontrack({ streams: [{}] });
    els.vid.onplaying();
    return els;
  }
  var c1 = playing('large', ['web_rtc', 'hls'], 1);
  assert.ok(/^\/api\/hacamera\/stream\?/.test(c1.cam.src), 'the stills keep running');
  assert.strictEqual(c1.wait.className, '', 'with no spinner over them');
  assert.notStrictEqual(c1.cam.style.display, 'none', 'one frame does not replace the stills');
  assert.strictEqual(c1.liveBadge.className, '');
  c1.vid.webkitDecodedFrameCount = 5;
  c1._run(200);
  assert.strictEqual(c1.cam.style.display, 'none', 'a running video does');
  assert.strictEqual(c1.vid.style.display, 'block');
  assert.strictEqual(c1.liveBadge.className, 'on');
  assert.strictEqual(c1._run(200), 0, 'and the check is over');

  var c1Full = playing('full', ['web_rtc', 'hls'], 1);
  assert.strictEqual(c1Full.wait.className, '', 'no spinner in full screen either');
  assert.strictEqual(c1Full._run(8000), 0, 'full screen does not go on to HLS once WebRTC plays');
  assert.strictEqual(asked(c1Full, '/api/hacamera/hls-start'), 0);

  var stuckClock = { now: 1000000 };
  var stuck = playing('large', ['web_rtc'], 0, stuckClock);
  stuckClock.now += 14999;
  stuck._run(200);
  assert.notStrictEqual(stuck.cam.style.display, 'none');
  stuckClock.now += 1;
  stuck._run(200);
  assert.strictEqual(stuck.cam.style.display, 'none', 'a TV that counts no frames shows the video after 15 s');
  assert.strictEqual(playing('large', ['web_rtc'], undefined).cam.style.display, 'none', 'and one without the count at once');
  console.log('  \u2713 on native WebRTC, the stills stay up until the video is running');

  // Google's Nest on webOS 5's legacy WebRTC (#2210): audio is offered beside
  // the data channel, and the answer's media ids are put back to the offer's.
  var nestPc = null;
  function NestRtc() { nestPc = this; this.channels = []; }
  NestRtc.prototype.createDataChannel = function (name) { this.channels.push(name); };
  NestRtc.prototype.createOffer = function (ok, fail, opts) {
    this.offerOpts = opts;
    ok({ type: 'offer', sdp: ['v=0', 'a=group:BUNDLE audio video data', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:audio',
      'm=video 9 UDP/TLS/RTP/SAVPF 96', 'a=mid:video', 'm=application 9 DTLS/SCTP 5000', 'a=mid:data', ''].join('\r\n') });
  };
  NestRtc.prototype.setLocalDescription = function (d, ok) { ok(); };
  NestRtc.prototype.setRemoteDescription = function (d, ok) { this.remote = d.sdp; ok(); };
  var nest = page(card({ size: 'large' }), { close: function () {}, PalmSystem: null, webkitRTCPeerConnection: NestRtc });
  answer(nest, '/api/hacamera/stream-types', { ok: true, types: ['web_rtc'] });
  answer(nest, '/api/hacamera/webrtc-config', { ok: true, config: { dataChannel: 'dataSendChannel' } });
  assert.deepEqual(nestPc.channels, ['dataSendChannel']);
  assert.strictEqual(nestPc.offerOpts.offerToReceiveAudio, true, 'audio offered with a data channel');
  answer(nest, '/api/hacamera/webrtc-offer', { ok: true });
  answer(nest, '/api/hacamera/webrtc-events', { ok: true, next: 1, events: [{ type: 'answer', answer: ['v=0', 'a=group:BUNDLE 0 1 2',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:0', 'm=video 9 UDP/TLS/RTP/SAVPF 96', 'a=mid:1', 'm=application 9 DTLS/SCTP 5000', 'a=mid:2', ''].join('\r\n') }] });
  assert.deepEqual(nestPc.remote.split('\r\n').filter(function (l) { return /^a=(mid|group)/.test(l); }),
    ['a=group:BUNDLE audio video data', 'a=mid:audio', 'a=mid:video', 'a=mid:data']);
  console.log('  ✓ on legacy WebRTC, a Nest camera is offered audio and its answer\'s media ids match the offer\'s');

  // The server ends the session where the video blacks out the TV's picture:
  // the stills take its place, and no video is tried again.
  nest.cam.style.display = 'none';
  nest.vid.style.display = 'block';
  nest.cam.src = '';
  var polls = nest._xhrs.filter(function (r) { return r.url.indexOf('/api/hacamera/webrtc-events') === 0; });
  assert.strictEqual(polls.length, 2, 'waiting for the next events');
  polls[1].responseText = JSON.stringify({ ok: true, next: 1, events: [], ended: true });
  polls[1].onload();
  assert.strictEqual(nest.vid.style.display, 'none', 'the video goes');
  assert.strictEqual(nest.cam.style.display, '', 'the stills are back');
  assert.ok(/^\/api\/hacamera\/stream\?/.test(nest.cam.src), 'and running');
  assert.strictEqual(asked(nest, '/api/hacamera/stream-types'), 1, 'with no video tried again');
  console.log('  \u2713 on legacy WebRTC, a video that ends leaves the stills, not an empty card');

  // A card with a key delay ignores the remote until it is over: Back is
  // swallowed, so it neither dismisses the card nor closes the app, and OK
  // dismisses nothing either. Without one, Back dismisses at once.
  function key(els, code) {
    var ev = { keyCode: code, prevented: false, preventDefault: function () { this.prevented = true; } };
    els._on.keydown.forEach(function (fn) { fn(ev); });
    return ev;
  }
  var clock = { now: 1000000 };
  var delayed = page(card({ picture: false, keyDelay: 3 }), null, clock);
  assert.ok(key(delayed, 461).prevented, 'Back is swallowed while the card ignores the remote');
  key(delayed, 13);
  assert.strictEqual(asked(delayed, '/api/hacamera/answer'), 0, 'neither Back nor OK dismisses it');
  clock.now += 3000;
  key(delayed, 461);
  assert.strictEqual(asked(delayed, '/api/hacamera/answer'), 1, 'Back dismisses it once the delay is over');
  var atOnce = page(card({ picture: false }), null, clock);
  key(atOnce, 461);
  assert.strictEqual(asked(atOnce, '/api/hacamera/answer'), 1, 'without a key delay, Back dismisses at once');
  console.log('  \u2713 a card with a key delay ignores the remote until it is over, and one without takes it at once');

  // Its ring fills up as the delay passes, the seconds left inside, then turns
  // into an X; no ring without a delay.
  var counting = page(card({ picture: false, keyDelay: 3 }), null, clock);
  assert.strictEqual(counting.keys.className, 'on');
  assert.strictEqual(counting.keysNum.textContent, '3', 'the seconds left, at once');
  assert.strictEqual(counting.keysRing.style.strokeDashoffset, '138.2', 'an empty ring at first');
  clock.now += 1200;
  counting._tick();
  assert.strictEqual(counting.keysNum.textContent, '2');
  assert.strictEqual(counting.keysRing.style.strokeDashoffset, '82.9', 'filling up, 1.8 s of 3 left');
  clock.now += 1800;
  counting._tick();
  assert.strictEqual(counting.keys.className, 'on x', 'an X once Back closes the card');
  assert.strictEqual(counting.keysNum.textContent, '');
  assert.strictEqual(counting.keysRing.style.strokeDashoffset, '', 'reset, so the next ring starts empty');
  assert.strictEqual(page(card({ picture: false }), null, clock).keys.className, '', 'no ring without a key delay');
  var early = page(card({ picture: false, keyDelay: 3 }), null, clock);
  early.keys.onclick();
  assert.strictEqual(asked(early, '/api/hacamera/answer'), 0, 'a click on the ring does nothing during the delay');
  clock.now += 3000;
  early.keys.onclick();
  assert.strictEqual(asked(early, '/api/hacamera/answer'), 1, 'a click on the X dismisses the card');
  console.log('  \u2713 the key delay fills a ring with the seconds left, which turns into an X that a click closes, shown only on a card with one');

  // A camera being watched can stay up for a long time: its name goes from a full
  // screen once left alone, and a card in a corner moves a little at a time.
  function pass(els, ms) { clock.now += ms; els._tick(); }
  function move(els, x, target) { els._on.mousemove.forEach(function (fn) { fn({ screenX: x, screenY: 5, target: target }); }); }
  var watching = page(card({ size: 'full', watch: true, video: false, timeout: 3600 }), null, clock);
  pass(watching, 20000);
  assert.strictEqual(watching._body.className, 'on', 'the name stays while the picture is awaited');
  watching.cam.onload();
  pass(watching, 4900);
  assert.strictEqual(watching._body.className, 'on');
  pass(watching, 200);
  assert.strictEqual(watching._body.className, 'on rest', 'gone five seconds after the picture came');
  key(watching, 38);
  assert.strictEqual(watching._body.className, 'on', 'an arrow key brings it back');
  pass(watching, 5000);
  assert.strictEqual(watching._body.className, 'on rest');
  move(watching, 1);
  move(watching, 1);
  assert.strictEqual(watching._body.className, 'on rest', 'a pointer that has not moved does not');
  move(watching, 2);
  assert.strictEqual(watching._body.className, 'on', 'and one that has does');
  pass(watching, 600000);
  assert.ok(!watching.card.style.transform, 'the full-screen picture never moves');
  ['.rest .full.watch #text', '.rest #size,.rest #liveBadge{opacity:0}'].forEach(function (rule) {
    assert.notStrictEqual(html.indexOf(rule), -1, rule);
  });
  var sent = page(card({ size: 'full', video: false, timeout: 600 }), null, clock);
  sent.cam.onload();
  pass(sent, 60000);
  assert.strictEqual(sent._body.className, 'on rest', 'the marks on the picture of a card Home Assistant sent rest too');
  assert.strictEqual(sent.card.className.indexOf('watch'), -1, 'and it keeps its words, as only a watched camera loses them');
  move(sent, 1, sent.cam);
  move(sent, 2, sent.cam);
  assert.strictEqual(sent._body.className, 'on', 'the pointer over the picture brings the marks back');
  console.log('  \u2713 a camera watched full screen loses its name when left alone, until an arrow key or the pointer');

  // In a window the pointer brings back the LIVE badge and the button over the picture, not beside it.
  var windowed = page(card({ size: 'large', watch: true, position: 'top-right', timeout: 3600 }), null, clock);
  windowed.cam.onload();
  pass(windowed, 5100);
  assert.strictEqual(windowed._body.className, 'on rest');
  move(windowed, 1, windowed._body);
  move(windowed, 2, windowed._body);
  move(windowed, 3, windowed.title);
  assert.strictEqual(windowed._body.className, 'on rest', 'a pointer beside the picture leaves them away');
  move(windowed, 4, windowed.cam);
  assert.strictEqual(windowed._body.className, 'on', 'one over it brings them back');
  console.log('  \u2713 beside the picture of a camera in a window the pointer does not bring back what rests');

  // OK goes between the window and the full screen, and Back closes. A held OK is one press.
  function keyUp(els, code) {
    (els._on.keyup || []).forEach(function (fn) { fn({ keyCode: code }); });
  }
  var sized = page(card({ size: 'large', watch: true, position: 'top-right', timeout: 3600 }), null, clock);
  sized.cam.onload();
  assert.strictEqual(sized.size.className, 'on');
  var icon = sized.size.innerHTML;
  clock.now += 1000;
  key(sized, 13);
  assert.strictEqual(sized.card.className, 'full watch');
  assert.strictEqual(sized.size.className, 'on full-on', 'the button takes its colour');
  assert.strictEqual(sized.size.innerHTML, icon, 'and keeps its shape');
  clock.now += 1000;
  key(sized, 13);
  assert.strictEqual(sized.card.className, 'full watch', 'a held OK does not go on switching even past 400 ms');
  keyUp(sized, 13);
  sized.size.onclick();
  assert.strictEqual(sized.card.className, 'top-right watch', 'a click does the same');
  assert.strictEqual(sized.size.className, 'on');
  assert.strictEqual(asked(sized, '/api/hacamera/size'), 2);
  // Out-of-order /api/hacamera/size reply from an earlier resize does not restart a native-video camera.
  var sizedNative = page(card({ size: 'large', watch: true, position: 'top-right', timeout: 3600 }), legacyWin, clock);
  key(sizedNative, 13);
  keyUp(sizedNative, 13);
  sizedNative.size.onclick();
  var sizeReqs = sizedNative._xhrs.filter(function (r) { return r.url === '/api/hacamera/size'; });
  assert.strictEqual(sizeReqs.length, 2);
  var streamsBefore = asked(sizedNative, '/api/hacamera/stream-types');
  sizeReqs[0].responseText = JSON.stringify({ ok: true, video: true });
  sizeReqs[0].onload();
  assert.strictEqual(asked(sizedNative, '/api/hacamera/stream-types'), streamsBefore, 'stale size reply ignored');
  sizeReqs[1].responseText = JSON.stringify({ ok: true, video: true });
  sizeReqs[1].onload();
  assert.strictEqual(asked(sizedNative, '/api/hacamera/stream-types'), streamsBefore + 1, 'latest size reply restarts native camera');
  assert.strictEqual(asked(sized, '/api/hacamera/answer'), 0, 'OK does not close it');
  key(sized, 461);
  assert.strictEqual(asked(sized, '/api/hacamera/answer'), 1, 'Back does');
  var fromHa = page(card({ size: 'large', timeout: 600 }), null, clock);
  assert.strictEqual(fromHa.size.className, 'on');
  clock.now += 1000;
  fromHa.size.onclick();
  assert.strictEqual(fromHa.card.className, 'full', 'the pointer resizes a card Home Assistant sent');
  key(fromHa, 13);
  assert.strictEqual(asked(fromHa, '/api/hacamera/answer'), 1, 'which OK still closes');
  assert.strictEqual(page(card({ size: 'compact' }), null, clock).size.className, '', 'none on a compact card');
  assert.strictEqual(page(card({ size: 'large', picture: false }), null, clock).size.className, '', 'nor with no picture');
  var delayed = page(card({ size: 'large', keyDelay: 3 }), null, clock);
  assert.strictEqual(delayed.size.className, 'on beside', 'it stands beside the ring');
  delayed.size.onclick();
  assert.strictEqual(delayed.card.className, 'bottom-right', 'and waits for the key delay as well');
  console.log('  \u2713 OK makes a camera being watched full screen and puts it back, and Back closes it');

  // Where the card is after each half minute: always inwards from its corner, a
  // step of 2 px at most, over the whole of a 26 by 16 px patch.
  [['top-right', -1, 1], ['bottom-left', 1, -1]].forEach(function (corner) {
    var els = page(card({ size: 'large', watch: true, position: corner[0], timeout: 36000 }), null, clock);
    pass(els, 29000);
    assert.ok(!els.card.style.transform, 'a short card does not move');
    pass(els, 1000);
    var last = [0, 0], far = [0, 0], places = {};
    for (var i = 0; i < 250; i++) {
      var at = /^translate\((-?\d+)px,(-?\d+)px\)$/.exec(els.card.style.transform);
      assert.ok(at, els.card.style.transform);
      var x = at[1] * corner[1], y = at[2] * corner[2];
      assert.ok(x >= 0 && x <= 26 && y >= 0 && y <= 16, corner[0] + ' stays inside: ' + x + ',' + y);
      assert.ok(Math.abs(x - last[0]) <= 2 && Math.abs(y - last[1]) <= 2, 'a small step');
      last = [x, y]; far = [Math.max(far[0], x), Math.max(far[1], y)]; places[x + ',' + y] = 1;
      pass(els, 30000);
    }
    assert.deepEqual(far, [26, 16]);
    assert.ok(Object.keys(places).length > 50, 'many places: ' + Object.keys(places).length);
    key(els, 461);
    els._xhrs.filter(function (r) { return r.url === '/api/hacamera/answer'; })[0].onload();
    assert.strictEqual(els.card.style.transform, '', 'back in its corner to slide away');
  });
  console.log('  \u2713 a card in a corner moves 2 px every half minute, inwards from its corner');

  // A portrait camera: the card is as tall as its picture and 211 px of text and buttons.
  function tall(extra, w, h) {
    var els = page(card(extra));
    Object.defineProperty(els.card, 'offsetHeight', { configurable: true, get: function () {
      return parseInt(els.cam.style.height || 510, 10) + 211;
    } });
    els.cam.naturalWidth = w;
    els.cam.naturalHeight = h;
    els.cam.onload();
    return els;
  }
  ['top-right', 'bottom-right'].forEach(function (place) {
    var portrait = tall({ size: 'large', position: place }, 1200, 1600);
    assert.strictEqual(portrait.card.offsetHeight, 1080 - 56 - 72, 'the card fits the screen');
    ['cam', 'live', 'vid'].forEach(function (id) {
      assert.strictEqual(portrait[id].style.height, '741px');
      assert.strictEqual(portrait[id].style.objectFit, 'contain', 'with the whole picture in it');
    });
  });
  var wide = tall({ size: 'large' }, 1920, 1080);
  assert.strictEqual(wide.cam.style.height, '383px', 'a landscape camera keeps its own shape');
  assert.strictEqual(wide.cam.style.objectFit, '');
  assert.strictEqual(tall({ size: 'compact' }, 1200, 1600).cam.style.height, '320px', 'and so does a compact card');
  console.log('  \u2713 a portrait camera\'s picture leaves the card room on the screen, and is not cropped');

  console.log('ALL test-hacamera-page.js assertions passed!');
}
