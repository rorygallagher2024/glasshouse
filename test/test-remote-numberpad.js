// A webOS 6 TV with number keys and existing Home and OK assignments.
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var vm = require('vm');
var rk = require('../server/lib/remotekeys');
var backup = require('../server/lib/backup');
var parts = require('../server/lib/backup-parts');
var dir = path.join(os.tmpdir(), 'tvweb-numberpad-' + process.pid);
fs.mkdirSync(dir);
var filters = path.join(dir, 'KeyFilters');
fs.mkdirSync(filters);
var numbers = path.join(filters, 'systemUi.js');
fs.writeFileSync(numbers, 'Qt.Key_1');
var file = path.join(dir, 'remotekeys.json');
fs.writeFileSync(file, JSON.stringify({ keys: { num5: 'media:ok' }, home: 'com.tvweb.home' }));
var configs = {}, refuse = false, sent = [];
configs[rk.CONFIG_KEY] = [];
function luna(uri, params, cb) {
  if (params.configs) {
    if (refuse) { refuse = false; return cb({ returnValue: false }); }
    Object.keys(params.configs).forEach(function (k) { configs[k] = params.configs[k]; });
  }
  cb({ configs: configs, apps: [{ id: 'netflix', title: 'Netflix' }], returnValue: true });
}
var options = { luna: luna, stateDir: dir, filtersDir: filters, webosVersion: '6.5.3' };
function call(method, args, ok) {
  var result;
  method.apply(rk, args.concat(function (r) { result = r; }));
  assert.strictEqual(result.ok, ok !== false, result.error);
  return result;
}
function state() { return call(rk.getRemoteKeys, []); }
function assign(key, target, ok) {
  call(rk.setRemoteKey, [key, target === null ? 'lg' : target ? 'open' : 'nothing', target || ''], ok);
}
function toggle(on, confirmed, ok) { return call(rk.setNumberPad, [on, confirmed], ok); }

