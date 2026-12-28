/**
 * test/test-iptv-enigma2.js - an Enigma2 receiver as an IPTV source,
 * end to end: the server module starting real worker processes that download
 * from a local stand-in for the receiver's OpenWebif through curl
 *
 * @slow: started first by run-all.js, which runs a few suites at a time.
 */

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var urlLib = require('url');
var tsaudio = require('../server/lib/iptv-tsaudio');
var worker = require('../server/lib/iptv-worker');
var toBuffer = require('../server/lib/util').toBuffer;

console.log('Running test-iptv-enigma2.js ...');

var CURL = ['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl'].filter(function (c) { return fs.existsSync(c); })[0];
if (!CURL) {
  console.log('  - skipped: no curl to download with');
  console.log('ALL test-iptv-enigma2.js assertions passed!\n');
  process.exit(0);
}

var stateDir = path.join(os.tmpdir(), 'iptv-e2-test-' + process.pid + '-' + Date.now());
fs.mkdirSync(stateDir);

// ---------------------------------------------------------------- a receiver

var PNG = toBuffer('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGP8z8DwnwEPYMIjBwBTZgH/2EydfwAAAABJRU5ErkJggg==', 'base64');
var USER = 'root', PASS = 'canary-pass';
var POLSKIE = '1:7:1:0:0:0:0:0:0:0:FROM BOUQUET "userbouquet.pl.tv" ORDER BY bouquet';
var SPORT = '1:7:1:0:0:0:0:0:0:0:FROM BOUQUET "userbouquet.sport.tv" ORDER BY bouquet';
// A radio bouquet: OpenWebif names it 1:7:1 like a TV one, its services are radio (1:0:2:).
var RADIO = '1:7:1:0:0:0:0:0:0:0:FROM BOUQUET "userbouquet.radio.radio" ORDER BY bouquet';
var RMF = '1:0:2:1C98:1CE8:71:82AF9C:0:0:0:';
var TVP_HD = '1:0:1:1138:2AF8:13E:820000:0:0:0:';
var TVN = '1:0:1:2B1:3E8:13E:820000:0:0:0:';
var SPORT_ONE = '1:0:1:3390:2BC0:71:820000:0:0:0:';
var hits = { m3u: [], m3uAt: [], epg: [], noLogin: 0, zap: [], about: 0 };
var tuners = [];

function decodeRef(u) {
  var m = /[?&]bRef=([^&]*)/.exec(u);
  return m ? decodeURIComponent(m[1]) : '';
}

// The tuner's stream port: a transport stream behind the same login, and what it was asked for.
var streamHits = [];
var sessions = 0;
/*
 * TVP HD as a receiver streams it: the PAT names its program (the service ID,
 * 0x1138), whose PMT lists Polish in MPEG audio and English in AC-3.
 */
var PMT_PID = 0x100, VIDEO_PID = 0x101, POL_PID = 0x102, ENG_PID = 0x103, TTX_PID = 0x104;
function tsPacket(pid, start, cc, payload) {
  var b = toBuffer(new Array(189).join('\u00ff'), 'binary');
  b[0] = 0x47;
  b[1] = (start ? 0x40 : 0) | (pid >> 8);
  b[2] = pid & 0xff;
  b[3] = 0x10 | (cc & 15);
  for (var i = 0; i < payload.length; i++) b[4 + i] = payload[i];
  return b;
}
function tsSection(body) {
  var bytes = body.slice(), length = bytes.length - 3 + 4;
  bytes[1] = 0xb0 | (length >> 8);
  bytes[2] = length & 0xff;
  var b = toBuffer(String.fromCharCode.apply(null, bytes.concat([0, 0, 0, 0])), 'binary');
  b.writeUInt32BE(tsaudio.crc32(b, 0, b.length - 4), b.length - 4);
  return [0].concat(Array.prototype.slice.call(b));
}
function audioEs(type, pid, lang, extra) {
  var d = [0x0a, 4, lang.charCodeAt(0), lang.charCodeAt(1), lang.charCodeAt(2), 0].concat(extra || []);
  return [type, 0xe0 | (pid >> 8), pid & 0xff, 0xf0, d.length].concat(d);
}
var TS_PACKETS = [
  tsPacket(0, true, 0, tsSection([0, 0, 0, 0, 1, 0xc1, 0, 0, 0, 0, 0xe0, 0x10, 0x11, 0x38, 0xe0 | (PMT_PID >> 8), PMT_PID & 0xff])),
  tsPacket(PMT_PID, true, 0, tsSection([2, 0, 0, 0x11, 0x38, 0xc1, 0, 0, 0xe0 | (VIDEO_PID >> 8), VIDEO_PID & 0xff, 0xf0, 0,
    0x1b, 0xe0 | (VIDEO_PID >> 8), VIDEO_PID & 0xff, 0xf0, 0].concat(audioEs(0x03, POL_PID, 'pol'), audioEs(0x06, ENG_PID, 'eng', [0x6a, 1, 0]),
    // Teletext with Polish subtitles on page 777.
    [0x06, 0xe0 | (TTX_PID >> 8), TTX_PID & 0xff, 0xf0, 7, 0x56, 5, 0x70, 0x6f, 0x6c, (2 << 3) | 7, 0x77])))
];
for (var n = 0; n < 12; n++) TS_PACKETS.push(tsPacket(VIDEO_PID, !n, n, [1]), tsPacket(POL_PID, !n, n, [2]), tsPacket(ENG_PID, !n, n, [3]));
var TS_BYTES = Buffer.concat(TS_PACKETS);
function pidCount(buf, pid) {
  var n = 0;
  for (var i = 0; i + 188 <= buf.length; i += 188) if ((((buf[i + 1] & 0x1f) << 8) | buf[i + 2]) === pid) n++;
  return n;
}
var streamer = http.createServer(function (req, res) {
  var auth = /^Basic (.+)$/.exec(req.headers.authorization || '');
  streamHits.push({ path: req.url, auth: !!auth });
  if (!auth || toBuffer(auth[1], 'base64').toString('utf8') !== USER + ':' + PASS) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="streaming"' });
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': 'video/MP2T' });
  if (req.url === '/' + RMF) {
    res.write(RADIO_BYTES);
    return liveStreams.push(res);
  }
  // A null packet alone: a relay that has not read the channel's PMT.
  if (silentStreams) {
    var nul = toBuffer('47' + '1fff10' + new Array(185).join('ff'), 'hex');
    res.write(nul);
    return silentStreams.push(res);
  }
  // Held open, as a live channel is, until the test has read what the relay learnt from it.
  res.write(TS_BYTES);
  liveStreams.push(res);
});
var liveStreams = [], silentStreams = null;
var streamBase = '';

