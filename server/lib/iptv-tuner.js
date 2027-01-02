/*
 * lib/iptv-tuner.js - the TV's own tuner as a source in the IPTV guide
 *
 * The channels the TV itself found (satellite, aerial or cable) sit in the
 * lineup beside the playlists' (lib/iptv-lineup), as one group section of a
 * playlist id of their own, so the guide, the favourites, the lists, the
 * numbers and the PIN work on them as on any other. They have no stream
 * link: OK opens one in LG's Live TV, or, where the owner chose so, the page
 * plays it through the TV's tuner (tune, picture).
 *
 * The channels are read from the TV once and kept in tv-channels.json, then again
 * only when the guide asks and the copy is old, as they change only with a
 * retune. A programme list is read when a row of the guide is on screen:
 * six hours at a time, for a few channels in one call. All 146 channels of an
 * OLED65B8SLC (webOS 4.4.3) took 11.5 s for six hours; eight took 0.28 s.
 * Nothing here runs on a timer.
 *
 * com.webos.service.iepg/getSearchEventList must not be called with a guess
 * at its parameters: on that B8 it made the service restart.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var crypto = require('crypto');

// Longer than any id lib/iptv makes, so it can never be a playlist's.
var ID = 'p0000000000';
var GROUP = 'tuner';
var CHANNELS_AGE_MS = 60 * 60000;
var RETRY_MS = 5 * 60000;
var MAX_CHANNELS = 2000;
var LIST_VERSION = 2;
var BLOCK_MS = 6 * 3600000;
var BLOCK_RE = /^\d{8}-[0-3]$/;
// Requests of one screen arrive together: they are read in one call, this many channels at a time.
var BATCH_MS = 25;
var BATCH_MAX = 8;
var WAITING_MAX = 200;
// Programme lists kept, as the page asks again each time the guide opens.
var KEPT_MAX = 96;
var KEPT_MS = 5 * 60000;
var DESC_MAX = 600;
var NOW_AGE_MS = 5 * 60000;
// What is on, for the dashboard's cards: channels to a request, and how long an answer is kept.
var CARDS_MAX = 24;
var CARDS_KEPT_MS = 30 * 60000;
// Where the TV keeps its channels' logos: webOS 4, webOS 9 and webOS 3.
var LOGO_DIRS = ['/mnt/lg/cmn_data/channel_logo/', '/tmp/gibbips/logo/', '/tmp/fepg_dir/logo/'];

var file = '';
var lunaFn = null;
var nowMs = Date.now;
var supportedFn = function () { return false; };
/** @type {function(): void} */
var changedFn = function () {};
var on = true;
/** @type {{ at: number, channels: Object[] }} */
var list = { at: 0, channels: [] };
// Channels in the owner's choices that LG's list no longer has, for a later one to match (follow).
var lost = [];
/** @type {function(): Object<string, boolean>} */
var usedFn = function () { return {}; };
/** @type {function(Object<string, string>): void} */
var movedFn = function () {};
// A logo for a channel the TV has none for, by its name (lib/iptv-logos).
/** @type {function(string): string|null} */
var logoFor = function () { return null; };
var byKey = {};
var reading = null;
var askedAt = 0;
// What the TV last refused to give, and why, so that each is logged once.
var refused = {};
var kept = {}, keptOrder = [];
var waiting = [], waitTimer = null, asking = false;
// How far the TV's zone is from this process's, learnt from the listings' own two times.
var skewMs = 0;
// How far the listings' startTime is ahead of UTC (aheadOf), and the TV's own offset, read hourly.
var aheadMs = 0, tvZone = { at: 0, ms: 0 };
var ZONE_MS = 3600000;
var nows = { at: 0, key: '', ch: {}, busy: false };
var cards = {};

function isArray(v) { return Object.prototype.toString.call(v) === '[object Array]'; }

/**
 * @param {{ file: string, luna: any, nowMs?: function(): number, supported?: function(): boolean, onChange?: function(): void,
 *   used?: function(): Object<string, boolean>, onMoved?: function(Object<string, string>): void, logoFor?: function(string): string|null }} opts
 */
function init(opts) {
  file = opts.file;
  lunaFn = opts.luna;
  if (opts.nowMs) nowMs = opts.nowMs;
  if (opts.supported) supportedFn = opts.supported;
  if (opts.onChange) changedFn = opts.onChange;
  if (opts.used) usedFn = opts.used;
  if (opts.onMoved) movedFn = opts.onMoved;
  if (opts.logoFor) logoFor = opts.logoFor;
}

