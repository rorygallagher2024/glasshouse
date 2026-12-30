/*
 * test/test-iptv-dash.js - MPEG-DASH channels' DRM: Kodi's properties and an
 * MPD's protection read on the server (lib/iptv-drm), and Home's DASH player
 * (assets/home-iptv-dash.js) driving LG's DRM service and Shaka Player.
 * Strict ES5: also runs on node 0.10.
 */
var assert = require('assert');
var drm = require('../server/lib/iptv-drm');
var dashPlayer = require('../server/assets/home-iptv-dash');
var homeIptv = require('../server/assets/home-iptv');

console.log('Running test-iptv-dash.js ...');

function props(lines) {
  var p = {};
  lines.forEach(function (l) { drm.addProp(p, '#KODIPROP:' + l); });
  return p;
}
var KID = '00112233445566778899aabbccddeeff', KEY = 'ffeeddccbbaa99887766554433221100';
function keyMap() { var k = {}; k[KID] = KEY; return k; }

// A licence server on the TV itself is dropped: Home, on http://127.0.0.1:8080, would send its request to Glasshouse's own API.
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.license_type=com.widevine.alpha', 'inputstream.adaptive.license_key=http://127.0.0.1:8080/api/x'])), { drm: 'widevine' });
assert.equal(drm.fromProps(props(['inputstream.adaptive.license_type=clearkey', 'inputstream.adaptive.license_key=http://[::1]/ck'])).drm, 'unsupported');
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.drm_legacy=com.microsoft.playready|http://localhost/pr'])), { drm: 'playready' },
  'PlayReady goes to the content\'s own licence server');
assert.equal(drm.fromProps(props(['inputstream.adaptive.license_type=com.widevine.alpha', 'inputstream.adaptive.license_key=http://10.2.1.5:8123/wv'])).license, 'http://10.2.1.5:8123/wv');

// Kodi 22's JSON, Kodi 21's legacy line and the deprecated properties.
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.drm={"com.microsoft.playready":{"license":{"server_url":"https://l.example/pr"},"optional_key_req_params":{"custom_data":"c"}}}'])),
  { drm: 'playready', license: 'https://l.example/pr', customData: 'c' });
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.drm={"com.widevine.alpha":{"license":{"server_url":"https://l.example/wv","req_headers":"a=1&b=x%20y","server_certificate":"z"}}}'])),
  { drm: 'widevine', license: 'https://l.example/wv', headers: { a: '1', b: 'x y' }, ignored: ['license.server_certificate'] });
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.drm={"org.w3.clearkey":{"license":{"keyids":{"' + KID + '":"' + KEY + '"}}}}'])),
  { drm: 'clearkey', keys: keyMap() });
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.drm={"com.widevine.alpha":{},"com.microsoft.playready":{}}'])), { drm: 'playready' },
  'PlayReady first, which the TV plays itself');
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.drm_legacy=com.widevine.alpha|https://l.example/wv|Authorization=Bearer%20t'])),
  { drm: 'widevine', license: 'https://l.example/wv', headers: { Authorization: 'Bearer t' } });
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.drm_legacy=org.w3.clearkey|' + KID + ':' + KEY])).keys, keyMap());
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.license_type=com.microsoft.playready', 'inputstream.adaptive.license_key=http://l.example/pr|x-token=v|R{SSM}|', 'drm_custom_data=tok'])),
  { drm: 'playready', license: 'http://l.example/pr', customData: 'tok', ignored: ['license headers', 'license recipe'] });
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.license_type=clearkey', 'inputstream.adaptive.license_key=https://l.example/ck|k=v'])),
  { drm: 'clearkey', license: 'https://l.example/ck', headers: { k: 'v' } });
console.log('  ✓ Kodi 22, Kodi 21 and the deprecated properties give the same settings');

