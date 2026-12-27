/*
 * lib/iptv-timeshift-worker.js - records the IPTV channel Glasshouse
 * Home plays full screen to a USB stick, and serves it back to Home's player
 *
 * A child of the server (lib/iptv-timeshift). MPEG-TS arrives from curl or
 * wget, or from the running live relay on fd 3, and is written to the stick. A
 * small HTTP server on 127.0.0.1 hands it to the player from those files.
 * When the player pauses, it stops reading, TCP holds this end's read head
 * where it is, and recording goes on: resuming continues from the same byte.
 *
 * Next to nothing is kept in memory, where a TV has a few hundred MB for
 * everything: every byte goes to the stick at once and is read back from
 * it, 64 KB at a time.
 *
 * stdin: one JSON line { url, ua, client, dir, maxBytes, chunkBytes, token,
 *   statusMs, prerollBytes, program, radio }, then control lines
 *   { k: 'subs', on: true|false };
 *   it exits when stdin closes, as when the server dies.
 * stdout, a JSON line each: { port }, { child }, { s: [written, kept, behind,
 *   bytesPerSecond, playerAttached] } every 2 s, { error: { code, status } },
 *   { sound: { audio: [tracks], chosen: pid } } when playback reads its PMT,
 *   and while the subtitle tap is on: { sub: { t: [tracks] } } when the PMT
 *   was read, { sub: { p: [[pid, b64], ...] } } for the subtitle packets the
 *   player was sent, { sub: { x: [[id, pts, lines], ...] } } for teletext cues,
 *   { sub: { v: [base, latest] } } for the video's PTS span,
 *   { sub: { a: pts } } for where the playing connection began, and
 *   { sub: { c: 1 } } when a new player connection starts its own clock.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var net = require('net');
var path = require('path');
var spawn = require('child_process').spawn;
var allocBuffer = require('./util').allocBuffer;
var tsAudio = require('./iptv-tsaudio');
var timeshiftSound = require('./iptv-timeshift-sound');
var timeshiftText = require('./iptv-timeshift-text');

var PACKET = 188;
var SYNC = 0x47;
var READ_BYTES = 64 * 1024;
// A provider that sends nothing for this long after a request is refusing it.
var FIRST_BYTES_MS = 15000;
var STATUS_MS = 2000;
// Bytes not a TS stream at all, by then: an error page with a 200.
var SYNC_GIVE_UP = 1024 * 1024;
// A dropped download is asked for again, waiting a little longer each time.
var RETRY_MS = [1000, 2000, 4000, 8000];
var RETRIES = 6;
/*
 * curl dying of SIGABRT between fork and exec, before a byte: LG's node on
 * webOS 5 to 8 aborts a child started while a handle is closing, printing
 * uv_close's assertion (docs/development/TV-RESEARCH.md, "Children that abort
 * before exec"). Seen on a CX for this worker's first child. Started again
 * from a timer, a few times.
 */
var ABORT_RETRIES = 3;
var ABORT_WAIT_MS = 200;
// A paused reader holds its chunk past the buffer's size by this many chunks at most.
var HOLD_CHUNKS = 2;
/*
 * "Back to live" starts this many seconds before the live point, and at
 * least this many bytes. The player reads what is there from the stick at
 * once, then only as fast as the channel arrives, so what it holds past the
 * picture stays what it started with: 0.3 s (256 KB of an HD channel) ran
 * dry at the first hiccup, a stall seconds after the jump (CX).
 */
var LIVE_PREROLL_S = 6;
var LIVE_PREROLL = 256 * 1024;
var HEAD_MAX = 8192;

var job = null;
var written = 0;     // bytes recorded, at offsets counted from the first
var first = 0;       // the oldest chunk still on the stick
var pos = 0;         // first **On demand** open reads the relay prefix from byte zero
var connPos = 0;     // where the playing connection itself began: the place
                     // the player counts its time from, hence the clock base
