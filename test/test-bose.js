/**
 * test/test-bose.js - the Bose driver against a simulated soundbar: nothing is
 * sent before its certificate is checked, one connection carries every request
 * and its own changes, a soundbar without steps is read and set instead, and
 * the volume goes through lib/networkvolume.js as a Sonos's does
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

var assert = require('assert');
var tls = require('tls');
var crypto = require('crypto');
var EventEmitter = require('events').EventEmitter;
var clock = require('./fake-clock');
clock.install();
var util = require('../server/lib/util');
var bose = require('../server/lib/bose');
var networkVolume = require('../server/lib/networkvolume');
var speakerBar = require('../server/lib/speakerbar');
var cecDevice = require('../server/lib/cecdevice');

console.log('Running test-bose.js ...');

var cert = util.toBuffer('test certificate');
var target, bar, sockets, open, asked;

function fresh() {
  sockets.forEach(function (s) { s.destroy(); });
  target = {make: 'bose', host: '192.168.1.7', id: 'bar', token: 'test-token',
    sha256: crypto.createHash('sha256').update(cert).digest('hex')};
  bar = {level: 21, muted: false, status: 200, steps: true, gone: false, value: null, delay: 20};
  sockets = []; asked = []; open = 0;
}
sockets = [];

// The soundbar's end of a connection.
tls.connect = function (options, connected) {
  assert.strictEqual(options.port, 8082);
  assert.strictEqual(options.host, target.host);
  assert.strictEqual(options.ecdhCurve, util.tlsCurves || undefined);
  var socket = new EventEmitter();
  var closed = false;
  socket.getPeerCertificate = function () { return {raw: cert}; };
  socket.destroy = function () { if (!closed) { closed = true; open--; setTimeout(function () { socket.emit('close'); }, 0); } };
  socket.setNoDelay = function () {};
  socket.pings = 0;
  function answer(data) { if (!closed && !bar.gone) socket.emit('data', data); }
  socket.say = function (message, inPieces) {
    var body = util.toBuffer(JSON.stringify(message)), header = util.allocBuffer(4);
    header[0] = 129;
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
    // Always the long form, which the driver takes for any length.
    answer(header);
    if (inPieces) { answer(body.slice(0, 7)); answer(body.slice(7)); } else answer(body);
  };
  socket.tell = function () {
    socket.say({header: {device: 'bar', resource: '/audio/volume', msgtype: 'NOTIFY'}, body: {value: bar.level, muted: bar.muted}});
  };
  socket.write = function (data) {
    if (typeof data === 'string') {
      assert.strictEqual(data.indexOf(target.token), -1, 'no token in the request line or headers');
      var key = /Sec-WebSocket-Key: (\S+)/.exec(data)[1];
      var accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      answer(util.toBuffer('HTTP/1.1 101 Switching Protocols\r\nSec-WebSocket-'));
      answer(util.toBuffer('Accept: ' + accept + '\r\nSec-WebSocket-Protocol: eco2\r\n\r\n'));
      return;
    }
    if (data[0] === 137) {
      socket.pings++;
      return answer(util.toBuffer('\u008a\u0000', 'binary'));
    }
    assert.strictEqual(data[0], 129);
    assert(data[1] & 128, 'masked');
    var at = (data[1] & 127) === 126 ? 4 : 2;
    var body = data.slice(at + 4);
    for (var i = 0; i < body.length; i++) body[i] ^= data[at + i % 4];
    var message = JSON.parse(body.toString()), h = message.header;
    assert.strictEqual(h.token, target.token);
    assert.strictEqual(h.device, target.id);
    if (h.resource === '/audio/bass') return;
    asked.push(h.method + ' ' + h.resource + (h.method === 'PUT' && h.resource !== '/subscription' ? ' ' + JSON.stringify(message.body) : ''));
    setTimeout(function () {
      var status = bar.status, step = /\/(in|de)crement$/.exec(h.resource);
      if (h.resource === '/subscription') {
        assert.strictEqual(h.version, 2);
        assert.deepEqual(message.body, {notifications: [{resource: '/audio/volume', version: 1}]});
      }
      if (step && !bar.steps) status = 404;
      else if (step) bar.level = Math.max(0, Math.min(100, bar.level + (step[1] === 'in' ? 1 : -1) * message.body.delta));
      else if (h.method === 'PUT' && h.resource === '/audio/volume') {
        if ('value' in message.body) bar.level = message.body.value;
        if ('muted' in message.body) bar.muted = message.body.muted;
      }
      socket.say({header: {device: 'bar', resource: h.resource, reqID: h.reqID, msgtype: 'RESPONSE', status: status},
        body: h.resource === '/system/info' ? {name: 'Living room'} : {value: bar.value === null ? bar.level : bar.value, muted: bar.muted}}, true);
    }, bar.delay);
  };
  open++;
  sockets.push(socket);
  setTimeout(function () { if (!bar.gone && !closed) connected(); }, 10);
  return socket;
};

var steps = [];
function step(name, fn) { steps.push({name: name, fn: fn}); }
function last() { return sockets[sockets.length - 1]; }

step('an optional setting that times out leaves the volume link open', function (next) {
  bose.settingRequest(target, 'GET', '/audio/bass', {}, function (err) {
    assert.strictEqual(err, 'unavailable');
    bose.volume(target, function (failed, result) {
      assert.ifError(failed);
      assert.strictEqual(result.level, bar.level);
      assert.strictEqual(sockets.length, 1);
      next();
    });
  });
});

step('nothing is sent to a soundbar with another certificate, nor without a token', function (next) {
  target.sha256 = target.sha256.replace(/^./, function (c) { return c === '0' ? '1' : '0'; });
  bose.volume(target, function (err) {
    assert(err);
    assert.deepEqual(asked, []);
    target.accessToken = function () { return null; };
    var before = sockets.length;
    bose.volume(target, function (none) {
      assert(none);
      assert.strictEqual(sockets.length, before, 'not even a connection');
      next();
    });
  });
});

step('the curves an old Node needs are given', function (next) {
  var original = util.tlsCurves;
  util.tlsCurves = 'prime256v1:secp384r1:secp521r1';
  bose.volume(target, function (err, r) {
    util.tlsCurves = original;
    assert.deepEqual(r, {level: 21, muted: false});
    next();
  });
});

step('requests share a connection, each with its own answer, and it closes after a while', function (next) {
  var got = [];
  bose.volume(target, function (err, r) { got.push(r.level); });
  bose.name(target, function (err, r) { got.push(r); });
  bose.setMute(target, true, function (err) { got.push(err); });
  setTimeout(function () {
    assert.deepEqual(got, [21, 'Living room', null]);
    assert.strictEqual(bar.muted, true);
    assert.strictEqual(sockets.length, 1);
    assert.strictEqual(open, 1);
    setTimeout(function () { assert.strictEqual(open, 0); next(); }, 20000);
  }, 200);
});

step('steps are the soundbar\'s own, and a level is set as asked', function (next) {
  bose.setRelativeVolume(target, 3, function (err, r) {
    assert.deepEqual(r, {level: 24});
    bose.setRelativeVolume(target, -1, function (err2, r2) {
      assert.deepEqual(r2, {level: 23});
      bose.setVolume(target, 40, function (err3, r3) {
        assert.deepEqual(r3, {level: 40});
        assert.deepEqual(asked, ['PUT /audio/volume/increment {"delta":3}', 'PUT /audio/volume/decrement {"delta":1}', 'PUT /audio/volume {"value":40}']);
        bose.setVolume(target, 101, function (err4) { assert(err4); next(); });
      });
    });
  });
});

step('a soundbar without steps is set from the level it is at, never from one remembered', function (next) {
  bar.steps = false;
  bose.setRelativeVolume(target, 1, function (err, r) {
    assert.deepEqual(r, {level: 22});
    bar.level = 10; // turned down in the app
    asked = [];
    bose.setRelativeVolume(target, 1, function (err2, r2) {
      assert.deepEqual(r2, {level: 11});
      assert.deepEqual(asked, ['GET /audio/volume', 'PUT /audio/volume {"value":11}'], 'and not asked to step again');
      next();
    });
  });
});

step('a refused token, a level that is none and no answer are errors', function (next) {
  bar.status = 401;
  bose.setRelativeVolume(target, 1, function (err) {
    assert(err);
    assert(!target.noSteps, 'a refused token does not mean it has no steps');
    bar.status = 200;
    bar.value = 101;
    bose.volume(target, function (err2) {
      assert(err2);
      bar.gone = true;
      var at = Date.now();
      bose.volume(target, function (err3) {
        assert(err3);
        assert(Date.now() - at < 2000);
        assert.strictEqual(open, 0, 'the connection is not trusted again');
        next();
      });
    });
  });
});

step('changes are told of over the same connection, and it is kept open and made again', function (next) {
  var told = [];
  var sub = bose.subscribe(target, function (ev) { told.push(ev); });
  setTimeout(function () {
    assert.deepEqual(told, [{level: 21, muted: false, initial: true}]);
    bar.level = 30;
    last().tell();
    assert.deepEqual(told[1], {level: 30, muted: false, initial: false});
    bose.volume(target, function () {
      assert.strictEqual(sockets.length, 1);
      setTimeout(function () {
        assert.strictEqual(open, 1, 'kept while followed');
        assert(last().pings >= 2);
        last().destroy();
        setTimeout(function () {
          assert.strictEqual(sockets.length, 2);
          assert.strictEqual(told[2].initial, true, 'not a change');
          bar.gone = true;
          setTimeout(function () {
            assert(sockets.length > 2, 'one that no longer answers is given up');
            bar.gone = false;
            told = [];
            sub.reconnect();
            setTimeout(function () {
              assert.strictEqual(told.length, 1);
              sub.pause();
              assert.strictEqual(open, 0, 'none in standby');
              setTimeout(function () {
                assert.strictEqual(open, 0);
                sub.reconnect();
                setTimeout(function () {
                  assert.strictEqual(told.length, 2);
                  sub.stop();
                  assert.strictEqual(open, 0);
                  next();
                }, 200);
              }, 90000);
            }, 200);
          }, 90000); // not while a try is under way, which would be left to end
        }, 31000);
      }, 70000);
    });
  }, 200);
});

step('a soundbar unplugged is noticed within 20 seconds, and tried less and less often until it is back', function (next) {
  var told = [], gone = 0;
  var sub = bose.subscribe(target, function (ev) { told.push(ev); }, function () { gone++; });
  setTimeout(function () {
    bar.gone = true; // the connection is not closed
    setTimeout(function () {
      assert(gone >= 1);
      var tried = sockets.length;
      setTimeout(function () {
        assert(sockets.length - tried >= 3, 'soon at first: ' + (sockets.length - tried));
        tried = sockets.length;
      }, 45000);
      setTimeout(function () {
        assert(sockets.length - tried >= 9 && sockets.length - tried <= 11, 'once a minute in the end: ' + (sockets.length - tried));
        bar.gone = false;
        bar.level = 9;
        told = [];
        setTimeout(function () {
          assert.deepEqual(told, [{level: 9, muted: false, initial: true}]);
          sub.stop();
          next();
        }, 62000);
      }, 645000);
    }, 22000);
  }, 1000);
});

step('through the shared volume control: presses, changes in the app, and the sign-in coming late', function (next) {
  var output, audio, drawn = [], quiet = [], signedIn = false;
  function Subscription(uri, payload, app, handlers) {
    if (uri.indexOf('getSystemSettings') >= 0) output = handlers.message;
    else audio = handlers.message;
  }
  Subscription.prototype.start = Subscription.prototype.stop = function () {};
  target.accessToken = function () { return signedIn ? target.token : null; };
  networkVolume.init({driverFor: function (t) { assert.strictEqual(t.make, 'bose'); return bose; },
    target: function () { return target; }, subscription: Subscription});
  speakerBar.init({networkVolume: networkVolume, subscription: Subscription, enabled: function () { return true; },
    setLevel: function (level, muted, isQuiet) { (isQuiet ? quiet : drawn).push(level); },
    muted: function () { drawn.push('mute'); },
    cecVolume: {hasLog: function () { return false; }}});
  speakerBar.refresh();
  output({settings: {soundOutput: 'external_arc'}});
  audio({volumeStatus: {volume: 60, soundOutput: 'external_arc'}});
  assert.strictEqual(speakerBar.level(), null);
  assert.strictEqual(sockets.length, 0);
  signedIn = true;
  networkVolume.retryNow();
  setTimeout(function () {
    assert.strictEqual(speakerBar.level(), 21);
    assert.deepEqual(drawn, [], 'the first level is not drawn');
    for (var i = 0; i < 4; i++) networkVolume.step(1);
    assert.deepEqual(drawn, [22, 23, 24, 25], 'each press at once');
    setTimeout(function () {
      assert.strictEqual(bar.level, 25);
      assert.deepEqual(asked.filter(function (a) { return /crement/.test(a); }),
        ['PUT /audio/volume/increment {"delta":1}', 'PUT /audio/volume/increment {"delta":3}']);
      drawn = [];
      bar.level = 12;
      // The Soundbar 700 sends volume and mute changes without a message type.
      var header = {device: 'bar', resource: '/audio/volume'};
      var event = {header: header, body: {value: bar.level, muted: false}};
      header.reqID = 3;
      last().say(event);
      delete header.reqID;
      header.status = 200;
      last().say(event);
      delete header.status;
      assert.deepEqual(drawn, [], 'an incomplete reply is not a notification');
      last().say(event);
      assert.strictEqual(speakerBar.level(), 12);
      assert.deepEqual(drawn, [12], 'a change from the Bose remote');
      event.body.muted = true;
      last().say(event);
      event.body.muted = false;
      last().say(event);
      assert.deepEqual(drawn, [12, 'mute', 12], 'mute and unmute at the same level');
      networkVolume.step(-1);
      assert.deepEqual(drawn, [12, 'mute', 12, 11]);
      assert.strictEqual(sockets.length, 1);
      speakerBar.stop();
      next();
    }, 1000);
  }, 200);
});

/*
 * The TV as a C1 is: no CEC log, but the Linux monitor (the real lib/cecdevice.js, with its
 * helper's bytes made up here). state.token: whether the sign-in gives one.
 */
