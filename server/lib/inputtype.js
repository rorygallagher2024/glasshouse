'use strict';
/*
 * lib/inputtype.js - what is on each HDMI input, as LG's Home Hub asks it: a
 * PC, a console, a Blu-ray player
 *
 * LG's input manager (com.webos.service.eim) keeps the type as the input's
 * icon, and the type is more than the picture: with pc.png it switches the
 * settings service's hdmiPcMode on for that port, and off again with any
 * other (an OLED42C24LA on webOS 9.2.2 and an OLED65B8SLC on 4.4.3). The call
 * takes the input's name as well, so the name it has is sent back with it.
 *
 * The TV goes back to its plain HDMI icon when the cable is unplugged (#904),
 * so a type chosen here is kept in input-types.json and set again whenever eim
 * reports the plain icon on that port. An icon of another kind is left alone:
 * a device that names itself, such as a console, gets its own from eim.
 *
 * On an OLED C4 (webOS 10) setDeviceInfo also puts the port's 4:4:4 pass
 * through and game mode back to the icon's defaults, about a second later
 * (#904). That is wanted when a type is picked, not when it is set again, so
 * then the two are read first and written back.
 *
 * eim is only watched while a type is kept: the watch is a process of its own.
 *
 * Strict ES5 for node 0.10.
 */
var fs = require('fs');
var path = require('path');
var util = require('./util');
var msg = require('./say').msg;

var EIM = 'com.webos.service.eim/';
var SETTINGS = 'com.webos.settingsservice/';
var PORTS = [1, 2, 3, 4];
var TYPES = [
  { id: 'pc', icon: 'pc.png', label: msg('srv.inputType.pc', 'PC') },
  { id: 'gameconsole', icon: 'gameconsole.png', label: msg('srv.inputType.gameconsole', 'Games console') },
  { id: 'settopbox', icon: 'settopbox.png', label: msg('srv.inputType.settopbox', 'Set-top box') },
  { id: 'streamingbox', icon: 'streamingbox.png', label: msg('srv.inputType.streamingbox', 'Streaming box') },
  { id: 'bluray', icon: 'bluray.png', label: msg('srv.inputType.bluray', 'Blu-ray player') },
  { id: 'hometheater', icon: 'hometheater.png', label: msg('srv.inputType.hometheater', 'Home cinema') }
];
// The TV answers setDeviceInfo before it has followed it into the settings.
var SETTLE_MS = 1200;
// How long the plain icon stays before a type is set again: unplugging a cable
// gives several reports.
var CALM_MS = 2000;
// Times a type is set again within TRIES_MS: a TV that keeps undoing it is left alone.
var MAX_TRIES = 3;
var TRIES_MS = 60000;

/** @type {function(string, Object, function(any): void): void} */
var luna = null;
var SubscriptionCtor = null;
var file = null;
var settleMs = SETTLE_MS;
var calmMs = CALM_MS;
var kept = {};      // port -> { type, label }
var tries = {};     // port -> when it was last set again, up to MAX_TRIES
var timers = {};
var sub = null;
var turn = null;    // the change being made, one at a time
var waiting = [];

function typeById(id) {
  return TYPES.filter(function (t) { return t.id === id; })[0] || null;
}

function typeByIcon(icon) {
  return TYPES.filter(function (t) { return t.icon === icon; })[0] || null;
}

function plainIcon(port) { return 'HDMI_' + port + '.png'; }
function isPlain(icon, port) { return icon === plainIcon(port) || icon === 'hdmigeneric.png'; }

function read() {
  var j = util.readJson(file, {}), out = {};
  PORTS.forEach(function (p) {
    var k = j && j[p];
    if (k && typeof k === 'object' && typeById(k.type)) out[p] = { type: k.type, label: typeof k.label === 'string' ? k.label : '' };
  });
  return out;
}

function save() {
  try {
    if (Object.keys(kept).length) util.writeJsonAtomic(file, kept);
    else util.unlinkQuiet(file);
    return true;
  } catch (e) {
    console.error('inputtype: could not save: ' + e.message);
    return false;
  }
}

