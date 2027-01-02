/* A TV-approved browser can read screenshots. The displayed code only
 * identifies the question. The credential never appears in a URL or on TV. */
var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var msg = require('./say').msg;
var options, file, grants = [], pending, nextAsk, now;
var HOUR = 3600000, DAYS90 = 2160 * HOUR;

function init(opts) {
  options = opts;
  now = opts.now || Date.now;
  file = path.join(opts.stateDir, 'screenshot-access.json');
  pending = null;
  nextAsk = 0;
  grants = [];
  try {
    var saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(saved)) grants = saved.filter(valid).slice(-32);
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('screenshots: cannot read browser approvals');
  }
}

function valid(g) {
  return g && typeof g.until === 'number' && g.until > now() &&
    g.until <= now() + DAYS90 && /^[a-f0-9]{64}$/.test(g.hash);
}

function save(list) {
  try {
    fs.writeFileSync(file + '.new', JSON.stringify(list), { mode: 384 });
    fs.renameSync(file + '.new', file);
    grants = list;
    return true;
  } catch (e) {
    console.warn('screenshots: cannot save browser approvals');
    return false;
  }
}

function revoke() {
  pending = null;
  if (!grants.length) return true;
  return save([]);
}

function digest(secret) {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

function clearExpiredPending() {
  if (pending && pending.until <= now()) pending = null;
}

function randomCode() {
  // Rejection sampling over 0..62999 (7 * 9000) avoids modulo bias and works on Node 0.10+.
  for (;;) {
    var n = crypto.randomBytes(2).readUInt16BE(0);
    if (n < 63000) return String(1000 + (n % 9000));
  }
}

function status(req) {
  clearExpiredPending();
  var match = /(?:^|;\s*)ghShots=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
  var hash = match && digest(match[1]);
  return {
    allowed: !!hash && grants.some(function (g) { return valid(g) && g.hash === hash; }),
    code: pending && pending.hash === hash && pending.until > now() ? pending.code : '',
    active: !!pending || grants.some(valid)
  };
}

function device(req) {
  var ua = req.headers['user-agent'] || '';
  var browser = /Edg\//.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' :
    /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  var os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' :
    /Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, os, String(req.connection.remoteAddress || '').replace(/^::ffff:/, '')].filter(Boolean).join(' / ');
}

function request(req, cb) {
  clearExpiredPending();
  if (!options || !options.ready()) return cb(msg('srv.sideload.tvOff', 'Switch the TV on first. This has to be allowed on its screen.'));
  if (pending || options.busy() || now() < nextAsk) return cb(msg('srv.shots.busy', 'Please wait before requesting access again.'));
  nextAsk = now() + 30000;
  var secret = crypto.randomBytes(32).toString('hex');
  var item = pending = {
    id: 'shots-' + crypto.randomBytes(12).toString('hex'), hash: digest(secret),
    code: randomCode(), until: now() + 30000
  };
  options.ask({
    id: item.id, timeout: 30, focus: 0, keyDelay: 2,
    title: msg('srv.shots.title', 'Allow access to screenshots?'),
    message: msg('srv.shots.match', '{device}. Allow only if your browser shows {code}.', { device: device(req), code: item.code }),
    options: [
      { id: 'deny', label: msg('srv.sideload.refuse', 'Don\'t allow') },
      { id: 'hour', label: msg('srv.shots.hour', 'Allow for 1 hour') },
      { id: 'remember', label: msg('srv.shots.remember', 'Allow for 90 days') }
    ]
  }, function (r) {
    if (!r || !r.ok || pending !== item) {
      if (pending === item) pending = null;
      return cb(msg('srv.sideload.notShown', 'The question could not be shown on the TV.'));
    }
    item.until = now() + 30000;
    cb(null, item.code, 'ghShots=' + secret + '; Path=/api/screenshots; HttpOnly; SameSite=Strict; Max-Age=7776030');
  }, { remoteOnly: true });
}

function onAskEvent(ev) {
  if (!pending || ev.id !== pending.id) return false;
  var item = pending;
  pending = null;
  if (ev.event_type === 'answer' && (ev.choice === 'hour' || ev.choice === 'remember') &&
      now() < item.until && options.ready()) {
    save(grants.filter(valid).slice(-31).concat([{ hash: item.hash, until: now() + (ev.choice === 'hour' ? HOUR : DAYS90) }]));
  }
  return true;
}

module.exports = { init: init, request: request, status: status, revoke: revoke, onAskEvent: onAskEvent };
