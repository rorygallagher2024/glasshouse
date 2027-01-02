/*
 * lib/home-search.js - films and series across the TV's apps, for Glasshouse
 * Home's search (lib/home)
 *
 * LG's own Search (com.webos.app.voice) asks com.webos.service.nlpmanager,
 * which answers from LG's catalogue: one result for each title on each
 * streaming service, with the service's id (the app's id) and an item id. A
 * title's item detail, from com.webos.service.sdx, names the id the app
 * itself knows it by, and applicationManager puts that into the app's own
 * deeplinkingParams template (its appinfo.json) when launched with
 * replaceParams, as LG's Search does. On a G3 (webOS 9.2.2) Prime Video,
 * Netflix and HBO Max opened at the title this way.
 *
 * Only apps this TV has are offered: the rest are counted, not shown. Only
 * a title from the last search can be opened, so this is not a way to launch
 * anything at all.
 *
 * webOS 4 (a B8, 4.4.3) answers the same search with less in each title: no
 * type, which is the category it is listed under, and no launch parameter,
 * whose item id is its content_set_id and content_id joined by "|", as LG's
 * Search there asks for the detail. Item detail answers there only through
 * sdp_secure, and LG's Search puts the id into the app's deeplinkingParams
 * itself.
 *
 * Both services reach LG's catalogue on the host sdx names for them
 * (GB.nextlgsdp.com on a G3 in the UK). Where the ad blocker's table holds it,
 * search is unavailable: the view hides it and both routes refuse, rather
 * than asking LG and failing. The saved Search setting is kept, so search
 * comes back when the blocker changes. With a Jellyfin server set, it stays:
 * only the servers are asked, and nothing goes to LG.
 *
 * Where a Jellyfin server is set (lib/home-search-jellyfin), it is asked the
 * same query beside LG, and its films and series join LG's titles on the
 * Jellyfin app, a title on both as one. LG's titles wait for the servers at
 * most JELLYFIN_GRACE_MS after they come, so a server that is asleep or off
 * delays a search by that, not by its whole timeout.
 *
 * Strict ES5: runs on node 0.12.
 */
var msg = require('./say').msg;
var jellyfin = require('./home-search-jellyfin');

var SEARCH = 'com.webos.service.nlpmanager/search';
var DETAIL = 'com.webos.service.sdx/send';
// LG's Search asks for 24 a category; it took under a second on a G3.
var MAX_RESULTS = 24;
var SEARCH_TIMEOUT_MS = 10000;
// How long LG's titles wait for the Jellyfin servers once they have come.
var JELLYFIN_GRACE_MS = 1000;
var graceMs = JELLYFIN_GRACE_MS;
var MAX_QUERY = 80;
// The sdx services search and item detail use, whose host is looked up.
var HOST_SERVICES = ['sdp_nlp', 'sdp_onnow'];
var HOST_RETRY_MS = 60000;

var lunaFn = null;
var SubscriptionType = null;
var appsFn = null;
var openedFn = null;
var enabledFn = null;
var appInfoLaunchFn = null;
var blockedByFn = null;
// LG's hosts for search, lower case, once sdx has named them.
var hosts = {};
var hostsAsked = 0;
var current = null;
var generation = 0;
// The last search's titles by id: { apps: { appId: itemId } }.
var listed = {};

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  SubscriptionType = opts.Subscription || null;
  appsFn = opts.apps || function (cb) { cb([]); };
  openedFn = opts.opened || function () {};
  enabledFn = opts.enabled || function () { return true; };
  appInfoLaunchFn = opts.appInfoLaunch || function () { return false; };
  blockedByFn = opts.blockedBy || function () { return null; };
  graceMs = opts.jellyfinGraceMs || JELLYFIN_GRACE_MS;
  jellyfin.init(opts.jellyfin);
  listed = {};
  hosts = {};
  hostsAsked = 0;
  readHosts();
}

/*
 * sdx's request headers for a service name its host (HOST, beside
 * credentials that are not kept). Asked again a minute
 * after a failed or empty answer; once known it is kept, as it follows the
 * TV's LG service country.
 */
