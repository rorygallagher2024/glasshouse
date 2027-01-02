/**
 * test/test-iptv-icy.js - ICY Now Playing metadata extractor (lib/iptv-icy.js)
 *
 * Strict ES5: runs on node 0.10 / 0.12.
 */
var assert = require('assert');
var http = require('http');
var util = require('../server/lib/util');
var icy = require('../server/lib/iptv-icy');

console.log('Running test-iptv-icy.js ...');

// 1. parseIcyMeta parses Artist - Title, single title, apostrophes, entities, and blanks.
var p1 = icy.parseIcyMeta(util.toBuffer("StreamTitle='Boards of Canada - Roygbiv';StreamUrl='';\0\0", 'utf8'));
assert.deepEqual(p1, { raw: 'Boards of Canada - Roygbiv', artist: 'Boards of Canada', title: 'Roygbiv' });

var p2 = icy.parseIcyMeta(util.toBuffer("StreamTitle='Queen - Don't Stop Me Now &amp; Friends';", 'utf8'));
assert.deepEqual(p2, { raw: "Queen - Don't Stop Me Now & Friends", artist: 'Queen', title: "Don't Stop Me Now & Friends" });

var p3 = icy.parseIcyMeta(util.toBuffer("StreamTitle='BBC Radio 6 Music';", 'utf8'));
assert.deepEqual(p3, { raw: 'BBC Radio 6 Music', artist: '', title: 'BBC Radio 6 Music' });

var p4 = icy.parseIcyMeta(util.toBuffer("StreamTitle=' - ';", 'utf8'));
assert.deepEqual(p4, { raw: '', artist: '', title: '' });

var p6 = icy.parseIcyMeta(util.toBuffer("StreamTitle='DCR621 &#8211; Drumcode Radio Live &#x2013; DJ Rush';", 'utf8'));
assert.strictEqual(p6.title, 'DCR621 \u2013 Drumcode Radio Live \u2013 DJ Rush');
var p7 = icy.parseIcyMeta(util.toBuffer("StreamTitle='Guns N&#039; Roses - Don&amp;#8217;t &#0;Cry';", 'utf8'));
assert.deepEqual(p7, { raw: "Guns N' Roses - Don\u2019t Cry", artist: "Guns N' Roses", title: 'Don\u2019t Cry' });

var p5 = icy.parseIcyMeta(util.toBuffer('', 'utf8'));
assert.deepEqual(p5, { raw: '', artist: '', title: '' });
console.log('  ✓ parseIcyMeta handles Artist - Track, apostrophes, entities, and blanks');

// A station says nothing of its encoding: UTF-8, or Windows-1252 where the bytes are not that.
function bytes(list) { return util.toBuffer(list, 'binary'); }
assert.strictEqual(icy.parseIcyMeta(util.toBuffer("StreamTitle='Bj\u00f6rk - J\u00f3ga';", 'utf8')).raw, 'Bj\u00f6rk - J\u00f3ga');
assert.deepEqual(icy.parseIcyMeta(bytes("StreamTitle='One Hour with Chris Gek\xe4 234 - DJ Jordan';\0\0")),
  { raw: 'One Hour with Chris Gek\u00e4 234 - DJ Jordan', artist: 'One Hour with Chris Gek\u00e4 234', title: 'DJ Jordan' });
assert.strictEqual(icy.parseIcyMeta(bytes("StreamTitle='Don\x92t Stop \x96 Live';")).title, 'Don\u2019t Stop \u2013 Live');
assert.strictEqual(icy.parseIcyMeta(bytes("StreamTitle='Bj\xc3\xb6rk - J\xc3';")).raw, 'Bj\u00f6rk - J', 'UTF-8 cut short stays UTF-8');
console.log('  ✓ parseIcyMeta reads UTF-8 and Windows-1252 titles');

// 2. Live HTTP probe with icy-metaint, redirect, unsupported station caching, and HLS skip.
var hits = { radio: 0, plain: 0 };
var server = http.createServer(function (req, res) {
  if (req.url === '/redirect') {
    res.writeHead(302, { Location: '/radio' });
    return res.end();
  }
  if (req.url === '/radio') {
    hits.radio++;
    assert.strictEqual(req.headers['icy-metadata'], '1', 'sends Icy-MetaData: 1');
    var metaint = 128;
    res.writeHead(200, {
      'Content-Type': 'audio/mpeg',
      'icy-metaint': String(metaint),
      'icy-br': '128'
    });
    var audio = util.allocBuffer(metaint);
    audio.fill(0x55);
    var metaStr = "StreamTitle='Daft Punk - Digital Love';";
    var blocks = Math.ceil(Buffer.byteLength(metaStr, 'utf8') / 16);
    var metaBuf = util.allocBuffer(1 + blocks * 16);
    metaBuf[0] = blocks;
    metaBuf.write(metaStr, 1, 'utf8');
    res.write(Buffer.concat([audio, metaBuf]));
    return;
  }
  if (req.url === '/plain') {
    hits.plain++;
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'icy-br': '192' });
    res.write(util.allocBuffer(64));
    return;
  }
  res.writeHead(404);
  res.end();
});

