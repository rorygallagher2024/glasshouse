/*
 * test/test-hacamera-live.js - the camera card's HLS player reads Home
 * Assistant's playlists and its fragmented MP4: the video track of init.mp4,
 * each part's samples with their times and keyframes, and which part comes
 * next.
 */
var assert = require('assert');
var live = require('../server/assets/hacamera-live.js');

console.log('Running test-hacamera-live.js ...');

function bytes(list) {
  var out = [];
  list.forEach(function (x) {
    if (typeof x === 'number') out.push(x);
    else if (typeof x === 'string') for (var i = 0; i < x.length; i++) out.push(x.charCodeAt(i));
    else if (Array.isArray(x)) out = out.concat(x);
    else out = out.concat(Array.prototype.slice.call(x));
  });
  return out;
}
function u32(n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
function u16(n) { return [(n >>> 8) & 255, n & 255]; }
function zeros(n) { var z = []; for (var i = 0; i < n; i++) z.push(0); return z; }
function box(type, payload) { var p = bytes(payload); return u32(p.length + 8).concat(bytes([type]), p); }
function full(version, flags) { return [version].concat(u32(flags).slice(1)); }

// init.mp4: an audio track first, then the video one, as track 2.
var avcC = [1, 0x64, 0x00, 0x1f, 0xff, 0xe1].concat(u16(4), [0x67, 0x64, 0x00, 0x1f], [1], u16(2), [0x68, 0xee]);
var avc1 = box('avc1', [zeros(6), u16(1), zeros(16), u16(1280), u16(720), zeros(50), box('avcC', avcC)]);
function trak(id, handler, timescale, stsdEntry) {
  return box('trak', [
    box('tkhd', [full(0, 3), zeros(8), u32(id), zeros(68)]),
    box('mdia', [
      box('mdhd', [full(0, 0), zeros(8), u32(timescale), zeros(8)]),
      box('hdlr', [full(0, 0), zeros(4), handler, zeros(12), 'x', [0]]),
      box('minf', [box('stbl', [box('stsd', [full(0, 0), u32(1), stsdEntry])])])
    ])
  ]);
}
var init = new Uint8Array(box('moov', [
  box('mvhd', [full(0, 0), zeros(96)]),
  trak(1, 'soun', 48000, box('mp4a', zeros(28))),
  trak(2, 'vide', 90000, avc1)
]));

var track = live.readInit(init);
assert.strictEqual(track.trackId, 2);
assert.strictEqual(track.timescale, 90000);
assert.strictEqual(track.codec, 'avc1.64001f');
assert.strictEqual(track.lengthSize, 4);
assert.strictEqual(track.width, 1280);
assert.strictEqual(track.height, 720);
assert.deepEqual(Array.prototype.slice.call(track.description), avcC);

// A part: moof (default-base-is-moof, data offset) and mdat with an IDR then a P frame.
var idr = u32(3).concat([0x65, 1, 2]), pframe = u32(2).concat([0x41, 9]);
function part(baseTime) {
  var trun = function (offset) {
    return box('trun', [full(0, 0x1 | 0x100 | 0x200), u32(2), u32(offset), u32(3000), u32(idr.length), u32(3000), u32(pframe.length)]);
  };
  var traf = function (offset) {
    return box('traf', [box('tfhd', [full(0, 0x20000), u32(2)]), box('tfdt', [full(1, 0), u32(0), u32(baseTime)]), trun(offset)]);
  };
  var moofLength = box('moof', [box('mfhd', [full(0, 0), u32(1)]), traf(0)]).length;
  var moof = box('moof', [box('mfhd', [full(0, 0), u32(1)]), traf(moofLength + 8)]);
  return new Uint8Array(moof.concat(box('mdat', idr.concat(pframe))));
}
var samples = live.readFragment(part(180000), track);
assert.strictEqual(samples.length, 2);
assert.deepEqual(samples.map(function (s) { return [s.key, s.timestamp, s.duration, s.data.length]; }),
  [[true, 2000000, 33333, idr.length], [false, 2033333, 33333, pframe.length]]);

// Another track's fragment gives nothing for the video.
assert.strictEqual(live.readFragment(part(0), { trackId: 1, timescale: 48000, lengthSize: 4, avc: true }).length, 0);

// Playlists as Home Assistant writes them.
assert.deepEqual(live.readMaster('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.64001f"\nplaylist.m3u8\n'),
  { uri: 'playlist.m3u8', codecs: 'avc1.64001f' });
var list = live.readPlaylist([
  '#EXTM3U', '#EXT-X-TARGETDURATION:4', '#EXT-X-MAP:URI="init.mp4"',
  '#EXTINF:4.000,', './segment/7.m4s',
  '#EXT-X-PART:DURATION=1.000,URI="./segment/8.0.m4s",INDEPENDENT=YES',
  '#EXT-X-PART:DURATION=1.000,URI="./segment/8.1.m4s"',
  '#EXTINF:2.000,', './segment/8.m4s',
  '#EXT-X-PART:DURATION=1.000,URI="./segment/9.0.m4s",INDEPENDENT=YES',
  '#EXT-X-PART:DURATION=1.000,URI="./segment/9.1.m4s"',
  '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="./segment/9.2.m4s"'
].join('\n'));
assert.deepEqual(list.map(function (f) { return f.uri; }),
  ['segment/7.m4s', 'segment/8.0.m4s', 'segment/8.1.m4s', 'segment/9.0.m4s', 'segment/9.1.m4s']);
assert.strictEqual(live.startFragment(list).uri, 'segment/9.0.m4s');
assert.strictEqual(live.nextFragment(list, { msn: 8, part: 1 }).uri, 'segment/9.0.m4s');
assert.strictEqual(live.nextFragment(list, { msn: 9, part: 1 }), null);
// A whole segment is not fetched again once its parts were.
assert.strictEqual(live.nextFragment([{ msn: 8, part: -1, uri: 'segment/8.m4s' }, { msn: 9, part: 0, uri: 'segment/9.0.m4s' }],
  { msn: 8, part: 0 }).uri, 'segment/9.0.m4s');

console.log('ALL test-hacamera-live.js assertions passed!');
