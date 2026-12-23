/**
 * test/test-iptv-dvbsub.js - lib/iptv-dvbsub reads a channel's DVB subtitles:
 * the display sets of its PID put together from packets, their pictures drawn
 * from both fields with the colours sent, and kept as cues of PNGs with their
 * place and PTS, an empty one where the screen is cleared.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var zlib = require('zlib');
var dvbsub = require('../server/lib/iptv-dvbsub');
var toBuffer = require('../server/lib/util').toBuffer;

console.log('Running test-iptv-dvbsub.js ...');

var PID = 0x961, PAGE = 1, EXTRA = 2;

function two(n) { return [(n >> 8) & 255, n & 255]; }
function segment(type, page, data) { return [0x0f, type].concat(two(page), two(data.length), data); }
var cc = 0;
function packets(pts, segments) {
  var body = [0x20, 0];
  segments.forEach(function (s) { body = body.concat(s); });
  body.push(0xff);
  var bytes = [0, 0, 1, 0xbd].concat(two(body.length + 8), [0x80, 0x80, 5,
    0x21 | ((pts / 536870912) & 0x0e), (pts >> 22) & 0xff, ((pts >> 14) & 0xfe) | 1, (pts >> 7) & 0xff, ((pts << 1) & 0xfe) | 1], body), out = [];
  for (var at = 0; at < bytes.length; at += 184) {
    var p = [0x47, (at === 0 ? 0x40 : 0) | (PID >> 8), PID & 0xff, 0x10 | (cc++ & 15)].concat(bytes.slice(at, at + 184));
    while (p.length < 188) p.push(0xff);
    out.push(toBuffer(p));
  }
  return out;
}

// Pixels as 4-bit strings: single ones, a run of 4 to 7 as a run, and the end of the line.
function line4(pixels) {
  var bits = '', n;
  function put(v, w) { v = v.toString(2); while (v.length < w) v = '0' + v; bits += v; }
  for (var i = 0; i < pixels.length; i += n) {
    n = 1;
    while (n < 7 && pixels[i + n] === pixels[i]) n++;
    if (n >= 4) { put(0, 4); put(2, 2); put(n - 4, 2); put(pixels[i], 4); }
    else if (pixels[i]) { put(pixels[i], 4); n = 1; }
    else { put(0, 4); put(12, 4); n = 1; }
  }
  put(0, 4); put(0, 4);
  while (bits.length % 8) bits += '0';
  var out = [0x11];
  for (i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return out.concat([0xf0]);
}
function objectOf(id, rows) {
  var top = [], bottom = [];
  rows.forEach(function (r, i) { if (i % 2) bottom = bottom.concat(line4(r)); else top = top.concat(line4(r)); });
  return two(id).concat([0], two(top.length), two(bottom.length), top, bottom);
}
function pageOf(state, regions, hold) {
  var d = [hold || 10, state << 2];
  regions.forEach(function (r) { d = d.concat([r[0], 0], two(r[1]), two(r[2])); });
  return d;
}
function regionOf(id, w, h, depth, table, fill, objects) {
  var d = [id, fill === null ? 0 : 8].concat(two(w), two(h), [(depth << 5) | (depth << 2), table, 0, (fill || 0) << 4]);
  objects.forEach(function (o) { d = d.concat(two(o[0]), two(o[1]), two(o[2])); });
  return d;
}

// The picture of a PNG: its size, and each pixel's [r, g, b, a].
function read(base64, cb) {
  var b = toBuffer(base64, 'base64'), at = 8, parts = {};
  while (at < b.length) {
    var n = b.readUInt32BE(at);
    parts[b.toString('ascii', at + 4, at + 8)] = b.slice(at + 8, at + 8 + n);
    at += 12 + n;
  }
  var w = parts.IHDR.readUInt32BE(0), h = parts.IHDR.readUInt32BE(4);
  // Not inflateSync, which node 0.10 does not have.
  zlib.inflate(parts.IDAT, function (err, raw) {
    if (err) throw err;
    cb({ w: w, h: h, at: function (x, y) {
      var c = raw[y * (w + 1) + 1 + x];
      return [parts.PLTE[c * 3], parts.PLTE[c * 3 + 1], parts.PLTE[c * 3 + 2], parts.tRNS[c]];
    } });
  });
}

var track = { pid: PID, lang: 'eng', page: PAGE, extra: EXTRA }, id = dvbsub.idOf(track);
var subs = new dvbsub.DvbSub([track]);
function feed(list) { list.forEach(function (p) { subs.packet(p, PID); }); }
assert.strictEqual(id, 'D2401-1');

var ROWS = [[1, 1, 1, 1, 1, 2, 0, 0, 0, 0, 3, 3], [1, 0, 0, 2, 2, 2, 2, 2, 2, 2, 0, 1], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]];
// White, yellow and black, as [entry, Y, Cr, Cb, T].
var TABLE = [4, 0];
[[1, 235, 128, 128, 0], [2, 210, 146, 16, 0], [3, 16, 128, 128, 0]].forEach(function (c) { TABLE = TABLE.concat([c[0], 0x5f], c.slice(1)); });

// A normal page before any that starts afresh: nothing whole to show.
feed(packets(90000, [segment(0x10, PAGE, pageOf(0, [[1, 100, 480]])), segment(0x80, PAGE, [])]));
feed(packets(180000, [segment(0x14, PAGE, [0].concat(two(1919), two(1079))), segment(0x10, PAGE, pageOf(2, [[1, 600, 900]], 7)),
  segment(0x11, PAGE, regionOf(1, 40, 10, 2, 4, 0, [[9, 20, 4]])), segment(0x12, PAGE, TABLE), segment(0x13, PAGE, objectOf(9, ROWS)), segment(0x80, PAGE, [])]));
// Another page's segments on the same PID are not this one's.
feed(packets(200000, [segment(0x10, 5, pageOf(2, []))]));
// Cleared, and cleared again.
feed(packets(360000, [segment(0x10, PAGE, pageOf(0, [])), segment(0x80, PAGE, [])]));
feed(packets(370000, [segment(0x10, PAGE, pageOf(0, [])), segment(0x80, PAGE, [])]));
// The standard colours, where no table was sent, and a colour the region is filled with.
feed(packets(450000, [segment(0x10, PAGE, pageOf(2, [[3, 10, 20]])), segment(0x11, PAGE, regionOf(3, 8, 6, 2, 0, 1, []))]));
// Cut short: dropped, and the next one is read.
feed(packets(540000, [segment(0x10, PAGE, pageOf(2, [[1, 0, 0]])), segment(0x11, PAGE, regionOf(1, 40, 10, 2, 4, 0, [[9, 0, 0]])),
  segment(0x13, PAGE, two(9).concat([0], two(2), two(0), [0x11, 0x11]))]));
feed(packets(630000, [segment(0x10, PAGE, pageOf(2, [[3, 10, 20]])), segment(0x11, PAGE, regionOf(3, 8, 6, 2, 0, 7, []))]));

(function ready() {
  var cues = subs.cues(id, 0);
  if (cues.length < 4) return setTimeout(ready, 10);
  assert.deepEqual(cues.map(function (c) { return [c.pts, c.images.length]; }), [[180000, 1], [360000, 0], [450000, 1], [630000, 1]]);
  read(cues[0].images[0].png, function (pic) {
    read(cues[2].images[0].png, function (red) {
      read(cues[3].images[0].png, function (white) { check(cues, pic, red, white); });
    });
  });
})();

function check(cues, pic, red, white) {
  var c = cues[0], i = c.images[0];
  assert.deepEqual([c.width, c.height, c.hold], [1920, 1080, 7]);
  assert.deepEqual([i.x, i.y, i.w, i.h], [620, 904, 12, 4], 'cut to what can be seen, at its place on the screen');
  assert.deepEqual([pic.w, pic.h], [12, 4]);
  var COLOURS = [[0, 0, 0, 0], [255, 255, 255, 255], null, [0, 0, 0, 255]];
  ROWS.forEach(function (r, y) {
    r.forEach(function (n, x) {
      var got = pic.at(x, y);
      if (n === 2) assert.ok(got[0] > 240 && got[1] > 210 && got[2] < 20 && got[3] === 255, 'yellow: ' + got);
      else assert.deepEqual(got, COLOURS[n], x + ',' + y);
    });
  });
  assert.deepEqual(red.at(0, 0), [255, 0, 0, 255], 'colour 1 of the standard table');
  assert.deepEqual(white.at(7, 5), [255, 255, 255, 255]);
  console.log('  ✓ display sets are drawn, placed, timed and cleared, and a damaged one is passed over');
  assert.deepEqual(subs.cues(id, cues[2].seq).map(function (x) { return x.pts; }), [630000], 'only those after the last one read');
  assert.deepEqual(subs.cues('D1-1', 0), []);
  for (var n = 0; n < 60; n++) feed(packets(700000 + n * 9000, [segment(0x10, PAGE, pageOf(2, [[3, n, 20]])), segment(0x11, PAGE, regionOf(3, 8, 6, 2, 0, 7, []))]));
  assert.strictEqual(subs.tracks[id].cues.length, dvbsub.MAX_CUES);
  console.log('  ✓ Home gets the new ones, and only so many are kept');
  console.log('test-iptv-dvbsub.js passed');
}
