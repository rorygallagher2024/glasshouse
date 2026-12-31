/**
 * test/test-sonosfind.js - finding Sonos soundbars on the network, pairing
 * one without its address and following one that the router moved
 *
 * Strict ES5: runs on node 0.10.
 */
'use strict';

var assert = require('assert');
var dgram = require('dgram');
var EventEmitter = require('events').EventEmitter;
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var PassThrough = require('stream').PassThrough;
var clock = require('./fake-clock');
clock.install();
var util = require('../server/lib/util');
var finder = require('../server/lib/sonosfind');
var sonos = require('../server/lib/sonos');
var routes = require('../server/lib/routes');

function uuid(n) { return 'uuid:RINCON_AABBCCDDEE0' + n + '01400'; }
function reply(id) {
  return util.toBuffer(['HTTP/1.1 200 OK', 'CACHE-CONTROL: max-age = 1800', 'EXT:',
    'ST: urn:schemas-upnp-org:device:ZonePlayer:1',
    'USN: ' + id + '::urn:schemas-upnp-org:device:ZonePlayer:1', '', ''].join('\r\n'));
}

// The household: address -> its device. answers: whether the search reaches it.
var home = {}, searches = 0, sent = [], open = 0;
function speaker(id, model, room) { return {id: id, model: model, room: room, answers: true}; }

dgram.createSocket = function () {
  var socket = new EventEmitter();
  searches++;
  open++;
  socket.bind = function (port, ready) { process.nextTick(ready); };
  socket.close = function () { open--; };
  socket.send = function (packet, from, length, port, to) {
    sent.push(to + ':' + port);
    assert(/^M-SEARCH \* HTTP\/1\.1\r\n[\s\S]*ZonePlayer:1\r\n\r\n$/.test(packet.toString('utf8')));
    Object.keys(home).forEach(function (host) {
      if (home[host].answers) socket.emit('message', reply(home[host].claims || home[host].id), {address: host});
    });
  };
  return socket;
};

http.request = function (options, onResponse) {
  var req = new EventEmitter();
  req.abort = function () {};
  req.end = function () {
    process.nextTick(function () {
      var device = home[options.host];
      if (!device) return req.emit('error', new Error('unreachable'));
      var res = new EventEmitter();
      res.statusCode = options.path === '/xml/device_description.xml' ? 200 : 500;
      res.setEncoding = function () {};
      onResponse(res);
      res.emit('data', '<root><modelName>' + device.model + '</modelName><UDN>' + device.id + '</UDN><roomName>' +
        device.room + '</roomName></root>');
      res.emit('end');
    });
  };
  return req;
};

assert.strictEqual(finder.parse(reply(uuid(1))), uuid(1));
['NOTIFY * HTTP/1.1\r\nUSN: ' + uuid(1) + '\r\n', 'HTTP/1.1 200 OK\r\nUSN: uuid:other::x\r\n', ''].forEach(function (text) {
  assert.strictEqual(finder.parse(util.toBuffer(text)), null);
});

var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'sonosfind-')) : path.join(os.tmpdir(), 'sonosfind-' + process.pid);
if (!fs.existsSync(dir)) fs.mkdirSync(dir);
var file = path.join(dir, 'config.json');
var config, told;
function server(paired) {
  config = {allowControl: true, token: '', port: 8080, sonos: paired};
  told = 0;
  fs.writeFileSync(file, JSON.stringify({sonos: paired}));
  sonos.forget();
  routes.init({config: config, configFile: file, remoteKeys: {soundSystemChanged: function () { told++; }}});
}
function saved() { return JSON.parse(fs.readFileSync(file, 'utf8')).sonos; }
function request(body, done) {
  var req = new PassThrough();
  req.url = '/api/audio/sonos';
  req.method = body ? 'POST' : 'GET';
  req.headers = {host: '127.0.0.1', 'content-type': 'application/json', origin: 'http://127.0.0.1'};
  req.connection = {remoteAddress: '127.0.0.1'};
  routes.handleRequest(req, {writeHead: function () {}, end: function (text) { done(JSON.parse(text)); }});
  req.end(body ? JSON.stringify(body) : '');
}

var steps = [];

// Only soundbars, each once, on the local network, and with the ID it answered with.
steps.push(function (next) {
  home = {
    '192.168.1.5': speaker(uuid(1), 'Sonos Beam', 'Kid&apos;s &amp; TV'),
    '192.168.1.6': speaker(uuid(2), 'Sonos One', 'Kitchen'),
    '192.168.1.7': speaker(uuid(3), 'Sonos Arc', 'Den'),
    '203.0.113.7': speaker(uuid(4), 'Sonos Arc', 'Elsewhere')
  };
  home['192.168.1.7'].claims = uuid(5);
  finder.soundbars(function (found) {
    assert.deepEqual(found, [{host: '192.168.1.5', id: uuid(1), model: 'Sonos Beam', room: 'Kid\'s & TV'}]);
    assert.deepEqual(sent, ['239.255.255.250:1900', '239.255.255.250:1900', '239.255.255.250:1900']);
    assert.strictEqual(open, 0);
    next();
  });
});

// One is paired at once.
steps.push(function (next) {
  server(null);
  request({action: 'connect', host: '', id: ''}, function () {
    assert.deepEqual(saved(), {host: '192.168.1.5', id: uuid(1)});
    assert.strictEqual(config.sonos.host, '192.168.1.5');
    assert.strictEqual(told, 1);
    next();
  });
});

