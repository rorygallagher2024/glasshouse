/*
 * lib/saved-pictures.js - picture profiles: LG's picture settings kept under a name.
 *
 * A saved picture is a picture mode, the settings LG's menu offered in it, and
 * the dynamic range it was saved in. Applying one sets that mode and those
 * settings for the input on screen, where LG's own menu would write them, and
 * only while the picture has the same dynamic range: an SDR picture never
 * changes HDR or Dolby Vision, whose modes and settings LG keeps apart.
 *
 * What a saved picture replaces is kept once, for undo.
 *
 * One can have a time of day (at), which picture-times.js uses it at: a clock
 * time, or sunrise or sunset with an offset. Those need a place, kept once for
 * all of them, or the weather's on Glasshouse Home.
 *
 * Strict ES5: runs on node 0.12.
 */

var path = require('path');
var util = require('./util');
var names = require('./names');
var lgSettings = require('./lgsettings');
var pictureTimes = require('./picture-times');
var msg = require('./say').msg;

var GET = 'com.webos.service.settings/getSystemSettings';
var SET = 'com.webos.service.settings/setSystemSettings';
var DESC = 'com.webos.service.settings/getSystemSettingDesc';
var FACTORY = 'com.webos.service.settings/getSystemSettingFactoryValue';
// The four every card shows; the rest are in more.
var LEVELS = ['backlight', 'contrast', 'color', 'sharpness'];
var MAX = 20;
var NAME_MAX = 40;
// A mode change is written back by the TV: 136 ms on a C2, 41 ms on a B8.
var MODE_POLL_MS = 100;
var MODE_POLLS = 30;

/** @type {any} */
var luna = null;
/** @type {any} */
var lunaCached = null;
var clearLunaCache = function () {};
// The weather's place on Glasshouse Home, or null.
/** @type {function(): any} */
var homePlace = function () { return null; };
var file = '';
var timer = setTimeout;

function init(opts) {
  luna = opts.luna;
  lunaCached = opts.lunaCached;
  clearLunaCache = opts.clearLunaCache || clearLunaCache;
  if (opts.homePlace) homePlace = opts.homePlace;
  file = path.join(opts.stateDir || '/var/lib/tvweb', 'saved-pictures.json');
  if (opts.setTimeout) timer = opts.setTimeout;
}

/*
 * The settings a saved picture carries: those LG keeps for a picture mode.
 * Left out are the mode, kept beside them; Video Range, which follows the
 * source; Filmmaker Mode's auto start, which is not one of a mode's settings;
 * the aspect ratio, Just Scan and TruMotion's own mode, which are kept for
 * each app; and the levels the white balance points stand for.
 */
var CARRIED = lgSettings.ROWS.filter(function (r) {
  return r.section === 'picture' && r.category === 'picture' && r.key && !r.perApp && !r.perColourSystem &&
    r.id !== 'pictureMode' && r.id !== 'filmMakerMode' && !(r.type === 'pointsData' && r.modified === false);
});

function readFile() {
  var d = util.readJson(file, null);
  d = d && typeof d === 'object' && !Array.isArray(d) ? d : {};
  return { pictures: Array.isArray(d.pictures) ? d.pictures.filter(usable) : [], undo: d.undo && usable(d.undo.picture) ? d.undo : null,
    // When a picture was last chosen on each input, by hand or by its time.
    handled: d.handled && typeof d.handled === 'object' ? d.handled : {}, place: placeOf(d.place) };
}

function usable(p) {
  return !!(p && typeof p === 'object' && typeof p.mode === 'string' && p.settings && typeof p.settings === 'object');
}

function writeFile(d) {
  try { util.writeJsonAtomic(file, d); return true; } catch (e) {
    console.log('saved-pictures: could not be written: ' + e.message);
    return false;
  }
}

// LG answers a number as text in a mode never adjusted ("85"), and as a number after.
function same(a, b) {
  if (a === undefined || b === undefined) return false;
  return Array.isArray(a) || Array.isArray(b) ? JSON.stringify([].concat(a).map(String)) === JSON.stringify([].concat(b).map(String)) : String(a) === String(b);
}

// { mode, range, input, settings } of the picture on screen, or null.
function onScreen(r) {
  var s = r && r.returnValue !== false && r.settings;
  if (!s || typeof s !== 'object') return null;
  var dim = r.dimension || {};
  var mode = typeof dim.pictureMode === 'string' ? dim.pictureMode : s.pictureMode;
  if (typeof mode !== 'string' || !mode) return null;
  return { mode: mode, range: typeof dim.dynamicRange === 'string' ? dim.dynamicRange : null,
    input: typeof dim.input === 'string' ? dim.input : null, settings: s };
}

