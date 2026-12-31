var assert = require('assert');
var sound = require('../server/lib/iptv-timeshift-sound');
var tsAudio = require('../server/lib/iptv-tsaudio');
var fixture = require('./fixtures/ts');

var PACKET = 188, PMT = 30, VIDEO = 40, ENG = 50, DEU = 51, TXT = 60, DVB = 61;
var service = { program: 0, radio: false };
var pat = fixture.sectionPackets(0, new Buffer([0, 0, 0, 0, 1, 0xc1, 0, 0, 0, 1, 0xe0, PMT, 0, 0, 0, 0]), 0);
function es(type, pid, desc) { return [type, 0xe0, pid, 0xf0, desc.length].concat(desc); }
function pmt(radio) {
  return fixture.sectionPackets(PMT, new Buffer([2, 0, 0, 0, 1, 0xc1, 0, 0, 0xe0, radio ? ENG : VIDEO, 0xf0, 0]
    .concat(radio ? [] : es(0x1b, VIDEO, []), es(3, ENG, [10, 4, 101, 110, 103, 0]),
      es(3, DEU, [10, 4, 100, 101, 117, 0]), es(6, TXT, [0x56, 5, 101, 110, 103, 0x11, 0x28]),
      es(6, DVB, [0x59, 8, 101, 110, 103, 0x10, 0, 1, 0, 0]), [0, 0, 0, 0])), 0);
}

function pes(pid, pts) {
  var packet = fixture.tsPacket(pid, 0xff);
  packet[1] |= 0x40;
  new Buffer([0, 0, 1, pid === VIDEO ? 0xe0 : 0xc0, 0, 0, 0x80, 0x80, 5,
    0x21 | ((pts / 536870912) & 0x0e), (pts >> 22) & 255, ((pts >> 14) & 0xfe) | 1,
    (pts >> 7) & 255, ((pts << 1) & 0xfe) | 1]).copy(packet, 4);
  return packet;
}

function pids(buf) {
  var list = [];
  for (var at = 0; at < buf.length; at += PACKET) list.push(((buf[at + 1] & 31) << 8) | buf[at + 2]);
  return list;
}

function play(input, pick, cut, channel) {
  var messages = [], parts = [];
  var player = new sound.Playback(pick, channel || service, 0, function (info) { messages.push(info); });
  for (var at = 0; at < input.length; at += cut) {
    var out = player.feed(input.slice(at, at + cut), at);
    if (out) parts.push(out);
  }
  return { bytes: Buffer.concat(parts), messages: messages };
}

function checkPmt(output, program, track, subs) {
  var parser = new tsAudio.TsAudio(null, program);
  parser.feed(output);
  assert.deepEqual(parser.tracks.map(function (entry) { return entry.pid; }), [track]);
  assert.deepEqual(parser.subs.map(function (entry) { return entry.pid; }), subs);
  return parser;
}

var picture = pes(VIDEO, 90000), eng = pes(ENG, 90000), deu = pes(DEU, 90000);
var input = Buffer.concat(pat.concat(pmt(false), [picture, eng, deu, fixture.tsPacket(TXT, 0xff), fixture.tsPacket(DVB, 0xff)]));
[[{ pid: DEU, lang: 'eng' }, DEU], [{ pid: 80, lang: 'deu' }, DEU], [null, ENG]].forEach(function (example) {
  var full = play(input, example[0], input.length);
  [1, 17, 188, 233].forEach(function (cut) {
    assert.deepEqual(play(input, example[0], cut), full);
  });
  assert.deepEqual(pids(full.bytes), [0, PMT, VIDEO, example[1], TXT, DVB]);
  checkPmt(full.bytes, 0, example[1], [TXT, DVB]);
  assert.deepEqual(full.messages[0].audio.map(function (entry) { return entry.pid; }), [ENG, DEU]);
  assert.strictEqual(full.messages[0].chosen, example[1]);
});

var multi = Buffer.concat(fixture.patPackets([PMT], 0).concat(pmt(false), [picture, eng, deu]));
assert.deepEqual(play(multi, { pid: DEU }, multi.length).messages, []);
var selected = play(multi, { pid: DEU }, 227, { program: 1 });
checkPmt(selected.bytes, 1, DEU, [TXT, DVB]);
assert.ok(pids(selected.bytes).indexOf(ENG) < 0);

var start = PACKET * 4, player = new sound.Playback(null, service, start, function () {});
assert.strictEqual(player.firstPts, -1);
assert.strictEqual(player.positionAt(0), start);
assert.strictEqual(player.positionAt(1), -1);
var wrap = 8589934592;
var first = Buffer.concat(pat.concat(pmt(false), [pes(VIDEO, wrap - 18000)]));
player.feed(first, start);
var second = start + first.length;
player.feed(pes(VIDEO, 9000), second); // 300 ms after wrap
player.feed(pes(VIDEO, 13500), second + PACKET);
player.feed(pes(VIDEO, wrap - 27000), second + 2 * PACKET);
player.feed(pes(VIDEO, 36000), second + 3 * PACKET);
assert.strictEqual(player.positionAt(299), start);
assert.strictEqual(player.positionAt(350), second);
assert.strictEqual(player.positionAt(599), second);
assert.strictEqual(player.positionAt(600), second + 3 * PACKET);
assert.strictEqual(player.firstPts, wrap - 18000);
var position = sound.resumer();
assert.strictEqual(position(player, { ms: 350, id: '1' }), second);
var newPlayer = new sound.Playback(null, service, second, function () {});
assert.strictEqual(position(newPlayer, { ms: 350, id: '1' }), second);
assert.strictEqual(position(newPlayer, { ms: 350, id: '2' }), -1);
assert.strictEqual(position(player, { ms: 350, id: '1' }), second);

