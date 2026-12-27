// Only a tested compositor accepts the reload signal. The helper checks the
// files again at activation, even for a setting saved before a firmware update.
var fs = require('fs');
var path = require('path');
var os = require('os');
var execFile;
var files;
var helper = path.join(__dirname, 'fullscreen.sh');
var state = null;
var busy = false;
var removing = false;
var timer;

function run(action, cb) {
  busy = true;
  execFile('/bin/sh', [helper, action], { timeout: 45000 }, function (err, out) {
    busy = false;
    var result = String(out || '').trim();
    // Keep Off available if a failed restore still needs attention.
    if (result !== 'on' && result !== 'off') err = true;
    if (!err) state = result === 'on';
    else if (files.existsSync('/run/tvweb-fullscreen/pid')) state = true;
    else state = null;
    cb(!err);
  });
}

function init(opts) {
  execFile = opts.execFile;
  files = opts.fs || fs;
  try {
    if (!/^VERSION_ID="5\.6\.2"$/m.test(files.readFileSync('/etc/os-release', 'utf8'))) return;
  } catch (e) { return; }
  // Wait for LG's compositor and property service to finish starting.
  function probe() {
    if (!removing) run('boot', function (ok) {
      if (!ok && state) console.error('fullscreen: could not restore the original transition');
    });
  }
  var wait = 35000 - (opts.uptime || os.uptime)() * 1000;
  if (wait > 0) timer = setTimeout(probe, wait); else probe();
}

function set(on, cb) {
  if (busy || removing || state === null || typeof on !== 'boolean') return cb(false);
  run(on ? 'on' : 'off', cb);
}

function uninstall(cb) {
  clearTimeout(timer);
  if (busy) return cb(false);
  removing = true;
  if (!files.existsSync('/run/tvweb-fullscreen') &&
      !files.existsSync(path.join(__dirname, '..', 'fullscreen.enabled'))) return cb(true);
  run('remove', function (ok) {
    if (!ok) removing = false;
    cb(ok);
  });
}

module.exports = { init: init, status: function () { return state; }, set: set, uninstall: uninstall };