function readHosts() {
  if (!lunaFn || Date.now() - hostsAsked < HOST_RETRY_MS) return;
  hostsAsked = Date.now();
  HOST_SERVICES.forEach(function (name) {
    if (hosts[name]) return;
    luna('com.webos.service.sdx/getHttpHeaderForServiceRequest', { serviceName: name }, function (r) {
      var host = r && typeof r.HOST === 'string' ? r.HOST.toLowerCase() : '';
      if (/^[a-z0-9.-]+$/.test(host)) hosts[name] = host;
    });
  });
}

/*
 * { host, by: 'level' | 'list' } where the ad blocker blocks a host search
 * needs, or null. Null too while the hosts are not yet known: search then
 * asks LG, and says so if LG does not answer.
 */
function blocked() {
  readHosts();
  var hit = null;
  Object.keys(hosts).forEach(function (name) {
    var host = hosts[name];
    var by = hit ? null : blockedByFn(host);
    if (by) hit = { host: host, by: by };
  });
  return hit;
}

// The block that takes search away: none while a Jellyfin server is set.
function unavailable() {
  var b = blocked();
  return b && !jellyfin.configured() ? b : null;
}

function refusal() {
  if (!enabledFn()) return { ok: false, error: msg('srv.home.searchOff', 'search is switched off in Glasshouse Home\'s settings') };
  var b = blocked();
  if (!b) return null;
  var no = { ok: false, error: msg('srv.home.searchBlocked', 'the ad blocker blocks {host}, which LG\'s search needs', { host: b.host }) };
  // `blocked` closes Search on the TV, so only where nothing is left to search.
  if (unavailable()) no.blocked = b;
  return no;
}

function luna(uri, payload, cb) {
  if (!lunaFn) return cb(null);
  lunaFn(uri, payload, function (r) { cb(r || null); });
}

function words(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9À-\uffff]+/g, ' ').replace(/^ | $/g, '');
}

function yearOf(date) {
  var m = /^(\d{4})/.exec(String(date || ''));
  return m ? Number(m[1]) : null;
}

/*
 * The documents LG's answer lists, from searchResult. Each category is its own
 * result list, films then series, so LG's order is kept within each.
 */
function documents(reply) {
  var out = [];
  var data = reply && reply.result && reply.result.ResponseData;
  (data || []).forEach(function (d) {
    var results = d && d.ActionData && d.ActionData.response && d.ActionData.response.results;
    (results || []).forEach(function (res) {
      (res && res.doc || []).forEach(function (doc) { out.push({ doc: doc, category: res.domain }); });
    });
  });
  return out;
}

/*
 * Trailers are never offered or opened. LG marks none: its catalogue lists
 * Prime Video's "Sneak Peek" films (5 to 10 minutes), "Dune: Part Two Extended
 * Preview" (10) and "First Look Teaser" (1) as films, and numbers "Teaser
 * Trailer: Season 1" as an episode. Titles with the words are real too
 * (Trailer Park Boys, Trailer War at 113 minutes), so a promo's word must
 * come with a short running time, or, where there is none, end the name or
 * stand before its colon or dash.
 */
var PROMO = /\b(trailers?|teasers?|sneak peeks?|previews?|first look)\b/i;
var PROMO_PLACED = /\b(trailers?|teasers?|sneak peeks?|previews?|first look)\s*\d*\s*(\)\s*)?($|[:\-\u2013\u2014])/i;
var PROMO_MAX_MINUTES = 15;

function isTrailer(name, minutes) {
  name = String(name || '');
  if (!PROMO.test(name)) return false;
  if (typeof minutes === 'number' && minutes > 0) return minutes <= PROMO_MAX_MINUTES;
  return PROMO_PLACED.test(name);
}

// The item id of a document: its launch parameter's, or on webOS 4 its own ids.
function itemIdOf(doc) {
  var click = doc.action_on_click && doc.action_on_click.launch_parameter;
  if (click) return typeof click.itemId === 'string' ? click.itemId : null;
  if (typeof doc.content_set_id !== 'string' || typeof doc.content_id !== 'string' || !doc.content_id) return null;
  return doc.content_set_id + '|' + doc.content_id;
}

