/**
 * test/test-iptv.js - IPTV end to end: the server module starting real
 * worker processes that download from a local provider through curl, and
 * what it publishes, keeps and refuses
 *
 * @slow: started first by run-all.js, which runs a few suites at a time.
 */

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var urlLib = require('url');
var zlib = require('zlib');
var crypto = require('crypto');
var toBuffer = require('../server/lib/util').toBuffer;

console.log('Running test-iptv.js ...');

var CURL = ['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl'].filter(function (c) { return fs.existsSync(c); })[0];
if (!CURL) {
  console.log('  - skipped: no curl to download with');
  console.log('ALL test-iptv.js assertions passed!\n');
  process.exit(0);
}

var stateDir = path.join(os.tmpdir(), 'iptv-test-' + process.pid + '-' + Date.now());
fs.mkdirSync(stateDir);

// ---------------------------------------------------------------- a provider

var PNG = toBuffer('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGP8z8DwnwEPYMIjBwBTZgH/2EydfwAAAABJRU5ErkJggg==', 'base64');
var mode = 'ok';
var hits = {}, eveningDay;
// Two transport stream packets: sync byte, then filler.
var TS_BYTES = Buffer.concat([0, 1].map(function () { var b = Buffer.alloc ? Buffer.alloc(188, 0xff) : new Buffer(188); b.fill(0xff); b[0] = 0x47; return b; }));
var goQuiet = false, goQuietRest = false;
// Streams held open, as a live channel is: packets every 50 ms until the test ends the response.
var holdOpen = false, held = [];
// Two channels of the playlist whose guide entries are chosen, what is said of them as its guides are asked for, and what lets a guide held then go on.
var pier = null, dock = null, whileRead = null, releaseGuide = null;
var pauseProvider = null, pauseFixture = false;
// "NEXT | HARBOUR - QUAY | Sat 05 Dec 12:10 UTC | XX: PPV 3": an event channel's name, its start in UTC.
function eventName(start) {
  var d = new Date(start), two = function (n) { return (n < 10 ? '0' : '') + n; };
  return 'NEXT | HARBOUR - QUAY | ' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] + ' ' + two(d.getUTCDate()) + ' ' +
    ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()] + ' ' + two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()) +
    ' UTC | XX: PPV 3';
}

// An XMLTV guide of these channels ([ID, name]), each with a programme on now named after it unless it is a quiet one.
function guideOf(channels) {
  function at(ms) { return new Date(Date.now() + ms).toISOString().slice(0, 19).replace(/[^0-9]/g, '') + ' +0000'; }
  return '<tv>' + channels.map(function (c) {
    return '<channel id="' + c[0] + '"><display-name>' + c[1] + '</display-name></channel>' + (c[0] === 'quiet' ? '' :
      '<programme channel="' + c[0] + '" start="' + at(-60000) + '" stop="' + at(600000) + '"><title>On ' + c[1] + '</title></programme>');
  }).join('') + '</tv>';
}

var popular = [], radioAsked = [], byIdDown = false;
var provider = http.createServer(function (req, res) {
  var u = req.url;
  hits[u.split('?')[0]] = (hits[u.split('?')[0]] || 0) + 1;
  var base = 'http://127.0.0.1:' + provider.address().port;
  if (u === '/auto/v1.2') {
    res.writeHead(503, { 'X-HDHomeRun-Error': '805 All Tuners In Use' });
    return res.end();
  }
  if (u === '/finder.m3u') {
    return res.end('#EXTM3U\n' + [['NL| UK CHANNELS', 'NL: QUAY ONE HD'], ['UK| NEWS', 'UK: QUAY ONE SD'], ['UK| NEWS', 'VIP: QUAY ONE \u1d41\u1d34\u1d30'],
      ['UK| SPORT', 'UK: QUAY SPORT 10 HD'], ['UK| SPORT', 'UK: QUAY SPORT 2 HD'], ['UK| SPORT', 'UK: Lantern'], ['UK| FILM', 'UK: The Quay One Story']].map(function (c, i) {
      return '#EXTINF:-1 group-title="' + c[0] + '",' + c[1] + '\n' + base + '/live/finder-' + i + '.m3u8\n';
    }).join(''));
  }
  if (u === '/radio-browser.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify([
      { stationuuid: 'c4077677-dc2f-11e9-a8ba-52543be04c81', name: 'Heart 80s', url_resolved: 'http://radio.test/heart80s.mp3', favicon: base + '/logo.png', tags: '80s,pop', bitrate: 128, codec: 'MP3' },
      { stationuuid: 'd5177677-dc2f-11e9-a8ba-52543be04c81', name: 'Heart 80s', url_resolved: 'http://radio.test/heart80s.aac', favicon: '', tags: '80s,pop', bitrate: 320, codec: 'AAC+' },
      { stationuuid: '598c4d0e-6b06-43fb-bff4-717c591213a9', name: 'BBC World Service', url_resolved: 'http://radio.test/bbcws.m3u8', favicon: '', tags: 'bbc,news' },
      { stationuuid: '00000000-0000-0000-0000-000000000001', name: 'Bad URL', url_resolved: 'rtsp://radio.test/bad', favicon: '', tags: 'rock' }
    ]));
  }
  // A country's most played stations, which change (popular), and Radio Browser's search by name.
  if (/^\/json\/stations\/(bycountrycodeexact\/gb|search)\?/.test(u)) {
    radioAsked.push(u);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify((/search/.test(u) ? ['5', '4'] : popular).map(function (n) {
      return { stationuuid: n + '0000000-aaaa-4aaa-8aaa-111111111111', name: 'Station ' + n, url_resolved: 'http://radio.test/' + n + '.mp3', favicon: '', tags: 'jazz', bitrate: 128, codec: 'MP3' };
    })));
  }
  if (byIdDown && /^\/json\/stations\/byuuid/.test(u)) { res.writeHead(502); return res.end(); }
  if (/^\/json\/stations\/byuuid\?uuids=/.test(u)) {
    radioAsked.push(u);
    var picks = { 1: 'Alpha', 2: 'Beta', 3: 'Gamma', 4: 'Delta' };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(u.split('uuids=')[1].split(',').map(function (id) {
      return { stationuuid: id, name: picks[id.charAt(0)] + ' FM', url_resolved: 'http://radio.test/' + picks[id.charAt(0)].toLowerCase() + '.mp3', favicon: '', tags: 'jazz', bitrate: 128, codec: 'MP3' };
    })));
  }
  if (u === '/imagecache/7') {
    assert.equal(req.headers.authorization, 'Basic ' + toBuffer('guide:secret', 'utf8').toString('base64'));
    return res.end(PNG);
  }
  if (u === '/first.xml' || u === '/second.xml' || u === '/broken.xml') {
    var first = u === '/first.xml';
    if (!first) assert.ok(!req.headers.authorization);
    function time(ms) { return new Date(ms).toISOString().slice(0, 19).replace(/[^0-9]/g, '') + ' +0000'; }
    function show(id, title, start, end, subtitle) {
      var begins = Date.now() + (start || -60000);
      if (id === 'one' && start === 1800000) eveningDay = new Date(begins).toISOString().slice(0, 10).replace(/-/g, '');
      return '<programme channel="' + id + '" start="' + time(begins) + '" stop="' + time(Date.now() + (end || 600000)) + '"><title>' + title + '</title>' +
        (subtitle ? '<sub-title>' + subtitle + '</sub-title>' : '') + '</programme>';
    }
    return res.end('<tv>' + (first ?
      '<channel id="one"><display-name>HDHR One</display-name><icon src="' + base + '/imagecache/7"/></channel>' +
      '<channel id="hd"><display-name>HDHR One HD</display-name></channel>' +
      // A channel listed twice, as epgshare01's UK guide has Channel 5: only the HD entry has programmes.
      '<channel id="twin.uk"><display-name>HDHR Twin</display-name></channel><channel id="twin.HD.uk"><display-name>HDHR Twin HD</display-name></channel>' +
      show('twin.HD.uk', 'Twin in HD') + show('one', 'Primary', 0, 600000, '  \n ') +
      show('one', '  Evening: Live \n ', 1800000, 2400000, ' \n Roundup  ') + show('hd', 'Other') :
      '<channel id="two"><display-name>HDHR One</display-name></channel><channel id="one"><display-name>HDHR SD</display-name></channel>' +
      show('two', 'Duplicate') + show('two', 'Overlaps', 300000, 900000) +
      show('two', u === '/broken.xml' ? 'Truncated' : 'Gap', 660000, 1740000) + show('one', u === '/broken.xml' ? 'Partial' : 'Fallback')) + (u === '/broken.xml' ? '' : '</tv>'));
  }
  // A guide whose names are not the playlist's: one to be found by hand, one that matches wrongly, and one with nothing on.
  if (u === '/choice.m3u') {
    return res.end('#EXTM3U\n' + (mode === 'pier-gone' ? '' : '#EXTINF:-1,Pier News\nhttp://s.test/pier.m3u8\n') + '#EXTINF:-1,Dock TV\nhttp://s.test/dock.m3u8\n#EXTINF:-1 radio="true",Dock FM\nhttp://s.test/fm.mp3\n');
  }
  if (/^\/choice(-2)?\.xml/.test(u)) {
    if (mode === 'guide-down' || mode === 'second-guide-down' && u === '/choice-2.xml') { res.writeHead(500); return res.end(); }
    // The guide gives its entry another ID.
    if (mode === 'guide-relabelled') return res.end(guideOf([['pier.new', 'UK - Pier News Channel']]));
    var listed = u === '/choice-2.xml' ? [['dock', 'Dock TV Two']] : [['pier.uk', 'UK - Pier News Channel'], ['dock', 'Dock TV'], ['dock.de', 'DE - Dock TV'], ['quiet', 'Dock TV Quiet']];
    whileRead = { gaps: iptv.guideGaps().ids.filter(function (id) { return id === pier || id === dock; }), dock: iptv.guideState(dock) };
    // Read once the test lets it go on.
    if (mode === 'guide-held') { mode = 'ok'; releaseGuide = function () { res.end(guideOf(listed)); }; return; }
    return res.end(guideOf(listed));
  }
  if (u === '/extra.xml') return res.end(guideOf([['hs1.uk', 'Harbour One'], ['second', 'Second']]));
  if (u === '/lineup.json') return res.end(JSON.stringify([
    { GuideNumber: '1.2', GuideName: 'HDHR One', VideoCodec: 'H264', URL: base + '/auto/v1.2' },
    { GuideNumber: '4', GuideName: 'HDHR SD', VideoCodec: 'MPEG2', URL: base + '/auto/v4' },
    { GuideNumber: '5', GuideName: 'HDHR Twin', VideoCodec: 'H264', URL: base + '/auto/v5' },
    { GuideNumber: '2', GuideName: 'Protected', URL: base + '/auto/v2', DRM: 1 },
    { GuideNumber: '3', GuideName: 'Other host', URL: 'http://example.invalid:5004/auto/v3' }
  ]));

  if (u === '/tvheadend.m3u') {
    assert.strictEqual(req.headers.authorization, 'Basic ' + toBuffer('viewer:p@ss', 'utf8').toString('base64'));
    var channel = '/stream/channelid/321?profile=pass';
    return res.end('#EXTM3U\n#EXTINF:-1,TVH One\n' + base + channel + '\n' +
      '#EXTINF:-1,TVH Other host\nhttp://other.test:' + provider.address().port + channel + '\n' +
      '#EXTINF:-1,TVH Other port\nhttp://127.0.0.1:1' + channel + '\n' +
      '#EXTINF:-1,TVH Other scheme\n' + base.replace('http:', 'https:') + channel + '\n' +
      '#EXTINF:-1,TVH Own login\n' + base.replace('://', '://other:login@') + channel + '\n' +
      '#EXTINF:-1,TVH Auth token\n' + base + channel + '&auth=abc\n' +
      '#EXTINF:-1,TVH Ticket\n' + base + channel + '&ticket=abc\n' +
      '#EXTINF:-1,TVH Other profile\n' + base + '/stream/channelid/322?profile=webtv\n' +
      '#EXTINF:-1,TVH Other path\n' + base + '/other/321?profile=pass\n');
  }
  if (u === '/stream/channelid/321?profile=pass') {
    assert.strictEqual(req.headers.authorization, 'Basic ' + toBuffer('viewer:p@ss', 'utf8').toString('base64'));
    res.writeHead(302, { Location: '/tvh-redirect' });
    return res.end();
  }
  if (u === '/tvh-redirect') {
    assert.strictEqual(req.headers.authorization, undefined);
    res.writeHead(200, { 'Content-Type': 'video/MP2T' });
    // A finite response must finish without the provider splice retry loop.
    return res.end(TS_BYTES);
  }
  // Radio stations as playlists mark them, in a group of their own and among TV channels.
  if (u === '/r3.mp3') {
    res.writeHead(200, { 'icy-metaint': '1' });
    return res.end('x\x02' + "StreamTitle='Duo - Night';" + '\0\0\0\0\0\0');
  }
  if (u === '/radio.m3u') {
    res.writeHead(200);
    return res.end('#EXTM3U\n#EXTINF:-1 group-title="Stations" radio="true",Harbour FM\nhttp://s.test/r1.mp3\n' +
      '#EXTINF:-1 group-title="Stations" tvg-type="radio",Quay Radio\nhttp://s.test/r2.aac\n' +
      '#EXTINF:-1 group-title="Mixed" glasshouse-fallback="https://backup.example/t1.m3u8",Harbour TV\nhttp://s.test/t1.m3u8\n#EXTINF:-1 group-title="Mixed" radio="true",Mixed FM\n' + base + '/r3.mp3\n');
  }
  // Five logo addresses that all answer with one picture, as imgur's region notice, and one real logo.
  if (u === '/placeholders.m3u') {
    res.writeHead(200);
    return res.end('#EXTM3U\n' + [1, 2, 3, 4, 5].map(function (n) {
      return '#EXTINF:-1 tvg-logo="' + base + '/ph/' + n + '.png" group-title="Held",Held ' + n + '\nhttp://s.test/h' + n + '.m3u8\n';
    }).join('') + '#EXTINF:-1 tvg-logo="' + base + '/own.png" group-title="Held",Own Logo\nhttp://s.test/h6.m3u8\n');
  }
  if (/^\/ph\/[0-9]\.png$/.test(u)) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG); }
  if (u === '/own.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(Buffer.concat([PNG, toBuffer('AA==', 'base64')])); }
  if (u === '/quality.m3u') {
    res.writeHead(200);
    return res.end('#EXTM3U\n' + ['Harbour FHD', 'Quay FHD', 'Harbour HD', 'Harbour 4K', 'Harbour', 'Lantern HD RAW'].map(function (n, i) {
      return '#EXTINF:-1 group-title="General",' + n + '\nhttp://s.test/q' + i + '.m3u8\n';
    }).join(''));
  }
  // An M3U's own catch-up: the header's, ended by channels naming their own; and a playlist naming none.
  if (u === '/catchup.m3u') {
    res.writeHead(200);
    return res.end('#EXTM3U catchup="shift" catchup-days="2"\n' +
      '#EXTINF:-1 group-title="Archive",Header Only\nhttp://s.test/a.m3u8\n' +
      '#EXTINF:-1 group-title="Archive" catchup="flussonic" catchup-days="3",Own Fluss\nhttp://s.test/b/index.m3u8?token=t1\n' +
      '#EXTINF:-1 group-title="Archive" catchup="default" catchup-source="http://s.test/c/{utc}-{duration}.ts?tok=hidden",Templated\nhttp://s.test/c.ts\n' +
      '#EXTINF:-1 group-title="Archive" catchup="vod",Vod Only\nhttp://s.test/d.m3u8\n' +
      '#EXTINF:-1 group-title="Archive" catchup="default" catchup-source="http://127.0.0.1:8080/{utc}.ts",On The TV\nhttp://s.test/e.ts\n');
  }
  if (u === '/catchup-header.m3u') {
    res.writeHead(200);
    return res.end('#EXTM3U catchup="shift" catchup-days="1"\n#EXTINF:-1 group-title="Hdr",Hdr One\nhttp://s.test/h1.m3u8\n');
  }
  // MPEG-DASH with Kodi's DRM properties, in each way Kodi has written them, one before its #EXTINF.
  if (u === '/dash.m3u') {
    res.writeHead(200);
    return res.end('#EXTM3U\n' +
      '#EXTINF:-1 group-title="Dash",Widevine One\n#KODIPROP:inputstream.adaptive.license_type=com.widevine.alpha\n' +
      '#KODIPROP:inputstream.adaptive.license_key=https://lic.test/wv|X-Token=abc\n' + base + '/dash/wv.mpd\n' +
      '#KODIPROP:inputstream.adaptive.drm={"com.microsoft.playready":{"license":{"server_url":"https://lic.test/pr"},"optional_key_req_params":{"custom_data":"tok"}}}\n' +
      '#EXTINF:-1 group-title="Dash",PlayReady One\n' + base + '/dash/pr\n' +
      '#EXTINF:-1 group-title="Dash",Found One\n' + base + '/dash/found.mpd\n' +
      '#EXTINF:-1 group-title="Dash",Keys One\n#KODIPROP:inputstream.adaptive.drm_legacy=org.w3.clearkey|https://lic.test/ck\n' + base + '/dash/keys.mpd\n' +
      '#EXTINF:-1 group-title="Dash",Locked HLS\n#KODIPROP:inputstream.adaptive.license_type=com.widevine.alpha\n' + base + '/dash/locked.m3u8\n' +
      '#EXTINF:-1 group-title="Dash",Other DRM\n' + base + '/dash/other.mpd\n');
  }
  if (/^\/dash\/(found|keys|other|wv)\.mpd$/.test(u)) {
    var named = { found: 'urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95', keys: 'urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed',
      other: 'urn:uuid:94ce86fb-07ff-4f43-adb8-93d2fa968ca2', wv: 'urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed' }[u.slice(6, -4)];
    res.writeHead(200, { 'Content-Type': 'application/dash+xml' });
    return res.end('<?xml version="1.0" encoding="UTF-8"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:cenc="urn:mpeg:cenc:2013" type="dynamic">' +
      '<Period><AdaptationSet mimeType="video/mp4"><ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" ' +
      'cenc:default_KID="00112233-4455-6677-8899-AABBCCDDEEFF"/><ContentProtection schemeIdUri="' + named + '"/></AdaptationSet></Period></MPD>');
  }
  // FairPlay named only in the variant's playlist, as RTÉ's channels had it.
  if (u === '/locked.m3u') {
    res.writeHead(200);
    return res.end('#EXTM3U\n#EXTINF:-1 group-title="Locked",Locked One\n' + base + '/locked/master.m3u8\n' +
      '#EXTINF:-1 group-title="Locked",Open One\n' + base + '/open/master.m3u8\n');
  }
  // An Xtream channel as HLS, in two languages.
  if (u === '/live/canary-user/canary-pass/101.m3u8') {
    res.writeHead(200);
    return res.end('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="en.m3u8"\n' +
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Svenska",LANGUAGE="sv",URI="sv.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO="a"\nvideo.m3u8\n');
  }
  if (/^\/(locked|open)\/master\.m3u8$/.test(u)) {
    res.writeHead(200);
    return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\nvideo.m3u8?w=30\n');
  }
  if (/^\/(locked|open)\/video\.m3u8/.test(u)) {
    res.writeHead(200);
    return res.end('#EXTM3U\n#EXT-X-TARGETDURATION:4\n' + (u.indexOf('/locked/') === 0 ?
      '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://1234",KEYFORMAT="com.apple.streamingkeydelivery",KEYFORMATVERSIONS="1"\n' :
      '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n') + '#EXTINF:4,\n1.ts\n');
  }
  if (u === '/archive.m3u') {
    res.writeHead(200);
    return res.end('#EXTM3U\n#EXTINF:0 tvg-id="hs1.uk" timeshift="3" group-title="Kept",Kept One\n' + base + '/kept/index.m3u8?token=SECRET-TOKEN-Q\n' +
      '#EXTINF:0 timeshift="0" group-title="Kept",Not Kept\n' + base + '/unkept/index.m3u8?token=SECRET-TOKEN-Q\n');
  }
  if (/^\/list\.m3u/.test(u)) {
    if (mode === '500') { res.writeHead(500); return res.end('no'); }
    if (mode === '401') { res.writeHead(401); return res.end('no'); }
    if (mode === 'large') {
      var lines = ['#EXTM3U'];
      for (var i = 0; i < 2000; i++) {
        lines.push('#EXTINF:-1 group-title="Lineup",A channel with its full provider name ' + i);
        lines.push('http://s.test/' + i + '.m3u8');
      }
      res.writeHead(200);
      return res.end(lines.join('\n'));
    }
    res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl' });
    var extra = mode === 'more' ? '#EXTINF:-1 group-title="News",Late Addition\nhttp://s.test/9.m3u8?token=SECRET-TOKEN-Q\n' : '';
    return res.end('#EXTM3U url-tvg="' + base + '/guide.xml.gz"\n' +
      '#EXTINF:-1 tvg-id="hs1.uk" tvg-logo="' + base + '/logo.png" group-title="Sport",Harbour Sport 1\nhttp://s.test/1.m3u8?token=SECRET-TOKEN-Q\n' +
      '#EXTINF:-1 tvg-id="wt.uk" group-title="News",World Today\nhttp://s.test/2.m3u8?token=SECRET-TOKEN-Q\n' +
      '#EXTINF:-1 group-title="News",### NEWS ###\nhttp://s.test/0.m3u8\n' + extra);
  }
  // An Xtream live link redirects to a token on another path, as a panel's does.
  if (/^\/live\/[^\/]+\/[^\/]+\/[0-9]+\.ts$/.test(u)) {
    res.writeHead(302, { Location: base + '/token/abc123.ts' });
    return res.end();
  }
  if (u === '/token/abc123.ts') {
    res.writeHead(200, { 'Content-Type': 'video/mp2t' });
    if (pauseFixture) { pauseProvider = res; return res.write(pausePackets(1)); }
    // A provider going quiet without closing: the first packet, then nothing.
    if (goQuiet) { goQuiet = false; return res.write(TS_BYTES.slice(0, 188)); }
    if (holdOpen) {
      held.push(res);
      res.write(TS_BYTES);
      var more = setInterval(function () { if (res.finished || !holdOpen) clearInterval(more); else res.write(TS_BYTES); }, 50);
      return res.on('close', function () { clearInterval(more); });
    }
    return res.end(goQuietRest ? TS_BYTES.slice(188) : TS_BYTES);
  }
  if (/^\/xmltv\.php/.test(u) && (mode === 'xmltv-refused' || u.indexOf('username=canary-user&password=canary-pass') === -1)) { res.writeHead(401); return res.end('no'); }
  if (/^\/(guide\.xml\.gz|xmltv\.php)/.test(u)) {
    var now = Date.now(), t = Math.floor(now / 3600000) * 3600000;
    var fmt = function (ms) {
      var d = new Date(ms), p = function (n) { return (n < 10 ? '0' : '') + n; };
      return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + p(d.getUTCHours()) + p(d.getUTCMinutes()) + '00 +0000';
    };
    // Long enough zipped to be held back while it is unzipped, and let on again.
    var xml = '<tv><!-- ' + crypto.randomBytes(200000).toString('hex') + ' --><channel id="hs1.uk"><display-name>Harbour Sport 1</display-name></channel>' +
      // A day gone by, which only a channel with an archive keeps.
      '<programme start="' + fmt(t - 26 * 3600000) + '" stop="' + fmt(t - 25 * 3600000) + '" channel="hs1.uk"><title>Yesterday\'s Match</title></programme>' +
      '<programme start="' + fmt(t) + '" stop="' + fmt(t + 3600000) + '" channel="hs1.uk"><title>Leeds v Fulham</title><desc>Match coverage from Leeds.</desc></programme>' +
      '<programme start="' + fmt(t + 3600000) + '" stop="' + fmt(t + 7200000) + '" channel="hs1.uk"><title>Final Score</title></programme></tv>';
    res.writeHead(200);
    return res.end(zlib.gzipSync ? zlib.gzipSync(xml) : xml);
  }
  if (u === '/logo.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG); }
  if (/^\/player_api\.php/.test(u)) {
    var ok = u.indexOf('username=canary-user&password=canary-pass') !== -1;
    if (/action=get_(short_epg|simple_data_table)/.test(u) && mode === 'epg-down') { res.writeHead(500); return res.end('no'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (!ok) return res.end(JSON.stringify({ user_info: { auth: 0 } }));
    if (u.indexOf('action=get_live_categories') !== -1) return res.end(JSON.stringify([{ category_id: '1', category_name: 'Sport' }]));
    if (u.indexOf('action=get_short_epg') !== -1 && mode === 'epg-refused') return res.end(JSON.stringify({ user_info: { auth: 0 } }));
    if (u.indexOf('action=get_short_epg') !== -1 && u.indexOf('stream_id=102') !== -1 && mode === 'epg') {
      var second = Math.floor(Date.now() / 1000);
      return res.end(JSON.stringify({ epg_listings: [{ start_timestamp: second - 60, stop_timestamp: second + 600, title: 'From the panel', description: '' }] }));
    }
    if (u.indexOf('action=get_live_streams') !== -1) {
      return res.end(JSON.stringify([{ num: 1, name: 'Harbour Sport 1', stream_type: 'live', stream_id: 101, category_id: '1', epg_channel_id: 'hs1.uk',
        tv_archive: 1, tv_archive_duration: '3' },
        { num: 2, name: 'Harbour Sport 2', stream_type: 'live', stream_id: 102, category_id: '1' }]
        // For the Sport row's step: a channel named after its event, which began on the hour, as the guide's programme on it did.
        .concat(mode === 'events' ? [{ num: 3, name: eventName(Math.floor(Date.now() / 3600000) * 3600000), stream_type: 'live', stream_id: 103,
          category_id: '1', epg_channel_id: 'hs1.uk' }] : [])));
    }
    // The panel's clock an hour ahead of UTC, as Stockholm's in winter.
    var panelNow = Math.floor(Date.now() / 1000), local = new Date((panelNow + 3600) * 1000).toISOString();
    return res.end(JSON.stringify({ user_info: { auth: 1, status: 'Active', exp_date: '1801436400', max_connections: '1', active_cons: '0',
      allowed_output_formats: ['m3u8', 'ts'] }, server_info: { timezone: 'Europe/Stockholm', timestamp_now: panelNow,
      time_now: local.slice(0, 10) + ' ' + local.slice(11, 19) } }));
  }
  res.writeHead(404);
  res.end();
});

// ---------------------------------------------------------------- helpers

var iptv = require('../server/lib/iptv');
var changes = 0;

function wait(test, cb, ms) {
  var until = Date.now() + (ms || 20000);
  (function poll() {
    if (test()) return cb();
    if (Date.now() > until) throw new Error('timed out waiting');
    setTimeout(poll, 50);
  })();
}

function playlistOf(id) {
  var list = iptv.status().playlists;
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

function idle() {
  var st = iptv._state();
  return !st.running.background && !st.queue.length;
}

// What is on now on a channel ('playlist:key'), as every page shows it.
function onNow(id) { var e = iptv.nowNext().guide[id]; return e && e[0] ? e[0].title : ''; }

// A lineup edit, and the jobs it takes.
function edit(body, then) {
  iptv.setLineup(body, function (r) {
    assert.ok(r.ok, JSON.stringify(r));
    wait(idle, then);
  });
}

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
function run(i) {
  if (i >= steps.length) return finish();
  steps[i].fn(function () {
    console.log('  ✓ ' + steps[i].name);
    run(i + 1);
  });
}

function finish() {
  iptv.stop();
  provider.close();
  rmTree(stateDir);
  console.log('ALL test-iptv.js assertions passed!\n');
  process.exit(0);
}

function rmTree(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory()) fs.readdirSync(p).forEach(function (n) { rmTree(path.join(p, n)); });
  try { if (st.isDirectory()) fs.rmdirSync(p); else fs.unlinkSync(p); } catch (e) {}
}

// Every reply the dashboard can get, as text, for the secrets test.
function everyReply(cb) {
  var out = [JSON.stringify(iptv.status()), JSON.stringify(iptv.rowItems()), JSON.stringify(iptv.rowStatus()), JSON.stringify(iptv.nowNext()),
    JSON.stringify(iptv.lineup())];
  var ids = iptv.status().playlists.map(function (p) { return p.id; });
  var left = ids.length * 2;
  if (!left) return cb(out.join('\n'));
  ids.forEach(function (id) {
    iptv.search(id, 'harbour', '', function (r) { out.push(JSON.stringify(r)); if (--left === 0) cb(out.join('\n')); });
    iptv.groups(id, function (r) { out.push(JSON.stringify(r)); if (--left === 0) cb(out.join('\n')); });
  });
}

// ---------------------------------------------------------------- steps

var m3u = null, xc = null, base = null;

step('an M3U link is read by a worker and published, with no link or token in any reply', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'm3u', label: 'Test list', url: base + '/list.m3u?token=SECRET-TOKEN-Q' }, function (r) {
    assert.equal(r.ok, true);
    m3u = r.id;
    wait(function () { var p = playlistOf(m3u); return p && p.ready && idle(); }, function () {
      var p = playlistOf(m3u);
      assert.equal(p.channels, 3);
      assert.equal(p.groups, 2);
      assert.equal(p.host, '127.0.0.1');
      assert.equal(p.guideInPlaylist, true);
      assert.ok(changes > 0, 'Home is told something changed');
      var mode600 = fs.statSync(path.join(stateDir, 'iptv', 'config.json')).mode & 511;
      assert.equal(mode600, 384, 'config.json is 0600');
      assert.equal(fs.statSync(path.join(stateDir, 'iptv')).mode & 511, 448, 'its folder is 0700');
      done();
    });
  });
});

