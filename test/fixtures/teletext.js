var teletext = require('../../server/lib/iptv-teletext');
var allocBuffer = require('../../server/lib/util').allocBuffer;

var HAMMING = [0x15, 0x02, 0x49, 0x5e, 0x64, 0x73, 0x38, 0x2f, 0xd0, 0xc7, 0x8c, 0x9b, 0xa1, 0xb6, 0xfd, 0xea];
var REVERSED = teletext.REVERSED;

function odd(c) {
  var n = 0;
  for (var i = 0; i < 7; i++) if (c & (1 << i)) n++;
  return n % 2 ? c : c | 0x80;
}

// The teletext code for a character: a national one by its place, else ASCII.
var GERMAN = '#$§ÄÖÜ^_°äöüß';
function code(ch) {
  var n = GERMAN.indexOf(ch);
  return n !== -1 ? teletext.NATIONAL_AT[n] : ch.charCodeAt(0);
}

// A data unit (44 bytes as sent, bit-reversed): framing, the address, then 40 bytes.
function unit(magazine, row, data) {
  var bytes = [0xff, 0xe4, HAMMING[(magazine & 7) | ((row & 1) << 3)], HAMMING[row >> 1]];
  for (var i = 0; i < 40; i++) bytes.push(i < data.length ? data[i] : odd(0x20));
  return [0x02, 44].concat(bytes.map(function (b) { return REVERSED[b]; }));
}
function header(magazine, page, erase) {
  // Page units and tens, S1, S2 with C4 (erase), S3, S4, C7-C10, C11-C14.
  var d = [HAMMING[page & 15], HAMMING[page >> 4], HAMMING[0], HAMMING[erase ? 8 : 0], HAMMING[0], HAMMING[0], HAMMING[0], HAMMING[0]];
  return unit(magazine, 0, d);
}
function row(magazine, n, text) {
  return unit(magazine, n, text.split('').map(function (ch) { return odd(code(ch)); }));
}

// A teletext PES with a PTS, in TS packets of the PID.
var cc = 0;
function pes(pid, pts, units) {
  var body = [0x10];
  units.forEach(function (u) { body = body.concat(u); });
  var head = [0, 0, 1, 0xbd, 0, 0, 0x80, 0x80, 5,
    0x21 | ((pts / 536870912) & 0x0e), (pts >> 22) & 0xff, ((pts >> 14) & 0xfe) | 1, (pts >> 7) & 0xff, ((pts << 1) & 0xfe) | 1];
  var bytes = head.concat(body), out = [];
  // The PES's length, as broadcasters give it.
  bytes[4] = (bytes.length - 6) >> 8;
  bytes[5] = (bytes.length - 6) & 0xff;
  for (var at = 0; at < bytes.length; at += 184) {
    var p = allocBuffer(188);
    p.fill(0xff);
    p[0] = 0x47;
    p[1] = (at === 0 ? 0x40 : 0) | (pid >> 8);
    p[2] = pid & 0xff;
    p[3] = 0x10 | (cc++ & 15);
    for (var i = 0; i < 184 && at + i < bytes.length; i++) p[4 + i] = bytes[at + i];
    out.push(p);
  }
  return out;
}

module.exports = { pes: pes, header: header, row: row };