function matches(p, now) {
  return !!now && p.mode === now.mode && (p.range || null) === now.range &&
    Object.keys(p.settings).every(function (k) { return now.settings[k] === undefined || same(p.settings[k], now.settings[k]); });
}

// called, as the name is the owner's: say.js translates a label or a name that
// reads as one of Glasshouse's own words, such as Night. detail is the mode's.
function shown(p) {
  return { id: p.id, called: p.called, detail: names.pictureMode(p.mode).display, range: p.range || null, at: isTime(p.at) ? p.at : '' };
}

/*
 * The other settings a profile carries, for its card: each with its name and its
 * value as a switch (on), a number (value) or a choice (label), and changed where
 * it was not LG's default when saved. White balance and colour management are
 * one line each ({ group }), whatever the number of sliders.
 */
function more(p) {
  var out = [], groups = {};
  var listed = lgSettings.temperatureList({ pictureMode: p.mode }, { whiteBalanceColorTemperature: { visible: true } });
  CARRIED.forEach(function (r) {
    var v = p.settings[r.key];
    if (v === undefined || v === null || LEVELS.indexOf(r.key) !== -1) return;
    var changed = Array.isArray(p.changed) && p.changed.indexOf(r.key) !== -1;
    if (r.group === 'whiteBalance' || r.group === 'cms') {
      groups[r.group] = groups[r.group] || changed;
      return;
    }
    if (typeof v === 'object') return;
    // webOS 4 and 5 keep two colour temperatures, and the menu has one of them.
    if (r.id === (listed ? 'colorTemperature' : 'whiteBalanceColorTemperature') &&
      p.settings[listed ? 'whiteBalanceColorTemperature' : 'colorTemperature'] !== undefined) return;
    var row = lgSettings.rowValue(r, v), x = { title: row.title, changed: changed };
    if (row.type === 'switch') x.on = row.on;
    else if (row.type === 'number') { x.value = row.value; x.min = row.min; x.track = row.track; }
    else row.choices.forEach(function (c) { if (c.value === v) x.label = c.label; });
    out.push(x);
  });
  ['whiteBalance', 'cms'].forEach(function (g) { if (groups[g] !== undefined) out.push({ group: g, changed: groups[g] }); });
  return out;
}

// cb(the keys of settings that are not LG's default in the mode on screen, or
// null where the TV gives no defaults).
function changedFrom(settings, cb) {
  var keys = CARRIED.filter(function (r) { return r.modified && settings[r.key] !== undefined; }).map(function (r) { return r.key; });
  luna(FACTORY, { category: 'picture', keys: keys }, function (f) {
    var was = f && f.settings;
    if (!was || typeof was !== 'object' || !Object.keys(was).length) return cb(null);
    var out = keys.filter(function (k) { return was[k] !== undefined && !same(was[k], settings[k]); });
    // Not one of a mode's own settings, so without a default there; LG has it off.
    if (settings.eyeComfortMode === 'on') out.push('eyeComfortMode');
    cb(out);
  });
}

// A place to one decimal, which is a town: sunset moves by a minute at most.
function placeOf(v) {
  function within(n, limit) { return typeof n === 'number' && isFinite(n) && Math.abs(n) <= limit; }
  if (!v || !within(v.latitude, 90) || !within(v.longitude, 180)) return null;
  return { latitude: Math.round(v.latitude * 10) / 10, longitude: Math.round(v.longitude * 10) / 10 };
}

// Where the sun is followed from. The weather's place while Glasshouse Home
// shows the weather for it (live, with its name), then the one typed here.
function placeFor(kept) {
  var home = homePlace(), there = placeOf(home);
  if (there && (home.live || !kept.place)) return { latitude: there.latitude, longitude: there.longitude, live: !!home.live, name: home.live ? home.name : '' };
  return kept.place && { latitude: kept.place.latitude, longitude: kept.place.longitude, live: false, name: '' };
}

// A profile's time as picture-times.js reads it, or null for one it cannot use.
function ruleOf(p, place) {
  if (!isTime(p.at)) return null;
  if (typeof p.at === 'string') return p.at;
  return place && { event: p.at.event, offset: p.at.offset, latitude: place.latitude, longitude: place.longitude };
}

