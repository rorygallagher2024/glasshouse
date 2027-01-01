/**
 * test/test-iptv-parse.js - IPTV's readers: M3U, Xtream's JSON, XMLTV,
 * guide matching, and how a channel keeps its key from one refresh to the next
 */

var assert = require('assert');
var parse = require('../server/lib/iptv-parse');
var iptvCatchup = require('../server/lib/iptv-catchup');
var toBuffer = require('../server/lib/util').toBuffer;

console.log('Running test-iptv-parse.js ...');

// Fed in pieces of every size, as a download arrives.
function feed(reader, text, size) {
  for (var i = 0; i < text.length; i += size) reader.push(text.slice(i, i + size));
  if (reader.end) reader.end();
}

function readM3u(text, size) {
  var out = [], guides = [];
  var r = new parse.M3uReader(function (e) { out.push(e); }, function (g) { guides.push(g); });
  feed(r, text, size || text.length);
  return { entries: out, guides: guides, reader: r };
}

function fallback(url, attrs) {
  return readM3u('#EXTINF:-1 glasshouse-fallback="' + url + '" ' + (attrs || '') +
    ',Live\nhttps://a.example/live.m3u8\n', 1).entries[0].fallback;
}
var backup = 'https://b.example/live.m3u8?quality=hd';
assert.equal(fallback(backup), backup);
assert.strictEqual(fallback(backup, 'radio="true"'), undefined);
['https://a.example/live.m3u8', 'https://user:pass@b.example/live.m3u8', 'file:///tmp/x.m3u8',
  'http://b.example/live.m3u8', 'https://b.example/live.ts', 'https://b.example/a.m3u8|Cookie=x',
  'https://b.example/' + new Array(2050).join('a') + '.m3u8'].forEach(function (url) {
  assert.strictEqual(fallback(url), undefined);
});

// A link to one stream gives the stream's own playlist: its pieces and qualities are not channels.
['#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:9\n#EXTINF:6.0,\nhttp://s.example/9.ts\n#EXTINF:6.0,\n10.ts\n',
  '\ufeff#EXTM3U\r\n#EXT-X-STREAM-INF:BANDWIDTH=900000\r\nhttp://s.example/low.m3u8\r\n#EXT-X-STREAM-INF:BANDWIDTH=3000000\r\nhigh.m3u8\r\n'].forEach(function (text) {
  [1, 7, text.length].forEach(function (size) {
    var one = readM3u(text, size);
    assert.equal(one.reader.stream, true);
    assert.deepEqual(one.entries, []);
  });
});
// A list of channels stays one, whatever its entries carry.
var odd = readM3u('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:-1,One\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttp://s.example/1.m3u8\n#EXT-X-TARGETDURATION:6\n#EXTINF:-1,Two\nhttp://s.example/2.m3u8\n');
assert.equal(odd.reader.stream, false);
assert.deepEqual(odd.entries.map(function (e) { return e.name; }), ['One', 'Two']);

var M3U = '﻿#EXTM3U url-tvg="http://g.example/a.xml,http://g.example/b.xml.gz" x-tvg-url="http://g.example/c.xml"\r\n' +
  '#EXTINF:-1 tvg-id="hs1.uk" tvg-name="HS1" tvg-logo="http://l.example/1.png" group-title="Sport, Live" tvg-chno="7",Harbour Sport 1, Live & Loud\r\n' +
  'http://s.example/live/u/p/1.m3u8\r\n' +
  '#EXTINF:-1,Grouped Later\r\n#EXTGRP:News\r\nhttp://s.example/2.ts\r\n' +
  '#EXTINF:-1 group-title="Sport",Needs Agent\r\n#EXTVLCOPT:http-user-agent=Foo/1\r\nhttp://s.example/3.m3u8\r\n' +
  '#EXTINF:-1 group-title="Sport",Locked\r\n#KODIPROP:inputstream.adaptive.license_type=com.widevine.alpha\r\nhttps://s.example/4.mpd\r\n' +
  '#EXTINF:-1,A Film\r\nhttp://s.example/movie/u/p/9.mp4\r\n' +
  '#EXTINF:-1,An Episode\r\nhttp://s.example/series/u/p/10.mkv\r\n' +
  '#EXTINF:-1,Piped\r\nhttp://s.example/5.m3u8|User-Agent=X&Referer=http://r\r\n' +
  'http://s.example/play/SECRET-PATH-TOKEN\r\n' +
  '#EXTINF:-1,Multicast\r\nudp://@239.0.0.1:1234\r\n';

[1, 7, 64, M3U.length].forEach(function (size) {
  var m = readM3u(M3U, size);
  assert.equal(m.entries.length, 7, 'chunks of ' + size);
  assert.equal(m.reader.dropped, 2, 'films and series are left out');
  var e = m.entries[0];
  assert.equal(e.name, 'Harbour Sport 1, Live & Loud');
  assert.equal(e.group, 'Sport, Live');
  assert.equal(e.tvgId, 'hs1.uk');
  assert.equal(e.number, '7');
  assert.equal(e.logo, 'http://l.example/1.png');
  assert.equal(m.entries[1].group, 'News');
  assert.equal(m.entries[2].headers, true);
  assert.equal(m.entries[3].drm, true);
  assert.equal(m.entries[4].headers, true);
  assert.equal(m.entries[4].url, 'http://s.example/5.m3u8');
  assert.equal(m.entries[5].name, 'Channel 6', 'a bare URL\'s path, which can be its token, never becomes a name');
  assert.equal(m.entries[6].unsupported, true);
  assert.deepEqual(m.guides, ['http://g.example/a.xml', 'http://g.example/b.xml.gz', 'http://g.example/c.xml']);
});
console.log('  ✓ M3U: a BOM, CRLF, quoted commas, #EXTGRP, headers, DRM, films and series, in chunks of any size');