// RMF FM as the receiver streams it: its program (the service ID, 0x1C98) with MPEG audio and no video.
var RADIO_PMT = 0x56, RADIO_AUDIO = 0x2d6;
var RADIO_PACKETS = [
  tsPacket(0, true, 0, tsSection([0, 0, 0, 0, 1, 0xc1, 0, 0, 0x1c, 0x98, 0xe0 | (RADIO_PMT >> 8), RADIO_PMT & 0xff])),
  tsPacket(RADIO_PMT, true, 0, tsSection([2, 0, 0, 0x1c, 0x98, 0xc1, 0, 0, 0xe0 | (RADIO_AUDIO >> 8), RADIO_AUDIO & 0xff, 0xf0, 0,
    0x03, 0xe0 | (RADIO_AUDIO >> 8), RADIO_AUDIO & 0xff, 0xf0, 0])),
  // A PES start: its header (with a PTS) taken off, the rest is sound; then a packet of sound alone.
  tsPacket(RADIO_AUDIO, true, 0, [0, 0, 1, 0xc0, 0, 0, 0x80, 0x80, 5, 0x21, 0, 1, 0, 1, 0x41, 0x41]),
  tsPacket(RADIO_AUDIO, false, 1, [0x42, 0x42])
];
var RADIO_BYTES = Buffer.concat(RADIO_PACKETS);

/*
 * The tuner's encoder on its transcoding port:
 * the channel as program 1, whatever its service ID, with H.264 and one AAC
 * track, and no login asked.
 */
var ENC_PMT = 0x55, ENC_VIDEO = 0x11, ENC_AAC = 0x12;
var ENC_PACKETS = [
  tsPacket(0, true, 0, tsSection([0, 0, 0, 0, 1, 0xc1, 0, 0, 0, 0, 0xe0, 0x10, 0, 1, 0xe0, ENC_PMT])),
  tsPacket(ENC_PMT, true, 0, tsSection([2, 0, 0, 0, 1, 0xc1, 0, 0, 0xe0, ENC_VIDEO, 0xf0, 0,
    0x1b, 0xe0, ENC_VIDEO, 0xf0, 0, 0x0f, 0xe0, ENC_AAC, 0xf0, 0]))
];
for (var e = 0; e < 8; e++) ENC_PACKETS.push(tsPacket(ENC_VIDEO, !e, e, [1]), tsPacket(ENC_AAC, !e, e, [2]));
var ENC_BYTES = Buffer.concat(ENC_PACKETS);
var encoderHits = [], encoderOn = null;
var encoder = http.createServer(function (req, res) {
  encoderHits.push(req.url);
  // One stream at a time, as the receiver's encoder: a new request takes it from the one before.
  if (encoderOn && !encoderOn.finished) encoderOn.destroy();
  encoderOn = res;
  res.writeHead(200, { 'Content-Type': 'video/mpeg' });
  res.write(ENC_BYTES);
  liveStreams.push(res);
});

var webtvHls = false, aboutTranscoding = true;
var receiver = http.createServer(function (req, res) {
  var base = 'http://127.0.0.1:' + receiver.address().port;
  var u = req.url;
  var auth = /^Basic (.+)$/.exec(req.headers.authorization || '');
  var ok = auth && toBuffer(auth[1], 'base64').toString('utf8') === USER + ':' + PASS;
  if (!ok) {
    hits.noLogin++;
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="OpenWebif"' });
    return res.end('<html>401</html>');
  }
  // OpenWebif's WebTV page: the HLS server's address in its player setup, empty while it is off.
  if (u === '/ajax/webtv') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end('<script>playerObj.setup(\'\', \'8001\', \'' + (webtvHls ? 'http://127.0.0.1:8090/stream.m3u8' : '') + '\', {"x": "y"});</script>');
  }
  if (/^\/api\/getservices\?sRef=/.test(u)) {
    // The radio bouquets, under the radio root.
    res.writeHead(200, { 'Content-Type': 'application/json' });
    var root = decodeURIComponent(u.split('sRef=')[1]);
    return res.end(JSON.stringify({ result: true, services: root.indexOf('"bouquets.radio"') !== -1 ? [
      { servicename: 'Box - Radio channels', servicereference: RADIO }
    ] : [] }));
  }
  if (u === '/api/getservices') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ result: true, services: [
      { servicename: 'Polskie', servicereference: POLSKIE },
      { servicename: 'Sport', servicereference: SPORT },
      { servicename: 'Not a bouquet', servicereference: TVP_HD }
    ] }));
  }
  if (/^\/web\/services\.m3u/.test(u)) {
    var ref = decodeRef(u);
    hits.m3u.push(ref);
    hits.m3uAt.push(Date.now());
    res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl' });
    if (ref === POLSKIE) {
      // A receiver with a login names a new session in the addresses of each read.
      var session = function (u) { return u.replace('://', '://-sid:token' + (++sessions) + '@'); };
      return res.end('#EXTM3U \n' +
        '#EXTVLCOPT:http-reconnect=true\n#EXTINF:-1 tvg-chno="4408" tvg-logo="' + session(base) + '/picon/tvp hd.png" tvg-id="' + TVP_HD + '",TVP HD\n#EXTVLCOPT:program=4408\n' + session(streamBase) + '/' + TVP_HD + '\n' +
        '#EXTINF:-1 tvg-id="1:64:1:0:0:0:0:0:0:0:",--- News ---\n' + streamBase + '/1:64:1:0:0:0:0:0:0:0:\n' +
        '#EXTINF:-1 tvg-id="' + TVN + '" tvg-logo="' + base + '/picon/tvn.png",TVN\n' + streamBase + '/' + TVN + '\n');
    }
    if (ref === RADIO) return res.end('#EXTM3U \n#EXTINF:-1 tvg-id="' + RMF + '",RMF FM\n' + streamBase + '/' + RMF + '\n');
    return res.end('#EXTM3U \n#EXTINF:-1 tvg-id="' + SPORT_ONE + '" tvg-logo="' + base + '/picon/sport one.png",Sport One\n' + streamBase + '/' + SPORT_ONE + '\n');
  }
  if (/^\/picon\//.test(u)) {
    if (decodeURIComponent(u) !== '/picon/tvp hd.png') { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'image/png' });
    return res.end(PNG);
  }
  if (u === '/api/about') {
    hits.about++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ info: { tuners: tuners, streams: [], transcoding: aboutTranscoding } }));
  }
  if (/^\/api\/zap/.test(u)) {
    hits.zap.push(decodeURIComponent(/[?&]sRef=([^&]*)/.exec(u)[1]));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ result: true, message: 'zapped' }));
  }
  if (/^\/api\/epgmulti/.test(u)) {
    hits.epg.push(decodeRef(u));
    var now = Math.floor(Date.now() / 1000), events = [];
    function ev(sref, name, id, from, minutes, title) {
      events.push({ id: String(id), begin_timestamp: String(now + from), duration_sec: String(minutes * 60), title: title,
        shortdesc: '', longdesc: 'About ' + title, sref: sref, sname: name, now_timestamp: String(now) });
    }
    if (decodeRef(u) === POLSKIE) {
      // Grouped by channel, as the receiver answers; TVN has none; a service not asked for comes first.
      ev('1:0:1:9999:1:1:820000:0:0:0:', 'Other', 1, -600, 60, 'Not in the lineup');
      ev(TVP_HD, 'TVP HD', 9, -5400, 60, 'Earlier News');
      ev(TVP_HD, 'TVP HD', 10, -1800, 60, 'Evening News');
      // OpenWebif HTML-escapes titles and descriptions.
      ev(TVP_HD, 'TVP HD', 11, 1800, 90, 'Late Film: &quot;Sundown&quot; &amp; More');
      ev(TVP_HD, 'TVP HD', 12, 6 * 86400, 60, 'Week Ahead');
      ev(TVP_HD, 'TVP HD', 13, 9 * 86400, 60, 'Too Far Ahead');
    } else {
      ev(SPORT_ONE, 'Sport One', 20, -900, 120, 'Live Match');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ events: events, result: true }));
  }
  res.writeHead(404);
  res.end();
});