var restarted = new sound.Playback(null, service, 0, function () {});
var beforeRestart = Buffer.concat(pat.concat(pmt(false), [pes(VIDEO, 900000)]));
restarted.feed(beforeRestart, 0);
restarted.feed(pes(VIDEO, 945000), restarted.end);
restarted.feed(pes(VIDEO, 90000), restarted.end);
var afterRestart = restarted.end;
restarted.feed(pes(VIDEO, 135000), afterRestart);
assert.strictEqual(restarted.positionAt(1000), afterRestart, 'resume index grows after a PTS restart');

var sliced = new sound.Playback(null, service, start, function () {});
var largeFeed = pat.concat(pmt(false), [picture]);
while (largeFeed.length < 65) largeFeed.push(fixture.tsPacket(8191, 0xff));
largeFeed[32] = pes(VIDEO, 135000);
largeFeed[64] = pes(VIDEO, 180000);
sliced.feed(Buffer.concat(largeFeed), start);
assert.deepEqual([sliced.positionAt(500), sliced.positionAt(1000)],
  [start + 32 * PACKET, start + 64 * PACKET], 'resume positions follow slices within one feed');

player.reset();
player.feed(Buffer.concat(pat.concat(pmt(false), [pes(VIDEO, 72000)])), player.end);
assert.strictEqual(player.firstPts, wrap - 18000, 'reset and wrap keep the connection origin');

var jump = new sound.Playback({ pid: DEU }, service, 0, function () {});
jump.feed(input.slice(0, PACKET * 2 + 100), 0);
var later = Buffer.concat([picture, eng, deu]);
assert.deepEqual(jump.feed(later, PACKET * 40), later, 'the old packet carry and PMT selection are discarded');

var radio = Buffer.concat(pat.concat(pmt(true), [eng, deu]));
[ENG, DEU].forEach(function (pid) {
  var full = play(radio, { pid: pid }, radio.length, { program: 0, radio: true });
  assert.deepEqual(play(radio, { pid: pid }, 83, { program: 0, radio: true }), full);
  var parser = checkPmt(full.bytes, 0, pid, []);
  assert.strictEqual(parser.videoPid, tsAudio.BLACK_PID);
  assert.ok(pids(full.bytes).indexOf(tsAudio.BLACK_PID) >= 0);
  assert.strictEqual(full.messages[0].chosen, pid);
});
var radioClock = new sound.Playback({ pid: DEU }, { program: 0, radio: true }, 0, function () {});
radioClock.feed(radio, 0);
radioClock.feed(pes(DEU, 135000), radio.length);
assert.strictEqual(radioClock.positionAt(500), radio.length);

var audioClock = new sound.Playback({ pid: DEU }, service, 0, function () {});
audioClock.feed(radio, 0);
audioClock.feed(pes(DEU, 135000), radio.length);
assert.strictEqual(audioClock.positionAt(500), radio.length, 'audio-only TS provides a resume position');

assert.deepEqual(sound.request('audio=8190&lang=deu&resume=1234.007'),
  { pick: { pid: 8190, lang: 'deu' }, resume: { ms: 1234, id: '007' } });
assert.deepEqual(sound.request('audio=1&resume=0.1'),
  { pick: { pid: 1, lang: '' }, resume: { ms: 0, id: '1' } });
assert.deepEqual(sound.request('lang=eng'), { pick: { pid: 0, lang: 'eng' }, resume: null });
['audio=8191', 'audio=0', 'audio=-1', 'audio=20x', 'lang=engb', 'lang=ENG', 'lang=%65ng', 'xaudio=1',
  'resume=1', 'resume=-1.2', 'resume=1.2.3', 'resume=1.xyz', 'resume=1234567890123.2',
  'resume=1.12345678901234567'].forEach(function (query) {
  assert.deepEqual(sound.request(query), { pick: null, resume: null }, query);
});
var relayed = { audio: [], chosen: -1, text: [{ page: '777' }] }, recorded = { audio: [{ pid: DEU }], chosen: DEU };
assert.strictEqual(sound.tracksFor(null, relayed), relayed);
assert.strictEqual(sound.tracksFor(null, null), null);
assert.deepEqual(sound.tracksFor(recorded, relayed), { audio: recorded.audio, chosen: DEU, text: relayed.text });
assert.deepEqual(sound.tracksFor(recorded, null), { audio: recorded.audio, chosen: DEU, text: [] });

console.log('ALL test-iptv-timeshift-sound.js assertions passed!');
