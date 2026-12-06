/**
 * test/test-iptv-teletext.js - lib/iptv-teletext reads a tuner channel's
 * teletext subtitles: the page's rows gathered until the next header of its
 * magazine, decoded with the national characters of the page's language,
 * kept as cues with their PTS, a cleared page as an empty one, and a page
 * sent again as it was not kept twice.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var teletext = require('../server/lib/iptv-teletext');

console.log('Running test-iptv-teletext.js ...');

var PID = 0x252;
var HAMMING = [0x15, 0x02, 0x49, 0x5e, 0x64, 0x73, 0x38, 0x2f, 0xd0, 0xc7, 0x8c, 0x9b, 0xa1, 0xb6, 0xfd, 0xea];
var REVERSED = teletext.REVERSED;

function odd(c) {
  var n = 0;
  for (var i = 0; i < 7; i++) if (c & (1 << i)) n++;
  return n % 2 ? c : c | 0x80;
}

// The teletext code for a character: a national one by its place, else ASCII.
var POLISH = '#ńąƵŚŁćóężśłź';
function code(ch) {
  var n = POLISH.indexOf(ch);
  return n !== -1 && ch !== '#' ? teletext.NATIONAL_AT[n] : ch.charCodeAt(0);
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
function pes(pts, units) {
  var body = [0x10];
  units.forEach(function (u) { body = body.concat(u); });
  var head = [0, 0, 1, 0xbd, 0, 0, 0x80, 0x80, 5,
    0x21 | ((pts / 536870912) & 0x0e), (pts >> 22) & 0xff, ((pts >> 14) & 0xfe) | 1, (pts >> 7) & 0xff, ((pts << 1) & 0xfe) | 1];
  var bytes = head.concat(body), out = [];
  // The PES's length, as broadcasters give it.
  bytes[4] = (bytes.length - 6) >> 8;
  bytes[5] = (bytes.length - 6) & 0xff;
  for (var at = 0; at < bytes.length; at += 184) {
    var p = Buffer.alloc ? Buffer.alloc(188) : new Buffer(188);
    p.fill(0xff);
    p[0] = 0x47;
    p[1] = (at === 0 ? 0x40 : 0) | (PID >> 8);
    p[2] = PID & 0xff;
    p[3] = 0x10 | (cc++ & 15);
    for (var i = 0; i < 184 && at + i < bytes.length; i++) p[4 + i] = bytes[at + i];
    out.push(p);
  }
  return out;
}

var t = new teletext.Teletext([{ pid: PID, magazine: 7, page: 0x77, lang: 'pol' }]), cues = [];
t.onCue = function (id, cue) { cues.push({ id: id, pts: cue.pts, lines: cue.lines }); };
function feed(packets) { packets.forEach(function (p) { t.packet(p, PID); }); }

feed(pes(900000, [header(7, 0x77, true), row(7, 20, 'Jakiś wujek z Nowego Sącza,'), row(7, 22, 'którego nawet nie poznałam.')]));
// Another page of the magazine completes it; a page of another magazine does not.
feed(pes(900100, [header(1, 0x00, false), row(1, 5, 'Strona 100')]));
assert.equal(cues.length, 0, 'not before its magazine moves on');
feed(pes(900200, [header(7, 0x00, false)]));
assert.deepEqual(cues[0], { id: '777', pts: 900000, lines: ['Jakiś wujek z Nowego Sącza,', 'którego nawet nie poznałam.'] });

// The same page again: no new cue. Then cleared: an empty one.
feed(pes(950000, [header(7, 0x77, true), row(7, 20, 'Jakiś wujek z Nowego Sącza,'), row(7, 22, 'którego nawet nie poznałam.')]));
feed(pes(960000, [header(7, 0x77, true)]));
feed(pes(970000, [header(7, 0x77, true), row(7, 22, 'Wątpię, ale trzeba ją zawiadomić.')]));
feed(pes(980000, [header(7, 0x00, false)]));
assert.deepEqual(cues.map(function (c) { return c.lines.length; }), [2, 0, 1], 'sent again: one cue; cleared: an empty one');
assert.equal(cues[1].pts, 960000);
assert.equal(cues[2].lines[0], 'Wątpię, ale trzeba ją zawiadomić.');

// Without C4 (erase) the rows from before stay, and one sent replaces its own.
feed(pes(990000, [header(7, 0x77, false), row(7, 20, '- Myślisz, że przyjedzie?')]));
feed(pes(990100, [header(7, 0x00, false)]));
assert.deepEqual(cues[3].lines, ['- Myślisz, że przyjedzie?', 'Wątpię, ale trzeba ją zawiadomić.']);

// Asked for after a seq: only the newer.
assert.deepEqual(t.cues('777', 2).map(function (c) { return c.seq; }), [3, 4]);
assert.deepEqual(t.cues('888', 0), [], 'a page not read');

// A packet of another PID is not read.
var other = pes(999000, [header(7, 0x77, true), row(7, 20, 'Obcy')]);
other.forEach(function (p) { p[1] = (p[1] & 0xe0) | 0x01; t.packet(p, 0x100); });
assert.equal(cues.length, 4);

// A PES without its length whose next start never comes is not held past the most one can be.
var endless = pes(1000000, [header(7, 0x77, true), row(7, 20, 'Bez końca')]);
endless[0][8] = 0;
endless[0][9] = 0;
feed([endless[0]]);
var more = endless[0].slice(0);
more[1] &= ~0x40;
for (var n = 0; n * 184 <= teletext.MAX_PES; n++) t.packet(more, PID);
assert.strictEqual(t.pes[PID], null, 'dropped once past the most a PES can be');
feed(pes(1100000, [header(7, 0x77, true), row(7, 20, 'Dalej')]));
feed(pes(1100100, [header(7, 0x00, false)]));
assert.deepEqual(cues[cues.length - 1].lines, ['Dalej'], 'the next one read as before');

console.log('ALL test-iptv-teletext.js assertions passed!\n');
