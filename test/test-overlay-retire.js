'use strict';
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var retire = require('../server/lib/overlay-retire');

console.log('Running test-overlay-retire.js ...');

var made = 0;
function appsDir(ids) {
  // mkdtempSync is newer than node 0.12.
  var dir = path.join(os.tmpdir(), 'overlay-retire-' + process.pid + '-' + (++made));
  fs.mkdirSync(dir);
  ids.forEach(function (id) { fs.mkdirSync(path.join(dir, id)); });
  return dir;
}
function fake(opts) {
  var log = { installs: [], removes: [] };
  return {
    log: log,
    opts: {
      appsDir: opts.dir,
      haBarWanted: function () { return !!opts.haBar; },
      app: function (action, cb, dir) { log.installs.push(action + ' ' + dir); cb({ ok: opts.installOk !== false }); },
      luna: function (uri, params, cb) { log.removes.push(uri + ' ' + params.id); cb({ returnValue: true }); }
    }
  };
}

(function testNothingWithoutTheSharedApp() {
  var f = fake({ dir: appsDir([]) });
  retire.run(f.opts, function (r) {
    assert.deepEqual(r, { retired: false, installed: [] });
    assert.deepEqual(f.log.installs, []);
    assert.deepEqual(f.log.removes, []);
    console.log('  ✓ no shared overlay app: nothing installed or removed');
  });
})();

(function testBarsBackThenSharedAppGoes() {
  var f = fake({ dir: appsDir(['com.tvweb.overlay']) });
  retire.run(f.opts, function (r) {
    assert.deepEqual(f.log.installs, ['install inputbar-app', 'install homebar-app', 'install settingsbar-app'],
      'the three bars without a tile come back, the HA bar only while a key opens it');
    assert.deepEqual(f.log.removes, ['com.webos.appInstallService/dev/remove com.tvweb.overlay']);
    assert.strictEqual(r.retired, true);
    console.log('  ✓ missing bar apps installed again, then the shared app removed');
  });
})();

(function testHaBarWhileAKeyOpensIt() {
  var f = fake({ dir: appsDir(['com.tvweb.overlay', 'com.tvweb.homebar']), haBar: true });
  retire.run(f.opts, function (r) {
    assert.deepEqual(f.log.installs, ['install inputbar-app', 'install settingsbar-app', 'install habar-app'],
      'one still installed is left; the HA bar comes back while a key opens it');
    assert.deepEqual(r.installed, ['com.tvweb.inputbar', 'com.tvweb.settingsbar', 'com.tvweb.habar']);
    console.log('  ✓ only missing apps installed; the HA bar while a key opens it');
  });
})();

(function testSharedAppKeptIfAnInstallFails() {
  var f = fake({ dir: appsDir(['com.tvweb.overlay']), installOk: false });
  retire.run(f.opts, function (r) {
    assert.deepEqual(f.log.removes, [], 'kept, to try again at the next start');
    assert.strictEqual(r.retired, false);
    console.log('  ✓ a failed install keeps the shared app for the next start');
  });
})();

console.log('ALL test-overlay-retire.js assertions passed!');
