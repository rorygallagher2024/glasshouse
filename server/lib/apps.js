/**
 * apps.js - Application management and tile visibility for webOS.
 *
 * Provides:
 * 1. Hiding non-removable built-in LG system tiles via appinfo.json bind-mounts
 *    (survives reboots, non-destructive to rootfs, fully reversible).
 * 2. Uninstalling user/store removable applications via Luna appInstallService.
 * 3. Enforcing a strict safety denylist of protected system services.
 *
 * Strict ES5 for Node 0.12.2 on webOS 4 (LG OLED B8).
 */

var samrescan = require('./samrescan');
var appsize = require('./appsize');
var msg = require('./say').msg;
var fs = require('fs');
var mkdirp = require('./util').mkdirp;
var readTrimmed = require('./util').readTrimmed;
var readJson = require('./util').readJson;
var unlinkQuiet = require('./util').unlinkQuiet;
var path = require('path');
var execFile = require('./children').execFile;
// Replaced by init's exec in tests, which must never restart a computer's own services.
var execFn = execFile;
var screensavers = require('./screensavers');
var names = require('./names');
var browsers = require('./browsers');

var OVERRIDE_DIR = '/var/lib/tvweb/appinfo-overrides';
var HIDDEN_APPS_FILE = '/var/lib/tvweb/hidden_apps';
// A saved web page's title as the browser set it, kept on its first rename so
// clearing the name can put it back.
var PAGE_TITLES_FILE = '/var/lib/tvweb/saved_page_titles.json';
var TILE_HIDING_FLAG_FILE = '/var/lib/tvweb/tile_hiding_enabled';

/*
 * webOS 2's sam has no blockSystemApp, and its app scan does not follow a
 * bind-mounted appinfo.json. It deletes a removable preinstalled app's tile
 * itself: removeLaunchPoint on the app's default launch point adds the app to
 * deletedSystemAppList.json, and taking it out of that list and restarting
 * sam brings the tile back (LG's own delete on that version). Only on webOS 2:
 * the schemas alone do not tell it apart, as webOS 4 and 6 have
 * removeLaunchPoint and deletedSystemAppList too, and no blockSystemApp, and
 * sam does not take a built-in app's tile off (#2434).
 */
var SAM_SCHEMA_DIR = '/etc/palm/schemas/sam';
var DELETED_SYSTEM_APPS_FILE = '/var/preferences/com.webos.applicationManager/deletedSystemAppList.json';
var samSchemaDir = SAM_SCHEMA_DIR;
var webosVersion = '';
var deletedSystemAppsFile = DELETED_SYSTEM_APPS_FILE;
// The apps Glasshouse itself took off with removeLaunchPoint, one id a line.
// Showing them all brings back only these: an app already in sam's list was
// deleted with LG's own menu, and stays deleted.
var LAUNCH_POINTS_REMOVED_FILE = '/var/lib/tvweb/launch_points_removed';

function launchPointHiding() {
  return /^2\./.test(webosVersion) &&
         fs.existsSync(path.join(samSchemaDir, 'deletedSystemAppList.schema')) &&
         fs.existsSync(path.join(samSchemaDir, 'applicationManager.removeLaunchPoint.schema')) &&
         !fs.existsSync(path.join(samSchemaDir, 'applicationManager.blockSystemApp.schema'));
}

/*
 * webOS 11's sam stores a boolean hidden flag on each launch point and updates
 * it live through applicationManager/updateLaunchPoint, without bind-mounting
 * appinfo.json or restarting sam (verified on an OLED65C45LA, webOS 11.2.0).
 */
function launchPointUpdateHiding() {
  return parseInt(webosVersion, 10) >= 11;
}

function launchPointMap(cb) {
  if (!lunaFn) return cb({});
  lunaFn('com.webos.applicationManager/listLaunchPoints', {}, function (r) {
    var lps = (r && (r.launchPoints || r.apps)) || [];
    var byApp = {};
    for (var i = 0; i < lps.length; i++) {
      var lp = lps[i];
      if (!lp || !lp.id || browsers.isSavedPage(lp)) continue;
      if (!byApp[lp.id] || lp.lptype === 'default') byApp[lp.id] = lp.launchPointId || (lp.id + '_default');
    }
    cb(byApp);
  });
}

function setLaunchPointHidden(appId, hidden, lpByApp, cb) {
  if (!lunaFn) return cb({ ok: false, error: 'luna bus not available' });
  var lpId = (lpByApp && lpByApp[appId]) || (appId + '_default');
  lunaFn('com.webos.applicationManager/updateLaunchPoint', { launchPointId: lpId, hidden: !!hidden }, function (r) {
    if (!(r && r.returnValue)) {
      return cb({ ok: false, error: (r && r.errorText) || TILES_NOT_TAKEN_ERROR });
    }
    cb({ ok: true });
  });
}

function setLaunchPointsHidden(ids, hidden, cb) {
  if (!ids.length) return cb({ ok: true, count: 0, failed: [], succeeded: [] });
  if (!lunaFn) return cb({ ok: false, error: 'luna bus not available', count: 0, failed: ids.slice(), succeeded: [] });
  launchPointMap(function (lpByApp) {
    var i = 0;
    var changed = 0;
    var failed = [];
    var succeeded = [];
    var firstErr = null;
    (function next() {
      if (i >= ids.length) {
        return cb(failed.length
          ? { ok: false, error: firstErr, count: changed, failed: failed, succeeded: succeeded }
          : { ok: true, count: changed, failed: failed, succeeded: succeeded });
      }
      var id = ids[i++];
      setLaunchPointHidden(id, hidden, lpByApp, function (res) {
        if (res.ok) {
          changed++;
          succeeded.push(id);
        } else {
          failed.push(id);
          if (!firstErr) firstErr = res.error;
        }
        next();
      });
    })();
  });
}

function hideByLaunchPointUpdate(appId, cb) {
  launchPointMap(function (lpByApp) {
    setLaunchPointHidden(appId, true, lpByApp, function (res) {
      if (!res.ok) return cb({ ok: false, id: appId, hidden: false, error: res.error });
      var hiddenMap = readHiddenAppsList();
      hiddenMap[appId] = true;
      writeHiddenAppsList(hiddenMap);
      try {
        mkdirp(path.dirname(TILE_HIDING_FLAG_FILE));
        fs.writeFileSync(TILE_HIDING_FLAG_FILE, '1\n', 'utf8');
      } catch (e) {}
      cb({ ok: true, id: appId, hidden: true, samRestarted: false });
    });
  });
}

function unhideByLaunchPointUpdate(appId, cb) {
  launchPointMap(function (lpByApp) {
    setLaunchPointHidden(appId, false, lpByApp, function (res) {
      if (!res.ok) return cb({ ok: false, id: appId, hidden: true, error: res.error });
      var hiddenMap = readHiddenAppsList();
      delete hiddenMap[appId];
      writeHiddenAppsList(hiddenMap);
      cb({ ok: true, id: appId, hidden: false, samRestarted: false, afterRestart: false });
    });
  });
}

function readDeletedSystemApps() {
  try {
    var d = JSON.parse(fs.readFileSync(deletedSystemAppsFile, 'utf8'));
    return (d && Array.isArray(d.deletedList)) ? d.deletedList : [];
  } catch (e) {
    return [];
  }
}

/** Takes ids out of sam's deleted list; true when the list changed. */
function undeleteSystemApps(ids) {
  var list = readDeletedSystemApps();
  var kept = list.filter(function (id) { return ids.indexOf(id) === -1; });
  if (kept.length === list.length) return false;
  var tmp = deletedSystemAppsFile + '.glasshouse';
  fs.writeFileSync(tmp, JSON.stringify({ deletedList: kept }));
  fs.renameSync(tmp, deletedSystemAppsFile);
  return true;
}

function readRemovedLaunchPoints() {
  try {
    return fs.readFileSync(LAUNCH_POINTS_REMOVED_FILE, 'utf8').split('\n')
      .map(function (l) { return l.trim(); }).filter(Boolean);
  } catch (e) {
    return [];
  }
}

function writeRemovedLaunchPoints(ids) {
  mkdirp(path.dirname(LAUNCH_POINTS_REMOVED_FILE));
  fs.writeFileSync(LAUNCH_POINTS_REMOVED_FILE, ids.length ? ids.sort().join('\n') + '\n' : '');
}

/*
 * Of these ids, the ones Glasshouse hid with removeLaunchPoint. From 0.175.0 to
 * 0.188.2 it did so on later versions than webOS 2 too, where they are still to
 * be shown again this way.
 */
function hiddenByLaunchPoint(ids) {
  var removedIds = readRemovedLaunchPoints();
  return ids.filter(function (id) { return removedIds.indexOf(id) !== -1; });
}

// Takes ids off sam's deleted list and Glasshouse's own two. Throws where sam's cannot be written.
function forgetLaunchPoints(ids) {
  undeleteSystemApps(ids);
  var hiddenMap = readHiddenAppsList();
  ids.forEach(function (id) { delete hiddenMap[id]; });
  writeHiddenAppsList(hiddenMap);
  writeRemovedLaunchPoints(readRemovedLaunchPoints().filter(function (id) { return ids.indexOf(id) === -1; }));
}

function hideByLaunchPoint(appId, cb) {
  function hidden() {
    var hiddenMap = readHiddenAppsList();
    hiddenMap[appId] = true;
    writeHiddenAppsList(hiddenMap);
    cb({ ok: true, id: appId, hidden: true, samRestarted: false });
  }
  // Deleted already, with LG's own menu or before: sam has no launch point left to remove.
  if (readDeletedSystemApps().indexOf(appId) !== -1) return hidden();
  lunaFn('com.webos.applicationManager/removeLaunchPoint', { launchPointId: appId + '_default' }, function (r) {
    if (!(r && r.returnValue)) {
      return cb({ ok: false, error: (r && r.errorText) || 'the TV would not remove the tile' });
    }
    var removedIds = readRemovedLaunchPoints();
    if (removedIds.indexOf(appId) === -1) writeRemovedLaunchPoints(removedIds.concat([appId]));
    hidden();
  });
}
/*
 * Takes ids out of sam's deleted list. sam reads that list only when it
 * starts, so the tiles come back at the next restart of the TV, or straight
 * away with tile hiding's experimental switch (allowTileHiding) on, which restarts sam: that
 * restart has been tried on one webOS 2 TV only (#366).
 */