// For the dashboards: each saved picture, whether it is what is on screen now
// (on) and whether it can be applied there (fits), and the one that can be put back.
function list(cb) {
  var kept = readFile();
  if (!kept.pictures.length && !kept.undo) return cb({ pictures: [], undo: null });
  lunaCached(GET, { category: 'picture' }, 4000, function (r) {
    var now = onScreen(r);
    var undo = kept.undo;
    var sun = kept.pictures.some(function (p) { return isTime(p.at) && typeof p.at !== 'string'; });
    var place = sun ? placeFor(kept) : null;
    cb({
      place: place,
      pictures: kept.pictures.map(function (p) {
        var out = shown(p);
        out.levels = {};
        LEVELS.forEach(function (key) {
          var v = p.settings[key];
          if (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v))) out.levels[key] = Number(v);
        });
        out.more = more(p);
        out.on = matches(p, now);
        out.fits = !!now && now.range === (p.range || null);
        // When the sun next brings it, so a wrong place shows.
        if (place && typeof out.at === 'object') out.next = pictureTimes.next(ruleOf(p, place), Date.now());
        return out;
      }),
      undo: undo && now && undo.input === now.input && undo.picture.range === now.range
        ? { called: undo.called, detail: names.pictureMode(undo.back).display } : null
    });
  });
}

// Each saved picture's id and name, for Home Assistant's select.
function all() {
  return readFile().pictures.map(function (p) { return { id: p.id, called: p.called }; });
}

// cb(the id of the saved picture that is what is on screen now, or null).
function current(cb) {
  var kept = readFile().pictures;
  if (!kept.length) return cb(null);
  lunaCached(GET, { category: 'picture' }, 4000, function (r) {
    var now = onScreen(r);
    for (var i = 0; i < kept.length; i++) if (matches(kept[i], now)) return cb(kept[i].id);
    cb(null);
  });
}

// One at a time, as a second press can come while the TV changes mode.
var running = false;
var waiting = [];
function inTurn(work, cb) {
  if (running) { waiting.push([work, cb]); return; }
  running = true;
  work(function (r) {
    running = false;
    clearLunaCache();
    cb(r);
    var next = waiting.shift();
    if (next) inTurn(next[0], next[1]);
  });
}

function unread() { return { ok: false, error: msg('pic.readFailed', 'The TV\u2019s picture settings could not be read.') }; }
function locked() { return { ok: false, error: msg('srv.lgs.galleryLocked', 'The picture is locked while Gallery is on screen.') }; }
function gone() { return { ok: false, error: msg('srv.savedPic.gone', 'That profile is no longer there.') }; }
function unkept() { return { ok: false, error: msg('srv.savedPic.unkept', 'The TV could not save the profile.') }; }

function read(cb) { luna(GET, { category: 'picture' }, function (r) { cb(onScreen(r)); }); }

// The settings LG's menu offers in the mode on screen, as the TV has them now.
function capture(now, cb) {
  var rows = CARRIED.filter(function (r) { return now.settings[r.key] !== undefined && now.settings[r.key] !== null; });
  luna(DESC, { category: 'picture', keys: rows.map(function (r) { return r.key; }) }, function (d) {
    var offered = {};
    ((d && d.results) || []).forEach(function (x) {
      offered[x.key] = !(x.ui && (x.ui.visible === false || x.ui.active === false));
    });
    var settings = {}, any = false;
    rows.forEach(function (r) { if (offered[r.key]) { settings[r.key] = now.settings[r.key]; any = true; } });
    cb(any ? { mode: now.mode, range: now.range, settings: settings } : null);
  });
}

// Keeps the picture on screen under a name; one of that name is replaced.
function save(called, cb) {
  called = String(called === undefined || called === null ? '' : called).replace(/\s+/g, ' ').replace(/^ | $/g, '').slice(0, NAME_MAX);
  if (!called) return cb({ ok: false, error: msg('srv.savedPic.noName', 'Give the profile a name first.') });
  inTurn(function (done) {
    read(function (now) {
      if (!now) return done(unread());
      if (now.input === 'gallery') return done(locked());
      capture(now, function (p) {
        if (!p) return done(unread());
        var kept = readFile(), at = -1;
        kept.pictures.forEach(function (x, i) { if (String(x.called).toLowerCase() === called.toLowerCase()) at = i; });
        if (at === -1 && kept.pictures.length >= MAX) {
          return done({ ok: false, error: msg('srv.savedPic.full', 'There is room for {n} profiles. Delete one first.', { n: MAX }) });
        }
        /** @type {any} */
        var out = { id: at === -1 ? newId(kept.pictures) : kept.pictures[at].id, called: called, mode: p.mode, range: p.range, settings: p.settings };
        if (at !== -1 && kept.pictures[at].at) { out.at = kept.pictures[at].at; out.atSet = kept.pictures[at].atSet; }
        changedFrom(p.settings, function (changed) {
          if (changed) out.changed = changed;
          if (at === -1) kept.pictures.push(out); else kept.pictures[at] = out;
          done(writeFile(kept) ? { ok: true, id: out.id } : unkept());
        });
      });
    });
  }, cb);
}

