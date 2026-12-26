/* Home and the Input Bar share a short in-memory history. Snapshots belong to webOS and are read on demand, never copied. */
var fs = require('fs');
var recent = require('./home-recent-apps');
var say = require('./say');
var clock = require('./clock');
var action = 'action:appSwitcher';
var mapped = false;
var history = [];
var snapshots = Object.create(null);
var closable = Object.create(null);
var omitted = [];
var current = '';
var limit = 10;

// ids: what the remote's keys are set to, pressed or held.
function configure(ids) {
  mapped = ids.indexOf(action) !== -1;
  if (mapped && !history.length && current) history.push(current);
  if (!mapped) {
    history = [];
    omitted = [];
    snapshots = Object.create(null);
    closable = Object.create(null);
  }
}

function note(id, homeEnabled) {
  current = id;
  if (!id || (!mapped && !homeEnabled)) return;
  omitted = omitted.filter(function (item) { return item !== id; });
  history = [id].concat(history.filter(function (item) { return item !== id; })).slice(0, limit + 1);
}

// webOS 4 keeps one flat directory instead of offering service.recent.
// Only inspect recognised app IDs. A symlink must not expose another file.
function legacyPictures(dir, known) {
  var files = [];
  try { files = fs.readdirSync(dir); } catch (e) { return []; }
  var pictures = [];
  files.forEach(function (file) {
    var match = /^([a-zA-Z0-9._-]+)_[A-Za-z]{3}_[A-Za-z]{3}_\d{1,2}_\d{2}_\d{2}_\d{2}_\d{4}\.png$/i.exec(file);
    if (!match || !known[match[1]]) return;
    var path = dir + '/' + file;
    try {
      var stat = fs.lstatSync(path);
      if (stat.isFile()) pictures.push({ id: match[1], path: path, time: Number(stat.mtime) });
    } catch (e) {}
  });
  return pictures.sort(function (a, b) { return b.time - a.time; });
}

function list(opts, cb) {
  var apps = Object.create(null), inputs = Object.create(null), running = Object.create(null);
  var layout = opts.layout;
  (opts.apps || []).forEach(function (a) {
    if (!a.overlay && !a.page && !opts.skip[a.id] && layout.hidden.app.indexOf(a.id) < 0 &&
        layout.excludedRecents.indexOf(a.id) < 0) apps[a.id] = a;
  });
  (opts.devices || []).forEach(function (d) {
    var id = d.port ? 'com.webos.app.hdmi' + d.port : d.appId;
    if (!id || (!d.port && d.kind !== 'component' && d.kind !== 'av')) return;
    // Foreground changes identify the port, not an individual receiver source.
    if (inputs[id] !== undefined || opts.hidden.indexOf(d.id) >= 0 || (layout.hideUnused && d.unused)) inputs[id] = null;
    else inputs[id] = d;
  });
  var locale = clock.qtLocale();
  if (opts.hidden.indexOf('tv') < 0) inputs['com.webos.app.livetv'] = { id: 'tv', name: say.textForLocale('ctl.liveTv', 'Live TV', locale), tuner: true };
  var left = 2, recents = [], alive = [], service = false;
  function finish() {
    if (--left) return;
    var cards = [], seen = Object.create(null), shots = Object.create(null), legacy = Object.create(null);
    snapshots = Object.create(null);
    closable = Object.create(null);
    var listed = Object.create(null);
    recents.forEach(function (r) {
      listed[r.id] = true;
      if (r.path && !legacy[r.id]) legacy[r.id] = r.path;
      if (r.image) shots[r.id] = '/api/home/recents/image?id=' + encodeURIComponent(r.id) + '&v=' + r.imageVersion;
    });
    alive.forEach(function (a) {
      if (a && (!a.defaultWindowType || a.defaultWindowType === 'card')) running[a.id] = a;
    });
    var ids = history.concat(recents.map(function (r) { return r.id; }), Object.keys(running));
    ids.forEach(function (id) {
      if (cards.length >= limit || seen[id] || id === opts.front || omitted.indexOf(id) >= 0) return;
      seen[id] = true;
      var app = apps[id], input = inputs[id];
      if (input) {
        var tile = { id: id, name: input.name, deviceId: input.id, input: true, port: input.port || 0, tuner: !!input.tuner };
        if (input.picture) tile.picture = input.picture;
        cards.push(tile);
      } else if (app) {
        if (legacy[id]) snapshots[id] = legacy[id];
        var image = snapshots[id] ? '/api/home/switcher/image?id=' + encodeURIComponent(id) : shots[id];
        // webOS can retain a recent card after unloading its app.
        var canClose = !!(running[id] || (service && listed[id])) && opts.canClose(running[id] || { id: id });
        if (canClose) closable[id] = service ? 'remove' : 'stop';
        cards.push({ id: id, name: layout.appNames[id] || app.title, image: image || '',
          icon: app.icon ? '/api/home/icon?id=' + encodeURIComponent(id) : '', canClose: canClose });
      }
    });
    cb({ ok: true, cards: cards, surfaceTone: layout.surfaceTone, transparent: layout.inputBarTransparent && layout.surfaceTone !== 'black',
      title: say.textForLocale('srv.remoteKeys.appSwitcher', 'App switcher', locale),
      empty: say.textForLocale('home.recents.none', 'Nothing is open', locale),
      closeAll: say.textForLocale('home.recents.closeAll', 'Close all', locale),
      close: say.textForLocale('home.recents.close', 'Close', locale),
      failed: say.textForLocale('home.recents.closeFailed', 'That did not close', locale) });
  }
  opts.running(function (rows) { alive = rows || []; finish(); });
  if (opts.legacy) {
    recents = legacyPictures(opts.dir || '/tmp/snapshots', apps);
    finish();
  } else recent.list(function (r) { service = !!r.ok; recents = r.apps || []; finish(); });
}

// Close only cards the caller actually saw, even if a second window
// refreshed the list or another app came to the front in the meantime.
function close(selection, cb) {
  var ids = Array.isArray(selection) ? selection : [selection];
  if (!ids.length || ids.length > limit || ids.some(function (id, i) {
    return typeof id !== 'string' || !closable[id] || current === id || ids.indexOf(id) !== i;
  })) return cb({ ok: false });
  recent.closeListed(ids, function (result) {
    if (result.ok) ids.forEach(function (id) {
      delete closable[id];
      delete snapshots[id];
      omitted = [id].concat(omitted).slice(0, limit);
    });
    cb({ ok: !!result.ok });
  }, closable[ids[0]] === 'stop');
}

module.exports = {
  action: action, configure: configure, note: note, list: list, close: close,
  image: function (id) { return snapshots[id] || null; }
};
