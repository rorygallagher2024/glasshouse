/**
 * test/test-lgapps.js - LG apps switched off: a copy in LG's system-app
 * folder for an app with a tile, a cover and a block for one without
 */

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var lgApps = require('../server/lib/lgapps');

console.log('Running test-lgapps.js ...');

var SYSAPPS = '/media/system/apps/usr/palm/applications';
var SAVED = '/media/system/glasshouse-saved-apps';
var ROM = '/usr/palm/applications';

function mkdirs(p) {
  if (fs.existsSync(p)) return;
  mkdirs(path.dirname(p));
  fs.mkdirSync(p);
}
function write(p, text) { mkdirs(path.dirname(p)); fs.writeFileSync(p, text); }
function read(p) { return fs.readFileSync(p, 'utf8'); }

/*
 * A TV under a folder of its own: LG's apps on the read-only partition, its
 * writable system-app folder, and sam answering from tv.apps and tv.tiles.
 */
var tvCount = 0;
function fakeTv() {
  // Not mkdtempSync: the unit tests run on node 0.10 and 0.12 too.
  var root = path.join(os.tmpdir(), 'tvweb-lgapps-' + process.pid + '-' + (++tvCount));
  mkdirs(root);
  var tv = { root: root, apps: {}, tiles: {}, calls: [], mounted: [] };
  mkdirs(root + SYSAPPS);
  write(root + '/proc/sys/kernel/random/boot_id', 'boot-1\n');
  write(root + '/proc/mounts', '');
  write(root + '/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema', '{"properties":{"forceBlockSystemApp":{}}}');
  tv.addApp = function (id, opts) {
    var folder = (opts.inSys ? SYSAPPS : ROM) + '/' + id;
    write(root + folder + '/appinfo.json', JSON.stringify({ id: id, title: opts.title, type: 'native', main: 'run', version: opts.version || '1.0.0' }));
    tv.apps[id] = { id: id, title: opts.title, folderPath: folder };
    if (opts.tile) tv.tiles[id] = true;
  };
  // A restart: /var/run, in memory, is emptied; webOS may keep the kernel's boot id (id null).
  tv.boot = function (id) {
    if (id !== null) write(root + '/proc/sys/kernel/random/boot_id', id + '\n');
    write(root + '/proc/mounts', ''); tv.mounted = [];
    try { fs.unlinkSync(root + '/var/run/tvweb-lgapps-boot'); } catch (e) {}
  };
  function luna(uri, params, cb) {
    tv.calls.push([uri, params]);
    if (/listApps$/.test(uri)) return cb({ returnValue: true, apps: Object.keys(tv.apps).map(function (k) { return tv.apps[k]; }) });
    if (/listLaunchPoints$/.test(uri)) return cb({ returnValue: true, launchPoints: Object.keys(tv.tiles).map(function (k) { return { id: k }; }) });
    cb({ returnValue: true });
  }
  function run(cmd, args, cb) {
    var target = args[args.length - 1];
    if (cmd === 'mount') tv.mounted.push(target);
    if (cmd === 'umount') tv.mounted = tv.mounted.filter(function (t) { return t !== target; });
    fs.writeFileSync(root + '/proc/mounts', tv.mounted.map(function (t) { return 'none ' + t + ' none ro 0 0'; }).join('\n'));
    cb(null);
  }
  lgApps.init({ stateDir: path.join(root, 'tvweb'), root: root, luna: luna, run: run, config: { allowControl: true } });
  return tv;
}

function stateOf(id, cb) {
  lgApps.status(function (r) {
    var found = null;
    r.groups.forEach(function (g) { g.apps.forEach(function (a) { if (a.id === id) found = a.state; }); });
    cb(found);
  });
}

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
function next() {
  var s = steps.shift();
  if (!s) return;
  s.fn(function () { console.log('  ✓ ' + s.name); next(); });
}