var reader = null;   // { sock, fd, fdChunk, busy }
var playback = null, resumePosition = timeshiftSound.resumer();
var waiting = [];    // requests that came before the first bytes
var recorder = null;
var tries = 0;
var aborts = 0;
var gotBytes = false;
var synced = false;
var pendingSync = null;
var unsynced = 0;
var writeFd = null;
var writeChunk = -1;
var startedAt = 0;
var ended = false;
var server = null;

function say(o) { process.stdout.write(JSON.stringify(o) + '\n'); }
function noop() {}
function chunkFile(n) { return path.join(job.dir, job.token + '-' + n + '.ts'); }

function quit(code, status) {
  if (ended) return;
  ended = true;
  if (code) say({ error: status ? { code: code, status: status } : { code: code } });
  waiting.forEach(function (w) { respond(w.sock, 502, 'Bad Gateway'); });
  waiting = [];
  if (recorder) { try { recorder.kill('SIGKILL'); } catch (e) {} }
  if (reader) { try { reader.sock.destroy(); } catch (e) {} }
  if (server) { try { server.close(); } catch (e) {} }
  // A moment for the 502s to go out. The server empties the folder once
  // this process is gone.
  setTimeout(function () { process.exit(code ? 1 : 0); }, 200);
}

// ---------------------------------------------------------------- subtitle tap

/*
 * The tap reads the same bytes as the player in **On demand** and **Always**.
 * It decodes teletext here and forwards DVB packets to the parent. A pause
 * or rewind needs no subtitle index.
 */
var tap = null;
function tapOn(fwd) {
  if (tap) {
    tap.fwd = !!fwd || tap.fwd;
    // Still asking with nothing found, and the first search over: search again,
    // the writer may only now have reached a place the tables can be read from.
    if (tap.fwd && !tap.said && !scan) startScan(connPos);
    return;
  }
  tap = { fwd: !!fwd, connBase: -1 };
  tapReader();
  // Search from the connection's start even if the player is paused.
  if (!scan) startScan(connPos);
}

function tapReader() {
  var sound = tap.sound = new tsAudio.TsAudio(null, job.program);
  tap.base = tap.latest = tap.sentBase = tap.sentLatest = -1;
  tap.said = '';
  tap.b64 = [];
  tap.pids = {};
  tap.text = null;
  sound.onTracks = function (tracks, chosen, subs) { reportTracks(subs); };
  sound.wants = function (pid, start) {
    return pid === sound.videoPid ? start : tap.fwd && !!(tap.pids[pid] || (tap.text && tap.text.wanted(pid)));
  };
  sound.onPacket = function (p, pid) {
    if (tap.fwd) {
      if (tap.pids[pid]) tap.b64.push([pid, p.toString('base64')]);
      if (tap.text && tap.text.wanted(pid)) tap.text.packet(p, pid);
    }
    if (pid !== sound.videoPid || !(p[1] & 0x40)) return;
    var pts = pesPts(p);
    if (pts < 0) return;
    if (tap.base < 0) tap.base = pts;
    tap.latest = pts;
  };
}

function startScan(at) {
  // A seek or an ask mid-search: the old one is closed and its running
  // reads disowned, so only one search ever walks the stick.
  scanStop('replace');
  var snd = new tsAudio.TsAudio(null, job.program);
  scan = { at: at, seen: 0, fd: null, fdChunk: -1, sound: snd, found: null, base: -1, born: Date.now() };
  snd.wants = function (pid, start) { return pid === snd.videoPid && start; };
  snd.onPacket = function (p) {
    if (!scan || scan.base >= 0) return;
    scan.base = pesPts(p);
  };
  snd.onTracks = function (tracks, chosen, subs) { if (scan && !scan.found) scan.found = subs; };
  scanStep();
}