step('search runs in a worker and leaves out the provider’s headings', function (done) {
  iptv.search(m3u, 'news', '', function (r) {
    assert.equal(r.ok, true);
    assert.equal(r.total, 0);
    iptv.browse(m3u, 'News', 0, function (b) {
      assert.deepEqual(b.channels.map(function (c) { return c.name; }), ['World Today']);
      iptv.search(m3u, 'harbour', '', function (s) {
        assert.equal(s.channels.length, 1);
        assert.equal(s.channels[0].added, false);
        done();
      });
    });
  });
});

step('a picture that comes back the same from five logo addresses is a placeholder, not their logo', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'm3u', url: base + '/placeholders.m3u' }, function (r) {
    assert.equal(r.ok, true);
    var pl = r.id;
    wait(function () { return playlistOf(pl).ready && idle(); }, function () {
      iptv.browse(pl, 'Held', 0, function (b) {
        assert.equal(b.channels.length, 6);
        iptv.setSelection({ action: 'add', channels: b.channels.map(function (c) { return { pl: pl, key: c.key }; }) }, function (selected) {
          assert.ok(selected.ok);
          wait(function () { return idle() && iptv.lineup().channels.filter(function (c) { return c.pl === pl; }).length === 6 && iptv.lineup().channels.some(function (c) { return c.pl === pl && c.logo; }); }, function () {
            var mine = iptv.lineup().channels.filter(function (c) { return c.pl === pl; });
            assert.deepEqual(mine.filter(function (c) { return c.logo; }).map(function (c) { return c.name; }), ['Own Logo']);
            // A placeholder saved before it was known is not served, nor listed once the lineup is read again.
            var own = mine.filter(function (c) { return c.logo; })[0];
            var logoId = /[?&]id=([0-9a-f]{16})/.exec(own.logo)[1];
            var file = iptv.logoPath(pl, logoId);
            assert.ok(file, 'the real logo is served');
            var known = require('../server/lib/iptv-parse').PLACEHOLDER_LOGOS;
            var bytes = fs.readFileSync(file);
            known.push({ bytes: bytes.length, sha1: require('crypto').createHash('sha1').update(bytes).digest('hex') });
            iptv._forgetPlaceholderChecks();
            try {
              assert.strictEqual(iptv.logoPath(pl, logoId), null, 'a known placeholder is not served');
            } finally {
              known.pop();
              iptv._forgetPlaceholderChecks();
            }
            iptv.playlistsAction({ action: 'remove', id: pl }, function () { done(); });
          });
        });
      });
    });
  });
});

step('a group and a search can be read by picture quality, every quality counted', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'm3u', url: base + '/quality.m3u' }, function (r) {
    assert.equal(r.ok, true);
    var pl = r.id, names = function (b) { return b.channels.map(function (c) { return c.name; }); };
    wait(function () { return playlistOf(pl).ready && idle(); }, function () {
      iptv.browse(pl, 'General', 0, function (b) {
        assert.deepEqual(names(b), ['Harbour FHD', 'Quay FHD']);
        assert.equal(b.total, 2, 'the total is of the channels that pass, for paging');
        assert.deepEqual(b.qualities, { fhd: 2, hd: 2, uhd: 1, raw: 1 });
        iptv.browse(pl, 'General', 1, function (second) {
          assert.deepEqual(names(second), ['Quay FHD'], 'pages hold only channels that pass');
          iptv.browse(pl, 'General', 0, function (any) {
            assert.equal(any.total, 6, 'a quality there is none of is every channel');
            iptv.search(pl, 'harbour', '', function (s) {
              assert.deepEqual(names(s), ['Harbour HD']);
              assert.deepEqual(s.qualities, { fhd: 1, hd: 1, uhd: 1 });
              iptv.browse(pl, 'General', 0, function (raw) {
                assert.deepEqual(names(raw), ['Lantern HD RAW'], 'a mark beside the quality');
                iptv.playlistsAction({ action: 'remove', id: pl }, function () { done(); });
              }, 0, 'raw');
            }, 'hd');
          }, 0, 'nonsense');
        }, 1, 'fhd');
      }, 0, 'fhd');
    });
  });
});

step('a search takes a quality and a country among its words, and puts near, whole and sharper matches first', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'm3u', url: base + '/finder.m3u' }, function (r) {
    var pl = r.id, names = function (b) { return b.channels.map(function (c) { return c.name; }); };
    wait(function () { return playlistOf(pl).ready && idle(); }, function () {
      iptv.search(pl, 'quay one', '', function (s) {
        assert.deepEqual(names(s), ['VIP: QUAY ONE \u1d41\u1d34\u1d30', 'NL: QUAY ONE HD', 'UK: QUAY ONE SD', 'UK: The Quay One Story']);
        iptv.search(pl, 'quay 4k', '', function (uhd) {
          assert.deepEqual(names(uhd), ['VIP: QUAY ONE \u1d41\u1d34\u1d30'], 'a quality named only in small capitals');
          iptv.search(pl, 'uk quay sport', '', function (sport) {
            assert.deepEqual(names(sport), ['UK: QUAY SPORT 2 HD', 'UK: QUAY SPORT 10 HD'], 'numbers in their order, and the country from the group');
            iptv.search(pl, 'sport', '', function (named) {
              assert.equal(named.total, 2, 'a group\'s name alone does not bring its channels');
              iptv.search(pl, 'quay', '', function (page) {
                assert.equal(page.total, 5);
                assert.equal(page.channels.length, 1);
                iptv.browse(pl, null, 0, function (uk) {
                  assert.equal(uk.total, 6, 'a country read through');
                  iptv.setLineup({ action: 'add', channels: [{ pl: pl, key: s.channels[1].key, name: 'x', group: 'NL| UK CHANNELS' }] }, function () {
                    iptv.search(pl, 'quay one', '', function (near) {
                      assert.equal(names(near)[0], 'NL: QUAY ONE HD', 'the country the owner has channels from comes first');
                      iptv.playlistsAction({ action: 'remove', id: pl }, function () { wait(idle, done); });
                    });
                  });
                }, 50, '', 'uk');
              }, '', { page: 2, size: 2, region: 'UK' });
            });
          });
        });
      });
    });
  });
});

step('an added channel gets its logo and play URL, and the guide in the playlist gives now and next', function (done) {
  iptv.search(m3u, 'harbour', '', function (s) {
    var c = s.channels[0];
    iptv.setSelection({ action: 'add', channels: [{ pl: m3u, key: c.key, name: c.name, group: c.group }] }, function (r) {
      assert.equal(r.ok, true);
      wait(function () { return idle() && iptv.nowNext().guide[m3u + ':' + c.key]; }, function () {
        var item = iptv.rowItems()[0];
        assert.equal(item.name, 'Harbour Sport 1');
        assert.ok(/^\/api\/iptv\/logo\?/.test(item.logo), 'a logo the server serves');
        var logoId = /id=([0-9a-f]+)/.exec(item.logo)[1];
        assert.ok(iptv.logoPath(m3u, logoId), 'the checked logo is on disk');
        assert.equal(iptv.logoPath(m3u, '../../etc/passwd'), null);
        var s2 = iptv.streamUrl(m3u, c.key);
        assert.equal(s2.url, 'http://s.test/1.m3u8?token=SECRET-TOKEN-Q');
        assert.equal(s2.format, 'hls');
        assert.strictEqual(s2.account, false, 'a plain list has no account');
        var nn = iptv.nowNext().guide[m3u + ':' + c.key];
        assert.equal(nn[0].title, 'Leeds v Fulham');
        assert.equal(nn[1].title, 'Final Score');
        assert.ok(iptv.nowNext().nextChange > Date.now());
        assert.strictEqual(nn[0].desc, undefined, 'the lineup response stays compact');
        iptv.currentProgramme(m3u, c.key, function (now) {
          assert.deepEqual(now, { start: nn[0].start, end: nn[0].end, title: nn[0].title, desc: 'Match coverage from Leeds.' });
          iptv.currentProgramme(m3u, 'absent', function (missing) {
            assert.strictEqual(missing, null);
            done();
          });
        });
      });
    });
  });
});

