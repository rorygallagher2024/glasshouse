/**
 * test/test-iptv-logos.js - which channels have a logo from the tv-logos
 * collection, and which file; then the worker, against a local copy of it
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var spawn = require('child_process').spawn;
var logos = require('../server/lib/iptv-logos');
var parse = require('../server/lib/iptv-parse');

console.log('Running test-iptv-logos.js ...');

function bytes(list) { return typeof Buffer.from === 'function' ? Buffer.from(list) : new Buffer(list); }
function png(w, h) {
  return bytes([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, w >> 8, w & 255, 0, 0, h >> 8, h & 255, 8, 6, 0, 0, 0]);
}

assert.deepEqual(logos.foldersFor({ name: 'PL| TVP 1 FHD', epgId: '' }), ['poland', 'international']);
assert.deepEqual(logos.foldersFor({ name: 'SVT1', epgId: 'SVT1.se' }), ['nordic/sweden', 'international']);
assert.deepEqual(logos.foldersFor({ name: 'TVP 1', epgId: 'TVP1.pl@HD' }), ['poland', 'international'], 'iptv-org\'s ids');
assert.deepEqual(logos.foldersFor({ name: 'News', epgId: '' }), [], 'no country, no guess');
assert.deepEqual(logos.foldersFor({ name: 'XX| News', epgId: '' }), []);
assert.deepEqual(logos.foldersFor({ name: 'AR| MBC 1', epgId: '' }), [], 'Arabic, not Argentina');
assert.equal(logos.foldersFor({ name: 'El Trece', epgId: 'ElTrece.ar' })[0], 'argentina');
var files = logos.byName(['tvp1-hd-pl.png', 'tvp1-pl.png', 'canal-plus-sport-pl.png', 'love-nature-4k-pl.png']);
assert.equal(logos.fileFor({ name: 'PL| TVP 1 FHD', epgId: '' }, files), 'tvp1-pl.png', 'the one with no mark');
assert.equal(logos.fileFor({ name: 'PL| CANAL+ SPORT HD', epgId: '' }, files), 'canal-plus-sport-pl.png');
assert.strictEqual(logos.fileFor({ name: 'PL| CANAL+ SPORT 2', epgId: '' }, files), null);
assert.strictEqual(logos.fileFor({ name: 'PL| constructor', epgId: '' }, files), null);
assert.strictEqual(logos.namesIn({ message: 'rate limit' }), null);
assert.deepEqual(logos.namesIn({ tree: [{ type: 'blob', path: 'a-pl.png' }, { type: 'tree', path: 'hd' }, { type: 'blob', path: '../x.png' }, { type: 'blob', path: 'README.md' }] }), ['a-pl.png']);
console.log('  ✓ a channel is looked for in its country\'s folder, by its name');

assert.deepEqual(logos.imageSize(png(512, 167)), { w: 512, h: 167 });
assert.deepEqual(logos.imageSize(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 60, 0, 100, 3])), { w: 100, h: 60 });
assert.deepEqual(logos.imageSize(bytes([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 88, 10, 0, 0, 0, 0, 0, 0, 0, 43, 1, 0, 99, 0, 0])), { w: 300, h: 100 });
assert.strictEqual(logos.isSmall(png(100, 60)), true);
assert.strictEqual(logos.isSmall(png(400, 60)), false, 'a wide one is large enough');
assert.strictEqual(logos.isSmall(bytes([1, 2, 3])), false, 'one that does not say is left alone');
console.log('  ✓ PNG, JPEG and WebP sizes, and which are small');

var curl = ['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl'].filter(function (p) { return fs.existsSync(p); })[0];
if (!curl) { console.log('  - the worker skipped: needs curl'); process.exit(0); }
var dir = path.join(os.tmpdir(), 'iptv-logos-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
function remove(p) {
  if (fs.statSync(p).isDirectory()) { fs.readdirSync(p).forEach(function (n) { remove(path.join(p, n)); }); fs.rmdirSync(p); } else fs.unlinkSync(p);
}
var hits = {}, listDown = false, base;
var server = http.createServer(function (req, res) {
  hits[req.url] = (hits[req.url] || 0) + 1;
  var list = { '/list/poland': ['tvp1-pl.png', 'big-pl.png', 'gone-pl.png', 'none-pl.png', 'radio-one-pl.png'], '/list/international': ['world-int.png'] }[req.url];
  if (list && !listDown) return res.end(JSON.stringify({ tree: list.map(function (f) { return { type: 'blob', path: f }; }) }));
  if (/^\/own\/small/.test(req.url)) return res.end(png(80, 40));
  if (req.url === '/own/big.png') return res.end(png(400, 200));
  if (/^\/files\/(poland\/(tvp1|none|big|radio-one)-pl|international\/world-int)\.png$/.test(req.url)) return res.end(png(512, 200));
  res.writeHead(404); res.end();
});
var CHANNELS = [['m1', 'PL| TVP 1 FHD', '/own/small1.png'], ['m2', 'PL| BIG', '/own/big.png'], ['m3', 'PL| GONE', '/own/small3.png'], ['m4', 'PL| NONE', ''],
  ['m5', 'PL| WORLD', '/own/small5.png'], ['m6', 'TVP 1', '/own/small6.png'], ['m7', 'PL| RADIO ONE', '/own/small7.png', 'r']];
var n = 0;
function worker(job, cb) {
  var out = '', child = spawn(process.execPath, [path.join(__dirname, '../server/lib/iptv-worker.js')]);
  child.stdout.on('data', function (d) { out += d; });
  var timer = setTimeout(function () { child.kill('SIGKILL'); }, 30000);
  child.on('close', function () {
    clearTimeout(timer);
    cb(out.split('\n').filter(Boolean).map(function (s) { return JSON.parse(s); }).filter(function (r) { return r.done || r.error; })[0]);
  });
  job.clients = [curl]; job.ua = 'test'; hits = {};
  child.stdin.write(JSON.stringify(job) + '\n');
}
// A select job over a snapshot; cb(where each channel's logo came from, the job's result, its folder).
function select(opts, cb) {
  var out = path.join(dir, 's' + (++n));
  var job = { type: 'select', tmp: out, snap: path.join(dir, 'snap'), prevSel: opts.prev || null, user: opts.user === true,
    keys: keys, groups: [], favs: [] };
  if (!opts.off) job.logoLibrary = { index: base + '/list/', files: base + '/files/' };
  worker(job, function (r) {
    assert.strictEqual(r && r.done, true, JSON.stringify(r));
    var ch = JSON.parse(fs.readFileSync(path.join(out, 'added.json'), 'utf8')), from = {};
    Object.keys(ch.channels).forEach(function (k) {
      var c = ch.channels[k];
      from[c.name] = !c.logo ? 'none' : logos.imageSize(fs.readFileSync(path.join(out, 'logos', c.logo))).w === 512 ? 'library' : 'own';
    });
    cb(from, ch, out);
  });
}
var keys;
var WITH = { 'PL| TVP 1 FHD': 'library', 'PL| BIG': 'own', 'PL| GONE': 'own', 'PL| NONE': 'library', 'PL| WORLD': 'library', 'TVP 1': 'own', 'PL| RADIO ONE': 'own' };
var WITHOUT = { 'PL| TVP 1 FHD': 'own', 'PL| BIG': 'own', 'PL| GONE': 'own', 'PL| NONE': 'none', 'PL| WORLD': 'own', 'TVP 1': 'own', 'PL| RADIO ONE': 'own' };

server.listen(0, '127.0.0.1', function () {
  base = 'http://127.0.0.1:' + server.address().port;
  var text = '#EXTM3U\n' + CHANNELS.map(function (c) {
    return '#EXTINF:-1 ' + (c[2] ? 'tvg-logo="' + base + c[2] + '" ' : '') + (c[3] ? 'radio="true" ' : '') + 'group-title="G",' + c[1] + '\nhttp://s.test/' + c[0] + '.ts\n';
  }).join('');
  var lists = http.createServer(function (req, res) { res.end(text); });
  lists.listen(0, '127.0.0.1', function () {
    worker({ type: 'playlist', tmp: path.join(dir, 'snap'), source: { kind: 'm3u', url: 'http://127.0.0.1:' + lists.address().port + '/l.m3u' } }, function (r) {
      assert.strictEqual(r && r.done, true, JSON.stringify(r));
      lists.close();
      keys = fs.readFileSync(path.join(dir, 'snap', 'index.tsv'), 'utf8').split('\n').filter(Boolean).map(function (l) { var p = l.split('\t'); return { key: p[0], name: p[2], group: p[1] }; });
      select({ off: true }, function (from, ch, plain) {
        assert.deepEqual(from, WITHOUT);
        assert.ok(!hits['/list/poland'], 'nothing is asked for with the switch off');
        select({ user: true, prev: plain }, function (from, ch) {
          assert.deepEqual(from, WITHOUT);
          assert.ok(ch.logosLeft > 0 && !hits['/list/poland'], 'an edit the owner waits for leaves the list to the next job');
          select({ prev: plain }, function (from, ch, better) {
            assert.deepEqual(from, WITH);
            assert.equal(ch.libraryLogos, 3);
            assert.equal(ch.logosLeft, 0);
            assert.equal(hits['/list/poland'], 1, 'one request for a country\'s list');
            console.log('  ✓ a missing or small logo is replaced, a large one, a radio station\'s and one of no known country are not');
            listDown = true;
            select({ prev: better, user: true }, function (from) {
              assert.deepEqual(from, WITH);
              assert.deepEqual(hits, {}, 'the lists and the logos are kept, with nothing asked for again');
              select({ prev: plain }, function (from, ch, down) {
                assert.deepEqual(from, WITHOUT, 'with the collection out of reach the playlist\'s logos stay');
                select({ prev: down }, function () {
                  assert.ok(!hits['/list/poland'], 'and it is left for a day');
                  select({ prev: better, off: true }, function (from) {
                    assert.deepEqual(from, WITHOUT, 'switched off, the playlist\'s are back');
                    console.log('  ✓ lists and logos are kept between jobs, and the playlist\'s logos return without the collection');
                    server.close();
                    remove(dir);
                    console.log('ALL test-iptv-logos.js assertions passed!\n');
                  });
                });
              });
            });
          });
        });
      });
    });
  });
});