function onC1(state, log) {
  var tv = {level: null, relay: false, readers: 0, child: null};
  function Subscription(uri, payload, app, handlers) {
    if (uri.indexOf('getSystemSettings') >= 0) tv.output = handlers.message;
    else tv.audio = handlers.message;
  }
  Subscription.prototype.start = Subscription.prototype.stop = function () {};
  cecDevice.init({pathsReady: function () { return true; }, probe: function (done) { done('Q'); },
    changed: speakerBar.refresh, launch: function () {
      var child = tv.child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stdin = new EventEmitter();
      child.stdin.end = function () { tv.readers--; };
      tv.readers++;
      return child;
    }});
  target.accessToken = function () { return state.token ? target.token : null; };
  networkVolume.init({driverFor: function () { return bose; }, target: function () { return state.unchosen ? null : target; }, subscription: Subscription});
  speakerBar.init({networkVolume: networkVolume, device: cecDevice, subscription: Subscription,
    enabled: function () { return true; }, cecVolume: log || {hasLog: function () { return false; }},
    // As tvweb.js has the volume keys taken from the TV.
    setLevel: function () { tv.relay = speakerBar.networkActive(); },
    following: function (on) { tv.relay = on && speakerBar.networkActive(); }});
  cecDevice.detect();
  speakerBar.powerChanged('Active');
  speakerBar.refresh();
  tv.output({settings: {soundOutput: 'external_arc'}});
  if (tv.audio) tv.audio({volumeStatus: {volume: 60, soundOutput: 'external_arc'}});
  tv.reports = function (level) { tv.child.stdout.emit('data', util.toBuffer('L' + String.fromCharCode(level), 'binary')); };
  tv.byCec = function (why) {
    assert.strictEqual(tv.readers, 1, why + ': the CEC reader runs');
    assert.strictEqual(tv.relay, false, why + ': the keys are the TV\'s');
    assert.strictEqual(speakerBar.networkActive(), false, why);
  };
  tv.byNetwork = function (why) {
    assert.strictEqual(tv.readers, 0, why + ': no CEC reader');
    assert.strictEqual(tv.relay, true, why + ': the keys are taken');
    assert.strictEqual(speakerBar.networkActive(), true, why);
  };
  tv.done = function () { speakerBar.stop(); cecDevice.stop(); assert.strictEqual(tv.readers, 0); };
  return tv;
}

