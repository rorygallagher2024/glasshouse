'use strict';
/*
 * lib/scopes.js - scopes of the displayed picture, for add-ons
 * (GET /api/addons/scopes): luma waveform, RGB waveform and parade,
 * histogram, vectorscope, and CIE xy and u'v' with the screen permission, and
 * false colour and gamut zebra, a value per pixel, with screenImage. Written
 * by @dizzysound for the signal overlay (#2184).
 *
 * LG's capture service saves the screen as a small BMP (VIDEO method, about
 * 200 ms a capture on a C1, so a few scopes a second at best). The capture is
 * taken after the TV's picture processing, so every scope is "of the
 * displayed picture": 8-bit values as the panel's pipeline hands them over,
 * not the input signal's code values. The file is deleted at once and never
 * leaves the TV. Only counts do, except for false colour and zebra: a band
 * or a flag for each of the 160x90 pixels, which outlines what is on the
 * screen, so they need their own permission (permissionFor).
 * The signal's colorimetry picks the primaries and its HDR type the
 * transfer. On a C1 an HDR10 capture clips highlights (PQ 75 % and 100 %
 * grey both read 254), so HDR readings are approximate: read the shape.
 *
 * No capture while the TV is in game mode, while PicCap or Hue Sync capture
 * (a capture of ours beside theirs could stall their stream; on a C1 it takes
 * the capture hardware from PicCap, #1754), or when the screen is black, which
 * is what protected video captures as.
 */
var fs = require('fs');
var screencolour = require('./screencolour');

var SERVICES = ['com.webos.service.capture/executeOneShot', 'com.webos.service.tv.capture/executeOneShot'];
var PATH = '/tmp/glasshouse-scope.bmp';
var W = 160, H = 90;
var MIN_GAP_MS = 150;
// Waveform and parade levels, vectorscope and CIE grid sizes.
var LEVELS = 64;
var VEC = 64;
var CIE = 80, CIE_X = 0.8, CIE_Y = 0.9;
// u'v' grid (1976 chromaticity), histogram bins, and the most scopes one capture feeds at once.
var UV = 80, UV_U = 0.65, UV_V = 0.6;
var HIST_BINS = 128;
var MAX_PANELS = 4;
// 'overlay' is the RGB waveform with the three traces in one plot; 'histogram' carries luma and R, G, B counts for every way the page draws it.
var KINDS = ['waveform', 'overlay', 'parade', 'histogram', 'vector', 'cie', 'cieuv', 'false', 'zebra'];
// A value per pixel: a still frame, asked for alone, with screenImage.
var STILL = { 'false': true, zebra: true };

var lunaFn = null;
var readFile = fs.readFileSync;
var removeFile = function (p) { try { fs.unlinkSync(p); } catch (e) {} };
var nowMs = Date.now;
var blockedFn = function (cb) { cb(null); };
var service = null, last = null, lastAt = 0, waiting = null, available = null;

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  if (opts.readFile) readFile = opts.readFile;
  if (opts.removeFile) removeFile = opts.removeFile;
  if (opts.now) nowMs = opts.now;
  blockedFn = typeof opts.blocked === 'function' ? opts.blocked : function (cb) { cb(null); };
  service = null; last = null; lastAt = 0; waiting = null; available = null;
}

function absent(r) {
  return !!(r && r.returnValue === false &&
    /service does not exist|no such service|unknown method|not registered/i.test(String(r.errorText || '')));
}

// ---- colour maths -------------------------------------------------------

// RGB to XYZ (D65) for the primaries of each colorimetry.
var MATRIX = {
  bt709: [[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]],
  p3: [[0.4866, 0.2657, 0.1982], [0.2290, 0.6917, 0.0793], [0, 0.0451, 1.0439]],
  bt2020: [[0.6370, 0.1446, 0.1689], [0.2627, 0.6780, 0.0593], [0, 0.0281, 1.0610]]
};
// XYZ to linear BT.709 and P3, for the zebra.
var FROM_XYZ = {
  bt709: [[3.2406, -1.5372, -0.4986], [-0.9689, 1.8758, 0.0415], [0.0557, -0.2040, 1.0570]],
  p3: [[2.4935, -0.9314, -0.4027], [-0.8295, 1.7627, 0.0236], [0.0358, -0.0762, 0.9569]]
};
var LUMA = { bt709: [0.2126, 0.7152, 0.0722], p3: [0.2126, 0.7152, 0.0722], bt2020: [0.2627, 0.6780, 0.0593] };

