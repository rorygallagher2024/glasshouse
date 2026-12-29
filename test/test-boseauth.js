'use strict';

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var https = require('https');
var EventEmitter = require('events').EventEmitter;
var util = require('../server/lib/util');
var auth = require('../server/lib/boseauth');
var bose = require('../server/lib/bose');
var dir = path.join(os.tmpdir(), 'boseauth-' + process.pid);
var file = path.join(dir, 'bose.json');
var requests = [], logs = [], scheduled, now = 1700000000000;
var original = https.request;

https.request = function (options, receive) {
  assert.strictEqual(options.rejectUnauthorized, true);
  assert.strictEqual(options.servername, options.hostname);
  assert.strictEqual(options.port, 443);
  assert.strictEqual(options.method, 'POST');
  var req = new EventEmitter();
  req.abort = function () { req.emit('error', new Error('aborted')); };
  req.end = function (body) { requests.push({options: options, body: body, receive: receive, req: req}); };
  return req;
};

function respond(host, status, reply) {
  var sent = requests.shift();
  assert.strictEqual(sent.options.hostname, host);
  var res = new EventEmitter();
  res.setEncoding = function () {};
  res.statusCode = status;
  res.headers = { location: 'https://other.example/token' };
  sent.receive(res);
  res.emit('data', JSON.stringify(reply));
  res.emit('end');
  return sent;
}

function jwt(seconds) {
  return 'header.' + util.toBuffer(JSON.stringify({exp: now / 1000 + seconds})).toString('base64') + '.signature';
}

var azure = 'myboseid.bose.com', boseHost = 'id.api.bose.io';
function disk() { return JSON.parse(fs.readFileSync(file, 'utf8')); }
var address = '192.168.1.5', session, readings = 0, lost = 0, waited = 0, expiring;
function start() {
  session = auth.start(file, disk(), {
    address: function () { return address; },
    ready: function () { readings++; if (session) assert(session.current()); },
    now: function () { return now; },
    lost: function () { lost++; },
    waiting: function () { waited++; assert.strictEqual(session.current(), null); },
    scheduleExpiry: function (fn, delay) { expiring = {fn: fn, delay: delay}; },
    schedule: function (fn, delay) { scheduled = {fn: fn, delay: delay}; },
    log: function (message) { logs.push(message); }
  });
  return session.current;
}
function seed(seconds) {
  fs.writeFileSync(file, JSON.stringify({host: '192.168.1.7', id: 'bar', sha256: Array(65).join('a'),
    apiKey: 'example', token: jwt(seconds), azureRefreshToken: 'first-secret'}), {mode: 384});
  return start();
}

