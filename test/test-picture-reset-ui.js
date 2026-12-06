/**
 * test/test-picture-reset-ui.js - the Picture tab's LG defaults and Reset
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

if (parseInt(process.versions.node.split('.')[0], 10) < 8) {
  console.log('Picture reset browser tests skipped: modern dashboard JavaScript needs Node 8+.');
  process.exit(0);
}

console.log('Running test-picture-reset-ui.js ...');

var source = fs.readFileSync(path.join(__dirname, '../server/assets/ui/picture.js'), 'utf8');
var html = fs.readFileSync(path.join(__dirname, '../server/assets/ui.html'), 'utf8');
assert.ok(/id="pic-reset"[^>]*onclick="resetPicture\(\)"/.test(html), 'the button calls the tested handler');

var listeners = {};
var els = { 'pic-reset': { disabled: false }, 'pic-mode': { textContent: 'Cinema' } };
var sent = [], confirms = [], loads = 0, lgsSet = [];
var confirmAnswer = true;
var context = {
  Promise: Promise,
  JSON: JSON,
  q: function (id) { return els[id] || (els[id] = { hidden: false, innerHTML: '' }); },
  t: function (key, text, vars) {
    return String(text).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? vars[k] : m; });
  },
  esc: function (text) { return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); },
  confirm: function (text) { confirms.push(text); return confirmAnswer; },
  sendCommand: function (action, value) { sent.push({ action: action, value: value }); return Promise.resolve({ ok: true }); },
  setLgs: function (el, value) { lgsSet.push({ id: el.dataset.lgs, value: value }); },
  lgsNumber: function (min, v, fmt) { return fmt === 'temperature' && v < 0 ? 'Warm ' + -v : String(v); },
  lgsRow: function (r) { return '<div class="prot-row"><div class="prot-main"><div class="prot-title">' + r.title + '</div></div><div class="prot-status"><select data-lgs="' + r.id + '"></select></div></div>'; },
  lgsInactive: function () { return ''; },
  setTimeout: function () {},
  clearTimeout: function () {},
  document: { addEventListener: function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); } }
};
vm.runInNewContext(source, context, { filename: 'picture.js' });
context.loadPicture = function () { loads++; };

function row(r) { return context.pictureRow(r); }

// At LG's default: a quiet marker. Off it: the default, as a button where the tab can write.
vm.runInContext('pictureWritable = true', context);
var at = row({ id: 'contrast', title: 'Contrast', type: 'number', min: 0, max: 100, value: 85, def: 85, section: 'picture' });
assert.ok(/<span class="pic-def">Default<\/span>/.test(at), at);
var off = row({ id: 'backlight', title: 'OLED light', type: 'number', min: 0, max: 100, value: 40, def: 80, section: 'picture' });
assert.ok(/<button type="button" class="pic-def off" data-lgs-def="backlight" data-def="80"/.test(off), off);
assert.ok(off.indexOf('Default: 80') !== -1);
assert.ok(off.indexOf('<select aria-label="OLED light" data-lgs="backlight">') !== -1, 'the setting\'s own control keeps its label');
var choice = row({ id: 'gamma', title: 'Gamma', type: 'choice', value: 'high1', def: 'medium',
  choices: [{ value: 'medium', label: '2.2' }, { value: 'high1', label: '2.4' }], section: 'picture' });
assert.ok(choice.indexOf('Default: 2.2') !== -1, 'a choice names its default by its label');
var sw = row({ id: 'edge', title: 'Edge', type: 'switch', on: true, def: false, section: 'picture' });
assert.ok(sw.indexOf('Default: Off') !== -1);
var temp = row({ id: 'colorTemperature', title: 'Colour temperature', type: 'number', min: -50, max: 50, value: 0, def: -30, track: 'temperature', section: 'picture' });
assert.ok(temp.indexOf('Default: Warm 30') !== -1, 'a number reads as the slider shows it');
var none = row({ id: 'pictureMode', title: 'Picture mode', type: 'choice', value: 'cinema', choices: [], section: 'picture' });
assert.ok(none.indexOf('pic-def') === -1, 'no marker without a default');
vm.runInContext('pictureWritable = false', context);
var readOnly = row({ id: 'backlight', title: 'OLED light', type: 'number', min: 0, max: 100, value: 40, def: 80, section: 'picture' });
assert.ok(/<span class="pic-def off">Default: 80<\/span>/.test(readOnly), 'read only: shown, not a button');
console.log('  ✓ each setting shows LG\'s default for the mode, and offers it back where it differs');

// Pressing the default writes just that setting back.
var button = { dataset: { lgsDef: 'backlight', def: '80' }, disabled: false };
listeners.click.forEach(function (fn) { fn({ target: { closest: function (sel) { return /data-lgs-def/.test(sel) ? button : null; } } }); });
assert.deepEqual(lgsSet, [{ id: 'backlight', value: 80 }]);
assert.strictEqual(button.disabled, true);
console.log('  ✓ pressing the default puts that one setting back');

// Reset asks first, names the mode and input, and sends nothing if declined.
vm.runInContext('lastPictureDim = { input: "hdmi2" }; lastPictureInputs = { hdmi2: "Apple TV" }', context);
confirmAnswer = false;
context.resetPicture().then(function () {
  assert.strictEqual(sent.length, 0, 'declined: nothing sent');
  assert.ok(confirms[0].indexOf('Reset Cinema to LG’s default settings?') === 0, confirms[0]);
  assert.ok(confirms[0].indexOf('for Apple TV') !== -1);
  confirmAnswer = true;
  return context.resetPicture();
}).then(function () {
  assert.deepEqual(sent, [{ action: 'pictureReset', value: undefined }]);
  assert.strictEqual(els['pic-reset'].disabled, false);
  assert.strictEqual(loads, 1, 'the tab reads the settings again');
  console.log('  ✓ Reset asks first, then sends pictureReset and reads the tab again');
  console.log('ALL test-picture-reset-ui.js assertions passed!\n');
}).catch(function (e) { console.error(e); process.exit(1); });
