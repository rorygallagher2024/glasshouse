/**
 * test/test-apps.js - Unit tests for application management and tile hiding
 */

require('./fake-clock').install();
var assert = require('assert');
var path = require('path');
var mockEnv = require('./mocks/mock-env').createMockEnv();
mockEnv.install();

var apps = require('../server/lib/apps');
var samrescan = require('../server/lib/samrescan');

// Commands apps.js would run on the TV, recorded instead: on a computer they
// would restart its own services or ask for a password (#918).
var ran = [];
function fakeExec(file, args, opts, cb) {
  ran.push(file + ' ' + (args || []).join(' '));
  process.nextTick(function () { cb(null, '', ''); });
  return {};
}
function init(opts) {
  opts.exec = fakeExec;
  apps.init(opts);
}

var previewApps = ['com.tvweb.saverpreview', 'com.tvweb.saverpreview.web'];
var tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('isProtected strictly protects core TV system services', function () {
  var protectedIds = [
    'com.tvweb.dashboard',
    'com.tvweb.home',
    'com.tvweb.homebar',
    'com.tvweb.inputbar',
    'com.webos.app.browser',
    'org.webosbrew.hbchannel',
    'com.webos.app.livetv',
    'com.palm.app.settings',
    'com.webos.app.settings',
    'com.webos.app.container',
    'container',
    'com.webos.app.inputcommon',
    'inputcommon',
    'com.webos.app.home',
    'com.webos.app.firstuse',
    'firstuse',
    'com.webos.app.eula',
    'eula',
    'com.webos.app.webapphost',
    'webapphost',
    'com.webos.app.hdmi1',
    'com.webos.app.hdmi2',
    'com.webos.app.hdmi3',
    'com.webos.app.hdmi4'
  ];

  protectedIds.forEach(function (id) {
    assert.strictEqual(apps.isProtected(id), true, id + ' must be protected');
  });
});

test('Home Assistant names apps, keeping each option distinct', function () {
  var ha = require('../server/lib/ha');
  var byId = ha.appNames([{ id: 'netflix', title: 'Netflix' }, { id: 'x.other', title: 'Netflix' },
                          { id: 'no.title' }]);
  assert.strictEqual(byId.netflix, 'Netflix');
  assert.strictEqual(byId['x.other'], 'Netflix (x.other)');
  assert.strictEqual(byId['no.title'], 'no.title');
  assert.strictEqual(ha.appNames([])['youtube.leanback.v4'], 'YouTube');
});

test('isProtected allows normal user and LG bloatware apps', function () {
  var normalIds = [
    'com.webos.app.igallery',
    'com.webos.app.music',
    'com.webos.app.photovideo',
    'com.webos.app.tvuserguide',
    'com.webos.app.sportsteamsettings',
    'com.webos.app.homeconnect',
    'com.webos.app.lifeonscreen',
    'com.webos.app.camera',
    'youtube.leanback.v4',
    'netflix',
    'spotify-beehive'
  ];

  normalIds.forEach(function (id) {
    assert.strictEqual(apps.isProtected(id), false, id + ' should not be protected');
  });
});

test('isProtected rejects invalid, non-string, or empty IDs', function () {
  assert.strictEqual(apps.isProtected(''), true);
  assert.strictEqual(apps.isProtected(null), true);
  assert.strictEqual(apps.isProtected(undefined), true);
  assert.strictEqual(apps.isProtected(123), true);
});

test('hideTile rejects protected apps and invalid IDs', function () {
  init({ config: { allowControl: true } });

  apps.hideTile('com.webos.app.livetv', function (res) {
    assert.strictEqual(res.ok, false);
    assert.ok(res.error.indexOf('Protected') !== -1);
  });

  apps.hideTile('com.tvweb.dashboard', function (res) {
    assert.strictEqual(res.ok, false);
    assert.ok(res.error.indexOf('Protected') !== -1);
  });

  apps.hideTile('../etc/passwd', function (res) {
    assert.strictEqual(res.ok, false);
    assert.ok(res.error.indexOf('Invalid') !== -1);
  });
});

test('uninstallApp strictly rejects protected applications', function () {
  init({ config: { allowControl: true } });

  ['com.tvweb.dashboard', 'com.tvweb.home', 'com.tvweb.homebar', 'com.tvweb.inputbar'].concat(previewApps).forEach(function (id) {
  apps.uninstallApp(id, function (res) {
    assert.strictEqual(res.ok, false);
    assert.ok(res.error.indexOf('Protected') !== -1);
  });

  });

  apps.uninstallApp('org.webosbrew.hbchannel', function (res) {
    assert.strictEqual(res.ok, false);
    assert.ok(res.error.indexOf('Protected') !== -1);
  });
});

test('uninstallApp invokes appInstallService and waits for removal from listApps', function (done) {
  var appsInList = [{ id: 'test.app.dummy' }];
  var removeCalled = false;

  var mockLuna = function (uri, params, cb) {
    if (uri === 'com.webos.appInstallService/remove') {
      removeCalled = true;
      setTimeout(function () {
        appsInList = [];
      }, 50);
      return cb({ returnValue: true });
    }
    if (uri === 'com.webos.applicationManager/listApps') {
      return cb({ apps: appsInList });
    }
    cb({ returnValue: false });
  };

  init({
    luna: mockLuna,
    config: { allowControl: true }
  });

  apps.uninstallApp('test.app.dummy', function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.id, 'test.app.dummy');
    assert.strictEqual(removeCalled, true);
    assert.strictEqual(appsInList.length, 0);
    if (done) done();
  });
});

test('uninstallApp says when a copy built into the TV is left', function (done) {
  init({
    luna: function (uri, params, cb) {
      if (uri === 'com.webos.appInstallService/remove') return cb({ returnValue: true });
      if (uri === 'com.webos.applicationManager/listApps') {
        return cb({ apps: [{ id: 'netflix', folderPath: '/mnt/otncabi/usr/palm/applications/netflix' }] });
      }
      cb({ returnValue: false });
    },
    config: { allowControl: true }
  });
  var asked = Date.now();
  apps.uninstallApp('netflix', function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.builtIn, true);
    assert.ok(Date.now() - asked < 10000, 'not held for an app that never goes');
    if (done) done();
  });
});

test('readHiddenAppsList filters out protected IDs', function () {
  var hiddenFile = '/var/lib/tvweb/hidden_apps';
  mockEnv.files[hiddenFile] = 'com.webos.app.igallery\ncom.webos.app.livetv\ncom.webos.app.music\n';

  try {
    var map = apps.readHiddenAppsList();
    assert.strictEqual(map['com.webos.app.igallery'], true);
    assert.strictEqual(map['com.webos.app.music'], true);
    assert.strictEqual(map['com.webos.app.livetv'], undefined, 'Protected app must be filtered from hidden map');
  } finally {
    delete mockEnv.files[hiddenFile];
  }
});

