/*
 * lib/bosesetup.js - the paired Bose soundbar, and pairing one from the Audio tab
 *
 * Connect finds the soundbar and starts a sign-in on Bose's own page
 * (lib/boselogin). The address that ends on, copied back, gives the tokens. They
 * are saved only once the soundbar has answered with them, in a file of their
 * own: config.json goes into backups and settings exports, and these must not.
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

var fs = require('fs');
/** @type {typeof import('./bose')} */
var bose = require('./bose');
/** @type {typeof import('./boseauth')} */
var auth = require('./boseauth');
/** @type {typeof import('./boselogin')} */
var login = require('./boselogin');
/** @type {typeof import('./bosefind')} */
var finder = require('./bosefind');
var util = require('./util');

// The control token can be a few seconds from valid by the soundbar's clock.
var TRIES = 3, TRY_AGAIN_MS = 2000;
var SEARCH_MS = 15000;
var MAX_BODY = 20000;

var file = '';
var bar = null;        // the paired soundbar, as lib/bose loads it
var candidate = null;  // the one being paired: { host, id, model, sha256, url }
var pairings = 0;
var searchedAt = null;
var silent = false;     // it did not answer when last asked for its status
/** @type {function(): string} */
var controlFn = function () { return ''; };
var busy = false;
var ready = function () {};
var waiting = function () {};
var changed = function () {};
var retryMs = TRY_AGAIN_MS;

function load(fresh) {
  if (bar && bar.stop) bar.stop();
  bar = bose.load(file, {fresh: fresh, ready: ready, waiting: waiting, lost: function () { changed(); }});
  // The same soundbar paired afresh has a session of its own, so it is followed anew.
  if (bar) {
    bar.pairing = ++pairings;
    bar.notReached = searchAgain;
  }
}

/*
 * opts.file: where the pairing is kept, opts.ready(): a control token can be
 * used, opts.waiting(): there is none until ready(), opts.changed(): a soundbar was paired, removed or lost its sign-in,
 * opts.control(): what sets the volume now (lib/speakerbar's control), opts.retryMs: for the tests.
 */
function init(opts) {
  file = opts.file;
  ready = opts.ready || function () {};
  waiting = opts.waiting || function () {};
  changed = opts.changed || function () {};
  controlFn = opts.control || function () { return ''; };
  searchedAt = null;
  retryMs = typeof opts.retryMs === 'number' ? opts.retryMs : TRY_AGAIN_MS;
  candidate = null;
  busy = false;
  load(false);
}

// The soundbar to ask, the same object until another is paired; null once its sign-in has run out.
function target() {
  return bar && (!bar.usable || bar.usable()) ? bar : null;
}

// Whether one is paired, also with its sign-in run out.
function paired() {
  return !!bar;
}

/*
 * A router can give the soundbar another address. It is looked for by its ID, at
 * most every SEARCH_MS; its certificate is still checked before anything is sent.
 */
function searchAgain() {
  var lostBar = bar, now = util.monotonicMs();
  if (!lostBar || !lostBar.keep || (searchedAt !== null && now - searchedAt < SEARCH_MS)) return;
  searchedAt = now;
  finder.find(null, function (err, speakers) {
    var found = speakers.filter(function (s) { return s.id === lostBar.id; })[0];
    if (!found || bar !== lostBar || found.host === lostBar.host) return;
    rememberSpeaker(found);
    ready();
  });
}

// Reconnect can fill in the model for an older pairing at the same address.
function rememberSpeaker(speaker) {
  var model = speaker.pname || bar.model;
  if (bar.host === speaker.host && bar.model === model) return;
  bar.host = speaker.host;
  bar.model = model;
  if (!bar.keep({host: bar.host, model: model})) console.error('Bose: the soundbar details could not be saved.');
}

// Whether Bose has refused the sign-in and the TV has not said so yet.
function untold() {
  return !!(bar && bar.signedOut && bar.signedOut() && !bar.told());
}

// It has: kept with the pairing, so it is said once also across restarts.
function told() {
  if (bar && bar.keep) bar.keep({told: true});
}

/*
 * done({ state, level, muted, control }) for the Audio tab. state: connected,
 * noToken (Bose is not reached to renew the sign-in), denied (the soundbar does
 * not take it), noAnswer or signedOut.
 */
function readStatus(done) {
  var asked = bar;
  if (!asked) return done({});
  if (!target()) return done({state: 'signedOut', control: controlFn()});
  if (!bose.ready(asked)) return done({state: 'noToken', control: controlFn()});
  bose.volume(asked, function (err, r) {
    // Back: the volume need not wait for its own next try.
    if (!err && silent && asked === bar) ready();
    silent = !!err && err !== 'denied';
    done(err ? {state: err === 'denied' ? 'denied' : 'noAnswer', control: controlFn()}
      : {state: 'connected', level: r.level, muted: r.muted, control: controlFn()});
  });
}

// work(done) up to TRIES times, until it gives no error.
function retrying(work, done) {
  var left = TRIES;
  function attempt() {
    work(function (err, result) {
      if (!err || --left === 0) return done(err, result);
      setTimeout(attempt, retryMs);
    });
  }
  attempt();
}

function connect(host, done) {
  if (host && !util.isPrivateIPv4(host)) return done('address');
  login.cancel();
  candidate = null;
  findFor(host, function (speakers) {
    if (!speakers.length) return done('notFound');
    if (speakers.length > 1) return done('several', speakers.map(function (s) {
      return {host: s.host, name: s.name || '', pname: s.pname || ''};
    }));
    bose.fingerprint(speakers[0].host, function (failed, sha256) {
      if (failed) return done('notFound');
      reachPaired(speakers[0], sha256, function (reason) {
        if (reason && reason !== 'login') return done(reason);
        if (reason) candidate = {host: speakers[0].host, id: speakers[0].id, model: speakers[0].pname,
          sha256: sha256, url: login.begin()};
        done(null);
      });
    });
  });
}