function primariesOf(colorimetry) {
  var s = String(colorimetry || '').toLowerCase();
  if (s.indexOf('2020') !== -1) return 'bt2020';
  if (s.indexOf('p3') !== -1 || s.indexOf('dci') !== -1) return 'p3';
  return 'bt709';
}

function isHdr(hdr) {
  return /hdr|pq|dolby|dv|hlg/i.test(String(hdr || ''));
}

// Transfer lookup for 8-bit codes to linear 0..1 (1.0 = reference white for SDR, 10000 cd/m2 for PQ).
function linearTable(hdr) {
  var t = [], i, v;
  if (isHdr(hdr)) {
    var m1 = 0.1593017578125, m2 = 78.84375, c1 = 0.8359375, c2 = 18.8515625, c3 = 18.6875;
    for (i = 0; i < 256; i++) {
      v = Math.pow(i / 255, 1 / m2);
      t.push(Math.pow(Math.max(v - c1, 0) / (c2 - c3 * v), 1 / m1));
    }
  } else {
    for (i = 0; i < 256; i++) t.push(Math.pow(i / 255, 2.4));
  }
  return t;
}

function mul(m, r, g, b) {
  return [m[0][0] * r + m[0][1] * g + m[0][2] * b, m[1][0] * r + m[1][1] * g + m[1][2] * b, m[2][0] * r + m[2][1] * g + m[2][2] * b];
}

function lumaOf(coef, p) { return coef[0] * p[0] + coef[1] * p[1] + coef[2] * p[2]; }

function level(v, bins) { return Math.min(bins - 1, Math.floor(v / 256 * bins)); }

// A waveform: for each column of the picture, how many pixels sit at each of LEVELS levels. Rows are bottom-up: level 0 is black.
function waveform(rows, channel) {
  var width = rows[0].length;
  var grid = new Array(LEVELS * width);
  var i;
  for (i = 0; i < grid.length; i++) grid[i] = 0;
  for (var y = 0; y < rows.length; y++) {
    for (var x = 0; x < width; x++) {
      var l = level(channel(rows[y][x]), LEVELS);
      grid[(LEVELS - 1 - l) * width + x]++;
    }
  }
  return { w: width, h: LEVELS, counts: grid };
}

// Where a colour sits on the vectorscope, as fractions of its width and height (0,0 is the top left).
function chromaFraction(coef, p) {
  var y = lumaOf(coef, p);
  var cb = (p[2] - y) / (2 * (1 - coef[2]));      // -0.5..0.5 of full range
  var cr = (p[0] - y) / (2 * (1 - coef[0]));
  return [cb / 255 + 0.5, 0.5 - cr / 255];
}

// The graticule targets of a colour bar: the primaries and secondaries at 75 % and 100 % amplitude.
var TARGET_COLOURS = [
  { name: 'R', rgb: [1, 0, 0] }, { name: 'Yl', rgb: [1, 1, 0] }, { name: 'G', rgb: [0, 1, 0] },
  { name: 'Cy', rgb: [0, 1, 1] }, { name: 'B', rgb: [0, 0, 1] }, { name: 'Mg', rgb: [1, 0, 1] }
];
// The skin tone line lies at 123 degrees counter-clockwise from the right-hand (blue) axis, where red is at about 103.
var SKIN_DEGREES = 123;

function vectorTargets(coef) {
  var out = [];
  [0.75, 1].forEach(function (amp) {
    TARGET_COLOURS.forEach(function (c) {
      var f = chromaFraction(coef, [c.rgb[0] * amp * 255, c.rgb[1] * amp * 255, c.rgb[2] * amp * 255]);
      out.push({ name: c.name, amp: amp, x: f[0], y: f[1] });
    });
  });
  return out;
}

function vector(rows, coef) {
  var grid = new Array(VEC * VEC), i;
  for (i = 0; i < grid.length; i++) grid[i] = 0;
  rows.forEach(function (row) {
    row.forEach(function (p) {
      var f = chromaFraction(coef, p);
      var gx = Math.min(VEC - 1, Math.max(0, Math.floor(f[0] * VEC)));
      var gy = Math.min(VEC - 1, Math.max(0, Math.floor(f[1] * VEC)));
      grid[gy * VEC + gx]++;
    });
  });
  return { w: VEC, h: VEC, counts: grid, targets: vectorTargets(coef), skin: SKIN_DEGREES };
}

