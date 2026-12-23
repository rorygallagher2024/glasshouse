'use strict';

var assert = require('assert');
var tls = require('tls');
var crypto = require('crypto');
var EventEmitter = require('events').EventEmitter;
var util = require('../server/lib/util');
var bose = require('../server/lib/bose');
var volume = require('../server/lib/networkvolume');
var clock = require('./fake-clock');
clock.install();

var cert = util.toBuffer('test certificate');
var target = {host: '192.168.1.7', id: 'bar', token: 'test-token',
  sha256: crypto.createHash('sha256').update(cert).digest('hex')};
var socket, connect, sent, requests = [], status = 200, level = 21, muted = true;
tls.connect = function (options, connected) {
  assert.strictEqual(options.port, 8082);
  assert.strictEqual(options.host, target.host);
  connect = connected;
  sent = false;
  socket = new EventEmitter();
  socket.getPeerCertificate = function () { return {raw: cert}; };
  socket.destroy = function () { socket.emit('close'); };
  socket.write = function (data) {
    sent = true;
    if (typeof data === 'string') {
      assert.strictEqual(data.indexOf(target.token), -1);
      var key = /Sec-WebSocket-Key: (\S+)/.exec(data)[1];
      var accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      socket.emit('data', util.toBuffer('HTTP/1.1 101 Switching Protocols\r\nSec-WebSocket-'));
      socket.emit('data', util.toBuffer('Accept: ' + accept + '\r\nSec-WebSocket-Protocol: eco2\r\n\r\n'));
      return;
    }
    assert.strictEqual(data[1], 254);
    var body = data.slice(8);
    for (var i = 0; i < body.length; i++) body[i] ^= data[4 + i % 4];
    var message = JSON.parse(body.toString());
    assert.strictEqual(message.header.token, target.token);
    assert.strictEqual(message.header.device, target.id);
    assert.strictEqual(message.header.resource, '/audio/volume');
    requests.push(message.header.method);
    if (message.header.method === 'PUT') level = message.body.value;
    var response = util.toBuffer(JSON.stringify({header: {device: 'bar', resource: '/audio/volume',
      reqID: 1, msgtype: 'RESPONSE', status: status}, body: {value: level, muted: muted}}));
    var header = util.allocBuffer(4);
    header[0] = 129;
    header[1] = 126;
    header.writeUInt16BE(response.length, 2);
    socket.emit('data', header);
    socket.emit('data', response.slice(0, 7));
    socket.emit('data', response.slice(7));
  };
  return socket;
};

var failed = 0;
function rejected(err) { assert(err); failed++; }
var pin = target.sha256;
target.sha256 = 'wrong';
bose.volume(target, rejected);
connect();
assert(!sent);
target.sha256 = pin;
status = 401;
bose.volume(target, rejected);
connect();
status = 200;
level = 101;
bose.volume(target, rejected);
connect();
bose.setVolume(target, -1, rejected);
assert.strictEqual(failed, 4);

var speakerBar = require('../server/lib/speakerbar');
var audio, output, written, log = false;
function Subscription(uri, payload, app, handlers) {
  if (uri.indexOf('getSystemSettings') >= 0) output = handlers.message;
  else audio = handlers.message;
}
Subscription.prototype.start = Subscription.prototype.stop = function () {};
volume.init({driver: bose, target: function () { return target; }, subscription: Subscription});
speakerBar.init({networkVolume: volume, subscription: Subscription, enabled: function () { return true; },
  cecVolume: {hasLog: function () { return log; }}});
speakerBar.refresh();
output({settings: {soundOutput: 'external_arc'}});
assert.strictEqual(speakerBar.state(), null);
level = 21;
audio({volumeStatus: {volume: 60, soundOutput: 'external_arc'}});
connect();
assert.deepEqual(speakerBar.state(), {level: 21, muted: true, control: 'level'});
speakerBar.setVolume(16, function (r) { written = r.ok; });
connect();
assert.strictEqual(written, true);
assert.strictEqual(level, 16);
assert.strictEqual(requests.pop(), 'PUT');
function refusesWrite() {
  var refused = false;
  speakerBar.setVolume(50, function (r) { refused = !r.ok; });
  assert(refused);
}
log = true;
refusesWrite();
log = false;
output({settings: {soundOutput: 'tv_speaker'}});
assert.strictEqual(speakerBar.state(), null);
refusesWrite();
speakerBar.stop();
console.log('test-bose.js passed');
