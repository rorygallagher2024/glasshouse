'use strict';
/*
 * lib/lgapps.js - LG apps switched off: no tile, never started, and the app's
 * own remote button opens nothing. Hiding a tile (lib/apps) leaves the app
 * able to run; this replaces what webOS starts.
 *
 * Two ways, chosen when an app is switched off:
 *   - copy: an app with a tile, or one LG's store has updated, gets a copy of
 *     its appinfo.json in LG's writable system-app folder (SYSAPPS), marked
 *     visible: false, whose only page closes itself. sam reads that folder at
 *     start-up before it builds any tile, and a copy there is used in place of
 *     the built-in app, so it takes effect from the next restart, without
 *     restarting sam (restarting sam on webOS 10 and later can leave the
 *     picture and sound off, lib/apps TILES_HELD_ERROR). An update LG had
 *     installed there is moved aside to SAVED and put back when the app is
 *     switched on again.
 *   - cover: an app without a tile has the closing page bind-mounted over its
 *     folder and is blocked with blockSystemApp, at once and at each start.
 *
 * Nothing on the read-only system partition is written. Tried on a G4
 * (webOS 11.2).
 */
var fs = require('fs');
var path = require('path');
var msg = require('./say').msg;
var execFile = require('child_process').execFile;
var readJson = require('./util').readJson;
var mkdirp = require('./util').mkdirp;

var GROUPS = [
  { key: 'alexa', title: msg('srv.lgapps.alexa', 'Alexa and Home Hub') },
  { key: 'channels', title: msg('srv.lgapps.channels', 'LG Channels and Sports') },
  { key: 'ads', title: msg('srv.lgapps.ads', 'Ads and offers over live TV and HDMI'),
    desc: msg('srv.lgapps.ads.desc', 'Apps without a tile that LG uses to show ads, video ads and food delivery offers over what is playing.') },
  { key: 'other', title: msg('srv.lgapps.other', 'Other LG apps') }
];

// [id, group]. The title shown is the TV's own; an app not on the TV is left out.
var CATALOG = [
  ['amazon.alexa.view', 'alexa'], ['amazon.alexapr', 'alexa'],
  ['com.webos.app.homeconnect', 'alexa'], ['com.webos.app.homeconnect-overlay', 'alexa'],
  ['com.webos.app.lgchannels', 'channels'], ['com.webos.app.sportsteamsettings', 'channels'],
  ['com.webos.app.sportsalarm', 'channels'],
  ['com.webos.app.adapp', 'ads'], ['com.webos.app.adoverlay', 'ads'], ['com.webos.app.adoverlayex', 'ads'],
  ['com.webos.app.adhdmi1', 'ads'], ['com.webos.app.adhdmi2', 'ads'], ['com.webos.app.adhdmi3', 'ads'],
  ['com.webos.app.adhdmi4', 'ads'], ['com.webos.app.videoads', 'ads'],
  ['com.webos.app.overlaycontainer', 'ads'], ['com.webos.app.overlaycontainerex', 'ads'],
  ['com.webos.app.overlaycontainerhdmi1', 'ads'], ['com.webos.app.overlaycontainerhdmi2', 'ads'],
  ['com.webos.app.overlaycontainerhdmi3', 'ads'], ['com.webos.app.overlaycontainerhdmi4', 'ads'],
  ['com.webos.app.fooddelivery', 'ads'], ['com.webos.app.fooddeliveryex', 'ads'],
  ['com.webos.app.fooddeliveryhdmi1', 'ads'], ['com.webos.app.fooddeliveryhdmi2', 'ads'],
  ['com.webos.app.fooddeliveryhdmi3', 'ads'], ['com.webos.app.fooddeliveryhdmi4', 'ads'],
  ['com.webos.app.camera', 'other'], ['com.webos.app.multiviewsettings', 'other'],
  ['com.webos.app.lglink-full', 'other'], ['com.webos.app.lglink', 'other'],
  ['com.webos.app.lifeonscreen', 'other'], ['com.webos.app.helpandtips', 'other'],
  ['com.webos.app.simplecalendar', 'other'], ['com.webos.app.homeoffice', 'other'],
  ['com.webos.app.learning', 'other'], ['com.webos.app.totalmusic', 'other'],
  ['com.webos.app.rdp', 'other'], ['com.webos.app.kidshome', 'other'], ['com.webos.app.seniorhome', 'other']
];

