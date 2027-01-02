/**
 * lib/addons.js - add-ons: webOS web apps from the community catalog that work
 * with Glasshouse through its HTTP API (docs/development/addons.md).
 *
 * An add-on is one web app, com.tvweb.addon.<id>, in an .ipk the catalog
 * lists with its checksum. It has no services and no native code, so it can
 * never run as root or change Glasshouse's own code. Its addon.json declares
 * the add-on API level it was built for, settings the dashboard draws for it,
 * and actions that open it with { "action": "<id>" } as its parameters, and
 * the permissions it needs (PERMISSIONS), which the owner agrees to before it
 * is installed.
 *
 * What is known of each installed add-on, and its settings, are kept in
 * <stateDir>/addons/<id>/: meta.json and settings.json.
 *
 * Run as `node addons.js --remove-all` (tvwebctl remove-addons), it removes
 * every add-on and its settings, before Glasshouse itself is uninstalled.
 *
 * Strict ES5: runs on node 0.12.
 */

var fs = require('fs');
var path = require('path');
var msg = require('./say').msg;
var util = require('./util');
var settingfields = require('./settingfields');
var power = require('./power');

// The add-on API this Glasshouse serves (docs/development/addon-api.json).
var API_LEVEL = 5;
var APP_PREFIX = 'com.tvweb.addon.';
var ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
var ACTION_RE = /^[a-z][a-z0-9-]{0,31}$/;
var MAX_ACTIONS = 10;
var MAX_INPUT_TILES = 16;

/*
 * What an add-on can ask for beyond the open API. Each is named in its
 * addon.json, shown to the owner, and agreed to before the add-on is
 * installed; a route that needs one asks allowed() first. An add-on naming
 * one this Glasshouse does not know needs a newer Glasshouse.
 *   screen        counts of what is on the screen (scopes)
 *   screenImage   a value for each pixel of a small capture (false colour,
 *                 zebra), which outlines what is on the screen
 *   receiverVolume   read a receiver's level at an owner-supplied address
 *   receiverControl  send the remote's volume and mute keys to that receiver
 *   powerChanges   run in the background on standby or wake
 *   sourceChanges  run in the background on a change of app or input
 *   inputTiles     add virtual input tiles to Home and the Input Bar
 *   messages      what Home Assistant sends this add-on, and no other's
 */
var PERMISSIONS = ['screen', 'screenImage', 'messages', 'sourceChanges', 'powerChanges', 'inputTiles', 'receiverVolume', 'receiverControl'];
var receiverChanged = null;
var receiverSaved = null;

function refreshReceiver() {
  if (!receiverChanged) return;
  var map = installedMap(), targets = [];
  Object.keys(map).forEach(function (id) {
    var m = map[id].manifest;
    if (!m || !m.volumeSource || !Array.isArray(m.permissions) ||
        m.permissions.indexOf('receiverVolume') < 0 || revokedFn(id)) return;
    // Never use a package default for either the address or the opt-in.
    var settings = readSettings(id);
    if (settings.receiverEnabled === true && settings.receiverAddress) {
      var control = m.permissions.indexOf('receiverControl') >= 0 && settings.receiverControlEnabled === true;
      // A saved choice can outlive the version of the add-on that offered it.
      var doubleStep = control && settings.receiverVolumeSteps === '2' && (m.settings || []).some(function (f) {
        return f.key === 'receiverVolumeSteps' && f.type === 'select' && settingfields.value(f, '2');
      });
      targets.push({ id: id, ip: settings.receiverAddress, xml: m.volumeSource,
        control: control ? m.volumeControl : null, steps: doubleStep ? 2 : 1 });
    }
  });
  receiverChanged(targets.length === 1 ? targets[0] : null, function (id) { return !revokedFn(id); });
}

// Messages from Home Assistant (receive), by add-on and name. In memory only.
var MAX_MESSAGE = 16384;
var MAX_NAMES = 5;
var MAX_MINUTES = 1440;
/** @type {Object<string, Object<string, {message: *, at: number, until: number}>>} */
var messages = {};