function unhideByLaunchPoint(ids, cb) {
  try { forgetLaunchPoints(ids); } catch (e) {
    return cb({ ok: false, error: 'could not update ' + deletedSystemAppsFile + ': ' + e.message });
  }
  if (!ids.length) return cb({ ok: true, restored: 0, samRestarted: false, afterRestart: false });
  if (!(configObj && configObj.allowTileHiding === true)) return cb({ ok: true, restored: ids.length, samRestarted: false, afterRestart: true });
  restartSamShared(function (rescanned) {
    cb({ ok: true, restored: ids.length, samRestarted: rescanned, afterRestart: !rescanned });
  }, visibleAs(ids, true));
}

var TILES_HELD_ERROR = msg('srv.apps.tilesHeld', 'Hiding system apps is turned off on this TV for now. On webOS 10 it can leave the picture, the sound and HDMI control off until the TV is unplugged. Apps already hidden come back after the TV is next fully restarted.');
var TILES_NOT_TAKEN_ERROR = msg('srv.apps.tilesNotTaken', 'The TV did not take the change to its apps, so it was undone.');

var APP_BASES = [
  '/media/system/apps/usr/palm/applications',
  '/usr/palm/applications',
  '/mnt/otncabi/usr/palm/applications',
  '/mnt/otycabi/usr/palm/applications'
];

// Whether an app's folder is in the TV's firmware, which no uninstall reaches.
function isBuiltInPath(folder) {
  return APP_BASES.some(function (base) { return String(folder || '').indexOf(base + '/') === 0; });
}

var PROTECTED_APP_IDS = {
  'com.tvweb.dashboard': true,
  'com.tvweb.saverpreview': true,
  'com.tvweb.saverpreview.web': true,
  'com.tvweb.testcard': true,
  'com.tvweb.home': true,
  'com.tvweb.homebar': true,
  'com.tvweb.inputbar': true,
  'com.tvweb.ask': true,
  'com.tvweb.hacamera': true,
  'com.tvweb.habar': true,
  'com.tvweb.settingsbar': true,
  'com.tvweb.iptv': true,
  'com.tvweb.wakefocus': true,
  'com.tvweb.homeinput': true,
  'org.webosbrew.hbchannel': true,
  'com.webos.app.livetv': true,
  'com.palm.app.settings': true,
  'com.webos.app.settings': true,
  'com.webos.app.container': true,
  'container': true,
  'com.webos.app.inputcommon': true,
  'inputcommon': true,
  'com.webos.app.home': true,
  'com.webos.app.firstuse': true,
  'firstuse': true,
  'com.webos.app.eula': true,
  'eula': true,
  'com.webos.app.webapphost': true,
  'webapphost': true,
  // Its only tile is a bookmark it re-adds at boot; hiding it adds more.
  'airplay': true,
  // Hidden, it never starts: sam accepts the launch and nothing opens, so saved
  // pages and links in other apps stop working (a C2, webOS 9.2). Other hidden
  // apps still open.
  'com.webos.app.browser': true
};

// System shells, inputs, overlays, screensavers and Glasshouse's own apps that
// stay out of the "Apps in memory" list and cannot be closed from here.
var RUNNING_INTERNAL = /^(com\.webos\.app\.(home|fullhome|livetv|livemenu|hdmi\d*|externalinput(\..+)?|usbc\d*|miracast(-overlay)?|voice|container|inputcommon|screensaver|firstuse|eula|webapphost|notificationcenter|starfish_flutter_systemui|factorywin|quicksettings|quickinputpicker|volume|systemmusic)|container|inputcommon|firstuse|eula|webapphost|airplay|com\.tvweb\.(home|homebar|inputbar|dashboard)|io\.github\.rorygallagher2024\.lg-webos-dashboard)$/;
var CLOSE_POLLS = 10;
var CLOSE_WAIT_MS = 200;
var procRoot = '/proc';
var closeWaitMs = CLOSE_WAIT_MS;

/*
 * AirPlay has no tile of its own (its appinfo says visible: false); its tile is
 * a bookmark that airplay-adaptor adds at boot when it finds none. On the B8
 * (webOS 4) that check misses the bookmarks already there, and it added one
 * 39s into a boot with two present, so every boot leaves another. The first is
 * kept and the rest removed, once at start and again after the adaptor runs.
 */
function dedupeAirPlay() {
  lunaFn('com.webos.applicationManager/listLaunchPoints', {}, function (r) {
    var extra = ((r && r.launchPoints) || []).filter(function (p) {
      return p.id === 'airplay' && p.lptype === 'bookmark';
    }).slice(1);
    extra.forEach(function (p) {
      lunaFn('com.webos.applicationManager/removeLaunchPoint', { launchPointId: p.launchPointId }, function () {});
    });
    if (extra.length) console.log('apps: removed ' + extra.length + ' duplicate AirPlay tile' +
                                  (extra.length === 1 ? '' : 's'));
  });
}

/*
 * A TV that hid an app before it was protected still hides it at boot, since
 * the boot hook reads the hidden list itself. It comes off the list here.
 * cb(true) when it was on it.
 */
function releaseProtected(appId, name, cb) {
  var lines = [];
  try { lines = fs.readFileSync(HIDDEN_APPS_FILE, 'utf8').split('\n'); } catch (e) { return cb(false); }
  if (lines.map(function (l) { return l.trim(); }).indexOf(appId) === -1) return cb(false);
  try {
    fs.writeFileSync(HIDDEN_APPS_FILE, lines.filter(function (l) { return l.trim() && l.trim() !== appId; })
      .map(function (l) { return l.trim() + '\n'; }).join(''));
    var ovr = path.join(OVERRIDE_DIR, appId + '.json');
    if (fs.existsSync(ovr)) fs.unlinkSync(ovr);
  } catch (e2) {
    console.error('apps: could not take ' + name + ' off the hidden list: ' + e2.message);
    return cb(false);
  }
  console.log('apps: ' + name + ' can no longer be hidden; unhidden');
  cb(true);
}

// The browser is shown again now rather than at the next boot, as nothing
// opens a web page until it is.
function releaseBrowser() {
  releaseProtected('com.webos.app.browser', 'the Web Browser', function (was) {
    if (!was) return;
    unmountAllForApp('com.webos.app.browser', function () {
      restartSamShared(function () {}, { 'com.webos.app.browser': true });
    });
  });
}

var lunaFn = null;
var configObj = null;

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna;
  configObj = opts.config;
  webosVersion = String(opts.webosVersion || '');
  execFn = opts.exec || execFile;
  procRoot = opts.procRoot || '/proc';
  closeWaitMs = (typeof opts.closeWaitMs === 'number') ? opts.closeWaitMs : CLOSE_WAIT_MS;
  if (lunaFn && !opts.skipStartup) {
    releaseProtected('airplay', 'AirPlay', function () {});
    releaseBrowser();
    dedupeAirPlay();
    setTimeout(dedupeAirPlay, 180000);
  }
}

function isProtected(id) {
  if (!id || typeof id !== 'string') return true;
  if (PROTECTED_APP_IDS[id]) return true;
  if (names.isHdmiKey(names.shortAppId(id))) return true;
  if (id.indexOf('com.webos.app.input') === 0) return true;
  // Add-ons are installed, set up and removed in the Add-ons section only.
  if (id.indexOf('com.tvweb.addon.') === 0) return true;
  return false;
}

function readHiddenAppsList() {
  var map = {};
  try {
    if (fs.existsSync(HIDDEN_APPS_FILE)) {
      var lines = fs.readFileSync(HIDDEN_APPS_FILE, 'utf8').split('\n');
      for (var i = 0; i < lines.length; i++) {
        var id = lines[i].trim();
        if (id && !isProtected(id)) {
          map[id] = true;
        }
      }
    }
  } catch (e) {
    console.error('apps: could not read hidden apps file: ' + e.message);
  }
  return map;
}

function writeHiddenAppsList(map) {
  try {
    mkdirp(path.dirname(HIDDEN_APPS_FILE));
    var ids = Object.keys(map).sort();
    var content = ids.length > 0 ? ids.join('\n') + '\n' : '';
    fs.writeFileSync(HIDDEN_APPS_FILE, content);
  } catch (e) {
    console.error('apps: could not write hidden apps file: ' + e.message);
  }
}

function findAllAppinfoPaths(appId) {
  if (!appId || typeof appId !== 'string') return [];
  var paths = [];
  for (var i = 0; i < APP_BASES.length; i++) {
    var p = path.join(APP_BASES[i], appId, 'appinfo.json');
    if (fs.existsSync(p)) paths.push(p);
  }
  return paths;
}

function findAppinfoPath(appId) {
  var paths = findAllAppinfoPaths(appId);
  return paths.length > 0 ? paths[0] : null;
}

function findAppDir(appId) {
  if (!appId || typeof appId !== 'string') return null;
  for (var i = 0; i < APP_BASES.length; i++) {
    var d = path.join(APP_BASES[i], appId);
    if (fs.existsSync(d)) return d;
  }
  return null;
}