// A document as a title on one service, or null for what is not one.
function entry(listed) {
  var doc = listed.doc;
  var type = doc && (doc.type || listed.category);
  if (!doc || (type !== 'movie' && type !== 'tvshow') || typeof doc.title !== 'string') return null;
  var itemId = itemIdOf(doc);
  var cp = doc.cp_thumbnail && doc.cp_thumbnail[0] && doc.cp_thumbnail[0].cp_id;
  if (!itemId || typeof cp !== 'string') return null;
  var info = doc.display_info || {};
  if (isTrailer(doc.title, info.running_time)) return null;
  // LG's poster address ends in a size hint for its own app (#ADDSIZE#...).
  var poster = String(doc.thumbnail || '').split('#')[0];
  return {
    title: doc.title,
    kind: type === 'movie' ? 'film' : 'series',
    year: yearOf(info.release_date),
    minutes: typeof info.running_time === 'number' ? info.running_time : null,
    genre: typeof doc.genre === 'string' ? doc.genre : '',
    rating: typeof info.age_ratings === 'string' ? info.age_ratings : '',
    poster: /^https?:\/\//.test(poster) ? poster : '',
    app: cp,
    itemId: itemId
  };
}

/*
 * One title on several services is several documents, and each service gives
 * its own release date (Dune: 3 September to 6 December 2021 on a G3 in the
 * UK), so the same title and kind within a year is taken as the same title.
 */
function group(entries) {
  var titles = [];
  entries.forEach(function (e) {
    var key = words(e.title), hit = null;
    titles.forEach(function (t) {
      if (!hit && t.key === key && t.kind === e.kind && (t.year === null || e.year === null || Math.abs(t.year - e.year) <= 1)) hit = t;
    });
    if (!hit) {
      hit = { key: key, title: e.title, kind: e.kind, year: e.year, minutes: e.minutes, genre: e.genre, rating: e.rating,
        poster: e.poster, posterApp: e.app, items: {}, order: titles.length };
      titles.push(hit);
    }
    if (hit.year === null || (e.year !== null && e.year < hit.year)) hit.year = e.year;
    if (!hit.minutes) hit.minutes = e.minutes;
    if (!hit.genre) hit.genre = e.genre;
    if (!hit.rating) hit.rating = e.rating;
    if (!hit.items[e.app]) hit.items[e.app] = e.itemId;
    if (!hit.poster && e.poster) { hit.poster = e.poster; hit.posterApp = e.app; }
  });
  return titles;
}

// Titles named as asked come first, then those starting with it, then LG's order.
function rank(titles, query) {
  var q = words(query);
  function score(t) { return t.key === q ? 0 : t.key.indexOf(q) === 0 ? 1 : t.key.indexOf(q) !== -1 ? 2 : 3; }
  return titles.slice().sort(function (a, b) { return score(a) - score(b) || a.order - b.order; });
}

function failure(reply) {
  var text = reply && (reply.errorText || reply.errorCode);
  return { ok: false, error: msg('srv.home.searchFailed', 'LG\'s search did not answer'), detail: text ? String(text) : undefined };
}

function stopCurrent() {
  if (!current) return;
  var c = current;
  current = null;
  clearTimeout(c.timer);
  clearTimeout(c.graceTimer);
  if (c.sub) c.sub.stop();
}