function load(isOn) {
  on = isOn;
  list = { at: 0, channels: [] };
  lost = [];
  forget();
  if (!on) return index();
  try {
    if (fs.statSync(file).size <= 1024 * 1024) {
      var d = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (d && isArray(d.channels)) {
        // A copy from an older version lacks what this one reads, so it is read again when next asked for.
        list = { at: d.v === LIST_VERSION && typeof d.at === 'number' ? d.at : 0, channels: d.channels.filter(function (c) {
          return c && typeof c.id === 'string' && typeof c.key === 'string' && c.key === keyOf(c.id) && typeof c.name === 'string';
        }).slice(0, MAX_CHANNELS) };
        lost = (isArray(d.lost) ? d.lost : []).filter(function (c) {
          return c && typeof c.id === 'string' && c.key === keyOf(c.id) && typeof c.name === 'string';
        }).slice(0, MAX_CHANNELS);
      }
    }
  } catch (e) {}
  index();
}

function index() {
  byKey = {};
  list.channels.forEach(function (c) { byKey[c.key] = c; });
}

function forget() {
  kept = {};
  keptOrder = [];
  askedAt = 0;
  nows = { at: 0, key: '', ch: {}, busy: false };
  cards = {};
}

function keyOf(channelId) { return 't' + crypto.createHash('sha1').update(channelId).digest('hex').slice(0, 14); }

function supported() { return !!lunaFn && supportedFn(); }
function active() { return on && supported() && list.channels.length > 0; }

function setOn(v) {
  on = v;
  if (on) return load(true);
  // Off: nothing of it stays in memory. The favourites and lists keep theirs (lib/iptv-lineup).
  list = { at: 0, channels: [] };
  lost = [];
  index();
  forget();
}

// ---------------------------------------------------------------- channels

// One the broadcaster sends over the internet is listed as Terrestrial, on a TV with no aerial too (an OLED42C24LA): 'tv', which claims neither.
function sourceOf(c) {
  if (c.rfIpChannel === true) return 'tv';
  var m = String(c.channelMode || c.channelType || '');
  return /satellite/i.test(m) ? 'satellite' : /cable/i.test(m) ? 'cable' : /terrestrial|antenna/i.test(m) ? 'aerial' : 'tv';
}

function channelsFrom(raw) {
  var out = [], seen = {};
  raw.forEach(function (c) {
    if (!c || typeof c.channelId !== 'string' || !c.channelId || out.length >= MAX_CHANNELS) return;
    // Hidden or skipped on the TV, data services, and LG Channels, which have no tuner behind them.
    if (c.skipped === true || c.Invisible === true || c.Data === true || /^ip/i.test(String(c.channelMode || ''))) return;
    var key = keyOf(c.channelId);
    if (seen[key]) return;
    seen[key] = true;
    var ch = { id: c.channelId, key: key, name: String(c.channelName || c.channelNumber || '').replace(/^\s+|\s+$/g, '').slice(0, 120),
      number: String(c.channelNumber || '').slice(0, 12), src: sourceOf(c) };
    if (c.Radio === true) ch.radio = true;
    // Always LG's Live TV: one locked on the TV, whose PIN LG asks for, and one the broadcaster sends over
    // the internet, which is an app LG starts (an OLED42C24LA's BBC channels) and black in a page.
    if (c.locked === true || c.rfIpChannel === true) ch.lg = true;
    if (typeof c.imgUrl === 'string' && logoAllowed(c.imgUrl)) ch.logo = c.imgUrl;
    if (ch.name) out.push(ch);
  });
  return out;
}

/*
 * LG's id for a channel has its number and its multiplex in it, so one a
 * retune moves comes back under another. It is followed by its name, among
 * channels of the same source: to the new one with the broadcaster's own
 * service number, the id's last part, where several share the name (a region
 * each), else only where one went and one came. A list read in the middle of
 * a scan has channels missing for a while: those the owner chose are kept in
 * lost until they are back.
 */
