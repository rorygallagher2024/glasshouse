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
var html = fs.readFileSync(path.join(__dirname, '../server/assets/ui.html'), 'utf8');
assert.ok(/id="pic-saved"/.test(html) && /id="pic-day"/.test(html), 'the page has a place for them');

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
  document: { querySelector: function () { return null; }, addEventListener: function (type, fn) { if (type === 'click') clicks.push(fn); if (type === 'change') changes.push(fn); } }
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

// Sunrise and sunset in the same list as a set time
var dusk = { id: 'p3', called: 'Dusk', detail: 'Cinema', range: 'sdr', fits: true, at: { event: 'sunset', offset: -20 } };
function page(pictures, place, writable) { return context.savedPictures({ writable: writable !== false, saved: { pictures: pictures, place: place, undo: null } }); }
out = page([night], null);
assert.ok(/value="time" selected/.test(out) && /data-pic-at="p2"/.test(out), 'a set time as before');
assert.ok(!/pic-place/.test(out), 'no location asked for a set time');
out = page([dusk], null);
assert.ok(/value="sunset" selected/.test(out) && !/<time-box/.test(out) && /value="-20" selected>20 min before/.test(out));
assert.ok(/Add your location below/.test(out) && /<form class="pic-place"/.test(out) && /sent anywhere/.test(out));
dusk.next = new Date(2026, 11, 29, 15, 40).getTime();
out = page([dusk, night], { latitude: 51.5, longitude: -0.1, live: false, name: '' });
assert.ok(/Next at 15:40/.test(out) && /value="51.5"/.test(out) && /value="-0.1"/.test(out));
assert.strictEqual(out.match(/<form/g).length, 1, 'one location for all of them');
out = page([dusk], { latitude: 55.9, longitude: -4.3, live: true, name: 'Glasgow <1>' });
assert.ok(/Glasgow &lt;1/.test(out) && !/<form/.test(out) && !/55\.9/.test(out), 'the weather\'s place is named, not asked for');
out = page([dusk], { latitude: 51.5, longitude: -0.1, live: false, name: '' }, false);
assert.ok(/Sunset . 20 min before/.test(out) && !/<input|<button|<select|51\.5/.test(out));
changes[0]({ target: { value: 'sunrise', dataset: { picKind: 'p2' } } });
changes[0]({ target: { value: 'time', dataset: { picKind: 'p3' } } });
changes[0]({ target: { value: '45', dataset: { picOffset: 'p3', event: 'sunset' } } });
assert.deepEqual(sent.splice(0), [['pictureTime', { id: 'p2', at: { event: 'sunrise', offset: 0 } }], ['pictureTime', { id: 'p3', at: '' }],
  ['pictureTime', { id: 'p3', at: { event: 'sunset', offset: 45 } }]]);
console.log('  ✓ or sunrise and sunset, with one location for all of them');

// The day's schedule above the profiles
function plain(rows) {
  return rows.map(function (r) { return r.range + ' ' + r.parts.map(function (x) { return x.p.called + ' ' + x.from + '-' + x.to; }).join(', '); });
}
var day = { called: 'Day', range: 'sdr', at: { event: 'sunrise', offset: 0 }, next: new Date(2027, 0, 1, 8, 6).getTime(), levels: { backlight: 85 } };
var late = { called: 'Night <1>', range: 'sdr', at: '22:30', levels: { backlight: 25 } };
var film = { called: 'Film', range: 'hdr', at: '20:00' };
assert.deepEqual(plain(context.profileSchedule([late, day, film, { called: 'None', range: 'sdr', at: '' }])),
  ['sdr Day 486-1350, Night <1> 1350-486', 'hdr Film 1200-1200'], 'each lasts until the next one for the same kind of picture');
assert.deepEqual(plain(context.profileSchedule([late, { called: 'Dawn', range: 'sdr', at: { event: 'sunrise', offset: 0 } }])),
  ['sdr Night <1> 1350-1350'], 'without a location a sunrise has no time');
assert.deepEqual(plain(context.profileSchedule([late, { called: 'Twin', range: 'sdr', at: '22:30' }])), ['sdr Night <1> 1350-1350']);
var parts = context.profileSchedule([day, late])[0].parts;
[[0, 'Night <1>'], [485, 'Night <1>'], [486, 'Day'], [1349, 'Day'], [1350, 'Night <1>'], [1439, 'Night <1>']].forEach(function (x) {
  assert.strictEqual(context.partAt(parts, x[0]).p.called, x[1], 'at minute ' + x[0]);
});
var band = context.profileBand(parts, 600);
assert.strictEqual(band.match(/<i /g).length, 3, 'across midnight it is two blocks');
assert.strictEqual(band.match(/<b /g).length, 2, 'named once each');
assert.ok(/Night &lt;1/.test(band) && !/Night <1/.test(band), 'a name is escaped');
assert.ok(/--lit:0.85;padding-left:7\.917%/.test(band), 'the label keeps clear of the Now line');
assert.strictEqual(context.profileBand(context.profileSchedule([film])[0].parts, 600).match(/<i /g).length, 1, 'one profile is the whole day');
console.log('  \u2713 the schedule runs from each time to the next, across midnight');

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