// Tracks as the relay's reader names them: the raw fields the parent rebuilds
// readers from, plus the page ids Home lists, in a live relay's own shapes.
function reportTracks(list) {
  var subs = timeshiftText.listed(list), said = JSON.stringify(subs);
  if (said === tap.said) return;
  tap.said = said;
  tap.pids = {};
  subs.forEach(function (track) { if (track.dvb) tap.pids[track.pid] = true; });
  tap.text = subs.some(function (track) { return !track.dvb; }) ? new timeshiftText.TextTap(subs) : null;
  say({ sub: { t: subs } });
}
function tapOff() { tap = null; scanStop('off'); }

/*
 * A paused player stops reading, so pump() feeds the tap nothing and the
 * tables never come: the stick has them all the same, ahead of the paused
 * place. This reads forward from it once per ask, through a second table
 * reader kept from the tap's own, to report the track list while the picture
 * stands still. It sends no subtitle packets and no clock: cues stay with
 * what was played, and the resume feeds the tap as normal. A stream with no
 * subtitle PIDs reports an empty list, so Home can say so by knowledge.
 */
var SCAN_BYTES = 8 * 1024 * 1024;
var SCAN_WAIT_MS = 20000;
var scan = null;

function scanStop(why) {
  if (!scan) return;
  if (scan.fd !== null) fs.close(scan.fd, noop);
  scan = null;
}

function scanStep() {
  var mine = scan;
  if (!mine || ended) return scanStop('done');
  if (scan.base >= 0 && (scan.found || (tap && tap.said))) return scanReport(false);
  if (scan.seen >= SCAN_BYTES) return scanReport(true);
  scan.at = Math.max(scan.at, first * job.chunkBytes);
  // Past the written head the search waits for the recorder, a while: a fresh
  // connection sits exactly there, and its clock can only be read as the
  // bytes arrive.
  if (scan.at >= written) {
    if (Date.now() - scan.born > SCAN_WAIT_MS) return scanReport(true);
    return setTimeout(function () { if (scan === mine) scanStep(); }, 250);
  }
  var chunk = Math.floor(scan.at / job.chunkBytes);
  var n = Math.min(READ_BYTES, written - scan.at, (chunk + 1) * job.chunkBytes - scan.at);
  scanFd(mine, chunk, function (err, fd) {
    if (scan !== mine) return;
    if (err) return scanStop('no chunk');
    var buf = allocBuffer(n);
    fs.read(fd, buf, 0, n, mine.at - chunk * job.chunkBytes, function (e2, got) {
      if (scan !== mine) return;
      if (e2 || !got) return scanStop('read');
      mine.seen += got;
      mine.sound.feed(buf.slice(0, got));
      mine.at += got;
      scanStep();
    });
  });
}

function scanFd(mine, chunk, cb) {
  if (mine.fdChunk === chunk && mine.fd !== null) return cb(null, mine.fd);
  if (mine.fd !== null) fs.close(mine.fd, noop);
  mine.fd = null;
  fs.open(chunkFile(chunk), 'r', function (err, fd) {
    // Switched off, or replaced, while this open was in flight: the file
    // descriptor goes straight back, and nothing is written to a scan that
    // is gone - which is where the recorder used to die.
    if (scan !== mine) { if (!err) fs.close(fd, noop); return; }
    if (err) return cb(err);
    mine.fd = fd;
    mine.fdChunk = chunk;
    cb(null, fd);
  });
}

// The search ends: what it found, and by exhaustion (true) a stream's own
// empty answer where the pump has not said either.
function scanReport(exhausted) {
  var found = scan.found, base = scan.base;
  scanStop('report');
  if (found && tap && tap.sound.tracks === null) reportTracks(found);
  // A scan of older bytes must not replace the PMT the player is receiving.
  else if (exhausted && tap && !tap.said) reportTracks([]);
  if (playback && playback.firstPts >= 0) base = playback.firstPts;
  if (base >= 0 && tap && tap.connBase !== base && connPos >= first * job.chunkBytes) {
    tap.connBase = base;
    say({ sub: { a: base } });
  }
}

