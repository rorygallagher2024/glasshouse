/*
 * The worker's guide job with a second guide: which channels it is read for,
 * above all when the source's own guide does not answer. A real worker and
 * curl, and a local provider.
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var spawn = require('child_process').spawn;

console.log('Running test-iptv-guide-gaps.js ...');

var curl = ['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl'].filter(function (p) { return fs.existsSync(p); })[0];
if (!curl) {
  console.log('  - skipped: needs curl');
  process.exit(0);
}

var dir = path.join(os.tmpdir(), 'iptv-guide-gaps-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
var now = Date.now(), hour = 3600000;
function stamp(ms) { return new Date(ms).toISOString().replace(/[-T:]/g, '').slice(0, 14) + ' +0000'; }
function feed(list) {
  return '<tv>' + list.map(function (p) {
    return '<channel id="' + p[0] + '"><display-name>' + p[0] + '</display-name></channel><programme start="' + stamp(p[1]) +
      '" stop="' + stamp(p[2]) + '" channel="' + p[0] + '"><title>' + p[3] + '</title></programme>';
  }).join('') + '</tv>';
}
var status = { '/main.xml': 200, '/extra.xml': 200 }, hits = {};
var body = {
  // one has a guide; two is listed with nothing left to come.
  '/main.xml': feed([['one', now - hour, now + hour, 'Main one'], ['two', now - 3 * hour, now - hour, 'Over']]),
  '/extra.xml': feed([['one', now - hour, now + hour, 'Extra one'], ['two', now - hour, now + hour, 'Extra two'], ['three', now - hour, now + hour, 'Extra three']])
};
var provider = http.createServer(function (req, res) {
  hits[req.url] = (hits[req.url] || 0) + 1;
  res.writeHead(status[req.url] || 404);
  res.end(status[req.url] === 200 ? body[req.url] : '');
});
function remove(p) {
  if (fs.statSync(p).isDirectory()) {
    fs.readdirSync(p).forEach(function (n) { remove(path.join(p, n)); });
    fs.rmdirSync(p);
  } else fs.unlinkSync(p);
}

var n = 0, base;
function guide(opts, cb) {
  var out = path.join(dir, 'g' + (++n)), stdout = '';
  hits = {};
  var worker = spawn(process.execPath, [path.join(__dirname, '../server/lib/iptv-worker.js')]);
  worker.stdout.on('data', function (d) { stdout += d; });
  var timer = setTimeout(function () { worker.kill('SIGKILL'); }, 15000);
  worker.on('close', function () {
    clearTimeout(timer);
    var last = stdout.split('\n').filter(Boolean).map(function (s) { return JSON.parse(s); }).filter(function (r) { return r.done || r.error; })[0];
    var on = {};
    try {
      var ch = JSON.parse(fs.readFileSync(path.join(out, 'nownext.json'), 'utf8')).ch;
      Object.keys(ch).forEach(function (k) { on[k] = ch[k][ch[k].length - 1][2]; });
    } catch (e) {}
    cb(last, on, out);
  });
  worker.stdin.write(JSON.stringify({ type: 'guide', tmp: out, clients: [curl], ua: 'test', prevGuide: opts.prev || null,
    urls: opts.noMain ? [] : [base + '/main.xml'], extraUrls: opts.noExtra ? undefined : [base + '/extra.xml'],
    channels: [{ key: 'c1', epgId: 'one', name: 'One' }, { key: 'c2', epgId: 'two', name: 'Two' }, { key: 'c3', epgId: '', name: 'PL| THREE FHD' }] }) + '\n');
}

provider.listen(0, '127.0.0.1', function () {
  base = 'http://127.0.0.1:' + provider.address().port;
  guide({}, function (r, on, both) {
    assert.strictEqual(r.done, true, JSON.stringify(r));
    assert.deepEqual(on, { c1: 'Main one', c2: 'Extra two', c3: 'Extra three' });
    assert.equal(r.filled, 2);
    console.log('  ✓ only channels with nothing to come are filled, one the first guide lists empty among them');
    guide({ noExtra: true }, function (r, on, mainOnly) {
      assert.equal(on.c1, 'Main one');
      assert.ok(!on.c3);
      status['/main.xml'] = 503;
      guide({ prev: mainOnly }, function (r, on) {
        assert.strictEqual(r.done, true, JSON.stringify(r));
        assert.ok(r.mainError, 'and it says the first did not answer, to be asked again sooner');
        assert.deepEqual(on, { c1: 'Main one', c2: 'Extra two', c3: 'Extra three' });
        console.log('  ✓ with the first guide down, what it last gave stands and the rest is filled');
        guide({ prev: both }, function (r) {
          assert.ok(r.error, 'with nothing to fill the job fails, and the last guide stays published');
          assert.ok(!hits['/extra.xml'], 'the second guide is not asked for');
          status['/main.xml'] = 401;
          guide({}, function (r) {
            assert.equal(r.error.code, 'login');
            assert.ok(!hits['/extra.xml']);
            console.log('  ✓ a login the provider refuses stops the job, as with one guide');
            status['/extra.xml'] = 401;
            guide({ noMain: true }, function (r) {
              assert.equal(r.error.code, 'extra-guide', 'the second guide\'s refused login is not the provider\'s');
              status['/main.xml'] = 200;
              guide({ prev: both }, function (r, on) {
                assert.strictEqual(r.done, true);
                assert.equal(r.extraError, 'login');
                assert.deepEqual(on, { c1: 'Main one', c2: 'Extra two', c3: 'Extra three' }, 'and what the second gave before stays');
                console.log('  ✓ a second guide that cannot be read leaves the first as it is');
                provider.close();
                remove(dir);
                console.log('ALL test-iptv-guide-gaps.js assertions passed!\n');
              });
            });
          });
        });
      });
    });
  });
});
