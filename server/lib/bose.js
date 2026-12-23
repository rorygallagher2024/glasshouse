'use strict';

var crypto = require('crypto');
var tls = require('tls');
var fs = require('fs');
var util = require('./util');
var sonos = require('./sonos');

// Keep the control token out of config exports and the dashboard.
function load(file) {
  try {
    var stat = fs.lstatSync(file);
    if (!stat.isFile() || (stat.mode & 63) || stat.size > 16384) return null;
    var bar = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (bar && sonos.validHost(bar.host) && typeof bar.id === 'string' && /^[\w-]{1,128}$/.test(bar.id) &&
        typeof bar.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(bar.sha256) &&
        typeof bar.token === 'string' && bar.token.length && bar.token.length <= 12000) return bar;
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

// Bose Music's eco2 protocol, as documented by pybose. One request per
// connection so a late reply cannot be mistaken for another key's level.
function request(bar, value, done) {
  var socket, ended = false, upgraded = false, pending = util.allocBuffer(0);
  var key = crypto.randomBytes(16).toString('base64');
  var accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  var timer = setTimeout(fail, 1400);
  function finish(error, result) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    if (socket) socket.destroy();
    done(error, result);
  }
  function fail() { finish('unavailable', null); }

  function connected() {
    // The device uses a self-signed certificate. Pin the leaf before sending any data.
    var cert = socket.getPeerCertificate();
    if (!cert || !cert.raw || crypto.createHash('sha256').update(cert.raw).digest('hex') !== bar.sha256.toLowerCase()) return fail();
    socket.write('GET /?product=Madrid-iOS:31019F02-F01F-4E73-B495-B96D33AD3664 HTTP/1.1\r\n' +
      'Host: ' + bar.host + ':8082\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: eco2\r\nSec-WebSocket-Key: ' + key + '\r\n\r\n');
  }

  function upgrade(headers) {
    var match = /^Sec-WebSocket-Accept:[ \t]*(\S+)[ \t]*$/im.exec(headers);
    if (!/^HTTP\/1\.1 101\b/.test(headers) || !match || match[1] !== accept ||
        !/^Sec-WebSocket-Protocol:[ \t]*eco2[ \t]*$/im.test(headers)) return fail();
    upgraded = true;
    var message = {header: {device: bar.id, method: value === null ? 'GET' : 'PUT',
      msgtype: 'REQUEST', reqID: 1, resource: '/audio/volume', status: 200, token: bar.token, version: 1},
      body: value === null ? {} : {value: value}};
    socket.write(frame(util.toBuffer(JSON.stringify(message)), 1));
  }

  function receive(chunk) {
    if (ended) return;
    if (pending.length + chunk.length > 65536) return fail();
    pending = Buffer.concat([pending, chunk]);
    if (!upgraded) {
      var split = pending.toString('binary').indexOf('\r\n\r\n');
      if (split < 0) return;
      var headers = pending.toString('binary', 0, split);
      pending = pending.slice(split + 4);
      upgrade(headers);
    }
    while (!ended && pending.length >= 2) {
      var kind = pending[0], size = pending[1], offset = 2;
      if (size > 126) return fail();
      if (size === 126) {
        if (pending.length < 4) return;
        size = pending.readUInt16BE(2);
        offset = 4;
      }
      if (pending.length < offset + size) return;
      var body = pending.slice(offset, offset + size);
      pending = pending.slice(offset + size);
      if (kind === 137 && size <= 125) { socket.write(frame(body, 10)); continue; }
      if (kind !== 129) return fail();
      var reply;
      try { reply = JSON.parse(body.toString('utf8')); } catch (e) { return fail(); }
      var h = reply && reply.header, data = reply && reply.body;
      if (!h || h.msgtype !== 'RESPONSE' || h.reqID !== 1) continue;
      if (h.device !== bar.id || h.resource !== '/audio/volume' || h.status !== 200) return fail();
      if (value !== null) return finish(null, null);
      if (!data || !validLevel(data.value) || typeof data.muted !== 'boolean') return fail();
      finish(null, {level: data.value, muted: data.muted});
    }
  }

  try {
    socket = tls.connect({host: bar.host, port: 8082, rejectUnauthorized: false}, connected);
    socket.on('error', fail);
    socket.on('close', fail);
    socket.on('data', receive);
  } catch (e) { fail(); }
}

function validLevel(value) {
  return typeof value === 'number' && value >= 0 && value <= 100 && value % 1 === 0;
}

exports.load = load;
exports.volume = function (bar, done) { request(bar, null, done); };
exports.setVolume = function (bar, value, done) {
  if (!validLevel(value)) return done('invalid');
  request(bar, value, done);
};