function follow(next) {
  var was = {}, now = {}, gone = {}, came = {};
  /** @type {Object<string, string>} */
  var moves = {};
  function likeness(c) { return [c.src, c.radio ? 'r' : '', c.name.toLowerCase()].join('|'); }
  function service(c) { return c.id.split('_').pop(); }
  function put(by, c) { var k = likeness(c); (by[k] = by[k] || []).push(c); }
  list.channels.forEach(function (c) { was[c.key] = true; });
  next.forEach(function (c) { now[c.key] = true; if (!was[c.key]) put(came, c); });
  var away = lost.filter(function (c) { return !was[c.key]; }).concat(list.channels).filter(function (c) { return !now[c.key]; });
  away.forEach(function (c) { put(gone, c); });
  Object.keys(gone).forEach(function (k) {
    var from = gone[k], to = came[k] || [];
    function pair(a, b) {
      moves[a.key] = b.key;
      from = from.filter(function (c) { return c !== a; });
      to = to.filter(function (c) { return c !== b; });
    }
    from.slice().forEach(function (c) {
      function same(o) { return service(o) === service(c); }
      var its = to.filter(same);
      if (its.length === 1 && from.filter(same).length === 1) pair(c, its[0]);
    });
    if (from.length === 1 && to.length === 1) pair(from[0], to[0]);
  });
  var used = away.length ? usedFn() : {};
  lost = away.filter(function (c) { return used[c.key] && !moves[c.key]; })
    .map(function (c) { return { id: c.id, key: c.key, name: c.name, src: c.src, radio: !!c.radio }; }).slice(0, MAX_CHANNELS);
  // Before the new list is saved: cut short here, the next read finds the same moves.
  if (Object.keys(moves).length) movedFn(moves);
}

// A refused read, in the log once until that read works again. `bad` is the TV's answer, or null for a good one.
function noteAnswer(what, bad) {
  if (!bad) { refused[what] = ''; return; }
  var why = String(bad.errorText || 'no answer').slice(0, 120) + (bad.errorCode !== undefined ? ' (' + bad.errorCode + ')' : '');
  if (refused[what] === why) return;
  refused[what] = why;
  console.log('iptv: the TV did not give its ' + what + ': ' + why);
}

// The channels, read from the TV; cb(whether they changed). One read at a time.
function refresh(cb) {
  if (reading) { if (cb) reading.push(cb); return; }
  if (!on || !supported()) { if (cb) cb(false); return; }
  reading = cb ? [cb] : [];
  askedAt = nowMs();
  lunaFn('com.webos.service.apiadapter/tv/getChannelList', {}, function (r) {
    var done = reading || [], changed = false;
    reading = null;
    noteAnswer('channel list', on && (!r || r.returnValue === false || !isArray(r.channelList)) ? r || {} : null);
    // Switched off meanwhile, or no answer: what is known stays.
    if (on && r && r.returnValue !== false && isArray(r.channelList)) {
      var next = channelsFrom(r.channelList);
      // An empty answer while the TV starts is no reason to drop a lineup: it is asked again.
      if (next.length || !list.channels.length) {
        changed = JSON.stringify(next) !== JSON.stringify(list.channels);
        if (changed) follow(next);
        list = { at: nowMs(), channels: next };
        if (changed) {
          index();
          kept = {};
          keptOrder = [];
          try {
            fs.writeFileSync(file + '.tmp', JSON.stringify({ v: LIST_VERSION, at: list.at, channels: list.channels, lost: lost }));
            fs.renameSync(file + '.tmp', file);
          } catch (e) { console.error('iptv: could not save the TV\u2019s channels: ' + e.message); }
        }
      }
    }
    if (changed) changedFn();
    done.forEach(function (fn) { fn(changed); });
  });
}

// Read again if the copy is old, at most every few minutes when the TV has none to give.
function freshen(cb) {
  var t = nowMs();
  if (!on || !supported() || (list.channels.length && t - list.at < CHANNELS_AGE_MS && t >= list.at) || (askedAt && t - askedAt < RETRY_MS)) {
    if (cb) cb(false);
    return;
  }
  refresh(cb);
}

/*
 * A TV on an aerial and a dish has a section for each. GROUP holds every
 * channel but those of the sources split from it (the selection's tunerSplit),
 * and GROUP with a source's name holds that source's. One LG's list does not
 * place ('tv') stays in GROUP.
 */
var SPLIT_RE = /^tuner-(satellite|aerial|cable)$/;
function splitSource(group) { var m = SPLIT_RE.exec(group); return m ? m[1] : ''; }
function sourcesOf(channels) {
  var out = [];
  channels.forEach(function (c) { if (c.src !== 'tv' && out.indexOf(c.src) === -1) out.push(c.src); });
  return out;
}

