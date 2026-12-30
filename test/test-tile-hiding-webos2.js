/**
 * test/test-tile-hiding-webos2.js - hiding tiles through sam's own launch point
 * delete on webOS 2, which has no blockSystemApp and does not follow a
 * bind-mounted appinfo.json (seen on a 49UF850V, webOS 2.2.3).
 *
 * Strict ES5 for Node 0.10.
 */

var assert = require('assert');
var child = require('child_process');
var fs = require('fs');
var mockEnv = require('./mocks/mock-env');

var SCHEMAS = '/etc/palm/schemas/sam/';
var DELETED = '/var/preferences/com.webos.applicationManager/deletedSystemAppList.json';
var HIDDEN = '/var/lib/tvweb/hidden_apps';
var REMOVED = '/var/lib/tvweb/launch_points_removed';

var restarts = [];
child.execFile = function (file, args, opts, cb) {
  if (typeof opts === 'function') cb = opts;
  restarts.push(file + ' ' + (args || []).join(' '));
  process.nextTick(function () { cb(null, '', ''); });
};
global.setTimeout = function (fn) { process.nextTick(fn); return 0; };

var files = {};
files[SCHEMAS + 'deletedSystemAppList.schema'] = '{}';
files[SCHEMAS + 'applicationManager.removeLaunchPoint.schema'] = '{}';
files[SCHEMAS + 'applicationManager.blockSystemApp.schema'] = null;
files[DELETED] = '{"deletedList":["bbc"]}';
files[HIDDEN] = null;
files[REMOVED] = null;

// sam as webOS 2.2.3 answers: removeLaunchPoint on a removable app's default
// launch point puts the app in the deleted list; the app then leaves listApps.
var removed = [];
var env = mockEnv.createMockEnv({
  files: files,
  luna: {
    'com.webos.applicationManager/removeLaunchPoint': function (p) {
      if (p.launchPointId !== 'netflix_default') return { returnValue: false, errorText: "It's not removable" };
      var d = JSON.parse(fs.readFileSync(DELETED, 'utf8'));
      d.deletedList.push('netflix');
      fs.writeFileSync(DELETED, JSON.stringify(d));
      removed.push(p.launchPointId);
      return { returnValue: true };
    },
    'com.webos.applicationManager/listApps': function () {
      var gone = JSON.parse(fs.readFileSync(DELETED, 'utf8')).deletedList;
      return { returnValue: true, apps: [{ id: 'netflix', title: 'Netflix', removable: true,
        folderPath: '/mnt/otncabi/usr/palm/applications/netflix' }].filter(function (a) {
          return gone.indexOf(a.id) === -1; }) };
    },
    'com.webos.applicationManager/getForegroundAppInfo': { returnValue: true, appId: 'com.webos.app.livetv' }
  }
});
env.install();

var apps = require('../server/lib/apps');

console.log('Running test-tile-hiding-webos2.js ...');

// tvweb.js's defaults carry allowTileHiding: false.
var config = { allowControl: true, allowTileHiding: false };
apps.init({ webosVersion: '2.2.3', luna: env.mockLuna, config: config });

assert.strictEqual(apps.tileHidingAllowed(), true, 'allowed where sam deletes tiles itself');
console.log('  ✓ tile hiding is offered on webOS 2 without allowTileHiding');

apps.hideTile('netflix', function (r) {
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(removed, ['netflix_default']);
  assert.deepEqual(JSON.parse(fs.readFileSync(DELETED, 'utf8')).deletedList, ['bbc', 'netflix']);
  assert.ok(apps.readHiddenAppsList().netflix, 'recorded as hidden');
  assert.ok(!fs.existsSync('/var/lib/tvweb/appinfo-overrides/netflix.json'), 'no appinfo override written');
  console.log('  ✓ hiding removes the default launch point, with no mount');

  apps.hideTile('bbc', function (rb) {
    assert.ok(rb.ok, JSON.stringify(rb));
    assert.deepEqual(removed, ['netflix_default'], 'no removeLaunchPoint for an app already deleted');
    assert.ok(apps.readHiddenAppsList().bbc, 'recorded as hidden');
    console.log('  ✓ an app already in the deleted list is recorded as hidden');
  apps.hideTile('com.webos.app.tvguide', function (r2) {
    assert.strictEqual(r2.ok, false);
    assert.ok(/not removable/.test(r2.error), r2.error);
    assert.ok(!apps.readHiddenAppsList()['com.webos.app.tvguide']);
    console.log('  ✓ a tile sam will not remove is reported, not recorded');

    assert.deepEqual(fs.readFileSync(REMOVED, 'utf8'), 'netflix\n', 'only the app Glasshouse removed is its own');

    apps.unhideTile('netflix', function (r4) {
      assert.ok(r4.ok, JSON.stringify(r4));
      assert.deepEqual(JSON.parse(fs.readFileSync(DELETED, 'utf8')).deletedList, ['bbc']);
      assert.ok(!apps.readHiddenAppsList().netflix, 'no longer recorded as hidden');
      assert.strictEqual(r4.samRestarted, false, 'sam not restarted without the experimental switch');
      assert.strictEqual(r4.afterRestart, true, 'back after the next restart');
      assert.strictEqual(restarts.length, 0, JSON.stringify(restarts));
      console.log('  ✓ showing it takes it out of the deleted list, for the next restart, with no sam restart');

      apps.hideTile('netflix', function (r5) {
        assert.ok(r5.ok, JSON.stringify(r5));
        apps.unhideAllTiles(function (r6) {
          assert.ok(r6.ok, JSON.stringify(r6));
          assert.strictEqual(r6.restoredCount, 1);
          assert.deepEqual(JSON.parse(fs.readFileSync(DELETED, 'utf8')).deletedList, ['bbc'],
            'the app deleted with LG\'s menu stays deleted');
          assert.deepEqual(apps.readHiddenAppsList(), {});
          console.log('  ✓ showing all brings back only the apps Glasshouse hid');

          config.allowTileHiding = true;
          apps.hideTile('netflix', function () {
            apps.unhideTile('netflix', function (r7) {
              assert.ok(r7.ok, JSON.stringify(r7));
              assert.strictEqual(r7.afterRestart, false);
              assert.strictEqual(r7.samRestarted, true, 'sam asked to read its list again');
              console.log('  ✓ with the experimental switch on, showing restarts sam straight away');
              env.uninstall && env.uninstall();
            });
          });
        });
      });
    });
  });
  });
});
