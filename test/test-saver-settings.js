/**
 * test/test-saver-settings.js - A screen saver's own settings: read from its
 * saver.json, kept per option, held to their limits and put in its QML
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var child = require('child_process');
var mockEnv = require('./mocks/mock-env');

var APP = '/usr/palm/applications/com.webos.app.screensaver';
var STAGE = '/var/lib/tvweb/screensaver';
var STORE = '/var/lib/tvweb/screensaver-settings.json';
var FIXTURES = path.join(__dirname, 'fixtures', 'savers-settings');
var env = mockEnv.createMockEnv({ files: {} });
env.files['/var/lib/tvweb/screensaver-stock-type'] = 'qml';
env.files[path.join(APP, 'appinfo.json')] = '{"id":"com.webos.app.screensaver","type":"qml","main":"qml/main.qml"}';

// The staged folder over LG's, as the TV's bind mount gives it.
function mirror(names) {
  names.forEach(function (n) { env.files[path.join(APP, n)] = env.files[path.join(STAGE, n)]; });
}
child.execFile = function (file, args, opts, cb) {
  if (file === '/bin/mount') mirror(['appinfo.json', '.tvweb-screensaver', '.tvweb-choice', '.tvweb-brightness']);
  process.nextTick(function () { cb(null, '', ''); });
};
env.install();

var saversettings = require('../server/lib/saversettings');
var screensavers = require('../server/lib/screensavers');

console.log('Running test-saver-settings.js ...');

function name(v) { return typeof v === 'string' && v ? { en: v } : (v && v.en ? v : null); }
function reads(list) { return saversettings.read(list, 'x', name); }
var range = { id: 'size', type: 'range', name: 'Size', min: 1, max: 8, 'default': 3 };
function rangeWith(more) {
  var o = {}, k;
  for (k in range) o[k] = range[k];
  for (k in more) o[k] = more[k];
  return [o];
}

// 1. saver.json's list, and what is refused in it.
assert.ok(reads([range]));
[
  [], {}, [range, range], [null], rangeWith({ id: 'Size' }), rangeWith({ id: 'a&b' }), rangeWith({ name: '' }),
  rangeWith({ type: 'text' }), rangeWith({ min: 9 }), rangeWith({ 'default': 9 }), rangeWith({ 'default': '3' }),
  rangeWith({ step: 0 }), rangeWith({ step: -1 }), rangeWith({ max: 1e21 }), rangeWith({ unit: 'much too long' }), rangeWith({ group: '' }),
  [{ id: 'c', type: 'color', name: 'C', 'default': '#ffffff' }],
  [{ id: 's', type: 'switch', name: 'S', 'default': 1 }],
  [{ id: 'l', type: 'list', name: 'L', 'default': 'a', options: [] }],
  [{ id: 'l', type: 'list', name: 'L', 'default': 'b', options: [{ value: 'a', name: 'A' }] }],
  [{ id: 'l', type: 'list', name: 'L', 'default': 'a"', options: [{ value: 'a"', name: 'A' }] }]
].forEach(function (list) { assert.strictEqual(reads(list), null, JSON.stringify(list)); });
assert.strictEqual(saversettings.readStart(reads([range]), { size: 99 }), null);
assert.strictEqual(saversettings.readStart(reads([range]), { other: 1 }), null);
assert.deepEqual(saversettings.readStart(reads([range]), { size: 4 }), { size: 4 });
var tenths = reads(rangeWith({ min: 0, max: 1, step: 0.1, 'default': 0.3 }))[0];
assert.strictEqual(tenths.def, 0.3);
console.log('  ✓ a setting without an id, a name, a known type or a default it allows is refused');

screensavers.init({
  luna: env.mockLuna,
  config: { port: 8080, allowControl: true },
  webosVersion: '4.4.3',
  saverRoots: [{ dir: FIXTURES, builtin: true }]
});

function dial() { return screensavers.screensaverList().modes.filter(function (m) { return m.id === 'dial'; })[0]; }
function values() {
  var out = {};
  dial().settings.groups.forEach(function (g) { g.items.forEach(function (s) { out[s.id] = s.value; }); });
  return out;
}
function picked() { return /picked: "([^"]*)"/.exec(env.files[path.join(STAGE, 'qml', 'main.qml')])[1]; }
function set(v) {
  var got;
  screensavers.setSaverSettings('dial', v, function (r) { got = r; });
  return got;
}
function pick(choice, then) {
  screensavers.setScreensaver('dial', 100, function (r) {
    try { assert.strictEqual(r.ok, true, r.error); then(); }
    catch (e) { env.restore(); console.error(e.stack); process.exit(1); }
  }, choice);
}

pick('steel', function () {
  // 2. The option's starting values, and its value alone while none is changed.
  assert.deepEqual(dial().settings.groups.map(function (g) { return g.label; }), ['Colors', undefined]);
  assert.deepEqual(values(), { metal: 'steel', accent: '9ec9ff', size: 70, seconds: false });
  assert.strictEqual(dial().settings.changed, false);
  assert.strictEqual(picked(), 'dial=steel');
  console.log('  ✓ the option picked gives the starting values, and its value goes in as it is');

  // The page's language reaches the names and the headings.
  var say = require('../server/lib/say');
  say.init(path.join(__dirname, '..', 'server', 'assets', 'i18n'));
  var fi = JSON.parse(say.translateBody(JSON.stringify(dial().settings), 'fi'));
  assert.strictEqual(fi.groups[0].label, 'Värit');
  assert.strictEqual(fi.groups[0].items[0].options[1].label, 'Teräs');
  assert.strictEqual(fi.groups[1].items[0].label, 'Koko');

  // 3. What is changed follows the option's value, and going back drops it.
  assert.strictEqual(set({ size: 92, seconds: true, metal: 'gold' }).ok, true);
  assert.strictEqual(picked(), 'dial=steel&metal=gold&size=90&seconds=1');
  // The same for one on screen that asks, at an address without the token.
  assert.strictEqual(screensavers.currentChoiceValue('dial'), picked());
  assert.strictEqual(/pickedUrl: "([^"]*)"/.exec(env.files[path.join(STAGE, 'qml', 'main.qml')])[1],
    'http://127.0.0.1:8080/api/screensaver/choice?saver=dial');
  assert.strictEqual(dial().settings.changed, true);
  assert.strictEqual(set({ size: 70, metal: 'steel' }).ok, true);
  assert.strictEqual(picked(), 'dial=steel&seconds=1');
  console.log('  ✓ only what is changed follows the option\'s value');

  // The saver's other files are staged again only where they have changed.
  var other = path.join(STAGE, 'qml', 'preview.html'), statSync = fs.statSync, stagedAt = Infinity;
  fs.statSync = function (p) {
    return p.indexOf(STAGE) === 0 ? { mtime: { getTime: function () { return stagedAt; } } } : statSync.apply(fs, arguments);
  };
  env.files[other] = 'as staged';
  set({ size: 80 });
  assert.strictEqual(picked(), 'dial=steel&size=80&seconds=1');
  assert.strictEqual(env.files[other], 'as staged');
  stagedAt = 0;
  set({ size: 70 });
  assert.notStrictEqual(String(env.files[other]), 'as staged');
  fs.statSync = statSync;
  console.log('  ✓ a change writes the main file alone, unless the saver itself has changed');

  // 4. Nothing outside a setting's list or limits is kept.
  [{ size: 200 }, { size: '90' }, { size: null }, { metal: '"; Qt.quit(); "' }, { accent: 'red' }, { accent: '9EC9FF' },
   { accent: 'ffffff\n' }, { seconds: 'true' }, { other: 1 }, { constructor: 1 }, [], 'x'].forEach(function (v) {
    assert.strictEqual(set(v).ok, false, JSON.stringify(v));
  });
  assert.strictEqual(picked(), 'dial=steel&seconds=1');
  env.files[STORE] = JSON.stringify({ dial: { steel: { size: 9999, metal: '"', accent: '00ff00', gone: 1 } } });
  assert.deepEqual(values(), { metal: 'steel', accent: '00ff00', size: 70, seconds: false });
  screensavers.restageScreensaver();
  assert.strictEqual(picked(), 'dial=steel&accent=00ff00');
  env.files[STORE] = 'not json';
  assert.strictEqual(dial().settings.changed, false);
  console.log('  ✓ a value the setting does not allow is refused, and left out of a store edited by hand');

  // 5. Kept for the option they were made for, until reset.
  assert.strictEqual(set({ size: 100 }).ok, true);
  pick('gold', function () {
    assert.deepEqual(values(), { metal: 'gold', accent: 'c9a227', size: 85, seconds: true });
    assert.strictEqual(picked(), 'dial=gold');
    pick('steel', function () {
      assert.strictEqual(picked(), 'dial=steel&size=100');
      assert.strictEqual(set(null).ok, true);
      assert.strictEqual(picked(), 'dial=steel');
      assert.deepEqual(JSON.parse(env.files[STORE]), {});
      console.log('  ✓ each option keeps its own changes, until they are undone');
      env.restore();
      console.log('ALL test-saver-settings.js assertions passed!\n');
    });
  });
});
