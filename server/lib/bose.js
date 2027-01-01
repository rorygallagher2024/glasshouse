/*
 * lib/bose.js - a Bose soundbar's volume, a driver for lib/networkvolume.js
 *
 * Bose Music's eco2 protocol, as documented by pybose: JSON messages over a
 * WebSocket on port 8082, each with the control token lib/boseauth keeps. The
 * soundbar signs its own certificate, so its fingerprint from the pairing is
 * checked before anything is sent.
 *
 * One connection (a link) carries the requests and, while the volume is
 * followed, the soundbar's own word of each change. A reply is matched to its
 * request by number, and one that does not come ends the link: after the TV
 * slept it can look open with nobody at the other end.
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

var crypto = require('crypto');
var tls = require('tls');
var fs = require('fs');
var auth = require('./boseauth');
var util = require('./util');

// Keep the control token out of config exports and the dashboard.
function load(file, opts) {
  try {
    var stat = fs.lstatSync(file);
    if (!stat.isFile() || (stat.mode & 63) || stat.size > auth.MAX_PAIRING_BYTES) return null;
    var bar = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!auth.validPairing(bar)) return null;
    bar.make = 'bose';
    if (!bar.azureRefreshToken) return bar;
    var session = auth.start(file, bar, opts);
    return {make: 'bose', host: bar.host, id: bar.id, sha256: bar.sha256, name: bar.name, model: bar.model,
      accessToken: session.current, onWake: session.onWake, stop: session.stop,
      signedOut: session.signedOut, usable: session.usable, renewing: session.renewing,
      told: session.told, keep: session.keep};
  } catch (e) {}
  return null;
}

function frame(payload, opcode) {
  var offset = payload.length < 126 ? 2 : 4;
  var out = util.allocBuffer(offset + 4 + payload.length);
  var mask = crypto.randomBytes(4);
  out[0] = 128 | opcode;
  out[1] = offset === 2 ? 128 | payload.length : 254;
  if (offset === 4) out.writeUInt16BE(payload.length, 2);
  for (var j = 0; j < 4; j++) out[offset + j] = mask[j];
  for (var i = 0; i < payload.length; i++) out[offset + 4 + i] = payload[i] ^ mask[i % 4];
  return out;
}

var VOLUME = '/audio/volume';
var ANSWER_MS = 1400;
// How long a link nobody follows is kept, for the next press.
var IDLE_MS = 15000;
// Unplugged, it does not close the link: that shows in one to two of these.
var PING_MS = 10000;
// The wait after a link that failed, twice as long after each one more.
var RETRY_MS = 5000;
var RETRY_MAX_MS = 60000;
var MAX_BYTES = 65536;
var links = [];

function openLink(bar) {
  var link = {bar: bar, ended: false, ready: false, asked: {}, waiting: 0, listener: null,
    request: request, end: end, listen: listen};
  var queue = [], nextId = 1, upgraded = false, pending = util.allocBuffer(0);
  var idle = null, ping = null, heard = true, socket = null;
  var key = crypto.randomBytes(16).toString('base64');
  var accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');

  function end() {
    if (link.ended) return;
    link.ended = true;
    clearTimeout(idle);
    clearInterval(ping);
    links.splice(links.indexOf(link), 1);
    if (socket) socket.destroy();
    var asked = link.asked;
    link.asked = {};
    Object.keys(asked).forEach(function (id) { asked[id].finish('unavailable'); });
    if (link.listener) link.listener.closed();
    // Another device can have its address now, which the certificate gives away.
    if (!upgraded && bar.notReached) bar.notReached();
  }

  function rest() {
    clearTimeout(idle);
    if (link.ended || link.waiting || link.listener) return;
    idle = setTimeout(end, IDLE_MS);
    if (idle.unref) idle.unref();
  }

  // ask: { method, resource, body, version, read }. read(body) gives the result, null for a body that is not one.
  function request(ask, done) {
    var id = nextId++;
    var timer = setTimeout(function () {
      if (ask.optional && link.ready) link.asked[id].finish('unavailable');
      else end();
    }, ANSWER_MS);
    clearTimeout(idle);
    link.waiting++;
    link.asked[id] = {ask: ask, finish: function (err, result) {
      clearTimeout(timer);
      delete link.asked[id];
      link.waiting--;
      rest();
      done(err, result);
    }};
    if (link.ready) send(id);
    else queue.push(id);
  }

  function send(id) {
    var item = link.asked[id];
    if (!item) return;
    var token = controlToken(bar);
    if (!token) return item.finish('unavailable');
    socket.write(frame(util.toBuffer(JSON.stringify({header: {device: bar.id, method: item.ask.method,
      msgtype: 'REQUEST', reqID: id, resource: item.ask.resource, status: 200, token: token,
      version: item.ask.version || 1}, body: item.ask.body || {}})), 1));
  }

  // { volume(body), closed() }, or null to let go.
  function listen(listener) {
    link.listener = listener;
    clearInterval(ping);
    if (link.ended) return;
    rest();
    if (!listener) return;
    heard = true;
    ping = setInterval(function () {
      if (!link.ready) return;
      if (!heard) return end();
      heard = false;
      socket.write(frame(util.allocBuffer(0), 9));
    }, PING_MS);
    if (ping.unref) ping.unref();
  }

  function connected() {
    if (link.ended) return;
    // Pin the certificate before sending any data.
    var cert = socket.getPeerCertificate();
    if (!cert || !cert.raw || crypto.createHash('sha256').update(cert.raw).digest('hex') !== bar.sha256.toLowerCase()) return end();
    socket.write('GET /?product=Madrid-iOS:31019F02-F01F-4E73-B495-B96D33AD3664 HTTP/1.1\r\n' +
      'Host: ' + bar.host + ':8082\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: eco2\r\nSec-WebSocket-Key: ' + key + '\r\n\r\n');
  }

  function upgrade(headers) {
    var match = /^Sec-WebSocket-Accept:[ \t]*(\S+)[ \t]*$/im.exec(headers);
    if (!/^HTTP\/1\.1 101\b/.test(headers) || !match || match[1] !== accept ||
        !/^Sec-WebSocket-Protocol:[ \t]*eco2[ \t]*$/im.test(headers)) return end();
    upgraded = link.ready = true;
    queue.splice(0).forEach(send);
  }

  function message(text) {
    var reply;
    try { reply = JSON.parse(text); } catch (e) { return end(); }
    var h = reply && reply.header, data = reply && reply.body;
    if (!h || h.device !== bar.id) return;
    // The Soundbar 700 omits msgtype on changes. Replies carry a request ID and status.
    if (h.msgtype === 'NOTIFY' || (h.msgtype === undefined && h.reqID === undefined && h.status === undefined)) {
      if (h.resource === VOLUME && link.listener) link.listener.volume(data);
      return;
    }
    var item = h.msgtype === 'RESPONSE' && link.asked[h.reqID];
    if (!item || h.resource !== item.ask.resource) return;
    // A token not taken says nothing of whether the soundbar knows the request.
    if (h.status !== 200) return item.finish(h.status === 401 || h.status === 403 ? 'denied' : 'refused');
    var result = item.ask.read ? data && item.ask.read(data) : {};
    item.finish(result ? null : 'unavailable', result || null);
  }

  function receive(chunk) {
    if (link.ended) return;
    heard = true;
    if (pending.length + chunk.length > MAX_BYTES) return end();
    pending = Buffer.concat([pending, chunk]);
    if (!upgraded) {
      var split = pending.toString('binary').indexOf('\r\n\r\n');
      if (split < 0) return;
      var headers = pending.toString('binary', 0, split);
      pending = pending.slice(split + 4);
      upgrade(headers);
    }
    while (!link.ended && pending.length >= 2) {
      var kind = pending[0], size = pending[1], offset = 2;
      if (size > 126) return end();
      if (size === 126) {
        if (pending.length < 4) return;
        size = pending.readUInt16BE(2);
        offset = 4;
      }
      if (pending.length < offset + size) return;
      var body = pending.slice(offset, offset + size);
      pending = pending.slice(offset + size);
      if (kind === 137 && size <= 125) socket.write(frame(body, 10));
      else if (kind === 129) message(body.toString('utf8'));
      else if (kind !== 138) return end();
    }
  }

  links.push(link);
  var options = {host: bar.host, port: 8082, rejectUnauthorized: false};
  if (util.tlsCurves) options.ecdhCurve = util.tlsCurves;
  try {
    socket = tls.connect(options, connected);
    // A press is a few hundred bytes, which must not wait for more.
    socket.setNoDelay(true);
    socket.on('error', end);
    socket.on('close', end);
    socket.on('data', receive);
  } catch (e) {
    // Not from here, as whoever asked for the link has yet to make its request.
    process.nextTick(end);
  }
  return link;
}

function controlToken(bar) {
  return bar.accessToken ? bar.accessToken() : bar.token;
}

function linkFor(bar) {
  for (var i = 0; i < links.length; i++) if (links[i].bar === bar) return links[i];
  return openLink(bar);
}

function request(bar, ask, done) {
  if (!controlToken(bar)) return done('unavailable');
  linkFor(bar).request(ask, done);
}

function validLevel(value) {
  return typeof value === 'number' && value >= 0 && value <= 100 && value % 1 === 0;
}

function readVolume(body) {
  return validLevel(body.value) && typeof body.muted === 'boolean' ? {level: body.value, muted: body.muted} : null;
}

function readName(body) {
  var name = body.name || body.productName;
  return typeof name === 'string' && name ? name.slice(0, 64) : null;
}

function volume(bar, done) {
  request(bar, {method: 'GET', resource: VOLUME, read: readVolume}, done);
}

function put(bar, resource, body, done) {
  request(bar, {method: 'PUT', resource: resource, body: body,
    read: function (reply) { return {level: validLevel(reply.value) ? reply.value : null}; }}, done);
}

function setVolume(bar, level, done) {
  if (!validLevel(level)) return done('invalid');
  put(bar, VOLUME, {value: level}, function (err, r) {
    done(err, err ? null : {level: r.level === null ? level : r.level});
  });
}

// By the soundbar's own step, so from its level as it is. One without it is read first, for the same reason.
function setRelativeVolume(bar, delta, done) {
  if (bar.noSteps) return stepFromRead(bar, delta, done);
  put(bar, VOLUME + (delta < 0 ? '/decrement' : '/increment'), {delta: Math.abs(delta)}, function (err, r) {
    if (err !== 'refused') return done(err, r);
    bar.noSteps = true;
    stepFromRead(bar, delta, done);
  });
}

function stepFromRead(bar, delta, done) {
  volume(bar, function (err, now) {
    if (err) return done(err);
    setVolume(bar, Math.max(0, Math.min(100, now.level + delta)), done);
  });
}

function setMute(bar, muted, done) {
  put(bar, VOLUME, {muted: !!muted}, done);
}

/*
 * The level and mute as they change, for as long as it is followed. A link that
 * ends is made again after RETRY_MS, then less and less often up to every
 * RETRY_MAX_MS, or at once by reconnect() or where it had
 * been up for a while. onGone(): one made did not get an answer.
 */
