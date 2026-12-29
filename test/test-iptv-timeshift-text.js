var assert = require('assert');
var sound = require('../server/lib/iptv-tsaudio');
var text = require('../server/lib/iptv-timeshift-text');
var dvb = require('../server/lib/iptv-dvbsub');
var Teletext = require('../server/lib/iptv-teletext').Teletext;
var toBuffer = require('../server/lib/util').toBuffer;
var tsFixture = require('./fixtures/ts');
var fixture = require('./fixtures/teletext');

var PMT = 99, TXT = 100, DVB = 101;
var pmt = tsFixture.sectionPackets(PMT, toBuffer([
  2, 0, 0, 0, 2, 0xc1, 0, 0, 0xe0, 40, 0xf0, 0,
  0x1b, 0xe0, 40, 0xf0, 0,
  6, 0xe0, TXT, 0xf0, 12, 0x56, 10, 100, 101, 117, 0x17, 0x77, 100, 101, 117, 0x2c, 0x0a,
  6, 0xe0, DVB, 0xf0, 10, 0x59, 8, 101, 110, 103, 0x10, 0, 1, 0, 2,
  0, 0, 0, 0
]), 0);
var input = Buffer.concat(tsFixture.patPackets([98, PMT], 0).concat(pmt));
var unknown = new sound.TsAudio(null, 0), selected = new sound.TsAudio(null, 2);
unknown.feed(input);
selected.feed(input);
assert.deepEqual(unknown.subs, []);
var tracks = text.listed(selected.subs);
assert.deepEqual(tracks, [
  { pid: TXT, magazine: 7, page: 0x77, lang: 'deu', hoh: false, id: '777' },
  { pid: TXT, magazine: 4, page: 0x0a, lang: 'deu', hoh: true, id: '40A' },
  { dvb: true, pid: DVB, page: 1, extra: 2, lang: 'eng', hoh: false, id: 'D101-1' }
]);
var live = new Teletext(selected.subs.filter(function (track) { return !track.dvb; }));
assert.deepEqual(tracks.map(function (track) { return track.id; }),
  Object.keys(live.pages).map(function (key) { return live.pages[key].id; }).concat(dvb.idOf(selected.subs[2])));

var tap = new text.TextTap(tracks), store = new text.TextCues();
assert.strictEqual(tap.wanted(TXT), true);
assert.strictEqual(tap.wanted(DVB), false);
selected.wants = function (pid) { return tap.wanted(pid); };
selected.onPacket = function (packet, pid) { tap.packet(packet, pid); };
function feed(pts, units) {
  var bytes = Buffer.concat(fixture.pes(TXT, pts, units));
  for (var at = 0; at < bytes.length; at += 113) selected.feed(bytes.slice(at, at + 113));
}
feed(90000, [fixture.header(7, 0x77, true), fixture.row(7, 19, 'ÄÖÜ'),
  fixture.row(7, 20, 'äöüß'), fixture.row(7, 21, 'Zeile')]);
assert.deepEqual(tap.take(), [], 'the next header completes the page');
feed(91000, [fixture.header(4, 0x0a, true), fixture.row(4, 20, 'Grün')]);
feed(92000, [fixture.header(7, 0x77, true), fixture.header(4, 0, false)]);
feed(93000, [fixture.header(7, 0, false)]);
store.add(JSON.parse(JSON.stringify(tap.take())));
assert.deepEqual(tap.take(), []);
assert.deepEqual(store.cues('777', 0), [
  { seq: 1, pts: 90000, lines: ['ÄÖÜ', 'äöüß', 'Zeile'] }, { seq: 3, pts: 92000, lines: [] }
]);
assert.deepEqual(store.cues('40A', 1), [{ seq: 2, pts: 91000, lines: ['Grün'] }]);
assert.deepEqual(store.cues('777', 1), [{ seq: 3, pts: 92000, lines: [] }]);
for (var index = 0; index < 125; index++) store.add([['777', 100000 + index, ['Text']]]);
assert.strictEqual(store.cues('777', 0).length, 120);
assert.strictEqual(store.cues('777', 0)[0].pts, 100005);
assert.strictEqual(store.cues('40A', 0).length, 1);

var mirror = { mirror: true, pictures: [], base: 90000, latest: 93000 };
text.setTracks(mirror, tracks, 'D101-1');
var picture = mirror.dvb, pages = mirror.tele;
assert.ok(picture.tracks['D101-1'], 'the selected DVB page is ready before the first packet');
text.setTracks(mirror, JSON.parse(JSON.stringify(tracks)), 'D101-1');
assert.strictEqual(mirror.dvb, picture);
assert.strictEqual(mirror.tele, pages);
pages.add([['777', 90000, ['Zeile']]]);
var lastCue = pages.cues('777', 0)[0];
text.setTracks(mirror, tracks.slice(1), 'D101-1');
assert.strictEqual(mirror.dvb, picture);
assert.notStrictEqual(mirror.tele, pages);
mirror.tele.add([['40A', 91000, ['Grün']]]);
assert.deepEqual(mirror.tele.cues('40A', lastCue.seq), [{ seq: lastCue.seq + 1, pts: 91000, lines: ['Grün'] }],
  'new teletext pages continue the cue sequence');
pages = mirror.tele;
text.setTracks(mirror, [tracks[1]], 'D101-1');
assert.strictEqual(mirror.dvb, null);
assert.strictEqual(mirror.tele, pages);

var relay = { ready: true, tele: {} }, waiting = { ready: false }, gone = { mirror: 'gone', tele: {} };
function has(reader) { return !!reader.tele; }
assert.strictEqual(text.readerFor([relay, mirror], has), relay);
assert.strictEqual(text.readerFor([waiting, mirror, gone], has), mirror);
assert.strictEqual(text.readerFor([{ ready: true }, mirror], has), mirror);
mirror.playing = true;
assert.strictEqual(text.readerFor([relay, mirror, waiting], has), mirror);
assert.strictEqual(text.readerFor([mirror, waiting, relay], has), relay);
assert.strictEqual(text.readerFor([mirror, { ready: true }], has), null);
text.restart(mirror, 6);
assert.strictEqual(text.readerFor([relay, mirror, gone], has), null);
assert.deepEqual([mirror.run, mirror.playing, mirror.base, mirror.latest, mirror.dvb, mirror.pictures],
  [6, true, 90000, 93000, null, []]);

console.log('ALL test-iptv-timeshift-text.js assertions passed!');
