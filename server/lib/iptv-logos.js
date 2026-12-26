/*
 * lib/iptv-logos.js - logos for the TV's own channels that LG has none for
 *
 * LG's channel list names a logo for some satellite and aerial channels and,
 * on an OLED webOS 4.4.3 on Finnish cable, for none of 32. With the owner's
 * switch on, those without one are looked up by name in tv-logo/tv-logos, a
 * public collection on GitHub with a folder for each country: the TV's
 * country's, then the folders its channels are shared with. Only names that
 * match whole are taken, so a channel is left with its name rather than
 * given another's logo. The owner's own repository, with folders named the same,
 * is looked in before it where one is set.
 *
 * None are packaged: the logos are the broadcasters' trademarks, and each TV
 * fetches the few it shows. What was found is kept, so a folder is listed
 * again only for a name not looked up in the last RETRY_MS.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var parse = require('./iptv-parse');
var allocBuffer = require('./util').allocBuffer;

var COLLECTION = 'tv-logo/tv-logos';
var REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
var SHARED = 'international';
var NORDIC = ['nordic/sweden', 'nordic/denmark', 'nordic/norway', 'nordic/finland'];
// The collection's folder for each country, by the TV's two-letter code.
var FOLDERS = {
  al: 'albania', ar: 'argentina', au: 'australia', at: 'austria', az: 'azerbaijan', be: 'belgium', br: 'brazil', bg: 'bulgaria', ca: 'canada',
  cl: 'chile', cr: 'costa-rica', hr: 'croatia', cz: 'czech-republic', dk: 'nordic/denmark', fi: 'nordic/finland', fr: 'france', de: 'germany',
  gr: 'greece', hk: 'hong-kong', hu: 'hungary', is: 'nordic/iceland', 'in': 'india', id: 'indonesia', ie: 'ireland', il: 'israel', it: 'italy',
  lb: 'lebanon', lt: 'lithuania', lu: 'luxembourg', my: 'malaysia', mt: 'malta', mx: 'mexico', nl: 'netherlands', nz: 'new-zealand',
  no: 'nordic/norway', ph: 'philippines', pl: 'poland', pt: 'portugal', ro: 'romania', ru: 'russia', rs: 'serbia', sg: 'singapore',
  sk: 'slovakia', si: 'slovenia', za: 'south-africa', es: 'spain', se: 'nordic/sweden', ch: 'switzerland', tr: 'turkey', ua: 'ukraine',
  ae: 'united-arab-emirates', gb: 'united-kingdom', us: 'united-states'
};
// Whose channels are received here too.
var NEIGHBOURS = { ie: ['united-kingdom'], at: ['germany'], ch: ['germany', 'france', 'italy'], be: ['netherlands', 'france'], lu: ['germany', 'france'],
  fi: NORDIC, se: NORDIC, dk: NORDIC, no: NORDIC, is: NORDIC };

// Logos the collection has under another name or in another country's folder than the channel's, by its plain name.
var ELSEWHERE = {
  fi: { eveo: { logo: 'nordic/finland/tapahtuma-tv-eveo-fi.png' }, viaplaytv: { logo: 'netherlands/viaplay-tv-hz-nl.png' } }
};

var RETRY_MS = 30 * 24 * 3600000;
// After a failure, such as the TV being offline.
var FAILED_MS = 3600000;
var GAP_MS = 250;
var MAX_BYTES = 256 * 1024;
var MAX_LOGOS = 1000;
var FILE_RE = /^[a-z0-9][a-z0-9.+-]*\.png$/;

var dir = '';
var on = false;
// The owner's own repository, "user/name", and whether nothing was found in it.
var repo = '', repoEmpty = false;
var state = { country: '', names: {} };
/** @type {any} */
var getJson = null;
/** @type {any} */
var fetchFile = null;
/** @type {any} */
var lunaFn = null;
/** @type {function(): number} */
var nowMs = Date.now;
/** @type {function(): void} */
var changedFn = function () {};
var gapMs = GAP_MS;
var busy = false, again = null, failedAt = 0, failed = '';
// Turned off or on again: a run under way from before stops at its next step.
var turn = 0;

/**
 * @param {{ dir: string, luna: any, getJson: any, fetchFile: any, nowMs?: function(): number, onChange?: function(): void, gapMs?: number }} opts
 */
function init(opts) {
  dir = opts.dir;
  lunaFn = opts.luna;
  getJson = opts.getJson;
  fetchFile = opts.fetchFile;
  if (opts.nowMs) nowMs = opts.nowMs;
  if (opts.onChange) changedFn = opts.onChange;
  if (typeof opts.gapMs === 'number') gapMs = opts.gapMs;
}