function subscribe(bar, onEvent, onGone) {
  var link = null, timer = null, paused = false, stopped = false, again = false;
  var answeredAt = 0, retryMs = RETRY_MS;
  var listener = {
    volume: function (body) { tell(body && readVolume(body), false); },
    closed: function () {
      var answered = answeredAt;
      link = null;
      answeredAt = 0;
      if (answered) retryMs = RETRY_MS;
      if (again || (answered && util.monotonicMs() - answered >= RETRY_MS)) return connect();
      retry();
      if (!answered && !paused && !stopped && onGone) onGone();
    }
  };

  function tell(r, initial) {
    if (r && !paused && !stopped) onEvent({level: r.level, muted: r.muted, initial: initial});
  }

  function retry() {
    clearTimeout(timer);
    if (paused || stopped) return;
    timer = setTimeout(connect, retryMs);
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    if (timer.unref) timer.unref();
  }

  function connect() {
    clearTimeout(timer);
    again = false;
    if (paused || stopped || link) return;
    if (!controlToken(bar)) return retry();
    var mine = link = linkFor(bar);
    mine.listen(listener);
    mine.request({method: 'PUT', resource: '/subscription', version: 2,
      body: {notifications: [{resource: VOLUME, version: 1}]}}, function (err) {
      if (link !== mine) return;
      if (!err || err === 'refused' || err === 'denied') answeredAt = util.monotonicMs();
      if (err === 'denied' && onGone) onGone();
      if (err) return;
      volume(bar, function (failed, r) {
        if (!failed && link === mine) tell(r, true);
      });
    });
  }

  function letGo() {
    clearTimeout(timer);
    again = false;
    var old = link;
    link = null;
    answeredAt = 0;
    if (!old) return;
    old.listen(null);
    if (!old.waiting) old.end();
  }

  connect();
  return {
    reconnect: function () {
      paused = false;
      retryMs = RETRY_MS;
      // A request under way tells by itself whether the soundbar is still there.
      if (link && link.waiting) {
        // One still being made is new already.
        again = link.ready;
        return;
      }
      letGo();
      connect();
    },
    pause: function () { paused = true; letGo(); },
    stop: function () { stopped = true; letGo(); }
  };
}

