/*
 * lib/iptv-logos.js - logos for the TV's own channels that LG has none for
 *
 * LG's channel list names a logo for some satellite and aerial channels and,
 * on an OLED webOS 4.4.3 on Finnish cable, for none of 32. With the owner's
 * switch on, those without one are looked up by name in tv-logo/tv-logos, a
 * public collection on GitHub with a folder for each country: the TV's
 * country's, then the folders its channels are shared with. Only names that
 * match whole are taken, so a channel is left with its name rather than
 * given another's logo.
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

var LIST_URL = 'https://api.github.com/repos/tv-logo/tv-logos/git/trees/main:countries/';
var FILE_URL = 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/';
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
  fi: { eveo: 'nordic/finland/tapahtuma-tv-eveo-fi.png', viaplaytv: 'netherlands/viaplay-tv-hz-nl.png' }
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

function stateFile() { return path.join(dir, 'names.json'); }

function load(isOn) {
  turn++;
  on = isOn;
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

function fileOf(logo) { return path.join(dir, crypto.createHash('sha1').update(logo).digest('hex').slice(0, 16) + '.png'); }

// The logo fetched for a channel of this name, or null.
function find(name) {
  var e = on ? entry(name) : null;
  return e && e.logo ? fileOf(e.logo) : null;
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
function listed(doc, folder) {
  var out = {};
  (doc && Object.prototype.toString.call(doc.tree) === '[object Array]' ? doc.tree : []).forEach(function (f) {
    if (!f || f.type !== 'blob' || typeof f.path !== 'string' || !FILE_RE.test(f.path) || f.size > MAX_BYTES) return;
    var k = plainFile(f.path);
    if (k && !own(out, k)) out[k] = folder + '/' + f.path;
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
 * reading of the TV's channels and when switched on (now), it does nothing
 * where all are known. A folder is listed once a run and not kept in memory.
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
    Object.keys(state.names).forEach(function (k) { if (state.names[k].logo) found++; });
    names.forEach(function (n) {
      var k = plain(n), e = k && own(state.names, k) ? state.names[k] : null;
      if (k && (!e || (e.logo ? !fs.existsSync(fileOf(e.logo)) : now || t - e.at > RETRY_MS || t < e.at))) left[k] = true;
    });
    if (!Object.keys(left).length) return done('');
    try { fs.mkdirSync(dir); } catch (e) {}
    var folders = foldersFor(state.country), got = 0, missed = {}, missedError = '';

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
    function folder() {
      var keys = Object.keys(left);
      if (!folders.length || !keys.length) {
        // One whose picture did not come is not one the collection lacks: asked for again after FAILED_MS.
        keys.forEach(function (k) { if (!missed[k]) state.names[k] = { at: nowMs() }; });
        return done(missedError);
      }
      var f = folders.shift();
      getJson(LIST_URL + f, function (err, doc) {
        if (mine !== turn) return;
        if (err) return done(err.message);
        var list = listed(doc, f);
        logos(keys.filter(function (k) { return own(list, k); }), list);
      });
    }
    function logos(keys, list) {
      if (!keys.length || found >= MAX_LOGOS) return folder();
      var k = keys.shift(), logo = list[k], file = fileOf(logo), tmp = file + '.tmp';
      fetchFile(FILE_URL + logo, tmp, MAX_BYTES, function (err) {
        if (mine !== turn) { fs.unlink(tmp, function () {}); return; }
        if (err && err.offline) return done(err.message);
        if (err && !err.tooBig) {
          missed[k] = true;
          missedError = err.message;
        }
        if (!err && isPng(tmp)) {
          try {
            fs.renameSync(tmp, file);
            state.names[k] = { logo: logo };
            delete left[k];
            got++;
            found++;
          } catch (e) { return done(e.message); }
        } else fs.unlink(tmp, function () {});
        setTimeout(function () { if (mine === turn) logos(keys, list); }, gapMs);
      });
    }
    var known = ELSEWHERE[state.country] || {};
    logos(Object.keys(left).filter(function (k) { return own(known, k); }), known);
  });
}

// Whether a run that failed is to be tried again (lib/iptv tick).
function due() { return on && !busy && failedAt > 0 && Math.abs(nowMs() - failedAt) >= FAILED_MS; }

function status() { return { on: on, busy: busy, error: failed }; }

module.exports = { init: init, load: load, want: want, find: find, status: status, due: due, plain: plain, plainFile: plainFile };
