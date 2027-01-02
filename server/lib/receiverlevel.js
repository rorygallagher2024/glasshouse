/* Experimental receiver volume source. Only the owner supplies an address.
 * A profile describes fixed status and key paths, never code or a request body. */
'use strict';
var networkVolume = require('./networkvolume');
var net = require('net');
var os = require('os');
var http = require('http');
var profile = null, session = null, Subscription = null, allowed = null;
var given = false;

function valid(p) {
  return p && typeof p.path === 'string' && /^\/[a-zA-Z0-9_\/-]{1,100}\.xml$/.test(p.path) &&
    p.path.indexOf('//') < 0 && (p.port === 80 || p.port === 8080) &&
    typeof p.offset === 'number' && Math.abs(p.offset) <= 100 &&
    [p.volume, p.mute, p.value].every(function (tag) {
      return typeof tag === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(tag);
    });
}

// One fixed command per key, always at the status document's host and port.
function validControl(c) {
  var keys = ['volumeUp', 'volumeDown', 'muteOn', 'muteOff'];
  return !!c && typeof c === 'object' && Object.keys(c).length === keys.length && keys.every(function (key) {
    var path = c[key];
    return typeof path === 'string' && /^\/[A-Za-z0-9_/-]{1,100}\.xml\?[A-Za-z0-9_-]{1,40}$/.test(path) &&
      path.indexOf('//') < 0;
  });
}

function privateIp(ip) {
  var local = os.networkInterfaces();
  if (Object.keys(local).some(function (name) {
    return local[name].some(function (address) { return address.address === ip; });
  })) return false;
  return typeof ip === 'string' && net.isIPv4(ip) && ip.split('.').map(Number).join('.') === ip &&
    /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(ip) && !/\.(0|255)$/.test(ip);
}

function parse(p, xml) {
  function field(tag) {
    var block = xml.split('<' + tag + '>');
    if (block.length !== 2) return null;
    var pair = block[1].split('</' + tag + '>');
    if (pair.length < 2) return null;
    var value = pair[0].split('<' + p.value + '>');
    if (value.length !== 2) return null;
    var parts = value[1].split('</' + p.value + '>');
    return parts.length === 2 ? parts[0].trim() : null;
  }
  var raw = field(p.volume), mute = field(p.mute);
  // MasterVolume retains the last level in standby, even the -- minimum.
  var master = p.volume === 'MasterVolume' && p.offset === 80;
  var power = master && field('Power');
  if (master && xml.indexOf('<Power>') !== -1 && power !== 'ON') return { standby: true };
  if (raw === '--' && power === 'ON') raw = '-80';
  if (!/^-?\d+(\.\d+)?$/.test(raw) || !/^(on|off|0|1)$/i.test(mute)) return null;
  var n = Number(raw) + p.offset;
  return n >= 0 && n <= 100 && n * 2 % 1 === 0 ? { level: n, muted: /^(on|1)$/i.test(mute), powered: power === 'ON' } : null;
}

function request(target, command, cb) {
  var p = target.xml, done = false, text = '';
  var req = http.get({ host: target.ip, port: p.port, path: command || p.path, agent: false }, function (res) {
    if (res.statusCode !== 200) return finish(null);
    res.setEncoding('utf8');
    res.on('data', function (chunk) {
      if (text.length + chunk.length > 32768) return finish(null);
      text += chunk;
    });
    res.on('error', fail);
    res.on('end', function () { finish(command ? true : parse(p, text)); });
  });
  var timeout = setTimeout(fail, 900);
  req.on('error', fail);
  function fail() { finish(null); }
  /** @param {boolean} [cancelled] */
  function finish(result, cancelled) {
    if (done) return;
    done = true;
    clearTimeout(timeout);
    if (!result) req.abort();
    if (!cancelled) {
      if (result && result.standby) cb(null, true);
      else cb(result);
    }
  }
  return function () { finish(null, true); };
}