function isTileHidingEnabled() {
  if (fs.existsSync(TILE_HIDING_FLAG_FILE)) return readTrimmed(TILE_HIDING_FLAG_FILE) === '1';
  // One-time legacy migration: if flag file has not been created yet,
  // check if an existing hidden_apps file has entries.
  if (readTrimmed(HIDDEN_APPS_FILE)) {
    try {
      mkdirp(path.dirname(TILE_HIDING_FLAG_FILE));
      fs.writeFileSync(TILE_HIDING_FLAG_FILE, '1\n', 'utf8');
      return true;
    } catch (e) {}
  }
  return false;
}

/*
 * Not on webOS 10: sam there rereads an app only on a block and release, and
 * refuses the block for an app with a launch point ("exist in listLaunchPoint",
 * a C2 on 10.3.1), as every app offered has (#366). webOS 11 updates each
 * launch point's hidden flag directly via updateLaunchPoint instead.
 */
function tileHidingPossible() {
  var major = parseInt(webosVersion, 10);
  return major >= 11 || !(major >= 10);
}

// Whether tile hiding sits behind Server -> Advanced -> Experimental features.
// webOS 11 updates launch points directly with no bind mounts and no sam restart.
function tileHidingExperimental() {
  return tileHidingPossible() && !launchPointUpdateHiding();
}

function tileHidingAllowed() {
  if (!tileHidingPossible()) return false;
  // webOS 2 and 11: sam hides tiles itself, with no bind mount and no sam
  // restart to hide, so none of the risk allowTileHiding holds back (#366).
  if (launchPointHiding() || launchPointUpdateHiding()) return true;
  if (configObj && configObj.allowTileHiding === true) return true;
  if (configObj && configObj.allowTileHiding === false) return false;
  return isTileHidingEnabled();
}

// Keeps tile hiding where an upgrade finds it running, so nothing changes for
// the user. On webOS 10 and later #381 already held it back unless
// allowOnWebos10 (now allowExperimentalScreensavers) was set, so there it
// carries over only with that set.
function migrateConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  if ('allowTileHiding' in cfg) return false;
  if (screensavers.slowSwitch() && cfg.allowOnWebos10 !== true && cfg.allowExperimentalScreensavers !== true) return false;
  if (!isTileHidingEnabled()) return false;
  cfg.allowTileHiding = true;
  return true;
}

// { id: visible } for each id, or null for none.
function visibleAs(ids, visible) {
  if (!ids.length) return null;
  var map = {};
  ids.forEach(function (id) { map[id] = visible; });
  return map;
}

function setTileHidingEnabled(enabled, cb) {
  if (!configObj || !configObj.allowControl) {
    if (cb) cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
    return;
  }
  enabled = !!enabled;
  if (!enabled) {
    // Their tiles come back only out of sam's own list, so none is kept for switching it on again.
    if (launchPointHiding() || hiddenByLaunchPoint(Object.keys(readHiddenAppsList())).length) {
      try {
        mkdirp(path.dirname(TILE_HIDING_FLAG_FILE));
        fs.writeFileSync(TILE_HIDING_FLAG_FILE, '0\n', 'utf8');
      } catch (e) {}
      return unhideAllTiles(function (r) {
        if (cb) cb(r.ok ? { ok: true, tileHidingEnabled: false, samRestarted: r.samRestarted, afterRestart: r.afterRestart } : r);
      });
    }
    if (launchPointUpdateHiding()) {
      var wasOffEnabled = isTileHidingEnabled();
      var updIds = Object.keys(readHiddenAppsList());
      return setLaunchPointsHidden(updIds, false, function (r) {
        if (!r.ok || r.failed.length) {
          if (cb) cb({ ok: false, tileHidingEnabled: wasOffEnabled, error: r.error, count: r.count, failed: r.failed });
          return;
        }
        try {
          mkdirp(path.dirname(TILE_HIDING_FLAG_FILE));
          fs.writeFileSync(TILE_HIDING_FLAG_FILE, '0\n', 'utf8');
        } catch (e) {}
        if (cb) cb({ ok: true, tileHidingEnabled: false, samRestarted: false, afterRestart: false });
      });
    }
    try {
      mkdirp(path.dirname(TILE_HIDING_FLAG_FILE));
      fs.writeFileSync(TILE_HIDING_FLAG_FILE, '0\n', 'utf8');
    } catch (e) {}
    var hiddenMap = readHiddenAppsList();
    var ids = Object.keys(hiddenMap);
    var i = 0;
    function unmountNext() {
      if (i >= ids.length) {
        if (!ids.length) {
          if (cb) cb({ ok: true, tileHidingEnabled: false, samRestarted: false });
          return;
        }
        return restartSam(function (rescanned) {
          if (cb) cb({ ok: true, tileHidingEnabled: false, samRestarted: rescanned });
        }, visibleAs(ids, true));
      }
      var appId = ids[i++];
      unmountAllForApp(appId, unmountNext);
    }
    unmountNext();
    return;
  }

  if (!tileHidingAllowed()) {
    if (cb) cb({ ok: false, error: TILES_HELD_ERROR });
    return;
  }
  var wasEnabled = isTileHidingEnabled();
  if (launchPointUpdateHiding()) {
    var hideIds = Object.keys(readHiddenAppsList());
    return setLaunchPointsHidden(hideIds, true, function (r) {
      if (!r.ok || r.failed.length) {
        var finishFail = function () {
          if (cb) cb({ ok: false, tileHidingEnabled: wasEnabled, error: r.error, count: r.count, failed: r.failed });
        };
        if (!wasEnabled && r.succeeded && r.succeeded.length) {
          return setLaunchPointsHidden(r.succeeded, false, finishFail);
        }
        return finishFail();
      }
      try {
        mkdirp(path.dirname(TILE_HIDING_FLAG_FILE));
        fs.writeFileSync(TILE_HIDING_FLAG_FILE, '1\n', 'utf8');
      } catch (e) {}
      if (cb) cb({ ok: true, tileHidingEnabled: true, samRestarted: false });
    });
  }
  try {
    mkdirp(path.dirname(TILE_HIDING_FLAG_FILE));
    fs.writeFileSync(TILE_HIDING_FLAG_FILE, '1\n', 'utf8');
  } catch (e) {}
  var hiddenMap = readHiddenAppsList();
  var ids = Object.keys(hiddenMap);
  var i = 0;
  var mountedIds = [];
  function remountNext() {
    if (i >= ids.length) {
      if (!mountedIds.length) {
        if (cb) cb({ ok: true, tileHidingEnabled: true, samRestarted: false });
        return;
      }
      return restartSam(function (rescanned) {
        if (!rescanned) {
          var k = 0;
          function undoNext() {
            if (k >= mountedIds.length) {
              try {
                if (!wasEnabled) fs.writeFileSync(TILE_HIDING_FLAG_FILE, '0\n', 'utf8');
              } catch (e) {}
              if (cb) cb({ ok: false, tileHidingEnabled: wasEnabled, error: TILES_NOT_TAKEN_ERROR });
              return;
            }
            unmountAllForApp(mountedIds[k++], undoNext);
          }
          undoNext();
          return;
        }
        if (cb) cb({ ok: true, tileHidingEnabled: true, samRestarted: rescanned });
      }, visibleAs(mountedIds, false));
    }
    var appId = ids[i++];
    var ovr = path.join(OVERRIDE_DIR, appId + '.json');
    if (fs.existsSync(ovr)) {
      var tgts = findAllAppinfoPaths(appId);
      if (tgts.length > 0) mountedIds.push(appId);
      var j = 0;
      function mountTarget() {
        if (j >= tgts.length) return remountNext();
        var tgt = tgts[j++];
        execFn('/bin/mount', ['--bind', ovr, tgt], { timeout: 4000 }, function () {
          mountTarget();
        });
      }
      mountTarget();
    } else {
      remountNext();
    }
  }
  remountNext();
}

/*
 * Tile hiding handed to Glasshouse Home, which hides apps itself: hide(ids)
 * puts the apps it hid on Glasshouse Home's hidden list, and it is switched
 * off. sam is asked to read the apps again but never restarted for it, as
 * this runs at server start; where it does not reread, they show on LG's Home
 * again from the next cold boot. The list is kept for switching it on again.
 */
function handOverToHome(hide, cb) {
  cb = cb || function () {};
  if (!isTileHidingEnabled()) return cb(false);
  var ids = Object.keys(readHiddenAppsList());
  hide(ids);
  try { fs.writeFileSync(TILE_HIDING_FLAG_FILE, '0\n', 'utf8'); } catch (e) {}
  if (launchPointUpdateHiding()) {
    console.log('apps: tile hiding handed to Glasshouse Home (' + ids.length + ' hidden there)');
    if (!lunaFn || !ids.length) return cb(true);
    return setLaunchPointsHidden(ids, false, function (r) {
      if (r && r.failed && r.failed.length) {
        console.error('apps: could not restore tiles handed to Glasshouse Home: ' + r.failed.join(', ') + (r.error ? ' (' + r.error + ')' : ''));
      }
      cb(true);
    });
  }
  var i = 0;
  (function next() {
    if (i < ids.length) return unmountAllForApp(ids[i++], next);
    console.log('apps: tile hiding handed to Glasshouse Home (' + ids.length + ' hidden there)');
    if (!lunaFn || !ids.length) return cb(true);
    rescanApps(visibleAs(ids, true), function (reread) {
      if (!reread) console.log('apps: sam did not read the apps again; they show on LG\'s Home from the next cold boot');
      cb(true);
    });
  })();
}

/**
 * Platform-aware fast SAM restart with active foreground app preservation.
 * On systemd sets (C2, webOS 9), LunaExecutable (AirPlay) ignores SIGTERM and hangs
 * systemctl restart for 90s. Killing LunaExecutable + systemctl kill -s 9 terminates
 * the cgroup immediately, triggering systemd on-failure restart in <1s.
 * On Upstart sets (B8, webOS 4), initctl or pkill -9 triggers upstart respawn in ~1s.
 * If a non-home app (like an active HDMI port or Live TV) was in the foreground,
 * it is automatically relaunched so the user is never stranded on the Home screen.
 */