function find(query, cb) {
  query = String(query || '').replace(/\s+/g, ' ').replace(/^ | $/g, '').slice(0, MAX_QUERY);
  var jellyfinOnly = enabledFn() && !!blocked() && jellyfin.configured();
  var no = jellyfinOnly ? null : refusal();
  if (no) return cb(no);
  if (query.length < 2) return cb({ ok: false, error: msg('srv.home.searchShort', 'type two letters or more') });
  if (!jellyfinOnly && !SubscriptionType) return cb({ ok: false, error: msg('srv.home.searchUnavailable', 'this TV has no LG search to ask') });
  // A newer search answers the view; the older one is dropped unanswered.
  if (current) {
    var was = current.cb;
    stopCurrent();
    was({ ok: false, superseded: true });
  }
  // answered: the titles came, and are being matched to the TV's apps.
  var mine = { cb: cb, timer: null, sub: null, answered: false, jellyfin: null, afterJellyfin: null, graceTimer: null };
  function finish(r) {
    if (current !== mine) return;
    stopCurrent();
    if (r.ok && !r.results.length) listed = {};
    cb(r);
  }
  // No titles from LG, as r says: what the Jellyfin server found is still offered.
  function withoutLg(r) {
    if (mine.answered) return;
    mine.answered = true;
    withJellyfin(mine, function () {
      if (mine.jellyfin.length) answer(query, null, mine, finish);
      else finish(r);
    });
  }
  if (jellyfinOnly) {
    // Set first: with no server left, find answers at once.
    current = mine;
    return jellyfin.find(query, function (entries) {
      mine.jellyfin = entries;
      answer(query, null, mine, finish);
    });
  }
  jellyfin.find(query, function (entries) {
    mine.jellyfin = entries;
    if (mine.afterJellyfin) mine.afterJellyfin();
  });
  mine.sub = new SubscriptionType(SEARCH, {
    subscribe: true, query: query, start_index: 1, max_results: MAX_RESULTS,
    category_name: 'movie,tvshow', suggestion_keywords: false
  }, null, {
    message: function (r) {
      if (r.returnValue === false || r.event === 'error' || r.event === 'exceptionResult') return withoutLg(failure(r));
      if (r.event === 'searchResult') {
        if (mine.answered) return;
        mine.answered = true;
        return withJellyfin(mine, function () { answer(query, r, mine, finish); });
      }
      // LG ends the session straight after the titles, before the app list
      // has been read where it is not cached.
      if (r.event === 'sessionEnd') withoutLg({ ok: true, query: query, results: [], elsewhere: 0 });
    },
    // luna-send ends without an answer where the service is missing.
    close: function () { withoutLg(failure(null)); }
  });
  mine.timer = setTimeout(function () {
    if (mine.answered) finish(failure(null));
    else withoutLg(failure(null));
  }, SEARCH_TIMEOUT_MS);
  current = mine;
  mine.sub.start();
}

// cb once the Jellyfin servers have answered, or JELLYFIN_GRACE_MS on, whichever is first.
function withJellyfin(mine, cb) {
  if (mine.jellyfin) return cb();
  var called = false;
  function go() {
    if (called) return;
    called = true;
    clearTimeout(mine.graceTimer);
    // Too late: this search goes on without the servers' titles.
    if (!mine.jellyfin) mine.jellyfin = [];
    cb();
  }
  mine.afterJellyfin = go;
  mine.graceTimer = setTimeout(go, graceMs);
}

/*
 * Search's Jellyfin section, for the dashboards: the saved servers, and
 * whether the TV has an app that opens their titles (app), as without one
 * nothing from them shows.
 */
function jellyfinSettings(cb) {
  var s = jellyfin.settings();
  appsFn(function (apps) {
    // null where the TV's app list could not be read: not said to be missing.
    s.app = apps ? apps.some(function (a) { return a && jellyfin.handles(a.id); }) : null;
    cb(s);
  });
}

function answer(query, reply, mine, cb) {
  appsFn(function (apps) {
    // A superseded or timed-out search must not replace newer launch targets.
    if (current !== mine) return;
    var byId = {};
    (apps || []).forEach(function (a) { byId[a.id] = a; });
    var gen = ++generation, out = [], elsewhere = 0;
    listed = {};
    // A server's title is not one "on apps the TV does not have" where its app is missing.
    var own = (mine.jellyfin || []).filter(function (e) { return byId[e.app]; });
    rank(group(documents(reply).map(entry).filter(Boolean).concat(own)), query).forEach(function (t) {
      var on = [], items = {};
      for (var app in t.items) {
        if (!byId[app]) continue;
        items[app] = t.items[app];
        var shown = { id: app, title: byId[app].title, icon: byId[app].icon ? '/api/home/icon?id=' + encodeURIComponent(app) : null };
        if (byId[app].icon && byId[app].color) shown.color = byId[app].color;
        on.push(shown);
      }
      if (!on.length) { elsewhere++; return; }
      var id = gen + '.' + out.length;
      listed[id] = { kind: t.kind, title: t.title, apps: items };
      out.push({ id: id, title: t.title, kind: t.kind, year: t.year, minutes: t.minutes, genre: t.genre, rating: t.rating,
        poster: t.poster, apps: on });
    });
    cb({ ok: true, query: query, results: out, elsewhere: elsewhere });
  });
}

