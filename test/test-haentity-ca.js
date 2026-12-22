/**
 * test/test-haentity-ca.js - Home Assistant HTTPS calls trust mqtt-ca.pem,
 * where there is one; without it, Node's own list
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var https = require('https');
var EventEmitter = require('events').EventEmitter;
var toBuffer = require('../server/lib/util').toBuffer;
var tlsCurves = require('../server/lib/util').tlsCurves;
var waitFor = require('./wait-for').waitFor;

var CA_FILE = path.join(__dirname, '..', 'server', 'mqtt-ca.pem');
var PEM = '-----BEGIN CERTIFICATE-----\nMIIBexample\n-----END CERTIFICATE-----\n';

// The file is read through fs, so only its path is answered here.
var caPresent = false;
var realRead = fs.readFileSync;
fs.readFileSync = function (p) {
  if (path.resolve(String(p)) === CA_FILE) {
    if (caPresent) return toBuffer(PEM);
    var e = new Error('ENOENT: no such file'); e.code = 'ENOENT'; throw e;
  }
  return realRead.apply(fs, arguments);
};

// Requests are recorded and answered without a network.
var seen = [];
var realRequest = https.request;

function fakeUpstream(statusCode) {
  var up = new EventEmitter();
  up.statusCode = statusCode;
  up.headers = {};
  up.resume = function () { return up; };
  up.pipe = function (dest) {
    process.nextTick(function () { dest.end(); });
    return dest;
  };
  return up;
}

function fakeServerRes() {
  var res = new EventEmitter();
  res.headersSent = false;
  res.writeHead = function (code) { res.statusCode = code; res.headersSent = true; };
  res.end = function () { res.ended = true; };
  return res;
}

https.request = function (opts, cb) {
  seen.push(opts);
  var req = new EventEmitter();
  req.setTimeout = function () { return req; };
  req.abort = function () {};
  req.write = function () {};
  req.end = function () {
    if (!cb) {
      process.nextTick(function () { req.emit('error', new Error('refused')); });
      return;
    }
    process.nextTick(function () {
      var p = String(opts.path || '');
      if (p === '/api/') {
        var res = fakeUpstream(200);
        res.headers = { 'content-type': 'application/json' };
        cb(res);
        process.nextTick(function () {
          res.emit('data', toBuffer(JSON.stringify({ message: 'API running.' })));
          res.emit('end');
        });
      } else if (p.indexOf('/api/camera_proxy_stream/') === 0) {
        cb(fakeUpstream(404));
      } else if (p.indexOf('/api/hls/') === 0) {
        cb(fakeUpstream(404));
      } else {
        cb(fakeUpstream(500));
      }
    });
  };
  return req;
};

var haEntity = require('../server/lib/haentity');

console.log('Running test-haentity-ca.js ...');

function checkOptions(present) {
  var paths = {};
  assert.strictEqual(seen.length, 4, 'REST, camera stream, HLS relay and WebSocket each made a request');
  seen.forEach(function (opts) {
    paths[opts.path] = true;
    if (present) assert.strictEqual(String(opts.ca), PEM, 'the CA file is what Home Assistant is verified against');
    else assert.strictEqual(opts.ca, undefined, 'without the file, Node\'s own list is used');
    assert.strictEqual(opts.rejectUnauthorized, true, 'Home Assistant is still verified');
    if (tlsCurves) assert.strictEqual(opts.ecdhCurve, tlsCurves, 'the gated curve list is offered');
    else assert.strictEqual(opts.ecdhCurve, undefined, 'the node keeps its default curves');
  });
  assert.ok(paths['/api/'], 'the REST API was requested');
  assert.ok(paths['/api/camera_proxy_stream/camera.front'], 'the camera stream was requested');
  assert.ok(paths['/api/hls/abcd/master_playlist.m3u8'], 'the HLS relay was requested');
  assert.ok(paths['/api/websocket'], 'the WebSocket was requested');
}

function check(present, done) {
  caPresent = present;
  seen = [];
  haEntity.init({ config: { homeAssistant: { url: 'https://ha.example', token: 'tok', updateMode: 'websocket' } } });
  haEntity.test({}, function (r) {
    assert.ok(r.ok, 'the connection test succeeded');
    haEntity.streamCamera('camera.front', new EventEmitter(), fakeServerRes(), function (err) {
      assert.ok(/answered 404/.test(String(err)), 'the camera stream reported its refusal');
      var res = fakeServerRes();
      haEntity.relayHls('/api/hls/abcd/', 'master_playlist.m3u8', null, new EventEmitter(), res);
      waitFor(function () { return res.ended === true; }, function () {
        checkOptions(present);
        haEntity.init({ config: {} });
        done();
      }, 'the HLS relay to finish');
    });
  });
}

function checkVerifyFalse(done) {
  caPresent = true;
  seen = [];
  haEntity.init({ config: { homeAssistant: { url: 'https://ha.example', token: 'tok', updateMode: 'polling' } } });
  haEntity.test({ tlsRejectUnauthorized: false }, function (r) {
    assert.ok(r.ok, 'the connection test with verification off succeeded');
    assert.strictEqual(seen.length, 1, 'the test made one HTTPS request');
    var opts = seen[0];
    assert.strictEqual(opts.path, '/api/');
    assert.strictEqual(String(opts.ca), PEM, 'the CA file is still passed');
    assert.strictEqual(opts.rejectUnauthorized, false, 'turning verification off is kept');
    done();
  });
}

check(true, function () {
  console.log('  ✓ with mqtt-ca.pem, REST, camera stream, HLS relay and WebSocket trust that CA');
  check(false, function () {
    console.log('  ✓ without it, they use Node\'s own list');
    checkVerifyFalse(function () {
      console.log('  ✓ verification off still passes rejectUnauthorized false');
      fs.readFileSync = realRead;
      https.request = realRequest;
      haEntity.init({ config: {} });
      console.log('ALL test-haentity-ca.js assertions passed!\n');
      process.exit(0);
    });
  });
});