/*
 * The sections in the selection: one the first time there are channels, and
 * one more for each further source, after it. Each is made once, so one the
 * owner takes out stays out, until again (the switch turned on). One the owner
 * named is left whole. Whether the selection changed.
 */
function place(sel, addSection, again) {
  var changed = false, after = 0;
  function find(group) { return sel.sections.filter(function (s) { return s.kind === 'group' && s.pl === ID && s.group === group; })[0]; }
  function add(group) {
    var s = find(group) || addSection(sel, ID, group);
    if (s) changed = true;
    return s;
  }
  var whole = find(GROUP), split = sel.tunerSplit || [];
  if (!whole && (again || !sel.tunerPlaced)) {
    whole = add(GROUP);
    if (!whole) return false;
  }
  if (whole && !sel.tunerPlaced) { sel.tunerPlaced = true; changed = true; }
  if (again) split.forEach(function (src) { if (!find(GROUP + '-' + src)) add(GROUP + '-' + src); });
  if (!whole || whole.name) return changed;
  sourcesOf(list.channels).filter(function (src) { return split.indexOf(src) === -1; }).slice(1).forEach(function (src) {
    var s = add(GROUP + '-' + src);
    if (!s) return;
    var its = function (k) { return !!byKey[k] && byKey[k].src === src; }, others = function (k) { return !its(k); };
    sel.sections.splice(sel.sections.indexOf(s), 1);
    sel.sections.splice(sel.sections.indexOf(whole) + (++after), 0, s);
    // What the owner took out or put in order stays so.
    s.except = whole.except.filter(its);
    whole.except = whole.except.filter(others);
    if (whole.order) { s.order = whole.order.filter(its); whole.order = whole.order.filter(others); }
    sel.tunerSplit = (sel.tunerSplit || []).concat(src);
  });
  return changed;
}

// The channels as lib/iptv-lineup reads a playlist's, with those of each section of the tuner's and where they come from.
function added(sections, split) {
  if (!active()) return null;
  var doc = { channels: {}, groups: {}, from: {}, missing: [] };
  list.channels.forEach(function (c) {
    doc.channels[c.key] = { name: c.name, group: c.src, number: c.number, radio: !!c.radio, tuner: c.src, lg: !!c.lg, logo: logoId(c) };
  });
  sections.forEach(function (s) {
    if (s.kind !== 'group' || s.pl !== ID) return;
    var src = splitSource(s.group);
    var its = list.channels.filter(function (c) { return src ? c.src === src : !split || split.indexOf(c.src) === -1; });
    doc.groups[s.id] = its.map(function (c) { return c.key; });
    doc.from[s.id] = src || sourcesOf(its)[0] || 'tv';
  });
  return doc;
}

// The key of the channel LG calls channelId, or null.
function keyFor(channelId) {
  var k = active() && typeof channelId === 'string' ? keyOf(channelId) : '';
  return k && channel(k) ? k : null;
}

function channel(key) { return byKey.hasOwnProperty(key) ? byKey[key] : null; }

function logoAllowed(f) {
  return f.indexOf('..') === -1 && LOGO_DIRS.some(function (d) { return f.indexOf(d) === 0 && f.length > d.length; });
}

// A channel's logo as the pages ask for it: its key, or its key after FOUND for one that is not the TV's own.
var FOUND = 'f';
function logoId(c) { return c.logo ? c.key : !c.radio && logoFor(c.name) ? FOUND + c.key : ''; }
// The TV's own logos are colour pictures, as a receiver's picons are. One found for it is drawn as the owner's choice of logo colours says.
function logoUrl(id) { return '/api/iptv/logo?pl=' + ID + '&id=' + encodeURIComponent(id) + (isFound(id) ? '&look=found' : '&look=plate'); }

function channelLogo(channelId) {
  var key = keyFor(channelId), c = key && channel(key), id = c ? logoId(c) : '';
  return id ? logoUrl(id) : null;
}

function isFound(id) { return id.charAt(0) === FOUND; }

// The names of the channels the TV has no logo for.
function withoutLogo() { return list.channels.filter(function (c) { return !c.logo && !c.radio; }).map(function (c) { return c.name; }); }

