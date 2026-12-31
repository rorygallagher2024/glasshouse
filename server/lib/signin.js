/*
 * lib/signin.js - the dashboard's password, and the browsers signed in with it
 *
 * Off until the owner sets a password on the Server tab. Then a browser
 * elsewhere on the network signs in once and holds a random key of its own in
 * a cookie, for 90 days. The TV's own requests are never asked, and `token`
 * and `readToken` in config.json carry on beside it (lib/routes authed).
 *
 * Only a salted PBKDF2 hash of the password is kept, and of each browser's key
 * only its SHA-256, in signin.json in the state folder, readable by root alone.
 * It is not part of a backup. A file that is there and cannot be read leaves
 * the password on with nothing that matches it, so a damaged file does not
 * open the dashboard: the TV can still switch it off.
 *
 * Strict ES5: runs on node 0.10.
 */
'use strict';
var crypto = require('crypto');
var fs = require('fs');
var path = require('path');

var FILE = 'signin.json';
var COOKIE = 'glasshouse_signin';
var MIN = 8;
var MAX = 200;
var DAYS = 90;
var DAY_MS = 86400000;
var MAX_BROWSERS = 50;
// About half a second on a B8 (webOS 4.4.3) and a tenth on a C2, off the main thread, and only as someone signs in.
var ROUNDS = 100000;
// Wrong tries a minute, from one address and from all of them together.
var TRIES = 5;
var TRIES_ALL = 30;

var stateDir = '/var/lib/tvweb';
var nowMs = Date.now;
var rounds = ROUNDS;
/** @type {{ salt: string, hash: string, rounds: number, digest: string, browsers: { key: string, until: number }[] } | null} */
var saved = null;
var damaged = false;
/** @type {{ minute: number, all: number, by: Object<string, number> }} */
var tries = { minute: 0, all: 0, by: {} };
/** @type {(function(): void)[]} */
var waiting = [];
var hashing = false;

function hex(v) { return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v); }

/**
 * @param {{ stateDir?: string, now?: function(): number, rounds?: number }} [opts]
 */
function init(opts) {
  opts = opts || {};
  stateDir = opts.stateDir || stateDir;
  nowMs = opts.now || Date.now;
  rounds = opts.rounds || ROUNDS;
  saved = null;
  damaged = false;
  tries = { minute: 0, all: 0, by: {} };
  var text;
  try { text = fs.readFileSync(path.join(stateDir, FILE), 'utf8'); } catch (e) {
    damaged = e.code !== 'ENOENT';
    if (damaged) console.error('signin: ' + FILE + ' could not be read, so only the TV can open the dashboard: ' + e.message);
    return;
  }
  try {
    var s = JSON.parse(text);
    if (!hex(s.salt) || !hex(s.hash) || !(s.rounds > 0) || typeof s.digest !== 'string') throw new Error('not a password');
    saved = { salt: s.salt, hash: s.hash, rounds: s.rounds, digest: s.digest,
      browsers: (Array.isArray(s.browsers) ? s.browsers : []).filter(function (b) { return b && hex(b.key) && b.until > 0; }) };
  } catch (e) {
    damaged = true;
    console.error('signin: ' + FILE + ' is damaged, so only the TV can open the dashboard: ' + e.message);
  }
}