// ---------------------------------------------------------------- helpers

var iptv = require('../server/lib/iptv');
var changes = 0;

function wait(test, cb, ms) {
  var until = Date.now() + (ms || 20000);
  (function poll() {
    if (test()) return cb();
    if (Date.now() > until) throw new Error('timed out waiting');
    setTimeout(poll, 50);
  })();
}

function playlistOf(id) {
  var list = iptv.status().playlists;
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

function idle() {
  var st = iptv._state();
  return !st.running.background && !st.queue.length;
}

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
function run(i) {
  if (i >= steps.length) return finish();
  steps[i].fn(function () {
    console.log('  ✓ ' + steps[i].name);
    run(i + 1);
  });
}

function rmTree(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory()) fs.readdirSync(p).forEach(function (n) { rmTree(path.join(p, n)); });
  try { if (st.isDirectory()) fs.rmdirSync(p); else fs.unlinkSync(p); } catch (e) {}
}

function finish() {
  iptv.stop();
  receiver.close();
  streamer.close();
  encoder.close();
  try { relayServer.close(); } catch (e) {}
  rmTree(stateDir);
  console.log('ALL test-iptv-enigma2.js assertions passed!\n');
  process.exit(0);
}

function utcDay(ms) {
  var d = new Date(ms), p = function (n) { return (n < 10 ? '0' : '') + n; };
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate());
}

// ---------------------------------------------------------------- steps

var pl = null, address = null, tvp = null;

step('a wrong login is refused as a login, and the receiver is asked nothing else', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'enigma2', server: address, user: USER, pass: 'wrong' }, function (r) {
    assert.equal(r.ok, true);
    wait(function () { var p = playlistOf(r.id); return p && p.loginRefused; }, function () {
      var p = playlistOf(r.id);
      assert.equal(p.error.code, 'login');
      assert.deepEqual(hits.m3u, [], 'no bouquet was read');
      iptv.playlistsAction({ action: 'remove', id: r.id }, function () { done(); });
    });
  });
});

step('a receiver with a login is read: its bouquets are the groups, a bare host:port is enough', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'enigma2', server: address, user: USER, pass: PASS }, function (r) {
    assert.equal(r.ok, true);
    pl = r.id;
    wait(function () { var p = playlistOf(pl); return p && p.ready && idle(); }, function () {
      var p = playlistOf(pl);
      assert.equal(p.kind, 'enigma2');
      assert.equal(p.host, '127.0.0.1');
      // TVP HD and TVN, Sport One, and RMF FM on the radio: the marker is no channel, and a service that is no bouquet is not one.
      assert.equal(p.channels, 4);
      assert.equal(p.groups, 3);
      assert.deepEqual(hits.m3u.sort(), [POLSKIE, SPORT, RADIO].sort(), 'each bouquet read once, the radio ones too');
      hits.m3uAt.slice(1).forEach(function (at, i) {
        assert.ok(at - hits.m3uAt[i] >= 450, 'half a second between requests, so the receiver is not flooded');
      });
      // The pause is checked: the steps after this one do without it.
      iptv.init({ requestGapMs: 20 });
      assert.equal(fs.statSync(path.join(stateDir, 'iptv', 'config.json')).mode & 511, 384, 'its login is in a 0600 file');
      done();
    });
  });
});

step('no reply carries the address, user or password', function (done) {
  var text = JSON.stringify([iptv.status(), iptv.rowItems(), iptv.rowStatus(), iptv.nowNext(), iptv.lineup()]);
  assert.ok(text.indexOf(PASS) === -1 && text.indexOf('root') === -1 && text.indexOf(address) === -1);
  iptv.groups(pl, function (g) {
    assert.deepEqual(g.groups.map(function (x) { return x.name + ' / ' + x.band; }).sort(), ['Box Radio / radio', 'Polskie / tv', 'Sport / tv'],
      'the radio bouquets apart from the TV ones, named for their provider and Radio');
    assert.ok(JSON.stringify(g).indexOf(PASS) === -1);
    done();
  });
});