test('getApps segregates removable apps and built-in system tiles', function (done) {
  var mockAppsList = [
    {
      id: 'youtube.leanback.v4',
      title: 'YouTube',
      removable: true,
      systemApp: false,
      folderPath: '/media/cryptofs/apps/usr/palm/applications/youtube.leanback.v4',
      appsize: 42455683
    },
    {
      id: 'com.webos.app.igallery',
      title: 'Gallery',
      removable: false,
      systemApp: true,
      folderPath: '/usr/palm/applications/com.webos.app.igallery'
    },
    {
      id: 'com.tvweb.dashboard',
      title: 'Glasshouse',
      removable: true,
      systemApp: false,
      folderPath: '/media/developer/apps/usr/palm/applications/com.tvweb.dashboard'
    },
    {
      id: 'com.webos.app.livetv',
      title: 'Live TV',
      removable: false,
      systemApp: true,
      folderPath: '/usr/palm/applications/com.webos.app.livetv'
    }
  ];

  previewApps.forEach(function (id) {
    mockAppsList.push({
      id: id, title: 'Glasshouse', removable: true, systemApp: false,
      folderPath: '/media/developer/apps/usr/palm/applications/' + id
    });
  });

  var mockLuna = function (uri, params, cb) {
    if (uri === 'com.webos.applicationManager/listApps') {
      return cb({ apps: mockAppsList });
    }
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      return cb({ launchPoints: mockAppsList });
    }
    cb({ returnValue: false });
  };

  init({
    luna: mockLuna,
    config: { allowControl: true }
  });

  apps.getApps(function (res, snapshot) {
    assert.strictEqual(snapshot, mockAppsList);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.writable, true);

    // Protected apps must be excluded
    var allIds = res.installed.concat(res.systemTiles).map(function (x) { return x.id; });
    previewApps.forEach(function (id) { assert.strictEqual(allIds.indexOf(id), -1, id); });
    assert.strictEqual(allIds.indexOf('com.tvweb.dashboard'), -1);
    assert.strictEqual(allIds.indexOf('com.webos.app.livetv'), -1);

    // YouTube in installed
    var yt = res.installed.filter(function (x) { return x.id === 'youtube.leanback.v4'; })[0];
    assert.ok(yt, 'YouTube should be in installed');
    assert.strictEqual(yt.removable, true);
    assert.strictEqual(yt.size, 42455683, 'YouTube size matches appsize');

    // Gallery in systemTiles
    var gal = res.systemTiles.filter(function (x) { return x.id === 'com.webos.app.igallery'; })[0];
    assert.ok(gal, 'Gallery should be in systemTiles');
    assert.strictEqual(gal.systemApp, true);
    assert.strictEqual(gal.hidden, false);

    if (done) done();
  });
});

test('APP_BASES prioritizes /media/system/apps', function () {
  assert.strictEqual(apps.APP_BASES[0], '/media/system/apps/usr/palm/applications');
});

test('findAllAppinfoPaths discovers apps across multiple bases', function () {
  var p1 = '/media/system/apps/usr/palm/applications/com.webos.app.browser/appinfo.json';
  var p2 = '/mnt/otncabi/usr/palm/applications/com.webos.app.browser/appinfo.json';
  mockEnv.files[p1] = JSON.stringify({ id: 'com.webos.app.browser', version: '4.1.15' });
  mockEnv.files[p2] = JSON.stringify({ id: 'com.webos.app.browser', version: '2.0.0' });

  try {
    var all = apps.findAllAppinfoPaths('com.webos.app.browser');
    assert.strictEqual(all.length, 2);
    assert.strictEqual(all[0], p1);
    assert.strictEqual(all[1], p2);
    assert.strictEqual(apps.findAppinfoPath('com.webos.app.browser'), p1);
  } finally {
    delete mockEnv.files[p1];
    delete mockEnv.files[p2];
  }
});

test('an unavailable app list lets another section retry, and the next request reads afresh', function (done) {
  var reads = 0;
  function luna(uri, params, cb) {
    if (uri !== 'com.webos.applicationManager/listApps') return cb(null);
    reads++;
    if (reads === 1) return cb({ launchPoints: [{ id: 'tile' }] });
    cb({ apps: [{ id: 'app' + reads }] });
  }
  init({ luna: luna, config: {} });
  apps.getApps(function (res, snapshot) {
    assert.strictEqual(snapshot, null);
    require('../server/lib/util').listApps(luna, snapshot, function (installed) {
      assert.strictEqual(installed[0].id, 'app2');
      require('../server/lib/util').listApps(luna, installed, function (shared) {
        assert.strictEqual(shared, installed);
        apps.getApps(function (next, fresh) {
          assert.strictEqual(fresh[0].id, 'app3');
          done();
        });
      });
    });
  });
});

test('getApps categorizes /media/system apps as built-in system tiles', function (done) {
  var mockAppsList = [
    {
      id: 'com.webos.app.music',
      title: 'Music',
      removable: false,
      systemApp: true,
      folderPath: '/media/system/apps/usr/palm/applications/com.webos.app.music'
    },
    {
      id: 'com.webos.app.lgchannels',
      title: 'LG Channels',
      removable: false,
      systemApp: true,
      folderPath: '/media/system/apps/usr/palm/applications/com.webos.app.lgchannels'
    }
  ];

  var mockLuna = function (uri, params, cb) {
    if (uri === 'com.webos.applicationManager/listApps') {
      return cb({ apps: mockAppsList });
    }
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      return cb({ launchPoints: mockAppsList });
    }
    cb({ returnValue: false });
  };

  init({
    luna: mockLuna,
    config: { allowControl: true }
  });

  apps.getApps(function (res) {
    assert.strictEqual(res.ok, true);
    var music = res.systemTiles.filter(function (x) { return x.id === 'com.webos.app.music'; })[0];
    assert.ok(music, 'Music should be in systemTiles');
    assert.strictEqual(music.systemApp, true);

    var lgch = res.systemTiles.filter(function (x) { return x.id === 'com.webos.app.lgchannels'; })[0];
    assert.ok(lgch, 'LG Channels should be in systemTiles');
    assert.strictEqual(lgch.systemApp, true);

    if (done) done();
  });
});

test('isTileHidingEnabled detects flag file and auto-migrates from hidden_apps', function () {
  var flagFile = '/var/lib/tvweb/tile_hiding_enabled';
  var hiddenFile = '/var/lib/tvweb/hidden_apps';

  delete mockEnv.files[flagFile];
  delete mockEnv.files[hiddenFile];
  assert.strictEqual(apps.isTileHidingEnabled(), false);

  mockEnv.files[flagFile] = '1\n';
  assert.strictEqual(apps.isTileHidingEnabled(), true);

  mockEnv.files[flagFile] = '0\n';
  assert.strictEqual(apps.isTileHidingEnabled(), false, 'Explicit 0 in flag file must evaluate to false');

  delete mockEnv.files[flagFile];
  mockEnv.files[hiddenFile] = 'com.webos.app.igallery\n';
  assert.strictEqual(apps.isTileHidingEnabled(), true);
  assert.strictEqual(mockEnv.files[flagFile].trim(), '1', 'Should auto-create flag file with 1 when hidden_apps has content');

  // Even if hidden_apps exists, if flag file is set to '0', it stays disabled
  mockEnv.files[flagFile] = '0\n';
  assert.strictEqual(apps.isTileHidingEnabled(), false, 'Explicitly disabled flag must override existing hidden_apps file');

  delete mockEnv.files[flagFile];
  delete mockEnv.files[hiddenFile];
});

