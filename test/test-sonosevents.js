/**
 * test/test-sonosevents.js - a Sonos's volume events: only the soundbar's own
 * posts are taken, the state at the start is told apart from a change, and a
 * subscription that lapsed or failed is made again
 *
 * The network is mocked, so the suite runs on the fake clock.
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var http = require('http');
var net = require('net');
var os = require('os');
require('./fake-clock').install();
var sonos = require('../server/lib/sonos');
var sonosEvents = require('../server/lib/sonosevents');

console.log('Running test-sonosevents.js ...');

var HOST = '192.168.1.6';
var target = { host: HOST, id: 'uuid:RINCON_AABBCCDDEEFF01400' };
var asked, servers, status, sids, events, sub;

var tvAddress = '192.168.1.20';
var takenPort = 0;
os.networkInterfaces = function () { return { eth0: [{ address: tvAddress }] }; };
net.connect = function () {
  var socket = new EventEmitter();
  socket.localAddress = '::ffff:' + tvAddress;
  socket.destroy = function () {};
  process.nextTick(function () { socket.emit('connect'); });
  return socket;
};
http.createServer = function (handler) {
  var server = new EventEmitter();
  server.handler = handler;
  server.open = true;
  server.listen = function (port, address, cb) {
    server.port = port || 40000 + servers.length;
    assert.strictEqual(address, tvAddress, 'on the TV\'s address towards the soundbar only');
    if (port && port === takenPort) return process.nextTick(function () { server.emit('error', { code: 'EADDRINUSE' }); });
    process.nextTick(cb);
  };
  server.address = function () { return { port: server.port }; };
  server.close = function () { server.open = false; };
  servers.push(server);
  return server;
};
http.request = function (options, onResponse) {
  assert.strictEqual(options.host, HOST);
  var req = new EventEmitter();
  req.abort = function () {};
  req.end = function () {
    process.nextTick(function () {
      var res = new EventEmitter();
      res.setEncoding = res.resume = function () {};
      res.headers = {};
      res.statusCode = 200;
      if (options.path !== '/xml/device_description.xml') {
        asked.push({ method: options.method, sid: options.headers.SID, callback: options.headers.CALLBACK });
        res.statusCode = status(options);
        res.headers.sid = options.headers.SID || 'uuid:sub' + (++sids);
      }
      onResponse(res);
      res.emit('data', '<UDN>' + target.id + '</UDN><modelName>Sonos Beam (Gen 2)</modelName>');
      res.emit('end');
    });
  };
  return req;
};

function start() {
  asked = []; servers = []; events = []; sids = 0;
  status = function () { return 200; };
  sonos.forget();
  sub = sonosEvents.subscribe(target, function (e) { events.push(e); });
}

// Posts an event to the listener, and returns the status it is answered with.
function post(body, changes) {
  var from = { method: 'NOTIFY', address: HOST, sid: 'uuid:sub' + sids, seq: '1' };
  for (var k in changes) from[k] = changes[k];
  var req = new EventEmitter(), answered = null;
  req.method = from.method;
  req.headers = { sid: from.sid, seq: from.seq };
  req.socket = { remoteAddress: from.address };
  req.setEncoding = function () {};
  servers[servers.length - 1].handler(req, { writeHead: function (code) { answered = code; }, end: function () {} });
  req.emit('data', body);
  req.emit('end');
  return answered;
}
function changed(level, mute) {
  return '<e:propertyset><e:property><LastChange>&lt;Event&gt;&lt;InstanceID val=&quot;0&quot;&gt;' +
    '&lt;Volume channel=&quot;Master&quot; val=&quot;' + level + '&quot;/&gt;&lt;Volume channel=&quot;LF&quot; val=&quot;100&quot;/&gt;' +
    '&lt;Mute channel=&quot;Master&quot; val=&quot;' + mute + '&quot;/&gt;&lt;/InstanceID&gt;&lt;/Event&gt;</LastChange></e:property></e:propertyset>';
}
function methods() { return asked.map(function (a) { return a.method + (a.sid ? ' ' + a.sid : ''); }); }

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }

step('the soundbar\'s events give the level and mute, the first one as the state it was', function (next) {
  setTimeout(function () {
    assert.strictEqual(asked[0].callback, '<http://192.168.1.20:8083/notify>');
    assert.strictEqual(post(changed(20, 0), { seq: '0' }), 200);
    assert.strictEqual(post(changed(21, 1)), 200);
    post('<Bass val="3"/>');
    post(changed(101, 2));
    assert.deepEqual(events, [{ level: 20, muted: false, initial: true }, { level: 21, muted: true, initial: false }]);
    next();
  }, 100);
});

step('a post from another device, for another subscription or of another kind is refused', function (next) {
  setTimeout(function () {
    assert.strictEqual(post(changed(77, 0), { address: '192.168.1.99' }), 412);
    assert.strictEqual(post(changed(77, 0), { sid: undefined }), 412);
    assert.strictEqual(post(changed(77, 0), { sid: 'uuid:other' }), 412);
    assert.strictEqual(post(changed(77, 0), { method: 'POST' }), 412);
    assert.deepEqual(events, []);
    next();
  }, 100);
});

step('it is renewed before it lapses, and one refused is made again at once', function (next) {
  setTimeout(function () { post(changed(29, 0), { seq: '0' }); }, 100);
  setTimeout(function () {
    assert.deepEqual(methods(), ['SUBSCRIBE', 'SUBSCRIBE uuid:sub1']);
    status = function (o) { return o.headers.SID ? 412 : 200; };
    setTimeout(function () {
      assert.deepEqual(methods().slice(2), ['SUBSCRIBE uuid:sub1', 'SUBSCRIBE']);
      assert.strictEqual(servers[0].open, false);
      post(changed(30, 0));
      assert.strictEqual(events.length, 2, 'the new one is followed');
      next();
    }, sonosEvents.RENEW_MS);
  }, sonosEvents.RENEW_MS + 60000);
});

step('one that fails is tried again until it works', function (next) {
  status = function () { return 503; };
  setTimeout(function () {
    assert.strictEqual(asked.length, 3);
    assert(servers.every(function (s) { return !s.open; }), 'no listener left open meanwhile');
    status = function () { return 200; };
    setTimeout(function () { post(changed(40, 0)); assert.strictEqual(events.length, 1); next(); }, sonosEvents.RETRY_MS);
  }, sonosEvents.RETRY_MS * 2 + 1000);
});

step('asked to, or once the TV has another address, it subscribes afresh', function (next) {
  setTimeout(function () {
    sub.reconnect();
    setTimeout(function () {
      assert.deepEqual(methods(), ['SUBSCRIBE', 'UNSUBSCRIBE uuid:sub1', 'SUBSCRIBE']);
      tvAddress = '192.168.1.21';
      setTimeout(function () {
        assert.strictEqual(asked[asked.length - 1].callback, '<http://192.168.1.21:8083/notify>');
        assert.strictEqual(servers[1].open, false);
        assert.strictEqual(asked.length, 5, 'once');
        tvAddress = '192.168.1.20';
        next();
      }, 60000);
    }, 100);
  }, 100);
});

step('where no first event comes, that is logged once and the subscription ended until asked again', function (next) {
  var log = console.log, said = [];
  console.log = function (line) { said.push(line); };
  setTimeout(function () {
    assert.deepEqual(said, [], 'not while it may only be late');
    assert.deepEqual(methods(), ['SUBSCRIBE']);
    setTimeout(function () {
      assert.strictEqual(said.length, 1);
      assert(/no event came from the soundbar at 192\.168\.1\.6;.*port 8083 /.test(said[0]), said[0]);
      assert.deepEqual(methods(), ['SUBSCRIBE', 'UNSUBSCRIBE uuid:sub1']);
      assert.strictEqual(servers[0].open, false);
      setTimeout(function () {
        assert.strictEqual(asked.length, 2, 'not tried again by itself');
        sub.reconnect();
        setTimeout(function () {
          assert.strictEqual(said.length, 1, 'nor logged for the next one');
          assert.strictEqual(asked.length, 4);
          sub.reconnect();
          setTimeout(function () {
            post(changed(20, 0), { seq: '0' });
            console.log = log;
            assert(/arriving now/.test(said[1]));
            next();
          }, 100);
        }, sonosEvents.SILENT_MS + 100);
      }, sonosEvents.RENEW_MS * 2);
    }, 200);
  }, sonosEvents.SILENT_MS - 100);
});

step('paused, it ends the subscription, also one still being made, until asked again', function (next) {
  setTimeout(function () {
    sub.pause();
    sub.reconnect();
    sub.pause();
    setTimeout(function () {
      assert(servers.every(function (s) { return !s.open; }));
      assert.strictEqual(events.length, 0);
      var ended = asked.filter(function (a) { return a.method === 'UNSUBSCRIBE'; }).length;
      assert.strictEqual(ended, asked.length - ended, 'each one made is ended');
      status = function (o) { if (o.method === 'SUBSCRIBE') process.nextTick(sub.pause); return 200; };
      sub.reconnect();
      setTimeout(function () {
        assert.deepEqual(methods().slice(-2), ['SUBSCRIBE', 'UNSUBSCRIBE uuid:sub' + sids], 'answered as it was paused');
        status = function () { return 200; };
        sub.reconnect();
        setTimeout(function () { post(changed(33, 0)); assert.strictEqual(events.length, 1); next(); }, 100);
      }, sonosEvents.RENEW_MS);
    }, sonosEvents.RENEW_MS);
  }, 100);
});

step('an event in time logs nothing', function (next) {
  var log = console.log, said = [];
  console.log = function (line) { said.push(line); };
  setTimeout(function () { post(changed(20, 0), { seq: '0' }); }, 30000);
  setTimeout(function () { console.log = log; assert.deepEqual(said, []); next(); }, sonosEvents.SILENT_MS + 100);
});

step('its port follows the dashboard\'s, and where it is taken or there is none the system picks one', function (next) {
  setTimeout(function () {
    sonosEvents.init({ config: { port: 9000 } });
    sub.reconnect();
    setTimeout(function () {
      assert.strictEqual(asked[asked.length - 1].callback, '<http://192.168.1.20:9003/notify>');
      takenPort = 9003;
      sub.reconnect();
      setTimeout(function () {
        assert.strictEqual(asked[asked.length - 1].callback, '<http://192.168.1.20:40004/notify>');
        assert.strictEqual(post(changed(22, 0)), 200);
        sonosEvents.init({ config: { port: 65533 } });
        sub.reconnect();
        setTimeout(function () {
          assert.strictEqual(asked[asked.length - 1].callback, '<http://192.168.1.20:40005/notify>');
          takenPort = 0;
          sonosEvents.init({ config: {} });
          next();
        }, 100);
      }, 100);
    }, 100);
  }, 100);
});

step('stopped, it unsubscribes, closes the listener and asks nothing more', function (next) {
  setTimeout(function () {
    sub.stop();
    setTimeout(function () {
      assert.deepEqual(methods(), ['SUBSCRIBE', 'UNSUBSCRIBE uuid:sub1']);
      assert.strictEqual(servers[0].open, false);
      next();
    }, sonosEvents.RENEW_MS * 2);
  }, 100);
});

(function run() {
  var s = steps.shift();
  if (!s) return console.log('test-sonosevents.js passed');
  start();
  s.fn(function () { sub.stop(); console.log('  ✓ ' + s.name); setTimeout(run, 100); });
})();