var lunaFn = null;
var installer = null;
var stateDir = '/var/lib/tvweb';
var clock = Date.now;
// Whether the catalog has revoked an add-on: set by lib/catalog.js.
/** @type {function(string): ({reason: string}|null)} */
var revokedFn = function () { return null; };
var busy = false;
// dev/remove answers before the app is gone: the app list is read again
// until it is, every REMOVE_POLL_MS for up to REMOVE_TRIES times (a C2 took
// most of a second).
var REMOVE_TRIES = 20;
var removePollMs = 500;

function init(opts) {
  opts = opts || {};
  receiverChanged = opts.receiverChanged || null;
  receiverSaved = opts.receiverSaved || null;
  lunaFn = opts.luna || null;
  installer = opts.installer || require('./installer');
  if (opts.stateDir) stateDir = opts.stateDir;
  clock = opts.now || Date.now;
  if (opts.revoked) revokedFn = opts.revoked;
  removePollMs = typeof opts.removePollMs === 'number' ? opts.removePollMs : 500;
  busy = false;
  messages = {};
}

/** @param {function(string): ({reason: string}|null)} fn */
function setRevoked(fn) { revokedFn = fn || function () { return null; }; }

function appId(id) { return APP_PREFIX + id; }
function baseDir() { return path.join(stateDir, 'addons'); }
function dirOf(id) { return path.join(baseDir(), id); }
function validId(id) { return typeof id === 'string' && ID_RE.test(id); }

function rmTree(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory()) {
    fs.readdirSync(p).forEach(function (n) { rmTree(path.join(p, n)); });
    fs.rmdirSync(p);
  } else util.unlinkQuiet(p);
}

/*
 * addon.json, checked: { api, settings, actions }, or { error } saying why it
 * cannot be used. Labels are "Text" or { en, fr, ... }, English required, as
 * for launcher settings.
 */
