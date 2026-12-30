/**
 * test/test-read-token-config.js - the settings neither show nor change readToken,
 * which is ignored unless it is distinct from the main token and at least 16 characters.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var events = require('events');
var fs = require('fs');
var os = require('os');
var path = require('path');
var vm = require('vm');
var routes = require('../server/lib/routes');

console.log('Running test-read-token-config.js ...');

var source = fs.readFileSync(path.join(__dirname, '..', 'server', 'tvweb.js'), 'utf8');
var start = source.indexOf('function normalizeReadToken(cfg) {');
var end = source.indexOf('\n}\n\nfunction loadConfig()', start);
assert.ok(start !== -1 && end > start, 'normalizeReadToken is in tvweb.js before loadConfig');

var warnings = [];
var normalizeReadToken = vm.runInNewContext(source.slice(start, end + 2) + '\nnormalizeReadToken', {
  console: { warn: function (message) { warnings.push(String(message)); } }
});

function ignored(reason, token, readToken) {
  var config = { token: token, readToken: readToken };
  warnings = [];
  assert.strictEqual(normalizeReadToken(config), reason);
  assert.strictEqual(config.readToken, '');
  assert.deepEqual(warnings, ['security: readToken ignored: ' + reason]);
  if (token) assert.strictEqual(warnings.join('').indexOf(String(token)), -1, 'main token is not logged');
  assert.strictEqual(warnings.join('').indexOf(String(readToken)), -1, 'read token value is not logged');
}

ignored('not a string', 'main-secret-value', 123);
// Kept with no token: a password set on the Server tab later is what it then reads past.
ignored('shorter than 16 characters', 'main-secret-value', 'brief');
ignored('same as token', 'same-secret-value', 'same-secret-value');

warnings = [];
var empty = { token: 'main-secret-value', readToken: '' };
assert.strictEqual(normalizeReadToken(empty), null);
assert.strictEqual(empty.readToken, '');
assert.deepEqual(warnings, []);
var valid = { token: 'main-secret-value', readToken: 'read-secret-value' };
assert.strictEqual(normalizeReadToken(valid), null);
assert.strictEqual(valid.readToken, 'read-secret-value');
assert.deepEqual(warnings, []);
assert.ok(source.slice(source.indexOf('function loadConfig() {'), source.indexOf('\n}\nloadConfig();'))
  .indexOf('normalizeReadToken(CONFIG);') !== -1, 'loadConfig normalizes after selecting its file');
console.log('  ✓ invalid read tokens are cleared with one value-free warning; valid tokens are retained');

var configFile = path.join(os.tmpdir(), 'tvweb-read-token-config-' + process.pid + '.json');
var mainToken = 'main-secret-value';
var savedReadToken = 'read-secret-value';
var settings = {
  mqtt: { enabled: false, telemetryIntervalMs: 10000 },
  device: { id: 'lg' },
  readToken: 'attacker-value'
};

function request(method, url, body, callback) {
  var req = new events.EventEmitter();
  req.url = url;
  req.method = method;
  req.headers = { host: '192.168.1.50:8080', 'content-type': 'application/json' };
  req.connection = { remoteAddress: '192.168.1.50' };
  req.destroy = function () {};
  var res = {
    statusCode: null,
    headers: null,
    body: '',
    writeHead: function (code, headers) { res.statusCode = code; res.headers = headers; },
    end: function (chunk) {
      if (chunk) res.body += chunk.toString();
      callback(res);
    }
  };
  routes.handleRequest(req, res);
  if (body !== null) {
    req.emit('data', JSON.stringify(body));
    req.emit('end');
  }
}

try {
  fs.writeFileSync(configFile, JSON.stringify({
    token: mainToken,
    readToken: savedReadToken,
    mqtt: { enabled: false },
    device: { id: 'lg' }
  }));
  routes.init({
    config: {
      token: mainToken,
      readToken: savedReadToken,
      allowControl: true,
      web: { enabled: false },
      mqtt: { enabled: false },
      device: { id: 'lg' }
    },
    configFile: configFile,
    getMqttStatus: function () {
      return { state: 'disabled', broker: '', tls: false, detail: '', since: Date.now(), lastPublish: 0, latencyMs: null };
    },
    restartSelf: function () { return true; }
  });

  var answered = 0;
  request('GET', '/api/settings?k=' + mainToken, null, function (res) {
    answered++;
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.indexOf('"readToken"'), -1);
    assert.strictEqual(res.body.indexOf(savedReadToken), -1);
  });

  assert.strictEqual(routes.validateSettings(settings).value.readToken, undefined);
  [settings, {
    mqtt: { enabled: false, telemetryIntervalMs: 10000 },
    device: { id: 'lg' },
    readToken: ''
  }].forEach(function (body) {
    request('POST', '/api/settings?k=' + mainToken, body, function (res) {
      answered++;
      assert.strictEqual(res.statusCode, 200, res.body);
      var saved = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      assert.strictEqual(saved.readToken, savedReadToken, 'settings POST cannot set or clear readToken');
    });
  });
  assert.strictEqual(answered, 3, 'every request answered');
  console.log('  ✓ settings payload and POST do not disclose or change readToken');
} finally {
  try { fs.unlinkSync(configFile); } catch (e) {}
}

console.log('ALL test-read-token-config.js assertions passed!\n');