var SYSAPPS = '/media/system/apps/usr/palm/applications';
var SAVED = '/media/system/glasshouse-saved-apps';
var READ_ONLY_BASES = ['/usr/palm/applications', '/mnt/otncabi/usr/palm/applications', '/mnt/otycabi/usr/palm/applications'];
// In a copy of ours, so one of LG's in the same place is never taken for it.
var MARK = '.glasshouse-lgapps';
var CLOSING_PAGE = '<!doctype html><script>window.close()</script>\n';
var BLOCK_SCHEMA = '/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema';

var stateDir = '/var/lib/tvweb';
// Prefixed to every path on the TV, for the tests.
var root = '';
var lunaFn = null;
var run = execFile;
/** @type {typeof import('./apps')} */
var appsModule = null;
var configObj = null;

function stateFile() { return path.join(stateDir, 'lg_apps_off.json'); }
function pageDir() { return path.join(stateDir, 'lg-apps-page'); }
function copyMaster(id) { return path.join(stateDir, 'lg-apps', id); }
function sysApp(id) { return root + SYSAPPS + '/' + id; }
function savedApp(id) { return root + SAVED + '/' + id; }

function exists(p) { try { fs.statSync(p); return true; } catch (e) { return false; } }

function catalogGroup(id) {
  for (var i = 0; i < CATALOG.length; i++) if (CATALOG[i][0] === id) return CATALOG[i][1];
  return null;
}

/*
 * { apps: { id: { kind, boot } }, back: { id: boot } }: boot is the start an
 * app was switched off in, or on again in (back), so a copy that takes effect
 * from the next restart can say so until then.
 */
function readState() {
  var s = readJson(stateFile(), null);
  if (!s || typeof s !== 'object') s = {};
  if (!s.apps || typeof s.apps !== 'object') s.apps = {};
  if (!s.back || typeof s.back !== 'object') s.back = {};
  return s;
}

function writeState(s) {
  try {
    mkdirp(stateDir);
    fs.writeFileSync(stateFile(), JSON.stringify(s, null, 1), 'utf8');
    return true;
  } catch (e) {
    console.error('lgapps: could not save the switched-off apps: ' + e.message);
    return false;
  }
}

/*
 * This start of the TV. The kernel's boot id alone does not do: a G4 (webOS
 * 11.2.0) kept the same one across restarts, as webOS starts from a saved
 * snapshot. So a token is kept in /var/run as well, which is in memory and
 * gone at each restart.
 */
