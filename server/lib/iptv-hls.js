/*
 * lib/iptv-hls.js - an HLS channel on a secure address, for the player of
 * webOS 2.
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
var execFile = require('./children').execFile;

var ROUTE = '/api/iptv/hls/';
// The longest programme from an archive is 6 hours: 3600 pieces of 6 s.
var MAX_KNOWN = 5000;
var MAX_PLAYLIST = 1024 * 1024;
var PLAYLIST_S = 15;
var PIECE_S = 60;
var ASK_S = 5;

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

// Our address for one of the provider's. kind: 'm3u8' or 'ts' (any piece, key or map).
function give(link, kind) {
  var at = kind + ' ' + link;
  if (!numbers[at]) {
    numbers[at] = ++last;
    known[last] = { url: link, kind: kind };
    order.push(last);
    while (order.length > MAX_KNOWN) {
      var old = order.shift();
      delete numbers[known[old].kind + ' ' + known[old].url];
      delete known[old];
    }
  }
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
  var list = it.kind === 'm3u8', child;
  // Where a redirect led, on a last line of its own: a playlist's addresses are relative to that.
  try { child = fetchWith(bin, it.url, list ? PLAYLIST_S : PIECE_S, list ? ['-w', '\n%{url_effective}'] : []); } catch (e) { return refuse(res, 502); }
  var over = false, chunks = [], size = 0;
  function gone() {
    if (over) return;
    over = true;
    try { child.kill('SIGTERM'); } catch (e) {}
  }
  res.on('close', gone);
  child.on('error', function () { if (!over) { over = true; refuse(res, 502); } });
  child.stdout.on('data', function (d) {
    if (over) return;
    if (list) {
      size += d.length;
      if (size > MAX_PLAYLIST) { gone(); return refuse(res, 502); }
      chunks.push(d);
      return;
    }
    if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store' });
    if (res.write(d) === false) {
      child.stdout.pause();
      res.once('drain', function () { child.stdout.resume(); });
    }
  });
  child.on('close', function (code) {
    if (over) return;
    over = true;
    if (!list) return res.headersSent && !code ? res.end() : code ? cut(res) : refuse(res, 502);
    var text = Buffer.concat(chunks).toString('utf8'), at = text.lastIndexOf('\n');
    var from = text.slice(at + 1), body = text.slice(0, at);
    if (code || !/^\ufeff?\s*#EXTM3U/.test(body)) return refuse(res, 502);
    var base = /^https?:/i.test(from) ? from : it.url;
    askHosts(hostsIn(body, base), function () {
      var out = rewrite(body, base, give);
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': Buffer.byteLength(out), 'Cache-Control': 'no-store' });
      res.end(out);
    });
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

module.exports = { init: init, open: open, serve: serve, rewrite: rewrite, ROUTE: ROUTE };
