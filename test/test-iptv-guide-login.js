/*
 * The owner's own guide link may carry a login, as the playlist link may: the
 * worker sends it as HTTP Basic, on curl's standard input rather than its
 * command line, and asks for the address without it. A real worker, a real
 * curl and a local provider that refuses the guide without the login.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var spawn = require('child_process').spawn;

console.log('Running test-iptv-guide-login.js ...');

var curl = ['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl'].filter(function (p) { return fs.existsSync(p); })[0];
if (!curl || !fs.existsSync('/bin/sh')) {
  console.log('  - skipped: needs curl and /bin/sh');
  process.exit(0);
}

var USER = 'lgtv', PASS = 's@cret/1';
var dir = path.join(os.tmpdir(), 'iptv-guide-login-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);

function stamp(ms) {
  var d = new Date(ms);
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + p(d.getUTCHours()) + p(d.getUTCMinutes()) + '00 +0000';
}
var now = Date.now(), hour = 3600000;
function channel(id, name) {
  return '<channel id="' + id + '"><display-name>' + name + '</display-name></channel>\n';
}
function programme(id, start, stop, title) {
  return '<programme start="' + stamp(start) + '" stop="' + stamp(stop) + '" channel="' + id +
    '"><title>' + title + '</title></programme>\n';
}
var shorts = channel('short', 'U and Dave HD') + programme('short', now - 2 * hour, now - hour, 'Too old') +
  programme('short', now - hour, now - 60000, 'Finished');
for (var i = 0; i < 15; i++) {
  shorts += programme('short', now + i * 300000, now + (i + 1) * 300000, 'Short ' + i);
}
var xmltv = '<?xml version="1.0" encoding="utf-8" ?>\n<tv>\n' +
  channel('ch1', 'One') + programme('ch1', now - hour, now + hour, 'Now') +
  programme('ch1', now + hour, now + 2 * hour, 'Next') +
  channel('maybe1', 'Shared name') + programme('maybe1', now - hour, now + hour, 'First lookalike') +
  channel('ch2', 'Two') + programme('ch2', now - hour, now + hour, 'Later channel on now') +
  channel('maybe2', 'Shared name') + programme('maybe2', now - hour, now + hour, 'Second lookalike') +
  shorts + '</tv>\n';

var requests = [];
var provider = http.createServer(function (req, res) {
  requests.push({ url: req.url, auth: req.headers.authorization || '' });
  var want = 'Basic ' + buf(USER + ':' + PASS).toString('base64');
  if (req.headers.authorization !== want) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="tvh"' });
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': 'text/xml' });
  res.end(xmltv);
});

function buf(s) { return typeof Buffer.from === 'function' ? Buffer.from(s) : new Buffer(s); }
function quote(s) { return "'" + s.replace(/'/g, "'\\''") + "'"; }
function remove(p) {
  if (fs.statSync(p).isDirectory()) {
    fs.readdirSync(p).forEach(function (n) { remove(path.join(p, n)); });
    fs.rmdirSync(p);
  } else fs.unlinkSync(p);
}

provider.listen(0, '127.0.0.1', function () {
  var port = provider.address().port;
  var client = path.join(dir, 'curl');
  // Records every argument curl is started with, then runs the real one.
  fs.writeFileSync(client, '#!/bin/sh\nprintf "%s\\n" "$@" > ' + quote(path.join(dir, 'args')) + '\nexec ' + quote(curl) + ' "$@"\n');
  fs.chmodSync(client, 493);
  var candidate = path.join(dir, 'candidate');
  var worker = spawn(process.execPath, [path.join(__dirname, '../server/lib/iptv-worker.js')]);
  var stdout = '', stderr = '';
  worker.stdout.on('data', function (d) { stdout += d; });
  worker.stderr.on('data', function (d) { stderr += d; });
  worker.on('error', function (err) { throw err; });
  var timer = setTimeout(function () { worker.kill('SIGKILL'); }, 15000);
  worker.on('close', function (code, signal) {
    clearTimeout(timer);
    assert.strictEqual(signal, null, stderr);
    var replies = stdout.split('\n').filter(Boolean).map(function (s) { return JSON.parse(s); });
    var results = replies.filter(function (r) { return r.done || r.error; });
    assert.equal(results.length, 1, 'one final answer');
    assert.strictEqual(results[0].done, true, 'the guide behind a login is read: ' + JSON.stringify(results[0]));
    assert.equal(code, 0, stderr);
    assert.equal(results[0].matched, 3, 'two IDs and the UK alias match but the shared name is ambiguous');
    var nn = JSON.parse(fs.readFileSync(path.join(candidate, 'nownext.json'), 'utf8'));
    assert.equal(nn.ch.c1[0][2], 'Now', 'the programme on now is written');
    assert.equal(nn.ch.c2[0][2], 'Later channel on now', 'the guide includes channels defined after programmes');
    assert.equal(nn.from, nn.at - hour);
    assert.equal(nn.ch.c4.length, 13);
    assert.equal(nn.ch.c4[0][2], 'Finished', 'the past hour stays available for delayed playback');
    assert.equal(nn.ch.c4[1][2], 'Short 0');
    assert.equal(nn.ch.c4[12][2], 'Short 11', 'history does not displace upcoming programmes');
    assert.equal(nn.refreshAt, nn.ch.c4[12][0] - 120000, 'refresh before the last saved show starts');
    assert.ok(!nn.ch.c3, 'a later duplicate name removes the provisional match');
    console.log('  ✓ an authenticated interleaved guide imports late channels and rejects ambiguous names');

    assert.equal(requests.length, 1, 'one request reaches the provider');
    assert.equal(requests[0].url, '/guide.xml');
    var args = fs.readFileSync(path.join(dir, 'args'), 'utf8');
    assert.equal(args.indexOf(PASS), -1, 'the password is on no command line');
    assert.equal(args.indexOf('@127.0.0.1'), -1, 'the address is asked for without its login');
    console.log('  ✓ the password goes to curl on its standard input, not its command line');

    provider.close(function () {
      remove(dir);
      console.log('ALL test-iptv-guide-login.js assertions passed!\n');
    });
  });
  var url = 'http://' + USER + ':' + encodeURIComponent(PASS) + '@127.0.0.1:' + port + '/guide.xml';
  worker.stdin.write(JSON.stringify({ type: 'guide', tmp: candidate, clients: [client], ua: 'test', allowLoopback: true,
    urls: [url], channels: [{ key: 'c1', epgId: 'ch1', name: 'One', fav: true },
      { key: 'c2', epgId: 'ch2', name: 'Two' }, { key: 'c3', name: 'Shared name' }, { key: 'c4', name: 'U&Dave' }] }) + '\n');
});
