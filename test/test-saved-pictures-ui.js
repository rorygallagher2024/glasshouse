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

var clicks = [], sent = [], confirms = [], agree = true, errors = [];
var changes = [], submits = [], typing = [];
var context = {
  inUseBadge: function () { return '<span class="in-use">In use</span>'; },
  Promise: Promise, JSON: JSON,
  q: function () { return { hidden: false, innerHTML: '' }; },
  t: function (key, text, vars) { return String(text).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? vars[k] : m; }); },
  clockTime: function (at) { return at; },
  esc: function (text) { return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); },
  confirm: function (text) { confirms.push(text); return agree; },
  noteError: function (el, text) { errors.push(text); },
  api: function (path) { return path; },
  fetch: function (path, o) { var b = JSON.parse(o.body); sent.push([b.action, b.value]); return Promise.resolve({ json: function () { return Promise.resolve({ ok: true }); } }); },
  sendCommand: function (action, value) { sent.push([action, value]); return Promise.resolve({ ok: true }); },
  setTimeout: function () {}, clearTimeout: function () {},
  document: { querySelector: function () { return null; }, addEventListener: function (type, fn) { if (type === 'click') clicks.push(fn); if (type === 'change') changes.push(fn); if (type === 'submit') submits.push(fn); if (type === 'input') typing.push(fn); } }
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
assert.ok(/id="pic-undo"/.test(out) && /Switched to Night/.test(out));
assert.ok(/already saved as Day &lt;1/.test(out) && !/<form/.test(out) && !/data-pic-update/.test(out), 'nothing new to save while the picture is one of them');
var moved = saved.pictures.map(function (p) { return Object.assign({}, p, { on: false }); });
var rows = [{ id: 'pictureMode', value: 'c', choices: [{ value: 'c', label: 'Cinema' }] }, { id: 'backlight', title: 'Panel brightness', value: 42 }];
out = context.savedPictures({ writable: true, rows: rows, dimension: { dynamicRange: 'sdr' }, saved: { pictures: moved, undo: null } });
assert.ok(/<form class="pic-profile pic-new"/.test(out) && /<dd>42<\/dd>/.test(out), 'a changed picture can be saved, with what it is');
assert.deepEqual((out.match(/data-pic-update="\w+"/g) || []), ['data-pic-update="p1"', 'data-pic-update="p2"'], 'or take the place of one it fits');
out = context.savedPictures({ writable: true, rows: rows, dimension: { dynamicRange: 'sdr' }, saved: { pictures: [], undo: null } });
assert.ok(/class="pic-intro"/.test(out) && /Cinema . SDR/.test(out) && /class="pic-steps"/.test(out), 'with none yet, what they are for and the first to save');
assert.ok(!/id="pic-undo"/.test(context.savedPictures({ writable: true, saved: { pictures: saved.pictures, undo: null } })));
console.log('  ✓ each profile can be used, is in use, or says what it is for');

var locked = context.savedPictures({ writable: false, saved: saved });
assert.ok(!/<button/.test(locked) && /Night/.test(locked), 'with controls off they are only listed');
assert.strictEqual(context.savedPictures({ writable: false, saved: { pictures: [], undo: null } }), '');
console.log('  ✓ nothing can be pressed with controls off');

out = context.savedPictures({ writable: true, saved: saved });
assert.ok(/value="off" selected/.test(out) && !/<time-box/.test(out) && !/How daily times work/.test(out), 'no time yet');
var night = { id: 'p2', called: 'Night', detail: 'Cinema', range: 'sdr', on: false, fits: true, at: '21:30' };
out = context.savedPictures({ writable: true, saved: { pictures: [night], undo: null } });
assert.ok(/value="21:30"/.test(out) && /value="time" selected/.test(out) && /How daily times work/.test(out));
out = context.savedPictures({ writable: false, saved: { pictures: [night], undo: null } });
assert.ok(/Use every day: 21:30/.test(out) && !/<input|<button/.test(out));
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
assert.strictEqual(out.match(/<form class="pic-place"/g).length, 1, 'one location for all of them');
out = page([dusk], { latitude: 55.9, longitude: -4.3, live: true, name: 'Glasgow <1>' });
assert.ok(/Glasgow &lt;1/.test(out) && !/<form class="pic-place"/.test(out) && !/55\.9/.test(out), 'the weather\'s place is named, not asked for');
out = page([dusk], { latitude: 51.5, longitude: -0.1, live: false, name: '' }, false);
assert.ok(/Sunset . 20 min before/.test(out) && !/<input|<button|<select|51\.5/.test(out));
changes[0]({ target: { value: 'sunrise', dataset: { picKind: 'p2' } } });
changes[0]({ target: { value: 'time', dataset: { picKind: 'p3' } } });
changes[0]({ target: { value: '45', dataset: { picOffset: 'p3', event: 'sunset' } } });
assert.deepEqual(sent.splice(0), [['pictureTime', { id: 'p2', at: { event: 'sunrise', offset: 0 } }], ['pictureTime', { id: 'p3', at: '' }],
  ['pictureTime', { id: 'p3', at: { event: 'sunset', offset: 45 } }]]);
