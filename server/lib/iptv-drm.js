/*
 * lib/iptv-drm.js - DRM for MPEG-DASH channels: the Kodi properties an M3U
 * gives a channel (#KODIPROP:inputstream.adaptive.*), and what an MPD says
 * of its own protection.
 *
 * PlayReady plays in the TV's own DASH player, which takes a client of LG's
 * DRM service (com.webos.service.drm); Widevine and ClearKey play through
 * Shaka Player and the browser's EME (assets/home-iptv-dash.js). Any other
 * system, and DRM on anything but DASH, leaves a channel marked protected.
 *
 * Kodi has written these three ways, all still found in playlists:
 *   inputstream.adaptive.drm          JSON, Kodi 22
 *   inputstream.adaptive.drm_legacy   type|license|headers, Kodi 21
 *   inputstream.adaptive.license_type and license_key (url|headers|body|response)
 *
 * Strict ES5: runs on node 0.12, in the worker and in the server.
 */
var toBuffer = require('./util').toBuffer;

var PLAYREADY_SCHEME = 'urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95';
var WIDEVINE_SCHEME = 'urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed';
var CLEARKEY_SCHEME = 'urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e';
// DASH-IF's common key system ID, which ClearKey uses too.
var COMMON_KEY_SCHEME = 'urn:uuid:1077efec-c0b2-4d02-ace3-3c1e52e2fb4b';
// Only says the stream is encrypted (CENC), not by what.
var MP4_PROTECTION_SCHEME = 'urn:mpeg:dash:mp4protection:2011';

var TYPE_KEYS = ['inputstream.adaptive.license_type', 'license_type', 'drm_type'];
var DRM_KEYS = ['inputstream.adaptive.drm'];
var LEGACY_KEYS = ['inputstream.adaptive.drm_legacy', 'drm_legacy'];
var LICENSE_KEYS = ['inputstream.adaptive.license_key', 'license_key', 'drm_license_url'];
var CUSTOM_DATA_KEYS = ['drm_custom_data'];
var LICENSE_DATA_KEYS = ['inputstream.adaptive.license_data', 'license_data'];
var MANIFEST_KEYS = ['inputstream.adaptive.manifest_type'];
var KEPT = [].concat(TYPE_KEYS, DRM_KEYS, LEGACY_KEYS, LICENSE_KEYS, CUSTOM_DATA_KEYS, LICENSE_DATA_KEYS, MANIFEST_KEYS);
// A value longer than this is not a licence setting: a Kodi 22 JSON with headers runs to a few hundred bytes.
var VALUE_MAX = 4096;

function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function trim(s) { return String(s === undefined || s === null ? '' : s).trim(); }
function record(v) { return v !== null && typeof v === 'object' && Object.prototype.toString.call(v) !== '[object Array]' ? v : null; }
function text(v) { return typeof v === 'string' ? trim(v) : ''; }

/*
 * One #KODIPROP line into props, the properties this module reads, by their
 * name in lower case. False for a line that is not one of them.
 */
function addProp(props, line) {
  var m = /^#KODIPROP:\s*([^=\s]+)\s*=(.*)$/i.exec(trim(line));
  if (!m) return false;
  var name = m[1].toLowerCase();
  if (KEPT.indexOf(name) === -1) return false;
  props[name] = m[2].slice(0, VALUE_MAX);
  return true;
}

function first(props, keys) {
  for (var i = 0; i < keys.length; i++) {
    var v = props && own(props, keys[i]) ? trim(props[keys[i]]) : '';
    if (v) return v;
  }
  return '';
}

function kind(value) {
  var v = trim(value).toLowerCase();
  if (v === 'playready' || v === 'com.microsoft.playready' || v === 'com.microsoft.playready.recommendation' || v === PLAYREADY_SCHEME) return 'playready';
  if (v === 'widevine' || v === 'com.widevine.alpha' || v === WIDEVINE_SCHEME) return 'widevine';
  if (v === 'clearkey' || v === 'org.w3.clearkey' || v === CLEARKEY_SCHEME) return 'clearkey';
  return '';
}

/*
 * A licence server's address: http(s) only, the one way the TV's player and
 * Shaka reach one, and never the TV itself. Home runs on http://127.0.0.1:8080,
 * so a licence request there would reach Glasshouse's own API as the page,
 * whatever allowLoopback says of playlists.
 */