function isRepo(v) { return typeof v === 'string' && REPO_RE.test(v) && !/\/\.\.?$/.test(v); }

function stateFile() { return path.join(dir, 'names.json'); }

function load(isOn, ownRepo) {
  turn++;
  on = isOn;
  repo = isRepo(ownRepo) ? ownRepo : '';
  repoEmpty = false;
  busy = false;
  again = null;
  failedAt = 0;
  failed = '';
  plains = {};
  state = { country: '', names: {} };
  if (!on) return;
  try {
    var d = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    if (d && d.names && typeof d.names === 'object') state = { country: String(d.country || ''), names: d.names };
  } catch (e) {}
}

function save() {
  try {
    fs.writeFileSync(stateFile() + '.tmp', JSON.stringify(state));
    fs.renameSync(stateFile() + '.tmp', stateFile());
  } catch (e) { console.error('iptv: could not save the channel logos: ' + e.message); }
}

/*
 * A name as compared: "Yle Teema & Fem HD" and "yle-teema-fem" are one, and
 * so are "MTV3 HD" and "mtv3". '' for a name with no Latin letters or digits.
 */
function plain(name) {
  return parse.bareName(name).replace(/\+/g, ' plus ').replace(/&/g, ' ').replace(/\band\b/g, ' ').replace(/[^a-z0-9]+/g, '');
}

// The collection's files end in their country: "mtv3-fi.png".
function plainFile(file) { return plain(file.replace(/\.png$/, '').replace(/-[a-z]+$/, '').replace(/-/g, ' ')); }

// Kept, as every channel is asked after each time the lineup is put together.
var plains = {};
function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

function entry(name) {
  var k = own(plains, name) ? plains[name] : (plains[name] = plain(name));
  return k && own(state.names, k) ? state.names[k] : null;
}

// One of the owner's own is kept by its version too (from), as they may change it.
function fileOf(e) { return path.join(dir, crypto.createHash('sha1').update((e.from || '') + e.logo).digest('hex').slice(0, 16) + '.png'); }

// The logo fetched for a channel of this name, or null.
function find(name) {
  var e = on ? entry(name) : null;
  return e && e.logo ? fileOf(e) : null;
}

function foldersFor(country) {
  var out = FOLDERS[country] ? [FOLDERS[country]] : [];
  return out.concat(NEIGHBOURS[country] || [], SHARED).filter(function (f, i, all) { return all.indexOf(f) === i; });
}

function readCountry(cb) {
  if (!lunaFn) return cb('');
  lunaFn('com.webos.settingsservice/getSystemSettings', { category: 'option', keys: ['smartServiceCountryCode2'] }, function (r) {
    var cc = String((r && r.settings && r.settings.smartServiceCountryCode2) || '').toLowerCase();
    cb(/^[a-z]{2}$/.test(cc) ? cc : '');
  });
}

// The folder's logos by plain name. The first of a name stands: "x-fi.png" sorts before "x-hd-fi.png".
function listed(doc, folder, from) {
  var out = {};
  (doc && Object.prototype.toString.call(doc.tree) === '[object Array]' ? doc.tree : []).forEach(function (f) {
    if (!f || f.type !== 'blob' || typeof f.path !== 'string' || !FILE_RE.test(f.path) || f.size > MAX_BYTES) return;
    var k = plainFile(f.path);
    if (k && !own(out, k)) out[k] = from === COLLECTION ? { logo: folder + '/' + f.path } : { logo: folder + '/' + f.path, from: from + '@' + String(f.sha).slice(0, 12) + ':' };
  });
  return out;
}

function isPng(file) {
  var fd = null, ok = false;
  try {
    fd = fs.openSync(file, 'r');
    var head = allocBuffer(8);
    ok = fs.readSync(fd, head, 0, 8, 0) === 8 && head.toString('hex') === '89504e470d0a1a0a';
  } catch (e) {}
  if (fd !== null) fs.closeSync(fd);
  return ok;
}

/*
 * Looks up the names not known yet, one request at a time. Asked at each
 * reading of the TV's channels, it does nothing where all are known. When
 * switched on, or given another repository (now), it looks up all again. A
 * folder is listed once a run and not kept in memory.
 */
