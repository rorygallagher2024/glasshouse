/*
 * lib/iptv-lineup.js - the owner's IPTV lineup: which of a
 * subscription's channels the TV carries, in what order and under what
 * numbers, and which of them make Home's row
 *
 * A subscription lists tens of thousands of channels; the lineup is the few
 * hundred the owner watches, built from sections, as a broadcaster's guide
 * is (101 Entertainment, 401 Sports):
 *   - a group section carries one of the provider's groups whole, and follows
 *     it as the provider adds and drops channels; channels taken out of it
 *     are kept in its except list;
 *   - a pick section carries channels chosen one by one, from any group or
 *     playlist, in the owner's order.
 * Channels are numbered through the sections in order; a section can start
 * at a number of its own. The favourites (at most 60) are Home's row. A
 * channel can be renamed, and a provider's groups hidden from browsing.
 *
 * selection.json, version 2:
 *   { version: 2, generation, sections: [...], favourites: [{ pl, key, name, group }],
 *     names: { 'pl:key': 'name' }, guides: { 'pl:key': choice }, hidden: { pl: ['group', ...] } }
 * guides: the guide entry chosen for a channel (lib/iptv-guides).
 * Version 1 ({ generation, channels }) becomes one pick section, every
 * channel a favourite: the row looks as it did.
 *
 * same, when there is any: [{ channels: [ref, ...], use: 'pl:key' }], one
 * channel found on several sources, shown once (combineSame below).
 *
 * Pure functions over the selection: lib/iptv owns the file, the jobs and
 * what the worker published, and hands that in as ctx.
 *
 * Strict ES5: runs on node 0.12.
 */
var crypto = require('crypto');
var parse = require('./iptv-parse');
var guidesLib = require('./iptv-guides');

var LIMITS = { favourites: 60, lineup: 6000, group: 2000, sections: 100, picks: 6000, name: 60, hidden: 4000, except: 4000, names: 4000, guides: 2000,
  lists: 20, listChannels: 300, same: 1000, sameSources: 8 };
var KEY_RE = /^[a-z][0-9a-z]{1,24}$/;
var PL_RE = /^p[0-9a-f]{6,12}$/;
var SECTION_RE = /^s[0-9a-f]{8}$/;
var LIST_RE = /^l[0-9a-f]{8}$/;

function isArray(v) { return Object.prototype.toString.call(v) === '[object Array]'; }

function str(v, max) {
  if (typeof v !== 'string') return '';
  v = v.replace(/^\s+|\s+$/g, '').replace(/[\u0000-\u001f\u007f]/g, '');
  return v.length > max ? v.slice(0, max) : v;
}

function idOf(c) { return c.pl + ':' + c.key; }

function splitId(id) {
  if (typeof id !== 'string') return null;
  var i = id.indexOf(':');
  var pl = id.slice(0, i), key = id.slice(i + 1);
  return i > 0 && PL_RE.test(pl) && KEY_RE.test(key) ? { pl: pl, key: key } : null;
}

function channelRef(c) {
  if (!c || typeof c.pl !== 'string' || !PL_RE.test(c.pl) || typeof c.key !== 'string' || !KEY_RE.test(c.key)) return null;
  return { pl: c.pl, key: c.key, name: str(c.name, 200), group: str(c.group, 120) };
}

function newSectionId(sel) {
  for (;;) {
    var id = 's' + crypto.randomBytes(4).toString('hex');
    if (!sectionById(sel, id)) return id;
  }
}

function sectionById(sel, id) {
  for (var i = 0; i < sel.sections.length; i++) if (sel.sections[i].id === id) return sel.sections[i];
  return null;
}

/*
 * lists: the owner's own lists of channels (Sport, Children), apart from the
 * sections: a channel can be in several, and in a list only while the lineup
 * carries it. They change no numbers and nothing the select job reads.
 */
// locked: channels Glasshouse Home asks the PIN for (lib/iptv pin), while one is set.
function empty() { return { version: 2, generation: 0, sections: [], favourites: [], names: {}, guides: {}, hidden: {}, lists: [], locked: [] }; }

// Each name and guide entry the owner gave a channel: fn('pl:key', the map it is in). They follow the channel when its key moves, and go with it.
function eachGiven(sel, fn) {
  [sel.names, sel.guides].forEach(function (map) { Object.keys(map).forEach(function (id) { fn(id, map); }); });
}

function newListId(sel) {
  for (;;) {
    var id = 'l' + crypto.randomBytes(4).toString('hex');
    if (!listById(sel, id)) return id;
  }
}

function listById(sel, id) {
  for (var i = 0; i < sel.lists.length; i++) if (sel.lists[i].id === id) return sel.lists[i];
  return null;
}

// ---------------------------------------------------------------- reading

/*
 * A selection as read from disk, whatever its version, as one that holds to
 * the limits: anything malformed is dropped rather than refused, so a bad
 * edit by hand costs that entry, not the lineup.
 */
