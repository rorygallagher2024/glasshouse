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

// The shapes lgsettings.js's lgsControl gives each kind of setting.
function stubControl(r) {
  if (r.type === 'choice') {
    return '<select data-lgs="' + r.id + '">' + r.choices.map(function (c) { return '<option value="' + c.value + '">' + c.label + '</option>'; }).join('') + '</select>';
  }
  if (r.type === 'number') {
    return '<label class="lgs-range"><input type="range" data-lgs="' + r.id + '" min="' + r.min + '" max="' + r.max + '" value="' + r.value + '"><span class="num">' + r.value + '</span></label>';
  }
  return '<button type="button" class="pill" data-lgs="' + r.id + '">' + (r.on ? 'On' : 'Off') + '</button>';
}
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
  lgsControl: function (r) { return stubControl(r); },
  lgsRow: function (r) {
    return '<div class="prot-row"><div class="prot-main"><div class="prot-title">' + r.title + '</div><div class="prot-desc">' + (r.desc || '') +
      '</div></div><div class="prot-status">' + stubControl(r) + '</div></div>';
  },
  lgsInactive: function () { return ''; },
  setTimeout: function () {},
  clearTimeout: function () {},
  document: { addEventListener: function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); } }
};
vm.runInNewContext(source, context, { filename: 'picture.js' });
context.loadPicture = function () { loads++; };

function row(r) { return context.pictureRow(r); }

var counter = {}, changes = {};
els['pic-diffs'] = { querySelector: function (key) { return key === 'summary span' ? counter : changes; } };
context.pictureDifferences([
  { type: 'number', title: 'Contrast', def: 85, value: '85' },
  { type: 'number', title: 'Black level', value: 51 },
  { type: 'switch', title: 'Cinema', on: false, def: true },
  { type: 'choice', title: 'Gamma', def: 'medium', value: 'high1',
    choices: [{ value: 'medium', label: '2.2' }, { value: 'high1', label: '2.4' }] }
]);
assert.strictEqual(counter.textContent, '2');
assert.ok(changes.innerHTML.indexOf('On → <b>Off</b>') !== -1);
assert.ok(changes.innerHTML.indexOf('2.2 → <b>2.4</b>') !== -1);
context.pictureDifferences([]);
assert.strictEqual(els['pic-diffs'].hidden, true);

// A slider gets a mark at LG's value under its track, which puts it back.
vm.runInContext('pictureWritable = true', context);
var off = row({ id: 'backlight', title: 'OLED light', type: 'number', min: 0, max: 100, value: 40, def: 80, section: 'picture' });
assert.ok(/<span class="pic-rng"><input type="range"[^>]*><button type="button" class="pic-tick" style="--at:0\.8000" data-lgs-def="backlight" data-def="80"/.test(off), off);
assert.ok(off.indexOf('aria-label="OLED light: Default value: 80. Put back LG’s default"') !== -1, off);
assert.ok(/<span class="num">40<\/span>/.test(off), 'the value stays beside the slider');
var temp = row({ id: 'colorTemperature', title: 'Colour temperature', type: 'number', min: -50, max: 50, value: 0, def: -30, track: 'temperature', section: 'picture' });
assert.ok(temp.indexOf('--at:0.2000') !== -1 && temp.indexOf('Default value: Warm 30') !== -1, 'placed and named as the slider reads');
var same = row({ id: 'contrast', title: 'Contrast', type: 'number', min: 0, max: 100, value: 85, def: 85, section: 'picture' });
assert.ok(same.indexOf('pic-tick') !== -1, 'the mark shows at LG\'s value whether or not the setting is there');
// A list names LG's value as the default.
var choice = row({ id: 'gamma', title: 'Gamma', type: 'choice', value: 'high1', def: 'medium',
  choices: [{ value: 'medium', label: '2.2' }, { value: 'high1', label: '2.4' }], section: 'picture' });
assert.ok(choice.indexOf('<option value="medium">2.2 (default)</option>') !== -1, choice);
assert.ok(choice.indexOf('<option value="high1">2.4</option>') !== -1);
// A switch says it in its description, only where it differs.
var sw = row({ id: 'realCinema', title: 'Real Cinema', desc: 'Plays films at their own frame rate.', type: 'switch', on: false, def: true, section: 'picture' });
assert.ok(sw.indexOf('Plays films at their own frame rate. <span class="pic-def-note">Default value: On.</span>') !== -1, sw);
var swSame = row({ id: 'realCinema', title: 'Real Cinema', desc: 'x', type: 'switch', on: true, def: true, section: 'picture' });
assert.ok(swSame.indexOf('pic-def-note') === -1);
// Nothing in a warning colour, and nothing without a default.
assert.ok([off, choice, sw].every(function (h) { return h.indexOf('pic-def ') === -1 && h.indexOf('warn') === -1; }));
var none = row({ id: 'pictureMode', title: 'Picture mode', type: 'choice', value: 'cinema', choices: [{ value: 'cinema', label: 'Cinema' }], section: 'picture' });
assert.ok(none.indexOf('default') === -1 && none.indexOf('pic-') === -1, 'no marker without a default');
// Read only: the mark shows where LG's value is, but is not a button.
vm.runInContext('pictureWritable = false', context);
var readOnly = row({ id: 'backlight', title: 'OLED light', type: 'number', min: 0, max: 100, value: 40, def: 80, section: 'picture' });
assert.ok(/<span class="pic-tick" style="--at:0\.8000" title="Default value: 80"><\/span>/.test(readOnly), readOnly);
console.log('  ✓ each setting shows LG\'s default the way its control would, in no warning colour');