/*
 * sam answers while it is still loading the home screen's tiles, and a list
 * read then is short: straight after a hide, a C2's Apps tab showed "5 hidden
 * of 5 apps", then "4 hidden of 9". So a restart counts as done only once the
 * launch points read the same three times running, half a second apart, or
 * after 12s. It also keeps a run of hides from stacking restarts on a sam
 * still starting.
 */
// sam and every unit that requires it, as systemctl lists them on the TV.
var SAM_UNITS = 'sam.service $(systemctl list-dependencies --reverse --plain --no-legend sam.service 2>/dev/null | ' +
                'sed -n "s/^[^A-Za-z0-9]*\\([A-Za-z0-9@._-]*\\.service\\)$/\\1/p")';

/*
 * Once sam is back, a unit that requires it and was still refused - its own
 * restart limit hit before the counters were cleared - is started again, so
 * the TV is never left without its inputs. On Upstart TVs (webOS 4), Upstart
 * does not restart dependent jobs when sam restarts, so eim (the input manager)
 * is restarted here to restore its connection to sam.
 */
function startFailedDependents(cb) {
  var cmd = 'if command -v systemctl >/dev/null 2>&1; then ' +
            'for u in ' + SAM_UNITS + '; do ' +
            'if systemctl is-failed --quiet "$u"; then ' +
            'echo "$u"; systemctl reset-failed "$u"; systemctl start --no-block "$u"; ' +
            'fi; done; ' + samrescan.RESUBSCRIBE_HDMI_INPUTS + '; ' +
            'elif command -v initctl >/dev/null 2>&1; then ' +
            'initctl restart eim >/dev/null 2>&1 && echo "eim" || true; ' +
            'fi';
  execFn('/bin/sh', ['-c', cmd], { timeout: 6000 }, function (err, out) {
    var started = String(out || '').trim();
    if (started) console.log('apps: started again after sam restarted: ' + started.split(/\s+/).join(', '));
    cb();
  });
}

var SAM_SETTLE_POLL_MS = 500;
var SAM_SETTLE_POLLS = 24;

/*
 * sam updates asynchronously after a nudge or block-and-release: wait until
 * listLaunchPoints settles (same three reads running, or after 12 s) before
 * answering the caller.
 */
function waitForSam(cb) {
  if (!lunaFn) return cb();
  var polls = 0, last = null, same = 0;
  (function poll() {
    polls++;
    lunaFn('com.webos.applicationManager/listLaunchPoints', {}, function (r) {
      var lps = r && r.returnValue !== false && (r.launchPoints || r.apps);
      var sig = Array.isArray(lps) && lps.length
        ? lps.map(function (a) { return a.launchPointId || a.id; }).sort().join(',') : null;
      same = sig && sig === last ? same + 1 : 0;
      last = sig;
      if (same >= 2 || polls >= SAM_SETTLE_POLLS) return cb();
      setTimeout(poll, SAM_SETTLE_POLL_MS);
    });
  })();
}

/*
 * Several rescan requests in quick succession share one run: callers that ask
 * while one is running wait for a single next run, and all are answered when it
 * is done.
 */
var samRestartRunning = false;
// Each waiting caller as { cb, expect }; see restartSam.
var samRestartWaiting = [];
var samRestartedThisRun = false;
var FROM_HBC_FILE = '/var/lib/tvweb/.from-homebrew-channel';

/*
 * Once sam has been restarted, the home launcher stops taking in new launch
 * points: on a B8 (webOS 4.4.3) an app installed afterwards was in
 * listLaunchPoints but not on the ribbon until sam was restarted again. The
 * boot hook restarts sam when tile hiding is on with apps hidden (except on a
 * Homebrew Channel install), and the server does on each hide and unhide.
 */
function launcherNeedsRestart() {
  if (samRestartedThisRun) return true;
  if (launchPointHiding() || launchPointUpdateHiding()) return false;
  if (fs.existsSync(FROM_HBC_FILE)) return false;
  return isTileHidingEnabled() && Object.keys(readHiddenAppsList()).length > 0;
}

/** After an install or uninstall: restarts sam if the launcher would otherwise miss the change. cb(restarted). */
function refreshLauncher(cb) {
  cb = cb || function () {};
  if (!launcherNeedsRestart() || !tileHidingAllowed()) return cb(false);
  console.log('apps: refreshing sam so the home screen updates');
  restartSamShared(cb);
}

function restartSamShared(cb, expect) {
  samRestartWaiting.push({ cb: cb, expect: expect });
  if (samRestartRunning) return;
  samRestartRunning = true;
  (function run() {
    var batch = samRestartWaiting.splice(0, samRestartWaiting.length);
    var merged = null;
    batch.forEach(function (w) {
      if (!w.expect) return;
      merged = merged || {};
      for (var id in w.expect) merged[id] = w.expect[id];
    });
    restartSam(function (restarted) {
      batch.forEach(function (w) { if (w.cb) w.cb(restarted); });
      if (samRestartWaiting.length) return run();
      samRestartRunning = false;
    }, merged);
  })();
}

/*
 * done(true) once sam reports each app's visibility as expect has it
 * ({ appId: visible }). An app with no visible key is visible.
 */
function visibilityCheck(expect) {
  var ids = Object.keys(expect);
  return function (done) {
    var i = 0;
    (function next() {
      if (i >= ids.length) return done(true);
      var id = ids[i++];
      lunaFn('com.webos.applicationManager/getAppInfo', { id: id }, function (r) {
        var info = r && r.appInfo;
        if (!info) return done(false);
        if ((info.visible !== false) !== expect[id]) return done(false);
        next();
      });
    })();
  };
}

function rescanApps(expect, cb) {
  if (!lunaFn) return cb(false);
  var ids = expect ? Object.keys(expect) : [];
  samrescan.refresh(ids.length > 0 ? visibilityCheck(expect) : null, function (reread) {
    if (!reread) {
      console.log('apps: sam did not read the apps again, and is not restarted (#366)');
      return cb(false);
    }
    console.log('apps: sam read the apps again, without a restart');
    waitForSam(function () { cb(true); });
  });
}

/*
 * How this TV's sam is made to read the apps again: the configd nudge (webOS 7
 * and 9), or, where it has none (webOS 3 to 6), a restart. A restart is kept
 * for tile hiding there because it is the only way, and owners using LG's
 * launcher hide tiles with it. sam is never restarted where it has the schema
 * for blockSystemApp (from webOS 8), nor by Glasshouse Home (#366, #1315): a
 * change it does not take there is undone.
 */
function rescanMethod(cb) {
  if (samrescan.canRereadApp()) return cb('nudge');
  samrescan.canNudge(function (has) { cb(has ? 'nudge' : 'restart'); });
}

function restartSam(cb, expect) {
  cb = cb || function () {};
  if (!tileHidingAllowed()) {
    console.log('apps: sam not rescanned - tile hiding is disabled in configuration (#366)');
    return cb(false);
  }
  if (!lunaFn) return restartSamNow(cb);
  rescanMethod(function (how) {
    if (how === 'restart') return restartSamNow(cb);
    rescanApps(expect, cb);
  });
}

function restartSamNow(cb) {
  function executeRestart(savedAppId) {
    /*
     * systemd rate-limits on-failure restarts - StartLimitBurst=5 inside
     * StartLimitIntervalSec=10s on webOS 5 and webOS 9 TVs. Hiding a run of
     * tiles restarts sam once each, so from the sixth restart on systemd refuses
     * and leaves the unit failed: no home screen, and the next launch lands on
     * the last input. Clearing the counter first makes each kill look like the
     * first. The units that require sam restart with it and have the same
     * limit - on a C2, eim (the inputs), homelaunchpoints and criu - so theirs
     * are cleared too: a quick run of hides left eim failed and the TV with no
     * HDMI inputs until it was started by hand.
     */
    var cmd = 'if command -v systemctl >/dev/null 2>&1; then ' +
              'systemctl reset-failed ' + SAM_UNITS + ' >/dev/null 2>&1 || true; ' +
              'killall -9 LunaExecutable >/dev/null 2>&1 || true; ' +
              'systemctl kill -s 9 sam.service >/dev/null 2>&1 || systemctl restart --no-block sam >/dev/null 2>&1 || true; ' +
              'elif command -v initctl >/dev/null 2>&1; then ' +
              'initctl restart sam >/dev/null 2>&1 || pkill -9 -x sam >/dev/null 2>&1 || true; ' +
              'else ' +
              'pkill -9 -x sam >/dev/null 2>&1 || true; ' +
              'fi';
    samRestartedThisRun = true;
    execFn('/bin/sh', ['-c', cmd], { timeout: 6000 }, function (err) {
      if (err) console.error('apps: restartSam error: ' + err.message);
      waitForSam(function () { startFailedDependents(function () { restoreApp(err); }); });
    });

    function restoreApp(err) {
      if (savedAppId && savedAppId !== 'com.webos.app.home' && savedAppId !== 'com.webos.app.screensaver' && lunaFn) {
        if (!samrescan.hasHdmiSignal(savedAppId)) {
          if (cb) cb(!err);
          return;
        }
        var attempts = 0;
        function tryRestore() {
          attempts++;
          lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (resp) {
            if (resp && resp.returnValue) {
              lunaFn('com.webos.applicationManager/launch', { id: savedAppId }, function () {
                if (cb) cb(!err);
              });
            } else if (attempts < 10) {
              setTimeout(tryRestore, 200);
            } else {
              if (cb) cb(!err);
            }
          });
        }
        setTimeout(tryRestore, 300);
      } else {
        if (cb) cb(!err);
      }
    }
  }

  if (lunaFn) {
    lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
      var savedAppId = (fg && fg.returnValue && fg.appId) ? fg.appId : null;
      executeRestart(savedAppId);
    });
  } else {
    executeRestart(null);
  }
}