function parseManifest(text) {
  var raw = null;
  try { raw = JSON.parse(text); } catch (e) {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: msg('srv.addons.badManifest', 'The add-on\'s addon.json could not be read.') };
  }
  var api = raw.api;
  if (typeof api !== 'number' || api !== Math.floor(api) || api < 1) {
    return { error: msg('srv.addons.badManifest', 'The add-on\'s addon.json could not be read.') };
  }
  if (api > API_LEVEL) {
    return { error: msg('srv.addons.newerApi', 'This add-on needs a newer version of Glasshouse.') };
  }
  var actions = [], seen = {};
  if (Array.isArray(raw.actions)) {
    raw.actions.forEach(function (a) {
      if (actions.length >= MAX_ACTIONS || !a || typeof a !== 'object') return;
      if (typeof a.id !== 'string' || !ACTION_RE.test(a.id) || seen[a.id]) return;
      var label = settingfields.text(a.label, 60, true);
      if (!label) return;
      seen[a.id] = true;
      actions.push({ id: a.id, label: label });
    });
  }
  var permissions = [];
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions)) {
      return { error: msg('srv.addons.badManifest', 'The add-on\'s addon.json could not be read.') };
    }
    for (var i = 0; i < raw.permissions.length; i++) {
      var p = raw.permissions[i];
      if ((p === 'sourceChanges' || p === 'powerChanges') && api < 4) {
        return { error: msg('srv.addons.badManifest', 'The add-on\'s addon.json could not be read.') };
      }
      if (p === 'inputTiles' && api < 5) {
        return { error: msg('srv.addons.badManifest', 'The add-on\'s addon.json could not be read.') };
      }
      if (PERMISSIONS.indexOf(p) === -1) {
        return { error: msg('srv.addons.newerApi', 'This add-on needs a newer version of Glasshouse.') };
      }
      if (permissions.indexOf(p) === -1) permissions.push(p);
    }
    permissions.sort();
  }
  var manifest = { api: api, settings: settingfields.fields(raw.settings), actions: actions, permissions: permissions };
  if (permissions.indexOf('inputTiles') !== -1) {
    if (!Array.isArray(raw.inputTiles) || !raw.inputTiles.length || raw.inputTiles.length > MAX_INPUT_TILES) {
      return { error: msg('srv.addons.badManifest', "The add-on's addon.json could not be read.") };
    }
    var inputTiles = [], seenTiles = {};
    for (var t = 0; t < raw.inputTiles.length; t++) {
      var tile = raw.inputTiles[t];
      if (!tile || typeof tile !== 'object' || typeof tile.id !== 'string' || !ACTION_RE.test(tile.id) || seenTiles[tile.id]) {
        return { error: msg('srv.addons.badManifest', "The add-on's addon.json could not be read.") };
      }
      var tileName = settingfields.text(tile.name, 60, true);
      if (!tileName) return { error: msg('srv.addons.badManifest', "The add-on's addon.json could not be read.") };
      var hdmi = tile.hdmi === undefined || tile.hdmi === null || tile.hdmi === 0 ? null : tile.hdmi;
      if (hdmi !== null && (typeof hdmi !== 'number' || hdmi !== Math.floor(hdmi) || hdmi < 1 || hdmi > 4)) {
        return { error: msg('srv.addons.badManifest', "The add-on's addon.json could not be read.") };
      }
      seenTiles[tile.id] = true;
      inputTiles.push({ id: tile.id, name: tileName, hdmi: hdmi });
    }
    manifest.inputTiles = inputTiles;
  }
  if (permissions.indexOf('receiverVolume') !== -1) {
    if (!require('./receiverlevel').valid(raw.volumeSource)) return { error: msg('srv.addons.badManifest', "The add-on's addon.json could not be read.") };
    manifest.volumeSource = raw.volumeSource;
  }
  if (permissions.indexOf('receiverControl') !== -1) {
    var optIn = manifest.settings.some(function (f) {
      return f.key === 'receiverControlEnabled' && f.type === 'toggle' && !f.default;
    });
    var validSteps = manifest.settings.every(function (f) {
      return f.key !== 'receiverVolumeSteps' || (f.type === 'select' && f.default === '1' &&
        f.options.length === 2 && settingfields.value(f, '2'));
    });
    if (api < 4 || !manifest.volumeSource || !optIn || !validSteps || !require('./receiverlevel').validControl(raw.volumeControl)) {
      return { error: msg('srv.addons.badManifest', "The add-on's addon.json could not be read.") };
    }
    manifest.volumeControl = raw.volumeControl;
  }
  return manifest;
}

// The permissions in needed that the owner has not agreed to.
function notAgreed(needed, agreed) {
  var ok = Array.isArray(agreed) ? agreed : [];
  return (needed || []).filter(function (p) { return ok.indexOf(p) === -1; });
}

/*
 * The rules an add-on package must meet beyond the installer's own, given
 * inspectIpk's answer with opts.addon. Returns { manifest } or { error }.
 */
function checkPackage(info, id) {
  var want = appId(id);
  function bad(text) { return { error: text }; }
  if (info.package !== want || info.apps.length !== 1 || info.apps[0].id !== want) {
    return bad(msg('srv.addons.wrongId', 'An add-on must be a single web app named {app}.', { app: want }));
  }
  // webOS installs an app with no icon but never lists or opens it.
  if (!info.apps[0].icon) {
    return bad(msg('srv.addons.noIcon', 'An add-on\'s appinfo.json must name an icon.'));
  }
  if (String(info.apps[0].type || '').toLowerCase() !== 'web') {
    return bad(msg('srv.addons.notWeb', 'An add-on must be a web app (type: "web").'));
  }
  var mainPage = String(info.apps[0].main || '');
  if (!mainPage || /^[\/\\]|^[a-z][a-z0-9+.-]*:/i.test(mainPage) || /(^|[\/\\])\.\.([\/\\]|$)/.test(mainPage) || !/\.html?$/i.test(mainPage)) {
    return bad(msg('srv.addons.badMain', 'An add-on\'s appinfo.json must name a local .html start page.'));
  }
  if (info.services.length) {
    return bad(msg('srv.addons.hasService', 'An add-on may not include a background service.'));
  }
  if (info.machines.length) {
    return bad(msg('srv.addons.hasNative', 'An add-on may not include native programs.'));
  }
  var text = info.addonJson && info.addonJson[want];
  if (typeof text !== 'string') {
    return bad(msg('srv.addons.noManifest', 'The add-on has no addon.json.'));
  }
  var m = parseManifest(text);
  if (m.error) return bad(m.error);
  return { manifest: m };
}

