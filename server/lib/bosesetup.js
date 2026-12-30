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
var selected = true;

function setSelected(on) {
  if (on === selected) return;
  selected = on;
  if (!on) {
    login.cancel();
    candidate = null;
  } else if (bar && bar.onWake) bar.onWake();
}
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
  bar = bose.load(file, {fresh: fresh, selected: function () { return selected; }, ready: ready, waiting: waiting, lost: function () { changed(); }});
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
  selected = opts.selected !== false;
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
  return selected && bar && (!bar.usable || bar.usable()) ? bar : null;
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
    if (!selected) return done('disabled');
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
        if (!selected) return done('disabled');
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
          if (!selected) return done('disabled');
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

// The same allowlist drives discovery and writes. A resource can be present
// even on a bar with no matching speakers attached.
var audioKeys = ['mode', 'eqSelect', 'bass', 'treble', 'center', 'surround', 'subwooferGain', 'avSync'];

function settingMethod(key) {
  return key === 'eqSelect' ? 'PUT' : 'POST';
}

function supports(caps, path, method) {
  var list = caps.resources || caps.capabilities || caps;
  function matches(entry) {
    var methods = entry.methods || entry.supportedMethods;
    return !methods || (Array.isArray(methods) ? methods.indexOf(method) >= 0 : methods[method] === true);
  }
  if (Array.isArray(caps.group)) {
    return caps.group.some(function (group) {
      return group && Array.isArray(group.endpoints) && group.endpoints.some(function (entry) {
        return entry && entry.endpoint === path && matches(entry);
      });
    });
  }
  if (!Array.isArray(list)) return !!list[path] && matches(list[path]);
  return list.some(function (entry) {
    return entry === path || (entry && (entry.resource || entry.path || entry.name) === path && matches(entry));
  });
}

function availableSpeaker(speaker) {
  return speaker && speaker.available === true && (!speaker.configurationStatus || speaker.configurationStatus === 'VALID');
}

function attached(accessories, key) {
  var group = key === 'surround' ? 'rears' : key === 'subwooferGain' ? 'subs' : '';
  if (!group) return true;
  return accessories.controllable && accessories.controllable[group] === true &&
    (!accessories.enabled || accessories.enabled[group] !== false) &&
    Array.isArray(accessories[group]) && accessories[group].some(availableSpeaker);
}

function scalar(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 80 ||
    typeof value === 'number' && isFinite(value) || typeof value === 'boolean';
}

function allowed(row, value) {
  if (row.options) return row.options.indexOf(value) !== -1;
  return typeof value === 'number' && value >= row.min && value <= row.max &&
    (value - row.min) % row.step === 0;
}

function settingRow(key, data, writable) {
  var props = data.properties || data;
  var row = {key: key, value: key === 'eqSelect' ? data.mode : data.value, writable: writable};
  if (!scalar(row.value)) return null;
  if (key === 'mode' || key === 'eqSelect') {
    var choices = key === 'eqSelect' ? props.supportedModes : props.supportedValues;
    row.options = key === 'eqSelect' ? ['EQ_OFF', 'EQ_AIQ_A'] : ['NORMAL', 'DIALOG'];
    if (!Array.isArray(choices) || !row.options.every(function (option) {
      return choices.indexOf(option) >= 0;
    })) return null;
  } else {
    row.min = props.min;
    row.max = props.max;
    row.step = props.step;
    if (![row.min, row.max, row.step].every(function (n) {
      return typeof n === 'number' && isFinite(n);
    }) || row.min >= row.max || row.step <= 0) return null;
  }
  return allowed(row, row.value) ? row : null;
}

