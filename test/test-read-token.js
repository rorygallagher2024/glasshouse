/**
 * test/test-read-token.js - the read token only opens approved read routes.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var events = require('events');
var routes = require('../server/lib/routes');

console.log('Running test-read-token.js ...');

function createMockReq(opts) {
  opts = opts || {};
  var req = new events.EventEmitter();
  req.url = opts.url || '/';
  req.method = opts.method || 'GET';
  req.headers = opts.headers || {};
  req.connection = { remoteAddress: opts.remoteAddress || '192.168.1.100' };
  req.destroy = function () { req.destroyed = true; };
  return req;
}

function createMockRes(cb) {
  var res = {
    statusCode: null,
    headers: null,
    body: '',
    writeHead: function (code, headers) {
      res.statusCode = code;
      res.headers = headers;
    },
    end: function (chunk) {
      if (chunk) res.body += chunk.toString();
      if (cb) cb(res);
    }
  };
  return res;
}

var mainToken = 'main-token-value-123';
var readToken = 'read-token-value-123';
var answered = 0;

function check(method, url, headers, expected) {
  routes.handleRequest(
    createMockReq({ method: method, url: url, headers: headers }),
    createMockRes(function (res) {
      answered++;
      assert.strictEqual(res.statusCode, expected, method + ' ' + url + ': ' + res.body);
    })
  );
}

function mqttStatus() {
  return { state: 'disabled', broker: '', tls: false, detail: '', since: Date.now(), lastPublish: 0, latencyMs: null };
}

routes.init({
  config: {
    token: mainToken,
    readToken: readToken,
    allowControl: true,
    web: { enabled: false },
    mqtt: { enabled: false },
    device: { id: 'lg' }
  },
  getMqttStatus: mqttStatus,
  fromHomebrewChannel: function () { return false; }
});

check('GET', '/api/caps', { authorization: 'Bearer ' + readToken }, 200);
check('POST', '/api/control', { authorization: 'Bearer ' + readToken }, 403);
check('GET', '/api/settings', { authorization: 'Bearer ' + readToken }, 403);
check('GET', '/api/caps', { authorization: 'Bearer wrong-token' }, 401);
check('GET', '/api/settings', { authorization: 'Bearer ' + mainToken }, 200);

routes.init({
  config: {
    token: mainToken,
    allowControl: true,
    web: { enabled: false }
  }
});
check('GET', '/api/caps', { authorization: 'Bearer ' + readToken }, 401);

assert.strictEqual(answered, 6, 'every request answered');
console.log('  ✓ readToken is limited to read routes; full, invalid and absent credentials retain their status codes');
console.log('ALL test-read-token.js assertions passed!\n');
