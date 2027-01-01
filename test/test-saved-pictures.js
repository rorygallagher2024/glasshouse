/**
 * test/test-saved-pictures.js - LG's picture settings kept under a name
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var saved = require('../server/lib/saved-pictures');
var say = require('../server/lib/say');

console.log('Running test-saved-pictures.js ...');

var dir = path.join(os.tmpdir(), 'glasshouse-savedpic-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);

/*
 * A TV that keeps a picture mode for each input and dynamic range, and the
 * settings of each mode for each input. inactive: greyed out in LG's menu.
 */
var tv = {
  input: 'hdmi1', range: 'sdr',
  mode: { 'hdmi1/sdr': 'expert1', 'hdmi1/hdr': 'hdrCinema', 'hdmi2/sdr': 'cinema', 'gallery/sdr': 'cinema' },
  sets: {},
  inactive: ['gamma'],
  refuse: {},
  writes: []
};
function fresh() {
  return { backlight: '80', contrast: '85', gamma: 'medium', sharpness: 10, energySaving: 'off', blackLevel: { ntsc: 'auto' },
    whiteBalanceRed: [0, 0, 0], whiteBalanceIre: [5, 50, 100], pictureSettingModified: { expert1: false, cinema: false, hdrCinema: false } };
}
function mode() { return tv.mode[tv.input + '/' + tv.range]; }
function sets() { var k = tv.input + '/' + mode(); return tv.sets[k] || (tv.sets[k] = fresh()); }
function copy(o) { return JSON.parse(JSON.stringify(o)); }
function luna(uri, p, cb) {
  assert.strictEqual(p.category, 'picture');
  if (/getSystemSettings$/.test(uri)) {
    var s = copy(sets());
    s.pictureMode = mode();
    return cb({ returnValue: true, settings: s, dimension: { input: tv.input, pictureMode: mode(), dynamicRange: tv.range } });
  }
  if (/getSystemSettingDesc$/.test(uri)) {
    return cb({ returnValue: true, results: p.keys.map(function (k) {
      if (k === 'pictureMode') {
        return { key: k, values: { arrayExt: [{ value: 'expert1' }, { value: 'cinema' }, { value: 'hdrCinema', visible: tv.range === 'hdr' }, { value: 'game', active: false }] } };
      }
      return { key: k, ui: { visible: true, active: tv.inactive.indexOf(k) === -1 } };
    }) });
  }
  // LG's defaults: an error for the keys it has none for, with the rest.
  if (/getSystemSettingFactoryValue$/.test(uri)) return cb(tv.factory ? { returnValue: false, errorKey: ['energySaving'], settings: copy(tv.factory) } : { returnValue: false });
  assert.ok(/setSystemSettings$/.test(uri), uri);
  tv.writes.push(copy(p.settings));
  var bad = Object.keys(p.settings).filter(function (k) { return tv.refuse[k]; });
  if (bad.length) return cb({ returnValue: false, errorKey: bad, errorText: 'There is No matched extended item: ' + bad[0] });
  if (p.settings.pictureMode) { tv.mode[tv.input + '/' + tv.range] = p.settings.pictureMode; return cb({ returnValue: true }); }
  for (var k in p.settings) sets()[k] = copy(p.settings[k]);
  cb({ returnValue: true });
}
var cleared = 0;
saved.init({ luna: luna, lunaCached: function (u, p, ttl, cb) { luna(u, p, cb); }, clearLunaCache: function () { cleared++; }, stateDir: dir,
  setTimeout: function (fn) { fn(); } });

// Every answer here comes back at once.
function now(fn) { var out, args = [].slice.call(arguments, 1); fn.apply(null, args.concat([function (r) { out = r; }])); assert.ok(out, 'answered'); return out; }
function list() { return now(saved.list); }
function onDisk() { return JSON.parse(fs.readFileSync(path.join(dir, 'saved-pictures.json'), 'utf8')); }

// 1. Saved: the settings LG's menu offers in this mode, and none of the source's
assert.deepEqual(list(), { pictures: [], undo: null });
assert.strictEqual(now(saved.save, '   ').ok, false, 'a name is needed');
assert.deepEqual(now(saved.save, '  Night   film '), { ok: true, id: 'p1' });
var p = onDisk().pictures[0];
assert.strictEqual(p.called, 'Night film');
assert.strictEqual(p.mode, 'expert1');
assert.strictEqual(p.range, 'sdr');
assert.deepEqual(Object.keys(p.settings).sort(), ['backlight', 'contrast', 'energySaving', 'sharpness', 'whiteBalanceRed']);
assert.strictEqual(tv.writes.length, 0, 'saving changes nothing on the TV');
assert.strictEqual(list().pictures[0].on, true);
assert.deepEqual(list().pictures[0].levels, { backlight: 80, contrast: 85, sharpness: 10 });
console.log('  ✓ a saved picture is the mode and the settings its menu offers');

