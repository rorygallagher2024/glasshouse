'use strict';

var fs = require('fs');
var crypto = require('crypto');
var https = require('https');
var querystring = require('querystring');
var util = require('./util');
var trustedCa = require('./trusted-ca');

// The two fixed endpoints and client metadata follow pybose's BoseAuth.
// Only the identity provider receives the long-lived refresh token.
var CLIENT_ID = 'e284648d-3009-47eb-8e74-670c5330ae54';
// The Bose app's own public key, the same for everyone.
var API_KEY = '67616C617061676F732D70726F642D6D61647269642D696F73';
var AZURE = 'myboseid.bose.com';
var BOSE = 'id.api.bose.io';
var POLICY_PATH = '/boseprodb2c.onmicrosoft.com/B2C_1A_MBI_SUSI/oauth2/v2.0/';
var SCOPE = 'openid email profile offline_access ' + CLIENT_ID;
var MAX_PAIRING_BYTES = 32768;
var EARLY = 15 * 60 * 1000;

function expiry(token) {
  // The unverified timestamp only schedules a refresh. The speaker authenticates the token.
  try {
    var payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    var exp = JSON.parse(util.toBuffer(payload, 'base64').toString('utf8')).exp;
    if (typeof exp === 'number' && isFinite(exp) && exp > 0) return exp * 1000;
  } catch (e) {}
  return 0;
}

function post(host, path, body, headers, done) {
  var req, ended = false;
  var timer = setTimeout(function () { finish('timeout'); }, 10000);
  function finish(error, result, code) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    if (error && req) req.abort();
    done(error, result, code);
  }
  function failed(err) {
    var code = err && err.code;
    finish(typeof code === 'string' && /^[A-Z0-9_]{1,60}$/.test(code) ? code : 'network');
  }
  headers['Content-Length'] = Buffer.byteLength(body);
  headers['User-Agent'] = 'Bose/37362 CFNetwork/3860.200.71 Darwin/25.1.0';
  // Node's own roots first, then the TV's. A refused certificate means nothing was
  // sent, so a sign-in code that works once is not used up.
  function attempt(ca) {
    var options = {hostname: host, servername: host, port: 443, path: path, method: 'POST',
      headers: headers, rejectUnauthorized: true, agent: false};
    if (ca) options.ca = ca;
    if (util.tlsCurves) options.ecdhCurve = util.tlsCurves;
    var refused = false;
    req = https.request(options, function (res) {
      // Never replay credentials on redirects, even to another Bose host.
      var status = res.statusCode;
      res.on('error', failed);
      res.on('aborted', failed);
      if (status !== 200 && status !== 201 && status !== 400) return finish('http');
      var data = '';
      res.setEncoding('utf8');
      res.on('data', function (chunk) {
        if (ended) return;
        data += chunk;
        if (data.length > 65536) finish('size');
      });
      res.on('end', function () {
        var reply;
        try { reply = JSON.parse(data); } catch (e) { return failed(); }
        // Only Azure's error number is passed on: its text can repeat what was sent.
        var code = /^AADB2C\d{1,8}/.exec(String(reply && reply.error_description || ''));
        if (host === AZURE && reply && reply.error === 'invalid_grant') return finish('login', null, code && code[0]);
        if (status === 400 || !reply) return finish('http', null, code && code[0]);
        finish(null, reply);
      });
    });
    req.on('error', function (err) {
      if (ended || refused) return;
      var roots = !ca && trustedCa.isCertificateRefused(err) && trustedCa.readSystem();
      if (!roots) return failed(err);
      refused = true;
      try { attempt(roots); } catch (e) { failed(); }
    });
    req.end(body);
  }
  try { attempt(); } catch (e) { failed(); }
}

function requestToken(fields, done) {
  fields.client_id = CLIENT_ID;
  post(AZURE, POLICY_PATH + 'token', querystring.stringify(fields),
    {'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'}, done);
}

function renew(refreshToken, done) {
  requestToken({grant_type: 'refresh_token', refresh_token: refreshToken}, done);
}

// The code from a sign-in in the browser (lib/boselogin), for the first tokens.
function redeem(code, verifier, redirect, done) {
  requestToken({grant_type: 'authorization_code', code: code, code_verifier: verifier,
    redirect_uri: redirect, scope: SCOPE}, done);
}