step('a channel numbered in its bouquet, with the receiver\'s stream URL and a picon fetched behind the login', function (done) {
  iptv.search(pl, 'tvp', '', function (s) {
    var c = s.channels[0];
    assert.equal(c.name, 'TVP HD');
    tvp = c;
    iptv.setSelection({ action: 'add', channels: [{ pl: pl, key: c.key, name: c.name, group: c.group }] }, function (r) {
      assert.equal(r.ok, true);
      wait(function () { return idle() && iptv.rowItems().length === 1 && /^\/api\/iptv\/logo\?/.test(iptv.rowItems()[0].logo || ''); }, function () {
        var item = iptv.rowItems()[0];
        var logoId = /id=([0-9a-f]+)/.exec(item.logo)[1];
        assert.ok(iptv.logoPath(pl, logoId), 'the picon was fetched with the login and kept');
        assert.equal(iptv.streamUrl(pl, c.key).url, streamBase + '/' + TVP_HD);
        done();
      });
    });
  });
});

step('the receiver\'s guide for the lineup: each channel by its service reference, a week ahead and no further', function (done) {
  wait(function () { return iptv.nowNext().guide[pl + ':' + tvp.key]; }, function () {
    var nn = iptv.nowNext().guide[pl + ':' + tvp.key];
    var plHome = fs.readdirSync(path.join(stateDir, 'iptv', pl)).filter(function (n) { return /^guide-/.test(n); })[0];
    var guide = path.join(stateDir, 'iptv', pl, plHome);
    var cached = JSON.parse(fs.readFileSync(path.join(guide, 'nownext.json'), 'utf8'));
    assert.equal(cached.ch[tvp.key][0][2], 'Earlier News');
    assert.equal(nn[0].title, 'Evening News');
    assert.equal(nn[1].title, 'Late Film: "Sundown" & More', 'the receiver\'s HTML escapes are undone');
    assert.deepEqual(hits.epg, [POLSKIE], 'one read, of the bouquet the lineup has a channel in');
    var today = JSON.parse(iptv.schedule(pl, tvp.key, utcDay(Date.now() + 1800000)));
    assert.ok(today.some(function (p) { return p[3] === 'About Late Film: "Sundown" & More'; }), 'and in the description');
    var week = utcDay(Date.now() + 6 * 86400000);
    var ahead = iptv.schedule(pl, tvp.key, week);
    assert.ok(ahead, 'a day six days ahead is in the grid');
    assert.ok(JSON.parse(ahead).some(function (p) { return p[2] === 'Week Ahead'; }));
    assert.strictEqual(iptv.schedule(pl, tvp.key, utcDay(Date.now() + 9 * 86400000)), null, 'nothing past the week');
    done();
  });
});

step('a channel the receiver has no guide for does not break the others', function (done) {
  iptv.search(pl, 'tvn', '', function (s) {
    var c = s.channels[0];
    assert.equal(c.name, 'TVN');
    iptv.setSelection({ action: 'add', channels: [{ pl: pl, key: c.key, name: c.name, group: c.group }] }, function (r) {
      assert.equal(r.ok, true);
      wait(function () { return idle() && iptv.rowItems().length === 2; }, function () {
        assert.ok(iptv.nowNext().guide[pl + ':' + tvp.key], 'the other keeps its programmes');
        assert.ok(!iptv.nowNext().guide[pl + ':' + c.key], 'TVN has none');
        done();
      });
    });
  });
});

function playOnce(cb) {
  var zaps = hits.zap.length;
  iptv.playUrl(pl, tvp.key, false, function (stream) {
    assert.ok(/^\/api\/iptv\/relay\?pl=/.test(stream.url), 'a tuner\'s channel plays through the relay');
    cb(hits.zap.length - zaps);
  });
}

step('a busy tuner is left alone unless the owner allows moving it', function (done) {
  tuners = [{ name: 'Tuner A', rec: '', live: 'TVN', stream: '' }];
  playOnce(function (zaps) {
    assert.equal(zaps, 0, 'takeOver is off by default');
    assert.equal(playlistOf(pl).takeOver, false);
    iptv.playlistsAction({ action: 'edit', id: pl, takeOver: true }, function (r) {
      assert.equal(r.ok, true);
      wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.takeOver === true; }, function () { done(); });
    });
  });
});

step('with it on, the only tuner showing live TV is moved to the channel', function (done) {
  tuners = [{ name: 'Tuner A', rec: '', live: 'TVN', stream: '' }];
  playOnce(function (zaps) {
    assert.equal(zaps, 1);
    assert.equal(hits.zap[hits.zap.length - 1], TVP_HD);
    done();
  });
});

step('a free tuner is used as it is, and a recording or another stream is never moved', function (done) {
  tuners = [{ name: 'Tuner A', rec: '', live: 'TVN', stream: '' }, { name: 'Tuner B', rec: '', live: '', stream: '' }];
  playOnce(function (free) {
    assert.equal(free, 0, 'a free tuner');
    tuners = [{ name: 'Tuner A', rec: 'Film', live: 'Film', stream: '' }];
    playOnce(function (rec) {
      assert.equal(rec, 0, 'a recording');
      tuners = [{ name: 'Tuner A', rec: '', live: '', stream: '192.168.1.5' }];
      playOnce(function (other) {
        assert.equal(other, 0, 'another stream');
        done();
      });
    });
  });
});

var relayServer = http.createServer(function (req, res) {
  var q = urlLib.parse(req.url, true).query;
  iptv.relay(String(q.pl || ''), String(q.key || ''), req, res, String(q.as || ''), iptv.soundPick({ audio: q.audio, lang: q.lang }));
});
/*
 * cb(status, body, open): open is what the relay knew while the channel
 * played ({ tracks, subs } for page 777, noPage for 999), and by the time cb runs the
 * channel's stream has ended and the relay has let it go.
 */
function viaRelay(cb, extra) {
  var path = '/api/iptv/relay?pl=' + encodeURIComponent(pl) + '&key=' + encodeURIComponent(tvp.key) + (extra || '');
  http.get({ host: '127.0.0.1', port: relayServer.address().port, path: path, agent: false }, function (res) {
    var chunks = [], open = null;
    res.on('data', function (c) { chunks.push(c); });
    res.on('end', function () {
      wait(function () { return iptv.tracks(pl, tvp.key) === null; }, function () {
        assert.strictEqual(iptv.subtitles(pl, tvp.key, '777', 0), null, 'its cues let go with it');
        cb(res.statusCode, Buffer.concat(chunks), open);
      });
    });
    if (res.statusCode !== 200) return;
    wait(function () { return liveStreams.length && iptv.tracks(pl, tvp.key) !== null; }, function () {
      open = { tracks: iptv.tracks(pl, tvp.key), subs: iptv.subtitles(pl, tvp.key, '777', 0), noPage: iptv.subtitles(pl, tvp.key, '999', 0) };
      liveStreams.shift().end();
    });
  });
}