/*
 * The SHA-256 of the certificate at an address, for pairing. The soundbar
 * signs its own, so the first one seen is trusted and later ones must match.
 */
function fingerprint(host, done) {
  var socket, ended = false;
  var timer = setTimeout(function () { finish('unavailable'); }, 4000);
  function finish(err, result) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    if (socket) socket.destroy();
    done(err, result);
  }
  function fail() { finish('unavailable'); }
  try {
    var options = {host: host, port: 8082, rejectUnauthorized: false};
    if (util.tlsCurves) options.ecdhCurve = util.tlsCurves;
    socket = tls.connect(options, function () {
      var cert = socket.getPeerCertificate();
      if (!cert || !cert.raw) return fail();
      finish(null, crypto.createHash('sha256').update(cert.raw).digest('hex'));
    });
    socket.on('error', fail);
    socket.on('close', fail);
  } catch (e) { fail(); }
}

exports.load = load;
exports.fingerprint = fingerprint;
// The name its owner gave it.
exports.name = function (bar, done) { request(bar, {method: 'GET', resource: '/system/info', read: readName}, done); };
exports.volume = volume;
exports.setVolume = setVolume;
exports.setRelativeVolume = setRelativeVolume;
exports.setMute = setMute;
exports.subscribe = subscribe;
// Whether its sign-in gives a token now.
exports.ready = function (bar) { return !!controlToken(bar); };
// A Soundbar 700 (a C1).
exports.cecStep = 1;

// Optional dashboard reads share the volume link. A missing setting must not
// tear down the subscription or discard another command in flight.
exports.settingRequest = function (bar, method, resource, body, done) {
  request(bar, {method: method, resource: resource, body: body, optional: true,
    read: method === 'GET' ? function (data) { return data; } : null}, done);
};