step('an app sam still places in SYSAPPS, whose copy is gone, is read from the built-in one', function (done) {
  var tv = fakeTv();
  tv.addApp('amazon.alexa.view', { title: 'Amazon Alexa', tile: true });
  // Another tool's copy was there, and sam has not looked again since it went.
  tv.apps['amazon.alexa.view'].folderPath = SYSAPPS + '/amazon.alexa.view';
  lgApps.setOff('amazon.alexa.view', true, function (r) {
    assert.ok(r.ok, JSON.stringify(r));
    var copy = JSON.parse(read(tv.root + SYSAPPS + '/amazon.alexa.view/appinfo.json'));
    assert.strictEqual(copy.title, 'Amazon Alexa');
    assert.strictEqual(copy.visible, false);
    done();
  });
});

step('every catalog entry is in a group, once', function (done) {
  var groups = lgApps.GROUPS.map(function (g) { return g.key; });
  var seen = {};
  lgApps.CATALOG.forEach(function (entry) {
    assert.ok(groups.indexOf(entry[1]) !== -1, entry[0] + ' has no group');
    assert.ok(!seen[entry[0]], entry[0] + ' is listed twice');
    seen[entry[0]] = true;
  });
  done();
});

step('an app with a tile gets a closing copy, from the next restart', function (done) {
  var tv = fakeTv();
  tv.addApp('com.webos.app.lgchannels', { title: 'LG Channels', tile: true });
  lgApps.setOff('com.webos.app.lgchannels', true, function (r) {
    assert.deepEqual(r, { ok: true, restart: true });
    var copy = tv.root + SYSAPPS + '/com.webos.app.lgchannels';
    var info = JSON.parse(read(copy + '/appinfo.json'));
    assert.strictEqual(info.visible, false);
    assert.strictEqual(info.type, 'web');
    assert.strictEqual(info.main, 'index.html');
    assert.strictEqual(info.title, 'LG Channels');
    assert.ok(/window\.close\(\)/.test(read(copy + '/index.html')));
    assert.deepEqual(tv.mounted, [], 'nothing is mounted for a copy');
    stateOf('com.webos.app.lgchannels', function (s) {
      assert.strictEqual(s, 'offAtRestart');
      tv.boot('boot-2');
      lgApps.enforce(function () {
        stateOf('com.webos.app.lgchannels', function (s2) {
          assert.strictEqual(s2, 'off');
          done();
        });
      });
    });
  });
});

