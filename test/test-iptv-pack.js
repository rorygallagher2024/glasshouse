/*
 * lib/iptv-pack.js: texts kept in a few files come back as they went in, a
 * folder of an earlier version is read too, and a damaged file is no guide
 * rather than an error.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var pack = require('../server/lib/iptv-pack');

console.log('Running test-iptv-pack.js ...');
var base = path.join(os.tmpdir(), 'iptv-pack-' + process.pid + '-' + Date.now());
fs.mkdirSync(base);
function folder(name) { var d = path.join(base, name); fs.mkdirSync(d); return d; }
function remove(p) {
  if (fs.statSync(p).isDirectory()) { fs.readdirSync(p).forEach(function (n) { remove(path.join(p, n)); }); fs.rmdirSync(p); } else fs.unlinkSync(p);
}
var long = new Array(200).join('Wiadomości ěšč – ');

var dir = folder('new'), bytes = 0, i;
var w = new pack.Writer(dir, { charge: function (n) { bytes += n; } });
for (i = 0; i < 3000; i++) { w.add('x' + i, '20261223', '[' + i + ']'); w.add('x' + i, '20261224', long + i); }
w.finish();
assert.ok(fs.readdirSync(dir).length <= pack.SHARDS, '3,000 channels are in at most 64 files');
var size = fs.readdirSync(dir).reduce(function (n, f) { return n + fs.statSync(path.join(dir, f)).size; }, 0);
assert.equal(bytes, size, 'every byte written is counted');
assert.equal(pack.read(dir, 'x17', '20261223'), '[17]');
assert.equal(pack.read(dir, 'x2999', '20261224'), long + 2999);
assert.strictEqual(pack.read(dir, 'x17', '20261225'), null);
assert.strictEqual(pack.read(dir, 'nobody', '20261223'), null);
assert.strictEqual(pack.read(dir, 'constructor', '20261223'), null);
var r = new pack.Reader(dir);
assert.equal(r.keys().length, 3000);
r.keys().forEach(function (k) { assert.equal(r.get(k)['20261224'], long + k.slice(1)); });
console.log('  ✓ what goes in comes back, from few files');

var over = folder('over');
pack.packs(dir).forEach(function (n) { fs.linkSync(path.join(dir, n), path.join(over, n)); });
w = new pack.Writer(over, { over: true });
w.add('x5', '20261223', 'newer');
w.none('x6');
w.finish();
assert.equal(pack.read(over, 'x5', '20261223'), 'newer');
assert.strictEqual(pack.read(over, 'x5', '20261224'), null, 'an older day does not show through');
assert.strictEqual(pack.read(over, 'x6', '20261223'), null);
assert.equal(pack.read(over, 'x7', '20261223'), '[7]');
assert.deepEqual(new pack.Reader(over).get('x5'), { '20261223': 'newer' });
assert.equal(pack.read(dir, 'x5', '20261223'), '[5]', 'the guide linked from is as it was');
console.log('  ✓ newer texts stand before the ones linked from the last guide');

var old = folder('old');
fs.mkdirSync(path.join(old, 'x1'));
fs.writeFileSync(path.join(old, 'x1', '20261223.json'), '[1]');
fs.writeFileSync(path.join(old, 'x2'), 'http://example.test/2');
fs.writeFileSync(path.join(old, 'x2.fallback'), 'http://example.test/2b');
assert.equal(pack.read(old, 'x1', '20261223'), '[1]');
assert.equal(pack.read(old, 'x2', ''), 'http://example.test/2');
assert.equal(pack.read(old, 'x2', 'fallback'), 'http://example.test/2b');
assert.deepEqual(new pack.Reader(old).keys().sort(), ['x1', 'x2']);
assert.deepEqual(new pack.Reader(old).get('x1'), { '20261223': '[1]' });
assert.deepEqual(pack.packs(old), []);
console.log('  ✓ a folder from an earlier version is read');

var cut = folder('cut');
fs.readdirSync(dir).forEach(function (n) { var b = fs.readFileSync(path.join(dir, n)); fs.writeFileSync(path.join(cut, n), b.slice(0, b.length - 40)); });
assert.strictEqual(pack.read(cut, 'x17', '20261223'), null);
assert.strictEqual(new pack.Reader(cut).get('x17'), null);
assert.strictEqual(pack.read(path.join(base, 'missing'), 'x17', '20261223'), null);
console.log('  ✓ a file cut short, or none, gives nothing');

var spill = new pack.Spill(path.join(base, 'spill'));
for (i = 0; i < 60000; i++) spill.add('c' + (i % 300), i + '\t' + long.slice(0, 80));
assert.ok(fs.statSync(path.join(base, 'spill')).size > 0, 'some of it waits on the storage');
for (i = 0; i < 300; i++) {
  var lines = spill.read('c' + i);
  assert.equal(lines.length, 200);
  lines.forEach(function (l, n) { assert.equal(l.split('\t')[0], String(i + n * 300)); });
}
assert.deepEqual(spill.read('nobody'), []);
spill.close();
assert.ok(!fs.existsSync(path.join(base, 'spill')));
console.log('  ✓ lines spilled to the storage come back in order');

(function () {
  var iptv = require('../server/lib/iptv');
  var state = folder('state'), root = path.join(state, 'iptv');
  var pl = 'p000001', playlist = path.join(root, pl), guide = path.join(playlist, 'guide-test');
  var schedule = path.join(guide, 'schedule');
  [root, playlist, guide, schedule].forEach(function (dir) { fs.mkdirSync(dir); });
  var now = Date.UTC(2026, 11, 25, 0, 10), start = now - 20 * 60000, end = now + 40 * 60000;
  var desc = new Array(400).join('x') + '…';
  var writer = new pack.Writer(schedule);
  writer.add('x1', '20261224', JSON.stringify([[start, end, 'Midnight news', desc]]));
  writer.add('x1', '20261225', JSON.stringify([[end, end + 60000, 'Later', 'Next bulletin']]));
  writer.add('x2', '20261225', JSON.stringify([[end, end + 60000, 'Later', 'Next bulletin']]));
  writer.finish();
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ tuner: false,
    playlists: [{ id: pl, kind: 'm3u', due: { playlist: now + 3600000, guide: now + 3600000 } }] }));
  fs.writeFileSync(path.join(playlist, 'current.json'), JSON.stringify({ guide: 'guide-test' }));
  iptv.init({ stateDir: state, nowMs: function () { return now; }, clients: function () { return []; } });
  iptv.start();
  try {
    iptv.currentProgramme(pl, 'x1', function (entry) {
      assert.deepEqual(entry, { start: start, end: end, title: 'Midnight news', desc: desc });
    });
    iptv.currentProgramme(pl, 'x2', function (entry) { assert.strictEqual(entry, null, 'future listings are excluded'); });
    iptv.currentProgramme(pl, '../x1', function (entry) { assert.strictEqual(entry, null, 'invalid keys are rejected'); });
  } finally { iptv.stop(); }
  console.log('  ✓ current programme reads the previous UTC day from the published schedule');
})();

remove(base);
console.log('ALL test-iptv-pack.js assertions passed!\n');