// Keys as hex, base64url, a JWK set and a data: URL; anything else is no key.
var b64 = { kid: 'ABEiM0RVZneImaq7zN3u_w', key: '_-7dzLuqmYh3ZlVEMyIRAA' };
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.drm_legacy=org.w3.clearkey|' + b64.kid + ':' + b64.key])).keys, keyMap());
var jwk = JSON.stringify({ keys: [{ kty: 'oct', kid: b64.kid, k: b64.key }], type: 'temporary' });
assert.deepEqual(drm.fromProps(props(['inputstream.adaptive.drm_legacy=org.w3.clearkey|data:application/json,' + encodeURIComponent(jwk)])).keys, keyMap());
assert.equal(drm.fromProps(props(['inputstream.adaptive.drm_legacy=org.w3.clearkey|' + KID + ':short'])).drm, 'unsupported');
assert.equal(drm.fromProps(props(['inputstream.adaptive.license_type=com.apple.fps'])).drm, 'unsupported');
assert.equal(drm.fromProps(props(['inputstream.adaptive.drm={nope'])).drm, 'unsupported');
assert.equal(drm.fromProps(props(['inputstream.adaptive.license_type=widevine', 'inputstream.adaptive.license_key=file:///etc/passwd'])).license, undefined,
  'only an http(s) licence server');
assert.equal(drm.fromProps(props(['inputstream.adaptive.manifest_type=mpd'])), null, 'a manifest type is no DRM');
assert.equal(drm.fromProps({}), null);
console.log('  ✓ ClearKey keys are read in every form Kodi takes, and anything else is protected');

assert.ok(drm.isDash('http://a/b.mpd?x=1') && drm.isDash('http://a/play?output=mpd') && drm.isDash('http://a/x', props(['inputstream.adaptive.manifest_type=mpd'])));
assert.ok(!drm.isDash('http://a/b.m3u8') && !drm.isDash('http://a/mpd/x.ts'));
assert.ok(drm.isHls('http://a/b.m3u8?t=1') && !drm.isHls('http://a/b.mpd'));

function mpd(protections) {
  return String.fromCharCode(0xfeff) + '<?xml version="1.0"?>\n<!-- live -->\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:cenc="urn:mpeg:cenc:2013"><Period><AdaptationSet>' +
    protections.map(function (p) { return '<ContentProtection schemeIdUri="' + p[0] + '"' + (p[1] ? ' cenc:default_KID="' + p[1] + '"' : '') + '/>'; }).join('') +
    '</AdaptationSet></Period></MPD>';
}
var MP4 = 'urn:mpeg:dash:mp4protection:2011';
assert.ok(drm.looksLikeMpd(mpd([])));
assert.ok(!drm.looksLikeMpd('#EXTM3U\n') && !drm.looksLikeMpd('<html><body>MPD</body></html>'));
assert.deepEqual(drm.mpdProtection(mpd([[MP4, '00112233-4455-6677-8899-AABBCCDDEEFF'], [drm.WIDEVINE_SCHEME], [drm.PLAYREADY_SCHEME]])),
  { drm: 'playready', keyIds: [KID], clearKey: false });
assert.equal(drm.mpdProtection(mpd([[MP4], [drm.WIDEVINE_SCHEME]])).drm, 'widevine');
assert.deepEqual(drm.mpdProtection(mpd([['urn:uuid:1077efec-c0b2-4d02-ace3-3c1e52e2fb4b']])), { drm: 'clearkey', keyIds: [], clearKey: true });
assert.equal(drm.mpdProtection(mpd([['urn:uuid:94ce86fb-07ff-4f43-adb8-93d2fa968ca2']])).drm, 'unsupported');
assert.equal(drm.mpdProtection(mpd([[MP4, KID]])).drm, '', 'mp4protection alone names no system');
console.log('  ✓ an MPD\'s protection and key IDs are read, and DASH is told from HLS');

// ---------------------------------------------------------------- the TV page

/*
 * LG's DRM service, as PalmServiceBridge reaches it: each call answered by
 * reply(method, params), which returns null to hold the answer.
 */
