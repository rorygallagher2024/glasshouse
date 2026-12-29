#!/usr/bin/env node
/*
 * scripts/bose-login.js - try the Bose sign-in Glasshouse uses, from a computer
 *
 *   node scripts/bose-login.js
 *
 * Opens nothing and saves nothing: it prints the address to sign in at, takes
 * the address the sign-in ends on, and reports whether Bose gives a control
 * token and how long each token lasts. Tokens are never printed.
 */
'use strict';

var dns = require('dns');
var readline = require('readline');
var auth = require('../server/lib/boseauth');
var login = require('../server/lib/boselogin');

// Long enough apart for a fixed end date to show in the second answer.
var RENEW_AFTER_MS = 20000;

function fail(step, err, code) {
  console.error('FAILED at ' + step + ': ' + err + (code ? ' (' + code + ')' : ''));
  process.exit(1);
}

function days(seconds) {
  return typeof seconds === 'number' ? seconds + ' s (' + (seconds / 86400).toFixed(2) + ' days)' : 'not given';
}

// Azure gives numbers, or numbers as text.
function lifetime(reply) {
  var n = parseInt(reply.refresh_token_expires_in, 10);
  return isNaN(n) ? null : n;
}

// The two servers every sign-in and renewal needs, looked up before anyone signs in for nothing.
var HOSTS = ['myboseid.bose.com', 'id.api.bose.io'];
function lookUp(i) {
  if (i === HOSTS.length) return start();
  dns.lookup(HOSTS[i], function (err) {
    if (err) return fail('looking up ' + HOSTS[i], err.code + '. Check for a sandbox, VPN or DNS filter');
    lookUp(i + 1);
  });
}

var rl;
function start() {
  console.log('1. Open this address in a private browser window on a computer and sign in:\n\n' + login.begin() + '\n');
  console.log('2. On the page it ends on, copy the whole address from the address bar, even if the page shows an error.\n');

  // readline reads a terminal key by key: a line typed to the terminal itself is cut at 1024 characters on macOS.
  rl = readline.createInterface({input: process.stdin, output: process.stdout});
  ask();
}

function ask() {
  rl.question('Address: ', function (address) {
    login.finish(address, function (err, first, code) {
      if (err === 'address' || err === 'state') {
        console.log(err === 'address' ? 'Expected https://app.bose.com/auth/callback?... with a code in it.' :
          'That address is from another sign-in. Use the one opened from the address above.');
        return ask();
      }
      if (login.pending()) {
        console.log('Could not reach Bose (' + err + '). Paste the same address to try again.');
        return ask();
      }
      rl.close();
      if (err) return fail('sign-in', err, code);
      console.log('\nSigned in. Refresh token lasts ' + days(lifetime(first)));
      renewed(first);
    });
  });
}

function renewed(first) {
  console.log('Renewing in ' + RENEW_AFTER_MS / 1000 + ' s...');
  setTimeout(function () {
    auth.renew(first.refresh_token, function (err, second, code) {
      if (err) return fail('renewal', err, code);
      var before = lifetime(first), after = lifetime(second);
      console.log('Renewed. The new refresh token ' + (second.refresh_token ? 'lasts ' + days(after) : 'is missing'));
      if (before === null || after === null) console.log('=> Bose does not say how long it lasts.');
      else if (before - after >= RENEW_AFTER_MS / 2000) console.log('=> The end date is fixed: signing in again will be needed then.');
      else console.log('=> The time starts again at each renewal. A longer overall limit cannot be ruled out from here.');
      auth.exchange(second.id_token || first.id_token, auth.API_KEY, function (err2, access) {
        if (err2) return fail('control token', err2);
        var until = auth.expiry(String(access.access_token || ''));
        if (!until) return fail('control token', 'no expiry in it');
        console.log('Control token received, valid for ' + ((until - Date.now()) / 3600000).toFixed(1) + ' hours.');
      });
    });
  }, RENEW_AFTER_MS);
}

lookUp(0);