// A G4 (webOS 11.2.0) starts from a snapshot and keeps the kernel's boot id across restarts.
step('a restart that keeps the kernel\'s boot id still counts as one', function (done) {
  var tv = fakeTv();
  tv.addApp('com.webos.app.lgchannels', { title: 'LG Channels', tile: true });
  lgApps.setOff('com.webos.app.lgchannels', true, function (r) {
    assert.ok(r.ok, r.error);
    stateOf('com.webos.app.lgchannels', function (s) {
      assert.strictEqual(s, 'offAtRestart');
      tv.boot(null);
      lgApps.enforce(function () {
        stateOf('com.webos.app.lgchannels', function (s2) {
          assert.strictEqual(s2, 'off');
          lgApps.setOff('com.webos.app.lgchannels', false, function (r2) {
            assert.ok(r2.ok, r2.error);
            stateOf('com.webos.app.lgchannels', function (s3) {
              assert.strictEqual(s3, 'onAtRestart');
              tv.boot(null);
              lgApps.enforce(function () {
                stateOf('com.webos.app.lgchannels', function (s4) {
                  assert.strictEqual(s4, 'on');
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

step('LG\'s update is kept aside, put back over a store update, and restored', function (done) {
  var tv = fakeTv();
  tv.addApp('com.webos.app.camera', { title: 'Camera', inSys: true, version: '2.0.0' });
  var target = tv.root + SYSAPPS + '/com.webos.app.camera';
  lgApps.setOff('com.webos.app.camera', true, function (r) {
    assert.ok(r.ok);
    assert.strictEqual(JSON.parse(read(tv.root + SAVED + '/com.webos.app.camera/appinfo.json')).version, '2.0.0');
    assert.strictEqual(JSON.parse(read(target + '/appinfo.json')).version, '2.0.0', 'the copy keeps the update\'s version');
    // LG's store installs its update again while the app is off.
    fs.unlinkSync(target + '/.glasshouse-lgapps');
    write(target + '/appinfo.json', JSON.stringify({ id: 'com.webos.app.camera', type: 'native', version: '2.1.0' }));
    tv.boot('boot-2');
    lgApps.enforce(function () {
      assert.strictEqual(JSON.parse(read(target + '/appinfo.json')).visible, false);
      assert.strictEqual(JSON.parse(read(tv.root + SAVED + '/com.webos.app.camera/appinfo.json')).version, '2.1.0');
      lgApps.setOff('com.webos.app.camera', false, function (r2) {
        assert.deepEqual(r2, { ok: true, restart: true });
        assert.strictEqual(JSON.parse(read(target + '/appinfo.json')).version, '2.1.0');
        assert.ok(!fs.existsSync(tv.root + SAVED + '/com.webos.app.camera'));
        stateOf('com.webos.app.camera', function (s) {
          assert.strictEqual(s, 'onAtRestart');
          done();
        });
      });
    });
  });
});

step('switched off and on within one start, nothing waits for a restart', function (done) {
  var tv = fakeTv();
  tv.addApp('com.webos.app.helpandtips', { title: 'Tips', tile: true });
  lgApps.setOff('com.webos.app.helpandtips', true, function () {
    lgApps.setOff('com.webos.app.helpandtips', false, function (r) {
      assert.deepEqual(r, { ok: true, restart: false });
      assert.ok(!fs.existsSync(tv.root + SYSAPPS + '/com.webos.app.helpandtips'));
      stateOf('com.webos.app.helpandtips', function (s) {
        assert.strictEqual(s, 'on');
        done();
      });
    });
  });
});

step('an app without a tile is covered and blocked at once, and at each start', function (done) {
  var tv = fakeTv();
  tv.addApp('com.webos.app.adoverlay', { title: 'Ad overlay' });
  var folder = tv.root + ROM + '/com.webos.app.adoverlay';
  lgApps.setOff('com.webos.app.adoverlay', true, function (r) {
    assert.deepEqual(r, { ok: true, restart: false });
    assert.deepEqual(tv.mounted, [folder]);
    var block = tv.calls.filter(function (c) { return /\/blockSystemApp$/.test(c[0]); });
    assert.deepEqual(block[0][1], { id: 'com.webos.app.adoverlay', forceBlockSystemApp: false });
    tv.boot('boot-2');
    lgApps.enforce(function () {
      assert.deepEqual(tv.mounted, [folder], 'covered again after a restart');
      lgApps.setOff('com.webos.app.adoverlay', false, function (r2) {
        assert.deepEqual(r2, { ok: true, restart: false });
        assert.deepEqual(tv.mounted, []);
        assert.ok(tv.calls.some(function (c) { return /releaseBlockSystemApp$/.test(c[0]) && c[1].id === 'com.webos.app.adoverlay'; }));
        done();
      });
    });
  });
});

step('only catalog apps, and only with control allowed', function (done) {
  var tv = fakeTv();
  tv.addApp('com.webos.app.lgchannels', { title: 'LG Channels', tile: true });
  lgApps.setOff('com.palm.app.settings', true, function (r) {
    assert.strictEqual(r.ok, false);
    lgApps.init({ config: { allowControl: false } });
    lgApps.setOff('com.webos.app.lgchannels', true, function (r2) {
      assert.strictEqual(r2.ok, false);
      assert.ok(!fs.existsSync(tv.root + SYSAPPS + '/com.webos.app.lgchannels'));
      done();
    });
  });
});

step('the uninstall gives every app back', function (done) {
  var tv = fakeTv();
  tv.addApp('com.webos.app.lgchannels', { title: 'LG Channels', tile: true });
  tv.addApp('com.webos.app.videoads', { title: 'Video ads' });
  lgApps.setOff('com.webos.app.lgchannels', true, function () {
    lgApps.setOff('com.webos.app.videoads', true, function () {
      lgApps.restoreAll(function (covers) {
        assert.deepEqual(covers, [tv.root + ROM + '/com.webos.app.videoads']);
        assert.ok(!fs.existsSync(tv.root + SYSAPPS + '/com.webos.app.lgchannels'));
        assert.ok(tv.calls.some(function (c) { return /releaseBlockSystemApp$/.test(c[0]) && c[1].id === 'com.webos.app.videoads'; }));
        done();
      });
    });
  });
});

next();