var BOOT_TOKEN = '/var/run/tvweb-lgapps-boot';
function bootId() {
  var kernel = '';
  try { kernel = fs.readFileSync(root + '/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch (e) {}
  var file = root + BOOT_TOKEN, token = '';
  try { token = fs.readFileSync(file, 'utf8').trim(); } catch (e) {}
  if (!token) {
    token = Date.now().toString(36) + Math.random().toString(36).slice(2);
    try {
      mkdirp(path.dirname(file));
      fs.writeFileSync(file, token + '\n');
    } catch (e) { token = ''; }
  }
  return kernel + (token ? ':' + token : '');
}

function mountedPaths() {
  var map = {};
  try {
    fs.readFileSync(root + '/proc/mounts', 'utf8').split('\n').forEach(function (line) {
      var target = line.split(' ')[1];
      if (target) map[target] = true;
    });
  } catch (e) {}
  return map;
}

// The jailer group the TV's web apps run under, or null where there is none.
function jailerGid() {
  var text = '';
  try { text = fs.readFileSync(root + '/etc/group', 'utf8'); } catch (e) { return null; }
  var m = /^jailer:[^:]*:(\d+):/m.exec(text);
  return m ? Number(m[1]) : null;
}

function writeClosingPage() {
  try {
    mkdirp(pageDir());
    fs.writeFileSync(path.join(pageDir(), 'index.html'), CLOSING_PAGE, { mode: 420 });
    return true;
  } catch (e) { return false; }
}

function removeTree(p) {
  var stat;
  try { stat = fs.lstatSync(p); } catch (e) { return; }
  if (stat.isDirectory()) {
    fs.readdirSync(p).forEach(function (name) { removeTree(path.join(p, name)); });
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}

// The copy kept in stateDir, made from the app's appinfo.json as webOS reads it now.
/*
 * folder is the one sam names. sam keeps naming a copy in SYSAPPS until it
 * next starts, even after the copy is gone (another tool switching the app
 * back on, on a G4 on webOS 11.2), so the built-in app is read then.
 */
function makeMaster(id, folder) {
  var info, tried = [folder].concat(READ_ONLY_BASES.map(function (b) { return root + b + '/' + id; }));
  for (var i = 0; i < tried.length && !info; i++) {
    try { info = JSON.parse(fs.readFileSync(path.join(tried[i], 'appinfo.json'), 'utf8')); } catch (e) { /* the next */ }
  }
  if (!info) return false;
  info.visible = false;
  info.type = 'web';
  info.main = 'index.html';
  var dir = copyMaster(id);
  try {
    mkdirp(dir);
    fs.writeFileSync(path.join(dir, 'appinfo.json'), JSON.stringify(info, null, 1), { mode: 420 });
    fs.writeFileSync(path.join(dir, 'index.html'), CLOSING_PAGE, { mode: 420 });
    return true;
  } catch (e) { return false; }
}

/*
 * Puts the copy in SYSAPPS, moving aside an update of LG's found there: LG's
 * store can put one back while the app is off. Returns true when it is in place.
 */
function placeCopy(id) {
  var target = sysApp(id), master = copyMaster(id);
  if (!exists(path.join(master, 'appinfo.json'))) return false;
  if (exists(path.join(target, MARK))) {
    var same = ['appinfo.json', 'index.html'].every(function (name) {
      try { return fs.readFileSync(path.join(target, name), 'utf8') === fs.readFileSync(path.join(master, name), 'utf8'); } catch (e) { return false; }
    });
    if (same) return true;
    removeTree(target);
  } else if (exists(target)) {
    try {
      if (!exists(root + SAVED)) fs.mkdirSync(root + SAVED, 493);
      if (exists(savedApp(id))) removeTree(savedApp(id));
      fs.renameSync(target, savedApp(id));
    } catch (e) {
      console.error('lgapps: could not move LG\'s update of ' + id + ' aside: ' + e.message);
      return false;
    }
  }
  try {
    fs.mkdirSync(target, 493);
    ['appinfo.json', 'index.html'].forEach(function (name) {
      fs.writeFileSync(path.join(target, name), fs.readFileSync(path.join(master, name)), { mode: 420 });
    });
    fs.writeFileSync(path.join(target, MARK), '', { mode: 420 });
    // root:jailer, as the copy tried on a G4 (webOS 11.2) was.
    var gid = jailerGid();
    if (gid !== null) {
      fs.chownSync(target, 0, gid);
      fs.readdirSync(target).forEach(function (name) { fs.chownSync(path.join(target, name), 0, gid); });
    }
    return true;
  } catch (e) {
    console.error('lgapps: could not place the copy of ' + id + ': ' + e.message);
    return false;
  }
}

function removeCopy(id) {
  var target = sysApp(id);
  try {
    if (exists(path.join(target, MARK))) removeTree(target);
    if (exists(savedApp(id)) && !exists(target)) fs.renameSync(savedApp(id), target);
    removeTree(copyMaster(id));
  } catch (e) {
    console.error('lgapps: could not take away the copy of ' + id + ': ' + e.message);
    return false;
  }
  return true;
}

function coverTargets(id) {
  return READ_ONLY_BASES.map(function (base) { return root + base + '/' + id; }).filter(exists);
}

function each(list, fn, cb) {
  var ok = true;
  (function next(i) {
    if (i === list.length) return cb(ok);
    fn(list[i], function (good) {
      if (!good) ok = false;
      next(i + 1);
    });
  })(0);
}

// webOS 11 refuses the block without forceBlockSystemApp, which its schema then names (50-tvweb.sh sam_reread_app).
function blockParams(id) {
  var params = { id: id };
  try { if (/"forceBlockSystemApp"/.test(fs.readFileSync(root + BLOCK_SCHEMA, 'utf8'))) params.forceBlockSystemApp = false; } catch (e) {}
  return params;
}

function cover(id, cb) {
  if (!writeClosingPage()) return cb(false);
  var mounts = mountedPaths();
  each(coverTargets(id), function (target, done) {
    if (mounts[target]) return done(true);
    run('mount', ['--bind', '-o', 'ro', pageDir(), target], function (err) { done(!err); });
  }, function (ok) {
    if (!lunaFn) return cb(ok);
    lunaFn('com.webos.applicationManager/blockSystemApp', blockParams(id), function (r) {
      // sam answers a second block "already blocked" (a C5, webOS 11.2).
      var blocked = !!(r && (r.returnValue || /already blocked/i.test(String(r.errorText))));
      cb(ok && blocked);
    });
  });
}

function uncover(id, cb) {
  var mounts = mountedPaths();
  each(coverTargets(id), function (target, done) {
    if (!mounts[target]) return done(true);
    run('umount', [target], function (err) { done(!err); });
  }, function (ok) {
    if (!lunaFn) return cb(ok);
    lunaFn('com.webos.applicationManager/releaseBlockSystemApp', { id: id }, function () { cb(ok); });
  });
}

// The TV's apps and tiles, as { apps: { id: app }, tiles: { id: true } }, or null.
function readTv(cb) {
  if (!lunaFn) return cb(null);
  lunaFn('com.webos.applicationManager/listApps', {}, function (ra) {
    if (!ra || !Array.isArray(ra.apps)) return cb(null);
    lunaFn('com.webos.applicationManager/listLaunchPoints', {}, function (rl) {
      var apps = {}, tiles = {};
      ra.apps.forEach(function (a) { if (a && a.id) apps[a.id] = a; });
      ((rl && rl.launchPoints) || []).forEach(function (l) { if (l && l.id) tiles[l.id] = true; });
      cb({ apps: apps, tiles: tiles });
    });
  });
}

function kindFor(id, app, tiles) {
  var inSys = String(app.folderPath || '').indexOf(SYSAPPS + '/') === 0;
  return (tiles[id] || inSys) && exists(root + SYSAPPS) ? 'copy' : 'cover';
}

// A hidden tile's appinfo.json would be mounted over the copy at the next start (50-tvweb.sh).
function forgetHiddenTile(id) {
  if (!appsModule) return;
  var hidden = appsModule.readHiddenAppsList();
  if (!hidden[id]) return;
  delete hidden[id];
  appsModule.writeHiddenAppsList(hidden);
}

function switchOff(id, tv, cb) {
  var app = tv.apps[id];
  if (!app) return cb({ ok: false, error: msg('srv.lgapps.notOnTv', 'This app is not on the TV.') });
  var state = readState();
  if (state.apps[id]) return cb({ ok: true, restart: false });
  var kind = kindFor(id, app, tv.tiles);
  if (kind === 'copy') {
    if (!makeMaster(id, root + app.folderPath) || !placeCopy(id)) {
      removeCopy(id);
      return cb({ ok: false, error: msg('srv.lgapps.copyFailed', 'The app could not be switched off.') });
    }
    forgetHiddenTile(id);
    state.apps[id] = { kind: 'copy', boot: bootId() };
    delete state.back[id];
    writeState(state);
    return cb({ ok: true, restart: true });
  }
  cover(id, function (ok) {
    if (!ok) {
      return uncover(id, function () {
        cb({ ok: false, error: msg('srv.lgapps.blockFailed', 'The TV did not take the change, so it was undone.') });
      });
    }
    state.apps[id] = { kind: 'cover', boot: bootId() };
    delete state.back[id];
    writeState(state);
    cb({ ok: true, restart: false });
  });
}

function switchOn(id, cb) {
  var state = readState();
  var entry = state.apps[id];
  if (!entry) return cb({ ok: true, restart: false });
  if (entry.kind === 'copy') {
    if (!removeCopy(id)) return cb({ ok: false, error: msg('srv.lgapps.restoreFailed', 'The app could not be switched back on.') });
    delete state.apps[id];
    // Switched off and on again within one start, nothing changed for sam.
    if (entry.boot !== bootId()) state.back[id] = bootId();
    writeState(state);
    return cb({ ok: true, restart: !!state.back[id] });
  }
  uncover(id, function (ok) {
    if (!ok) return cb({ ok: false, error: msg('srv.lgapps.restoreFailed', 'The app could not be switched back on.') });
    delete state.apps[id];
    writeState(state);
    cb({ ok: true, restart: false });
  });
}

function setOff(id, off, cb) {
  if (!configObj || !configObj.allowControl) {
    return cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
  }
  if (typeof id !== 'string' || !catalogGroup(id) || (appsModule && appsModule.isProtected(id))) {
    return cb({ ok: false, error: 'Unknown app ID' });
  }
  if (!off) return switchOn(id, cb);
  readTv(function (tv) {
    if (!tv) return cb({ ok: false, error: msg('srv.lgapps.noAnswer', 'The TV did not say which apps it has. Try again in a minute.') });
    switchOff(id, tv, cb);
  });
}

/*
 * What each app in the catalog on this TV is doing: on, off, or off (or on)
 * from the next restart.
 */
function appState(id, state, boot, mounts) {
  var entry = state.apps[id];
  if (!entry) return state.back[id] === boot ? 'onAtRestart' : 'on';
  if (entry.kind === 'copy') return entry.boot === boot ? 'offAtRestart' : 'off';
  return coverTargets(id).every(function (t) { return mounts[t]; }) ? 'off' : 'offAtRestart';
}

function status(cb) {
  readTv(function (tv) {
    if (!tv) return cb({ supported: false, groups: [] });
    var state = readState(), boot = bootId(), mounts = mountedPaths();
    var groups = GROUPS.map(function (g) {
      var apps = CATALOG.filter(function (entry) {
        return entry[1] === g.key && (tv.apps[entry[0]] || state.apps[entry[0]]);
      }).map(function (entry) {
        var id = entry[0], app = tv.apps[id];
        return { id: id, title: (app && app.title) || id, state: appState(id, state, boot, mounts) };
      });
      return { key: g.key, title: g.title, desc: g.desc || '', apps: apps };
    }).filter(function (g) { return g.apps.length > 0; });
    cb({ supported: true, writable: !!(configObj && configObj.allowControl), groups: groups });
  });
}

/*
 * At each start: covers are lost with every restart, and LG's store can
 * replace a copy with an update. A start in a new boot also ends what was
 * waiting for one.
 */
function enforce(cb) {
  var state = readState(), boot = bootId(), changed = false;
  Object.keys(state.back).forEach(function (id) {
    if (state.back[id] !== boot) { delete state.back[id]; changed = true; }
  });
  if (changed) writeState(state);
  var covers = [];
  Object.keys(state.apps).forEach(function (id) {
    if (!catalogGroup(id)) return;
    if (state.apps[id].kind === 'copy') {
      if (!placeCopy(id)) console.error('lgapps: the copy of ' + id + ' is not in place');
    } else {
      covers.push(id);
    }
  });
  each(covers, function (id, done) { cover(id, function (ok) { done(ok); }); }, function (ok) {
    if (!ok) console.error('lgapps: an app could not be covered again');
    if (cb) cb(ok);
  });
}

/*
 * For the uninstall: every copy taken away and every update moved back, and
 * every block released, as LG keeps its list of blocked apps. cb(the covers
 * left to unmount).
 */
function restoreAll(cb) {
  var state = readState();
  var covered = Object.keys(state.apps).filter(function (id) { return state.apps[id].kind === 'cover'; });
  Object.keys(state.apps).forEach(function (id) {
    if (state.apps[id].kind === 'copy') removeCopy(id);
  });
  var targets = covered.reduce(function (all, id) { return all.concat(coverTargets(id)); }, []);
  each(covered, function (id, done) {
    if (!lunaFn) return done(true);
    lunaFn('com.webos.applicationManager/releaseBlockSystemApp', { id: id }, function () { done(true); });
  }, function () { cb(targets); });
}

function init(opts) {
  opts = opts || {};
  if (opts.stateDir) stateDir = opts.stateDir;
  if (opts.root !== undefined) root = opts.root;
  if (opts.luna) lunaFn = opts.luna;
  if (opts.run) run = opts.run;
  if (opts.apps) appsModule = opts.apps;
  if (opts.config) configObj = opts.config;
}

module.exports = {
  init: init,
  CATALOG: CATALOG,
  GROUPS: GROUPS,
  status: status,
  setOff: setOff,
  enforce: enforce,
  restoreAll: restoreAll
};
