/*
 * The worker recovers an aborted downloader without replaying a partial body.
 * Real processes and a local provider; the shell simulates webOS's SIGABRT
 * before curl runs. The native libuv fault itself needs a Node 8 webOS TV.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var spawn = require('child_process').spawn;

console.log('Running test-iptv-worker.js ...');

var curl = ['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl'].filter(function (p) { return fs.existsSync(p); })[0];
if (!curl || !fs.existsSync('/bin/sh')) {
  console.log('  - skipped: needs curl and /bin/sh');
  process.exit(0);
}

var dir = path.join(os.tmpdir(), 'iptv-worker-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
var providerHits = 0;

// One entry of a guide, with a programme on now or none.
function entry(id, name, on) {
  function at(ms) { return new Date(Date.now() + ms).toISOString().slice(0, 19).replace(/[^0-9]/g, '') + ' +0000'; }
  return '<channel id="' + id + '"><display-name>' + name + '</display-name></channel>' +
    (on ? '<programme channel="' + id + '" start="' + at(-60000) + '" stop="' + at(600000) + '"><title>On ' + id + '</title></programme>' : '');
}
// So many entries, their IDs and names as long as they are kept.
function many(name, count) {
  var out = '', pad = new Array(60).join('x');
  for (var i = 0; i < count; i++) out += entry(name + i + pad, name + ' ' + i + pad);
  return out;
}
var guides = {
  '/large.xml': entry('two  spaces', 'Spaces') + many('Large', 9000),
  '/small.xml': many('Small', 50),
  '/first.xml': entry('quay', 'Quay', true) + entry('lantern', 'Lantern') + entry('pier', 'Pier', true),
  '/second.xml': entry('Quay.us', 'Quay America', true) + entry('lantern.2', 'Lantern', true)
};

// A guide job over these guides, for these channels: then(what it wrote in a file).
function readGuides(names, channels, then) {
  var out = path.join(dir, names.join('')), url = 'http://127.0.0.1:' + provider.address().port + '/';
  var worker = spawn(process.execPath, [path.join(__dirname, '../server/lib/iptv-worker.js')]);
  worker.on('close', function (code) {
    assert.equal(code, 0);
    then(function (name) { return fs.readFileSync(path.join(out, name), 'utf8'); });
  });
  worker.stdin.write(JSON.stringify({ type: 'guide', tmp: out, urls: names.map(function (n) { return url + n + '.xml'; }), clients: [curl], channels: channels, archive: {}, allowLoopback: true }) + '\n');
}

function shareList(done) {
  readGuides(['large', 'small'], [{ key: 'm1', name: 'Large' }], function (written) {
    var lines = written('guides.tsv').trim().split('\n');
    assert.equal(lines.filter(function (l) { return /\tSmall /.test(l); }).length, 50, 'all of the second guide');
    assert.ok(JSON.parse(written('guide.json')).cut && lines.length < 9000);
    assert.ok(!lines.some(function (l) { return /Spaces/.test(l); }), 'an ID a line cannot hold as it is could never be found again');
    console.log('  ✓ a large guide leaves the next one its share of the list to choose from');
    done();
  });
}

function matchNotes(done) {
  readGuides(['first', 'second'], [
    { key: 'm1', name: 'Quay (1080p)', epgId: 'Quay.us' },
    { key: 'm2', name: 'Lantern (720p)' },
    { key: 'm3', name: 'Pier (720p) [Geo-blocked]' }
  ], function (written) {
    var now = JSON.parse(written('nownext.json')).ch, used = JSON.parse(written('guide.json')).matched;
    assert.deepEqual([now.m1[0][2], now.m2[0][2], now.m3[0][2]], ['On Quay.us', 'On lantern.2', 'On pier'], 'the ID in one guide before a namesake in another');
    assert.equal(used.m2.id, 'lantern.2', 'not the entry with no programmes');
    console.log('  ✓ a name matches without iptv-org\'s notes only where no guide has the channel as it is');
    done();
  });
}

// A link to one stream, its pieces or its qualities: one channel that plays the link, named as its source.
var streams = {
  '/live.m3u8?token=a': '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nhttp://example.test/1.ts\n#EXTINF:6.0,\n2.ts\n',
  '/master.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000\nhttp://example.test/low.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=3000000\nhigh.m3u8\n'
};
function singleStreams(done) {
  var left = Object.keys(streams);
  (function next() {
    var at = left.shift();
    if (!at) { console.log('  \u2713 a link to one stream is one channel, named as its source'); return done(); }
    var out = path.join(dir, 'stream' + left.length), url = 'http://127.0.0.1:' + provider.address().port + at;
    var worker = spawn(process.execPath, [path.join(__dirname, '../server/lib/iptv-worker.js')]);
    worker.on('close', function (code) {
      assert.equal(code, 0);
      var index = fs.readFileSync(path.join(out, 'index.tsv'), 'utf8').trim().split('\n');
      assert.equal(index.length, 1);
      assert.equal(index[0].split('\t')[2], 'Harbour, "Cam" 1');
      assert.equal(fs.readFileSync(path.join(out, 'urls.tsv'), 'utf8').trim().split('\t')[1], url);
      assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'meta.json'), 'utf8')).channels, 1);
      next();
    });
    worker.stdin.write(JSON.stringify({ type: 'playlist', tmp: out, source: { kind: 'm3u', url: url, name: 'Harbour, "Cam" 1' }, clients: [curl], allowLoopback: true }) + '\n');
  })();
}

var provider = http.createServer(function (req, res) {
  if (streams[req.url]) return res.end(streams[req.url]);
  if (guides[req.url]) return res.end('<tv>' + guides[req.url] + '</tv>');
  providerHits++;
  res.end('#EXTM3U\n#EXTINF:-1 group-title="News",Test News\nhttp://example.test/live.m3u8\n');
});

function quote(s) { return "'" + s.replace(/'/g, "'\\''") + "'"; }
function remove(p) {
  if (fs.statSync(p).isDirectory()) {
    fs.readdirSync(p).forEach(function (n) { remove(path.join(p, n)); });
    fs.rmdirSync(p);
  } else fs.unlinkSync(p);
}

var cases = [
  { name: 'an early abort is retried', fault: 'if [ ! -e aborted ]; then touch aborted; kill -ABRT $$; fi', attempts: 2, ok: true },
  { name: 'a second abort fails without a third attempt', fault: 'kill -ABRT $$', attempts: 2, code: 'aborted' },
  { name: 'a partial body is never replayed', fault: 'printf "#EXTM3U\\n#EXTINF:-1,Partial\\nhttp://example.test/partial\\n"\nkill -ABRT $$', attempts: 1 },
  { name: 'an ordinary network failure is not retried', fault: 'exit 7', attempts: 1 },
  { name: 'another signal is not treated as an early abort', fault: 'kill -TERM $$', attempts: 1 }
];

function run(i) {
  if (i === cases.length) {
    assert.equal(providerHits, 1, 'only the recovered attempt reaches the provider');
    return shareList(function () {
      matchNotes(function () {
        singleStreams(function () {
          provider.close(function () {
            remove(dir);
            console.log('ALL test-iptv-worker.js assertions passed!\n');
          });
        });
      });
    });
  }
  var test = cases[i];
  var work = path.join(dir, String(i));
  fs.mkdirSync(work);
  var client = path.join(work, 'curl');
  fs.writeFileSync(client, '#!/bin/sh\nulimit -c 0\ncd ' + quote(work) + ' || exit 1\necho attempt >> attempts\n' +
    test.fault + '\nexec ' + quote(curl) + ' "$@"\n');
  fs.chmodSync(client, 493);
  var candidate = path.join(work, 'candidate');
  var worker = spawn(process.execPath, [path.join(__dirname, '../server/lib/iptv-worker.js')]);
  var stdout = '', stderr = '';
  worker.stdout.on('data', function (d) { stdout += d; });
  worker.stderr.on('data', function (d) { stderr += d; });
  worker.on('error', function (err) { throw err; });
  var timer = setTimeout(function () { worker.kill('SIGKILL'); }, 15000);
  worker.on('close', function (code, signal) {
    clearTimeout(timer);
    assert.strictEqual(signal, null, stderr);
    assert.equal(code, test.ok ? 0 : 1, stderr);
    var replies = stdout.split('\n').filter(Boolean).map(function (s) { return JSON.parse(s); });
    var results = replies.filter(function (r) { return r.done || r.error; });
    assert.equal(results.length, 1, 'one final answer');
    if (test.ok) {
      assert.strictEqual(results[0].done, true, test.name);
      assert.equal(results[0].channels, 1, 'no duplicate channel');
      var meta = JSON.parse(fs.readFileSync(path.join(candidate, 'meta.json'), 'utf8'));
      assert.equal(meta.channels, 1);
      assert.equal(fs.readFileSync(path.join(candidate, 'index.tsv'), 'utf8').trim().split('\n').length, 1);
    } else {
      assert.equal(results[0].error.code, test.code || 'network', test.name);
      assert.ok(!fs.existsSync(candidate), 'no partial snapshot survives');
    }
    var attempts = fs.readFileSync(path.join(work, 'attempts'), 'utf8').trim().split('\n').length;
    assert.equal(attempts, test.attempts, test.name);
    console.log('  ✓ ' + test.name);
    run(i + 1);
  });
  worker.stdin.write(JSON.stringify({ type: 'playlist', tmp: candidate, clients: [client],
    source: { kind: 'm3u', url: 'http://127.0.0.1:' + provider.address().port + '/playlist.m3u' } }) + '\n');
}

provider.listen(0, '127.0.0.1', function () { run(0); });
