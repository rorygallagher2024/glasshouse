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
 * The keys are kept on the TV and never sent back to the dashboards: they
 * are shown each server's address and name only.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var http = require('http');
var https = require('https');
var urlLib = require('url');
var msg = require('./say').msg;
var util = require('./util');

// The Jellyfin apps that open an item from its id, by app id.
var APPS = { 'org.litefin.app': true };
var MAX_RESULTS = 24;
var TIMEOUT_MS = 6000;
var MAX_BODY = 1024 * 1024;
var MAX_URL = 300;
var KEY_RE = /^[0-9a-f]{32}$/i;
var ID_RE = /^[A-Za-z0-9-]{1,64}$/;

var MAX_SERVERS = 5;

/*
 * Root certificates for a TV whose own list is too old for the server's
 * certificate: webOS 4's Node 0.12 predates Let's Encrypt's ISRG Root X1. A
 * request that fails the certificate check is tried once more with these, as
 * lib/fetch does.
 */
var caFile = path.join(__dirname, 'ca-roots.pem');
var caPem = null;
var CERT_RE = /CERT|certificate|SELF_SIGNED|UNABLE_TO_(?:VERIFY|GET)|unable to (?:verify|get)/i;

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
  if (key && !KEY_RE.test(key)) return cb({ ok: false, error: msg('srv.home.jellyfinBadKey', 'an API key is 32 letters and digits, as Jellyfin shows it') });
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

function bundledRoots() {
  if (caPem === null) {
    try { caPem = fs.readFileSync(caFile, 'utf8'); } catch (e) { caPem = ''; }
  }
  return caPem;
}

/*
 * cb(parsed JSON) for a 200 answer, cb(null, why) for anything else, where why
 * is 'certificate' when the HTTPS certificate was refused, with Glasshouse's
 * own root certificates too.
 */
function get(address, headers, ms, cb) {
  request(address, headers, ms, null, function (v, err) {
    if (v || !err || !CERT_RE.test(String(err.code || '') + ' ' + String(err.message || ''))) return cb(v);
    var roots = bundledRoots();
    if (!roots) return cb(null, 'certificate');
    request(address, headers, ms, roots, function (again, err2) {
      if (again) return cb(again);
      cb(null, err2 && CERT_RE.test(String(err2.code || '') + ' ' + String(err2.message || '')) ? 'certificate' : undefined);
    });
  });
}

// cb(parsed JSON) for a 200 answer, cb(null, error) for anything else.
function request(address, headers, ms, ca, cb) {
  var done = false;
  function finish(v, err) { if (!done) { done = true; cb(v, err); } }
  /** @type {any} */
  var opts = urlLib.parse(address);
  opts.headers = headers;
  if (opts.protocol === 'https:' && util.tlsCurves) opts.ecdhCurve = util.tlsCurves;
  if (ca) opts.ca = [ca];
  var req;
  try {
    req = (opts.protocol === 'https:' ? https : http).get(opts, function (res) {
      if (res.statusCode !== 200) { res.resume(); return finish(null); }
      var body = '', size = 0;
      res.setEncoding('utf8');
      res.on('data', function (d) {
        size += d.length;
        if (size > MAX_BODY) { req.abort(); return finish(null); }
        body += d;
      });
      res.on('end', function () {
        try { finish(JSON.parse(body)); } catch (e) { finish(null); }
      });
      res.on('error', function () { finish(null); });
    });
  } catch (e) { return finish(null, e); }
  req.on('error', function (e) { finish(null, e); });
  req.setTimeout(ms, function () { req.abort(); finish(null); });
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
function launchParams(itemId, title) {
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