function test() {
  rk.init(options);
  var initial = state().numberPad;
  assert.deepEqual(initial, { on: false, assigned: { num5: { press: 'media:ok', hold: '' } } });
  toggle('true', initial.assigned, false);
  toggle(true, undefined, false);
  var channel = { keys: [{ key: 4, id: 'com.webos.app.livetv', channel: '101', title: 'Live TV, channel 101' }] };
  rk.setNumberPad(true, { num4: { quickAccess: 'com.webos.app.livetv', channel: '102' }, num5: initial.assigned.num5 },
    function (r) { assert.strictEqual(r.ok, false, 'confirm the exact channel'); }, channel);
  var quick = { keys: [{ key: 4, id: 'netflix', title: 'Netflix' }] };
  rk.setNumberPad(true, initial.assigned, function (r) { assert.strictEqual(r.ok, false, 'a new Quick Access job needs confirmation'); }, quick);
  rk.setNumberPad(true, { num4: { quickAccess: 'netflix', channel: '' }, num5: initial.assigned.num5 },
    function (r) { assert.strictEqual(r.ok, true); }, quick);
  toggle(false);
  refuse = true;
  toggle(true, initial.assigned, false);
  assert.strictEqual(state().numberPad.on, false, 'rollback on a refused write');
  toggle(true, initial.assigned);
  assert.strictEqual(state().numberPad.on, true);
  assert.strictEqual(configs[rk.MAP_KEY].home, 'com.tvweb.home');
  assert.deepEqual(configs[rk.MAP_KEY].keys, {
    num2: 'media:up', num6: 'media:right', num8: 'media:down', num4: 'media:left', num5: 'media:ok'
  });
  var ctx = {
    Qt: { Key_Super_L: 999, Key_1: 49, Key_2: 50, Key_4: 52, Key_5: 53, Key_6: 54, Key_8: 56, Key_Up: 100 },
    console: { info: function () {}, warn: function () {} },
    KeyPolicy: { Accepted: 1, NextPolicy: 0 },
    lunaCall: { send: function (service, method, data) { sent.push(JSON.parse(data).keyCode); } }
  };
  vm.runInNewContext(fs.readFileSync(path.join(dir, 'remotekeys-filter.js'), 'utf8'), ctx);
  ctx.glasshouseKeysChanged({ configs: configs });
  [50, 54, 56, 52, 53].forEach(function (key) {
    assert.strictEqual(ctx[rk.HANDLER](key, true, false), 1);
    assert.strictEqual(ctx[rk.HANDLER](key, false, false), 1);
  });
  assert.strictEqual(ctx[rk.HANDLER](49, true, false), 0);
  assert.strictEqual(ctx[rk.HANDLER](100, true, false), 0);
  ctx[rk.HANDLER](50, true, true);
  ctx[rk.HANDLER](53, true, true);
  assert.deepEqual(sent, [103, 106, 108, 105, 28, 103]);
  rk.init(options);
  assert.strictEqual(state().numberPad.on, true, 'the switch survives a restart');
  refuse = true;
  toggle(false, null, false);
  assert.strictEqual(state().numberPad.on, true, 'rollback on a refused reset');
  toggle(false);
  assert.deepEqual(configs[rk.MAP_KEY].keys, { num5: 'media:ok' });
  assert.strictEqual(configs[rk.MAP_KEY].home, 'com.tvweb.home');

  assign('num2', 'media:up');
  assign('num4', '');
  assign('num6', 'netflix');
  var stale = state().numberPad.assigned;
  rk.setRemoteKey('num6', 'open', 'media:pause', function (r) { assert.ok(r.ok); }, true);
  toggle(true, stale, false);
  assert.strictEqual(rk.keyAction('num6'), 'netflix');
  var previous = state().numberPad.assigned;
  assert.deepEqual(previous, {
    num2: { press: 'media:up', hold: '' }, num4: { press: '', hold: '' },
    num5: { press: 'media:ok', hold: '' }, num6: { press: 'netflix', hold: 'media:pause' }
  });
  toggle(true, previous);
  assert.strictEqual(configs[rk.MAP_KEY].holds, undefined);
  assign('num4', 'netflix', false);
  rk.setRemoteKey('num5', 'open', 'media:pause', function (r) { assert.ok(!r.ok); }, true);
  assign('num1', 'media:left');
  assert.strictEqual(rk.keyAction('num6'), 'media:right');
  rk.getRemoteKeys(function (r) {
    var six = r.keys.filter(function (k) { return k.key === 'num6'; })[0];
    assert.strictEqual(six.id, 'netflix');
    assert.strictEqual(six.hold.id, 'media:pause');
  }, null, true);
  toggle(true, {});
  rk.init(options);
  toggle(false);
  assert.deepEqual(state().numberPad.assigned, previous);
  assert.deepEqual(configs[rk.MAP_KEY].keys, { num1: 'media:left', num2: 'media:up', num4: '', num5: 'media:ok', num6: 'netflix' });
  assert.deepEqual(configs[rk.MAP_KEY].holds, { num6: 'media:pause' });
  // Back up the owner's choices, change all five, then restore under the switch.
  parts.init({ remoteKeys: rk });
  backup.init({ config: {}, lgSettings: { collect: function (_, cb) { cb({ ok: true, rows: [] }); } },
    parts: { PARTS: parts.PARTS.filter(function (p) { return p.id === 'remoteKeys' || p.id === 'remoteHolds'; }) } });
  var saved, restored;
  backup.create(function (b) { saved = JSON.parse(JSON.stringify(b)); });
  ['num2', 'num4', 'num5', 'num6', 'num8'].forEach(function (key) { assign(key, 'media:play'); });
  rk.setRemoteKey('num6', 'lg', '', function (r) { assert.ok(r.ok); }, true);
  rk.setRemoteKey('num5', 'open', 'media:pause', function (r) { assert.ok(r.ok); }, true);
  toggle(true, state().numberPad.assigned);
  var active = configs[rk.MAP_KEY];
  backup.restore(saved, function (r) { restored = r; });
  assert.deepEqual(restored.lg.failed, []);
  assert.deepEqual(restored.lg.skipped, []);
  assert.deepEqual(restored.lg.applied, ['remoteKeys', 'remoteHolds']);
  assert.strictEqual(state().numberPad.on, true);
  assert.deepEqual(configs[rk.MAP_KEY], active, 'navigation stays in effect');
  assign('num2', 'netflix', false);
  var again;
  backup.create(function (b) { again = b; });
  assert.deepEqual(again.settings, saved.settings);
  saved.settings.remoteKeys.num6 = 'missing.app';
  backup.restore(saved, function (r) { restored = r; });
  assert.deepEqual(restored.lg.failed, [{ id: 'remoteKeys', error: 'num6' }], 'restore still validates targets');
  toggle(false);
  assert.deepEqual(state().numberPad.assigned, previous);
  assert.deepEqual(configs[rk.MAP_KEY].holds, { num6: 'media:pause' });
  assert.strictEqual(configs[rk.MAP_KEY].keys.num8, undefined);

  toggle(true, previous);
  call(rk.resetKeys, []);
  assert.deepEqual(state().numberPad, { on: false, assigned: {} });
  assert.deepEqual(configs[rk.MAP_KEY].keys, {});
  fs.unlinkSync(file);
  toggle(true, {});
  assert.strictEqual(rk.keyAction('num5'), 'media:ok');
  toggle(false);
  assert.strictEqual(fs.existsSync(file), false, 'no file kept when nothing else was set');
  fs.unlinkSync(numbers);
  rk.init(options);
  toggle(true, {}, false);
}
try {
  test();
  console.log('test-remote-numberpad.js passed');
} finally {
  if (fs.existsSync(numbers)) fs.unlinkSync(numbers);
  fs.rmdirSync(filters);
  fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
  fs.rmdirSync(dir);
}
