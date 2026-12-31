/**
 * test/test-tv-apps.js - what an app on the TV, a website open in its browser
 * and an open dashboard on the network may not do.
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var http = require('http');
var EventEmitter = require('events').EventEmitter;
var routes = require('../server/lib/routes');
var haEntity = require('../server/lib/haentity');

console.log('Running test-tv-apps.js ...');

var TOKEN = 'made-up-token-000001', LAN = '192.168.1.100', done;
var did = [];
function note(name) { return function () { did.push(name); var cb = arguments[arguments.length - 1]; if (typeof cb === 'function') cb({ ok: true }); }; }
function init(config) {
  config.port = 8080;
  if (config.allowControl === undefined) config.allowControl = true;
  config.apps = config.apps || {};
  did = [];
  routes.init({
    config: config, fromHomebrewChannel: function () { return false; },
    sshKeys: { add: note('key'), status: function (cb) { cb({ ok: true, keys: [{ fingerprint: 'f', comment: 'me@home' }] }); } },
    installer: { start: function (job, cb) { did.push('install'); cb(null, {}); }, status: function () { return {}; }, isBusy: function () { return false; }, isWorking: function () { return false; } },
    controls: { doControl: note('control') },
    services: { toggleService: note('service') },
    haBar: { saveConfig: function () { did.push('bar'); return { ok: true }; }, listConfig: function () { return { entities: [] }; }, open: note('open') },
    home: { recentApps: { list: function (cb) { did.push('recents'); cb({ ok: true }); }, imagePath: function () { did.push('picture'); return null; } } },
    addons: { allowed: function (id, p, cb) { did.push('scope'); cb(false); } },
    scopes: { permissionFor: function () { return 'screen'; } }, signal: { read: function () {} }
  });
}
// One request to the real handler; from the TV itself unless o says otherwise.
function ask(method, url, o, cb) {
  var req = new EventEmitter(), res = new EventEmitter(), text = '', type = o.type === undefined ? 'application/json' : o.type;
  req.url = url;
  req.method = method;
  req.headers = { host: o.from ? '192.168.1.131:8080' : 'localhost:8080' };
  if (o.origin) req.headers.origin = o.origin;
  if (o.agent) req.headers['user-agent'] = o.agent;
  if (method === 'POST' && type) req.headers['content-type'] = type;
  req.connection = req.socket = { remoteAddress: o.from || '127.0.0.1' };
  req.destroy = req.resume = req.setEncoding = function () {};
  res.setHeader = function () {};
  res.writeHead = function (code) { res.statusCode = code; };
  res.write = function (d) { text += d; };
  res.end = function (d) { if (d) text += d; cb(res.statusCode, text); };
  routes.handleRequest(req, res);
  if (method === 'POST') { req.emit('data', JSON.stringify(o.body || {})); req.emit('end'); }
}

// 1. The TV is given the token for its QR codes, so any app there can have it
init({ token: TOKEN });
ask('GET', '/api/caps', {}, function (code, text) { assert.strictEqual(JSON.parse(text).key, TOKEN); });
var KEY = { action: 'add', key: 'ssh-ed25519 AAAA x' }, PACKAGE = { url: 'https://example.com/x.ipk' };
ask('POST', '/api/ssh?k=' + TOKEN, { origin: 'file://com.example.addon', body: KEY }, function (code) { assert.strictEqual(code, 403); });
ask('POST', '/api/apps/install/url?k=' + TOKEN, { origin: 'file://com.example.addon', body: PACKAGE }, function (code) { assert.strictEqual(code, 403); });
ask('GET', '/api/ssh?k=' + TOKEN, {}, function (code, text) {
  var r = JSON.parse(text);
  assert.strictEqual(r.writable, false);
  assert.strictEqual(r.keys[0].comment, undefined);
});
assert.deepEqual(did, []);
ask('POST', '/api/ssh?k=' + TOKEN, { from: LAN, body: KEY }, function (code) { assert.strictEqual(code, 200); });
ask('POST', '/api/apps/install/url?k=' + TOKEN, { from: LAN, body: PACKAGE }, function (code) { assert.strictEqual(code, 200); });
assert.deepEqual(did, ['key', 'install'], 'its holder can, from elsewhere');
console.log('  ✓ an app on the TV cannot use the token for SSH keys or packages from anywhere');

// 2. A website: every POST is refused it, one that reads no body included
init({ token: '' });
[LAN, undefined].forEach(function (from) {
  ask('POST', '/api/ha/bar/open', { from: from, origin: 'http://any.example', type: 'text/plain' }, function (code) { assert.strictEqual(code, 403); });
  ask('POST', '/api/control', { from: from, origin: 'http://any.example', body: { action: 'mute' } }, function (code) { assert.strictEqual(code, 403); });
});
ask('POST', '/api/control', { from: LAN, origin: 'null', body: { action: 'mute' } }, function (code) { assert.strictEqual(code, 403); });
// Chromium 53 (webOS 4) sends a sandboxed frame's beacon as JSON without asking first.
ask('POST', '/api/control', { origin: 'null', agent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/53.0.2785.34 Safari/537.36', body: { action: 'mute' } },
  function (code) { assert.strictEqual(code, 403); });
assert.deepEqual(did, []);
// The TV's own pages, whichever way they say it.
[undefined, 'file://com.tvweb.homebar', 'http://localhost:8080'].forEach(function (origin) {
  ask('POST', '/api/ha/bar/open', { origin: origin, agent: 'Chrome/53.0.2785.34' }, function (code) { assert.strictEqual(code, 200, String(origin)); });
});
ask('POST', '/api/ha/bar/open', { origin: 'null', agent: 'Chrome/108.0.5359.211' }, function (code) { assert.strictEqual(code, 200); });
ask('POST', '/api/ha/bar/open', { origin: 'null', agent: 'Chrome/38.0.2125.122' }, function (code) { assert.strictEqual(code, 200, 'no beacons there'); });
ask('POST', '/api/ha/bar/open', { from: LAN, origin: 'http://192.168.1.131:8080' }, function (code) { assert.strictEqual(code, 200); });
assert.strictEqual(did.length, 6);
console.log('  ✓ no POST is taken from another website, and the TV\'s own pages still work');

// 3. Home Assistant's bar, from the TV; pictures of apps and add-ons' scopes, from the network
init({ token: '' });
ask('POST', '/api/ha/bar', { body: { entities: [{ id: 'lock.front_door' }] } }, function (code) { assert.strictEqual(code, 403); });
ask('GET', '/api/home/recents', { from: LAN }, function (code) { assert.strictEqual(code, 403); });
ask('GET', '/api/home/recents/image?id=x', { from: LAN }, function (code) { assert.strictEqual(code, 403); });
ask('GET', '/api/addons/scopes?addon=x', { from: LAN }, function (code) { assert.strictEqual(code, 403); });
assert.deepEqual(did, []);
ask('POST', '/api/ha/bar', { from: LAN, body: { entities: [] } }, function () {});
ask('GET', '/api/home/recents', {}, function (code) { assert.strictEqual(code, 200); });
ask('GET', '/api/addons/scopes?addon=x', {}, function () {});
assert.deepEqual(did, ['bar', 'recents', 'scope']);
console.log('  ✓ the bar\'s entities are chosen off the TV, and what is on screen is not given to the network');

// 4. Controls off
init({ token: '', allowControl: false });
ask('POST', '/api/services/toggle', { from: LAN, body: { id: 'voice', disabled: false } }, function (code) { assert.strictEqual(code, 403); });
assert.deepEqual(did, []);
console.log('  ✓ LG\'s services stay as they are with controls off');

// 5. Home Assistant's token goes to Home Assistant only
function listen(cb) {
  var s = http.createServer(function (req, res) { s.auth = req.headers.authorization; res.end('sound'); });
  s.listen(0, '127.0.0.1', function () { cb(s, 'http://127.0.0.1:' + s.address().port); });
}
listen(function (own, ownUrl) {
  listen(function (other, otherUrl) {
    var cfg = { enabled: true, url: ownUrl, token: 'ha-token' };
    haEntity.init({ config: cfg, homeAssistant: cfg });
    if (!haEntity.configured()) haEntity.update(cfg);
    haEntity.ttsAudio('/api/tts_proxy/a.mp3', function (r) {
      assert.ok(r.ok);
      assert.strictEqual(own.auth, 'Bearer ha-token');
      own.auth = '';
      haEntity.ttsAudio(ownUrl + '/api/tts_proxy/a.mp3', function () {
        assert.strictEqual(own.auth, 'Bearer ha-token', 'the same address in full');
        haEntity.ttsAudio(otherUrl + '/a.mp3', function (r2) {
          assert.ok(r2.ok, 'a reply elsewhere is still fetched');
          assert.strictEqual(other.auth, undefined, 'without the token');
          console.log('  ✓ a spoken reply from another address is fetched without Home Assistant\'s token');
          done = true;
          own.close();
          other.close();
          process.exit(0);
        });
      });
    });
  });
});
process.on('exit', function () {
  assert.ok(done, 'every step ran');
  console.log('ALL test-tv-apps.js assertions passed!');
});