// Pixel counts per level of luma, red, green and blue.
function histogram(rows, coef) {
  var out = { bins: HIST_BINS, luma: [], r: [], g: [], b: [] }, i;
  for (i = 0; i < HIST_BINS; i++) { out.luma.push(0); out.r.push(0); out.g.push(0); out.b.push(0); }
  rows.forEach(function (row) {
    row.forEach(function (p) {
      out.luma[level(lumaOf(coef, p), HIST_BINS)]++;
      out.r[level(p[0], HIST_BINS)]++;
      out.g[level(p[1], HIST_BINS)]++;
      out.b[level(p[2], HIST_BINS)]++;
    });
  });
  return out;
}

// The frame's brightest and average level, as 8-bit code values and per cent. Of the capture, so approximate in HDR.
function stats(rows, coef) {
  var peak = 0, total = 0, count = 0, top = [0, 0, 0];
  rows.forEach(function (row) {
    row.forEach(function (p) {
      var l = lumaOf(coef, p);
      if (l > peak) peak = l;
      total += l;
      count++;
      for (var c = 0; c < 3; c++) if (p[c] > top[c]) top[c] = p[c];
    });
  });
  var avg = count ? total / count : 0;
  return {
    peak: Math.round(peak), peakPct: Math.round(peak / 255 * 1000) / 10,
    avg: Math.round(avg), avgPct: Math.round(avg / 255 * 1000) / 10,
    rgbPeak: top
  };
}

// space 'uv' counts in CIE 1976 u'v', which spaces colours more evenly than xy; anything else is 1931 xy.
function cie(rows, hdr, primaries, space) {
  var table = linearTable(hdr), m = MATRIX[primaries];
  if (space === 'uv') return cieUv(rows, table, m);
  var grid = new Array(CIE * CIE), i;
  for (i = 0; i < grid.length; i++) grid[i] = 0;
  rows.forEach(function (row) {
    row.forEach(function (p) {
      var xyz = mul(m, table[p[0]], table[p[1]], table[p[2]]);
      var sum = xyz[0] + xyz[1] + xyz[2];
      if (sum < 1e-7) return;
      var x = xyz[0] / sum, y = xyz[1] / sum;
      var gx = Math.floor(x / CIE_X * CIE), gy = Math.floor((1 - y / CIE_Y) * CIE);
      if (gx < 0 || gx >= CIE || gy < 0 || gy >= CIE) return;
      grid[gy * CIE + gx]++;
    });
  });
  return { w: CIE, h: CIE, counts: grid, xMax: CIE_X, yMax: CIE_Y };
}

function cieUv(rows, table, m) {
  var grid = new Array(UV * UV), i;
  for (i = 0; i < grid.length; i++) grid[i] = 0;
  rows.forEach(function (row) {
    row.forEach(function (p) {
      var xyz = mul(m, table[p[0]], table[p[1]], table[p[2]]);
      var den = xyz[0] + 15 * xyz[1] + 3 * xyz[2];
      if (den < 1e-7) return;
      var u = 4 * xyz[0] / den, v = 9 * xyz[1] / den;
      var gx = Math.floor(u / UV_U * UV), gy = Math.floor((1 - v / UV_V) * UV);
      if (gx < 0 || gx >= UV || gy < 0 || gy >= UV) return;
      grid[gy * UV + gx]++;
    });
  });
  return { w: UV, h: UV, counts: grid, xMax: UV_U, yMax: UV_V, space: 'uv' };
}

// Edges of the false colour bands, in per cent of the luma range, bottom to top.
var BAND_EDGES = [2.5, 10, 20, 40, 50, 60, 70, 90, 98];

function bandOf(percent) {
  for (var i = 0; i < BAND_EDGES.length; i++) if (percent < BAND_EDGES[i]) return i;
  return BAND_EDGES.length;
}

// The band follows the capture's own luma code value, for SDR and HDR alike.
function falseColour(rows, coef) {
  var out = [];
  rows.forEach(function (row) {
    row.forEach(function (p) { out.push(bandOf(lumaOf(coef, p) / 255 * 100)); });
  });
  return { w: rows[0].length, h: rows.length, bands: out, edges: BAND_EDGES };
}

/*
 * Gamut zebra: 0 inside BT.709, 1 outside it but inside P3, 2 outside P3.
 * A signal in BT.709 has none outside it; the capture can still carry
 * clipped values, which show as zeros here.
 */