function isMounted(filePath, cb) {
  execFn('/bin/mount', [], { timeout: 4000 }, function (err, stdout) {
    if (err) return cb(false);
    var pat = ' ' + filePath + ' ';
    cb(String(stdout || '').indexOf(pat) !== -1);
  });
}

function umountFile(filePath, cb) {
  execFn('/bin/umount', ['-l', filePath], { timeout: 4000 }, function () {
    if (cb) cb();
  });
}

function unmountAllForApp(appId, cb) {
  var tgts = findAllAppinfoPaths(appId);
  var i = 0;
  var next = function () {
    if (i >= tgts.length) {
      if (cb) cb();
      return;
    }
    var tgt = tgts[i++];
    var appDir = path.dirname(tgt);
    umountFile(tgt, function () {
      umountFile(appDir, function () {
        umountFile(tgt, function () {
          next();
        });
      });
    });
  };
  next();
}

/**
 * Resolves an icon file path on disk for an app.
 */
function getIconPath(appId, cb) {
  if (!appId || typeof appId !== 'string') return cb(null);

  // Check developer or cryptofs apps first
  var devAppPath = path.join('/media/developer/apps/usr/palm/applications', appId);
  var cryptoAppPath = path.join('/media/cryptofs/apps/usr/palm/applications', appId);
  var appDir = null;

  if (fs.existsSync(devAppPath)) appDir = devAppPath;
  else if (fs.existsSync(cryptoAppPath)) appDir = cryptoAppPath;
  else appDir = findAppDir(appId);

  /*
   * Glasshouse's own TV app, which the dashboards show beside its IPTV guide
   * and bars: a Homebrew Channel install has it under another id, and the
   * owner can remove it, so its icon comes from the server's own copy.
   */
  if (!appDir) return cb(LAUNCHER_APP_IDS.indexOf(appId) !== -1 && fs.existsSync(OWN_ICON) ? OWN_ICON : null);

  var appinfoPath = path.join(appDir, 'appinfo.json');
  fs.readFile(appinfoPath, 'utf8', function (err, raw) {
    if (err || !raw) return cb(null);
    try {
      var info = JSON.parse(raw);
      var iconRel = info.largeIcon || info.icon || 'icon.png';
      // Strip leading $ if present (Enact convention)
      if (iconRel.charAt(0) === '$') iconRel = iconRel.slice(1);
      var basePath = info.sysAssetsBasePath ? path.join(appDir, info.sysAssetsBasePath) : appDir;
      var candidates = [
        path.join(basePath, iconRel),
        path.join(basePath, 'hd1080', iconRel),
        path.join(basePath, 'hd720', iconRel),
        path.join(appDir, iconRel),
        path.join(appDir, 'hd1080', iconRel),
        path.join(appDir, 'icon.png'),
        path.join(appDir, 'assets', 'icon.png')
      ];
      return cb(firstFileInside(appDir, candidates));
    } catch (e) {}
    cb(null);
  });
}

/*
 * The first of the paths that is a file inside dir once symlinks are
 * followed, or null. The icon's path comes from the app's own appinfo.json,
 * and the icons are served unauthenticated to the LAN with iconServer on, so
 * an "icon" of "../../../var/lib/tvweb/config.json" must not be read.
 */
function firstFileInside(dir, paths) {
  var root;
  try { root = fs.realpathSync(dir); } catch (e) { return null; }
  for (var i = 0; i < paths.length; i++) {
    try {
      var real = fs.realpathSync(paths[i]);
      if (real.indexOf(root + path.sep) === 0 && fs.statSync(real).isFile()) return real;
    } catch (e) {}
  }
  return null;
}

var dirSizeCache = {};
var DIR_SIZE_CACHE_MS = 60000;

function dirSize(dir, depth) {
  if (!dir || typeof dir !== 'string') return 0;
  var now = Date.now();
  if (depth === undefined) {
    if (dirSizeCache[dir] && (now - dirSizeCache[dir].time < DIR_SIZE_CACHE_MS)) {
      return dirSizeCache[dir].size;
    }
    depth = 0;
  }
  if (depth > 8) return 0;
  var total = 0;
  try {
    var entries = fs.readdirSync(dir);
    for (var i = 0; i < entries.length; i++) {
      var p = path.join(dir, entries[i]);
      try {
        var stat = fs.lstatSync(p);
        if (stat.isDirectory()) {
          total += dirSize(p, depth + 1);
        } else if (stat.isFile()) {
          total += stat.size;
        }
      } catch (e1) {}
    }
  } catch (e2) {}
  if (depth === 0) {
    dirSizeCache[dir] = { size: total, time: now };
  }
  return total;
}

/**
 * Enumerates all installed removable apps and non-removable built-in system tiles.
 */
function getApps(cb) {
  var hiddenMap = readHiddenAppsList();

  if (!lunaFn) {
    return cb({
      ok: false,
      error: 'luna bus not available',
      installed: [],
      systemTiles: [],
      running: [],
      hiddenCount: Object.keys(hiddenMap).length,
      writable: false
    });
  }

  lunaFn('com.webos.applicationManager/listApps', {}, function (appsRes) {
    var rawApps = (appsRes && (appsRes.apps || appsRes.launchPoints)) || [];

    // Only the original listApps result has the visibility and titles used
    // by the other Apps sections. Launch points may rename or omit apps.
    var snapshot = appsRes && appsRes.returnValue !== false && Array.isArray(appsRes.apps) &&
                   appsRes.apps.length ? appsRes.apps : null;
    lunaFn('com.webos.applicationManager/listLaunchPoints', {}, function (lpRes) {
      var rawLps = (lpRes && (lpRes.launchPoints || lpRes.apps)) || [];

      var appMap = {};
      var i, a, id;

      // Index all applications from listApps
      for (i = 0; i < rawApps.length; i++) {
        a = rawApps[i];
        if (a && a.id) {
          appMap[a.id] = {
            id: a.id,
            title: a.title || a.id,
            version: a.version || '',
            vendor: a.vendor || '',
            folderPath: a.folderPath || '',
            systemApp: !!a.systemApp,
            removable: !!a.removable,
            icon: a.largeIcon || a.icon || '',
            size: (typeof a.appsize === 'number' && a.appsize > 0) ? a.appsize
                : (typeof a.installedSize === 'number' && a.installedSize > 0) ? a.installedSize
                : null
          };
        }
      }

      // Merge / supplement with listLaunchPoints
      var lpMap = {};
      var lpHiddenMap = {};
      /** @type {any[]} */
      var savedPages = [];
      var originals = readPageTitles();
      for (i = 0; i < rawLps.length; i++) {
        a = rawLps[i];
        /*
         * A web page saved to the home screen is a bookmark tile of a
         * browser's. Merged by app id it would rename the browser after the
         * page and hide every page but one, so each is listed on its own.
         * Other apps have bookmark tiles too (AirPlay's only tile, an HDMI
         * input given a name) and stay with their app.
         */
        if (browsers.isSavedPage(a)) {
          savedPages.push({
            launchPointId: a.launchPointId,
            title: a.title || '',
            appId: a.id,
            address: (a.params && (a.params.target || a.params.url)) || '',
            renamed: originals.hasOwnProperty(a.launchPointId)
          });
          continue;
        }
        if (a && a.id) {
          lpMap[a.id] = true;
          if (a.hidden === false || a.hidden === undefined) lpHiddenMap[a.id] = false;
          else if (a.hidden === true && lpHiddenMap[a.id] !== false) lpHiddenMap[a.id] = true;
          if (!appMap[a.id]) {
            appMap[a.id] = {
              id: a.id,
              title: a.title || a.id,
              version: a.version || '',
              vendor: a.vendor || '',
              folderPath: '',
              systemApp: !!a.systemApp,
              removable: a.removable !== false,
              icon: a.largeIcon || a.icon || ''
            };
          } else {
            if (a.title) appMap[a.id].title = a.title;
            if (a.icon && !appMap[a.id].icon) appMap[a.id].icon = a.icon;
            if (a.largeIcon && !appMap[a.id].icon) appMap[a.id].icon = a.largeIcon;
            if (a.removable !== undefined) appMap[a.id].removable = a.removable;
            if (a.systemApp !== undefined) appMap[a.id].systemApp = a.systemApp;
            if (typeof a.appsize === 'number' && a.appsize > 0 && !appMap[a.id].size) {
              appMap[a.id].size = a.appsize;
            }
          }
        }
      }

      var installed = [];
      var systemTiles = [];

      var allIds = Object.keys(appMap);
      for (i = 0; i < allIds.length; i++) {
        id = allIds[i];
        var item = appMap[id];
        if (isProtected(id)) continue;

        var isDev = item.folderPath.indexOf('/media/developer') === 0;
        var isCrypto = item.folderPath.indexOf('/media/cryptofs') === 0;
        var isBuiltIn = item.folderPath.indexOf('/usr/palm') === 0 ||
                        item.folderPath.indexOf('/mnt/otncabi') === 0 ||
                        item.folderPath.indexOf('/mnt/otycabi') === 0 ||
                        item.folderPath.indexOf('/media/system') === 0 ||
                        (!isDev && !isCrypto && findAppinfoPath(id) !== null);

        if (!isBuiltIn && (item.removable || isDev || isCrypto)) {
          var size = item.size || null;
          if (!size && item.folderPath) {
            var dsz = dirSize(item.folderPath);
            if (dsz > 0) size = dsz;
          }
          // Removable user or store app
          installed.push({
            id: item.id,
            title: item.title,
            version: item.version,
            vendor: item.vendor,
            iconUrl: '/api/apps/icon?id=' + encodeURIComponent(item.id),
            removable: true,
            folderPath: item.folderPath,
            size: size
          });
        } else if ((lpMap[item.id] || hiddenMap[item.id]) && (item.systemApp || isBuiltIn)) {
          // On webOS 11, LG marks its own internal system launch points hidden:true;
          // skip those unless Glasshouse hid them itself.
          if (launchPointUpdateHiding() && lpHiddenMap[item.id] && !hiddenMap[item.id]) continue;
          // System built-in tile on home screen ribbon (or currently hidden from it)
          systemTiles.push({
            id: item.id,
            title: item.title,
            iconUrl: '/api/apps/icon?id=' + encodeURIComponent(item.id),
            hidden: !!hiddenMap[item.id],
            systemApp: true,
            removable: false
          });
        }
      }

      // Ensure any app recorded in hiddenMap is present in systemTiles even if SAM omitted it
      var hiddenKeys = Object.keys(hiddenMap);
      for (i = 0; i < hiddenKeys.length; i++) {
        var hid = hiddenKeys[i];
        var found = false;
        for (var j = 0; j < systemTiles.length; j++) {
          if (systemTiles[j].id === hid) { found = true; break; }
        }
        if (!found && !isProtected(hid)) {
          var appinfoFile = findAppinfoPath(hid);
          var title = hid;
          if (appinfoFile) {
            try {
              var parsed = JSON.parse(fs.readFileSync(appinfoFile, 'utf8'));
              if (parsed.title) title = parsed.title;
            } catch (e) {}
          }
          systemTiles.push({
            id: hid,
            title: title,
            iconUrl: '/api/apps/icon?id=' + encodeURIComponent(hid),
            hidden: true,
            systemApp: true,
            removable: false
          });
        }
      }

      installed.sort(function (x, y) { return String(x.title || '').localeCompare(String(y.title || '')); });
      systemTiles.sort(function (x, y) { return String(x.title || '').localeCompare(String(y.title || '')); });

      // Where sam can be nudged, hidden tiles come back at boot without a sam
      // restart, so the brief blank screen the restart causes does not happen.
      collectRunningApps(appMap, function (running) {
        samrescan.canNudge(function (nudge) {
          cb({
            ok: true,
            installed: installed,
            systemTiles: systemTiles,
            running: running,
            savedPages: savedPages,
            pageBrowsers: browsers.PAGE_BROWSERS.filter(function (b) { return appMap[b]; }).map(function (b) {
              return { id: b, title: appMap[b].title };
            }),
            pageBrowser: browsers.chosen(configObj),
            hiddenCount: Object.keys(hiddenMap).length,
            tileHidingEnabled: isTileHidingEnabled(),
            tileHidingNudge: (nudge || samrescan.canRereadApp() || launchPointUpdateHiding()) ? true : nudge,
            writable: !!(configObj && configObj.allowControl)
          }, snapshot);
        });
      });
    });
  });
}

