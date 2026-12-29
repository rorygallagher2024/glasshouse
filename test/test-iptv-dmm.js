'use strict';

var assert = require('assert');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var querystring = require('querystring');
var spawn = require('child_process').spawn;
var urlLib = require('url');
var toBuffer = require('../server/lib/util').toBuffer;
var dmm = require('../server/lib/iptv-dmm');
var pack = require('../server/lib/iptv-pack');

var ORBIT = '1:0:1:101:1:1:0:0:0:0:';
var CINEMA = '1:0:1:102:1:1:0:0:0:0:';
var RADIO = '1:0:2:103:1:1:0:0:0:0:';
var TV_BOUQUET = '1:7:1:0:0:0:0:0:0:0:FROM BOUQUET "userbouquet.orbit.tv" ORDER BY bouquet';
var RADIO_BOUQUET = '1:7:2:0:0:0:0:0:0:0:FROM BOUQUET "userbouquet.orbit.radio" ORDER BY bouquet';
var FIXTURE_LOGIN = 'fixture-user';
var FIXTURE_PASS = 'fiction"pass\\word';
var FIXTURE_SESSION = 'fixture-session+&=';
var UA = 'Glasshouse/dmm-test';

function fixture(name) {
  return fs.readFileSync(path.join(__dirname, 'fixtures', 'dmm', name), 'utf8');
}

function parserTests() {
  assert.strictEqual(dmm.session('<?xml version="1.0"?><e2session><e2sessionid>0</e2sessionid></e2session>'), '0');
  assert.throws(function () { dmm.session('<e2sessionid/>'); }, /format/);
  assert.strictEqual(dmm.reference(ORBIT + ':Orbit & Sky'), ORBIT);
  assert.strictEqual(dmm.reference('1:0:1:101:'), '');
  assert.strictEqual(dmm.piconPath(ORBIT), '/file?file=/usr/share/enigma2/picon/1_0_1_101_1_1_0_0_0_0.png');
  var xml = fixture('epg.xml');
  [1, 13, xml.length].forEach(function (width) {
    var rows = [];
    var reader = new dmm.XmlReader('e2eventlist', 'e2event', function (row) { rows.push(row); });
    for (var i = 0; i < xml.length; i += width) reader.push(xml.slice(i, i + width));
    reader.end();
    assert.strictEqual(rows.length, 3);
    assert.strictEqual(rows[1].e2eventtitle, '<Fiction> & Cinema');
    assert.strictEqual(rows[2].e2eventdescriptionextended, '');
    assert.strictEqual(dmm.eventText(rows[2].e2eventdescription), '');
    assert.strictEqual(dmm.eventText(rows[0].e2eventdescriptionextended), 'First line.\n{long}');
  });
  var reader = new dmm.XmlReader('e2eventlist', 'e2event', function () { assert.fail('oversize record'); });
  assert.throws(function () { reader.push('<e2eventlist><e2event>' + Array(32769).join('ä') + '</e2event>'); }, /format/);
  var truncated = new dmm.XmlReader('e2eventlist', 'e2event', function () {});
  truncated.push('<e2eventlist><e2event/>');
  assert.throws(function () { truncated.end(); }, /format/);
  console.log('  ✓ DMM XML across chunk boundaries, normalization and byte limits');
}

function listen(server, cb) {
  server.listen(0, '127.0.0.1', function () { cb('http://127.0.0.1:' + server.address().port); });
}

function runWorker(dir, name, job, source, curl, cb) {
  var tmp = path.join(dir, name);
  var child = spawn(process.execPath, [path.join(__dirname, '../server/lib/iptv-worker.js')]);
  var stdout = '', stderr = '';
  child.on('error', function (error) { throw error; });
  child.stdout.on('data', function (chunk) { stdout += chunk; });
  child.stderr.on('data', function (chunk) { stderr += chunk; });
  child.on('close', function (code, signal) {
    assert.strictEqual(signal, null);
    // Newer Node versions warn on stderr, so only the secrets are checked there.
    [FIXTURE_SESSION, FIXTURE_PASS, FIXTURE_LOGIN].forEach(function (secret) { assert.strictEqual((stdout + stderr).indexOf(secret), -1); });
    var result = stdout.trim().split('\n').map(JSON.parse).filter(function (row) { return row.done || row.error; })[0];
    assert.strictEqual(code, result.done ? 0 : 1);
    cb({ tmp: tmp, result: result });
  });
  job.tmp = tmp;
  job.source = source;
  job.ua = UA;
  job.clients = [curl];
  job.requestGapMs = 0;
  job.allowLoopback = true;
  child.stdin.write(JSON.stringify(job) + '\n');
}