step('the relay asks the tuner without the login, and again with the saved one once refused', function (done) {
  assert.deepEqual([playlistOf(pl).login, playlistOf(pl).user, playlistOf(pl).pass], [true, undefined, undefined], 'that a login is saved, never the login');
  relayServer.listen(0, '127.0.0.1', function () {
    var before = streamHits.length;
    viaRelay(function (status) {
      assert.equal(status, 200);
      assert.deepEqual(streamHits.slice(before), [{ path: '/' + TVP_HD, auth: false }, { path: '/' + TVP_HD, auth: true }]);
      done();
    });
  });
});

step('with Always, a tuner\'s channel records from Pause, over the relay already open', function (done) {
  var at = pl + ':' + tvp.key, ask = { action: 'start', attempt: 'tuner', pl: pl, key: tvp.key };
  assert.ok(iptv.setTimeshift({ mode: 'always' }).ok);
  iptv.lease(true, true, true, false, at);
  iptv.playUrl(pl, tvp.key, true, function (stream) {
    assert.ok(stream.pauseOnDemand && !stream.timeshift);
    var live = http.get({ host: '127.0.0.1', port: relayServer.address().port, path: stream.url, agent: false }, function (res) {
      res.once('data', function () {
        iptv.pauseLive(ask, function (r) {
          // No USB stick here: it got as far as recording, from the relay.
          assert.equal(r.error, 'no-recording');
          live.abort();
          liveStreams.splice(0).forEach(function (l) { l.end(); });
          assert.ok(iptv.setTimeshift({ mode: 'off' }).ok);
          iptv.lease(false, true, true, false, at);
          wait(function () { return iptv.tracks(pl, tvp.key) === null; }, function () { done(); });
        });
      });
      liveStreams[liveStreams.length - 1].write(TS_BYTES);
    });
  });
});

step('a tuner moved to another address needs its login again, or none', function (done) {
  iptv.playlistsAction({ action: 'edit', id: pl, server: '192.0.2.9' }, function (r) {
    assert.deepEqual(r, { ok: false, error: 'login' });
    done();
  });
});

step('a login switched on with none saved or given is refused', function (done) {
  iptv.playlistsAction({ action: 'edit', id: pl, noLogin: true, login: true }, function (r) {
    assert.deepEqual(r, { ok: false, error: 'login' });
    done();
  });
});

step('from then on Home is given the relay and the tuner is asked with the login at once', function (done) {
  var before = streamHits.length;
  iptv.playUrl(pl, tvp.key, true, function (stream) {
    assert.ok(/^\/api\/iptv\/relay\?pl=/.test(stream.url), 'the relay, not the tuner\'s address');
    assert.equal(stream.format, 'ts');
    assert.ok(stream.url.indexOf('127.0.0.1') === -1 && stream.url.indexOf(PASS) === -1);
    viaRelay(function (status, body, open) {
      assert.equal(status, 200);
      assert.equal(body.toString('hex'), TS_BYTES.toString('hex'), 'nothing chosen, the stream as it came');
      assert.deepEqual(streamHits.slice(before), [{ path: '/' + TVP_HD, auth: true }]);
      var t = open.tracks;
      assert.deepEqual(t.audio.map(function (a) { return a.lang + ' ' + a.codec; }), ['pol MPEG', 'eng AC-3'], 'its sound tracks, from the PMT of its program');
      assert.equal(t.chosen, -1);
      assert.deepEqual(t.text, [{ page: '777', lang: 'pol', hoh: false }], 'its teletext subtitle pages');
      assert.deepEqual(open.subs.cues, [], 'none sent yet');
      assert.strictEqual(open.noPage, null, 'a page the channel lacks');
      done();
    });
  });
});

step('a second relay of the channel closed before its PMT leaves the first one\'s subtitles', function (done) {
  var path = '/api/iptv/relay?pl=' + encodeURIComponent(pl) + '&key=' + encodeURIComponent(tvp.key);
  var port = relayServer.address().port;
  http.get({ host: '127.0.0.1', port: port, path: path, agent: false }, function (first) {
    first.resume();
    wait(function () { return liveStreams.length && iptv.subtitles(pl, tvp.key, '777', 0) !== null; }, function () {
      var run = iptv.subtitles(pl, tvp.key, '777', 0).run;
      silentStreams = [];
      var second = http.get({ host: '127.0.0.1', port: port, path: path, agent: false }, function (res) {
        assert.equal(res.statusCode, 200);
        assert.equal(iptv.subtitles(pl, tvp.key, '777', 0).run, run, 'the one playing, while the second has no PMT');
        second.abort();
        wait(function () { return silentStreams.length === 0 || silentStreams[0].finished || silentStreams[0].connection.destroyed; }, function () {
          setTimeout(function () {
            assert.equal(iptv.subtitles(pl, tvp.key, '777', 0).run, run, 'and once it has gone');
            silentStreams.forEach(function (r) { r.end(); });
            silentStreams = null;
            first.on('end', function () {
              wait(function () { return iptv.subtitles(pl, tvp.key, '777', 0) === null; }, function () { done(); });
            });
            liveStreams.shift().end();
          }, 100);
        });
      });
      second.on('error', function () {});
    });
  });
});

step('a sound track asked for by language or PID is the only one the relay passes on', function (done) {
  iptv.playUrl(pl, tvp.key, true, function (stream) {
    assert.ok(/&lang=eng$/.test(stream.url), 'the language goes on in the relay\'s address');
    assert.equal(stream.tracks, 'relay');
    viaRelay(function (status, body, open) {
      assert.equal(status, 200);
      assert.equal(pidCount(body, POL_PID), 0, 'Polish dropped');
      assert.equal(pidCount(body, ENG_PID), 12);
      assert.equal(open.tracks.chosen, ENG_PID);
      viaRelay(function (status2, body2, open2) {
        assert.equal(pidCount(body2, ENG_PID), 0, 'English dropped');
        assert.equal(pidCount(body2, POL_PID), 12);
        assert.equal(open2.tracks.chosen, POL_PID);
        done();
      }, '&audio=' + POL_PID);
    }, '&lang=eng');
  }, '', { lang: 'ENG' });
});