/** Reads a process's resident memory in MB from procfs, rounded up to at least 1 MB. */
function pidRssMb(pid) {
  if (!pid) return null;
  try {
    var status = fs.readFileSync(path.join(procRoot, String(pid), 'status'), 'utf8');
    var m = /^VmRSS:\s*(\d+)\s*kB/m.exec(status);
    if (!m) return null;
    var kb = parseInt(m[1], 10);
    return kb > 0 ? Math.max(1, Math.round(kb / 1024)) : null;
  } catch (e) {
    return null;
  }
}

function isKillableRunningEntry(entry) {
  if (!entry || !entry.id || RUNNING_INTERNAL.test(entry.id)) return false;
  if (entry.defaultWindowType && entry.defaultWindowType !== 'card') return false;
  return true;
}

/** Collects user-facing card apps currently running in memory along with RSS MB and foreground flag. */
function collectRunningApps(appMap, cb) {
  if (!lunaFn) return cb([]);
  var runRes = null;
  var fgRes = null;
  var pending = 2;
  function finish() {
    if (--pending > 0) return;
    var fgId = (fgRes && fgRes.appId) || '';
    var list = (runRes && runRes.running) || [];
    var seen = {};
    /** @type {any[]} */
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!isKillableRunningEntry(r) || seen[r.id]) continue;
      seen[r.id] = true;
      var pidStr = String(r.webprocessid || r.processid || '').trim();
      var pid = /^\d+$/.test(pidStr) ? parseInt(pidStr, 10) : null;
      var title = (appMap && appMap[r.id] && appMap[r.id].title) || r.title || r.id;
      out.push({
        id: r.id,
        title: title,
        appType: r.appType || '',
        pid: pid,
        mb: pid ? pidRssMb(pid) : null,
        foreground: r.id === fgId,
        iconUrl: '/api/apps/icon?id=' + encodeURIComponent(r.id)
      });
    }
    out.sort(function (x, y) {
      if (x.foreground !== y.foreground) return x.foreground ? -1 : 1;
      var mbDiff = (y.mb || 0) - (x.mb || 0);
      if (mbDiff !== 0) return mbDiff;
      return String(x.title || '').localeCompare(String(y.title || ''));
    });
    cb(out);
  }
  lunaFn('com.webos.applicationManager/running', {}, function (res) { runRes = res; finish(); });
  lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (res) { fgRes = res; finish(); });
}

function stopRunningEntry(entry, cb) {
  var method = entry.appType === 'web'
    ? 'com.palm.webappmanager/killApp'
    : 'com.webos.applicationManager/closeByAppId';
  var payload = entry.appType === 'web' ? { appId: entry.id } : { id: entry.id };
  lunaFn(method, payload, cb);
}

function waitUntilClosed(targetIds, pollsLeft, cb) {
  if (pollsLeft <= 0 || !targetIds.length) return cb();
  lunaFn('com.webos.applicationManager/running', {}, function (res) {
    var list = (res && res.running) || [];
    var alive = {};
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id) alive[list[i].id] = true;
    }
    var remaining = false;
    for (var j = 0; j < targetIds.length; j++) {
      if (alive[targetIds[j]]) { remaining = true; break; }
    }
    if (!remaining || pollsLeft <= 1) return cb();
    setTimeout(function () {
      waitUntilClosed(targetIds, pollsLeft - 1, cb);
    }, closeWaitMs);
  });
}

/** Stops one running app ({ id }) or all running apps ({ all: true }) and waits for SAM to drop them. */
function closeRunningApp(opts, cb) {
  if (!configObj || !configObj.allowControl) {
    return cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
  }
  if (!lunaFn) {
    return cb({ ok: false, error: 'luna bus not available' });
  }
  opts = opts || {};
  var closeAll = opts.all === true;
  var targetId = typeof opts === 'string' ? opts : opts.id;
  if (!closeAll) {
    if (!targetId || typeof targetId !== 'string' || !/^[a-zA-Z0-9_.-]+$/.test(targetId)) {
      return cb({ ok: false, error: 'Invalid app ID format' });
    }
    if (RUNNING_INTERNAL.test(targetId)) {
      return cb({ ok: false, error: 'Cannot close a core system app' });
    }
  }
  lunaFn('com.webos.applicationManager/running', {}, function (runRes) {
    var list = (runRes && runRes.running) || [];
    var seen = {};
    /** @type {any[]} */
    var targets = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!isKillableRunningEntry(r) || seen[r.id]) continue;
      if (!closeAll && r.id !== targetId) continue;
      seen[r.id] = true;
      targets.push(r);
    }
    if (!targets.length) {
      return cb({ ok: true, closed: [] });
    }
    var pending = targets.length;
    var closedIds = targets.map(function (t) { return t.id; });
    var closeErr = null;
    for (var j = 0; j < targets.length; j++) {
      stopRunningEntry(targets[j], function (res) {
        if (!closeAll && res && res.returnValue === false && res.errorText && !closeErr) {
          closeErr = res.errorText;
        }
        if (--pending === 0) {
          if (closeErr) return cb({ ok: false, error: closeErr });
          waitUntilClosed(closedIds, CLOSE_POLLS, function () {
            cb({ ok: true, closed: closedIds });
          });
        }
      });
    }
  });
}

/**
 * Hides a built-in system tile by staging visible:false and bind-mounting.
 */
function hideTile(appId, cb) {
  if (!configObj || !configObj.allowControl) {
    return cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
  }
  if (!appId || typeof appId !== 'string' || !/^[a-zA-Z0-9_.-]+$/.test(appId)) {
    return cb({ ok: false, error: 'Invalid app ID format' });
  }
  if (isProtected(appId)) {
    return cb({ ok: false, error: msg('srv.apps.protectedHide', 'Protected core system app cannot be hidden') });
  }
  if (!tileHidingAllowed()) return cb({ ok: false, error: TILES_HELD_ERROR });
  if (launchPointHiding()) return hideByLaunchPoint(appId, cb);
  if (launchPointUpdateHiding()) return hideByLaunchPointUpdate(appId, cb);

  var tgts = findAllAppinfoPaths(appId);
  if (tgts.length === 0) {
    return cb({ ok: false, error: 'appinfo.json not found for ' + appId });
  }

  unmountAllForApp(appId, function () {
    var stock;
    try {
      stock = JSON.parse(fs.readFileSync(tgts[0], 'utf8'));
    } catch (e) {
      return cb({ ok: false, error: 'Failed to read stock appinfo: ' + e.message });
    }

    stock.visible = false;
    mkdirp(OVERRIDE_DIR);
    var ovr = path.join(OVERRIDE_DIR, appId + '.json');
    try {
      fs.writeFileSync(ovr, JSON.stringify(stock, null, 2));
    } catch (e) {
      return cb({ ok: false, error: 'Failed to write override appinfo: ' + e.message });
    }

    var wasEnabled = isTileHidingEnabled();
    var i = 0;
    var mountErrors = [];
    var mountNext = function () {
      if (i >= tgts.length) {
        if (mountErrors.length === tgts.length) {
          return cb({ ok: false, error: 'Bind mount failed: ' + mountErrors.join('; ') });
        }

        var hiddenMap = readHiddenAppsList();
        hiddenMap[appId] = true;
        writeHiddenAppsList(hiddenMap);
        try {
          mkdirp(path.dirname(TILE_HIDING_FLAG_FILE));
          fs.writeFileSync(TILE_HIDING_FLAG_FILE, '1\n', 'utf8');
        } catch (e) {}

        var expect = {};
        expect[appId] = false;
        return restartSamShared(function (rescanned) {
          if (!rescanned) {
            return unmountAllForApp(appId, function () {
              unlinkQuiet(ovr);
              var currentMap = readHiddenAppsList();
              delete currentMap[appId];
              writeHiddenAppsList(currentMap);
              try {
                if (!wasEnabled) fs.writeFileSync(TILE_HIDING_FLAG_FILE, '0\n', 'utf8');
              } catch (e) {}
              cb({
                ok: false,
                id: appId,
                hidden: false,
                error: TILES_NOT_TAKEN_ERROR
              });
            });
          }
          cb({
            ok: true,
            id: appId,
            hidden: true,
            samRestarted: rescanned
          });
        }, expect);
      }

      var tgt = tgts[i++];
      execFn('/bin/mount', ['--bind', ovr, tgt], { timeout: 4000 }, function (mountErr) {
        if (mountErr) mountErrors.push(mountErr.message);
        mountNext();
      });
    };

    mountNext();
  });
}

