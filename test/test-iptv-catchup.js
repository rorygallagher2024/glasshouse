/*
 * test/test-iptv-catchup.js - an M3U playlist's own catch-up (lib/iptv-catchup):
 * which attributes give a channel an archive, and the archive's address for
 * each type, as webos-iptv-player's docs/catchup-formats.md has them.
 * Strict ES5: also runs on node 0.10.
 */
var assert = require('assert');
var cu = require('../server/lib/iptv-catchup');

console.log('Running test-iptv-catchup.js ...');

// The docs' examples: an hour-long programme at Unix time 1767323045, two hours ago.
var S = 1767323045000, E = S + 3600000, N = S + 7200000, INFO = { offsetMin: 0, channel: 'ch 1' };
function conf(attrs, url, header) { return cu.fromAttrs(attrs, header ? cu.headerOf(header) : null, url); }
function at(attrs, url, header, start, end) {
  var c = conf(attrs, url, header);
  return c && cu.archiveUrl(c, url, start || S, end || E, N, INFO);
}

// Which channels have an archive, and for how long.
assert.deepEqual(conf({ timeshift: '3' }, 'http://host/ch1/live.m3u8'), { type: 'shift', seconds: 3 * 86400 }, 'timeshift is days of archive');
assert.deepEqual(conf({ timeshift: '3' }, 'http://host/ch1/index.m3u8'), { type: 'flussonic', seconds: 3 * 86400 }, 'on a Flussonic address, its archive');
assert.deepEqual(conf({ 'catchup-days': '2', 'catchup-time': '432000' }, 'http://h/a.m3u8').seconds, 432000, 'the larger of the two');
assert.equal(conf({ 'catchup-days': '1', timeshift: '5' }, 'http://h/a.m3u8').seconds, 86400, 'timeshift only without catchup-days');
assert.equal(conf({ 'tvg-rec': '2' }, 'http://h/a.m3u8').seconds, 2 * 86400);
assert.equal(conf({ catchup: 'shift' }, 'http://h/a.m3u8').seconds, 86400, 'a type with no length: a day');
assert.equal(conf({ 'catchup-enable': '1' }, 'http://h/a.m3u8').type, 'shift');
assert.equal(conf({ 'catchup-days': '99' }, 'http://h/a.m3u8').seconds, 14 * 86400, 'two weeks at most');
assert.deepEqual(conf({ 'catchup-days': '2' }, 'http://h/live/u/p/42.ts'), { type: 'xc', seconds: 2 * 86400 }, 'days alone on an Xtream link: its archive');
assert.equal(conf({}, 'http://h/a.m3u8'), null, 'nothing named: no archive, as before');
assert.equal(conf({ catchup: 'vod' }, 'http://h/a.m3u8'), null, 'vod needs programme ids');
assert.equal(conf({ catchup: 'default', 'catchup-source': 'http://h/{catchup-id}.m3u8' }, 'http://h/a.m3u8'), null);
assert.equal(conf({ catchup: 'default', 'catchup-source': 'http://h/{utc:Ymd}.m3u8' }, 'http://h/a.m3u8'), null, 'a start to the day cannot pause');
assert.equal(conf({ catchup: 'flussonic' }, 'http://h/live/ch1'), null, 'Flussonic needs its playback file');
assert.equal(conf({ catchup: 'nonsense' }, 'http://h/a.m3u8'), null, 'an unknown type with no source');
assert.equal(conf({ 'catchup-days': '2' }, 'udp://@239.0.0.1:1234'), null, 'not over http');
assert.equal(conf({ 'catchup-days': '2', 'catchup-enable': '0' }, 'http://h/a.m3u8'), null);
assert.equal(conf({ 'catchup-correction': '-2.5', timeshift: '1' }, 'http://h/a.m3u8').correction, -2.5);
console.log('  ✓ catchup-days, catchup-time, timeshift and tvg-rec give the archive, and a channel naming none keeps none');

// The header's are defaults, which a channel's own override.
assert.deepEqual(conf({}, 'http://h/a.m3u8', { catchup: 'shift', 'catchup-days': '2' }), { type: 'shift', seconds: 2 * 86400 });
assert.deepEqual(conf({ 'catchup-days': '5' }, 'http://h/b/index.m3u8', { catchup: 'flussonic', 'catchup-days': '2' }), { type: 'flussonic', seconds: 5 * 86400 });
assert.equal(conf({ 'catchup-enable': '0' }, 'http://h/a.m3u8', { catchup: 'shift' }), null);
assert.ok(cu.hasOwn({ 'catchup-days': '1' }) && cu.hasOwn({ 'catchup-enable': '1' }) && !cu.hasOwn({ 'tvg-id': 'x' }));
assert.equal(cu.headerOf({ 'url-tvg': 'x' }), null);
assert.equal(cu.daysOf({ seconds: 3600 }), 1, 'the guide keeps a day for a shorter archive');
console.log('  ✓ the #EXTM3U line\'s attributes are every channel\'s defaults');