function want(names, now) {
  if (!on || !getJson || !fetchFile) return;
  if (busy) { again = names; return; }
  var t = nowMs();
  if (!now && failedAt && t - failedAt < FAILED_MS && t >= failedAt) return;
  var mine = turn;
  busy = true;
  readCountry(function (country) {
    if (mine !== turn) return;
    // Another country's channels: all are looked up again.
    if (country && country !== state.country) state = { country: country, names: {} };
    var left = {}, found = 0;
    names.forEach(function (n) {
      var k = plain(n), e = k && own(state.names, k) ? state.names[k] : null;
      if (k && (now || !e || (e.logo ? !fs.existsSync(fileOf(e)) : t - e.at > RETRY_MS || t < e.at))) left[k] = true;
    });
    Object.keys(state.names).forEach(function (k) { if (state.names[k].logo && !own(left, k)) found++; });
    if (!Object.keys(left).length) return done('');
    try { fs.mkdirSync(dir); } catch (e) {}
    var folders = foldersFor(state.country), places = [], got = 0, missed = {}, missedError = '', inRepo = 0;
    if (repo) folders.forEach(function (f) { places.push({ repo: repo, folder: f }); });
    places.push({ repo: COLLECTION, known: ELSEWHERE[state.country] || {} });
    folders.forEach(function (f) { places.push({ repo: COLLECTION, folder: f }); });
    place();

    function done(error) {
      busy = false;
      failed = error;
      failedAt = error ? nowMs() : 0;
      if (got || Object.keys(left).length) save();
      if (got) changedFn();
      var next = again;
      again = null;
      if (next && !error) want(next);
    }
    // The picture a name had till now is taken away, unless another name has it too.
    function drop(k) {
      var was = own(state.names, k) ? state.names[k] : null;
      if (!was || !was.logo) return false;
      var file = fileOf(was);
      if (!Object.keys(state.names).some(function (n) { return n !== k && state.names[n].logo && fileOf(state.names[n]) === file; })) fs.unlink(file, function () {});
      return true;
    }
    function place() {
      var keys = Object.keys(left);
      if (!places.length || !keys.length) {
        // One whose picture did not come is not one the collection lacks: asked for again after FAILED_MS.
        keys.forEach(function (k) {
          if (missed[k]) return;
          if (drop(k)) got++;
          state.names[k] = { at: nowMs() };
        });
        return done(missedError);
      }
      var at = places.shift();
      function pick(list) { logos(keys.filter(function (k) { return own(list, k); }), list, at.repo); }
      if (at.known) {
        repoEmpty = !!repo && !inRepo;
        return pick(at.known);
      }
      getJson('https://api.github.com/repos/' + at.repo + '/git/trees/HEAD:countries/' + at.folder, function (err, doc) {
        if (mine !== turn) return;
        // The owner's own need not have every folder.
        if (err && (at.repo === COLLECTION || err.status !== 404)) return done(err.message);
        var list = listed(err ? null : doc, at.folder, at.repo);
        if (at.repo !== COLLECTION) inRepo += Object.keys(list).length;
        pick(list);
      });
    }
    function logos(keys, list, from) {
      if (!keys.length || found >= MAX_LOGOS) return place();
      var k = keys.shift(), e = list[k], file = fileOf(e), tmp = file + '.tmp';
      function take() {
        if (!own(state.names, k) || state.names[k].logo !== e.logo || state.names[k].from !== e.from) drop(k);
        state.names[k] = e;
        delete left[k];
        got++;
        found++;
      }
      if (fs.existsSync(file)) {
        take();
        return logos(keys, list, from);
      }
      fetchFile('https://raw.githubusercontent.com/' + from + '/HEAD/countries/' + e.logo, tmp, MAX_BYTES, function (err) {
        if (mine !== turn) { fs.unlink(tmp, function () {}); return; }
        if (err && err.offline) return done(err.message);
        if (err && !err.tooBig) {
          missed[k] = true;
          missedError = err.message;
        }
        if (!err && isPng(tmp)) {
          try { fs.renameSync(tmp, file); } catch (e2) { return done(e2.message); }
          take();
        } else fs.unlink(tmp, function () {});
        setTimeout(function () { if (mine === turn) logos(keys, list, from); }, gapMs);
      });
    }
  });
}

// Whether a run that failed is to be tried again (lib/iptv tick).
function due() { return on && !busy && failedAt > 0 && Math.abs(nowMs() - failedAt) >= FAILED_MS; }

function status() { return { on: on, busy: busy, error: failed, repo: repo, repoEmpty: repoEmpty }; }

module.exports = { init: init, load: load, want: want, find: find, isRepo: isRepo, status: status, due: due, plain: plain, plainFile: plainFile };