test('setTileHidingEnabled toggles flag file, requires allowControl, and restarts sam only on webOS 4 to 6', function (done) {
  var flagFile = '/var/lib/tvweb/tile_hiding_enabled';
  var appJson = '/usr/palm/applications/com.webos.app.gallery/appinfo.json';
  var blockSchema = '/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema';

  // Disabled when allowControl is false
  init({ config: { allowControl: false } });
  apps.setTileHidingEnabled(true, function (res) {
    assert.strictEqual(res.ok, false);
    assert.ok(res.error.indexOf('disabled') !== -1);

    // webOS 4-6: neither blockedAppList nor blockSystemApp, so tile hiding
    // works as before, with sam restarted to read the change.
    mockEnv.files[appJson] = '{"id":"com.webos.app.gallery","title":"Gallery","visible":true}';
    mockEnv.files[blockSchema] = null;
    var noRescanLuna = function (uri, params, cb) {
      if (uri === 'com.webos.service.config/getConfigs') return cb({ returnValue: true, configs: {}, missingConfigs: [samrescan.KEY] });
      cb({ returnValue: true, launchPoints: [{ id: 'netflix' }] });
    };
    init({ luna: noRescanLuna, config: { allowControl: true, allowTileHiding: true } });
    samrescan.init({ luna: noRescanLuna, nudgeMs: 5, pollMs: 5, blockSchema: blockSchema });
    ran = [];
    function samRestarts() {
      return ran.filter(function (c) { return /kill|initctl restart sam/.test(JSON.stringify(c)); }).length;
    }
    apps.setTileHidingEnabled(true, function (oldRes) {
      assert.strictEqual(oldRes.ok, true, oldRes.error);
      assert.strictEqual(oldRes.tileHidingEnabled, true);

      apps.hideTile('com.webos.app.gallery', function (oldHide) {
        assert.strictEqual(oldHide.ok, true, oldHide.error);
        assert.strictEqual(oldHide.hidden, true);
        assert.strictEqual(samRestarts(), 1, 'sam restarted once to read the hidden tile');

        apps.unhideTile('com.webos.app.gallery', function (oldUnhide) {
          assert.strictEqual(oldUnhide.ok, true, oldUnhide.error);
          assert.strictEqual(samRestarts(), 2, 'and once to show it again');

        // Enabled when allowControl, allowTileHiding, and configd rescan list exist
        var nudgeLuna = function (uri, params, cb) {
          if (uri === 'com.webos.service.config/getConfigs') {
            var c = {};
            c[samrescan.KEY] = [];
            return cb({ returnValue: true, configs: c });
          }
          cb({ returnValue: true, launchPoints: [{ id: 'netflix' }] });
        };
        init({ luna: nudgeLuna, config: { allowControl: true, allowTileHiding: true } });
        samrescan.init({ luna: nudgeLuna, nudgeMs: 5, pollMs: 5, blockSchema: blockSchema });

        apps.setTileHidingEnabled(true, function (r1) {
          assert.strictEqual(r1.ok, true);
          assert.strictEqual(r1.tileHidingEnabled, true);
          assert.strictEqual(r1.samRestarted, false);
          assert.strictEqual(mockEnv.files[flagFile].trim(), '1');

          apps.setTileHidingEnabled(false, function (r2) {
            assert.strictEqual(r2.ok, true);
            assert.strictEqual(r2.tileHidingEnabled, false);
            assert.strictEqual(mockEnv.files[flagFile].trim(), '0');
            delete mockEnv.files[appJson];
            delete mockEnv.files[blockSchema];
            if (done) done();
          });
        });
        });
      });
    });
  });
});

/*
 * webOS 4 and 6 have the schemas webOS 2 deletes a tile with, and refuse it for
 * LG's built-in apps (#2434). An app 0.175.0 to 0.188.2 hid that way there is
 * still shown again.
 */
test('only webOS 2 hides with removeLaunchPoint, though later versions have its schemas', function (done) {
  var dir = '/etc/palm/schemas/sam/';
  var schemas = [dir + 'deletedSystemAppList.schema', dir + 'applicationManager.removeLaunchPoint.schema'];
  var deleted = '/var/preferences/com.webos.applicationManager/deletedSystemAppList.json';
  var removed = '/var/lib/tvweb/launch_points_removed';
  var gallery = 'com.webos.app.gallery';
  var appJson = '/usr/palm/applications/' + gallery + '/appinfo.json';
  schemas.forEach(function (f) { mockEnv.files[f] = '{}'; });
  mockEnv.files[dir + 'applicationManager.blockSystemApp.schema'] = null;
  mockEnv.files[appJson] = '{"id":"' + gallery + '","title":"Gallery","visible":true}';
  mockEnv.files[deleted] = '{"deletedList":["by.lg.menu"]}';
  apps.writeHiddenAppsList({});
  var calls = [];
  function luna(uri, params, cb) {
    if (/removeLaunchPoint$/.test(uri)) calls.push(params.launchPointId);
    if (/getConfigs$/.test(uri)) return cb({ returnValue: true, configs: {}, missingConfigs: [samrescan.KEY] });
    cb({ returnValue: true, launchPoints: [{ id: 'netflix' }] });
  }
  function tv(version, allow) {
    init({ luna: luna, webosVersion: version, config: { allowControl: true, allowTileHiding: allow } });
    samrescan.init({ luna: luna, nudgeMs: 5, pollMs: 5, blockSchema: dir + 'applicationManager.blockSystemApp.schema' });
    ran = [];
  }
  function list() { return JSON.parse(mockEnv.files[deleted]).deletedList; }
  function restarts() { return ran.filter(function (c) { return /initctl restart sam/.test(c); }).length; }
  function mounts() { return ran.filter(function (c) { return /^\/bin\/mount --bind/.test(c); }).length; }

  tv('2.2.3', false);
  assert.strictEqual(apps.tileHidingAllowed(), true, 'webOS 2 needs no experimental switch');
  apps.hideTile('netflix', function (two) {
    assert.strictEqual(two.ok, true, two.error);
    assert.deepEqual(calls, ['netflix_default']);
    assert.strictEqual(mounts(), 0);

    ['4.4.3', '6.5.3', ''].forEach(function (v) {
      tv(v, false);
      assert.strictEqual(apps.tileHidingAllowed(), false, 'held behind the experimental switch on webOS ' + v);
    });

    tv('6.5.3', true);
    apps.hideTile(gallery, function (six) {
      assert.strictEqual(six.ok, true, six.error);
      assert.strictEqual(calls.length, 1, 'webOS 6 is not asked to remove the tile');
      assert.strictEqual(mounts(), 1);
      assert.strictEqual(restarts(), 1);

      // Netflix stands for an app hidden through sam's list before the update.
      mockEnv.files[deleted] = '{"deletedList":["by.lg.menu","netflix"]}';
      apps.unhideTile('netflix', function (shown) {
        assert.strictEqual(shown.ok, true, shown.error);
        assert.strictEqual(shown.afterRestart, false);
        assert.deepEqual(list(), ['by.lg.menu']);
        assert.strictEqual(restarts(), 2, 'sam reads its list when it starts');
        assert.deepEqual(Object.keys(apps.readHiddenAppsList()), [gallery]);

        // One hidden each way, all shown at once.
        mockEnv.files[deleted] = '{"deletedList":["by.lg.menu","netflix"]}';
        mockEnv.files[removed] = 'netflix\n';
        apps.writeHiddenAppsList({ netflix: true, 'com.webos.app.gallery': true });
        apps.setTileHidingEnabled(false, function (off) {
          assert.strictEqual(off.ok, true, off.error);
          assert.deepEqual(list(), ['by.lg.menu']);
          assert.deepEqual(Object.keys(apps.readHiddenAppsList()), []);
          assert.strictEqual(restarts(), 3, 'one restart for both');
          schemas.concat([appJson, deleted, removed]).forEach(function (f) { delete mockEnv.files[f]; });
          delete mockEnv.files[dir + 'applicationManager.blockSystemApp.schema'];
          done();
        });
      });
    });
  });
});