function drmService(reply) {
  var log = [], held = [];
  return {
    log: log,
    held: held,
    bridge: function () {
      var b = { cancelled: false, onservicecallback: null, cancel: function () { this.cancelled = true; } };
      b.call = function (uri, payload) {
        var method = uri.replace('luna://com.webos.service.drm/', ''), params = JSON.parse(payload);
        log.push([method, params]);
        var answer = reply(method, params);
        if (answer === null) held.push(function (a) { if (b.onservicecallback) b.onservicecallback(JSON.stringify(a)); });
        else b.onservicecallback(JSON.stringify(answer));
      };
      return b;
    }
  };
}
function fakeDoc() {
  return { createElement: function (tag) { return { tag: tag, attrs: {}, setAttribute: function (k, v) { this.attrs[k] = v; } }; } };
}
function fakeVideo() {
  return { kids: [], loads: 0, src: null, appendChild: function (s) { this.kids.push(s); }, load: function () { this.loads++; },
    getAttribute: function (k) { return k === 'src' ? this.src : null; }, removeAttribute: function () { this.src = null; } };
}
function handlers(out) {
  return { engine: function (n) { out.engine = n; }, playNow: function () { out.played = (out.played || 0) + 1; },
    event: function (n, d) { (out.events = out.events || []).push([n, d && d.drm]); }, failed: function (p, d) { out.failed = [p, d]; } };
}
function mediaOption(source) {
  var t = source.attrs.type, at = 'video/mp4;mediaOption=';
  assert.equal(t.indexOf(at), 0);
  return JSON.parse(decodeURIComponent(t.slice(at.length)));
}

// No DRM: the TV's own DASH player, chosen by mediaOption.
(function () {
  var svc = drmService(function () { return { returnValue: true }; }), v = fakeVideo(), out = {};
  var p = dashPlayer.create({ bridge: svc.bridge, document: fakeDoc() });
  v.src = 'http://old/stream.m3u8';
  p.open(v, 'http://cdn.example/live', {}, handlers(out));
  assert.equal(v.src, null, 'a src attribute would win over the <source>');
  assert.equal(v.kids[0].attrs.src, 'http://cdn.example/live');
  assert.deepEqual(mediaOption(v.kids[0]), { mediaTransportType: 'MPEG-DASH' });
  assert.deepEqual([out.engine, out.played, v.loads, svc.log.length], ['native', 1, 1, 0]);
  console.log('  ✓ a DASH channel with no DRM plays in the TV\'s own player, chosen with mediaOption');
})();

// PlayReady: a client loaded, its rights errors subscribed, its licence server and custom data sent, then the source.
(function () {
  var svc = drmService(function (method) {
    if (method === 'load') return { returnValue: true, clientId: 'c1' };
    if (method === 'sendDrmMessage') return { returnValue: true, resultCode: 0, msgId: 'm' + svc.log.length };
    if (method === 'getRightsError') return null;
    return { returnValue: true };
  });
  var v = fakeVideo(), out = {};
  var p = dashPlayer.create({ bridge: svc.bridge, document: fakeDoc(), appId: function () { return 'com.tvweb.iptv'; } });
  p.open(v, 'http://cdn.example/pr.mpd', { drm: 'playready', license: 'https://l.example/pr?a=1&b=2', customData: 'tok<1>' }, handlers(out));
  assert.deepEqual(svc.log.map(function (c) { return c[0]; }), ['load', 'getRightsError', 'sendDrmMessage', 'sendDrmMessage']);
  assert.deepEqual(svc.log[0][1], { drmType: 'playready', appId: 'com.tvweb.iptv' });
  assert.deepEqual(svc.log[1][1], { clientId: 'c1', subscribe: true });
  assert.equal(svc.log[2][1].msgType, 'application/vnd.ms-playready.initiator+xml');
  assert.equal(svc.log[2][1].drmSystemId, 'urn:dvb:casystemid:19219');
  assert.ok(svc.log[2][1].msg.indexOf('<LA_URL>https://l.example/pr?a=1&amp;b=2</LA_URL>') !== -1, 'the address escaped for XML');
  assert.ok(svc.log[3][1].msg.indexOf('<CustomData>tok&lt;1&gt;</CustomData>') !== -1);
  assert.deepEqual(mediaOption(v.kids[0]), { mediaTransportType: 'MPEG-DASH', option: { drm: { type: 'playready', clientId: 'c1' } } });
  assert.deepEqual([out.engine, out.played, p.label()], ['native', 1, 'PlayReady']);
  // A rights error about another client's content is not this one's.
  svc.held[0]({ returnValue: true, errorState: 2, contentId: 'other' });
  assert.equal(out.failed, undefined);
  svc.held[0]({ returnValue: true, errorState: 2, contentId: 'm3' });
  assert.deepEqual(out.failed, [true, 'rights-2']);
  p.release();
  assert.deepEqual(svc.log[svc.log.length - 1], ['unload', { clientId: 'c1' }]);
  assert.equal(p.label(), '');
  console.log('  ✓ PlayReady loads a client of LG\'s DRM service, sends its licence server and custom data, and unloads it');
})();

