// The dashboards' Home Assistant entity picker: what it lists for each place
// it is used, in what order, and how the area and type filters narrow it.
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');

if (Number(process.versions.node.split('.')[0]) < 8) {
  console.log('test-ha-picker.js: dashboard script skipped on legacy node');
} else {
  var context = {
    document: { addEventListener: function () {}, getElementById: function () { return null; }, querySelectorAll: function () { return []; },
      documentElement: { classList: { add: function () {}, remove: function () {} } } },
    Promise: Promise,
    t: function (key, text) { return text; },
    esc: function (s) { return String(s); },
    jsq: function (s) { return String(s); },
    api: function (p) { return p; }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/ha-picker.js'), 'utf8'), context);

  var entities = [
    { id: 'light.desk', name: 'Desk', unit: '', area: 'Office' },
    { id: 'sensor.office_temp', name: 'Office temperature', unit: '°C', area: 'Office' },
    { id: 'light.porch', name: 'Porch', unit: '', area: 'Garden', unavailable: true },
    { id: 'light.attic', name: 'Attic', unit: '', area: 'Attic' },
    { id: 'person.sam', name: 'Sam', unit: '' },
    { id: 'switch.kettle', name: 'Kettle', unit: '' }
  ];
  context.entities = entities;
  vm.runInContext('haPickerEntities = entities.map(enrichHaEntity);', context);
  vm.runInContext("haPickerRegister('bar', { domains: ['light', 'switch', 'sensor'] }); haPickerRegister('any', {});", context);

  function run(state) {
    context.next = state;
    vm.runInContext("haPickerState = Object.assign(haPickerState, { query: '', domain: 'all', withUnit: false, videoOnly: false, allTypes: false, area: 'all' }, next); haComputeMatches();", context);
    return vm.runInContext('haPickerState', context);
  }
  function ids(st) { return st.matches.map(function (m) { return m.id; }); }

  // A place that takes every type lists them all, by area with those without
  // one after, and the unavailable ones last.
  var st = run({ key: 'any' });
  assert.deepEqual(ids(st), ['light.attic', 'light.desk', 'sensor.office_temp', 'switch.kettle', 'person.sam', 'light.porch']);
  assert.strictEqual(st.grouped, true);
  assert.strictEqual(st.otherTypes, 0);
  console.log('  ✓ the list is grouped by area, those without one after it and unavailable ones last');

  // The bar takes only its types, and says how many others there are.
  st = run({ key: 'bar' });
  assert.ok(ids(st).indexOf('person.sam') === -1, 'a person is not offered for the bar');
  assert.strictEqual(st.otherTypes, 1);
  st = run({ key: 'bar', allTypes: true });
  assert.ok(ids(st).indexOf('person.sam') !== -1, 'Other types shows the rest');
  console.log('  ✓ a place lists the types it takes, and the others on request');

  // An area narrows the list; '' is the entities without one. Counts are
  // per area whatever area is chosen.
  st = run({ key: 'any', area: 'Office' });
  assert.deepEqual(ids(st), ['light.desk', 'sensor.office_temp']);
  assert.strictEqual(st.grouped, false);
  assert.strictEqual(st.areaCounts.Office, 2);
  assert.strictEqual(st.areaCounts[''], 2);
  st = run({ key: 'any', area: '' });
  assert.deepEqual(ids(st), ['switch.kettle', 'person.sam']);
  console.log('  ✓ an area filter narrows the list, and "No area" lists those without one');

  // A search finds an area's name too, puts the best match first and does not group.
  st = run({ key: 'any', query: 'office' });
  assert.deepEqual(ids(st), ['sensor.office_temp', 'light.desk']);
  assert.strictEqual(st.grouped, false);
  console.log('  ✓ a search matches area names and ranks the closest match first');

  // Video cameras: those with a stream, on a TV that plays camera video.
  context.cams = [
    { id: 'camera.door', name: 'Door', unit: '', video: true },
    { id: 'camera.snapshot', name: 'Snapshot', unit: '' },
    { id: 'light.hall', name: 'Hall', unit: '' }
  ];
  vm.runInContext('haPickerEntities = cams.map(enrichHaEntity); haPickerTvVideo = true;', context);
  st = run({ key: 'any', videoOnly: true });
  assert.deepEqual(ids(st), ['camera.door']);
  assert.strictEqual(run({ key: 'any' }).anyVideo, true);
  vm.runInContext('haPickerTvVideo = false;', context);
  assert.deepEqual(ids(run({ key: 'any', videoOnly: true })), [], 'no camera plays video on a TV without it');
  assert.strictEqual(run({ key: 'any' }).anyVideo, false, 'and the chip is not offered');
  console.log('  \u2713 Video cameras keeps the cameras with a stream, on a TV that plays them');

  // A list (the bar) stays open after each pick, holding the place's own close,
  // until it is full; a single slot closes on its pick.
  var bar = [], slot = [];
  context.bar = bar; context.slot = slot;
  vm.runInContext("haPickerRegister('list', { max: 2, getUsedIds: function () { return bar; }, " +
    "onPick: function (id) { haPickerCloseAll(); bar.push(id); return Promise.resolve(); } });" +
    "haPickerRegister('one', { getCurrentId: function () { return ''; }, onPick: function (id) { slot.push(id); } });", context);
  vm.runInContext("haPickerState.key = 'list'; haPickerSelect('list', 'light.desk');", context);
  assert.strictEqual(vm.runInContext('haPickerState.key', context), 'list', 'a list stays open after a pick');
  vm.runInContext("haPickerSelect('list', 'light.desk');", context);
  assert.deepEqual(bar, ['light.desk'], 'one already added is not added again');
  vm.runInContext("haPickerState.key = 'one'; haPickerSelect('one', 'light.attic');", context);
  assert.strictEqual(vm.runInContext('haPickerState.key', context), '', 'a single slot closes on its pick');
  assert.deepEqual(slot, ['light.attic']);
  vm.runInContext("haPickerState.key = 'list'; haPickerSelect('list', 'switch.kettle');", context);
  setTimeout(function () {
    assert.deepEqual(bar, ['light.desk', 'switch.kettle']);
    assert.strictEqual(vm.runInContext('haPickerState.key', context), '', 'a full list closes');
    console.log('  ✓ a list stays open for the next pick until it is full; a single slot closes');
    console.log('ALL test-ha-picker.js assertions passed!');
  }, 10);
}