// Kodi's stream and manifest headers before #EXTINF, as its DRM properties can be: the entry after them needs them.
(function () {
  var m = readM3u('#EXTM3U\n#KODIPROP:inputstream.adaptive.stream_headers=User-Agent=X\n#EXTINF:-1,Ahead\nhttp://s.example/1.mpd\n' +
    '#EXTINF:-1,Plain\nhttp://s.example/2.m3u8\n#KODIPROP:inputstream.adaptive.manifest_headers=Referer=http://r\nhttp://s.example/3.mpd\n', 16);
  assert.deepEqual(m.entries.map(function (e) { return [e.name, e.headers]; }), [['Ahead', true], ['Plain', false], ['Channel 3', true]]);
  console.log('  ✓ M3U: Kodi\'s stream and manifest headers count before #EXTINF too, and only for the entry after them');
})();

// DASH with a licence the TV can use plays (lib/iptv-drm), also with its Kodi properties before #EXTINF; DRM on HLS does not.
(function () {
  var m = readM3u('#EXTM3U\n#EXTINF:-1,Licensed\n#KODIPROP:inputstream.adaptive.license_type=com.widevine.alpha\n' +
    '#KODIPROP:inputstream.adaptive.license_key=https://l.example/wv\nhttps://s.example/4.mpd\n' +
    '#KODIPROP:inputstream.adaptive.license_type=com.microsoft.playready\n#EXTINF:-1,Before\nhttps://s.example/live?id=5\n' +
    '#EXTINF:-1,On HLS\n#KODIPROP:inputstream.adaptive.license_type=com.microsoft.playready\nhttps://s.example/6.m3u8\n' +
    '#EXTINF:-1,Plain\nhttps://s.example/7.m3u8\n' +
    '#EXTINF:-1,Plain DASH\nhttps://s.example/xmpd\n', 5);
  assert.deepEqual(m.entries.map(function (e) { return [e.name, e.drm, e.dash]; }), [
    ['Licensed', false, '{"drm":"widevine","license":"https://l.example/wv"}'],
    ['Before', false, '{"drm":"playready"}'],
    ['On HLS', true, undefined],
    ['Plain', false, undefined],
    ['Plain DASH', false, undefined]]);
  assert.equal(m.entries[0].props, undefined, 'only what is kept for the link');
})();
console.log('  ✓ M3U: DASH channels keep the DRM the TV can play, and DRM on HLS is marked');

var radio = readM3u('#EXTM3U\n' +
  '#EXTINF:-1 radio="true",Kodi Radio\nhttp://r.example/1.mp3\n' +
  '#EXTINF:-1 tvg-type="radio",Typed Radio\nhttp://r.example/2.aac\n' +
  '#EXTINF:-1 radio="false",Not Radio\nhttp://r.example/3.m3u8\n' +
  '#EXTINF:-1 group-title="Radio",Named Only\nhttp://r.example/4.m3u8\n' +
  '#EXTINF:-1 tvg-id="BBCRadio1.uk" group-title="UK",BBC Radio 1\nhttp://r.example/5.m3u8\n' +
  '#EXTINF:-1 tvg-id="BBCRadioAsianNetwork.uk" group-title="UK",BBC Asian Network\nhttp://r.example/6.m3u8\n' +
  '#EXTINF:-1 group-title="UK",Classic FM\nhttp://r.example/7.mp3\n' +
  '#EXTINF:-1 group-title="Music",Radio Italia TV\nhttp://r.example/8.m3u8\n' +
  '#EXTINF:-1 group-title="UK",BBC One\nhttp://r.example/9.m3u8\n').entries;
assert.deepEqual(radio.map(function (e) { return e.radio; }), [true, true, false, true, true, true, true, false, false]);
console.log('  ✓ M3U: explicit tags, Radio groups, radio names/tvg-ids and audio extensions mark radio; radio="false" and Radio TV channels stay TV');

var bare = readM3u('#EXTINF:-1,One\nhttp://x.example/1\n');
assert.equal(bare.entries.length, 1);
assert.equal(bare.reader.seenHeader, false);
assert.throws(function () { readM3u('#EXTINF:-1,' + new Array(70 * 1024).join('x')); }, /limit-entry/);
console.log('  ✓ M3U: no #EXTM3U is read all the same; a line past 64 KB is refused');

// ---------------------------------------------------------------- JSON

