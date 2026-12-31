/*
 * lib/home-early.js - the apps and inputs that open before this server answers
 *
 * After a cold start the TV can show a page of Glasshouse's well before the
 * server is up. On an OLED65B8SLC (webOS 4.4.3) the Home key opens Glasshouse
 * Home's 25 s in and the server answers at 44 s; an OLED42C24LA (webOS 9.2.2)
 * that starts on Glasshouse Home opens its page 21 s in, and Home at 35 s. The
 * page cannot read the server's files, and the TV lets it load pictures from
 * its own folder only (webOS 4), so what Home last showed is kept beside it,
 * in early/: the page's script (assets/home-early.js), list.js, the icons and
 * the fonts. Written only when something in it changed.
 *
 * Only beside an app of Glasshouse's own: com.tvweb.home, up to webOS 6, and
 * com.tvweb.homeinput. From webOS 7 Home's page runs under the id of LG's
 * Home, which has no permissions for a web app: its calls to the TV are never
 * answered (an OLED42C24LA, webOS 9.2.2).
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var say = require('./say');
var clock = require('./clock');
var util = require('./util');

var ASSETS = path.join(__dirname, '..', 'assets');
var SHARED = ['fonts/Manrope-Regular.ttf', 'fonts/Manrope-SemiBold.ttf', 'fonts/Outfit-Regular.ttf', 'devicons.js', 'home-early.js'];
// A row holds a few dozen tiles at most; an icon is some 10 KB.
var MAX_TILES = 30;
var MAX_ICON_BYTES = 300 * 1024;
// Arranging tiles changes the list several times in a row.
var WRITE_DELAY_MS = 5000;

var LG_HOME_TILE = 'lg-home';
var PAGE_PREFIX = 'page:';

var appDirs = [];
var iconFn = function (id, cb) { cb(null); };
var delayMs = WRITE_DELAY_MS;
var timer = null;
var pending = null;

function init(opts) {
  stop();
  appDirs = opts.dirs;
  iconFn = opts.icon;
  delayMs = opts.delayMs === undefined ? WRITE_DELAY_MS : opts.delayMs;
}

function stop() {
  if (timer) clearTimeout(timer);
  timer = null;
  pending = null;
}

function has(list, id) { return !!list && list.indexOf(id) !== -1; }

/*
 * The tiles from Home's catalogue, in its order and without what is hidden.
 * Left out: what needs the server to open (saved pages, whose addresses are
 * not sent out either, LG's Home and AirPlay) and the More apps folder.
 */
function build(cat) {
  var layout = cat.layout || {}, hidden = layout.hidden || {}, order = cat.order || {};
  var off = layout.hiddenRows || [];
  var words = cat.text || {}, appsById = {}, devsById = {}, apps = [], devs = [];
  (cat.apps || []).forEach(function (a) { appsById[a.id] = a; });
  (cat.devices || []).forEach(function (d) { devsById[d.id] = d; });
  if (!has(off, 'app')) {
    (order.app || []).forEach(function (id) {
      var a = appsById[id];
      if (!a || apps.length >= MAX_TILES || has(hidden.app, id) || has(layout.folder, id)) return;
      if (id === LG_HOME_TILE || id === 'airplay' || id.indexOf(PAGE_PREFIX) === 0) return;
      apps.push({ id: id, name: String(a.title || id) });
    });
  }
  if (!has(off, 'dev')) {
    (order.dev || []).forEach(function (id) {
      var d = devsById[id];
      if (!d || devs.length >= MAX_TILES || has(hidden.dev, id) || d.kind === 'airplay') return;
      if (d.unused && layout.hideUnused === true) return;
      var name = !d.defaultName && (d.kind === 'allinputs' && words.allInputs || d.kind === 'screenshare' && words.screenShare) || d.name;
      var tile = { id: d.tuner ? 'com.webos.app.livetv' : d.appId || 'com.webos.app.' + d.input, name: String(name || d.input),
                   icon: { id: d.id, kind: d.kind, input: d.input, tuner: d.tuner, name: d.name, uniqueId: d.uniqueId } };
      if (d.appId) {
        if (d.params) tile.params = d.params;
        else if (d.deviceId) tile.params = { requestDevice: d.deviceId };
      } else if (typeof d.uniqueId === 'number' && d.uniqueId > 0 && d.uniqueId < 15) {
        // The source behind a receiver, as lib/home.js open() asks for it.
        tile.params = { id: 'uniqueId', value: String(d.uniqueId) };
      }
      devs.push(tile);
    });
  }
  var rows = [];
  (layout.rows || ['app', 'dev']).forEach(function (r) {
    if (r === 'app' && apps.length) rows.push({ key: 'app', tiles: apps });
    if (r === 'dev' && devs.length) rows.push({ key: 'dev', tiles: devs });
  });
  return rows;
}