function exchange(idToken, apiKey, done) {
  post(BOSE, '/id-jwt-core/idps/aad/B2C_1A_MBI_SUSI/token',
    JSON.stringify({client_id: CLIENT_ID, grant_type: 'id_token', id_token: idToken,
      scope: SCOPE}),
    {'Content-Type': 'application/json', 'X-ApiKey': apiKey, 'X-Api-Version': '1',
      'X-Software-Version': '1', 'X-Library-Version': '1'}, done);
}

// A replacement must pass the same checks as a pairing read after a restart.
function validPairing(bar) {
  if (!bar || !util.isPrivateIPv4(bar.host) || typeof bar.id !== 'string' || !/^[\w-]{1,128}$/.test(bar.id) ||
      typeof bar.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(bar.sha256)) return false;
  if (bar.token !== undefined && (typeof bar.token !== 'string' || bar.token.length > 12000)) return false;
  if (!bar.azureRefreshToken) return !!bar.token;
  return typeof bar.azureRefreshToken === 'string' && bar.azureRefreshToken.length <= 16384 &&
    typeof bar.apiKey === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(bar.apiKey);
}

function save(file, config) {
  var data = util.toBuffer(JSON.stringify(config), 'utf8');
  if (data.length > MAX_PAIRING_BYTES || !validPairing(config)) throw new Error('Invalid Bose pairing');
  var tmp = file + '.' + crypto.randomBytes(8).toString('hex');
  var fd = fs.openSync(tmp, 'wx', 384);
  try {
    // Node 0.10 and 0.12 only take a path in writeFileSync.
    var offset = 0;
    while (offset < data.length) {
      var written = fs.writeSync(fd, data, offset, data.length - offset, null);
      if (!written) throw new Error('Incomplete Bose pairing write');
      offset += written;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, file);
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch (e) {}
    }
    util.unlinkQuiet(tmp);
  }
}

