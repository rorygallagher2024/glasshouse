/*
 * lib/iptv-parse.js - the readers for an owner's IPTV provider: M3U
 * playlists, Xtream JSON and XMLTV guides, and the rules that carry a
 * channel's key from one refresh to the next
 *
 * Used only by lib/iptv-worker.js, in a worker process: nothing here runs in
 * the server, which never reads provider data (PLANIPTV.md). Each reader is
 * fed the download a chunk at a time and keeps only what it must, so a
 * playlist of tens of MB or a guide of 200 MB passes through in bounded
 * memory.
 *
 * Strict ES5: runs on node 0.12.
 */
var crypto = require('crypto');
var toBuffer = require('./util').toBuffer;
/** @type {typeof import('./iptv-drm') | null} */
var drmMod = null;
function getDrm() {
  if (!drmMod) drmMod = require('./iptv-drm');
  return drmMod;
}
/** @type {typeof import('./iptv-catchup') | null} */
var catchupMod = null;
function getCatchup() {
  if (!catchupMod) catchupMod = require('./iptv-catchup');
  return catchupMod;
}

// ---------------------------------------------------------------- limits

var LIMITS = {
  // One M3U entry, #EXTINF to its URL; past it the playlist is not one.
  entryBytes: 64 * 1024,
  entries: 500000,
  // One XMLTV element, <programme> to </programme>.
  elementBytes: 2 * 1024 * 1024,
  // One element of Xtream's JSON arrays.
  jsonElementBytes: 64 * 1024
};

function LimitError(code) {
  var e = new Error(code);
  /** @type {any} */ (e).code = code;
  return e;
}

// ---------------------------------------------------------------- text

/*
 * Lines from a stream of chunks, a partial last line kept for the next.
 * CRLF and a leading BOM are taken off. A line longer than maxLine fails
 * with limit-entry rather than growing without end.
 */
function LineSplitter(onLine, maxLine) {
  this.rest = '';
  this.first = true;
  this.onLine = onLine;
  this.maxLine = maxLine || LIMITS.entryBytes;
}
LineSplitter.prototype.push = function (text) {
  var s = this.rest + text;
  if (this.first && s.length) {
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    this.first = false;
  }
  var start = 0, i;
  while ((i = s.indexOf('\n', start)) !== -1) {
    var line = s.slice(start, i);
    if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
    this.onLine(line);
    start = i + 1;
  }
  this.rest = s.slice(start);
  if (this.rest.length > this.maxLine) throw LimitError('limit-entry');
};
LineSplitter.prototype.end = function () {
  var line = this.rest;
  this.rest = '';
  if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
  if (line) this.onLine(line);
};

function clip(s, n) {
  s = String(s || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').replace(/^ | $/g, '');
  return s.length > n ? s.slice(0, n - 1) + '\u2026' : s;
}

// Safe in a tab-separated line.
function cell(s, n) { return clip(s, n || 200).replace(/\t/g, ' '); }

// ---------------------------------------------------------------- M3U

/*
 * #EXTINF:-1 tvg-id="x" group-title="A, B",Name, with commas
 * The duration, then attributes, then the name after the first comma that
 * is not inside quotes (as Kodi's PVR IPTV Simple Client reads it).
 */
function parseExtinf(line) {
  var body = line.slice(line.indexOf(':') + 1);
  var quote = false, comma = -1;
  for (var i = 0; i < body.length; i++) {
    var c = body.charAt(i);
    if (c === '"') quote = !quote;
    else if (c === ',' && !quote) { comma = i; break; }
  }
  var head = comma === -1 ? body : body.slice(0, comma);
  var name = comma === -1 ? '' : body.slice(comma + 1);
  return { attrs: parseAttrs(head), name: name.replace(/^\s+|\s+$/g, '') };
}

// key="value" pairs, keys lower-cased; unquoted values run to the next space.
function parseAttrs(s) {
  var out = {}, re = /([A-Za-z0-9_\-]+)=("([^"]*)"|[^\s"]*)/g, m;
  while ((m = re.exec(s))) out[m[1].toLowerCase()] = m[3] !== undefined ? m[3] : m[2];
  return out;
}

// A radio station, as playlists mark one: Kodi's radio="true", or tvg-type="radio".
function isRadio(attrs) {
  return /^(true|1|yes)$/i.test(attrs.radio || '') || /^radio$/i.test(attrs['tvg-type'] || '');
}

function isExplicitNotRadio(attrs) {
  return /^(false|0|no)$/i.test(attrs.radio || '');
}