// A packet's PES PTS, where it starts one with a PTS; else -1. As lib/iptv.js.
function pesPts(p) {
  var at = 4;
  if (p[3] & 0x20) at += 1 + p[4];
  if (at + 14 > PACKET || p[at] !== 0 || p[at + 1] !== 0 || p[at + 2] !== 1 || !(p[at + 7] & 0x80)) return -1;
  return ((p[at + 9] & 0x0e) * 536870912) + (p[at + 10] << 22) + ((p[at + 11] & 0xfe) << 14) + (p[at + 12] << 7) + (p[at + 13] >> 1);
}

// A chunk the player is being sent: the tables and subtitle PIDs are read from it.
function tapFeed(buf, got) {
  if (!tap) return;
  tap.sound.feed(buf.slice(0, got));
}
// The parent reads one JSON line at a time and bounds the read (lib/iptv-
// timeshift.js): a big caption's worth of packets is split into batches
// whose lines stay far under it, so none of a page is ever dropped.
var FLUSH_BYTES = 12 * 1024;
function tapFlush() {
  if (!tap) return;
  var base = playback && playback.firstPts >= 0 ? playback.firstPts : tap.base;
  if (tap.latest >= 0 && (base !== tap.sentBase || tap.latest !== tap.sentLatest)) {
    tap.sentBase = base;
    tap.sentLatest = tap.latest;
    say({ sub: { v: [base, tap.latest] } });
  }
  tapBatch('p', tap.b64);
  tap.b64 = [];
  if (tap.text) tapBatch('x', tap.text.take());
}

function tapBatch(key, items) {
  if (!items.length) return;
  var sub = {}, batch = [];
  sub[key] = [];
  var envelope = JSON.stringify({ sub: sub }).length, size = envelope;
  for (var i = 0; i < items.length; i++) {
    var bytes = Buffer.byteLength(JSON.stringify(items[i]), 'utf8') + 1;
    if (batch.length && size + bytes >= FLUSH_BYTES) {
      sub[key] = batch;
      say({ sub: sub });
      batch = [];
      size = envelope;
    }
    batch.push(items[i]);
    size += bytes;
  }
  if (batch.length) {
    sub[key] = batch;
    say({ sub: sub });
  }
}

// ---------------------------------------------------------------- recording

function record() {
  var bin = job.client, wget = /wget$/.test(bin);
  // -N: curl holds its output to a pipe in a buffer otherwise, and a
  // channel's first seconds with it.
  var args = wget
    ? ['-q', '-T', '20', '-U', job.ua, '-O', '-', '--', job.url]
    : ['-sS', '-N', '-f', '-L', '--max-redirs', '5', '--proto', '=http,https', '--proto-redir', '=http,https',
       '--connect-timeout', '10', '--speed-limit', '1', '--speed-time', '20', '-A', job.ua, '--', job.url];
  var proc;
  try { proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return quit('no-client'); }
  recorder = proc;
  synced = false;
  pendingSync = null;
  say({ child: proc.pid });
  var errText = '', got = 0;
  proc.stdout.on('data', function (d) {
    got += d.length;
    proc.stdout.pause();
    feed(d, function () { if (recorder === proc && !ended) proc.stdout.resume(); });
  });
  proc.stderr.on('data', function (d) { if (errText.length < 400) errText += d; });
  proc.on('error', noop);
  proc.on('close', function (code, signal) {
    if (ended || recorder !== proc) return;
    recorder = null;
    if (signal === 'SIGABRT' && !got && ++aborts <= ABORT_RETRIES) {
      return setTimeout(function () { if (!ended) record(); }, ABORT_WAIT_MS);
    }
    var m = /(?:error|ERROR)[^0-9]*(\d{3})/.exec(errText);
    var status = m ? +m[1] : 0;
    // Refused before a byte came: no use asking again, the server plays it directly.
    if (!gotBytes) return quit(status ? 'http' : signal === 'SIGABRT' ? 'aborted' : code === 127 ? 'no-client' : 'network', status);
    if (got > 0) tries = 0;
    if (++tries > RETRIES) return quit('network', status);
    aborts = 0;
    setTimeout(function () { if (!ended) record(); }, RETRY_MS[Math.min(tries - 1, RETRY_MS.length - 1)]);
  });
}