function removeTree(dir) {
  fs.readdirSync(dir).forEach(function (name) {
    var file = path.join(dir, name);
    if (fs.statSync(file).isDirectory()) removeTree(file);
    else fs.unlinkSync(file);
  });
  fs.rmdirSync(dir);
}

function read(tmp, name) { return fs.readFileSync(path.join(tmp, name), 'utf8'); }

function largeGuideTest(next) {
  var dir = path.join(os.tmpdir(), 'glasshouse-dmm-large-' + process.pid + '-' + Date.now());
  fs.mkdirSync(dir);
  var channels = [], xml = ['<e2eventlist>'];
  var start = Math.floor(Date.now() / 1000) - 60;
  var extended = new Array(101).join('A longer synopsis for the programme on this channel. ');
  for (var channel = 0; channel < 60; channel++) {
    channels.push({ key: 'channel-' + channel, epgId: '1:0:1:' + (256 + channel).toString(16) + ':1:1:0:0:0:0:', group: 'Orbit & Sky' });
  }
  for (var event = 0; event < 30; event++) {
    channels.forEach(function (item) {
      xml.push('<e2event><e2eventservicereference>' + item.epgId + '</e2eventservicereference>' +
        '<e2eventstart>' + (start + event * 2880) + '</e2eventstart><e2eventduration>2880</e2eventduration>' +
        '<e2eventtitle>Programme ' + event + '</e2eventtitle><e2eventdescription>Short description.</e2eventdescription>' +
        '<e2eventdescriptionextended>' + extended + '</e2eventdescriptionextended></e2event>');
    });
  }
  xml.push('</e2eventlist>');
  var answer = xml.join('');
  assert.ok(Buffer.byteLength(answer, 'utf8') > 8 * 1024 * 1024);
  fs.writeFileSync(path.join(dir, 'epg.xml'), answer);
  fs.writeFileSync(path.join(dir, 'tv.xml'), fixture('tv.xml'));
  fs.writeFileSync(path.join(dir, 'radio.xml'), fixture('radio.xml'));
  var client = path.join(dir, 'curl');
  // Feed the real worker's download path without requiring an HTTP server.
  fs.writeFileSync(client, '#!/bin/sh\ncd "${0%/*}" || exit 1\nfor url do :; done\ncase "$url" in\n' +
    '*/api/getservices) echo "curl: returned error: 404" >&2; exit 22;;\n' +
    '*/web/session) echo "<e2session><e2sessionid>0</e2sessionid></e2session>";;\n' +
    '*/web/getservices) case "$(cat)" in *sRef=*) cat radio.xml;; *) cat tv.xml;; esac;;\n' +
    '*/web/epgmulti) cat >/dev/null; cat epg.xml;;\n*) exit 1;;\nesac\n', { mode: 448 });
  runWorker(dir, 'epg', { type: 'epg', channels: channels }, { kind: 'enigma2', server: 'http://127.0.0.1' }, client, function (reply) {
    assert.strictEqual(reply.result.channels, channels.length);
    assert.strictEqual(reply.result.events, channels.length * 30);
    var schedule = new pack.Reader(path.join(reply.tmp, 'schedule'));
    channels.forEach(function (item) {
      var days = schedule.get(item.key);
      var listings = Object.keys(days).sort().reduce(function (all, day) { return all.concat(JSON.parse(days[day])); }, []);
      assert.strictEqual(listings.length, 30);
      assert.strictEqual(listings[29][2], 'Programme 29');
    });
    removeTree(dir);
    console.log('  ✓ DMM listings from an interleaved bouquet over 8 MiB');
    next();
  });
}