step('an expired now and next window comes back from the schedule before the provider catch-up', function (done) {
  var id = iptv.lineup().channels[0].id;
  var before = JSON.stringify(hits);
  var pl = path.join(stateDir, 'iptv', m3u);
  var cur = iptv._state().current[m3u];
  var nn = path.join(pl, cur.nownext || cur.guide, 'nownext.json');
  iptv.stop();
  fs.writeFileSync(nn, JSON.stringify({ from: 1, to: 2, ch: {} }));
  iptv.init({ catchupMs: 600000 });
  iptv.start();
  function populated() { return idle() && iptv.nowNext().guide[id]; }
  function check() {
    var rows = iptv.nowNext().guide[id];
    assert.equal(rows[0].title, 'Leeds v Fulham');
    assert.equal(rows[1].title, 'Final Score');
    assert.equal(JSON.stringify(hits), before, 'the provider was left alone');
  }
  assert.ok(iptv._state().queue.some(function (q) { return q.pl === m3u && q.type === 'nownext' && !q.user; }),
    'a local job is queued without bypassing the playback or memory budgets');
  wait(populated, function () {
    check();
    iptv.woke();
    assert.ok(idle(), 'a current window needs no work on wake');
    iptv._state().cache.nownext[m3u] = null;
    iptv.woke();
    iptv.woke();
    assert.equal(iptv._state().queue.length, 1, 'a repeated wake shares one refresh');
    wait(populated, function () {
      check();
      iptv.stop();
      iptv.init({ catchupMs: 0 });
      iptv.start();
      wait(idle, done);
    });
  });
});

step('failed lineup saves leave the selection and Undo history unchanged', function (done) {
  var before = iptv.lineup(), channel = before.channels[0];
  var blocked = path.join(stateDir, 'iptv', 'selection.json.tmp');
  fs.mkdirSync(blocked);
  iptv.setLineup({ action: 'rename', id: channel.id, name: 'Refused rename' }, function (r) {
    assert.deepEqual([r.ok, r.error], [false, 'save']);
    assert.deepEqual(iptv.lineup(), before);
    iptv.setLineup({ action: 'undo' }, function (u) {
      assert.deepEqual([u.ok, u.error], [false, 'save']);
      assert.deepEqual(iptv.lineup(), before);
      fs.rmdirSync(blocked);
      iptv.setLineup({ action: 'rename', id: channel.id, name: 'Saved rename' }, function (saved) {
        assert.equal(saved.ok, true);
        iptv.setLineup({ action: 'undo' }, function (back) {
          assert.equal(back.ok, true);
          assert.equal(iptv.lineup().channels[0].name, channel.name);
          assert.equal(back.undo, before.undo);
          done();
        });
      });
    });
  });
});

step('a failed refresh keeps the last list published and says why', function (done) {
  mode = '500';
  var before = iptv._state().current[m3u].snap;
  iptv.playlistsAction({ action: 'refresh', id: m3u }, function () {
    wait(function () { var p = playlistOf(m3u); return idle() && p.error; }, function () {
      var p = playlistOf(m3u);
      assert.deepEqual([p.error.code, p.error.status], ['http', 500]);
      assert.equal(iptv._state().current[m3u].snap, before);
      assert.equal(p.ready, true);
      assert.equal(iptv.rowItems().length, 1, 'the row keeps its channel');
      mode = 'ok';
      done();
    });
  });
});

step('an edit reads the list again, and the next snapshot replaces the last', function (done) {
  mode = 'more';
  var before = iptv._state().current[m3u].snap;
  iptv.playlistsAction({ action: 'edit', id: m3u, label: 'Renamed' }, function (r) {
    assert.equal(r.ok, true);
    wait(function () { var p = playlistOf(m3u); return idle() && p.channels === 4 && !p.error; }, function () {
      assert.notEqual(iptv._state().current[m3u].snap, before);
      assert.equal(playlistOf(m3u).label, 'Renamed');
      // The old candidate goes once nothing points at it (after a minute; not waited for here).
      mode = 'ok';
      done();
    });
  });
});

step('an Xtream login is checked, and a refused one stops its refreshes until it is edited', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'xtream', label: 'Panel', server: base + '/', user: 'canary-user', pass: 'wrong-pass' }, function (r) {
    xc = r.id;
    wait(function () { var p = playlistOf(xc); return idle() && p.error; }, function () {
      var p = playlistOf(xc);
      assert.equal(p.error.code, 'login');
      assert.equal(p.loginRefused, true);
      var calls = hits['/player_api.php'];
      iptv._catchUp(0);
      setTimeout(function () {
        assert.equal(hits['/player_api.php'], calls, 'no second try at a refused login');
        iptv.playlistsAction({ action: 'edit', id: xc, pass: 'canary-pass' }, function () {
          wait(function () { var q = playlistOf(xc); return idle() && q.ready; }, function () {
            var q = playlistOf(xc);
            assert.equal(q.loginRefused, false);
            assert.equal(q.channels, 2);
            assert.deepEqual([q.account.maxConnections, q.account.format], [1, 'm3u8']);
            done();
          });
        });
      }, 300);
    });
  });
});

step('a source moved to another server needs its login again, and its saved one is not sent there', function (done) {
  var seen = 0;
  var other = http.createServer(function (req, res) { seen++; res.statusCode = 404; res.end(); });
  other.listen(0, '127.0.0.1', function () {
    var moved = 'http://127.0.0.1:' + other.address().port;
    var tries = [{ server: moved }, { server: moved, user: 'canary-user' }, { server: moved, pass: 'x' }, { server: base.replace('http:', 'https:') }];
    (function next() {
      var t = tries.shift();
      if (!t) {
        assert.equal(seen, 0);
        other.close();
        // The same server written another way is no move.
        return iptv.playlistsAction({ action: 'edit', id: xc, server: base + '/player_api.php' }, function (r) {
          assert.equal(r.ok, true);
          wait(idle, done);
        });
      }
      t.action = 'edit';
      t.id = xc;
      iptv.playlistsAction(t, function (r) {
        assert.deepEqual(r, { ok: false, error: 'login' });
        next();
      });
    })();
  });
});

step('the password is write-only: an edit without one keeps it, and no reply carries it', function (done) {
  var stored = iptv._state().config.playlists.filter(function (p) { return p.id === xc; })[0];
  assert.equal(stored.pass, 'canary-pass');
  iptv.playlistsAction({ action: 'edit', id: xc, label: 'Panel 2', pass: '' }, function () {
    stored = iptv._state().config.playlists.filter(function (p) { return p.id === xc; })[0];
    assert.equal(stored.pass, 'canary-pass');
    wait(idle, function () {
      everyReply(function (text) {
        ['canary-user', 'canary-pass', 'SECRET-TOKEN-Q', 'list.m3u', 'player_api'].forEach(function (secret) {
          assert.equal(text.indexOf(secret), -1, secret + ' must not be in a reply');
        });
        done();
      });
    });
  });
});

step('searches asked for together run one at a time, the newest replacing the rest', function (done) {
  var answers = [];
  var check = function () {
    if (answers.length < 3) return;
    assert.deepEqual(answers.slice(0, 2).map(function (r) { return r.error; }), ['replaced', 'replaced']);
    assert.equal(answers[2].ok, true);
    assert.equal(answers[2].q, 'harbour sport');
    done();
  };
  iptv.search(xc, 'harbour', '', function (r) { answers.push(r); check(); });
  iptv.search(xc, 'harbour s', '', function (r) { answers.push(r); check(); });
  assert.ok(iptv._state().running.interactive, 'the lane is taken before the memory check answers');
  iptv.search(xc, 'harbour sport', '', function (r) { answers.push(r); check(); });
});

step('a short EPG answered with a refused login stops the playlist, as a refused login does', function (done) {
  mode = 'epg-refused';
  var calls = hits['/player_api.php'];
  iptv.search(xc, 'harbour sport 2', '', function (s) {
    var c = s.channels[0];
    iptv.setSelection({ action: 'add', channels: [{ pl: xc, key: c.key, name: c.name, group: c.group }] }, function () {
      wait(function () { var p = playlistOf(xc); return idle() && p.loginRefused; }, function () {
        var p = playlistOf(xc);
        assert.equal(p.guideError.code, 'login');
        assert.ok(hits['/player_api.php'] - calls <= 2, 'it stopped at the first refusal');
        mode = 'ok';
        iptv.playlistsAction({ action: 'refresh', id: xc }, function () { wait(function () { return idle() && !playlistOf(xc).loginRefused; }, done); });
      });
    });
  });
});

step('a panel that answers no short EPG has its XMLTV guide read in its place', function (done) {
  mode = 'epg-down';
  var read = hits['/xmltv.php'] || 0;
  assert.ok(iptv.lineup().channels.filter(function (c) { return c.pl === xc; }).every(function (c) { return c.fav; }), 'nothing beyond the favourites asks for it');
  iptv.playlistsAction({ action: 'refresh-guide', id: xc }, function (r) {
    assert.equal(r.ok, true);
    wait(function () { return idle() && (hits['/xmltv.php'] || 0) > read && playlistOf(xc).guideSource === 'guide'; }, function () {
      assert.equal(playlistOf(xc).guideError, null);
      mode = 'ok';
      done();
    });
  });
});

step('the row keeps the order Home arranges, and leaves out what it removes', function (done) {
  iptv.search(xc, 'harbour', '', function (s) {
    var add = s.channels.map(function (c) { return { pl: xc, key: c.key, name: c.name, group: c.group }; });
    iptv.setSelection({ action: 'add', channels: add }, function () {
      var ids = iptv.rowItems().map(function (t) { return t.id; });
      assert.equal(ids.length, 3);
      iptv.setOrder([ids[2], ids[0]]);
      assert.deepEqual(iptv.rowItems().map(function (t) { return t.id; }), [ids[2], ids[0]]);
      done();
    });
  });
});

step('a whole group joins the lineup, numbered after the picks, and the guide comes from the Xtream XMLTV', function (done) {
  var lineup = function () { return iptv.lineup(); };
  iptv.setLineup({ action: 'add-group', pl: xc, group: 'Sport' }, function (r) {
    assert.equal(r.ok, true);
    var sid = r.section;
    wait(function () { return idle() && lineup().sections.some(function (s) { return s.id === sid && s.state === 'ready'; }); }, function () {
      var doc = lineup();
      var sec = doc.sections.filter(function (s) { return s.id === sid; })[0];
      var picks = doc.sections[0];
      assert.equal(picks.kind, 'pick', 'the picks lead');
      // The picks already carry the group's channels: each channel is in the lineup once.
      var ids = doc.channels.map(function (c) { return c.id; });
      assert.equal(ids.length, ids.filter(function (id, i) { return ids.indexOf(id) === i; }).length);
      assert.deepEqual(doc.channels.map(function (c) { return +c.number; }), doc.channels.map(function (c, i) { return i + 1; }));
      assert.ok(sec.start > picks.end || sec.count === 0);
      assert.ok(hits['/xmltv.php'] >= 1, 'the XMLTV guide was read once the lineup went beyond the favourites');
      iptv.groups(xc, function (g) {
        var sport = g.groups.filter(function (x) { return x.name === 'Sport'; })[0];
        assert.equal(sport.section, sid);
        assert.ok(sport.inLineup >= 2);
        done();
      });
    }, 20000);
  });
});

step('sections renumber, a channel taken out of a group stays out, and renames and stars follow the channel', function (done) {
  var doc = iptv.lineup();
  var sec = doc.sections.filter(function (s) { return s.kind === 'group'; })[0];
  var pick = doc.sections.filter(function (s) { return s.kind === 'pick'; })[0];
  iptv.setLineup({ action: 'move-section', section: sec.id, to: 0 }, function () {
    iptv.setLineup({ action: 'section', section: pick.id, from: 401 }, function () {
      var d = iptv.lineup();
      assert.equal(d.sections[0].id, sec.id);
      assert.equal(d.channels[0].number, '1');
      var firstPick = d.channels.filter(function (c) { return c.sid === pick.id; })[0];
      assert.equal(firstPick.number, '401');
      var inGroup = d.channels.filter(function (c) { return c.sid === sec.id; });
      var out = inGroup[0];
      iptv.setLineup({ action: 'remove', ids: [out.id] }, function () {
        var d2 = iptv.lineup();
        assert.ok(!d2.channels.some(function (c) { return c.id === out.id; }), 'taken out');
        assert.equal(d2.sections[0].except, 1);
        var keep = d2.channels[0];
        iptv.setLineup({ action: 'rename', id: keep.id, name: 'Harbour Main' }, function () {
          iptv.setLineup({ action: 'star', id: keep.id }, function (r) {
            assert.equal(r.ok, true);
            var row = iptv.rowItems();
            assert.equal(row[row.length - 1].name, 'Harbour Main');
            assert.equal(row[row.length - 1].number, keep.number);
            // Back in, by adding it again.
            iptv.setLineup({ action: 'add', channels: [{ pl: out.pl, key: out.key, name: out.name, group: out.group }] }, function () {
              assert.equal(iptv.lineup().sections[0].except, 0);
              wait(function () { return idle() && iptv.lineup().channels.some(function (c) { return c.id === out.id && c.sid === sec.id; }); }, done, 15000);
            });
          });
        });
      });
    });
  });
});

step('a hidden group is left out of a search of the whole playlist, not of a search inside it', function (done) {
  iptv.setLineup({ action: 'hide', pl: xc, groups: ['Sport'] }, function () {
    iptv.search(xc, 'harbour', '', function (all) {
      assert.equal(all.total, 0);
      iptv.search(xc, 'harbour', 'Sport', function (inside) {
        assert.ok(inside.total >= 2);
        iptv.groups(xc, function (g) {
          assert.equal(g.groups.filter(function (x) { return x.name === 'Sport'; })[0].hidden, true);
          iptv.setLineup({ action: 'hide', pl: xc, groups: ['Sport'], hidden: false }, function () { done(); });
        });
      });
    });
  });
});

step('Undo takes back the last edits in turn, and a channel taken out comes back where it was', function (done) {
  var d = iptv.lineup();
  var c = d.channels[1];
  var depth = d.undo;
  assert.ok(depth > 0);
  iptv.setLineup({ action: 'remove', ids: [c.id] }, function (r) {
    assert.equal(r.undo, depth + 1);
    assert.ok(!iptv.lineup().channels.some(function (x) { return x.id === c.id; }));
    iptv.setLineup({ action: 'undo' }, function (u) {
      assert.equal(u.ok, true);
      assert.equal(u.undo, depth);
      var back = iptv.lineup().channels.filter(function (x) { return x.id === c.id; })[0];
      assert.ok(back, 'back in the lineup');
      assert.equal(back.number, c.number);
      done();
    });
  });
});

step('channels added just before a restart get their play links at once after it, not after the catch-up', function (done) {
  iptv.search(xc, 'harbour sport 1', '', function (s) {
    var c = s.channels[0];
    iptv.stop();
    // Added while the server is down, as a restart cuts the select job short.
    var sel = JSON.parse(fs.readFileSync(path.join(stateDir, 'iptv', 'selection.json'), 'utf8'));
    var pick = sel.sections.filter(function (x) { return x.kind === 'pick'; })[0];
    pick.channels = pick.channels.filter(function (x) { return x.key !== c.key; }).concat([{ pl: xc, key: c.key, name: c.name, group: c.group }]);
    sel.generation++;
    fs.writeFileSync(path.join(stateDir, 'iptv', 'selection.json'), JSON.stringify(sel));
    iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', relayRetryMs: [], catchupMs: 600000,
      onChange: function () { changes++; } });
    iptv.start();
    wait(function () { return iptv.streamUrl(xc, c.key); }, function () {
      assert.strictEqual(iptv.streamUrl(xc, c.key).account, true, 'a provider\'s login is an account');
      iptv.stop();
      iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', relayRetryMs: [], catchupMs: 0, onChange: function () { changes++; } });
      iptv.start();
      wait(idle, done);
    }, 15000);
  });
});

step('an Xtream channel plays as MPEG-TS once chosen, after a restart too, and as HLS again', function (done) {
  iptv.search(xc, 'harbour sport 1', '', function (s) {
    var c = s.channels[0];
    var hls = iptv.streamUrl(xc, c.key);
    assert.equal(hls.format, 'hls');
    assert.strictEqual(hls.switchable, true, 'a panel offering both can switch');
    assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'ts' }).ok, true);
    assert.equal(iptv.streamUrl(xc, c.key).url, hls.url.replace(/\.m3u8$/, '.ts'));
    iptv.stop();
    iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', relayRetryMs: [], catchupMs: 600000, onChange: function () { changes++; } });
    iptv.start();
    assert.equal(iptv.streamUrl(xc, c.key).format, 'ts', 'kept in the playlist\'s settings');
    assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'hls' }).ok, true);
    assert.equal(iptv.streamUrl(xc, c.key).url, hls.url);
    assert.equal(iptv.setOutput({ pl: m3u, key: c.key, output: 'ts' }).ok, false, 'a plain list has one kind of link');
    // For one play: the other kind, leaving the channel's own as it was.
    assert.equal(iptv.streamUrl(xc, c.key, 'ts').url, hls.url.replace(/\.m3u8$/, '.ts'));
    assert.equal(iptv.streamUrl(xc, c.key).format, 'hls', 'a play as the other kind keeps nothing');
    assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'ts' }).ok, true);
    assert.equal(iptv.streamUrl(xc, c.key, 'hls').url, hls.url);
    assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'hls' }).ok, true);
    iptv.playUrl(xc, c.key, false, function (stream) {
      assert.equal(stream.format, 'ts');
      assert.equal(stream.relay, '/api/iptv/relay?pl=' + encodeURIComponent(xc) + '&key=' + encodeURIComponent(c.key) + '&as=ts', 'its relay reads the same kind');
      done();
    }, 'ts');
  });
});

