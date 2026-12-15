'use strict';
/*
 * lib/scopes.js - scopes of the displayed picture for the signal info overlay:
 * luma waveform, RGB parade, vectorscope, CIE xy, and false colour and gamut
 * zebra as a still frame. Strict ES5 for node 0.12.
 *
 * LG's capture service saves the screen as a small BMP (VIDEO method, about
 * 200 ms a capture on a C1, so a few scopes a second at best). The capture is
 * taken after the TV's picture processing, so every scope is "of the
 * displayed picture": 8-bit values as the panel's pipeline hands them over,
 * not the input signal's code values. The file is deleted at once and only
 * counts leave the TV, never a picture (false colour and zebra are band
 * numbers per pixel). The signal's colorimetry picks the primaries and its
 * HDR type the transfer. On a C1 an HDR10 capture clips highlights (PQ 75 %
 * and 100 % grey both read 254), so the page says to read HDR scopes for
 * shape and colour, not level.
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
var KINDS = ['waveform', 'parade', 'vector', 'cie', 'false', 'zebra'];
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

function vector(rows, coef) {
  var grid = new Array(VEC * VEC), i;
  for (i = 0; i < grid.length; i++) grid[i] = 0;
  var kb = 2 * (1 - coef[2]), kr = 2 * (1 - coef[0]);
  rows.forEach(function (row) {
    row.forEach(function (p) {
      var y = lumaOf(coef, p);
      var cb = (p[2] - y) / kb;      // -0.5..0.5 of full range
      var cr = (p[0] - y) / kr;
      var gx = Math.min(VEC - 1, Math.max(0, Math.floor((cb / 255 + 0.5) * VEC)));
      var gy = Math.min(VEC - 1, Math.max(0, Math.floor((0.5 - cr / 255) * VEC)));
      grid[gy * VEC + gx]++;
    });
  });
  return { w: VEC, h: VEC, counts: grid };
}

function cie(rows, hdr, primaries) {
  var table = linearTable(hdr), m = MATRIX[primaries];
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

/*
 * The scope for one kind from the captured rows, or { black: true } for a
 * black screen. signal: { hdr, colorimetry }.
 */
function compute(kind, rows, signal) {
  signal = signal || {};
  if (!rows || !rows.length || !rows[0].length) return null;
  if (isBlack(rows)) return { black: true };
  var primaries = primariesOf(signal.colorimetry);
  var coef = LUMA[primaries];
  var hdr = isHdr(signal.hdr);
  /** @type {Object} */
  var out;
  if (kind === 'waveform') out = waveform(rows, function (p) { return lumaOf(coef, p); });
  else if (kind === 'parade') {
    out = { w: rows[0].length, h: LEVELS, planes: [0, 1, 2].map(function (c) {
      return waveform(rows, function (p) { return p[c]; }).counts;
    }) };
  } else if (kind === 'vector') out = vector(rows, coef);
  else if (kind === 'cie') out = cie(rows, signal.hdr, primaries);
  else if (kind === 'false') out = falseColour(rows, coef);
  else if (kind === 'zebra') out = zebra(rows, signal.hdr, primaries);
  else return null;
  out.primaries = primaries;
  out.hdr = hdr;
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
 * One scope: cb({ ok, kind, still, label, signal, data }) or { ok: false, reason }.
 * reason is 'unsupported', 'blocked' (with `busy` naming why), 'bad' or 'failed'.
 * @param {string} kind one of KINDS
 * @param {{hdr: ?string, colorimetry: ?string}} signal
 * @param {function(Object): void} cb
 */
function read(kind, signal, cb) {
  if (KINDS.indexOf(kind) === -1) return cb({ ok: false, reason: 'bad' });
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
 * could be seconds old): PicCap or Hue Sync capturing, game mode, and video
 * that may be protected. Where an answer cannot be had the scopes wait
 * ('unverified'). Protected video captures black and is never captured: only
 * an HDMI input with no HDCP link is shown; an app's video, or any source under
 * HDCP, may be protected. deps: piccap, huesync (status(cb, fresh)), luna,
 * signalFormat(videooutput reply), receiverMap(cb), hdmiSignal(input, map).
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
          var format = vo && vo.returnValue !== false ? deps.signalFormat(vo) : null;
          if (!format || typeof format.game_mode !== 'boolean') return cb('unverified');
          if (format.game_mode) return cb('game');
          deps.luna('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
            var appId = fg && typeof fg.appId === 'string' ? fg.appId : '';
            var input = /^com\.webos\.app\.hdmi(\d+)$/.exec(appId);
            if (!input) return cb('protected');
            // The HDCP state is read from this input's own receiver just now,
            // not from cached stats, then the foreground is checked again.
            deps.receiverMap(function (map) {
              var found = deps.hdmiSignal(parseInt(input[1], 10), map);
              var hdcp = found && found.diag ? found.diag.hdcp : null;
              if (!/^(HDCP0|None)$/i.test(String(hdcp || ''))) return cb('protected');
              deps.luna('com.webos.applicationManager/getForegroundAppInfo', {}, function (again) {
                cb(again && again.appId === appId ? null : 'protected');
              });
            });
          });
        });
      }, true);
    }, true);
  };
}

function supported() { return available; }

module.exports = {
  init: init,
  read: read,
  supported: supported,
  guard: guard,
  compute: compute,
  primariesOf: primariesOf,
  KINDS: KINDS,
  SIZE: { w: W, h: H }
};
