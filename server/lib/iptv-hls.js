/*
 * lib/iptv-hls.js - HLS playlists the TV's player gets from Glasshouse: a
 * channel on a secure address, for the player of webOS 2, and on any webOS a
 * channel in the sound track chosen for it (pickSound, below).
 *
 * That player speaks no TLS newer than 1.0: on a 55EG910V (2.2.3) a channel of
 * a server that refuses it stayed at readyState 0, while the same playlist over
 * http played at once, and a channel of a server that still takes TLS 1.0
 * played too. The TV's own curl speaks TLS 1.2, so a playlist of a server that
 * refuses 1.0 is fetched with it and handed to the player over http, with each
 * such address in it replaced by one of ours. Every other address is left for
 * the player to fetch itself: passed through too, a two-hour playlist took the
 * server a quarter of the TV's processor.
 *
 * Only addresses this module handed out are fetched: the page gets a number,
 * never an address, so the route is no proxy. Strict ES5.
 */
'use strict';

var urlLib = require('url');
var spawn = require('child_process').spawn;
var isLoopbackHost = require('./iptv-parse').isLoopbackHost;
var execFile = require('./children').execFile;

var ROUTE = '/api/iptv/hls/';
// The longest programme from an archive is 6 hours: 3600 pieces of 6 s.
var MAX_KNOWN = 5000;
var MAX_PLAYLIST = 1024 * 1024;
var PLAYLIST_S = 15;
var PIECE_S = 60;
var ASK_S = 5;
// A channel opens without the sound chosen for it rather than wait longer for its playlist.
var SOUND_S = 4;
// The player opens a channel's address up to three times at once: one read serves them.
var KEEP_MS = 5000;

var clientsFn = function () { return []; };
var ua = '';
var known = {}, numbers = {}, order = [], last = 0;
// host: true where the player cannot reach it.
var refuses = {};

function init(opts) {
  if (opts.clients) clientsFn = opts.clients;
  if (opts.ua) ua = opts.ua;
  known = {}; numbers = {}; order = []; last = 0; refuses = {};
}