// eim's HDMI inputs by port, for a TV that keeps an icon for each; null otherwise.
function devices(r) {
  if (!r || !Array.isArray(r.devices)) return null;
  var out = {};
  r.devices.forEach(function (d) {
    var m = d && /^HDMI_([1-4])$/.exec(d.id || '');
    if (m && typeof d.icon === 'string' && /^[\w-]+\.png$/.test(d.icon)) out[m[1]] = d;
  });
  return Object.keys(out).length ? out : null;
}

function readDevices(cb) {
  luna(EIM + 'getAllInputStatus', {}, function (r) { cb(devices(r)); });
}

// The types this TV has an icon for; all of them where its folder cannot be read.
function offeredTypes(d) {
  var dir = d && typeof d.iconPrefix === 'string' ? d.iconPrefix : '', files = null;
  if (/^\/usr\/palm\/[\w.\/-]+$/.test(dir) && dir.indexOf('..') === -1) {
    try { files = fs.readdirSync(dir); } catch (e) { /* all of them */ }
  }
  return files ? TYPES.filter(function (t) { return files.indexOf(t.icon) !== -1; }) : TYPES;
}

/**
 * Each input's type for the dashboard: { choices, ports: [{ port, value, tv }] },
 * where value is the type kept here or 'auto', and tv the type the TV has for
 * it, '' where that is plain HDMI or one not offered. null on a TV without types.
 */
function status(cb) {
  if (!luna) return cb(null);
  readDevices(function (devs) {
    if (!devs) return cb(null);
    var first = devs[Object.keys(devs)[0]];
    cb({
      choices: offeredTypes(first).map(function (t) { return { value: t.id, label: t.label }; }),
      ports: Object.keys(devs).map(function (p) {
        var tv = typeByIcon(devs[p].icon);
        return { port: Number(p), value: kept[p] ? kept[p].type : 'auto', tv: tv ? tv.id : '' };
      })
    });
  });
}

// One change at a time: each reads the TV, writes, and reads it again.
function queue(work) {
  waiting.push(work);
  if (!turn) next();
}
function next() {
  turn = waiting.shift() || null;
  if (turn) turn(function () { setTimeout(next, 0); });
}

// An icon on a port, keeping its name. cb(whether the TV has it).
function setIcon(port, icon, label, cb) {
  luna(EIM + 'setDeviceInfo', { id: 'HDMI_' + port, icon: icon, label: label }, function (r) {
    if (!r || r.returnValue !== true) return cb(false);
    setTimeout(function () {
      readDevices(function (devs) { cb(!!(devs && devs[port] && devs[port].icon === icon)); });
    }, settleMs);
  });
}

/**
 * The type of one input. 'auto' stops keeping one, and gives the TV its plain
 * HDMI type back where the kept one is still set.
 * @param {{ port: any, type: any }} v
 */
function set(v, cb) {
  var port = v && PORTS.indexOf(v.port) !== -1 ? v.port : 0;
  var type = v && v.type === 'auto' ? null : typeById(v && v.type);
  if (!luna || !port || !type && v.type !== 'auto') return cb({ ok: false, error: 'unknown input or type' });
  queue(function (done) {
    function finish(r) { watch(); done(); cb(r); }
    var refused = { ok: false, error: msg('srv.inputType.refused', 'The TV did not take the device type.') };
    readDevices(function (devs) {
      var d = devs && devs[port];
      if (!d) return finish(refused);
      var before = kept[port];
      var label = typeof d.label === 'string' && d.label ? d.label : 'HDMI ' + port;
      stopTimer(port);
      tries[port] = [];
      if (!type) {
        delete kept[port];
        if (!save()) {
          if (before) kept[port] = before;
          return finish({ ok: false, error: msg('srv.inputType.saveFailed', 'The device type could not be saved.') });
        }
        if (!before || d.icon !== typeById(before.type).icon) return finish({ ok: true });
        return setIcon(port, plainIcon(port), label, function (ok) { finish(ok ? { ok: true } : refused); });
      }
      setIcon(port, type.icon, label, function (ok) {
        if (!ok) return finish(refused);
        kept[port] = { type: type.id, label: label };
        if (!save()) {
          if (before) kept[port] = before; else delete kept[port];
          return finish({ ok: false, error: msg('srv.inputType.saveFailed', 'The device type could not be saved.') });
        }
        console.log('inputtype: HDMI ' + port + ' is ' + type.id);
        finish({ ok: true });
      });
    });
  });
}