// Each type's address, from the docs.
assert.deepEqual(at({ timeshift: '3' }, 'http://host/ch1/live.m3u8'), { url: 'http://host/ch1/live.m3u8?utc=1767323045&lutc=1767330245', open: true });
assert.deepEqual(at({ catchup: 'flussonic' }, 'http://host/ch4/index.m3u8?token=t1'), { url: 'http://host/ch4/index-1767323045-3600.m3u8?token=t1', open: false });
assert.equal(at({ catchup: 'flussonic' }, 'http://host/ch4/mono.m3u8').url, 'http://host/ch4/mono-1767323045-3600.m3u8');
assert.equal(at({ catchup: 'flussonic' }, 'http://host/ch4/index.mpd').url, 'http://host/ch4/archive-1767323045-3600.mpd');
assert.equal(at({ catchup: 'flussonic' }, 'http://host/ch4/mpegts').url, 'http://host/ch4/archive-1767323045-3600.ts');
assert.equal(at({ catchup: 'fs' }, 'http://host/ch4/index.m3u8').url, 'http://host/ch4/archive-1767323045-3600.ts');
assert.equal(at({ catchup: 'archive' }, 'http://h/a.m3u8?x=1#f').url, 'http://h/a.m3u8?x=1&archive=1767323045&archive_end=1767326645#f', 'the query and fragment kept');
assert.equal(at({ catchup: 'timeshift' }, 'http://h/a.m3u8').url, 'http://h/a.m3u8?timeshift=1767323045&timenow=1767330245');
assert.deepEqual(at({ catchup: 'default', 'catchup-source': 'http://host/ch2/{utc}-{duration}.m3u8' }, 'http://host/ch2/index.m3u8'),
  { url: 'http://host/ch2/1767323045-3600.m3u8', open: false });
assert.deepEqual(at({ catchup: 'append', 'catchup-source': '&cutv={Y}-{m}-{d}T{H}:{M}:{S}' }, 'http://host/ch3.ts'),
  { url: 'http://host/ch3.ts?cutv=2026-01-02T03:04:05', open: true }, 'a leading & on a link with no query');
assert.equal(at({ catchup: 'append', 'catchup-source': '?s={utc}' }, 'http://h/a.ts?k=1').url, 'http://h/a.ts?k=1&s=1767323045');
assert.equal(at({ catchup: 'shift', 'catchup-source': 'http://other/live.m3u8' }, 'http://h/a.m3u8').url, 'http://other/live.m3u8?utc=1767323045&lutc=1767330245',
  'a plain source in place of the live link');
assert.equal(at({ 'catchup-days': '2' }, 'http://h/live/u/p/42.ts').url, 'http://h/timeshift/u/p/60/2026-01-02:03-04/42.ts');
assert.equal(at({ catchup: 'xc', 'catchup-source': 'http://h/ts/{start}/{duration}/42.m3u8' }, 'http://h/live/u/p/42.m3u8').url, 'http://h/ts/2026-01-02:03-04/60/42.m3u8');
assert.equal(at({ catchup: 'xc' }, 'http://h/u/p/42').url, 'http://h/timeshift/u/p/60/2026-01-02:03-04/42.ts', 'the bare form');
console.log('  ✓ shift, archive, timeshift, flussonic, fs, default, append and xc build the docs\' addresses');

// Variables, their arguments, the correction and the TV's local time.
function tpl(source, extra) {
  var a = { catchup: 'default', 'catchup-source': source };
  for (var k in extra || {}) a[k] = extra[k];
  return at(a, 'http://h/a.m3u8').url;
}
assert.equal(tpl('http://h/?a=${start}&b=${end}&n=${now}&t=${timestamp}&c={current_utc}&e={utcend}&l={lutc}'),
  'http://h/?a=1767323045&b=1767326645&n=1767330245&t=1767330245&c=1767330245&e=1767326645&l=1767330245');
assert.equal(tpl('http://h/?i={start_iso}&j={end_iso}&k={now_iso}'), 'http://h/?i=2026-01-02T03:04:05Z&j=2026-01-02T04:04:05Z&k=2026-01-02T05:04:05Z');
assert.equal(tpl('http://h/?d={duration}&m={duration:60}&z={duration:0}&dm=${durmin}&o=${offset}&om={offset:60}'),
  'http://h/?d=3600&m=60&z=3600&dm=60&o=7200&om=120');
