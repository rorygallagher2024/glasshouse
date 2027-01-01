/**
 * test/test-saved-pictures-ui.js - picture profiles on the web dashboard's Picture tab
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

if (parseInt(process.versions.node.split('.')[0], 10) < 8) {
  console.log('Picture profile browser tests skipped: modern dashboard JavaScript needs Node 8+.');
  process.exit(0);
}

console.log('Running test-saved-pictures-ui.js ...');

var source = fs.readFileSync(path.join(__dirname, '../server/assets/ui/picture.js'), 'utf8');
assert.ok(/id="pic-saved"/.test(fs.readFileSync(path.join(__dirname, '../server/assets/ui.html'), 'utf8')), 'the page has a place for them');

var clicks = [], sent = [], confirms = [], agree = true, typed = null;
var changes = [];
var context = {
  inUseBadge: function () { return '<span class="in-use">In use</span>'; },
  Promise: Promise, JSON: JSON,
  q: function () { return { hidden: false, innerHTML: '' }; },
  t: function (key, text, vars) { return String(text).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? vars[k] : m; }); },
  clockTime: function (at) { return at; },
  esc: function (text) { return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); },
  confirm: function (text) { confirms.push(text); return agree; },
  prompt: function () { return typed; },
  sendCommand: function (action, value) { sent.push([action, value]); return Promise.resolve({ ok: true }); },
  setTimeout: function () {}, clearTimeout: function () {},
  document: { addEventListener: function (type, fn) { if (type === 'click') clicks.push(fn); if (type === 'change') changes.push(fn); } }
};
vm.runInNewContext(source, context, { filename: 'picture.js' });
context.loadPicture = function () {};

var saved = { pictures: [
  { id: 'p1', called: 'Day <1>', detail: 'Cinema', range: 'sdr', on: true, fits: true },
  { id: 'p2', called: 'Night', detail: 'Cinema', range: 'sdr', on: false, fits: true },
  { id: 'p3', called: 'Film', detail: 'Cinema', range: 'hdr', on: false, fits: false }
], undo: { called: 'Night', detail: 'Cinema' } };
var out = context.savedPictures({ writable: true, saved: saved });
assert.ok(out.indexOf('Day &lt;1') !== -1 && out.indexOf('Day <1') === -1, 'a name is escaped');
assert.deepEqual((out.match(/data-pic-apply="\w+"/g) || []), ['data-pic-apply="p2"'], 'only one that can be switched to has Use');
assert.ok(/In use/.test(out) && /Only for HDR/.test(out));
assert.ok(/id="pic-undo"/.test(out) && /id="pic-save"/.test(out));
assert.ok(!/id="pic-undo"/.test(context.savedPictures({ writable: true, saved: { pictures: saved.pictures, undo: null } })));
console.log('  ✓ each profile can be used, is in use, or says what it is for');

var locked = context.savedPictures({ writable: false, saved: saved });
assert.ok(!/<button/.test(locked) && /Night/.test(locked), 'with controls off they are only listed');
assert.strictEqual(context.savedPictures({ writable: false, saved: { pictures: [], undo: null } }), '');
console.log('  ✓ nothing can be pressed with controls off');

assert.ok(/data-pic-at="p2" value=""/.test(out) && !/data-pic-untime/.test(out) && !/pic-at-note/.test(out), 'no time yet');
var night = { id: 'p2', called: 'Night', detail: 'Cinema', range: 'sdr', on: false, fits: true, at: '21:30' };
out = context.savedPictures({ writable: true, saved: { pictures: [night], undo: null } });
assert.ok(/value="21:30"/.test(out) && /data-pic-untime="p2"/.test(out) && /pic-at-note/.test(out));
out = context.savedPictures({ writable: false, saved: { pictures: [night], undo: null } });
assert.ok(/Use every day at 21:30/.test(out) && !/<input|<button/.test(out));
changes[0]({ target: { value: '22:15', dataset: { picAt: 'p2' } } });
changes[0]({ target: { value: 'x', dataset: {} } });
assert.deepEqual(sent.splice(0), [['pictureTime', { id: 'p2', at: '22:15' }]]);
console.log('  ✓ a profile can be given a time of day');

var dusk = { id: 'p3', at: { event: 'sunset', offset: -20, latitude: 51.5, longitude: 0 } };
var editor = context.pictureTime({ writable: false }, dusk);
assert.ok(/Sunset -20 min/.test(editor) && !/input|button|51.5/.test(editor));
editor = context.solarEditor(dusk);
assert.ok(/data-pic-solar="p3"/.test(editor) && /value="sunset" selected/.test(editor));
assert.ok(/value="51.5"/.test(editor) && /value="-20"/.test(editor));
assert.ok(/value="51.5"/.test(context.solarEditor(night, dusk.at)), 'offer the same city');
assert.ok(/data-pic-untime="p3"/.test(context.pictureTime({ writable: true }, dusk)));

function press(id, data) {
  var b = { id: id, dataset: data || {}, disabled: false };
  var target = { closest: function (sel) { return (id === 'pic-save' ? sel === '#pic-save' : sel.indexOf('#pic-saved button') === 0) ? b : null; } };
  return Promise.all(clicks.map(function (fn) { return fn({ preventDefault: function () {}, target: target }); }));
}
press('', { picApply: 'p2' }).then(function () {
  assert.deepEqual(sent, [['pictureApply', 'p2']]);
  assert.strictEqual(confirms.length, 0, 'switching is one press');
  agree = false;
  return press('', { picForget: 'p2', called: 'Night' });
}).then(function () {
  assert.strictEqual(sent.length, 1, 'deleting asks first');
  agree = true;
  return press('', { picForget: 'p2', called: 'Night' });
}).then(function () {
  assert.deepEqual(sent[1], ['pictureForget', 'p2']);
  return press('pic-undo');
}).then(function () {
  assert.deepEqual(sent[2], ['pictureUndo', undefined]);
  return press('pic-save');
}).then(function () {
  assert.strictEqual(sent.length, 3, 'cancelling the name saves nothing');
  typed = ' Evening ';
  return press('pic-save');
}).then(function () {
  assert.deepEqual(sent[3], ['pictureSave', 'Evening']);
  console.log('  ✓ switching is one press, deleting asks first, and saving asks for a name');
  console.log('test-saved-pictures-ui.js: ALL PASSED');
}).catch(function (e) { console.error(e.stack); process.exit(1); });
