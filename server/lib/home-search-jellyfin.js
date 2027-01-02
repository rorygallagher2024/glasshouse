/*
 * lib/home-search-jellyfin.js - films and series on the owner's Jellyfin
 * server, for Glasshouse Home's search (lib/home-search)
 *
 * LG's catalogue knows nothing of a Jellyfin library, so the same query goes
 * to /Items on each server saved with an API key, at most MAX_SERVERS, and
 * their films and series are offered on a Jellyfin app on the TV beside LG's.
 *
 * Litefin (org.litefin.app, 2.12) opens an item's page when launched with
 * { itemId, title }, the item's Jellyfin id; it ignores an id that is not 1
 * to 64 letters, digits and dashes. Jellyfin's ids are 32 hex digits.
 * Checked on a C3 (webOS 11.2) against Jellyfin 10.11, December 2026.
 *
 * AIOStreams opens one from { link: aiostreams://item/<id>?server=<address> },
 * in a version that takes links; none is released yet.
 *
 * The keys are kept on the TV and never sent back to the dashboards: they
 * are shown each server's address and name only.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var msg = require('./say').msg;
var util = require('./util');
var keyed = require('./keyedrequest');

// The Jellyfin apps that open an item from its id, by app id.
var APPS = { 'org.litefin.app': true, 'io.github.viren070.aiostreams': true };
var MAX_RESULTS = 24;
var TIMEOUT_MS = 6000;
var MAX_BODY = 1024 * 1024;
var MAX_URL = 300;
// Compatible servers' keys are longer than Jellyfin's; sent inside a quoted header value.
var KEY_RE = /^[\x21\x23-\x26\x28-\x5b\x5d-\x7e]{1,2048}$/;
var ID_RE = /^[A-Za-z0-9-]{1,64}$/;

var MAX_SERVERS = 5;

var stateDir = '/var/lib/tvweb';
var requestFn = null;
var timeoutMs = TIMEOUT_MS;

function init(opts) {
  opts = opts || {};
  if (opts.stateDir) stateDir = opts.stateDir;
  requestFn = typeof opts.request === 'function' ? opts.request : get;
  timeoutMs = opts.timeoutMs || TIMEOUT_MS;
}

function settingsFile() { return path.join(stateDir, 'home-jellyfin.json'); }

// The saved servers: [{ url, key, name }], in the order they were added.
function read() {
  var raw = util.readJson(settingsFile(), null) || {};
  var list = Object.prototype.toString.call(raw.servers) === '[object Array]' ? raw.servers : [];
  var out = [];
  list.forEach(function (s) {
    var url = s && serverUrl(s.url);
    if (!url || typeof s.key !== 'string' || !KEY_RE.test(s.key) || indexOf(out, url) !== -1 || out.length >= MAX_SERVERS) return;
    out.push({ url: url, key: s.key, name: typeof s.name === 'string' ? s.name.slice(0, 80) : '' });
  });
  return out;
}

function indexOf(servers, url) {
  for (var i = 0; i < servers.length; i++) if (servers[i].url === url) return i;
  return -1;
}

function configured() { return read().length > 0; }

// What the dashboards are shown: never the keys.
function settings() {
  return { servers: read().map(function (s) { return { url: s.url, name: s.name }; }), max: MAX_SERVERS };
}

// A server's address without a trailing slash, or null for one that is not http(s).
function serverUrl(v) {
  var s = String(v || '').replace(/^\s+|\s+$/g, '').replace(/\/+$/, '');
  if (!s || s.length > MAX_URL || !/^https?:\/\/[^\s\/?#]+(\/[^\s?#]*)?$/i.test(s)) return null;
  return s;
}

/*
 * The dashboards' save: { url, key } adds a server, or replaces the one at the
 * same address, where an empty key keeps its key; { remove: url } removes one.
 * A server is tried before it is kept, so a typo is told at once rather than
 * as a search that finds nothing.
 */
function save(body, cb) {
  body = body || {};
  var servers = read();
  if (typeof body.remove === 'string') {
    var at = indexOf(servers, serverUrl(body.remove));
    if (at === -1) return cb({ ok: false, error: msg('srv.home.jellyfinGone', 'that server is no longer saved') });
    servers.splice(at, 1);
    return store(servers, cb);
  }
  var url = serverUrl(body.url);
  if (!url) return cb({ ok: false, error: msg('srv.home.jellyfinBadUrl', 'the address must start with http:// or https://') });
  var key = String(body.key || '').replace(/\s+/g, '');
  if (key && !KEY_RE.test(key)) return cb({ ok: false, error: msg('srv.home.jellyfinBadKey', 'the API key isn\u2019t valid: copy it exactly as the server shows it') });
  var same = indexOf(servers, url);
  if (!key && same !== -1) key = servers[same].key;
  if (!key) return cb({ ok: false, error: msg('srv.home.jellyfinNoKey', 'an API key is needed') });
  if (same === -1 && servers.length >= MAX_SERVERS) {
    return cb({ ok: false, error: msg('srv.home.jellyfinFull', 'at most {n} servers can be saved', { n: MAX_SERVERS }) });
  }
  ask(url, key, '/System/Info', function (info, why) {
    if (!info && why === 'certificate') {
      return cb({ ok: false, error: msg('srv.home.jellyfinCert', 'the server\u2019s HTTPS certificate was not accepted: one it signed itself cannot be checked, so use http:// or a certificate from a public authority such as Let\u2019s Encrypt') });
    }
    if (!info) return cb({ ok: false, error: msg('srv.home.jellyfinNoAnswer', 'the Jellyfin server did not answer with that address and key') });
    var server = { url: url, key: key, name: typeof info.ServerName === 'string' ? info.ServerName.slice(0, 80) : '' };
    // Read again: another save may have finished while this server answered.
    servers = read();
    same = indexOf(servers, url);
    if (same === -1) servers.push(server);
    else servers[same] = server;
    store(servers, function (r) {
      if (r.ok) r.added = { url: server.url, name: server.name };
      cb(r);
    });
  });
}

