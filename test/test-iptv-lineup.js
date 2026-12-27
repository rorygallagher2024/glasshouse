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

test('the lineup stops at 6,000 channels and says it was cut', function () {
  var keys = [];
  for (var i = 0; i < 6100; i++) keys.push('x' + (1000 + i));
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'group', pl: PL, group: 'A', except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000001: keys });
  var lu = lineup.compute(sel, ctxFor(sel, docs));
  assert.equal(lu.channels.length, 6000);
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

test('a guide entry chosen for a channel follows it, and goes with it', function () {
  var entry = { feed: '0123456789ab', id: 'one.uk', name: 'UK - One' };
  var raw = { version: 2, sections: [{ id: 's00000001', kind: 'pick', channels: [{ pl: PL, key: 'm1' }, { pl: PL, key: 'm2' }, { pl: OTHER, key: 'm1' }] }], guides: {} };
  raw.guides[PL + ':m1'] = entry;
  raw.guides[PL + ':m2'] = { off: true };
  raw.guides[OTHER + ':m1'] = { id: 'no guide' };
  raw.guides.bad = entry;
  var sel = lineup.normalise(raw), docs = {}, ctx = ctxFor(sel, docs);
  assert.deepEqual(Object.keys(sel.guides), [PL + ':m1', PL + ':m2'], 'malformed ones dropped');
  assert.equal(lineup.apply(sel, { action: 'guide', id: OTHER + ':m1', to: entry }, ctx).changed, true);
  assert.equal(lineup.apply(sel, { action: 'guide', id: OTHER + ':m1', to: entry }, ctx).changed, false, 'the same again is no edit');
  assert.equal(lineup.apply(sel, { action: 'guide', id: OTHER + ':m1', to: { feed: 'x', id: 'y' } }, ctx).error, 'guide');
  [OTHER + ':m9', 'constructor'].forEach(function (id) { assert.equal(lineup.apply(sel, { action: 'guide', id: id, to: entry }, ctx).error, 'not-in-lineup'); });
  // The provider moved its key: a new name or token.
  assert.equal(lineup.applyRematch(sel, PL, { m1: 'm7' }), true);
  assert.deepEqual(sel.guides[PL + ':m7'], entry);
  assert.ok(!sel.guides[PL + ':m1']);
  // Followed by its key even where only a group section carries it.
  assert.deepEqual(lineup.trackedKeys(lineup.normalise({ version: 2, guides: sel.guides }), PL).map(function (c) { return c.key; }), ['m2', 'm7']);
  var r = lineup.apply(sel, { action: 'guide', id: PL + ':m7', to: null }, ctx);
  assert.deepEqual([r.ok, r.changed, r.composition], [true, true, false], 'the channels carried stay the same');
  lineup.apply(sel, { action: 'remove', ids: [PL + ':m2'] }, ctx);
  assert.deepEqual(Object.keys(sel.guides), [OTHER + ':m1']);
  lineup.dropPlaylist(sel, OTHER);
  assert.deepEqual(sel.guides, {});
  for (var i = 0; i < 2000; i++) sel.guides[PL + ':n' + i] = entry;
  assert.equal(lineup.apply(sel, { action: 'guide', id: PL + ':m7', to: entry }, ctx).error, 'guides');
  assert.equal(Object.keys(sel.guides).length, 2000);
});

test('a channel on several sources is hidden on each, and has an entry for each', function () {
  var entry = { feed: '0123456789ab', id: 'one.uk', name: 'UK - One' }, a = PL + ':m1', b = OTHER + ':m1';
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'pick', channels: [{ pl: PL, key: 'm1' }, { pl: OTHER, key: 'm1' }] }] });
  var ctx = ctxFor(sel, {});
  function set(to) { assert.ok(lineup.apply(sel, { action: 'guide', id: a, to: to }, ctx).ok); return sel.guides; }
  assert.ok(lineup.apply(sel, { action: 'combine', ids: [a, b] }, ctx).ok);
  assert.deepEqual(Object.keys(set({ off: true })).sort(), [a, b].sort());
  assert.deepEqual(Object.keys(set(entry)), [a], 'no other source stays hidden');
  sel.guides[b] = entry;
  assert.deepEqual(Object.keys(set(null)), [b], 'the other source keeps the entry of its own guides');
  assert.deepEqual(Object.keys(set(entry)).sort(), [a, b].sort());
  set({ off: true });
  assert.deepEqual(set(null), {});
});