step('the TV on with no token to use: CEC from the first key, and the network once there is one', function (next) {
  var state = {token: false}, tv = onC1(state);
  tv.byCec('no network at the start');
  assert.strictEqual(sockets.length, 0);
  tv.reports(18);
  assert.strictEqual(speakerBar.level(), 18);
  setTimeout(function () {
    tv.reports(19);
    tv.byCec('and it stays so');
    assert.strictEqual(speakerBar.level(), 19);
    state.token = true;
    speakerBar.retryNetwork();
    setTimeout(function () {
      tv.byNetwork('signed in');
      assert.strictEqual(speakerBar.level(), 21);
      tv.done();
      next();
    }, 500);
  }, 60000);
});

step('a token that runs out with no Internet to renew it goes over to CEC before a key is pressed', function (next) {
  var state = {token: true}, tv = onC1(state);
  setTimeout(function () {
    tv.byNetwork('signed in');
    state.token = false;
    speakerBar.checkNetwork();
    tv.byCec('run out');
    tv.reports(22);
    assert.strictEqual(speakerBar.level(), 22);
    tv.done();
    next();
  }, 500);
});

step('a soundbar out of reach as the TV wakes goes over to CEC before a key is pressed, and comes back', function (next) {
  var tv = onC1({token: true});
  setTimeout(function () {
    tv.byNetwork('at first');
    speakerBar.powerChanged('Suspend');
    bar.gone = true;
    speakerBar.powerChanged('Active');
    networkVolume.woke();
    setTimeout(function () {
      tv.byCec('not reached');
      bar.gone = false;
      setTimeout(function () {
        tv.reports(23); // a key, over CEC
        setTimeout(function () {
          tv.byNetwork('reached again');
          tv.done();
          next();
        }, 500);
      }, networkVolume.RETRY_MS);
    }, 2000);
  }, 500);
});