// done(err, rows, partial): partial where something did not answer, so a setting can be missing from rows.
function settings(device, change, done, live) {
  var partial = false;
  function get(path, next) {
    bose.settingRequest(device, 'GET', path, {}, function (err, data) {
      // Refused is an answer: asking again would not bring the setting.
      if (err === 'unavailable') partial = true;
      next(err ? {} : data || {});
    });
  }
  var key = change && change.key;
  if (change && audioKeys.indexOf(key) < 0) return done('setting');
  function loadRows(caps) {
    function discover(accessories) {
      var jobs = [];
      var rows = [];
      function read(path, receive) {
        if (supports(caps, path, 'GET')) jobs.push(function (next) {
          get(path, function (data) { receive(data); next(); });
        });
      }
      if (!change) {
        read('/content/nowPlaying', function (data) {
          var item = data.container && data.container.contentItem || {};
          var account = item.sourceAccount;
          // A streaming account can be personal. Only expose local input names.
          var input = typeof account === 'string' && /^(TV|AUX|HDMI|HDMI_ARC|HDMI_EARC|ARC|EARC|OPTICAL|BLUETOOTH|BT|USB|LINE_IN)$/i.test(account)
            ? account : item.source || data.input || (data.source && data.source.sourceID) || data.source;
          if (scalar(input)) rows.push({key: 'input', value: input});
        });
        read('/audio/format', function (data) {
          var format = data.format || data.type;
          if (scalar(format)) rows.push({key: 'format', value: [format, data.channels].filter(scalar).join(' ')});
        });
      }
      (change ? [key] : audioKeys).forEach(function (name) {
        if (!attached(accessories, name)) return;
        var path = '/audio/' + name;
        read(path, function (data) {
          var row = settingRow(name, data, supports(caps, path, settingMethod(name)));
          if (row) rows.push(row);
        });
      });
      // Limit outstanding requests on older bars.
      var index = 0, pending = jobs.length;
      function next() {
        if (index < jobs.length) jobs[index++](function () {
          if (--pending === 0) finish();
          else next();
        });
      }
      function finish() {
        if (device !== target()) return done('setting');
        if (!change) {
          ['rears', 'subs'].forEach(function (group) {
            var speakers = accessories[group];
            if (Array.isArray(speakers) && speakers.length) {
              rows.push({key: group, value: speakers.filter(availableSpeaker).length + ' / ' + speakers.length});
            }
          });
          return done(null, rows, partial);
        }
        var row = rows[0], path = '/audio/' + key;
        if (!row || !row.writable || !allowed(row, change.value)) return done('setting');
        var field = key === 'eqSelect' ? 'mode' : 'value';
        var payload = {};
        payload[field] = change.value;
        bose.settingRequest(device, settingMethod(key), path, payload, function (err) {
          if (err) return done('setting');
          get(path, function (data) { done(data[field] === change.value ? null : 'setting'); });
        });
      }
      if (!pending) return finish();
      next();
      next();
      next();
    }
    if ((!change || key === 'surround' || key === 'subwooferGain') && supports(caps, '/accessories', 'GET')) get('/accessories', discover);
    else discover({});
  }
  // Keep only the readable status paths for this pairing. Writes always
  // check fresh capabilities, and a failed discovery can be retried.
  if (live && device.livePaths) return loadRows(device.livePaths);
  bose.settingRequest(device, 'GET', '/system/capabilities', {}, function (err, caps) {
    if (err === 'unavailable') partial = true;
    if (err || !caps) return loadRows([]);
    device.livePaths = ['/content/nowPlaying', '/audio/format'].filter(function (path) {
      return supports(caps, path, 'GET');
    });
    loadRows(live ? device.livePaths : caps);
  });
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
    var device = target();
    readStatus(function (now) {
      var view = /[?&]settings=(1|live)(&|$)/.exec(req.url);
      if (!device || device !== target() || now.state !== 'connected' || candidate ||
          status !== 200 || !view) return sendStatus(now);
      settings(device, null, function (err, rows, partial) {
        if (!err) now.rows = rows;
        if (partial && view[1] !== 'live') now.partial = true;
        sendStatus(now);
      }, view[1] === 'live');
    });
  }
  if (!selected) return ctx.send(res, 409, JSON.stringify({ok: false, writable: false, reason: 'disabled'}));
  if (req.method === 'GET') return reply(200);
  if (req.method !== 'POST') return reply(405, 'method');
  if (!ctx.writable || !ctx.hostAllowed(req)) return reply(403, 'disabled');
  ctx.readJsonBody(req, res, function (body) {
    if (!selected) return reply(409, 'disabled');
    if (busy) return reply(409, 'busy');
    function done(reason, list) {
      busy = false;
      reply(200, reason, list);
    }
    busy = true;
    // Only an explicit retry can bring a delayed renewal forward. A status poll cannot.
    if ((body.action === 'connect' || body.action === 'retry') && bar && bar.renewing && bar.renewing()) bar.onWake();
    if (body.action === 'setting') {
      var device = target();
      if (!device || candidate || !bose.ready(device) || body.host !== device.host) return done('setting');
      return settings(device, body, done);
    }
    if (body.action === 'connect') return connect(String(body.host || '').trim(), done);
    if (body.action === 'finish') return finish(body.address, done);
    if (body.action === 'retry') return retry(done);
    if (body.action === 'forget') return forget(done);
    busy = false;
    reply(400, 'invalid');
  }, MAX_BODY);
}

module.exports = {setSelected: setSelected, init: init, target: target, paired: paired, handle: handle, untold: untold, told: told};
