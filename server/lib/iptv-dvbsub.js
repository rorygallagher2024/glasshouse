/*
 * A channel's DVB subtitles, for the IPTV relay (lib/iptv relayStream, through
 * lib/iptv-tsaudio, which finds them in the PMT).
 *
 * UK Freeview through an HDHomeRun, among others, sends its subtitles as
 * pictures (ETSI EN 300 743), which neither the TV's own player nor Home's
 * shows. Each display set carries the PTS of the moment it is to show: a page
 * listing regions, their colours, and the pictures drawn in them. This keeps
 * each one as a cue: { seq, pts, hold, width, height, images }, every image a
 * PNG with its place on a screen of width by height; no images clears it.
 * Decoded here, Home's page only has to show the pictures.
 *
 * Strict ES5 for Node 0.12 on webOS 4.
 */
'use strict';

var zlib = require('zlib');
var util = require('./util');
var allocBuffer = util.allocBuffer;
var toBuffer = util.toBuffer;

var SYNC = 0x0f;
var PAGE = 0x10, REGION = 0x11, CLUT = 0x12, OBJECT = 0x13, DISPLAY = 0x14, END = 0x80;
// The most a PES can be by its 16-bit length: one held longer is dropped.
var MAX_PES = 65535 + 6;
// Cues kept: pictures, so fewer than teletext's lines. Home asks for them every 0.7 s.
var MAX_CUES = 24;
// No region is larger than an HD screen, and no page has more than these.
var MAX_AREA = 1920 * 1080, MAX_REGIONS = 16;

// Colours as [r, g, b, a]: those of a region with no table sent (EN 300 743, 10), by its bits a pixel.
function defaultColours(bits) {
  var out = [], i, on;
  if (bits === 2) return [[0, 0, 0, 0], [255, 255, 255, 255], [0, 0, 0, 255], [127, 127, 127, 255]];
  if (bits === 4) {
    for (i = 0; i < 16; i++) {
      on = i < 8 ? 255 : 127;
      out.push(i ? [i & 1 ? on : 0, i & 2 ? on : 0, i & 4 ? on : 0, 255] : [0, 0, 0, 0]);
    }
    return out;
  }
  for (i = 0; i < 256; i++) {
    if (!i) out.push([0, 0, 0, 0]);
    else if (i < 8) out.push([i & 1 ? 255 : 0, i & 2 ? 255 : 0, i & 4 ? 255 : 0, 63]);
    else {
      var third = i & 0x80 ? 43 : 85, two = i & 0x80 ? 85 : 170, low = (i & 0x88) === 0x80 ? 127 : 0;
      out.push([low + (i & 1 ? third : 0) + (i & 16 ? two : 0), low + (i & 2 ? third : 0) + (i & 32 ? two : 0),
        low + (i & 4 ? third : 0) + (i & 64 ? two : 0), (i & 0x88) === 8 ? 127 : 255]);
    }
  }
  return out;
}

function clamp(n) { return n < 0 ? 0 : n > 255 ? 255 : Math.round(n); }

// tracks: [{ pid, page, extra }], extra the page of what several languages share.
function DvbSub(tracks) {
  this.seq = 0;
  this.byPid = {};
  this.tracks = {};
  var self = this;
  (tracks || []).forEach(function (t) {
    var track = { id: idOf(t), pid: t.pid, page: t.page, extra: t.extra, cues: [], display: { w: 720, h: 576, x: 0, y: 0 },
      regions: {}, cluts: {}, shown: [], hold: 0, blank: true, ready: false };
    self.tracks[track.id] = track;
    (self.byPid[t.pid] = self.byPid[t.pid] || []).push(track);
  });
  this.pes = {};
}

// How Home names one: D, its PID and its page.
function idOf(t) { return 'D' + t.pid + '-' + t.page; }

// A packet of the stream; only the subtitles' PIDs are read.
DvbSub.prototype.packet = function (p, pid) {
  if (!this.byPid[pid]) return;
  var at = payloadAt(p);
  if (at < 0) return;
  var held = this.pes[pid];
  if (p[1] & 0x40) {
    if (held) this.readPes(pid, Buffer.concat(held.parts));
    var first = p.slice(at);
    held = this.pes[pid] = { parts: [first], size: first.length, length: first.length >= 6 ? (first[4] << 8) | first[5] : 0 };
  } else if (held) {
    held.parts.push(p.slice(at));
    held.size += 188 - at;
    if (held.size > MAX_PES) { this.pes[pid] = null; return; }
  } else return;
  if (held.length > 0 && held.size >= held.length + 6) {
    this.pes[pid] = null;
    this.readPes(pid, Buffer.concat(held.parts).slice(0, held.length + 6));
  }
};