var clock = 10000;
icy.init({ now: function () { return clock; }, timeoutMs: 1500 });
icy.clearCache();

server.listen(0, '127.0.0.1', function () {
  var port = server.address().port;
  var base = 'http://127.0.0.1:' + port;

  // HLS URLs are skipped immediately without hitting the network.
  icy.probe(base + '/live.m3u8', function (r0) {
    assert.strictEqual(r0.supported, false);

    // Redirect -> ICY stream extracts artist, title, bitrate and caches for 12 s.
    icy.probe(base + '/redirect', function (r1) {
      assert.strictEqual(r1.ok, true);
      assert.strictEqual(r1.supported, true);
      assert.strictEqual(r1.artist, 'Daft Punk');
      assert.strictEqual(r1.title, 'Digital Love');
      assert.strictEqual(r1.bitrate, 128);
      assert.strictEqual(hits.radio, 1);

      // Cached hit within 12 s does not re-probe upstream.
      clock += 5000;
      icy.probe(base + '/redirect', function (r2) {
        assert.strictEqual(r2.title, 'Digital Love');
        assert.strictEqual(hits.radio, 1, 'served from cache');

        // Unsupported station (no icy-metaint) is cached for 10 min.
        icy.probe(base + '/plain', function (r3) {
          assert.strictEqual(r3.supported, false);
          assert.strictEqual(r3.bitrate, 192);
          assert.strictEqual(hits.plain, 1);

          clock += 60000;
          icy.probe(base + '/plain', function (r4) {
            assert.strictEqual(r4.supported, false);
            assert.strictEqual(hits.plain, 1, 'unsupported station stays cached');
            console.log('  ✓ probe extracts ICY StreamTitle, follows redirects, and caches results');
            server.close(function () { certificates(); });
          });
        });
      });
    });
  });
});

// 3. The address can hold a login, so a certificate that does not check out is
// tried once more with Glasshouse's roots, and then not asked at all.
function certificates() {
  var https = require('https');
  var EventEmitter = require('events').EventEmitter;
  var real = https.request, asked = [];
  https.request = function (o) {
    asked.push(o);
    var req = new EventEmitter();
    req.abort = function () {};
    req.end = function () {
      setTimeout(function () { var e = new Error('self signed certificate'); e.code = 'DEPTH_ZERO_SELF_SIGNED_CERT'; req.emit('error', e); }, 0);
    };
    return req;
  };
  icy.probe('https://radio.example/live/user/pass/1', function (r) {
    assert.strictEqual(r.supported, false);
    assert.strictEqual(asked.length, 2);
    assert.strictEqual(asked[0].ca, undefined);
    assert.ok(/BEGIN CERTIFICATE/.test(asked[1].ca), 'the second try brings Glasshouse\'s roots');
    assert.ok(asked.every(function (o) { return o.rejectUnauthorized !== false; }), 'never unchecked');
    console.log('  \u2713 a login in the address goes only to a server whose certificate checks out');
    // The old Node of webOS 2 to 5 knows few of today's roots: a public station keeps its song titles there.
    var old = Object.create(process.versions, { node: { value: '0.12.2' } });
    var versions = Object.getOwnPropertyDescriptor(process, 'versions');
    Object.defineProperty(process, 'versions', { value: old, configurable: true, enumerable: true, writable: false });
    asked = [];
    icy.probe('https://radio.example/stream/mp3', function () {
      assert.strictEqual(asked[0].rejectUnauthorized, false);
      asked = [];
      icy.probe('https://radio.example/a/b/c?x=1', function () {
        assert.strictEqual(asked[0].rejectUnauthorized, false, 'nor does one from the public directory');
        asked = [];
        icy.probe('https://radio.example/a?token=1', function () {
          Object.defineProperty(process, 'versions', versions);
          https.request = real;
          assert.ok(asked.length === 2 && asked.every(function (o) { return o.rejectUnauthorized !== false; }));
          console.log('  \u2713 a public station is asked there as before, a login still only checked');
          console.log('test-iptv-icy.js: all passed');
        });
      }, true);
    });
  });
}