test('tile hiding where sam has the blockSystemApp schema and no release (webOS 9) nudges it, settles launchPoints, and rolls back refused hides', function (done) {
  var blockSchema = '/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema';
  var galleryJson = '/usr/palm/applications/com.webos.app.gallery/appinfo.json';
  var musicJson = '/usr/palm/applications/com.webos.app.music/appinfo.json';
  var galleryOvr = '/var/lib/tvweb/appinfo-overrides/com.webos.app.gallery.json';
  var musicOvr = '/var/lib/tvweb/appinfo-overrides/com.webos.app.music.json';
  var hiddenFile = '/var/lib/tvweb/hidden_apps';
  var flagFile = '/var/lib/tvweb/tile_hiding_enabled';

  mockEnv.files[blockSchema] = '{"properties":{"id":{},"forceBlockSystemApp":{}}}';
  mockEnv.files[galleryJson] = '{"id":"com.webos.app.gallery","title":"Gallery","visible":true}';
  mockEnv.files[musicJson] = '{"id":"com.webos.app.music","title":"Music","visible":true}';
  mockEnv.files[hiddenFile] = '';
  mockEnv.files[flagFile] = '1\n';

  var partial = [{ id: 'netflix' }, { id: 'youtube.leanback.v4' }];
  var full = partial.concat([{ id: 'com.webos.app.browser' }]);
  var reads = [null, partial, partial, full, full, full, full];
  var lpReads = 0;
  var settledOn = 0;
  var visibleState = { 'com.webos.app.gallery': true, 'com.webos.app.music': true };
  var applyVisibility = { 'com.webos.app.gallery': true };
  var samCalls = [];
  var list = [];
  var mountedTargets = {};
  ran = [];

  var execWithMounts = function (file, args, opts, cb) {
    ran.push(file + ' ' + (args || []).join(' '));
    if (file === '/bin/mount' && (!args || args.length === 0)) {
      var out = Object.keys(mountedTargets).map(function (t) { return '/dev/tmp ' + t + ' ext4 rw 0 0'; }).join('\n');
      return process.nextTick(function () { cb(null, out, ''); });
    }
    if (file === '/bin/mount' && args && args[0] === '--bind') {
      mountedTargets[args[2]] = true;
    } else if (file === '/bin/umount' && args && args[1]) {
      delete mountedTargets[args[1]];
    }
    process.nextTick(function () { cb(null, '', ''); });
    return {};
  };

  var mockLuna = function (uri, params, cb) {
    if (uri === 'com.webos.service.config/getConfigs') {
      var configs = {};
      configs[samrescan.KEY] = list;
      return cb({ returnValue: true, configs: configs });
    }
    if (uri === 'com.webos.service.config/setConfigs') {
      list = params.configs[samrescan.KEY];
      // com.webos.app.music is absent from applyVisibility so it stays visible (simulating refusal)
      Object.keys(applyVisibility).forEach(function (id) { visibleState[id] = applyVisibility[id]; });
      return cb({ returnValue: true });
    }
    if (/lockSystemApp$/.test(uri)) {
      samCalls.push(params.id);
      return cb({ returnValue: false, errorText: 'Unknown method', errorCode: -1 });
    }
    if (uri === 'com.webos.applicationManager/getAppInfo') {
      return cb({ returnValue: true, appInfo: { id: params.id, visible: visibleState[params.id] !== false } });
    }
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      var lps = reads[Math.min(lpReads++, reads.length - 1)];
      if (lps === full) settledOn++;
      return cb(lps ? { returnValue: true, launchPoints: lps } : { returnValue: false });
    }
    if (uri === 'com.webos.applicationManager/listApps') {
      return cb({ returnValue: true, apps: [{ id: 'com.webos.app.gallery', title: 'Gallery', visible: visibleState['com.webos.app.gallery'], systemApp: true }] });
    }
    cb({ returnValue: true });
  };

  apps.init({ luna: mockLuna, exec: execWithMounts, config: { allowControl: true, allowTileHiding: true } });
  samrescan.init({ luna: mockLuna, nudgeMs: 5, pollMs: 5, blockSchema: blockSchema });

  // Batching: concurrent restartSamShared callers share rescan and wait for launchPoints to settle
  var answered = 0;
  var onBatchDone = function (restarted) {
    assert.strictEqual(restarted, true);
    answered++;
    if (answered < 2) return;
    assert.ok(settledOn >= 3, 'waited for full launchPoints reads before answering');
    assert.ok(!ran.some(function (c) { return /kill|systemctl|initctl/.test(c); }), 'sam never restarted');

    samCalls = [];
    applyVisibility['com.webos.app.gallery'] = false;
    apps.hideTile('com.webos.app.gallery', function (h) {
      assert.strictEqual(h.ok, true, h.error);
      assert.strictEqual(h.hidden, true);
      assert.deepEqual(samCalls, [], 'no app is blocked');
      assert.deepEqual(list, [], 'the list is back as it was');
      assert.ok(mockEnv.files[hiddenFile].indexOf('com.webos.app.gallery') !== -1);
      assert.ok(!ran.some(function (c) { return /kill|systemctl|initctl/.test(c); }), 'never restarted sam for hideTile');

      apps.getApps(function (g) {
        assert.strictEqual(g.tileHidingNudge, true, 'tileHidingNudge is true when blockSystemApp schema exists');

        // Refused hide rolls back mount, override json, and hidden_apps
        apps.hideTile('com.webos.app.music', function (failRes) {
          assert.strictEqual(failRes.ok, false);
          assert.strictEqual(failRes.hidden, false);
          assert.ok(failRes.error && failRes.error.length > 0);
          assert.strictEqual(!!mountedTargets[musicJson], false, 'refused hide unmounts bind-mount');
          assert.strictEqual(!!mockEnv.files[musicOvr], false, 'refused hide removes override file');
          assert.strictEqual(mockEnv.files[hiddenFile].indexOf('com.webos.app.music'), -1, 'refused hide removes id from hidden_apps');
          assert.ok(!ran.some(function (c) { return /kill|systemctl|initctl/.test(c); }), 'still never restarted sam');

          delete mockEnv.files[blockSchema];
          delete mockEnv.files[galleryJson];
          delete mockEnv.files[musicJson];
          delete mockEnv.files[galleryOvr];
          delete mockEnv.files[hiddenFile];
          delete mockEnv.files[flagFile];
          if (done) done();
        });
      });
    });
  };
  var e1 = { 'com.webos.app.gallery': true };
  apps.restartSamShared(onBatchDone, e1);
  apps.restartSamShared(onBatchDone, e1);
});

test('dirSize computes folder size on disk', function () {
  var dir = path.join(__dirname, 'mocks');
  var sz = apps.dirSize(dir);
  assert.strictEqual(typeof sz, 'number');
  assert.ok(sz > 0, 'dirSize should be positive for mock directory');
});