// What a card says beyond the four levels
assert.deepEqual(p.changed, undefined, 'not guessed at without LG\'s defaults');
assert.deepEqual(list().pictures[0].more.map(function (x) { return [x.title || x.group, x.label, x.changed]; }),
  [['Energy saving step', 'Off', false], ['whiteBalance', undefined, false]]);
tv.factory = { backlight: 80, contrast: '85', sharpness: 10, superResolution: 'low', whiteBalanceRed: [0, 0, 0] };
sets().superResolution = 'off';
sets().whiteBalanceRed = [0, 4, 0];
sets().eyeComfortMode = 'on';
assert.ok(now(saved.save, 'Night film').ok);
assert.deepEqual(onDisk().pictures[0].changed.sort(), ['eyeComfortMode', 'superResolution', 'whiteBalanceRed']);
var said = list().pictures[0].more;
assert.deepEqual(said.filter(function (x) { return x.changed; }).map(function (x) { return [x.title || x.group, x.on === undefined ? x.label : x.on]; }),
  [['Reduce blue light', true], ['Super resolution', 'Off'], ['whiteBalance', undefined]], 'a small setting that was changed is named');
assert.ok(JSON.stringify(said).indexOf('[0,4,0]') === -1, 'without the calibration itself');
delete sets().superResolution; delete sets().eyeComfortMode;
sets().whiteBalanceRed = [0, 0, 0];
tv.factory = null;
now(saved.save, 'Night film');
console.log('  ✓ and its card names what is not LG\'s default');

// 2. Applied: one write of what differs, marking the mode as adjusted as LG does
sets().backlight = 30;
sets().whiteBalanceRed = [0, 4, 0];
assert.strictEqual(list().pictures[0].on, false);
tv.writes = [];
assert.deepEqual(now(saved.apply, 'p1'), { ok: true });
assert.deepEqual(tv.writes, [{ backlight: '80', whiteBalanceRed: [0, 0, 0], pictureSettingModified: { expert1: true, cinema: false, hdrCinema: false } }]);
assert.strictEqual(list().pictures[0].on, true);
tv.writes = [];
assert.deepEqual(now(saved.apply, 'p1'), { ok: true });
assert.deepEqual(tv.writes, [], 'nothing is written where nothing differs');
console.log('  ✓ applying writes only what differs, in one write');

// 3. What it replaced comes back
assert.deepEqual(list().undo, { called: 'Night film', detail: list().pictures[0].detail });
assert.deepEqual(now(saved.undo), { ok: true });
assert.strictEqual(sets().backlight, 30);
assert.deepEqual(sets().whiteBalanceRed, [0, 4, 0]);
assert.strictEqual(list().undo, null);
assert.strictEqual(now(saved.undo).ok, false, 'once');
console.log('  ✓ the picture it replaced can be put back');

// 4. Going between saved pictures keeps the undo of the one that was never saved
now(saved.save, 'Day');
sets().backlight = 55;                       // adjusted since, and saved nowhere
now(saved.apply, 'p1');
now(saved.apply, 'p2');
now(saved.apply, 'p1');
assert.deepEqual(now(saved.undo), { ok: true });
assert.strictEqual(sets().backlight, 55, 'the unsaved picture, not the last saved one');
now(saved.apply, 'p1');
now(saved.undo);
now(saved.save, 'Kept');
now(saved.apply, 'p1');
now(saved.apply, 'p3');
assert.strictEqual(list().undo, null, 'nothing to put back between two saved pictures');
now(saved.remove, 'p3');
console.log('  ✓ an unsaved picture is not lost by trying one saved picture after another');

// 5. Another mode, and back to it
tv.mode['hdmi1/sdr'] = 'cinema';
sets().contrast = '70';
now(saved.apply, 'p1');
assert.strictEqual(mode(), 'expert1');
assert.strictEqual(list().undo.detail, 'Cinema');
now(saved.undo);
assert.strictEqual(mode(), 'cinema');
assert.strictEqual(tv.sets['hdmi1/expert1'].backlight, 55, 'and the mode it changed is as it was');
console.log('  ✓ the picture mode is changed with it, and put back');

