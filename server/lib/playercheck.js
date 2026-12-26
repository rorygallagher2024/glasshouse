'use strict';
/*
 * lib/playercheck.js - webOS 2: LG's video player, working again after an app
 * was installed, updated or removed
 *
 * Each of those has the TV's service hub read its permission files again, and
 * after some of those re-reads LG's player no longer starts, for any app: IPTV
 * and BBC iPlayer hang until a later re-read happens to bring it back
 * (measured on a 55EG910V, webOS 2.2.3; TV-RESEARCH.md has the runs).
 *
 * So the player is asked to load a short sound, which is never played. Working,
 * it is running within half a second. If not, the hub is told to read its files
 * again and the player is asked once more. What plays already carries on.
 *
 * Strict ES5: runs on node 0.10.
 */
var child_process = require('child_process');
var fs = require('fs');
var path = require('path');

var SOUND = path.join(__dirname, '..', 'assets', 'sounds', 'click.wav');
// Where the TV keeps the apps it installs: LG's store, and developer mode.
var APP_DIRS = ['/media/cryptofs/apps/usr/palm/applications', '/media/developer/apps/usr/palm/applications'];
var MAX_REREADS = 8;
// After the last change to the apps. Twice, as a large app is still unpacking
// at the first and the hub reads its files when that is done.
var SETTLE_MS = [4000, 30000];
var POLL_MS = 400;
var POLLS = 5;
var AFTER_REREAD_MS = 1000;

var lunaFn = null;
var execFn = child_process.execFile;
var watchFn = fs.watch;
var ms = { settle: SETTLE_MS, poll: POLL_MS, reread: AFTER_REREAD_MS };
var timers = [];
var busy = false;
var again = false;

function later(fn, wait) {
  var t = setTimeout(fn, wait);
  if (t && t.unref) t.unref();
  return t;
}

/*
 * Whether the player starts: cb(true), cb(false), or cb(null) where it could
 * not be asked, which is no reason to change anything.
 */
function works(cb) {
  lunaFn('com.webos.media/load', { uri: 'file://' + SOUND, type: 'media', payload: { option: { appId: 'com.tvweb.dashboard' } } }, function (r) {
    var id = r && r.returnValue && r.mediaId;
    if (!id) return cb(null);
    var left = POLLS;
    function done(ok) {
      lunaFn('com.webos.media/unload', { mediaId: id }, function () {});
      cb(ok);
    }
    function look() {
      lunaFn('com.webos.media/getActivePipelines', {}, function (list) {
        if (!Array.isArray(list)) return done(null);
        var mine = list.filter(function (p) { return p && p.id === id; })[0];
        if (mine && mine.processState && mine.processState !== 'starting') return done(true);
        if (--left <= 0) return done(mine ? false : null);
        later(look, ms.poll);
      });
    }
    later(look, ms.poll);
  });
}

function check(why) {
  if (!lunaFn) return;
  if (busy) { again = true; return; }
  busy = true;
  var rereads = 0;
  function end() {
    busy = false;
    if (again) { again = false; check(why); }
  }
  function next() {
    works(function (ok) {
      if (ok === false && rereads < MAX_REREADS) {
        rereads++;
        return execFn('ls-control', ['scan-services'], { timeout: 10000 }, function () { later(next, ms.reread); });
      }
      if (ok === false) console.error('player: the TV\'s video player does not start (' + why + '); switching the TV off for two minutes may bring it back');
      else if (ok && rereads) console.log('player: the TV\'s video player starts again after ' + rereads + ' re-read(s) of its permissions (' + why + ')');
      end();
    });
  }
  next();
}

// Once what is being installed or removed is done.
function soon(why) {
  if (!lunaFn) return;
  timers.forEach(clearTimeout);
  timers = ms.settle.map(function (wait) { return later(function () { check(why); }, wait); });
}

/*
 * opts: luna (call). exec, watch and delaysMs are for the tests.
 * Started on webOS 2 only: the fault is not known on other versions.
 */
function start(opts) {
  lunaFn = opts.luna;
  if (opts.exec) execFn = opts.exec;
  if (opts.watch) watchFn = opts.watch;
  if (opts.delaysMs !== undefined) ms = { settle: [opts.delaysMs], poll: opts.delaysMs, reread: opts.delaysMs };
  APP_DIRS.forEach(function (dir) {
    try {
      var w = watchFn(dir, { persistent: false }, function () { soon('the TV\'s apps changed'); });
      if (w && w.on) w.on('error', function () {});
    } catch (e) {}
  });
  soon('at start');
}

module.exports = { start: start, check: check };