step('a programme from an Xtream channel\'s archive plays from its start in the panel\'s time, within the days kept', function (done) {
  iptv.search(xc, 'harbour sport', '', function (s) {
    var withArchive = s.channels.filter(function (c) { return c.name === 'Harbour Sport 1'; })[0];
    var without = s.channels.filter(function (c) { return c.name === 'Harbour Sport 2'; })[0];
    var line = iptv.lineup().channels.filter(function (c) { return c.key === withArchive.key; })[0];
    assert.equal(line.archive, 3, 'the lineup says how many days the archive keeps');
    var day = new Date(Math.floor(Date.now() / 3600000) * 3600000 - 26 * 3600000), p0 = function (n) { return (n < 10 ? '0' : '') + n; };
    var shard = iptv.schedule(xc, withArchive.key, day.getUTCFullYear() + p0(day.getUTCMonth() + 1) + p0(day.getUTCDate()));
    assert.ok(shard && /Yesterday's Match/.test(shard), 'its guide keeps the programmes the archive has');
    // 10:30 to 11:15 UTC two hours ago: 11:30 on the panel's clock.
    var start = Math.floor(Date.now() / 3600000) * 3600000 - 2 * 3600000 + 30 * 60000;
    var d = new Date(start + 3600000), p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    var at = d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ':' + p2(d.getUTCHours()) + '-' + p2(d.getUTCMinutes());
    iptv.catchupUrl(xc, withArchive.key, start, start + 45 * 60000, function (stream) {
      assert.ok(stream, 'a channel with an archive plays a programme from it');
      assert.equal(stream.url, base + '/timeshift/canary-user/canary-pass/50/' + at + '/101.m3u8',
        'the guide\'s length and five minutes, from the start on the panel\'s clock');
      assert.equal(stream.format, 'hls');
      iptv.catchupUrl(xc, without.key, start, start + 45 * 60000, function (none) {
        assert.strictEqual(none, null, 'a channel without one does not');
        iptv.catchupUrl(xc, withArchive.key, Date.now() - 4 * 24 * 3600000, Date.now() - 4 * 24 * 3600000 + 3600000, function (old) {
          assert.strictEqual(old, null, 'nor a programme older than the archive keeps');
          iptv.catchupUrl(xc, withArchive.key, Date.now() + 3600000, Date.now() + 7200000, function (ahead) {
            assert.strictEqual(ahead, null, 'nor one still to come');
            done();
          });
        });
      });
    });
  });
});

step('Home\'s search finds the lineup\'s channels by name and the guide\'s programmes by title, accents aside, with no link', function (done) {
  iptv.search(xc, 'harbour sport 1', '', function (sr) {
    var id = xc + ':' + sr.channels[0].key;
    iptv.find('HARBOUR', function (r) {
      assert.equal(r.ok, true);
      assert.ok(r.channels.indexOf(id) !== -1, 'a channel by its name');
      iptv.find('fülham', function (r2) {
        var hit = r2.programmes.filter(function (p) { return p.title === 'Leeds v Fulham'; })[0];
        assert.ok(hit, 'a programme by its title, whatever its accents');
        assert.equal(hit.id, id);
        assert.ok(hit.end > hit.start);
        iptv.find('yesterday match', function (r3) {
          assert.ok(r3.programmes.some(function (p) { return p.title === 'Yesterday\'s Match'; }), 'one gone by that the archive has');
          assert.ok(!/canary|token|http/.test(JSON.stringify([r, r2, r3])), 'no link or login in the answer');
          iptv.find('x', function (r4) {
            assert.deepEqual(r4.programmes, [], 'one letter is not searched');
            done();
          });
        });
      });
    });
  });
});

step('a channel locks only with the PIN, set once, checked with a limit on tries, and cleared only from a dashboard', function (done) {
  iptv.search(xc, 'harbour sport 1', '', function (sr) {
    var id = xc + ':' + sr.channels[0].key;
    assert.deepEqual(iptv.pinAction({ action: 'status' }), { ok: true, set: false, locked: 0 });
    iptv.setLineup({ action: 'lock', id: id }, function (noToken) {
      assert.equal(noToken.error, 'pin', 'no lock without the PIN');
      assert.equal(iptv.pinAction({ action: 'set', pin: '12a4' }).error, 'pin');
      var set = iptv.pinAction({ action: 'set', pin: '4321' });
      assert.ok(set.ok && /^[0-9a-f]{32}$/.test(set.token));
      assert.equal(iptv.pinAction({ action: 'set', pin: '1111' }).error, 'set', 'a second PIN is not set over the first');
      var cfg = fs.readFileSync(path.join(stateDir, 'iptv', 'config.json'), 'utf8');
      /*
       * Only its hash is kept. Not a search of the file for the digits: its
       * times in milliseconds can hold them, which failed a run on node 8.
       */
      var saved = JSON.parse(cfg);
      assert.deepEqual(Object.keys(saved.pin).sort(), ['hash', 'salt'], 'only its hash is kept');
      assert.ok(/^[0-9a-f]{64}$/.test(saved.pin.hash));
      (function walk(v) {
        if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { walk(v[k]); });
        else assert.notStrictEqual(String(v), '4321', 'the PIN is nowhere as it was typed');
      })(saved);
      iptv.setLineup({ action: 'lock', id: id, token: set.token }, function (r) {
        assert.equal(r.ok, true);
        assert.strictEqual(iptv.lineup().channels.filter(function (c) { return c.id === id; })[0].locked, true);
        // An edit after the lock, undone: the lock stays.
        iptv.setLineup({ action: 'rename', id: id, name: 'Renamed for a moment' }, function () {
          iptv.setLineup({ action: 'undo' }, function () {
            var after = iptv.lineup().channels.filter(function (c) { return c.id === id; })[0];
            assert.notEqual(after.name, 'Renamed for a moment');
            assert.strictEqual(after.locked, true, 'Undo is no way round the PIN');
          });
        });
        for (var i = 0; i < 5; i++) assert.equal(iptv.pinAction({ action: 'check', pin: '0000' }).error, 'wrong');
        assert.equal(iptv.pinAction({ action: 'check', pin: '4321' }).error, 'wait', 'five wrong a minute, then a wait');
        assert.equal(iptv.pinAction({ action: 'clear' }, false).error, 'forbidden', 'not from Home');
        assert.equal(iptv.pinAction({ action: 'clear' }, true).ok, true);
        assert.strictEqual(iptv.lineup().channels.filter(function (c) { return c.id === id; })[0].locked, undefined, 'cleared, every channel unlocked');
        done();
      });
    });
  });
});

step('HDHomeRun relays HD and native MPEG-2, reports a busy tuner and allows a fresh tune', function (done) {
  var guide = base.replace('://', '://guide:secret@') + '/first.xml';
  iptv.playlistsAction({ action: 'add', kind: 'hdhomerun', server: base, guide: guide, extraGuides: [base + '/broken.xml', base + '/second.xml'] }, function (r) {
    assert.ok(JSON.stringify(r).indexOf('secret') === -1);
    assert.deepEqual(r.playlist.extraGuides, [true, true]);
    iptv.playlistsAction({ action: 'edit', id: r.id, extraGuides: ['file:///invalid'] }, function (bad) {
      assert.strictEqual(bad.error, 'guide');
    });
    assert.ok(r.ok);
    var id = r.id;
    wait(function () { return playlistOf(id).ready && idle(); }, function () {
      iptv.browse(id, null, 0, function (found) {
        assert.strictEqual(found.channels.length, 3);
        var c = found.channels[0], sd = found.channels[1], twin = found.channels[2];
        assert.strictEqual(c.number, '1.2');
        iptv.setSelection({ action: 'add', channels: [{ pl: id, key: c.key }, { pl: id, key: sd.key }, { pl: id, key: twin.key }] }, function (selected) {
          assert.ok(selected.ok);
          wait(function () { return idle() && iptv.streamUrl(id, c.key); }, function () {
            var listings = iptv.nowNext().guide;
            assert.equal(listings[id + ':' + c.key][0].title, 'Primary');
            var shows = JSON.parse(iptv.schedule(id, c.key, eveningDay));
            var combined = shows.filter(function (row) { return row[2] === 'Evening: Live: Roundup'; })[0];
            assert.ok(combined);
            assert.equal(combined[4], 'Evening: Live'.length);
            assert.equal(combined[2].slice(combined[4] + 2), 'Roundup');
            assert.equal(listings[id + ':' + c.key][1].title, 'Gap', 'only the complete programme between primary listings fits');
            assert.equal(listings[id + ':' + sd.key][0].title, 'Fallback');
            assert.equal(listings[id + ':' + twin.key][0].title, 'Twin in HD', 'an entry with no programmes gives way to its HD one');
            var item = iptv.lineup().channels.filter(function (x) { return x.pl === id && x.key === c.key; })[0];
            assert.ok(iptv.logoPath(id, urlLib.parse(item.logo, true).query.id));
            iptv.playUrl(id, c.key, false, function (stream) {
              assert.strictEqual(stream.hdhomerun, true);
              assert.strictEqual(stream.format, 'ts');
              var relay = '/api/iptv/relay?pl=' + id + '&key=';
              assert.strictEqual(stream.url, relay + c.key + '&audio=42');
              assert.strictEqual(stream.relay, stream.url);
              assert.strictEqual(stream.tracks, 'relay');
              iptv.playUrl(id, sd.key, true, function (native) {
                assert.strictEqual(native.url, relay + sd.key);
                assert.strictEqual(native.relay, undefined);
                assert.strictEqual(native.tracks, 'relay');
              });
              var server = http.createServer(function (req, res) {
                iptv.relay(id, c.key, req, res);
              });
              server.listen(0, '127.0.0.1', function () {
                http.get({ host: '127.0.0.1', port: server.address().port, path: stream.url, agent: false }, function (res) {
                  assert.strictEqual(res.statusCode, 503);
                  res.resume();
                  res.on('end', function () {
                    server.close();
                    iptv.playUrl(id, c.key, true, function (busy) {
                      assert.strictEqual(busy.error, 'tuner-busy');
                    }, '', null, true);
                    iptv.playUrl(id, c.key, true, function (fresh) {
                      assert.strictEqual(fresh.url, relay + c.key);
                      iptv.playlistsAction({ action: 'remove', id: id }, function () { done(); });
                    });
                  });
                });
              });
            }, '', { audio: 42 });
          });
        });
      });
    });
  });
});

// ---- the guide entry a channel's programmes come from

// A source added and read, with the channels it lists.
function addSource(body, then) {
  body.action = 'add';
  iptv.playlistsAction(body, function (r) {
    assert.ok(r.ok, JSON.stringify(r));
    wait(function () { return playlistOf(r.id).ready && idle(); }, function () {
      iptv.browse(r.id, null, 0, function (found) { then(r.id, found.channels); });
    });
  });
}

function refreshGuide(id, then) {
  iptv.playlistsAction({ action: 'refresh-guide', id: id }, function (r) {
    assert.ok(r.ok, JSON.stringify(r));
    wait(idle, then);
  });
}

// The parts of a step in turn, each given what starts the next.
function inTurn(parts, done) {
  (function part(i) { if (i < parts.length) parts[i](function () { part(i + 1); }); else done(); })(0);
}

// The playlist, and the entries of its guides by their names.
var choice = null, entries = {};

// An entry given to a channel by its name, or null for the one it matches by itself, and the jobs it takes.
function choose(id, name, then) { edit({ action: 'guide', id: id, to: name && entries[name] }, then); }

step('a channel that matches nothing is given its entry from the guides, listed by name', function (done) {
  addSource({ kind: 'm3u', label: 'Choice', url: base + '/choice.m3u', guide: base.replace('://', '://guide:secret@') + '/choice.xml', extraGuides: ['', base + '/choice-2.xml'] }, function (id, found) {
    choice = id;
    pier = id + ':' + found[0].key;
    dock = id + ':' + found[1].key;
    function add(list) { return function (next) { edit({ action: 'add', channels: list.map(function (c) { return { pl: id, key: c.key, name: c.name }; }) }, next); }; }
    inTurn([
      add(found.slice(0, 1)),
      add(found.slice(1)),
      function (next) {
        assert.equal(onNow(dock), 'On Dock TV');
        assert.deepEqual([whileRead.gaps, whileRead.dock.reading], [[pier], true], 'a new one is not without programmes before the guides were read for it');
        assert.deepEqual(iptv.guideGaps().ids.filter(function (id) { return id.indexOf(choice) === 0; }), [pier], 'nor a radio station ever');
        var state = iptv.guideState(pier);
        assert.deepEqual([state.choice, state.used, state.hasEntries, state.reading, state.failed], [null, undefined, true, false, false]);
        iptv.guideList(pier, '', 0, function (list) {
          assert.equal(list.close[0].name, 'UK - Pier News Channel', 'the closest name first');
          assert.deepEqual(list.channels.map(function (c) { return c.name; }), ['DE - Dock TV', 'Dock TV', 'Dock TV Quiet', 'Dock TV Two', 'UK - Pier News Channel']);
          assert.ok(JSON.stringify([list, state]).indexOf('secret') === -1);
          list.channels.forEach(function (e) { entries[e.name] = e; });
          assert.deepEqual([entries['Dock TV'].extra, entries['Dock TV Two'].extra], [0, 2], 'the source\'s own guide, and its second extra one');
          choose(pier, 'UK - Pier News Channel', next);
        });
      },
      function (next) {
        assert.equal(onNow(pier), 'On UK - Pier News Channel');
        assert.deepEqual(whileRead.gaps, [], 'nor one that waits for its entry');
        assert.equal(iptv.guideState(pier).used.id, 'pier.uk');
        assert.ok(!iptv.lineup().channels.some(function (c) { return c.guide; }), 'Home takes an item with guide for its guide tile');
        next();
      }
    ], done);
  });
});

step('another entry leaves none of the last one\'s programmes, and Undo gives it back', function (done) {
  assert.equal(iptv.guideState(dock).used.name, 'Dock TV', 'what it matches by itself');
  inTurn([
    // The same ID in the second guide is another entry.
    function (next) { choose(dock, 'Dock TV Two', next); },
    function (next) { mode = 'second-guide-down'; refreshGuide(choice, next); },
    function (next) {
      mode = 'ok';
      assert.equal(onNow(dock), 'On Dock TV Two', 'kept while its guide fails');
      choose(dock, 'Dock TV Quiet', next);
    },
    function (next) {
      var now = iptv.guideState(dock);
      assert.deepEqual([onNow(dock), now.choice.name, now.used.name, now.listings], ['', 'Dock TV Quiet', 'Dock TV Quiet', false]);
      edit({ action: 'undo' }, next);
    },
    function (next) { assert.equal(onNow(dock), 'On Dock TV Two'); choose(dock, null, next); },
    function (next) { assert.equal(onNow(dock), 'On Dock TV', 'matched by itself again'); next(); }
  ], done);
});

step('an entry chosen while the guides are read is read next', function (done) {
  var read = hits['/choice.xml'];
  inTurn([
    function (next) {
      mode = 'guide-held';
      iptv.setLineup({ action: 'guide', id: pier, to: entries['DE - Dock TV'] }, function () { wait(function () { return releaseGuide; }, next); });
    },
    function (next) {
      assert.ok(iptv.guideGaps().reading);
      assert.ok(iptv.guideState(pier).reading);
      assert.ok(!iptv.guideState(dock).reading, 'nothing is new for this one');
      iptv.setLineup({ action: 'guide', id: dock, to: entries['Dock TV Quiet'] }, function () { choose(dock, 'Dock TV Two', next); releaseGuide(); });
    },
    function (next) {
      assert.deepEqual([onNow(pier), onNow(dock)], ['On DE - Dock TV', 'On Dock TV Two']);
      assert.equal(hits['/choice.xml'], read + 2, 'not from the start again for each');
      assert.ok(!iptv.guideGaps().reading);
      iptv.setLineup({ action: 'guide', id: dock, to: null }, function () { choose(pier, 'UK - Pier News Channel', next); });
    }
  ], done);
});

function restart(catchupMs) {
  iptv.stop();
  // Another process has no jobs waiting.
  iptv._state().queue.length = 0;
  iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', relayRetryMs: [], catchupMs: catchupMs, onChange: function () { changes++; } });
  iptv.start();
}

step('an entry chosen just before a restart is read at once after it, not after the catch-up', function (done) {
  inTurn([
    function (next) { iptv.setLineup({ action: 'guide', id: dock, to: entries['Dock TV Two'] }, function () { next(); }); },
    function (next) { restart(600000); assert.ok(iptv.guideState(dock).reading); wait(idle, next); },
    function (next) {
      assert.equal(onNow(dock), 'On Dock TV Two');
      restart(0);
      assert.ok(!iptv.guideState(dock).reading);
      wait(idle, next);
    },
    function (next) { choose(dock, null, next); }
  ], done);
});

step('a channel its source no longer has leaves nothing to read after a restart', function (done) {
  var read;
  function refresh(next) { iptv.playlistsAction({ action: 'refresh', id: choice }, function () { wait(idle, next); }); }
  inTurn([
    function (next) { mode = 'pier-gone'; refresh(next); },
    function (next) { refreshGuide(choice, next); },
    function (next) { read = hits['/choice.xml']; restart(600000); wait(idle, next); },
    function (next) { assert.equal(hits['/choice.xml'], read); restart(0); mode = 'ok'; refresh(next); },
    // Back under another key, its entry with it.
    function (next) { pier = Object.keys(iptv._state().selection.guides)[0]; next(); }
  ], done);
});

step('a channel put back with its entry has its play link read before its guide', function (done) {
  var read = hits['/choice.xml'];
  edit({ action: 'remove', ids: [pier] }, function () {
    assert.equal(hits['/choice.xml'], read, 'one taken out needs no guide');
    iptv.setLineup({ action: 'undo' }, function () {
      assert.deepEqual(iptv._state().queue.filter(function (q) { return q.pl === choice; }).map(function (q) { return q.type; }), ['select']);
      wait(idle, function () {
        assert.equal(onNow(pier), 'On UK - Pier News Channel');
        done();
      });
    });
  });
});

step('a channel added again after its section was removed has its entry read', function (done) {
  function add(id) { return function (next) { edit({ action: 'add', channels: [{ pl: choice, key: id.split(':')[1], name: '' }] }, next); }; }
  inTurn([
    function (next) { edit({ action: 'remove-section', section: iptv.lineup().channels.filter(function (c) { return c.id === pier; })[0].sid }, next); },
    add(dock),
    function (next) { refreshGuide(choice, next); },
    add(pier),
    function (next) { assert.equal(onNow(pier), 'On UK - Pier News Channel'); next(); }
  ], done);
});