function readMetaOf(id) {
  var m = util.readJson(path.join(dirOf(id), 'meta.json'), null);
  return m && typeof m === 'object' && m.id === id ? m : null;
}

function readSettings(id) {
  var s = util.readJson(path.join(dirOf(id), 'settings.json'), null);
  return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
}

// Installed add-ons by id, from what was recorded at each install.
function installedMap() {
  var out = {};
  var names = [];
  try { names = fs.readdirSync(baseDir()); } catch (e) { return out; }
  names.forEach(function (id) {
    if (!validId(id)) return;
    var m = readMetaOf(id);
    if (m) out[id] = m;
  });
  return out;
}

/*
 * Puts an add-on's .ipk in place. meta is what the catalog says of it: title,
 * author, version, license, description, sourceUrl, previewUrl, and
 * permissions: those the owner agreed to. An add-on that needs one they did
 * not agree to, a new one in an update included, is not installed:
 * cb({ ok: false, needsPermission: true, permissions }) with all it needs, to
 * show them and ask again. Its saved settings stay across an update.
 */
function installArchive(id, file, meta, cb) {
  if (!validId(id)) return cb({ ok: false, error: msg('srv.community.unknown', 'Unknown community item.') });
  if (busy) return cb({ ok: false, error: msg('srv.community.busy', 'Wait for the current installation to finish.') });
  busy = true;
  function finish(r) { busy = false; cb(r); }
  installer.inspectIpk(file, { addon: true }, function (err, info) {
    if (err) return finish({ ok: false, error: err });
    var checked = checkPackage(info, id);
    if (checked.error) return finish({ ok: false, error: checked.error });
    var needed = checked.manifest.permissions;
    if (notAgreed(needed, meta.permissions).length) {
      return finish({ ok: false, needsPermission: true, permissions: needed,
        error: msg('srv.addons.needsPermission', 'The add-on needs your permission before it is installed.') });
    }
    // Not installer.checkIds: it refuses com.tvweb.* ids, which apps.js
    // protects so that only this module installs or removes them.
    installer.installPackage(file, info, function (instErr) {
      if (instErr) return finish({ ok: false, error: instErr });
      var rec = {
        id: id,
        app: appId(id),
        title: meta.title || info.apps[0].title || id,
        version: meta.version || info.apps[0].version || info.version,
        author: meta.author || '',
        license: meta.license || '',
        description: meta.description || '',
        sourceUrl: meta.sourceUrl || '',
        previewUrl: meta.previewUrl || '',
        manifest: checked.manifest,
        installedAt: clock()
      };
      try {
        util.mkdirp(dirOf(id));
        util.writeJsonAtomic(path.join(dirOf(id), 'meta.json'), rec, 384);
      } catch (e) {
        return finish({ ok: false, error: e.message });
      }
      refreshReceiver();
      finish({ ok: true, kind: 'addon', id: id, localId: appId(id) });
    });
  });
}

// Whether the TV still lists the app. cb(true|false|null), null when unknown.
function appThere(id, cb) {
  if (!lunaFn) return cb(null);
  lunaFn('com.webos.applicationManager/listApps', {}, function (res) {
    var list = res && res.apps;
    if (!(list instanceof Array)) return cb(null);
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === appId(id)) return cb(true);
    cb(false);
  });
}