function licenseUrl(v) {
  var s = trim(v);
  var m = /^https?:\/\/(\[[^\]\s]+\]|[^\s\/?#:@]+)(?::\d+)?(?:[\/?#][^\s]*)?$/i.exec(s);
  // Required here, not at the top: iptv-parse requires this module.
  return m && !require('./iptv-parse').isLoopbackHost(m[1]) ? s : '';
}

// 16 bytes as lower-case hex, from hex or base64(url); null when it is neither. jwk: base64url only, as a JWK set has it.
function keyHex(value, jwk) {
  var s = text(value);
  if (!jwk && /^[0-9a-f]{32}$/i.test(s)) return s.toLowerCase();
  // A UUID's dashes, as an MPD's default_KID has them.
  if (!jwk && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return s.replace(/-/g, '').toLowerCase();
  if (!/^[a-z0-9+\/_-]{22}(?:==)?$/i.test(s)) return null;
  var norm = s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  var bytes = toBuffer(norm + '==', 'base64');
  if (bytes.length !== 16 || bytes.toString('base64').replace(/=+$/, '') !== norm) return null;
  return bytes.toString('hex');
}

// Headers for licence requests, from "a=1&b=2" (URL-encoded) or an object of strings.
function headerMap(value) {
  var out = {}, n = 0;
  var add = function (name, v) {
    name = trim(name);
    // A header name is a token; anything else would not reach the server as sent.
    if (!/^[!#$%&'*+.^_\x60|~0-9a-z-]{1,64}$/i.test(name) || /[\r\n]/.test(v) || n >= 20) return;
    out[name] = String(v).slice(0, 2048);
    n++;
  };
  if (typeof value === 'string') {
    value.split('&').forEach(function (pair) {
      if (!pair) return;
      var eq = pair.indexOf('='), rawName = eq < 0 ? pair : pair.slice(0, eq), rawValue = eq < 0 ? '' : pair.slice(eq + 1);
      var name, v;
      try {
        name = decodeURIComponent(rawName.replace(/\+/g, ' '));
        v = decodeURIComponent(rawValue.replace(/\+/g, ' '));
      } catch (e) { name = rawName; v = rawValue; }
      add(name, v);
    });
  } else if (record(value)) {
    for (var k in value) if (own(value, k) && typeof value[k] === 'string') add(k, value[k]);
  }
  return out;
}
function hasKeys(o) { for (var k in o) if (own(o, k)) return true; return false; }

/*
 * ClearKey's keys, { kid: key } in hex, from "KID:KEY,KID:KEY", a JSON map,
 * a W3C JWK set, or a data:application/json URL holding either; a licence
 * server's address instead; or null where it is none of these.
 */
function clearKeySource(value) {
  var source = value;
  if (typeof source === 'string') {
    var s = trim(source);
    if (!s) return { license: '', keys: {} };
    if (/^https?:\/\//i.test(s)) return licenseUrl(s) ? { license: licenseUrl(s), keys: {} } : null;
    try {
      if (/^data:/i.test(s)) {
        var m = /^data:application\/json(?:;charset=utf-8)?(;base64)?,(.*)$/i.exec(s);
        if (!m) return null;
        source = JSON.parse(m[1] ? toBuffer(m[2], 'base64').toString('utf8') : decodeURIComponent(m[2]));
      } else if (s.charAt(0) === '{') {
        source = JSON.parse(s);
      } else {
        var pairs = {};
        var parts = s.split(',');
        for (var i = 0; i < parts.length; i++) {
          var kv = parts[i].split(':');
          if (kv.length !== 2) return null;
          var kid = keyHex(kv[0]), key = keyHex(kv[1]);
          if (!kid || !key || (own(pairs, kid) && pairs[kid] !== key)) return null;
          pairs[kid] = key;
        }
        return { license: '', keys: pairs };
      }
    } catch (e) { return null; }
  }
  var keys = keysOf(source, true);
  return keys ? { license: '', keys: keys } : null;
}

/*
 * The keys of a W3C ClearKey JWK set ({ keys: [{ kty: 'oct', kid, k }] }) or
 * of a plain { kid: key } map, in hex; null when it holds none or a bad one.
 * strict: a JWK set's IDs and keys in base64url, as the W3C has them.
 */
function keysOf(value, strict) {
  var o = record(value);
  if (!o) return null;
  var out = {}, n = 0, kid, key;
  if (own(o, 'keys')) {
    if (Object.prototype.toString.call(o.keys) !== '[object Array]') return null;
    if (o.type !== undefined && o.type !== 'temporary') return null;
    for (var i = 0; i < o.keys.length; i++) {
      var item = record(o.keys[i]);
      if (!item || (item.kty !== undefined && item.kty !== 'oct') || (strict && item.kty !== 'oct')) return null;
      kid = keyHex(item.kid, strict);
      key = keyHex(item.k, strict);
      if (!kid || !key || (own(out, kid) && out[kid] !== key)) return null;
      out[kid] = key;
      n++;
    }
  } else {
    for (var id in o) {
      if (!own(o, id)) continue;
      kid = keyHex(id);
      key = keyHex(o[id]);
      if (!kid || !key) return null;
      out[kid] = key;
      n++;
    }
  }
  return n ? out : null;
}

function unsupported(value) { return { drm: 'unsupported', value: String(value || '').slice(0, 60) }; }

// Kodi 22's JSON: { "com.widevine.alpha": { "license": { "server_url", "req_headers", "keyids" }, ... } }.
function fromKodiJson(value) {
  var all;
  try { all = record(JSON.parse(value)); } catch (e) { all = null; }
  if (!all) return unsupported('inputstream.adaptive.drm');
  var firstType = '', found = {};
  for (var type in all) {
    if (!own(all, type)) continue;
    if (!firstType) firstType = type;
    var k = kind(type);
    if (k && !found[k]) found[k] = record(all[type]) || {};
  }
  // PlayReady first: the TV's own player plays it, with no library to load.
  var order = ['playready', 'widevine', 'clearkey'];
  for (var i = 0; i < order.length; i++) {
    var entry = found[order[i]];
    if (!entry) continue;
    var license = record(entry.license) || {}, ignored = [];
    for (var name in entry) if (own(entry, name) && name !== 'license' && name !== 'priority' && name !== 'optional_key_req_params') ignored.push(name);
    for (name in license) {
      if (own(license, name) && name !== 'server_url' && !(order[i] !== 'playready' && name === 'req_headers') && !(order[i] === 'clearkey' && name === 'keyids')) ignored.push('license.' + name);
    }
    if (order[i] === 'playready') {
      var params = record(entry.optional_key_req_params) || {};
      return done({ drm: 'playready', license: licenseUrl(license.server_url), customData: text(params.custom_data).slice(0, 2048) }, ignored);
    }
    if (order[i] === 'widevine') {
      return done({ drm: 'widevine', license: licenseUrl(license.server_url), headers: headerMap(license.req_headers) }, ignored);
    }
    var src = clearKeySource(license.keyids !== undefined ? license.keyids : text(license.server_url));
    if (!src) return unsupported('clearkey');
    return done({ drm: 'clearkey', license: src.license, headers: headerMap(license.req_headers), keys: src.keys }, ignored);
  }
  return unsupported(firstType || 'inputstream.adaptive.drm');
}

// Kodi 21's type|license|headers.
function fromLegacy(value) {
  var parts = value.split('|'), k = kind(parts[0]);
  if (k === 'clearkey') {
    var src = clearKeySource(trim(parts[1]));
    if (!src) return unsupported('clearkey');
    return done({ drm: 'clearkey', license: src.license, headers: headerMap(trim(parts[2])), keys: src.keys },
      parts.slice(3).join('').replace(/\s/g, '') ? ['license recipe'] : []);
  }
  if (k === 'widevine') return done({ drm: 'widevine', license: licenseUrl(parts[1]), headers: headerMap(trim(parts[2])) }, []);
  if (k === 'playready') return done({ drm: 'playready', license: licenseUrl(parts[1]), customData: '' }, trim(parts[2]) ? ['license headers'] : []);
  return unsupported(parts[0]);
}

// The deprecated license_type and license_key (url|headers|body|response).
function fromLicenseKey(type, props) {
  var k = kind(type), parts = first(props, LICENSE_KEYS).split('|'), ignored = [];
  if (!k) return unsupported(type);
  if (k !== 'playready' && parts.slice(2).join('').replace(/\s/g, '')) ignored.push('license recipe');
  if (first(props, LICENSE_DATA_KEYS)) ignored.push('license data');
  if (k === 'clearkey') {
    var src = clearKeySource(trim(parts[0]));
    if (!src) return unsupported('clearkey');
    return done({ drm: 'clearkey', license: src.license, headers: headerMap(trim(parts[1])), keys: src.keys }, ignored);
  }
  if (k === 'widevine') return done({ drm: 'widevine', license: licenseUrl(parts[0]), headers: headerMap(trim(parts[1])) }, ignored);
  if (trim(parts[1])) ignored.push('license headers');
  if (parts.slice(2).join('').replace(/\s/g, '')) ignored.push('license recipe');
  return done({ drm: 'playready', license: licenseUrl(parts[0]), customData: first(props, CUSTOM_DATA_KEYS).slice(0, 2048) }, ignored);
}

// Empty fields left out, so that what is kept for each channel stays short.
function done(c, ignored) {
  var out = { drm: c.drm };
  if (c.license) out.license = c.license;
  if (c.customData) out.customData = c.customData;
  if (c.headers && hasKeys(c.headers)) out.headers = c.headers;
  if (c.keys && hasKeys(c.keys)) out.keys = c.keys;
  if (ignored.length) out.ignored = ignored.slice(0, 10);
  return out;
}

/*
 * A channel's DRM from its Kodi properties: { drm: 'playready' | 'widevine'
 * | 'clearkey', license, customData (PlayReady), headers and keys (Widevine,
 * ClearKey), ignored: options the TV cannot apply }, { drm: 'unsupported' }
 * for any other system or a setting that cannot be read, or null for none.
 */
function fromProps(props) {
  if (!props) return null;
  var v = first(props, DRM_KEYS);
  if (v) return fromKodiJson(v);
  v = first(props, LEGACY_KEYS);
  if (v) return fromLegacy(v);
  v = first(props, TYPE_KEYS);
  return v ? fromLicenseKey(v, props) : null;
}

// A DASH manifest by its address (.mpd, or a panel's extension=mpd / output=mpd) or its Kodi manifest type.
function isDash(url, props) {
  if (props && /^mpd$/i.test(first(props, MANIFEST_KEYS))) return true;
  var u = String(url || '').split('#')[0];
  var q = u.indexOf('?'), p = q === -1 ? u : u.slice(0, q), query = q === -1 ? '' : u.slice(q);
  return /\.mpd$/i.test(p) || /[?&](?:extension|output|format)=mpd(?:&|$)/i.test(query);
}
// HLS by its address or manifest type: neither Shaka's DASH build nor the TV's DRM service plays it protected.
function isHls(url, props) {
  if (props && /^hls$/i.test(first(props, MANIFEST_KEYS))) return true;
  return /\.m3u8?(?:[?#]|$)/i.test(String(url || ''));
}

/*
 * What an MPD says of its protection: drm 'playready', 'widevine' or
 * 'clearkey' (in that order where it names several, as the TV's own player
 * takes PlayReady), 'unsupported' for only other systems, '' for none;
 * keyIds, its default_KIDs in hex; clearKey, whether it names ClearKey
 * itself. Read with a pattern, not a parser: only ContentProtection's
 * attributes are wanted, from the first part of a manifest of any size. The
 * mp4protection descriptor alone says only that a stream is encrypted.
 */
function mpdProtection(xml) {
  var s = String(xml || ''), out = { drm: '', keyIds: [], clearKey: false };
  var schemes = [], re = /<(?:[\w.-]+:)?ContentProtection\b([^>]*)>/gi, m;
  while ((m = re.exec(s))) {
    var attrs = m[1];
    var scheme = ((/\bschemeIdUri\s*=\s*["']([^"']*)["']/i.exec(attrs) || [])[1] || '').toLowerCase().trim();
    if (scheme && scheme !== MP4_PROTECTION_SCHEME) schemes.push(scheme);
    if (scheme === CLEARKEY_SCHEME || scheme === COMMON_KEY_SCHEME) out.clearKey = true;
    var kid = (/(?:^|\s)(?:[\w.-]+:)?default_KID\s*=\s*["']([^"']*)["']/i.exec(attrs) || [])[1];
    var hex = kid ? keyHex(kid) : null;
    if (hex && out.keyIds.indexOf(hex) === -1 && out.keyIds.length < 32) out.keyIds.push(hex);
  }
  if (schemes.indexOf(PLAYREADY_SCHEME) !== -1) out.drm = 'playready';
  else if (schemes.indexOf(WIDEVINE_SCHEME) !== -1) out.drm = 'widevine';
  else if (out.clearKey) out.drm = 'clearkey';
  else if (schemes.length) out.drm = 'unsupported';
  return out;
}

// Whether text is an MPD: its root element after an optional BOM, XML declaration and comments.
function looksLikeMpd(body) {
  var s = String(body || '').slice(0, 4096);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:[\w.-]+:)?MPD[\s>]/.test(s);
}

module.exports = {
  PLAYREADY_SCHEME: PLAYREADY_SCHEME,
  WIDEVINE_SCHEME: WIDEVINE_SCHEME,
  CLEARKEY_SCHEME: CLEARKEY_SCHEME,
  addProp: addProp,
  fromProps: fromProps,
  keysOf: keysOf,
  keyHex: keyHex,
  isDash: isDash,
  isHls: isHls,
  mpdProtection: mpdProtection,
  looksLikeMpd: looksLikeMpd
};
