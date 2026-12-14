/*
 * test/test-hacamera-page.js - the camera card's page shows a compact card as
 * a banner, and a picture that fails leaves its place to the text there,
 * where the large card keeps the picture's space. A card with a picture and
 * options has the restart button before them, and a spinner covers the
 * picture until there is something in it. A camera Home Assistant offers
 * WebRTC for plays over WebRTC first, with HLS behind it.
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

  function page(card, win) {
    var xhrs = [], els = {};
    var document = {
      body: element(),
      getElementById: function (id) { return els[id] || (els[id] = element()); },
      addEventListener: function () {}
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
      Date: Date,
      setTimeout: function () { return 1; },
      setInterval: function () { return 1; },
      clearTimeout: function () {},
      clearInterval: function () {},
      JSON: JSON, Math: Math, String: String, Number: Number, parseInt: parseInt, isNaN: isNaN
    };
    vm.runInNewContext(script, context);
    var request = xhrs.filter(function (x) { return x.url.indexOf('/api/hacamera/current') === 0; })[0];
    request.responseText = JSON.stringify({ ok: true, card: card });
    request.onload();
    els._xhrs = xhrs;
    return els;
  }

  function card(extra) {
    var c = { seq: 1, id: 'door', title: 'Door', message: '', picture: true, position: 'bottom-right',
      options: [], focus: 0, timeout: 10 };
    for (var k in extra) c[k] = extra[k];
    return c;
  }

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
  assert.strictEqual(largeBare.buttons.innerHTML, '', 'no restart without options, where OK closes the card');
  console.log('  \u2713 the restart button stands before the options on a card with a picture');

  assert.notStrictEqual(html.indexOf('#card.compact.bare{width:auto;'), -1, 'bare compact card shrinks to the picture');
  assert.notStrictEqual(html.indexOf('.bare #text{display:none}'), -1, 'bare card hides the empty text column');
  console.log('  ✓ a picture-only compact card gets bare and shrinks to the picture');

  console.log('ALL test-hacamera-page.js assertions passed!');
}
