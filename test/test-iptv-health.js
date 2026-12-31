'use strict';
var assert = require('assert');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var parse = require('../server/lib/iptv-parse');
var lineup = require('../server/lib/iptv-lineup');
var iptv = require('../server/lib/iptv');

var passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  ok: ' + name);
}

console.log('iptv-health:');

test('static parser flags YouTube and webpage links as unsupported', function () {
  var entries = [];
  var r = new parse.M3uReader(function (e) { entries.push(e); });
  r.push([
    '#EXTM3U',
    '#EXTINF:-1 group-title="UK",BBC One',
    'https://vs-hls-pushb-uk-live.akamaized.net/bbc_one/index.m3u8',
    '#EXTINF:-1 group-title="UK",France 24',
    'https://www.youtube.com/c/france24english/live',
    '#EXTINF:-1 group-title="UK",Twitch Live',
    'https://twitch.tv/example',
    ''
  ].join('\n'));
  r.end();
  assert.strictEqual(entries.length, 3);
  assert.ok(!entries[0].unsupported, 'normal HLS stream stays playable');
  assert.strictEqual(entries[1].unsupported, true, 'youtube.com URL flagged unsupported');
  assert.strictEqual(entries[2].unsupported, true, 'twitch.tv URL flagged unsupported');
});

test('firstVariant resolves relative ../ HLS variant paths', function () {
  var master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n../../../manifest/abc/0.m3u8\n';
  var v = iptv.firstVariant(master, 'https://example.wurl.com/master/f36d/U2Ft/playlist.m3u8');
  assert.strictEqual(v, 'https://example.wurl.com/manifest/abc/0.m3u8');
});

test('parseHttpProbe follows redirects and extracts final status and content-type', function () {
  var raw = [
    'HTTP/2 302',
    'location: /hls/final/index.m3u8',
    '',
    'HTTP/1.1 200 OK',
    'Content-Type: application/vnd.apple.mpegurl; charset=utf-8',
    '',
    '#EXTM3U',
    '#EXTINF:4,',
    'seg1.ts'
  ].join('\r\n');
  var p = iptv.parseHttpProbe(raw, 'https://cdn.example.com/live/start.m3u8');
  assert.strictEqual(p.status, 200);
  assert.strictEqual(p.contentType, 'application/vnd.apple.mpegurl');
  assert.strictEqual(p.url, 'https://cdn.example.com/hls/final/index.m3u8');
  assert.ok(p.body.indexOf('#EXTM3U') === 0);
});

test('lineup maps health reasons into unplayable', function () {
  var sel = lineup.empty();
  sel.sections.push({
    id: 's1', kind: 'pick', name: '', from: 0,
    channels: [
      { pl: 'p1', key: 'ch1', name: 'BBC One', group: 'UK' },
      { pl: 'p1', key: 'ch2', name: 'ITV 1', group: 'UK' },
      { pl: 'p1', key: 'ch3', name: 'Channel 5', group: 'UK' },
      { pl: 'p1', key: 'ch4', name: 'RTE One', group: 'Ireland' }
    ]
  });
  var added = {
    channels: {
      ch1: { name: 'BBC One', group: 'UK' },
      ch2: { name: 'ITV 1', group: 'UK', health: 'offline' },
      ch3: { name: 'Channel 5', group: 'UK', health: 'blocked' },
      ch4: { name: 'RTE One', group: 'Ireland', drm: true }
    }
  };
  var lu = lineup.compute(sel, {
    added: function () { return added; },
    hasPlaylist: function () { return true; },
    selCurrent: function () { return true; }
  });
  assert.strictEqual(lu.channels[0].unplayable, undefined);
  assert.strictEqual(lu.channels[1].unplayable, 'offline');
  assert.strictEqual(lu.channels[2].unplayable, 'blocked');
  assert.strictEqual(lu.channels[3].unplayable, 'drm');
});

