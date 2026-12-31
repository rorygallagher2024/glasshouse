/*
 * A channel on several sources, shown once (server/lib/iptv.js over
 * iptv-lineup combineSame): what the pages, search and Home Assistant are
 * given for it, from saved files made up here. The rules of combining are
 * test-iptv-lineup.js's.
 */
var assert = require('assert');
var crypto = require('crypto');
var fs = require('fs');
var os = require('os');
var path = require('path');
var iptv = require('../server/lib/iptv');

console.log('Running test-iptv-same.js ...');

var dir = path.join(os.tmpdir(), 'gh-same-' + process.pid + '-' + Date.now()), PL = 'p0a1b2c3d', TV = iptv.tunerId;
var NOW = Date.UTC(2026, 11, 22, 20, 0, 0), HOUR = 3600000;
function save(rel, data) {
  var parts = ('iptv/' + rel).split('/'), at = dir;
  parts.slice(0, -1).forEach(function (p) { at = path.join(at, p); if (!fs.existsSync(at)) fs.mkdirSync(at); });
  fs.writeFileSync(path.join(at, parts[parts.length - 1]), JSON.stringify(data));
}
function tv(id, name, number) {
  return { id: id, key: 't' + crypto.createHash('sha1').update(id).digest('hex').slice(0, 14), name: name, number: number, src: 'satellite' };
}
var own = [tv('one', 'Harbour One HD', '101'), tv('two', 'Harbour Two HD', '102'), tv('three', 'Harbour Three', '103')];

fs.mkdirSync(dir);
save('config.json', { playlists: [{ id: PL, kind: 'm3u', label: 'Harbour TV', url: 'http://192.0.2.1/list.m3u' }] });
save('selection.json', { version: 2, generation: 1, sections: [
  { id: 's00000001', kind: 'group', pl: PL, group: 'UK', from: 0, except: [] },
  { id: 's00000002', kind: 'group', pl: TV, group: 'tuner', from: 0, except: [] }], tunerPlaced: true });
save('tv-channels.json', { v: 99, at: NOW, channels: own });
save(PL + '/current.json', { sel: 'sel-1', nownext: 'nn-1', selGeneration: 1 });
save(PL + '/sel-1/added.json', { channels: { x1: { name: 'Harbour One', group: 'UK' }, x2: { name: 'Harbour Two', group: 'UK' }, x3: { name: 'Films', group: 'UK' } },
  groups: { s00000001: ['x1', 'x2', 'x3'] }, missing: [] });
// The first has a programme on now; the second's guide has run out.
save(PL + '/nn-1/nownext.json', { ch: { x1: [[NOW - HOUR, NOW + HOUR, 'News']], x2: [[NOW - 9 * HOUR, NOW - 8 * HOUR, 'Over']] } });

iptv.init({ stateDir: dir, nowMs: function () { return NOW; }, launch: function () {}, tunerSupported: function () { return true; }, luna: function (uri, params, cb) { cb({ returnValue: false }); } });
iptv.start();
var lu = iptv.lineup();
if (lu.channels.length !== 6) throw new Error('the made-up channels were not read: ' + JSON.stringify(lu.channels));
var X1 = PL + ':x1', X2 = PL + ':x2', T1 = TV + ':' + own[0].key, T2 = TV + ':' + own[1].key;

function item(id) { return iptv.lineup().channels.filter(function (c) { return c.id === id; })[0]; }
function edit(body) {
  var out = null;
  iptv.setLineup(body, function (r) { out = r; });
  assert.ok(out && out.ok, body.action + ': ' + JSON.stringify(out));
}

assert.deepEqual(iptv.sameSuggestions().same.map(function (s) { return s.channels.map(function (c) { return c.id; }); }), [[T1, X1], [T2, X2]]);
assert.deepEqual(iptv.haChannels().map(function (c) { return c.id; }), [X1, X2, PL + ':x3']);
edit({ action: 'combine', sets: [[T1, X1], [T2, X2]] });
console.log('  ✓ channels of one name on the TV and a playlist are offered as one');

var one = item(T1);
assert.equal(iptv.lineup().channels.length, 4);
assert.deepEqual(one.sources, [{ id: T1, name: 'Harbour One HD', tuner: 'satellite' }, { id: X1, name: 'Harbour One', label: 'Harbour TV' }]);
assert.equal(one.rec, X1, 'recorded from the playlist, as the TV’s own has no stream');
assert.equal(one.epg, undefined, 'the TV’s own listings are its own');
assert.deepEqual(iptv.haChannels().map(function (c) { return c.id + ' ' + c.name; }), [PL + ':x3 Films', X1 + ' Harbour One HD', X2 + ' Harbour Two HD'], 'still offered to Home Assistant');
assert.equal(iptv.sameSuggestions().same.length, 0);
console.log('  ✓ the entry names its sources, and is still recorded and offered to Home Assistant');

edit({ action: 'source', id: T1, use: X1 });
edit({ action: 'source', id: T2, use: X2 });
assert.equal(item(X1).number, '101');
assert.equal(item(X1).epg, undefined, 'its own guide has something on');
assert.deepEqual(item(X2).epg, { pl: TV, key: own[1].key, tuner: true }, 'its own guide has run out: the TV’s listings');
assert.equal(item(X2).rec, undefined);
assert.equal(iptv.nowNext().guide[X1][0].title, 'News');
console.log('  ✓ a source without a guide shows another’s listings');

edit({ action: 'undo' });
edit({ action: 'undo' });
edit({ action: 'undo' });
assert.equal(iptv.lineup().channels.length, 6, 'Undo takes it all back');
console.log('  ✓ Undo takes back a choice of source and the combining');

console.log('ALL test-iptv-same.js assertions passed!');
process.exit(0);
