/*
 * lib/appvpn.js - a VPN for an app, each with a profile of its own
 *
 * bin/vpn (native/vpn) holds every tunnel, and the profiles with their keys. Here
 * are only which profile each app uses, the one for all other apps, and which app
 * is in front. Where the package or deploy.sh brought no bin/vpn, nothing is run
 * and the dashboard shows nothing.
 *
 * It is told, over its socket, everything that is needed at the moment: tunnels
 * to keep ready, those to use, and the one of the app in front. A ready tunnel
 * sends nothing, so all of them are ready while the TV is on, and an app coming
 * to the front only changes the TV's routes.
 *
 * On the way through a Home screen or a bar the last app's VPN stays, for
 * AFTER_MS, so going back to it breaks nothing off. Another app's own takes
 * over at once. A profile for some networks only stays that long either way,
 * as it is in nobody's way.
 *
 * What is told is the whole of it each time, so a controller that was
 * restarted, or a message that was lost, is put right by the next one. It goes
 * on while this server restarts, so that breaks nothing off; tvwebctl stop ends it.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var net = require('net');
var path = require('path');
var execFile = require('child_process').execFile;
var util = require('./util');
var names = require('./names');
var msg = require('./say').msg;

var CONTROLLER = path.join(__dirname, '..', 'bin', 'vpn');
var SOCKET = '/var/run/tvweb-vpn/control';
var AFTER_MS = 300000;
// An app opened from Glasshouse Home waits this long at most for its VPN's server.
var LAUNCH_WAIT_MS = 2000;
var ANSWER_MS = 15000;
var MAX_CONF = 200 * 1024;
var SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
var PROFILE_ID = /^[A-Za-z0-9_-]{1,80}$/;
// Screens of the TV's and of Glasshouse's own that come between two apps.
var BETWEEN = /^(com\.webos\.app\.home|com\.tvweb\.(?!addon\.|iptv$).*)?$/;

// What the controller may say is wrong, by its key.
var SAYS = {
  badFile: function () { return msg('srv.vpn.badFile', 'Choose a .conf file under 200 KB.'); },
  notFound: function () { return msg('srv.vpn.notFound', 'Profile not found.'); },
  noTun: function () { return msg('srv.vpn.noTun', "This TV's software has no TUN device, which a VPN needs."); },
  notStarted: function () { return msg('srv.vpn.notStarted', 'The VPN could not start.'); },
  refused: function () {
    return msg('srv.vpn.refused', "The VPN server's address or the profile's keys were not accepted. Check the profile and the TV's internet connection.");
  },
  invalid: function (arg) { return msg('srv.vpn.invalid', 'The configuration file is not valid: {what}', { what: arg }); },
  incomplete: function () {
    return msg('srv.vpn.incomplete', "The profile needs a private key, an address, a peer's public key and AllowedIPs.");
  },
  unsupported: function (arg) {
    return msg('srv.vpn.unsupported', 'Glasshouse does not support {what} in a profile. Remove that line and add the file again.', { what: arg });
  },
  notNetwork: function (arg) { return msg('srv.vpn.notNetwork', '{what} is not a network address.', { what: arg }); },
  outOfReach: function (arg) { return msg('srv.vpn.outOfReach', "This profile's VPN does not reach {what}.", { what: arg }); },
  sameNetwork: function (arg) {
    return msg('srv.vpn.sameNetwork', "The TV's own network overlaps {what}. Enter the server's own address instead.", { what: arg });
  }
};

var stateFile = null;
var controllerFile = CONTROLLER;
var socketPath = SOCKET;
var execFn = execFile;
var afterMs = AFTER_MS;
var launchWaitMs = LAUNCH_WAIT_MS;
var now = Date.now;

var apps = {};
// The profile for all other apps.
var rest = '';
var awake = true;
// The last app, also while something between apps is in front, and until when.
var front = '';
var frontUntil = Infinity;
// Profiles of apps that were left: { profile: until when it is still used }.
var left = {};
var timer = null;
// What the controller was last told, and whether telling it is under way.
var told = '';
var telling = false;
var waiting = [];

function init(opts) {
  opts = opts || {};
  stateFile = path.join(opts.stateDir || '/var/lib/tvweb', 'appvpn.json');
  controllerFile = opts.controller || CONTROLLER;
  socketPath = opts.socket || SOCKET;
  execFn = opts.exec || execFile;
  afterMs = typeof opts.afterMs === 'number' ? opts.afterMs : AFTER_MS;
  launchWaitMs = typeof opts.launchWaitMs === 'number' ? opts.launchWaitMs : LAUNCH_WAIT_MS;
  now = opts.now || Date.now;
  var saved = util.readJson(stateFile, null) || {};
  apps = {};
  Object.keys(saved.apps || {}).forEach(function (id) {
    if (SAFE_ID.test(id) && PROFILE_ID.test(saved.apps[id])) apps[id] = saved.apps[id];
  });
  rest = PROFILE_ID.test(saved.rest || '') ? saved.rest : '';
  awake = true;
  front = '';
  frontUntil = Infinity;
  left = {};
  told = '';
  telling = false;
  waiting = [];
  clearTimeout(timer);
  timer = null;
}

function installed() { return fs.existsSync(controllerFile); }

function profileOf(appId) {
  return Object.prototype.hasOwnProperty.call(apps, appId) ? apps[appId] : '';
}

// ---------------------------------------------------------------- the controller

// One request over the socket. cb(reply), or cb(null) where nobody answers.
function send(request, cb) {
  var done = false, text = '';
  var socket = net.connect(socketPath);
  function end(reply) {
    if (done) return;
    done = true;
    clearTimeout(limit);
    socket.destroy();
    cb(reply);
  }
  var limit = setTimeout(function () { end(null); }, ANSWER_MS);
  socket.setEncoding('utf8');
  socket.on('connect', function () { socket.write(JSON.stringify(request) + '\n'); });
  socket.on('data', function (d) {
    text += d;
    if (text.charAt(text.length - 1) !== '\n') return;
    var reply = null;
    try { reply = JSON.parse(text); } catch (e) {}
    end(reply);
  });
  socket.on('error', function () { end(null); });
  socket.on('close', function () { end(null); });
}

// send, with the controller started first where it is not running: it ends by
// itself when it has had nothing to do for a while.
function ask(request, cb) {
  send(request, function (reply) {
    if (reply) return cb(reply);
    // deploy.sh and the package may bring them without their executable bit.
    ['', '64'].forEach(function (end) {
      try { fs.chmodSync(controllerFile + end, parseInt('755', 8)); } catch (e) {}
    });
    execFn(controllerFile, ['start'], { timeout: ANSWER_MS }, function (err) {
      if (err) return cb({ key: 'notStarted', error: err.message });
      // A new one knows nothing of what the last was told.
      if (request.do !== 'apps') { told = ''; follow(); }
      send(request, function (again) { cb(again || { key: 'notStarted', error: 'no answer' }); });
    });
  });
}

// Why it did not work, as the dashboard shows it.
function why(reply) {
  var say = SAYS[reply.key];
  return say ? say(String(reply.arg || '')) : reply.error;
}

// ---------------------------------------------------------------- which VPN when

function wanted() {
  var ready = [], use = [], t = now();
  if (awake) {
    Object.keys(apps).forEach(function (id) { if (ready.indexOf(apps[id]) < 0) ready.push(apps[id]); });
    Object.keys(left).forEach(function (p) {
      if (left[p] <= t || ready.indexOf(p) < 0) delete left[p];
      else use.push(p);
    });
  }
  return { do: 'apps', ready: ready.sort(), use: use.sort(), rest: awake ? rest : '', front: awake && frontUntil > t ? profileOf(front) : '' };
}

// Tells the controller what is wanted now, where that has changed. One message at
// a time, so an older one never comes last; cb once this or a later one is in.
function follow(cb) {
  if (cb) waiting.push(cb);
  nextLook();
  if (telling) return;
  var want = wanted(), text = JSON.stringify(want);
  // Nothing to ask of a controller that was never asked for anything.
  if (text === told || (!told && !want.ready.length && !want.rest) || !installed()) {
    var free = waiting;
    waiting = [];
    return free.forEach(function (f) { f(); });
  }
  telling = true;
  ask(want, function (reply) {
    telling = false;
    // Taken as told also when it failed: the next change tries again, not a loop.
    told = text;
    if (reply.error) console.error('appvpn: ' + reply.error);
    follow();
  });
}

// Looks again when a profile's time is over.
function nextLook() {
  clearTimeout(timer);
  timer = null;
  var next = frontUntil;
  Object.keys(left).forEach(function (p) { next = Math.min(next, left[p]); });
  if (!awake || next === Infinity || (next <= now() && next === frontUntil)) return;
  timer = setTimeout(function () { follow(); }, Math.max(0, next - now()) + 1);
  if (timer.unref) timer.unref();
}

function appChanged(appId) {
  appId = String(appId || '');
  if (!profileOf(appId) && BETWEEN.test(appId)) {
    if (frontUntil === Infinity) frontUntil = now() + afterMs;
  } else {
    var was = frontUntil > now() ? profileOf(front) : '';
    front = appId;
    frontUntil = Infinity;
    delete left[profileOf(front)];
    if (was && was !== profileOf(front)) left[was] = now() + afterMs;
  }
  follow();
}

// In standby every tunnel goes; the app may still be in front on waking.
function powerChanged(raw) {
  var on = names.powerState(raw).systemOn;
  if (on === awake) return;
  awake = on;
  left = {};
  follow();
}

/*
 * Before Glasshouse Home opens an app: its VPN is put to use, and cb called once
 * the server has answered, which one that is ready did before. At once for an
 * app without one, and after LAUNCH_WAIT_MS in any case.
 */