function detail(itemId, type, cb) {
  // A series can need several reads; settings may change between replies.
  if (refusal()) return cb(null);
  var body = 'item_id=' + encodeURIComponent(itemId) + '&item_type=CONTS&item_detail_type=' + type + '&app_id=WTV_NLP';
  function ask(service, next) {
    luna(DETAIL, { serviceName: service, url: 'content_discovery/item-detail', methodType: 'REQ_SSL_POST_METHOD', bodyData: body }, function (r) {
      var text = r && r.serverResponse && r.serverResponse.response;
      if (typeof text !== 'string') return next();
      /** @type {any} */
      var answer = null;
      try { answer = JSON.parse(text); } catch (e) {}
      cb(answer && answer.item && answer.item.item_detail || null);
    });
  }
  // On webOS 4 sdp_onnow answers with no response at all.
  ask('sdp_onnow', function () { ask('sdp_secure', function () { cb(null); }); });
}

function items(d, key) {
  var list = d && d[key] && d[key].items;
  return Object.prototype.toString.call(list) === '[object Array]' ? list : [];
}

/*
 * The id an app knows an LG item by: what follows its first "|", less LG's
 * tag for the service ("AMAZON_", "DISNEY_", "BBC_"). Item detail gave the
 * same for every title tried on a G3, films, seasons and episodes.
 */
function ownId(itemId) {
  var rest = itemId.indexOf('|') !== -1 ? itemId.slice(itemId.indexOf('|') + 1) : itemId;
  return rest.replace(/^[A-Z][A-Z0-9]*_/, '');
}

// The id the app knows the title by, from LG's item detail, and its name there.
function execId(app, itemId, cb) {
  detail(itemId, 'exec_full', function (d) {
    /** @type {any} */
    var hit = null;
    ((d && d.exec_list && d.exec_list.execs) || []).forEach(function (x) {
      if (!hit && x && x.exec_app_id === app && typeof x.exec_id === 'string') hit = x;
    });
    cb(hit ? hit.exec_id : ownId(itemId), hit ? hit.cp_conts_name : '');
  });
}

/*
 * A series. For one, LG's item detail names its latest episode (Severance on
 * Prime Video: series 2's 16th, a bonus interview). Its advanced detail lists
 * the seasons, and a season's lists its episodes, so a series opens at its
 * start instead: Prime Video and HBO Max at the first season's page; apps
 * whose season links do not open (Disney+ showed a blank screen, BBC iPlayer
 * has only playback links) at the first episode. Apple TV and Netflix list
 * no seasons, and keep LG's own link: Apple TV's latest episode's page,
 * Netflix's series page. Checked on a G3 (webOS 9.2.2), October 2026.
 */
var SEASON_PAGE_APPS = ['amazon', 'com.wbd.stream'];

function lowest(list, numberOf) {
  /** @type {any} */
  var best = null;
  // LG lists a season's episodes before its extras, which Prime Video numbers
  // too (its Season 1 trailer is an episode 1): the first lowest is the
  // episode, and a trailer is never taken whatever its number.
  list.forEach(function (x) {
    var n = parseInt(numberOf(x), 10);
    if (isTrailer(x.conts_epsd_real_name || x.item_name_disp, null)) return;
    if (n > 0 && (!best || n < best.n)) best = { n: n, item: x };
  });
  return best;
}