step('a TV with LG\'s CEC log hands over to it the same way, going on from the level last known', function (next) {
  var log = {following: 0, hasLog: function () { return true; }, keySeen: function () { return false; },
    start: function (opts) { this.following++; this.from = opts.from; }, stop: function () { this.following--; }};
  var state = {token: true}, tv = onC1(state, log);
  setTimeout(function () {
    tv.byNetwork('signed in');
    assert.strictEqual(log.following, 0);
    state.token = false;
    speakerBar.checkNetwork();
    assert.strictEqual(log.following, 1);
    assert.deepEqual(log.from, {level: 21, step: 1, muted: false});
    assert.strictEqual(tv.relay, false);
    assert.strictEqual(tv.readers, 0, 'the Linux monitor is not used beside the log');
    state.token = true;
    speakerBar.retryNetwork();
    setTimeout(function () {
      tv.byNetwork('signed in again');
      assert.strictEqual(log.following, 0);
      tv.done();
      next();
    }, 500);
  }, 500);
});

step('another make chosen closes the connection, and choosing the Bose again opens one', function (next) {
  var state = {token: true}, tv = onC1(state);
  setTimeout(function () {
    tv.byNetwork('at first');
    assert.strictEqual(open, 1);
    state.unchosen = true;
    speakerBar.refresh();
    assert.strictEqual(open, 0, 'closed at once');
    tv.byCec('none to ask');
    setTimeout(function () {
      assert.strictEqual(open, 0, 'and not made again');
      state.unchosen = false;
      speakerBar.refresh();
      setTimeout(function () {
        tv.byNetwork('chosen again');
        assert.strictEqual(open, 1);
        // With a request under way it is closed once that is over.
        bose.volume(target, function () {});
        state.unchosen = true;
        speakerBar.refresh();
        setTimeout(function () {
          assert.strictEqual(open, 0, 'closed after the last request');
          tv.done();
          next();
        }, 20000);
      }, 500);
    }, 120000);
  }, 500);
});

(function run() {
  var s = steps.shift();
  if (!s) { return console.log('test-bose.js passed'); }
  fresh();
  s.fn(function () {
    console.log('  \u2713 ' + s.name);
    sockets.forEach(function (x) { x.destroy(); });
    setTimeout(run, 100);
  });
})();