DvbSub.prototype.readPes = function (pid, pes) {
  if (pes.length < 14 || pes[0] !== 0 || pes[1] !== 0 || pes[2] !== 1 || pes[3] !== 0xbd || !(pes[7] & 0x80)) return;
  var pts = ((pes[9] & 0x0e) * 536870912) + (pes[10] << 22) + ((pes[11] & 0xfe) << 14) + (pes[12] << 7) + (pes[13] >> 1);
  var at = 9 + pes[8];
  // DVB subtitles: data identifier 0x20, stream 0.
  if (at + 2 > pes.length || pes[at] !== 0x20 || pes[at + 1] !== 0) return;
  var segments = [];
  for (var k = at + 2; k + 6 <= pes.length && pes[k] === SYNC;) {
    var length = (pes[k + 4] << 8) | pes[k + 5];
    if (k + 6 + length > pes.length) break;
    segments.push({ type: pes[k + 1], page: (pes[k + 2] << 8) | pes[k + 3], data: pes.slice(k + 6, k + 6 + length) });
    k += 6 + length;
  }
  var self = this;
  this.byPid[pid].forEach(function (track) {
    var ours = segments.filter(function (s) { return s.page === track.page || s.page === track.extra; });
    // A stream cut short or damaged must not take the relay with it.
    try { self.show(track, ours, pts); } catch (e) { track.regions = {}; track.ready = false; }
  });
};

// A display set drawn, and kept as a cue where it changes what is on screen.
DvbSub.prototype.show = function (track, segments, pts) {
  var paged = false, drawn = false;
  segments.forEach(function (s) {
    if (s.type === DISPLAY) display(track, s.data);
    else if (s.type === PAGE && s.page === track.page) paged = page(track, s.data) || paged;
    else if (s.type === REGION) region(track, s.data);
    else if (s.type === CLUT) clut(track, s.data);
    else if (s.type === OBJECT) drawn = object(track, s.data) || drawn;
  });
  // Before the first page that starts afresh there is nothing whole to show.
  if (!track.ready || (!paged && !drawn)) return;
  var images = [];
  track.shown.forEach(function (at) {
    var r = track.regions[at.id];
    if (r) images.push({ r: r, x: at.x + track.display.x, y: at.y + track.display.y });
  });
  images = images.map(function (i) { return crop(track, i); }).filter(Boolean);
  if (!images.length && track.blank) return;
  track.blank = !images.length;
  var cue = { seq: ++this.seq, pts: pts, hold: track.hold, width: track.display.w, height: track.display.h, images: [], left: images.length };
  track.cues.push(cue);
  if (track.cues.length > MAX_CUES) track.cues.shift();
  images.forEach(function (i, n) {
    png(i, function (data) {
      cue.images[n] = { x: i.x, y: i.y, w: i.w, h: i.h, png: data };
      cue.left--;
    });
  });
};

// A track's cues after seq, as far as their pictures are ready: a later one never goes before an earlier.
DvbSub.prototype.cues = function (id, since) {
  var track = this.tracks[id], out = [];
  for (var i = 0; track && i < track.cues.length; i++) {
    var c = track.cues[i];
    if (c.seq <= since) continue;
    if (c.left) break;
    out.push({ seq: c.seq, pts: c.pts, hold: c.hold, width: c.width, height: c.height, images: c.images.filter(function (x) { return x.png; }) });
  }
  return out;
};

function display(track, d) {
  if (d.length < 5) return;
  var next = { w: ((d[1] << 8) | d[2]) + 1, h: ((d[3] << 8) | d[4]) + 1, x: 0, y: 0 };
  // A window: the regions are placed inside it.
  if ((d[0] & 8) && d.length >= 13) { next.x = (d[5] << 8) | d[6]; next.y = (d[9] << 8) | d[10]; }
  if (next.w * next.h <= 4 * MAX_AREA) track.display = next;
}

function page(track, d) {
  if (d.length < 2) return false;
  var state = (d[1] >> 2) & 3;
  track.hold = d[0];
  // 1, all of it sent again, or 2, a new page: what was kept goes.
  if (state) {
    track.regions = {};
    track.cluts = {};
    track.ready = true;
  }
  track.shown = [];
  for (var k = 2; k + 6 <= d.length && track.shown.length < MAX_REGIONS; k += 6) {
    track.shown.push({ id: d[k], x: (d[k + 2] << 8) | d[k + 3], y: (d[k + 4] << 8) | d[k + 5] });
  }
  return true;
}