test('getApps lists running user card apps with RAM and foreground flag, filtering internal/overlays', function (done) {
  var runningList = [
    { id: 'airplay', appType: 'web', defaultWindowType: 'card', webprocessid: '12038', processid: '12038' },
    { id: 'com.tvweb.home', appType: 'web', defaultWindowType: 'card', webprocessid: '14574', processid: '14574' },
    { id: 'com.tvweb.homebar', appType: 'web', defaultWindowType: 'overlay', webprocessid: '22193', processid: '22193' },
    { id: 'com.webos.app.container', appType: 'web', defaultWindowType: 'card', webprocessid: '313', processid: '313' },
    { id: 'com.webos.app.screensaver', appType: 'native_qml', defaultWindowType: 'screenSaver', webprocessid: '', processid: '17203' },
    { id: 'com.webos.app.discovery', appType: 'web', defaultWindowType: 'card', webprocessid: '5369', processid: '5369' },
    { id: 'spotify-beehive', appType: 'web', defaultWindowType: 'card', webprocessid: '814', processid: '814' },
    { id: 'com.netflix.ninja', appType: 'native', defaultWindowType: 'card', webprocessid: '', processid: '9001' },
    { id: 'com.example.floating', appType: 'web', defaultWindowType: 'overlay', webprocessid: '7777', processid: '7777' }
  ];
  mockEnv.files['/proc/814/status'] = 'Name:\tWebAppMgr\nVmRSS:\t   92160 kB\n';
  mockEnv.files['/proc/5369/status'] = 'Name:\tWebAppMgr\nVmRSS:\t  122880 kB\n';
  mockEnv.files['/proc/9001/status'] = 'Name:\tnetflix\nVmRSS:\t    400 kB\n';

  var luna = function (uri, params, cb) {
    if (uri === 'com.webos.applicationManager/listApps') {
      return cb({
        returnValue: true,
        apps: [
          { id: 'com.webos.app.discovery', title: 'LG Content Store', systemApp: true },
          { id: 'spotify-beehive', title: 'Spotify' },
          { id: 'com.netflix.ninja', title: 'Netflix' }
        ]
      });
    }
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      return cb({ returnValue: true, launchPoints: [] });
    }
    if (uri === 'com.webos.applicationManager/running') {
      return cb({ returnValue: true, running: runningList });
    }
    if (uri === 'com.webos.applicationManager/getForegroundAppInfo') {
      return cb({ returnValue: true, appId: 'spotify-beehive' });
    }
    cb({ returnValue: true });
  };

  init({ luna: luna, config: { allowControl: true }, closeWaitMs: 0 });
  apps.getApps(function (d) {
    assert.strictEqual(d.ok, true);
    assert.strictEqual(d.running.length, 3);
    // Foreground app comes first, then descending by MB
    assert.strictEqual(d.running[0].id, 'spotify-beehive');
    assert.strictEqual(d.running[0].title, 'Spotify');
    assert.strictEqual(d.running[0].foreground, true);
    assert.strictEqual(d.running[0].mb, 90);
    assert.strictEqual(d.running[1].id, 'com.webos.app.discovery');
    assert.strictEqual(d.running[1].foreground, false);
    assert.strictEqual(d.running[1].mb, 120);
    assert.strictEqual(d.running[2].id, 'com.netflix.ninja');
    assert.strictEqual(d.running[2].mb, 1);
    delete mockEnv.files['/proc/814/status'];
    delete mockEnv.files['/proc/5369/status'];
    delete mockEnv.files['/proc/9001/status'];
    done();
  });
});

test('closeRunningApp kills web apps, closes native apps, handles close all, and rejects unsafe targets', function (done) {
  var runningState = [
    { id: 'com.webos.app.discovery', appType: 'web', defaultWindowType: 'card', webprocessid: '5369' },
    { id: 'com.netflix.ninja', appType: 'native', defaultWindowType: 'card', processid: '9001' },
    { id: 'com.webos.app.home', appType: 'native', defaultWindowType: 'home', processid: '200' }
  ];
  var calls = [];
  var luna = function (uri, params, cb) {
    if (uri === 'com.webos.applicationManager/running') {
      return cb({ returnValue: true, running: runningState.slice() });
    }
    if (uri === 'com.palm.webappmanager/killApp') {
      calls.push([uri, params.appId]);
      runningState = runningState.filter(function (r) { return r.id !== params.appId; });
      return cb({ returnValue: true });
    }
    if (uri === 'com.webos.applicationManager/closeByAppId') {
      calls.push([uri, params.id]);
      runningState = runningState.filter(function (r) { return r.id !== params.id; });
      return cb({ returnValue: true });
    }
    cb({ returnValue: true });
  };

  init({ luna: luna, config: { allowControl: false }, closeWaitMs: 0 });
  apps.closeRunningApp({ id: 'com.webos.app.discovery' }, function (denied) {
    assert.strictEqual(denied.ok, false);
    init({ luna: luna, config: { allowControl: true }, closeWaitMs: 0 });
    apps.closeRunningApp({ id: 'com.webos.app.home' }, function (internalDenied) {
      assert.strictEqual(internalDenied.ok, false);
      apps.closeRunningApp({ id: 'com.webos.app.discovery' }, function (r1) {
        assert.strictEqual(r1.ok, true);
        assert.deepEqual(r1.closed, ['com.webos.app.discovery']);
        // Re-populate both a web app and a native app to verify closeAll skips internal apps
        runningState.push({ id: 'spotify-beehive', appType: 'web', defaultWindowType: 'card', webprocessid: '814' });
        apps.closeRunningApp({ all: true }, function (r2) {
          assert.strictEqual(r2.ok, true);
          assert.deepEqual(r2.closed.sort(), ['com.netflix.ninja', 'spotify-beehive']);
          assert.deepEqual(calls, [
            ['com.palm.webappmanager/killApp', 'com.webos.app.discovery'],
            ['com.webos.applicationManager/closeByAppId', 'com.netflix.ninja'],
            ['com.palm.webappmanager/killApp', 'spotify-beehive']
          ]);
          done();
        });
      });
    });
  });
});

/*
 * Saved web pages: bookmark tiles of LG's browser or of the Chromium port, as
 * webOS 10.3 (a C5) lists them. sam's own tiles for both browsers are default
 * launch points, and stay with their apps.
 */
function pageTv() {
  var tv = { lps: [
    { id: 'com.webos.app.browser', launchPointId: 'com.webos.app.browser_default', lptype: 'default', title: 'Web Browser' },
    { id: 'io.github.sarahahzub.chromium', launchPointId: 'io.github.sarahahzub.chromium_default', lptype: 'default', title: 'Chromium Browser' },
    { id: 'com.webos.app.browser', launchPointId: '501', lptype: 'bookmark', title: 'Live Sports', params: { target: 'https://example.com/sports' } },
    { id: 'io.github.sarahahzub.chromium', launchPointId: '502', lptype: 'bookmark', title: 'Weather', params: { target: 'https://example.com/weather' } }
  ] };
  tv.luna = function (uri, params, cb) {
    if (uri === 'com.webos.applicationManager/listApps') {
      return cb({ apps: [
        { id: 'com.webos.app.browser', title: 'Web Browser', systemApp: true, folderPath: '/usr/palm/applications/com.webos.app.browser' },
        { id: 'io.github.sarahahzub.chromium', title: 'Chromium Browser', removable: true,
          folderPath: '/media/developer/apps/usr/palm/applications/io.github.sarahahzub.chromium' }
      ] });
    }
    if (uri === 'com.webos.applicationManager/listLaunchPoints') return cb({ returnValue: true, launchPoints: tv.lps });
    cb({ returnValue: true });
  };
  return tv;
}

