/**
 * test/test-remotekeys-addons.js - A remote key can open an add-on, or one of
 * the actions its addon.json declares: the filter launches the add-on's app
 * with { action } as its parameters. A key set to an add-on since removed or
 * revoked is left to LG and reads as not set, and acts again once it is back.
 *
 * Strict ES5: runs on node 0.12.
 */
require('./fake-clock').install();
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var vm = require('vm');
var rk = require('../server/lib/remotekeys');

console.log('Running test-remotekeys-addons.js ...');

var dir = path.join(os.tmpdir(), 'tvweb-remotekeys-addons-' + process.pid);
var stateDir = path.join(dir, 'state');
var filtersDir = path.join(dir, 'KeyFilters');
fs.mkdirSync(dir);
fs.mkdirSync(stateDir);
fs.mkdirSync(filtersDir);
fs.writeFileSync(path.join(filtersDir, 'systemUi.js'), 'case Qt.Key_Super_L: case WebOS.Key_webOS_Yellow: case WebOS.Key_webOS_Blue:');
fs.writeFileSync(path.join(filtersDir, 'appLaunch.js'), 'case WebOS.Key_webOS_Netflix: case WebOS.Key_webOS_Amazon:');

var FILTER = path.join(stateDir, 'remotekeys-filter.js');
var MAP = path.join(stateDir, 'remotekeys.json');
var APPS = [
  { id: 'netflix', title: 'Netflix', visible: true },
  // An add-on's app has a tile like any other, but is offered as an add-on.
  { id: 'com.tvweb.addon.weather', title: 'Weather', visible: true }
];

// What lib/addons lists: one add-on with two actions.
var addon = {
  id: 'weather', app: 'com.tvweb.addon.weather', title: 'Weather', revoked: false,
  actions: [{ id: 'compact', label: { en: 'Compact view', fr: 'Vue compacte' } }, { id: 'radar', label: { en: 'Radar' } }]
};
var installed = [addon];
var addons = { list: function () { return installed.slice(); } };

var tv = { chain: [], keys: undefined };
function luna(uri, params, cb) {
  var r = { returnValue: true };
  if (uri === 'com.webos.service.config/getConfigs') {
    r.configs = {};
    r.configs[rk.CONFIG_KEY] = tv.chain.slice();
  } else if (uri === 'com.webos.service.config/setConfigs') {
    if (params.configs[rk.CONFIG_KEY]) tv.chain = params.configs[rk.CONFIG_KEY].slice();
    if (params.configs[rk.MAP_KEY]) tv.keys = JSON.parse(JSON.stringify(params.configs[rk.MAP_KEY]));
  } else if (uri === 'com.webos.applicationManager/listApps') {
    r.apps = APPS;
  } else if (uri === 'com.webos.applicationManager/getAppInfo') {
    r.returnValue = false;
  }
  process.nextTick(function () { cb(r); });
}
rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, addons: addons });

// Runs the written filter as the compositor would, with the keys configd holds.
function loadFilter() {
  var launched = [];
  var subscribed = null;
  var ctx = {
    genericTimer: { set: function () { return 1; } },
    WebOS: { Key_webOS_Netflix: 1001, Key_webOS_Amazon: 1002, Key_webOS_Yellow: 1003, Key_webOS_Blue: 1004 },
    Qt: { Key_Super_L: 2001 },
    KeyPolicy: { NextPolicy: 'next', Accepted: 'accepted', NotAccepted: 'notAccepted' },
    lunaCall: {
      appId: 'com.webos.surfacemanager',
      subscribe: function (service, method, payload, cb) {
        if (method !== '/getConfigs' || JSON.parse(payload).configNames[0] !== rk.MAP_KEY) return;
        subscribed = cb;
      },
      send: function (service, method, payload, cb) { if (cb) cb(JSON.stringify({ returnValue: true })); }
    },
    applicationManager: { launch: function (id, params) { launched.push({ id: id, params: params }); } },
    console: { info: function () {}, warn: function () {} }
  };
  vm.runInNewContext(fs.readFileSync(FILTER, 'utf8') + '\nthis.handler = ' + rk.HANDLER + '; this.init = init;', ctx);
  ctx.init();
  var configs = {};
  configs[rk.MAP_KEY] = tv.keys;
  subscribed(JSON.stringify({ returnValue: true, configs: configs }));
  return { handle: ctx.handler, launched: launched };
}

var steps = [];
function step(fn) { steps.push(fn); }
function run(i) {
  if (i >= steps.length) return done();
  try {
    steps[i](function () { run(i + 1); });
  } catch (e) {
    console.error('  ✗ ' + e.message);
    process.exit(1);
  }
}
function guard(fn) {
  return function (arg) {
    try { fn(arg); } catch (e) { console.error('  ✗ ' + e.message); process.exit(1); }
  };
}
function keyOf(r, name) { return r.keys.filter(function (k) { return k.key === name; })[0]; }