step('a refused login on the stream port is a 502, and the password is not stuck to it', function (done) {
  iptv.playlistsAction({ action: 'edit', id: pl, pass: 'wrong' }, function (r) {
    assert.equal(r.ok, true);
    viaRelay(function (status) {
      assert.equal(status, 502);
      iptv.playlistsAction({ action: 'edit', id: pl, pass: PASS }, function (r2) {
        assert.equal(r2.ok, true);
        wait(function () { var p = playlistOf(pl); return idle() && p.ready && !p.loginRefused; }, function () {
          // Read again with a new session in every address: the channel keeps its key.
          iptv.search(pl, 'tvp', '', function (s) {
            assert.equal(s.channels[0].key, tvp.key);
            done();
          });
        });
      });
    });
  });
});

step('a stream port set on the tuner replaces the one in every channel\'s URL', function (done) {
  iptv.playlistsAction({ action: 'edit', id: pl, streamPort: '8002' }, function (r) {
    assert.equal(r.ok, true);
    wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.streamPort === 8002; }, function () {
      assert.equal(iptv.streamUrl(pl, tvp.key).url, streamBase.replace(/:\d+$/, ':8002') + '/' + TVP_HD);
      iptv.playlistsAction({ action: 'edit', id: pl, streamPort: '' }, function (r2) {
        assert.equal(r2.ok, true);
        wait(function () { var p2 = playlistOf(pl); return idle() && p2.ready && p2.streamPort === 0; }, function () {
          assert.equal(iptv.streamUrl(pl, tvp.key).url, streamBase + '/' + TVP_HD, 'cleared, the tuner\'s own port is used again');
          done();
        });
      });
    });
  });
});

step('a stream port out of range is refused when added or edited', function (done) {
  iptv.playlistsAction({ action: 'edit', id: pl, streamPort: '0' }, function (r) {
    assert.deepEqual([r.ok, r.error], [false, 'streamPort']);
    iptv.playlistsAction({ action: 'edit', id: pl, streamPort: '70000' }, function (r2) {
      assert.deepEqual([r2.ok, r2.error], [false, 'streamPort']);
      iptv.playlistsAction({ action: 'edit', id: pl, streamPort: '8002abc' }, function (r3) {
        assert.deepEqual([r3.ok, r3.error], [false, 'streamPort'], 'only a whole number is a port');
        done();
      });
    });
  });
});

step('the tuner\'s HLS is read from its OpenWebif\'s WebTV page', function (done) {
  var page = function (base) { return '<script>playerObj.setup(\'\', \'8001\', \'' + base + '\', {});</script>'; };
  assert.deepEqual(worker._enigma2HlsFrom(page('http://192.168.1.10:8090/stream.m3u8')), { port: 8090, path: 'stream' });
  assert.strictEqual(worker._enigma2HlsFrom(page('')), null, 'HLS off');
  assert.strictEqual(worker._enigma2HlsFrom('<script>playerObj.setup(\'8002\', \'8001\', {});</script>'), null, 'an older OpenWebif');
  assert.strictEqual(worker._enigma2HlsFrom(page('http://u:p@192.168.1.10:8090/stream.m3u8')), null, 'a login the TV\'s player cannot send');
  // Transcoding, as OpenWebif's /api/about says.
  assert.strictEqual(worker._enigma2TranscodingFrom('{"info": {"transcoding": true, "live555Hls": true}}'), true);
  assert.strictEqual(worker._enigma2TranscodingFrom('{"info": {"transcoding": false}}'), false);
  assert.strictEqual(worker._enigma2TranscodingFrom('{"info": {}}'), false, 'an older OpenWebif');
  assert.strictEqual(worker._enigma2TranscodingFrom('<html>'), false);
  done();
});

step('a tuner that serves HLS plays a channel as MPEG-TS, or as HLS straight from the tuner', function (done) {
  webtvHls = true;
  iptv.playlistsAction({ action: 'edit', id: pl, label: 'Tuner' }, function (r) {
    assert.equal(r.ok, true);
    wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.hls === true; }, function () {
      var s = iptv.streamUrl(pl, tvp.key);
      assert.deepEqual([s.format, s.switchable], ['ts', true], 'MPEG-TS unless asked, and either can be chosen');
      var hlsUrl = 'http://127.0.0.1:8090/stream.m3u8?ref=' + encodeURIComponent(TVP_HD);
      assert.equal(iptv.streamUrl(pl, tvp.key, 'hls').url, hlsUrl);
      assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'hls' }).ok, true);
      iptv.playUrl(pl, tvp.key, true, function (stream) {
        assert.deepEqual([stream.format, stream.url], ['hls', hlsUrl], 'straight from the tuner, not through the relay');
        viaRelay(function (status, body) {
          assert.equal(status, 200);
          assert.equal(pidCount(body, VIDEO_PID), 12, 'the relay still takes the channel\'s MPEG-TS');
          assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'ts' }).ok, true);
          assert.equal(iptv.streamUrl(pl, tvp.key).format, 'ts', 'back to MPEG-TS');
          assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'hls' }).ok, true);
          webtvHls = false;
          iptv.playlistsAction({ action: 'edit', id: pl, label: 'Tuner' }, function (r2) {
            assert.equal(r2.ok, true);
            wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.hls === false; }, function () {
              var off = iptv.streamUrl(pl, tvp.key);
              assert.deepEqual([off.outputs, off.output], [['ts', 'transcode'], 'ts'], 'HLS turned off on the tuner: no longer offered, its channels MPEG-TS');
              assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'hls' }).ok, false);
              done();
            });
          });
        }, '');
      });
    });
  });
});