step('hidden programmes show nowhere at once, and come back, with no guide read', function (done) {
  // The day its programme began, which is yesterday's just after midnight.
  var key = dock.split(':')[1], day = new Date(iptv.nowNext().guide[dock][0].start).toISOString().slice(0, 10).replace(/-/g, '');
  var read = hits['/choice.xml'];
  // Set at once: no job is waited for.
  function set(body) { return function (next) { iptv.setLineup(body, function (r) { assert.ok(r.ok, JSON.stringify(r)); next(); }); }; }
  function shows(expected) {
    return function (next) {
      iptv.find('dock tv', function (r) {
        iptv.currentProgramme(choice, key, function (now) {
          assert.deepEqual([onNow(dock), !!iptv.schedule(choice, key, day), r.programmes.some(function (p) { return p.id === dock; }), !!now], expected);
          next();
        });
      });
    };
  }
  inTurn([
    shows(['On Dock TV', true, true, true]),
    set({ action: 'guide', id: dock, to: { off: true } }),
    shows(['', false, false, false]),
    function (next) { assert.ok(iptv.guideGaps().ids.indexOf(dock) === -1, 'it is not missing any'); next(); },
    set({ action: 'guide', id: dock, to: null }),
    shows(['On Dock TV', true, true, true]),
    // Combined with another once hidden: that one's do not show in their place.
    set({ action: 'guide', id: pier, to: { off: true } }),
    function (next) { assert.ok(idle() && hits['/choice.xml'] === read); next(); },
    set({ action: 'combine', ids: [pier, dock] }),
    function (next) { assert.equal(onNow(pier), ''); next(); },
    set({ action: 'undo' }),
    function (next) { edit({ action: 'undo' }, next); }
  ], done);
});

step('a choice outlives a guide that fails, one that gives its entry another ID, and one with another link', function (done) {
  function used() { var s = iptv.guideState(pier); return s.used && s.used.id; }
  inTurn([
    function (next) { mode = 'guide-down'; choose(pier, 'Dock TV Quiet', next); },
    function (next) {
      var failed = iptv.guideState(pier);
      assert.deepEqual([failed.failed, failed.reading, failed.used], [true, false, undefined], 'not that the entry was missing');
      mode = 'second-guide-down';
      choose(pier, 'Dock TV Two', next);
    },
    function (next) {
      assert.ok(iptv.guideState(pier).failed, 'nor when only its own guide failed');
      mode = 'guide-relabelled';
      choose(pier, 'UK - Pier News Channel', next);
    },
    function (next) { refreshGuide(choice, next); },
    function (next) {
      assert.deepEqual([onNow(pier), used()], ['On UK - Pier News Channel', 'pier.new']);
      iptv.playlistsAction({ action: 'edit', id: choice, guide: base + '/choice.xml?v=2' }, function (r) {
        assert.ok(r.ok);
        wait(function () { return playlistOf(choice).ready && idle(); }, next);
      });
    },
    function (next) {
      assert.deepEqual([onNow(pier), used()], ['On UK - Pier News Channel', 'pier.new']);
      mode = 'ok';
      refreshGuide(choice, next);
    },
    function (next) {
      assert.equal(used(), 'pier.uk');
      iptv.playlistsAction({ action: 'remove', id: choice }, function () {
        assert.deepEqual(iptv._state().selection.guides, {}, 'the choices go with their playlist');
        next();
      });
    }
  ], done);
});

step('an Xtream login with a short EPG has its whole guide read to choose from, once, and the entry stands beside the short EPG', function (done) {
  mode = 'epg';
  addSource({ kind: 'xtream', label: 'Panel', server: base, user: 'canary-user', pass: 'canary-pass' }, function (id, found) {
    var two = id + ':' + found[1].key, read = hits['/xmltv.php'];
    inTurn([
      function (next) { edit({ action: 'add', channels: found.slice(0, 2).map(function (c) { return { pl: id, key: c.key, name: c.name }; }), favourite: true }, next); },
      function (next) {
        assert.deepEqual([onNow(two), hits['/xmltv.php']], ['From the panel', read]);
        mode = 'xmltv-refused';
        assert.ok(iptv.guideState(two).reading);
        wait(idle, next);
      },
      function (next) {
        assert.equal(hits['/xmltv.php'], read + 1);
        assert.deepEqual([iptv.guideState(two).failed, playlistOf(id).loginRefused], [true, false], 'the panel refuses that guide alone');
        mode = 'epg';
        refreshGuide(id, next);
      },
      function (next) { assert.ok(iptv.guideState(two).reading); wait(idle, next); },
      function (next) {
        assert.equal(hits['/xmltv.php'], read + 2);
        assert.ok(!iptv.guideState(two).reading);
        iptv.guideList(two, 'harbour sport 1', 0, function (list) { edit({ action: 'guide', id: two, to: list.channels[0] }, next); });
      },
      function (next) { refreshGuide(id, next); },
      function (next) {
        assert.deepEqual([onNow(two), iptv.guideState(two).used.name], ['Leeds v Fulham', 'Harbour Sport 1'], 'the short EPG leaves it alone');
        var chosen = iptv.guideState(two).choice;
        iptv.setLineup({ action: 'guide', id: two, to: null }, function () {
          wait(function () { var bg = iptv._state().running.background; return bg && bg.job.type === 'epg'; }, function () {
            edit({ action: 'guide', id: two, to: chosen }, next);
          });
        });
      },
      function (next) {
        assert.equal(onNow(two), 'Leeds v Fulham', 'chosen again while the short EPG was read');
        mode = 'ok';
        edit({ action: 'guide', id: two, to: null }, next);
      },
      function (next) {
        assert.equal(onNow(two), '', 'the panel lists nothing now: not the entry\'s programmes');
        read = hits['/xmltv.php'];
        mode = 'epg';
        refreshGuide(id, next);
      },
      function (next) {
        var now = iptv.guideState(two);
        assert.deepEqual([onNow(two), now.choice, now.used], ['From the panel', null, undefined], 'nor its name');
        assert.equal(hits['/xmltv.php'], read, 'the short EPG is enough again');
        iptv.guideList(two, '', 1, function (list) {
          assert.equal(list.channels.length, list.total - 1, 'and leaves the list to choose from, here from its second entry');
          next();
        });
      },
      function (next) { mode = 'ok'; iptv.playlistsAction({ action: 'remove', id: id }, function () { next(); }); }
    ], done);
  });
});

step('an extra guide serves an Xtream favourite the panel lists nothing for, and one given its entry, without the panel\'s whole guide', function (done) {
  mode = 'epg';
  var read = hits['/xmltv.php'];
  addSource({ kind: 'xtream', label: 'Panel', server: base, user: 'canary-user', pass: 'canary-pass', extraGuides: [base + '/extra.xml'] }, function (id, found) {
    var one = id + ':' + found[0].key, two = id + ':' + found[1].key;
    inTurn([
      function (next) { edit({ action: 'add', channels: found.slice(0, 2).map(function (c) { return { pl: id, key: c.key, name: c.name }; }), favourite: true }, next); },
      function (next) { refreshGuide(id, next); },
      function (next) {
        assert.deepEqual([onNow(one), iptv.guideState(one).used.name, onNow(two)], ['On Harbour One', 'Harbour One', 'From the panel']);
        iptv.guideList(two, 'second', 0, function (list) { edit({ action: 'guide', id: two, to: list.channels[0] }, next); });
      },
      function (next) {
        assert.deepEqual([onNow(two), hits['/xmltv.php']], ['On Second', read]);
        mode = 'ok';
        iptv.playlistsAction({ action: 'remove', id: id }, function () { next(); });
      }
    ], done);
  });
});

step('Tvheadend channel playback relays the playlist login without passing it on after a redirect', function (done) {
  var url = base.replace('://', '://viewer:p%40ss@') + '/tvheadend.m3u';
  iptv.playlistsAction({ action: 'add', kind: 'm3u', label: 'TVH test', url: url }, function (r) {
    assert.ok(r.ok);
    var id = r.id;
    wait(function () { return playlistOf(id).ready && idle(); }, function () {
      assert.strictEqual(JSON.stringify(iptv.status()).indexOf('viewer'), -1);
      iptv.search(id, 'TVH', '', function (found) {
        assert.strictEqual(found.channels.length, 9);
        var picks = found.channels.map(function (item) {
          return { pl: id, key: item.key, name: item.name, group: item.group };
        });
        var c = picks.filter(function (item) { return item.name === 'TVH One'; })[0];
        iptv.setSelection({ action: 'add', channels: picks }, function (selected) {
          assert.ok(selected.ok);
          wait(function () { return idle() && iptv.streamUrl(id, c.key); }, function () {
            assert.ok(iptv.guideGaps().ids.indexOf(id + ':' + c.key) === -1, 'a source with no guide is missing none');
            picks.forEach(function (item) {
              if (item !== c) assert.strictEqual(iptv.streamUrl(id, item.key).format, 'unknown', item.name);
            });
            iptv.playUrl(id, c.key, false, function (stream) {
              assert.equal(stream.format, 'ts');
              assert.strictEqual(stream.relay, undefined, "the TV native player reads the authenticated relay URL");
              assert.ok(/^\/api\/iptv\/relay\?/.test(stream.url));
              var relay = http.createServer(function (req, res) { iptv.relay(id, c.key, req, res); });
              relay.listen(0, '127.0.0.1', function () {
                http.get({ host: '127.0.0.1', port: relay.address().port, path: stream.url }, function (res) {
                  assert.equal(res.statusCode, 200);
                  var bytes = [];
                  res.on('data', function (part) { bytes.push(part); });
                  res.on('end', function () {
                    assert.strictEqual(hits['/tvh-redirect'], 1);
                    assert.strictEqual(Buffer.concat(bytes).toString('hex'), TS_BYTES.toString('hex'));
                    relay.close();
                    iptv.playlistsAction({ action: 'remove', id: id }, function () { done(); });
                  });
                });
              });
            });
          });
        });
      });
    });
  });
});

step('an HLS channel opens in the sound track chosen for it, and as it is where it has no such track', function (done) {
  var plain = base + '/live/canary-user/canary-pass/101.m3u8';
  iptv.playUrl(xc, 'x101', false, function (stream) {
    assert.ok(/^\/api\/iptv\/hls\/\d+\.m3u8$/.test(stream.url), stream.url);
    assert.deepEqual([stream.format, stream.sounds, stream.sound], ['hls', [{ name: 'English', lang: 'en', short: 'en' }, { name: 'Svenska', lang: 'sv', short: 'sv' }], 1]);
    iptv.playUrl(xc, 'x101', false, function (other) {
      assert.deepEqual([other.url, other.sounds], [plain, undefined]);
      iptv.playUrl(xc, 'x101', false, function (unasked) {
        assert.strictEqual(unasked.url, plain, 'a language alone, as every stream is asked for with, changes nothing');
        done();
      }, 'hls', { lang: 'sv' });
    }, 'hls', { sounds: true, lang: 'fi' });
  }, 'hls', { sounds: true, lang: 'sv' });
});

step('an MPEG-TS channel is relayed for Home\'s own player, following the panel\'s redirect; an HLS one is not', function (done) {
  iptv.search(xc, 'harbour sport 1', '', function (s) {
    var c = s.channels[0];
    assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'ts' }).ok, true);
    iptv.playUrl(xc, c.key, false, function (stream) {
      assert.equal(stream.relay, '/api/iptv/relay?pl=' + encodeURIComponent(xc) + '&key=' + encodeURIComponent(c.key));
      assert.equal(stream.url, stream.relay + '&native=1', 'the TV\'s player reads the same relay, so the channel has one connection');
      var relayServer = http.createServer(function (req, res) {
        var q = urlLib.parse(req.url, true).query;
        iptv.relay(String(q.pl || ''), String(q.key || ''), req, res);
      });
      function get(p, cb) {
        http.get({ host: '127.0.0.1', port: relayServer.address().port, path: p, agent: false }, function (res) {
          var parts = [];
          res.on('data', function (d) { parts.push(d); });
          res.on('end', function () { cb(res.statusCode, Buffer.concat(parts)); });
        });
      }
      relayServer.listen(0, '127.0.0.1', function () {
        get(stream.relay, function (code, body) {
          assert.equal(code, 200);
          assert.strictEqual(body.toString('hex'), TS_BYTES.toString('hex'), 'the stream from behind the redirect, as sent');
          assert.equal(hits['/token/abc123.ts'], 1);
          assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'hls' }).ok, true);
          iptv.playUrl(xc, c.key, false, function (hls) {
            assert.strictEqual(hls.relay, undefined, 'an HLS channel plays in the TV\'s player');
            get(stream.relay, function (code2) {
              assert.equal(code2, 404, 'and is not relayed');
              relayServer.close();
              done();
            });
          });
        });
      });
    });
  });
});

step('a provider\'s channel opened twice shares one connection, and an account allowing one has one channel open', function (done) {
  iptv.search(xc, 'harbour sport', '', function (found) {
    var one = found.channels.filter(function (c) { return c.name === 'Harbour Sport 1'; })[0];
    var two = found.channels.filter(function (c) { return c.name === 'Harbour Sport 2'; })[0];
    iptv.setSelection({ action: 'add', channels: [{ pl: xc, key: two.key }] }, function () {
      wait(function () { return idle() && iptv.streamUrl(xc, two.key); }, function () {
        [one, two].forEach(function (c) { assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'ts' }).ok, true); });
        var relayServer = http.createServer(function (req, res) {
          var q = urlLib.parse(req.url, true).query;
          iptv.relay(String(q.pl || ''), String(q.key || ''), req, res);
        });
        // As the TV's player reads them: every packet passed on as it comes.
        var path = function (c) { return '/api/iptv/relay?pl=' + encodeURIComponent(xc) + '&key=' + encodeURIComponent(c.key) + '&native=1'; };
        // Opens a relay; cb once its first bytes came, ended(bytes) once it is over.
        function open(c, cb, ended) {
          var r = http.get({ host: '127.0.0.1', port: relayServer.address().port, path: path(c), agent: false }, function (res) {
            var parts = [], first = true;
            res.on('data', function (d) { parts.push(d); if (first) { first = false; cb(); } });
            res.on('end', function () { if (ended) ended(Buffer.concat(parts)); });
          });
          return r;
        }
        holdOpen = true;
        held = [];
        var before = hits['/token/abc123.ts'] || 0;
        relayServer.listen(0, '127.0.0.1', function () {
          var firstGone = false, a, b;
          a = open(one, function () {
            b = open(one, function () {
              assert.equal(hits['/token/abc123.ts'] - before, 1, 'the second relay of the channel joined the first one\'s connection');
              b.abort();
              wait(function () { return held.length === 1 && !held[0].finished; }, function () {
                open(two, function () {
                  wait(function () { return firstGone; }, function () {
                    assert.equal(hits['/token/abc123.ts'] - before, 2, 'the other channel its own');
                    assert.ok(held[0].finished || held[0].socket === null || held[0].socket.destroyed, 'the first channel\'s connection closed');
                    holdOpen = false;
                    held.forEach(function (r) { r.end(); });
                    held = [];
                    relayServer.close();
                    done();
                  });
                });
              });
            });
          }, function () { firstGone = true; });
        });
      });
    });
  });
});

step('the recording for Pause counts against an account\'s connections, as the oldest', function (done) {
  var timeshift = require('../server/lib/iptv-timeshift');
  var recording = timeshift.recording, release = timeshift.release, released = [], stopped = [];
  timeshift.recording = function () { return 'acct:rec'; };
  timeshift.release = function (id) { released.push(id); };
  var relays = iptv._accountRelays();
  relays.acct = [{ chan: 'older', since: 0, stop: function () { stopped.push('older'); } }];
  iptv._makeRoomFor('acct', 'new', 2);
  assert.deepEqual(released, ['acct:new'], 'the recording ended for a new channel beyond the limit');
  assert.deepEqual(stopped, [], 'and the relay opened after it kept');
  released = [];
  iptv._makeRoomFor('acct', 'rec', 2);
  assert.deepEqual(released, [], 'the channel recorded is not another one');
  timeshift.recording = function () { return 'other:rec'; };
  iptv._makeRoomFor('acct', 'new', 2);
  assert.deepEqual(released.concat(stopped), [], 'another account\'s recording does not count');
  delete relays.acct;
  timeshift.recording = recording;
  timeshift.release = release;
  done();
});

step('a relay holding a shared stream back while another reads is closed in time', function (done) {
  iptv.stop();
  iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', relayRetryMs: [], shareStuckMs: 40, catchupMs: 600000, onChange: function () { changes++; } });
  iptv.start();
  var EventEmitter = require('events').EventEmitter;
  var up = new EventEmitter(), asked = 0, aborted = false;
  up.statusCode = 200;
  up.headers = {};
  up.socket = { setTimeout: function () {} };
  up.paused = false;
  up.pause = function () { up.paused = true; };
  up.resume = function () { up.paused = false; };
  var lib = { request: function (options, cb) {
    asked++;
    var r = new EventEmitter();
    r.end = function () { process.nextTick(function () { cb(up); }); };
    r.abort = function () { aborted = true; };
    return r;
  } };
  var views = [], stuck = [];
  ['playing', 'idle'].forEach(function (name) {
    var r = iptv._sharedRequest('test:x1', lib, function () { stuck.push(name); r.abort(); }, 'test:x1', {}, function (view) { views.push(view); });
    r.end();
  });
  wait(function () { return views.length === 2; }, function () {
    assert.equal(asked, 1, 'one request for both');
    views[1].pause();
    assert.ok(up.paused, 'held back while one waits');
    wait(function () { return stuck.length; }, function () {
      assert.deepEqual(stuck, ['idle'], 'the one holding it back is closed, not the one reading');
      assert.ok(!up.paused, 'the stream flows again for the other');
      assert.ok(!aborted, 'and stays open');
      iptv.stop();
      iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', relayRetryMs: [], catchupMs: 600000, onChange: function () { changes++; } });
      iptv.start();
      wait(idle, done);
    });
  });
});

step('with Xtream channels starting as MPEG-TS, Yellow\'s HLS is the exception kept', function (done) {
  iptv.search(xc, 'harbour sport 1', '', function (s) {
    var c = s.channels[0];
    assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'hls' }).ok, true);
    assert.deepEqual(iptv.setTsFirst({ on: true }), { ok: true, on: true });
    assert.strictEqual(iptv.status().tsFirst, true);
    assert.strictEqual(iptv.rowStatus().tsFirst, true, 'Home knows');
    iptv.playUrl(xc, c.key, false, function (ts) {
      assert.equal(ts.format, 'ts', 'it starts as MPEG-TS');
      assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'hls' }).ok, true);
      iptv.playUrl(xc, c.key, false, function (hls) {
        assert.equal(hls.format, 'hls', 'switched with Yellow, it plays as HLS');
        assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'ts' }).ok, true);
        iptv.playUrl(xc, c.key, false, function (back) {
          assert.equal(back.format, 'ts', 'and back');
          assert.deepEqual(iptv.setTsFirst({ on: false }), { ok: true, on: false });
          iptv.playUrl(xc, c.key, false, function (off) {
            assert.equal(off.format, 'hls', 'off: HLS as before');
            done();
          });
        });
      });
    });
  });
});