// A new channel waits for the last client's unload, and a load it supersedes is unloaded.
(function () {
  var unloads = [];
  var svc = drmService(function (method, params) {
    if (method === 'load') return null;
    if (method === 'unload') { unloads.push(params.clientId); return null; }
    return { returnValue: true, resultCode: 0 };
  });
  var v = fakeVideo(), first = {}, second = {};
  var p = dashPlayer.create({ bridge: svc.bridge, document: fakeDoc() });
  p.open(v, 'http://a/1.mpd', { drm: 'playready' }, handlers(first));
  p.open(v, 'http://a/2.mpd', { drm: 'playready' }, handlers(second));
  assert.equal(svc.held.length, 2, 'two loads asked');
  svc.held[0]({ returnValue: true, clientId: 'stale' });
  assert.deepEqual(unloads, ['stale'], 'the superseded load\'s client goes');
  assert.equal(v.kids.length, 0);
  svc.held[1]({ returnValue: true, clientId: 'c2' });
  assert.equal(v.kids.length, 1);
  assert.equal(mediaOption(v.kids[0]).option.drm.clientId, 'c2');
  assert.equal(first.played, undefined);
  // The next load waits for c2's unload.
  p.open(v, 'http://a/3.mpd', { drm: 'playready' }, handlers({}));
  var loadsNow = function () { return svc.log.filter(function (c) { return c[0] === 'load'; }).length; };
  assert.equal(loadsNow(), 2, 'not before the unloads are answered');
  svc.held[svc.held.length - 1]({ returnValue: true });
  assert.equal(loadsNow(), 2, 'the stale client\'s too');
  svc.held[2]({ returnValue: true });
  assert.equal(loadsNow(), 3);
  // A service that is not there fails for good.
  var none = {}, q = dashPlayer.create({ bridge: function () { return null; }, document: fakeDoc() });
  q.open(fakeVideo(), 'http://a/4.mpd', { drm: 'playready' }, handlers(none));
  assert.deepEqual(none.failed, [true, 'load-no-bridge']);
  console.log('  ✓ a channel change waits for the last client\'s unload, and drops a load it superseded');
})();

/*
 * Shaka Player, as much of it as is used: attach and load answered by the
 * test, destroy held until done() is called.
 */
function fakeShaka() {
  var s = { players: [], installed: 0, supported: true };
  function Player() {
    var self = this;
    this.configured = [];
    this.filters = [];
    this.listeners = {};
    this.destroyed = false;
    this.pending = {};
    s.players.push(this);
    var later = function (name) {
      return { then: function (ok, bad) { self.pending[name] = { ok: ok, bad: bad }; return { then: function (o, b) { self.pending[name + '-next'] = { ok: o, bad: b }; } }; } };
    };
    this.attach = function (v) { self.video = v; return later('attach'); };
    this.load = function (url) { self.url = url; return later('load'); };
    this.destroy = function () { self.destroyed = true; return { then: function (ok) { self.done = ok; } }; };
  }
  Player.isBrowserSupported = function () { return s.supported; };
  Player.prototype.configure = function (c) { this.configured.push(c); return true; };
  Player.prototype.getNetworkingEngine = function () {
    var self = this;
    self.responseFilters = self.responseFilters || [];
    return { registerRequestFilter: function (f) { self.filters.push(f); }, registerResponseFilter: function (f) { self.responseFilters.push(f); } };
  };
  Player.prototype.addEventListener = function (n, f) { this.listeners[n] = f; };
  Player.prototype.getDrmInfo = function () { return { keySystem: this.configured[0].drm.preferredKeySystems[0] }; };
  Player.prototype.isLive = function () { return this.live !== false; };
  Player.prototype.seekRange = function () { return this.range || { start: 0, end: 0 }; };
  s.ns = { Player: Player, polyfill: { installAll: function () { s.installed++; } }, net: { NetworkingEngine: { RequestType: { MANIFEST: 0, SEGMENT: 1, LICENSE: 2 } } },
    util: { Error: { Severity: { RECOVERABLE: 1, CRITICAL: 2 } } } };
  return s;
}