/*
 * Removes the app, then its settings. An app the TV no longer has (removed by
 * hand, or by a factory reset of apps) still has its settings cleared.
 */
function remove(id, cb) {
  if (!validId(id)) return cb({ ok: false, error: msg('srv.community.unknown', 'Unknown community item.') });
  if (busy) return cb({ ok: false, error: msg('srv.community.busy', 'Wait for the current installation to finish.') });
  if (!lunaFn) return cb({ ok: false, error: 'Luna service not available' });
  busy = true;
  function finish(r) { busy = false; cb(r); }
  lunaFn('com.webos.appInstallService/dev/remove', { id: appId(id) }, function (res) {
    var tries = 0;
    (function check() {
      appThere(id, function (there) {
        if (there && ++tries < REMOVE_TRIES) return setTimeout(check, removePollMs);
        if (there) {
          var why = (res && (res.errorText || (res.details && res.details.reason))) || '';
          return finish({ ok: false, error: msg('srv.addons.removeFailed', 'The TV did not remove the add-on.') + (why ? ' (' + String(why).slice(0, 120) + ')' : '') });
        }
        delete messages[id];
        try { rmTree(dirOf(id)); } catch (e) { return finish({ ok: false, error: e.message }); }
        refreshReceiver();
        finish({ ok: true, kind: 'addon', id: id });
      });
    })();
  });
}

// Check the installed grant at delivery, including updates made with tvwebctl.
// Only webOS runs the add-on. Its code never runs in the server.
function background(permission, params) {
  if (busy || !lunaFn) return;
  var installed = installedMap();
  Object.keys(installed).forEach(function (id) {
    var manifest = installed[id].manifest;
    if (!manifest || !(manifest.api >= 4 && manifest.api <= API_LEVEL) || !Array.isArray(manifest.permissions) ||
        manifest.permissions.indexOf(permission) === -1 || revokedFn(id)) return;
    lunaFn('com.webos.applicationManager/launch', { id: appId(id), preload: 'full', params: params }, function () {});
  });
}

function sourceChanged(app, hdmi) {
  background('sourceChanges', { sourceChange: { appId: app, hdmi: hdmi } });
}

function powerChanged(change) {
  background('powerChanges', { powerChange: change });
}

function inputTiles() {
  var installed = installedMap(), out = [];
  Object.keys(installed).sort().forEach(function (id) {
    var manifest = installed[id].manifest;
    if (!manifest || !(manifest.api >= 5 && manifest.api <= API_LEVEL) || !Array.isArray(manifest.permissions) ||
        manifest.permissions.indexOf('inputTiles') === -1 || !Array.isArray(manifest.inputTiles) || revokedFn(id)) return;
    manifest.inputTiles.forEach(function (tile) {
      out.push({
        id: 'addon:' + id + ':' + tile.id,
        addonId: id,
        tileId: tile.id,
        name: typeof tile.name === 'string' ? tile.name : (tile.name && tile.name.en) || '',
        hdmi: tile.hdmi || null
      });
    });
  });
  return out;
}

function inputTileSelected(addonId, tileId, hdmi) {
  if (busy || !lunaFn || !validId(addonId) || revokedFn(addonId)) return;
  var meta = readMetaOf(addonId);
  var manifest = meta && meta.manifest;
  if (!manifest || !(manifest.api >= 5 && manifest.api <= API_LEVEL) || !Array.isArray(manifest.permissions) ||
      manifest.permissions.indexOf('inputTiles') === -1) return;
  lunaFn('com.webos.applicationManager/launch', {
    id: appId(addonId),
    preload: 'full',
    params: { inputTile: { id: tileId, hdmi: hdmi || null } }
  }, function () {});
}