// Written beside it and renamed over it, so a power cut leaves the old file or the new one.
function save(next) {
  var file = path.join(stateDir, FILE), tmp = file + '.new';
  try {
    if (next) {
      var fd = fs.openSync(tmp, 'w', parseInt('600', 8));
      try {
        var buf = JSON.stringify(next) + '\n';
        fs.writeSync(fd, buf, null, 'utf8');
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
    } else {
      try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
  } catch (e) {
    console.error('signin: could not save: ' + e.message);
    return false;
  }
  saved = next;
  damaged = false;
  return true;
}

function on() { return damaged || !!saved; }

function sha(text) { return crypto.createHash('sha256').update(text).digest('hex'); }

// In time that depends on neither: both are hashes of one length.
function same(a, b) {
  var diff = a.length ^ b.length;
  for (var i = 0; i < b.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Node 0.10 has SHA-1 alone here, and takes no name for it.
function derive(password, salt, count, digest, cb) {
  function done(err, key) { cb(err ? null : key.toString('hex')); }
  try {
    if (/^v?0\.10\./.test(process.versions.node)) {
      if (digest !== 'sha1') return cb(null);
      /** @type {any} */ (crypto).pbkdf2(password, salt, count, 32, done);
    } else crypto.pbkdf2(password, salt, count, 32, digest, done);
  } catch (e) { cb(null); }
}

// One at a time: several at once would hold every thread that reads files.
function queue(job) {
  waiting.push(job);
  if (!hashing) nextJob();
}
function nextJob() {
  var job = waiting.shift();
  hashing = !!job;
  if (job) job();
}

function browsersNow() {
  var t = nowMs();
  return saved ? saved.browsers.filter(function (b) { return b.until > t; }) : [];
}

function valid(password) {
  return typeof password === 'string' && password.length >= MIN && password.length <= MAX;
}

/*
 * Whether this is the password: cb(null) or cb('wait' | 'wrong'). A try is
 * counted before it is hashed, so many sent at once count as many, and given
 * back when it was right.
 */
function check(password, from, cb) {
  var minute = Math.floor(nowMs() / 60000);
  if (minute !== tries.minute) tries = { minute: minute, all: 0, by: {} };
  var mine = tries, who = 'a' + from;
  if ((mine.by[who] || 0) >= TRIES || mine.all >= TRIES_ALL) return cb('wait');
  mine.by[who] = (mine.by[who] || 0) + 1;
  mine.all++;
  queue(function () {
    var against = saved;
    if (!against || typeof password !== 'string' || password.length > MAX) { nextJob(); return cb('wrong'); }
    derive(password, against.salt, against.rounds, against.digest, function (hash) {
      nextJob();
      // Changed or switched off while this was worked out: the old password lets nobody in.
      if (!hash || against.hash !== (saved && saved.hash) || !same(hash, against.hash)) return cb('wrong');
      mine.by[who]--;
      mine.all--;
      cb(null);
    });
  });
}

// A key for one more browser, or null where it could not be saved.
function addBrowser() {
  if (!saved) return null;
  var key = crypto.randomBytes(32).toString('hex');
  var list = browsersNow().slice(-(MAX_BROWSERS - 1));
  list.push({ key: sha(key), until: nowMs() + DAYS * DAY_MS });
  return save({ salt: saved.salt, hash: saved.hash, rounds: saved.rounds, digest: saved.digest, browsers: list }) ? key : null;
}

function signIn(password, from, cb) {
  check(password, from, function (err) {
    if (err) return cb({ ok: false, error: err });
    var key = addBrowser();
    if (!key) return cb({ ok: false, error: 'save' });
    console.log('signin: a browser at ' + from + ' signed in');
    cb({ ok: true, key: key });
  });
}

/*
 * Sets the password, or changes it where `current` is right. Every browser is
 * signed out, and the one that asked is signed in again with the key given back.
 */
function set(password, current, from, cb) {
  if (!valid(password)) return cb({ ok: false, error: 'length' });
  // Nothing matches a damaged file: the TV switches the password off first.
  if (damaged) return cb({ ok: false, error: 'wrong' });
  var was = saved;
  if (!was) return write();
  check(current, from, function (err) { if (err) cb({ ok: false, error: err }); else write(); });
  function write() {
    var salt = crypto.randomBytes(32).toString('hex');
    var digest = /^v?0\.10\./.test(process.versions.node) ? 'sha1' : 'sha256';
    queue(function () {
      derive(password, salt, rounds, digest, function (hash) {
        nextJob();
        if (!hash) return cb({ ok: false, error: 'save' });
        // Two set at once: the first stands, and the second is not its owner's doing.
        if ((saved && saved.hash) !== (was && was.hash)) return cb({ ok: false, error: 'wrong' });
        var before = saved;
        saved = { salt: salt, hash: hash, rounds: rounds, digest: digest, browsers: [] };
        var key = addBrowser();
        if (!key) { saved = before; return cb({ ok: false, error: 'save' }); }
        console.log('signin: password ' + (was ? 'changed' : 'set') + ' from ' + from);
        cb({ ok: true, key: key });
      });
    });
  }
}

// Switches it off: with the password, or without it from the TV itself.
function off(current, fromTv, from, cb) {
  if (!on()) return cb({ ok: true });
  function clear() {
    if (!save(null)) return cb({ ok: false, error: 'save' });
    console.log('signin: password off, from ' + (fromTv ? 'the TV' : from));
    cb({ ok: true });
  }
  if (fromTv) return clear();
  check(current, from, function (err) { if (err) cb({ ok: false, error: err }); else clear(); });
}

function cookieKey(req) {
  var h = req && req.headers && req.headers.cookie;
  var m = typeof h === 'string' && new RegExp('(?:^|;\\s*)' + COOKIE + '=([0-9a-f]{64})(?:;|$)').exec(h);
  return m ? m[1] : '';
}

// Whether this request comes from a browser that is signed in.
function signedIn(req) {
  var key = cookieKey(req);
  if (!key || !saved) return false;
  var want = sha(key);
  return browsersNow().some(function (b) { return same(b.key, want); });
}

// Signs out the browser asking, or every one.
function signOut(req, everywhere) {
  if (!saved) return true;
  var want = sha(cookieKey(req));
  var left = everywhere ? [] : browsersNow().filter(function (b) { return b.key !== want; });
  return save({ salt: saved.salt, hash: saved.hash, rounds: saved.rounds, digest: saved.digest, browsers: left });
}

// Lax, not Strict: a link to the dashboard from another page opens it signed in. Nothing is changed by a GET.
function cookie(key) {
  return COOKIE + '=' + (key || '') + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (key ? DAYS * 86400 : 0);
}

// Whether something on the TV listens on port 23: telnet, which asks for no password. null where it cannot be told.
function telnetOpen() {
  var read = false, open = false;
  ['/proc/net/tcp', '/proc/net/tcp6'].forEach(function (f) {
    try {
      if (/^\s*\d+: [0-9A-F]+:0017 [0-9A-F]+:0000 0A /m.test(fs.readFileSync(f, 'utf8'))) open = true;
      read = true;
    } catch (e) {}
  });
  return read ? open : null;
}

module.exports = {
  init: init, on: on, signedIn: signedIn, signIn: signIn, set: set, off: off, signOut: signOut,
  cookie: cookie, telnetOpen: telnetOpen, MIN: MIN,
  browsers: function () { return browsersNow().length; }
};