step('a provider\'s stream that goes quiet is asked for again in the same response', function (done) {
  iptv.stop();
  iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', relayRetryMs: [0], relayStallMs: 30, catchupMs: 600000, onChange: function () { changes++; } });
  iptv.start();
  iptv.search(xc, 'harbour sport 1', '', function (s) {
    var c = s.channels[0];
    assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'ts' }).ok, true);
    iptv.playUrl(xc, c.key, false, function (stream) {
      var relayServer = http.createServer(function (req, res) {
        var q = urlLib.parse(req.url, true).query;
        iptv.relay(String(q.pl || ''), String(q.key || ''), req, res);
      });
      relayServer.listen(0, '127.0.0.1', function () {
        var before = hits['/token/abc123.ts'] || 0;
        goQuiet = goQuietRest = true;
        http.get({ host: '127.0.0.1', port: relayServer.address().port, path: stream.relay, agent: false }, function (res) {
          var parts = [];
          res.on('data', function (d) { parts.push(d); });
          res.on('end', function () {
            goQuietRest = false;
            assert.equal(res.statusCode, 200);
            assert.strictEqual(Buffer.concat(parts).toString('hex'), TS_BYTES.toString('hex'), 'what came before the silence, then the rest from the next connection');
            assert.equal(hits['/token/abc123.ts'] - before, 2, 'asked for twice');
            relayServer.close();
            assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'hls' }).ok, true);
            iptv.stop();
            iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', relayRetryMs: [], catchupMs: 600000, onChange: function () { changes++; } });
            iptv.start();
            // Let any selection or local guide work from the restart finish
            // before the next test starts an interactive search.
            wait(idle, done);
          });
        });
      });
    });
  });
});

step('live TV pause is off by default, kept, and records only an MPEG-TS channel played full screen', function (done) {
  var ts = require('../server/lib/iptv-timeshift');
  // No USB stick: a mounts file that lists none.
  ts.init({ mountsFile: path.join(stateDir, 'no-mounts') });
  iptv.search(xc, 'harbour sport 1', '', function (s) {
    assert.ok(s.ok, s.error);
    var c = s.channels[0];
    assert.strictEqual(iptv.status().timeshift.on, false);
    assert.equal(iptv.setTimeshift({ on: 'yes' }).ok, false);
    assert.equal(iptv.setTimeshift({ on: true }).ok, true);
    var settingsPath = path.join(stateDir, 'iptv', 'config.json');
    var settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    delete settings.timeshiftMode;
    settings.timeshift = true;
    fs.writeFileSync(settingsPath, JSON.stringify(settings));
    iptv.stop();
    iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', relayRetryMs: [], catchupMs: 600000, onChange: function () { changes++; } });
    iptv.start();
    assert.strictEqual(iptv.status().timeshift.mode, 'always', 'the legacy true config becomes Always');
    assert.strictEqual(iptv.rowStatus().timeshift, true, 'Home knows');
    iptv.playUrl(xc, c.key, true, function (hls) {
      assert.ok(hls && !hls.timeshift && hls.format === 'hls', 'HLS plays directly');
      assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'ts' }).ok, true);
      iptv.playUrl(xc, c.key, false, function (preview) {
        assert.ok(!preview.timeshift, 'a preview is not recorded');
        assert.equal(ts._session(), null);
        iptv.playUrl(xc, c.key, true, function (full) {
          assert.ok(!full.timeshift && full.url === full.relay + '&native=1', 'without a stick, live through the relay');
          assert.strictEqual(iptv.nowPlaying(), null, 'no channel until Home holds its full screen lease');
          iptv.lease(true, true);
          assert.strictEqual(iptv.nowPlaying().name, c.name, 'the channel playing full screen, by name');
          assert.strictEqual(iptv.nowPlaying().pl, xc);
          assert.strictEqual(iptv.channelCard(xc + ':' + c.key).name, c.name, 'the app switcher names a channel');
          assert.strictEqual(iptv.channelCard(xc + ':x999'), null);
          var onScreen = iptv.lastOnScreen();
          assert.strictEqual(onScreen.id.indexOf(xc + ':'), 0);
          assert.strictEqual(onScreen.stoppedAgo, 0);
          assert.ok(onScreen.shownAgo >= 0 && onScreen.shownAgo < 5000, 'up for ' + onScreen.shownAgo + ' ms');
          iptv.lease(true, false, true);
          assert.strictEqual(iptv.nowPlaying().name, c.name, 'the channel stays while its player is up paused');
          assert.strictEqual(iptv.watching(), false, 'a paused picture does not hold the screen saver off');
          iptv.lease(true, false, false);
          assert.strictEqual(iptv.nowPlaying(), null, 'a preview is not the channel playing');
          var last = iptv.lastOnScreen();
          assert.strictEqual(last.id, onScreen.id, 'but it is the last one that did');
          assert.ok(last.shownAgo >= last.stoppedAgo && last.shownAgo < 5000, 'came up ' + last.shownAgo + ' ms ago');
          assert.ok(last.stoppedAgo >= 0 && last.stoppedAgo < 5000, 'stopped ' + last.stoppedAgo + ' ms ago');
          iptv.lease(true, true, true, false, 'nosuch:x1');
          assert.strictEqual(iptv.nowPlaying(), null, 'no playlist by that name');
          assert.strictEqual(iptv.lastOnScreen(), null, 'a recording is not the channel before it');
          iptv.lease(true, false, false);
          iptv.lease(true, true, true, false, onScreen.id);
          assert.strictEqual(iptv.nowPlaying().name, c.name, 'a player that took over the preview names its channel');
          assert.strictEqual(iptv.lastOnScreen().stoppedAgo, 0);
          iptv.lease(false, false);
          assert.strictEqual(iptv.nowPlaying(), null, 'none once Home lets go');
          iptv.lease(true, true, true, false, xc + ':x999');
          iptv.lease(false, false);
          iptv.lease(true, true, true, false, onScreen.id, { page: 1, n: 2 });
          iptv.lease(true, true, true, false, xc + ':x999', { page: 1, n: 5 });
          assert.strictEqual(iptv.lastOnScreen().id, xc + ':x999', 'the next channel, named before the last one was let go');
          iptv.lease(false, false, false, false, undefined, { page: 1, n: 4 });
          assert.strictEqual(iptv.watching(), true, 'a lease let go before that one, and arriving after');
          iptv.lease(false, false, false, false, undefined, { page: 2, n: 1 });
          assert.ok(iptv.lastOnScreen().id === xc + ':x999' && !iptv.watching(), 'another page counts from the start');
          iptv.playUrl(xc, c.key, true, function () {
            iptv.lease(true, false, false);
            iptv.lease(false, false);
            assert.strictEqual(iptv.lastOnScreen().id, xc + ':x999', 'a preview with sound was never on full screen');
          });
          assert.strictEqual(iptv.inFront(), false);
          iptv.front(true);
          assert.strictEqual(iptv.inFront(), true, 'Home says IPTV is in front');
          iptv.front(false);
          assert.strictEqual(iptv.inFront(), false);
          assert.equal(iptv.setOutput({ pl: xc, key: c.key, output: 'hls' }).ok, true);
          assert.equal(iptv.setTimeshift({ on: false }).ok, true);
          done();
        });
      });
    });
  });
});

step('a row preview keeps the recording lease only in Always mode', function (done) {
  var ts = require('../server/lib/iptv-timeshift');
  var leased = ts.leased, mode = iptv.timeshiftMode(), recordingUntil;
  ts.leased = function (until) { recordingUntil = until; };
  try {
    ['always', 'demand'].forEach(function (mode) {
      assert.ok(iptv.setTimeshift({ mode: mode }).ok);
      var player = iptv.lease(true, true, true);
      assert.ok(player.until > 0);
      assert.strictEqual(recordingUntil, player.until);

      var preview = iptv.lease(true, false, false);
      assert.ok(preview.until > 0);
      assert.strictEqual(recordingUntil, mode === 'always' ? preview.until : 0, mode);
    });
  } finally {
    ts.leased = leased;
    iptv.lease(false, false);
    assert.ok(iptv.setTimeshift({ mode: mode }).ok);
  }
  done();
});

step('an old close cannot end the recording requested by a new full-screen player', function (done) {
  var ts = require('../server/lib/iptv-timeshift');
  var open = ts.open, recording = ts.recording, leased = ts.leased;
  var old = { page: 10, n: 1 }, close = { page: 10, n: 2 }, next = { page: 11, n: 1 };
  var rec = null;
  ts.open = function (id, url, cb) { rec = id; cb({ url: 'http://127.0.0.1/live.ts' }); };
  ts.recording = function () { return rec; };
  ts.leased = function (until) { if (!until) rec = null; };
  assert.ok(iptv.setTimeshift({ on: true }).ok);
  iptv.lease(true, true, true, false, xc + ':x101', old);
  iptv.playUrl(xc, 'x102', true, function (r) {
    assert.ok(r.timeshift);
    iptv.lease(false, false, false, false, undefined, close);
    assert.equal(rec, xc + ':x102', 'the close arrived before the new page could send its lease');
    iptv.lease(true, true, true, false, rec, next);
    iptv.lease(false, false, false, false, undefined, { page: 11, n: 2 });
    assert.equal(rec, null, 'the new player can still end the recording');
    ts.open = open;
    ts.recording = recording;
    ts.leased = leased;
    assert.ok(iptv.setTimeshift({ on: false }).ok);
    done();
  }, 'ts', null, false, next);
});

function pausePackets(mark) {
  var data = toBuffer(TS_BYTES);
  data[187] = data[375] = mark;
  return data;
}

step('On demand starts behind the relay edge and keeps the split packet at the join', function (done) {
  var ts = require('../server/lib/iptv-timeshift');
  var now = Date.now();
  iptv.init({ nowMs: function () { return now; }, relayRetryMs: [] });
  var usb = path.join(stateDir, 'pause-usb'), stick = path.join(usb, 'sda1'), mounts = path.join(stateDir, 'pause-mounts');
  fs.mkdirSync(usb);
  fs.mkdirSync(stick);
  fs.writeFileSync(mounts, '/dev/sda1 ' + stick + ' vfat rw 0 0\n');
  ts.init({ usbRoot: usb, mountsFile: mounts, free: function (dir, cb) { cb(1e9); },
    chunkBytes: 188 * 20, minBytes: 188 * 20 });
  var id = xc + ':x101', body = { action: 'start', attempt: 'one', pl: xc, key: 'x101', ahead: 3 };
  assert.ok(iptv.setTimeshift({ mode: 'demand' }).ok);
  iptv.lease(true, true, true, false, id);
  iptv.playUrl(xc, 'x101', true, function (hls) {
    assert.equal(hls.format, 'hls');
    assert.ok(!hls.pauseOnDemand);
  }, 'hls');
  iptv.playUrl(xc, 'x101', true, function (stream) {
    assert.ok(stream.pauseOnDemand && !stream.timeshift);
    assert.equal(ts.recording(), null);
    iptv.pauseLive(body, function (r) { assert.equal(r.error, 'no-live-relay'); });
    var relay = http.createServer(function (req, res) { iptv.relay(xc, 'x101', req, res, 'ts'); });
    pauseFixture = true;
    var before = hits['/token/abc123.ts'] || 0;
    relay.listen(0, '127.0.0.1', function () {
      var live = http.get('http://127.0.0.1:' + relay.address().port + stream.url, function (res) {
        var mark = 1, liveBytes = 0;
        res.on('data', function (bytes) {
          liveBytes += bytes.length;
          if (liveBytes < mark * TS_BYTES.length) return;
          if (mark < 6) {
            now += 1000;
            mark++;
            var chunk = pausePackets(mark);
            return pauseProvider.write(mark === 6 ? Buffer.concat([chunk, pausePackets(7).slice(0, 100)]) : chunk);
          }
          res.removeAllListeners('data');
          res.resume();
          startRecording();
        });
        function startRecording() {
          assert.equal(ts.recording(), null, 'watching still has no recorder');
          iptv.pauseLive(body, function (r) {
            assert.ok(r.ok && r.url);
            assert.equal(hits['/token/abc123.ts'] - before, 1, 'Pause joined the resolved provider connection');
            live.abort();
            var recorded = http.get(r.url, function (playback) {
              var expected = Buffer.concat([2, 3, 4, 5, 6, 7, 8].map(pausePackets)), received = toBuffer('');
              playback.on('data', function (bytes) {
                received = Buffer.concat([received, bytes]);
                assert.strictEqual(received.toString('hex'), expected.slice(0, received.length).toString('hex'), 'recording starts before Pause and joins without losing or repeating bytes');
                if (received.length < expected.length) return;
                assert.equal(ts.recording(), id, 'Play keeps recording after the live player leaves');
                assert.equal(hits['/token/abc123.ts'] - before, 1);
                iptv.pauseLive({ action: 'stop', attempt: body.attempt }, function (stopped) {
                  assert.ok(stopped.ok);
                  assert.equal(ts.recording(), null);
                  recorded.abort();
                  pauseFixture = false;
                  pauseProvider.end();
                  pauseProvider = null;
                  relay.close();
                  iptv.lease(false, false);
                  assert.ok(iptv.setTimeshift({ on: false }).ok);
                  iptv.init({ nowMs: Date.now, relayRetryMs: [] });
                  ts.init({ mountsFile: path.join(stateDir, 'no-mounts') });
                  done();
                });
              });
            });
          });
          pauseProvider.write(Buffer.concat([pausePackets(7).slice(100), pausePackets(8)]));
        }
      });
    });
  }, 'ts');
});

step('a stream event is one log line, with the channel\'s key and never its link', function (done) {
  var lines = [], log = console.log;
  console.log = function (l) { lines.push(String(l)); };
  try {
    assert.equal(iptv.streamEvent({ event: 'reconnecting', pl: xc, key: 'x1', full: true, why: 'stall', still: 9001, url: 'http://u:p@h/x' }).ok, true);
    assert.equal(iptv.streamEvent({ event: 'Bad Event!' }).ok, false);
  } finally { console.log = log; }
  assert.deepEqual(lines, ['iptv: stream reconnecting ' + xc + ':x1 full why=stall still=9001']);
  done();
});

step('the Sport row lists a lineup channel named after an event that is on, ended by the guide, with the zone for names that give none kept', function (done) {
  var hour = Math.floor(Date.now() / 3600000) * 3600000;
  function event() { return iptv.events().events.filter(function (e) { return e.title === 'HARBOUR - QUAY'; })[0]; }
  assert.deepEqual(iptv.events(), { ok: true, events: [], zone: null }, 'no event channel, no event');
  mode = 'events';
  iptv.playlistsAction({ action: 'refresh', id: xc }, function () {
    // Three hours until the guide has the channel's programme, then that programme's end.
    wait(function () { return idle() && event() && event().end === event().start + 3600000; }, function () {
      var e = event();
      assert.equal(iptv.events().events.length, 1);
      assert.ok(e.start === hour || e.start === hour + 3600000, 'the start in the name');
      assert.ok(/^p[0-9a-f]+:x103$/.test(e.id));
      assert.equal(JSON.stringify(e).indexOf('http'), -1, 'never a link');
      assert.equal(iptv.setEvents({ zone: 61 }).error, 'zone');
      assert.equal(iptv.setEvents({ zone: 'cet' }).error, 'zone');
      assert.equal(iptv.setEvents({}).error, 'zone');
      assert.deepEqual(iptv.setEvents({ zone: -300 }), { ok: true, zone: -300 });
      assert.equal(iptv.events().zone, -300);
      assert.equal(event().start, e.start, 'a zone the name gives is kept to');
      assert.equal(iptv.status().eventZone, -300);
      assert.strictEqual(JSON.parse(fs.readFileSync(path.join(stateDir, 'iptv', 'config.json'), 'utf8')).eventZone, -300);
      assert.deepEqual(iptv.setEvents({ zone: 'tv' }), { ok: true, zone: null });
      assert.strictEqual(iptv.status().eventZone, null);
      mode = 'ok';
      iptv.playlistsAction({ action: 'refresh', id: xc }, function () {
        wait(function () { return idle() && !event(); }, function () {
          assert.deepEqual(iptv.events().events, [], 'gone with its channel');
          done();
        });
      });
    });
  });
});

step('removing a playlist takes its channels off the row and its files off the TV at once', function (done) {
  iptv.playlistsAction({ action: 'remove', id: m3u }, function (r) {
    assert.equal(r.ok, true);
    assert.ok(iptv.rowItems().every(function (t) { return t.pl !== m3u; }));
    wait(function () { return !fs.existsSync(path.join(stateDir, 'iptv', m3u)); }, done, 5000);
  });
});

step('a programme from an M3U channel\'s archive plays from the channel\'s own Flussonic address', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'm3u', url: base + '/archive.m3u' }, function (r) {
    assert.equal(r.ok, true);
    var pl = r.id;
    wait(function () { return playlistOf(pl).ready && idle(); }, function () {
      iptv.browse(pl, 'Kept', 0, function (b) {
        var kept = b.channels[0].key, unkept = b.channels[1].key;
        iptv.setLineup({ action: 'add', channels: b.channels }, function (added) {
          assert.equal(added.ok, true);
          wait(idle, function () {
            var line = iptv.lineup().channels.filter(function (c) { return c.pl === pl; });
            assert.deepEqual(line.map(function (c) { return c.archive; }), [3, undefined], 'the lineup says how many days the archive keeps');
            var start = Math.floor(Date.now() / 3600000) * 3600000 - 2 * 3600000;
            iptv.catchupUrl(pl, kept, start, start + 45 * 60000, function (stream) {
              assert.equal(stream.url, base + '/kept/index-' + start / 1000 + '-3000.m3u8?token=SECRET-TOKEN-Q', 'the guide\'s length and five minutes');
              assert.equal(stream.format, 'hls');
              iptv.catchupUrl(pl, unkept, start, start + 45 * 60000, function (none) {
                assert.strictEqual(none, null, 'a channel without one does not');
                iptv.catchupUrl(pl, kept, start - 4 * 24 * 3600000, start - 4 * 24 * 3600000 + 3600000, function (old) {
                  assert.strictEqual(old, null, 'nor a programme older than the archive keeps');
                  iptv.playlistsAction({ action: 'remove', id: pl }, function () { wait(idle, done); });
                });
              });
            });
          });
        });
      });
    });
  });
});