function recordRelay() {
  if (ended) return;
  var buf = allocBuffer(READ_BYTES);
  fs.read(3, buf, 0, buf.length, null, function (err, got) {
    if (err || !got) return quit('network');
    feed(buf.slice(0, got), recordRelay);
  });
}

// The first packet boundary: a sync byte with two more a packet apart.
function syncAt(b) {
  for (var i = 0; i + 2 * PACKET < b.length; i++) {
    if (b[i] === SYNC && b[i + PACKET] === SYNC && b[i + 2 * PACKET] === SYNC) return i;
  }
  return -1;
}

function feed(d, next) {
  if (ended) return;
  if (!synced) {
    d = pendingSync ? Buffer.concat([pendingSync, d]) : d;
    pendingSync = null;
    var at = syncAt(d);
    if (at < 0) {
      unsynced += d.length;
      if (unsynced > SYNC_GIVE_UP) return quit('format');
      // Two packets kept for the next piece to complete; the rest was not TS.
      pendingSync = d.length > 3 * PACKET ? d.slice(d.length - 3 * PACKET) : d;
      return next();
    }
    d = d.slice(at);
    synced = true;
    // A download that dropped part way through a packet: the rest of it is
    // filler, so the next one starts on a boundary again.
    var part = written % PACKET;
    if (part) {
      var fill = allocBuffer(PACKET - part);
      fill.fill(0xff);
      d = Buffer.concat([fill, d]);
    }
  }
  // One write at a time, in order: the download waits for the stick, which
  // writes about 30 MB/s against a channel's 1.
  writeBytes(d, function (err) {
    if (err) return quit('disk');
    if (!gotBytes) {
      gotBytes = true;
      if (job.relay) say({ port: server.address().port });
      var list = waiting;
      waiting = [];
      list.forEach(attach);
    }
    next();
  });
}

function writeBytes(buf, cb) {
  if (!buf.length) return cb(null);
  var chunk = Math.floor(written / job.chunkBytes);
  var room = (chunk + 1) * job.chunkBytes - written;
  var part = buf.length > room ? buf.slice(0, room) : buf;
  openChunk(chunk, function (err, fd) {
    if (err) return cb(err);
    fs.write(fd, part, 0, part.length, null, function (e2, wrote) {
      if (e2 || !wrote) return cb(e2 || new Error('empty disk write'));
      written += wrote;
      evict();
      pump();
      writeBytes(buf.slice(wrote), cb);
    });
  });
}

function openChunk(chunk, cb) {
  if (writeChunk === chunk) return cb(null, writeFd);
  if (writeFd !== null) fs.close(writeFd, noop);
  writeFd = null;
  fs.open(chunkFile(chunk), 'w', 384, function (err, fd) {
    if (err) return cb(err);
    writeFd = fd;
    writeChunk = chunk;
    cb(null, fd);
  });
}

/*
 * The buffer's oldest chunks go once it is full, except the one a paused
 * player's place is in, for a little longer: the server sees how little is
 * left and Home plays on. Past that, the place moves on with the buffer.
 */
function evict() {
  var current = Math.floor(written / job.chunkBytes);
  while ((current - first) * job.chunkBytes > job.maxBytes) {
    var held = Math.floor(pos / job.chunkBytes) <= first;
    if (held && (current - first - HOLD_CHUNKS) * job.chunkBytes <= job.maxBytes) break;
    fs.unlink(chunkFile(first), noop);
    first++;
    if (pos < first * job.chunkBytes) pos = first * job.chunkBytes;
  }
}

// ---------------------------------------------------------------- serving