function beforeLaunch(appId, cb) {
  var profile = profileOf(appId);
  if (!profile || !awake || !installed()) return cb();
  var gone = false;
  function go() {
    if (gone) return;
    gone = true;
    clearTimeout(limit);
    cb();
  }
  var limit = setTimeout(go, launchWaitMs);
  appChanged(appId);
  // Should it never come to the front, this ends like any app that was left.
  frontUntil = now() + afterMs;
  follow(function () { ask({ do: 'wait', id: profile, wait: launchWaitMs }, go); });
}

function start() { follow(); }

// ---------------------------------------------------------------- the dashboard

function profile(p) {
  var problem = p.problem ? why({ key: p.problem, error: p.problem }) : '';
  return { id: p.id, name: p.name, networks: p.networks || [], state: p.state, used: !!p.used,
    wide: !!p.wide, down: p.down || 0, up: p.up || 0, error: problem };
}

/*
 * null without bin/vpn, else { ok, profiles, apps: { id: profile }, rest: profile }.
 * A profile has its id, name, networks, state (off, ready, waiting, connected),
 * whether it is used now, whether it takes the TV's other traffic too (wide),
 * the bytes down and up, and an error where it cannot start.
 */
function status(cb) {
  if (!installed()) return cb(null);
  ask({ do: 'status' }, function (r) { cb(answer(r)); });
}