function stopTimer(port) {
  if (timers[port]) clearTimeout(timers[port]);
  delete timers[port];
}

// A value kept for the four ports as one object, which some TVs hand over as text.
function perPort(v) {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return null; } }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

// The two settings eim may reset with a type, for one port: { bypass, game }.
function readBeside(port, cb) {
  luna(SETTINGS + 'getSystemSettings', { category: 'other' }, function (r) {
    var s = (r && r.settings) || {}, game = perPort(s.gameMode);
    cb({ bypass: s['444BypassHDMI' + port], game: game ? game['hdmi' + port] : undefined, all: game, text: typeof s.gameMode === 'string' });
  });
}

function restoreBeside(port, was, cb) {
  if (was.bypass === undefined && was.game === undefined) return cb();
  readBeside(port, function (now) {
    var out = {}, any = false;
    if (was.bypass !== undefined && now.bypass !== undefined && now.bypass !== was.bypass) {
      out['444BypassHDMI' + port] = was.bypass;
      any = true;
    }
    if (was.game !== undefined && now.all && now.game !== was.game) {
      now.all['hdmi' + port] = was.game;
      out.gameMode = now.text ? JSON.stringify(now.all) : now.all;
      any = true;
    }
    if (!any) return cb();
    luna(SETTINGS + 'setSystemSettings', { category: 'other', settings: out }, function () { cb(); });
  });
}

function lately(port) {
  return (tries[port] || []).filter(function (at) { return Math.abs(Date.now() - at) < TRIES_MS; });
}

function putBack(port) {
  queue(function (done) {
    readDevices(function (devs) {
      var k = kept[port], d = devs && devs[port];
      if (!k || !d || !isPlain(d.icon, port)) return done();
      tries[port] = lately(port).concat(Date.now());
      readBeside(port, function (was) {
        setIcon(port, typeById(k.type).icon, k.label || d.label || 'HDMI ' + port, function (ok) {
          if (ok) console.log('inputtype: HDMI ' + port + ' set to ' + k.type + ' again');
          else console.error('inputtype: the TV did not take ' + k.type + ' for HDMI ' + port);
          restoreBeside(port, was, done);
        });
      });
    });
  });
}

// eim's report of its inputs, on every change.
function changed(r) {
  var devs = devices(r);
  if (!devs) return;
  Object.keys(kept).forEach(function (p) {
    var port = Number(p), d = devs[port], k = kept[p];
    if (!d) return;
    if (d.icon === typeById(k.type).icon) {
      stopTimer(port);
      // Renamed in LG's own menu since: that is the name to send from now on.
      if (typeof d.label === 'string' && d.label && d.label !== k.label) { k.label = d.label; save(); }
      return;
    }
    if (!isPlain(d.icon, port) || timers[port]) return;
    if (lately(port).length >= MAX_TRIES) return;
    timers[port] = setTimeout(function () { delete timers[port]; putBack(port); }, calmMs);
  });
}

// Watches eim while a type is kept, and only then.
function watch() {
  var want = Object.keys(kept).length > 0;
  if (want && !sub && SubscriptionCtor) {
    sub = new SubscriptionCtor(EIM + 'getAllInputStatus', { subscribe: true }, null, { message: changed });
    sub.start();
  } else if (!want && sub) {
    sub.stop();
    sub = null;
  }
}

function init(opts) {
  luna = opts.luna;
  SubscriptionCtor = opts.Subscription || null;
  file = path.join(opts.stateDir || '/var/lib/tvweb', 'input-types.json');
  settleMs = opts.settleMs === undefined ? SETTLE_MS : opts.settleMs;
  calmMs = opts.calmMs === undefined ? CALM_MS : opts.calmMs;
  stop();
  kept = read();
  tries = {};
}

function stop() {
  PORTS.forEach(stopTimer);
  if (sub) sub.stop();
  sub = null;
  waiting = [];
  turn = null;
}

module.exports = { init: init, start: watch, stop: stop, status: status, set: set };