// A read never waits for the cloud. The next key can use the renewed token,
// but an absolute write must not run after the TV has switched outputs.
// opts.fresh: the token has just been issued, so it is not renewed at once.
// opts.waiting(): there is no token to use, until ready().
// opts.lost(): the sign-in was refused and the last token has run out.
function start(file, config, opts) {
  opts = opts || {};
  var selected = opts.selected || function () { return true; };
  var now = opts.now || Date.now;
  // For the retry delays, which setting the TV's clock must not stretch.
  var monotonic = opts.monotonic || util.monotonicMs;
  var schedule = opts.schedule || setTimeout;
  var log = opts.log || function (message) { console.error(message); };
  var address = opts.address || util.localAddress4;
  var ready = opts.ready || function () {};
  var expires = expiry(config.token);
  var lost = opts.lost || function () {};
  var waiting = opts.waiting || function () {};
  var scheduleExpiry = opts.scheduleExpiry || setTimeout;
  var expiryTimer;
  var rejected = false, stopped = false;
  var waking = !opts.fresh, waitingForNetwork = false, networkDelay = 1000;
  var busy = false, blocked = false, timer, retryAt = 0, delay = 30000;
  var dirty = false;
  var wakePending = false;     // the TV woke during a renewal, which may have been cut off by standby
  var savedRefresh = config.azureRefreshToken;

  // Renewals can fail for hours, as with no Internet, until the token runs out.
  function watchExpiry() {
    clearTimeout(expiryTimer);
    if (expires <= now()) return;
    expiryTimer = scheduleExpiry(function () { if (!stopped) waiting(); }, Math.min(expires - now(), 2147483647));
    if (expiryTimer && expiryTimer.unref) expiryTimer.unref();
  }

  function arm(ms) {
    clearTimeout(timer);
    timer = schedule(check, Math.min(ms, 2147483647));
    if (timer && timer.unref) timer.unref();
  }

  function retry(reason) {
    busy = false;
    if (reason === 'login') {
      blocked = true;
      rejected = true;
      clearTimeout(timer);
      timer = schedule(lost, Math.max(0, Math.min(expires - now(), 2147483647)));
      if (timer && timer.unref) timer.unref();
      return log('Bose: refresh token rejected. Sign in again.');
    }
    if (wakePending) return onWake();
    if (!retryAt) log('Bose: token renewal failed (' + reason + '), will retry.');
    retryAt = monotonic() + delay;
    arm(delay);
    delay = Math.min(delay * 2, 15 * 60 * 1000);
  }

  // Whether the file is still this pairing's, not one replaced during a request.
  function unchanged() {
    var stat = fs.lstatSync(file);
    return stat.isFile() && !(stat.mode & 63) && stat.size <= MAX_PAIRING_BYTES &&
      JSON.parse(fs.readFileSync(file, 'utf8')).azureRefreshToken === savedRefresh;
  }

  function persist() {
    dirty = true;
    try {
      if (!unchanged()) {
        blocked = true;
        return false;
      }
      save(file, config);
      savedRefresh = config.azureRefreshToken;
    } catch (e) {
      if (e.code === 'ENOENT') blocked = true;
      else retry('storage');
      return false;
    }
    dirty = false;
    return true;
  }

  // Saved with the pairing, unless that was replaced or removed. Whether it was.
  function keep(fields) {
    try {
      if (stopped || !unchanged()) return false;
      for (var key in fields) config[key] = fields[key];
      save(file, config);
      // It can hold a rotated token persist() could not save.
      savedRefresh = config.azureRefreshToken;
      dirty = false;
      return true;
    } catch (e) { return false; }
  }

  function receivedAccess(err, reply) {
    if (stopped) return;
    if (err) return retry(err);
    var token = reply.access_token;
    var until = expiry(token);
    if (typeof token !== 'string' || token.length > 12000 || until <= now() + EARLY) return retry('access');
    config.token = token;
    expires = until;
    watchExpiry();
    waking = false;
    if (!persist()) return;
    busy = false;
    wakePending = false;
    retryAt = 0;
    delay = 30000;
    arm(expires - now() - EARLY);
    ready();
  }

  function receivedIdentity(err, reply) {
    if (stopped) return;
    if (err) return retry(err);
    // A restart or a failed second request must not lose the rotated token.
    if (typeof reply.refresh_token === 'string' && reply.refresh_token.length) {
      if (reply.refresh_token.length > 16384) return retry('refresh');
      config.azureRefreshToken = reply.refresh_token;
      if (!persist()) return;
    }
    // Keep a rotated refresh token if the owner switched away during renewal,
    // but do not start the second request until Bose is selected again.
    if (!selected()) { busy = false; return; }
    if (typeof reply.id_token !== 'string' || !reply.id_token) return retry('identity');
    exchange(reply.id_token, config.apiKey, receivedAccess);
  }

  function check() {
    if (blocked || busy || !selected()) return;
    var wait = retryAt - monotonic();
    if (wait > 0) return arm(wait);
    if (dirty && !persist()) return;
    wait = expires - now() - EARLY;
    if (!waking && wait > 0) return arm(wait);
    // DHCP can finish well after the server starts. A local address is enough
    // for the speaker even if DNS or the Internet is still unavailable.
    var ip = address();
    if (!ip || /^(0\.|169\.254\.)/.test(ip)) {
      waitingForNetwork = true;
      arm(networkDelay);
      networkDelay = Math.min(networkDelay * 2, 10000);
      return;
    }
    busy = true;
    var useCached = waitingForNetwork && expires > now();
    waitingForNetwork = false;
    if (useCached) ready();
    networkDelay = 1000;
    renew(config.azureRefreshToken, receivedIdentity);
  }

  function onWake() {
    if (blocked || !selected()) return;
    wakePending = busy;
    if (busy) return;
    waking = true;
    waitingForNetwork = true;
    retryAt = 0;
    delay = 30000;
    networkDelay = 1000;
    check();
  }

  function current() {
    if (!waitingForNetwork && expires - now() <= EARLY && monotonic() >= retryAt) check();
    return !waitingForNetwork && expires > now() ? config.token : null;
  }

  // The soundbar was removed or paired again.
  function stop() {
    stopped = true;
    blocked = true;
    clearTimeout(timer);
    clearTimeout(expiryTimer);
  }

  watchExpiry();
  check();
  return {current: current, onWake: onWake, stop: stop, keep: keep,
    told: function () { return config.told === true; },
    // Bose has not been reached for the last renewal, or not yet.
    renewing: function () { return !rejected && (retryAt > 0 || !current()); },
    signedOut: function () { return rejected; },
    usable: function () { return !rejected || expires > now(); }};
}

exports.start = start;
exports.expiry = expiry;
exports.renew = renew;
exports.redeem = redeem;
exports.exchange = exchange;
exports.save = save;
exports.validPairing = validPairing;
exports.MAX_PAIRING_BYTES = MAX_PAIRING_BYTES;
exports.API_KEY = API_KEY;
exports.CLIENT_ID = CLIENT_ID;
exports.SCOPE = SCOPE;
exports.AUTHORIZE_URL = 'https://' + AZURE + POLICY_PATH + 'authorize';