var streams = '[{"num":1,"name":"A [b] {c}","stream_id":11},{"name":"Quote \\" and \\\\ ]","stream_id":12},\n {"stream_id":13,"x":[1,[2]]}]';
[1, 3, streams.length].forEach(function (size) {
  var got = [];
  var r = new parse.JsonArrayReader(function (v) { got.push(v); });
  feed(r, streams, size);
  assert.deepEqual(got.map(function (v) { return v.stream_id; }), [11, 12, 13], 'chunks of ' + size);
  assert.equal(got[1].name, 'Quote " and \\ ]');
  assert.strictEqual(r.notArray(), null);
});
var refusal = new parse.JsonArrayReader(function () { assert.fail('no elements'); });
feed(refusal, '{"user_info":{"auth":0}}', 5);
assert.deepEqual(refusal.notArray(), { user_info: { auth: 0 } });
assert.throws(function () {
  feed(new parse.JsonArrayReader(function () {}), '[{"a":"' + new Array(70 * 1024).join('x') + '"}]', 4096);
}, /limit-entry/);
assert.throws(function () { feed(new parse.JsonArrayReader(function () {}), '[{"stream_id":1},{"stream_id":2', 5); }, /truncated/);
assert.throws(function () { feed(new parse.JsonArrayReader(function () {}), '[{"stream_id":1},', 5); }, /truncated/);
assert.throws(function () { feed(new parse.JsonArrayReader(function () {}), '[{"stream_id":1},{"stream_id":}]', 4); }, /format/,
  'a malformed record refuses the list, not just itself');
console.log('  ✓ Xtream lists are read an element at a time, a refusal object is told apart, an element past 64 KB and a list cut off are refused');

assert.deepEqual(parse.xtreamAccount({ user_info: { auth: 0 } }), { ok: false, code: 'login' });
assert.equal(parse.xtreamAccount({ user_info: { auth: 1, status: 'Expired' } }).code, 'login');
assert.equal(parse.xtreamAccount({ error: 'x' }).code, 'format');
var acct = parse.xtreamAccount({ user_info: { auth: '1', status: 'Active', exp_date: '1801436400', max_connections: '1',
  active_cons: '0', allowed_output_formats: ['m3u8', 'ts', 'rtmp'] } });
assert.equal(acct.ok, true);
assert.equal(acct.expires, 1801436400000);
assert.equal(acct.maxConnections, 1);
assert.equal(parse.xtreamExtension(acct.formats), 'm3u8');
assert.equal(parse.xtreamExtension(['ts']), 'ts');
console.log('  ✓ an Xtream login is checked by auth and status, whatever the HTTP status said');

assert.equal(parse.xtreamUtcOffset({ timestamp_now: 1795000000, time_now: '2026-11-18 12:06:40' }), 60);
assert.equal(parse.xtreamUtcOffset({ timestamp_now: 1795000000, time_now: '2026-11-18 06:36:41' }), -270, 'to the quarter hour, seconds apart');
assert.strictEqual(parse.xtreamUtcOffset({ timestamp_now: 1795000000 }), null);
assert.strictEqual(parse.xtreamUtcOffset(null), null);
assert.equal(parse.xtreamAccount({ user_info: { auth: 1, status: 'Active' }, server_info: { timestamp_now: '1795000000', time_now: '2026-11-18 11:06:40' } }).utcOffset, 0);
// 23:30 UTC is half past midnight the next day on a panel an hour ahead.
assert.equal(parse.xtreamArchiveUrl('http://p.test:8080/', 'u s', 'p/w', '101', Date.UTC(2026, 10, 18, 23, 30), 44.5, 60, 'm3u8'),
  'http://p.test:8080/timeshift/u%20s/p%2Fw/45/2026-11-19:00-30/101.m3u8');
assert.equal(parse.xtreamArchiveUrl('http://p.test', 'u', 'p', '7', Date.UTC(2026, 0, 2, 3, 4), 60, null, 'ts'),
  'http://p.test/timeshift/u/p/60/2026-01-02:03-04/7.ts');
console.log('  ✓ an archive address names its start in the panel\'s own time, from its clock');

function catchupOf(attrs, url, header) {
  var e = readM3u('#EXTM3U ' + (header || '') + '\n#EXTINF:0 ' + attrs + ',Harbour TV\n' + (url || 'http://f.test/hs1/index.m3u8?token=T') + '\n').entries[0];
  return { days: e.archive || 0, type: e.catchup ? JSON.parse(e.catchup).type : '' };
}
// Days alone on a Flussonic address are its archive; elsewhere they are a shift.
assert.deepEqual(catchupOf('timeshift="7"'), { days: 7, type: 'flussonic' });
assert.deepEqual(catchupOf('tvg-rec="3"'), { days: 3, type: 'flussonic' });
assert.deepEqual(catchupOf('catchup="flussonic" catchup-days="5" tvg-rec="3"'), { days: 5, type: 'flussonic' });
assert.deepEqual(catchupOf('timeshift="7"', 'https://f.test/a/hs1/video.m3u8'), { days: 7, type: 'flussonic' });
assert.deepEqual(catchupOf('tvg-rec="2" catchup="fs"', '', 'catchup="shift"'), { days: 2, type: 'fs' }, 'the entry\'s own kind goes first');
assert.deepEqual(catchupOf('catchup="shift" catchup-days="5"'), { days: 5, type: 'shift' });
['http://f.test/index.m3u8', 'http://f.test/live/1.m3u8', 'http://f.test/hs1/mpegts'].forEach(function (url) {
  assert.deepEqual(catchupOf('timeshift="7"', url), { days: 7, type: 'shift' }, url);
});
[catchupOf('timeshift="0"'), catchupOf(''), catchupOf('timeshift="-2"'), catchupOf('tvg-rec="2"', '', 'catchup="append"'),
  catchupOf('timeshift="7" radio="true"')].forEach(function (c) { assert.deepEqual(c, { days: 0, type: '' }); });
