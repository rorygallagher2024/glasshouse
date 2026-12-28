/**
 * test/test-haentity-ca.js - Home Assistant tries the TV's built-in roots
 * first, falls back to mqtt-ca.pem once when a certificate is refused,
 * remembers that choice per origin, and never retries other failures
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

// Requests are recorded and answered without a network. Each request takes
// the next scripted outcome: a response, a TLS-like error, a timeout, an
// upgrade or a non-101 HTTP response.
var seen = [];
var script = [];
var upgradeCount = 0;
var realRequest = https.request;

function fakeUpstream(statusCode, headers) {
  var up = new EventEmitter();
  up.statusCode = statusCode;
  up.headers = headers || {};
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
  res.writeHead = function (code) {
    res.statusCode = code;
    res.headersSent = true;
    return res;
  };
  res.end = function () { res.ended = true; };
  return res;
}

function fakeSocket() {
  var socket = new EventEmitter();
  socket.written = [];
  socket.write = function (chunk) { socket.written.push(chunk); return true; };
  socket.destroy = function () { socket.destroyed = true; };
  return socket;
}

function nextBehavior() {
  var b = script.shift();
  if (!b) throw new Error('unexpected HTTPS request');
  return b;
}

https.request = function (opts, cb) {
  seen.push(opts);
  var req = new EventEmitter();
  req.setTimeout = function (ms, fn) {
    req._timeoutMs = ms;
    req._timeoutCb = ms === 0 ? null : fn;
    return req;
  };
  req.write = function () {};
  req.abort = function () {
    if (req._aborted) return;
    req._aborted = true;
    // A timeout or client close aborts the request; the resulting error must
    // not trigger a CA retry.
    process.nextTick(function () {
      var e = new Error('socket hang up');
      e.code = 'ECONNRESET';
      req.emit('error', e);
    });
  };
  req.end = function () {
    var b = nextBehavior();
    process.nextTick(function () {
      if (b.error) {
        var e = new Error(b.error.message || 'TLS failure');
        if (b.error.code) e.code = b.error.code;
        req.emit('error', e);
        return;
      }
      if (b.timeout) {
        if (req._timeoutCb) req._timeoutCb();
        return;
      }
      if (b.upgrade) {
        var socket = fakeSocket();
        req.emit('upgrade', new EventEmitter(), socket, toBuffer(''));
        upgradeCount++;
        return;
      }
      if (b.respond) {
        var response = new EventEmitter();
        response.resume = function () {};
        req.emit('response', response);
        return;
      }
      if (!cb) {
        req.emit('error', new Error('refused'));
        return;
      }
      var up = fakeUpstream(b.statusCode || 200, b.headers);
      cb(up);
      process.nextTick(function () {
        if (b.body !== undefined) up.emit('data', toBuffer(b.body));
        up.emit('end');
      });
    });
  };
  return req;
};

var haEntity = require('../server/lib/haentity');

console.log('Running test-haentity-ca.js ...');

function restOk() {
  return {
    statusCode: 200,
    body: JSON.stringify({ message: 'API running.' }),
    headers: { 'content-type': 'application/json' }
  };
}

function trustRefused() {
  return { error: { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', message: 'unable to verify the first certificate' } };
}

function reset(present, ha, initialScript) {
  caPresent = present;
  seen = [];
  script = initialScript ? initialScript.slice() : [];
  upgradeCount = 0;
  haEntity.init({ config: ha ? { homeAssistant: ha } : {} });
}

function assertTrustOpts(opts, ca, verify) {
  if (ca === undefined) assert.strictEqual(opts.ca, undefined, 'no CA file is used first');
  else assert.strictEqual(String(opts.ca), PEM, 'the CA file is used as the fallback');
  assert.strictEqual(opts.rejectUnauthorized, verify, 'the certificate verification setting is kept');
  if (tlsCurves) assert.strictEqual(opts.ecdhCurve, tlsCurves, 'the gated curve list is offered');
  else assert.strictEqual(opts.ecdhCurve, undefined, 'the node keeps its default curves');
}

var tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }

test('public certificate uses built-in roots with mqtt-ca.pem present across REST, camera, HLS and WebSocket', function (done) {
  reset(true, { url: 'https://ha.example', token: 'tok', updateMode: 'polling' });
  script = [
    restOk(),
    { statusCode: 200, headers: { 'content-type': 'image/jpeg' } },
    { statusCode: 200, headers: { 'content-type': 'application/x-mpegurl' } }
  ];
  haEntity.test({}, function (r) {
    assert.ok(r.ok, 'REST succeeds with built-in roots');
    assert.strictEqual(seen.length, 1, 'REST made one request');
    assert.strictEqual(seen[0].path, '/api/');
    assertTrustOpts(seen[0], undefined, true);
    haEntity.streamCamera('camera.front', new EventEmitter(), fakeServerRes(), function (err) {
      assert.strictEqual(err, '', 'camera stream starts with built-in roots');
      assert.strictEqual(seen.length, 2, 'camera stream made one request');
      assert.strictEqual(seen[1].path, '/api/camera_proxy_stream/camera.front');
      assertTrustOpts(seen[1], undefined, true);
      var res = fakeServerRes();
      haEntity.relayHls('/api/hls/abcd/', 'master_playlist.m3u8', null, new EventEmitter(), res);
      waitFor(function () { return res.ended === true; }, function () {
        assert.strictEqual(seen.length, 3, 'HLS relay made one request');
        assert.strictEqual(seen[2].path, '/api/hls/abcd/master_playlist.m3u8');
        assertTrustOpts(seen[2], undefined, true);
        reset(true, { url: 'https://ha.example', token: 'tok', updateMode: 'websocket' }, [{ upgrade: true }]);
        waitFor(function () { return upgradeCount === 1; }, function () {
          assert.strictEqual(seen.length, 1, 'WebSocket made one request');
          assert.strictEqual(seen[0].path, '/api/websocket');
          assertTrustOpts(seen[0], undefined, true);
          done();
        }, 'the WebSocket upgrade');
      }, 'the HLS relay to finish');
    });
  });
});

test('refused certificate falls back to mqtt-ca.pem once and remembers the origin', function (done) {
  reset(true, { url: 'https://ha.example', token: 'tok', updateMode: 'polling' });
  script = [trustRefused(), restOk()];
  haEntity.test({}, function (r) {
    assert.ok(r.ok, 'fallback succeeds');
    assert.strictEqual(seen.length, 2, 'default and CA attempts made once each');
    assert.strictEqual(seen[0].path, '/api/');
    assertTrustOpts(seen[0], undefined, true);
    assertTrustOpts(seen[1], PEM, true);
    script = [restOk()];
    haEntity.test({}, function (r2) {
      assert.ok(r2.ok, 'remembered origin succeeds');
      assert.strictEqual(seen.length, 3, 'remembered origin uses the CA in one request');
      assertTrustOpts(seen[2], PEM, true);
      haEntity.update({ url: 'https://other.example', token: 'tok' });
      script = [restOk()];
      haEntity.test({}, function (r3) {
        assert.ok(r3.ok, 'different hostname succeeds');
        assert.strictEqual(seen.length, 4, 'different hostname made one request');
        assertTrustOpts(seen[3], undefined, true);
        haEntity.update({ url: 'https://ha.example:8443', token: 'tok' });
        script = [restOk()];
        haEntity.test({}, function (r4) {
          assert.ok(r4.ok, 'different port succeeds');
          assert.strictEqual(seen.length, 5, 'different port made one request');
          assertTrustOpts(seen[4], undefined, true);
          done();
        });
      });
    });
  });
});

function checkNoFallback(behavior, expectError, done) {
  reset(true, { url: 'https://ha.example', token: 'tok', updateMode: 'polling' });
  script = [behavior, restOk()];
  haEntity.test({}, function (r) {
    assert.ok(!r.ok, 'the failure is reported');
    assert.ok(expectError.test(String(r.error)), 'the error reads clearly: ' + r.error);
    assert.strictEqual(seen.length, 1, 'no retry was made');
    assertTrustOpts(seen[0], undefined, true);
    haEntity.test({}, function (r2) {
      assert.ok(r2.ok, 'the origin was not remembered');
      assert.strictEqual(seen.length, 2, 'the next request starts with built-in roots');
      assertTrustOpts(seen[1], undefined, true);
      done();
    });
  });
}

test('hostname mismatch is not retried', function (done) {
  checkNoFallback({
    error: { code: 'ERR_TLS_CERT_ALTNAME_INVALID', message: 'Hostname/IP does not match certificate\'s altnames' }
  }, /certificate could not be verified/i, done);
});

test('timeout is not retried', function (done) {
  checkNoFallback({ timeout: true }, /did not answer within/i, done);
});

test('expired certificate is not retried', function (done) {
  checkNoFallback({
    error: { code: 'CERT_HAS_EXPIRED', message: 'certificate has expired' }
  }, /certificate could not be verified/i, done);
});

test('missing mqtt-ca.pem does not retry a refused certificate', function (done) {
  reset(false, { url: 'https://ha.example', token: 'tok', updateMode: 'polling' });
  script = [trustRefused()];
  haEntity.test({}, function (r) {
    assert.ok(!r.ok, 'the refusal is an error');
    assert.ok(/certificate could not be verified/i.test(String(r.error)), 'the readable error is returned: ' + r.error);
    assert.strictEqual(seen.length, 1, 'no retry when the file is missing');
    assertTrustOpts(seen[0], undefined, true);
    done();
  });
});

test('both attempts failing reports the final error and remembers nothing', function (done) {
  reset(true, { url: 'https://ha.example', token: 'tok', updateMode: 'polling' });
  script = [
    trustRefused(),
    { error: { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' } },
    restOk()
  ];
  haEntity.test({}, function (r) {
    assert.ok(!r.ok, 'both attempts failed');
    assert.ok(/refused the connection at ha\.example/i.test(String(r.error)), 'the final error is reported: ' + r.error);
    assert.strictEqual(seen.length, 2, 'default and CA attempts made once each');
    assertTrustOpts(seen[0], undefined, true);
    assertTrustOpts(seen[1], PEM, true);
    haEntity.test({}, function (r2) {
      assert.ok(r2.ok, 'the next request starts with defaults again');
      assert.strictEqual(seen.length, 3, 'one new request was made');
      assertTrustOpts(seen[2], undefined, true);
      done();
    });
  });
});

test('verification disabled sends no CA and does not retry', function (done) {
  reset(true, { url: 'https://ha.example', token: 'tok', updateMode: 'polling' });
  script = [trustRefused()];
  haEntity.test({ tlsRejectUnauthorized: false }, function (r0) {
    assert.ok(!r0.ok && /token too/.test(r0.error), 'the saved token is not sent unchecked');
    assert.strictEqual(seen.length, 0);
  });
  haEntity.test({ token: 'tok', tlsRejectUnauthorized: false }, function (r) {
    assert.ok(!r.ok, 'the error is reported');
    assert.strictEqual(seen.length, 1, 'no retry when verification is off');
    assertTrustOpts(seen[0], undefined, false);
    done();
  });
});

test('WebSocket trust refusal retries once with mqtt-ca.pem and remembers the origin', function (done) {
  reset(true, { url: 'https://ha.example', token: 'tok', updateMode: 'websocket' },
    [trustRefused(), { upgrade: true }, { upgrade: true }]);
  waitFor(function () { return upgradeCount === 1; }, function () {
    assert.strictEqual(seen.length, 2, 'WebSocket default and CA attempts made once each');
    assert.strictEqual(seen[0].path, '/api/websocket');
    assertTrustOpts(seen[0], undefined, true);
    assertTrustOpts(seen[1], PEM, true);
    haEntity.update({});
    waitFor(function () { return upgradeCount === 2; }, function () {
      assert.strictEqual(seen.length, 3, 'later socket uses the CA in one request');
      assertTrustOpts(seen[2], PEM, true);
      done();
    }, 'the remembered WebSocket upgrade');
  }, 'the WebSocket fallback upgrade');
});

function finish() {
  reset(false);
  fs.readFileSync = realRead;
  https.request = realRequest;
  console.log('ALL test-haentity-ca.js assertions passed!\n');
  process.exit(0);
}

function runNext(index) {
  if (index >= tests.length) return finish();
  var t = tests[index];
  t.fn(function () {
    console.log('  ✓ ' + t.name);
    runNext(index + 1);
  });
}

runNext(0);