step('a channel transcoded by the tuner\'s encoder plays through the relay from its port, 8002 unless set', function (done) {
  assert.deepEqual([playlistOf(pl).transcodePort, playlistOf(pl).transcoding], [0, true], 'none set, and the tuner says it transcodes');
  var plain = iptv.streamUrl(pl, tvp.key);
  assert.deepEqual([plain.output, plain.switchable], ['ts', true]);
  assert.equal(iptv.streamUrl(pl, tvp.key, 'transcode').url, 'http://127.0.0.1:8002/' + TVP_HD);
  iptv.playlistsAction({ action: 'edit', id: pl, transcodePort: '70000' }, function (bad) {
    assert.deepEqual(bad, { ok: false, error: 'transcodePort' });
    var port = encoder.address().port;
    iptv.playlistsAction({ action: 'edit', id: pl, transcodePort: String(port) }, function (r) {
      assert.equal(r.ok, true);
      wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.transcodePort === port; }, function () {
        assert.deepEqual(iptv.setOutput({ pl: pl, key: tvp.key, output: 'transcode' }), { ok: true, output: 'transcode' });
        var s = iptv.streamUrl(pl, tvp.key);
        assert.deepEqual([s.output, s.format, s.url, s.tsUrl], ['transcode', 'ts', 'http://127.0.0.1:' + port + '/' + TVP_HD, streamBase + '/' + TVP_HD],
          'kept for the channel, from the encoder\'s port, named by its MPEG-TS for a takeover');
        iptv.playUrl(pl, tvp.key, true, function (stream) {
          assert.ok(/^\/api\/iptv\/relay\?.*&as=transcode/.test(stream.url), 'through the relay');
          assert.deepEqual([stream.format, stream.output], ['ts', 'transcode']);
          var asked = encoderHits.length;
          viaRelay(function (status, body, open) {
            assert.equal(status, 200);
            assert.equal(encoderHits.length, asked + 1);
            assert.equal(encoderHits[asked], '/' + TVP_HD);
            assert.equal(body.toString('hex'), ENC_BYTES.toString('hex'), 'the encoder\'s stream as it came');
            assert.deepEqual(open.tracks.audio.map(function (a) { return a.codec; }), ['AAC'], 'its program read, though not the channel\'s service ID');
            assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'ts' }).ok, true);
            assert.equal(iptv.streamUrl(pl, tvp.key).output, 'ts', 'back to MPEG-TS');
            assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'transcode' }).ok, true);
            iptv.playlistsAction({ action: 'edit', id: pl, transcodePort: '' }, function (r2) {
              assert.equal(r2.ok, true);
              wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.transcodePort === 0; }, function () {
                assert.equal(iptv.streamUrl(pl, tvp.key).url, 'http://127.0.0.1:8002/' + TVP_HD, 'emptied: 8002 again');
                assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'ts' }).ok, true);
                assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'bogus' }).ok, false, 'a way the tuner has not');
                done();
              });
            });
          }, '&as=transcode');
        });
      });
    });
  });
});

step('a transcoded channel opened twice at once shares the encoder\'s one stream, kept until the last goes', function (done) {
  var port = encoder.address().port;
  iptv.playlistsAction({ action: 'edit', id: pl, transcodePort: String(port) }, function (r) {
    assert.equal(r.ok, true);
    wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.transcodePort === port; }, function () {
      var path = '/api/iptv/relay?pl=' + encodeURIComponent(pl) + '&key=' + encodeURIComponent(tvp.key) + '&as=transcode';
      var at = { host: '127.0.0.1', port: relayServer.address().port, path: path, agent: false };
      var asked = encoderHits.length, got = { a: 0, b: 0 }, ended = false;
      http.get(at, function (a) {
        a.on('data', function (c) { got.a += c.length; });
        a.on('end', function () { ended = true; });
        wait(function () { return got.a === ENC_BYTES.length; }, function () {
          // The encoder sends on as a live channel does.
          var live = encoderOn, ticker = setInterval(function () { live.write(ENC_BYTES); }, 50);
          var second = http.get(at, function (b) {
            assert.equal(b.statusCode, 200);
            b.on('data', function (c) { got.b += c.length; });
            wait(function () { return got.b > 0; }, function () {
              assert.equal(encoderHits.length, asked + 1, 'the encoder asked once');
              second.abort();
              var had = got.a;
              wait(function () { return got.a > had + 2 * ENC_BYTES.length; }, function () {
                assert.equal(ended, false, 'the first plays on once the second has gone');
                assert.equal(encoderHits.length, asked + 1);
                clearInterval(ticker);
                live.end();
                liveStreams = liveStreams.filter(function (x) { return x !== live; });
                wait(function () { return ended; }, function () {
                  iptv.playlistsAction({ action: 'edit', id: pl, transcodePort: '' }, function (r2) {
                    assert.equal(r2.ok, true);
                    wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.transcodePort === 0; }, function () { done(); });
                  });
                });
              });
            });
          });
          second.on('error', function () {});
        });
      });
    });
  });
});

step('a tuner whose OpenWebif says it cannot transcode is not offered it, and its transcoded channels play as MPEG-TS', function (done) {
  assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'transcode' }).ok, true);
  aboutTranscoding = false;
  iptv.playlistsAction({ action: 'edit', id: pl, label: 'Tuner' }, function (r) {
    assert.equal(r.ok, true);
    wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.transcoding === false; }, function () {
      var s = iptv.streamUrl(pl, tvp.key);
      assert.deepEqual([s.outputs, s.output, s.switchable], [['ts'], 'ts', false]);
      assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'transcode' }).ok, false);
      aboutTranscoding = true;
      iptv.playlistsAction({ action: 'edit', id: pl, label: 'Tuner' }, function (r2) {
        assert.equal(r2.ok, true);
        wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.transcoding === true; }, function () {
          assert.equal(iptv.streamUrl(pl, tvp.key).output, 'transcode', 'offered again, the channel\'s choice kept');
          assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'ts' }).ok, true);
          done();
        });
      });
    });
  });
});

step('a radio station plays through the relay with a black picture, and null packets while the receiver is silent', function (done) {
  iptv.search(pl, 'rmf', '', function (s) {
    var c = s.channels[0];
    assert.equal(c.name, 'RMF FM');
    iptv.setSelection({ action: 'add', channels: [{ pl: pl, key: c.key, name: c.name, group: c.group }] }, function (r) {
      assert.equal(r.ok, true);
      wait(function () { return idle() && iptv.streamUrl(pl, c.key); }, function () {
        var su = iptv.streamUrl(pl, c.key);
        assert.deepEqual([su.radio, su.outputs, su.switchable], [true, ['ts'], false], 'nothing to transcode');
        var path = '/api/iptv/relay?pl=' + encodeURIComponent(pl) + '&key=' + encodeURIComponent(c.key);
        http.get({ host: '127.0.0.1', port: relayServer.address().port, path: path, agent: false }, function (res) {
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers['content-type'], 'video/MP2T');
          var chunks = [];
          var count = function (pid) { return pidCount(Buffer.concat(chunks), pid); };
          res.on('data', function (d) { chunks.push(d); });
          res.on('end', function () {
            var body = Buffer.concat(chunks), sound = [];
            for (var i = 0; i + 188 <= body.length; i += 188) if (pidCount(body.slice(i, i + 188), RADIO_AUDIO)) sound.push(body.slice(i, i + 188));
            assert.equal(Buffer.concat(sound).toString('hex'), Buffer.concat(RADIO_PACKETS.slice(2)).toString('hex'), 'its sound as it came');
            assert.ok(count(tsaudio.BLACK_PID) > 0, 'with a black picture');
            done();
          });
          // The receiver sends nothing more: the relay keeps the player's connection with null packets.
          wait(function () { return count(RADIO_AUDIO) === 2 && count(0x1fff) >= 7; }, function () { liveStreams.pop().end(); });
        });
      });
    });
  });
});

