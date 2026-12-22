/*
 * The IPTV lineup's rules (server/lib/iptv-lineup.js): sections,
 * numbering, favourites, renames and hidden groups, over published
 * documents made up here.
 */
var assert = require('assert');
var lineup = require('../server/lib/iptv-lineup');

console.log('Running test-iptv-lineup.js ...');

var PL = 'p0a1b2c3d', OTHER = 'p9f8e7d6c';

// A select job's published document: each group section's keys and the channels it found.
function added(groups) {
  var doc = { channels: {}, groups: {}, missing: [] };
  Object.keys(groups).forEach(function (sid) {
    doc.groups[sid] = groups[sid].map(function (k) { return k; });
    groups[sid].forEach(function (k) { doc.channels[k] = { name: 'Channel ' + k, group: 'G ' + sid }; });
  });
  return doc;
}

function ctxFor(sel, docs) {
  var ctx = {
    added: function (pl) { return docs[pl] || null; },
    hasPlaylist: function (pl) { return pl === PL || pl === OTHER; },
    selCurrent: function (pl) { return !!docs[pl]; },
    lineup: function () { return lineup.compute(sel, ctx); }
  };
  return ctx;
}

function test(name, fn) { fn(); console.log('  ✓ ' + name); }

test('a version 1 selection becomes one pick section, every channel a favourite', function () {
  var sel = lineup.normalise({ generation: 4, channels: [{ pl: PL, key: 'x1', name: 'One', group: 'G' }, { pl: PL, key: 'x2', name: 'Two', group: 'G' }] });
  assert.equal(sel.version, 2);
  assert.equal(sel.sections.length, 1);
  assert.equal(sel.sections[0].kind, 'pick');
  assert.deepEqual(sel.favourites.map(function (c) { return c.key; }), ['x1', 'x2']);
  assert.equal(sel.generation, 4);
});

