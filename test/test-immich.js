/*
 * test/test-immich.js - Immich albums in the picture frame, against a small
 * server of its own; most of it is about where the API key may go
 */
'use strict';
var assert = require('assert');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var art = require('../server/lib/art');
var immich = require('../server/lib/immich');
var logs = require('../server/lib/logs');
var util = require('../server/lib/util');

console.log('Running test-immich.js ...');

var KEY = 'Abc123def456Ghi789jkl012Mno345pqr678Stu901';
var OTHER_KEY = 'Zzz999yyy888Xxx777www666Vvv555uuu444Ttt333';
var A1 = '11111111-1111-4111-a111-111111111111', A2 = '22222222-2222-4222-a222-222222222222';
var dir = path.join(os.tmpdir(), 'immich-' + process.pid);
fs.mkdirSync(dir);
var file = path.join(dir, 'art-immich.json');

// A small JPEG, valid as the server checks it (test-art.js's).
var JPEG = util.toBuffer('/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAACKADAAQAAAABAAAABAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgABAAIAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A+O6KKK/Ez+jD/9k=', 'base64');
var WEBP = util.toBuffer('RIFF0000WEBPVP8 0000');
var JXL = util.toBuffer('0000000c4a584c200d0a870a', 'hex');
// An HDR preview as Immich 4 makes it: the picture, then its gain map, a JPEG too.
var HDR = Buffer.concat([JPEG, JPEG]);

var tv, seen, stray, printed = [];
function fresh() { tv = { key: KEY, albumStatus: 200, search: 'normal', picture: JPEG, refuse: 0, permissions: ['album.read', 'asset.read', 'asset.view'], redirect: null }; seen = []; }
fresh();

function asset(album, n) {
  return { id: album.slice(0, 24) + ('000000000000' + n).slice(-12), type: 'IMAGE', localDateTime: '2023-05-0' + (n % 9 + 1) + 'T10:00:00.000Z', originalFileName: 'IMG_' + n + '.HEIC' };
}
var server = http.createServer(function (req, res) {
  var body = '';
  req.on('data', function (d) { body += d; });
  req.on('end', function () {
    seen.push({ method: req.method, url: req.url, key: req.headers['x-api-key'], host: req.headers.host, body: body });
    function send(code, v) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); }
    if (tv.redirect) { res.writeHead(302, { Location: tv.redirect + req.url }); return res.end(); }
    if (req.headers['x-api-key'] !== tv.key) return send(401, { message: 'Invalid API key ' + req.headers['x-api-key'] });
    if (req.url === '/api/albums') {
      return send(tv.albumStatus, [{ id: A2, albumName: 'Walks', assetCount: 2 }, { id: A1, albumName: 'Family', assetCount: 3 }, { id: '../x', albumName: 'bad', assetCount: 9 }]);
    }
    if (req.url === '/api/api-keys/me') return tv.permissions ? send(200, { permissions: tv.permissions }) : send(404, {});
    if (req.url === '/api/search/random') {
      if (tv.search === 'old') return send(400, { message: ['property albumIds should not exist'] });
      var ids = JSON.parse(body).albumIds;
      assert.strictEqual(ids.length, 1, 'one album at a time');
      if (tv.search === 'library') return send(200, [asset(A1, 7)]);
      if (ids[0] !== A1 && ids[0] !== A2) return send(200, []);
      return send(200, [asset(ids[0], 1), asset(ids[0], 2), { id: asset(ids[0], 3).id, type: 'VIDEO' }]);
    }
    var m = /^\/api\/assets\/([0-9a-f-]{36})\/thumbnail\?size=preview$/.exec(req.url);
    if (m) { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(tv.refuse-- > 0 ? WEBP : tv.picture); }
    send(404, {});
  });
});
var elsewhere = http.createServer(function (req, res) { stray.push(req.headers); res.end('[]'); });

['log', 'error', 'warn'].forEach(function (k) {
  var real = console[k];
  console[k] = function () { printed.push(Array.prototype.join.call(arguments, ' ')); real.apply(console, arguments); };
});

