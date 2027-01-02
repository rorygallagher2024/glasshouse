/**
 * test/test-addons.js - add-ons (lib/addons.js): what an add-on package may
 * hold, addon.json, install, settings, opening, revocation and removal, and
 * the catalog's addon kind (lib/catalog.js).
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var zlib = require('zlib');
var installer = require('../server/lib/installer');
var addons = require('../server/lib/addons');
var catalog = require('../server/lib/catalog');
var apps = require('../server/lib/apps');

console.log('Running test-addons.js ...');

function alloc(n) {
  if (typeof Buffer.alloc === 'function') return Buffer.alloc(n);
  var b = new Buffer(n);
  b.fill(0);
  return b;
}
function buf(s) { return typeof Buffer.from === 'function' ? Buffer.from(s) : new Buffer(s); }

/*
 * zlib.gzipSync arrived in node 0.11.12, and node 0.10 (webOS 2) has only the
 * async call: there, a gzip of stored, uncompressed deflate blocks, which any
 * gunzip reads.
 */
var CRC_TABLE = (function () {
  var t = [];
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function gzipSync(data) {
  if (typeof zlib.gzipSync === 'function') return zlib.gzipSync(data);
  var crc = 0xffffffff;
  for (var i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  crc = (crc ^ 0xffffffff) >>> 0;
  var parts = [new Buffer([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff])];
  var at = 0;
  do {
    var len = Math.min(65535, data.length - at);
    var head = alloc(5);
    head[0] = at + len >= data.length ? 1 : 0;
    head.writeUInt16LE(len, 1);
    head.writeUInt16LE(0xffff - len, 3);
    parts.push(head, data.slice(at, at + len));
    at += len;
  } while (at < data.length);
  var tail = alloc(8);
  tail.writeUInt32LE(crc, 0);
  tail.writeUInt32LE(data.length >>> 0, 4);
  parts.push(tail);
  return Buffer.concat(parts);
}
function padNum(n, width) { var s = n.toString(8); while (s.length < width) s = '0' + s; return s; }
function field(h, off, text) { buf(text).copy(h, off); }

function tarEntry(name, body, type) {
  var data = body === undefined ? alloc(0) : (typeof body === 'string' ? buf(body) : body);
  var h = alloc(512);
  field(h, 0, name);
  field(h, 100, '0000644');
  field(h, 108, '0000000');
  field(h, 116, '0000000');
  field(h, 124, padNum(data.length, 11));
  field(h, 136, '00000000000');
  field(h, 148, '        ');
  field(h, 156, type || '0');
  field(h, 257, 'ustar');
  field(h, 263, '00');
  var sum = 0;
  for (var i = 0; i < 512; i++) sum += h[i];
  field(h, 148, padNum(sum, 6));
  h[154] = 0; h[155] = 32;
  return Buffer.concat([h, data, alloc((512 - data.length % 512) % 512)]);
}
function tar(entries) { return Buffer.concat(entries.concat([alloc(1024)])); }
function arMember(name, body) {
  var h = buf((name + '                ').slice(0, 16) + '0           0     0     100644  ' +
    (String(body.length) + '          ').slice(0, 10) + '`\n');
  return Buffer.concat(body.length % 2 ? [h, body, buf('\n')] : [h, body]);
}
function elf() {
  var b = alloc(64);
  b[0] = 0x7f; b[1] = 0x45; b[2] = 0x4c; b[3] = 0x46; b[4] = 1; b[5] = 1;
  b.writeUInt16LE(40, 18);
  return b;
}

var GOOD_MANIFEST = {
  api: 1,
  settings: [
    { key: 'city', type: 'text', label: { en: 'City', fr: 'Ville' }, default: 'London' },
    { key: 'units', type: 'select', label: 'Units', options: [{ value: 'c', label: 'Celsius' }, { value: 'f', label: 'Fahrenheit' }], default: 'c' },
    { key: 'refresh', type: 'number', label: 'Refresh minutes', min: 5, max: 60, step: 5, default: 15 },
    { key: 'big', type: 'toggle', label: 'Large text' },
    { key: 'bad key!', type: 'toggle', label: 'Dropped' }
  ],
  actions: [
    { id: 'forecast', label: { en: 'Forecast' } },
    { id: 'forecast', label: 'Twice' },
    { id: 'Bad', label: 'Bad id' }
  ]
};

// An add-on package: o.id, o.pkg, o.appId, o.manifest (object, string or
// null for none), o.icon (false for none), o.service, o.elf (a file of native code).
function makeAddon(o) {
  o = o || {};
  var id = o.id || 'weather';
  var pkg = o.pkg || 'com.tvweb.addon.' + id;
  var app = o.appId || pkg;
  var base = './usr/palm/applications/' + app + '/';
  var info = { id: app, title: 'Weather', version: o.version || '1.2.0', type: o.type !== undefined ? o.type : 'web', main: o.main !== undefined ? o.main : 'index.html' };
  if (o.icon !== false) info.icon = 'icon.png';
  var entries = [tarEntry(base, undefined, '5'), tarEntry(base + 'appinfo.json', JSON.stringify(info)),
    tarEntry(base + 'index.html', '<html></html>')];
  var m = o.manifest === undefined ? GOOD_MANIFEST : o.manifest;
  if (m !== null) entries.push(tarEntry(base + 'addon.json', typeof m === 'string' ? m : JSON.stringify(m)));
  if (o.elf) entries.push(tarEntry(base + 'lib/helper.so', elf()));
  if (o.service) {
    entries.push(tarEntry('./usr/palm/services/' + pkg + '.service/', undefined, '5'));
    entries.push(tarEntry('./usr/palm/services/' + pkg + '.service/service.js', 'x'));
  }
  var ctl = gzipSync(tar([tarEntry('./control', 'Package: ' + pkg + '\nVersion: ' + (o.version || '1.2.0') + '\nArchitecture: all\n')]));
  var dat = gzipSync(tar(entries));
  return Buffer.concat([buf('!<arch>\n'), arMember('debian-binary', buf('2.0\n')), arMember('control.tar.gz', ctl), arMember('data.tar.gz', dat)]);
}

var root = path.join(os.tmpdir(), 'test-addons-' + process.pid + '-' + Date.now());
fs.mkdirSync(root);
var seq = 0;

/*
 * A fresh state directory, a fake luna and an installer whose inspectIpk is
 * the real one and whose install records the package and lists its app.
 */
function setup(over) {
  over = over || {};
  var dir = path.join(root, String(++seq));
  fs.mkdirSync(dir);
  var ctx = { dir: dir, listed: [], calls: [], installs: 0, removeLeaves: false, launchFails: false, revoked: {} };
  ctx.luna = function (uri, payload, cb) {
    ctx.calls.push({ uri: uri, payload: payload });
    process.nextTick(function () {
      if (uri === 'com.webos.applicationManager/listApps') return cb({ returnValue: true, apps: ctx.listed.map(function (a) { return { id: a }; }) });
      if (uri === 'com.webos.appInstallService/dev/remove') {
        if (!ctx.removeLeaves) ctx.listed = ctx.listed.filter(function (a) { return a !== payload.id; });
        return cb({ returnValue: !ctx.removeLeaves });
      }
      if (uri === 'com.webos.surfacemanager/getForegroundAppInfo') {
        return cb(ctx.windows ? { returnValue: true, foregroundAppInfo: ctx.windows } : { returnValue: false, errorText: 'Unknown method' });
      }
      if (uri === 'com.webos.applicationManager/getForegroundAppInfo') return cb({ returnValue: true, appId: ctx.fg || '' });
      if (/getPowerState$/.test(uri) && ctx.power) return cb({ returnValue: true, state: ctx.power });
      if (uri === 'com.webos.applicationManager/launch') return cb(ctx.launchFails ? { returnValue: false, errorText: 'nope' } : { returnValue: true });
      cb({ returnValue: false });
    });
  };
  installer.init({ luna: ctx.luna, apps: apps, stateDir: path.join(dir, 'installer'), stagingDir: dir, tvMachine: 'arm' });
  ctx.installer = {
    inspectIpk: installer.inspectIpk,
    installPackage: function (file, info, cb) {
      ctx.installs++;
      if (over.installFails) return process.nextTick(function () { cb('install refused'); });
      ctx.listed.push(info.package);
      process.nextTick(function () { cb(null); });
    }
  };
  addons.init({ luna: ctx.luna, installer: ctx.installer, stateDir: dir, removePollMs: 1, revoked: function (id) { return ctx.revoked[id] || null; } });
  ctx.file = function (ipk) {
    var f = path.join(dir, 'pkg-' + (++seq) + '.ipk');
    fs.writeFileSync(f, ipk);
    return f;
  };
  ctx.install = function (ipk, id, cb, meta) {
    addons.installArchive(id || 'weather', ctx.file(ipk), meta || { title: 'Weather', version: '1.2.0', author: 'someone', sourceUrl: 'https://example.com/src' }, cb);
  };
  return ctx;
}

var tests = [];
function test(name, fn) { tests.push([name, fn]); }

/* ------------------------------------------------------------ manifests */

test('addon.json: settings and actions are checked, unknown ones left out', function (done) {
  var m = addons.parseManifest(JSON.stringify(GOOD_MANIFEST));
  assert.strictEqual(m.error, undefined);
  assert.strictEqual(m.api, 1);
  assert.deepEqual(m.settings.map(function (f) { return f.key; }), ['city', 'units', 'refresh', 'big']);
  assert.deepEqual(m.actions, [{ id: 'forecast', label: { en: 'Forecast' } }]);
  done();
});

test('addon.json: an API level newer than this Glasshouse, or none, is refused', function (done) {
  assert.ok(/newer version/.test(addons.parseManifest(JSON.stringify({ api: addons.API_LEVEL + 1 })).error));
  assert.strictEqual(addons.parseManifest('{"api":1}').api, 1, 'an older level is still served');
  assert.ok(/could not be read/.test(addons.parseManifest('{}').error));
  assert.ok(/could not be read/.test(addons.parseManifest('{"api":1.5}').error));
  assert.ok(/could not be read/.test(addons.parseManifest('not json').error));
  assert.ok(/could not be read/.test(addons.parseManifest('[1]').error));
  done();
});

/* ------------------------------------------------------------- packages */

test('inspectIpk with addon reads addon.json and finds native code anywhere in the app', function (done) {
  setup();
  var f = path.join(root, 'inspect.ipk');
  fs.writeFileSync(f, makeAddon({ elf: true }));
  installer.inspectIpk(f, { addon: true }, function (err, info) {
    assert.ifError(err);
    assert.strictEqual(info.package, 'com.tvweb.addon.weather');
    assert.deepEqual(JSON.parse(info.addonJson['com.tvweb.addon.weather']), GOOD_MANIFEST);
    assert.deepEqual(info.machines, ['arm']);
    // Without the option, only bin/ is read, as before.
    installer.inspectIpk(f, function (err2, plain) {
      assert.ifError(err2);
      assert.deepEqual(plain.machines, []);
      assert.strictEqual(plain.addonJson, undefined);
      done();
    });
  });
});

function refused(o, id, re) {
  return function (done) {
    var ctx = setup();
    ctx.install(makeAddon(o), id, function (r) {
      assert.strictEqual(r.ok, false);
      assert.ok(re.test(r.error), r.error);
      assert.strictEqual(ctx.installs, 0, 'nothing was installed');
      assert.deepEqual(addons.list(), []);
      done();
    });
  };
}

test('a package named for another add-on is refused', refused({ pkg: 'com.tvweb.addon.other' }, 'weather', /single web app named com\.tvweb\.addon\.weather/));
test('an app id other than the package is refused', refused({ appId: 'com.tvweb.addon.weather.extra' }, 'weather', /single web app/));
test('a background service is refused', refused({ service: true }, 'weather', /background service/));
test('native code is refused', refused({ elf: true }, 'weather', /native programs/));
test('no icon is refused', refused({ icon: false }, 'weather', /icon/));
test('non-web app type is refused', refused({ type: 'qml' }, 'weather', /web app/));
test('remote start page is refused', refused({ main: 'https://evil.example/app.html' }, 'weather', /local \.html/));
test('traversal start page is refused', refused({ main: '../index.html' }, 'weather', /local \.html/));
test('non-html start page is refused', refused({ main: 'app.qml' }, 'weather', /local \.html/));
test('no addon.json is refused', refused({ manifest: null }, 'weather', /no addon\.json/));
test('a newer API level is refused', refused({ manifest: { api: 9 } }, 'weather', /newer version/));

test('a failed install records nothing', function (done) {
  var ctx = setup({ installFails: true });
  ctx.install(makeAddon(), 'weather', function (r) {
    assert.deepEqual(r, { ok: false, error: 'install refused' });
    assert.deepEqual(addons.list(), []);
    done();
  });
});

/* ------------------------------------------------- install and settings */

test('an installed add-on is listed with its settings at their defaults', function (done) {
  var ctx = setup();
  ctx.install(makeAddon(), 'weather', function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(ctx.installs, 1);
    var a = addons.get('weather');
    assert.strictEqual(a.app, 'com.tvweb.addon.weather');
    assert.strictEqual(a.title, 'Weather');
    assert.strictEqual(a.version, '1.2.0');
    assert.strictEqual(a.revoked, false);
    assert.deepEqual(addons.values('weather'), { city: 'London', units: 'c', refresh: 15, big: false });
    assert.deepEqual(Object.keys(addons.installedMap()), ['weather']);
    assert.strictEqual(addons.values('nothing'), null);
    done();
  });
});

test('settings are saved, checked, and put back to their default with null', function (done) {
  var ctx = setup();
  ctx.install(makeAddon(), 'weather', function () {
    addons.setSettings('weather', { city: 'Paris', refresh: 30, big: true }, function (r) {
      assert.ok(r.ok, r.error);
      assert.deepEqual(addons.values('weather'), { city: 'Paris', units: 'c', refresh: 30, big: true });
      addons.setSettings('weather', { refresh: 31 }, function (r2) {
        assert.strictEqual(r2.ok, false);
        assert.ok(/Refresh minutes cannot be set/.test(r2.error), r2.error);
        addons.setSettings('weather', { units: 'k', city: 'Rome' }, function (r3) {
          assert.strictEqual(r3.ok, false, 'one bad value saves none');
          assert.strictEqual(addons.values('weather').city, 'Paris');
          addons.setSettings('weather', { nope: 1 }, function (r4) {
            assert.strictEqual(r4.ok, false);
            addons.setSettings('weather', { city: null }, function (r5) {
              assert.ok(r5.ok);
              assert.strictEqual(addons.values('weather').city, 'London');
              assert.deepEqual(addons.saved('weather'), { refresh: 30, big: true });
              addons.setSettings('other', { city: 'x' }, function (r6) {
                assert.ok(/not installed/.test(r6.error));
                done();
              });
            });
          });
        });
      });
    });
  });
});

test('an update keeps the saved settings', function (done) {
  var ctx = setup();
  ctx.install(makeAddon(), 'weather', function () {
    addons.setSettings('weather', { city: 'Oslo' }, function () {
      ctx.install(makeAddon({ version: '1.3.0' }), 'weather', function (r) {
        assert.ok(r.ok, r.error);
        assert.strictEqual(addons.get('weather').version, '1.3.0');
        assert.strictEqual(addons.values('weather').city, 'Oslo');
        done();
      }, { title: 'Weather', version: '1.3.0' });
    });
  });
});

/* ------------------------------------------------------------- opening */

test('open launches the app, with an action it declared', function (done) {
  var ctx = setup();
  ctx.install(makeAddon(), 'weather', function () {
    addons.open('weather', '', function (r) {
      assert.ok(r.ok);
      addons.open('weather', 'forecast', function (r2) {
        assert.ok(r2.ok);
        var launches = ctx.calls.filter(function (c) { return c.uri === 'com.webos.applicationManager/launch'; });
        assert.deepEqual(launches.map(function (c) { return c.payload; }), [
          { id: 'com.tvweb.addon.weather', params: {} },
          { id: 'com.tvweb.addon.weather', params: { action: 'forecast' } }
        ]);
        addons.open('weather', 'rain', function (r3) {
          assert.ok(/no such action/.test(r3.error));
          ctx.launchFails = true;
          addons.open('weather', '', function (r4) {
            assert.deepEqual(r4, { ok: false, error: 'nope' });
            done();
          });
        });
      });
    });
  });
});

test('a revoked add-on is not opened, and says why', function (done) {
  var ctx = setup();
  ctx.install(makeAddon(), 'weather', function () {
    ctx.revoked.weather = { reason: 'Sends data it should not.' };
    var a = addons.get('weather');
    assert.strictEqual(a.revoked, true);
    assert.strictEqual(a.revokedReason, 'Sends data it should not.');
    addons.open('weather', '', function (r) {
      assert.deepEqual(r, { ok: false, error: 'Sends data it should not.' });
      assert.strictEqual(ctx.calls.filter(function (c) { return c.uri === 'com.webos.applicationManager/launch'; }).length, 0);
      done();
    });
  });
});

/* ------------------------------------------------------------- removal */

test('remove takes the app and its settings', function (done) {
  var ctx = setup();
  ctx.install(makeAddon(), 'weather', function () {
    addons.setSettings('weather', { city: 'Oslo' }, function () {
      addons.remove('weather', function (r) {
        assert.ok(r.ok, r.error);
        assert.deepEqual(ctx.listed, []);
        assert.strictEqual(addons.get('weather'), null);
        assert.ok(!fs.existsSync(path.join(ctx.dir, 'addons', 'weather')));
        done();
      });
    });
  });
});

test('an app the TV keeps is reported, and its settings kept', function (done) {
  var ctx = setup();
  ctx.install(makeAddon(), 'weather', function () {
    ctx.removeLeaves = true;
    addons.remove('weather', function (r) {
      assert.strictEqual(r.ok, false);
      assert.ok(/did not remove/.test(r.error), r.error);
      assert.ok(addons.get('weather'));
      done();
    });
  });
});

test('removeAll takes every add-on, for uninstalling Glasshouse', function (done) {
  var ctx = setup();
  ctx.install(makeAddon(), 'weather', function () {
    ctx.install(makeAddon({ id: 'clock' }), 'clock', function (r) {
      assert.ok(r.ok, r.error);
      addons.removeAll(function (removed, failed) {
        assert.deepEqual(removed.sort(), ['clock', 'weather']);
        assert.deepEqual(failed, []);
        assert.deepEqual(ctx.listed, []);
        assert.ok(!fs.existsSync(path.join(ctx.dir, 'addons')));
        done();
      });
    });
  });
});

test('add-on apps are protected: hidden from Manage applications, and not installed by hand', function (done) {
  assert.strictEqual(apps.isProtected('com.tvweb.addon.weather'), true);
  done();
});

/* -------------------------------------------------------------- catalog */

function catalogWith(ctx, doc, extra) {
  var files = {};
  var fetch = {
    getJson: function (url, cb) {
      var body = url.indexOf('glasshouse-catalog') !== -1 ? doc : (extra || {})[url];
      process.nextTick(function () { body ? cb(null, body) : cb(new Error('404')); });
    },
    validateUrl: function () { return null; },
    download: function (url, out, opts, cb) {
      var data = files[url];
      process.nextTick(function () {
        if (!data) return cb(new Error('404'));
        fs.writeFileSync(out, data);
        cb(null);
      });
      return { cancel: function () {} };
    }
  };
  var config = { allowControl: true, community: { catalogs: Object.keys(extra || {}) } };
  catalog.init({ config: config, fetch: fetch, addons: addons, version: '0.181.0', stateDir: ctx.dir, now: function () { return 1e12; } });
  return files;
}

test('the catalog lists, installs and removes add-ons from the main catalog only', function (done) {
  var ctx = setup();
  var ipk = makeAddon();
  var sha = require('crypto').createHash('sha256').update(ipk).digest('hex');
  var entry = { id: 'weather', kind: 'addon', name: 'Weather', description: 'The forecast', author: 'someone', license: 'MIT',
    version: '1.2.0', downloadUrl: 'https://example.com/weather.ipk', sha256: sha, sourceUrl: 'https://example.com/src',
    requires: { glasshouse: '0.181.0', api: 1 } };
  var needsNewer = { id: 'later', kind: 'addon', name: 'Later', description: 'd', author: 'a', license: 'MIT', version: '1.0.0', downloadUrl: 'https://example.com/later.ipk',
    sha256: sha, sourceUrl: 'https://example.com/src', requires: { glasshouse: '0.999.0' } };
  var noSource = { id: 'nosrc', kind: 'addon', name: 'No source', description: 'd', author: 'a', license: 'MIT', version: '1.0.0', downloadUrl: 'https://example.com/n.ipk', sha256: sha };
  var other = { items: [{ id: 'sneaky', kind: 'addon', name: 'Sneaky', description: 'd', author: 'a', license: 'MIT', version: '1.0.0', downloadUrl: 'https://other.example/s.ipk',
    sha256: sha, sourceUrl: 'https://other.example/src' }] };
  var files = catalogWith(ctx, { items: [entry, needsNewer, noSource] }, { 'https://other.example/catalog.json': other });
  files['https://example.com/weather.ipk'] = ipk;
  catalog.list({ kind: 'addon', refresh: true }, function (r) {
    var ids = (r.items || []).map(function (x) { return x.id; }).sort();
    // Not one without its source, from another catalog, or (as for every
    // kind) one this TV cannot run.
    assert.deepEqual(ids, ['weather'], JSON.stringify(r));
    catalog.installFromCatalog('addon', 'later', function (r0) {
      assert.strictEqual(r0.ok, false);
      assert.ok(/Glasshouse 0\.999\.0/.test(r0.error), r0.error);
      catalog.installFromCatalog('addon', 'weather', function (r1) {
        assert.ok(r1.ok, r1.error);
        assert.strictEqual(addons.get('weather').author, 'someone');
        catalog.list({ kind: 'addon' }, function (r2) {
          var w = r2.items.filter(function (x) { return x.id === 'weather'; })[0];
          assert.strictEqual(w.installed, true);
          assert.strictEqual(w.installedVersion, '1.2.0');
          assert.strictEqual(w.localId, 'com.tvweb.addon.weather');
          catalog.installFromUrl('addon', 'https://example.com/weather.ipk', function (r3) {
            assert.strictEqual(r3.ok, false);
            assert.ok(/catalog only/.test(r3.error), r3.error);
            catalog.remove('addon', 'weather', function (r4) {
              assert.ok(r4.ok, r4.error);
              assert.strictEqual(addons.get('weather'), null);
              done();
            });
          });
        });
      });
    });
  });
});

test('a revoked add-on stays revoked after a restart, before the catalog is read again', function (done) {
  var ctx = setup();
  var ipk = makeAddon();
  catalogWith(ctx, { items: [], revoked: [{ kind: 'addon', id: 'weather', reason: 'Withdrawn.' }] });
  ctx.install(ipk, 'weather', function () {
    catalog.list({ kind: 'addon', refresh: true }, function (r) {
      var w = r.items.filter(function (x) { return x.id === 'weather'; })[0];
      assert.ok(w && w.revoked, 'listed as revoked: ' + JSON.stringify(r.items));
      assert.strictEqual(addons.get('weather').revoked, true);
      // A restart: the catalog not yet read, its revocations from community.json.
      catalogWith(ctx, null);
      assert.strictEqual(addons.get('weather').revoked, true);
      assert.strictEqual(addons.get('weather').revokedReason, 'Withdrawn.');
      done();
    });
  });
});

/* ------------------------------------------------------------ permissions */

function withPerms(perms) {
  var m = JSON.parse(JSON.stringify(GOOD_MANIFEST));
  if (perms !== undefined) m.permissions = perms;
  return m;
}
var META = { title: 'Weather', version: '1.2.0', author: 'someone', sourceUrl: 'https://example.com/src' };
function metaWith(perms) {
  var m = JSON.parse(JSON.stringify(META));
  m.permissions = perms;
  return m;
}

test('addon.json permissions are read, and an unknown one needs a newer Glasshouse', function (done) {
  assert.deepEqual(addons.parseManifest(JSON.stringify(withPerms())).permissions, []);
  assert.deepEqual(addons.parseManifest(JSON.stringify(withPerms(['screen', 'screen']))).permissions, ['screen']);
  assert.deepEqual(addons.parseManifest(JSON.stringify(withPerms(['screenImage', 'screen']))).permissions, ['screen', 'screenImage']);
  assert.ok(/newer version/.test(addons.parseManifest(JSON.stringify(withPerms(['microphone']))).error));
  assert.ok(/could not be read/.test(addons.parseManifest(JSON.stringify(withPerms('screen'))).error));
  done();
});

test('source changes only preload an approved, installed add-on', function (done) {
  var ctx = setup();
  assert.ok(addons.parseManifest('{"api":3,"permissions":["sourceChanges"]}').error);
  var manifest = { api: 4, permissions: ['sourceChanges'] };
  var pkg = makeAddon({ manifest: manifest });
  function send() {
    addons.sourceChanged('com.webos.app.hdmi2', 2);
    addons.powerChanged('standby');
  }
  ctx.install(pkg, 'weather', function (refused) {
    assert.deepEqual(refused.permissions, ['sourceChanges']);
    send();
    assert.strictEqual(ctx.calls.length, 0);
    ctx.install(pkg, 'weather', function (installed) {
      assert.ok(installed.ok);
      ctx.launchFails = true;
      send();
      assert.deepEqual(ctx.calls, [{
        uri: 'com.webos.applicationManager/launch',
        payload: { id: 'com.tvweb.addon.weather', preload: 'full',
          params: { sourceChange: { appId: 'com.webos.app.hdmi2', hdmi: 2 } } }
      }]);
      ctx.revoked.weather = { reason: 'withdrawn' };
      send();
      assert.strictEqual(ctx.calls.length, 1);
      delete ctx.revoked.weather;
      addons.remove('weather', function (removed) {
        assert.ok(removed.ok);
        ctx.calls.length = 0;
        send();
        assert.strictEqual(ctx.calls.length, 0);
        done();
      });
    }, metaWith(['sourceChanges']));
  }, metaWith([]));
});

test('power events need their own grant and carry no source details', function (done) {
  var ctx = setup();
  assert.ok(addons.parseManifest('{"api":3,"permissions":["powerChanges"]}').error);
  var pkg = makeAddon({ manifest: { api: 4, permissions: ['powerChanges'] } });
  ctx.install(pkg, 'weather', function (refused) {
    assert.deepEqual(refused.permissions, ['powerChanges']);
    addons.powerChanged('wake');
    assert.strictEqual(ctx.calls.length, 0);
    ctx.install(pkg, 'weather', function (installed) {
      assert.ok(installed.ok);
      ctx.launchFails = true;
      addons.sourceChanged('player', null);
      ['standby', 'wake'].forEach(function (change) {
        addons.powerChanged(change);
        assert.deepEqual(ctx.calls.shift(), {
          uri: 'com.webos.applicationManager/launch',
          payload: { id: 'com.tvweb.addon.weather', preload: 'full', params: { powerChange: change } }
        });
      });
      ctx.revoked.weather = { reason: 'withdrawn' };
      addons.powerChanged('wake');
      assert.strictEqual(ctx.calls.length, 0, 'no retry or launch after revocation');
      done();
    }, metaWith(['powerChanges']));
  }, metaWith(['sourceChanges']));
});

test('inputTiles requires api 5, validates declarations, and launches on selection', function (done) {
  var ctx = setup();
  assert.ok(addons.parseManifest('{"api":4,"permissions":["inputTiles"],"inputTiles":[{"id":"game","name":"Switch","hdmi":2}]}').error);
  assert.ok(addons.parseManifest('{"api":5,"permissions":["inputTiles"],"inputTiles":[]}').error);
  assert.ok(addons.parseManifest('{"api":5,"permissions":["inputTiles"],"inputTiles":[{"id":"game","name":"Switch","hdmi":5}]}').error);
  var pkg = makeAddon({
    id: 'denon',
    manifest: {
      api: 5,
      permissions: ['inputTiles'],
      inputTiles: [
        { id: 'game', name: 'Nintendo Switch', hdmi: 2 },
        { id: 'tv-audio', name: 'TV Audio' }
      ]
    }
  });
  ctx.install(pkg, 'denon', function (refused) {
    assert.deepEqual(refused.permissions, ['inputTiles']);
    assert.deepEqual(addons.inputTiles(), []);
    ctx.install(pkg, 'denon', function (installed) {
      assert.ok(installed.ok);
      assert.deepEqual(addons.inputTiles(), [
        { id: 'addon:denon:game', addonId: 'denon', tileId: 'game', name: 'Nintendo Switch', hdmi: 2 },
        { id: 'addon:denon:tv-audio', addonId: 'denon', tileId: 'tv-audio', name: 'TV Audio', hdmi: null }
      ]);
      addons.inputTileSelected('denon', 'game', 2);
      assert.deepEqual(ctx.calls.shift(), {
        uri: 'com.webos.applicationManager/launch',
        payload: { id: 'com.tvweb.addon.denon', preload: 'full', params: { inputTile: { id: 'game', hdmi: 2 } } }
      });
      addons.inputTileSelected('denon', 'tv-audio', null);
      assert.deepEqual(ctx.calls.shift(), {
        uri: 'com.webos.applicationManager/launch',
        payload: { id: 'com.tvweb.addon.denon', preload: 'full', params: { inputTile: { id: 'tv-audio', hdmi: null } } }
      });
      ctx.revoked.denon = { reason: 'withdrawn' };
      assert.deepEqual(addons.inputTiles(), []);
      addons.inputTileSelected('denon', 'game', 2);
      assert.strictEqual(ctx.calls.length, 0, 'no launch after revocation');
      done();
    }, metaWith(['inputTiles']));
  }, metaWith([]));
});

test('an add-on with a permission is installed only once the owner agrees', function (done) {
  var ctx = setup();
  ctx.install(makeAddon({ manifest: withPerms(['screen']) }), 'weather', function (r1) {
    assert.strictEqual(r1.ok, false);
    assert.strictEqual(r1.needsPermission, true);
    assert.deepEqual(r1.permissions, ['screen']);
    assert.ok(/permission/.test(r1.error), r1.error);
    assert.strictEqual(ctx.installs, 0, 'nothing was installed');
    ctx.install(makeAddon({ manifest: withPerms(['screen']) }), 'weather', function (r2) {
      assert.ok(r2.ok, r2.error);
      assert.deepEqual(addons.get('weather').permissions, ['screen']);
      done();
    }, metaWith(['screen']));
  }, metaWith([]));
});

test('an update that adds a permission asks again, and the old version stays', function (done) {
  var ctx = setup();
  ctx.install(makeAddon(), 'weather', function (r1) {
    assert.ok(r1.ok, r1.error);
    assert.deepEqual(addons.get('weather').permissions, []);
    ctx.install(makeAddon({ manifest: withPerms(['screen']), version: '1.3.0' }), 'weather', function (r2) {
      assert.strictEqual(r2.needsPermission, true);
      assert.strictEqual(ctx.installs, 1);
      assert.strictEqual(addons.get('weather').version, '1.2.0');
      assert.deepEqual(addons.get('weather').permissions, []);
      done();
    }, metaWith([]));
  });
});

test('a permission is allowed only to an add-on that named it, while it is in front', function (done) {
  var ctx = setup();
  ctx.install(makeAddon({ manifest: withPerms(['screen']) }), 'weather', function (r1) {
    assert.ok(r1.ok, r1.error);
    ctx.install(makeAddon({ id: 'clock' }), 'clock', function (r2) {
      assert.ok(r2.ok, r2.error);
      var checks = [
        ['weather', 'screen', 'com.tvweb.addon.weather', true],
        ['weather', 'screen', 'com.webos.app.hdmi2', false],
        ['weather', 'screen', '', false],
        ['clock', 'screen', 'com.tvweb.addon.clock', false],
        ['nothere', 'screen', 'com.tvweb.addon.nothere', false],
        ['weather', 'microphone', 'com.tvweb.addon.weather', false]
      ];
      (function nextCheck(i) {
        if (i === checks.length) {
          ctx.fg = 'com.tvweb.addon.weather';
          ctx.revoked.weather = { reason: 'Withdrawn.' };
          return addons.allowed('weather', 'screen', function (ok) {
            assert.strictEqual(ok, false, 'not once revoked');
            done();
          });
        }
        var c = checks[i];
        ctx.fg = c[2];
        addons.allowed(c[0], c[1], function (ok) {
          assert.strictEqual(ok, c[3], JSON.stringify(c));
          nextCheck(i + 1);
        });
      })(0);
    }, metaWith([]));
  }, metaWith(['screen']));
});

test('an overlay add-on over the picture is on the screen', function (done) {
  var ctx = setup();
  ctx.install(makeAddon({ manifest: withPerms(['screen']) }), 'weather', function (r1) {
    assert.ok(r1.ok, r1.error);
    ctx.fg = 'com.webos.app.hdmi2';
    ctx.windows = [{ appId: 'com.webos.app.hdmi2', windowType: '_WEBOS_WINDOW_TYPE_CARD' },
      { appId: 'com.tvweb.addon.weather', windowType: '_WEBOS_WINDOW_TYPE_OVERLAY' }];
    addons.allowed('weather', 'screen', function (ok1) {
      assert.strictEqual(ok1, true, 'its overlay window is on the panel');
      ctx.windows = [{ appId: 'com.webos.app.hdmi2', windowType: '_WEBOS_WINDOW_TYPE_CARD' },
        { appId: 'com.tvweb.addon.weather', windowType: '_WEBOS_WINDOW_TYPE_OVERLAY', displayId: 1 }];
      addons.allowed('weather', 'screen', function (ok2) {
        assert.strictEqual(ok2, false, 'not on a second display');
        ctx.windows = [{ appId: 'com.webos.app.hdmi2', windowType: '_WEBOS_WINDOW_TYPE_CARD' }];
        ctx.fg = 'com.tvweb.addon.weather';
        addons.allowed('weather', 'screen', function (ok3) {
          assert.strictEqual(ok3, false, 'SurfaceManager, where it answers, decides');
          done();
        });
      });
    });
  }, metaWith(['screen']));
});

test('the catalog shows an add-on\'s permissions and passes on the owner\'s agreement', function (done) {
  var ctx = setup();
  var ipk = makeAddon({ manifest: withPerms(['screen']) });
  var sha = require('crypto').createHash('sha256').update(ipk).digest('hex');
  var entry = { id: 'weather', kind: 'addon', name: 'Weather', description: 'The forecast', author: 'someone', license: 'MIT',
    version: '1.2.0', downloadUrl: 'https://example.com/weather.ipk', sha256: sha, sourceUrl: 'https://example.com/src',
    permissions: ['screen', 'screenImage', 'Bad One'] };
  var files = catalogWith(ctx, { items: [entry] });
  files['https://example.com/weather.ipk'] = ipk;
  catalog.list({ kind: 'addon', refresh: true }, function (r) {
    assert.deepEqual(r.items[0].permissions, ['screen', 'screenImage'], 'shown before installing, camelCase included');
    catalog.installFromCatalog('addon', 'weather', function (r1) {
      assert.strictEqual(r1.needsPermission, true);
      catalog.installFromCatalog('addon', 'weather', function (r2) {
        assert.ok(r2.ok, r2.error);
        catalog.list({ kind: 'addon' }, function (r3) {
          assert.deepEqual(r3.items[0].permissions, ['screen']);
          done();
        });
      }, ['screen']);
    });
  });
});

test('a message from Home Assistant reaches the add-on it names, and no other', function (done) {
  var ctx = setup();
  var now = 1000000;
  addons.init({ luna: ctx.luna, installer: ctx.installer, stateDir: ctx.dir, removePollMs: 1, now: function () { return now; },
    revoked: function (id) { return ctx.revoked[id] || null; } });
  var can = { api: 3, actions: [{ id: 'goal', label: 'Goal' }], permissions: ['messages'] };
  function launches() { return ctx.calls.filter(function (c) { return /applicationManager\/launch$/.test(c.uri); }); }
  ctx.install(makeAddon({ manifest: can }), 'weather', function (r1) {
    assert.ok(r1.ok, r1.error);
    ctx.install(makeAddon({ id: 'plain', manifest: { api: 1 } }), 'plain', function (r2) {
      assert.ok(r2.ok, r2.error);
      var refused = ['', 'text', '[]', '{"id":"weather"}', '{"id":"nosuch","message":1}', '{"id":"__proto__","message":1}',
        '{"id":"plain","message":1}', '{"id":"weather","name":"Bad Name","message":1}', '{"id":"weather","action":"nope","message":1}',
        JSON.stringify({ id: 'weather', message: new Array(17000).join('x') })];
      (function next(i) {
        if (i < refused.length) {
          return addons.receive(refused[i], function (r) {
            assert.strictEqual(r.ok, false, refused[i].slice(0, 60));
            next(i + 1);
          });
        }
        assert.deepEqual(addons.readMessages('weather'), {}, 'nothing refused is kept');
        addons.receive('{"id":"weather","name":"board","message":{"lines":[1]},"minutes":10}', function (a) {
          assert.deepEqual(a, { ok: true, opened: false });
          assert.strictEqual(launches().length, 0, 'not opened unless asked');
          addons.receive('{"id":"weather","name":"goal","action":"goal","open":true,"message":"2-1"}', function (b) {
            assert.deepEqual(b, { ok: true, opened: true });
          });
          setTimeout(opened, 20);
        });
      })(0);
      function opened() {
        // The fake TV answers no power state, which is not a screen that is off.
        assert.deepEqual(launches()[0].payload, { id: 'com.tvweb.addon.weather', params: { action: 'goal', message: 'goal' } });
        assert.deepEqual(addons.readMessages('weather'), { board: { message: { lines: [1] }, at: now }, goal: { message: '2-1', at: now } });
        assert.deepEqual(addons.readMessages('plain'), {});
        assert.deepEqual(addons.readMessages('constructor'), {});
        now += 11 * 60000;
        assert.deepEqual(Object.keys(addons.readMessages('weather')), ['goal'], 'the board\'s minutes are up');
        addons.receive('{"id":"weather","name":"goal","message":null}', function (c) {
          assert.ok(c.ok);
          assert.deepEqual(addons.readMessages('weather'), {});
          for (var i = 0; i < 6; i++) addons.receive('{"id":"weather","name":"n' + i + '","message":' + i + '}', function () {});
          assert.deepEqual(Object.keys(addons.readMessages('weather')), ['n1', 'n2', 'n3', 'n4', 'n5'], 'the oldest goes');
          var before = launches().length;
          ctx.power = 'Active Standby';
          addons.receive('{"id":"weather","message":1,"open":true}', function (d) {
            assert.deepEqual(d, { ok: true, opened: false });
            assert.strictEqual(launches().length, before, 'not opened with the screen off');
            ctx.revoked.weather = { reason: 'x' };
            addons.receive('{"id":"weather","message":1}', function (e) {
              assert.strictEqual(e.ok, false, 'revoked');
              done();
            });
          });
        });
      }
    }, { title: 'Plain', permissions: [] });
  }, metaWith(['messages']));
});

/* ------------------------------------------------------------------ run */

(function next(i) {
  if (i >= tests.length) {
    console.log('ALL test-addons.js assertions passed! (' + tests.length + ' tests)\n');
    process.exit(0);
  }
  var t = tests[i];
  var timer = setTimeout(function () { console.error('TIMEOUT: ' + t[0]); process.exit(1); }, 10000);
  try {
    t[1](function () { clearTimeout(timer); next(i + 1); });
  } catch (e) {
    console.error('FAIL: ' + t[0] + '\n' + (e.stack || e));
    process.exit(1);
  }
})(0);

process.on('uncaughtException', function (e) {
  console.error('FAIL: ' + (e.stack || e));
  process.exit(1);
});