function region(track, d) {
  if (d.length < 10) return;
  var id = d[0], w = (d[2] << 8) | d[3], h = (d[4] << 8) | d[5], bits = [0, 2, 4, 8][(d[6] >> 2) & 7] || 0;
  if (!bits || !w || !h || w * h > MAX_AREA) return;
  var r = track.regions[id];
  if (!r && Object.keys(track.regions).length >= MAX_REGIONS) return;
  if (!r || r.w !== w || r.h !== h || r.bits !== bits) {
    r = track.regions[id] = { w: w, h: h, bits: bits, pixels: allocBuffer(w * h), objects: {} };
    r.pixels.fill(0);
  }
  r.clut = d[7];
  if (d[1] & 8) r.pixels.fill(bits === 8 ? d[8] : bits === 4 ? d[9] >> 4 : (d[9] >> 2) & 3);
  r.objects = {};
  for (var k = 10; k + 6 <= d.length;) {
    var object = (d[k] << 8) | d[k + 1], type = d[k + 2] >> 6;
    r.objects[object] = r.objects[object] || [];
    // No real page has so many, and each one is drawn.
    if (r.objects[object].length < 64) r.objects[object].push({ x: ((d[k + 2] & 0x0f) << 8) | d[k + 3], y: ((d[k + 4] & 0x0f) << 8) | d[k + 5] });
    k += type === 1 || type === 2 ? 8 : 6;
  }
}

function clut(track, d) {
  if (d.length < 2) return;
  var c = track.cluts[d[0]] = track.cluts[d[0]] || {};
  for (var k = 2; k + 2 <= d.length;) {
    var entry = d[k], flags = d[k + 1], y, cr, cb, t;
    if (flags & 1) {
      if (k + 6 > d.length) return;
      y = d[k + 2]; cr = d[k + 3]; cb = d[k + 4]; t = d[k + 5];
      k += 6;
    } else {
      if (k + 4 > d.length) return;
      y = d[k + 2] & 0xfc;
      cr = ((d[k + 2] & 3) << 6) | ((d[k + 3] & 0xc0) >> 2);
      cb = (d[k + 3] & 0x3c) << 2;
      t = (d[k + 3] & 3) << 6;
      k += 4;
    }
    // Luma 0 is fully transparent, whatever the rest says.
    var colour = y ? [clamp(1.164 * (y - 16) + 1.793 * (cr - 128)), clamp(1.164 * (y - 16) - 0.213 * (cb - 128) - 0.533 * (cr - 128)),
      clamp(1.164 * (y - 16) + 2.112 * (cb - 128)), 255 - t] : [0, 0, 0, 0];
    if (flags & 0x80) (c[2] = c[2] || {})[entry & 3] = colour;
    if (flags & 0x40) (c[4] = c[4] || {})[entry & 15] = colour;
    if (flags & 0x20) (c[8] = c[8] || {})[entry] = colour;
  }
}

function object(track, d) {
  if (d.length < 7 || ((d[2] >> 2) & 3) !== 0) return false;
  var id = (d[0] << 8) | d[1], keep = !!(d[2] & 2), top = (d[3] << 8) | d[4], bottom = (d[5] << 8) | d[6], any = false;
  if (7 + top > d.length) return false;
  var topData = d.slice(7, 7 + top);
  // No lower field: the upper one's lines are used twice.
  var bottomData = bottom ? d.slice(7 + top, Math.min(d.length, 7 + top + bottom)) : topData;
  Object.keys(track.regions).forEach(function (n) {
    var r = track.regions[n];
    (r.objects[id] || []).forEach(function (at) {
      any = true;
      field(r, topData, at.x, at.y, keep);
      field(r, bottomData, at.x, at.y + 1, keep);
    });
  });
  return any;
}