function stop() {
  var s = session;
  session = null;
  if (!s) return;
  if (s.keys) s.keys.stop();
  clearTimeout(s.timer);
  clearTimeout(s.idle);
  if (s.progress) s.progress();
  if (s.cancel) s.cancel();
  s.sub.stop();
}

function start(opts) {
  stop();
  if (!available()) return;
  var target = profile;
  var s = session = { target: target, seen: false, sub: null, timer: null, idle: null, cancel: null, progress: null, keys: null, writing: false, press: press, checkMute: checkMute };
  var previous = null, pending = false, again = false, last = null, known = false, missed = 0;
  var lastPress = 0, sampled = 0, confirm = false;
  function cancelProgress() {
    if (s.progress) s.progress();
    s.progress = null;
  }
  // An AVR can turn off without an ARC change. Check only while it owns the keys.
  function watchPower(result) {
    clearTimeout(s.idle);
    if (result.powered && controllable() && !s.timer) {
      s.idle = setTimeout(function () { query(false, true); }, 5000);
    }
  }
  function lost(readMiss) {
    clearTimeout(s.idle);
    cancelProgress();
    last = null;
    if (s.keys) s.keys.stop();
    s.keys = null;
    opts.onLevel({ level: -1, gone: !readMiss || !known || ++missed > 1 });
  }
  var pairedStep = false;
  function send(dir, done) {
    pairedStep = !!dir && target.steps === 2;
    function write(name, complete) {
      if (session !== s || !controllable()) return done(false);
      s.cancel = request(target, target.control[name], complete);
    }
    function step() {
      var name = dir > 0 ? 'volumeUp' : 'volumeDown';
      if (!pairedStep) return write(name, done);
      // Keep both native steps in one key press. A failed write may have taken effect.
      return write(name, function (ok) {
        if (!ok) return done(false);
        write(name, done);
      });
    }
    if (dir && !(last && last.powered)) return step();
    // A press can beat the idle check. Read power before sending the step.
    // Mute may also have changed on the receiver itself since the last key.
    s.cancel = request(target, null, function (state) {
      if (!state || (last && last.powered && !state.powered)) return done(false);
      if (dir) return step();
      write(state.muted ? 'muteOff' : 'muteOn', done);
    });
  }
  // Magic Remote repeats arrive faster than the readback delay. Sample during
  // the hold without interrupting a write or queuing reads behind a slow one.
  function partial(result) {
    // A pair preserves the starting half step, even when it was fractional.
    return pairedStep && last && (result.level - last.level) % 1 !== 0;
  }
  function showProgress(now) {
    if (s.progress || now - sampled < 100) return;
    sampled = now;
    s.progress = request(target, null, function (result) {
      s.progress = null;
      if (session !== s || !result || !controllable() || partial(result)) return;
      last = result;
      opts.onLevel(result);
    });
  }
  function press(dir) {
    if (session !== s || !s.keys) return;
    if (!controllable()) return lost();
    s.seen = true;
    clearTimeout(s.idle);
    clearTimeout(s.timer);
    s.timer = null;
    if (pending) {
      // Discard a read begun before the press. Its answer cannot confirm it.
      s.cancel();
      pending = again = false;
    }
    var now = Date.now();
    var repeating = dir && lastPress && now - lastPress < 350;
    lastPress = dir ? now : 0;
    if (!repeating) { cancelProgress(); sampled = now; }
    confirm = !!(dir && (repeating || target.steps === 2));
    s.writing = true;
    s.keys.key(dir);
    if (repeating && s.keys) showProgress(now);
  }
  function schedule(ms, settling) {
    clearTimeout(s.idle);
    s.timer = setTimeout(function () { s.timer = null; query(settling); }, ms);
  }
  // Unmuting on the receiver itself sends no TV key. A key can interrupt this read too.
  function checkMute() {
    if (s.keys && !s.timer && last && last.muted) query(false, true);
  }
  /**
   * @param {boolean} settling
   * @param {boolean} [background]
   */
  function query(settling, background) {
    if (session !== s || pending || s.writing) return;
    if (!available()) { stop(); return opts.onLevel({ level: -1 }); }
    cancelProgress();
    pending = true;
    var quiet = !!background || !s.seen;
    s.cancel = request(target, null, function (result, standby) {
      if (session !== s) return;
      pending = false;
      if (standby) return lost();
      if (again) { again = false; schedule(150, false); }
      if (!result || !available()) {
        if (!result && last && last.powered && !s.timer) schedule(3000, false);
        return lost(true);
      }
      known = true;
      missed = 0;
      watchPower(result);
      if (!s.keys && controllable()) {
        s.keys = networkVolume.relativeKeys(send, function () {
          s.writing = false;
          // Two acknowledged writes still showed the first step at 190 ms
          // on the CX. A changed but partial level escapes the unchanged-level retry.
          schedule(pairedStep ? 260 : 90, false);
        }, function () { s.writing = false; lost(); });
      }
      // A fast hold can still be half a step behind at 260 ms. Check once
      // after the burst, without extending the bar for an identical result.
      var same = last && result.level === last.level && result.muted === last.muted;
      if ((settling && same && confirm) || (background && same && result.powered && s.keys)) {
        confirm = false;
        return;
      }
      if (!quiet && !settling && !s.timer && (same || confirm)) {
        schedule(confirm ? 400 : 260, true);
        if (same || partial(result)) return;
      } else {
        confirm = false;
      }
      last = result;
      result.quiet = quiet;
      opts.onLevel(result);
    });
  }
  function message(r) {
    if (session !== s || !r || !r.volumeStatus) return;
    var now = r.volumeStatus, before = previous;
    previous = now;
    if (!before) return query(false);
    if (s.writing || !networkVolume.isKey(before, now, String(now.cause || r.cause || ''))) return;
    s.seen = true;
    if (pending) again = true;
    else if (!s.timer) schedule(90, false);
  }
  s.sub = new Subscription('com.webos.service.audio/master/getVolume', { subscribe: true }, null,
    { message: message, close: function () { previous = null; } });
  s.sub.start();
}