(function () {
  var s = fakeShaka(), loads = [], v = fakeVideo(), out = {};
  var p = dashPlayer.create({ document: fakeDoc(), shaka: function () { return s.ns; }, loadScript: function (src, cb) { loads.push(src); cb(true); } });
  p.open(v, 'http://cdn.example/wv.mpd', { drm: 'widevine', license: 'https://l.example/wv', headers: { 'X-Token': 'abc' } }, handlers(out));
  assert.deepEqual(loads, ['/assets/vendor/shaka-player.dash.js']);
  assert.equal(s.installed, 1, 'its polyfills first');
  var sp = s.players[0];
  assert.deepEqual(sp.configured[0].drm, { preferredKeySystems: ['com.widevine.alpha'], servers: { 'com.widevine.alpha': 'https://l.example/wv' } });
  var licence = { uris: ['https://l.example/wv'], headers: {} }, segment = { uris: ['http://cdn.example/1.m4s'], headers: {} };
  sp.filters[0](2, licence);
  sp.filters[0](1, segment);
  assert.deepEqual([licence.headers, segment.headers], [{ 'X-Token': 'abc' }, {}], 'the licence\'s headers on licence requests only');
  assert.equal(out.engine, 'shaka');
  sp.pending.attach.ok();
  assert.equal(sp.url, 'http://cdn.example/wv.mpd');
  sp.pending.load.ok();
  assert.deepEqual([out.played, p.label()], [1, 'Widevine']);
  assert.deepEqual(out.events, [['drm-ready', 'Widevine']]);
  // A live stream's window is Shaka's own, not the <video>'s seekable.
  assert.equal(p.seekRange(), null, 'none yet');
  sp.range = { start: 1000, end: 2420 };
  assert.deepEqual(p.seekRange(), { start: 1000, end: 2420 });
  sp.live = false;
  assert.equal(p.seekRange(), null, 'a stream that is not live has none');
  sp.live = true;
  // A licence server's 403 is the channel's for good; a network error is a reconnect's.
  sp.listeners.error({ detail: { severity: 1, category: 1, code: 1001 } });
  assert.equal(out.failed, undefined, 'a recoverable error is Shaka\'s');
  sp.listeners.error({ detail: { severity: 2, category: 6, code: 6007, data: [{ code: 1001, data: ['u', 403] }] } });
  assert.deepEqual(out.failed, [true, 'licence-403']);

  // The next channel waits for the player to be destroyed, whose end empties the <video>.
  var next = {}, native = {};
  p.open(v, 'http://cdn.example/ck.mpd', { drm: 'clearkey', keys: { k: 'v' } }, handlers(next));
  assert.ok(sp.destroyed);
  assert.equal(s.players.length, 1, 'not yet');
  var idle = false;
  p.whenIdle(function () { idle = true; });
  assert.equal(idle, false);
  sp.done();
  assert.equal(idle, true);
  assert.equal(s.players.length, 2);
  assert.deepEqual(s.players[1].configured[0].drm, { preferredKeySystems: ['org.w3.clearkey'], servers: {}, clearKeys: { k: 'v' } });
  assert.equal(loads.length, 1, 'loaded once');
  s.players[1].listeners.error({ detail: { severity: 2, category: 1, code: 1002 } });
  assert.deepEqual(next.failed, [false, 'shaka-1002']);
  s.players[1].listeners.error({ detail: { severity: 2, category: 1, code: 1002, data: ['u', {}, 1] } });
  assert.deepEqual(next.failed, [false, 'shaka-1002'], 'reported once per open');
  var third = {};
  p.open(v, 'http://cdn.example/ck.mpd', { drm: 'clearkey', keys: { k: 'v' } }, handlers(third));
  s.players[1].done();
  s.players[2].listeners.error({ detail: { severity: 2, category: 1, code: 1002, data: ['u', {}, 0] } });
  assert.deepEqual(third.failed, [false, 'shaka-1002-m'], 'naming the request that failed: here the manifest');
  p.open(v, 'http://cdn.example/clear.mpd', {}, handlers(native));
  assert.equal(native.engine, undefined, 'waits for the destroy');
  s.players[2].done();
  assert.equal(native.engine, 'native');
  // A browser Shaka cannot play through fails for good, and is not asked again.
  var s2 = fakeShaka(), none = {}, again = {};
  s2.supported = false;
  var q = dashPlayer.create({ document: fakeDoc(), shaka: function () { return s2.ns; }, loadScript: function (src, cb) { loads.push(src); cb(true); } });
  q.open(fakeVideo(), 'http://a/wv.mpd', { drm: 'widevine' }, handlers(none));
  q.open(fakeVideo(), 'http://a/wv.mpd', { drm: 'widevine' }, handlers(again));
  assert.deepEqual([none.failed, again.failed, loads.length], [[true, 'no-shaka'], [true, 'no-shaka'], 2]);
  console.log('  ✓ Widevine and ClearKey play through Shaka, loaded once, with a licence\'s headers on licence requests only');
})();