test('numbers run through the sections; a start number already passed moves on and is flagged', function () {
  var sel = lineup.normalise({ version: 2, sections: [
    { id: 's00000001', kind: 'group', pl: PL, group: 'A', from: 0, except: [] },
    { id: 's00000002', kind: 'group', pl: PL, group: 'B', from: 401, except: [] },
    { id: 's00000003', kind: 'group', pl: PL, group: 'C', from: 402, except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1', 'x2'], s00000002: ['x3', 'x4'], s00000003: ['x5'] });
  var lu = lineup.compute(sel, ctxFor(sel, docs));
  assert.deepEqual(lu.channels.map(function (c) { return c.number; }), [1, 2, 401, 402, 403]);
  assert.equal(lu.sections[2].clash, true);
  assert.equal(lu.sections[1].end, 402);
});

test('a channel in two sections is numbered once, in the first', function () {
  var sel = lineup.normalise({ version: 2, sections: [
    { id: 's00000001', kind: 'pick', channels: [{ pl: PL, key: 'x3', name: 'Three' }] },
    { id: 's00000002', kind: 'group', pl: PL, group: 'B', except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000002: ['x3', 'x4'] });
  var lu = lineup.compute(sel, ctxFor(sel, docs));
  assert.deepEqual(lu.channels.map(function (c) { return c.id; }), [PL + ':x3', PL + ':x4']);
  assert.equal(lu.byId[PL + ':x3'].sid, 's00000001');
});

test('removing a channel a pick carries ahead of its group takes it out of both', function () {
  var sel = lineup.normalise({ version: 2, sections: [
    { id: 's00000001', kind: 'pick', channels: [{ pl: PL, key: 'x3' }] },
    { id: 's00000002', kind: 'group', pl: PL, group: 'B', except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000002: ['x3', 'x4'] });
  var ctx = ctxFor(sel, docs);
  assert.equal(lineup.apply(sel, { action: 'remove', ids: [PL + ':x3'] }, ctx).ok, true);
  var lu = lineup.compute(sel, ctx);
  assert.deepEqual(lu.channels.map(function (c) { return c.key; }), ['x4']);
  assert.equal(sel.sections.length, 1, 'the empty pick section goes');
  assert.deepEqual(sel.sections[0].except, ['x3']);
  // Added again, it comes back into its group rather than a pick.
  lineup.apply(sel, { action: 'add', channels: [{ pl: PL, key: 'x3', name: 'Three', group: 'B' }] }, ctx);
  assert.deepEqual(sel.sections[0].except, []);
  assert.equal(sel.sections.length, 1);
});

test('the row holds 60 favourites, and a channel must be in the lineup to be starred', function () {
  var keys = [];
  for (var i = 0; i < 61; i++) keys.push('x' + (100 + i));
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000001: keys });
  var ctx = ctxFor(sel, docs);
  for (i = 0; i < 60; i++) assert.equal(lineup.apply(sel, { action: 'star', id: PL + ':' + keys[i] }, ctx).ok, true);
  var r = lineup.apply(sel, { action: 'star', id: PL + ':' + keys[60] }, ctx);
  assert.deepEqual([r.ok, r.error], [false, 'full']);
  r = lineup.apply(sel, { action: 'star', id: OTHER + ':x1' }, ctx);
  assert.deepEqual([r.ok, r.error], [false, 'not-in-lineup']);
});

test('removing a section unstars its channels, unless another section carries them', function () {
  var sel = lineup.normalise({ version: 2, sections: [
    { id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] },
    { id: 's00000002', kind: 'pick', channels: [{ pl: PL, key: 'x1' }] }],
    favourites: [{ pl: PL, key: 'x1' }, { pl: PL, key: 'x2' }] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1', 'x2'] });
  var ctx = ctxFor(sel, docs);
  lineup.apply(sel, { action: 'remove-section', section: 's00000001' }, ctx);
  assert.deepEqual(sel.favourites.map(function (c) { return c.key; }), ['x1']);
});

test('a rename shows everywhere, and an empty name gives the provider’s back', function () {
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1'] });
  var ctx = ctxFor(sel, docs);
  lineup.apply(sel, { action: 'rename', id: PL + ':x1', name: '  BBC One London  ' }, ctx);
  var c = lineup.compute(sel, ctx).channels[0];
  assert.deepEqual([c.name, c.provName, c.renamed], ['BBC One London', 'Channel x1', true]);
  lineup.apply(sel, { action: 'rename', id: PL + ':x1', name: '' }, ctx);
  assert.equal(lineup.compute(sel, ctx).channels[0].name, 'Channel x1');
});

test('many renames are one edit, and a refused one changes nothing', function () {
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1', 'x2'] });
  var ctx = ctxFor(sel, docs), names = {};
  function shown() { return lineup.compute(sel, ctx).channels.map(function (c) { return c.name; }); }
  names[PL + ':x1'] = 'One'; names[PL + ':x2'] = ' Two ';
  var r = lineup.apply(sel, { action: 'rename-many', names: names }, ctx);
  assert.ok(r.ok && r.changed && !r.composition, 'nothing for the TV to read again');
  assert.deepEqual(shown(), ['One', 'Two']);
  assert.equal(lineup.apply(sel, { action: 'rename-many', names: { 'nonsense': 'x' } }, ctx).ok, false);
  var half = {};
  half[PL + ':x1'] = 'Changed'; half.nonsense = 'x';
  assert.equal(lineup.apply(sel, { action: 'rename-many', names: half }, ctx).ok, false);
  assert.equal(lineup.apply(sel, { action: 'rename-many', names: {} }, ctx).ok, false);
  assert.equal(lineup.apply(sel, { action: 'rename-many', names: ['x'] }, ctx).ok, false);
  assert.deepEqual(shown(), ['One', 'Two']);
  names[PL + ':x1'] = '';
  lineup.apply(sel, { action: 'rename-many', names: names }, ctx);
  assert.deepEqual(shown(), ['Channel x1', 'Two']);
});

test('the lineup stops at 4,000 channels and says it was cut', function () {
  var keys = [];
  for (var i = 0; i < 4100; i++) keys.push('x' + (1000 + i));
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000001: keys });
  var lu = lineup.compute(sel, ctxFor(sel, docs));
  assert.equal(lu.channels.length, 4000);
  assert.equal(lu.cut, true);
  assert.equal(lu.sections[0].cut, 'lineup');
});

test('worker groupsCut distinguishes group cap from lineup cap and propagates lu.cut', function () {
  var sel = lineup.normalise({ version: 2, sections: [
    { id: 's00000001', kind: 'group', pl: PL, group: 'Big', except: [] },
    { id: 's00000002', kind: 'group', pl: PL, group: 'Overflow', except: [] }
  ] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1', 'x2'], s00000002: [] });
  docs[PL].groupsCut = { s00000001: 'group', s00000002: 'lineup' };
  docs[PL].lineupCut = true;
  var lu = lineup.compute(sel, ctxFor(sel, docs));
  assert.equal(lu.cut, true);
  assert.equal(lu.sections[0].cut, 'group');
  assert.equal(lu.sections[1].cut, 'lineup');
  // Legacy boolean groupsCut still maps to 'group' without falsely flagging lineup cut.
  docs[PL].groupsCut = { s00000001: true };
  docs[PL].lineupCut = false;
  var luLegacy = lineup.compute(sel, ctxFor(sel, docs));
  assert.equal(luLegacy.cut, false);
  assert.equal(luLegacy.sections[0].cut, 'group');
  assert.equal(luLegacy.sections[1].cut, undefined);
});

test('a moved key follows into picks, favourites and names', function () {
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'pick', channels: [{ pl: PL, key: 'm1' }] }],
    favourites: [{ pl: PL, key: 'm1' }], names: { 'p0a1b2c3d:m1': 'Mine' } });
  assert.equal(lineup.applyRematch(sel, PL, { m1: 'm9' }), true);
  assert.equal(sel.sections[0].channels[0].key, 'm9');
  assert.equal(sel.favourites[0].key, 'm9');
  assert.equal(sel.names[PL + ':m9'], 'Mine');
});

test('malformed entries are dropped, not the selection', function () {
  var sel = lineup.normalise({ version: 2, sections: [{ id: 'bad', kind: 'pick' }, { id: 's00000001', kind: 'group', pl: 'nope', group: 'A' },
    { id: 's00000002', kind: 'pick', channels: [{ pl: PL, key: 'x1' }, { pl: PL, key: '../x' }] }], names: { bad: 'x' } });
  assert.equal(sel.sections.length, 1);
  assert.equal(sel.sections[0].channels.length, 1);
  assert.deepEqual(sel.names, {});
});

test('several groups are added in one edit, in order, and several sections removed in one', function () {
  var sel = lineup.normalise({ version: 2, sections: [] });
  var ctx = ctxFor(sel, {});
  var r = lineup.apply(sel, { action: 'add-group', pl: PL, groups: ['A', 'B', 'C'] }, ctx);
  assert.equal(r.ok, true);
  assert.deepEqual(sel.sections.map(function (s) { return s.group; }), ['A', 'B', 'C']);
  assert.equal(r.section, sel.sections[0].id);
  // Adding one already there brings back what was taken out of it, and adds no second section.
  sel.sections[1].except = ['x9'];
  lineup.apply(sel, { action: 'add-group', pl: PL, groups: ['B', 'D'] }, ctx);
  assert.deepEqual(sel.sections.map(function (s) { return s.group; }), ['A', 'B', 'C', 'D']);
  assert.deepEqual(sel.sections[1].except, []);
  lineup.apply(sel, { action: 'remove-section', sections: [sel.sections[0].id, sel.sections[2].id] }, ctx);
  assert.deepEqual(sel.sections.map(function (s) { return s.group; }), ['B', 'D']);
});

test('stars for several channels stop when the row is full, and say how many were starred', function () {
  var keys = [];
  for (var i = 0; i < 70; i++) keys.push('x' + (100 + i));
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000001: keys });
  var ctx = ctxFor(sel, docs);
  var r = lineup.apply(sel, { action: 'star', ids: keys.map(function (k) { return PL + ':' + k; }) }, ctx);
  assert.deepEqual([r.ok, r.starred, r.full], [true, 60, true]);
  r = lineup.apply(sel, { action: 'star', ids: [PL + ':x100', PL + ':x101'], on: false }, ctx);
  assert.equal(sel.favourites.length, 58);
});

test('channels moved into a new section leave their group, keep their stars, and are numbered there', function () {
  var sel = lineup.normalise({ version: 2, sections: [
    { id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] },
    { id: 's00000002', kind: 'pick', channels: [{ pl: PL, key: 'x9' }] }], favourites: [{ pl: PL, key: 'x2' }] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1', 'x2', 'x3'] });
  var ctx = ctxFor(sel, docs);
  var r = lineup.apply(sel, { action: 'move', ids: [PL + ':x2', PL + ':x9'], section: 'new', name: 'Mine', at: 0 }, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.composition, true);
  assert.equal(sel.sections.length, 2, 'the emptied pick section goes');
  assert.equal(sel.sections[0].name, 'Mine');
  assert.deepEqual(sel.sections[1].except, ['x2']);
  var lu = lineup.compute(sel, ctx);
  assert.deepEqual(lu.channels.map(function (c) { return c.key + '@' + c.number; }), ['x2@1', 'x9@2', 'x1@3', 'x3@4']);
  assert.equal(lu.byId[PL + ':x2'].fav, true);
  // Into a section that is not picked channels: refused.
  r = lineup.apply(sel, { action: 'move', ids: [PL + ':x1'], section: 's00000001' }, ctx);
  assert.deepEqual([r.ok, r.error], [false, 'section']);
});

test('channels can be added into a new section of their own, at the end', function () {
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'pick', channels: [{ pl: PL, key: 'x1' }] }] });
  var ctx = ctxFor(sel, {});
  var r = lineup.apply(sel, { action: 'add', section: 'new', name: 'Films', channels: [{ pl: PL, key: 'f1' }, { pl: PL, key: 'f2' }] }, ctx);
  assert.equal(r.ok, true);
  assert.equal(sel.sections.length, 2);
  assert.equal(sel.sections[1].name, 'Films');
  assert.equal(r.section, sel.sections[1].id);
  assert.deepEqual(sel.sections[1].channels.map(function (c) { return c.key; }), ['f1', 'f2']);
});