function available() { return !!profile && allowed(profile.id); }

// Whether it is the one to ask: not after it stopped answering where CEC could take over.
function ready() { return available() && !given; }

// One read, as to whether it answers again.
function check(cb) {
  var target = profile;
  if (!available()) return cb(false);
  request(target, null, function (result) { cb(!!result && profile === target); });
}

function controllable() { return available() && !!profile.control; }

function controller() { return session && session.keys && controllable() ? session.press : null; }

function configure(next, ctor, permitted) {
  // Reopening the key relay lost a press just after saving a new step size.
  // Keep it only for the same receiver between writes, never during a pair.
  if (next && session && session.keys && !session.writing && next.steps !== profile.steps &&
      next.id === profile.id && next.ip === profile.ip && permitted(next.id) &&
      JSON.stringify(next.xml) === JSON.stringify(profile.xml) &&
      JSON.stringify(next.control) === JSON.stringify(profile.control)) {
    allowed = permitted;
    profile.steps = next.steps;
    return;
  }
  stop();
  given = false;
  Subscription = ctor;
  allowed = permitted;
  profile = next && privateIp(next.ip) && valid(next.xml) && (!next.control || validControl(next.control)) ? next : null;
}

module.exports = { configure: configure, available: available, start: start, stop: stop, valid: valid,
  ready: ready, check: check, giveUp: function () { given = true; }, resume: function () { given = false; },
  checkMute: function () { if (session) session.checkMute(); },
  configured: function () { return !!profile; },
  validControl: validControl, controllable: controllable, controller: controller,
  targetChanged: function () { return !session || session.target !== profile; },
  keySeen: function () { return !!session && session.seen; } };