// Licence requests: never to the TV itself or to the page's origin, their headers only to the licence server they were
// set for (scheme, host and port), and a licence that a redirect brought from another origin refused.
(function () {
  function shakaWith(origin) {
    var s = fakeShaka(), out = {};
    var p = dashPlayer.create({ document: fakeDoc(), origin: origin, shaka: function () { return s.ns; }, loadScript: function (src, cb) { cb(true); } });
    p.open(fakeVideo(), 'http://cdn.example/wv.mpd', { drm: 'widevine', license: 'https://l.example/wv', headers: { 'X-Token': 'abc' } }, handlers(out));
    return { sp: s.players[0], out: out };
  }
  var a = shakaWith('http://127.0.0.1:8080/home.html'), req = a.sp.filters[0], res = a.sp.responseFilters[0];
  ['https://elsewhere.example/wv', 'https://l.example:8443/wv', 'http://l.example/wv'].forEach(function (u) {
    var r = { uris: [u], headers: {} };
    req(2, r);
    assert.deepEqual(r.headers, {}, 'no headers to ' + u + ': another origin, such as a licence address the MPD names');
  });
  var mixed = { uris: ['https://l.example/wv', 'https://elsewhere.example/wv'], headers: {} };
  req(2, mixed);
  assert.deepEqual(mixed.headers, {}, 'nor to a request that may go to another origin');
  var same = { uris: ['https://L.example:443/wv?x=1'], headers: {} };
  req(2, same);
  assert.deepEqual(same.headers, { 'X-Token': 'abc' }, 'the same origin, its default port written out');
  var given = { uris: ['data:application/json;base64,e30='], headers: {} };
  req(2, given);
  assert.equal(a.out.failed, undefined, 'keys given in the playlist, as Shaka asks itself for them');
  res(2, { uri: 'https://l.example/wv', originalUri: 'https://l.example/wv' });
  assert.equal(a.out.failed, undefined);
  assert.throws(function () { res(2, { uri: 'https://cdn.other.example/wv', originalUri: 'https://l.example/wv' }); });
  assert.deepEqual(a.out.failed, [true, 'licence-redirected'], 'a licence redirected to another origin is refused');
  a.sp.listeners.error({ detail: { severity: 2, category: 6, code: 6007, data: [] } });
  assert.deepEqual(a.out.failed, [true, 'licence-redirected'], 'said once, not as the Shaka error that follows');
  ['http://127.0.0.1:8080/api/home/x', 'http://localhost:9000/', 'http://[::1]/', 'http://2130706433/', 'http://0x7f000001/', 'http://[::ffff:7f00:1]/'].forEach(function (u) {
    var b = shakaWith('http://127.0.0.1:8080/home.html'), r = { uris: [u], headers: {} };
    assert.throws(function () { b.sp.filters[0](2, r); }, u);
    assert.deepEqual([b.out.failed, r.headers], [[true, 'licence-refused'], {}], 'never the TV itself: ' + u);
  });
  var c = shakaWith('http://10.2.1.111:8080/home.html');
  assert.throws(function () { c.sp.filters[0](2, { uris: ['http://10.2.1.111:8080/api/settings'], headers: {} }); });
  assert.deepEqual(c.out.failed, [true, 'licence-refused'], 'nor the page\'s own origin, at any address');
  var d = shakaWith('http://127.0.0.1:8080/home.html');
  assert.throws(function () { d.sp.responseFilters[0](2, { uri: 'http://127.0.0.1:8080/api/x', originalUri: 'https://elsewhere.example/wv' }); });
  assert.deepEqual(d.out.failed, [true, 'licence-refused'], 'nor a redirect there');
  assert.equal(dashPlayer.refusedLicence('http://10.2.1.5:8123/ck', 'http://127.0.0.1:8080'), false, 'another machine on the network is fine');
  console.log('  ✓ licence requests never go to the TV itself, carry their headers only to their own origin, and a cross-origin redirect is refused');
})();