function normalise(raw) {
  var sel = empty();
  if (!raw || typeof raw !== 'object') return sel;
  sel.generation = typeof raw.generation === 'number' ? raw.generation : 0;
  // The TV's own channels were given a section once (lib/iptv placeTuner).
  if (raw.tunerPlaced === true) sel.tunerPlaced = true;
  // The sources given one of their own since (lib/iptv-tuner place).
  var split = (isArray(raw.tunerSplit) ? raw.tunerSplit : []).filter(function (s, i, all) {
    return (s === 'satellite' || s === 'aerial' || s === 'cable') && all.indexOf(s) === i;
  });
  if (split.length) sel.tunerSplit = split;
  if (raw.version !== 2) {
    // Version 1: the row's channels, in its order.
    var old = isArray(raw.channels) ? raw.channels.map(channelRef).filter(Boolean).slice(0, LIMITS.favourites) : [];
    if (old.length) {
      sel.sections.push({ id: 's' + crypto.createHash('sha1').update(JSON.stringify(old)).digest('hex').slice(0, 8),
        kind: 'pick', name: '', from: 0, channels: old });
      sel.favourites = old.map(function (c) { return { pl: c.pl, key: c.key, name: c.name, group: c.group }; });
    }
    return sel;
  }
  var seenSection = {}, seenPick = {}, picks = 0;
  (isArray(raw.sections) ? raw.sections : []).forEach(function (s) {
    if (!s || typeof s.id !== 'string' || !SECTION_RE.test(s.id) || seenSection[s.id] || sel.sections.length >= LIMITS.sections) return;
    var out = { id: s.id, kind: s.kind === 'group' ? 'group' : 'pick', name: str(s.name, LIMITS.name),
      from: typeof s.from === 'number' && s.from >= 0 && s.from <= 9999 ? Math.floor(s.from) : 0 };
    if (out.kind === 'group') {
      if (typeof s.pl !== 'string' || !PL_RE.test(s.pl) || typeof s.group !== 'string') return;
      if (isArray(s.order)) out.order = s.order.filter(function (k) { return typeof k === 'string' && KEY_RE.test(k); }).slice(0, LIMITS.lineup);
      out.pl = s.pl;
      out.group = s.group.slice(0, 120);
      out.except = (isArray(s.except) ? s.except : []).filter(function (k) { return typeof k === 'string' && KEY_RE.test(k); }).slice(0, LIMITS.except);
    } else {
      out.channels = [];
      (isArray(s.channels) ? s.channels : []).forEach(function (c) {
        var r = channelRef(c);
        if (!r || seenPick[idOf(r)] || picks >= LIMITS.picks) return;
        seenPick[idOf(r)] = true;
        picks++;
        out.channels.push(r);
      });
    }
    seenSection[s.id] = true;
    sel.sections.push(out);
  });
  var seenFav = {};
  (isArray(raw.favourites) ? raw.favourites : []).forEach(function (c) {
    var r = channelRef(c);
    if (!r || seenFav[idOf(r)] || sel.favourites.length >= LIMITS.favourites) return;
    seenFav[idOf(r)] = true;
    sel.favourites.push(r);
  });
  if (raw.names && typeof raw.names === 'object') {
    var n = 0;
    Object.keys(raw.names).forEach(function (id) {
      var name = str(raw.names[id], LIMITS.name);
      if (splitId(id) && name && n++ < LIMITS.names) sel.names[id] = name;
    });
  }
  if (raw.guides && typeof raw.guides === 'object') {
    Object.keys(raw.guides).slice(0, LIMITS.guides).forEach(function (id) {
      var choice = guidesLib.clean(raw.guides[id]);
      if (splitId(id) && choice) sel.guides[id] = choice;
    });
  }
  (isArray(raw.lists) ? raw.lists : []).forEach(function (l) {
    if (!l || typeof l.id !== 'string' || !LIST_RE.test(l.id) || listById(sel, l.id) || sel.lists.length >= LIMITS.lists) return;
    var name = str(l.name, LIMITS.name), seen = {}, out = [];
    (isArray(l.channels) ? l.channels : []).forEach(function (c) {
      var r = channelRef(c);
      if (!r || seen[idOf(r)] || out.length >= LIMITS.listChannels) return;
      seen[idOf(r)] = true;
      out.push(r);
    });
    if (name && out.length) sel.lists.push({ id: l.id, name: name, channels: out });
  });
  var seenLock = {};
  (isArray(raw.locked) ? raw.locked : []).forEach(function (c) {
    var r = channelRef(c);
    if (!r || seenLock[idOf(r)] || sel.locked.length >= LIMITS.lineup) return;
    seenLock[idOf(r)] = true;
    sel.locked.push({ pl: r.pl, key: r.key });
  });
  var seenSame = {};
  (isArray(raw.same) ? raw.same : []).forEach(function (s) {
    if (!s || !isArray(s.channels) || (sel.same || []).length >= LIMITS.same) return;
    var out = [];
    s.channels.forEach(function (c) {
      var r = channelRef(c);
      if (!r || seenSame[idOf(r)] || out.length >= LIMITS.sameSources) return;
      seenSame[idOf(r)] = true;
      out.push(r);
    });
    if (out.length < 2) return;
    var one = { channels: out };
    if (out.some(function (c) { return idOf(c) === s.use; })) one.use = s.use;
    (sel.same = sel.same || []).push(one);
  });
  if (raw.hidden && typeof raw.hidden === 'object') {
    Object.keys(raw.hidden).forEach(function (pl) {
      if (!PL_RE.test(pl) || !isArray(raw.hidden[pl])) return;
      var groups = raw.hidden[pl].filter(function (g) { return typeof g === 'string'; }).map(function (g) { return g.slice(0, 120); });
      if (groups.length) sel.hidden[pl] = groups.slice(0, LIMITS.hidden);
    });
  }
  return sel;
}

// ---------------------------------------------------------------- for the worker

/*
 * The channels the select job is to find in a playlist by key: the picks,
 * the favourites and those given a name or a guide entry. A refresh that
 * moves a key (an M3U entry whose token rotated) is followed for these; a
 * group section's own channels come from its group afresh each time.
 */
function trackedKeys(sel, pl) {
  var out = [], seen = {};
  function add(c) {
    if (c.pl !== pl || seen[c.key]) return;
    seen[c.key] = true;
    out.push({ key: c.key, name: c.name || '', group: c.group || '', epgId: '' });
  }
  sel.sections.forEach(function (s) { if (s.kind === 'pick') s.channels.forEach(add); });
  sel.favourites.forEach(add);
  sameOf(sel).forEach(function (s) { s.channels.forEach(add); });
  eachGiven(sel, function (id) {
    var r = splitId(id);
    if (r) add(r);
  });
  return out;
}

function groupSectionsOf(sel, pl) {
  return sel.sections.filter(function (s) { return s.kind === 'group' && s.pl === pl; })
    .map(function (s) { return { id: s.id, group: s.group, except: s.except.slice() }; });
}

function usesPlaylist(sel, pl) {
  return sel.sections.some(function (s) {
    return s.kind === 'group' ? s.pl === pl : s.channels.some(function (c) { return c.pl === pl; });
  }) || sel.favourites.some(function (c) { return c.pl === pl; });
}

// Every key of a playlist's that the owner's choices name, where applyRematch moves it.
function keysUsed(sel, pl) {
  /** @type {Object<string, boolean>} */
  var out = {};
  function add(c) { if (c && c.pl === pl) out[c.key] = true; }
  sel.sections.forEach(function (s) {
    if (s.kind === 'pick') s.channels.forEach(add);
    else if (s.pl === pl) s.except.concat(s.order || []).forEach(function (k) { out[k] = true; });
  });
  sel.favourites.concat(sel.locked).forEach(add);
  sel.lists.concat(sameOf(sel)).forEach(function (l) { l.channels.forEach(add); });
  eachGiven(sel, function (id) { add(splitId(id)); });
  return out;
}

// Keys a refresh moved follow, everywhere the old one was named.
function applyRematch(sel, pl, moves) {
  var touched = false;
  function move(c) {
    if (c.pl === pl && moves.hasOwnProperty(c.key) && KEY_RE.test(moves[c.key])) { c.key = moves[c.key]; touched = true; }
  }
  function moveKey(k) {
    if (!moves.hasOwnProperty(k) || !KEY_RE.test(moves[k])) return k;
    touched = true;
    return moves[k];
  }
  sel.sections.forEach(function (s) {
    if (s.kind === 'pick') s.channels.forEach(move);
    else if (s.pl === pl) {
      if (s.order) s.order = s.order.map(moveKey);
      s.except = s.except.map(moveKey);
    }
  });
  sel.favourites.forEach(move);
  sel.lists.forEach(function (l) { l.channels.forEach(move); });
  sel.locked.forEach(move);
  sameOf(sel).forEach(function (s) {
    var used = s.use && splitId(s.use);
    s.channels.forEach(move);
    if (used) { move(used); s.use = idOf(used); }
  });
  eachGiven(sel, function (id, map) {
    var r = splitId(id);
    if (r && r.pl === pl && moves.hasOwnProperty(r.key) && KEY_RE.test(moves[r.key])) {
      map[pl + ':' + moves[r.key]] = map[id];
      delete map[id];
      touched = true;
    }
  });
  return touched;
}