test('getApps lists pages saved for either browser, the browsers installed and the one chosen', function (done) {
  var tv = pageTv();
  init({ luna: tv.luna, config: { allowControl: true, savedPages: { browser: 'io.github.sarahahzub.chromium' } } });
  apps.getApps(function (r) {
    assert.deepEqual(r.savedPages.map(function (p) { return [p.launchPointId, p.title, p.address]; }), [
      ['501', 'Live Sports', 'https://example.com/sports'],
      ['502', 'Weather', 'https://example.com/weather']
    ]);
    var chromium = r.installed.filter(function (a) { return a.id === 'io.github.sarahahzub.chromium'; })[0];
    assert.strictEqual(chromium.title, 'Chromium Browser', 'not renamed after a page saved for it');
    assert.deepEqual(r.pageBrowsers, [
      { id: 'com.webos.app.browser', title: 'Web Browser' },
      { id: 'io.github.sarahahzub.chromium', title: 'Chromium Browser' }
    ]);
    assert.strictEqual(r.pageBrowser, 'io.github.sarahahzub.chromium');
    init({ luna: tv.luna, config: { allowControl: true, savedPages: { browser: 'com.netflix.ninja' } } });
    apps.getApps(function (r2) {
      assert.strictEqual(r2.pageBrowser, 'com.webos.app.browser', 'LG\'s, unless a browser that reads target is chosen');
      done();
    });
  });
});

test('setPageBrowser saves a browser that opens saved pages, and nothing else', function (done) {
  var controls = require('../server/lib/controls');
  var config = { allowControl: true };
  var written = [];
  controls.init({ config: config, writeSettings: function (change, cb) { written.push(change); cb(null); } });
  controls.doControl('setPageBrowser', 'io.github.sarahahzub.chromium', function (r) {
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(written, [{ savedPages: { browser: 'io.github.sarahahzub.chromium' } }]);
    assert.strictEqual(require('../server/lib/browsers').chosen(config), 'io.github.sarahahzub.chromium');
    controls.doControl('setPageBrowser', 'com.netflix.ninja', function (r2) {
      assert.strictEqual(r2.ok, false);
      assert.strictEqual(written.length, 1);
      done();
    });
  });
});

test('webOS 11 hides and restores system tiles through updateLaunchPoint without mounts, sam restarts, or the experimental switch', function (done) {
  var hiddenFile = '/var/lib/tvweb/hidden_apps';
  var flagFile = '/var/lib/tvweb/tile_hiding_enabled';
  delete mockEnv.files[hiddenFile];
  delete mockEnv.files[flagFile];

  var lps = [
    { id: 'com.webos.app.multiviewsettings', launchPointId: 'com.webos.app.multiviewsettings_default', lptype: 'default', title: 'Multi View', systemApp: true, hidden: false },
    { id: 'com.webos.app.homeconnect', launchPointId: 'com.webos.app.homeconnect_default', lptype: 'default', title: 'Home Hub', systemApp: true, hidden: false },
    { id: 'com.webos.app.camera', launchPointId: 'com.webos.app.camera_default', lptype: 'default', title: 'Camera', systemApp: true, hidden: true }
  ];
  var updates = [];
  function luna(uri, params, cb) {
    if (uri === 'com.webos.applicationManager/listApps') {
      return cb({ returnValue: true, apps: lps.map(function (p) { return { id: p.id, title: p.title, systemApp: true, folderPath: '/usr/palm/applications/' + p.id }; }) });
    }
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      return cb({ returnValue: true, launchPoints: lps });
    }
    if (uri === 'com.webos.applicationManager/updateLaunchPoint') {
      updates.push({ id: params.launchPointId, hidden: params.hidden });
      lps.forEach(function (p) { if (p.launchPointId === params.launchPointId) p.hidden = params.hidden; });
      return cb({ returnValue: true });
    }
    cb({ returnValue: true });
  }

  // webOS 10 stays unavailable
  init({ luna: luna, webosVersion: '10.3.1', config: { allowControl: true, allowTileHiding: false } });
  assert.strictEqual(apps.tileHidingPossible(), false);
  assert.strictEqual(apps.tileHidingAllowed(), false);
  assert.strictEqual(apps.tileHidingExperimental(), false);

  // webOS 11 works without allowTileHiding and hides the experimental switch
  init({ luna: luna, webosVersion: '11.2.0', config: { allowControl: true, allowTileHiding: false } });
  ran = [];
  assert.strictEqual(apps.tileHidingPossible(), true);
  assert.strictEqual(apps.tileHidingAllowed(), true);
  assert.strictEqual(apps.tileHidingExperimental(), false);

  apps.getApps(function (before) {
    var ids = before.systemTiles.map(function (t) { return t.id; });
    assert.deepEqual(ids, ['com.webos.app.homeconnect', 'com.webos.app.multiviewsettings'], 'LG pre-hidden system launch points are omitted');
    assert.strictEqual(before.tileHidingNudge, true, 'no sam-restart warning on webOS 11');

    apps.hideTile('com.webos.app.multiviewsettings', function (h) {
      assert.strictEqual(h.ok, true, h.error);
      assert.strictEqual(h.hidden, true);
      assert.strictEqual(h.samRestarted, false);
      assert.strictEqual(ran.length, 0, 'no mounts or sam restarts');
      assert.deepEqual(updates, [{ id: 'com.webos.app.multiviewsettings_default', hidden: true }]);

      apps.getApps(function (afterHide) {
        var mv = afterHide.systemTiles.filter(function (t) { return t.id === 'com.webos.app.multiviewsettings'; })[0];
        assert.ok(mv && mv.hidden === true, 'Glasshouse-hidden tile stays listed so it can be restored');
        assert.strictEqual(afterHide.systemTiles.some(function (t) { return t.id === 'com.webos.app.camera'; }), false, 'LG pre-hidden tile still omitted');

        // Switching tile hiding off restores launch points while keeping the saved list
        apps.setTileHidingEnabled(false, function (off) {
          assert.strictEqual(off.ok, true, off.error);
          assert.strictEqual(off.tileHidingEnabled, false);
          assert.strictEqual(off.samRestarted, false);
          assert.strictEqual(lps[0].hidden, false);

          // Switching back on re-hides saved tiles
          apps.setTileHidingEnabled(true, function (on) {
            assert.strictEqual(on.ok, true, on.error);
            assert.strictEqual(on.tileHidingEnabled, true);
            assert.strictEqual(lps[0].hidden, true);

            // Handing over to Glasshouse Home restores LG Home launch points
            var handed = null;
            apps.handOverToHome(function (hids) { handed = hids; }, function (did) {
              assert.strictEqual(did, true);
              assert.deepEqual(handed, ['com.webos.app.multiviewsettings']);
              assert.strictEqual(lps[0].hidden, false);

              // Direct unhideTile and unhideAllTiles
              apps.hideTile('com.webos.app.homeconnect', function () {
                apps.unhideTile('com.webos.app.homeconnect', function (u) {
                  assert.strictEqual(u.ok, true, u.error);
                  assert.strictEqual(u.hidden, false);
                  assert.strictEqual(u.afterRestart, false);
                  assert.strictEqual(lps[1].hidden, false);

                  apps.unhideAllTiles(function (ua) {
                    assert.strictEqual(ua.ok, true, ua.error);
                    assert.deepEqual(Object.keys(apps.readHiddenAppsList()), []);
                    assert.strictEqual(ran.length, 0, 'still no mounts or sam restarts');
                    delete mockEnv.files[hiddenFile];
                    delete mockEnv.files[flagFile];
                    done();
                  });
                });
              });
            });
          });
        });
      });
    });
  });
});

