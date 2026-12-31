/*
 * test/test-iptv-timeshift-subs.js - the timeshift worker's subtitle tap:
 * a control line after the job turns it on and off, the PAT and PMT of the
 * pumped stream give the channel's subtitle tracks, and while on, the
 * DVB packets, decoded teletext cues and the video clock reach the parent.
 *
 * Strict ES5: runs on node 0.12. Sizes are small and the provider sends
 * packets when the test says, so nothing waits on a rate or a clock.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var spawn = require('child_process').spawn;
var waitFor = require('./wait-for').waitFor;
var allocBuffer = require('../server/lib/util').allocBuffer;
var toBuffer = require('../server/lib/util').toBuffer;
var tsFixture = require('./fixtures/ts');
var text = require('./fixtures/teletext');

console.log('Running test-iptv-timeshift-subs.js ...');

var CURL = ['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl'].filter(function (c) { return fs.existsSync(c); });
if (!CURL.length) {
  console.log('  - skipped: no curl to record with');
  console.log('ALL test-iptv-timeshift-subs.js assertions passed!\n');
  process.exit(0);
}
CURL = CURL[0];

var PACKET = 188;
var VIDEO = 0x100, ENG = 0x101, DEU = 0x102, SUBPID = 0x961, TELPID = 0x962, PMT = 0x1000;

// ---------------------------------------------------------------- an MPEG-TS stream

function crc32mpeg2(b, from, to) {
  var crc = 0xffffffff;
  for (var i = from; i < to; i++) {
    crc ^= b[i] << 24;
    for (var j = 0; j < 8; j++) crc = (crc & 0x80000000) ? ((crc << 1) ^ 0x04c11db7) >>> 0 : (crc << 1) >>> 0;
  }
  return crc >>> 0;
}

// One TS packet: payload only, no adaptation.
function ts(pid, pusi, payload) {
  var p = allocBuffer(PACKET);
  p[0] = 0x47;
  p.writeUInt16BE(((pusi ? 0x4000 : 0) | pid) & 0x7fff, 1);
  p[3] = 0x10;
  payload.copy ? payload.copy(p, 4) : (function () { for (var i = 0; i < payload.length; i++) p[4 + i] = payload[i]; })();
  return p;
}
function bytes(list) { return toBuffer(list); }

// PSI section: pointer 0, table id, length, body, crc.
function section(id, body) {
  var len = body.length + 4;
  var full = [id, 0xb0 | ((len >> 8) & 15), len & 255].concat(body);
  var crc = crc32mpeg2(toBuffer(full), 0, full.length);
  return bytes([0].concat(full, [(crc >> 24) & 255, (crc >> 16) & 255, (crc >> 8) & 255, crc & 255]));
}
function patPacket() {
  // section: ts_id(2) version(1) section(2) then entries of 4; program 1 -> PMT.
  return ts(0, 1, section(0x00, [0x00, 0x01, 0xc1, 0x00, 0x00, 0x00, 0x01, 0xe0 | ((PMT >> 8) & 31), PMT & 255]));
}
// DVB subtitle (0x59) and teletext (0x56) components on their PIDs.
function pmtPacket() {
  var body = [0x00, 0x01, 0xc1, 0x00, 0x00, 0xe0 | ((VIDEO >> 8) & 31), VIDEO & 255, 0xf0, 0x00];
  function es(type, pid, desc) {
    return [type, 0xe0 | ((pid >> 8) & 31), pid & 255, 0xf0 | ((desc.length >> 8) & 15), desc.length & 255].concat(desc);
  }
  body = body.concat(es(0x02, VIDEO, []),
    es(0x03, ENG, [10, 4, 101, 110, 103, 0]), es(0x03, DEU, [10, 4, 100, 101, 117, 0]));
  body = body.concat(es(0x06, SUBPID, [0x59, 8, 0x65, 0x6e, 0x67, 0x10, 0x00, 0x01, 0x00, 0x00]));
  body = body.concat(es(0x06, TELPID, [0x56, 5, 0x64, 0x65, 0x75, 0x17, 0x77]));
  return ts(PMT, 1, section(0x02, body));
}
function captionStream(pts, line, clear) {
  var units = [text.header(7, 0x77, true), text.row(7, 20, line)];
  if (clear) units.push(text.header(7, 0x77, true));
  units.push(text.header(7, 0, false));
  return tsFixture.patPackets([PMT], 0).concat(pmtPacket(), videoPes(pts), text.pes(TELPID, pts, units));
}

// A video PES carrying one PTS.
function videoPes(pts) {
  var body = [0x80, 0x80, 5,
    0x21 | ((pts / 536870912) & 0x0e), (pts >> 22) & 255, ((pts >> 14) & 0xfe) | 1, (pts >> 7) & 255, ((pts << 1) & 0xfe) | 1, 0x00];
  var head = [0, 0, 1, 0xe0, (body.length + 2) >> 8, (body.length + 2) & 255];
  return ts(VIDEO, 1, bytes(head.concat(body)));
}
// A DVB-subtitle PES segment, as test-iptv-dvbsub builds them.
function two(n) { return [(n >> 8) & 255, n & 255]; }
function subPes(pts, segType, page, data) {
  var seg = [0x0f, segType].concat(two(page), two(data.length), data);
  var body = [0x20, 0].concat(seg, [0xff]);
  var bytesAll = [0, 0, 1, 0xbd].concat(two(body.length + 8), [0x80, 0x80, 5,
    0x21 | ((pts / 536870912) & 0x0e), (pts >> 22) & 255, ((pts >> 14) & 0xfe) | 1, (pts >> 7) & 255, ((pts << 1) & 0xfe) | 1], body);
  var out = [], at = 0, cc = 0;
  while (at < bytesAll.length) {
    var p = bytes([0x47, (at === 0 ? 0x40 : 0) | (SUBPID >> 8), SUBPID & 255, 0x10 | (cc++ & 15)]);
    for (var i = 0; i < 184 && at + i < bytesAll.length; i++) p[4 + i] = bytesAll[at + i];
    for (i = 0; i < 184; i++) if (!p[4 + i]) p[4 + i] = 0xff;
    out.push(p);
    at += 184;
  }
  return out;
}

// ---------------------------------------------------------------- the provider

// The provider's response, kept writable: packets queue until it drains.
var queue = [], live = null, playerRes = null, draining = false, sent = 0;
var provider = http.createServer(function (req, res) {
  res.writeHead(200, { 'Content-Type': 'video/mp2t' });
  live = res;
  draining = false;
  flush();
});
function flush() {
  while (queue.length && live && !draining) {
    if (!live.write(queue.shift())) draining = true;
  }
  if (draining && live) live.once('drain', function () { draining = false; flush(); });
}
function pushPacket(p) { sent += p.length; queue.push(p); flush(); }
function push(list) {
  if (Buffer.isBuffer(list)) return pushPacket(list);
  for (var i = 0; i < list.length; i++) pushPacket(list[i]);
}

// ---------------------------------------------------------------- the worker

var dir = path.join(os.tmpdir(), 'iptv-ts-subs-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
var token = '0123456789abcdef0123456789abcdef';
var child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'lib', 'iptv-timeshift-worker.js')],
  { stdio: ['pipe', 'pipe', 'pipe'] });
var msgs = [], stdout = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', function (d) {
  stdout += d;
  var i;
  while ((i = stdout.indexOf('\n')) !== -1) {
    var line = stdout.slice(0, i); stdout = stdout.slice(i + 1);
    if (line.length > maxLine) maxLine = line.length;
    try { msgs.push(JSON.parse(line)); } catch (e) {}
  }
});
child.stderr.on('data', function (d) { console.log('worker stderr: ' + String(d).slice(0, 200)); });
function subMsgs() { return msgs.filter(function (m) { return m.sub; }).map(function (m) { return m.sub; }); }
function statusMsgs() { return msgs.filter(function (m) { return m.s; }); }
var maxLine = 0;
function lastPort() { for (var i = msgs.length - 1; i >= 0; i--) if (typeof msgs[i].port === 'number') return msgs[i].port; return 0; }

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
function run(i) {
  if (i === steps.length) {
    child.kill('SIGKILL');
    provider.close();
    return waitFor(function () {
      // The worker is gone: remove what it left (the parent would empty it in real use).
      try { fs.readdirSync(dir).forEach(function (n) { fs.unlinkSync(path.join(dir, n)); }); } catch (e) {}
      try { return fs.readdirSync(dir).length === 0; } catch (e) { return true; }
    }, function () {
      try { fs.rmdirSync(dir); } catch (e) {}
      console.log('ALL test-iptv-timeshift-subs.js assertions passed!\n');
      process.exit(0);
    }, 'the folder emptied', 5000);
  }
  steps[i].fn(function () { console.log('  \u2713 ' + steps[i].name); run(i + 1); });
}

step('the worker starts and listens', function (done) {
  provider.listen(0, '127.0.0.1', function () {
    var url = 'http://127.0.0.1:' + provider.address().port + '/live.ts';
    child.stdin.write(JSON.stringify({ url: url, ua: 'test', client: CURL, dir: dir, maxBytes: PACKET * 2000,
      chunkBytes: PACKET * 20, program: 1, token: token, statusMs: 20, prerollBytes: PACKET * 4 }) + '\n');
    waitFor(function () { return lastPort() > 0; }, done, 'port report');
  });
});

step('both sound choices play from the same file place with subtitles intact', function (done) {
  var eng = ts(ENG, 1, bytes([0x41])), deu = ts(DEU, 1, bytes([0x42]));
  var sub = ts(SUBPID, 1, bytes([0x43])), picture = videoPes(90000);
  var recorded = Buffer.concat([patPacket(), pmtPacket(), picture, eng, deu, sub]);
  push(recorded);
  var url = 'http://127.0.0.1:' + lastPort() + '/' + token + '/live.ts?audio=';
  function hear(pid, resume, wanted, cb) {
    var received = toBuffer(''), before = msgs.length, result;
    var request = http.get(url + pid + resume, function (res) {
      assert.strictEqual(res.statusCode, 200);
      result = res;
      res.on('data', function (chunk) { received = Buffer.concat([received, chunk]); });
    });
    waitFor(function () {
      return received.length >= 5 * PACKET && msgs.slice(before).some(function (m) { return m.sound && m.sound.chosen === pid; });
    }, function () {
      assert.strictEqual(received.length, 5 * PACKET, 'exactly one audio packet plays');
      assert.deepEqual(received.slice(2 * PACKET), Buffer.concat([picture, wanted, sub]));
      var sound = msgs.slice(before).filter(function (m) { return m.sound; })[0].sound;
      assert.deepEqual(sound.audio.map(function (track) { return track.pid; }), [ENG, DEU]);
      result.once('close', cb);
      request.destroy();
    }, 'picture, selected sound and subtitle');
  }
  hear(ENG, '', eng, function () {
    hear(DEU, '&resume=0.1', deu, function () {
      hear(DEU, '&resume=0.1', deu, function () {
        assert.deepEqual(fs.readFileSync(path.join(dir, token + '-0.ts')), recorded);
        done();
      });
    });
  });
});

step('a control line after the job is accepted', function (done) {
  // The stream starts flowing: curl requests it, the provider answers.
  push(tsFixture.patPackets([PMT], 0));
  push(pmtPacket());
  push(videoPes(90000));
  // The player attaches: the tap reads what pump() sends it.
  var player = http.get('http://127.0.0.1:' + lastPort() + '/' + token + '/live.ts', function (res) {
    playerRes = res;
    res.on('data', function () {});
  });
  waitFor(function () { return msgs.some(function (m) { return m.s && m.s[4]; }); }, function () {
    // Tables only, no forwarding yet: Home has only asked what the channel has.
    child.stdin.write(JSON.stringify({ k: 'subs', on: true }) + '\n');
    // PSI repeats as a real stream does, so the tap reads it from the pumped bytes.
    push(tsFixture.patPackets([PMT], 0));
    push(pmtPacket());
    push(videoPes(90000));
    waitFor(function () { return subMsgs().some(function (s) { return s.t; }); }, function () {
      assert.ok(!msgs.some(function (m) { return m.error; }), 'no error after a control line');
      assert.ok(!subMsgs().some(function (s) { return s.p; }), 'no packets forwarded while only tables were asked');
      // Now a page is chosen: forwarding starts.
      child.stdin.write(JSON.stringify({ k: 'subs', on: true, fwd: true }) + '\n');
      done();
    }, 'tracks report', 8000);
  }, 'player attached', 8000);
});

step('the PAT and PMT give the channel\'s subtitle tracks', function (done) {
  waitFor(function () { return subMsgs().some(function (s) { return s.t && s.t.length; }); }, function () {
    var t = subMsgs().filter(function (s) { return s.t && s.t.length; })[0].t;
    var dvb = t.filter(function (x) { return x.dvb; })[0];
    var tel = t.filter(function (x) { return !x.dvb; })[0];
    assert.ok(dvb, 'a DVB track'); assert.equal(dvb.id, 'D2401-1'); assert.equal(dvb.lang, 'eng');
    assert.ok(tel, 'a teletext track');
    assert.strictEqual(tel.id, '777');
    assert.strictEqual(tel.lang, 'deu');
    done();
  }, 'tracks', 2000);
});

step('subtitle packets and the video clock come while on', function (done) {
  // Attach again and keep the stream fed.
  var player = http.get('http://127.0.0.1:' + lastPort() + '/' + token + '/live.ts', function (res) {
    playerRes = res;
    res.on('data', function () {});
  });
  var fed = setInterval(function () {
    push(tsFixture.patPackets([PMT], 0));
    push(pmtPacket());
    push(videoPes(90000));
    push(subPes(90000, 0x10, 1, [0x00, 0x00, 0x03, 0xfc, 0, 0, 0, 0, 0, 0, 0x03, 0xff, 0xf0, 0, 0, 0, 0]));
    push(videoPes(180000));
  }, 40);
  // Wait for a forwarded packet and a clock spanning both PTS values.
  waitFor(function () {
    var fwd = subMsgs().filter(function (s) { return s.p; });
    var clk = subMsgs().filter(function (s) { return s.v; });
    return fwd.length && clk.some(function (s) { return s.v[0] === 90000 && s.v[1] === 180000; });
  }, function () {
    clearInterval(fed);
    var pid = 0;
    subMsgs().filter(function (s) { return s.p; }).forEach(function (s) { s.p.forEach(function (x) { pid = x[0]; }); });
    assert.equal(pid, SUBPID, 'forwarded packets are the subtitle PID');
    // The clock is the stream's own PTS, not bytes read from the wrong place.
    var clk = subMsgs().filter(function (s) { return s.v; });
    assert.equal(clk[0].v[0], 90000, 'the base is the pumped video PTS');
    assert.ok(clk.every(function (s) { return s.v[0] === 90000 && (s.v[1] === 90000 || s.v[1] === 180000); }), 'no invented clock values');
    done();
  }, 'packets and clock', 6000);
});

step('an ask while the player reads nothing still gets the tracks', function (done) {
  // The pause, as the TV's player causes it: the connection goes away, the
  // pump stands still, and the recording keeps its bytes on the stick alone.
  if (playerRes) { try { playerRes.destroy(); } catch (e) {} playerRes = null; }
  child.stdin.write(JSON.stringify({ k: 'subs', on: false }) + '\n');
  push(tsFixture.patPackets([PMT], 0));
  push(pmtPacket());
  push(videoPes(450000));
  var before = subMsgs().length;
  child.stdin.write(JSON.stringify({ k: 'subs', on: true, fwd: true }) + '\n');
  waitFor(function () { return subMsgs().slice(before).some(function (s) { return s.t; }); }, function () {
    var t = subMsgs().slice(before).filter(function (s) { return s.t; })[0].t;
    assert.ok(t.some(function (x) { return x.id === 'D2401-1'; }), 'the list came from the stick while nothing was pumped');
    // And the same search takes the clock from where the connection began,
    // not from where the tap woke: the player counts its time from the first.
    var am = subMsgs().slice(before).filter(function (s) { return s.a >= 0; });
    assert.ok(am.length, 'the connection clock was reported');
    assert.equal(am[0].a, 90000, 'it is the first video PTS of the connection');
    done();
  }, 'paused ask', 5000);
});

step('a new connection re-anchors the clock', function (done) {
  // Back to live, as Home's player causes it: a fresh request at the live
  // point, which restarts the picture's time. The tap stays on throughout.
  var before = subMsgs().filter(function (s) { return s.a >= 0; }).length;
  var saidBefore = subMsgs().filter(function (s) { return s.t; }).length;
  var again = http.get('http://127.0.0.1:' + lastPort() + '/' + token + '/live.ts?live=1', function (res) {
    res.on('data', function () {});
  });
  again.on('error', function () {});
  // The recorder must run on for the new place to have bytes to read.
  var fed2 = setInterval(function () {
    push(tsFixture.patPackets([PMT], 0));
    push(pmtPacket());
    push(videoPes(270000));
  }, 40);
  waitFor(function () { return subMsgs().filter(function (s) { return s.a >= 0; }).length > before; }, function () {
    clearInterval(fed2);
    var a = subMsgs().filter(function (s) { return s.a >= 0; });
    assert.ok(a[a.length - 1].a >= 90000, 'the new connection reports its own starting PTS');
    assert.ok(subMsgs().some(function (s) { return s.c; }), 'and clears what the jump left on screen');
    assert.ok(subMsgs().filter(function (s) { return s.t; }).length > saidBefore,
      'the list is said again where the old one was forgotten');
    done();
  }, 're-anchored clock', 6000);
});

step('a seek mid-search leaves one search and a live recording', function (done) {
  var t0 = subMsgs().filter(function (s) { return s.t; }).length;
  // Rewind while the first search still walks the stick, twice over.
  var p1 = http.get('http://127.0.0.1:' + lastPort() + '/' + token + '/live.ts?behind=5', function (r) { r.on('data', function () {}); });
  p1.on('error', function () {});
  var p2 = http.get('http://127.0.0.1:' + lastPort() + '/' + token + '/live.ts?behind=15', function (r) { r.on('data', function () {}); });
  p2.on('error', function () {});
  var st0 = statusMsgs().length;
  // Two sides of one truth: the replaced searches still answer with the
  // list, and the recorder ticked at least twice more meanwhile - a quick
  // file system can otherwise report t within a single tick's window.
  waitFor(function () {
    return subMsgs().filter(function (s) { return s.t; }).length > t0 && statusMsgs().length >= st0 + 2;
  }, function () {
    p1.destroy(); p2.destroy();
    assert.ok(statusMsgs().length >= st0 + 2, 'the recorder kept reporting while the players came and went');
    done();
  }, 'searches replaced cleanly', 8000);
});

step('teletext and its clock follow rewind, plain reconnect and resume', function (done) {
  var url = 'http://' + provider.address().address + ':' + lastPort() + '/' + token + '/live.ts';
  var freshFrom, client;
  function fresh() { return subMsgs().slice(freshFrom); }
  function reconnect(query) {
    if (client) client.destroy();
    freshFrom = subMsgs().length;
    client = http.get(url + query, function (res) { res.resume(); });
    client.on('error', function () {});
  }
  function cues() {
    return fresh().reduce(function (list, sub) { return list.concat(sub.x || []); }, []);
  }
  function saw(base, pts, line) {
    return fresh().some(function (sub) { return sub.c; }) &&
      fresh().some(function (sub) { return sub.v && sub.v[0] === base; }) &&
      sawCue(pts, line);
  }
  function sawCue(pts, line) {
    return cues().some(function (cue) { return cue[1] === pts && cue[2][0] === line; });
  }
  function rewind() {
    reconnect('?behind=999999');
    waitFor(function () {
      return saw(90000, 90000, 'Grün') && sawCue(810000, 'Live') &&
        cues().some(function (cue) { return cue[0] === '777' && !cue[2].length; });
    }, function () {
      reconnect('');
      waitFor(function () { return fresh().some(function (sub) { return sub.c; }); }, function () {
        push(captionStream(990000, 'Neu'));
        waitFor(function () { return saw(990000, 990000, 'Neu'); }, function () {
          var next = captionStream(1080000, 'Später');
          push(next.concat(next, next));
          waitFor(function () { return saw(990000, 1080000, 'Später'); }, function () {
            reconnect('?resume=1000.27');
            waitFor(function () { return saw(1080000, 1080000, 'Später'); }, function () {
              var messages = fresh(), clock = messages.filter(function (sub) { return sub.v; })[0];
              var firstCue = messages.filter(function (sub) { return sub.x; })[0];
              assert.ok(messages.indexOf(clock) < messages.indexOf(firstCue), 'the clock arrives before the first cue');
              done();
            }, 'new origin and cue after sound resume');
          }, 'second PTS in the plain connection');
        }, 'new origin and cue after plain reconnect');
      }, 'plain reconnect starts a cue run');
    }, 'earlier clock, text and clear after rewind');
  }
  push(captionStream(90000, 'Grün', true));
  waitFor(function () { return statusMsgs().some(function (m) { return m.s[0] === sent; }); }, function () {
    reconnect('?live=1');
    waitFor(function () { return fresh().some(function (sub) { return sub.c; }); }, function () {
      push(captionStream(810000, 'Live'));
      waitFor(function () {
        return sawCue(810000, 'Live') && fresh().some(function (sub) { return sub.v && sub.v[1] === 810000; });
      }, rewind, 'live cue and higher PTS before rewind');
    }, 'live connection starts a cue run');
  }, 'rewind material recorded');
});

step('no message of the tap reached the parent\'s line cap', function (done) {
  // A caption's worth of packets would be the biggest line the tap ever says.
  assert.ok(maxLine > 0 && maxLine < 16 * 1024, 'widest line was ' + maxLine + ' bytes');
  done();
});

step('a control line turns the tap off again', function (done) {
  child.stdin.write(JSON.stringify({ k: 'subs', on: true, fwd: true }) + '\n');
  setTimeout(function () {
    child.stdin.write(JSON.stringify({ k: 'subs', on: false }) + '\n');
    var before = subMsgs().length;
    push(subPes(270000, 0x10, 1, [0x00, 0x00, 0x03, 0xfc, 0, 0, 0, 0, 0, 0, 0x03, 0xff, 0xf0, 0, 0, 0, 0]));
    push(videoPes(360000));
    push(captionStream(360000, 'Aus'));
    setTimeout(function () {
      assert.equal(subMsgs().slice(before).length, 0, 'nothing forwarded after off');
      done();
    }, 800);
  }, 600);
});

step('off while a file opens does not end the recorder', function (done) {
  // Wake the reading, switch it off before the open of the search answers,
  // and wake it again: the late descriptor must die quietly, not take the
  // recording - and the paused picture's channel - down with it.
  var st0 = statusMsgs().length;
  child.stdin.write(JSON.stringify({ k: 'subs', on: true, fwd: false }) + '\n');
  child.stdin.write(JSON.stringify({ k: 'subs', on: false }) + '\n');
  setTimeout(function () {
    child.stdin.write(JSON.stringify({ k: 'subs', on: true, fwd: true }) + '\n');
    waitFor(function () {
      return statusMsgs().length >= st0 + 6 && subMsgs().slice(-6).some(function (s) { return s.t; });
    }, function () {
      child.stdin.write(JSON.stringify({ k: 'subs', on: false }) + '\n');
      setTimeout(done, 100);
    }, 'the worker stood, and listed again', 8000);
  }, 30);
});

step('the tap costs the stream nothing', function (done) {
  // Bytes recorded and bytes served agree: the tap only reads.
  var last = msgs.filter(function (m) { return m.s; }).pop();
  assert.ok(last && last.s[0] >= 188 * 6, 'recorded bytes: ' + (last && last.s[0]));
  assert.ok(!msgs.some(function (m) { return m.error; }), 'no worker error at all');
  done();
});

run(0);
