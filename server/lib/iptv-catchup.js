/*
 * lib/iptv-catchup.js - an M3U playlist's own catch-up: the provider's
 * archive of a channel, as the playlist declares it (OTT Navigator's and
 * Kodi IPTV Simple's attributes, as webos-iptv-player reads them), and the
 * archive address for a stretch of it.
 *
 * fromAttrs reads an #EXTINF's attributes, with the #EXTM3U line's as
 * defaults, into a channel's catch-up (null for none); archiveUrl builds the
 * address of a programme, or of the time from a moment on. A channel with no
 * catch-up of its own keeps Glasshouse's behaviour as before: no archive, and
 * Pause from the USB stick where that is on.
 *
 * Left out, so such a channel has no archive here: vod and {catchup-id},
 * which need programme ids from the guide, and an address that names its
 * start only to the hour or the day, which cannot pause or start over.
 *
 * Strict ES5: runs on node 0.12.
 */

var DAY_S = 86400;
// The longest archive any attribute is taken for.
var MAX_S = 14 * DAY_S;
// A type or a source with no archive length of its own.
var DEFAULT_S = DAY_S;
var KEYS = ['catchup', 'catchup-type', 'catchup-source', 'catchup-days', 'catchup-time', 'timeshift', 'tvg-rec', 'catchup-correction'];
var OWN = ['catchup', 'catchup-type', 'catchup-source', 'catchup-days', 'catchup-time', 'tvg-rec', 'timeshift'];
var RULES = { shift: 1, archive: 1, timeshift: 1, flussonic: 1, 'flussonic-hls': 1, 'flussonic-dash': 1, 'flussonic-ts': 1, fs: 1, xc: 1 };
// Those that run on into live from the start they name.
var OPEN = { shift: 1, archive: 1, timeshift: 1 };
// A Flussonic server's live HLS address, /channel/index.m3u8 or its video and mono variants: days alone mean its archive.
var FLUSSONIC_LIVE = /^https?:\/\/[^\/?#]+\/[^?#]+\/(?:index|video|mono)\.m3u8(?:[?#]|$)/i;
var XTREAM_LIVE = /^(https?:\/\/[^\/]+(?:\/[^\/]*)*?)\/live\/([^\/]+)\/([^\/]+)\/(\d+)(?:\.(ts|m3u8))?(?:[?#].*)?$/i;
var XTREAM_BARE = /^(https?:\/\/[^\/]+)\/([^\/]+)\/([^\/]+)\/(\d+)(?:\.(ts|m3u8))?(?:[?#].*)?$/i;

function num(v) {
  var n = parseFloat(v);
  return isFinite(n) ? n : NaN;
}

// The #EXTM3U line's catch-up attributes, the defaults for every channel.
function headerOf(attrs) {
  var out = null;
  KEYS.forEach(function (k) {
    if (attrs[k] !== undefined && attrs[k] !== '') (out = out || {})[k] = String(attrs[k]);
  });
  return out;
}

// Whether an #EXTINF names a catch-up of its own, which ends the header's for the channels without one.
function hasOwn(attrs) {
  for (var i = 0; i < OWN.length; i++) if (attrs[OWN[i]] !== undefined && attrs[OWN[i]] !== '') return true;
  return attrs['catchup-enable'] === '1';
}

// Whether a template names its start to the minute, as pausing and starting over need.
function namesMinute(source) {
  var s = String(source || '');
  if (/\$?\{(utc|start|lutc_start)(:[+\-]?\d+(\.\d+)?[smhd]?)?\}/i.test(s)) return true;
  if (/\$?\{start_iso\}/i.test(s) || /\$\{start-min\}/i.test(s)) return true;
  if (/\{M\}/.test(s)) return true;
  if (/\$?\{(utc|start):[^}]*M[^}]*\}/.test(s)) return true;
  // Seconds since the start, undivided or divided by at most a minute.
  var off = /\$?\{offset(?::(\d+))?\}/i.exec(s);
  return !!(off && (!off[1] || +off[1] <= 60));
}

/*
 * { type, source, seconds, correction } for a channel's catch-up, or null.
 * header: headerOf() of the #EXTM3U line, or null. url: the channel's live
 * address, which decides shift or Xtream where no type is named.
 */
function fromAttrs(attrs, header, url) {
  attrs = attrs || {};
  if (attrs['catchup-enable'] === '0') return null;
  var own = hasOwn(attrs);
  var get = function (k) { return attrs[k] !== undefined && attrs[k] !== '' ? String(attrs[k]) : header && header[k] !== undefined ? header[k] : ''; };
  if (!own && !header) return null;
  var type = (get('catchup') || get('catchup-type')).toLowerCase().trim();
  var source = get('catchup-source').trim();
  var days = num(get('catchup-days')), time = num(get('catchup-time'));
  var seconds = 0;
  if (days > 0 || time > 0) seconds = Math.max(days > 0 ? days * DAY_S : 0, time > 0 ? time : 0);
  else if (num(get('timeshift')) > 0) seconds = num(get('timeshift')) * DAY_S;
  else if (num(get('tvg-rec')) > 0) seconds = num(get('tvg-rec')) * DAY_S;
  if (!(seconds > 0)) {
    if (!type && !source && attrs['catchup-enable'] !== '1') return null;
    seconds = DEFAULT_S;
  }
  seconds = Math.min(MAX_S, Math.round(seconds));
  if (type === 'vod' || /\{catchup-id\}/i.test(source)) return null;
  if (!/^https?:\/\//i.test(String(url || ''))) return null;
  if (!type) type = source ? 'default' : XTREAM_LIVE.test(url) ? 'xc' : FLUSSONIC_LIVE.test(url) ? 'flussonic' : 'shift';
  if (type === 'flussonic' && !flussonicKind(source && !hasVariable(source) ? source : url)) return null;
  if (!RULES[type] && type !== 'append' && type !== 'default') {
    if (!source) return null;
    type = 'default';
  }
  if (type === 'default' && (!source || source.indexOf('/') === -1)) {
    if (source) return null;
    type = 'shift';
  }
  if (type === 'append' && !source) return null;
  // A template must name its start to the minute; a rule always does.
  if ((type === 'default' || type === 'append' || (RULES[type] && hasVariable(source))) && !namesMinute(source)) return null;
  if (source && RULES[type] && !hasVariable(source) && source.indexOf('/') === -1) source = '';
  if (type === 'xc' && !source && !XTREAM_LIVE.test(url) && !XTREAM_BARE.test(url)) return null;
  var out = { type: type, seconds: seconds };
  if (source) out.source = source.slice(0, 2048);
  var corr = num(get('catchup-correction'));
  if (corr && Math.abs(corr) <= 24) out.correction = corr;
  return out;
}

function hasVariable(s) { return /\$?\{[^{}]+\}/.test(String(s || '')); }

// Days the guide keeps a channel's past programmes for, from its catch-up.
function daysOf(conf) { return conf ? Math.max(1, Math.ceil(conf.seconds / DAY_S)) : 0; }

// What a Flussonic address plays, by its last path part: 'hls', 'dash', 'ts' or ''.
function flussonicKind(u) {
  var path = String(u || '').split(/[?#]/)[0], last = path.slice(path.lastIndexOf('/') + 1);
  if (/\.m3u8$/i.test(last)) return 'hls';
  if (/\.mpd$/i.test(last)) return 'dash';
  if (/\.ts$/i.test(last) || last === 'mpegts') return 'ts';
  return '';
}

function splitUrl(u) {
  var hash = u.indexOf('#'), frag = hash === -1 ? '' : u.slice(hash);
  var rest = hash === -1 ? u : u.slice(0, hash);
  var q = rest.indexOf('?');
  return { path: q === -1 ? rest : rest.slice(0, q), query: q === -1 ? '' : rest.slice(q + 1), frag: frag };
}
function joinUrl(p) { return p.path + (p.query ? '?' + p.query : '') + p.frag; }
function addQuery(u, extra) {
  var p = splitUrl(u);
  p.query = p.query ? p.query + '&' + extra : extra;
  return joinUrl(p);
}
function lastPart(u, name) {
  var p = splitUrl(u), at = p.path.lastIndexOf('/');
  p.path = p.path.slice(0, at + 1) + name;
  return joinUrl(p);
}

function two(n) { return (n < 10 ? '0' : '') + n; }

// A moment's date parts in the TV's local time: offsetMin from UTC.
function parts(sec, offsetMin) {
  var d = new Date(sec * 1000 + offsetMin * 60000);
  return { Y: String(d.getUTCFullYear()), m: two(d.getUTCMonth() + 1), d: two(d.getUTCDate()), H: two(d.getUTCHours()), M: two(d.getUTCMinutes()), S: two(d.getUTCSeconds()) };
}
function formatDate(fmt, sec, offsetMin) {
  var p = parts(sec, offsetMin);
  return fmt.replace(/[YmdHMS]/g, function (c) { return p[c]; });
}
function isoOf(sec) { return new Date(sec * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'); }
function shiftOf(arg) {
  var m = /^([+\-]?\d+(?:\.\d+)?)([smhd]?)$/.exec(arg);
  if (!m) return null;
  return +m[1] * ({ '': 1, s: 1, m: 60, h: 3600, d: DAY_S })[m[2]];
}
function divided(value, arg) {
  var by = parseInt(arg, 10);
  if (!(by > 0) || String(by) !== arg) by = 1;
  return Math.floor(value / by);
}

/*
 * A template's variables filled: t has start, end and now (Unix seconds),
 * offsetMin the TV's local time against UTC, channel its tvg-id or name.
 * Unrecognised variables stay as written.
 */
function fill(template, t, offsetMin, channel) {
  var s = String(template);
  var moved = /\{\{shift:(start|end):([^}]+)\}\}/i.exec(s);
  if (moved) {
    var by = shiftOf(moved[2]);
    if (by !== null) {
      if (moved[1].toLowerCase() === 'start') t = { start: t.start + by, end: t.end, now: t.now };
      else t = { start: t.start, end: t.end + by, now: t.now };
    }
    s = s.replace(/\{\{shift:[^}]+\}\}/gi, '');
  }
  return s.replace(/\$?\{([^{}:]+)(?::([^{}]*))?\}/g, function (all, rawName, arg) {
    var name = rawName.length === 1 ? rawName : rawName.toLowerCase();
    if (name.length === 1 && /[YmdHMS]/.test(name)) return parts(t.start, offsetMin)[name];
    var dur = Math.max(0, t.end - t.start);
    var at = null;
    if (name === 'utc' || name === 'start') at = t.start;
    else if (name === 'utcend' || name === 'end') at = t.end;
    else if (name === 'lutc' || name === 'now' || name === 'timestamp' || name === 'current_utc') at = t.now;
    if (at !== null) {
      if (arg === undefined || arg === '') return String(Math.floor(at));
      var shift = shiftOf(arg);
      return shift !== null ? String(Math.floor(at + shift)) : formatDate(arg, at, offsetMin);
    }
    if (name === 'start_iso') return isoOf(t.start);
    if (name === 'end_iso') return isoOf(t.end);
    if (name === 'now_iso') return isoOf(t.now);
    if (name === 'duration') return String(arg ? divided(dur, arg) : Math.floor(dur));
    if (name === 'durmin') return String(Math.floor(dur / 60));
    if (name === 'offset') return String(arg ? divided(Math.max(0, t.now - t.start), arg) : Math.floor(Math.max(0, t.now - t.start)));
    var m = /^(start|end)-(year|mon|day|hour|min|sec)$/.exec(name);
    if (m) {
      var p = parts(m[1] === 'start' ? t.start : t.end, offsetMin);
      return ({ year: p.Y, mon: p.m, day: p.d, hour: p.H, min: p.M, sec: p.S })[m[2]];
    }
    if (name === 'channel-id') return encodeURIComponent(channel || '');
    return all;
  });
}

/*
 * Whether an address's host is certainly not the TV itself. One that is not
 * plain ASCII letters, digits, dots and hyphens, or an IPv6 address, is refused:
 * a browser drops tabs and extra slashes and decodes escapes and full-width
 * digits, so such a host can reach loopback without reading as it.
 */
function offTv(url) {
  var m = /^https?:\/\/(?:[^\s\/?#\\]*@)?(\[[0-9a-f:.]+\]|[\w.\-]+)(?::\d*)?(?:[\/?#]|$)/i.exec(url);
  // Required here, not at the top: iptv-parse requires this module.
  return !!m && !require('./iptv-parse').isLoopbackHost(m[1]);
}

/*
 * The archive's address from startMs to endMs (nowMs the present), or null:
 * { url, open } where open marks one that plays on into live rather than
 * ending at endMs. live: the channel's live address. info: { offsetMin,
 * channel, allowLoopback }; without allowLoopback an address on the TV itself
 * gives null. The correction moves every time named, as the provider's clock
 * may be off by whole hours.
 */
function archiveUrl(conf, live, startMs, endMs, nowMs, info) {
  if (!conf || !live) return null;
  info = info || {};
  var corr = (conf.correction || 0) * 3600;
  var t = { start: Math.floor(startMs / 1000) + corr, end: Math.floor(endMs / 1000) + corr, now: Math.floor(nowMs / 1000) + corr };
  var off = typeof info.offsetMin === 'number' ? info.offsetMin : 0;
  var src = conf.source || '', type = conf.type;
  var base = src && !hasVariable(src) && src.indexOf('/') !== -1 ? src : live;
  var templated = !!src && hasVariable(src);
  var url = null, open = !!OPEN[type];
  if (type === 'default') {
    url = fill(src, t, off, info.channel);
    open = !/\$?\{(utcend|end|end_iso|duration|durmin)(:[^}]*)?\}|\$\{end-|\{\{shift:end/i.test(src);
  } else if (type === 'append') {
    var tail = fill(src, t, off, info.channel);
    if (/^[?&]/.test(tail)) url = addQuery(live, tail.slice(1));
    else url = live + tail;
    open = !/\$?\{(utcend|end|end_iso|duration|durmin)(:[^}]*)?\}|\$\{end-|\{\{shift:end/i.test(src);
  } else if (templated && type !== 'xc') {
    url = fill(src, t, off, info.channel);
    open = !/\$?\{(utcend|end|end_iso|duration|durmin)(:[^}]*)?\}|\$\{end-|\{\{shift:end/i.test(src);
  } else if (type === 'shift') {
    url = addQuery(base, 'utc=' + t.start + '&lutc=' + t.now);
  } else if (type === 'archive') {
    url = addQuery(base, 'archive=' + t.start + '&archive_end=' + t.end);
  } else if (type === 'timeshift') {
    url = addQuery(base, 'timeshift=' + t.start + '&timenow=' + t.now);
  } else if (type === 'flussonic' || type === 'flussonic-hls' || type === 'flussonic-dash' || type === 'flussonic-ts' || type === 'fs') {
    var kind = type === 'flussonic' ? flussonicKind(base) : type === 'flussonic-hls' ? 'hls' : type === 'flussonic-dash' ? 'dash' : 'ts';
    var dur = Math.max(1, t.end - t.start), p = splitUrl(base), last = p.path.slice(p.path.lastIndexOf('/') + 1);
    if (kind === 'hls') {
      var name = /\.m3u8$/i.test(last) ? last.replace(/\.m3u8$/i, '') : 'index';
      url = lastPart(base, name + '-' + t.start + '-' + dur + '.m3u8');
    } else if (kind === 'dash') url = lastPart(base, 'archive-' + t.start + '-' + dur + '.mpd');
    else if (kind === 'ts') url = lastPart(base, 'archive-' + t.start + '-' + dur + '.ts');
  } else if (type === 'xc') {
    var minutes = Math.max(1, Math.ceil((t.end - t.start) / 60)), dp = parts(t.start, off);
    var at = dp.Y + '-' + dp.m + '-' + dp.d + ':' + dp.H + '-' + dp.M;
    if (templated) {
      url = src.replace(/\$?\{start\}/gi, at).replace(/\$?\{duration\}/gi, String(minutes));
      url = fill(url, t, off, info.channel);
    } else {
      var m = XTREAM_LIVE.exec(base) || XTREAM_BARE.exec(base);
      if (m) url = m[1] + '/timeshift/' + m[2] + '/' + m[3] + '/' + minutes + '/' + at + '/' + m[4] + '.' + (m[5] || 'ts');
    }
  }
  if (!url || !/^https?:\/\//i.test(url)) return null;
  // The finished address, as a variable or an appended tail can complete the host.
  if (!info.allowLoopback && !offTv(url)) return null;
  return { url: url, open: open };
}

// What a <video> plays the archive as: 'ts', 'dash' or 'hls'.
function formatOf(url) {
  var path = String(url || '').split(/[?#]/)[0];
  if (/\.ts$/i.test(path) || /\/mpegts$/i.test(path)) return 'ts';
  if (/\.mpd$/i.test(path)) return 'dash';
  return 'hls';
}

module.exports = {
  headerOf: headerOf,
  hasOwn: hasOwn,
  fromAttrs: fromAttrs,
  daysOf: daysOf,
  archiveUrl: archiveUrl,
  formatOf: formatOf,
  namesMinute: namesMinute
};
