'use strict';
/*
 * lib/immich.js - the owner's Immich albums, as pictures for the Picture frame
 * (lib/art)
 *
 * One server, with an API key, and the albums picked from it. The key:
 *  - is kept in a file of its own that only root can read, and never sent back
 *    to a dashboard, logged, put in a backup or passed to another program;
 *  - goes only to the address it was typed with, in a header (lib/keyedrequest).
 *    A new address needs the key typed again, or whoever could change the
 *    address could have it sent to them;
 *  - goes unencrypted only within the home: http:// is refused for an address
 *    on the internet, and the address looked up is the one connected to.
 *
 * Immich's album filter came with 1.135. A server that does not know it could
 * leave it out and answer with pictures from the whole library, so an album
 * that cannot exist is asked for first: any picture for it, and nothing is
 * shown. Several albums asked for together answer with what is in all of them,
 * so each is asked for on its own.
 *
 * The preview Immich keeps of each picture is fetched, 1440 pixels high unless
 * the server was told otherwise, never the original.
 *
 * Strict ES5: runs on node 0.12.
 */
var path = require('path');
var net = require('net');
var dns = require('dns');
var crypto = require('crypto');
var urlLib = require('url');
var msg = require('./say').msg;
var util = require('./util');
var keyed = require('./keyedrequest');

var MAX_ALBUMS = 20;
var MAX_LISTED = 1000;
var MAX_URL = 300;
var MAX_JSON = 4 * 1024 * 1024;
var MAX_PICTURE = 12 * 1024 * 1024;
var TIMEOUT_MS = 10000;
// How many pictures of an album are asked for at a time, and for how long they are used.
var BATCH = 60;
var BATCH_MS = 30 * 60 * 1000;
var KEY_RE = /^[A-Za-z0-9_-]{16,200}$/;
var UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// All a key needs here: seeing the albums, what is in them, and the pictures.
var NEEDED = ['album.read', 'asset.read', 'asset.view'];

var stateDir = '/var/lib/tvweb';
var requestFn = keyed.request;
var lookupFn = function (host, cb) { dns.lookup(host, function (err, address) { cb(err, address); }); };
/** @type {{ url: string, key: string, wide: boolean, albums: Array<{ id: string, name: string }> } | null} */
var server = null;
var checked = false;     // that this server keeps to an album, since the start
var batches = {};        // album id -> { at, pictures }

function file() { return path.join(stateDir, 'art-immich.json'); }

function init(opts) {
  opts = opts || {};
  if (opts.stateDir) stateDir = opts.stateDir;
  requestFn = opts.request || keyed.request;
  if (opts.lookup) lookupFn = opts.lookup;
  checked = false;
  batches = {};
  server = read();
}

function read() {
  var raw = util.readJson(file(), null);
  var url = raw && serverUrl(raw.url);
  if (!url || typeof raw.key !== 'string' || !KEY_RE.test(raw.key)) return null;
  return { url: url, key: raw.key, wide: raw.wide === true, albums: readAlbums(raw.albums) };
}

function readAlbums(list) {
  var seen = {}, out = [];
  (Array.isArray(list) ? list : []).forEach(function (a) {
    if (!a || !UUID_RE.test(String(a.id)) || seen[a.id] || out.length >= MAX_ALBUMS) return;
    seen[a.id] = true;
    out.push({ id: String(a.id), name: String(a.name || '').slice(0, 200) });
  });
  return out;
}

function store(next) {
  try {
    if (next) util.writeJsonAtomic(file(), next, 384);
    else util.unlinkQuiet(file());
  } catch (e) { return false; }
  server = next;
  return true;
}