// A playlist removed: everything of it goes.
function dropPlaylist(sel, pl) {
  sel.sections = sel.sections.filter(function (s) { return !(s.kind === 'group' && s.pl === pl); });
  sel.sections.forEach(function (s) {
    if (s.kind === 'pick') s.channels = s.channels.filter(function (c) { return c.pl !== pl; });
  });
  sel.sections = sel.sections.filter(function (s) { return s.kind === 'group' || s.channels.length; });
  sel.favourites = sel.favourites.filter(function (c) { return c.pl !== pl; });
  sel.lists.forEach(function (l) { l.channels = l.channels.filter(function (c) { return c.pl !== pl; }); });
  sel.lists = sel.lists.filter(function (l) { return l.channels.length; });
  sel.locked = sel.locked.filter(function (c) { return c.pl !== pl; });
  forgetSame(sel, function (c) { return c.pl === pl; });
  eachGiven(sel, function (id, map) { if (id.indexOf(pl + ':') === 0) delete map[id]; });
  delete sel.hidden[pl];
}

// ---------------------------------------------------------------- one channel on several sources

function sameOf(sel) { return sel.same || []; }

// The set a channel is combined in, or null.
function sameHolding(sel, id) {
  var all = sameOf(sel);
  for (var i = 0; i < all.length; i++) {
    for (var j = 0; j < all[i].channels.length; j++) if (idOf(all[i].channels[j]) === id) return all[i];
  }
  return null;
}

// Every id the owner sees as this one channel: itself alone, unless it is combined.
function idsOf(sel, id) {
  var s = sameHolding(sel, id);
  return s ? s.channels.map(idOf) : [id];
}

// The channels gone(ref) names leave their sets; one left with a single channel is no set.
function forgetSame(sel, gone) {
  if (!sel.same) return;
  sel.same.forEach(function (s) {
    s.channels = s.channels.filter(function (c) { return !gone(c); });
    if (s.use && !s.channels.some(function (c) { return idOf(c) === s.use; })) delete s.use;
  });
  sel.same = sel.same.filter(function (s) { return s.channels.length > 1; });
  if (!sel.same.length) delete sel.same;
}

/*
 * Which of a channel's places in the lineup it keeps: the one the owner
 * picked it into, else the TV's own, else the first. list is in the
 * lineup's order.
 */
function placeAmong(list, sections) {
  var picked = {};
  sections.forEach(function (s) { if (s.kind === 'pick') picked[s.id] = true; });
  return list.filter(function (c) { return picked[c.sid]; })[0] || list.filter(function (c) { return c.tuner; })[0] || list[0];
}

/*
 * The channels combined, shown once each. The entry stands in one's place,
 * with that one's name and number, and is otherwise the source chosen
 * (use), or the first one still there: its id, playlist and key, so
 * playing, recording and the rest need know nothing of the others. The
 * others leave the list, and keep their object in byId with under, the id
 * of the entry. No other channel's number changes.
 */
function combineSame(sel, channels, byId, sections) {
  if (!sel.same) return channels;
  var instead = {}, less = {}, at = {};
  channels.forEach(function (c, i) { at[c.id] = i; });
  sel.same.forEach(function (s) {
    var here = s.channels.map(function (c) { return byId[idOf(c)]; }).filter(Boolean);
    if (here.length < 2) return;
    var there = here.filter(function (c) { return !c.missing; });
    // One known not to play here gives way to one that does, chosen or not, until it plays again.
    var plays = there.filter(function (c) { return !c.unplayable; });
    var use = plays[0] || there[0] || here[0];
    var place = placeAmong((there.length ? there : here).slice().sort(function (a, b) { return at[a.id] - at[b.id]; }), sections);
    (plays.length ? plays : there).forEach(function (c) { if (c.id === s.use) use = c; });
    var entry = {}, k;
    for (k in use) if (use.hasOwnProperty(k)) entry[k] = use[k];
    ['number', 'sid', 'name', 'provName'].forEach(function (f) { entry[f] = place[f]; });
    delete entry.renamed;
    if (place.renamed) entry.renamed = true;
    if (here.some(function (c) { return c.fav; })) entry.fav = true;
    entry.place = place.id;
    entry.sources = here.map(function (c) {
      var o = { id: c.id, pl: c.pl, key: c.key, name: c.provName || c.name, group: c.group };
      if (c.tuner) o.tuner = c.tuner;
      if (c.missing || c.unplayable) o.off = true;
      return o;
    });
    here.forEach(function (c) {
      instead[c.id] = c === place ? entry : null;
      if (c !== place) less[c.sid] = (less[c.sid] || 0) + 1;
      if (c === use) return;
      c.under = entry.id;
      c.name = entry.name;
      c.number = entry.number;
      if (entry.fav) c.fav = true;
    });
    byId[entry.id] = entry;
  });
  sections.forEach(function (s) { s.count -= less[s.id] || 0; });
  var out = [];
  channels.forEach(function (c) {
    var to = instead.hasOwnProperty(c.id) ? instead[c.id] : c;
    if (to) out.push(to);
  });
  return out;
}

// The entry that stands for a channel of the lineup: itself, or the one it is combined in.
function entryOf(byId, id) {
  var c = byId[id];
  return c && c.under ? byId[c.under] : c;
}

// A lineup channel as the selection keeps it, under its own source's name rather than its entry's.
function refOf(c) {
  var own = (c.sources || []).filter(function (s) { return s.id === c.id; })[0];
  return { pl: c.pl, key: c.key, name: own ? own.name : c.provName || c.name || '', group: (own || c).group || '' };
}

/*
 * Channels that look to be one, on different sources: the same name once
 * quality marks, spaces and punctuation are set aside, "One" read as "1".
 * +1 and regional versions have names of their own, and two countries'
 * channels of one name are left alone. Only offered: the owner says which
 * are the same. [{ name, ids }], in the lineup's order.
 */