/**
 * Unhides a previously hidden tile by unmounting the override and asking sam to reread.
 */
function unhideTile(appId, cb) {
  if (!configObj || !configObj.allowControl) {
    return cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
  }
  if (!appId || typeof appId !== 'string' || !/^[a-zA-Z0-9_.-]+$/.test(appId)) {
    return cb({ ok: false, error: 'Invalid app ID format' });
  }

  if (launchPointHiding() || hiddenByLaunchPoint([appId]).length) return unhideByLaunchPoint([appId], function (r) {
    cb(r.ok ? { ok: true, id: appId, hidden: false, samRestarted: r.samRestarted, afterRestart: r.afterRestart } : r);
  });
  if (launchPointUpdateHiding()) return unhideByLaunchPointUpdate(appId, cb);
  var ovr = path.join(OVERRIDE_DIR, appId + '.json');
  unmountAllForApp(appId, function () {
    unlinkQuiet(ovr);
    var hiddenMap = readHiddenAppsList();
    delete hiddenMap[appId];
    writeHiddenAppsList(hiddenMap);

    var expect = {};
    expect[appId] = true;
    restartSamShared(function (rescanned) {
      cb({
        ok: true,
        id: appId,
        hidden: false,
        samRestarted: rescanned
      });
    }, expect);
  });
}

/**
 * Restores all currently hidden tiles.
 */
function unhideAllTiles(cb) {
  if (!configObj || !configObj.allowControl) {
    return cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
  }
  unhideAllTilesNow(cb);
}

function unhideAllTilesNow(cb) {
  var hiddenMap = readHiddenAppsList();
  var allIds = Object.keys(hiddenMap);
  var ids = allIds.slice();
  var launchIds = hiddenByLaunchPoint(allIds);
  if (launchPointHiding() || (launchIds.length && launchIds.length === allIds.length)) {
    return unhideByLaunchPoint(launchIds, function (r) {
      if (!r.ok) return cb(r);
      writeHiddenAppsList({});
      cb({ ok: true, restoredCount: r.restored, samRestarted: r.samRestarted, afterRestart: r.afterRestart });
    });
  }
  if (launchPointUpdateHiding()) {
    return setLaunchPointsHidden(allIds, false, function (r) {
      // A tile the TV refused stays hidden there, so it stays listed to be restored again.
      var kept = {};
      r.failed.forEach(function (id) { kept[id] = hiddenMap[id]; });
      writeHiddenAppsList(kept);
      if (r.failed.length) {
        return cb({ ok: false, error: r.error, restoredCount: r.count, keptCount: r.failed.length, samRestarted: false, afterRestart: false });
      }
      cb({ ok: true, restoredCount: r.count, samRestarted: false, afterRestart: false });
    });
  }

  // Some hidden each way: one restart of sam reads both.
  try { if (launchIds.length) forgetLaunchPoints(launchIds); } catch (e) {
    return cb({ ok: false, error: 'could not update ' + deletedSystemAppsFile + ': ' + e.message });
  }
  var unmountAllRemaining = function () {
    if (ids.length === 0) {
      writeHiddenAppsList({});
      if (!allIds.length) {
        return cb({ ok: true, restoredCount: 0, samRestarted: false });
      }
      return restartSam(function (rescanned) {
        cb({ ok: true, restoredCount: allIds.length, samRestarted: rescanned, afterRestart: launchIds.length > 0 && !rescanned });
      }, visibleAs(allIds, true));
    }

    var curId = ids.shift();
    var ovr = path.join(OVERRIDE_DIR, curId + '.json');
    unmountAllForApp(curId, function () {
      unlinkQuiet(ovr);
      unmountAllRemaining();
    });
  };

  unmountAllRemaining();
}

// Restores LG's persistent launch-point flags before the server state is removed.
function restoreTilesForUninstall(cb) {
  cb = cb || function () {};
  unhideAllTilesNow(function (r) {
    if (!r || !r.ok) return cb(r || { ok: false, error: 'unknown error' });
    try {
      mkdirp(path.dirname(TILE_HIDING_FLAG_FILE));
      fs.writeFileSync(TILE_HIDING_FLAG_FILE, '0\n', 'utf8');
    } catch (e) {
      return cb({ ok: false, error: 'could not disable tile hiding: ' + e.message });
    }
    cb(r);
  });
}

/**
 * Uninstalls a removable user or store app via Luna appInstallService.
 */
function readPageTitles() {
  return readJson(PAGE_TITLES_FILE, null) || {};
}

/*
 * A name the browser could reach: a domain ending in letters (bbc.co.uk), an
 * IPv4 address (a device on the network) or localhost. "12345" parses as a
 * host but is none of these.
 */
function isWebHost(host) {
  var h = String(host).toLowerCase();
  if (h === 'localhost') return true;
  var ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ip) return ip.slice(1).every(function (n) { return +n <= 255; });
  return /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(h);
}

/*
 * The address a saved page opens, with https:// assumed when none is given.
 * Only http(s): anything else would be handed to the browser as written, and
 * the dashboard is reachable by everyone on the network.
 */
