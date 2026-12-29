'use strict';

var assert = require('assert');
var dgram = require('dgram');
var EventEmitter = require('events').EventEmitter;
var util = require('../server/lib/util');
var finder = require('../server/lib/bosefind');

// Timers run when the test says, to hold the search open between answers.
var realSet = global.setTimeout, realClear = global.clearTimeout, timers = [];
global.setTimeout = function (fn, ms) { timers.push({fn: fn, ms: ms}); return timers[timers.length - 1]; };
global.clearTimeout = function (timer) { timers = timers.filter(function (t) { return t !== timer; }); };
var clock = {tick: function (ms) {
  var due = timers.filter(function (t) { return t.ms <= ms; });
  timers = timers.filter(function (t) { return t.ms > ms; });
  due.sort(function (a, b) { return a.ms - b.ms; }).forEach(function (t) { t.fn(); });
}};

var SERVICE = '_bose-passport._tcp.local';
function num(n) { var b = util.allocBuffer(2); b.writeUInt16BE(n, 0); return b; }
function name(text) {
  return Buffer.concat(text.split('.').map(function (l) {
    return Buffer.concat([util.toBuffer(String.fromCharCode(l.length)), util.toBuffer(l)]);
  }).concat([util.allocBuffer(1)]));
}
function record(owner, type, data) {
  return Buffer.concat([owner, num(type), num(1), num(0), num(120), num(data.length), data]);
}
function answer(records) {
  return Buffer.concat([num(0), num(0x8400), num(0), num(records.length), num(0), num(0)].concat(records));
}
function txt(items) {
  return Buffer.concat(items.map(function (i) { return util.toBuffer(String.fromCharCode(i.length) + i); }));
}
// The instance is "Bar" and a pointer to the service's name, at 12, as a speaker shortens it.
var pointer = Buffer.concat([util.toBuffer('\x03Bar'), new Uint8Array([192, 12])].map(function (b) {
  if (Buffer.isBuffer(b)) return b;
  var out = util.allocBuffer(b.length); out[0] = b[0]; out[1] = b[1]; return out;
}));
var ptr = record(name(SERVICE), 12, pointer);
var full = answer([ptr, record(name('Bar.' + SERVICE), 16, txt(['GUID=bar-guid', 'PNAME=Bose Soundbar 700']))]);

assert.deepEqual(finder.parse(full), {id: 'bar-guid', instance: name('Bar.' + SERVICE), name: 'Bar', pname: 'Bose Soundbar 700'});
assert.strictEqual(finder.parse(answer([record(name('Bar._other._tcp.local'), 16, txt(['GUID=x']))])).id, null);
for (var cut = 0; cut < full.length; cut++) finder.parse(full.slice(0, cut));
var loop = answer([ptr]);
loop[12] = 192; loop[13] = 12;
assert.deepEqual(finder.parse(loop), {id: null, instance: null}, 'a pointer to itself ends');

var socket, sent, closed;
var createSocket = dgram.createSocket;
dgram.createSocket = function () {
  socket = new EventEmitter();
  sent = [];
  closed = false;
  socket.bind = function (port, ready) { ready(); };
  socket.close = function () { closed = true; };
  socket.send = function (packet, from, length, port, to) { sent.push({packet: packet, port: port, to: to}); };
  return socket;
};
function find(host) {
  var got = {list: null};
  finder.find(host, function (err, list) { got.list = list; });
  return got;
}

try {
  var one = find('192.168.1.7');
  clock.tick(0);
  assert.deepEqual(sent.map(function (s) { return s.to + ':' + s.port; }), ['224.0.0.251:5353', '192.168.1.7:5353']);
  socket.emit('message', full, {address: '192.168.1.8'});
  assert.strictEqual(one.list, null, 'another speaker');
  socket.emit('message', full, {address: '192.168.1.7'});
  assert.deepEqual(one.list, [{host: '192.168.1.7', id: 'bar-guid', name: 'Bar', pname: 'Bose Soundbar 700'}]);
  assert(closed);

  var all = find(null);
  clock.tick(0);
  assert.strictEqual(sent.length, 1);
  socket.emit('message', answer([ptr]), {address: '192.168.1.7'});
  socket.emit('message', answer([ptr]), {address: '192.168.1.7'});
  assert.strictEqual(sent.length, 2, 'asked for once');
  assert.strictEqual(sent[1].to, '192.168.1.7', 'asks for the record that did not come');
  assert(sent[1].packet.toString('binary').indexOf('Bar') !== -1);
  socket.emit('message', full, {address: '192.168.1.7'});
  socket.emit('message', full, {address: '192.168.1.7'});
  socket.emit('message', full, {address: '203.0.113.7'});
  // A separate TXT answer still names its owner. No model is required.
  socket.emit('message', answer([record(name('Cucina.' + SERVICE), 16, txt(['GUID=other']))]), {address: '192.168.1.8'});
  assert.strictEqual(all.list, null);
  clock.tick(3000);
  assert.strictEqual(all.list.length, 2);
  assert.deepEqual(all.list[1], {host: '192.168.1.8', id: 'other', name: 'Cucina', pname: ''});

  // Each round asks again, as an answer can be lost.
  find(null);
  clock.tick(0);
  socket.emit('message', answer([ptr]), {address: '192.168.1.7'});
  clock.tick(500);
  socket.emit('message', answer([ptr]), {address: '192.168.1.7'});
  assert.strictEqual(sent.length, 4);
  clock.tick(3000);

  // The name goes back byte for byte: a dot in a label does not split it, and it need not be UTF-8.
  ['St. John', '\xff\xfe\xe9'].forEach(function (label) {
    var owner = Buffer.concat([util.toBuffer(String.fromCharCode(label.length) + label, 'binary'), name(SERVICE)]);
    find(null);
    clock.tick(0);
    socket.emit('message', answer([record(name(SERVICE), 12, owner)]), {address: '192.168.1.7'});
    assert.strictEqual(sent[1].packet.slice(12, -4).toString('hex'), owner.toString('hex'));
    clock.tick(3000);
  });

  // A name longer than DNS allows, and one device answering for many.
  var letters = function (n) { return Array(n + 1).join('a'); };
  var long = [letters(63), letters(63), letters(63), letters(63)].join('.');
  assert.strictEqual(finder.parse(answer([record(name(SERVICE), 12, name(long + '.' + SERVICE))])).instance, null);
  var many = find(null);
  clock.tick(0);
  for (var i = 0; i < 40; i++) {
    socket.emit('message', answer([record(name(SERVICE), 12, name('n' + i + '.' + SERVICE))]), {address: '192.168.1.7'});
  }
  assert.strictEqual(sent.length, 17);
  for (i = 0; i < 40; i++) {
    socket.emit('message', answer([record(name(letters(60) + '.' + letters(60) + '.' + SERVICE), 16,
      txt(['GUID=g' + i, 'PNAME=' + letters(100)]))]), {address: '192.168.1.7'});
  }
  clock.tick(3000);
  assert.strictEqual(many.list.length, 16);
  assert.strictEqual(many.list[0].name.length, 64);
  assert.strictEqual(many.list[0].pname.length, 64);

  var none = find(null);
  clock.tick(3000);
  assert.deepEqual(none.list, []);
  console.log('test-bosefind.js passed');
} finally {
  dgram.createSocket = createSocket;
  global.setTimeout = realSet;
  global.clearTimeout = realClear;
}