function respond(sock, code, text) {
  try { sock.end('HTTP/1.1 ' + code + ' ' + text + '\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); } catch (e) {}
}

function onConnection(sock) {
  var head = '';
  sock.on('error', noop);
  sock.setTimeout(10000, function () { if (head !== null) sock.destroy(); });
  function onData(d) {
    head += d.toString('binary');
    if (head.length > HEAD_MAX) return sock.destroy();
    var end = head.indexOf('\r\n\r\n');
    if (end === -1) return;
    sock.removeListener('data', onData);
    sock.setTimeout(0);
    var text = head.slice(0, end);
    head = null;
    request(sock, text);
  }
  sock.on('data', onData);
}

/*
 * GET /<token>/live.ts goes on from the last place, which a reconnect after
 * a stall keeps; ?live=1 starts at the live point and ?behind=<seconds> that
 * long before it, for Home's rewind and forward. Anything else in the query
 * is Home's own (gh=, asking past a cache) and ignored.
 */
function request(sock, text) {
  var m = /^(GET|HEAD) (\/[^ ]*) HTTP\/1\.[01]/.exec(text);
  if (!m) return respond(sock, 400, 'Bad Request');
  var q = m[2].indexOf('?');
  var p = q === -1 ? m[2] : m[2].slice(0, q);
  if (p !== '/' + job.token + '/live.ts') return respond(sock, 404, 'Not Found');
  // An explicit seek wins over resume, which maps a player's elapsed time back to disk.
  // Without either, the next reader continues from the last place.
  var query = q === -1 ? '' : m[2].slice(q + 1), seek = null;
  var behind = /(^|&)behind=(\d{1,6})(&|$)/.exec(query);
  if (behind) seek = +behind[2];
  else if (/(^|&)live=1(&|$)/.test(query)) seek = 0;
  if (m[1] === 'HEAD') {
    try { sock.end(header()); } catch (e) {}
    return;
  }
  var wanted = timeshiftSound.request(query);
  var w = { sock: sock, seek: seek, pick: wanted.pick, resume: wanted.resume };
  if (gotBytes) return attach(w);
  waiting.push(w);
  setTimeout(function () {
    var i = waiting.indexOf(w);
    if (i === -1) return;
    waiting.splice(i, 1);
    respond(sock, 504, 'Gateway Timeout');
  }, FIRST_BYTES_MS);
}

function header() {
  return 'HTTP/1.1 200 OK\r\nContent-Type: video/mp2t\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n';
}

// One player at a time: a new request takes over from the last.
function attach(w) {
  var sock = w.sock, seek = w.seek;
  if (reader) drop(reader);
  if (seek === null && w.resume && playback) {
    var offset = resumePosition(playback, w.resume);
    if (offset >= 0) pos = Math.max(first * job.chunkBytes, offset);
  }
  if (seek !== null) {
    // By the recording's average rate: within a few seconds on a channel of steady bitrate.
    var secs = (Date.now() - startedAt) / 1000;
    var back = secs > 0 ? Math.round(seek * written / secs) : 0;
    var preroll = job.prerollBytes > 0 ? job.prerollBytes : Math.max(LIVE_PREROLL, secs > 0 ? Math.round(LIVE_PREROLL_S * written / secs) : 0);
    pos = Math.max(first * job.chunkBytes, written - Math.max(back, Math.min(written, preroll)));
  }
  pos = Math.max(first * job.chunkBytes, pos - pos % PACKET);
  connPos = pos;
  playback = new timeshiftSound.Playback(w.pick, job, connPos, function (info) { say({ sound: info }); });
  if (tap) {
    // Each player connection starts a new cue run and packet boundary.
    say({ sub: { c: 1 } });
    tapReader();
    tap.connBase = -1;
    startScan(connPos);
  }
  var r = { sock: sock, fd: null, fdChunk: -1, busy: false };
  reader = r;
  sock.on('close', function () { if (reader === r) drop(r); });
  sock.on('drain', pump);
  sock.write(header());
  pump();
}

function drop(r) {
  if (reader === r) reader = null;
  if (r.fd !== null) fs.close(r.fd, noop);
  r.fd = null;
  try { r.sock.destroy(); } catch (e) {}
}

function readerFd(r, chunk, cb) {
  if (r.fdChunk === chunk && r.fd !== null) return cb(null, r.fd);
  if (r.fd !== null) fs.close(r.fd, noop);
  r.fd = null;
  fs.open(chunkFile(chunk), 'r', function (err, fd) {
    if (reader !== r) { if (!err) fs.close(fd, noop); return; }
    if (err) return cb(err);
    r.fd = fd;
    r.fdChunk = chunk;
    cb(null, fd);
  });
}

// The next piece from the stick to the player, while it takes it.
function pump() {
  var r = reader;
  if (!r || r.busy || ended) return;
  if (pos < first * job.chunkBytes) pos = first * job.chunkBytes;
  var at = pos, avail = written - at;
  if (avail <= 0) return;
  var chunk = Math.floor(at / job.chunkBytes);
  var n = Math.min(READ_BYTES, avail, (chunk + 1) * job.chunkBytes - at);
  r.busy = true;
  readerFd(r, chunk, function (err, fd) {
    if (err) { r.busy = false; return drop(r); }
    // A new buffer each time: one handed to write() may still be queued.
    var buf = allocBuffer(n);
    fs.read(fd, buf, 0, n, at - chunk * job.chunkBytes, function (e2, got) {
      r.busy = false;
      if (reader !== r) return;
      if (e2 || !got) return drop(r);
      // The buffer moved past this place while it was read.
      if (pos !== at) return setImmediate(pump);
      pos = at + got;
      var out = playback.feed(got === n ? buf : buf.slice(0, got), at);
      if (tap) { tapFeed(buf, got); tapFlush(); }
      if (!out || r.sock.write(out)) setImmediate(pump);
    });
  });
}

// ---------------------------------------------------------------- start

function status() {
  if (ended) return;
  var secs = (Date.now() - startedAt) / 1000;
  say({ s: [written, written - first * job.chunkBytes, written - pos, secs > 0 ? Math.round(written / secs) : 0, reader ? 1 : 0] });
}

function valid(j) {
  return j && (j.relay === true || (typeof j.url === 'string' && /^https?:\/\//i.test(j.url) && typeof j.client === 'string')) &&
    typeof j.dir === 'string' && typeof j.token === 'string' && /^[0-9a-f]{16,64}$/.test(j.token) &&
    typeof j.ua === 'string' && j.maxBytes > 0 && j.chunkBytes > 0 && j.chunkBytes % PACKET === 0;
}

function begin(j) {
  if (!valid(j)) return quit('job');
  job = j;
  job.program = typeof j.program === 'number' ? j.program : 0;
  job.radio = j.radio === true;
  startedAt = Date.now();
  server = net.createServer(onConnection);
  server.on('error', function () { quit('listen'); });
  server.listen(0, '127.0.0.1', function () {
    if (j.relay) return recordRelay();
    say({ port: server.address().port });
    // From a timer, never from a callback a handle closes in (ABORT_RETRIES).
    setTimeout(record, 0);
  });
  setInterval(status, j.statusMs > 0 ? j.statusMs : STATUS_MS);
}

var input = '';
process.stdin.on('data', function (d) {
  input += d;
  var i;
  while ((i = input.indexOf('\n')) !== -1) {
    var line = input.slice(0, i);
    input = input.slice(i + 1);
    if (job) {
      // Control lines after the job: the subtitle tap on and off.
      var c;
      try { c = JSON.parse(line); } catch (e) { continue; }
      if (c && c.k === 'subs') { if (c.on) tapOn(c.fwd); else tapOff(); }
      continue;
    }
    if (line.length > 16384) { quit('job'); return; }
    var j;
    try { j = JSON.parse(line); } catch (e) { return quit('job'); }
    begin(j);
  }
});
process.stdin.on('end', function () { quit(null); });
process.stdin.on('error', function () { quit(null); });
process.stdin.resume();