// The address without a trailing slash or /api, or null for one that is not
// http(s) or carries a name and password.
function serverUrl(v) {
  var s = String(v || '').replace(/^\s+|\s+$/g, '').replace(/\/+$/, '').replace(/\/api$/i, '');
  if (!s || s.length > MAX_URL || !/^https?:\/\/[^\s\/?#@]+(\/[^\s?#@]*)?$/i.test(s)) return null;
  var u = urlLib.parse(s);
  return u.hostname ? String(u.protocol) + '//' + String(u.host) + (u.pathname && u.pathname !== '/' ? u.pathname : '') : null;
}

// An address within the home, or on a private network such as Tailscale's.
function isLocal(ip) {
  var v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return /^(10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(v4[1]);
  return /^(::1$|fe[89ab][0-9a-f]:|f[cd][0-9a-f]{2}:)/i.test(ip);
}

/*
 * What went wrong, in words that hold nothing of the key, the address or the
 * server's answer.
 */
function reason(err) {
  var kind = err && err.kind, status = err && err.status;
  if (kind === 'public') return msg('srv.immich.publicHttp', 'This server is on the internet, so its address must start with https://, or the key would be sent unprotected.');
  if (kind === 'certificate') return msg('srv.immich.certificate', 'The server\u2019s HTTPS certificate was not accepted. One it signed itself cannot be checked.');
  if (kind === 'library') return msg('srv.immich.library', 'This version of Immich cannot be asked for one album. Immich 1.135 or later is needed.');
  if (kind === 'format') return msg('srv.immich.format', 'Immich keeps its previews as {format}, which the TV cannot show. Choose JPEG for them in Immich\u2019s image settings.', { format: err.format });
  if (status === 401) return msg('srv.immich.key', 'Immich did not accept the API key.');
  if (status === 403) return msg('srv.immich.permission', 'The API key is not allowed to read the albums. It needs album.read, asset.read and asset.view.');
  if (status === 400) return msg('srv.immich.library', 'This version of Immich cannot be asked for one album. Immich 1.135 or later is needed.');
  return msg('srv.immich.noAnswer', 'Immich did not answer at that address. Type the one it opens at in a browser.');
}
/** @returns {any} */
function kindOf(kind) {
  /** @type {any} */
  var e = new Error(kind);
  e.kind = kind;
  return e;
}

// One call to a server: cb(error) or cb(null, Buffer).
function ask(sv, method, pathQuery, body, max, cb) {
  function send(address) {
    var headers = { 'x-api-key': sv.key, Accept: body === null && max === MAX_PICTURE ? 'image/jpeg' : 'application/json' };
    if (body !== null) headers['Content-Type'] = 'application/json';
    /** @type {any} */
    var o = { url: sv.url + '/api' + pathQuery, method: method, headers: headers, ms: TIMEOUT_MS, max: max };
    if (body !== null) o.body = JSON.stringify(body);
    if (address) o.address = address;
    requestFn(o, cb);
  }
  if (/^https:/.test(sv.url)) return send('');
  var host = String(urlLib.parse(sv.url).hostname);
  if (net.isIP(host)) return isLocal(host) ? send(host) : cb(kindOf('public'));
  lookupFn(host, function (err, address) {
    if (err || !address) return cb(kindOf('network'));
    if (!isLocal(address)) return cb(kindOf('public'));
    send(address);
  });
}

function askJson(sv, method, pathQuery, body, cb) {
  ask(sv, method, pathQuery, body, MAX_JSON, function (err, buf) {
    if (err) return cb(err);
    var v;
    try { v = JSON.parse(buf.toString('utf8')); } catch (e) { return cb(kindOf('network')); }
    cb(null, v);
  });
}

// The server's albums, by name: [{ id, name, count }].
function albumsOf(sv, cb) {
  askJson(sv, 'GET', '/albums', null, function (err, list) {
    if (err) return cb(err);
    if (!Array.isArray(list)) return cb(kindOf('network'));
    var out = [];
    list.forEach(function (a) {
      if (!a || !UUID_RE.test(String(a.id)) || out.length >= MAX_LISTED) return;
      out.push({ id: String(a.id), name: String(a.albumName || '').slice(0, 200), count: Number(a.assetCount) || 0 });
    });
    out.sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
    cb(null, out);
  });
}

function picturesOf(sv, album, size, cb) {
  askJson(sv, 'POST', '/search/random', { albumIds: [album], type: 'IMAGE', size: size }, function (err, list) {
    if (err) return cb(err);
    if (!Array.isArray(list)) return cb(kindOf('network'));
    cb(null, list.filter(function (a) { return a && UUID_RE.test(String(a.id)) && a.type === 'IMAGE' && a.visibility !== 'locked' && !a.isTrashed; }));
  });
}

// A random version 4 UUID: an album that does not exist.
function noAlbum() {
  var h = crypto.randomBytes(16).toString('hex');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20);
}

/*
 * cb(null) where the server keeps to the album it is asked for. One that
 * refuses an album that does not exist keeps to it too, but 400 is also how a
 * version without the filter answers, which the first real album then shows.
 */
function checkAlbums(sv, cb) {
  picturesOf(sv, noAlbum(), 1, function (err, list) {
    if (err) return cb(err.status === 400 || err.status === 404 ? null : err);
    cb(list.length ? kindOf('library') : null);
  });
}

// Whether the key can do more than read pictures: cb(true or false), false where the server does not say.
function keyIsWide(sv, cb) {
  askJson(sv, 'GET', '/api-keys/me', null, function (err, me) {
    if (err || !me || !Array.isArray(me.permissions)) return cb(false);
    cb(me.permissions.some(function (p) { return NEEDED.indexOf(p) === -1; }));
  });
}

/**
 * For the dashboard: never the key. null with no server.
 */
function status() {
  if (!server) return null;
  return { url: server.url, wide: server.wide, albums: server.albums.map(function (a) { return { id: a.id, name: a.name }; }), max: MAX_ALBUMS };
}

/*
 * The server and its key, tried before they are kept. An empty key keeps the
 * one there is, for the same address only. cb({ ok, albums }), as list().
 */
function connect(body, cb) {
  var url = serverUrl(body && body.url);
  if (!url) return cb({ ok: false, error: msg('srv.home.jellyfinBadUrl', 'the address must start with http:// or https://') });
  var key = String((body && body.key) || '').replace(/\s+/g, '');
  var same = server && server.url === url ? server : null;
  if (!key && same) key = same.key;
  if (!KEY_RE.test(key)) return cb({ ok: false, error: msg('srv.immich.badKey', 'Type the API key as Immich shows it.') });
  var sv = { url: url, key: key, wide: false, albums: same ? same.albums : [] };
  albumsOf(sv, function (err, list) {
    if (err) return cb({ ok: false, error: reason(err) });
    checkAlbums(sv, function (err2) {
      if (err2) return cb({ ok: false, error: reason(err2) });
      keyIsWide(sv, function (wide) {
        sv.wide = wide;
        tryOne(sv, list, function (err3) {
          if (err3) return cb({ ok: false, error: reason(err3) });
          if (!store(sv)) return cb({ ok: false, error: msg('srv.immich.save', 'Immich could not be saved on the TV.') });
          checked = true;
          batches = {};
          cb({ ok: true, albums: list });
        });
      });
    });
  });
}

// One picture fetched, so that a key without its permissions, an Immich
// without the filter and previews the TV cannot show are said at once.
function tryOne(sv, albums, cb) {
  var full = albums.filter(function (a) { return a.count > 0; }).sort(function (a, b) { return b.count - a.count; })[0];
  if (!full) return cb(null);
  picturesOf(sv, full.id, 1, function (err, pictures) {
    if (err || !pictures.length) return cb(err || null);
    fetchFrom(sv, pictures[0].id, cb);
  });
}

function list(cb) {
  if (!server) return cb({ ok: false, error: 'no Immich server is saved' });
  albumsOf(server, function (err, albums) {
    if (err) return cb({ ok: false, error: reason(err) });
    cb({ ok: true, albums: albums });
  });
}

// The albums to show, by id; their names are the server's.
function choose(ids, cb) {
  if (!Array.isArray(ids)) return cb({ ok: false, error: 'albums must be a list' });
  var sv = server;
  if (!sv) return cb({ ok: false, error: 'no Immich server is saved' });
  if (ids.length > MAX_ALBUMS) return cb({ ok: false, error: 'at most ' + MAX_ALBUMS + ' albums' });
  list(function (r) {
    if (!r.ok) return cb(r);
    if (server !== sv) return cb({ ok: false, error: 'no Immich server is saved' });
    var albums = r.albums.filter(function (a) { return ids.indexOf(a.id) !== -1; });
    if (!store({ url: sv.url, key: sv.key, wide: sv.wide, albums: readAlbums(albums) })) {
      return cb({ ok: false, error: msg('srv.immich.save', 'Immich could not be saved on the TV.') });
    }
    batches = {};
    cb({ ok: true });
  });
}

function forget() {
  batches = {};
  checked = false;
  store(null);
  // Said to be gone only once it is.
  return !util.existsQuiet(file());
}

function sourceKey(album) {
  return server ? 'im-' + crypto.createHash('sha1').update(server.url + '\n' + album.id).digest('hex').slice(0, 12) : '';
}
function sources() { return server ? server.albums.map(sourceKey) : []; }
function albumBySource(key) {
  return (server ? server.albums : []).filter(function (a) { return sourceKey(a) === key; })[0] || null;
}

function batchOf(sv, album, cb) {
  var b = batches[album.id];
  if (b && b.pictures.length && Date.now() - b.at < BATCH_MS) return cb(null, b.pictures);
  function get(err) {
    if (err) return cb(err);
    if (server === sv) checked = true;
    picturesOf(sv, album.id, BATCH, function (err2, pictures) {
      if (err2) return cb(err2);
      if (server === sv) batches[album.id] = { at: Date.now(), pictures: pictures };
      cb(null, pictures);
    });
  }
  if (checked) return get(null);
  checkAlbums(sv, get);
}

/**
 * A picture of an album for lib/art: cb(error), cb(null, null) with none, or
 * cb(null, pick), one of those with the lowest rank(key): 0 for a new one.
 */
function pick(source, rank, cb) {
  var album = albumBySource(source), sv = server;
  if (!album || !sv) return cb(null, null);
  batchOf(sv, album, function (err, pictures) {
    if (err) return cb(new Error(reason(err)));
    if (!pictures.length) return cb(null, null);
    var least = Infinity, from = [];
    pictures.forEach(function (p) {
      var r = rank(itemKey(source, p.id));
      if (r < least) { least = r; from = []; }
      if (r === least) from.push(p);
    });
    var p = from[Math.floor(Math.random() * from.length)];
    // Used once: the next batch is another random one.
    var b = batches[album.id];
    if (b) b.pictures = b.pictures.filter(function (o) { return o !== p; });
    var day = /^(\d{4})-\d\d-\d\d/.exec(String(p.localDateTime || p.fileCreatedAt || ''));
    cb(null, {
      key: itemKey(source, p.id), collection: source, immich: p.id,
      info: { title: album.name, artist: '', date: day ? day[1] : '', day: day ? day[0] : '', credit: 'Immich' }
    });
  });
}

function itemKey(source, id) {
  return 'im-' + crypto.createHash('sha1').update(source + '\n' + id).digest('hex').slice(0, 16);
}

// The preview of one picture: cb(error) or cb(null, Buffer).
function fetch(id, cb) {
  if (!server || !UUID_RE.test(String(id))) return cb(new Error(reason(null)));
  fetchFrom(server, id, function (err, buf) {
    if (!err) return cb(null, buf);
    /** @type {any} */
    var e = new Error(reason(err));
    // This picture's fault and not the server's: another may do.
    e.refused = err.kind === 'format' || err.kind === 'big' || err.status === 404;
    cb(e);
  });
}

// What a preview is kept as where that is not JPEG, by its first bytes.
function otherFormat(buf) {
  if (buf.length < 12) return '';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'WebP';
  if (buf.readUInt16BE(0) === 0xFF0A || buf.toString('ascii', 4, 8) === 'JXL ') return 'JPEG XL';
  return '';
}
function fetchFrom(sv, id, cb) {
  ask(sv, 'GET', '/assets/' + id + '/thumbnail?size=preview', null, MAX_PICTURE, function (err, buf) {
    if (err) return cb(err);
    var format = otherFormat(buf);
    if (!format) return cb(null, buf);
    var e = kindOf('format');
    e.format = format;
    cb(e);
  });
}

module.exports = {
  init: init, status: status, connect: connect, list: list, choose: choose, forget: forget,
  sources: sources, has: function (key) { return !!albumBySource(key); }, pick: pick, fetch: fetch, isLocal: isLocal, serverUrl: serverUrl
};