function logoPath(id) {
  var c = channel(isFound(id) ? id.slice(1) : id);
  if (c && isFound(id)) return logoFor(c.name);
  if (!c || !c.logo || !logoAllowed(c.logo)) return null;
  try { return fs.statSync(c.logo).isFile() && logoAllowed(fs.realpathSync(c.logo)) ? c.logo : null; } catch (e) { return null; }
}

// ---------------------------------------------------------------- listings

function two(n) { return (n < 10 ? '0' : '') + n; }

// The TV's local time as the listings service takes it.
function localTime(ms) {
  var d = new Date(ms + skewMs);
  return [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate()), two(d.getHours()), two(d.getMinutes()), two(d.getSeconds())].join(',');
}

// "2026,10,17,13,40,00", in UTC (less aheadMs, for a programme's own times).
function utcTime(v) {
  var p = typeof v === 'string' ? v.split(',') : [];
  if (p.length < 5) return null;
  var t = Date.UTC(+p[0], +p[1] - 1, +p[2], +p[3], +p[4], +(p[5] || 0));
  return isNaN(t) ? null : t;
}

function blockStart(block) {
  return Date.UTC(+block.slice(0, 4), +block.slice(4, 6) - 1, +block.slice(6, 8), +block.slice(9) * 6);
}

// programList as { signalChannelId: [[start, end, title, description]] }, in order, each start once.
function programmes(r) {
  var out = {};
  (r && r.returnValue !== false && isArray(r.programList) ? r.programList : []).forEach(function (p) {
    if (isArray(p)) return p.forEach(take);
    take(p);
  });
  function take(p) {
    var start = p && utcTime(p.startTime), end = p && utcTime(p.endTime);
    var title = p ? String(p.programName || '').replace(/^\s+|\s+$/g, '') : '';
    if (!title || start === null || end === null || end <= start) return;
    start -= aheadMs;
    end -= aheadMs;
    var id = String(p.signalChannelId || '');
    (out[id] = out[id] || []).push([start, end, title.slice(0, 200), String(p.description || '').slice(0, DESC_MAX)]);
  }
  Object.keys(out).forEach(function (id) {
    var seen = {};
    out[id] = out[id].sort(function (a, b) { return a[0] - b[0]; }).filter(function (p) {
      if (seen[p[0]]) return false;
      return (seen[p[0]] = true);
    });
  });
  return out;
}

// A channel's id ends with the three numbers its programmes are filed under.
function programmesOf(found, c) {
  for (var id in found) {
    if (found.hasOwnProperty(id) && id && c.id.slice(-id.length - 1) === '_' + id) return found[id];
  }
  return [];
}

// The first programme's start as { utc, local }, or null.
function firstStart(r) {
  var l = r && isArray(r.programList) ? r.programList : [], p = isArray(l[0]) ? l[0][0] : l[0];
  var utc = p && utcTime(p.startTime), local = p && utcTime(p.localStartTime);
  return !utc || !local || Math.abs(local - utc) > 15 * 3600000 ? null : { utc: utc, local: local };
}

/*
 * How far startTime is ahead of UTC: cb(ms). 0 on most TVs, whose startTime is
 * UTC. An OLED55G1PJA in Japan (webOS 6.5.3) gives its local time there, the
 * same as localStartTime. A TV on UTC gives two equal times as well, so the
 * TV's own offset tells which it is.
 */
function aheadOf(first, cb) {
  if (first.utc !== first.local) return cb(0);
  if (tvZone.at && Math.abs(nowMs() - tvZone.at) < ZONE_MS) return cb(tvZone.ms);
  lunaFn('com.webos.service.systemservice/time/getSystemTime', {}, function (r) {
    var lt = r && r.localtime;
    var local = lt && typeof r.utc === 'number' ? Date.UTC(lt.year, lt.month - 1, lt.day, lt.hour, lt.minute, lt.second) : NaN;
    if (!isFinite(local)) return cb(aheadMs);
    // To the quarter hour, the finest any time zone uses.
    tvZone = { at: nowMs(), ms: Math.round((local - r.utc * 1000) / 900000) * 900000 };
    cb(tvZone.ms);
  });
}