function secure(link) { return /^https:\/\//i.test(String(link || '')); }

// curl, which gives the address it ended at; null where the TV has none.
function curl() {
  return clientsFn().filter(function (c) {
    try { return /curl$/.test(c) && require('fs').statSync(c).isFile(); } catch (e) { return false; }
  })[0] || null;
}

// Our address for one of the provider's. kind: 'm3u8' or 'ts' (any piece, key or map); sound: pickSound's, for its playlist.
function give(link, kind, sound) {
  var at = kind + ' ' + (sound ? JSON.stringify([sound.want, sound.through]) + ' ' : '') + link;
  if (!numbers[at]) {
    numbers[at] = ++last;
    known[last] = { url: link, kind: kind, at: at };
    order.push(last);
    while (order.length > MAX_KNOWN) {
      var old = order.shift();
      delete numbers[known[old].at];
      delete known[old];
    }
  }
  if (sound) known[numbers[at]].sound = sound;
  return ROUTE + numbers[at] + '.' + kind;
}

function hostOf(link) { return (/^https:\/\/(?:[^\/?#@]*@)?([^\/?#]+)/i.exec(link) || [])[1] || ''; }

/*
 * Whether each of these hosts refuses TLS 1.0, asked once each while the server
 * runs: curl's -1 is TLS 1.0 alone in the TV's curl (7.29), and exit 35 is a
 * handshake refused. Anything else, a slow host included, is left to the player.
 */
function askHosts(hosts, cb) {
  var bin = curl(), left = 1;
  function done() { if (!--left) cb(); }
  hosts.forEach(function (h) {
    if (!bin || refuses[h] !== undefined) return;
    left++;
    execFile(bin, ['-1', '-s', '-o', '/dev/null', '-I', '-m', String(ASK_S), 'https://' + h + '/'], function (err) {
      if (!err || err.code === 35) refuses[h] = !!err;
      done();
    });
  });
  done();
}

function hostsIn(text, base) {
  var seen = {}, re = /https:\/\/[^\s"]+/gi, m;
  if (secure(base)) seen[hostOf(base)] = 1;
  while ((m = re.exec(text))) seen[hostOf(m[0])] = 1;
  return Object.keys(seen);
}

/*
 * A playlist as the player gets it: every address in full, those it cannot
 * reach replaced by ours. In a master playlist they are playlists, in a
 * channel's own its pieces.
 */
function rewrite(text, base, give) {
  var master = /^#EXT-X-STREAM-INF:/m.test(text);
  var folder = base.replace(/[?#].*$/, '').replace(/[^\/]*$/, '');
  function put(link, kind) {
    var full;
    // A plain name is by far the most common; urlLib takes a millisecond over each on Node 0.10.
    if (/^[\w-][\w.=,-]*(\?[^#]*)?$/.test(link)) full = folder + link;
    else if (/^https?:\/\//i.test(link)) full = link;
    else try { full = urlLib.resolve(base, link); } catch (e) { return link; }
    return secure(full) && refuses[hostOf(full)] !== false ? give(full, kind) : full;
  }
  return text.replace(/^\ufeff/, '').split(/\r?\n/).map(function (l) {
    var line = l.replace(/^\s+|\s+$/g, '');
    if (!line) return line;
    if (line.charAt(0) !== '#') return put(line, master ? 'm3u8' : 'ts');
    return line.replace(/(URI=")([^"]*)(")/g, function (all, a, link, b) {
      if (!link || /^(data|skd):/i.test(link)) return all;
      return a + put(link, /^#EXT-X-(MEDIA|I-FRAME-STREAM-INF):/.test(line) ? 'm3u8' : 'ts') + b;
    });
  }).join('\n');
}

// The address goes to curl on its stdin, as it may hold a login and a command line can be read by any app.
function fetchWith(bin, link, seconds, extra) {
  var child = spawn(bin, ['-sSL', '-f', '-g', '--proto', '=http,https', '--proto-redir', '=http,https', '--connect-timeout', '10',
    '--max-time', String(seconds), '-A', ua].concat(extra, ['-K', '-']), { stdio: ['pipe', 'pipe', 'ignore'] });
  child.stdin.on('error', function () {});
  child.stdin.end('url = "' + link.replace(/[\r\n]/g, '').replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"\n');
  return child;
}

// cb(the playlist, the address it came from after any redirect), or cb(null) where it is none. The child, to end it early.
function readList(bin, link, seconds, cb) {
  var chunks = [], size = 0, over = false;
  function done(body, from) {
    if (over) return;
    over = true;
    cb(body, from);
  }
  // Where a redirect led, on a last line of its own: a playlist's addresses are relative to that.
  var child = fetchWith(bin, link, seconds, ['-w', '\n%{url_effective}']);
  child.on('error', function () { done(null); });
  child.stdout.on('data', function (d) {
    if (over) return;
    size += d.length;
    if (size > MAX_PLAYLIST) {
      try { child.kill('SIGTERM'); } catch (e) {}
      return done(null);
    }
    chunks.push(d);
  });
  child.on('close', function (code) {
    var text = Buffer.concat(chunks).toString('utf8'), at = text.lastIndexOf('\n');
    var from = text.slice(at + 1), body = text.slice(0, at);
    if (code || !/^\ufeff?\s*#EXTM3U/.test(body)) return done(null);
    done(body, /^https?:/i.test(from) ? from : link);
  });
  return child;
}

/*
 * A channel in one of its sound tracks. Home used to change the track while
 * the channel played (audioTracks), which leaves LG's player to line the new
 * sound up with the picture it has buffered: reported out of step on 1080p
 * and 4K channels. Given the master playlist with the chosen track alone, the
 * player has that track from the first moment.
 */
function attribute(line, name) {
  var m = new RegExp('[:,]' + name + '=(?:"([^"]*)"|([^,]*))').exec(line);
  return m ? m[1] === undefined ? m[2] : m[1] : '';
}
function soundOf(line) {
  if (!/^#EXT-X-MEDIA:/.test(line) || attribute(line, 'TYPE') !== 'AUDIO') return null;
  return { name: attribute(line, 'NAME'), lang: attribute(line, 'LANGUAGE'), group: attribute(line, 'GROUP-ID') };
}
function linesOf(text) { return text.replace(/^\ufeff/, '').split(/\r?\n/); }
function sameSound(a, b) { return a.name === b.name && a.lang === b.lang; }

// The sound tracks a master playlist lists, each once however many groups (qualities) have it: [{ name, lang }].
function soundsIn(text) {
  var out = [];
  linesOf(text).forEach(function (l) {
    var s = soundOf(l);
    if (s && !out.some(function (o) { return sameSound(o, s); })) out.push({ name: s.name, lang: s.lang });
  });
  return out;
}

/*
 * ISO 639's three-letter codes by the two-letter one: webOS 11 lists a track
 * the playlist calls "eng" as "en". Any other code is compared as it is.
 */
var LONG_CODES = {};
('ar:ara as:asm bg:bul bn:ben bs:bos ca:cat cs:ces,cze da:dan de:deu,ger el:ell,gre en:eng es:spa et:est fa:fas,per fi:fin fr:fra,fre ' +
 'gu:guj he:heb hi:hin hr:hrv hu:hun id:ind is:isl,ice it:ita ja:jpn kn:kan ko:kor lt:lit lv:lav mk:mkd,mac ml:mal mr:mar ms:msa,may ' +
 'ne:nep nl:nld,dut no:nor or:ori pa:pan pl:pol pt:por ro:ron,rum ru:rus sk:slk,slo sl:slv sq:sqi,alb sr:srp sv:swe ta:tam te:tel ' +
 'th:tha tr:tur uk:ukr ur:urd vi:vie zh:zho,chi').split(' ').forEach(function (l) {
  var both = l.split(':');
  both[1].split(',').forEach(function (three) { LONG_CODES[three] = both[0]; });
});
// A language without its region, in two letters where it has them.
function baseLang(lang) {
  var base = lang.split('-')[0];
  return Object.prototype.hasOwnProperty.call(LONG_CODES, base) ? LONG_CODES[base] : base;
}

/*
 * The one wanted: { name, lang } as this module or the TV's player named it,
 * the closest first, or by its place (at) where the player listed as many (of)
 * as the playlist does: before a language more than one track has, and last,
 * for a player that names them its own way. -1 with none.
 */
function chooseSound(list, want) {
  var name = String(want.name || '').toLowerCase(), lang = String(want.lang || '').toLowerCase();
  var placed = want.of === list.length && want.at >= 0 && want.at < list.length ? want.at : -1;
  var tests = [
    function (s) { return name && lang && s.name === name && s.lang === lang; },
    function (s) { return name && s.name === name; },
    function (s, i) { return lang && i === placed && s.lang === lang; },
    // A track with no language is kept by its name (home-iptv.js langOf).
    function (s) { return lang && (s.lang === lang || (!s.lang && s.name === lang)); },
    function (s) { return lang && s.lang && baseLang(s.lang) === baseLang(lang); }
  ];
  var lower = list.map(function (s) { return { name: s.name.toLowerCase(), lang: s.lang.toLowerCase() }; });
  for (var t = 0; t < tests.length; t++) for (var i = 0; i < lower.length; i++) if (tests[t](lower[i], i)) return i;
  return placed;
}

/*
 * The master playlist with that sound track alone, as the default, and only
 * the qualities that have it: one of another group would play its own sound.
 * Null where no quality is left.
 */
function keepSound(text, sound) {
  var lines = linesOf(text), groups = {}, out = [], qualities = 0;
  lines.forEach(function (l) { var s = soundOf(l); if (s && sameSound(s, sound)) groups[s.group] = true; });
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i], s = soundOf(l);
    if (s) {
      if (!sameSound(s, sound)) continue;
      l = l.replace(/,(?:DEFAULT|AUTOSELECT)=(?:YES|NO)/g, '').replace(/:(?:DEFAULT|AUTOSELECT)=(?:YES|NO),/g, ':') + ',DEFAULT=YES,AUTOSELECT=YES';
    } else if (/^#EXT-X-STREAM-INF:/.test(l)) {
      if (!groups[attribute(l, 'AUDIO')]) {
        // Its address is the next line that is not a tag.
        while (i + 1 < lines.length && (!lines[i + 1] || lines[i + 1].charAt(0) === '#')) i++;
        i++;
        continue;
      }
      qualities++;
    }
    out.push(l);
  }
  return qualities ? out.join('\n') : null;
}

function hostName(link) { return urlLib.parse(String(link || '')).hostname || ''; }

/*
 * cb({ url, sounds, chosen }): the address the player opens the channel at to
 * have the sound wanted, the tracks its playlist lists and the place of that
 * one. short: a track's language in two letters, as webOS 11 lists it. For the
 * channel as it is: no sounds and its own address where the playlist has no
 * choice of track (one, or those inside the video's own pieces), which Home
 * remembers; cb(null) for none that is wanted, or a playlist that did not come.
 * through: the player is webOS 2's, which needs secure addresses given it.
 */
function pickSound(link, want, through, cb) {
  var bin = curl();
  if (!bin || !/^https?:\/\//i.test(link)) return cb(null);
  function got(body, from) {
    if (!body || (isLoopbackHost(hostName(from)) && !isLoopbackHost(hostName(link)))) return cb(null);
    var sounds = soundsIn(body), chosen = chooseSound(sounds, want);
    if (sounds.length < 2) return cb({ url: link, sounds: [], chosen: -1 });
    var kept = chosen !== -1 ? keepSound(body, sounds[chosen]) : null;
    if (!kept) return cb(null);
    cb({ url: give(link, 'm3u8', { want: sounds[chosen], through: !!through, body: kept, from: from, readAt: Date.now() }), chosen: chosen,
      sounds: sounds.map(function (s) { return { name: s.name, lang: s.lang, short: baseLang(s.lang.toLowerCase()) }; }) });
  }
  try { readList(bin, link, SOUND_S, got); } catch (e) { cb(null); }
}

function refuse(res, code) {
  if (res.headersSent) return res.end();
  res.writeHead(code, { 'Content-Length': 0, 'Cache-Control': 'no-store' });
  res.end();
}

/*
 * GET /api/iptv/hls/<n>.<kind>, asked by the TV's own player. A player that
 * goes away takes its curl with it.
 */
function serve(name, res) {
  var m = /^(\d{1,9})\.(m3u8|ts)$/.exec(String(name || '')), it = m && known[m[1]], bin = curl();
  if (!it || it.kind !== m[2]) return refuse(res, 404);
  if (!bin) return refuse(res, 502);
  // Asked for again and again while it plays: kept, however many pieces come after it.
  order.push(order.splice(order.indexOf(+m[1]), 1)[0]);
  var list = it.kind === 'm3u8', sound = it.sound, over = false, child;
  function sendList(body, base) {
    function send(handOut) {
      var out = rewrite(body, base, handOut);
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': Buffer.byteLength(out), 'Cache-Control': 'no-store' });
      res.end(out);
    }
    // A player that speaks today's TLS fetches everything else itself.
    if (sound && !sound.through) return send(function (link) { return link; });
    askHosts(hostsIn(body, base), function () { send(give); });
  }
  function answer(body, from) {
    if (over) return;
    over = true;
    if (!body) return refuse(res, 502);
    // A playlist that has lost the track since goes on as it is.
    sendList((sound && keepSound(body, sound.want)) || body, from);
  }
  if (sound && Date.now() - sound.readAt < KEEP_MS) return sendList(sound.body, sound.from);
  try { child = list ? readList(bin, it.url, PLAYLIST_S, answer) : fetchWith(bin, it.url, PIECE_S, []); } catch (e) { return refuse(res, 502); }
  function gone() {
    if (over) return;
    over = true;
    try { child.kill('SIGTERM'); } catch (e) {}
  }
  res.on('close', gone);
  if (list) return;
  child.on('error', function () { if (!over) { over = true; refuse(res, 502); } });
  child.stdout.on('data', function (d) {
    if (over) return;
    if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store' });
    if (res.write(d) === false) {
      child.stdout.pause();
      res.once('drain', function () { child.stdout.resume(); });
    }
  });
  child.on('close', function (code) {
    if (over) return;
    over = true;
    if (res.headersSent && !code) res.end(); else if (code) cut(res); else refuse(res, 502);
  });
}

// A piece that broke off must not look whole.
function cut(res) {
  if (!res.headersSent) return refuse(res, 502);
  if (res.socket) res.socket.destroy(); else res.end();
}

// cb(the address the player opens an HLS channel at): its own, or ours where the player cannot reach it.
function open(link, cb) {
  if (!secure(link)) return cb(link);
  askHosts([hostOf(link)], function () { cb(refuses[hostOf(link)] ? give(link, 'm3u8') : link); });
}

module.exports = { init: init, open: open, pickSound: pickSound, serve: serve, rewrite: rewrite, soundsIn: soundsIn, chooseSound: chooseSound, keepSound: keepSound, ROUTE: ROUTE };
