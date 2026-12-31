/**
 * test/test-read-token-manage.js - generating and removing the read token:
 * only with the main token, saved in config.json beside what is there, given
 * back once, and in use or refused from the next request.
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var events = require('events');
var fs = require('fs');
var os = require('os');
var path = require('path');
var routes = require('../server/lib/routes');
var signin = require('../server/lib/signin');

console.log('Running test-read-token-manage.js ...');

var MAIN = 'main-token-value-123';
var dir = path.join(os.tmpdir(), 'glasshouse-read-token-' + process.pid);
var file = path.join(dir, 'config.json');
fs.mkdirSync(dir);
signin.init({ stateDir: dir });

var config;
function start(onDisk, allowControl) {
  fs.writeFileSync(file, typeof onDisk === 'string' ? onDisk : JSON.stringify(onDisk));
  // As loadConfig leaves it: the file over the defaults, which the file must not gain.
  config = { token: onDisk.token || '', readToken: onDisk.readToken || '', allowControl: allowControl !== false,
    port: 8080, web: { enabled: false } };
  routes.init({ config: config, configFile: file, fromHomebrewChannel: function () { return false; } });
}
function onDisk() { return JSON.parse(fs.readFileSync(file, 'utf8')); }

function ask(method, url, headers, from) {
  var out = null;
  var req = new events.EventEmitter();
  req.url = url;
  req.method = method;
  req.headers = { host: '192.168.1.50:8080', 'content-type': 'application/json' };
  Object.keys(headers || {}).forEach(function (k) { req.headers[k] = headers[k]; });
  req.connection = { remoteAddress: from || '192.168.1.100' };
  req.setEncoding = function () {};
  routes.handleRequest(req, {
    writeHead: function (code) { this.code = code; },
    end: function (body) { out = { code: this.code, text: String(body), json: JSON.parse(body) }; }
  });
  if (!out) { req.emit('data', '{}'); req.emit('end'); }
  assert.ok(out, method + ' ' + url + ' answered');
  return out;
}
function bearer(k) { return { authorization: 'Bearer ' + k }; }
var GENERATE = '/api/token/read/generate', REMOVE = '/api/token/read/remove', STATE = '/api/token/read';

try {
  start({ token: MAIN, mqtt: { host: 'broker' } });
  assert.deepEqual(ask('GET', STATE, bearer(MAIN)).json, { ok: true, exists: false, writable: true, needsToken: false });
  var r = ask('POST', GENERATE, bearer(MAIN));
  assert.strictEqual(r.code, 200);
  var made = r.json.readToken;
  assert.ok(/^[0-9a-f]{32}$/.test(made));
  assert.deepEqual(onDisk(), { token: MAIN, mqtt: { host: 'broker' }, readToken: made }, 'only readToken is added to the file');
  assert.strictEqual(fs.statSync(file).mode & 63, 0, 'for root alone');
  r = ask('GET', STATE, bearer(MAIN));
  assert.strictEqual(r.json.exists, true);
  assert.strictEqual(r.text.indexOf(made), -1, 'never shown again');
  console.log('  ✓ a generated token is saved beside the other settings and given back once');

  assert.strictEqual(ask('GET', '/api/caps', bearer(made)).code, 200);
  [['POST', '/api/control'], ['GET', '/api/settings'], ['GET', STATE], ['POST', GENERATE], ['POST', REMOVE]].forEach(function (c) {
    assert.strictEqual(ask(c[0], c[1], bearer(made)).code, 403, c.join(' '));
  });
  assert.strictEqual(onDisk().readToken, made);
  console.log('  ✓ it reads at once, and cannot control, or replace or remove itself');

  [GENERATE, REMOVE].forEach(function (url) {
    assert.strictEqual(ask('POST', url).code, 401, 'no token');
    assert.strictEqual(ask('POST', url, bearer('wrong')).code, 401, 'a wrong token');
    assert.strictEqual(ask('POST', url, {}, '127.0.0.1').code, 401, 'the TV itself');
    assert.strictEqual(ask('GET', url, bearer(MAIN)).code, 405);
    assert.strictEqual(ask('POST', url, { authorization: 'Bearer ' + MAIN, origin: 'http://evil.example' }).code, 403, 'another site');
  });
  assert.strictEqual(onDisk().readToken, made, 'none of them changed it');
  console.log('  ✓ without the main token both are refused, from the TV as well');

  r = ask('POST', REMOVE, { cookie: 'tvweb_k=' + MAIN });
  assert.deepEqual(r.json, { ok: true });
  assert.deepEqual(onDisk(), { token: MAIN, mqtt: { host: 'broker' } }, 'the key is gone from the file');
  assert.strictEqual(ask('GET', '/api/caps', bearer(made)).code, 401);
  assert.strictEqual(ask('GET', STATE, bearer(MAIN)).json.exists, false);
  console.log('  ✓ a removed token is refused at once');

  start({});
  assert.strictEqual(ask('POST', GENERATE).code, 401, 'no token configured');
  assert.strictEqual(ask('GET', STATE).json.needsToken, true);
  start({ token: MAIN }, false);
  assert.strictEqual(ask('POST', GENERATE, bearer(MAIN)).code, 403, 'controls off');
  assert.deepEqual(onDisk(), { token: MAIN });
  console.log('  ✓ nothing is generated with no main token set, or with controls off');

  start({ token: MAIN });
  fs.writeFileSync(file, '{"token":');
  var said = console.error;
  console.error = function () {};
  r = ask('POST', GENERATE, bearer(MAIN));
  console.error = said;
  assert.strictEqual(r.code, 500);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"token":', 'a damaged file is left as it is');
  assert.strictEqual(config.readToken, '', 'and what was not saved is not in use');
  console.log('  ✓ a token that cannot be saved is not used');
} finally {
  try { fs.unlinkSync(file); } catch (e) {}
  try { fs.rmdirSync(dir); } catch (e) {}
}

// With a password set, being signed in opens the dashboard but not this.
fs.mkdirSync(dir);
signin.init({ stateDir: dir, rounds: 10 });
start({ token: MAIN });
signin.set('correct horse', '', '192.168.1.100', function (s) {
  try {
    var cookie = { cookie: 'glasshouse_signin=' + s.key };
    assert.deepEqual(ask('GET', STATE, cookie).json, { ok: true, exists: false, writable: false, needsToken: true });
    assert.strictEqual(ask('POST', GENERATE, cookie).code, 401);
    assert.deepEqual(onDisk(), { token: MAIN });
    console.log('  ✓ a browser signed in with the password needs the main token too');
  } finally {
    fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
    fs.rmdirSync(dir);
  }
  console.log('test-read-token-manage.js passed');
});