// What the dashboard and the add-on API show of one installed add-on.
function describe(id, m) {
  var rev = revokedFn(id);
  var manifest = m.manifest || { settings: [], actions: [] };
  return {
    id: id,
    app: appId(id),
    title: m.title,
    version: m.version,
    author: m.author,
    sourceUrl: m.sourceUrl,
    api: manifest.api,
    actions: manifest.actions || [],
    permissions: manifest.permissions || [],
    settings: settingfields.merged(manifest.settings || [], readSettings(id)),
    revoked: !!rev,
    revokedReason: rev ? rev.reason || '' : ''
  };
}

/*
 * Whether add-on id may use permission perm now: it is installed and not
 * revoked, its addon.json named perm (so the owner agreed to it), and its
 * window is on the screen, so an add-on left running behind another app
 * reads nothing. cb(true|false).
 *
 * An overlay add-on, drawn over the picture, is never the app manager's
 * foreground app (that stays the input beneath it), so SurfaceManager's list
 * of windows on the panel (display 0) is asked; a B8 (webOS 4.4.3) listed
 * Glasshouse's input bar there as _WEBOS_WINDOW_TYPE_OVERLAY over HDMI 2.
 * Where SurfaceManager cannot say, the app manager's foreground app is.
 */
function allowed(id, perm, cb) {
  var m = validId(id) ? readMetaOf(id) : null;
  var perms = m && m.manifest && m.manifest.permissions;
  if (!m || revokedFn(id) || !Array.isArray(perms) || perms.indexOf(perm) === -1 || !lunaFn) return cb(false);
  var app = appId(id);
  lunaFn('com.webos.surfacemanager/getForegroundAppInfo', {}, function (sm) {
    if (sm && sm.returnValue !== false && Array.isArray(sm.foregroundAppInfo)) {
      return cb(sm.foregroundAppInfo.some(function (w) {
        return !!w && w.appId === app && (w.displayId === undefined || w.displayId === 0);
      }));
    }
    lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
      cb(!!(fg && fg.returnValue !== false && fg.appId === app));
    });
  });
}

function list() {
  var map = installedMap();
  return Object.keys(map).sort().map(function (id) { return describe(id, map[id]); });
}

function get(id) {
  var m = validId(id) ? readMetaOf(id) : null;
  return m ? describe(id, m) : null;
}

/*
 * The values an add-on reads: { key: value } for every setting it declared,
 * each its saved value or its default.
 */
function values(id) {
  var a = get(id);
  if (!a) return null;
  var out = {};
  a.settings.forEach(function (f) { out[f.key] = f.value; });
  return out;
}

/*
 * { key: value } from the dashboard, null putting a setting back to its
 * default. Nothing is saved if any value is one its setting does not take.
 */
function setSettings(id, changes, cb) {
  var m = validId(id) ? readMetaOf(id) : null;
  if (!m) return cb({ ok: false, error: msg('srv.addons.unknown', 'That add-on is not installed.') });
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    return cb({ ok: false, error: msg('srv.addons.badSettings', 'Those settings could not be read.') });
  }
  var byKey = {};
  ((m.manifest && m.manifest.settings) || []).forEach(function (f) { byKey[f.key] = f; });
  var saved = readSettings(id);
  var keys = Object.keys(changes);
  for (var i = 0; i < keys.length; i++) {
    var f = byKey[keys[i]], v = changes[keys[i]];
    if (!f) return cb({ ok: false, error: msg('srv.addons.badSettings', 'Those settings could not be read.') });
    if (v === null) { delete saved[f.key]; continue; }
    if (!settingfields.value(f, v)) {
      return cb({ ok: false, error: msg('srv.addons.settingBad', '{label} cannot be set to that.', { label: f.label.en }) });
    }
    saved[f.key] = v;
  }
  try {
    util.mkdirp(dirOf(id));
    util.writeJsonAtomic(path.join(dirOf(id), 'settings.json'), saved, 384);
  } catch (e) {
    return cb({ ok: false, error: e.message });
  }
  function savedReply() { cb({ ok: true, addon: get(id) }); }
  if (m.manifest && m.manifest.volumeSource) {
    refreshReceiver();
    if (saved.receiverEnabled && saved.receiverControlEnabled && receiverSaved) return receiverSaved(savedReply);
  }
  savedReply();
}

