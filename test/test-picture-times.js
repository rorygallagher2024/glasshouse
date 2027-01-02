/**
 * test/test-picture-times.js - picture profiles used at a time of day
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var saved = require('../server/lib/saved-pictures');
var times = require('../server/lib/picture-times');

console.log('Running test-picture-times.js ...');

var dir = path.join(os.tmpdir(), 'glasshouse-pictimes-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);

// A TV in one picture mode, with settings for each input and dynamic range.
var tv = { input: 'hdmi1', range: 'sdr', sets: {}, on: true, clock: true, writes: 0, refuse: false };
var wall = Date.UTC(2026, 11, 22, 12, 0);
// The weather's place on Glasshouse Home.
var home = null;
var realNow = Date.now;
Date.now = function () { return wall; };
function sets() { var k = tv.input + '/' + tv.range; return tv.sets[k] || (tv.sets[k] = { backlight: 80, contrast: 85 }); }
function luna(uri, p, cb) {
  if (/getSystemTime$/.test(uri)) {
    // An hour ahead of UTC.
    var d = new Date(wall + 3600000);
    return cb(tv.clock ? { returnValue: true, localtime: { hour: d.getUTCHours(), minute: d.getUTCMinutes() } } : { returnValue: false });
  }
  if (/getSystemSettings$/.test(uri)) {
    return cb({ returnValue: true, settings: { pictureMode: 'cinema', backlight: sets().backlight, contrast: sets().contrast },
      dimension: { input: tv.input, pictureMode: 'cinema', dynamicRange: tv.range } });
  }
  if (/getSystemSettingDesc$/.test(uri)) return cb({ returnValue: true, results: p.keys.map(function (k) { return { key: k }; }) });
  if (/getSystemSettingFactoryValue$/.test(uri)) return cb({ returnValue: false });
  tv.writes++;
  if (tv.refuse) return cb({ returnValue: true });
  ['backlight', 'contrast'].forEach(function (k) { if (p.settings[k] !== undefined) sets()[k] = p.settings[k]; });
  cb({ returnValue: true });
}
saved.init({ luna: luna, lunaCached: function (u, p, ttl, cb) { luna(u, p, cb); }, stateDir: dir, setTimeout: function (fn) { fn(); },
  homePlace: function () { return home; } });
times.init({ luna: luna, saved: saved, liveState: { state: { snapshot: function () { return { power: { systemOn: tv.on } }; }, onChange: function () {} } } });

function call(fn) { var out, args = [].slice.call(arguments, 1); fn.apply(null, args.concat([function (r) { out = r; }])); assert.ok(out, 'answered'); return out; }
function light() { return sets().backlight; }
// To a local time on a day in December.
function goTo(day, clock) { var m = clock.split(':'); wall = Date.UTC(2026, 11, day, Number(m[0]) - 1, Number(m[1])); }
function tick(day, clock) { goTo(day, clock); times.check(); return light(); }

goTo(22, '13:00');
call(saved.save, 'Day');
sets().backlight = 30;
call(saved.save, 'Night');
assert.strictEqual(tick(22, '13:01'), 30, 'nothing without a time');
assert.strictEqual(call(saved.setTime, 'p1', '7:00').ok, false);
assert.strictEqual(call(saved.setTime, 'p9', '07:00').ok, false);
assert.deepEqual(call(saved.setTime, 'p1', '07:00'), { ok: true });
assert.deepEqual(call(saved.setTime, 'p2', '21:00'), { ok: true });
assert.deepEqual(call(saved.list).pictures.map(function (p) { return p.at; }), ['07:00', '21:00']);
call(saved.apply, 'p1');
assert.strictEqual(tick(22, '13:05'), 80);
assert.strictEqual(tick(22, '20:59'), 80, 'not before');
assert.strictEqual(tick(22, '21:00'), 30, 'at its time');
assert.strictEqual(tick(23, '06:59'), 30, 'through the night');
assert.strictEqual(tick(23, '07:00'), 80, 'and back in the morning');
console.log('  ✓ each is used from its time until the next one\'s');

// One set for a time that has gone by today is for tomorrow
goTo(23, '13:00');
call(saved.setTime, 'p2', '12:00');
assert.strictEqual(tick(23, '13:01'), 80);
assert.strictEqual(tick(24, '12:00'), 30);
call(saved.setTime, 'p2', '21:00');
assert.strictEqual(tick(24, '13:00'), 30, 'changing a time changes no picture');
assert.strictEqual(tick(25, '07:00'), 80);
console.log('  ✓ setting a time changes nothing until it comes');

// Chosen by hand, it stays until the next time
assert.strictEqual(tick(25, '21:00'), 30);
goTo(25, '22:00');
call(saved.apply, 'p1');
assert.strictEqual(tick(25, '22:01'), 80);
assert.strictEqual(tick(26, '02:00'), 80);
goTo(26, '20:00');
call(saved.apply, 'p1');
assert.strictEqual(tick(26, '21:00'), 30);
console.log('  ✓ one chosen by hand stays until the next time');

// A TV that was off, and another input, as each comes on screen
tv.on = false;
assert.strictEqual(tick(27, '07:00'), 30, 'not while off');
tv.on = true;
assert.strictEqual(tick(27, '09:30'), 80, 'once it is on again');
tv.input = 'hdmi2';
sets().backlight = 30;
assert.strictEqual(tick(27, '09:31'), 80, 'an input on one of the profiles follows');
console.log('  ✓ a TV that was off and another input follow as they come on screen');

// A picture saved nowhere is never written over
tv.input = 'hdmi3';
sets().backlight = 55;
var before = tv.writes;
assert.strictEqual(tick(27, '21:00'), 55);
tv.range = 'hdr';
assert.strictEqual(tick(27, '21:01'), 80, 'and neither is HDR by a profile for SDR');
assert.strictEqual(tv.writes, before, 'nothing was written');
tv.range = 'sdr';
tv.input = 'hdmi1';
sets().backlight = 81;                 // as a picture dimmed while muted
assert.strictEqual(tick(27, '21:02'), 81);
sets().backlight = 80;
assert.strictEqual(tick(27, '21:05'), 30, 'used once the picture is a saved one again');
console.log('  ✓ a picture that is not a saved one is left as it is');

// HDR on screen at the time: nothing changes, until SDR is back
tv.input = 'hdmi1';
tv.range = 'hdr';
before = tv.writes;
call(saved.apply, 'p1');
assert.strictEqual(tv.writes, before, 'an SDR profile is not used by hand either');
assert.strictEqual(tick(28, '07:00'), 80);
assert.strictEqual(tick(28, '07:30'), 80);
assert.strictEqual(tv.writes, before, 'HDR is left alone');
tv.range = 'sdr';
assert.strictEqual(light(), 30, 'SDR is still as it was');
assert.strictEqual(tick(28, '08:15'), 80, 'and follows once it is on screen');
tv.range = 'hdr';
tick(28, '21:00');
tv.range = 'sdr';
assert.strictEqual(tick(29, '07:05'), 80, 'two times missed: only the last one counts');
assert.strictEqual(tick(29, '21:00'), 30);
console.log('  \u2713 a time that comes during HDR waits for SDR');

// Without the time, and where the TV does not take it
tv.clock = false;
assert.strictEqual(tick(30, '07:00'), 30);
tv.clock = true;
tv.refuse = true;
before = tv.writes;
for (var i = 0; i < 6; i++) tick(30, '07:0' + i);
assert.strictEqual(tv.writes - before, 3, 'given up after three tries');
tv.refuse = false;
assert.strictEqual(tick(30, '21:00'), 30);
wall = 1000;
times.check();
console.log('  ✓ an unknown time changes nothing, and a refusal is not repeated for ever');

// Kept with a profile saved again, and taken off
goTo(30, '22:00');
call(saved.save, 'Night');
assert.strictEqual(saved.timed().length, 2);
call(saved.setTime, 'p1', '');
call(saved.setTime, 'p2', '');
assert.strictEqual(saved.timed().length, 0);
assert.strictEqual(call(saved.list).pictures[0].at, '');
console.log('  ✓ a time stays with its profile when it is saved again, and can be removed');

// The same stored profiles can follow the sun, with no weather service.
var rise = { event: 'sunrise', offset: 0 };
var set = { event: 'sunset', offset: -30 };
[{}, null, 12, ['07:00'], { event: 'noon', offset: 0 }, { event: 'sunset' }, { event: 'sunset', offset: '0' },
  { event: 'sunrise', offset: 121 }, { event: 'sunrise', offset: 0.5 }
].forEach(function (bad) {
  assert.strictEqual(call(saved.setTime, 'p1', bad).ok, false);
});
assert.ok(call(saved.setTime, 'p1', rise).ok);
assert.ok(call(saved.setTime, 'p2', set).ok);
call(saved.save, 'Night');
var listed = call(saved.list);
assert.deepEqual(listed.pictures.map(function (p) { return p.at; }), [rise, set]);
assert.strictEqual(listed.place, null, 'no place yet');
assert.strictEqual(listed.pictures[0].next, undefined);
assert.strictEqual(saved.timed().length, 0, 'the sun waits for a place');
[null, {}, { latitude: null, longitude: 0 }, { latitude: '51', longitude: 0 }, { latitude: 91, longitude: 0 }, { latitude: 0, longitude: -181 }].forEach(function (bad) {
  assert.strictEqual(call(saved.setPlace, bad).ok, false);
});
assert.ok(call(saved.setPlace, { latitude: 51.5074, longitude: -0.0278 }).ok);
var file = fs.readFileSync(path.join(dir, 'saved-pictures.json'), 'utf8');
assert.ok(!/51\.50|0278/.test(file), 'only a town is kept');
goTo(30, '23:00');
listed = call(saved.list);
assert.strictEqual(listed.place.latitude, 51.5);
assert.strictEqual(listed.place.longitude, 0);
assert.ok(Math.abs(listed.pictures[0].next - Date.UTC(2026, 11, 31, 8, 6)) < 5 * 60000, 'tomorrow\'s sunrise');
// The weather's place comes first while the weather is shown for it, and fills in otherwise.
home = { latitude: 55.8642, longitude: -4.2518, name: 'Glasgow', live: true };
assert.deepEqual(call(saved.list).place, { latitude: 55.9, longitude: -4.3, live: true, name: 'Glasgow' });
home.live = false;
assert.strictEqual(call(saved.list).place.latitude, 51.5, 'the one typed in');
home = null;
assert.strictEqual(tick(31, '09:00'), 30, 'before sunrise');
assert.strictEqual(tick(31, '09:15'), 80, 'after sunrise');
assert.strictEqual(tick(31, '16:20'), 80, 'before the offset');
tv.on = false;
assert.strictEqual(tick(31, '16:45'), 80, 'asleep at sunset minus 30');
tv.on = true;
assert.strictEqual(tick(31, '16:50'), 30, 'catch up on wake');
call(saved.apply, 'p1');
assert.strictEqual(tick(31, '17:00'), 80, 'keep a manual choice');
call(saved.setTime, 'p2', '18:00');
assert.strictEqual(tick(31, '18:00'), 30, 'local clock and sunrise coexist');
call(saved.setTime, 'p1', '');
assert.strictEqual(saved.timed().length, 1);
assert.strictEqual(call(saved.list).place, null, 'the place is given only while it is used');

function solarDue(event, lat, lon, offset, utc) {
  return times.due([{ range: 'sdr', at: { event: event, latitude: lat, longitude: lon, offset: offset } }], 'sdr', 0, utc);
}
var june = Date.UTC(2028, 5, 21, 12);
assert.strictEqual(times.next({ event: 'sunset', latitude: 80, longitude: 0, offset: 0 }, june), null, 'none to come');
assert.strictEqual(solarDue('sunset', 80, 0, 0, june), null, 'midnight sun');
assert.strictEqual(solarDue('sunrise', 80, 0, 0, Date.UTC(2027, 11, 21)), null, 'polar night');
// Right ascension wraps in September. A date must not slip by a whole day.
for (var day = 20; day <= 25; day++) {
  var equinox = Date.UTC(2027, 8, day, 12);
  var morning = solarDue('sunrise', 0, 0, 0, equinox);
  assert.ok(Math.abs(morning.start - Date.UTC(2027, 8, day, 5, 49)) < 3 * 60000);
}
var dawn = solarDue('sunrise', 0, 179, 0, june).start;
assert.ok(Math.abs(dawn - Date.UTC(2028, 5, 20, 18)) < 10 * 60000, 'east of UTC');
assert.strictEqual(solarDue('sunrise', 0, 179, 90, june).start, dawn + 90 * 60000);
var dusk = solarDue('sunset', 0, -179, 0, june).start;
assert.ok(Math.abs(dusk - Date.UTC(2028, 5, 21, 6)) < 10 * 60000, 'west of UTC');
assert.strictEqual(solarDue('sunset', 0, -179, 0, dusk).start, dusk, 'inclusive boundary');
assert.ok(solarDue('sunset', 0, -179, 0, dusk - 1).start < dusk);
assert.strictEqual(times.next({ event: 'sunset', latitude: 0, longitude: -179, offset: 0 }, dusk - 1), dusk);
console.log('  ✓ sunrise and sunset follow UTC across the date line and catch up on wake');

times.stop();
Date.now = realNow;
fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
fs.rmdirSync(dir);
console.log('test-picture-times.js: ALL PASSED');