step('a full 2,000-channel lineup reaches the worker and publishes every play link', function (done) {
  mode = 'large';
  iptv.setLineup({ action: 'remove-section', sections: iptv.lineup().sections.map(function (s) { return s.id; }) }, function () {});
  iptv.playlistsAction({ action: 'add', kind: 'm3u', url: base + '/list.m3u' }, function (r) {
    assert.equal(r.ok, true);
    var pl = r.id, channels = [], page = 0;
    wait(function () { return playlistOf(pl).ready && idle(); }, function readPage() {
      iptv.browse(pl, 'Lineup', page++, function (b) {
        assert.equal(b.ok, true);
        channels = channels.concat(b.channels);
        if (channels.length < b.total) return readPage();
        assert.equal(channels.length, 2000);
        iptv.setLineup({ action: 'add', channels: channels }, function (added) {
          assert.equal(added.ok, true);
          wait(idle, function () {
            var carried = iptv.lineup().channels.filter(function (c) { return c.pl === pl; });
            assert.equal(carried.length, 2000);
            assert.ok(carried.every(function (c) { return !c.pending; }), 'every channel was read by the worker');
            assert.ok(iptv.streamUrl(pl, carried[1999].key), 'the last channel has its play link');
            var links = fs.readdirSync(path.join(stateDir, 'iptv', pl)).filter(function (n) { return /^sel-/.test(n); })[0];
            assert.ok(fs.readdirSync(path.join(stateDir, 'iptv', pl, links, 'streams')).length <= 64, 'and not a file for each channel');
            // A full storage, until the source's own files are off it.
            var write = fs.writeFileSync, refused = 0;
            fs.writeFileSync = function (f) {
              if (/config\.json\.tmp$/.test(f) && fs.existsSync(path.join(stateDir, 'iptv', pl))) { refused++; throw new Error('ENOSPC'); }
              return write.apply(fs, arguments);
            };
            iptv.playlistsAction({ action: 'remove', id: pl }, function (removed) {
              fs.writeFileSync = write;
              assert.equal(removed.ok, true, 'a source goes even when the storage is full');
              assert.equal(refused, 1);
              mode = 'ok';
              done();
            });
          });
        });
      }, 200);
    });
  });
});

// An outage at the next lineup check says nothing about either channel.
function checkBusyServer(pl, open, locked, done) {
  var asked = {};
  iptv.init({ probeFn: function (url, cb) {
    asked[url] = true;
    setImmediate(function () { cb({ status: 503, url: url, contentType: 'text/html', body: '<html>Busy</html>' }); });
  } });
  iptv.checkLineup(function () {
    wait(function () { return !iptv.healthStatus().running; }, function () {
      iptv.init({ probeFn: null });
      assert.ok(asked[base + '/open/master.m3u8'] && asked[base + '/locked/master.m3u8']);
      var entries = iptv.lineup().channels.filter(function (c) { return c.pl === pl; });
      assert.ok(iptv.streamUrl(pl, open.key), 'a 503 does not hide an open channel');
      assert.equal(entries.filter(function (c) { return c.key === open.key; })[0].unplayable, undefined);
      assert.equal(entries.filter(function (c) { return c.key === locked.key; })[0].unplayable, 'drm');
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(stateDir, 'iptv', pl, 'protected.json'), 'utf8')), [locked.key]);
      done();
    });
  });
}

step('a channel with DRM its playlist does not declare is found after it fails, and marked in the lineup', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'm3u', url: base + '/locked.m3u' }, function (r) {
    assert.equal(r.ok, true);
    var pl = r.id;
    wait(function () { return playlistOf(pl).ready && idle(); }, function () {
      iptv.browse(pl, 'Locked', 0, function (b) {
        iptv.setLineup({ action: 'add', channels: b.channels }, function (added) {
          assert.equal(added.ok, true);
          wait(idle, function () {
            var byName = {};
            iptv.lineup().channels.filter(function (c) { return c.pl === pl; }).forEach(function (c) { byName[c.name] = c; });
            var locked = byName['Locked One'], open = byName['Open One'];
            assert.ok(iptv.streamUrl(pl, locked.key), 'nothing is known before it fails');
            iptv.checkStream(pl, open.key, function (o) {
              assert.deepEqual([o.ok, o.protected], [true, false], 'AES-128 with a plain key plays');
              iptv.checkStream(pl, locked.key, function (l) {
                assert.deepEqual([l.ok, l.protected], [true, true], 'FairPlay in the variant is found');
                var now = iptv.lineup().channels.filter(function (c) { return c.key === locked.key && c.pl === pl; })[0];
                assert.equal(now.unplayable, 'drm', 'the lineup marks it');
                assert.equal(iptv.streamUrl(pl, locked.key), null, 'and its link is no longer given out');
                var protectedFile = path.join(stateDir, 'iptv', pl, 'protected.json');
                assert.deepEqual(JSON.parse(fs.readFileSync(protectedFile, 'utf8')), [locked.key]);
                checkBusyServer(pl, open, locked, function () {
                  iptv.playlistsAction({ action: 'remove', id: pl }, function () { done(); });
                });
              });
            });
          });
        });
      }, 200);
    });
  });
});

step('DASH channels play with the DRM their playlist or MPD names, and DRM on HLS stays protected', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'm3u', url: base + '/dash.m3u' }, function (r) {
    assert.equal(r.ok, true);
    var pl = r.id;
    wait(function () { return playlistOf(pl).ready && idle(); }, function () {
      iptv.browse(pl, 'Dash', 0, function (b) {
        var listed = {};
        b.channels.forEach(function (c) { listed[c.name] = c; });
        assert.strictEqual(listed['Locked HLS'].drm, true, 'a licence on HLS cannot be played');
        assert.strictEqual(listed['Widevine One'].drm, undefined, 'one on DASH can');
        assert.strictEqual(listed['PlayReady One'].drm, undefined, 'its properties before its #EXTINF');
        iptv.setLineup({ action: 'add', channels: b.channels.filter(function (c) { return !c.drm; }) }, function (added) {
          assert.equal(added.ok, true);
          wait(idle, function () {
            var byName = {};
            iptv.lineup().channels.filter(function (c) { return c.pl === pl; }).forEach(function (c) { byName[c.name] = c; });
            assert.equal(JSON.stringify(iptv.lineup()).indexOf('lic.test'), -1, 'a licence stays private, as a link does');
            var play = function (name, cb) { iptv.playUrl(pl, byName[name].key, true, cb); };
            play('Widevine One', function (wv) {
              assert.equal(wv.format, 'dash');
              assert.deepEqual(wv.dash, { drm: 'widevine', license: 'https://lic.test/wv', headers: { 'X-Token': 'abc' } });
              assert.equal(hits['/dash/wv.mpd'], undefined, 'a DRM the playlist gives needs no MPD read');
              play('PlayReady One', function (pr) {
                assert.equal(pr.format, 'dash', 'Kodi properties make an address with no .mpd DASH');
                assert.equal(pr.url, base + '/dash/pr');
                assert.deepEqual(pr.dash, { drm: 'playready', license: 'https://lic.test/pr', customData: 'tok' });
                play('Found One', function (found) {
                  assert.equal(found.dash.drm, 'playready', 'the MPD names it');
                  play('Keys One', function (keys) {
                    assert.deepEqual(keys.dash, { drm: 'clearkey', license: 'https://lic.test/ck', keyIds: ['00112233445566778899aabbccddeeff'] },
                      'a ClearKey server is asked for the MPD\'s key IDs');
                    play('Other DRM', function (other) {
                      assert.equal(other.dash.drm, 'unsupported');
                      iptv.checkStream(pl, byName['Other DRM'].key, function (c) {
                        assert.deepEqual([c.ok, c.protected], [true, true], 'a system the TV cannot play is marked');
                        iptv.checkStream(pl, byName['Found One'].key, function (f) {
                          assert.deepEqual([f.ok, f.protected], [true, false], 'PlayReady is not');
                          iptv.playlistsAction({ action: 'remove', id: pl }, function () { done(); });
                        });
                      });
                    });
                  });
                });
              });
            });
          });
        });
      }, 200);
    });
  });
});

step('an M3U\'s own catch-up gives its channels an archive, and one naming none keeps the behaviour it had', function (done) {
  function lineupOf(url, group, cb) {
    iptv.playlistsAction({ action: 'add', kind: 'm3u', url: base + url }, function (r) {
      assert.equal(r.ok, true);
      var pl = r.id;
      wait(function () { return playlistOf(pl).ready && idle(); }, function () {
        iptv.browse(pl, group, 0, function (b) {
          iptv.setLineup({ action: 'add', channels: b.channels }, function (added) {
            assert.equal(added.ok, true);
            wait(idle, function () {
              var byName = {};
              iptv.lineup().channels.filter(function (c) { return c.pl === pl; }).forEach(function (c) { byName[c.name] = c; });
              cb(pl, byName);
            });
          });
        }, 200);
      });
    });
  }
  lineupOf('/catchup.m3u', 'Archive', function (pl, byName) {
    assert.deepEqual([byName['Own Fluss'].archive, byName['Own Fluss'].catchup], [3, true]);
    assert.deepEqual([byName.Templated.archive, byName.Templated.catchup], [2, true], 'its own source, the header\'s days');
    assert.deepEqual([byName['Header Only'].archive, byName['Header Only'].catchup], [undefined, undefined],
      'a channel naming its own ends the header\'s for those that do not');
    assert.equal(byName['Vod Only'].archive, undefined, 'vod is left out');
    assert.equal(JSON.stringify(iptv.lineup()).indexOf('hidden'), -1, 'a template stays private, as a link does');
    var hour = 3600000, start = Date.now() - 2 * hour;
    var onTv = [];
    [false, true].forEach(function (allow) {
      iptv.init({ allowLoopback: allow, relayRetryMs: [] });
      iptv.catchupUrl(pl, byName['On The TV'].key, start, start + hour, function (stream) { onTv.push(stream && stream.url); });
    });
    assert.deepEqual(onTv, [null, 'http://127.0.0.1:8080/' + Math.floor(start / 1000) + '.ts'], 'an archive on the TV itself only with allowLoopback');
    iptv.catchupUrl(pl, byName['Own Fluss'].key, start, start + hour, function (fluss) {
      assert.deepEqual([fluss.url, fluss.format, fluss.open], ['http://s.test/b/index-' + Math.floor(start / 1000) + '-3900.m3u8?token=t1', 'hls', false],
        'five minutes past the guide\'s end, as on Xtream');
      iptv.catchupUrl(pl, byName.Templated.key, start, start + 4 * hour, function (tpl) {
        var to = /\/c\/(\d+)-(\d+)\.ts\?tok=hidden$/.exec(tpl.url);
        assert.ok(to && +to[1] === Math.floor(start / 1000), tpl.url);
        assert.ok(Math.abs(+to[2] - 2 * 3600) <= 2, 'a programme still on ends at now');
        assert.equal(tpl.format, 'ts');
        iptv.catchupUrl(pl, byName['Header Only'].key, start, start + hour, function (none) {
          assert.equal(none, null, 'no archive: none is asked for');
          iptv.catchupUrl(pl, byName['Own Fluss'].key, Date.now() - 4 * 24 * hour, Date.now() - 4 * 24 * hour + hour, function (old) {
            assert.equal(old, null, 'older than the archive');
            iptv.catchupUrl(pl, byName['Own Fluss'].key, Date.now() + hour, Date.now() + 2 * hour, function (ahead) {
              assert.equal(ahead, null, 'not yet aired');
              lineupOf('/catchup-header.m3u', 'Hdr', function (hpl, hdr) {
                assert.deepEqual([hdr['Hdr One'].archive, hdr['Hdr One'].catchup], [1, true], 'with no channel of its own, the header\'s for all');
                iptv.playlistsAction({ action: 'remove', id: hpl }, function () {
                  iptv.playlistsAction({ action: 'remove', id: pl }, function () { done(); });
                });
              });
            });
          });
        });
      });
    });
  });
});

step('radio stations a playlist marks are flagged in the lineup, and a group of them only is listed as radio', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'm3u', url: base + '/radio.m3u' }, function (r) {
    assert.equal(r.ok, true);
    var pl = r.id;
    wait(function () { return playlistOf(pl).ready && idle(); }, function () {
      iptv.groups(pl, function (g) {
        assert.deepEqual(g.groups.map(function (x) { return x.name + ' / ' + x.band; }), ['Stations / radio', 'Mixed / tv'],
          'a group of radio stations only is radio; one with a TV channel in it is not');
        iptv.browse(pl, 'Mixed', 0, function (b) {
          iptv.setLineup({ action: 'add', channels: b.channels }, function (added) {
            assert.equal(added.ok, true);
            wait(idle, function () {
              var byName = {};
              iptv.lineup().channels.filter(function (c) { return c.pl === pl; }).forEach(function (c) { byName[c.name] = c; });
              assert.strictEqual(byName['Mixed FM'].radio, true);
              var key = byName['Harbour TV'].key;
              assert.equal(JSON.stringify(b).indexOf('backup.example'), -1);
              assert.equal(JSON.stringify(iptv.lineup()).indexOf('backup.example'), -1);
              iptv.playUrl(pl, key, false, function (preview) { assert.strictEqual(preview.fallback, undefined); });
              iptv.playUrl(pl, key, true, function (live) {
                assert.equal(live.url, 'http://s.test/t1.m3u8');
                assert.equal(live.fallback, 'https://backup.example/t1.m3u8');
              });
              assert.strictEqual(byName['Harbour TV'].radio, undefined);
              var station = byName['Mixed FM'], clock = Date.now();
              iptv.init({ nowMs: function () { return clock; } });
              iptv.lease(true, true, true, true, station.id);
              assert.strictEqual(iptv.nowPlaying().track, undefined);
              assert.deepEqual(iptv.radioPlaying(), { id: station.id, name: 'Mixed FM', artist: '', title: '' });
              iptv.radioMeta(pl, station.key, function (meta) {
                assert.deepEqual(iptv.radioPlaying(), { id: station.id, name: 'Mixed FM', artist: 'Duo', title: 'Night' });
                assert.strictEqual(meta.title, 'Night');
                for (var read = 0; read < 10; read++) {
                  assert.deepEqual(iptv.nowPlaying().track, { artist: 'Duo', title: 'Night' });
                }
                var icy = require('../server/lib/iptv-icy'), probe = icy.probe;
                clock += 16000;
                icy.probe = function (url, cb) { cb({ supported: true, title: '' }); };
                try {
                  iptv.radioMeta(pl, station.key, function () {});
                  assert.strictEqual(iptv.nowPlaying().track.title, 'Night', 'one empty block does not hide the song');
                } finally { icy.probe = probe; }
                clock += 20000;
                assert.strictEqual(iptv.nowPlaying().track, undefined, 'a stale song disappears');
                assert.strictEqual(hits['/r3.mp3'], 1, 'dashboard reads made no further station request');
                iptv.radioMeta(pl, station.key, function () {
                  assert.strictEqual(iptv.nowPlaying().track.title, 'Night');
                  iptv.lease(true, true, true, false, byName['Harbour TV'].id);
                  assert.strictEqual(iptv.nowPlaying().track, undefined);
                  assert.strictEqual(iptv.radioPlaying(), null, 'a TV channel is not a station');
                  iptv.lease(true, true, true, true, station.id);
                  assert.strictEqual(iptv.nowPlaying().track, undefined, 'switching back waits for a fresh title');
                  iptv.lease(false, false);
                  iptv.init({ nowMs: Date.now });
                  iptv.playlistsAction({ action: 'remove', id: pl }, function () { done(); });
                });
              });
            });
          });
        }, 200);
      });
    });
  });
});

step('a playlist with no reachable server is refused when added, before any download', function (done) {
  assert.strictEqual(iptv._isLoopbackHost('localhost'), true);
  assert.strictEqual(iptv._isLoopbackHost('127.0.0.1'), true);
  assert.strictEqual(iptv._isLoopbackHost('[::1]'), true);
  assert.strictEqual(iptv._isLoopbackHost('0.0.0.0'), true);
  assert.strictEqual(iptv._isLoopbackHost('::ffff:127.0.0.1'), true);
  assert.strictEqual(iptv._isLoopbackHost('stream.example'), false);
  assert.strictEqual(iptv._isLoopbackHost('192.168.1.10'), false);
  iptv.playlistsAction({ action: 'add', kind: 'm3u', url: 'file:///etc/passwd' }, function (r) {
    assert.deepEqual([r.ok, r.error], [false, 'url']);
    iptv.playlistsAction({ action: 'add', kind: 'xtream', server: 'http://x.test', user: '', pass: 'p' }, function (r2) {
      assert.deepEqual([r2.ok, r2.error], [false, 'login']);
      done();
    });
  });
});

step('radiobrowser source streams JSON stations, groups by genre and marks every station radio', function (done) {
  iptv.playlistsAction({ action: 'add', kind: 'radiobrowser', label: 'Radio (GB)', url: base + '/radio-browser.json' }, function (r) {
    assert.equal(r.ok, true);
    var pl = r.id;
    wait(function () { return playlistOf(pl).ready && idle(); }, function () {
      assert.equal(playlistOf(pl).channels, 3, 'non-http URL dropped');
      iptv.groups(pl, function (g) {
        var bands = g.groups.map(function (x) { return x.name + ' / ' + x.band; }).sort();
        assert.deepEqual(bands, ['80s & Retro / radio', 'News & Talk / radio']);
        iptv.browse(pl, '80s & Retro', 0, function (b) {
          assert.deepEqual(b.channels.map(function (c) { return [c.name, c.codec, c.bitrate]; }), [['Heart 80s', 'mp3', 128]], 'only the format asked for');
          assert.deepEqual(b.qualities, { mp3: 1, aac: 1, hq: 1 }, 'every format counted');
          iptv.setLineup({ action: 'add', channels: b.channels }, function (added) {
            assert.equal(added.ok, true);
            wait(idle, function () {
              var ch = iptv.lineup().channels.filter(function (c) { return c.pl === pl; })[0];
              assert.ok(ch && ch.radio === true, 'station in lineup is marked radio');
              assert.deepEqual([ch.codec, ch.bitrate], ['mp3', 128], 'its format and bitrate, for the dashboard and the TV');
              var s = iptv.streamUrl(pl, ch.key);
              assert.ok(s && s.radio === true && s.bitrate === 128 && s.url === 'http://radio.test/heart80s.mp3');
              assert.equal(s.codec, 'mp3', 'its format, for the TV\'s banner');
              iptv.playlistsAction({ action: 'remove', id: pl }, function () { done(); });
            });
          });
        }, 50, 'mp3');
      });
    });
  });
});