var programme = Date.UTC(2026, 10, 18, 23, 30), flussonic = { type: 'flussonic', seconds: 7 * 86400 };
function flussonicArchive(url, startMs, minutes) {
  var r = iptvCatchup.archiveUrl(flussonic, url, startMs, startMs + minutes * 60000, startMs + 86400000, { offsetMin: 0 });
  return r && r.url;
}
assert.equal(flussonicArchive('http://f.test:81/hs1/index.m3u8?token=T%2F1&nostub=1', programme, 45),
  'http://f.test:81/hs1/index-1795044600-2700.m3u8?token=T%2F1&nostub=1');
assert.equal(flussonicArchive('https://f.test/a/hs1/mono.m3u8', programme, 60), 'https://f.test/a/hs1/mono-1795044600-3600.m3u8');
['http://f.test/1', 'rtmp://f.test/hs1/index.m3u8'].forEach(function (url) {
  var conf = iptvCatchup.fromAttrs({ timeshift: '7' }, null, url);
  assert.notEqual(conf && conf.type, 'flussonic', url);
});
console.log('  ✓ M3U: days of archive on a Flussonic address, and a programme\'s own address on the same host with the same query');

assert.equal(parse.maybeBase64('TGl2ZTogTGVlZHMgdiBGdWxoYW0='), 'Live: Leeds v Fulham');
assert.equal(parse.maybeBase64('News'), 'News');
assert.equal(parse.maybeBase64('Sport'), 'Sport');
assert.equal(parse.maybeBase64('Live: Leeds v Fulham'), 'Live: Leeds v Fulham');
console.log('  ✓ short EPG text is decoded only when it is base64 of real UTF-8 text');

// ---------------------------------------------------------------- XMLTV

var XML = '<?xml version="1.0"?>\n<!DOCTYPE tv SYSTEM "xmltv.dtd" [<!ENTITY boom "x">]>\n<tv>' +
  '<channel id="hs1.uk"><display-name>Harbour Sport 1</display-name><icon src="https://img.test/a?x=1&amp;y=2"/></channel>' +
  '<channel id="other"><display-name lang="en">World &amp; Today</display-name><icon src="http://user:pass@img.test/a"/></channel>' +
  '<programme start="20261031150000 +0000" stop="20261031170000 +0000" channel="hs1.uk">' +
  '<title lang="de">Fussball</title><title lang="en">Leeds v Fulham &#8211; Live</title><desc>&boom; &lt;b&gt;</desc></programme>' +
  '<programme start="202610311700 +0100" channel="hs1.uk"><title><![CDATA[Final <Score>]]></title></programme>' +
  '<programme start="20261031" channel="other"/>' +
  '<programmeX start="1"></programmeX></tv>';
[1, 9, XML.length].forEach(function (size) {
  var chans = [], progs = [];
  feed(new parse.XmltvReader(function (c) { chans.push(c); }, function (p) { progs.push(p); }), XML, size);
  assert.equal(chans.length, 2, 'chunks of ' + size);
  assert.equal(chans[0].icon, 'https://img.test/a?x=1&y=2');
  assert.strictEqual(chans[1].icon, undefined);
  assert.deepEqual(chans[1].names, ['World & Today']);
  assert.equal(progs.length, 3, 'chunks of ' + size);
  assert.equal(progs[0].title, 'Leeds v Fulham – Live');
  assert.equal(progs[0].desc, '&boom; <b>', 'no DTD entity is expanded');
  assert.equal(progs[0].start, Date.UTC(2026, 9, 31, 15, 0));
  assert.equal(progs[1].title, 'Final <Score>');
  assert.equal(progs[1].start, Date.UTC(2026, 9, 31, 16, 0), '+0100 is an hour ahead of UTC');
  assert.strictEqual(progs[1].stop, null);
  assert.equal(progs[2].start, Date.UTC(2026, 9, 31));
});
assert.equal(parse.xmltvTime('20261031150000'), Date.UTC(2026, 9, 31, 15, 0), 'no offset is UTC');
assert.equal(parse.xmltvTime('20261031150000 -0500'), Date.UTC(2026, 9, 31, 20, 0));
assert.equal(parse.xmltvTime('2026103115'), Date.UTC(2026, 9, 31, 15, 0));
assert.strictEqual(parse.xmltvTime('soon'), null);
assert.throws(function () { feed(new parse.XmltvReader(function () {}, function () {}), XML.slice(0, XML.indexOf('<programme start="2026103117')), 50); }, /truncated/);
assert.throws(function () { feed(new parse.XmltvReader(function () {}, function () {}), '<html><body>Not found</body></html>', 50); }, /format/);
assert.throws(function () {
  feed(new parse.XmltvReader(function () {}, function () {}),
    '<tv><channel id="a"/><programme channel="a" start="20261031150000"><desc><![CDATA[</tv>]]></desc>', 7);
}, /truncated/, '</tv> inside an unfinished programme is not the guide\'s end');
console.log('  ✓ XMLTV: chunked elements, CDATA, the five entities and numeric ones only, shortened times and offsets; one cut off, or not XMLTV, is refused');

var guide = { ids: { 'hs1.uk': true, 'news.a': true, 'news.b': true },
  byNorm: { harboursport1: ['hs1.uk'], worldtoday: ['wt.uk'], news: ['news.a', 'news.b'] } };
assert.deepEqual(parse.matchGuide([
  { key: 'a', epgId: 'hs1.uk', name: 'x' },
  { key: 'b', epgId: '', name: 'World Today HD' },
  { key: 'c', epgId: 'NEWS', name: 'News' },
  { key: 'd', epgId: 'nothing', name: 'Nothing' }
], guide), { a: 'hs1.uk', b: 'wt.uk' });
console.log('  ✓ a guide id is matched exactly, or loosely only where one guide channel matches');

