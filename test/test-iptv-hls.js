/**
 * test/test-iptv-hls.js - a secure HLS channel for the player of webOS 2,
 * through the TV's own curl (server/lib/iptv-hls.js).
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var hls = require('../server/lib/iptv-hls');

console.log('Running test-iptv-hls.js ...');

// Addresses, in a master playlist and in a channel's own.
function mark(link, kind) { return '<' + kind + ' ' + link + '>'; }
assert.strictEqual(hls.rewrite('\ufeff#EXTM3U\r\n#EXT-X-MEDIA:TYPE=AUDIO,URI="snd/a.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2\nhttp://b.test/high.m3u8\n', 'https://a.test/x/m.m3u8?k=1', mark),
  '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="<m3u8 https://a.test/x/snd/a.m3u8>"\n#EXT-X-STREAM-INF:BANDWIDTH=1\n<m3u8 https://a.test/x/low.m3u8>\n#EXT-X-STREAM-INF:BANDWIDTH=2\nhttp://b.test/high.m3u8\n');
assert.strictEqual(hls.rewrite('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="/k"\n#EXTINF:6,\n1.ts?t=2\n#EXTINF:6,\nhttp://c.test/2.ts', 'https://a.test/x/m.m3u8', mark),
  '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="<ts https://a.test/k>"\n#EXTINF:6,\n<ts https://a.test/x/1.ts?t=2>\n#EXTINF:6,\nhttp://c.test/2.ts');
assert.strictEqual(hls.rewrite('#EXTM3U\n#EXTINF:6,\n1.ts', 'http://a.test/x/m.m3u8', mark), '#EXTM3U\n#EXTINF:6,\nhttp://a.test/x/1.ts', 'http is the player\'s own to fetch');
console.log('  \u2713 https addresses go through the TV, http ones stay the provider\'s');

// A channel's sound tracks, as its master playlist lists them, and the playlist in one of them.
var MASTER = ['#EXTM3U',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="hi",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="hi/en.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="hi",NAME="Hindi, 5.1",LANGUAGE="hi",DEFAULT=NO,AUTOSELECT=YES,URI="hi/hi.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="lo",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="lo/en.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="en",URI="s/en.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=9,AUDIO="hi",SUBTITLES="s"', 'uhd.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="lo"', '', 'sd.m3u8', ''].join('\n');
var sounds = hls.soundsIn(MASTER);
assert.deepEqual(sounds, [{ name: 'English', lang: 'en' }, { name: 'Hindi, 5.1', lang: 'hi' }], 'each once, subtitles not among them');
assert.strictEqual(hls.keepSound(MASTER, sounds[1]), ['#EXTM3U',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="hi",NAME="Hindi, 5.1",LANGUAGE="hi",URI="hi/hi.m3u8",DEFAULT=YES,AUTOSELECT=YES',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="en",URI="s/en.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=9,AUDIO="hi",SUBTITLES="s"', 'uhd.m3u8', ''].join('\n'), 'that track alone, and only the qualities with it');
assert.strictEqual(hls.keepSound(MASTER, sounds[0]).split('#EXT-X-STREAM-INF').length, 3, 'every quality has English');
assert.strictEqual(hls.keepSound(MASTER, { name: 'Gone', lang: 'xx' }), null, 'no quality left');
assert.strictEqual(hls.chooseSound(sounds, { lang: 'hi' }), 1);
assert.strictEqual(hls.chooseSound(sounds, { lang: 'EN-gb' }), 0, 'a language of another region');
assert.strictEqual(hls.chooseSound(sounds, { lang: 'hin', name: 'x' }), 1, 'the same language in three letters');
assert.strictEqual(hls.chooseSound([{ name: 'a', lang: 'eng' }, { name: 'b', lang: 'ger' }], { lang: 'de' }), 1);
assert.strictEqual(hls.chooseSound([{ name: 'a', lang: 'eng' }, { name: 'b', lang: 'ger' }], { lang: 'deu' }), 1, 'either three-letter form');
assert.strictEqual(hls.chooseSound(sounds, { lang: 'track b' }), -1);
assert.strictEqual(hls.chooseSound(sounds, { lang: 'track b', at: 1, of: 2 }), 1, 'by its place where the TV names it its own way');
assert.strictEqual(hls.chooseSound(sounds, { lang: 'track b', at: 1, of: 5 }), -1, 'not where the TV lists another number of them');
var twins = [{ name: 'Stereo', lang: 'en' }, { name: 'Surround', lang: 'en' }, { name: 'Tamil', lang: '' }];
assert.strictEqual(hls.chooseSound(twins, { lang: 'en', name: 'surround' }), 1, 'the name before the language');
assert.strictEqual(hls.chooseSound(twins, { lang: 'en', at: 1, of: 3 }), 1, 'the place, for two in one language');
assert.strictEqual(hls.chooseSound(twins, { lang: 'tamil' }), 2, 'one with no language, by its name');
console.log('  \u2713 a master playlist is given in one of its sound tracks');

var dir = path.join(os.tmpdir(), 'tvweb-hls-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
var curl = path.join(dir, 'curl');
// Stands in for curl: notes its command line, reads the address from its stdin and answers by it.
fs.writeFileSync(curl, ['#!/bin/sh',
  'if [ "$1" = -1 ]; then echo "$@" >> "' + dir + '/asked"; case "$*" in *old.test*) exit 0 ;; *slow.test*) exit 28 ;; esac; exit 35; fi',
  'echo "$@" >> "' + dir + '/args"', 'read -r u', 'printf "%s\\n" "$u" >> "' + dir + '/urls"', 'case "$u" in',
  '*sounds*) cat "' + dir + '/sounds" ;;',
  '*master*) printf \'#EXTM3U\\n#EXT-X-STREAM-INF:BANDWIDTH=1\\nlow/list.m3u8\\nhttps://moved.test/a/master.m3u8\' ;;',
  '*list.m3u8*) printf \'#EXTM3U\\n#EXTINF:6,\\n1.ts\\nhttps://moved.test/a/low/list.m3u8\' ;;',
  '*mixed*) printf \'#EXTM3U\\n#EXTINF:6,\\n1.ts\\n#EXTINF:6,\\nhttps://old.test/2.ts\\nhttps://a.test/mixed.m3u8\' ;;',
  '*1.ts*) printf \'GPIECE\' ;;', '*page*) printf \'<html>\\nhttps://a.test/page\' ;;', '*) exit 22 ;;', 'esac', ''].join('\n'));
fs.chmodSync(curl, 493);
fs.writeFileSync(dir + '/sounds', MASTER + '\nhttps://moved.test/tv/sounds.m3u8');
hls.init({ clients: function () { return [path.join(dir, 'none', 'curl'), curl]; }, ua: 'Player/1' });

var server = http.createServer(function (req, res) { hls.serve(req.url.slice(hls.ROUTE.length).split('?')[0], res); });
server.listen(0, '127.0.0.1', function () {
  function get(url, cb) {
    http.get({ host: '127.0.0.1', port: server.address().port, path: url, agent: false }, function (r) {
      var s = '';
      r.on('data', function (d) { s += d; });
      r.on('end', function () { cb(r.statusCode, s, r.headers); });
    });
  }
  hls.open('https://a.test/master.m3u8?user=me&pass="x\\y"', function (first) {
  assert.ok(/^\/api\/iptv\/hls\/\d+\.m3u8$/.test(first), 'a number, with nothing of the address: ' + first);
  get(first + '?gh=1', function (code, text, headers) {
    assert.strictEqual(code, 200);
    assert.strictEqual(headers['content-type'], 'application/vnd.apple.mpegurl');
    var list = text.split('\n')[2];
    assert.ok(/^\/api\/iptv\/hls\/\d+\.m3u8$/.test(list), text);
    assert.ok(fs.readFileSync(dir + '/args', 'utf8').indexOf('a.test') === -1, 'the address is not in the command line');
    assert.strictEqual(fs.readFileSync(dir + '/urls', 'utf8').split('\n')[0], 'url = "https://a.test/master.m3u8?user=me&pass=\\"x\\\\y\\""', 'quoted for curl');
    get(list, function (code2, text2) {
      assert.strictEqual(code2, 200);
      assert.ok(fs.readFileSync(dir + '/urls', 'utf8').indexOf('https://moved.test/a/low/list.m3u8') !== -1, 'relative to where the redirect led');
      get(text2.split('\n')[2], function (code3, piece, h3) {
        assert.deepEqual([code3, piece, h3['content-type']], [200, 'GPIECE', 'video/mp2t']);
        get(hls.ROUTE + '999.ts', function (code4) {
          assert.strictEqual(code4, 404, 'only what was handed out');
          get(list.replace('m3u8', 'ts'), function (code5) {
            assert.strictEqual(code5, 404);
            hls.open('https://a.test/page', function (page) { get(page, function (code6) {
              assert.strictEqual(code6, 502, 'a page is no playlist');
              hls.open('https://a.test/mixed.m3u8', function (mixed) { get(mixed, function (code7, text7) {
                assert.strictEqual(code7, 200);
                var pieces = text7.split('\n');
                assert.ok(/^\/api\/iptv\/hls\/\d+\.ts$/.test(pieces[2]), text7);
                assert.strictEqual(pieces[4], 'https://old.test/2.ts', 'a server the player can reach is left to it');
                hls.open('https://old.test/m.m3u8', function (direct) {
                assert.strictEqual(direct, 'https://old.test/m.m3u8');
                hls.open('https://slow.test/m.m3u8', function (slow) {
                assert.strictEqual(slow, 'https://slow.test/m.m3u8', 'no answer in time decides nothing');
                hls.open('http://a.test/m.m3u8', function (plain) {
                assert.strictEqual(plain, 'http://a.test/m.m3u8');
                assert.strictEqual(fs.readFileSync(dir + '/asked', 'utf8').split('a.test').length, 2, 'each server is asked once');
                hls.pickSound('https://a.test/sounds.m3u8', { lang: 'hi' }, false, function (r) {
                assert.deepEqual([r.sounds.length, r.chosen], [2, 1]);
                var reads = fs.readFileSync(dir + '/urls', 'utf8').split('sounds.m3u8').length;
                get(r.url, function (code8, text8) {
                assert.strictEqual(code8, 200);
                assert.ok(text8.indexOf('URI="https://moved.test/tv/hi/hi.m3u8"') !== -1 && text8.indexOf('\nhttps://moved.test/tv/uhd.m3u8') !== -1, 'the rest straight from the provider: ' + text8);
                assert.ok(text8.indexOf('en.m3u8",DEFAULT') === -1 && text8.indexOf('sd.m3u8') === -1);
                assert.strictEqual(fs.readFileSync(dir + '/urls', 'utf8').split('sounds.m3u8').length, reads, 'one read of the playlist serves both');
                hls.pickSound('https://a.test/sounds.m3u8', { lang: 'hi' }, true, function (old) {
                assert.notStrictEqual(old.url, r.url);
                get(old.url, function (code9, text9) {
                assert.ok(/URI="\/api\/iptv\/hls\/\d+\.m3u8"/.test(text9), 'webOS 2 gets the rest through the TV: ' + text9);
                hls.pickSound('https://a.test/sounds.m3u8', { lang: 'fr' }, false, function (other) {
                assert.strictEqual(other, null, 'a language it has not');
                hls.pickSound('https://a.test/master.m3u8', { lang: 'hi' }, false, function (single) {
                assert.deepEqual(single, { url: 'https://a.test/master.m3u8', sounds: [], chosen: -1 }, 'no tracks listed');
                hls.pickSound('https://a.test/nothing', { lang: 'hi' }, false, function (failed) {
                assert.strictEqual(failed, null, 'no playlist');
                fs.writeFileSync(dir + '/sounds', MASTER + '\nhttp://127.0.0.1:8080/sounds.m3u8');
                hls.pickSound('https://a.test/sounds.m3u8', { lang: 'hi' }, false, function (inside) {
                assert.strictEqual(inside, null, 'a redirect to the TV itself is not followed');
                hls.init({ clients: function () { return []; } });
                hls.open('https://a.test/m.m3u8', function (none) {
                assert.strictEqual(none, 'https://a.test/m.m3u8', 'without curl, as before');
                ['args', 'urls', 'asked', 'curl', 'sounds'].forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
                fs.rmdirSync(dir);
                server.close();
                console.log('  \u2713 the playlists and pieces come through, by numbers only');
                console.log('ALL test-iptv-hls.js assertions passed!\n');
                }); }); }); });
                }); }); }); }); }); }); }); });
              }); });
            }); });
          });
        });
      });
    });
  });
  });
});