test('a moved key follows into picks, favourites and names', function () {
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'pick', channels: [{ pl: PL, key: 'm1' }] }],
    favourites: [{ pl: PL, key: 'm1' }], names: { 'p0a1b2c3d:m1': 'Mine' } });
  assert.equal(lineup.applyRematch(sel, PL, { m1: 'm9' }), true);
  assert.equal(sel.sections[0].channels[0].key, 'm9');
  assert.equal(sel.favourites[0].key, 'm9');
  assert.equal(sel.names[PL + ':m9'], 'Mine');
});

test('one taken out of a group stays out under its new key, and every key in use is listed', function () {
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'group', pl: PL, group: 'A', except: ['m1'], order: ['m2', 'm3'] }],
    favourites: [{ pl: PL, key: 'm4' }], locked: [{ pl: PL, key: 'm5' }], names: { 'p0a1b2c3d:m6': 'Mine' },
    lists: [{ id: 'l00000001', name: 'L', channels: [{ pl: PL, key: 'm7' }, { pl: 'p9a1b2c3d', key: 'm8' }] }] });
  var used = Object.keys(lineup.keysUsed(sel, PL)).sort();
  assert.deepEqual(used, ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']);
  lineup.applyRematch(sel, PL, { m1: 'm9', m2: 'n2' });
  assert.deepEqual(sel.sections[0].except, ['m9']);
  assert.deepEqual(sel.sections[0].order, ['n2', 'm3']);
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
  for (var i = 0; i < 6000; i++) channels.push({ pl: PL, key: 'x' + i });
  var sel = lineup.normalise({ version: 2, sections: [{ id: 's00000001', kind: 'pick', channels: channels.slice(0, 1000) }] });
  var ctx = ctxFor(sel, {});
  var r = lineup.apply(sel, { action: 'add', channels: channels }, ctx);
  assert.equal(r.ok, true);
  assert.equal(lineup.compute(sel, ctx).channels.length, 6000);
  assert.equal(lineup.apply(sel, { action: 'add', channels: [{ pl: PL, key: 'x6000' }] }, ctx).error, 'lineup-full');
  var gr = lineup.apply(sel, { action: 'add-group', pl: PL, group: 'Extra' }, ctx);
  assert.equal(gr.ok, true);
  assert.equal(gr.full, true);
});

