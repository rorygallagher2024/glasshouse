/**
 * test/test-settingfields.js - The settings a launcher, an add-on or a screen
 * saver declares: what is kept of each, and the values each takes
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var sf = require('../server/lib/settingfields');

console.log('Running test-settingfields.js ...');

function one(raw) {
  raw.key = raw.key || 'k';
  raw.label = raw.label || 'K';
  return sf.fields([raw])[0];
}

// 1. A slider needs both ends and room for a step; without them it is a box.
var size = one({ type: 'number', slider: true, min: 60, max: 100, step: 5, unit: '%', 'default': 85 });
assert.deepEqual(size, { key: 'k', type: 'number', label: { en: 'K' }, min: 60, max: 100, step: 5, slider: true, unit: '%', 'default': 85 });
assert.strictEqual(one({ type: 'number', slider: true, min: 0, max: 9 }).step, 1);
[{ min: 0 }, { max: 9 }, { min: 0, max: 9, step: 10 }, {}].forEach(function (limits) {
  limits.type = 'number';
  limits.slider = true;
  assert.strictEqual(one(limits).slider, undefined, JSON.stringify(limits));
});
assert.strictEqual(one({ type: 'number', slider: 'yes', min: 0, max: 9 }).slider, undefined);
assert.strictEqual(one({ type: 'number', unit: 'much too long' }).unit, undefined);
assert.strictEqual(sf.value(size, 90), true);
[92, 200, '90', null].forEach(function (v) { assert.strictEqual(sf.value(size, v), false, String(v)); });
console.log('  ✓ a slider has both ends and a step, and takes only what is on it');

// 2. A color is # and six lowercase hex digits.
var color = one({ type: 'color', 'default': '#C9A227' });
assert.strictEqual(color['default'], '#c9a227');
assert.strictEqual(one({ type: 'color' })['default'], '#ffffff');
assert.strictEqual(one({ type: 'color', 'default': 'red' })['default'], '#ffffff');
assert.strictEqual(sf.value(color, '#00ff00'), true);
['00ff00', '#0f0', '#00FF00', '#00ff00\n', '#00ff00"', 0, null].forEach(function (v) {
  assert.strictEqual(sf.value(color, v), false, String(v));
});
console.log('  ✓ a color is taken in one form alone');

// 3. A heading, in one language or several, is optional on any of them.
assert.deepEqual(one({ type: 'toggle', group: 'Look' }).group, { en: 'Look' });
assert.deepEqual(one({ type: 'text', group: { en: 'Look', fi: 'Ulkoasu' } }).group, { en: 'Look', fi: 'Ulkoasu' });
['', 5, { fi: 'Ulkoasu' }].forEach(function (group) {
  assert.strictEqual(one({ type: 'toggle', group: group }).group, undefined, JSON.stringify(group));
});
console.log('  ✓ a heading without English is left out, and its setting kept');

// 4. A multiselect's value is a list of its options' values, each once, or none.
var modes = one({ type: 'multiselect', options: [{ value: '5', label: 'Five' }, { value: '8' }, { value: '8' }, { value: 9 }], 'default': ['8'] });
assert.deepEqual(modes, { key: 'k', type: 'multiselect', label: { en: 'K' },
  options: [{ value: '5', label: { en: 'Five' } }, { value: '8', label: { en: '8' } }], 'default': ['8'] });
[undefined, '5', ['6'], ['5', '5'], { 0: '5' }].forEach(function (d) {
  assert.deepEqual(one({ type: 'multiselect', options: modes.options, 'default': d })['default'], [], JSON.stringify(d));
});
[undefined, [], 'x', [{ value: '' }]].forEach(function (options) {
  assert.strictEqual(one({ type: 'multiselect', options: options }), undefined, JSON.stringify(options));
});
[[], ['5'], ['5', '8'], ['8', '5']].forEach(function (v) { assert.strictEqual(sf.value(modes, v), true, JSON.stringify(v)); });
['5', '5,8', ['6'], ['5', '5'], [5], [['5']], [null], { length: 0 }, null, true].forEach(function (v) {
  assert.strictEqual(sf.value(modes, v), false, JSON.stringify(v));
});
assert.deepEqual(sf.merged([modes], { k: [] })[0].value, []);
assert.deepEqual(sf.merged([modes], { k: ['6'] })[0].value, ['8']);
console.log('  ✓ a multiselect takes any of its options, or none');

// 5. Two values are the same whatever order a multiselect's come in.
assert.strictEqual(sf.same(['5', '8'], ['8', '5']), true);
assert.strictEqual(sf.same([], []), true);
[[['5'], ['8']], [['5'], ['5', '8']], [['5'], '5'], [[], ''], [1, true]].forEach(function (pair) {
  assert.strictEqual(sf.same(pair[0], pair[1]), false, JSON.stringify(pair));
});
assert.strictEqual(sf.same('5', '5'), true);
console.log('  ✓ the order of what is ticked makes no difference');

console.log('ALL test-settingfields.js assertions passed!\n');