var NUMBER_WORDS = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6' };
function sameName(name) {
  return parse.bareName(name).replace(/\b(one|two|three|four|five|six)\b/g, function (w) { return NUMBER_WORDS[w]; })
    .replace(/&/g, 'and').replace(/[\s.,'\u2019"\-_\/|:!?()\[\]]+/g, '');
}
function countryIn(name) {
  var m = /^\s*\[?([A-Z]{2}|USA)\]?\s*[:|\]\u2022-]/.exec(String(name || ''));
  return m && m[1] !== 'HD' && m[1] !== 'TV' ? m[1].slice(0, 2) : '';
}
function suggestSame(lineup) {
  var byName = {}, order = [];
  lineup.channels.forEach(function (c) {
    if (c.missing || c.pending) return;
    var named = c.provName || c.name, key = sameName(named);
    if (!key) return;
    key = (c.radio ? 'r ' : 't ') + key;
    if (!byName.hasOwnProperty(key)) { byName[key] = []; order.push(key); }
    byName[key].push({ c: c, country: countryIn(named) || countryIn(c.group) });
  });
  return order.map(function (key) { return byName[key]; }).filter(function (list) {
    var pls = {}, country = '', clash = false;
    list.forEach(function (x) {
      (x.c.sources || [x.c]).forEach(function (s) { pls[s.pl] = true; });
      if (x.country && country && x.country !== country) clash = true;
      country = country || x.country;
    });
    return list.length > 1 && list.length <= LIMITS.sameSources && Object.keys(pls).length > 1 && !clash;
  }).map(function (list) {
    // The one whose place and number it takes first.
    var all = list.map(function (x) { return x.c; }), place = placeAmong(all, lineup.sections);
    return { name: place.name, ids: [place].concat(all.filter(function (c) { return c !== place; })).map(function (c) { return c.id; }) };
  });
}

/*
 * Channels of the lineup made one, the TV's own first and the rest in the
 * lineup's order; those combined already bring theirs along.
 */
function combine(sel, ids, lineup) {
  var all = {}, any = false;
  ids.forEach(function (id) {
    if (!lineup.byId[id]) return;
    idsOf(sel, id).forEach(function (x) { if (lineup.byId[x]) { all[x] = true; any = true; } });
  });
  if (!any) return 'channel';
  var list = [], use = '';
  lineup.channels.forEach(function (c) {
    (c.sources || [c]).forEach(function (s) { if (all[s.id]) list.push(s.id === c.id ? lineup.byId[s.id] : s); });
  });
  if (list.length < 2) return 'channel';
  if (list.length > LIMITS.sameSources) return 'same-full';
  // A source chosen before for one of them stays chosen.
  list.forEach(function (c) { var was = sameHolding(sel, c.id); if (was && was.use && !use) use = was.use; });
  forgetSame(sel, function (c) { return all[idOf(c)]; });
  if (sameOf(sel).length >= LIMITS.same) return 'same-full';
  var one = { channels: list.filter(function (c) { return c.tuner; }).concat(list.filter(function (c) { return !c.tuner; })).map(refOf) };
  if (use) one.use = use;
  (sel.same = sel.same || []).push(one);
  return null;
}

// ---------------------------------------------------------------- the lineup

/*
 * The lineup as it stands: sections in order, each channel once (the first
 * section to carry it keeps it), numbered through, at most LIMITS.lineup.
 * ctx.added(pl) is the select job's published document for a playlist (its
 * channels, and each group section's keys); ctx.hasPlaylist(pl).
 */
// A group's channels in the order the owner dragged them to; any others, as a provider's new ones, after.
function inOwnerOrder(keys, order) {
  if (!order || !order.length) return keys;
  var has = {}, placed = {}, out = [];
  keys.forEach(function (k) { has[k] = true; });
  order.forEach(function (k) {
    if (has[k] && !placed[k]) { placed[k] = true; out.push(k); }
  });
  keys.forEach(function (k) { if (!placed[k]) out.push(k); });
  return out;
}

function compute(sel, ctx) {
  var sections = [], channels = [], byId = {}, next = 1, cut = false, hitLineup = false;
  var favs = {};
  sel.favourites.forEach(function (c) { favs[idOf(c)] = true; });
  // A source switched off keeps its place in the selection and is left out whole (the TV's tuner).
  function off(pl) { return !!ctx.isOff && ctx.isOff(pl); }
  // Asked for once: the TV's own channels are put together at each asking, which for every channel took seconds with a dish's 1,500.
  var docs = {};
  function addedOf(pl) {
    if (!docs.hasOwnProperty(pl)) docs[pl] = ctx.added(pl);
    return docs[pl];
  }
  function push(sec, pl, key, hint) {
    var id = pl + ':' + key;
    if (byId[id] || off(pl)) return false;
    if (channels.length >= LIMITS.lineup) { cut = true; hitLineup = true; return false; }
    var added = addedOf(pl);
    var a = added && added.channels && added.channels[key];
    var c = { id: id, pl: pl, key: key, sid: sec.id, number: a && a.tuner ? a.number : next++,
      name: sel.names[id] || (a && a.name) || (hint && hint.name) || key,
      provName: (a && a.name) || (hint && hint.name) || '', group: (a && a.group) || (hint && hint.group) || '' };
    if (sel.names[id]) c.renamed = true;
    if (favs[id]) c.fav = true;
    if (a && a.logo) c.logo = a.logo;
    if (a && a.dupe) c.dupe = a.dupe;
    if (a && a.archive > 0) c.archive = a.archive;
    // The archive is the playlist's own catch-up, which Home also pauses live TV through.
    if (a && a.archive > 0 && a.catchup) c.catchup = true;
    if (a && a.radio) c.radio = true;
    // Found by the TV's own tuner: it keeps the number the TV gave it, and says where it comes from.
    if (a && a.tuner) c.tuner = a.tuner;
    if (a && a.lg) c.lg = true;
    // A radio station's sound format and bitrate, where its source lists them
    // (Radio Browser), for the dashboard's cards and the TV's banner.
    if (a && a.radio && a.codec) c.codec = a.codec;
    if (a && a.radio && a.bitrate > 0) c.bitrate = a.bitrate;
    if (a && (a.headers || a.drm || a.unsupported || a.health)) {
      c.unplayable = a.drm ? 'drm' : a.headers ? 'headers' : a.unsupported ? 'format' : a.health;
    }
    if (!ctx.hasPlaylist(pl)) c.missing = true;
    else if (!a) {
      if (added && ctx.selCurrent(pl) && (added.missing || []).indexOf(key) !== -1) c.missing = true;
      else c.pending = true;
    }
    byId[id] = c;
    channels.push(c);
    return true;
  }
  sel.sections.forEach(function (s) {
    if (s.kind === 'group' && off(s.pl)) return;
    // One of the TV's sources with no channels tuned now (a scan without the aerial): kept for when it has some.
    var tuned = s.kind === 'group' && addedOf(s.pl);
    if (tuned && tuned.from && !(tuned.groups[s.id] || []).length) return;
    var start = s.from > 0 ? Math.max(s.from, next) : next;
    var out = { id: s.id, kind: s.kind, name: s.name, from: s.from, start: start, count: 0, state: 'ready' };
    if (s.from > 0 && s.from < next) out.clash = true;
    next = start;
    hitLineup = false;
    if (s.kind === 'group') {
      out.pl = s.pl;
      out.group = s.group;
      out.except = s.except.length;
      var added = addedOf(s.pl);
      var keys = added && added.groups && added.groups[s.id];
      if (added && added.from && added.from[s.id]) out.tuner = added.from[s.id];
      if (!ctx.hasPlaylist(s.pl)) out.state = 'gone';
      // Added since the select job last ran: its channels are being read.
      else if (!keys) out.state = 'pending';
      else {
        // Taken out since the select job last read the group: out now, not after it runs again.
        var except = {};
        s.except.forEach(function (k) { except[k] = true; });
        inOwnerOrder(keys, s.order).forEach(function (k) { if (!except[k] && push(s, s.pl, k, null)) out.count++; });
        var gc = added.groupsCut && added.groupsCut[s.id];
        if (hitLineup || gc === 'lineup') { cut = true; out.cut = 'lineup'; }
        else if (gc) out.cut = 'group';
        if (added.lineupCut) cut = true;
      }
    } else {
      s.channels.forEach(function (c) { if (push(s, c.pl, c.key, c)) out.count++; });
      if (hitLineup) out.cut = 'lineup';
    }
    out.end = out.count ? next - 1 : start;
    if (out.count && next === start) {
      // The tuner's own numbers, which take none from the sections after it.
      var nums = channels.slice(-out.count).map(function (c) { return parseInt(c.number, 10); }).filter(function (n) { return n >= 0; });
      out.start = nums.length ? Math.min.apply(null, nums) : 0;
      out.end = nums.length ? Math.max.apply(null, nums) : 0;
    }
    sections.push(out);
  });
  channels = combineSame(sel, channels, byId, sections);
  var favourites = [];
  sel.favourites.forEach(function (c) {
    var id = idOf(c), entry = entryOf(byId, id);
    if (entry) { if (favourites.indexOf(entry) === -1) favourites.push(entry); return; }
    if (off(c.pl)) return;
    // Starred, and its section not read yet: shown waiting, under its last name.
    favourites.push({ id: id, pl: c.pl, key: c.key, name: sel.names[id] || c.name || c.key, provName: c.name, group: c.group,
      fav: true, pending: ctx.hasPlaylist(c.pl), missing: !ctx.hasPlaylist(c.pl) });
  });
  (sel.locked || []).forEach(function (c) {
    idsOf(sel, idOf(c)).forEach(function (id) { if (byId[id]) byId[id].locked = true; });
  });
  // The owner's lists, each with the channels of it the lineup carries, in the list's order.
  var lists = (sel.lists || []).map(function (l) {
    return { id: l.id, name: l.name, ids: l.channels.map(function (c) { return (entryOf(byId, idOf(c)) || {}).id; })
      .filter(function (id, i, all) { return id && all.indexOf(id) === i; }) };
  });
  return { sections: sections, channels: channels, byId: byId, favourites: favourites, cut: cut, lists: lists };
}

// ---------------------------------------------------------------- edits

/*
 * One edit from the dashboards or Home. ctx as for compute, and
 * ctx.lineup() for the lineup before the edit. Returns { ok, error?,
 * changed, composition, section? }; the selection is changed in place, and
 * its generation moves only when the channels it carries do.
 */
function apply(sel, body, ctx) {
  var action = body && body.action;
  var before = JSON.stringify(sel), carriedBefore = carried(sel);
  var r = run(sel, action, body || {}, ctx);
  // A refused edit leaves nothing half done (an add that filled the lineup part way).
  if (!r.ok) restore(sel, before);
  r.changed = r.ok && JSON.stringify(sel) !== before;
  // Which channels the lineup carries: only then has the select job anything to read again.
  r.composition = r.changed && carried(sel) !== carriedBefore;
  if (r.composition) sel.generation++;
  return r;
}

// The selection put back, in place, from its JSON.
function restore(sel, json) {
  var old = JSON.parse(json), k;
  for (k in sel) if (sel.hasOwnProperty(k)) delete sel[k];
  for (k in old) if (old.hasOwnProperty(k)) sel[k] = old[k];
}

// What decides the channels the lineup carries, less names and numbers.
function carried(sel) {
  return JSON.stringify(sel.sections.map(function (s) {
    return s.kind === 'group' ? [s.id, s.pl, s.group, s.except] : [s.id, s.channels.map(idOf)];
  }));
}

function fail(code, extra) {
  var r = { ok: false, error: code };
  if (extra) for (var k in extra) if (extra.hasOwnProperty(k)) r[k] = extra[k];
  return r;
}

function pickCount(sel) {
  var n = 0;
  sel.sections.forEach(function (s) { if (s.kind === 'pick') n += s.channels.length; });
  return n;
}

function isFav(sel, id) {
  var ids = idsOf(sel, id);
  return sel.favourites.some(function (c) { return ids.indexOf(idOf(c)) !== -1; });
}

function star(sel, ref, on) {
  var id = idOf(ref);
  if (!on) {
    var ids = idsOf(sel, id);
    sel.favourites = sel.favourites.filter(function (c) { return ids.indexOf(idOf(c)) === -1; });
    return null;
  }
  if (isFav(sel, id)) return null;
  if (sel.favourites.length >= LIMITS.favourites) return 'full';
  sel.favourites.push({ pl: ref.pl, key: ref.key, name: ref.name || '', group: ref.group || '' });
  return null;
}

function run(sel, action, body, ctx) {
  var s, i;
  if (action === 'add-group') {
    // One group, or several (groups) added in the order given.
    var groups = isArray(body.groups) ? body.groups : [body.group];
    if (typeof body.pl !== 'string' || !ctx.hasPlaylist(body.pl) || !groups.length || groups.some(function (g) { return typeof g !== 'string'; })) return fail('group');
    var first = null, at = typeof body.at === 'number' ? body.at : -1;
    for (var gi = 0; gi < groups.length; gi++) {
      var group = groups[gi].slice(0, 120);
      s = null;
      for (i = 0; i < sel.sections.length; i++) {
        if (sel.sections[i].kind === 'group' && sel.sections[i].pl === body.pl && sel.sections[i].group === group) s = sel.sections[i];
      }
      // Again: whatever was taken out of it comes back.
      if (s) s.except = [];
      else {
        if (sel.sections.length >= LIMITS.sections) return fail('sections', { max: LIMITS.sections });
        s = { id: newSectionId(sel), kind: 'group', pl: body.pl, group: group, name: groups.length === 1 ? str(body.name, LIMITS.name) : '', from: 0, except: [] };
        insertAt(sel, s, at);
        if (at >= 0) at++;
      }
      first = first || s.id;
    }
    var lineupFull = ctx.lineup().channels.length >= LIMITS.lineup;
    return { ok: true, section: first, full: lineupFull };
  }
  if (action === 'add') {
    var list = (isArray(body.channels) ? body.channels : []).map(channelRef);
    if (!list.length || list.some(function (c) { return !c || !ctx.hasPlaylist(c.pl); })) return fail('channel');
    var target = body.section && body.section !== 'new' ? sectionById(sel, body.section) : null;
    if (body.section && body.section !== 'new' && (!target || target.kind !== 'pick')) return fail('section');
    var fresh = body.section === 'new';
    var lineup = ctx.lineup();
    var full = null, addedPicks = 0;
    for (i = 0; i < list.length; i++) {
      var c = list[i], id = idOf(c);
      var inGroup = groupSectionCarrying(sel, c, ctx);
      // Taken out of its group and now added to a section named: it goes there, and stays out of the group.
      if (inGroup && body.section && inGroup.except.indexOf(c.key) !== -1) inGroup = null;
      if (inGroup) inGroup.except = inGroup.except.filter(function (k) { return k !== c.key; });
      else if (!pickHolding(sel, id)) {
        if (pickCount(sel) >= LIMITS.picks || (lineup.channels.length + addedPicks >= LIMITS.lineup)) return fail('lineup-full', { max: LIMITS.lineup });
        if (!target && fresh) {
          // A section of their own, named and placed as asked (at the end by default).
          if (sel.sections.length >= LIMITS.sections) return fail('sections', { max: LIMITS.sections });
          target = { id: newSectionId(sel), kind: 'pick', name: str(body.name, LIMITS.name), from: 0, channels: [] };
          insertAt(sel, target, body.at);
        }
        if (!target) target = firstPick(sel) || newPick(sel);
        if (!target) return fail('sections', { max: LIMITS.sections });
        target.channels.push(c);
        addedPicks++;
      }
      if (body.favourite) full = star(sel, c, true) || full;
    }
    return { ok: true, full: !!full, section: target ? target.id : null };
  }
  if (action === 'remove') {
    var ids = (isArray(body.ids) ? body.ids : []).map(splitId).filter(Boolean);
    // Sections can go in the same edit (groups taken out from the list of groups), so one Undo brings all back.
    var withSections = isArray(body.sections) && body.sections.length;
    if (!ids.length && !withSections) return fail('ids');
    if (withSections) {
      var rs = run(sel, 'remove-section', { sections: body.sections }, ctx);
      if (!rs.ok) return rs;
    }
    // A channel on several sources goes with all of them, or the next would stand in its place.
    var each = [];
    ids.forEach(function (r) { idsOf(sel, idOf(r)).forEach(function (id) { each.push(splitId(id)); }); });
    each.forEach(function (r) {
      var id = idOf(r);
      sel.sections.forEach(function (sec) {
        if (sec.kind === 'pick') sec.channels = sec.channels.filter(function (c) { return idOf(c) !== id; });
        else if (sec.pl === r.pl && groupHas(ctx, sec, r.key) && sec.except.indexOf(r.key) === -1 && sec.except.length < LIMITS.except) {
          // Also when a pick ahead of it carried it: taken out, it stays out.
          sec.except.push(r.key);
        }
      });
      star(sel, r, false);
      delete sel.names[id];
      delete sel.guides[id];
    });
    var goneIds = {};
    each.forEach(function (r) { goneIds[idOf(r)] = true; });
    forgetSame(sel, function (c) { return goneIds[idOf(c)]; });
    dropEmptyPicks(sel);
    return { ok: true };
  }
  if (action === 'remove-section') {
    // One section, or several (sections).
    var ids0 = isArray(body.sections) ? body.sections : [body.section];
    var drop = ids0.map(function (id) { return sectionById(sel, id); }).filter(Boolean);
    if (!drop.length) return fail('section');
    var gone = {}, dropIds = {};
    drop.forEach(function (d) { dropIds[d.id] = true; });
    var before0 = ctx.lineup();
    before0.channels.forEach(function (c) { if (dropIds[c.sid]) gone[c.id] = true; });
    sel.sections = sel.sections.filter(function (d) { return !dropIds[d.id]; });
    // A starred channel carried by another section keeps its star.
    var after = compute(sel, ctx);
    sel.favourites = sel.favourites.filter(function (c) { return !gone[(entryOf(before0.byId, idOf(c)) || {}).id] || after.byId[idOf(c)]; });
    return { ok: true };
  }
  if (action === 'section') {
    s = sectionById(sel, body.section);
    if (!s) return fail('section');
    if (body.name !== undefined) s.name = str(body.name, LIMITS.name);
    if (body.from !== undefined) {
      var from = +body.from;
      if (!(from >= 0 && from <= 9999) || Math.floor(from) !== from) return fail('from');
      s.from = from;
    }
    return { ok: true, section: s.id };
  }
  if (action === 'move-section') {
    s = sectionById(sel, body.section);
    if (!s || typeof body.to !== 'number') return fail('section');
    sel.sections.splice(sel.sections.indexOf(s), 1);
    insertAt(sel, s, body.to);
    return { ok: true, section: s.id };
  }
  if (action === 'order') {
    // A section's channels in a new order; any not named keep theirs, after.
    s = sectionById(sel, body.section);
    if (!s || !isArray(body.ids)) return fail('section');
    var inOrder = [];
    body.ids.forEach(function (id) { inOrder = inOrder.concat(sel.same ? idsOf(sel, id) : id); });
    if (s.kind === 'group') {
      s.order = inOrder.map(splitId).filter(function (r) { return r && r.pl === s.pl; })
        .map(function (r) { return r.key; }).slice(0, LIMITS.lineup);
      return { ok: true };
    }
    var byId = {};
    s.channels.forEach(function (c) { byId[idOf(c)] = c; });
    var out = [];
    inOrder.forEach(function (id) { if (byId[id] && out.indexOf(byId[id]) === -1) out.push(byId[id]); });
    s.channels.forEach(function (c) { if (out.indexOf(c) === -1) out.push(c); });
    s.channels = out;
    return { ok: true };
  }
  if (action === 'star') {
    if (isArray(body.ids)) return starMany(sel, body.ids, body.on !== false, ctx);
    var ref = splitId(body.id);
    if (!ref) return fail('ids');
    if (body.on !== false) {
      var lc = ctx.lineup().byId[body.id];
      if (!lc) return fail('not-in-lineup');
      ref = refOf(lc);
    }
    var err = star(sel, ref, body.on !== false);
    return err ? fail(err, { max: LIMITS.favourites }) : { ok: true };
  }
  if (action === 'move') return move(sel, body, ctx);
  if (action === 'favourites') {
    // The row as arranged on Home or a dashboard: one left out is unstarred.
    if (!isArray(body.ids)) return fail('ids');
    var favById = {};
    sel.favourites.forEach(function (c) { favById[idOf(c)] = c; });
    var favs = [];
    body.ids.forEach(function (shown) {
      idsOf(sel, shown).forEach(function (id) { if (favById[id] && favs.indexOf(favById[id]) === -1) favs.push(favById[id]); });
    });
    // The finder can only move channels present in its copy of the lineup.
    if (body.keepOthers) sel.favourites.forEach(function (c) { if (favs.indexOf(c) === -1) favs.push(c); });
    sel.favourites = favs;
    return { ok: true };
  }
  if (action === 'rename') {
    var rr = splitId(body.id);
    if (!rr) return fail('ids');
    var name = str(body.name, LIMITS.name), nameOn = namedBy(ctx, body.id);
    if (name) {
      if (!sel.names[nameOn] && Object.keys(sel.names).length >= LIMITS.names) return fail('names');
      sel.names[nameOn] = name;
    } else delete sel.names[nameOn];
    return { ok: true };
  }
  if (action === 'rename-many') {
    // Many names in one edit, so one Undo: { id: name }, '' for the provider's own.
    var many = body.names && typeof body.names === 'object' && !isArray(body.names) ? Object.keys(body.names) : [];
    if (!many.length || many.length > LIMITS.lineup) return fail('ids');
    for (i = 0; i < many.length; i++) {
      if (!splitId(many[i])) return fail('ids');
      var newName = str(body.names[many[i]], LIMITS.name);
      if (newName) sel.names[namedBy(ctx, many[i])] = newName; else delete sel.names[namedBy(ctx, many[i])];
    }
    if (Object.keys(sel.names).length > LIMITS.names) return fail('names');
    return { ok: true };
  }
  if (action === 'guide') {
    // Where a channel's programmes come from: { to: choice }, or null for the entry that matches by itself.
    var choice = guidesLib.clean(body.to), inLineup = ctx.lineup().byId;
    if (!splitId(body.id) || !inLineup[body.id]) return fail('not-in-lineup');
    if (body.to !== null && !choice) return fail('guide');
    // The TV's own channels have their programmes from LG, not from a guide.
    var sources = idsOf(sel, body.id).filter(function (id) { return !(inLineup[id] || {}).tuner; });
    // Hiding is for every source of the channel. An entry is for the one shown, as another has other guides.
    sources.forEach(function (id) { if ((sel.guides[id] || {}).off) delete sel.guides[id]; });
    delete sel.guides[body.id];
    if (choice) (choice.off ? sources : [body.id]).forEach(function (id) { sel.guides[id] = choice; });
    if (Object.keys(sel.guides).length > LIMITS.guides) return fail('guides');
    return { ok: true };
  }
  if (action === 'list') {
    /*
     * A channel of the lineup into one of the owner's lists (on true) or out
     * of it: list 'new' makes one, named. A list left empty goes.
     */
    var listRef = splitId(body.id), listed = listRef && ctx.lineup().byId[body.id];
    if (!listed) return fail('channel');
    var l = body.list === 'new' ? null : listById(sel, body.list);
    if (body.list === 'new') {
      var lname = str(body.name, LIMITS.name);
      if (!lname) return fail('name');
      if (sel.lists.length >= LIMITS.lists) return fail('lists', { max: LIMITS.lists });
      l = { id: newListId(sel), name: lname, channels: [] };
      sel.lists.push(l);
    }
    if (!l) return fail('list');
    var listAt = -1;
    var listIds = idsOf(sel, body.id);
    for (i = 0; i < l.channels.length; i++) if (listIds.indexOf(idOf(l.channels[i])) !== -1) listAt = i;
    if (body.on === false) { if (listAt !== -1) l.channels.splice(listAt, 1); }
    else if (listAt === -1) {
      if (l.channels.length >= LIMITS.listChannels) return fail('list-full', { max: LIMITS.listChannels });
      l.channels.push(refOf(listed));
    }
    sel.lists = sel.lists.filter(function (x) { return x.channels.length; });
    return { ok: true, list: l.channels.length ? l.id : null };
  }
  if (action === 'lock') {
    // lib/iptv checks the PIN before this.
    var lockRef = splitId(body.id);
    if (!lockRef || !ctx.lineup().byId[body.id]) return fail('channel');
    // Every source of it: none is a way round the PIN.
    var lockIds = idsOf(sel, body.id);
    sel.locked = sel.locked.filter(function (c) { return lockIds.indexOf(idOf(c)) === -1; });
    if (body.on !== false) lockIds.forEach(function (id) { sel.locked.push(splitId(id)); });
    return { ok: true };
  }
  if (action === 'list-name') {
    var named = listById(sel, body.list), nn = str(body.name, LIMITS.name);
    if (!named) return fail('list');
    if (!nn) return fail('name');
    named.name = nn;
    return { ok: true, list: named.id };
  }
  if (action === 'list-move') {
    /*
     * A list a place earlier or later among the lists (dir -1 or 1, or
     * 'first'), or with id a channel within its list: past the channels the
     * lineup does not carry now, which Home does not show.
     */
    var moved = listById(sel, body.list), dir = body.dir === 'first' ? 'first' : body.dir === -1 || body.dir === 1 ? body.dir : 0;
    if (!moved) return fail('list');
    if (!dir) return fail('move');
    var inList = body.id !== undefined, row = inList ? moved.channels : sel.lists, carried = ctx.lineup().byId, from = -1;
    for (i = 0; i < row.length; i++) if (inList ? idsOf(sel, body.id).indexOf(idOf(row[i])) !== -1 : row[i] === moved) from = i;
    if (from === -1) return fail('channel');
    var to = dir === 'first' ? 0 : from + dir;
    while (inList && dir !== 'first' && to >= 0 && to < row.length && !carried[idOf(row[to])]) to += dir;
    if (to < 0 || to >= row.length) return { ok: true };
    row.splice(to, 0, row.splice(from, 1)[0]);
    return { ok: true };
  }
  if (action === 'combine') {
    // One channel (ids), or several in one edit, so one Undo (sets: [[id, ...], ...]).
    var sets = isArray(body.sets) ? body.sets : [body.ids];
    if (!sets.length || sets.length > LIMITS.same || sets.some(function (x) { return !isArray(x); })) return fail('ids');
    var luNow = ctx.lineup();
    for (i = 0; i < sets.length; i++) {
      var no = combine(sel, sets[i], luNow);
      if (no) return fail(no, { max: LIMITS.sameSources });
    }
    return { ok: true };
  }
  if (action === 'separate') {
    if (!sameHolding(sel, body.id)) return fail('channel');
    var apart = idsOf(sel, body.id);
    forgetSame(sel, function (c) { return apart.indexOf(idOf(c)) !== -1; });
    return { ok: true };
  }
  if (action === 'source') {
    var set = sameHolding(sel, body.id);
    if (!set || idsOf(sel, body.id).indexOf(body.use) === -1) return fail('channel');
    set.use = body.use;
    return { ok: true };
  }
  if (action === 'list-remove') {
    var count = sel.lists.length;
    sel.lists = sel.lists.filter(function (x) { return x.id !== body.list; });
    return count === sel.lists.length ? fail('list') : { ok: true };
  }
  if (action === 'hide') {
    if (typeof body.pl !== 'string' || !ctx.hasPlaylist(body.pl) || !isArray(body.groups)) return fail('group');
    var hid = sel.hidden[body.pl] || [];
    body.groups.forEach(function (g) {
      if (typeof g !== 'string') return;
      g = g.slice(0, 120);
      var at = hid.indexOf(g);
      if (body.hidden === false) { if (at !== -1) hid.splice(at, 1); }
      else if (at === -1 && hid.length < LIMITS.hidden) hid.push(g);
    });
    if (hid.length) sel.hidden[body.pl] = hid;
    else delete sel.hidden[body.pl];
    return { ok: true };
  }
  return fail('action');
}

/*
 * Several channels starred or unstarred at once. Starring stops when the row
 * is full and says how many made it (starred), rather than failing them all.
 */
function starMany(sel, ids, on, ctx) {
  var refs = ids.map(splitId).filter(Boolean);
  if (!refs.length) return fail('ids');
  var lineup = on ? ctx.lineup() : null, starred = 0, full = false;
  for (var i = 0; i < refs.length; i++) {
    var ref = refs[i];
    if (on) {
      var lc = lineup.byId[idOf(ref)];
      if (!lc) continue;
      if (isFav(sel, lc.id)) continue;
      if (star(sel, refOf(lc), true)) { full = true; break; }
      starred++;
    } else star(sel, ref, false);
  }
  return { ok: true, starred: starred, full: full };
}

/*
 * Channels already in the lineup moved into a section of picked channels
 * (section), or into a new one (section 'new', named name, placed at at).
 * A group section that carried one leaves it out from then on, so the
 * channel is numbered where it was moved to; stars and names go with it.
 */
function move(sel, body, ctx) {
  var lineup = ctx.lineup();
  var list = [];
  (isArray(body.ids) ? body.ids : []).forEach(function (id) {
    if (lineup.byId[id]) idsOf(sel, id).forEach(function (x) { if (lineup.byId[x]) list.push(lineup.byId[x]); });
  });
  if (!list.length) return fail('ids');
  var target;
  if (body.section === 'new') {
    if (sel.sections.length >= LIMITS.sections) return fail('sections', { max: LIMITS.sections });
    target = { id: newSectionId(sel), kind: 'pick', name: str(body.name, LIMITS.name), from: 0, channels: [] };
    insertAt(sel, target, body.at);
  } else {
    target = sectionById(sel, body.section);
    if (!target || target.kind !== 'pick') return fail('section');
  }
  var moving = {};
  list.forEach(function (c) { moving[c.id] = true; });
  sel.sections.forEach(function (sec) {
    if (sec === target) return;
    if (sec.kind === 'pick') sec.channels = sec.channels.filter(function (c) { return !moving[idOf(c)]; });
    else list.forEach(function (c) {
      if (sec.pl === c.pl && groupHas(ctx, sec, c.key) && sec.except.indexOf(c.key) === -1 && sec.except.length < LIMITS.except) sec.except.push(c.key);
    });
  });
  // In the order given, after what the section already holds.
  target.channels = target.channels.filter(function (c) { return !moving[idOf(c)]; });
  list.forEach(function (c) { target.channels.push(refOf(c)); });
  if (pickCount(sel) > LIMITS.picks) return fail('lineup-full', { max: LIMITS.lineup });
  dropEmptyPicks(sel);
  return { ok: true, section: target.id };
}

// The channel a name given to this one is kept on: the first of those it is combined with.
function namedBy(ctx, id) {
  var c = ctx.lineup().byId[id];
  c = c && c.under ? ctx.lineup().byId[c.under] : c;
  return (c && c.place) || id;
}

function groupHas(ctx, sec, key) {
  var added = ctx.added(sec.pl);
  var keys = added && added.groups && added.groups[sec.id];
  return !!keys && keys.indexOf(key) !== -1;
}

// One group of a source as a new last section; null where there is no room.
function addSection(sel, pl, group) {
  if (sel.sections.length >= LIMITS.sections) return null;
  var s = { id: newSectionId(sel), kind: 'group', pl: pl, group: group, name: '', from: 0, except: [] };
  sel.sections.push(s);
  return s;
}

function insertAt(sel, s, at) {
  var to = typeof at === 'number' && at >= 0 ? Math.min(Math.floor(at), sel.sections.length) : sel.sections.length;
  sel.sections.splice(to, 0, s);
}

function firstPick(sel) {
  for (var i = 0; i < sel.sections.length; i++) if (sel.sections[i].kind === 'pick') return sel.sections[i];
  return null;
}

function newPick(sel) {
  if (sel.sections.length >= LIMITS.sections) return null;
  var s = { id: newSectionId(sel), kind: 'pick', name: '', from: 0, channels: [] };
  // Picked channels lead: the ones chosen one by one are the ones watched most.
  sel.sections.unshift(s);
  return s;
}

function pickHolding(sel, id) {
  for (var i = 0; i < sel.sections.length; i++) {
    var s = sel.sections[i];
    if (s.kind === 'pick' && s.channels.some(function (c) { return idOf(c) === id; })) return s;
  }
  return null;
}

// The group section that carries, or carried until it was taken out, this channel.
function groupSectionCarrying(sel, c, ctx) {
  for (var i = 0; i < sel.sections.length; i++) {
    var s = sel.sections[i];
    if (s.kind === 'group' && s.pl === c.pl && (s.except.indexOf(c.key) !== -1 || groupHas(ctx, s, c.key))) return s;
  }
  return null;
}

function dropEmptyPicks(sel) {
  sel.sections = sel.sections.filter(function (s) { return s.kind === 'group' || s.channels.length; });
}

module.exports = {
  LIMITS: LIMITS,
  empty: empty,
  normalise: normalise,
  trackedKeys: trackedKeys,
  groupSectionsOf: groupSectionsOf,
  usesPlaylist: usesPlaylist,
  applyRematch: applyRematch,
  keysUsed: keysUsed,
  dropPlaylist: dropPlaylist,
  compute: compute,
  apply: apply,
  addSection: addSection,
  carried: carried,
  suggestSame: suggestSame,
  entryOf: entryOf,
  restore: restore,
  splitId: splitId
};
