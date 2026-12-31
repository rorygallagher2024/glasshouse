'use strict';
/*
 * lib/overlay-retire.js - puts the bars' own apps back where a build put the
 * four bars in one shared app, com.tvweb.overlay
 *
 * That build removed com.tvweb.homebar, com.tvweb.habar, com.tvweb.settingsbar
 * and com.tvweb.inputbar, and nothing else installs them again until a key is
 * set. So once, where com.tvweb.overlay is installed, each bar app that is
 * missing is installed and the shared app removed. The Home Assistant bar's
 * app has a home screen tile, so it comes back only while a key opens it; the
 * other three have none.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');

var OVERLAY_APP = 'com.tvweb.overlay';
var APPS_DIR = '/media/developer/apps/usr/palm/applications';
// The app, the asset folder that installs it, and whether it may come back.
var BARS = [
  { id: 'com.tvweb.inputbar', dir: 'inputbar-app' },
  { id: 'com.tvweb.homebar', dir: 'homebar-app' },
  { id: 'com.tvweb.settingsbar', dir: 'settingsbar-app' },
  { id: 'com.tvweb.habar', dir: 'habar-app', onlyIf: 'haBarWanted' }
];

/*
 * opts: luna (call), app(action, cb, dir) installing one of Glasshouse's apps,
 * haBarWanted() whether a key opens the Home Assistant bar, appsDir (tests).
 * cb(result): { retired, installed: [ids] }.
 */
function run(opts, cb) {
  cb = cb || function () {};
  var appsDir = opts.appsDir || APPS_DIR;
  function has(id) {
    try { return fs.existsSync(path.join(appsDir, id)); } catch (e) { return false; }
  }
  if (!has(OVERLAY_APP)) return cb({ retired: false, installed: [] });
  var todo = BARS.filter(function (b) {
    if (has(b.id)) return false;
    return !b.onlyIf || (typeof opts[b.onlyIf] === 'function' && opts[b.onlyIf]() === true);
  });
  var installed = [];
  // One at a time: the installer takes one job.
  (function next(i) {
    if (i < todo.length) {
      return opts.app('install', function (r) {
        if (r && r.ok) installed.push(todo[i].id);
        else console.log('overlay: could not install ' + todo[i].id + ' again: ' + ((r && r.error) || 'failed'));
        next(i + 1);
      }, todo[i].dir);
    }
    // The shared app goes only once every bar it replaced is back.
    if (installed.length < todo.length) return cb({ retired: false, installed: installed });
    opts.luna('com.webos.appInstallService/dev/remove', { id: OVERLAY_APP }, function (r) {
      var ok = !!(r && r.returnValue);
      console.log('overlay: ' + (installed.length ? 'bar apps installed again: ' + installed.join(', ') + '; ' : '') +
        (ok ? 'shared overlay app removed' : 'could not remove the shared overlay app: ' + ((r && r.errorText) || 'no answer')));
      cb({ retired: ok, installed: installed });
    });
  })(0);
}

module.exports = { run: run, OVERLAY_APP: OVERLAY_APP };