test('webOS 11 restoring all tiles keeps a tile the TV refuses on the list', function (done) {
  var hiddenFile = '/var/lib/tvweb/hidden_apps';
  var flagFile = '/var/lib/tvweb/tile_hiding_enabled';
  delete mockEnv.files[hiddenFile];
  delete mockEnv.files[flagFile];

  var lps = [
    { id: 'com.webos.app.multiviewsettings', launchPointId: 'com.webos.app.multiviewsettings_default', lptype: 'default', systemApp: true, hidden: false },
    { id: 'com.webos.app.homeconnect', launchPointId: 'com.webos.app.homeconnect_default', lptype: 'default', systemApp: true, hidden: false }
  ];
  function luna(uri, params, cb) {
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      return cb({ returnValue: true, launchPoints: lps });
    }
    if (uri === 'com.webos.applicationManager/updateLaunchPoint') {
      if (params.launchPointId === 'com.webos.app.homeconnect_default' && params.hidden === false) {
        return cb({ returnValue: false, errorText: 'refused' });
      }
      lps.forEach(function (p) { if (p.launchPointId === params.launchPointId) p.hidden = params.hidden; });
      return cb({ returnValue: true });
    }
    cb({ returnValue: true });
  }

  init({ luna: luna, webosVersion: '11.2.0', config: { allowControl: true } });
  apps.hideTile('com.webos.app.multiviewsettings', function (h1) {
    assert.strictEqual(h1.ok, true, h1.error);
    apps.hideTile('com.webos.app.homeconnect', function (h2) {
      assert.strictEqual(h2.ok, true, h2.error);
      apps.unhideAllTiles(function (ua) {
        assert.strictEqual(ua.ok, false, 'a refused tile is reported');
        assert.strictEqual(ua.error, 'refused');
        assert.strictEqual(ua.restoredCount, 1);
        assert.strictEqual(ua.keptCount, 1);
        assert.strictEqual(lps[0].hidden, false);
        assert.strictEqual(lps[1].hidden, true);
        assert.deepEqual(Object.keys(apps.readHiddenAppsList()), ['com.webos.app.homeconnect'], 'refused tile stays listed');
        delete mockEnv.files[hiddenFile];
        delete mockEnv.files[flagFile];
        done();
      });
    });
  });
});

test('uninstall tile restoration works with controls disabled', function (done) {
  var hiddenFile = '/var/lib/tvweb/hidden_apps';
  var flagFile = '/var/lib/tvweb/tile_hiding_enabled';
  mockEnv.files[hiddenFile] = 'com.webos.app.multiviewsettings\n';
  mockEnv.files[flagFile] = '1\n';

  var launchPoint = {
    id: 'com.webos.app.multiviewsettings',
    launchPointId: 'com.webos.app.multiviewsettings_default',
    lptype: 'default',
    systemApp: true,
    hidden: true
  };
  var updates = [];
  function luna(uri, params, cb) {
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      return cb({ returnValue: true, launchPoints: [launchPoint] });
    }
    if (uri === 'com.webos.applicationManager/updateLaunchPoint') {
      updates.push(params);
      launchPoint.hidden = params.hidden;
      return cb({ returnValue: true });
    }
    cb({ returnValue: true });
  }

  init({ luna: luna, webosVersion: '11.2.0', config: { allowControl: false } });
  apps.restoreTilesForUninstall(function (result) {
    assert.strictEqual(result.ok, true, result.error);
    assert.strictEqual(launchPoint.hidden, false);
    assert.deepEqual(updates, [{ launchPointId: 'com.webos.app.multiviewsettings_default', hidden: false }]);
    assert.deepEqual(Object.keys(apps.readHiddenAppsList()), []);
    assert.strictEqual(mockEnv.files[flagFile], '0\n');
    delete mockEnv.files[hiddenFile];
    delete mockEnv.files[flagFile];
    done();
  });
});

test('webOS 11 setTileHidingEnabled(false) reports partial failure and keeps flag enabled', function (done) {
  var hiddenFile = '/var/lib/tvweb/hidden_apps';
  var flagFile = '/var/lib/tvweb/tile_hiding_enabled';
  delete mockEnv.files[hiddenFile];
  delete mockEnv.files[flagFile];

  var lps = [
    { id: 'com.webos.app.multiviewsettings', launchPointId: 'com.webos.app.multiviewsettings_default', lptype: 'default', systemApp: true, hidden: false },
    { id: 'com.webos.app.homeconnect', launchPointId: 'com.webos.app.homeconnect_default', lptype: 'default', systemApp: true, hidden: false }
  ];
  function luna(uri, params, cb) {
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      return cb({ returnValue: true, launchPoints: lps });
    }
    if (uri === 'com.webos.applicationManager/updateLaunchPoint') {
      if (params.launchPointId === 'com.webos.app.homeconnect_default' && params.hidden === false) {
        return cb({ returnValue: false, errorText: 'refused' });
      }
      lps.forEach(function (p) { if (p.launchPointId === params.launchPointId) p.hidden = params.hidden; });
      return cb({ returnValue: true });
    }
    cb({ returnValue: true });
  }

  init({ luna: luna, webosVersion: '11.2.0', config: { allowControl: true } });
  apps.hideTile('com.webos.app.multiviewsettings', function (h1) {
    assert.strictEqual(h1.ok, true, h1.error);
    apps.hideTile('com.webos.app.homeconnect', function (h2) {
      assert.strictEqual(h2.ok, true, h2.error);
      apps.setTileHidingEnabled(false, function (off) {
        assert.strictEqual(off.ok, false, 'partial failure must return ok: false');
        assert.strictEqual(off.tileHidingEnabled, true, 'flag state stays enabled');
        assert.strictEqual(off.error, 'refused');
        assert.strictEqual(off.count, 1);
        assert.deepEqual(off.failed, ['com.webos.app.homeconnect']);
        assert.strictEqual(mockEnv.files[flagFile], '1\n');
        delete mockEnv.files[hiddenFile];
        delete mockEnv.files[flagFile];
        done();
      });
    });
  });
});

test('webOS 11 setTileHidingEnabled(true) reports partial failure, rolls back hidden tiles, and keeps flag disabled', function (done) {
  var hiddenFile = '/var/lib/tvweb/hidden_apps';
  var flagFile = '/var/lib/tvweb/tile_hiding_enabled';
  mockEnv.files[hiddenFile] = 'com.webos.app.homeconnect\ncom.webos.app.multiviewsettings\n';
  mockEnv.files[flagFile] = '0\n';

  var lps = [
    { id: 'com.webos.app.homeconnect', launchPointId: 'com.webos.app.homeconnect_default', lptype: 'default', systemApp: true, hidden: false },
    { id: 'com.webos.app.multiviewsettings', launchPointId: 'com.webos.app.multiviewsettings_default', lptype: 'default', systemApp: true, hidden: false }
  ];
  function luna(uri, params, cb) {
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      return cb({ returnValue: true, launchPoints: lps });
    }
    if (uri === 'com.webos.applicationManager/updateLaunchPoint') {
      if (params.launchPointId === 'com.webos.app.multiviewsettings_default' && params.hidden === true) {
        return cb({ returnValue: false, errorText: 'refused' });
      }
      lps.forEach(function (p) { if (p.launchPointId === params.launchPointId) p.hidden = params.hidden; });
      return cb({ returnValue: true });
    }
    cb({ returnValue: true });
  }

  init({ luna: luna, webosVersion: '11.2.0', config: { allowControl: true } });
  apps.setTileHidingEnabled(true, function (on) {
    assert.strictEqual(on.ok, false, 'partial failure must return ok: false');
    assert.strictEqual(on.tileHidingEnabled, false, 'flag state stays disabled');
    assert.strictEqual(on.error, 'refused');
    assert.deepEqual(on.failed, ['com.webos.app.multiviewsettings']);
    assert.strictEqual(lps[0].hidden, false, 'tile hidden before the failure is rolled back');
    assert.strictEqual(lps[1].hidden, false);
    assert.strictEqual(mockEnv.files[flagFile], '0\n');
    delete mockEnv.files[hiddenFile];
    delete mockEnv.files[flagFile];
    done();
  });
});

