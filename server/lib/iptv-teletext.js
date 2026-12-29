/*
 * A tuner channel's teletext subtitles, for the IPTV relay (lib/iptv
 * relayStream, through lib/iptv-tsaudio, which finds the pages in the PMT).
 *
 * An Enigma2 receiver streams a channel's teletext, and the TV's own player
 * shows none of it. TVN 7 HD from 13°E carries Polish subtitles on page 777:
 * rows 20 to 22, each page sent once, with the PTS of the moment it is to
 * show, and an empty page to clear it. This gathers a subtitle page's rows
 * as they come and, at the next header of its magazine (the page complete),
 * keeps it as a cue: { seq, pts, lines }, lines empty for a cleared page.
 *
 * Decoding follows ETS 300 706: each byte arrives bit-reversed, addresses
 * and the page header are Hamming 8/4, text is 7 bits with odd parity, and
 * 13 characters of the Latin set change with the national subset, chosen
 * here by the page's language. Spacing attributes (colours, boxes) show as
 * spaces.
 *
 * Strict ES5 for Node 0.12 on webOS 4.
 */
'use strict';

// Hamming 8/4: the encoded byte to its 4 bits, -1 where it cannot be read.
var HAMMING = (function () {
  var t = [], i;
  for (i = 0; i < 256; i++) t.push(-1);
  [0x15, 0x02, 0x49, 0x5e, 0x64, 0x73, 0x38, 0x2f, 0xd0, 0xc7, 0x8c, 0x9b, 0xa1, 0xb6, 0xfd, 0xea].forEach(function (b, n) { t[b] = n; });
  return t;
})();

var REVERSED = (function () {
  var t = [], i, j, r;
  for (i = 0; i < 256; i++) {
    for (r = 0, j = 0; j < 8; j++) if (i & (1 << j)) r |= 1 << (7 - j);
    t.push(r);
  }
  return t;
})();

// The 13 places of the Latin G0 set a national subset changes, and each subset's characters for them.
var NATIONAL_AT = [0x23, 0x24, 0x40, 0x5b, 0x5c, 0x5d, 0x5e, 0x5f, 0x60, 0x7b, 0x7c, 0x7d, 0x7e];
var NATIONAL = {
  en: '£$@\u2190½\u2192\u2191#\u2014¼\u2016¾÷',
  pl: '#\u0144\u0105\u01b5\u015a\u0141\u0107ó\u0119\u017c\u015b\u0142\u017a',
  de: '#$§ÄÖÜ^_°äöüß',
  fr: 'éïàëêùî#èâôûç',
  sv: '#¤ÉÄÖÅÜ_éäöåü',
  it: '£$é°ç\u2192\u2191#ùàòèì',
  es: 'ç$¡áéíóú¿üñèà',
  cs: '#\u016f\u010d\u0165\u017eýí\u0159éá\u011bú\u0161'
};
// ISO 639 codes, both forms, to the subset; any other language gets English's.
var SUBSET_OF = { pol: 'pl', ger: 'de', deu: 'de', fre: 'fr', fra: 'fr', swe: 'sv', fin: 'sv', hun: 'sv', ita: 'it',
  spa: 'es', por: 'es', cze: 'cs', ces: 'cs', slo: 'cs', slk: 'cs' };

// Cues kept per page: some minutes of a talky programme.
var MAX_CUES = 120;
// The most a PES can be by its 16-bit length: one held longer (no length, and no next start seen) is dropped.
var MAX_PES = 65535 + 6;
// The rows a subtitle page shows on: 1 to 23 (24 is the fast-text row, 25 and up are not shown).
var LAST_ROW = 23;

/*
 * pages: [{ pid, magazine, page, lang }], page as its two hex digits
 * (0x77 for 777), from the PMT's teletext descriptor.
 */
function Teletext(pages) {
  this.pages = {};
  this.seq = 0;
  this.onCue = null;
  var self = this;
  (pages || []).forEach(function (p) {
    self.pages[p.pid + ':' + p.magazine + ':' + p.page] = {
      id: String(p.magazine) + hex2(p.page), pid: p.pid, chars: NATIONAL[SUBSET_OF[p.lang] || 'en'],
      rows: null, last: {}, pts: -1, cues: []
    };
  });
  // Per PID: the PES being gathered, and per magazine the page it is sending now.
  this.pes = {};
  this.sending = {};
}

// A packet of the stream (lib/iptv-tsaudio passes every one); only the subtitle PIDs are read.
Teletext.prototype.packet = function (p, pid) {
  if (!this.wanted(pid)) return;
  var at = payloadAt(p);
  if (at < 0) return;
  var start = (p[1] & 0x40) !== 0, held = this.pes[pid];
  if (start) {
    if (held) this.readPes(pid, Buffer.concat(held.parts));
    held = this.pes[pid] = { parts: [p.slice(at)], size: 188 - at, length: -1 };
    // A teletext PES gives its length (a stream's never seen without): read as soon as it is whole.
    var first = held.parts[0];
    if (first.length >= 6) held.length = ((first[4] << 8) | first[5]) || -1;
  } else if (held) {
    if (held.size + 188 - at > MAX_PES) {
      this.pes[pid] = null;
      return;
    }
    held.parts.push(p.slice(at));
    held.size += 188 - at;
  } else return;
  if (held.length > 0 && held.size >= held.length + 6) {
    this.pes[pid] = null;
    this.readPes(pid, Buffer.concat(held.parts));
  }
};