function store(servers, cb) {
  try {
    if (!servers.length) util.unlinkQuiet(settingsFile());
    else util.writeJsonAtomic(settingsFile(), { servers: servers }, 384);
  } catch (e) {
    return cb({ ok: false, error: msg('srv.home.jellyfinSave', 'could not save the Jellyfin server') });
  }
  var shown = settings();
  cb({ ok: true, servers: shown.servers, max: shown.max });
}

function ask(base, key, pathQuery, cb) {
  requestFn(base + pathQuery, { Authorization: 'MediaBrowser Client="Glasshouse", Token="' + key + '"', Accept: 'application/json' }, timeoutMs, cb);
}

/*
 * cb(parsed JSON) for a 200 answer, cb(null, why) for anything else, where why
 * is 'certificate' when the HTTPS certificate was refused, with Glasshouse's
 * own root certificates too.
 */
function get(address, headers, ms, cb) {
  keyed.request({ url: address, headers: headers, ms: ms, max: MAX_BODY }, function (err, buf) {
    if (err) return cb(null, err.kind === 'certificate' ? 'certificate' : undefined);
    var v = null;
    try { v = JSON.parse(buf.toString('utf8')); } catch (e) { /* not Jellyfin */ }
    cb(v);
  });
}

/*
 * The saved servers' films and series for a query, as home-search's entries,
 * each on every Jellyfin app the TV may have: cb([]) where none is saved or
 * none answers, so LG's titles are never held back by them. The servers are
 * asked side by side, and their titles kept in the order the servers were added.
 */
function find(query, cb) {
  var servers = read();
  if (!servers.length) return cb([]);
  var pathQuery = '/Items?searchTerm=' + encodeURIComponent(query) +
    '&IncludeItemTypes=Movie,Series&Recursive=true&Limit=' + MAX_RESULTS +
    '&Fields=Genres,ProductionYear&EnableTotalRecordCount=false';
  var found = [], left = servers.length;
  servers.forEach(function (s, n) {
    ask(s.url, s.key, pathQuery, function (r) {
      found[n] = entries(s.url, r);
      if (--left) return;
      cb([].concat.apply([], found));
    });
  });
}

function entries(base, reply) {
  var out = [];
  ((reply && reply.Items) || []).forEach(function (item) {
    var e = entry(base, item);
    if (!e) return;
    Object.keys(APPS).forEach(function (app) {
      var copy = {};
      Object.keys(e).forEach(function (k) { copy[k] = e[k]; });
      copy.app = app;
      if (app === 'io.github.viren070.aiostreams') copy.itemId = 'aiostreams://item/' + e.itemId + '?server=' + encodeURIComponent(base.replace(/\/\/[^\/]*@/, '//'));
      out.push(copy);
    });
  });
  return out;
}

function entry(base, item) {
  if (!item || typeof item.Name !== 'string' || typeof item.Id !== 'string' || !ID_RE.test(item.Id)) return null;
  if (item.Type !== 'Movie' && item.Type !== 'Series') return null;
  var tag = item.ImageTags && item.ImageTags.Primary;
  var ticks = typeof item.RunTimeTicks === 'number' ? item.RunTimeTicks : 0;
  return {
    title: item.Name,
    kind: item.Type === 'Movie' ? 'film' : 'series',
    year: typeof item.ProductionYear === 'number' ? item.ProductionYear : null,
    // A tick is 100 ns.
    minutes: ticks > 0 ? Math.round(ticks / 600000000) : null,
    genre: Object.prototype.toString.call(item.Genres) === '[object Array]' ? item.Genres.slice(0, 3).join(', ') : '',
    rating: typeof item.OfficialRating === 'string' ? item.OfficialRating : '',
    poster: typeof tag === 'string' ? base + '/Items/' + item.Id + '/Images/Primary?maxHeight=360&tag=' + encodeURIComponent(tag) : '',
    itemId: item.Id
  };
}

function handles(app) { return APPS.hasOwnProperty(app); }

// What the app is launched with to open the item.
function launchParams(app, itemId, title) {
  if (app === 'io.github.viren070.aiostreams') return { link: itemId };
  return { itemId: itemId, title: String(title || '') };
}

module.exports = {
  init: init,
  settings: settings,
  configured: configured,
  save: save,
  find: find,
  handles: handles,
  launchParams: launchParams
};