// The coded lines of one field, every other line from y.
function field(r, d, left, y, keep) {
  var k = 0, x = left, bit = 0, map = {};
  function bits(n) {
    var v = 0;
    while (n--) {
      if (k >= d.length) throw new Error('short');
      v = (v << 1) | ((d[k] >> (7 - bit)) & 1);
      if (++bit === 8) { bit = 0; k++; }
    }
    return v;
  }
  function run(n, colour, depth) {
    // Fewer bits than the region's: spread over its colours, as sent or as standard.
    if (depth < r.bits) colour = map[depth] ? map[depth][colour] : depth === 4 ? colour * 17 : r.bits === 4 ? [0, 7, 8, 15][colour] : [0, 0x77, 0x88, 0xff][colour];
    // Colour 1 marks what stays as it was, where the object says so.
    if (!(keep && colour === 1) && y < r.h) {
      for (var i = Math.max(0, x), end = Math.min(r.w, x + n), row = y * r.w; i < end; i++) r.pixels[row + i] = colour;
    }
    x += n;
  }
  while (k < d.length) {
    var type = d[k++], n;
    if (type === 0x10) {
      for (;;) {
        if ((n = bits(2))) { run(1, n, 2); continue; }
        if (bits(1)) { n = 3 + bits(3); run(n, bits(2), 2); continue; }
        if (bits(1)) { run(1, 0, 2); continue; }
        n = bits(2);
        if (n === 0) break;
        if (n === 1) run(2, 0, 2);
        else if (n === 2) { n = 12 + bits(4); run(n, bits(2), 2); }
        else { n = 29 + bits(8); run(n, bits(2), 2); }
      }
    } else if (type === 0x11) {
      for (;;) {
        if ((n = bits(4))) { run(1, n, 4); continue; }
        if (!bits(1)) {
          n = bits(3);
          if (!n) break;
          run(n + 2, 0, 4);
        } else if (!bits(1)) { n = 4 + bits(2); run(n, bits(4), 4); }
        else {
          n = bits(2);
          if (n < 2) run(n + 1, 0, 4);
          else if (n === 2) { n = 9 + bits(4); run(n, bits(4), 4); }
          else { n = 25 + bits(8); run(n, bits(4), 4); }
        }
      }
    } else if (type === 0x12) {
      for (;;) {
        if (k >= d.length) return;
        if ((n = d[k++])) { run(1, n, 8); continue; }
        var next = d[k++];
        if (!next) break;
        if (next & 0x80) run(next & 0x7f, d[k++] || 0, 8);
        else run(next, 0, 8);
      }
    } else if (type === 0x20) { map[2] = [d[k] >> 4, d[k] & 15, d[k + 1] >> 4, d[k + 1] & 15]; k += 2; }
    else if (type === 0x21) { map[2] = [d[k], d[k + 1], d[k + 2], d[k + 3]]; k += 4; }
    else if (type === 0x22) { map[4] = Array.prototype.slice.call(d, k, k + 16); k += 16; }
    else if (type === 0xf0) { y += 2; x = left; }
    else return;
    // Each string ends on a whole byte.
    if (bit) { bit = 0; k++; }
  }
}

// What of a region can be seen, with its colours; null for nothing.
function crop(track, image) {
  var r = image.r, table = track.cluts[r.clut] && track.cluts[r.clut][r.bits] || {}, colours = defaultColours(r.bits), i;
  for (i in table) colours[i] = table[i];
  var seen = colours.map(function (c) { return c[3] > 0; });
  var x0 = r.w, x1 = -1, y0 = r.h, y1 = -1;
  for (var y = 0; y < r.h; y++) {
    for (var x = 0, row = y * r.w; x < r.w; x++) {
      if (!seen[r.pixels[row + x]]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  if (x1 < 0) return null;
  var w = x1 - x0 + 1, h = y1 - y0 + 1;
  // PNG's rows, each after its filter (0, none).
  var raw = allocBuffer((w + 1) * h);
  for (i = 0; i < h; i++) {
    raw[i * (w + 1)] = 0;
    r.pixels.copy(raw, i * (w + 1) + 1, (y0 + i) * r.w + x0, (y0 + i) * r.w + x0 + w);
  }
  return { x: image.x + x0, y: image.y + y0, w: w, h: h, raw: raw, colours: colours };
}

var CRC = (function () {
  var t = [], c, i, j;
  for (i = 0; i < 256; i++) {
    c = i;
    for (j = 0; j < 8; j++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function chunk(name, data) {
  var out = allocBuffer(12 + data.length), crc = 0xffffffff;
  out.writeUInt32BE(data.length, 0);
  toBuffer(name, 'ascii').copy(out, 4);
  data.copy(out, 8);
  for (var i = 4; i < 8 + data.length; i++) crc = (CRC[(crc ^ out[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return out;
}

// A palette PNG, as base64; empty when it could not be made.
function png(image, cb) {
  zlib.deflate(image.raw, function (err, packed) {
    image.raw = null;
    if (err) return cb('');
    var head = allocBuffer(13), palette = allocBuffer(image.colours.length * 3), alpha = allocBuffer(image.colours.length);
    head.fill(0);
    head.writeUInt32BE(image.w, 0);
    head.writeUInt32BE(image.h, 4);
    head[8] = 8;
    head[9] = 3;
    image.colours.forEach(function (c, i) {
      palette[i * 3] = c[0];
      palette[i * 3 + 1] = c[1];
      palette[i * 3 + 2] = c[2];
      alpha[i] = c[3];
    });
    cb(Buffer.concat([toBuffer('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('PLTE', palette), chunk('tRNS', alpha),
      chunk('IDAT', packed), chunk('IEND', allocBuffer(0))]).toString('base64'));
  });
}

function payloadAt(p) {
  var control = (p[3] >> 4) & 3;
  if (!(control & 1)) return -1;
  var at = 4;
  if (control & 2) at += 1 + p[4];
  return at < 188 ? at : -1;
}

module.exports = { DvbSub: DvbSub, idOf: idOf, MAX_CUES: MAX_CUES };