Teletext.prototype.wanted = function (pid) {
  if (this.pidSet === undefined) {
    var set = {}, pages = this.pages;
    Object.keys(pages).forEach(function (k) { set[pages[k].pid] = true; });
    this.pidSet = set;
  }
  return this.pidSet[pid] === true;
};

Teletext.prototype.readPes = function (pid, pes) {
  if (pes.length < 9 || pes[0] !== 0 || pes[1] !== 0 || pes[2] !== 1 || pes[3] !== 0xbd) return;
  var pts = -1;
  if ((pes[7] & 0x80) && pes.length >= 14) pts = ((pes[9] & 0x0e) * 536870912) + (pes[10] << 22) + ((pes[11] & 0xfe) << 14) + (pes[12] << 7) + (pes[13] >> 1);
  var at = 9 + pes[8];
  // EBU teletext data: identifier 0x10 to 0x1f, then data units of 46 bytes.
  if (at >= pes.length || pes[at] < 0x10 || pes[at] > 0x1f) return;
  for (var k = at + 1; k + 2 <= pes.length;) {
    var unit = pes[k], length = pes[k + 1];
    if (k + 2 + length > pes.length) break;
    if ((unit === 2 || unit === 3) && length === 44) this.line(pid, pes, k + 2, pts);
    k += 2 + length;
  }
};

// One teletext packet (a row), 44 bytes from at: framing code, address, then 40 of data.
Teletext.prototype.line = function (pid, pes, at, pts) {
  var a = HAMMING[REVERSED[pes[at + 2]]], b = HAMMING[REVERSED[pes[at + 3]]];
  if (a < 0 || b < 0) return;
  var magazine = (a & 7) || 8, row = (a >> 3) | (b << 1), key, page;
  if (row === 0) {
    var units = HAMMING[REVERSED[pes[at + 4]]], tens = HAMMING[REVERSED[pes[at + 5]]];
    var s2 = HAMMING[REVERSED[pes[at + 7]]];
    if (units < 0 || tens < 0) return;
    // The header ends the page the magazine was sending: it is complete.
    var was = this.sending[pid + ':' + magazine];
    if (was) this.complete(was);
    key = pid + ':' + magazine + ':' + ((tens << 4) | units);
    page = this.pages[key];
    this.sending[pid + ':' + magazine] = page ? key : null;
    if (!page) return;
    // C4, erase page: the rows from before go (a header with no rows after it clears the page); else they stay.
    page.rows = s2 >= 0 && (s2 & 8) ? {} : copyRows(page.last);
    page.pts = pts;
    return;
  }
  if (row > LAST_ROW) return;
  key = this.sending[pid + ':' + magazine];
  page = key && this.pages[key];
  if (!page || !page.rows) return;
  page.rows[row] = this.text(page, pes, at + 4);
};

Teletext.prototype.text = function (page, pes, at) {
  var out = '';
  for (var i = 0; i < 40; i++) {
    var c = REVERSED[pes[at + i]] & 0x7f;
    var n = NATIONAL_AT.indexOf(c);
    out += c < 0x20 ? ' ' : n !== -1 ? page.chars.charAt(n) : String.fromCharCode(c);
  }
  return out.replace(/\s+/g, ' ').replace(/^ | $/g, '');
};

Teletext.prototype.complete = function (key) {
  var page = this.pages[key];
  if (!page || !page.rows) return;
  var rows = page.rows, lines = Object.keys(rows).map(Number).sort(function (x, y) { return x - y; })
    .map(function (r) { return rows[r]; }).filter(function (l) { return l; });
  page.last = rows;
  page.rows = null;
  var last = page.cues[page.cues.length - 1];
  // The same page sent again (as a receiver does every few seconds) is no new cue.
  if (last && last.lines.join('\n') === lines.join('\n')) return;
  var cue = { seq: ++this.seq, pts: page.pts, lines: lines };
  page.cues.push(cue);
  if (page.cues.length > MAX_CUES) page.cues.shift();
  if (this.onCue) this.onCue(page.id, cue);
};

// A page's cues after seq: [{ seq, pts, lines }].
Teletext.prototype.cues = function (id, since) {
  var pages = this.pages, out = [];
  Object.keys(pages).forEach(function (k) {
    if (pages[k].id !== id) return;
    pages[k].cues.forEach(function (c) { if (c.seq > since) out.push(c); });
  });
  return out;
};

function copyRows(rows) {
  var out = {};
  Object.keys(rows || {}).forEach(function (r) { out[r] = rows[r]; });
  return out;
}

function hex2(n) { return (n < 16 ? '0' : '') + n.toString(16).toUpperCase(); }

function payloadAt(p) {
  var control = (p[3] >> 4) & 3;
  if (!(control & 1)) return -1;
  var at = 4;
  if (control & 2) at += 1 + p[4];
  return at < 188 ? at : -1;
}

module.exports = {
  Teletext: Teletext,
  REVERSED: REVERSED,
  NATIONAL_AT: NATIONAL_AT,
  MAX_PES: MAX_PES
};