fs.mkdirSync(dir, 448);
try {
  address = null;
  var current = seed(28800);
  var originalWrite = fs.writeSync, before = disk(), changed = disk();
  changed.name = new Array(17001).join('é');
  assert.throws(function () { auth.save(file, changed); }, /Invalid Bose pairing/);
  assert.deepEqual(disk(), before);
  changed.name = 'Séjour';
  try {
    fs.writeSync = function (fd, data, offset, length, position) {
      if (offset > 0) return 0;
      return originalWrite(fd, data, offset, 7, position);
    };
    assert.throws(function () { auth.save(file, changed); }, /Incomplete Bose pairing write/);
    assert.deepEqual(disk(), before);
    assert.deepEqual(fs.readdirSync(dir), ['bose.json']);
    fs.writeSync = function (fd, data, offset, length, position) {
      return originalWrite(fd, data, offset, Math.min(7, length), position);
    };
    auth.save(file, changed);
    assert.deepEqual(disk(), changed);
  } finally {
    fs.writeSync = originalWrite;
  }
  assert.strictEqual(expiring.delay, 28800000);
  assert.strictEqual(current(), null);
  assert.strictEqual(scheduled.delay, 1000);
  address = '169.254.1.10';
  scheduled.fn();
  assert.strictEqual(requests.length, 0);
  address = '192.168.1.5';
  now += 3000;
  scheduled.fn();
  assert.strictEqual(readings, 1);
  session.onWake();
  assert.strictEqual(current(), disk().token);
  assert.strictEqual(current(), disk().token);
  assert.strictEqual(requests.length, 1);
  var first = respond(azure, 200, {refresh_token: 'second-secret', id_token: 'identity'});
  assert(first.body.indexOf('refresh_token=first-secret') >= 0);
  assert.strictEqual(first.options.headers['X-ApiKey'], undefined);
  assert.strictEqual(disk().azureRefreshToken, 'second-secret');
  assert.strictEqual(fs.statSync(file).mode & 511, 384);
  var access = jwt(28800);
  var exchange = respond(boseHost, 201, {access_token: access});
  assert.strictEqual(JSON.parse(exchange.body).id_token, 'identity');
  assert.strictEqual(exchange.body.indexOf('second-secret'), -1);
  assert.strictEqual(exchange.options.headers['X-ApiKey'], 'example');
  assert.strictEqual(current(), access);
  assert.strictEqual(disk().token, access);
  assert.strictEqual(JSON.stringify(disk()).indexOf('identity'), -1);

  assert.strictEqual(readings, 2);
  assert.strictEqual(scheduled.delay, (28800 - 900) * 1000);
  now += scheduled.delay;
  scheduled.fn();
  respond(azure, 200, {id_token: 'long-session'});
  respond(boseHost, 200, {access_token: jwt(28800)});
  assert.strictEqual(readings, 3);
  session.onWake();
  assert.strictEqual(requests.length, 1);
  requests.shift().req.emit('error', new Error('offline'));
  assert.strictEqual(current(), disk().token);
  now += scheduled.delay;
  scheduled.fn();
  respond(azure, 200, {id_token: 'awake'});
  respond(boseHost, 200, {access_token: jwt(28800)});
  assert.strictEqual(readings, 5);

  // A new address saved after a rotated token could not be: the token goes with it, and is still renewed.
  session.stop();
  seed(28800);
  var rename = fs.renameSync;
  fs.renameSync = function () { throw new Error('full'); };
  try {
    respond(azure, 200, {refresh_token: 'unsaved', id_token: 'identity'});
  } finally {
    fs.renameSync = rename;
  }
  assert.strictEqual(disk().azureRefreshToken, 'first-secret');
  assert(session.keep({host: '192.168.1.8'}));
  assert.strictEqual(disk().azureRefreshToken, 'unsaved');
  assert.strictEqual(disk().host, '192.168.1.8');
  now += scheduled.delay;
  scheduled.fn();
  assert.strictEqual(requests.length, 1, 'not taken for another pairing');
  assert(respond(azure, 200, {refresh_token: 'second-secret', id_token: 'identity'}).body.indexOf('refresh_token=unsaved') >= 0);
  respond(boseHost, 200, {access_token: jwt(28800)});
  assert.strictEqual(disk().azureRefreshToken, 'second-secret');
  session.stop();
  readings = 5;

  // After days off, the last rotated token is enough. Never queue a volume change.
  now += 4 * 86400000;
  current = start();
  assert.strictEqual(current(), null);
  var refused = false;
  bose.setVolume({accessToken: current}, 22, function (err) { refused = !!err; });
  assert(refused);
  assert.strictEqual(requests.length, 1);
  var second = respond(azure, 200, {refresh_token: 'third-secret', id_token: 'another'});
  assert(second.body.indexOf('refresh_token=second-secret') >= 0);
  respond(boseHost, 307, {});
  assert.strictEqual(requests.length, 0);
  assert.strictEqual(current(), null);
  assert.strictEqual(scheduled.delay, 30000);
  assert.strictEqual(disk().azureRefreshToken, 'third-secret');
  now += 30000;
  scheduled.fn();
  assert(requests[0].body.indexOf('refresh_token=third-secret') >= 0);
  respond(azure, 302, {});
  assert.strictEqual(requests.length, 0);
  assert.strictEqual(scheduled.delay, 60000);
  now += 60000;
  scheduled.fn();
  respond(azure, 400, {error: 'invalid_grant', error_description: 'third-secret'});
  now += 86400000;
  assert.strictEqual(current(), null);
  assert.strictEqual(requests.length, 0);
  assert.strictEqual(logs.join(' ').indexOf('secret'), -1);
  assert(logs.join(' ').indexOf('Sign in') >= 0);

  // Refused while the last token still works: used until that runs out, which is then said.
  current = seed(300);
  assert(!session.signedOut());
  respond(azure, 400, {error: 'invalid_grant'});
  assert(session.signedOut() && session.usable() && current());
  assert.strictEqual(scheduled.delay, 300000);
  now += 300000;
  assert(!session.usable());
  assert.strictEqual(lost, 0);
  scheduled.fn();
  assert.strictEqual(lost, 1);

  // Removed or paired again while a renewal is under way: its answer saves nothing.
  seed(300);
  session.stop();
  var kept = disk();
  respond(azure, 200, {refresh_token: 'late', id_token: 'late'});
  assert.deepEqual(disk(), kept);
  assert.strictEqual(requests.length, 0);

  current = seed(300);
  requests.shift().req.emit('error', new Error('offline'));
  assert.strictEqual(current(), disk().token);
  assert.strictEqual(requests.length, 0);
  now += 301000;
  assert.strictEqual(current(), null);
  respond(azure, 200, {refresh_token: 'new-secret', id_token: 'another'});
  respond(boseHost, 503, {});
  current = start();
  assert(requests[0].body.indexOf('refresh_token=new-secret') >= 0);
  respond(azure, 200, {refresh_token: 'final-secret', id_token: 'another'});
  respond(boseHost, 200, {access_token: 'bad'});
  assert.strictEqual(current(), null);
  assert.strictEqual(disk().azureRefreshToken, 'final-secret');
  assert.strictEqual(requests.length, 0);
  current = seed(-100);
  var replacement = disk();
  replacement.azureRefreshToken = 'replacement';
  fs.writeFileSync(file, JSON.stringify(replacement));
  respond(azure, 200, {refresh_token: 'obsolete', id_token: 'obsolete'});
  assert.strictEqual(disk().azureRefreshToken, 'replacement');
  assert.strictEqual(requests.length, 0);

  // Renewals fail, as with no Internet, until the token runs out.
  session = null;
  current = seed(28800);
  assert(expiring.delay === 28800000);
  now += 28800000;
  requests.length = 0;
  waited = 0;
  expiring.fn();
  assert.strictEqual(waited, 1, 'said as it runs out, not at the next key');
  session.stop();
  expiring.fn();
  assert.strictEqual(waited, 1);
  requests.length = 0;
  fs.writeFileSync(file, JSON.stringify(replacement));

  delete replacement.token;
  fs.writeFileSync(file, JSON.stringify(replacement));
  fs.chmodSync(file, 420);
  assert.strictEqual(bose.load(file), null);
  fs.chmodSync(file, 384);
  var paired = bose.load(file, {address: function () { return address; }});
  assert.strictEqual(paired.accessToken(), null);
  assert.strictEqual(paired.azureRefreshToken, undefined);
  respond(azure, 200, {refresh_token: 'paired', id_token: 'identity'});
  now = Date.now();
  var fresh = jwt(28800);
  respond(boseHost, 200, {access_token: fresh});
  assert.strictEqual(paired.accessToken(), fresh);
  assert.strictEqual(disk().azureRefreshToken, 'paired');
  assert.deepEqual(fs.readdirSync(dir), ['bose.json']);
  console.log('test-boseauth.js passed');
} finally {
  https.request = original;
  util.unlinkQuiet(file);
  fs.rmdirSync(dir);
}