step('a radiobrowser source tells its country, so the dashboard edits it with that country', function (done) {
  var seen = [];
  function add(url, next) {
    iptv.playlistsAction({ action: 'add', kind: 'radiobrowser', label: 'Radio', url: url }, function (r) {
      assert.equal(r.ok, true);
      seen.push(r.playlist.country);
      iptv.playlistsAction({ action: 'remove', id: r.id }, function () { wait(idle, next); });
    });
  }
  add(base + '/json/stations/bycountrycodeexact/pl?limit=200&hidebroken=true', function () {
    add(base + '/json/stations/topclick/200?hidebroken=true', function () {
      add(base + '/radio-browser.json', function () {
        assert.deepEqual(seen, ['PL', '', null]);
        done();
      });
    });
  });
});

step('stations picked one by one go into the lineup, and one taken out of the source leaves it', function (done) {
  var stations = require('../server/lib/iptv-stations');
  var A = '11111111-aaaa-4aaa-8aaa-111111111111', B = '22222222-bbbb-4bbb-8bbb-222222222222', C = '33333333-cccc-4ccc-8ccc-333333333333';
  var keyOf = function (pl, id) { return pl + ':' + stations.key(id); };
  function inLineup(pl) { return iptv.lineup().channels.filter(function (c) { return c.pl === pl; }).map(function (c) { return [c.id, c.name, !!c.missing]; }); }
  function read(pl, then) { wait(function () { return playlistOf(pl).ready && idle(); }, then); }
  // Radio Browser itself is stood in for by this test's server, which answers the same address.
  var real = stations.url;
  stations.url = function (list) { return real(list).replace(/^https:\/\/[^\/]+/, base); };
  function end() { stations.url = real; done(); }
  ['', [], [{ id: 'x', name: 'A' }], [{ id: A, name: '' }]].forEach(function (bad) {
    iptv.playlistsAction({ action: 'add', kind: 'radiobrowser', stations: bad }, function (r) { assert.deepEqual([r.ok, r.error], [false, 'stations'], JSON.stringify(bad)); });
  });
  iptv.playlistsAction({ action: 'add', kind: 'radiobrowser', label: 'Mine', stations: [{ id: A, name: 'Alpha FM' }, { id: B, name: 'Beta FM' }, { id: A, name: 'Alpha FM' }] }, function (r) {
    assert.equal(r.ok, true);
    assert.deepEqual([r.playlist.stations, r.playlist.country, r.lineupFull], [2, null, false], 'each station once');
    var pl = r.id;
    read(pl, function () {
      assert.deepEqual(inLineup(pl), [[keyOf(pl, A), 'Alpha FM', false], [keyOf(pl, B), 'Beta FM', false]], 'both read, in the order picked');
      assert.equal(iptv.streamUrl(pl, stations.key(A)).url, 'http://radio.test/alpha.mp3');
      // A new name alone keeps them.
      iptv.playlistsAction({ action: 'edit', id: pl, kind: 'radiobrowser', label: 'Ours' }, function (named) {
        assert.deepEqual([named.ok, named.playlist.label, named.playlist.stations], [true, 'Ours', 2]);
        iptv.playlistsAction({ action: 'edit', id: pl, stations: [{ id: B, name: 'Beta FM' }, { id: C, name: 'Gamma FM' }] }, function (edited) {
          assert.equal(edited.ok, true);
          iptv.radioStations({ pl: pl }, function (kept) { assert.deepEqual(kept.stations, [{ id: B, name: 'Beta FM' }, { id: C, name: 'Gamma FM' }]); });
          read(pl, function () {
            assert.deepEqual(inLineup(pl), [[keyOf(pl, B), 'Beta FM', false], [keyOf(pl, C), 'Gamma FM', false]], 'one left, one came');
            // One the owner took out of the lineup stays out when the source is saved again.
            iptv.setLineup({ action: 'remove', ids: [keyOf(pl, B)] }, function () {
              iptv.playlistsAction({ action: 'edit', id: pl, label: 'Mine' }, function () {
                read(pl, function () {
                  assert.deepEqual(inLineup(pl).map(function (c) { return c[1]; }), ['Gamma FM']);
                  iptv.playlistsAction({ action: 'remove', id: pl }, end);
                });
              });
            });
          });
        });
      });
    });
  });
});

step('a station in the lineup stays when it is no longer among its country\'s most played', function (done) {
  var stations = require('../server/lib/iptv-stations');
  function id(n) { return n + '0000000-aaaa-4aaa-8aaa-111111111111'; }
  function asked(what) { return radioAsked.filter(function (u) { return u.indexOf(what) !== -1; }); }
  popular = ['1', '2', '3'];
  radioAsked = [];
  iptv.playlistsAction({ action: 'add', kind: 'radiobrowser', label: 'Radio (GB)', url: base + '/json/stations/bycountrycodeexact/gb?limit=3' }, function (r) {
    var pl = r.id;
    function channel(n) { return iptv.lineup().channels.filter(function (c) { return c.id === pl + ':' + stations.key(id(n)); })[0]; }
    function reread(then) {
      radioAsked = [];
      iptv.playlistsAction({ action: 'refresh', id: pl }, function () { wait(function () { return radioAsked.length && idle(); }, then); });
    }
    wait(function () { return playlistOf(pl).ready && idle(); }, function () {
      // 4 is as one lost before this was kept: in the lineup, but never in a list read here.
      iptv.setLineup({ action: 'add', channels: ['1', '4'].map(function (n) { return { pl: pl, key: stations.key(id(n)), name: 'Station ' + n }; }) }, function (added) {
        assert.equal(added.ok, true);
        wait(idle, function () {
          assert.deepEqual([!!channel('1').missing, !!channel('4').missing], [false, true]);
          assert.equal(asked('byuuid').length + asked('search').length, 0, 'nothing more is asked while none is lost');
          popular = ['2', '3', '6'];
          reread(function () {
            assert.deepEqual(asked('byuuid').map(function (u) { return u.split('=')[1]; }), [id('1')], 'asked for by its id');
            assert.equal(asked('search').length, 1);
            assert.ok(/name=Station%204&countrycode=GB&/.test(asked('search')[0]), asked('search')[0]);
            assert.deepEqual([!!channel('1').missing, !!channel('4').missing], [false, false], 'both there');
            assert.equal(playlistOf(pl).channels, 5, 'and no other station the search found');
            assert.equal(iptv.streamUrl(pl, stations.key(id('1'))).url, 'http://radio.test/alpha.mp3', 'at the link it has now');
            reread(function () {
              assert.equal(asked('search').length, 0, 'one found by name is asked for by its id from then on');
              assert.equal(asked('byuuid')[0].split('=')[1].split(',').length, 2);
              byIdDown = true;
              reread(function () {
                byIdDown = false;
                assert.ok(!channel('1').missing, 'a read that could not ask for them leaves the last one in place');
                iptv.playlistsAction({ action: 'remove', id: pl }, function () { done(); });
              });
            });
          });
        });
      });
    });
  });
});

step('a station is looked up by name, in one country where asked', function (done) {
  var stations = require('../server/lib/iptv-stations');
  var id = function (n) { return ('0000000' + n).slice(-8) + '-aaaa-4aaa-8aaa-111111111111'; };
  var asked = [], list = [];
  for (var i = 0; i < 51; i++) list.push({ stationuuid: id(i), name: 'Jazz ' + i, url: 'http://radio.test/' + i, countrycode: 'br', state: 'Bahia', codec: 'MP3', bitrate: 128 });
  list[1] = { stationuuid: id(1), name: 'No link', url: '' };
  list[2] = { stationuuid: 'nonsense', name: 'No id', url: 'http://radio.test/2' };
  list[3] = { stationuuid: id(3), name: ' Two\n lines ', url_resolved: 'https://radio.test/3', codec: 'UNKNOWN', bitrate: 0 };
  function get(url, cb) { asked.push(url); cb(null, list); }
  stations.search('jazz & co', 'br', get, function (r) {
    assert.equal(r.ok && r.more, true);
    assert.equal(r.stations.length, 48, 'fifty looked at, two of no use');
    assert.deepEqual(r.stations[0], { id: id(0), name: 'Jazz 0', country: 'BR', place: 'Bahia', codec: 'mp3', bitrate: 128 });
    assert.deepEqual(r.stations[1], { id: id(3), name: 'Two lines', country: '', place: '', codec: '', bitrate: 0 });
    assert.ok(/search\?name=jazz%20%26%20co&countrycode=BR&/.test(asked[0]), asked[0]);
    stations.search('jazz', 'x&y', get, function () {
      assert.ok(!/countrycode/.test(asked[1]), 'no such country');
      stations.search('j', '', get, function (short) {
        assert.deepEqual([short.stations.length, asked.length], [0, 2], 'one letter asks nothing');
        stations.search('jazz', '', function (url, cb) { cb(new Error('offline')); }, function (bad) {
          assert.deepEqual(bad, { ok: false, error: 'offline' });
          done();
        });
      });
    });
  });
});

step('full-screen radio lease vetoes tvpower screen saver requests until released', function (done) {
  var subs = [];
  var calls = [];
  var soundAsked = 0;
  function FakeSub(uri, payload, appId, handlers) {
    this.uri = uri;
    this.payload = payload;
    this.handlers = handlers;
    this.started = false;
    this.stopped = false;
    subs.push(this);
  }
  FakeSub.prototype.start = function () { this.started = true; };
  FakeSub.prototype.stop = function () { this.stopped = true; };
  iptv.init({
    luna: function (uri, params, cb) {
      // The station's sound is test-iptv-radiosound.js's.
      if (uri === 'com.webos.media/getActivePipelines') return soundAsked++;
      calls.push({ uri: uri, params: params });
      if (cb) cb({ returnValue: true });
    },
    Subscription: FakeSub
  });
  // Non-radio full-screen lease does not subscribe.
  assert.strictEqual(iptv.lease(true, true, true, false).lineupRevision, iptv.lineup().revision, 'a lease tells the player the lineup\'s revision');
  assert.strictEqual(subs.length, 0);
  // Radio full-screen lease subscribes and vetoes requests with ack: false.
  assert.strictEqual(soundAsked, 0);
  iptv.lease(true, true, true, true);
  assert.strictEqual(soundAsked, 1, 'and has the station\'s sound looked after');
  iptv.streamEvent({ event: 'recovered' });
  assert.strictEqual(soundAsked, 2, 'again after a reconnect');
  assert.strictEqual(subs.length, 1);
  assert.strictEqual(subs[0].uri, 'com.webos.service.tvpower/power/registerScreenSaverRequest');
  assert.strictEqual(subs[0].started, true);
  subs[0].handlers.message({ returnValue: true, subscribed: true });
  assert.strictEqual(calls.length, 0, 'handshake alone sends no response');
  subs[0].handlers.message({ state: 'Request Screen Saver', timestamp: '123456' });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].uri, 'com.webos.service.tvpower/power/responseScreenSaverRequest');
  assert.deepEqual(calls[0].params, { clientName: 'glasshouse-radio', ack: false, timestamp: '123456' });
  // Releasing the lease stops the subscription.
  iptv.lease(false, false, false, false);
  assert.strictEqual(subs[0].stopped, true);

  // The TV's own channel holds the screen saver back too, while it is full screen and playing.
  iptv.lease(true, true, true, false, 'p0000000000:c1');
  assert.strictEqual(subs.length, 2, 'one of the TV\'s channels full screen');
  subs[1].handlers.message({ state: 'Request Screen Saver', timestamp: '7' });
  assert.deepEqual(calls[1].params, { clientName: 'glasshouse-tv', ack: false, timestamp: '7' });
  iptv.lease(true, false, true, false, 'p0000000000:c1');
  assert.strictEqual(subs[1].stopped, true, 'not while paused');
  iptv.lease(false, false, false, false);
  assert.strictEqual(subs.length, 2);

  // When busSubscribe is provided (same-handle palmbus path), prefer it over
  // SubscriptionCtor and re-subscribe if the handle retires while leased.
  var busSubs = [];
  var busReplies = [];
  iptv.init({
    luna: null,
    Subscription: null,
    busSubscribe: function (uri, payload, onMessage, onClose) {
      var entry = { uri: uri, payload: payload, onMessage: onMessage, onClose: onClose, stopped: false };
      busSubs.push(entry);
      return { stop: function () { entry.stopped = true; } };
    }
  });
  iptv.lease(true, true, true, true);
  assert.strictEqual(busSubs.length, 1);
  assert.strictEqual(busSubs[0].uri, 'com.webos.service.tvpower/power/registerScreenSaverRequest');
  busSubs[0].onMessage({ returnValue: true, timestamp: '987654', instantBoot: 'on' }, function (uri, payload) {
    busReplies.push({ uri: uri, payload: payload });
  });
  assert.strictEqual(busReplies.length, 1);
  assert.strictEqual(busReplies[0].uri, 'com.webos.service.tvpower/power/responseScreenSaverRequest');
  assert.deepEqual(busReplies[0].payload, { clientName: 'glasshouse-radio', ack: false, timestamp: '987654' });
  busSubs[0].onClose();
  assert.strictEqual(busSubs.length, 2, 're-subscribes if palmbus handle retires while radio is leased');
  iptv.lease(false, false, false, false);
  assert.strictEqual(busSubs[1].stopped, true);
  // Let over radio, the screen saver is not held back, and the panel care wait knows of it.
  assert.strictEqual(iptv.radioUnderSaver(), false);
  iptv.init({ radioSaver: function () { return true; } });
  iptv.lease(true, true, true, true);
  assert.strictEqual(busSubs.length, 2, 'the screen saver may come over radio');
  assert.strictEqual(iptv.radioUnderSaver(), true);
  iptv.lease(true, true, true, false);
  assert.strictEqual(iptv.radioUnderSaver(), false, 'over radio only');
  iptv.lease(false, false, false, false);
  iptv.init({ luna: null, Subscription: null, busSubscribe: null, radioSaver: function () { return false; } });
  done();
});

step('status reports the TV\'s two-letter country code for default country lists', function (done) {
  var countryFile = path.join(stateDir, 'country');
  try { fs.unlinkSync(countryFile); } catch (e) {}
  assert.strictEqual(iptv.status().country, '', 'empty when country file is absent');
  fs.writeFileSync(countryFile, 'PL\n', 'utf8');
  assert.strictEqual(iptv.status().country, 'pl', 'lowercased two-letter code');
  fs.writeFileSync(countryFile, 'invalid\n', 'utf8');
  assert.strictEqual(iptv.status().country, '', 'ignores non-two-letter values');
  fs.unlinkSync(countryFile);
  // Check the dashboard's default country selection helpers (uk/gb mapping and fallback).
  // server/assets/ui/iptv.js uses modern browser JS (ES6+), which Node 0.10/0.12 cannot parse.
  if (parseInt(process.versions.node.split('.')[0], 10) >= 8) {
    var vm = require('vm');
    var uiSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'ui', 'iptv.js'), 'utf8');
    var start = uiSrc.indexOf('const IPTV_ORG_COUNTRIES');
    var end = uiSrc.indexOf('let homeGuideKey');
    var ctx = {};
    vm.runInNewContext(uiSrc.slice(start, end) + '\nthis.org = defaultIptvOrgCountry; this.radio = defaultRadioBrowserCountry; this.radioList = RADIO_BROWSER_COUNTRIES;', ctx);
    assert.strictEqual(ctx.org('pl'), 'pl');
    assert.strictEqual(ctx.org('gb'), 'uk');
    assert.strictEqual(ctx.org('uk'), 'uk');
    assert.strictEqual(ctx.org('jp'), 'uk', 'unlisted falls back to UK');
    assert.strictEqual(ctx.org(''), 'uk');
    assert.strictEqual(ctx.radio('pl'), 'PL');
    assert.strictEqual(ctx.radio('fi'), 'FI');
    assert.strictEqual(ctx.radio('uk'), 'GB');
    assert.strictEqual(ctx.radio('gb'), 'GB');
    ['ar', 'cn', 'co', 'jp', 'kr', 'sv'].forEach(function (cc) {
      assert.strictEqual(ctx.radio(cc), cc.toUpperCase(), cc + ' is in the radio country list');
    });
    assert.strictEqual(ctx.radio('zz'), 'GB', 'unlisted falls back to GB');
    var seenCodes = {};
    ctx.radioList.forEach(function (entry) {
      assert.ok(!seenCodes[entry[0]], 'no duplicate radio country code: ' + entry[0]);
      seenCodes[entry[0]] = true;
    });

    // Editing a Polish radio source on a UK TV keeps PL across background reloads while the form is open.
    var uiCtx = {
      Promise: Promise, clearTimeout: function () {}, setTimeout: function () {}, activeTab: 'iptv',
      q: function () { return null; }, renderHomeTv: function () {}, iptvNameTuner: function () {}, dragList: function () {},
      homePost: function () { return Promise.reject(new Error('unused')); },
      homeGet: function (u) {
        if (u === '/api/iptv/playlists') return Promise.resolve({ country: 'gb', playlists: [{ id: 'pl1', kind: 'radiobrowser', country: 'PL' }] });
        return Promise.reject(new Error('unused'));
      }
    };
    vm.runInNewContext(uiSrc + '\nthis.load = homeTvLoad; this.open = homeTvOpenForm; this.close = function () { homeTvForm = null; }; this.country = function () { return radioBrowserCountry; };', uiCtx);
    return uiCtx.load().then(function () {
      assert.strictEqual(uiCtx.country(), 'GB');
      uiCtx.open('radiobrowser', 'pl1');
      assert.strictEqual(uiCtx.country(), 'PL');
      return uiCtx.load();
    }).then(function () {
      assert.strictEqual(uiCtx.country(), 'PL', 'reload keeps the edited source country while the form is open');
      uiCtx.close();
      return uiCtx.load();
    }).then(function () {
      assert.strictEqual(uiCtx.country(), 'GB', 'reload returns to the TV country once the form closes');
      done();
    }, done);
  }
  done();
});

provider.listen(0, '127.0.0.1', function () {
  base = 'http://127.0.0.1:' + provider.address().port;
  iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', relayRetryMs: [], catchupMs: 0, requestGapMs: 20, allowLoopback: true,
    onChange: function () { changes++; } });
  iptv.start();
  run(0);
});

setTimeout(function () { console.error('test-iptv.js timed out'); process.exit(1); }, 120000).unref();