function integrationTests() {
  var curl = ['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl'].filter(function (bin) { return fs.existsSync(bin); })[0];
  if (!curl) return console.log('  - HTTP tests skipped: curl unavailable');
  var hits = [];
  var foreignHits = 0, other, session = '', refresh = false, rejectSessions = false, redirectPost = false;
  var foreign = http.createServer(function (req, res) { foreignHits++; res.end('unexpected redirect'); });
  var receiver = http.createServer(function (req, res) {
    var url = urlLib.parse(req.url, true);
    var endpoint = url.pathname;
    hits.push(endpoint);
    assert.strictEqual(req.headers['user-agent'], UA);
    if (req.headers.authorization !== 'Basic ' + toBuffer(FIXTURE_LOGIN + ':' + FIXTURE_PASS).toString('base64')) {
      res.writeHead(401);
      return res.end();
    }
    var now = Math.floor(Date.now() / 1000) - 60;
    if (endpoint === '/web/session') {
      assert.strictEqual(req.method, 'GET');
      assert.ok(!url.search);
      session = refresh ? FIXTURE_SESSION : '0';
      return res.end('<e2session><e2sessionid>' + session.replace(/&/g, '&amp;') + '</e2sessionid></e2session>');
    }
    if (endpoint === '/file') {
      assert.strictEqual(req.method, 'GET');
      if (req.url === dmm.piconPath(ORBIT)) return res.end(toBuffer('89504e470d0a1a0a00000000', 'hex'));
      if (req.url === dmm.piconPath(RADIO)) {
        res.writeHead(404);
        return res.end();
      }
      assert.strictEqual(req.url, dmm.piconPath(CINEMA));
      res.writeHead(302, { Location: other + '/image' });
      return res.end();
    }
    if (endpoint === '/web/getservices' || endpoint === '/web/epgmulti' || endpoint === '/web/services.m3u') {
      assert.strictEqual(req.method, 'POST');
      assert.ok(!url.search);
      var body = '';
      req.on('data', function (chunk) { body += chunk; });
      req.on('end', function () {
        var form = querystring.parse(body);
        assert.strictEqual(form.sessionid, session);
        if (redirectPost) {
          res.writeHead(307, { Location: other + '/session' });
          return res.end();
        }
        if (rejectSessions || (endpoint === '/web/epgmulti' && !refresh)) {
          refresh = true;
          res.writeHead(412);
          return res.end();
        }
        if (endpoint === '/web/getservices') {
          if (form.sRef) assert.ok(form.sRef.indexOf('1:7:2:') === 0 && form.sRef.indexOf('"bouquets.radio"') !== -1);
          return res.end(fixture(form.sRef ? 'radio.xml' : 'tv.xml'));
        }
        if (endpoint === '/web/services.m3u') {
          assert.ok(form.bRef === TV_BOUQUET || form.bRef === RADIO_BOUQUET);
          var m3u = fixture(form.bRef === TV_BOUQUET ? 'tv.m3u' : 'radio.m3u')
            .replace(/\{host\}/g, '-sid:' + encodeURIComponent(FIXTURE_SESSION) + '@127.0.0.1');
          return res.end(refresh ? m3u.replace(/Orbit &amp; Sky/g, 'Renamed Orbit').replace(/:8001\//g, ':9001/') : m3u);
        }
        assert.strictEqual(form.bRef, TV_BOUQUET);
        assert.strictEqual(Number(form.endTime), 10200);
        assert.ok(Math.abs(Number(form.time) - (now + 60 - 7200)) <= 2);
        return res.end(fixture('epg.xml').replace(/\{now\}/g, now).replace('{later}', now + 3600));
      });
      return;
    }
    assert.strictEqual(endpoint, '/api/getservices');
    res.writeHead(404);
    res.end();
  });
  listen(foreign, function (base) {
    other = base;
    listen(receiver, exercise);
  });

  function exercise(server) {
    var dir = path.join(os.tmpdir(), 'glasshouse-dmm-' + process.pid);
    fs.mkdirSync(dir);
    var client = path.join(dir, 'curl');
    // Fail if the Basic login or POST parameters reach curl's command line.
    fs.writeFileSync(client, '#!/bin/sh\ncase "$*" in *fixture-user*|*fixture-session*|*sessionid=*|*endTime=*|*bRef=*) exit 7;; esac\nexec "' + curl + '" "$@"\n', { mode: 448 });
    var source = { kind: 'enigma2', server: server, user: FIXTURE_LOGIN, pass: FIXTURE_PASS };
    var first, keys, channels;
    function worker(name, job, cb) { runWorker(dir, name, job, source, client, cb); }

    function denied(next) {
      runWorker(dir, 'denied', { type: 'playlist' },
        { kind: 'enigma2', server: server, user: FIXTURE_LOGIN, pass: 'incorrect' }, client, function (reply) {
          assert.strictEqual(reply.result.error.code, 'login');
          assert.deepEqual(hits.splice(0), ['/api/getservices']);
          next();
        });
    }
    function playlist(next) {
      worker('first', { type: 'playlist' }, function (reply) {
        first = reply.tmp;
        assert.strictEqual(reply.result.channels, 3);
        assert.deepEqual(hits.splice(0), ['/api/getservices', '/web/session', '/web/getservices', '/web/getservices', '/web/services.m3u', '/web/services.m3u']);
        var metaText = read(first, 'meta.json'), meta = JSON.parse(metaText);
        assert.strictEqual(meta.webif, 'dmm');
        assert.strictEqual(meta.webifServer, server);
        assert.deepEqual(meta.radioGroups, ['Orbit Radio']);
        assert.strictEqual(metaText.indexOf(FIXTURE_SESSION), -1);
        assert.strictEqual(metaText.indexOf('sessionid'), -1);
        var rows = read(first, 'index.tsv').trim().split('\n').map(function (line) { return line.split('\t'); });
        keys = rows.map(function (row) { return row[0]; });
        assert.deepEqual(rows.map(function (row) { return row[2]; }), ['Orbit & Sky', 'Fiction Cinema', 'Orbit FM']);
        var urls = read(first, 'urls.tsv');
        assert.ok(urls.indexOf('http://127.0.0.1:8001/' + ORBIT + '\n') !== -1);
        assert.strictEqual(urls.indexOf('fixture-session'), -1);
        assert.deepEqual(rows.map(function (row) { return row[3]; }), ['1', '2', '1']);
        next();
      });
    }
    function select(next) {
      worker('selection', { type: 'select', snap: first, keys: keys.map(function (key) { return { key: key }; }) }, function (reply) {
        assert.strictEqual(reply.result.found, 3);
        channels = JSON.parse(read(reply.tmp, 'added.json')).channels;
        assert.ok(channels[keys[0]].logo);
        assert.strictEqual(channels[keys[1]].logo, null);
        assert.strictEqual(channels[keys[2]].logo, null);
        assert.strictEqual(channels[keys[2]].radio, true);
        assert.deepEqual(hits.splice(0), ['/file', '/file', '/file']);
        next();
      });
    }
    function foreignPicon(next) {
      var index = path.join(first, 'index.tsv');
      var original = read(first, 'index.tsv');
      fs.writeFileSync(index, original.replace(server + dmm.piconPath(ORBIT), other + dmm.piconPath(ORBIT)));
      worker('foreign-picon', { type: 'select', snap: first, keys: [{ key: keys[0] }] }, function (reply) {
        var channel = JSON.parse(read(reply.tmp, 'added.json')).channels[keys[0]];
        assert.strictEqual(channel.logo, null);
        assert.strictEqual(foreignHits, 0);
        assert.deepEqual(hits.splice(0), []);
        fs.writeFileSync(index, original);
        next();
      });
    }
    function guide(next) {
      var wanted = keys.slice(0, 2).map(function (key) { return { key: key, epgId: channels[key].epgId, group: channels[key].group }; });
      worker('epg', { type: 'epg', channels: wanted }, function (reply) {
        assert.strictEqual(reply.result.channels, 2);
        assert.strictEqual(reply.result.events, 3);
        assert.deepEqual(hits.splice(0), ['/api/getservices', '/web/session', '/web/getservices', '/web/getservices', '/web/epgmulti', '/web/session', '/web/epgmulti']);
        var schedule = new pack.Reader(path.join(reply.tmp, 'schedule'));
        var now = JSON.parse(read(reply.tmp, 'nownext.json')).ch;
        assert.strictEqual(now[keys[0]].length, 2, 'interleaved events stay with their service');
        function desc(key) {
          var day = new Date(now[key][0][0]).toISOString().slice(0, 10).replace(/-/g, '');
          return JSON.parse(schedule.get(key)[day])[0][3];
        }
        assert.strictEqual(desc(keys[0]), 'Tonight in the observatory.');
        assert.strictEqual(desc(keys[1]), 'Short description.');
        next();
      });
    }
    function refreshPlaylist(next) {
      worker('updated', { type: 'playlist', prev: first }, function (reply) {
        assert.strictEqual(reply.result.channels, 3);
        assert.ok(read(reply.tmp, 'index.tsv').indexOf(keys[0] + '\tOrbit & Sky\tRenamed Orbit') !== -1);
        assert.ok(read(reply.tmp, 'urls.tsv').indexOf(keys[0] + '\thttp://127.0.0.1:9001/' + ORBIT) !== -1);
        assert.strictEqual(hits.splice(0)[0], '/api/getservices');
        next();
      });
    }
    function twiceRejected(next) {
      rejectSessions = true;
      worker('rejected', { type: 'playlist' }, function (reply) {
        assert.strictEqual(reply.result.error.status, 412);
        assert.deepEqual(hits.splice(0), ['/api/getservices', '/web/session', '/web/getservices', '/web/session', '/web/getservices']);
        next();
      });
    }
    function redirected(next) {
      redirectPost = true;
      worker('redirected', { type: 'playlist' }, function (reply) {
        assert.strictEqual(reply.result.error.status, 307);
        assert.deepEqual(hits, ['/api/getservices', '/web/session', '/web/getservices']);
        assert.strictEqual(foreignHits, 0);
        next();
      });
    }
    var steps = [denied, playlist, select, foreignPicon, guide, refreshPlaylist, twiceRejected, redirected];
    (function next() {
      if (steps.length) return steps.shift()(next);
      receiver.close();
      foreign.close();
      removeTree(dir);
      console.log('  ✓ DMM stand-in with Basic login, session retry, stable keys, picons, EPG and blocked redirects');
    })();
  }
}

parserTests();
if (process.argv.indexOf('--parser-only') === -1) largeGuideTest(integrationTests);