step(function (next) {
  rk.getRemoteKeys(guard(function (r) {
    var mine = r.choices.filter(function (c) { return c.kind === 'addon'; });
    assert.deepEqual(mine.map(function (c) { return c.id; }), ['addon:weather', 'addon:weather:compact', 'addon:weather:radar']);
    assert.strictEqual(mine[0].title, 'Weather');
    assert.strictEqual(mine[0].app, 'com.tvweb.addon.weather');
    assert.strictEqual(mine[1].title, 'Weather: Compact view');
    assert.deepEqual(mine[1].label, { en: 'Compact view', fr: 'Vue compacte' }, 'the action\'s label in every language it gives');
    assert.ok(!r.choices.some(function (c) { return c.id === 'com.tvweb.addon.weather'; }), 'the add-on\'s app is not offered as a plain app');
    console.log('  ✓ each installed add-on is offered, and each of its actions, but not its app on its own');
    next();
  }));
});

step(function (next) {
  rk.setRemoteKey('yellow', 'open', 'addon:weather:compact', guard(function (s1) {
    assert.ok(s1.ok, s1.error);
    rk.setRemoteKey('blue', 'open', 'addon:weather', guard(function (s2) {
      assert.ok(s2.ok, s2.error);
      assert.deepEqual(tv.keys.keys, { yellow: 'addon:weather:compact', blue: 'addon:weather' });
      var f = loadFilter();
      assert.strictEqual(f.handle(1003, true, false), 'accepted');
      assert.strictEqual(f.handle(1003, true, true), 'accepted');
      assert.strictEqual(f.handle(1003, false, false), 'accepted');
      assert.strictEqual(f.handle(1004, true, false), 'accepted');
      assert.deepEqual(f.launched, [
        { id: 'com.tvweb.addon.weather', params: '{"action":"compact"}' },
        { id: 'com.tvweb.addon.weather', params: '{}' }
      ]);
      rk.getRemoteKeys(guard(function (r) {
        var yellow = keyOf(r, 'yellow');
        assert.strictEqual(yellow.action, 'open');
        assert.strictEqual(yellow.id, 'addon:weather:compact');
        assert.strictEqual(yellow.opens, 'Weather: Compact view');
        console.log('  ✓ a key set to an add-on opens its app once per press, with the action as its parameters where one is chosen');
        next();
      }));
    }));
  }));
});

step(function (next) {
  rk.setRemoteKey('netflix', 'open', 'addon:weather:map', guard(function (s1) {
    assert.strictEqual(s1.ok, false, 'an action the add-on does not declare');
    assert.strictEqual(s1.error, 'That add-on does not have that action');
    rk.setRemoteKey('netflix', 'open', 'addon:clock', guard(function (s2) {
      assert.strictEqual(s2.ok, false, 'an add-on not installed');
      assert.strictEqual(s2.error, 'That add-on is not on this TV');
      rk.setRemoteKey('netflix', 'open', 'com.tvweb.addon.weather', guard(function (s3) {
        assert.strictEqual(s3.ok, false, 'its app on its own');
        assert.deepEqual(JSON.parse(fs.readFileSync(MAP, 'utf8')).keys, { yellow: 'addon:weather:compact', blue: 'addon:weather' });
        console.log('  ✓ an add-on not installed, an action it lacks, or its app on its own is refused and changes nothing');
        next();
      }));
    }));
  }));
});

step(function (next) {
  rk.availabilityChanged();
  addon.revoked = true;
  rk.availabilityChanged();
  setImmediate(guard(function () {
    setImmediate(guard(function () {
      assert.deepEqual(tv.keys.keys, {}, 'a revoked add-on\'s keys are left to LG');
      assert.deepEqual(JSON.parse(fs.readFileSync(MAP, 'utf8')).keys, { yellow: 'addon:weather:compact', blue: 'addon:weather' }, 'the choice stays saved');
      rk.getRemoteKeys(guard(function (r) {
        assert.strictEqual(keyOf(r, 'yellow').action, 'lg');
        assert.strictEqual(keyOf(r, 'yellow').id, '');
        assert.ok(!r.choices.some(function (c) { return c.kind === 'addon'; }), 'a revoked add-on is not offered');
        rk.setRemoteKey('netflix', 'open', 'addon:weather', guard(function (s) {
          assert.strictEqual(s.ok, false, 'nor can a key be set to it');
          console.log('  ✓ a revoked add-on is not offered, and a key set to it is left to LG and reads as not set');
          next();
        }));
      }));
    }));
  }));
});

step(function (next) {
  addon.revoked = false;
  rk.availabilityChanged();
  setImmediate(guard(function () {
    setImmediate(guard(function () {
      assert.deepEqual(tv.keys.keys, { yellow: 'addon:weather:compact', blue: 'addon:weather' }, 'back once it can be opened again');
      installed = [];
      rk.availabilityChanged();
      setImmediate(guard(function () {
        setImmediate(guard(function () {
          assert.deepEqual(tv.keys.keys, {}, 'a removed add-on\'s keys are left to LG');
          rk.getRemoteKeys(guard(function (r) {
            assert.strictEqual(keyOf(r, 'blue').action, 'lg');
            assert.strictEqual(keyOf(r, 'blue').opens, '');
            console.log('  ✓ a removed add-on\'s keys read as not set, and act again once it is back');
            next();
          }));
        }));
      }));
    }));
  }));
});

function done() {
  [filtersDir, stateDir].forEach(function (d) {
    fs.readdirSync(d).forEach(function (f) { fs.unlinkSync(path.join(d, f)); });
    fs.rmdirSync(d);
  });
  fs.rmdirSync(dir);
  console.log('test-remotekeys-addons.js passed');
  process.exit(0);
}

run(0);