function newId(list) {
  var n = 1;
  list.forEach(function (p) { var m = /^p(\d+)$/.exec(p.id); if (m && Number(m[1]) >= n) n = Number(m[1]) + 1; });
  return 'p' + n;
}

function byId(list, id) {
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

function remove(id, cb) {
  inTurn(function (done) {
    var kept = readFile();
    if (!byId(kept.pictures, id)) return done(gone());
    kept.pictures = kept.pictures.filter(function (p) { return p.id !== id; });
    done(writeFile(kept) ? { ok: true } : unkept());
  }, cb);
}

function isClock(v) { return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v); }

function isTime(at) {
  if (typeof at === 'string') return isClock(at);
  if (!at || typeof at !== 'object' || Array.isArray(at)) return false;
  return (at.event === 'sunrise' || at.event === 'sunset') &&
    typeof at.offset === 'number' && Math.abs(at.offset) <= 120 && at.offset % 1 === 0;
}

// A local clock time, a solar event with a signed minute offset, or '' for none.
function setTime(id, at, cb) {
  if (at !== '' && !isTime(at)) return cb({ ok: false, error: 'invalid picture time' });
  if (typeof at === 'object') at = { event: at.event, offset: at.offset };
  inTurn(function (done) {
    var kept = readFile(), p = byId(kept.pictures, id);
    if (!p) return done(gone());
    if (at) { p.at = at; p.atSet = Date.now(); } else { delete p.at; delete p.atSet; }
    done(writeFile(kept) ? { ok: true } : unkept());
  }, cb);
}

// The place for sunrise and sunset: { latitude, longitude }.
function setPlace(v, cb) {
  var place = placeOf(v);
  if (!place) return cb({ ok: false, error: msg('srv.savedPic.place', 'Enter a latitude from -90 to 90 and a longitude from -180 to 180.') });
  inTurn(function (done) {
    var kept = readFile();
    kept.place = place;
    done(writeFile(kept) ? { ok: true } : unkept());
  }, cb);
}

// Those with a time, for picture-times.js. One for sunrise waits for a place.
function timed() {
  var kept = readFile(), place = placeFor(kept);
  return kept.pictures.map(function (p) {
    return { id: p.id, called: p.called, range: p.range, at: ruleOf(p, place), atSet: p.atSet };
  }).filter(function (p) { return !!p.at; });
}

// cb({ input, range, id, handled }) of the picture on screen: id of the saved
// one it is, or null, and when one was last chosen there. null where not known.
function screen(cb) {
  lunaCached(GET, { category: 'picture' }, 4000, function (r) {
    var on = onScreen(r), kept = readFile();
    if (!on || !on.input || on.input === 'gallery') return cb(null);
    var id = null;
    for (var i = 0; i < kept.pictures.length && id === null; i++) if (matches(kept.pictures[i], on)) id = kept.pictures[i].id;
    cb({ input: on.input, range: on.range, id: id, handled: kept.handled[on.input + '/' + on.range] || 0 });
  });
}

function handled(input, range, at) {
  var kept = readFile();
  kept.handled[input + '/' + range] = at;
  writeFile(kept);
}

// The mode on screen changed to one the TV offers there. cb(error, now).
function toMode(now, mode, cb) {
  if (now.mode === mode) return cb(null, now);
  var not = { ok: false, error: msg('srv.savedPic.modeOff', 'The TV does not offer {mode} for what is on screen.', { mode: names.pictureMode(mode).display }) };
  luna(DESC, { category: 'picture', keys: ['pictureMode'] }, function (d) {
    var x = d && d.results && d.results[0];
    var values = x && x.values && x.values.arrayExt;
    if (Array.isArray(values) && !values.some(function (v) { return v.value === mode && v.visible !== false && v.active !== false; })) return cb(not);
    luna(SET, { category: 'picture', settings: { pictureMode: mode } }, function (r) {
      if (!r || r.returnValue !== true) return cb(not);
      var left = MODE_POLLS;
      (function look() {
        read(function (after) {
          if (after && after.mode === mode) return cb(null, after);
          if (--left <= 0) return cb(not);
          timer(look, MODE_POLL_MS);
        });
      })();
    });
  });
}

// What differs from the picture on screen, with what LG's app writes beside it.
function changes(p, now) {
  var out = {}, adjusted = false;
  CARRIED.forEach(function (r) {
    var v = p.settings[r.key];
    if (v === undefined || now.settings[r.key] === undefined || same(v, now.settings[r.key])) return;
    out[r.key] = v;
    for (var k in r.also) out[k] = r.also[k];
    if (r.modified) adjusted = true;
  });
  if (adjusted) lgSettings.markAdjusted({ pictureMode: now.mode, pictureSettingModified: now.settings.pictureSettingModified }, out);
  return out;
}