// A tuner's settings from before HLS was chosen per channel only, read after a restart.
function restartWith(change, cb) {
  iptv.stop();
  var f = path.join(stateDir, 'iptv', 'config.json'), c = JSON.parse(fs.readFileSync(f, 'utf8'));
  c.playlists.forEach(function (p) { if (p.id === pl) change(p); });
  fs.writeFileSync(f, JSON.stringify(c));
  iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', catchupMs: 0, allowLoopback: true, onChange: function () { changes++; } });
  iptv.start();
  cb();
}

step('a channel switched to HLS stays so after a restart, and the old every-channel-as-HLS setting is dropped', function (done) {
  webtvHls = true;
  iptv.playlistsAction({ action: 'edit', id: pl, label: 'Tuner' }, function (r) {
    assert.equal(r.ok, true);
    wait(function () { var p = playlistOf(pl); return idle() && p.ready && p.hls === true; }, function () {
      assert.equal(iptv.setOutput({ pl: pl, key: tvp.key, output: 'hls' }).ok, true);
      restartWith(function (p) { p.hlsFirst = false; }, function () {
        assert.equal(iptv.streamUrl(pl, tvp.key).output, 'hls', 'switched to HLS, kept');
        assert.strictEqual(playlistOf(pl).hlsFirst, undefined);
        // Every channel as HLS, with flip then listing the ones switched to MPEG-TS: all MPEG-TS now.
        restartWith(function (p) { p.hlsFirst = true; p.flip = [tvp.key]; }, function () {
          assert.equal(iptv.streamUrl(pl, tvp.key).output, 'ts');
          webtvHls = false;
          // The former switch for a stream port that asks for the login: the login sent at once.
          restartWith(function (p) { p.streamLogin = true; }, function () {
            var before = streamHits.length;
            viaRelay(function (status) {
              assert.equal(status, 200);
              assert.deepEqual(streamHits.slice(before).map(function (h) { return h.auth; }), [true]);
              assert.strictEqual(playlistOf(pl).streamLogin, undefined);
              done();
            });
          });
        });
      });
    });
  });
});

step('an edit keeps the login that was set, and noLogin clears it', function (done) {
  iptv.playlistsAction({ action: 'edit', id: pl, label: 'Living room' }, function (r) {
    assert.equal(r.ok, true);
    wait(function () { var p = playlistOf(pl); return idle() && p.label === 'Living room' && !p.error && p.ready; }, function () {
      var before = hits.noLogin;
      iptv.playlistsAction({ action: 'edit', id: pl, noLogin: true }, function (r2) {
        assert.equal(r2.ok, true);
        wait(function () { var p = playlistOf(pl); return idle() && p.loginRefused; }, function () {
          assert.ok(hits.noLogin > before, 'the receiver was asked with no login, and refused');
          done();
        });
      });
    });
  });
});

step('a favourite whose key moved follows its channel, though a whole group carries it', function (done) {
  iptv.playlistsAction({ action: 'edit', id: pl, user: USER, pass: PASS }, function (r0) {
  assert.equal(r0.ok, true);
  wait(function () { var p = playlistOf(pl); return idle() && p.ready && !p.loginRefused; }, function () {
  iptv.setLineup({ action: 'add-group', pl: pl, group: 'Polskie' }, function (r) {
    assert.equal(r.ok, true);
    wait(function () { return idle(); }, function () {
      var file = path.join(stateDir, 'iptv', 'selection.json');
      var text = fs.readFileSync(file, 'utf8');
      assert.ok(text.indexOf(tvp.key) !== -1, 'the favourite is in the saved selection');
      // A newer generation, as an edit made while the server was off would leave: the select job reads it again.
      fs.writeFileSync(file, text.split(tvp.key).join('mstalekey0001').replace(/"generation":(\d+)/, function (m, n) { return '"generation":' + (+n + 1); }));
      iptv.stop();
      iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', catchupMs: 0,
        onChange: function () { changes++; } });
      iptv.start();
      wait(function () {
        var favs = iptv.lineup().favourites;
        return idle() && favs.indexOf(pl + ':' + tvp.key) !== -1;
      }, function () {
        assert.ok(iptv.lineup().favourites.indexOf(pl + ':mstalekey0001') === -1, 'the old key is gone');
        done();
      });
    });
  });
  });
  });
});

step('an address and a login are checked when added', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'enigma2', server: '', user: USER, pass: PASS }, function (r) {
    assert.deepEqual([r.ok, r.error], [false, 'server']);
    iptv.playlistsAction({ action: 'add', kind: 'enigma2', server: 'http://user:secret@box.test', user: USER, pass: PASS }, function (r2) {
      // A login in the address is refused, not read as the host.
      assert.deepEqual([r2.ok, r2.error], [false, 'server']);
      iptv.playlistsAction({ action: 'add', kind: 'enigma2', server: 'box.test', user: '', pass: 'p' }, function (r3) {
        // A password with no user is no login.
        assert.deepEqual([r3.ok, r3.error], [false, 'login']);
        done();
      });
    });
  });
});

streamer.listen(0, '127.0.0.1', function () {
  streamBase = 'http://127.0.0.1:' + streamer.address().port;
encoder.listen(0, '127.0.0.1', function () {
receiver.listen(0, '127.0.0.1', function () {
  address = '127.0.0.1:' + receiver.address().port;
  iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', catchupMs: 0, allowLoopback: true,
    onChange: function () { changes++; } });
  iptv.start();
  run(0);
});
});
});

setTimeout(function () { console.error('test-iptv-enigma2.js timed out'); process.exit(1); }, 120000).unref();