test('a channel taken out of its group and added to a section named goes there, staying out of the group', function () {
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'group', pl: PL, group: 'A', except: ['x2'] }] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1', 'x2'] });
  var ctx = ctxFor(sel, docs);
  var r = lineup.apply(sel, { action: 'add', section: 'new', name: 'Mine', channels: [{ pl: PL, key: 'x2' }] }, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.section, sel.sections[1].id);
  assert.deepEqual(sel.sections[0].except, ['x2']);
  assert.deepEqual(sel.sections[1].channels.map(function (c) { return c.key; }), ['x2']);
  // With no section named, it goes back into its group as before.
  lineup.apply(sel, { action: 'remove', ids: [PL + ':x2'] }, ctx);
  lineup.apply(sel, { action: 'add', channels: [{ pl: PL, key: 'x2' }] }, ctx);
  assert.deepEqual(sel.sections[0].except, []);
});

test('one edit takes out whole sections and single channels together', function () {
  var sel = lineup.normalise({ version: 2, sections: [
    { id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] },
    { id: 's00000002', kind: 'pick', channels: [{ pl: PL, key: 'x7' }, { pl: PL, key: 'x8' }] }] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1', 'x2'] });
  var ctx = ctxFor(sel, docs);
  var r = lineup.apply(sel, { action: 'remove', ids: [PL + ':x7'], sections: ['s00000001'] }, ctx);
  assert.equal(r.ok, true);
  assert.deepEqual(sel.sections.map(function (s) { return s.id; }), ['s00000002']);
  assert.deepEqual(sel.sections[0].channels.map(function (c) { return c.key; }), ['x8']);
});

test('a bulk add counts only new picks against the lineup limit', function () {
  var channels = [];
  for (var i = 0; i < 4000; i++) channels.push({ pl: PL, key: 'x' + i });
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'pick', channels: channels.slice(0, 1000) }] });
  var ctx = ctxFor(sel, {});
  var r = lineup.apply(sel, { action: 'add', channels: channels }, ctx);
  assert.equal(r.ok, true);
  assert.equal(lineup.compute(sel, ctx).channels.length, 4000);
  assert.equal(lineup.apply(sel, { action: 'add', channels: [{ pl: PL, key: 'x4000' }] }, ctx).error, 'lineup-full');
  var gr = lineup.apply(sel, { action: 'add-group', pl: PL, group: 'Extra' }, ctx);
  assert.equal(gr.ok, true);
  assert.equal(gr.full, true);
});

