/* Experimental read-only receiver source. Only the owner supplies an address.
 * A profile describes a fixed XML status document, never code or a request body. */
'use strict';
var net = require('net');
var os = require('os');
var http = require('http');
var profile = null, session = null, Subscription = null, allowed = null;
var given = false;         // given up on, until it answers again or is set up anew

function valid(p) {
  return p && typeof p.path === 'string' && /^\/[a-zA-Z0-9_\/-]{1,100}\.xml$/.test(p.path) &&
    p.path.indexOf('//') < 0 && (p.port === 80 || p.port === 8080) &&
    typeof p.offset === 'number' && Math.abs(p.offset) <= 100 &&
    [p.volume, p.mute, p.value].every(function (tag) {
      return typeof tag === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(tag);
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
  if (!/^-?\d+(\.\d+)?$/.test(raw) || !/^(on|off|0|1)$/i.test(mute)) return null;
  var n = Number(raw) + p.offset;
  return n >= 0 && n <= 100 && n * 2 % 1 === 0 ? { level: n, muted: /^(on|1)$/i.test(mute) } : null;
}

function read(target, cb) {
  var p = target.xml, done = false, text = '';
  var req = http.get({ host: target.ip, port: p.port, path: p.path, agent: false }, function (res) {
    if (res.statusCode !== 200) return finish(null);
    res.setEncoding('utf8');
    res.on('data', function (chunk) {
      if (text.length + chunk.length > 32768) return finish(null);
      text += chunk;
    });
    res.on('error', fail);
    res.on('end', function () { finish(parse(p, text)); });
  });
  var timeout = setTimeout(fail, 900);
  req.on('error', fail);
  function fail() { finish(null); }
  function finish(result) {
    if (done) return;
    done = true;
    clearTimeout(timeout);
    if (!result) req.abort();
    cb(result);
  }
  return fail;
}

function stop() {
  var s = session;
  session = null;
  if (!s) return;
  clearTimeout(s.timer);
  if (s.cancel) s.cancel();
  s.sub.stop();
}

function start(opts) {
  stop();
  if (!available()) return;
  var target = profile;
  var s = session = { target: target, seen: false, sub: null, timer: null, cancel: null };
  var previous = null, pending = false, again = false, last = null, known = false, missed = 0;
  function schedule(ms, settling) {
    s.timer = setTimeout(function () { s.timer = null; query(settling); }, ms);
  }
  function query(settling) {
    if (session !== s || pending) return;
    if (!available()) { stop(); return opts.onLevel({ level: -1 }); }
    pending = true;
    var quiet = !s.seen;
    s.cancel = read(target, function (result) {
      if (session !== s) return;
      pending = false;
      if (again) { again = false; schedule(150, false); }
      if (!result || !available()) {
        last = null;
        // One that has answered is allowed one missed answer before CEC takes over.
        return opts.onLevel({ level: -1, gone: !known || ++missed > 1 });
      }
      known = true;
      missed = 0;
      // A receiver can answer before HDMI has applied the key. Retry an
      // unchanged level just once, never poll while the remote is idle.
      if (!quiet && !settling && !s.timer && last &&
          result.level === last.level && result.muted === last.muted) {
        return schedule(260, true);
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
    if (before.soundOutput !== now.soundOutput) return;
    if (!/^(volume|mute|unmute)/i.test(now.cause || r.cause || '') &&
        before.volume === now.volume && before.muteStatus === now.muteStatus &&
        JSON.stringify(before) !== JSON.stringify(now)) return;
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
  read(target, function (result) { cb(!!result && profile === target); });
}

function configure(next, ctor, permitted) {
  Subscription = ctor;
  allowed = permitted;
  given = false;
  profile = next && privateIp(next.ip) && valid(next.xml) ? next : null;
}

module.exports = { configure: configure, available: available, ready: ready, check: check,
  giveUp: function () { given = true; }, resume: function () { given = false; }, start: start, stop: stop, valid: valid,
  targetChanged: function () { return !!session && session.target !== profile; },
  keySeen: function () { return !!session && session.seen; } };
