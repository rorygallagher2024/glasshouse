'use strict';
/*
 * lib/iptv-icy.js - lightweight on-demand ICY (Shoutcast/Icecast) Now Playing
 * metadata probe for internet radio streams.
 *
 * Sends a single short-lived GET with Icy-MetaData: 1, reads at most one
 * icy-metaint audio interval + its metadata block (~16 KB), parses
 * StreamTitle='Artist - Track', and aborts the socket immediately. Stations
 * that do not advertise icy-metaint (e.g. HLS) are remembered as unsupported
 * for 10 minutes so they are not probed repeatedly.
 *
 * Strict ES5: runs on node 0.10 / 0.12.
 */
var http = require('http');
var https = require('https');
var urlLib = require('url');
var util = require('./util');
var keyedRequest = require('./keyedrequest');

var CACHE_TTL_MS = 12000;
var UNSUPPORTED_TTL_MS = 10 * 60 * 1000;
var DEFAULT_TIMEOUT_MS = 4000;
var MAX_METAINT = 131072;
var MAX_HOPS = 3;

var cache = {};
var inFlight = {};
var nowFn = function () { return util.monotonicMs(); };
var timeoutMs = DEFAULT_TIMEOUT_MS;

function init(opts) {
  opts = opts || {};
  if (typeof opts.now === 'function') nowFn = opts.now;
  if (typeof opts.timeoutMs === 'number') timeoutMs = opts.timeoutMs;
}

function clearCache() {
  cache = {};
}