/*
 * Opens an add-on, with { action } as its parameters when one is given. An
 * add-on the catalog has revoked is not opened: the owner is told why and
 * offered its removal on the dashboard instead. message is the name of the one
 * it is opened for (receive), given as { message } beside the action.
 */
function open(id, action, cb, message) {
  var a = get(id);
  if (!a) return cb({ ok: false, error: msg('srv.addons.unknown', 'That add-on is not installed.') });
  if (a.revoked) {
    return cb({ ok: false, error: a.revokedReason || msg('srv.community.revoked', 'This community add-on has been removed for safety reasons.') });
  }
  var params = {};
  if (action) {
    var known = a.actions.some(function (x) { return x.id === action; });
    if (!known) return cb({ ok: false, error: msg('srv.addons.noAction', 'The add-on has no such action.') });
    params.action = action;
  }
  if (message) params.message = message;
  if (!lunaFn) return cb({ ok: false, error: 'Luna service not available' });
  lunaFn('com.webos.applicationManager/launch', { id: a.app, params: params }, function (res) {
    if (res && res.returnValue === false) {
      return cb({ ok: false, error: String(res.errorText || msg('srv.addons.openFailed', 'The add-on did not open.')).slice(0, 200) });
    }
    cb({ ok: true });
  });
}

/*
 * A message from Home Assistant to one add-on (command/addon over MQTT):
 *   { "id": "<add-on>", "name": "board", "message": <any JSON>,
 *     "minutes": 30, "open": true, "action": "<one of its actions>" }
 * The latest under each name is kept in memory until the add-on reads it,
 * another replaces it, its minutes are up or Glasshouse restarts; a null
 * message takes it away. Only the add-on named can read it (readMessages),
 * and only one the owner let receive messages is sent any. Nothing goes back.
 * It opens the add-on only while the TV's screen is on.
 */
function receive(raw, cb) {
  function bad(text) { cb({ ok: false, error: text }); }
  var text = String(raw == null ? '' : raw);
  if (Buffer.byteLength(text) > MAX_MESSAGE) return bad('the message is over ' + MAX_MESSAGE + ' bytes');
  var m = null;
  try { m = JSON.parse(text); } catch (e) {}
  if (!m || typeof m !== 'object' || Array.isArray(m)) return bad('not a JSON object');
  var id = m.id, name = m.name === undefined ? 'default' : m.name;
  var a = typeof id === 'string' ? get(id) : null;
  if (!a) return bad('no add-on "' + String(id).slice(0, 40) + '" is installed');
  if (a.revoked) return bad(id + ' has been removed from the catalog');
  if (a.permissions.indexOf('messages') === -1) return bad(id + ' does not have the messages permission');
  if (typeof name !== 'string' || !ACTION_RE.test(name)) return bad('a name is lowercase letters, digits and -');
  if (m.message === undefined) return bad('no message');
  if (m.action !== undefined && !a.actions.some(function (x) { return x.id === m.action; })) return bad(id + ' has no such action');
  var kept = messages[id] || (messages[id] = {});
  delete kept[name];
  if (m.message === null) return cb({ ok: true, opened: false });
  var minutes = typeof m.minutes === 'number' && m.minutes > 0 ? Math.min(m.minutes, MAX_MINUTES) : 0;
  var now = clock();
  kept[name] = { message: m.message, at: now, until: minutes ? now + minutes * 60000 : 0 };
  // The oldest goes first: names are kept in the order they came.
  var names = Object.keys(kept);
  if (names.length > MAX_NAMES) delete kept[names[0]];
  if (m.open !== true) return cb({ ok: true, opened: false });
  if (!lunaFn) return bad('Luna service not available');
  lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
    var ps = pw && pw.returnValue !== false && pw.state ? power.mapState(pw.state) : null;
    if (ps && !ps.screenOn) return cb({ ok: true, opened: false });
    open(id, m.action || '', function (r) { cb(r.ok ? { ok: true, opened: true } : r); }, name);
  });
}