function answer(r) {
  if (!r.profiles) return { ok: false, error: why(r) };
  var a = { ok: !r.error, profiles: r.profiles.map(profile), apps: apps, rest: rest };
  if (r.error) a.error = why(r);
  return a;
}

function save() {
  try { util.writeJsonAtomic(stateFile, { apps: apps, rest: rest }); } catch (e) {
    return msg('srv.preload.stateFailed', 'could not save the setting: {error}', { error: e.message });
  }
  return '';
}

// Sets the profile an app uses, or for no app the one for all others. '' is none.
function assign(appId, id) {
  if (!appId) rest = id;
  else if (id) apps[appId] = id;
  else delete apps[appId];
}

function setApp(appId, id, cb) {
  appId = String(appId || '');
  id = String(id || '');
  if ((appId && !SAFE_ID.test(appId)) || (id && !PROFILE_ID.test(id))) return cb({ ok: false, error: 'bad request' });
  status(function (s) {
    if (!s || !s.profiles) return cb(s || { ok: false, error: SAYS.notStarted() });
    if (id && !s.profiles.some(function (p) { return p.id === id; })) return cb({ ok: false, error: SAYS.notFound() });
    var before = appId ? profileOf(appId) : rest;
    assign(appId, id);
    var error = save();
    if (error) {
      assign(appId, before);
      return cb({ ok: false, error: error });
    }
    follow(function () { status(cb); });
  });
}

function text(v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; }

/*
 * A change asked for on the dashboard: { action, ... }, answered as status is.
 *   app       id (of the app, or none for all other apps), profile
 *   add       name, conf (the file's text), networks
 *   edit      id, name, networks
 *   delete    id
 */
function change(body, cb) {
  body = body || {};
  if (body.action === 'app') return setApp(body.id, body.profile, cb);
  if (body.action === 'add') {
    if (typeof body.conf !== 'string' || !body.conf || body.conf.length > MAX_CONF) return cb({ ok: false, error: SAYS.badFile() });
    return ask({ do: 'add', name: text(body.name, 200), conf: body.conf, value: text(body.networks, 1000) }, function (r) { cb(answer(r)); });
  }
  if (!PROFILE_ID.test(String(body.id || ''))) return cb({ ok: false, error: 'bad request' });
  if (body.action === 'edit') return edit(body, cb);
  if (body.action === 'delete') return remove(body.id, cb);
  cb({ ok: false, error: 'bad request' });
}

// The networks first: they may be refused, and then nothing is changed.
function edit(body, cb) {
  ask({ do: 'networks', id: body.id, value: text(body.networks, 1000) }, function (r) {
    if (r.error) return cb(answer(r));
    ask({ do: 'rename', id: body.id, value: text(body.name, 200) }, function (r2) { cb(answer(r2)); });
  });
}

function remove(id, cb) {
  ask({ do: 'delete', id: id }, function (r) {
    if (r.error) return cb(answer(r));
    Object.keys(apps).forEach(function (appId) { if (apps[appId] === id) delete apps[appId]; });
    if (rest === id) rest = '';
    var error = save();
    if (error) return cb({ ok: false, error: error });
    follow(function () { cb(answer(r)); });
  });
}

module.exports = {
  init: init,
  installed: installed,
  start: start,
  appChanged: appChanged,
  powerChanged: powerChanged,
  beforeLaunch: beforeLaunch,
  status: status,
  change: change,
  MAX_CONF: MAX_CONF
};
