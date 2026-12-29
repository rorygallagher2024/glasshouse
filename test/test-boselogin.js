'use strict';

var assert = require('assert');
var crypto = require('crypto');
var https = require('https');
var querystring = require('querystring');
var url = require('url');
var EventEmitter = require('events').EventEmitter;
var util = require('../server/lib/util');
var login = require('../server/lib/boselogin');

var CALLBACK = 'https://app.bose.com/auth/callback';
var requests = [], now = 1000;
var request = https.request, monotonicMs = util.monotonicMs;
util.monotonicMs = function () { return now; };
https.request = function (options, receive) {
  var req = new EventEmitter();
  req.abort = function () {};
  req.end = function (body) { requests.push({req: req, options: options, body: querystring.parse(body), receive: receive}); };
  return req;
};
function respond(status, reply) {
  var res = new EventEmitter(), sent = requests.shift();
  res.setEncoding = function () {};
  res.statusCode = status;
  sent.receive(res);
  res.emit('data', JSON.stringify(reply));
  res.emit('end');
  return sent;
}
function finish(address) {
  var got = null;
  login.finish(address, function (err, tokens, code) { got = {err: err, tokens: tokens, code: code}; });
  return got;
}
function begin() { return url.parse(login.begin(), true); }
function address(query) { return CALLBACK + '?' + querystring.stringify(query); }

try {
  assert.strictEqual(finish(address({code: 'c', state: 's'})).err, 'expired', 'nothing was started');

  var opened = begin(), q = opened.query;
  assert.strictEqual(opened.protocol + '//' + opened.host, 'https://myboseid.bose.com');
  assert.strictEqual(q.redirect_uri, CALLBACK);
  assert.strictEqual(q.code_challenge_method, 'S256');
  assert(/^[\w-]{43}$/.test(q.code_challenge), 'a SHA-256 in base64url, on Node 0.10 too');
  assert(/ offline_access /.test(q.scope), 'asks for a refresh token');

  // Only the page Bose returns to, and only this sign-in. None of these sends the code or ends the sign-in.
  ['', 'code', CALLBACK, address({state: q.state}),
    'https://app.bose.com.example/auth/callback?code=c&state=' + q.state,
    'https://app.bose.com@example.com/auth/callback?code=c&state=' + q.state,
    'https://user@app.bose.com/auth/callback?code=c&state=' + q.state,
    'http://app.bose.com/auth/callback?code=c&state=' + q.state].forEach(function (text) {
    assert.strictEqual(finish(text).err, 'address', text);
  });
  assert.strictEqual(finish(address({code: 'c'})).err, 'state');
  assert.strictEqual(finish(address({code: 'c', state: 'other'})).err, 'state');
  assert.strictEqual(finish(CALLBACK + '?code=c&state=x&state=' + q.state).err, 'state');
  assert.strictEqual(requests.length, 0);

  var result = null;
  login.finish('  ' + address({state: q.state, code: 'a+b/c='}) + '\n', function (err, tokens) {
    result = {err: err, tokens: tokens};
  });
  var sent = respond(200, {refresh_token: 'refresh', id_token: 'id', refresh_token_expires_in: 1209600});
  assert.strictEqual(sent.options.hostname, 'myboseid.bose.com');
  assert.strictEqual(sent.options.rejectUnauthorized, true);
  assert.strictEqual(sent.body.code, 'a+b/c=');
  assert.strictEqual(sent.body.redirect_uri, CALLBACK);
  assert.strictEqual(crypto.createHash('sha256').update(sent.body.code_verifier).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), q.code_challenge);
  assert.strictEqual(result.err, null);
  assert.strictEqual(result.tokens.refresh_token, 'refresh');
  assert.strictEqual(finish(address({code: 'c', state: q.state})).err, 'expired', 'a code is sent once');

  // A server not found was sent nothing, so the same address can be given again. A lost answer may have used the code.
  q = begin().query;
  login.finish(address({code: 'c', state: q.state}), function (err) { result = err; });
  requests.shift().req.emit('error', {code: 'ENOTFOUND'});
  assert.strictEqual(result, 'ENOTFOUND');
  login.finish(address({code: 'c', state: q.state}), function (err) { result = err; });
  assert.strictEqual(requests.length, 1);
  requests.shift().req.emit('error', {code: 'ECONNRESET'});
  assert.strictEqual(result, 'ECONNRESET');
  assert.strictEqual(finish(address({code: 'c', state: q.state})).err, 'expired');

  // Azure's number is passed on, not its text.
  q = begin().query;
  login.finish(address({code: 'c', state: q.state}), function (err, tokens, code) { result = {err: err, code: code}; });
  respond(400, {error: 'invalid_grant', error_description: 'AADB2C90090: secret'});
  assert.deepEqual(result, {err: 'login', code: 'AADB2C90090'});

  q = begin().query;
  login.finish(address({code: 'c', state: q.state}), function (err) { result = err; });
  respond(200, {id_token: 'id'});
  assert.strictEqual(result, 'tokens', 'of no use without a refresh token');

  q = begin().query;
  assert.strictEqual(finish(address({error: 'access_denied', state: q.state})).err, 'refused');
  assert.strictEqual(finish(address({code: 'c', state: q.state})).err, 'expired');

  var old = begin().query;
  q = begin().query;
  assert.notStrictEqual(old.state, q.state);
  assert.strictEqual(finish(address({code: 'c', state: old.state})).err, 'state', 'a new sign-in replaces the last');
  now += 15 * 60 * 1000 + 1;
  assert.strictEqual(finish(address({code: 'c', state: q.state})).err, 'expired');
  assert.strictEqual(requests.length, 0);
  console.log('test-boselogin.js passed');
} finally {
  https.request = request;
  util.monotonicMs = monotonicMs;
}