// epgshare01's UK guide lists Channel.5.uk with no programmes and Channel.5.HD.uk with them.
var twins = { ids: { 'S4C.uk': true },
  byNorm: { channel5uk: ['Channel.5.uk', 'Channel.5.HD.uk'], s4cuk: ['S4C.uk', 'S4C.HD.uk'], news: ['news.a', 'news.b'] } };
var twinWanted = [
  { key: 'a', epgId: 'Channel5.uk', name: 'Channel 5' },
  { key: 'b', epgId: 'S4C.uk', name: 'S4C' },
  { key: 'c', epgId: '', name: 'News' }
];
assert.deepEqual(parse.guideVariants(twinWanted, twins, parse.matchGuide(twinWanted, twins)),
  { a: ['Channel.5.uk', 'Channel.5.HD.uk'], b: ['S4C.HD.uk'] });
console.log('  ✓ a channel\'s other entries in a guide are the same ID apart from HD, never two channels that share a name');

var variants = { ids: {}, names: {}, aliases: {}, byNorm: {} };
variants.aliases[parse.guideAlias('Channel 5 HD')] = ['hd'];
variants.aliases[parse.guideAlias('Channel 5+1')] = ['later'];
variants.aliases[parse.guideAlias('U and W')] = ['west', 'east'];
assert.deepEqual(parse.matchGuide([
  { key: 'a', name: '5 HD' }, { key: 'b', name: '5 +1' }, { key: 'c', name: 'U&W' }, { key: 'd', name: '5' }
], variants), { a: 'hd', b: 'later' });
assert.equal(parse.guideAlias('U&DaveJaVu'), parse.guideAlias('U and Dave ja vu'));
assert.notEqual(parse.guideAlias('5Drama'), parse.guideAlias('Channel 5'));
variants.names['5hd'] = ['exact'];
variants.ids.own = true;
variants.byNorm = { quayuk: ['by.id'], quay: ['by.name'], udave: ['by.alias'] };
assert.deepEqual(parse.matchGuide([
  { key: 'a', name: '5 HD' }, { key: 'b', epgId: 'own', name: '5 HD' }, { key: 'c', epgId: 'Quay.uk', name: 'Quay' }, { key: 'd', name: 'U and Dave HD' }
], variants), { a: 'exact', b: 'own', c: 'by.id', d: 'by.alias' }, 'its ID before a name, loosely too');

// iptv-org's lists end a name with notes about the stream, which no guide has.
var noted = { ids: {}, aliases: { '5 hd': ['five'] }, names: { quayone: ['one'], quaytwo: ['two'], quaytwohd: ['two.hd'] },
  byNorm: { quayone: ['one'], quaytwo: ['two', 'two.hd'], harbour: ['harbour'], itv1: ['itv.plus1'] } };
assert.deepEqual(parse.matchWithoutNotes([
  { key: 'height', name: 'Quay One (1080p)' },
  { key: 'both', name: 'Quay One (576i) [Not 24/7;Geo-blocked]' },
  { key: 'apart', name: 'Quay One [Geo-blocked] [Not 24/7]' },
  { key: 'sd', name: 'Quay Two (720p)' },
  { key: 'hd', name: 'Quay Two HD (720p)' },
  { key: 'alias', name: 'Channel 5 HD (1080p)' },
  { key: 'loose', name: 'Harbour HD (1080p)' },
  { key: 'plus', name: 'ITV1 (720p)' },
  { key: 'later', name: 'Quay One +1 (720p)' },
  { key: 'other', name: 'Quay One [+1]' },
  { key: 'inside', name: 'Quay (1080p) One' },
  { key: 'only', name: '(1080p)' }
], noted, {}), { height: 'one', both: 'one', apart: 'one', sd: 'two', hd: 'two.hd', alias: 'five' }, 'by the whole name alone');
// A guide that has the notes too: the name as it is written comes first.
assert.deepEqual(parse.matchGuide([{ key: 'a', name: 'Quay One (1080p)' }, { key: 'b', name: 'Quay One (720p)' }, { key: 'c', name: 'Quay One' }],
  { ids: {}, names: { 'quayone(1080p)': ['high'], 'quayone(720p)': ['low'], quayone: ['plain'] }, byNorm: {} }), { a: 'high', b: 'low', c: 'plain' });
console.log('  ✓ iptv-org\'s notes after a name are left out where the whole name matches nothing; HD and +1 still tell channels apart');

// The entry the owner chose, in the guide it was chosen from, and nothing in its place.
var byHand = { feed: 'f1', feeds: ['f1', 'f2'], ids: { one: true, 'two.hd': true }, aliases: {},
  names: { quayone: ['one'], quaytwohd: ['two.hd'], lantern: ['a', 'b'] }, byNorm: { quayone: ['one'], quaytwo: ['two', 'two.hd'] } };