// A router can give the saved address to another Bose. Reconnect follows the paired ID.
function findFor(host, done) {
  var id = bar && host === bar.host ? bar.id : null;
  finder.find(host || null, function (err, speakers) {
    if (!id || (speakers.length && speakers[0].id === id)) return done(speakers);
    finder.find(null, function (failed, all) {
      done(all.filter(function (s) { return s.id === id; }));
    });
  });
}

// A rejected renewal needs sign-in even while the last access token still works.
// A temporary loss of the network or a pending renewal keeps the pairing.
function reachPaired(speaker, sha256, done) {
  var known = target();
  if (!known || !known.keep || speaker.id !== known.id || sha256 !== known.sha256.toLowerCase() ||
      known.signedOut()) return done('login');
  if (!bose.ready(known)) {
    // The device ID and certificate already match, even without a control token.
    rememberSpeaker(speaker);
    return done(null);
  }
  // A socket belongs to the pairing object. Test a new address on its own socket.
  var probe = speaker.host === known.host ? known :
    {host: speaker.host, id: known.id, sha256: known.sha256, accessToken: known.accessToken};
  retrying(function (next) { bose.volume(probe, next); }, function (err) {
    if (bar !== known) return done('noAnswer');
    if (err) return done(err === 'denied' ? 'login' : 'noAnswer');
    rememberSpeaker(speaker);
    ready();
    done(null);
  });
}

/*
 * Refresh: everything that would otherwise wait for its next try, now. done(null)
 * always, as the status in the answer tells how it went.
 */
function retry(done) {
  var known = target();
  if (!known || !bose.ready(known)) return done(null);
  bose.volume(known, function (err) {
    if (!err || err === 'denied' || !known.keep) {
      if (!err) ready();
      return done(null);
    }
    searchedAt = util.monotonicMs();
    finder.find(null, function (failed, all) {
      var found = all.filter(function (s) { return s.id === known.id; })[0];
      if (bar !== known) return done(null);
      if (found && found.host !== known.host) rememberSpeaker(found);
      ready();
      done(null);
    });
  });
}

function finish(address, done) {
  if (!candidate) return done('expired');
  var chosen = candidate;
  login.finish(address, function (err, tokens) {
    if (err === 'address' || err === 'state') return done('paste');
    // The page can be read meanwhile, which finds no sign-in open.
    candidate = err && login.pending() ? chosen : null;
    if (candidate) return done('cloud');
    if (err) return done(err === 'expired' || err === 'refused' || err === 'login' ? 'expired' : 'cloud');
    retrying(function (next) { auth.exchange(tokens.id_token, auth.API_KEY, next); }, function (failed, access) {
      if (failed || !access || typeof access.access_token !== 'string') return done('cloud');
      var paired = {host: chosen.host, id: chosen.id, sha256: chosen.sha256, token: access.access_token,
        azureRefreshToken: tokens.refresh_token, apiKey: auth.API_KEY, name: '', model: chosen.model};
      retrying(function (next) { bose.volume(paired, next); }, function (silent) {
        if (silent) return done('speaker');
        bose.name(paired, function (unnamed, name) {
          paired.name = unnamed ? '' : name;
          try { auth.save(file, paired); } catch (e) { return done('save'); }
          load(true);
          changed();
          done(bar ? null : 'save');
        });
      });
    });
  });
}

function forget(done) {
  login.cancel();
  candidate = null;
  try { fs.unlinkSync(file); } catch (e) {
    if (e.code !== 'ENOENT') return done('save');
  }
  if (bar && bar.stop) bar.stop();
  bar = null;
  changed();
  done(null);
}

// GET and POST /api/audio/bose. No token is ever in an answer.
function handle(req, res, ctx) {
  function reply(status, reason, list) {
    if (candidate && !login.pending()) candidate = null;
    function sendStatus(now) {
      ctx.send(res, status, JSON.stringify({ok: !reason, reason: reason || null, list: list || [],
        writable: ctx.writable, paired: !!bar, host: candidate ? candidate.host : bar ? bar.host : '',
        name: bar && bar.name || '', model: bar && bar.model || '',
        signedOut: !!(bar && bar.signedOut && bar.signedOut()),
        renewing: !!(bar && bar.renewing && bar.renewing()), current: now,
        login: candidate ? candidate.url : ''}));
    }
    if (reason === 'noAnswer') {
      silent = true;
      return sendStatus({state: 'noAnswer', control: controlFn()});
    }
    readStatus(sendStatus);
  }
  if (req.method === 'GET') return reply(200);
  if (req.method !== 'POST') return reply(405, 'method');
  if (!ctx.writable || !ctx.hostAllowed(req)) return reply(403, 'disabled');
  ctx.readJsonBody(req, res, function (body) {
    if (busy) return reply(409, 'busy');
    function done(reason, list) {
      busy = false;
      reply(200, reason, list);
    }
    busy = true;
    // Only an explicit retry can bring a delayed renewal forward. A status poll cannot.
    if ((body.action === 'connect' || body.action === 'retry') && bar && bar.renewing && bar.renewing()) bar.onWake();
    if (body.action === 'connect') return connect(String(body.host || '').trim(), done);
    if (body.action === 'finish') return finish(body.address, done);
    if (body.action === 'retry') return retry(done);
    if (body.action === 'forget') return forget(done);
    busy = false;
    reply(400, 'invalid');
  }, MAX_BODY);
}

module.exports = {init: init, target: target, paired: paired, handle: handle, untold: untold, told: told};