test('a refused edit changes nothing, even part way through', function () {
  var sel = lineup.normalise({ version: 2, sections: [] });
  var ctx = ctxFor(sel, {});
  ctx.lineup = function () { return { channels: new Array(5999), byId: {} }; };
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

// The TV's own channels, numbered by the TV, and a playlist that has some of them too.
function twoSources() {
  var sel = lineup.normalise({ version: 2, sections: [
    { id: 's00000001', kind: 'group', pl: PL, group: 'A', from: 0, except: [] },
    { id: 's00000002', kind: 'group', pl: OTHER, group: 'TV', from: 0, except: [] }] });
  var docs = {};
  docs[PL] = added({ s00000001: ['x1', 'x2', 'x3', 'x4'] });
  docs[OTHER] = added({ s00000002: ['t1', 't2'] });
  [['x1', 'UK| BBC ONE FHD'], ['x2', 'BBC Two HD'], ['x3', 'BBC Two +1'], ['x4', 'Film']].forEach(function (n) { docs[PL].channels[n[0]].name = n[1]; });
  [['t1', 'BBC One', '101'], ['t2', 'BBC 2', '102']].forEach(function (n) {
    docs[OTHER].channels[n[0]] = { name: n[1], group: 'TV', tuner: 'satellite', number: n[2] };
  });
  return { sel: sel, docs: docs, ctx: ctxFor(sel, docs) };
}
var ONE = PL + ':x1', TWO = PL + ':x2', SAT1 = OTHER + ':t1', SAT2 = OTHER + ':t2';
function idsIn(lu) { return lu.channels.map(function (c) { return c.id; }); }

test('one channel on two sources is offered by its name, never a +1 or two countries’ channels', function () {
  var two = twoSources();
  assert.deepEqual(lineup.suggestSame(two.ctx.lineup()).map(function (s) { return s.ids; }), [[SAT1, ONE], [SAT2, TWO]]);
  // Two countries' channels of one name, and copies within one playlist, are left to the owner.
  two.docs[PL].channels.x4.name = 'US| BBC One';
  two.docs[PL].channels.x3.name = 'Film HD';
  assert.deepEqual(lineup.suggestSame(two.ctx.lineup()).map(function (s) { return s.ids; }), [[SAT2, TWO]]);
  // A radio station is not the television channel of its name.
  two.docs[PL].channels.x2.radio = true;
  assert.deepEqual(lineup.suggestSame(two.ctx.lineup()), []);
  // Names in other alphabets are compared by their own letters, not only the number in them.
  two.docs[PL].channels.x1.name = 'МАТЧ 1';
  two.docs[OTHER].channels.t1.name = 'НТВ 1';
  assert.deepEqual(lineup.suggestSame(two.ctx.lineup()), []);
});

test('channels combined are one entry, the TV’s own with its number and name; no other number moves', function () {
  var two = twoSources();
  assert.deepEqual(two.ctx.lineup().channels.map(function (c) { return c.number; }), [1, 2, 3, 4, '101', '102']);
  assert.ok(lineup.apply(two.sel, { action: 'combine', sets: [[ONE, SAT1], [TWO, SAT2]] }, two.ctx).ok);
  assert.ok(lineup.normalise(JSON.parse(JSON.stringify(two.sel))).same.length === 2, 'kept through a restart');
  var lu = two.ctx.lineup();
  assert.deepEqual(idsIn(lu), [PL + ':x3', PL + ':x4', SAT1, SAT2]);
  assert.deepEqual(lu.channels.map(function (c) { return c.number; }), [3, 4, '101', '102']);
  assert.deepEqual(lu.sections.map(function (s) { return s.count; }), [2, 2]);
  assert.deepEqual(lu.byId[SAT1].sources.map(function (s) { return s.id; }), [SAT1, ONE]);
  assert.equal(lu.byId[ONE].under, SAT1);
  assert.deepEqual(lineup.suggestSame(lu), [], 'not offered again');
  // The other source: played in its place, under the same name and number.
  assert.ok(lineup.apply(two.sel, { action: 'source', id: SAT1, use: ONE }, two.ctx).ok);
  lu = two.ctx.lineup();
  assert.deepEqual(idsIn(lu), [PL + ':x3', PL + ':x4', ONE, SAT2]);
  assert.equal(lu.byId[ONE].number, '101');
  assert.equal(lu.byId[ONE].name, 'BBC One');
  assert.equal(lu.byId[ONE].tuner, undefined);
  assert.equal(lu.byId[SAT1].under, ONE);
  assert.ok(lineup.apply(two.sel, { action: 'guide', id: ONE, to: { off: true } }, two.ctx).ok);
  assert.deepEqual(Object.keys(two.sel.guides), [ONE], 'what LG lists for the TV’s own is not hidden');
  // Its source gone, the channel is still there from the one left.
  two.docs[PL].groups.s00000001 = ['x3', 'x4'];
  assert.deepEqual(idsIn(two.ctx.lineup()), [PL + ':x3', PL + ':x4', SAT1, PL + ':x2'].filter(function (id) { return id !== TWO; }).concat(SAT2));
  two.docs[PL].groups.s00000001 = ['x1', 'x2', 'x3', 'x4'];
  // Apart again, each where it was.
  assert.ok(lineup.apply(two.sel, { action: 'separate', id: ONE }, two.ctx).ok);
  assert.ok(lineup.apply(two.sel, { action: 'separate', id: SAT2 }, two.ctx).ok);
  assert.equal(two.sel.same, undefined);
  assert.deepEqual(two.ctx.lineup().channels.map(function (c) { return c.number; }), [1, 2, 3, 4, '101', '102']);
});

test('a channel the owner picked keeps the place and number it was given, played from the TV’s own', function () {
  var sel = lineup.normalise({ version: 2, sections: [
    { id: 's00000001', kind: 'pick', channels: [{ pl: PL, key: 'x9', name: 'Nine' }, { pl: PL, key: 'x1', name: 'BBC One' }] },
    { id: 's00000002', kind: 'group', pl: OTHER, group: 'TV', from: 0, except: [] }] });
  var docs = {};
  docs[PL] = added({ s0: ['x1', 'x9'] });
  docs[OTHER] = added({ s00000002: ['t1'] });
  docs[PL].channels.x1.name = 'BBC One';
  docs[OTHER].channels.t1 = { name: 'BBC One HD', group: 'TV', tuner: 'satellite', number: '967' };
  var ctx = ctxFor(sel, docs);
  assert.deepEqual(lineup.suggestSame(ctx.lineup()), [{ name: 'BBC One', ids: [ONE, SAT1] }], 'the number it keeps first');
  assert.ok(lineup.apply(sel, { action: 'combine', ids: [ONE, SAT1] }, ctx).ok);
  var lu = ctx.lineup();
  assert.deepEqual(idsIn(lu), [PL + ':x9', SAT1]);
  assert.equal(lu.byId[SAT1].number, 2);
  assert.equal(lu.byId[SAT1].name, 'BBC One');
  assert.equal(lu.byId[SAT1].sid, 's00000001');
});

test('a source that cannot play here gives way to another, and is still the one chosen', function () {
  var two = twoSources(), sel = two.sel, ctx = two.ctx;
  assert.ok(lineup.apply(sel, { action: 'combine', ids: [ONE, SAT1] }, ctx).ok);
  assert.ok(lineup.apply(sel, { action: 'source', id: SAT1, use: ONE }, ctx).ok);
  two.docs[PL].channels.x1.drm = true;
  var lu = ctx.lineup();
  assert.equal(lu.byId[SAT1].number, 101);
  assert.ok(idsIn(lu).indexOf(SAT1) !== -1 && idsIn(lu).indexOf(ONE) === -1);
  assert.deepEqual(lu.byId[SAT1].sources.map(function (s) { return !!s.off; }), [false, true]);
  delete two.docs[PL].channels.x1.drm;
  assert.ok(idsIn(ctx.lineup()).indexOf(ONE) !== -1);
  // With none that plays, the one chosen says why.
  two.docs[PL].channels.x1.drm = true;
  two.docs[OTHER].channels.t1.unsupported = true;
  assert.equal(ctx.lineup().byId[ONE].unplayable, 'drm');
});

test('a star, a list, a lock, a name and taking out are the channel’s, whichever source has them', function () {
  var two = twoSources(), sel = two.sel, ctx = two.ctx;
  function edit(body) { var r = lineup.apply(sel, body, ctx); assert.ok(r.ok, body.action + ' ' + r.error); }
  edit({ action: 'star', id: ONE, on: true });
  edit({ action: 'list', list: 'new', name: 'Mine', id: ONE, on: true });
  edit({ action: 'combine', ids: [ONE, SAT1] });
  var lu = ctx.lineup();
  assert.deepEqual(lu.favourites.map(function (c) { return c.id; }), [SAT1]);
  assert.equal(lu.byId[SAT1].fav, true);
  assert.deepEqual(lu.lists[0].ids, [SAT1]);
  edit({ action: 'star', id: SAT1, on: true });
  assert.equal(sel.favourites.length, 1, 'starred once');
  edit({ action: 'lock', id: SAT1, on: true });
  edit({ action: 'source', id: SAT1, use: ONE });
  assert.equal(ctx.lineup().byId[ONE].locked, true, 'no way round the PIN');
  assert.equal(ctx.lineup().byId[SAT1].locked, true);
  edit({ action: 'rename', id: ONE, name: 'One' });
  assert.equal(ctx.lineup().byId[ONE].name, 'One');
  edit({ action: 'source', id: ONE, use: SAT1 });
  assert.equal(ctx.lineup().byId[SAT1].name, 'One', 'the name is the entry’s');
  edit({ action: 'lock', id: SAT1, on: false });
  assert.deepEqual(sel.locked, []);
  edit({ action: 'list', list: sel.lists[0].id, id: SAT1, on: false });
  assert.deepEqual(sel.lists, []);
  edit({ action: 'move', ids: [SAT1], section: 'new', name: 'Top', at: 0 });
  assert.deepEqual(idsIn(ctx.lineup())[0], SAT1);
  assert.equal(sel.sections[0].channels[1].name, 'UK| BBC ONE FHD', 'each kept under its own name');
  edit({ action: 'remove', ids: [SAT1] });
  assert.equal(ctx.lineup().byId[ONE], undefined, 'the other source does not take its place');
  assert.equal(sel.same, undefined);
  assert.deepEqual(sel.favourites, []);
});

test('combining more brings along what is combined; moved keys follow, and a playlist removed leaves the rest', function () {
  var two = twoSources(), sel = two.sel, ctx = two.ctx;
  assert.ok(lineup.apply(sel, { action: 'combine', ids: [ONE, SAT1] }, ctx).ok);
  assert.ok(lineup.apply(sel, { action: 'combine', ids: [SAT1, PL + ':x4'] }, ctx).ok);
  assert.deepEqual(sel.same.length, 1);
  assert.deepEqual(ctx.lineup().byId[SAT1].sources.map(function (s) { return s.id; }), [SAT1, PL + ':x4', ONE], 'the TV’s own first, then in the lineup’s order');
  assert.ok(lineup.apply(sel, { action: 'source', id: SAT1, use: ONE }, ctx).ok);
  lineup.applyRematch(sel, PL, { x1: 'x9' });
  assert.equal(sel.same[0].use, PL + ':x9');
  assert.ok(lineup.trackedKeys(sel, PL).some(function (c) { return c.key === 'x9'; }));
  lineup.dropPlaylist(sel, PL);
  assert.equal(sel.same, undefined);
  assert.equal(lineup.apply(sel, { action: 'combine', ids: [SAT1] }, ctx).error, 'channel');
  assert.equal(lineup.apply(sel, { action: 'source', id: SAT1, use: ONE }, ctx).error, 'channel');
});

console.log('ALL test-iptv-lineup.js assertions passed!\n');