var chosen = [
  { key: 'other', name: 'Quay One', choice: { feed: 'f1', id: 'two.hd', name: 'Quay Two HD' } },
  { key: 'renamed', name: 'Quay One', choice: { feed: 'f1', id: 'two.hd', name: 'Quay Three' } },
  { key: 'relabelled', name: 'Quay One', choice: { feed: 'f1', id: 'two.old', name: 'Quay  two HD' } },
  { key: 'gone', name: 'Quay One (1080p)', epgId: 'one', choice: { feed: 'f1', id: 'nine', name: 'Quay Nine' } },
  { key: 'twice', name: 'Quay One', choice: { feed: 'f1', id: 'nine', name: 'Lantern' } },
  { key: 'elsewhere', name: 'Quay One', choice: { feed: 'f2', id: 'one', name: 'Quay One' } },
  // Its guide has another link now: its ID can be another channel's there, so its name decides.
  { key: 'moved', name: 'Harbour', choice: { feed: 'f0', id: 'two.hd', name: 'Quay One' } },
  { key: 'another', name: 'Harbour', choice: { feed: 'f0', id: 'one', name: 'Harbour One' } }
];
assert.deepEqual(parse.matchGuide(chosen, byHand), { other: 'two.hd', renamed: 'two.hd', relabelled: 'two.hd', moved: 'one' });
assert.deepEqual([parse.matchWithoutNotes(chosen, byHand, {}), parse.guideVariants(chosen, byHand, {})], [{}, {}]);
console.log('  ✓ a guide entry chosen by hand is the only one, in its own guide, by its ID and then its name');

// ---------------------------------------------------------------- identity

function fresh(url, name) {
  var e = { url: url, name: name || 'Twin', group: 'News', tvgId: 'tw.uk' };
  return { digest: parse.urlDigest(url), hint: parse.entryHint(e) };
}
var n = 0;
function counter() { return 'k' + (++n); }

var first = [fresh('http://h/1.m3u8?token=A'), fresh('http://h/1.m3u8?token=B'), fresh('http://h/9.m3u8?token=Z', 'Solo')];
var keys1 = parse.carryKeys([], first, counter);
assert.deepEqual(keys1, ['k1', 'k2', 'k3'], 'token-only duplicates keep two keys');
var old = first.map(function (f, i) { return { key: keys1[i], digest: f.digest, hint: f.hint }; });
assert.deepEqual(parse.carryKeys(old, first, counter), keys1, 'the same URLs keep their keys');
var rotated = [fresh('http://h/1.m3u8?token=C'), fresh('http://h/1.m3u8?token=D'), fresh('http://h/9.m3u8?token=Y', 'Solo')];
var keys2 = parse.carryKeys(old, rotated, counter);
assert.equal(keys2[2], 'k3', 'a single channel whose token rotated keeps its key');
assert.ok(keys2[0] !== 'k1' && keys2[0] !== 'k2' && keys2[1] !== 'k1' && keys2[1] !== 'k2',
  'twins that both rotated are not guessed');
assert.notEqual(keys2[0], keys2[1]);
console.log('  ✓ keys: the full URL first, a unique hint for a rotated token, and never a guess between twins');