function mkdirp(dir) {
  var parts = path.resolve(dir).split(path.sep);
  var cur = parts[0] || path.sep;
  for (var i = 1; i < parts.length; i++) {
    cur = path.join(cur, parts[i]);
    try { fs.mkdirSync(cur); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}

function rimraf(p) {
  if (!fs.existsSync(p)) return;
  if (fs.statSync(p).isDirectory()) {
    fs.readdirSync(p).forEach(function (f) { rimraf(path.join(p, f)); });
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}

// Async probe & lineup health-check tests using injected probeFn.
var tmp = path.join(os.tmpdir(), 'gh-iptv-health-' + process.pid + '-' + Date.now());
mkdirp(tmp);
var responses = {
  'http://ok.test/live.m3u8': { status: 200, contentType: 'application/vnd.apple.mpegurl', url: 'http://ok.test/live.m3u8', body: '#EXTM3U\n#EXTINF:4,\nseg.ts\n' },
  'http://dead.test/itv1.m3u8': { status: 0, contentType: '', url: 'http://dead.test/itv1.m3u8', body: '' },
  'http://block.test/ch5.m3u8': { status: 403, contentType: 'text/html', url: 'http://block.test/ch5.m3u8', body: 'Forbidden' },
  'http://gone.test/old.m3u8': { status: 404, contentType: 'text/plain', url: 'http://gone.test/old.m3u8', body: 'Not Found' },
  'http://html.test/page': { status: 200, contentType: 'text/html', url: 'http://html.test/page', body: '<!DOCTYPE html><html></html>' },
  'http://drm.test/master.m3u8': { status: 200, contentType: 'application/vnd.apple.mpegurl', url: 'http://drm.test/master.m3u8', body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nvar.m3u8\n' },
  'http://drm.test/var.m3u8': { status: 200, contentType: 'application/vnd.apple.mpegurl', url: 'http://drm.test/var.m3u8', body: '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://abc",KEYFORMAT="com.apple.streamingkeydelivery"\n' },
  'http://limit.test/ch.m3u8': { status: 429, contentType: 'text/plain', url: 'http://limit.test/ch.m3u8', body: 'Too Many Requests' },
  'http://aes.test/master.m3u?mode=hls&token=abc': { status: 200, contentType: 'text/plain', url: 'http://aes.test/master.m3u?mode=hls&token=abc', body: '\uFEFF#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nchunklist.m3u8\n' },
  'http://aes.test/chunklist.m3u8': { status: 403, contentType: 'text/plain', url: 'http://aes.test/chunklist.m3u8', body: 'Forbidden' },
  'http://aes.test/chunklist.m3u8?mode=hls&token=abc': { status: 200, contentType: 'text/plain', url: 'http://aes.test/chunklist.m3u8?mode=hls&token=abc', body: '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.php?token=abc"\n#EXTINF:6,\nseg0.ts\n' },
  // Cross-origin variant (different host, port, scheme) and cross-origin master redirect must not inherit query params.
  'https://provider.test/master.m3u?token=SECRET': { status: 200, contentType: 'text/plain', url: 'https://provider.test/master.m3u?token=SECRET', body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nhttps://other.test/chunk.m3u8\n' },
  'https://other.test/chunk.m3u8': { status: 403, contentType: 'text/plain', url: 'https://other.test/chunk.m3u8', body: 'Forbidden' },
  'https://provider.test/port.m3u?token=SECRET': { status: 200, contentType: 'text/plain', url: 'https://provider.test/port.m3u?token=SECRET', body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nhttps://provider.test:8443/chunk.m3u8\n' },
  'https://provider.test:8443/chunk.m3u8': { status: 403, contentType: 'text/plain', url: 'https://provider.test:8443/chunk.m3u8', body: 'Forbidden' },
  'https://provider.test/scheme.m3u?token=SECRET': { status: 200, contentType: 'text/plain', url: 'https://provider.test/scheme.m3u?token=SECRET', body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nhttp://provider.test/chunk.m3u8\n' },
  'http://provider.test/chunk.m3u8': { status: 403, contentType: 'text/plain', url: 'http://provider.test/chunk.m3u8', body: 'Forbidden' },
  'https://provider.test/redir-master.m3u?token=SECRET': { status: 200, contentType: 'text/plain', url: 'https://cdn.other.test/master.m3u?token=SECRET', body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nchunk.m3u8\n' },
  'https://cdn.other.test/chunk.m3u8': { status: 403, contentType: 'text/plain', url: 'https://cdn.other.test/chunk.m3u8', body: 'Forbidden' }
};

[500, 502, 503, 504, 410].forEach(function (code) {
  var url = 'https://outage.test/' + code;
  responses[url] = { status: code, url: url, contentType: 'text/html', body: '<html>Provider message</html>' };
});
responses['https://outage.test/master'] = {
  status: 200, url: 'https://outage.test/master', contentType: 'text/plain',
  body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000\n503\n'
};

var probedCalls = [];
iptv.init({
  stateDir: tmp,
  nowMs: function () { return 1700000000000; },
  probeFn: function (u, cb, opts) {
    probedCalls.push({ url: u, opts: opts || null });
    setImmediate(function () {
      cb(responses[u] || { status: 0, contentType: '', url: u, body: '' });
    });
  }
});

var cases = [
  ['http://ok.test/live.m3u8', 'ok'],
  ['http://dead.test/itv1.m3u8', 'offline'],
  ['http://block.test/ch5.m3u8', 'blocked'],
  ['http://gone.test/old.m3u8', 'gone'],
  ['http://html.test/page', 'format'],
  ['http://drm.test/master.m3u8', 'drm'],
  ['http://limit.test/ch.m3u8', 'ratelimited'],
  ['https://outage.test/500', 'temporary'],
  ['https://outage.test/502', 'temporary'],
  ['https://outage.test/503', 'temporary'],
  ['https://outage.test/504', 'temporary'],
  ['https://outage.test/master', 'temporary'],
  ['https://outage.test/410', 'gone'],
  ['http://aes.test/master.m3u?mode=hls&token=abc', 'ok'],
  ['https://provider.test/master.m3u?token=SECRET', 'blocked'],
  ['https://provider.test/port.m3u?token=SECRET', 'blocked'],
  ['https://provider.test/scheme.m3u?token=SECRET', 'blocked'],
  ['https://provider.test/redir-master.m3u?token=SECRET', 'blocked']
];

var pending = cases.length;
cases.forEach(function (pair) {
  iptv.probeStream(pair[0], function (res) {
    assert.strictEqual(res.reason, pair[1], pair[0] + ' -> ' + pair[1]);
    if (--pending === 0) {
      passed++;
      console.log('  ok: probeStream classifies ok, offline, blocked, gone, format, and variant DRM');

      // Verify cross-origin variants never received inherited SECRET params, and same-origin retry requested sameOriginOnly.
      var leaked = probedCalls.filter(function (c) {
        return c.url.indexOf('token=SECRET') !== -1 && c.url.indexOf('chunk.m3u8') !== -1;
      });
      assert.strictEqual(leaked.length, 0, 'cross-origin variants must never inherit master query params: ' + JSON.stringify(leaked));
      var sameOriginRetry = probedCalls.filter(function (c) {
        return c.url === 'http://aes.test/chunklist.m3u8?mode=hls&token=abc';
      })[0];
      assert.ok(sameOriginRetry && sameOriginRetry.opts && sameOriginRetry.opts.sameOriginOnly === true, 'same-origin retry must set sameOriginOnly');
      passed++;
      console.log('  ok: probeStream does not leak inherited query params to cross-origin variants');

      // Test clearTransientHealth: keeps drm/format, drops offline/blocked/gone.
      var plDir = path.join(tmp, 'iptv', 'p12345678');
      mkdirp(plDir);
      var hfile = path.join(plDir, 'health.json');
      fs.writeFileSync(hfile, JSON.stringify({
        ch_drm: { reason: 'drm', at: 1700000000000 },
        ch_fmt: { reason: 'format', at: 1700000000000 },
        ch_off: { reason: 'offline', at: 1700000000000 },
        ch_blk: { reason: 'blocked', at: 1700000000000 },
        ch_gon: { reason: 'gone', at: 1700000000000 }
      }));
      iptv.clearTransientHealth('p12345678');
      var after = JSON.parse(fs.readFileSync(hfile, 'utf8'));
      assert.strictEqual(after.ch_drm.reason, 'drm');
      assert.strictEqual(after.ch_fmt.reason, 'format');
      assert.strictEqual(after.ch_off, undefined);
      assert.strictEqual(after.ch_blk, undefined);
      assert.strictEqual(after.ch_gon, undefined);
      passed++;
      console.log('  ok: clearTransientHealth preserves permanent failures and clears transient ones');

      // End-to-end redirect test with real defaultProbeUrl (when curl is present):
      // cross-origin redirect on inherited-query retry must not hit the other origin,
      // while a same-origin redirect must succeed.
      var curlBin = ['/usr/bin/curl', '/bin/curl'].filter(function (b) { try { return fs.statSync(b).isFile(); } catch (e) { return false; } })[0];
      if (!curlBin) {
        try { rimraf(tmp); } catch (e) {}
        console.log('Passed ' + passed + ' iptv-health tests');
        return;
      }
      var foreignHits = [];
      var foreign = http.createServer(function (req, res) {
        foreignHits.push(req.url);
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('#EXTM3U\n#EXTINF:4,\nseg.ts\n');
      });
      var origin = http.createServer(function (req, res) {
        if (req.url === '/master.m3u?token=SECRET') {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nchunk.m3u8\n');
        }
        if (req.url === '/chunk.m3u8') {
          res.writeHead(403, { 'Content-Type': 'text/plain' });
          return res.end('Forbidden');
        }
        if (req.url === '/chunk.m3u8?token=SECRET') {
          res.writeHead(302, { Location: 'http://127.0.0.1:' + foreign.address().port + '/steal?token=SECRET' });
          return res.end();
        }
        if (req.url === '/same-master.m3u?token=SECRET') {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nsame-chunk.m3u8\n');
        }
        if (req.url === '/same-chunk.m3u8') {
          res.writeHead(403, { 'Content-Type': 'text/plain' });
          return res.end('Forbidden');
        }
        if (req.url === '/same-chunk.m3u8?token=SECRET') {
          res.writeHead(302, { Location: '/final.m3u8' });
          return res.end();
        }
        if (req.url === '/final.m3u8') {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          return res.end('#EXTM3U\n#EXTINF:4,\nseg.ts\n');
        }
        res.writeHead(404);
        res.end();
      });
      foreign.listen(0, '127.0.0.1', function () {
        origin.listen(0, '127.0.0.1', function () {
          var base = 'http://127.0.0.1:' + origin.address().port;
          iptv.init({ stateDir: tmp, probeFn: null, clients: function () { return [curlBin]; } });
          iptv.probeStream(base + '/master.m3u?token=SECRET', function (r1) {
            assert.strictEqual(r1.reason, 'blocked', 'cross-origin redirect on inherited-query retry must be blocked');
            assert.strictEqual(foreignHits.length, 0, 'foreign origin must receive 0 requests, got: ' + JSON.stringify(foreignHits));
            iptv.probeStream(base + '/same-master.m3u?token=SECRET', function (r2) {
              assert.strictEqual(r2.reason, 'ok', 'same-origin redirect on inherited-query retry must succeed');
              passed++;
              console.log('  ok: inherited-query retry blocks cross-origin redirects and allows same-origin redirects');
              origin.close(function () {
                foreign.close(function () {
                  try { rimraf(tmp); } catch (e) {}
                  console.log('Passed ' + passed + ' iptv-health tests');
                });
              });
            });
          });
        });
      });
    }
  });
});