// Several are listed, and none is paired until one is chosen.
steps.push(function (next) {
  home['192.168.1.7'].claims = null;
  server(null);
  request({action: 'connect', host: '', id: ''}, function (r) {
    assert.strictEqual(r.reason, 'several');
    assert.deepEqual(r.list, [{host: '192.168.1.5', name: 'Kid\'s & TV', pname: 'Sonos Beam'},
      {host: '192.168.1.7', name: 'Den', pname: 'Sonos Arc'}]);
    assert.strictEqual(saved(), null);
    request({action: 'find', id: ''}, function (found) {
      assert.strictEqual(found.ok, true);
      assert.deepEqual(found.list, r.list);
      assert.strictEqual(saved(), null, 'looking pairs none');
      request({action: 'connect', host: '192.168.1.7', id: ''}, function () {
        assert.strictEqual(saved().id, uuid(3));
        next();
      });
    });
  });
});

steps.push(function (next) {
  home = {};
  server(null);
  request({action: 'connect', host: '', id: ''}, function (r) {
    assert.strictEqual(r.reason, 'notFound');
    assert.strictEqual(r.writable, true);
    request({action: 'connect', host: 'example.com', id: ''}, function (bad) {
      assert.strictEqual(bad.reason, 'address');
      next();
    });
  });
});

// Moved by the router: read once at its old address, it is found and saved at the new one.
steps.push(function (next) {
  home = {'192.168.1.9': speaker(uuid(1), 'Sonos Beam', 'TV'), '192.168.1.7': speaker(uuid(3), 'Sonos Arc', 'Den')};
  server({host: '192.168.1.5', id: uuid(1)});
  searches = 0;
  sonos.volume(config.sonos, function (err) {
    assert.strictEqual(err, 'unreachable');
    sonos.volume(config.sonos, function () {
      assert.strictEqual(searches, 1, 'not looked for again so soon');
      setTimeout(function () {
        assert.deepEqual(saved(), {host: '192.168.1.9', id: uuid(1)});
        assert.strictEqual(config.sonos.host, '192.168.1.9');
        assert.strictEqual(told, 1);
        assert.strictEqual(open, 0);
        next();
      }, 100);
    });
  });
});

// Another Sonos has its old address: that one is never used in its place.
steps.push(function (next) {
  server({host: '192.168.1.7', id: uuid(1)});
  setTimeout(function () {
    sonos.volume(config.sonos, function (err) {
      assert.strictEqual(err, 'identity');
      setTimeout(function () { assert.strictEqual(saved().host, '192.168.1.9'); next(); }, 100);
    });
  }, 15000);
});

// Off, it stays paired and is looked for again later. One removed meanwhile does not come back.
steps.push(function (next) {
  var back = home['192.168.1.9'];
  delete home['192.168.1.9'];
  server({host: '192.168.1.5', id: uuid(1)});
  setTimeout(function () {
    searches = 0;
    sonos.volume(config.sonos, function () {
      setTimeout(function () {
        assert.strictEqual(saved().host, '192.168.1.5');
        assert.strictEqual(told, 0);
        sonos.volume(config.sonos, function () {
          setTimeout(function () { config.sonos = null; home['192.168.1.9'] = back; }, 100);
          setTimeout(function () {
            assert.strictEqual(searches, 2);
            assert.strictEqual(config.sonos, null);
            assert.strictEqual(told, 0);
            next();
          }, 3000);
        });
      }, 15000);
    });
  }, 15000);
});

// Reconnect at the old address follows the paired one. At another address it is the soundbar there.
steps.push(function (next) {
  server({host: '192.168.1.5', id: uuid(1)});
  request({action: 'connect', host: '192.168.1.5', id: uuid(1)}, function () {
    assert.strictEqual(saved().host, '192.168.1.9');
    request({action: 'connect', host: '192.168.1.7', id: uuid(1)}, function () {
      assert.deepEqual(saved(), {host: '192.168.1.7', id: uuid(3)});
      next();
    });
  });
});

// Switched off, it is looked for less and less often, until it answers again.
steps.push(function (next) {
  var bar = home['192.168.1.9'], at = [], first;
  delete home['192.168.1.9'];
  server({host: '192.168.1.9', id: uuid(1)});
  function ask(times, done) {
    if (!times) return done();
    var before = searches, asked = Math.round((util.monotonicMs() - first) / 1000);
    sonos.volume(config.sonos, function () {
      setTimeout(function () {
        if (searches > before) at.push(asked);
        ask(times - 1, done);
      }, 5000);
    });
  }
  setTimeout(function () {
    first = util.monotonicMs();
    ask(220, function () {
      assert.deepEqual(at, [0, 15, 45, 105, 225, 465, 765, 1065]);
      home['192.168.1.9'] = bar;
      sonos.volume(config.sonos, function () {
        delete home['192.168.1.9'];
        sonos.forget();
        at = [];
        first = util.monotonicMs();
        ask(4, function () {
          assert.deepEqual(at, [0, 15]);
          home['192.168.1.9'] = bar;
          next();
        });
      });
    });
  }, 15000);
});

var complete = false;
function run() {
  if (steps.length) return steps.shift()(function () { setImmediate(run); });
  complete = true;
  try { fs.unlinkSync(file); fs.rmdirSync(dir); } catch (e) {}
  console.log('test-sonosfind.js passed');
}
process.on('exit', function () { assert(complete, 'every step completed'); });
run();