assert.equal(parse.imageType(toBuffer([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/png');
assert.equal(parse.imageType(toBuffer('<html><body></body></html>')), null);
assert.equal(parse.safeDerivedUrl('https://l.example/a.png'), true);
assert.equal(parse.safeDerivedUrl('http://192.168.1.10:8001/logo.png'), true, 'private LAN addresses stay allowed');
assert.equal(parse.safeDerivedUrl('http://user:pw@l.example/a.png'), false);
assert.equal(parse.safeDerivedUrl('file:///etc/passwd'), false);
['http://127.0.0.1:8080/api/caps', 'http://localhost:8080/x', 'http://sub.localhost/x',
  'http://[::1]:8080/x', 'http://0.0.0.0:8080/x', 'http://2130706433:8080/x',
  'http://0x7f000001/x', 'http://0177.0.0.1/x'].forEach(function (u) {
  assert.equal(parse.safeDerivedUrl(u), false, 'loopback refused: ' + u);
});
console.log('  ✓ initials, logo types by their bytes, and derived links without credentials or loopback');

// Event channels: the start and the title out of a channel's name.
(function () {
  var now = new Date(2026, 10, 30, 22, 40).getTime();
  function at(y, mo, d, h, mi) { return new Date(y, mo, d, h, mi).getTime(); }
  var e = parse.eventOf('18:00 Viaplay NHL-måndag: Nashville - Ottawa | NHL 11/30 [Viaplay SE]', now);
  assert.equal(e.start, at(2026, 10, 30, 18, 0));
  assert.equal(e.title, 'Viaplay NHL-måndag: Nashville - Ottawa · NHL');
  e = parse.eventOf('01:30 Houston Rockets - Los Angeles Lakers basket FHD 12/1 [HBO Max SE]', now);
  assert.equal(e.start, at(2026, 11, 1, 1, 30));
  assert.equal(e.title, 'Houston Rockets - Los Angeles Lakers basket');
  e = parse.eventOf('EPL 01: 20:00 Leeds United vs Everton 01/01', now);
  assert.deepEqual(e, { title: 'Leeds United vs Everton', start: at(2027, 0, 1, 20, 0) });
  e = parse.eventOf('Mosconi Cup @ Nov 30 7:00 PM :Viaplay SE 07', now);
  assert.deepEqual(e, { title: 'Mosconi Cup', start: at(2026, 10, 30, 19, 0) });
  e = parse.eventOf('Viaplay SE Event 10 Nordic:Sverige vs Brasilien @ Dec 1 8:00 PM', now);
  assert.deepEqual(e, { title: 'Sverige vs Brasilien', start: at(2026, 11, 1, 20, 0) });
  e = parse.eventOf('Snooker: Barry Hawkins vs Tom Ford @ Nov 30 20:00 PM :MAX NO 03', now);
  assert.deepEqual(e, { title: 'Snooker: Barry Hawkins vs Tom Ford', start: at(2026, 10, 30, 20, 0) });
  e = parse.eventOf('Basketball: Los Angeles Lakers @ Houston Rockets @ Dec 1 01:30 AM :MAX NO 06', now);
  assert.deepEqual(e, { title: 'Basketball: Los Angeles Lakers @ Houston Rockets', start: at(2026, 11, 1, 1, 30) });
  e = parse.eventOf('Olympics: Alpine Skiing @ Feb 7 11:20 AM :MAX NO 04', now);
  assert.equal(e.start, at(2027, 1, 7, 11, 20), 'no year: the date nearest now');
  e = parse.eventOf('LIVE | CAGLIARI - MILAN | Mon 30 Nov 20:35 CET (SE) | 8K EXCLUSIVE | SE: PLAY+ PPV 9', now);
  assert.deepEqual(e, { title: 'CAGLIARI - MILAN', start: Date.UTC(2026, 10, 30, 19, 35) });
  e = parse.eventOf('ENDED | KORIPALLON EM-KARSINTA | Mon 30 Nov 18:20 EET (FI) | 8K EXCLUSIVE | FI: PLAY+ PPV 2', now);
  assert.equal(e.start, Date.UTC(2026, 10, 30, 16, 20), 'a named zone is kept to');
  e = parse.eventOf('SE: PRIME PPV 7 - COMMANDERS VS. DOLPHINS | Sun 16 Nov 14:57 | 8K EXCLUSIVE', now);
  assert.deepEqual(e, { title: 'COMMANDERS VS. DOLPHINS', start: at(2026, 10, 16, 14, 57) });
  e = parse.eventOf('Bundesliga 01ⓧ: Bayern Munich vs. SC Paderborn 07 | Friday, 04 December 2026 19:30', now);
  assert.deepEqual(e, { title: 'Bayern Munich vs. SC Paderborn 07', start: at(2026, 11, 4, 19, 30) });
  ['- NO EVENT STREAMING - | 8K EXCLUSIVE | SE: MAX PPV 3', 'DK: NORLYSPLAY PPV 1 - NO EVENT STREAMING - 8K EXCLUSIVE', ':MAX NO 07',
    '-= Reload your playlist =-', 'MAX Extra 1 FHD SE', 'Allsvenskan AIK HD SE', 'TV4 | Sverige', 'Sky Sport Bundesliga 1 HD DE',
    'EPL 02:', 'EPL 02: 20:00 Leeds United vs Everton', 'BBC One: 20:00 News 01/01',
    'Mon 30 Nov 20:35 CET | SE: PPV 1', '25:00 Nobody 11/30', ''].forEach(function (n) {
    assert.strictEqual(parse.eventOf(n, now), null, n);
  });
})();
console.log('  ✓ event channels: a start and a title from each shape of name, and none from an ordinary channel');

// The zone a name gives none of is the owner's, in minutes east of UTC; North America's follow its summer time.
(function () {
  var now = Date.UTC(2026, 10, 30, 21, 40);
  assert.equal(parse.eventOf('18:00 Nashville - Ottawa | NHL 11/30 [Viaplay SE]', now, 60).start, Date.UTC(2026, 10, 30, 17, 0));
  assert.equal(parse.eventOf('Mosconi Cup @ Nov 30 7:00 PM :Viaplay SE 07', now, -300).start, Date.UTC(2026, 11, 1, 0, 0));
  assert.equal(parse.eventOf('SE: PRIME PPV 7 - EAST VS. WEST | Sun 29 Nov 14:57 | 8K', now, 0).start, Date.UTC(2026, 10, 29, 14, 57));
  assert.equal(parse.eventOf('LIVE | CAGLIARI - MILAN | Mon 30 Nov 20:35 CET (SE) | SE: PPV 9', now, -300).start, Date.UTC(2026, 10, 30, 19, 35),
    'a zone in the name comes first');
  assert.equal(parse.eventOf('NEXT | JETS - BILLS | Mon 30 Nov 20:15 ET | US: PPV 2', now, 60).start, Date.UTC(2026, 11, 1, 1, 15));
  assert.equal(parse.eventOf('NEXT | DODGERS - GIANTS | Sat 04 Jul 2026 19:10 PT | US: PPV 3', now, 60).start, Date.UTC(2026, 6, 5, 2, 10), 'summer time');
  assert.equal(parse.eventOf('NEXT | SUNDAY NIGHT | Sun 08 Mar 2026 20:20 EST | US: PPV 4', now).start, Date.UTC(2026, 2, 9, 1, 20));
  assert.equal(parse.eventOf('Jets vs Bills @ Nov 30 8:15 PM ET :US 04', now, 60).start, Date.UTC(2026, 11, 1, 1, 15));
  // Summer time starts on March's second Sunday and ends on November's first.
  assert.equal(parse.eventOf('NEXT | A - B | Sat 07 Mar 2026 12:00 ET | X: PPV 1', now).start, Date.UTC(2026, 2, 7, 17, 0));
  assert.equal(parse.eventOf('NEXT | A - B | Sun 08 Mar 2026 12:00 ET | X: PPV 1', now).start, Date.UTC(2026, 2, 8, 16, 0));
  assert.equal(parse.eventOf('NEXT | A - B | Sat 31 Oct 2026 12:00 ET | X: PPV 1', now).start, Date.UTC(2026, 9, 31, 16, 0));
  assert.equal(parse.eventOf('NEXT | A - B | Sun 01 Nov 2026 12:00 ET | X: PPV 1', now).start, Date.UTC(2026, 10, 1, 17, 0));
})();
console.log('  ✓ event channels: the owner\'s zone for a name with none, the name\'s own first, North America\'s with its summer time');

// Ordinary channels whose names hold a time, a date or a number are no events.
(function () {
  var now = new Date(2026, 10, 30, 22, 40).getTime();
  ['BBC One 18:00', 'Sky Sports 24/7', 'Rewind 1990s', 'News 24/7 HD | UK', '24/7 Friends', '24/7: The Simpsons 1/2', 'Channel 4 +1',
    'ESPN 2 | US', 'TV 2 | 12/24', 'UK | Sky Sports Main Event 4K', 'US: NFL RedZone | Sundays 13:00 ET', 'Radio 10/10', 'Kanal 5 (20:00-06:00)',
    'DE | Sky Bundesliga 1 | Sa 15:30', '13th Street 1/2', 'Cinema 3 | 4K | 60fps', '3sat 20:15', 'Discovery @ Night', 'M6 | FR | 21:10 Film',
    'NBA TV | Mon-Fri 19:00', 'Eurosport 1 | 30 Rock', 'Sport 1 | Live 30 Nov', 'HBO 2 (East) 5/1', '12:00 News'].forEach(function (n) {
    assert.strictEqual(parse.eventOf(n, now), null, n);
  });
})();
console.log('  ✓ event channels: none from a channel whose name merely holds a time, a date or a number');


(function () {
  var want = { 'UK| Harbour One FHD': 'fhd', 'Harbour One Full HD': 'fhd', 'Harbour 1080p': 'fhd', 'Harbour \u1da0\u1d34\u1d30': 'fhd', 'Harbour FHD HEVC': 'fhd',
    'Harbour One HD': 'hd', 'Harbour \u1d34\u1d30 \u02b0\u1d49\u1d5b\u1d9c': 'hd', 'Harbour HD+': 'hd', 'Harbour 720p': 'hd',
    '4K| Harbour': 'uhd', 'Harbour \u1d41\u1d34\u1d30': 'uhd', 'Harbour HD/4K': 'uhd', 'Harbour SD': 'sd', 'Harbour LQ': 'sd',
    'Harbour One': '', 'HDHarbour': '', 'Harbour 24': '', '': '' };
  Object.keys(want).forEach(function (n) { assert.strictEqual(parse.quality(n), want[n], JSON.stringify(n)); });
  var marks = { 'VIP| Harbour \u1d3f\u1d2c\u1d42': ['raw'], 'Harbour RAW': ['raw'], 'Harbour FHD RAW': ['fhd', 'raw'], 'Harbour 4K HDR HEVC': ['uhd', 'hevc', 'hdr'],
    'Harbour \u1d34\u1d30 \u02b0\u1d49\u1d5b\u1d9c': ['hd', 'hevc'], 'Harbour H.265': ['hevc'], 'Harbour RAW HD': ['hd', 'raw'], 'WWE Raw Talkers': [], 'Crawl': [], 'Harbour': [] };
  Object.keys(marks).forEach(function (n) { assert.deepEqual(parse.marks(n), marks[n], JSON.stringify(n)); });
})();
console.log('  ✓ the picture quality a name claims, small capitals too, the best of several');

(function () {
  var bare = { 'VIP: HARBOUR SPORT 1 \u2074\u1d4f & \u00b3\u2078\u2074\u2070\u1d3e': 'harbour sport 1', 'UK: Harbour Sport 1 HEVC HD': 'harbour sport 1',
    'Harbour One HD/4K': 'harbour one', '18:00 Quay - Harbour': '18:00 quay - harbour', 'IRL: Málaga TV \u25c9': 'malaga tv' };
  Object.keys(bare).forEach(function (n) { assert.strictEqual(parse.bareName(n), bare[n], JSON.stringify(n)); });
  assert.strictEqual(parse.regionOf('UK| SPORT \u1d34\u1d30'), 'UK');
  assert.strictEqual(parse.regionOf('uk | News'), 'UK');
  assert.strictEqual(parse.regionOf('Documentaries'), '');
  assert.strictEqual(parse.wordMark('4k'), 'uhd');
  assert.strictEqual(parse.wordMark('constructor'), '');
})();
console.log('  ✓ a name without its prefix and marks, a group\'s country, and the words that ask for a quality');

(function () {
  var want = { 'MP3': 'mp3', 'AAC': 'aac', 'AAC+': 'aac', 'OGG': 'ogg', 'FLAC': 'flac', 'AAC,H.264': 'aac', 'mp3': 'mp3', 'UNKNOWN': '', 'H.264': '', '': '' };
  Object.keys(want).forEach(function (c) { assert.strictEqual(parse.codec(c), want[c], JSON.stringify(c)); });
  assert.strictEqual(parse.codec(undefined), '');
  assert.deepEqual(parse.soundMarks('mp3', 128), ['mp3']);
  assert.deepEqual(parse.soundMarks('aac', 192), ['aac', 'hq']);
  assert.deepEqual(parse.soundMarks('', 0), []);
})();
console.log('  ✓ a radio station\'s sound format from its codec, and the marks to filter by');

console.log('ALL test-iptv-parse.js assertions passed!\n');