test('webOS 11 restoreTilesForUninstall keeps failed IDs and flag on partial failure for retry', function (done) {
  var hiddenFile = '/var/lib/tvweb/hidden_apps';
  var flagFile = '/var/lib/tvweb/tile_hiding_enabled';
  mockEnv.files[hiddenFile] = 'com.webos.app.homeconnect\ncom.webos.app.multiviewsettings\n';
  mockEnv.files[flagFile] = '1\n';

  var refuseSecond = true;
  var lps = [
    { id: 'com.webos.app.homeconnect', launchPointId: 'com.webos.app.homeconnect_default', lptype: 'default', systemApp: true, hidden: true },
    { id: 'com.webos.app.multiviewsettings', launchPointId: 'com.webos.app.multiviewsettings_default', lptype: 'default', systemApp: true, hidden: true }
  ];
  function luna(uri, params, cb) {
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      return cb({ returnValue: true, launchPoints: lps });
    }
    if (uri === 'com.webos.applicationManager/updateLaunchPoint') {
      if (refuseSecond && params.launchPointId === 'com.webos.app.multiviewsettings_default' && params.hidden === false) {
        return cb({ returnValue: false, errorText: 'refused' });
      }
      lps.forEach(function (p) { if (p.launchPointId === params.launchPointId) p.hidden = params.hidden; });
      return cb({ returnValue: true });
    }
    cb({ returnValue: true });
  }

  init({ luna: luna, webosVersion: '11.2.0', config: { allowControl: false } });
  apps.restoreTilesForUninstall(function (first) {
    assert.strictEqual(first.ok, false);
    assert.strictEqual(first.error, 'refused');
    assert.strictEqual(first.restoredCount, 1);
    assert.strictEqual(first.keptCount, 1);
    assert.strictEqual(lps[0].hidden, false);
    assert.strictEqual(lps[1].hidden, true);
    assert.deepEqual(Object.keys(apps.readHiddenAppsList()), ['com.webos.app.multiviewsettings']);
    assert.strictEqual(mockEnv.files[flagFile], '1\n', 'flag stays set until retry succeeds');

    refuseSecond = false;
    apps.restoreTilesForUninstall(function (second) {
      assert.strictEqual(second.ok, true, second.error);
      assert.strictEqual(lps[1].hidden, false);
      assert.deepEqual(Object.keys(apps.readHiddenAppsList()), []);
      assert.strictEqual(mockEnv.files[flagFile], '0\n');
      delete mockEnv.files[hiddenFile];
      delete mockEnv.files[flagFile];
      done();
    });
  });
});

test('runRestoreTilesCli initializes apps and samrescan on webOS 9 without startup housekeeping', function (done) {
  var hiddenFile = '/var/lib/tvweb/hidden_apps';
  var flagFile = '/var/lib/tvweb/tile_hiding_enabled';
  var overrideFile = '/var/lib/tvweb/appinfo-overrides/com.webos.app.gallery.json';
  var stockFile = '/usr/palm/applications/com.webos.app.gallery/appinfo.json';
  var blockSchema = '/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema';
  var hadBlockSchema = Object.prototype.hasOwnProperty.call(mockEnv.files, blockSchema);
  var prevBlockSchema = mockEnv.files[blockSchema];
  delete mockEnv.files[blockSchema];

  mockEnv.files[hiddenFile] = 'com.webos.app.gallery\n';
  mockEnv.files[flagFile] = '1\n';
  mockEnv.files[overrideFile] = '{"id":"com.webos.app.gallery","visible":false}';
  mockEnv.files[stockFile] = '{"id":"com.webos.app.gallery","visible":true}';

  samrescan.init({ luna: null });
  ran = [];
  var getConfigsCalls = 0;
  var setConfigsCalls = 0;
  var removeLaunchPointCalls = 0;

  function luna(uri, params, cb) {
    if (uri === 'com.webos.service.config/getConfigs') {
      getConfigsCalls++;
      return cb({ returnValue: true, configs: { 'profile.blockedAppList': [] } });
    }
    if (uri === 'com.webos.service.config/setConfigs') {
      setConfigsCalls++;
      return cb({ returnValue: true });
    }
    if (uri === 'com.webos.applicationManager/getAppInfo') {
      return cb({ returnValue: true, appInfo: { id: params.id, visible: true } });
    }
    if (uri === 'com.webos.applicationManager/listLaunchPoints') {
      return cb({ returnValue: true, launchPoints: [] });
    }
    if (uri === 'com.webos.applicationManager/removeLaunchPoint') {
      removeLaunchPointCalls++;
      return cb({ returnValue: true });
    }
    cb({ returnValue: true });
  }

  apps.runRestoreTilesCli({
    lunaLib: { call: luna },
    webosVersion: '9.2.2',
    config: { allowControl: false, allowTileHiding: true },
    exec: fakeExec
  }, function (r) {
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(r.restoredCount, 1);
    assert.strictEqual(r.samRestarted, true);
    assert.ok(getConfigsCalls > 0, 'samrescan read blockedAppList');
    assert.ok(setConfigsCalls >= 2, 'samrescan nudged and restored blockedAppList');
    assert.strictEqual(removeLaunchPointCalls, 0, 'startup housekeeping must not run');
    assert.ok(ran.some(function (c) { return c.indexOf('umount') !== -1; }), 'override was unmounted');
    assert.strictEqual(ran.some(function (c) { return /systemctl|initctl|pkill/.test(c); }), false, 'sam was not restarted');
    assert.deepEqual(Object.keys(apps.readHiddenAppsList()), []);
    assert.ok(!mockEnv.files[overrideFile], 'override file was removed');
    assert.strictEqual(mockEnv.files[flagFile], '0\n');

    delete mockEnv.files[hiddenFile];
    delete mockEnv.files[flagFile];
    delete mockEnv.files[overrideFile];
    delete mockEnv.files[stockFile];
    if (hadBlockSchema) mockEnv.files[blockSchema] = prevBlockSchema;
    else delete mockEnv.files[blockSchema];
    ran = [];
    done();
  });
});

var failures = 0;

/*
 * One at a time: the tests share the apps module, and an uninstall can now
 * restart sam, which would join a restart test's shared restart.
 */
(function next(i) {
  if (i === tests.length) return finish();
  var t = tests[i];
  function fail(e) {
    failures++;
    console.log('  \u2717 ' + t[0] + '\n      ' + e.message);
  }
  if (t[1].length === 0) {
    try {
      t[1]();
      console.log('  \u2713 ' + t[0]);
    } catch (e) { fail(e); }
    return next(i + 1);
  }
  try {
    t[1](function () {
      console.log('  \u2713 ' + t[0]);
      next(i + 1);
    });
  } catch (e) {
    fail(e);
    next(i + 1);
  }
})(0);

function finish() {
  mockEnv.restore();
  if (failures === 0) {
    console.log('ALL test-apps.js assertions passed!');
  }
  process.exit(failures ? 1 : 0);
}