// Pressing the default writes just that setting back.
var button = { dataset: { lgsDef: 'backlight', def: '80' }, disabled: false };
listeners.click.forEach(function (fn) { fn({ preventDefault: function () {}, target: { closest: function (sel) { return /data-lgs-def/.test(sel) ? button : null; } } }); });
assert.deepEqual(lgsSet, [{ id: 'backlight', value: 80 }]);
assert.strictEqual(button.disabled, true);
console.log('  ✓ pressing the default puts that one setting back');

// Multipoint white balance: a row per signal level, a slider per colour, each
// naming its point, with LG's default as on any slider.
vm.runInContext('pictureWritable = true', context);
var table = context.pointsTable({ id: 'wbPoints', title: 'Points', desc: 'Each level.', type: 'points', section: 'picture',
  levels: ['2.5', '50'], channels: [{ channel: 'red', min: -50, max: 50, values: [0, 3], def: [0, 0] },
    { channel: 'luminance', min: -50, max: 50, values: [0, 0] }] });
assert.ok(table.indexOf('<div class="in">2.5%</div>') !== -1 && table.indexOf('<div class="in">50%</div>') !== -1, table);
assert.ok(/<input type="range" data-wbp="1:red" data-lgs="wbPoints"[^>]*value="3"/.test(table), table);
assert.ok(table.indexOf('data-wbp="0:luminance"') !== -1);
assert.ok(table.indexOf('data-def="{&quot;point&quot;:1,&quot;channel&quot;:&quot;red&quot;,&quot;value&quot;:0}"') !== -1, 'the mark puts back that point');
assert.strictEqual((table.match(/pic-tick/g) || []).length, 2, 'only where LG gives a default');
assert.ok(table.indexOf('style="--wbp-n:2"') !== -1, 'a column for each channel the TV shows');
lgsSet = [];
var pointButton = { dataset: { lgsDef: 'wbPoints', def: '{"point":1,"channel":"red","value":0}' }, disabled: false };
listeners.click.forEach(function (fn) { fn({ preventDefault: function () {}, target: { closest: function (sel) { return /data-lgs-def/.test(sel) ? pointButton : null; } } }); });
assert.deepEqual(lgsSet, [{ id: 'wbPoints', value: { point: 1, channel: 'red', value: 0 } }]);
console.log('  ✓ multipoint white balance has a slider per colour and level, each with LG\'s default');

// In HDR the points are code values (#1968), shown as LG's menu shows them.
var codeTable = context.pointsTable({ id: 'wbPoints', title: 'Points', desc: 'Each level.', type: 'points', section: 'picture',
  unit: 'code', levels: ['15', '1023'], channels: [{ channel: 'red', min: -50, max: 50, values: [0, 3], def: [0, 0] }] });
assert.ok(codeTable.indexOf('<div class="in">1023</div>') !== -1 && codeTable.indexOf('%<') === -1, codeTable);
assert.ok(codeTable.indexOf('>Code value<') !== -1, codeTable);
assert.ok(codeTable.indexOf('Red at code value 1023') !== -1, codeTable);
console.log('  ✓ HDR points are labelled by code value, without a percentage');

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
  // White balance Reset, at the end of the fold, asks first as well.
  var wbRow = context.wbResetRow();
  assert.ok(/id="pic-wb-reset"[^>]*onclick="resetWhiteBalance\(\)"/.test(wbRow), wbRow);
  els['pic-wb-reset'] = { disabled: false };
  sent = []; confirms = []; confirmAnswer = false;
  return context.resetWhiteBalance();
}).then(function () {
  assert.strictEqual(sent.length, 0, 'declined: nothing sent');
  assert.ok(confirms[0].indexOf('Reset the white balance of Cinema to LG’s defaults?') === 0, confirms[0]);
  assert.ok(confirms[0].indexOf('for Apple TV') !== -1);
  confirmAnswer = true;
  return context.resetWhiteBalance();
}).then(function () {
  assert.deepEqual(sent, [{ action: 'whiteBalanceReset', value: undefined }]);
  assert.strictEqual(els['pic-wb-reset'].disabled, false);
  assert.strictEqual(loads, 2);
  console.log('  ✓ White balance Reset asks first, then sends whiteBalanceReset and reads the tab again');
  console.log('ALL test-picture-reset-ui.js assertions passed!\n');
}).catch(function (e) { console.error(e); process.exit(1); });