// For Home Assistant: every one by name, and the one on screen
now(saved.apply, 'p1');
assert.deepEqual(saved.all()[0], { id: 'p1', called: 'Night film' });
var using = null;
saved.current(function (id) { using = id; });
assert.strictEqual(using, 'p1');
now(saved.undo);
saved.current(function (id) { using = id; });
assert.notStrictEqual(using, 'p1');
console.log('  ✓ the one on screen is known by its id');

// 6. An SDR picture leaves HDR alone
tv.range = 'hdr';
tv.writes = [];
var r = now(saved.apply, 'p1');
assert.strictEqual(r.ok, false);
assert.strictEqual(r.error, 'This profile is for SDR, and HDR is on screen.');
assert.deepEqual(tv.writes, []);
assert.strictEqual(list().pictures[0].fits, false);
tv.range = 'sdr';
console.log('  ✓ a picture is only applied to the dynamic range it was saved in');

// 7. A B8 refuses a whole write for one value it does not take
tv.mode['hdmi1/sdr'] = 'expert1';
sets().sharpness = 40;
tv.refuse = { sharpness: true };
r = now(saved.apply, 'p1');
assert.strictEqual(sets().backlight, '80', 'the rest is still written');
assert.strictEqual(r.ok, false);
assert.strictEqual(r.error, 'The TV did not accept these settings: Sharpness. The rest were changed.');
tv.refuse = {};
console.log('  ✓ a refused setting is named, and the others are applied');

// 8. A mode the TV does not offer now, and Gallery's locked picture
var kept = onDisk();
kept.pictures[0].mode = 'game';
fs.writeFileSync(path.join(dir, 'saved-pictures.json'), JSON.stringify(kept));
tv.writes = [];
assert.strictEqual(now(saved.apply, 'p1').ok, false);
tv.input = 'gallery';
assert.strictEqual(now(saved.apply, 'p2').ok, false);
assert.strictEqual(now(saved.save, 'Gallery').ok, false);
assert.deepEqual(tv.writes, []);
console.log('  ✓ nothing is written in a mode not offered, or over Gallery');

// 9. The undo belongs to the input it was made on
tv.input = 'hdmi2';
assert.strictEqual(list().undo, null);
assert.strictEqual(now(saved.undo).ok, false);
tv.input = 'hdmi1';
console.log('  ✓ another input does not get this one\'s picture back');

// 10. Same name replaces, a removed one is gone, and there is a limit
assert.strictEqual(now(saved.save, 'NIGHT FILM').id, 'p1');
assert.strictEqual(onDisk().pictures[0].mode, 'expert1');
assert.strictEqual(now(saved.remove, 'p1').ok, true);
assert.strictEqual(now(saved.remove, 'p1').ok, false);
assert.strictEqual(now(saved.apply, 'p1').ok, false);
assert.strictEqual(now(saved.save, 'Third').id, 'p3', 'an id is not used again while a later one is kept');
for (var i = 0; i < 18; i++) assert.strictEqual(now(saved.save, 'n' + i).ok, true);
assert.strictEqual(now(saved.save, 'one more').ok, false);
assert.strictEqual(now(saved.save, 'Third').ok, true, 'replacing is still possible');
console.log('  ✓ a name is used once, and there is room for twenty');

// 11. The owner's name is never translated, though it reads as a message here
say.msg('test.savedPic.night', 'Night');
now(saved.remove, 'p3');
now(saved.save, 'Night');
var dict = { 'test.savedPic.night': { from: 'Night', text: 'Nacht' } };
var body = JSON.parse(JSON.stringify(list()));
Object.keys(body.pictures[0]).forEach(function (k) {
  if (body.pictures[0][k] === body.pictures[0].called) assert.ok(!say.DISPLAY_FIELDS[k], k + ' is a field say.js translates');
});
assert.ok(say.DISPLAY_FIELDS.detail && !say.DISPLAY_FIELDS.called && dict);
console.log('  ✓ a saved picture\'s name is not in a field that is translated');

// 12. A file that is not what this writes is passed over
fs.writeFileSync(path.join(dir, 'saved-pictures.json'), '{"pictures":[null,{"id":"p1"},7],"undo":{}}');
assert.deepEqual(list(), { pictures: [], undo: null });
fs.writeFileSync(path.join(dir, 'saved-pictures.json'), 'not json');
assert.deepEqual(list(), { pictures: [], undo: null });
assert.ok(cleared > 10, 'the cached picture settings are dropped after each');

fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
fs.rmdirSync(dir);
console.log('test-saved-pictures.js: ALL PASSED');