function wording() {
  var locale = clock.qtLocale();
  return {
    app: say.textForLocale('home.row.apps', 'Apps', locale),
    dev: say.textForLocale('home.row.inputs', 'Inputs', locale),
    starting: say.textForLocale('home.early.starting', 'Glasshouse is still starting. You can already open these.', locale),
    refused: say.textForLocale('home.early.refused', 'The TV could not open that yet. Try again in a moment.', locale)
  };
}

function readFile(p) { try { return fs.readFileSync(p); } catch (e) { return null; } }
function same(a, b) { return !!a && !!b && a.length === b.length && a.toString('base64') === b.toString('base64'); }

// Readable by the TV's web user whatever the umask.
function put(file, data) {
  if (same(readFile(file), data)) return false;
  fs.writeFileSync(file + '.new', data);
  fs.chmodSync(file + '.new', 420); // 0644
  fs.renameSync(file + '.new', file);
  return true;
}

function writeTo(dir, files) {
  var early = path.join(dir, 'early'), changed = false;
  if (!fs.existsSync(early)) fs.mkdirSync(early);
  fs.chmodSync(early, 493); // 0755
  // The list last, so it never names an icon that is not there yet.
  Object.keys(files).filter(function (n) { return n !== 'list.js'; }).concat(['list.js']).forEach(function (name) {
    if (put(path.join(early, name), files[name])) changed = true;
  });
  fs.readdirSync(early).forEach(function (name) {
    if (!files[name]) fs.unlinkSync(path.join(early, name));
  });
  return changed;
}

function write(cat, cb) {
  var dirs = appDirs.filter(function (dir) { return fs.existsSync(path.join(dir, 'index.html')); });
  if (!dirs.length) return cb && cb(false);
  var rows = build(cat), files = {}, apps = [];
  SHARED.forEach(function (rel) {
    var data = readFile(path.join(ASSETS, rel));
    if (data) files[path.basename(rel)] = data;
  });
  rows.forEach(function (r) { if (r.key === 'app') apps = r.tiles; });
  (function next(i) {
    if (i >= apps.length) return finish();
    iconFn(apps[i].id, function (file) {
      var data = null;
      try { if (file && fs.statSync(file).size <= MAX_ICON_BYTES) data = readFile(file); } catch (e) {}
      if (data) {
        var name = crypto.createHash('sha1').update(apps[i].id).digest('hex').slice(0, 12) + '.png';
        files[name] = data;
        apps[i].icon = name;
      }
      next(i + 1);
    });
  })(0);
  function finish() {
    var json = JSON.stringify({ rows: rows, text: wording() }).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    files['list.js'] = util.toBuffer('window.glasshouseEarly = ' + json + ';\n', 'utf8');
    var changed = false;
    dirs.forEach(function (dir) {
      try {
        if (writeTo(dir, files)) changed = true;
      } catch (e) {
        console.error('home: could not keep the list for the next start: ' + e.message);
      }
    });
    if (changed) console.log('home: kept what Home shows for the next start (' + rows.map(function (r) { return r.tiles.length + ' ' + r.key; }).join(', ') + ')');
    if (cb) cb(changed);
  }
}

// What Home was just given. Kept a moment later, once.
function note(cat) {
  pending = { apps: cat.apps, devices: cat.devices, order: cat.order, layout: cat.layout, text: cat.text };
  if (timer) return;
  timer = setTimeout(function () {
    var c = pending;
    timer = null;
    pending = null;
    if (c) write(c);
  }, delayMs);
  if (timer.unref) timer.unref();
}

module.exports = { init: init, note: note, stop: stop, build: build, write: write };