function pageUrl(address) {
  var url = String(address || '').trim();
  if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
  var m = /^https?:\/\/([^\/?#:\s]+)(:\d{1,5})?([\/?#][^\s]*)?$/i.exec(url);
  if (!m || !isWebHost(m[1])) return null;
  return { url: url, host: m[1].replace(/^www\./i, '') };
}

var BAD_ADDRESS = 'enter a web address, such as bbc.co.uk';

function findSavedPage(lpId, cb) {
  lunaFn('com.webos.applicationManager/listLaunchPoints', {}, function (r) {
    var lps = (r && r.launchPoints) || [];
    for (var i = 0; i < lps.length; i++) {
      if (lps[i].launchPointId === lpId && browsers.isSavedPage(lps[i])) return cb(lps[i]);
    }
    cb(null);
  });
}

/*
 * The tile keeps its id and its place on the home screen: updateLaunchPoint
 * takes a new title and a new address alike. An empty name puts back the title
 * the browser gave the page. An address left out is kept as it is.
 */
function editSavedPage(launchPointId, title, address, cb) {
  if (!configObj || !configObj.allowControl) {
    return cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
  }
  var lpId = String(launchPointId || '');
  var name = String(title == null ? '' : title).replace(/\s+/g, ' ').trim();
  if (!lpId) return cb({ ok: false, error: 'missing page' });
  if (name.length > 60) return cb({ ok: false, error: msg('srv.apps.nameTooLong', 'names are limited to 60 characters') });
  var target = null;
  if (address != null && String(address).trim()) {
    target = pageUrl(address);
    if (!target) return cb({ ok: false, error: BAD_ADDRESS });
  }

  findSavedPage(lpId, function (lp) {
    if (!lp) return cb({ ok: false, error: msg('srv.apps.pageGone', 'that saved page is no longer on the TV') });
    var originals = readPageTitles();
    if (!name) {
      name = originals.hasOwnProperty(lpId) ? originals[lpId] : lp.title;
      delete originals[lpId];
    } else if (name !== lp.title && !originals.hasOwnProperty(lpId)) {
      originals[lpId] = lp.title;
    }
    var change = { launchPointId: lpId, title: name };
    if (target) {
      var params = {};
      for (var k in (lp.params || {})) params[k] = lp.params[k];
      params.target = target.url;
      change.params = params;
    }
    lunaFn('com.webos.applicationManager/updateLaunchPoint', change, function (u) {
      if (!u || u.returnValue !== true) return cb({ ok: false, error: msg('srv.tvRefused', 'the TV would not change it') });
      try { fs.writeFileSync(PAGE_TITLES_FILE, JSON.stringify(originals), 'utf8'); } catch (e) {}
      cb({ ok: true, title: name, address: target ? target.url : undefined });
    });
  });
}

/*
 * The same tile the browser makes when a page is saved from it.
 */
function addSavedPage(address, title, cb) {
  if (!configObj || !configObj.allowControl) {
    return cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
  }
  var target = pageUrl(address);
  if (!target) return cb({ ok: false, error: BAD_ADDRESS });
  var name = String(title == null ? '' : title).replace(/\s+/g, ' ').trim() || target.host;
  if (name.length > 60) return cb({ ok: false, error: msg('srv.apps.nameTooLong', 'names are limited to 60 characters') });
  lunaFn('com.webos.applicationManager/addLaunchPoint',
         { id: browsers.LG_BROWSER, title: name, params: { target: target.url } }, function (r) {
    if (!r || r.returnValue !== true) return cb({ ok: false, error: msg('srv.apps.addRefused', 'the TV would not add it') });
    cb({ ok: true, launchPointId: r.launchPointId, title: name });
  });
}

/*
 * Takes the tile off the home screen, as the TV's own remove does: the browser
 * and anything else installed are untouched, and no app is opened or closed.
 */
function removeSavedPage(launchPointId, cb) {
  if (!configObj || !configObj.allowControl) {
    return cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
  }
  var lpId = String(launchPointId || '');
  if (!lpId) return cb({ ok: false, error: 'missing page' });
  findSavedPage(lpId, function (lp) {
    if (!lp) return cb({ ok: false, error: msg('srv.apps.pageGone', 'that saved page is no longer on the TV') });
    lunaFn('com.webos.applicationManager/removeLaunchPoint', { launchPointId: lpId }, function (x) {
      if (!x || x.returnValue !== true) return cb({ ok: false, error: msg('srv.apps.removeRefused', 'the TV would not remove it') });
      var originals = readPageTitles();
      if (originals.hasOwnProperty(lpId)) {
        delete originals[lpId];
        try { fs.writeFileSync(PAGE_TITLES_FILE, JSON.stringify(originals), 'utf8'); } catch (e) {}
      }
      cb({ ok: true });
    });
  });
}

function uninstallApp(appId, cb) {
  if (!configObj || !configObj.allowControl) {
    return cb({ ok: false, error: msg('srv.controlsOff.apps', 'Control is disabled in server configuration') });
  }
  if (!appId || typeof appId !== 'string' || !/^[a-zA-Z0-9_.-]+$/.test(appId)) {
    return cb({ ok: false, error: 'Invalid app ID format' });
  }
  if (isProtected(appId)) {
    return cb({ ok: false, error: msg('srv.apps.protectedUninstall', 'Protected core application cannot be uninstalled') });
  }
  if (!lunaFn) {
    return cb({ ok: false, error: 'Luna service not available' });
  }

  // Close the app and any screensaver overlay before removing its files. The
  // mount is left alone when it is ours: the app going may not be the one in use.
  lunaFn('com.webos.applicationManager/closeByAppId', { id: appId }, function () {});
  if (/screensaver/i.test(appId) && screensavers.detectExternal().active) {
    lunaFn('com.webos.applicationManager/closeByAppId', { id: 'com.webos.app.screensaver' }, function () {});
    screensavers.unmountScreensaver();
  }

  // Under the copy just removed can be the one LG built into the TV, which stays:
  // webOS 2 has a placeholder of Netflix, Amazon and others that opens the store.
  var builtIn = false;
  var handleSuccess = function () {
    // Wait for the app removal to complete asynchronously in SAM / appInstallService
    var start = Date.now();
    var poll = function () {
      lunaFn('com.webos.applicationManager/listApps', {}, function (res) {
        var stillThere = !res || Object.prototype.toString.call(res.apps) !== '[object Array]';
        var apps = stillThere ? [] : res.apps;
        for (var i = 0; i < apps.length; i++) {
          if (apps[i] && apps[i].id === appId) {
            stillThere = true;
            builtIn = isBuiltInPath(apps[i].folderPath);
            break;
          }
        }
        if (!stillThere || builtIn || (Date.now() - start) >= 15000) {
          // Its screen saver, if it was the one in use, goes with it.
          screensavers.restageScreensaver();
          return refreshLauncher(function () {
            cb(builtIn ? { ok: true, id: appId, builtIn: true } : { ok: true, id: appId });
          });
        }
        setTimeout(poll, 300);
      });
    };
    setTimeout(poll, 300);
  };

  // Attempt standard removal first
  lunaFn('com.webos.appInstallService/remove', { id: appId }, function (res) {
    if (res && res.returnValue) {
      return handleSuccess();
    }

    // Fall back to dev/remove if standard removal failed (e.g. sideloaded developer app)
    lunaFn('com.webos.appInstallService/dev/remove', { id: appId }, function (devRes) {
      if (devRes && devRes.returnValue) {
        return handleSuccess();
      }
      var errMsg = (devRes && devRes.errorText) || (res && res.errorText) || 'Failed to uninstall app';
      cb({ ok: false, error: errMsg, id: appId });
    });
  });
}

/*
 * The TV apps that open the dashboard (the dashboard's own tile and the
 * Homebrew Channel one) are static pages that cannot read config.json, so each
 * carries the port as a `var PORT = n; // tvweb:port` line. An update, a
 * redeploy or a change of "port" leaves that line out of step with the server;
 * rewriting it at every start puts it right in all three cases.
 */
var LAUNCHER_APP_IDS = ['com.tvweb.dashboard', 'io.github.rorygallagher2024.lg-webos-dashboard'];
var LAUNCHER_APP_ROOT = '/media/developer/apps/usr/palm/applications';
var OWN_ICON = path.join(__dirname, '..', 'assets', 'dashboard-app', 'assets', 'icon130.png');
var LAUNCHER_PORT_LINE = /(var PORT = )\d+(;\s*\/\/ tvweb:port)/;

/** Ensures installed launcher apps ask for the size this TV draws apps at (lib/appsize). */
function syncLauncherAppinfo(root) {
  var changed = [];
  root = root || LAUNCHER_APP_ROOT;
  var size = appsize.size();
  for (var i = 0; i < LAUNCHER_APP_IDS.length; i++) {
    var file = path.join(root, LAUNCHER_APP_IDS[i], 'appinfo.json');
    try {
      if (!fs.existsSync(file)) continue;
      var raw = fs.readFileSync(file, 'utf8');
      var parsed = JSON.parse(raw);
      if (parsed && parsed.resolution !== size) {
        parsed.resolution = size;
        fs.writeFileSync(file, JSON.stringify(parsed, null, 2) + '\n');
        changed.push(LAUNCHER_APP_IDS[i]);
        console.log('apps: ' + LAUNCHER_APP_IDS[i] + ' appinfo.json updated with resolution ' + size);
      }
    } catch (e) {
      console.error('apps: could not set resolution in ' + file + ': ' + e.message);
    }
  }
  return changed;
}

/** Returns the ids of the installed launcher pages whose port was changed. */
function syncLauncherPort(port, root) {
  root = root || LAUNCHER_APP_ROOT;
  syncLauncherAppinfo(root);
  var changed = [];
  port = parseInt(port, 10);
  if (!(port >= 1 && port <= 65535)) return changed;
  for (var i = 0; i < LAUNCHER_APP_IDS.length; i++) {
    var file = path.join(root, LAUNCHER_APP_IDS[i], 'index.html');
    try {
      if (!fs.existsSync(file)) continue;
      var html = fs.readFileSync(file, 'utf8');
      var next = html.replace(LAUNCHER_PORT_LINE, '$1' + port + '$2');
      if (next === html) continue;
      fs.writeFileSync(file, next);
      changed.push(LAUNCHER_APP_IDS[i]);
      console.log('apps: ' + LAUNCHER_APP_IDS[i] + ' now opens the dashboard on port ' + port);
    } catch (e) {
      console.error('apps: could not set the port in ' + file + ': ' + e.message);
    }
  }
  return changed;
}

module.exports = {
  init: init,
  syncLauncherPort: syncLauncherPort,
  syncLauncherAppinfo: syncLauncherAppinfo,
  firstFileInside: firstFileInside,
  isProtected: isProtected,
  getApps: getApps,
  isKillableRunningEntry: isKillableRunningEntry,
  closeRunningApp: closeRunningApp,
  getIconPath: getIconPath,
  findAllAppinfoPaths: findAllAppinfoPaths,
  findAppinfoPath: findAppinfoPath,
  APP_BASES: APP_BASES,
  hideTile: hideTile,
  unhideTile: unhideTile,
  unhideAllTiles: unhideAllTiles,
  restoreTilesForUninstall: restoreTilesForUninstall,
  runRestoreTilesCli: runRestoreTilesCli,
  uninstallApp: uninstallApp,
  editSavedPage: editSavedPage,
  removeSavedPage: removeSavedPage,
  addSavedPage: addSavedPage,
  isWebHost: isWebHost,
  restartSam: restartSam,
  restartSamShared: restartSamShared,
  refreshLauncher: refreshLauncher,
  readHiddenAppsList: readHiddenAppsList,
  writeHiddenAppsList: writeHiddenAppsList,
  isTileHidingEnabled: isTileHidingEnabled,
  setTileHidingEnabled: setTileHidingEnabled,
  handOverToHome: handOverToHome,
  tileHidingAllowed: tileHidingAllowed,
  tileHidingExperimental: tileHidingExperimental,
  tileHidingPossible: tileHidingPossible,
  migrateConfig: migrateConfig,
  PROTECTED_APP_IDS: PROTECTED_APP_IDS,
  dirSize: dirSize
};

/**
 * tvwebctl restore-tiles: no server running, so luna, samrescan and version are wired here.
 * @param {any} [opts]
 * @param {function(any): void} [cb]
 */
function runRestoreTilesCli(opts, cb) {
  opts = opts || {};
  var lunaLib = opts.lunaLib || require('./luna');
  var telemetry = opts.telemetry || require('./telemetry');
  var call = lunaLib.call || lunaLib;
  var stateDir = opts.stateDir || path.join(__dirname, '..');
  var cfg = opts.config !== undefined ? opts.config : readJson(path.join(stateDir, 'config.json'), null);
  var version = opts.webosVersion !== undefined ? opts.webosVersion : telemetry.detectWebosVersion();
  samrescan.init({ luna: call, exec: opts.exec });
  init({ luna: call, config: cfg, webosVersion: version, exec: opts.exec, skipStartup: true });
  restoreTilesForUninstall(function (r) {
    if (cb) return cb(r);
    console.log(r.ok ? 'apps: system tiles restored' : 'apps: could not restore system tiles: ' + (r.error || 'unknown error'));
    process.exit(r.ok ? 0 : 1);
  });
}

if (require.main === module && process.argv[2] === '--restore-tiles') {
  runRestoreTilesCli();
}