function zebra(rows, hdr, primaries) {
  var table = linearTable(hdr), m = MATRIX[primaries], out = [], any = 0;
  var eps = -0.002;
  rows.forEach(function (row) {
    row.forEach(function (p) {
      var xyz = mul(m, table[p[0]], table[p[1]], table[p[2]]);
      var s = Math.max(xyz[0] + xyz[1] + xyz[2], 1e-9);
      // Scale to a common level so only the colour decides, not the brightness.
      var n = [xyz[0] / s, xyz[1] / s, xyz[2] / s];
      var c = mul(FROM_XYZ.bt709, n[0], n[1], n[2]);
      var flag = 0;
      if (c[0] < eps || c[1] < eps || c[2] < eps) {
        var d = mul(FROM_XYZ.p3, n[0], n[1], n[2]);
        flag = d[0] < eps || d[1] < eps || d[2] < eps ? 2 : 1;
      }
      if (flag) any++;
      out.push(flag);
    });
  });
  return { w: rows[0].length, h: rows.length, flags: out, outside: any };
}

function isBlack(rows) {
  for (var y = 0; y < rows.length; y++) {
    for (var x = 0; x < rows[y].length; x++) {
      var p = rows[y][x];
      if (p[0] > 2 || p[1] > 2 || p[2] > 2) return false;
    }
  }
  return true;
}

// The kinds a multi-scope request names ('waveform,vector'), or null if one is not a live scope or there are too many.
function kindList(kind) {
  var names = String(kind).split(',');
  if (names.length > MAX_PANELS) return null;
  for (var i = 0; i < names.length; i++) if (KINDS.indexOf(names[i]) === -1 || STILL[names[i]]) return null;
  return names;
}

function validKind(kind) {
  return KINDS.indexOf(kind) !== -1 || (String(kind).indexOf(',') !== -1 && !!kindList(kind));
}

function computeOne(kind, rows, signal, primaries, coef) {
  /** @type {Object} */
  var out;
  if (kind === 'waveform') out = waveform(rows, function (p) { return lumaOf(coef, p); });
  else if (kind === 'parade' || kind === 'overlay') {
    out = { w: rows[0].length, h: LEVELS, planes: [0, 1, 2].map(function (c) {
      return waveform(rows, function (p) { return p[c]; }).counts;
    }) };
  } else if (kind === 'histogram') out = histogram(rows, coef);
  else if (kind === 'vector') out = vector(rows, coef);
  else if (kind === 'cie') out = cie(rows, signal.hdr, primaries);
  else if (kind === 'cieuv') out = cie(rows, signal.hdr, primaries, 'uv');
  else if (kind === 'false') out = falseColour(rows, coef);
  else if (kind === 'zebra') out = zebra(rows, signal.hdr, primaries);
  else return null;
  return out;
}

/*
 * The scope for one kind from the captured rows, or { black: true } for a
 * black screen. kind may name several, 'waveform,vector': one capture then
 * feeds every panel, as { multi: true, panels: { kind: data } }. Each result
 * carries the frame's peak and average level (stats). signal: { hdr, colorimetry }.
 */
function compute(kind, rows, signal) {
  signal = signal || {};
  if (!rows || !rows.length || !rows[0].length) return null;
  if (!validKind(kind)) return null;
  if (isBlack(rows)) return { black: true };
  var primaries = primariesOf(signal.colorimetry);
  var coef = LUMA[primaries];
  /** @type {Object} */
  var out;
  if (KINDS.indexOf(kind) === -1) {
    out = { multi: true, panels: {} };
    var names = kindList(kind);
    for (var i = 0; i < names.length; i++) {
      var panel = computeOne(names[i], rows, signal, primaries, coef);
      if (!panel) return null;
      out.panels[names[i]] = panel;
    }
  } else {
    out = computeOne(kind, rows, signal, primaries, coef);
    if (!out) return null;
  }
  out.stats = stats(rows, coef);
  out.primaries = primaries;
  out.hdr = isHdr(signal.hdr);
  return out;
}

// ---- capture ------------------------------------------------------------