// A ClearKey server for an MPD that names only other systems: asked for its key IDs, then Shaka plays with the keys.
(function () {
  var s = fakeShaka(), sent = null;
  var xhr = function () {
    var x = { headers: {}, open: function (m, u) { x.method = m; x.url = u; }, setRequestHeader: function (k, val) { x.headers[k] = val; },
      send: function (body) { sent = x; x.body = body; } };
    return x;
  };
  var p = dashPlayer.create({ document: fakeDoc(), xhr: xhr, shaka: function () { return s.ns; }, loadScript: function (src, cb) { cb(true); } });
  var conf = { drm: 'clearkey', license: 'https://l.example/ck', headers: { Auth: 't' }, keyIds: [KID] };
  p.open(fakeVideo(), 'http://a/ck.mpd', conf, handlers({}));
  assert.deepEqual([sent.method, sent.url, sent.headers], ['POST', 'https://l.example/ck', { Auth: 't', 'Content-Type': 'application/json' }]);
  var asked = JSON.parse(sent.body);
  assert.deepEqual([asked.kids.length, asked.type], [1, 'temporary']);
  assert.equal(asked.kids[0], b64.kid, 'base64url, as the W3C has it');
  sent.status = 200;
  sent.responseText = JSON.stringify({ keys: [{ kty: 'oct', kid: KID, k: KEY }], type: 'temporary' });
  sent.onload();
  assert.deepEqual(s.players[0].configured[0].drm, { preferredKeySystems: ['org.w3.clearkey'], servers: {}, clearKeys: keyMap() });
  // Keys missing for a KID: Shaka gets the server as set, which most likely fails on the MPD's own DRM.
  var before = sent;
  p.open(fakeVideo(), 'http://a/ck.mpd', conf, handlers({}));
  assert.strictEqual(sent, before, 'asked once the last player is gone');
  s.players[0].done();
  sent.status = 200;
  sent.responseText = JSON.stringify({ 'aabbccddeeff00112233445566778899': KEY });
  sent.onload();
  assert.deepEqual(s.players[1].configured[0].drm.servers, { 'org.w3.clearkey': 'https://l.example/ck' });
  // Redirected to another origin: not the keys of the server they were asked of.
  p.open(fakeVideo(), 'http://a/ck.mpd', conf, handlers({}));
  s.players[1].done();
  sent.status = 200;
  sent.responseURL = 'https://other.example/ck';
  sent.responseText = JSON.stringify({ keys: [{ kty: 'oct', kid: KID, k: KEY }], type: 'temporary' });
  sent.onload();
  assert.equal(s.players[2].configured[0].drm.clearKeys, undefined, 'keys from a cross-origin redirect are not used');
  var asked = sent;
  p.open(fakeVideo(), 'http://a/ck.mpd', { drm: 'clearkey', license: 'http://127.0.0.1:8080/api/x', keyIds: [KID] }, handlers({}));
  s.players[2].done();
  assert.strictEqual(sent, asked, 'a server on the TV itself is never asked');
  assert.deepEqual(dashPlayer.licenseKeys({ keys: [{ kid: KID, k: KEY }] }), keyMap(), 'hex IDs and keys, as IPTV servers send them');
  assert.equal(dashPlayer.licenseKeys({ keys: [{ kty: 'RSA', kid: KID, k: KEY }] }), null);
  console.log('  ✓ a ClearKey server is asked for the MPD\'s key IDs, and its keys used only when it sends them all');
})();

