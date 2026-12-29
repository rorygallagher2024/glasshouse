/*
 * lib/boselogin.js - signing in to Bose on Bose's own page
 *
 * Bose has no sign-in for other apps, and its server returns only to addresses
 * registered for the Bose app: never to the TV. One of them is an ordinary web
 * page, so the sign-in ends there with a code in the address bar, which the
 * owner copies back. The password is only ever typed at myboseid.bose.com.
 *
 * The copied code is of no use alone: it is redeemed with a verifier that
 * stays here (PKCE). `state` ties it to the sign-in that was started here.
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

var crypto = require('crypto');
var querystring = require('querystring');
var auth = require('./boseauth');
var util = require('./util');

var REDIRECT = 'https://app.bose.com/auth/callback';
var LIFETIME_MS = 15 * 60 * 1000;
var MAX_ADDRESS = 16384;
// Errors from before anything was sent, so the code is still good.
var NOT_SENT = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'];

var pending = null; // the sign-in under way: { verifier, state, until }

function base64url(base64) {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Starts a sign-in, in place of any before it. Returns the address to open.
function begin() {
  var verifier = base64url(crypto.randomBytes(32).toString('base64'));
  pending = {verifier: verifier, state: base64url(crypto.randomBytes(16).toString('base64')), until: util.monotonicMs() + LIFETIME_MS};
  return auth.AUTHORIZE_URL + '?' + querystring.stringify({
    client_id: auth.CLIENT_ID, response_type: 'code', redirect_uri: REDIRECT, scope: auth.SCOPE,
    state: pending.state, code_challenge_method: 'S256',
    code_challenge: base64url(crypto.createHash('sha256').update(verifier).digest('base64'))
  });
}

function cancel() { pending = null; }

/*
 * The code in the address copied back, as { code } or { error }:
 * 'address' not the page a sign-in ends on, 'state' from another sign-in,
 * 'refused' Bose ended it without one, as when it was cancelled.
 */
function readAddress(text, state) {
  text = String(text || '').trim();
  if (!text || text.length > MAX_ADDRESS) return {error: 'address'};
  if (text.indexOf(REDIRECT + '?') !== 0) return {error: 'address'};
  var query = querystring.parse(text.slice(REDIRECT.length + 1).split('#')[0]);
  if (!query.error && (typeof query.code !== 'string' || !query.code)) return {error: 'address'};
  if (typeof query.state !== 'string' || query.state !== state) return {error: 'state'};
  if (query.error) return {error: 'refused'};
  return {code: query.code};
}

/*
 * Ends the sign-in with the address copied back: done(error, tokens, code),
 * tokens as Azure gives them (refresh_token, id_token), code Azure's error
 * number where it gave one. A wrong address leaves the sign-in open for
 * another try, and so does a server that could not be reached: the same address
 * can then be given again. A code is sent only once, as Azure takes it only once.
 */
function finish(text, done) {
  if (pending && util.monotonicMs() > pending.until) pending = null;
  if (!pending) return done('expired');
  var read = readAddress(text, pending.state);
  if (read.error) {
    if (read.error === 'refused') pending = null;
    return done(read.error);
  }
  var current = pending;
  pending = null;
  auth.redeem(read.code, current.verifier, REDIRECT, function (err, reply, code) {
    if (err) {
      // Unless another sign-in was started meanwhile.
      if (!pending && NOT_SENT.indexOf(err) !== -1) pending = current;
      return done(err, null, code);
    }
    if (typeof reply.refresh_token !== 'string' || !reply.refresh_token ||
        typeof reply.id_token !== 'string' || !reply.id_token) return done('tokens');
    done(null, reply);
  });
}

module.exports = {begin: begin, finish: finish, cancel: cancel, pending: function () { return !!pending; }};
