/**
 * test/test-iptv-tsaudio.js - lib/iptv-tsaudio reads a tuner's sound tracks
 * from the PMT and, with one chosen by PID or language, rewrites the PMT to
 * list that one alone and drops the others' packets. Nothing chosen, or a
 * choice the stream does not have, the stream passes as it came.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var tsaudio = require('../server/lib/iptv-tsaudio');

console.log('Running test-iptv-tsaudio.js ...');

var PMT = 0x3a, VIDEO = 0x218, POL = 0x35c, ORG = 0x35d, POL_AD = 0x35e, TELETEXT = 0x252;

function blank() {
  var b = Buffer.alloc ? Buffer.alloc(188) : new Buffer(188);
  b.fill(0xff);
  b[0] = 0x47;
  return b;
}

function header(b, pid, start, cc) {
  b[1] = (start ? 0x40 : 0) | (pid >> 8);
  b[2] = pid & 0xff;
  b[3] = 0x10 | (cc & 15);
}

// A section in one packet, its length and CRC filled in.
function section(pid, body) {
  var b = blank();
  header(b, pid, true, 0);
  b[4] = 0;
  var bytes = body.slice();
  var length = bytes.length - 3 + 4;
  bytes[1] = 0xb0 | (length >> 8);
  bytes[2] = length & 0xff;
  for (var i = 0; i < bytes.length; i++) b[5 + i] = bytes[i];
  var crc = tsaudio.crc32(b, 5, 5 + bytes.length);
  b[5 + bytes.length] = crc >>> 24;
  b[6 + bytes.length] = (crc >>> 16) & 0xff;
  b[7 + bytes.length] = (crc >>> 8) & 0xff;
  b[8 + bytes.length] = crc & 0xff;
  return b;
}

function es(type, pid, descriptors) {
  return [type, 0xe0 | (pid >> 8), pid & 0xff, 0xf0, descriptors.length].concat(descriptors);
}
function lang(code, audioType) { return [0x0a, 4, code.charCodeAt(0), code.charCodeAt(1), code.charCodeAt(2), audioType || 0]; }

var PAT = section(0, [0x00, 0, 0, 0, 1, 0xc1, 0, 0, 0, 1, 0xe0 | (PMT >> 8), PMT & 0xff]);
// As TVN 7 HD comes from the tuner: Polish in MPEG audio, the original in AC-3 (a private stream), teletext.
function pmtPacket(pcrPid, extra) {
  return section(PMT, [0x02, 0, 0, 0, 1, 0xc1, 0, 0, 0xe0 | (pcrPid >> 8), pcrPid & 0xff, 0xf0, 0]
    .concat(es(0x1b, VIDEO, []))
    .concat(es(0x03, POL, lang('pol')))
    .concat(es(0x06, ORG, lang('org').concat([0x6a, 1, 0])))
    .concat(extra || [])
    .concat(es(0x06, TELETEXT, lang('pol').slice(0, 5).concat([0x56, 0]))));
}

function data(pid, start, cc, fill) {
  var b = blank();
  header(b, pid, start, cc);
  for (var i = 4; i < 188; i++) b[i] = fill;
  return b;
}

function stream(pmt) {
  var out = [PAT, pmt];
  for (var n = 0; n < 4; n++) {
    out.push(data(VIDEO, n === 0, n, 1), data(POL, n === 0, n, 2), data(ORG, n === 0, n, 3), data(TELETEXT, n === 0, n, 4));
  }
  out.push(pmt);
  return Buffer.concat(out);
}

function pids(buf) {
  var out = [];
  for (var i = 0; i + 188 <= buf.length; i += 188) out.push(((buf[i + 1] & 0x1f) << 8) | buf[i + 2]);
  return out;
}

// The ES PIDs a PMT packet lists, after checking its CRC.
function listed(buf) {
  for (var i = 0; i + 188 <= buf.length; i += 188) {
    var p = buf.slice(i, i + 188);
    if ((((p[1] & 0x1f) << 8) | p[2]) !== PMT) continue;
    var s = 5, end = s + 3 + (((p[s + 1] & 0x0f) << 8) | p[s + 2]);
    assert.equal(tsaudio.crc32(p, s, end - 4), p.readUInt32BE(end - 4), 'the PMT\'s CRC is right');
    var out = [];
    for (var k = s + 12 + (((p[s + 10] & 0x0f) << 8) | p[s + 11]); k < end - 4; k += 5 + (((p[k + 3] & 0x0f) << 8) | p[k + 4])) {
      out.push(((p[k + 1] & 0x1f) << 8) | p[k + 2]);
    }
    return out;
  }
  return null;
}

function run(want, input, cut) {
  var f = new tsaudio.TsAudio(want), seen = [], parts = [];
  f.onTracks = function (tracks, chosen) { seen.push({ tracks: tracks, chosen: chosen }); };
  if (!cut) parts.push(f.feed(input));
  else for (var i = 0; i < input.length; i += cut) parts.push(f.feed(input.slice(i, i + cut)));
  return { out: Buffer.concat(parts), seen: seen, filter: f };
}

var input = stream(pmtPacket(VIDEO));

// Nothing chosen: the same bytes, and the tracks learnt.
var r = run(null, input);
assert.ok(r.out.equals ? r.out.equals(input) : r.out.toString('hex') === input.toString('hex'), 'passes unchanged');
assert.deepEqual(r.seen.length, 1, 'told once, though the PMT came twice');
assert.deepEqual(r.seen[0].tracks, [
  { pid: POL, lang: 'pol', codec: 'MPEG', ad: false },
  { pid: ORG, lang: 'org', codec: 'AC-3', ad: false }
], 'two sound tracks, teletext not among them');
assert.equal(r.seen[0].chosen, -1);

// The original by its PID: the PMT lists it alone and the Polish track's packets are gone.
r = run({ pid: ORG }, input);
assert.deepEqual(listed(r.out), [VIDEO, ORG, TELETEXT]);
assert.equal(pids(r.out).filter(function (x) { return x === POL; }).length, 0, 'Polish packets dropped');
assert.equal(pids(r.out).filter(function (x) { return x === ORG; }).length, 4);
assert.equal(pids(r.out).filter(function (x) { return x === TELETEXT; }).length, 4, 'teletext kept');
assert.equal(r.seen[0].chosen, ORG);

// The same by language, and in pieces of any size.
[1, 7, 188, 200, 1000].forEach(function (cut) {
  var byLang = run({ lang: 'org' }, input, cut);
  assert.equal(byLang.out.toString('hex'), r.out.toString('hex'), 'cut every ' + cut + ' bytes');
});

// A language the channel lacks, or a PID it lacks: passes unchanged.
assert.equal(run({ lang: 'eng' }, input).out.toString('hex'), input.toString('hex'));
assert.equal(run({ pid: 0x999 }, input).out.toString('hex'), input.toString('hex'));

// The PCR on a sound track not chosen: unlisted, but its packets still go.
var pcrOnPol = stream(pmtPacket(POL));
r = run({ pid: ORG }, pcrOnPol);
assert.deepEqual(listed(r.out), [VIDEO, ORG, TELETEXT]);
assert.equal(pids(r.out).filter(function (x) { return x === POL; }).length, 4, 'the PCR\'s packets kept');

// By language, the description for the visually impaired only when nothing else is in it.
var withAd = stream(pmtPacket(VIDEO, es(0x03, POL_AD, lang('pol', 3))));
r = run({ lang: 'pol' }, withAd);
assert.equal(r.seen[0].chosen, POL);
assert.ok(r.seen[0].tracks.some(function (t) { return t.pid === POL_AD && t.ad; }), 'the description is marked');

// As the receiver streams: the transponder's whole PAT, and a PMT over two packets.
var PROGRAM = 0x3dd3, OTHER_PMT = 0x34;
function sectionBytes(body) {
  var bytes = body.slice(), length = bytes.length - 3 + 4;
  bytes[1] = 0xb0 | (length >> 8);
  bytes[2] = length & 0xff;
  var b = Buffer.from ? Buffer.from(bytes.concat([0, 0, 0, 0])) : new Buffer(bytes.concat([0, 0, 0, 0]));
  b.writeUInt32BE(tsaudio.crc32(b, 0, b.length - 4), b.length - 4);
  return b;
}
function packetsOf(pid, sec, cc) {
  var out = [], at = 0;
  while (at < sec.length) {
    var b = blank(), w = 4;
    header(b, pid, at === 0, cc++);
    if (at === 0) b[w++] = 0;
    var n = Math.min(188 - w, sec.length - at);
    sec.copy(b, w, at, at + n);
    at += n;
    out.push(b);
  }
  return out;
}
var bigPat = section(0, [0x00, 0, 0, 0, 1, 0xc1, 0, 0, 0, 0, 0xe0, 0x10,
  0x3d, 0xcd, 0xe0 | (OTHER_PMT >> 8), OTHER_PMT & 0xff,
  PROGRAM >> 8, PROGRAM & 0xff, 0xe0 | (PMT >> 8), PMT & 0xff]);
var programInfo = [];
for (var n = 0; n < 26; n++) programInfo = programInfo.concat([0x09, 4, 0x0b, 0x01, 0xe4, n]);
var bigPmt = sectionBytes([0x02, 0, 0, PROGRAM >> 8, PROGRAM & 0xff, 0xc1, 0, 0, 0xe0 | (VIDEO >> 8), VIDEO & 0xff,
  0xf0 | (programInfo.length >> 8), programInfo.length & 0xff].concat(programInfo)
  .concat(es(0x1b, VIDEO, []))
  .concat(es(0x03, POL, lang('pol')))
  .concat(es(0x06, ORG, lang('org').concat([0x6a, 1, 0])))
  .concat(es(0x06, TELETEXT, lang('pol').slice(0, 5).concat([0x56, 0]))));
assert.ok(bigPmt.length > 184, 'the PMT takes two packets');
var real = Buffer.concat([bigPat].concat(packetsOf(PMT, bigPmt, 5), [data(VIDEO, true, 0, 1), data(POL, true, 0, 2), data(ORG, true, 0, 3)],
  packetsOf(PMT, bigPmt, 7), [data(POL, false, 1, 2), data(ORG, false, 1, 3)]));

// Unchanged without a choice, and without the program's number nothing is read from a PAT of several.
r = run(null, real);
assert.equal(r.out.toString('hex'), real.toString('hex'));
assert.equal(r.seen.length, 0, 'no PMT taken from a PAT of several programs without the channel\'s number');

function gathered(buf) {
  var parts = [];
  for (var i = 0; i + 188 <= buf.length; i += 188) {
    var p = buf.slice(i, i + 188);
    if ((((p[1] & 0x1f) << 8) | p[2]) !== PMT) continue;
    if (p[1] & 0x40) { if (parts.length) break; parts.push(p.slice(5)); } else if (parts.length) parts.push(p.slice(4));
  }
  var sec = Buffer.concat(parts);
  return sec.slice(0, 3 + (((sec[1] & 0x0f) << 8) | sec[2]));
}
var f2 = new tsaudio.TsAudio({ lang: 'org' }, PROGRAM), seen2 = [];
f2.onTracks = function (tracks, chosen) { seen2.push(chosen); };
var out2 = f2.feed(real);
assert.deepEqual(seen2, [ORG]);
var sec2 = gathered(out2);
assert.equal(tsaudio.crc32(sec2, 0, sec2.length - 4), sec2.readUInt32BE(sec2.length - 4), 'the rewritten PMT\'s CRC is right');
assert.equal(sec2.length, bigPmt.length - 11, 'the Polish track\'s entry is gone');
var pmtCc = [];
for (var j = 0; j + 188 <= out2.length; j += 188) if ((((out2[j + 1] & 0x1f) << 8) | out2[j + 2]) === PMT) pmtCc.push(out2[j + 3] & 15);
for (j = 1; j < pmtCc.length; j++) assert.equal(pmtCc[j], (pmtCc[j - 1] + 1) & 15, 'the PMT\'s continuity counter goes on by one');
assert.equal(pids(out2).filter(function (x) { return x === POL; }).length, 0, 'the Polish packets are dropped');

// Held across pieces: the same bytes out, however the stream is cut.
[1, 100, 188, 333].forEach(function (cut) {
  var f3 = new tsaudio.TsAudio({ lang: 'org' }, PROGRAM), parts3 = [];
  for (var i = 0; i < real.length; i += cut) parts3.push(f3.feed(real.slice(i, i + cut)));
  assert.equal(Buffer.concat(parts3).toString('hex'), out2.toString('hex'), 'cut every ' + cut + ' bytes');
});

// The teletext descriptor's subtitle pages: subtitles (type 2) and for the hard of hearing (5), not the index page (1).
var ttx = [0x56, 15, 0x70, 0x6f, 0x6c, (2 << 3) | 7, 0x77, 0x70, 0x6f, 0x6c, (1 << 3) | 1, 0x00, 0x65, 0x6e, 0x67, (5 << 3) | 0, 0x88];
var withTtx = section(PMT, [0x02, 0, 0, 0, 1, 0xc1, 0, 0, 0xe0 | (VIDEO >> 8), VIDEO & 0xff, 0xf0, 0]
  .concat(es(0x1b, VIDEO, [])).concat(es(0x03, POL, lang('pol'))).concat(es(0x06, TELETEXT, ttx)));
var fs4 = new tsaudio.TsAudio(null), subsSeen = null, packetsSeen = 0;
fs4.onTracks = function (tracks, chosen, subs) { subsSeen = subs; };
fs4.onPacket = function () { packetsSeen++; };
fs4.feed(Buffer.concat([PAT, withTtx, data(TELETEXT, true, 0, 4)]));
assert.deepEqual(subsSeen, [
  { pid: TELETEXT, lang: 'pol', magazine: 7, page: 0x77, hoh: false },
  { pid: TELETEXT, lang: 'eng', magazine: 8, page: 0x88, hoh: true }
], 'subtitle pages, magazine 0 as 8');
assert.equal(packetsSeen, 3, 'every packet handed on for teletext');
assert.equal(fs4.videoPid, VIDEO);
// Asked for by PID, the rest go on without being handed over, and the bytes out are the same.
var asked = [], all = new tsaudio.TsAudio(null), some = new tsaudio.TsAudio(null), mixed = Buffer.concat([PAT, withTtx, data(VIDEO, true, 0, 1), data(TELETEXT, true, 0, 4), data(VIDEO, false, 1, 1)]);
some.wants = function (pid, start) { return pid === TELETEXT || (pid === VIDEO && start); };
some.onPacket = function (p, pid) { asked.push(pid); };
assert.equal(some.feed(mixed).toString('hex'), all.feed(mixed).toString('hex'));
assert.deepEqual(asked.filter(function (pid) { return pid === VIDEO || pid === TELETEXT; }), [VIDEO, TELETEXT]);

// The subtitling descriptor: DVB's subtitles (0x14, HD) and those for the hard of hearing (0x24), not teletext named in it (0x01).
var dvb = [0x59, 24, 0x65, 0x6e, 0x67, 0x14, 0, 1, 0, 2, 0x65, 0x6e, 0x67, 0x24, 0, 3, 0, 3, 0x65, 0x6e, 0x67, 0x01, 0, 4, 0, 4];
var withDvb = section(PMT, [0x02, 0, 0, 0, 1, 0xc1, 0, 0, 0xe0 | (VIDEO >> 8), VIDEO & 0xff, 0xf0, 0]
  .concat(es(0x1b, VIDEO, [])).concat(es(0x03, POL, lang('pol'))).concat(es(0x06, TELETEXT, dvb)));
var fs5 = new tsaudio.TsAudio(null);
fs5.feed(Buffer.concat([PAT, withDvb]));
assert.deepEqual(fs5.subs, [
  { pid: TELETEXT, lang: 'eng', dvb: true, page: 1, extra: 2, hoh: false },
  { pid: TELETEXT, lang: 'eng', dvb: true, page: 3, extra: 3, hoh: true }
], 'DVB subtitles with their pages');

// A track by its PID, and by its language where a channel no longer has that PID.
fs5 = new tsaudio.TsAudio({ pid: 0x1abc, lang: 'org' }, PROGRAM);
fs5.feed(real);
var byLang = new tsaudio.TsAudio({ lang: 'org' }, PROGRAM);
byLang.feed(real);
assert.ok(byLang.chosen > 0);
assert.strictEqual(fs5.chosen, byLang.chosen);

// Bytes before the first packet's sync are skipped.
r = run(null, Buffer.concat([Buffer.from ? Buffer.from([1, 2, 3]) : new Buffer([1, 2, 3]), input]));
assert.equal(r.out.toString('hex'), input.toString('hex'));

// A radio station as the TV's player takes it: its sound with a black picture.
var RADIO = 0x2d6;
function pesStart(pid, cc, pts, fill) {
  var b = blank();
  header(b, pid, true, cc);
  // 00 00 01, stream id C0, no length, flags with a PTS, a 5-byte header, then the sound.
  var head = [0, 0, 1, 0xc0, 0, 0, 0x80, 0x80, 5, 0x21 | ((pts / 536870912) & 0x0e), (pts >> 22) & 0xff, ((pts >> 14) & 0xfe) | 1, (pts >> 7) & 0xff, ((pts << 1) & 0xfe) | 1];
  for (var i = 0; i < head.length; i++) b[4 + i] = head[i];
  for (i = 4 + head.length; i < 188; i++) b[i] = fill;
  return b;
}
function ptsOf(p) {
  var a = 4;
  if (p[3] & 0x20) a += 1 + p[4];
  return ((p[a + 9] & 0x0e) * 536870912) + (p[a + 10] << 22) + ((p[a + 11] & 0xfe) << 14) + (p[a + 12] << 7) + (p[a + 13] >> 1);
}
var radioPmt = section(PMT, [0x02, 0, 0, 0, 1, 0xc1, 0, 0, 0xe0 | (RADIO >> 8), RADIO & 0xff, 0xf0, 0].concat(es(0x04, RADIO, lang('pol'))));
// Half a second of sound: a PES start every 24 ms, and a packet between.
var radioParts = [PAT, radioPmt];
for (var k = 0; k < 21; k++) radioParts.push(pesStart(RADIO, 2 * k, 900000 + k * 2160, 0x41), data(RADIO, false, 2 * k + 1, 0x42));
var radioIn = Buffer.concat(radioParts);
var tsRadio = new tsaudio.TsAudio(null), mux = new tsaudio.RadioMux(tsRadio);
assert.strictEqual(mux.feed(tsRadio.feed(radioIn.slice(0, 188))), null, 'nothing before the PMT');
var radioOut = mux.feed(tsRadio.feed(radioIn.slice(188)));
var byPid = {};
for (var at = 0; at + 188 <= radioOut.length; at += 188) {
  var pk = radioOut.slice(at, at + 188), id = ((pk[1] & 0x1f) << 8) | pk[2];
  (byPid[id] = byPid[id] || []).push(pk);
}
assert.deepEqual(Object.keys(byPid).map(Number).sort(function (a, b) { return a - b; }), [0, RADIO, 0x1000, tsaudio.BLACK_PID],
  'its own PAT and PMT, its sound and the black picture, nothing else');
assert.equal(byPid[RADIO].length, 42, 'every packet of the sound');
assert.equal(Buffer.concat(byPid[RADIO]).toString('hex'), Buffer.concat(radioParts.slice(2)).toString('hex'), 'passed on as it came');
var pmtOut = byPid[0x1000][0], sec = pmtOut.slice(5), secEnd = 3 + (((sec[1] & 0x0f) << 8) | sec[2]);
assert.equal(tsaudio.crc32(sec, 0, secEnd - 4), sec.readUInt32BE(secEnd - 4), 'the PMT\'s CRC is right');

assert.equal(sec.slice(12, 17).toString('hex'), '1bfff0f000', 'H.264 on BLACK_PID');
function hex(list) { return list.map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
assert.equal(sec.slice(8, 10).toString('hex'), hex([0xe0 | (RADIO >> 8), RADIO & 0xff]), 'the PCR where the station sends it');
assert.equal(sec.slice(17, secEnd - 4).toString('hex'), hex(es(0x04, RADIO, lang('pol'))), 'the station\'s own entry for its sound');
// The black frames: 25 a second from the first PTS on, up to 0.2 s ahead of the sound.
var starts = byPid[tsaudio.BLACK_PID].filter(function (x) { return x[1] & 0x40; }).map(ptsOf);
assert.equal(starts[0], 900000);
assert.ok(starts.every(function (x, n) { return x === 900000 + n * 3600; }), 'one every 40 ms');
assert.equal(starts[starts.length - 1], 900000 + 20 * 2160 + 18000 - (900000 + 20 * 2160 + 18000 - 900000) % 3600, 'up to 0.2 s past the last sound');

console.log('ALL test-iptv-tsaudio.js assertions passed!\n');