// Home's player: a DASH channel opens through it, a DRM failure is said at once and checked, anything else is reconnected.
(function () {
  var opened = [], released = 0, checked = [], states = [];
  var fake = {
    open: function (v, url, conf, h) { opened.push({ url: url, conf: conf, h: h }); },
    release: function () { released++; },
    whenIdle: function (cb) { cb(); },
    label: function () { return opened.length ? 'PlayReady' : ''; }
  };
  var posts = [];
  var answer = { ok: true, url: 'http://cdn.example/pr.mpd', format: 'dash', dash: { drm: 'playready' } };
  var store = { getItem: function () { return null; }, setItem: function () {} };
  var player = homeIptv.create({
    storage: store, dash: fake,
    videoEl: function () { return { muted: false, buffered: { length: 0 }, currentTime: 0, play: function () {}, load: function () {} }; },
    holdEl: function () { return null; },
    getJson: function (url, cb) { cb(answer); },
    postJson: function (url, body, cb) { posts.push(body); if (cb) cb({ ok: true }); },
    isFullOpen: function () { return true; },
    releaseVideo: function () { player.releaseMse(); },
    wallVideoYield: function () {},
    checkProtected: function (it) { checked.push(it.key); }
  });
  player.play({ pl: 'pl1', key: 'd1' }, false, function (s) { states.push(s); });
  assert.equal(player.state.format, 'DASH');
  assert.equal(opened[0].url, 'http://cdn.example/pr.mpd');
  assert.deepEqual(opened[0].conf, { drm: 'playready' });
  opened[0].h.engine('native');
  opened[0].h.event('drm-ready', { drm: 'PlayReady' });
  assert.ok(posts.some(function (b) { return b.event === 'drm-ready' && b.drm === 'PlayReady'; }));
  opened[0].h.failed(false, 'shaka-1002');
  assert.deepEqual(states, ['reconnecting'], 'a network error is reconnected');
  player.stop();
  states = [];
  player.play({ pl: 'pl1', key: 'd2' }, false, function (s) { states.push(s); });
  opened[1].h.failed(true, 'licence-403');
  assert.deepEqual(states, ['failed']);
  assert.deepEqual(checked, ['d2'], 'and checked, for the lineup to mark it');
  assert.ok(posts.some(function (b) { return b.event === 'drm-failed' && b.detail === 'licence-403'; }));
  assert.ok(released >= 2, 'its player let go with the stream');
  player.stop();
  console.log('  ✓ Home\'s player opens a DASH channel, says a DRM failure at once, and reconnects anything else');
})();

// A Flussonic DASH archive from an M3U's own catch-up plays through the same player, with the channel's DRM.
(function () {
  var opened = [];
  var fake = { open: function (v, url, conf, h) { opened.push({ url: url, conf: conf, h: h }); }, release: function () {}, whenIdle: function (cb) { cb(); }, label: function () { return ''; } };
  var store = { getItem: function () { return null; }, setItem: function () {} };
  var asked = [];
  var player = homeIptv.create({
    storage: store, dash: fake,
    videoEl: function () { return { muted: false, buffered: { length: 0 }, currentTime: 0, play: function () {}, load: function () {}, pause: function () {} }; },
    holdEl: function () { return null; },
    getJson: function (url, cb) { asked.push(url); cb({ ok: true, url: 'http://a/ch/archive-1-3600.mpd', format: 'dash', dash: { drm: 'widevine', license: 'https://l/wv' }, open: false }); },
    postJson: function () {},
    isFullOpen: function () { return true; },
    releaseVideo: function () { player.releaseMse(); },
    wallVideoYield: function () {},
    checkProtected: function () {}
  });
  var states = [];
  player.playCatchup({ pl: 'pl1', key: 'm1' }, { start: 1000, end: 3601000, title: 'Prog' }, 0, function (s) { states.push(s); });
  assert.ok(/^\/api\/iptv\/catchup\?pl=pl1&key=m1&start=1000&end=3601000$/.test(asked[0]), asked[0]);
  assert.equal(player.state.format, 'DASH');
  assert.deepEqual([opened[0].url, opened[0].conf], ['http://a/ch/archive-1-3600.mpd', { drm: 'widevine', license: 'https://l/wv' }]);
  assert.strictEqual(player.state.catchup.open, false);
  opened[0].h.failed(true, 'licence-403');
  assert.deepEqual(states, ['failed'], 'an archive is not reconnected');
  player.stop();
  console.log('  ✓ an M3U\'s DASH archive plays through the DASH player, with the channel\'s DRM');
})();

console.log('ALL test-iptv-dash.js assertions passed!\n');