function ask(channels, from, to, cb, again) {
  lunaFn('com.webos.service.iepg/getEventList', { dataType: 0, sort: 0, localStartTime: localTime(from), localEndTime: localTime(to),
    channelId: channels.map(function (c) { return c.id; }) }, function (r) {
    noteAnswer('programme listings', !r || r.returnValue === false ? r || {} : null);
    if (!r || r.returnValue === false) return cb(null);
    var first = firstStart(r);
    if (!first) return give();
    aheadOf(first, function (ahead) {
      aheadMs = ahead;
      // The zone the listings are in, less this process's: 0 unless the two differ.
      var utc = first.utc - ahead, skew = first.local - utc + new Date(utc).getTimezoneOffset() * 60000;
      if (skew !== skewMs && !again) {
        skewMs = skew;
        return ask(channels, from, to, cb, true);
      }
      give();
    });
    function give() {
      var found = programmes(r);
      cb(channels.map(function (c) { return programmesOf(found, c); }));
    }
  });
}

/*
 * A channel's programmes for one six-hour block ('YYYYMMDD-0' to '-3', UTC),
 * as [[start, end, title, description]]; null where it cannot be told.
 */
function schedule(key, block, cb) {
  var c = channel(key);
  if (!active() || !c || !BLOCK_RE.test(block) || waiting.length >= WAITING_MAX) return cb(null);
  var id = key + '@' + block, had = kept[id];
  if (had && nowMs() - had.at < KEPT_MS) return cb(had.list);
  waiting.push({ c: c, block: block, id: id, cb: cb });
  if (!waitTimer && !asking) waitTimer = setTimeout(readWaiting, BATCH_MS);
}

function readWaiting() {
  waitTimer = null;
  if (!waiting.length) return;
  var block = waiting[0].block, channels = [], batch = [], later = [];
  waiting.forEach(function (w) {
    var known = channels.indexOf(w.c) !== -1;
    if (w.block !== block || (!known && channels.length >= BATCH_MAX)) return later.push(w);
    if (!known) channels.push(w.c);
    batch.push(w);
  });
  waiting = later;
  asking = true;
  var from = blockStart(block);
  ask(channels, from, from + BLOCK_MS, function (lists) {
    asking = false;
    batch.forEach(function (w) {
      var got = lists ? lists[channels.indexOf(w.c)] : null;
      if (got && got.length && on) keep(w.id, got);
      w.cb(got);
    });
    if (waiting.length && !waitTimer) readWaiting();
  });
}

function keep(id, got) {
  if (!kept[id]) keptOrder.push(id);
  kept[id] = { at: nowMs(), list: got };
  while (keptOrder.length > KEPT_MAX) delete kept[keptOrder.shift()];
}

/*
 * Now and next for the channels on Home's row, as lib/iptv keeps a
 * playlist's: { key: [[start, end, title]] }. Read a few channels at a time
 * when asked for, and again once one of them has ended; cb only if it changed.
 */
function nowNext(keys, cb) {
  var channels = keys.map(channel).filter(Boolean), id = keys.join(), t = nowMs();
  if (!active() || !channels.length || nows.busy) return;
  var due = nows.key !== id || t - nows.at >= NOW_AGE_MS || (t - nows.at >= 30000 && channels.some(function (c) {
    var l = nows.ch[c.key];
    return !!l && !l.some(function (p) { return p[0] <= t && p[1] > t; });
  }));
  if (!due) return;
  var out = {}, i = 0;
  nows.busy = true;
  (function next() {
    var part = channels.slice(i, i + BATCH_MAX);
    if (!part.length || !on) {
      var changed = on && JSON.stringify(out) !== JSON.stringify(nows.ch);
      nows = { at: nowMs(), key: id, ch: on ? out : {}, busy: false };
      if (changed) cb(out);
      return;
    }
    i += BATCH_MAX;
    askNow(part, t, function (key, l) {
      if (l.length) out[key] = l;
    }, next);
  })();
}

// A few channels' programmes from t on, each handed to take(key, list), then done().
function askNow(part, t, take, done) {
  ask(part, t, t + BLOCK_MS / 2, function (lists) {
    part.forEach(function (c, i) {
      take(c.key, (lists ? lists[i] : []).filter(function (p) { return p[1] > t; }).slice(0, 4).map(function (p) { return p.slice(0, 3); }));
    });
    done();
  });
}

/*
 * Now and next for the channels on the dashboard's cards, as nowNext keeps
 * Home's: cb({ key: [[start, end, title]] }). Only the channels asked for are
 * read, and one is read again once nothing known of it is on, or after a while.
 */