var TITLE_ENTITIES = { amp: '&', quot: '"', apos: '\'', lt: '<', gt: '>' };
function decodeTitle(str) {
  return String(str || '')
    // Single-pass decode (including radio stations' double-encoded numeric entities like &amp;#8217;).
    .replace(/&(?:(?:amp;)?#(?:x([0-9a-f]{1,4})|(\d{1,5}))|(amp|quot|apos|lt|gt));/gi, function (m, hex, dec, name) {
      if (name) return TITLE_ENTITIES[name.toLowerCase()];
      var code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
      return code >= 32 && code < 65536 ? String.fromCharCode(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

// What Windows-1252 has at 0x80 to 0x9f, where Latin-1 has control codes.
var WIN1252 = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f' +
  '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';

/*
 * ICY has no field for its encoding. Most stations send UTF-8, and older ones
 * Windows-1252, where a letter such as an a with an umlaut is a single byte
 * that UTF-8 refuses. Text with other UTF-8 letters in it is UTF-8 that was
 * cut short, so only the broken character goes.
 */
function metaText(buf) {
  var s = buf.toString('utf8');
  if (s.indexOf('\ufffd') < 0) return s;
  var rest = s.replace(/\ufffd/g, '');
  if (/[^\u0000-\u007f]/.test(rest)) return rest;
  return buf.toString('binary').replace(/[\u0080-\u009f]/g, function (c) { return WIN1252.charAt(c.charCodeAt(0) - 128); });
}

function parseIcyMeta(buf) {
  if (!buf || !buf.length) return { raw: '', artist: '', title: '' };
  var s = metaText(buf).replace(/\0+$/g, '').trim();
  if (!s) return { raw: '', artist: '', title: '' };
  var m = /StreamTitle='([\s\S]*?)'(?:;|$)/i.exec(s);
  if (!m) return { raw: '', artist: '', title: '' };
  var raw = decodeTitle(m[1]);
  if (!raw || raw === '-' || /^unknown$/i.test(raw)) return { raw: '', artist: '', title: '' };
  var sep = raw.indexOf(' - ');
  if (sep > 0 && sep + 3 < raw.length) {
    var artist = raw.slice(0, sep).trim();
    var title = raw.slice(sep + 3).trim();
    if (artist && title) return { raw: raw, artist: artist, title: title };
  }
  return { raw: raw, artist: '', title: raw };
}

// A provider's address carries its login as user@, in the query or as folders (/live/user/password/1).
function mayHoldLogin(link) {
  var u = urlLib.parse(link);
  return !!(u.auth || u.search) || String(u.pathname || '').split('/').filter(Boolean).length > 2;
}

// isPublic: a station from the public directory, whose address holds no login whatever its form.
function probe(url, cb, isPublic) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || /\.m3u8(\?|$)/i.test(url)) {
    return cb({ ok: true, supported: false, raw: '', artist: '', title: '', bitrate: 0 });
  }
  var now = nowFn();
  var hit = Object.prototype.hasOwnProperty.call(cache, url) ? cache[url] : null;
  if (hit) {
    var ttl = hit.data.supported ? CACHE_TTL_MS : UNSUPPORTED_TTL_MS;
    if (now - hit.at < ttl) return cb(hit.data);
  }
  if (Object.prototype.hasOwnProperty.call(inFlight, url)) {
    inFlight[url].push(cb);
    return;
  }
  inFlight[url] = [cb];

  function finish(data, save) {
    if (save !== false) cache[url] = { at: nowFn(), data: data };
    var waiters = inFlight[url] || [];
    delete inFlight[url];
    for (var i = 0; i < waiters.length; i++) waiters[i](data);
  }

  function requestHop(link, hops, ca) {
    var u = urlLib.parse(link);
    var lib = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null;
    if (!lib || !u.hostname) {
      return finish({ ok: true, supported: false, raw: '', artist: '', title: '', bitrate: 0 }, false);
    }
    var settled = false;
    var req = null;
    var timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      try { if (req) req.abort(); } catch (e) {}
      finish({ ok: true, supported: false, raw: '', artist: '', title: '', bitrate: 0 }, false);
    }, timeoutMs);
    if (timer.unref) timer.unref();

    function stop(data, save) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { if (req) req.abort(); } catch (e) {}
      finish(data, save);
    }

    var opts = {
      hostname: u.hostname,
      port: u.port || (lib === https ? 443 : 80),
      path: u.path || '/',
      method: 'GET',
      agent: false,
      headers: {
        'Icy-MetaData': '1',
        'User-Agent': 'Glasshouse',
        'Connection': 'close'
      }
    };
    if (lib === https) {
      opts.servername = u.hostname;
      // The older Node of webOS 2 to 5 lacks many of today's roots. A public station's
      // address holds nothing, so there it is asked without the check; one that may hold a
      // provider's login only with it, once more with Glasshouse's own roots if refused.
      if (ca) opts.ca = ca;
      else if (parseInt(process.versions.node, 10) < 12 && (isPublic || !mayHoldLogin(link))) opts.rejectUnauthorized = false;
    }

    req = lib.request(opts, function (res) {
      if (settled) { res.resume(); return; }
      var loc = res.headers && res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc && hops < MAX_HOPS) {
        settled = true;
        clearTimeout(timer);
        res.resume();
        return requestHop(urlLib.resolve(link, String(loc)), hops + 1);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return stop({ ok: true, supported: false, raw: '', artist: '', title: '', bitrate: 0 }, false);
      }
      var br = parseInt(String(res.headers['icy-br'] || ''), 10);
      if (isNaN(br) || br < 0 || br > 10000) br = 0;
      var metaint = parseInt(String(res.headers['icy-metaint'] || ''), 10);
      if (isNaN(metaint) || metaint <= 0 || metaint > MAX_METAINT) {
        res.resume();
        return stop({ ok: true, supported: false, raw: '', artist: '', title: '', bitrate: br }, true);
      }

      var skipped = 0;
      var metaNeed = -1;
      var metaChunks = [];
      var metaGot = 0;

      res.on('data', function (chunk) {
        if (settled || !chunk || !chunk.length) return;
        var off = 0;
        if (skipped < metaint) {
          var take = Math.min(chunk.length, metaint - skipped);
          skipped += take;
          off += take;
          if (off >= chunk.length) return;
        }
        if (metaNeed === -1) {
          metaNeed = chunk[off] * 16;
          off += 1;
          if (metaNeed === 0) {
            return stop({ ok: true, supported: true, raw: '', artist: '', title: '', bitrate: br }, true);
          }
          if (off >= chunk.length) return;
        }
        var want = Math.min(chunk.length - off, metaNeed - metaGot);
        if (want > 0) {
          metaChunks.push(chunk.slice(off, off + want));
          metaGot += want;
        }
        if (metaGot >= metaNeed) {
          var parsed = parseIcyMeta(Buffer.concat(metaChunks, metaNeed));
          return stop({
            ok: true,
            supported: true,
            raw: parsed.raw,
            artist: parsed.artist,
            title: parsed.title,
            bitrate: br
          }, true);
        }
      });
      res.on('end', function () {
        stop({ ok: true, supported: true, raw: '', artist: '', title: '', bitrate: br }, false);
      });
      res.on('error', function () {
        stop({ ok: true, supported: false, raw: '', artist: '', title: '', bitrate: br }, false);
      });
    });

    req.on('error', function (e) {
      var roots = !settled && !ca && lib === https && keyedRequest.certificateRefused(e) && keyedRequest.bundledRoots();
      if (roots) {
        settled = true;
        clearTimeout(timer);
        return requestHop(link, hops, roots);
      }
      stop({ ok: true, supported: false, raw: '', artist: '', title: '', bitrate: 0 }, false);
    });
    req.end();
  }

  requestHop(url, 0);
}

module.exports = {
  init: init,
  clearCache: clearCache,
  parseIcyMeta: parseIcyMeta,
  probe: probe
};