function capture(cb) {
  var tries = service ? [service] : SERVICES.slice();
  var missing = 0, asked = tries.length;
  (function next() {
    var uri = tries.shift();
    if (!uri) { if (missing === asked && !service) available = false; return cb(null); }
    removeFile(PATH);
    lunaFn(uri, { path: PATH, method: 'VIDEO', width: W, height: H, format: 'BMP' }, function (r) {
      if (absent(r)) missing++;
      var rows = null;
      if (r && r.returnValue) {
        try { rows = screencolour.readBmp(readFile(PATH)); } catch (e) { rows = null; }
      }
      removeFile(PATH);
      if (!rows) {
        // A second service is tried only if the owners are still clear.
        if (!tries.length) return next();
        return blockedFn(function (busy) { if (busy) return cb(null); next(); });
      }
      service = uri;
      available = true;
      cb(rows);
    });
  })();
}

/**
 * One scope: cb({ ok, kind, still, data, at }) or { ok: false, reason }.
 * reason is 'unsupported', 'blocked' (with `busy` naming why), 'bad' or 'failed'.
 * @param {string} kind one of KINDS
 * @param {{hdr: ?string, colorimetry: ?string}} signal
 * @param {function(Object): void} cb
 */
function read(kind, signal, cb) {
  if (!validKind(kind)) return cb({ ok: false, reason: 'bad' });
  if (available === false || !lunaFn) return cb({ ok: false, reason: 'unsupported' });
  blockedFn(function (busy) {
    if (busy) return cb({ ok: false, reason: 'blocked', busy: busy });
    var key = kind;
    if (last && last.key === key && nowMs() - lastAt < MIN_GAP_MS) return cb(last.out);
    if (waiting) return waiting.push({ kind: kind, signal: signal, cb: cb });
    waiting = [{ kind: kind, signal: signal, cb: cb }];
    capture(function (rows) {
      var q = waiting;
      waiting = null;
      q.forEach(function (w) {
        var data = rows ? compute(w.kind, rows, w.signal) : null;
        var out = data ? { ok: true, kind: w.kind, still: !!STILL[w.kind], data: data, at: nowMs() } :
          { ok: false, reason: available === false ? 'unsupported' : 'failed' };
        if (w === q[0]) { last = { key: w.kind, out: out }; lastAt = nowMs(); }
        w.cb(out);
      });
    });
  });
}

/*
 * What stops a capture, asked fresh just before it (a cached "not running"
 * could be seconds old): PicCap or Hue Sync capturing, and game mode. Where
 * an answer cannot be had the scopes wait ('unverified'). Protected video is
 * not refused: if it captures black, compute() says so. deps: piccap, huesync
 * (status(cb, fresh)), luna, signalFormat(videooutput reply).
 */
function guard(deps) {
  return function (cb) {
    deps.piccap.status(function (pc) {
      deps.huesync.status(function (hs) {
        // Clear only where the app is confirmed not installed: an installed one
        // with no valid status (a first read that timed out) may be capturing.
        if (pc && pc.running) return cb('piccap');
        if (hs && hs.streaming) return cb('huesync');
        if ((!pc && deps.piccap.isInstalled()) || (!hs && deps.huesync.isInstalled())) return cb('unverified');
        if ((pc && pc.fresh !== true) || (hs && hs.fresh !== true)) return cb('unverified');
        deps.luna('com.webos.service.videooutput/getStatus', {}, function (vo) {
          // webOS 4 has no videooutput service (a B8, 4.4.3): there game mode
          // is the picture mode, game, hdrGame or dolbyHdrGame.
          if (absent(vo)) {
            return deps.luna('com.webos.settingsservice/getSystemSettings', { category: 'picture', keys: ['pictureMode'] }, function (ps) {
              var mode = ps && ps.returnValue !== false && ps.settings ? ps.settings.pictureMode : null;
              if (typeof mode !== 'string' || !mode) return cb('unverified');
              cb(/game/i.test(mode) ? 'game' : null);
            });
          }
          var format = vo && vo.returnValue !== false ? deps.signalFormat(vo) : null;
          if (!format || typeof format.game_mode !== 'boolean') return cb('unverified');
          // No HDCP or foreground check: protected video captures black, which
          // the scope reports, and a capture that works is shown.
          cb(format.game_mode ? 'game' : null);
        });
      }, true);
    }, true);
  };
}

function supported() { return available; }

/*
 * The add-on permission kind needs: screenImage for false colour and zebra,
 * a value per pixel; screen for the rest, counts only.
 */
function permissionFor(kind) {
  return STILL[kind] ? 'screenImage' : 'screen';
}

module.exports = {
  init: init,
  read: read,
  supported: supported,
  permissionFor: permissionFor,
  guard: guard,
  compute: compute,
  primariesOf: primariesOf,
  KINDS: KINDS,
  SIZE: { w: W, h: H }
};