function seriesStart(app, itemId, cb) {
  detail(itemId, 'advanced', function (d) {
    var first = lowest(items(d, 'season_list'), function (s) { return s.conts_season_num; });
    if (!first || typeof first.item.item_id !== 'string') return cb(null);
    var season = first.item.item_id;
    if (SEASON_PAGE_APPS.indexOf(app) !== -1) return cb({ value: ownId(season), at: 'season ' + first.n });
    function episodes(s) {
      var ep = lowest(items(s, 'tab_episode'), function (e) { return e.item_name; });
      cb(ep && typeof ep.item.item_id === 'string' ? { value: ownId(ep.item.item_id), at: 'season ' + first.n + ' episode ' + ep.n } : null);
    }
    if (season === itemId) return episodes(d);
    detail(season, 'advanced', episodes);
  });
}

function target(kind, app, itemId, cb) {
  if (kind !== 'series') return execId(app, itemId, function (value) { cb({ value: value, at: 'title' }); });
  seriesStart(app, itemId, function (start) {
    if (start) return cb(start);
    // LG's own episode, unless it is a trailer: then the app opens as it is.
    execId(app, itemId, function (value, name) {
      cb(isTrailer(name, null) ? { value: null, at: 'the app, LG naming a trailer' } : { value: value, at: 'LG\'s episode' });
    });
  });
}

function open(body, cb) {
  var id = body && typeof body.id === 'string' ? body.id : '';
  var app = body && typeof body.app === 'string' ? body.app : '';
  if (!enabledFn()) return cb(refusal());
  var title = listed.hasOwnProperty(id) ? listed[id] : null;
  if (!title || !title.apps.hasOwnProperty(app)) return cb({ ok: false, error: msg('srv.home.searchGone', 'that is no longer in the results') });
  if (jellyfin.handles(app)) return openOnJellyfin(app, title, cb);
  var no = refusal();
  if (no) return cb(no);
  target(title.kind, app, title.apps[app], function (to) {
    var no = refusal();
    if (no) return cb(no);
    console.log('home: search opens ' + app + ' at ' + to.at + (to.value ? ': ' + to.value : ''));
    launchAt(app, to.value, function (r) {
      if (!r || !r.returnValue) return cb({ ok: false, error: msg('srv.home.launchRefused', 'the TV would not open it') });
      openedFn(app);
      cb({ ok: true });
    });
  });
}

// A Jellyfin app opens at the server's own id, with nothing to look up at LG.
function openOnJellyfin(app, title, cb) {
  var itemId = title.apps[app];
  console.log('home: search opens ' + app + ' at Jellyfin item ' + String(itemId).split('?')[0]);
  luna('com.webos.applicationManager/launch', { id: app, params: jellyfin.launchParams(app, itemId, title.title) }, function (r) {
    if (!r || !r.returnValue) return cb({ ok: false, error: msg('srv.home.launchRefused', 'the TV would not open it') });
    openedFn(app);
    cb({ ok: true });
  });
}

function launchAt(app, value, cb) {
  var launch = { id: app };
  if (!value) return luna('com.webos.applicationManager/launch', launch, cb);
  if (!appInfoLaunchFn()) {
    launch.replaceParams = { deeplinkingParams: { target: '$CONTENTID', value: value } };
    return luna('com.webos.applicationManager/launch', launch, cb);
  }
  // As LG's Search on webOS 4: the id put into the app's own template, or
  // given as its contentTarget where the app has none.
  luna('com.webos.applicationManager/getAppInfo', { id: app }, function (r) {
    var template = r && r.appInfo && r.appInfo.deeplinkingParams;
    /** @type {any} */
    var params = null;
    if (typeof template === 'string') {
      try { params = JSON.parse(template.split('$CONTENTID').join(JSON.stringify(value).slice(1, -1))); } catch (e) {}
    }
    launch.params = params || { contentTarget: value };
    luna('com.webos.applicationManager/launch', launch, cb);
  });
}

module.exports = {
  init: init,
  find: find,
  open: open,
  blocked: blocked,
  unavailable: unavailable,
  jellyfin: jellyfin,
  jellyfinSettings: jellyfinSettings
};