test('a refused edit changes nothing, even part way through', function () {
  var sel = lineup.normalise({ version: 2, sections: [] });
  var ctx = ctxFor(sel, {});
  ctx.lineup = function () { return { channels: new Array(3999), byId: {} }; };
  var before = JSON.stringify(sel);
  var r = lineup.apply(sel, { action: 'add', channels: [{ pl: PL, key: 'a1' }, { pl: PL, key: 'a2' }] }, ctx);
  assert.deepEqual([r.ok, r.error], [false, 'lineup-full']);
  assert.equal(JSON.stringify(sel), before);
});

test('a whole group keeps the order it is dragged to, with new channels after', function () {
  var pl = 'p12345678', sel = lineup.normalise(null);
  var groups = { };
  var ctx = {
    hasPlaylist: function () { return true; },
    groupNames: function () { return ['News']; },
    added: function () {
      var chans = {};
      ['a1', 'a2', 'a3', 'a4'].forEach(function (k) { chans[k] = { name: k, group: 'News', number: '' }; });
      return { channels: chans, groups: groups };
    }
  };
  ctx.lineup = function () { return lineup.compute(sel, ctx); };
  sel.sections.push({ id: 's00000001', kind: 'group', pl: pl, group: 'News', name: '', from: 0, except: [] });
  groups.s00000001 = ['a1', 'a2', 'a3'];
  var keys = function () { return lineup.compute(sel, ctx).channels.map(function (c) { return c.key; }); };
  assert.deepEqual(keys(), ['a1', 'a2', 'a3']);
  var r = lineup.apply(sel, { action: 'order', section: 's00000001', ids: [pl + ':a3', pl + ':a1', pl + ':a2'] }, ctx);
  assert.equal(r.ok, true);
  // Its channels are the same, so nothing has to be read again.
  assert.equal(r.composition, false);
  assert.deepEqual(keys(), ['a3', 'a1', 'a2']);
  // A channel the provider adds goes at the end, and one it drops goes.
  groups.s00000001 = ['a1', 'a2', 'a4'];
  assert.deepEqual(keys(), ['a1', 'a2', 'a4']);
  groups.s00000001 = ['a1', 'a2', 'a3', 'a4'];
  assert.deepEqual(keys(), ['a3', 'a1', 'a2', 'a4']);
  // Kept through a restart, and through a provider changing a channel's key.
  sel = lineup.normalise(JSON.parse(JSON.stringify(sel)));
  assert.deepEqual(keys(), ['a3', 'a1', 'a2', 'a4']);
  lineup.applyRematch(sel, pl, { a3: 'b3' });
  assert.deepEqual(sel.sections[0].order, ['b3', 'a1', 'a2']);
});