var AUDIO_EXT = /\.(mp3|aac|aacp|ogg|oga|opus|flac|m4a|pls|wav)(\?|$)/i;
var RADIO_GROUP = /\bradio\b/i;
var RADIO_NAME = /(?:^|[\s\-_\/(])radio(?:\b|\d)/i;
var RADIO_ID = /radio/i;
var RADIO_TV_NAME = /\b(tv|television|vision|video)\b/i;
var RADIO_TV_ID = /tv\./i;

// Fallback radio detection for playlists that omit radio="true" / tvg-type="radio"
// (such as Free-TV UK's BBC Radio entries).
function detectRadio(e) {
  if (e.radio) return true;
  if (e.notRadio) return false;
  if (AUDIO_EXT.test(e.url || '')) return true;
  var name = e.name || '';
  var tvgId = e.tvgId || '';
  if (RADIO_TV_NAME.test(name) || RADIO_TV_ID.test(tvgId)) return false;
  if (RADIO_GROUP.test(e.group || '')) return true;
  if (RADIO_NAME.test(name) || RADIO_ID.test(tvgId)) return true;
  return false;
}

var NOT_LIVE = /\/(movie|movies|series)\//i;
var NOT_LIVE_EXT = /\.(mp4|mkv|avi|mov|wmv|m4v)(\?|$)/i;

/*
 * An M3U reader. onEntry gets { name, group, tvgId, tvgName, logo, number,
 * shift, url, headers, drm, dash, catchup, archive, radio }; radio marks a radio station; headers and drm mark channels a <video> cannot
 * play (it sends no User-Agent or Referer of its own, and only DASH has a
 * licence path here). dash: a DASH channel's Kodi DRM and manifest type, as
 * JSON (lib/iptv-drm), where it has either. Films and series in the live list
 * are left out. Header guide links go to onGuide.
 */
function M3uReader(onEntry, onGuide) {
  var self = this;
  this.count = 0;
  this.seenHeader = false;
  this.dropped = 0;
  // The link is one stream's own HLS playlist, whose lines are its pieces or qualities and not channels.
  this.stream = false;
  this.pending = null;
  // Kodi properties seen before an entry's #EXTINF, which some playlists put first.
  this.props = null;
  this.headersAhead = false;
  // The #EXTM3U line's catch-up attributes, every channel's defaults (lib/iptv-catchup).
  this.catchupHeader = null;
  this.onEntry = onEntry;
  this.onGuide = onGuide || function () {};
  this.lines = new LineSplitter(function (line) { self.line(line); });
}
M3uReader.prototype.push = function (text) { this.lines.push(text); };
M3uReader.prototype.end = function () { this.lines.end(); };
M3uReader.prototype.line = function (line) {
  var t = line.replace(/^\s+|\s+$/g, '');
  if (!t || this.stream) return;
  if (!this.count && !this.pending && /^#EXT-X-(TARGETDURATION|MEDIA-SEQUENCE|STREAM-INF):/i.test(t)) {
    this.stream = true;
    return;
  }
  if (/^#EXTM3U/i.test(t)) {
    this.seenHeader = true;
    var a = parseAttrs(t.slice(7));
    this.catchupHeader = getCatchup().headerOf(a);
    var guides = [a['url-tvg'], a['x-tvg-url'], a['tvg-url']].filter(Boolean).join(',');
    if (guides) {
      var self = this;
      guides.split(',').forEach(function (u) {
        u = u.replace(/^\s+|\s+$/g, '');
        if (u) self.onGuide(u);
      });
    }
    return;
  }
  if (/^#EXTINF/i.test(t)) {
    var p = parseExtinf(t);
    this.pending = {
      name: p.name || p.attrs['tvg-name'] || '',
      group: p.attrs['group-title'] || '',
      tvgId: p.attrs['tvg-id'] || '',
      tvgName: p.attrs['tvg-name'] || '',
      fallback: p.attrs['glasshouse-fallback'] || '',
      logo: p.attrs['tvg-logo'] || p.attrs.logo || '',
      number: p.attrs['tvg-chno'] || p.attrs['channel-number'] || p.attrs['tvg-num'] || '',
      shift: parseFloat(p.attrs['tvg-shift']) || 0,
      headers: !!this.headersAhead,
      drm: false,
      radio: isRadio(p.attrs),
      notRadio: isExplicitNotRadio(p.attrs),
      props: this.props,
      attrs: p.attrs
    };
    this.props = null;
    this.headersAhead = false;
    return;
  }
  if (/^#EXTGRP:/i.test(t)) {
    if (this.pending && !this.pending.group) this.pending.group = t.slice(8).replace(/^\s+/, '');
    return;
  }
  if (/^#EXTVLCOPT:/i.test(t)) {
    if (this.pending && /http-(user-agent|referrer|referer|origin|header)/i.test(t)) this.pending.headers = true;
    return;
  }
  if (/^#KODIPROP:/i.test(t)) {
    var to = this.pending ? (this.pending.props = this.pending.props || {}) : (this.props = this.props || {});
    getDrm().addProp(to, t);
    // Any licence setting lib/iptv-drm does not read stays as before: protected, by a system this TV cannot play.
    if (/license_(key|type)|drm/i.test(t)) to.drmish = true;
    // Before #EXTINF as after it, as the DRM properties are.
    if (/stream_headers|manifest_headers/i.test(t)) { if (this.pending) this.pending.headers = true; else this.headersAhead = true; }
    return;
  }
  if (t.charAt(0) === '#') return;
  // A URL line: the entry it ends, or a bare URL with no #EXTINF.
  /** @type {any} */
  var e = this.pending || { name: '', group: '', tvgId: '', tvgName: '', logo: '', number: '', shift: 0, archive: 0, headers: !!this.headersAhead, drm: false, radio: false, notRadio: false, props: this.props };
  this.pending = null;
  this.props = null;
  this.headersAhead = false;
  var url = t;
  var bar = url.indexOf('|');
  if (bar !== -1) {
    // Kodi's url|User-Agent=...&Referer=...
    if (/user-agent|referer|referrer|origin|cookie/i.test(url.slice(bar))) e.headers = true;
    url = url.slice(0, bar);
  }
  if (!/^(https?|rtmp|rtsp|udp|rtp|mms):\/\//i.test(url)) { this.dropped++; return; }
  if (NOT_LIVE.test(url) || NOT_LIVE_EXT.test(url)) { this.dropped++; return; }
  if (!/^https?:\/\//i.test(url)) e.unsupported = true;
  // Webpage links (e.g. YouTube live pages in public M3U lists) are HTML, not playable streams.
  else if (/^https?:\/\/(?:[^\/]+\.)?(?:youtube\.com|youtu\.be|twitch\.tv|dailymotion\.com|vimeo\.com)(?:\/|$)/i.test(url)) e.unsupported = true;
  e.url = url;
  // Nothing of the URL becomes a name: its path can be the account's token.
  if (++this.count > LIMITS.entries) throw LimitError('limit-entries');
  if (!e.name) e.name = e.tvgName || 'Channel ' + (e.number || this.count);
  if (detectRadio(e)) e.radio = true;
  dashOf(e, url);
  catchupOf(e, url, this.catchupHeader);
  // Only explicit, independent HTTPS HLS links. Never copy login or headers from the primary.
  if (!e.fallback || e.radio || e.headers || e.drm || e.unsupported || e.fallback === url ||
      !/\.m3u8(?:\?|$)/i.test(url) || !safeDerivedUrl(e.fallback) ||
      !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\/[^?#]+\.m3u8(?:\?[^#]*)?$/i.test(e.fallback) ||
      /[\\|\x00-\x1f\x7f]/.test(e.fallback) || NOT_LIVE.test(e.fallback)) delete e.fallback;
  delete e.notRadio;
  this.onEntry(e);
};

/*
 * A channel's catch-up from its playlist (lib/iptv-catchup): e.catchup, JSON
 * kept as private as its link, as a template can carry the account's token;
 * e.archive its days, for the guide; e.catchupOwn where the #EXTINF names it
 * itself, which ends the header's for channels that do not (the worker).
 */
function catchupOf(e, url, header) {
  var attrs = e.attrs || {};
  delete e.attrs;
  if (e.drm || e.headers || e.unsupported || e.radio) return;
  var conf = getCatchup().fromAttrs(attrs, header, url);
  if (!conf) return;
  e.catchup = JSON.stringify(conf);
  e.archive = getCatchup().daysOf(conf);
  if (getCatchup().hasOwn(attrs)) e.catchupOwn = true;
}

/*
 * A DASH channel's DRM from its Kodi properties: e.dash, JSON for its play
 * link (lib/iptv-drm), where the TV can play it; e.drm where it cannot, as
 * for any licence setting on a stream that is not DASH (HLS, MPEG-TS). One
 * with no type of its own (an extensionless address) is taken as DASH, as
 * Kodi's inputstream.adaptive does.
 */
function dashOf(e, url) {
  var props = e.props, conf = props ? getDrm().fromProps(props) : null;
  delete e.props;
  var dash = getDrm().isDash(url, props);
  if (!conf) {
    if (props && props.drmish) e.drm = true;
    else if (dash && !/\.mpd(?:[?#]|$)/i.test(url)) e.dash = '{"mpd":1}';
    return;
  }
  // Widevine has no licence address in the stream, as PlayReady and ClearKey can: none set, none to ask.
  if (conf.drm === 'unsupported' || (conf.drm === 'widevine' && !conf.license) || getDrm().isHls(url, props) ||
      (!dash && /\.(ts|mp4|mkv|flv|aac|mp3)(?:[?#]|$)/i.test(url))) {
    e.drm = true;
    return;
  }
  if (dash && !/\.mpd(?:[?#]|$)/i.test(url)) conf.mpd = 1;
  e.dash = JSON.stringify(conf);
}


// ---------------------------------------------------------------- JSON arrays

/*
 * The elements of a top-level JSON array, one at a time, without holding
 * the array: Xtream's get_live_streams runs to tens of MB on a big panel.
 * Each element is parsed on its own and handed to onElement; one larger
 * than jsonElementBytes fails with limit-entry. A document that is not an
 * array (an error object, an HTML page) is collected, up to 64 KB, for
 * notArray().
 */
function JsonArrayReader(onElement) {
  this.onElement = onElement;
  this.depth = 0;
  this.inString = false;
  this.escape = false;
  this.buf = '';
  this.collecting = false;
  this.started = false;
  this.other = '';
  this.count = 0;
}
JsonArrayReader.prototype.push = function (text) {
  // An element is cut out of the chunk whole where it can be, not built a
  // character at a time: the reader sees every byte of a 30 MB answer.
  var start = this.collecting ? 0 : -1;
  for (var i = 0; i < text.length; i++) {
    var c = text.charCodeAt(i);
    if (!this.started) {
      if (c === 91) { this.started = true; this.depth = 1; continue; }
      if ((c > 32 || this.other) && this.other.length < 65536) this.other += text.charAt(i);
      continue;
    }
    if (this.depth === 0) continue;
    if (this.collecting) {
      if (this.inString) {
        if (this.escape) this.escape = false;
        else if (c === 92) this.escape = true;
        else if (c === 34) {
          this.inString = false;
          if (this.depth === 1) { this.finish(text, start, i); start = -1; }
        }
        continue;
      }
      if (c === 34) this.inString = true;
      else if (c === 123 || c === 91) this.depth++;
      else if (c === 125 || c === 93) {
        this.depth--;
        if (this.depth === 1) { this.finish(text, start, i); start = -1; }
      }
      continue;
    }
    // Between elements, at depth 1.
    if (c === 123 || c === 91) { this.collecting = true; this.buf = ''; start = i; this.depth = 2; }
    else if (c === 93) this.depth = 0;
    else if (c === 34) { this.collecting = true; this.buf = ''; start = i; this.inString = true; this.depth = 1; }
  }
  if (this.collecting && start !== -1) {
    this.buf += text.slice(start);
    if (this.buf.length > LIMITS.jsonElementBytes) throw LimitError('limit-entry');
  }
};
JsonArrayReader.prototype.finish = function (text, start, end) {
  this.buf += text.slice(start, end + 1);
  if (this.buf.length > LIMITS.jsonElementBytes) throw LimitError('limit-entry');
  this.emit();
};
// A body that ends inside the array was cut off, however its HTTP framing looked.
JsonArrayReader.prototype.end = function () {
  if (this.started && (this.depth !== 0 || this.collecting)) throw LimitError('truncated');
};
JsonArrayReader.prototype.emit = function () {
  var text = this.buf;
  this.buf = '';
  this.collecting = false;
  var v = null;
  // A malformed record is a malformed list: none of it is published.
  try { v = JSON.parse(text); } catch (e) { throw LimitError('format'); }
  if (++this.count > LIMITS.entries) throw LimitError('limit-entries');
  this.onElement(v);
};
JsonArrayReader.prototype.notArray = function () {
  if (this.started) return null;
  try { return JSON.parse(this.other); } catch (e) { return undefined; }
};

// ---------------------------------------------------------------- Xtream

/*
 * A panel's login answer: refused unless user_info.auth is 1 and the
 * account is Active, whatever the HTTP status said (panels answer a wrong
 * password with 200).
 */
function xtreamAccount(doc) {
  var u = doc && typeof doc === 'object' && doc.user_info;
  if (!u || typeof u !== 'object') return { ok: false, code: 'format' };
  if (+u.auth !== 1) return { ok: false, code: 'login' };
  var status = String(u.status || '');
  if (status && status !== 'Active') return { ok: false, code: 'login', status: status.slice(0, 20) };
  var formats = Object.prototype.toString.call(u.allowed_output_formats) === '[object Array]' ? u.allowed_output_formats : [];
  var exp = parseInt(u.exp_date, 10);
  return {
    ok: true,
    expires: exp > 0 ? exp * 1000 : null,
    maxConnections: parseInt(u.max_connections, 10) || null,
    activeConnections: parseInt(u.active_cons, 10) || 0,
    trial: String(u.is_trial) === '1',
    formats: formats.map(String).filter(function (f) { return /^(m3u8|ts|rtmp)$/.test(f); }),
    utcOffset: xtreamUtcOffset(doc.server_info)
  };
}

/*
 * The panel's clock against UTC, in minutes, from its own time and timestamp:
 * an archive address names its start in the panel's local time. null when
 * the panel does not say. Rounded to the quarter hour, as time zones are.
 */
function xtreamUtcOffset(si) {
  if (!si || typeof si !== 'object') return null;
  var ts = parseInt(si.timestamp_now, 10);
  var m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)(?::(\d\d))?$/.exec(String(si.time_now || ''));
  if (!(ts > 0) || !m) return null;
  var local = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  var off = Math.round((local - ts * 1000) / 900000) * 15;
  return Math.abs(off) <= 14 * 60 ? off : null;
}

/*
 * A programme from a channel's archive (catch-up), as an Xtream panel serves
 * it: /timeshift/user/pass/minutes/YYYY-MM-DD:HH-MM/stream.ext, the start in
 * the panel's local time. Minutes are the address's smallest step.
 */
function xtreamArchiveUrl(server, user, pass, streamId, startMs, minutes, utcOffset, ext) {
  var d = new Date(startMs + (utcOffset || 0) * 60000);
  var two = function (n) { return (n < 10 ? '0' : '') + n; };
  var at = d.getUTCFullYear() + '-' + two(d.getUTCMonth() + 1) + '-' + two(d.getUTCDate()) + ':' + two(d.getUTCHours()) + '-' + two(d.getUTCMinutes());
  return String(server).replace(/\/+$/, '') + '/timeshift/' + encodeURIComponent(user) + '/' + encodeURIComponent(pass) + '/' +
    Math.max(1, Math.ceil(minutes)) + '/' + at + '/' + streamId + '.' + (ext === 'ts' ? 'ts' : 'm3u8');
}

// The output a <video> can take: HLS where the panel allows it.
function xtreamExtension(formats) {
  if (!formats || !formats.length || formats.indexOf('m3u8') !== -1) return 'm3u8';
  return formats.indexOf('ts') !== -1 ? 'ts' : 'm3u8';
}

/*
 * Short EPG titles are base64 on some panels and plain on others. Decoded
 * only when the text is valid base64 and decodes to valid UTF-8 that reads
 * as text.
 */
function maybeBase64(s) {
  s = String(s || '');
  var t = s.replace(/\s+/g, '');
  if (t.length < 4 || t.length % 4 !== 0 || !/^[A-Za-z0-9+\/]+={0,2}$/.test(t)) return s;
  var buf;
  try { buf = toBuffer(t, 'base64'); } catch (e) { return s; }
  var out = buf.toString('utf8');
  if (out.indexOf('\ufffd') !== -1) return s;
  if (/[\u0000-\u0008\u000e-\u001f]/.test(out)) return s;
  return out;
}

// ---------------------------------------------------------------- XMLTV

var ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };

/*
 * Only the five predefined entities and numeric ones. Anything else is left
 * as written: there is no DTD and nothing is fetched.
 */
function unescapeXml(s) {
  return String(s).replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,8});/g, function (m, e) {
    if (e.charAt(0) === '#') {
      var n = e.charAt(1) === 'x' || e.charAt(1) === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!(n > 0 && n <= 0x10ffff) || (n >= 0xd800 && n <= 0xdfff)) return m;
      if (n < 0x10000) return String.fromCharCode(n);
      n -= 0x10000;
      return String.fromCharCode(0xd800 + (n >> 10), 0xdc00 + (n & 0x3ff));
    }
    return ENTITIES.hasOwnProperty(e) ? ENTITIES[e] : m;
  });
}

function stripTags(s) {
  var prev;
  do {
    prev = s;
    s = s.replace(/<[^>]*>/g, '');
  } while (s !== prev);
  return s;
}

// An element's text: CDATA as written, the rest unescaped, tags dropped.
function xmlText(s) {
  if (s.indexOf('<') === -1) return s.indexOf('&') === -1 ? s : unescapeXml(s);
  var out = '', re = /<!\[CDATA\[([\s\S]*?)\]\]>/g, last = 0, m;
  while ((m = re.exec(s))) {
    out += unescapeXml(stripTags(s.slice(last, m.index))) + m[1];
    last = re.lastIndex;
  }
  return out + unescapeXml(stripTags(s.slice(last)));
}

function xmlAttrs(tag) {
  var out = {}, re = /([A-Za-z_][\w\-.:]*)\s*=\s*("([^"]*)"|'([^']*)')/g, m;
  while ((m = re.exec(tag))) out[m[1]] = unescapeXml(m[3] !== undefined ? m[3] : m[4]);
  return out;
}

// The first child element named name, its text, preferring lang when given.
var CHILD_RE = {};
function childText(body, name, lang) {
  var re = CHILD_RE[name] = CHILD_RE[name] || new RegExp('<' + name + '(\\s[^>]*)?>([\\s\\S]*?)</' + name + '\\s*>', 'g'), m, first = null;
  re.lastIndex = 0;
  while ((m = re.exec(body))) {
    var text = xmlText(m[2]);
    if (first === null) first = text;
    if (!lang) break;
    var a = xmlAttrs(m[1] || '');
    if (a.lang && a.lang.toLowerCase().indexOf(lang) === 0) return text;
  }
  return first;
}

/*
 * XMLTV's times: YYYYMMDDHHMMSS with an offset (+0100) or none, which is
 * UTC; and the shortened forms YYYYMMDDHHMM, YYYYMMDDHH and YYYYMMDD.
 * Returns ms since the epoch, or null.
 */
function xmltvTime(v) {
  var m = /^\s*(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?\s*([+\-]\d{2}:?\d{2}|Z|UTC|GMT)?/.exec(String(v || ''));
  if (!m) return null;
  var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (isNaN(t)) return null;
  var off = m[7];
  if (off && /^[+\-]/.test(off)) {
    var d = off.replace(':', '');
    var mins = (+d.slice(1, 3)) * 60 + (+d.slice(3, 5));
    t -= (d.charAt(0) === '-' ? -1 : 1) * mins * 60000;
  }
  return t;
}

/*
 * An XMLTV reader that hands on <channel> and <programme> elements one at a
 * time. Everything else (the DOCTYPE, comments, the <tv> wrapper) is passed
 * over unread. An element larger than elementBytes fails with limit-entry.
 */
// wants(channel id), where given: a programme it says no to is counted, and its text not read.
function XmltvReader(onChannel, onProgramme, wants, allowLoopback) {
  this.wants = wants || null;
  this.allowLoopback = !!allowLoopback;
  this.buf = '';
  this.onChannel = onChannel;
  this.onProgramme = onProgramme;
  this.channels = 0;
  this.programmes = 0;
  this.closed = false;
  // The last scan stopped inside an element still to come.
  this.unfinished = false;
}
XmltvReader.prototype.push = function (text) {
  this.buf += text;
  this.scan(false);
};
// A guide that stops before </tv> was cut off, and one with no <tv> is not a guide.
XmltvReader.prototype.end = function () {
  this.scan(true);
  this.buf = '';
  if (this.unfinished || !this.closed) throw LimitError(this.channels || this.programmes ? 'truncated' : 'format');
};

/*
 * </tv> between elements, not inside one (a CDATA title can hold the text)
 * nor a comment: the guide's real end.
 */
XmltvReader.prototype.noteClose = function (between) {
  if (this.closed) return;
  var r = between, prev;
  do {
    prev = r;
    r = r.replace(/<!--[\s\S]*?-->/g, '');
  } while (r !== prev);
  var close = r.search(/<\/tv\s*>/);
  if (close === -1) return;
  var open = r.search(/<(programme|channel)[\s>\/]/);
  if (open === -1 || open > close) this.closed = true;
};
XmltvReader.prototype.scan = function (final) {
  var s = this.buf, pos = 0, ch = -2, pr = -2;
  this.unfinished = false;
  for (;;) {
    // Looked for again only once passed: a guide has its channels first, and each programme searched the rest for one more.
    if (ch !== -1 && ch < pos) ch = s.indexOf('<channel', pos);
    if (pr !== -1 && pr < pos) pr = s.indexOf('<programme', pos);
    var at = ch === -1 ? pr : pr === -1 ? ch : Math.min(ch, pr);
    this.noteClose(s.slice(pos, at === -1 ? s.length : at));
    if (at === -1) {
      // Keep enough of the tail for a start tag split across chunks.
      pos = Math.max(pos, s.length - 12);
      break;
    }
    var name = at === pr ? 'programme' : 'channel';
    var next = s.charAt(at + name.length + 1);
    if (next && !/[\s>\/]/.test(next)) { pos = at + 1; continue; }
    var tagEnd = s.indexOf('>', at);
    if (tagEnd === -1) { pos = at; this.unfinished = true; if (s.length - at > LIMITS.elementBytes) throw LimitError('limit-entry'); break; }
    var openTag = s.slice(at, tagEnd + 1);
    var end, body;
    if (/\/\s*>$/.test(openTag)) { end = tagEnd + 1; body = ''; }
    else {
      var close = s.indexOf('</' + name, tagEnd);
      if (close === -1) {
        pos = at;
        this.unfinished = true;
        if (s.length - at > LIMITS.elementBytes) throw LimitError('limit-entry');
        break;
      }
      var closeEnd = s.indexOf('>', close);
      if (closeEnd === -1) { pos = at; this.unfinished = true; break; }
      body = s.slice(tagEnd + 1, close);
      end = closeEnd + 1;
    }
    if (end - at > LIMITS.elementBytes) throw LimitError('limit-entry');
    var attrs = xmlAttrs(openTag);
    if (name === 'channel') {
      this.channels++;
      var names = [], re = /<display-name(\s[^>]*)?>([\s\S]*?)<\/display-name\s*>/g, m;
      while ((m = re.exec(body)) && names.length < 8) names.push(xmlText(m[2]).replace(/^\s+|\s+$/g, ''));
      var channel = { id: attrs.id || '', names: names };
      var icon = /<icon\s[^>]*>/i.exec(body);
      if (icon) {
        var src = xmlAttrs(icon[0]).src;
        if (safeDerivedUrl(src, this.allowLoopback)) channel.icon = src;
      }
      this.onChannel(channel);
    } else {
      this.programmes++;
      if (!this.wants || this.wants(attrs.channel || '')) this.onProgramme({
        channel: attrs.channel || '',
        start: xmltvTime(attrs.start),
        stop: xmltvTime(attrs.stop),
        title: childText(body, 'title', 'en') || '',
        sub: childText(body, 'sub-title', 'en') || '',
        desc: childText(body, 'desc', 'en') || ''
      });
    }
    pos = end;
  }
  this.buf = final ? '' : s.slice(pos);
};

// Ids and names compared loosely: case, spaces, dots and "HD" set aside.
/*
 * Search's own folding: lower case, accents off, so "malmo" finds "Malmö FF"
 * and "Malmö" finds "MALMO".
 */
var FOLD = { a: /[\u00e0-\u00e5]/g, e: /[\u00e8-\u00eb]/g, i: /[\u00ec-\u00ef]/g, o: /[\u00f2-\u00f6\u00f8]/g, u: /[\u00f9-\u00fc]/g,
  c: /\u00e7/g, n: /\u00f1/g, y: /[\u00fd\u00ff]/g, ae: /\u00e6/g, ss: /\u00df/g };
function fold(s) {
  s = String(s || '').toLowerCase();
  // Most names have no accents, and a search folds every one of a playlist's 50,000.
  if (!/[\u00c0-\u00ff]/.test(s)) return s;
  for (var k in FOLD) if (FOLD.hasOwnProperty(k)) s = s.replace(FOLD[k], k);
  return s;
}

/*
 * An event channel: providers of sport name a channel after the one event it
 * carries, with its start, and rename it for the next. The shapes read, each
 * seen in a Nordic provider's list:
 *   "18:00 Nashville - Ottawa | NHL 11/30 [Viaplay SE]"       (month/day)
 *   "Mosconi Cup @ Nov 30 7:00 PM :Viaplay SE 07"
 *   "LIVE | CAGLIARI - MILAN | Mon 30 Nov 20:35 CET (SE) | ... | SE: PLAY+ PPV 9"
 *   "SE: PRIME PPV 7 - COMMANDERS VS. DOLPHINS | Sun 16 Nov 14:57 | ..."
 *   "Bundesliga 01x: Bayern Munich vs. SC Paderborn 07 | Friday, 04 December 2026 19:30"
 * A time with no zone named is in the zone given (minutes east of UTC), which
 * the owner sets, or without one the TV's own; a date with no year is the
 * one nearest now. The LIVE, NEXT and ENDED some names start with are as old as
 * the playlist, so the start alone says what is on. { title, start } or null.
 */
var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
var ZONES = { UTC: 0, GMT: 0, WET: 0, BST: 60, WEST: 60, CET: 60, CEST: 120, EET: 120, EEST: 180, MSK: 180,
  EST: -300, EDT: -240, CST: -360, CDT: -300, MST: -420, MDT: -360, PST: -480, PDT: -420, AEST: 600, AEDT: 660 };
// North America's zones as they are written all year: standard time, and an hour on in summer.
var ZONES_US = { ET: -300, CT: -360, MT: -420, PT: -480 };

// Summer time in the United States and Canada: from March's second Sunday to November's first.
function usSummer(year, month, day) {
  if (month < 2 || month > 10) return false;
  if (month > 2 && month < 10) return true;
  var first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  var sunday = 1 + (7 - first) % 7 + (month === 2 ? 7 : 0);
  return month === 2 ? day >= sunday : day < sunday;
}

// A zone's name as minutes east of UTC on a date, or undefined for one not known.
function zoneOf(name, year, month, day) {
  if (ZONES.hasOwnProperty(name)) return ZONES[name];
  if (ZONES_US.hasOwnProperty(name)) return ZONES_US[name] + (usSummer(year, month, day) ? 60 : 0);
  return undefined;
}
var EVENT_CLOCK_RE = /^(?:EPL \d{1,2}: )?(\d{1,2}):(\d{2}) (.+?) (\d{1,2})\/(\d{1,2})(?: ?\[[^\]]*\])?$/;
var EVENT_AT_RE = /^(.*?) ?@ ?([A-Za-z]{3})[a-z]* (\d{1,2}),? (\d{1,2}):(\d{2}) ?([AP]M)?(?: ([A-Z]{2,4}))?(?: ?:.*)?$/;
var EVENT_DATE_RE = /^(?:[A-Za-z]+,? )?(\d{1,2}) ([A-Za-z]{3})[a-z]*\.?(?: (\d{4}))? (\d{1,2}):(\d{2})(?: ([A-Z]{2,4})\b)?/;

// zone: a zone's name from the channel's own name, minutes east of UTC, or undefined for the TV's own time.
function eventTime(now, year, month, day, hour, minute, zone) {
  if (!(month >= 0 && month < 12) || !(day >= 1 && day <= 31) || !(hour >= 0 && hour <= 23) || !(minute >= 0 && minute <= 59)) return 0;
  function at(y) {
    var east = typeof zone === 'string' ? zoneOf(zone, y, month, day) : zone;
    return east === undefined ? new Date(y, month, day, hour, minute).getTime() : Date.UTC(y, month, day, hour, minute) - east * 60000;
  }
  if (year) return at(year);
  var y0 = new Date(now).getFullYear(), best = 0;
  [y0 - 1, y0, y0 + 1].forEach(function (y) {
    var t = at(y);
    if (!best || Math.abs(t - now) < Math.abs(best - now)) best = t;
  });
  return best;
}

function eventTitle(s) {
  s = String(s || '').replace(/\s*\|\s*/g, ' · ').replace(/\s+(?:FHD|UHD|HD|SD|4K|HEVC)$/i, '').replace(/^[\s\-:·]+|[\s\-:·]+$/g, '');
  return /^no event\b/i.test(s) ? '' : clip(s, 120);
}

function eventOf(name, now, zone) {
  function named(z) { return z && zoneOf(z, 2000, 0, 1) !== undefined ? z : zone; }
  name = String(name || '').replace(/\s+/g, ' ').replace(/^ | $/g, '');
  if (name.length < 8 || name.length > 300) return null;
  var m = EVENT_CLOCK_RE.exec(name), title = '', start = 0;
  if (m) {
    // Month first, as these lists write it; a first number over 12 can only be the day.
    var a = +m[4], b = +m[5];
    start = a > 12 ? eventTime(now, 0, b - 1, a, +m[1], +m[2], zone) : eventTime(now, 0, a - 1, b, +m[1], +m[2], zone);
    title = eventTitle(m[3]);
  } else if ((m = EVENT_AT_RE.exec(name))) {
    var hour = +m[4];
    // "14:00 PM" is written too: only an hour under 12 is moved by it.
    if (m[6] === 'PM' && hour < 12) hour += 12;
    else if (m[6] === 'AM' && hour === 12) hour = 0;
    start = eventTime(now, 0, MONTHS[m[2].toLowerCase()], +m[3], hour, +m[5], named(m[7]));
    // "Viaplay SE Event 08 Nordic:Generation xG": the slot's own name goes.
    title = eventTitle(m[1].replace(/^.*\bEvent \d+[^:]*:\s*/i, ''));
  } else if (name.indexOf('|') !== -1) {
    var parts = name.split('|').map(function (p) { return p.replace(/^ +| +$/g, ''); });
    for (var i = 0; i < parts.length && !start; i++) {
      var d = EVENT_DATE_RE.exec(parts[i]);
      if (!d) continue;
      start = eventTime(now, d[3] ? +d[3] : 0, MONTHS[d[2].toLowerCase()], +d[1], +d[4], +d[5], named(d[6]));
      var first = /^(LIVE|NEXT|ENDED)$/i.test(parts[0]) ? 1 : 0;
      if (i <= first) return null;
      title = eventTitle(parts[first].replace(/^.*\bPPV ?\d+ ?- ?/i, '').replace(/^.{0,40}?\b\d{2}[^\w\s:]+: ?/, ''));
    }
  }
  return start && title ? { title: title, start: start } : null;
}

// Keep quality and time-shift marks for the first pass (BBC Two vs BBC Two HD).
function guideName(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, '');
}

// Keep these broadcast aliases out of playlist identity and group matching.
function guideAlias(s) {
  return guideName(s).replace(/^u(?:&|and)(dave(?:javu)?|drama|eden|w|yesterday|gold|alibi)(?=(?:hd|sd)?(?:\+1)?$)/, 'u&$1')
    .replace(/^channel5(?=(?:hd|sd)?(?:\+1)?$)/, '5')
    .replace(/^(u&[a-z]+|5)(hd|sd)(\+1)?$/, '$1 $2$3');
}

function normalise(s) {
  return String(s || '').toLowerCase().replace(/&amp;/g, '&').replace(/\b(hd|fhd|uhd|4k|sd)\b/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

/*
 * The picture quality a provider's name claims: 'uhd', 'fhd', 'hd', 'sd', or
 * '' where it names none. Small capitals (HD, FHD) count as their
 * letters; the best of several marks ("HD/4K") is the one taken.
 */
var QUALITIES = ['uhd', 'fhd', 'hd', 'sd'];
// Marks that stand beside a quality, or alone: "FHD RAW", "RAW".
var EXTRA_MARKS = ['raw', 'hevc', 'hdr'];
var SMALL_CAPS = { '\u1d30': 'd', '\u1d34': 'h', '\u1d37': 'k', '\u1d41': 'u', '\u1d48': 'd', '\u1da0': 'f', '\u1d4f': 'k', '\u1d58': 'u',
  '\u02b0': 'h', '\u02e2': 's', '\u2074': '4', '\u2078': '8',
  '\u1d3f': 'r', '\u1d2c': 'a', '\u1d42': 'w', '\u02b3': 'r', '\u1d43': 'a', '\u02b7': 'w', '\u1d31': 'e', '\u2c7d': 'v', '\u1d49': 'e', '\u1d5b': 'v', '\u1d9c': 'c' };
var QUALITY_RES = {
  uhd: /(?:^|[^a-z0-9])(?:uhd|4k|8k|2160p|4320p)(?![a-z0-9])/,
  fhd: /(?:^|[^a-z0-9])(?:fhd|full ?hd|1080[pi])(?![a-z0-9])/,
  hd: /(?:^|[^a-z0-9])(?:hd|720p)(?![a-z0-9])/,
  sd: /(?:^|[^a-z0-9])(?:sd|lq|576[pi]|480[pi])(?![a-z0-9])/,
  // Only at the end, or before other marks: "WWE Raw Talkers" is a programme.
  raw: /(?:^|[^a-z0-9])raw(?:[^a-z0-9]+(?:uhd|fhd|hd|sd|4k|8k|hevc|hdr|[hx]\.?26[45]|\d{2,3} ?fps))*[^a-z0-9]*$/,
  hevc: /(?:^|[^a-z0-9])(?:hevc|[hx]\.?265)(?![a-z0-9])/,
  hdr: /(?:^|[^a-z0-9])hdr(?:10)?(?![a-z0-9])/
};
function markText(name) {
  return String(name || '').replace(/[\u02b0-\u02ff\u1d2c-\u1d6a\u1d9c-\u1dbf\u2070-\u209f\u2c7d]+/g, function (run) {
    return ' ' + run.split('').map(function (ch) { return SMALL_CAPS[ch] || '_'; }).join('') + ' ';
  }).toLowerCase();
}
function qualityIn(s) {
  for (var i = 0; i < QUALITIES.length; i++) if (QUALITY_RES[QUALITIES[i]].test(s)) return QUALITIES[i];
  return '';
}
function quality(name) { return qualityIn(markText(name)); }
// Every mark to filter by: the one quality, then RAW, HEVC and HDR where named.
function marks(name) {
  var s = markText(name), ql = qualityIn(s);
  return (ql ? [ql] : []).concat(EXTRA_MARKS.filter(function (m) { return QUALITY_RES[m].test(s); }));
}

/*
 * A radio station's sound format from Radio Browser's codec: 'mp3', 'aac'
 * (AAC+ too), 'ogg' or 'flac', or '' where it is unknown or another. A
 * station with a picture has two ("AAC,H.264"): the sound is the first.
 */
var CODECS = ['mp3', 'aac', 'ogg', 'flac'];
function codec(s) {
  var c = String(s || '').split(',')[0].replace(/[^a-z0-9]/gi, '').toLowerCase();
  return CODECS.indexOf(c) === -1 ? '' : c;
}
// The marks to filter a station by: its format, and 'hq' from 192 kbps up.
function soundMarks(format, bitrate) {
  return (format ? [format] : []).concat(bitrate >= 192 ? ['hq'] : []);
}


/*
 * A name without what providers put round it, folded: the tier or country
 * before it ("VIP: ", "UK| ") and the marks after ("\u1d34\u1d30", "HEVC HD"), so that
 * every copy of a channel sorts under one name.
 */
var BARE_TAIL = /[\s\/|:&-]+(?:u?hd|fhd|sd|lq|[48]k|hevc|[hx]\.?26[45]|raw|hdr|\d{2,3} ?fps|\d{3,4}[pi])$/;
function bareName(name) {
  var s = String(name || '')
    .replace(/[\u00b2\u00b3\u00b9\u02b0-\u02ff\u1d2c-\u1d6a\u1d9c-\u1dbf\u2070-\u209f\u2190-\u21ff\u24b6-\u24e9\u25a0-\u27bf\u2b00-\u2bff\u2c7d]+/g, ' ')
    .replace(/^\s*(?!\d{1,2}:\d{2}\b)(\[[^\]]{1,8}\]|[A-Z0-9+]{2,6}\s*[:|\u2022-])\s*/, '');
  s = fold(s).replace(/[\s&|:]+$/, '');
  while (BARE_TAIL.test(s)) s = s.replace(BARE_TAIL, '');
  return s.replace(/\s+/g, ' ').replace(/^ | $/g, '');
}

/*
 * The country or tier a provider files a group under: "UK" of "UK| SPORT",
 * or '' where the group names none.
 */
function regionOf(group) {
  var m = /^\s*([^|]{1,14}?)\s*\|/.exec(String(group || ''));
  return m ? m[1].toUpperCase() : '';
}

// The marks a typed word asks for: "4k" finds a channel marked only in small capitals.
var WORD_MARKS = { '4k': 'uhd', '8k': 'uhd', uhd: 'uhd', '2160p': 'uhd', fhd: 'fhd', '1080p': 'fhd', hd: 'hd', '720p': 'hd', sd: 'sd',
  raw: 'raw', hevc: 'hevc', h265: 'hevc', 'h.265': 'hevc', x265: 'hevc', hdr: 'hdr' };
function wordMark(word) { return WORD_MARKS.hasOwnProperty(word) ? WORD_MARKS[word] : ''; }

/*
 * A name without the notes iptv-org's lists end it with: the height of the
 * picture, and that a stream is blocked abroad or off at times ("DW English
 * (1080p) [Not 24/7;Geo-blocked]"). Any other ending can name another
 * channel, as "[+1]" does, and stays.
 */
var LIST_NOTES = /(?:\s*(?:\(\d{3,4}[pi]\)|\[(?:geo-blocked|not 24\/7)(?:;(?:geo-blocked|not 24\/7))*\]))+\s*$/i;
function withoutListNotes(name) { return String(name || '').replace(LIST_NOTES, ''); }

// The one ID of a list, or '' where there are more or none.
function only(ids) { return ids && ids.length === 1 ? ids[0] : ''; }
function byName(name, guide) { return only(guide.names && guide.names[guideName(name)]) || only(guide.aliases && guide.aliases[guideAlias(name)]); }

// The entry chosen by hand. By its name where its guide gives it another ID, or has another link: the ID can be another channel's there.
function chosenEntry(choice, guide) {
  var own = choice.feed === guide.feed;
  if (own && guide.ids[choice.id]) return choice.id;
  return own || guide.feeds.indexOf(choice.feed) === -1 ? only(guide.names[guideName(choice.name)]) : '';
}

/*
 * Which guide channel each wanted channel takes: the one chosen for it
 * (choice, lib/iptv-guides) and no other; else its epgId exactly, then a
 * normalised id or display name only where exactly one guide channel has it.
 * wanted: [{ key, epgId, name, choice }]; guide: { feed, feeds: those of all
 * the source's guides, ids: {id: true}, names, aliases, byNorm: {norm: [ids]} }.
 */
function matchGuide(wanted, guide) {
  var out = {};
  function loose(name) { return only(guide.byNorm[normalise(name)]); }
  function matched(w) {
    if (w.epgId && guide.ids[w.epgId]) return w.epgId;
    return byName(w.name, guide) || loose(w.epgId) || loose(w.name) || loose(guideAlias(w.name));
  }
  wanted.forEach(function (w) {
    var id = w.choice ? chosenEntry(w.choice, guide) : matched(w);
    if (id) out[w.key] = id;
  });
  return out;
}

// For those map leaves out, by the whole name without a list's notes: the loose form of "ITV1 (720p)" would be that of "ITV +1".
function matchWithoutNotes(wanted, guide, map) {
  var out = {};
  wanted.forEach(function (w) {
    var id = !w.choice && !map[w.key] && byName(withoutListNotes(w.name), guide);
    if (id) out[w.key] = id;
  });
  return out;
}

/*
 * Other entries in one guide for a channel matched, or left unmatched for
 * having several: epgshare01's UK guide lists Channel.5.uk with no programmes
 * and Channel.5.HD.uk with them. Only IDs that are the same apart from quality
 * marks count, never two channels that share a display name.
 */
function guideVariants(wanted, guide, map) {
  var out = {};
  wanted.forEach(function (w) {
    // An entry chosen by hand is that one alone.
    if (w.choice) return;
    var first = map[w.key], list = [];
    [normalise(w.epgId), normalise(w.name), normalise(guideAlias(w.name))].forEach(function (n) {
      (n && guide.byNorm[n] || []).forEach(function (id) {
        if (id !== first && list.indexOf(id) === -1) list.push(id);
      });
    });
    if (!list.length) return;
    var family = normalise(first || list[0]);
    if (!first && list.some(function (id) { return normalise(id) !== family; })) return;
    list = list.filter(function (id) { return normalise(id) === family; });
    if (list.length) out[w.key] = list;
  });
  return out;
}

// ---------------------------------------------------------------- identity

function sha1(s) { return crypto.createHash('sha1').update(String(s)).digest('hex'); }

// The full URL, token and all: identical only for the same entry.
function urlDigest(url) { return sha1(url).slice(0, 20); }

/*
 * A matching aid, not an identity: the name, group, tvg-id and the URL's
 * host and last path segment, with no credentials or query. Several entries
 * may share one.
 */
function entryHint(e) {
  var u = String(e.url || '').replace(/[?#].*$/, '');
  var m = /^[a-z]+:\/\/(?:[^\/@]*@)?([^\/]+)(.*)$/i.exec(u);
  var host = m ? m[1].toLowerCase() : '';
  var seg = m ? m[2].slice(m[2].lastIndexOf('/') + 1) : '';
  return sha1([e.name, e.group, e.tvgId, host, seg].join('\u0001')).slice(0, 20);
}

function newKey() { return 'm' + crypto.randomBytes(6).toString('hex'); }

/*
 * Carries keys from the last snapshot to this one. old: [{ key, digest, hint }];
 * fresh: [{ digest, hint }] in playlist order. Returns the keys for fresh, in
 * order: the same full-URL digest keeps its key; otherwise a hint shared by
 * exactly one old key and exactly one new entry (a token rotated on a single
 * channel); otherwise a new key. Two entries whose URLs differ only in a
 * token keep two keys, and when both rotate at once neither is guessed.
 */
function carryKeys(old, fresh, makeKey) {
  makeKey = makeKey || newKey;
  var byDigest = {}, oldHints = {}, used = {};
  old.forEach(function (o) {
    if (!byDigest.hasOwnProperty(o.digest)) byDigest[o.digest] = o.key;
    (oldHints[o.hint] = oldHints[o.hint] || []).push(o.key);
  });
  var newHints = {};
  fresh.forEach(function (f) { newHints[f.hint] = (newHints[f.hint] || 0) + 1; });
  var keys = new Array(fresh.length), pending = [];
  fresh.forEach(function (f, i) {
    var k = byDigest.hasOwnProperty(f.digest) ? byDigest[f.digest] : null;
    if (k && !used[k]) { keys[i] = k; used[k] = true; } else pending.push(i);
  });
  pending.forEach(function (i) {
    var f = fresh[i], olds = oldHints[f.hint];
    if (olds && olds.length === 1 && newHints[f.hint] === 1 && !used[olds[0]]) {
      keys[i] = olds[0];
      used[olds[0]] = true;
      return;
    }
    var k;
    do { k = makeKey(); } while (used[k]);
    used[k] = true;
    keys[i] = k;
  });
  return keys;
}

// The image types a logo may be, by their first bytes.
function imageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// True for loopback or unspecified hostnames/IPs (localhost, 127.0.0.0/8, 0.0.0.0, ::1,
// IPv4-mapped loopback, or decimal/hex/octal loopback forms). Private LAN IPs stay allowed.
function isLoopbackHost(host) {
  var h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return false;
  if (h === 'localhost' || /\.localhost$/.test(h)) return true;
  if (h === '::1' || h === '::' || /^0*(?::0*){1,7}:0*1?$/.test(h)) return true;
  if (/^::ffff:/.test(h)) {
    var v4 = h.slice(7);
    if (/^(?:127|0)\./.test(v4)) return true;
    var hm = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v4);
    if (hm) {
      var hi = parseInt(hm[1], 16) >> 8;
      if (hi === 127 || hi === 0) return true;
    }
  }
  if (/^(?:127|0)\./.test(h)) return true;
  if (/^(?:0x[0-9a-f]+|\d+)$/.test(h)) {
    var n = h.indexOf('0x') === 0 ? parseInt(h, 16) : (h[0] === '0' && h.length > 1 ? parseInt(h, 8) : parseInt(h, 10));
    if (n >= 0 && n <= 0xffffffff) {
      var first = (n >>> 24) & 255;
      if (first === 127 || first === 0) return true;
    }
  }
  if (/^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+)){1,3}$/.test(h)) {
    var p0 = h.split('.')[0];
    var b0 = p0.indexOf('0x') === 0 ? parseInt(p0, 16) : (p0[0] === '0' && p0.length > 1 ? parseInt(p0, 8) : parseInt(p0, 10));
    if (b0 === 127 || b0 === 0) return true;
  }
  return false;
}

// http(s) only, no user name or password in the address, and not the TV itself.
function safeDerivedUrl(u, allowLoopback) {
  u = String(u || '');
  if (u.length > 2048 || !/^https?:\/\/[^\s]+$/i.test(u)) return false;
  if (/^https?:\/\/[^\/?#]*@/i.test(u)) return false;
  if (!allowLoopback) {
    var m = /^https?:\/\/(\[[^\]]+\]|[^\/:?#]+)/i.exec(u);
    if (!m || isLoopbackHost(m[1])) return false;
  }
  return true;
}

/*
 * Image hosts' "not available" pictures, sent with a 200 in place of a logo:
 * imgur's "Content not viewable in your region" in the UK, 336 x 478, the same
 * for every channel. By size and SHA-1, so a saved file is hashed only when its
 * size matches (lib/iptv-worker drops them as it fetches, lib/iptv as it serves).
 */
var PLACEHOLDER_LOGOS = [{ bytes: 34641, sha1: '00fbf8d23d0e9549798383179c9b0eae5d653f9f' }];

module.exports = {
  PLACEHOLDER_LOGOS: PLACEHOLDER_LOGOS,
  LIMITS: LIMITS,
  LimitError: LimitError,
  LineSplitter: LineSplitter,
  M3uReader: M3uReader,
  parseExtinf: parseExtinf,
  JsonArrayReader: JsonArrayReader,
  XmltvReader: XmltvReader,
  xtreamAccount: xtreamAccount,
  xtreamExtension: xtreamExtension,
  xtreamUtcOffset: xtreamUtcOffset,
  xtreamArchiveUrl: xtreamArchiveUrl,
  maybeBase64: maybeBase64,
  unescapeXml: unescapeXml,
  xmltvTime: xmltvTime,
  normalise: normalise,
  fold: fold,
  quality: quality,
  marks: marks,
  bareName: bareName,
  regionOf: regionOf,
  wordMark: wordMark,
  MARKS: QUALITIES.concat(EXTRA_MARKS, CODECS, ['hq']),
  codec: codec,
  soundMarks: soundMarks,
  eventOf: eventOf,
  guideName: guideName,
  guideAlias: guideAlias,
  withoutListNotes: withoutListNotes,
  matchGuide: matchGuide,
  matchWithoutNotes: matchWithoutNotes,
  guideVariants: guideVariants,
  urlDigest: urlDigest,
  entryHint: entryHint,
  carryKeys: carryKeys,
  imageType: imageType,
  safeDerivedUrl: safeDerivedUrl,
  isLoopbackHost: isLoopbackHost,
  clip: clip,
  cell: cell,
  sha1: sha1
};
