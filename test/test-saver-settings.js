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

// 1. saver.json's list: what is left out of it, and what an option can start.
var size = { key: 'size', type: 'number', slider: true, label: 'Size', min: 1, max: 8, 'default': 3 };
assert.deepEqual(saversettings.read([size]), [
  { key: 'size', type: 'number', label: { en: 'Size' }, min: 1, max: 8, step: 1, slider: true, 'default': 3 }
]);
[
  [], {}, undefined, [null], [{ key: 'a&b', type: 'toggle', label: 'A' }], [{ key: 'a', type: 'toggle' }],
  [{ key: 't', type: 'text', label: 'T' }],
  [{ key: 'l', type: 'select', label: 'L', options: [{ value: 'a' }, { value: 'b"' }] }],
  [{ key: 'l', type: 'select', label: 'L', options: [{ value: 'a&b' }] }],
  [{ key: 'l', type: 'multiselect', label: 'L', options: [{ value: 'a' }, { value: 'b,c' }] }]
].forEach(function (list) { assert.strictEqual(saversettings.read(list), null, JSON.stringify(list)); });
assert.deepEqual(saversettings.allowed(saversettings.read([size]), { size: 4, other: 1 }), { size: 4 });
assert.deepEqual(saversettings.allowed(saversettings.read([size]), { size: 99 }), {});
assert.deepEqual(saversettings.allowed(saversettings.read([size]), undefined), {});
console.log('  \u2713 a setting that cannot be shown or written into QML is left out');

screensavers.init({
  luna: env.mockLuna,
  config: { port: 8080, allowControl: true },
  webosVersion: '4.4.3',
  saverRoots: [{ dir: FIXTURES, builtin: true }]
});

function dial() { return screensavers.screensaverList().modes.filter(function (m) { return m.id === 'dial'; })[0]; }
function values() {
  var out = {};
  dial().settings.fields.forEach(function (f) { out[f.key] = f.value; });
  return out;
}
function isChanged() { return dial().settings.fields.some(function (f) { return f.value !== f['default']; }); }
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
  assert.deepEqual(dial().settings.fields[0].group, { en: 'Colors', fi: 'Värit' });
  assert.deepEqual(values(), { metal: 'steel', accent: '#9ec9ff', size: 70, seconds: false, marks: ['12', '6'] });
  assert.strictEqual(isChanged(), false);
  assert.strictEqual(picked(), 'dial=steel');
  console.log('  ✓ the option picked gives the starting values, and its value goes in as it is');

  // 3. What is changed follows the option's value, and going back drops it.
  assert.strictEqual(set({ size: 90, seconds: true, metal: 'gold' }).ok, true);
  assert.strictEqual(picked(), 'dial=steel&metal=gold&size=90&seconds=1');
  // The same for one on screen that asks, at an address without the token.
  assert.strictEqual(screensavers.currentChoiceValue('dial'), picked());
  assert.strictEqual(/pickedUrl: "([^"]*)"/.exec(env.files[path.join(STAGE, 'qml', 'main.qml')])[1],
    'http://127.0.0.1:8080/api/screensaver/choice?saver=dial');
  assert.strictEqual(isChanged(), true);
  assert.strictEqual(set({ size: 70, metal: 'steel' }).ok, true);
  assert.strictEqual(picked(), 'dial=steel&seconds=1');
  console.log('  ✓ only what is changed follows the option\'s value');

  // A multiselect goes in with commas, empty for none, and is unchanged in any order.
  assert.strictEqual(set({ marks: ['3', '9'] }).ok, true);
  assert.strictEqual(picked(), 'dial=steel&seconds=1&marks=3,9');
  assert.strictEqual(set({ marks: [] }).ok, true);
  assert.strictEqual(picked(), 'dial=steel&seconds=1&marks=');
  assert.strictEqual(set({ marks: ['6', '12'] }).ok, true);
  assert.strictEqual(picked(), 'dial=steel&seconds=1');
  env.files[STORE] = JSON.stringify({ dial: { steel: { seconds: true, marks: ['6', '12'] } } });
  screensavers.restageScreensaver();
  assert.strictEqual(picked(), 'dial=steel&seconds=1');
  console.log('  ✓ what is ticked in a list goes in with commas between');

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
  [{ size: 200 }, { size: 92 }, { size: '90' }, { metal: '"; Qt.quit(); "' }, { accent: 'red' }, { accent: 'ffffff' },
   { accent: '#ffffff\n' }, { accent: '#fff"; ' }, { seconds: 'true' }, { marks: '3' }, { marks: ['4'] }, { marks: ['3', '3'] }, { marks: ['3"'] },
   { other: 1 }, { constructor: 1 }, [], 'x'].forEach(function (v) {
    assert.strictEqual(set(v).ok, false, JSON.stringify(v));
  });
  assert.strictEqual(picked(), 'dial=steel&seconds=1');
  env.files[STORE] = JSON.stringify({ dial: { steel: { size: 9999, metal: '"', accent: '#00ff00', marks: ['12', '"'], gone: 1 } } });
  assert.deepEqual(values(), { metal: 'steel', accent: '#00ff00', size: 70, seconds: false, marks: ['12', '6'] });
  screensavers.restageScreensaver();
  assert.strictEqual(picked(), 'dial=steel&accent=00ff00');
  env.files[STORE] = 'not json';
  assert.strictEqual(isChanged(), false);
  console.log('  ✓ a value the setting does not allow is refused, and left out of a store edited by hand');

  // 5. Kept for the option they were made for, until reset.
  assert.strictEqual(set({ size: 100 }).ok, true);
  pick('gold', function () {
    assert.deepEqual(values(), { metal: 'gold', accent: '#c9a227', size: 85, seconds: true, marks: ['12'] });
    assert.strictEqual(picked(), 'dial=gold');
    pick('steel', function () {
      assert.strictEqual(picked(), 'dial=steel&size=100');
      assert.strictEqual(set({ size: null, metal: null }).ok, true);
      assert.strictEqual(picked(), 'dial=steel');
      assert.deepEqual(JSON.parse(env.files[STORE]), {});
      console.log('  ✓ each option keeps its own changes, until they are undone');
      env.restore();
      console.log('ALL test-saver-settings.js assertions passed!\n');
    });
  });
});