assert.equal(tpl('http://h/?a={utc:-5m}&b=${start:+1h}&c={utcend:90}&d={utc:1d}&f={utc:YmdHM}&g=${end:Ymd-H-M}'),
  'http://h/?a=1767322745&b=1767326645&c=1767326735&d=1767409445&f=202601020304&g=20260102-04-04');
assert.equal(tpl('http://h/${start-year}/${start-mon}/${start-day}/${start-hour}${start-min}${start-sec}-${end-hour}${end-min}?c={channel-id}&x={unknown}'),
  'http://h/2026/01/02/030405-0404?c=ch%201&x={unknown}', 'an unknown variable stays');
assert.equal(tpl('http://h/{utc}/{duration}{{shift:start:-5m}}'), 'http://h/1767322745/3900', 'a shift moves durations too');
assert.equal(tpl('http://h/{utc}', { 'catchup-correction': '-1' }), 'http://h/1767319445', 'hours added to every time');
assert.equal(cu.archiveUrl(conf({ catchup: 'append', 'catchup-source': '?t={H}{M}' }, 'http://h/a.ts'), 'http://h/a.ts', S, E, N, { offsetMin: 90 }).url,
  'http://h/a.ts?t=0434', 'date parts in the TV\'s local time');
assert.equal(cu.archiveUrl(null, 'http://h/a', S, E, N, INFO), null);
console.log('  ✓ variables, their shifts and formats, the correction and the TV\'s local time');

// Never the TV itself, unless allowLoopback says so.
function sourced(source, info) {
  var a = { catchup: 'default', 'catchup-source': source };
  return cu.archiveUrl(conf(a, 'http://h/a.ts'), 'http://h/a.ts', S, E, N, info || INFO);
}
var FULL_WIDTH_1 = decodeURIComponent('%EF%BC%91');
['127.0.0.1', '127.0.0.1:8080', 'localhost', 'LOCALHOST.', '[::1]', '[::1]:8080', '0.0.0.0', '2130706433', '0x7f.1', 'user:pw@127.0.0.1', 'h@x@localhost:8080',
  '/127.0.0.1', '\\127.0.0.1', 'h\\@127.0.0.1', 'local\thost', '%6cocalhost', FULL_WIDTH_1 + '27.0.0.1', ''].forEach(function (host) {
  assert.equal(sourced('http://' + host + '/{utc}.ts'), null, JSON.stringify(host));
});
['h.test', '192.168.1.10:8080', '[fd00::1]:80', 'user:pw@h.test', 'my_host'].forEach(function (host) {
  assert.equal(sourced('http://' + host + '/{utc}.ts').url, 'http://' + host + '/1767323045.ts');
});
assert.equal(sourced('http://h/{utc}.ts?from=http://127.0.0.1/').url, 'http://h/1767323045.ts?from=http://127.0.0.1/', 'only the host counts');
assert.equal(at({ catchup: 'append', 'catchup-source': '.0.0.1/{utc}.ts' }, 'http://127'), null, 'a host the tail completes');
assert.equal(at({ catchup: 'shift', 'catchup-source': 'http://localhost/live.m3u8' }, 'http://h/a.m3u8'), null);
assert.equal(at({ catchup: 'shift' }, 'http://127.0.0.1:9000/a.m3u8'), null, 'a live address on the TV');
assert.equal(at({ catchup: 'xc' }, 'http://127.0.0.1/live/u/p/42.ts'), null);
assert.equal(sourced('http://127.0.0.1/{utc}.ts', { offsetMin: 0, allowLoopback: true }).url, 'http://127.0.0.1/1767323045.ts');
console.log('  ✓ an archive address on the TV itself is refused, however it is written, unless allowLoopback is on');

assert.equal(cu.formatOf('http://h/a/archive-1-2.ts?x'), 'ts');
assert.equal(cu.formatOf('http://h/a/mpegts'), 'ts');
assert.equal(cu.formatOf('http://h/a/archive-1-2.mpd'), 'dash');
assert.equal(cu.formatOf('http://h/a/index-1-2.m3u8'), 'hls');
assert.ok(cu.namesMinute('http://h/{utc}') && cu.namesMinute('http://h/${offset}') && !cu.namesMinute('http://h/${offset:3600}') && !cu.namesMinute('http://h/{Y}{m}{d}'));
console.log('  ✓ the archive plays as MPEG-TS, DASH or HLS by its address');

console.log('ALL test-iptv-catchup.js assertions passed!\n');