/*
 * One write. A B8 refuses the whole of it for one value it does not take, and
 * a C2 and a B8 both take the rest where a key is unknown; either way the keys
 * refused are named in errorKey, so the others are asked for again without them.
 */
function write(settings, cb) {
  if (!Object.keys(settings).length) return cb();
  luna(SET, { category: 'picture', settings: settings }, function (r) {
    var bad = r && r.returnValue !== true && Array.isArray(r.errorKey) ? r.errorKey : [];
    var rest = {}, dropped = false;
    Object.keys(settings).forEach(function (k) { if (bad.indexOf(k) === -1) rest[k] = settings[k]; else dropped = true; });
    if (dropped) return write(rest, cb);
    cb();
  });
}

function titleOf(key) {
  for (var i = 0; i < CARRIED.length; i++) if (CARRIED[i].key === key) return CARRIED[i].title || key;
  return key;
}

// Sets the mode and settings of p for the input on screen, and reads them back.
// before(at, first, next) runs before the settings are written, with the picture
// in p's mode as it is and the one that was on screen to begin with.
function put(p, before, cb) {
  read(function (now) {
    if (!now) return cb(unread());
    if (now.input === 'gallery') return cb(locked());
    if (now.range !== (p.range || null)) {
      return cb({ ok: false, error: msg('srv.savedPic.range', 'This profile is for {saved}, and {now} is on screen.',
        { saved: rangeName(p.range), now: rangeName(now.range) }) });
    }
    toMode(now, p.mode, function (err, at) {
      if (err) return cb(err);
      before(at, now, function () {
        write(changes(p, at), function () {
          read(function (after) {
            if (!after) return cb(unread());
            var missed = CARRIED.filter(function (r) {
              return p.settings[r.key] !== undefined && at.settings[r.key] !== undefined && !same(p.settings[r.key], after.settings[r.key]);
            }).map(function (r) { return titleOf(r.key); }).filter(function (t, i, all) { return all.indexOf(t) === i; });
            if (missed.length) {
              return cb({ ok: false, error: msg('srv.savedPic.missed', 'The TV did not accept these settings: {list}. The rest were changed.', { list: missed.join(', ') }) });
            }
            handled(after.input, after.range, Date.now());
            cb({ ok: true });
          });
        });
      });
    });
  });
}

function rangeName(v) {
  return ({ sdr: 'SDR', hdr: 'HDR', hlg: 'HLG', dolbyHdr: 'Dolby Vision', technicolorHdr: 'Technicolor HDR' })[v] || v || 'SDR';
}

/*
 * What a saved picture is about to replace is kept for undo, unless it is
 * saved itself: going from one saved picture to another loses nothing, and
 * leaves the undo of a picture that was never saved as it is.
 */
function apply(id, cb) {
  inTurn(function (done) {
    var p = byId(readFile().pictures, id);
    if (!p) return done(gone());
    put(p, function (at, first, next) {
      var kept = readFile();
      function isSaved(x) { return kept.pictures.some(function (y) { return matches(y, x); }); }
      if (isSaved(first) && isSaved(at)) return next();
      capture(at, function (was) {
        if (was) {
          kept.undo = { called: p.called, input: at.input, back: first.mode, picture: was };
          writeFile(kept);
        }
        next();
      });
    }, done);
  }, cb);
}

// The picture as it was: the settings replaced, then the mode it came from.
function undo(cb) {
  inTurn(function (done) {
    var u = readFile().undo;
    if (!u) return done(gone());
    read(function (now) {
      if (!now) return done(unread());
      if (now.input !== u.input) return done({ ok: false, error: msg('srv.savedPic.undoInput', 'Switch back to the input you changed first.') });
      put(u.picture, function (at, first, next) { next(); }, function (r) {
        if (!r.ok) return done(r);
        read(function (at) {
          if (!at) return done(unread());
          toMode(at, u.back, function (err) {
            if (err) return done(err);
            var kept = readFile();
            kept.undo = null;
            done(writeFile(kept) ? { ok: true } : unkept());
          });
        });
      });
    });
  }, cb);
}

module.exports = {
  init: init,
  list: list,
  all: all,
  current: current,
  save: save,
  apply: apply,
  undo: undo,
  remove: remove,
  setTime: setTime,
  setPlace: setPlace,
  timed: timed,
  screen: screen,
  handled: handled
};