// { name: { message, at } } of an add-on's messages, for the route that has
// asked allowed() whether it may read them.
function readMessages(id) {
  var kept = Object.prototype.hasOwnProperty.call(messages, id) ? messages[id] : {};
  var now = clock(), out = {};
  Object.keys(kept).forEach(function (name) {
    if (kept[name].until && now > kept[name].until) { delete kept[name]; return; }
    out[name] = { message: kept[name].message, at: kept[name].at };
  });
  return out;
}

/*
 * Every add-on and its settings, one after another, for uninstalling
 * Glasshouse. cb(removed, failed) with the ids of each.
 */
function removeAll(cb) {
  var ids = Object.keys(installedMap());
  var removed = [], failed = [];
  (function next(i) {
    if (i >= ids.length) {
      try { rmTree(baseDir()); } catch (e) {}
      return cb(removed, failed);
    }
    remove(ids[i], function (r) {
      (r.ok ? removed : failed).push(ids[i]);
      next(i + 1);
    });
  })(0);
}

module.exports = {
  refreshReceiver: refreshReceiver,
  init: init,
  setRevoked: setRevoked,
  parseManifest: parseManifest,
  checkPackage: checkPackage,
  installArchive: installArchive,
  installedMap: installedMap,
  remove: remove,
  removeAll: removeAll,
  list: list,
  get: get,
  values: values,
  saved: readSettings,
  setSettings: setSettings,
  open: open,
  allowed: allowed,
  sourceChanged: sourceChanged,
  powerChanged: powerChanged,
  inputTiles: inputTiles,
  inputTileSelected: inputTileSelected,
  receive: receive,
  readMessages: readMessages,
  appId: appId,
  PERMISSIONS: PERMISSIONS,
  API_LEVEL: API_LEVEL,
  APP_PREFIX: APP_PREFIX
};

/*
 * tvwebctl remove-addons, before uninstalling Glasshouse, and tvwebctl
 * install-addon <file.ipk>, for an add-on's author to try it on a TV before
 * it is in the catalog, held to the same rules. Either can run beside the
 * server, which reads what is installed from disk each time.
 */
function cli(argv) {
  var luna = require('./luna');
  var call = luna.call || luna;
  var dir = path.join(__dirname, '..');
  var inst = require('./installer');
  inst.init({ luna: call, apps: require('./apps'), stateDir: dir });
  init({ luna: call, installer: inst, stateDir: dir });
  if (argv[2] === '--remove-all') {
    return removeAll(function (removed, failed) {
      console.log('addons: removed ' + removed.length + (failed.length ? ', could not remove ' + failed.join(', ') : ''));
      process.exit(failed.length ? 1 : 0);
    });
  }
  var file = argv[3] ? path.resolve(argv[3]) : '';
  if (!file) {
    console.error('usage: tvwebctl install-addon <file.ipk>');
    return process.exit(2);
  }
  inst.inspectIpk(file, { addon: true }, function (err, info) {
    var id = !err && info.package.indexOf(APP_PREFIX) === 0 ? info.package.slice(APP_PREFIX.length) : '';
    if (err || !validId(id)) {
      console.error('addons: ' + (err || 'the package is not named ' + APP_PREFIX + '<id>'));
      return process.exit(1);
    }
    // Run on the TV by its owner, so what the add-on needs is agreed to.
    installArchive(id, file, { permissions: PERMISSIONS }, function (r) {
      console.log(r.ok ? 'addons: installed ' + id + ', not from the catalog' : 'addons: ' + r.error);
      process.exit(r.ok ? 0 : 1);
    });
  });
}

if (require.main === module && (process.argv[2] === '--remove-all' || process.argv[2] === '--install')) cli(process.argv);