console.log('  ✓ or sunrise and sunset, with one location for all of them');

// Why the times are not changing what is on screen
function note(range, pictures) {
  var x = /<div class="pic-note" role="status">([^<]*)/.exec(context.savedPictures({ writable: true, dimension: { dynamicRange: range }, saved: { pictures: pictures, undo: null } }));
  return x ? x[1] : '';
}
var early = { id: 'a', called: 'Day', detail: 'Cinema', range: 'sdr', at: '07:00', on: true }, later = { id: 'b', called: 'Night', detail: 'Cinema', range: 'sdr', at: '17:00' };
assert.strictEqual(note('sdr', [early, later]), '', 'nothing to say while they work');
assert.ok(/^HDR is on screen, so your SDR times are waiting/.test(note('hdr', [Object.assign({}, early, { on: false }), later])));
assert.ok(/one of your profiles/.test(note('sdr', [Object.assign({}, early, { on: false }), later])), 'one changed by hand');
assert.ok(/^Night stays on .* another SDR profile/.test(note('sdr', [Object.assign({}, early, { at: '' }), later])), 'nothing to switch back to');
assert.strictEqual(note('hdr', [Object.assign({}, early, { at: '' })]), '', 'no times at all');
out = context.savedPictures({ writable: true, dimension: { dynamicRange: 'hdr' }, saved: { pictures: [early, later], undo: null } });
assert.ok(out.indexOf('>SDR</div>') !== -1 && out.indexOf('>HDR <span>On screen now') > out.indexOf('data-pic-kind="b"'), 'a group for each kind');
assert.ok(out.indexOf('pic-new') > out.indexOf('On screen now'), 'a new one goes with its own kind');
out = context.otherSettings([{ title: 'Super resolution', label: 'Off', changed: true }, { title: 'Real Cinema', on: true, changed: false }, { group: 'cms', changed: true }], 'a');
assert.strictEqual(out.split('<details')[0].match(/<dt>/g).length, 2, 'only what was changed is in view');
assert.ok(/Super resolution<\/dt><dd>Off/.test(out) && /Colour management<\/dt><dd>Adjusted/.test(out) && /Real Cinema<\/dt><dd>On/.test(out.split('<details')[1]));
out = context.savedPictures({ writable: true, dimension: { dynamicRange: 'sdr' }, saved: { pictures: [later], undo: null }, rows: [
  { id: 'backlight', title: 'Panel brightness', section: 'picture', type: 'number', value: 81 },
  { id: 'contrast', title: 'Contrast', section: 'picture', type: 'number', value: 85, active: false }] });
var fresh = out.slice(out.indexOf('pic-new'));
assert.ok(/won.t be saved: Contrast\./.test(fresh) && fresh.indexOf('<dd>81') !== -1 && fresh.indexOf('<dd>85') === -1, 'only what would be saved');
console.log('  \u2713 a card says what else was changed, and the page why a time is waiting');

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
  var target = { closest: function (sel) { return sel.indexOf('#pic-saved button') === 0 ? b : null; } };
  return Promise.all(clicks.map(function (fn) { return fn({ preventDefault: function () {}, target: target }); }));
}
function save(name) {
  var field = { value: name, focus: function () {} };
  var form = { id: 'pic-new', elements: { called: field }, querySelector: function () { return {}; } };
  submits[0]({ preventDefault: function () {}, target: form });
  return new Promise(function (done) { setImmediate(done); });
}
press('', { picApply: 'p2' }).then(function () {
  assert.deepEqual(sent.splice(0), [['pictureApply', 'p2']]);
  assert.strictEqual(confirms.length, 0, 'switching is one press');
  agree = false;
  return press('', { picForget: 'p2', called: 'Night' });
}).then(function () {
  assert.strictEqual(sent.length, 0, 'deleting asks first');
  agree = true;
  return press('', { picForget: 'p2', called: 'Night' });
}).then(function () {
  assert.deepEqual(sent.splice(0), [['pictureForget', 'p2']]);
  return press('pic-undo');
}).then(function () {
  assert.deepEqual(sent.splice(0), [['pictureUndo', undefined]]);
  return save('  ');
}).then(function () {
  assert.strictEqual(sent.length, 0);
  assert.deepEqual(errors, ['Give the profile a name first.'], 'a name is needed');
  return save(' Evening ');
}).then(function () {
  assert.deepEqual(sent.splice(0), [['pictureSave', 'Evening']]);
  vm.runInContext('pictureSaved = { pictures: [{ id: "p2", called: "Night" }] }', context);
  agree = false;
  return save('night').then(function () { return press('', { picUpdate: 'p2', called: 'Night' }); });
}).then(function () {
  assert.strictEqual(sent.length, 0, 'replacing one asks first');
  agree = true;
  return press('', { picUpdate: 'p2', called: 'Night' });
}).then(function () {
  assert.deepEqual(sent, [['pictureSave', 'Night']]);
  console.log('  \u2713 switching is one press, deleting and replacing ask first, and saving needs a name');
  console.log('test-saved-pictures-ui.js: ALL PASSED');
}).catch(function (e) { console.error(e.stack); process.exit(1); });