function begin(opts) {
  opts = opts || {};
  art.init({ stateDir: dir, free: function (d, cb) { cb(500 * 1024 * 1024); }, immichRequest: opts.request, immichLookup: opts.lookup });
}
function post(body, cb) {
  art.setImmich(body, function (r) {
    assert(JSON.stringify(r).indexOf(KEY) === -1 && JSON.stringify(r).indexOf(OTHER_KEY) === -1, 'an answer holds the key');
    cb(r);
  });
}
function soon(fn) { setTimeout(fn, 150); }
// Once ok() holds and nothing is being fetched, however long a busy computer takes; the assertions after it say what is missing.
function until(ok, fn) {
  var stop = Date.now() + 15000;
  (function look() { return (ok() && !art.status().fetching) || Date.now() > stop ? fn() : setTimeout(look, 20); })();
}
function photos(n) { return function () { return cached().length === n; }; }
function cached() { try { return fs.readdirSync(path.join(dir, 'art-cache')).filter(function (n) { return /\.jpg$/.test(n); }); } catch (e) { return []; } }

var base, other;
var steps = [
  function badAddresses(next) {
    begin();
    assert.strictEqual(art.status().immich, null);
    var bad = ['', 'ftp://nas', 'nas:2283', 'http://me:secret@nas:2283', 'http://nas/?key=1', 'http://nas#x', 'javascript:1'];
    bad.forEach(function (u) { assert.strictEqual(immich.serverUrl(u), null, u); });
    assert.strictEqual(immich.serverUrl(' http://192.168.1.10:2283/api/ '), 'http://192.168.1.10:2283');
    assert.strictEqual(immich.serverUrl('https://photos.example.com/immich/'), 'https://photos.example.com/immich');
    post({ connect: { url: base, key: 'x\r\nHost: evil' } }, function (r) {
      assert(!r.ok);
      assert.strictEqual(seen.length, 0, 'a key that is not one is never sent');
      next();
    });
  },
  function notOverTheInternetInTheClear(next) {
    ['10.0.0.4', '192.168.1.9', '172.20.1.1', '100.100.3.4', '127.0.0.1', '169.254.1.1', '::1', 'fd12::1', 'fe80::1', '::ffff:192.168.1.9'].forEach(function (ip) { assert(immich.isLocal(ip), ip); });
    ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1', '2001:db8::1', '::ffff:8.8.8.8', '11.0.0.1'].forEach(function (ip) { assert(!immich.isLocal(ip), ip); });
    var asked = [];
    begin({ request: function (o, cb) { asked.push(o); cb({ kind: 'network' }); }, lookup: function (host, cb) { cb(null, host === 'nas.lan' ? '192.168.1.9' : '203.0.113.7'); } });
    post({ connect: { url: 'http://photos.example.com', key: KEY } }, function (r) {
      assert(!r.ok && /https/.test(r.error), r.error);
      post({ connect: { url: 'http://203.0.113.7:2283', key: KEY } }, function (r2) {
        assert(!r2.ok);
        assert.strictEqual(asked.length, 0, 'the key did not leave');
        post({ connect: { url: 'http://nas.lan:2283', key: KEY } }, function () {
          assert.strictEqual(asked.length, 1);
          assert.strictEqual(asked[0].address, '192.168.1.9', 'the address looked up is the one connected to');
          post({ connect: { url: 'https://photos.example.com', key: KEY } }, function () {
            assert.strictEqual(asked.length, 2, 'https is for anywhere');
            assert(asked.every(function (o) { return o.url.indexOf(KEY) === -1; }), 'never in an address');
            begin();
            next();
          });
        });
      });
    });
  },
  function redirectNotFollowed(next) {
    fresh();
    stray = [];
    tv.redirect = other;
    post({ connect: { url: base, key: KEY } }, function (r) {
      assert(!r.ok && r.error);
      soon(function () {
        assert.strictEqual(stray.length, 0, 'the key does not follow a redirect');
        assert(!fs.existsSync(file));
        fresh();
        next();
      });
    });
  },
  function wrongKey(next) {
    post({ connect: { url: base, key: OTHER_KEY } }, function (r) {
      assert(!r.ok && /key/.test(r.error), r.error);
      assert(!fs.existsSync(file), 'not kept');
      next();
    });
  },
  function wholeLibrary(next) {
    fresh();
    tv.search = 'library';
    post({ connect: { url: base, key: KEY } }, function (r) {
      assert(!r.ok && /1\.135/.test(r.error), 'a server that ignores the album is refused');
      tv.search = 'old';
      post({ connect: { url: base, key: KEY } }, function (r2) {
        assert(!r2.ok && /1\.135/.test(r2.error), r2.error);
        assert(!fs.existsSync(file));
        next();
      });
    });
  },
  function webp(next) {
    fresh();
    tv.picture = WEBP;
    post({ connect: { url: base, key: KEY } }, function (r) {
      assert(!r.ok && /WebP/.test(r.error), r.error);
      tv.picture = JXL;
      post({ connect: { url: base, key: KEY } }, function (r2) {
        assert(!r2.ok && /JPEG XL/.test(r2.error), r2.error);
        next();
      });
    });
  },
  function connected(next) {
    fresh();
    post({ connect: { url: base + '/', key: ' ' + KEY + '\n' } }, function (r) {
      assert(r.ok, r.error);
      assert.deepEqual(r.albums, [{ id: A1, name: 'Family', count: 3 }, { id: A2, name: 'Walks', count: 2 }]);
      assert.deepEqual(r.immich, { url: base, wide: false, albums: [], max: 20 });
      assert.strictEqual(fs.statSync(file).mode & 511, 384, 'only root reads the file');
      assert.strictEqual(cached().length, 0, 'nothing is fetched until an album is picked');
      assert(seen.every(function (s) { return s.url.indexOf(KEY) === -1; }), 'the key is in the header only');
      next();
    });
  },
  function picked(next) {
    post({ albums: [A1, '33333333-3333-4333-a333-333333333333'] }, function (r) {
      assert(r.ok, r.error);
      assert.deepEqual(r.immich.albums, [{ id: A1, name: 'Family' }], 'only albums the server has');
      until(photos(2), function () {
        assert.strictEqual(cached().length, 2);
        assert.strictEqual(fs.statSync(path.join(dir, 'art-cache', cached()[0])).mode & 511, 384, 'the photos too');
        art.next(function (n) {
          assert(n.ok);
          assert.deepEqual(n.info, { title: 'Family', artist: '', date: '2023', day: n.info.day, credit: 'Immich' });
          assert(/^2023-05-0[23]$/.test(n.info.day), n.info.day);
          assert(art.image(n.id), 'on screen');
          next();
        });
      });
    });
  },
  function hdrPreview(next) {
    post({ albums: [] }, function () {
      tv.picture = HDR;
      post({ albums: [A1] }, function () {
        until(photos(2), function () {
          assert.strictEqual(cached().length, 2, 'an HDR preview is shown');
          cached().forEach(function (n) {
            var f = path.join(dir, 'art-cache', n);
            assert.strictEqual(fs.statSync(f).size, JPEG.length, 'without its gain map');
            assert.strictEqual(fs.statSync(f).mode & 511, 384, 'still for root alone');
          });
          next();
        });
      });
    });
  },
  function refusedOnesPassedOver(next) {
    fresh();
    post({ albums: [] }, function () {
      tv.refuse = 3;
      post({ albums: [A1] }, function () {
        until(photos(2), function () {
          assert.strictEqual(cached().length, 2, 'others are fetched without being asked again');
          assert(!art.status().error, String(art.status().error));
          post({ albums: [] }, function () {
            tv.refuse = 100;
            seen = [];
            post({ albums: [A1] }, function () {
              until(function () { return !!art.status().error; }, function () {
                assert.strictEqual(seen.filter(function (s) { return /thumbnail/.test(s.url); }).length, 5, 'but not without end');
                assert(/WebP/.test(art.status().error), String(art.status().error));
                fresh();
                art.fill();
                until(photos(2), next);
              });
            });
          });
        });
      });
    });
  },
  function keptAcrossARestart(next) {
    begin();
    assert.deepEqual(art.status().immich.albums, [{ id: A1, name: 'Family' }]);
    assert(JSON.stringify(art.status()).indexOf(KEY) === -1);
    ['art.json', 'art-cache/queue.json'].forEach(function (n) {
      var f = path.join(dir, n);
      if (fs.existsSync(f)) assert(fs.readFileSync(f, 'utf8').indexOf(KEY) === -1, n + ' holds the key');
    });
    next();
  },
  function sameKeyOnlyForTheSameAddress(next) {
    stray = [];
    post({ connect: { url: base, key: '' } }, function (r) {
      assert(r.ok, r.error);
      assert.deepEqual(r.immich.albums, [{ id: A1, name: 'Family' }], 'and the albums');
      post({ connect: { url: other, key: '' } }, function (r2) {
        assert(!r2.ok);
        assert.strictEqual(stray.length, 0, 'the saved key is not sent to a new address');
        assert.strictEqual(art.status().immich.url, base);
        next();
      });
    });
  },
  function wideKey(next) {
    tv.permissions = ['all'];
    post({ connect: { url: base, key: '' } }, function (r) {
      assert.strictEqual(r.immich.wide, true, 'a key that can do more is said');
      tv.permissions = null;
      post({ connect: { url: base, key: '' } }, function (r2) {
        assert.strictEqual(r2.immich.wide, false, 'a version that does not say');
        next();
      });
    });
  },
  function serverChangesItsMind(next) {
    // Updated, or put back, to a version that ignores the album.
    begin();
    tv.search = 'library';
    seen = [];
    art.next(function () {
      art.next(function () {
        art.next(function () {
          until(function () { return !!art.status().error; }, function () {
            assert(!seen.some(function (s) { return /thumbnail/.test(s.url); }), 'no picture is fetched');
            assert(/1\.135/.test(art.status().error), String(art.status().error));
            fresh();
            next();
          });
        });
      });
    });
  },
  function forgotten(next) {
    begin();
    art.fill();
    until(photos(2), function () {
      art.next(function (n) {
        assert(n.ok);
        until(function () { return cached().length > 0; }, function () {
          assert(cached().length > 0);
          post({ forget: true }, function (r) {
            assert(r.ok);
            assert.strictEqual(r.immich, null);
            assert(!fs.existsSync(file), 'the key is gone');
            assert.strictEqual(cached().length, 0, 'and the photos, the one shown too');
            next();
          });
        });
      });
    });
  },
  function nothingSaid(next) {
    assert(printed.join('\n').indexOf(KEY) === -1 && printed.join('\n').indexOf(OTHER_KEY) === -1, 'a log line holds the key');
    assert.strictEqual(logs.redact('x-api-key: ' + KEY).indexOf(KEY), -1);
    next();
  }
];

server.listen(0, '127.0.0.1', function () {
  base = 'http://127.0.0.1:' + server.address().port;
  elsewhere.listen(0, '127.0.0.1', function () {
    other = 'http://127.0.0.1:' + elsewhere.address().port;
    (function run(i) {
      if (i < steps.length) return steps[i](function () { run(i + 1); });
      server.close();
      elsewhere.close();
      ['art-cache', 'art-pictures', ''].forEach(function (d) {
        var at = path.join(dir, d);
        if (!fs.existsSync(at)) return;
        fs.readdirSync(at).forEach(function (n) { var f = path.join(at, n); if (fs.statSync(f).isFile()) fs.unlinkSync(f); });
        fs.rmdirSync(at);
      });
      console.log('test-immich.js passed');
      process.exit(0);
    })(0);
  });
});