function nowNextOf(keys, cb) {
  var t = nowMs(), wanted = keys.slice(0, CARDS_MAX).map(channel).filter(Boolean);
  if (!active()) return cb({});
  var due = wanted.filter(function (c, i) {
    var had = cards[c.key];
    if (wanted.indexOf(c) !== i) return false;
    return !had || t - had.at >= CARDS_KEPT_MS || (t - had.at >= NOW_AGE_MS && !had.list.some(function (p) { return p[0] <= t && p[1] > t; }));
  });
  (function next() {
    var part = due.splice(0, BATCH_MAX), out = {};
    if (part.length && active()) return askNow(part, t, function (key, l) { if (on) cards[key] = { at: t, list: l }; }, next);
    wanted.forEach(function (c) { if (cards[c.key] && cards[c.key].list.length) out[c.key] = cards[c.key].list; });
    cb(out);
  })();
}

// LG's Live TV on this channel. openChannel tunes, and brings Live TV to the front.
function open(key, cb) {
  var c = active() ? channel(key) : null;
  if (!c) return cb({ ok: false, error: 'channel' });
  lunaFn('com.webos.service.apiadapter/tv/openChannel', { channelId: c.id }, function (r) {
    cb(r && r.returnValue ? { ok: true } : { ok: false, error: 'refused' });
  });
}

/*
 * A channel for the page's own <video>. media is the stream it has open
 * already (its mediaId), which the TV moves to the channel as its Live TV
 * does: { ok, tuned: true }. With none, or where the TV refuses, the address
 * to open: { ok, url }.
 */
var MEDIA_RE = /^[0-9A-Za-z-]{8,64}$/;
function tune(key, media, cb) {
  var c = active() ? channel(key) : null;
  if (!c || c.lg) return cb({ ok: false, error: c ? 'lg' : 'channel' });
  var url = 'tv://' + c.id;
  if (!MEDIA_RE.test(media)) return cb({ ok: true, url: url });
  lunaFn('com.webos.service.utp.broadcast/changeChannel', { broadcastId: media, channelId: c.id }, function (r) {
    cb(r && r.returnValue ? { ok: true, tuned: true } : { ok: true, url: url });
  });
}

/*
 * Whether that stream shows a picture, and its size: a page's <video> says it
 * plays on a channel that stays black. null where the TV does not say. One
 * locked on the TV since the list was read counts as none, for LG's to ask
 * its PIN.
 */
function picture(media, cb) {
  if (!MEDIA_RE.test(media) || !supported()) return cb({ picture: null });
  lunaFn('com.webos.service.utp.broadcast/getVideoInfo', { broadcastId: media }, function (r) {
    var v = r && r.returnValue && r.videoInfo && r.videoInfo.video;
    if (!v || typeof v.width !== 'number') return cb({ picture: null });
    if (!(v.width > 0 && v.height > 0)) {
      // Cable radio can report Radio: false and show no picture. The TV still calls the service AUDIO_ONLY:
      // the page plays its sound as radio instead of handing it to LG's Live TV.
      return lunaFn('com.webos.service.utp.broadcast/getChannelState', { broadcastId: media }, function (s) {
        var audioOnly = !!(s && s.returnValue && s.channelState && s.channelState.channelScreensaverType === 'AUDIO_ONLY');
        cb({ picture: false, audioOnly: audioOnly });
      });
    }
    lunaFn('com.webos.service.apiadapter/tv/getCurrentChannel', {}, function (now) {
      if (now && now.isLocked === true) return cb({ picture: false, locked: true });
      cb({ picture: true, width: v.width, height: v.height });
    });
  });
}

// Where the TV's channels come from: 'tv' alone where none of them says.
function sourcesNow() {
  var out = sourcesOf(list.channels);
  return out.length || !list.channels.length ? out : ['tv'];
}

function status() {
  return { supported: supported(), on: on, channels: list.channels.length, here: list.channels.filter(function (c) { return !c.lg; }).length, reading: !!reading, sources: sourcesNow() };
}

module.exports = {
  ID: ID, GROUP: GROUP,
  init: init, load: load, setOn: setOn, active: active, refresh: refresh, freshen: freshen, added: added, place: place, keyFor: keyFor, channel: channel,
  logoUrl: logoUrl, channelLogo: channelLogo, logoPath: logoPath, logoId: logoId, isFound: isFound, withoutLogo: withoutLogo, schedule: schedule, nowNext: nowNext, nowNextOf: nowNextOf, open: open, tune: tune, picture: picture, status: status,
  isBlock: function (v) { return BLOCK_RE.test(v); }
};