test('the owner\'s lists: a channel in several, only from the lineup, a list left empty going, and none of it moving a number', function () {
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1', 'x2', 'x3'] });
  var ctx = ctxFor(sel, docs);
  var r = lineup.apply(sel, { action: 'list', list: 'new', name: '  Sport ', id: PL + ':x2' }, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.composition, false, 'the select job has nothing to read');
  var sport = r.list;
  assert.ok(/^l[0-9a-f]{8}$/.test(sport));
  lineup.apply(sel, { action: 'list', list: sport, id: PL + ':x1' }, ctx);
  var kids = lineup.apply(sel, { action: 'list', list: 'new', name: 'Barn', id: PL + ':x1' }, ctx).list;
  var lu = lineup.compute(sel, ctx);
  assert.deepEqual(lu.lists.map(function (l) { return [l.name, l.ids]; }), [['Sport', [PL + ':x2', PL + ':x1']], ['Barn', [PL + ':x1']]],
    'in the order they were put in, x1 in both');
  assert.deepEqual(lu.channels.map(function (c) { return c.number; }), [1, 2, 3]);
  assert.equal(lineup.apply(sel, { action: 'list', list: sport, id: OTHER + ':x9' }, ctx).error, 'channel', 'only a channel of the lineup');
  assert.equal(lineup.apply(sel, { action: 'list', list: 'new', name: ' ', id: PL + ':x3' }, ctx).error, 'name');
  assert.equal(lineup.apply(sel, { action: 'list-name', list: kids, name: 'Barnkanaler' }, ctx).ok, true);
  // Moved: a list among the lists, and a channel within its list.
  var names = function () { return lineup.compute(sel, ctx).lists.map(function (l) { return l.name; }); };
  assert.equal(lineup.apply(sel, { action: 'list-move', list: kids, dir: -1 }, ctx).ok, true);
  assert.deepEqual(names(), ['Barnkanaler', 'Sport']);
  lineup.apply(sel, { action: 'list-move', list: kids, dir: -1 }, ctx);
  assert.deepEqual(names(), ['Barnkanaler', 'Sport'], 'the first stays first');
  lineup.apply(sel, { action: 'list-move', list: sport, dir: 'first' }, ctx);
  assert.deepEqual(names(), ['Sport', 'Barnkanaler']);
  lineup.apply(sel, { action: 'list', list: sport, id: PL + ':x3' }, ctx);
  lineup.apply(sel, { action: 'list-move', list: sport, id: PL + ':x3', dir: -1 }, ctx);
  assert.deepEqual(lineup.compute(sel, ctx).lists[0].ids, [PL + ':x2', PL + ':x3', PL + ':x1']);
  lineup.apply(sel, { action: 'list-move', list: sport, id: PL + ':x1', dir: 'first' }, ctx);
  assert.deepEqual(lineup.compute(sel, ctx).lists[0].ids, [PL + ':x1', PL + ':x2', PL + ':x3']);
  lineup.apply(sel, { action: 'list-move', list: sport, id: PL + ':x3', dir: 1 }, ctx);
  assert.deepEqual(lineup.compute(sel, ctx).lists[0].ids, [PL + ':x1', PL + ':x2', PL + ':x3'], 'the last stays last');
  assert.equal(lineup.apply(sel, { action: 'list-move', list: sport, id: PL + ':x9', dir: 1 }, ctx).error, 'channel');
  assert.equal(lineup.apply(sel, { action: 'list-move', list: sport, dir: 2 }, ctx).error, 'move');
  // Back as the rest of the test expects them.
  lineup.apply(sel, { action: 'list', list: sport, id: PL + ':x3', on: false }, ctx);
  lineup.apply(sel, { action: 'list-move', list: sport, id: PL + ':x2', dir: 'first' }, ctx);
  // Kept through a restart and a key that moves; a channel the lineup no longer carries is not shown.
  sel = lineup.normalise(JSON.parse(JSON.stringify(sel)));
  ctx = ctxFor(sel, docs);
  lineup.applyRematch(sel, PL, { x2: 'y2' });
  docs[PL] = added({ s00000001: ['x1', 'y2', 'x3'] });
  assert.deepEqual(lineup.compute(sel, ctx).lists[0].ids, [PL + ':y2', PL + ':x1']);
  docs[PL] = added({ s00000001: ['x1', 'x3'] });
  assert.deepEqual(lineup.compute(sel, ctx).lists[0].ids, [PL + ':x1']);
  docs[PL] = added({ s00000001: ['x1', 'y2', 'x3'] });
  lineup.apply(sel, { action: 'list', list: kids, id: PL + ':x1', on: false }, ctx);
  assert.deepEqual(lineup.compute(sel, ctx).lists.map(function (l) { return l.name; }), ['Sport'], 'a list left empty goes');
  assert.equal(lineup.apply(sel, { action: 'list-remove', list: sel.lists[0].id }, ctx).ok, true);
  assert.deepEqual(sel.lists, []);
  lineup.apply(sel, { action: 'list', list: 'new', name: 'Mine', id: PL + ':x1' }, ctx);
  lineup.dropPlaylist(sel, PL);
  assert.deepEqual(sel.lists, [], 'a removed playlist takes its channels out of the lists');
});

test('a lock follows its channel through a restart and a moved key, and goes with its playlist', function () {
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1', 'x2'] });
  var ctx = ctxFor(sel, docs);
  assert.equal(lineup.apply(sel, { action: 'lock', id: PL + ':x2' }, ctx).composition, false);
  assert.equal(lineup.apply(sel, { action: 'lock', id: OTHER + ':x2' }, ctx).error, 'channel');
  sel = lineup.normalise(JSON.parse(JSON.stringify(sel)));
  lineup.applyRematch(sel, PL, { x2: 'y2' });
  docs[PL] = added({ s00000001: ['x1', 'y2'] });
  var lu = lineup.compute(sel, ctxFor(sel, docs));
  assert.deepEqual(lu.channels.map(function (c) { return !!c.locked; }), [false, true]);
  lineup.apply(sel, { action: 'lock', id: PL + ':y2', on: false }, ctxFor(sel, docs));
  assert.deepEqual(sel.locked, []);
  lineup.apply(sel, { action: 'lock', id: PL + ':x1' }, ctxFor(sel, docs));
  lineup.dropPlaylist(sel, PL);
  assert.deepEqual(sel.locked, []);
});

console.log('ALL test-iptv-lineup.js assertions passed!\n');
