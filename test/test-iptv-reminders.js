/*
 * Reminders for Internet TV programmes (server/lib/iptv-reminders.js): set
 * and taken off, kept over a restart, said once a minute before the start,
 * and dropped unsaid once the programme has ended.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var reminders = require('../server/lib/iptv-reminders');

console.log('Running test-iptv-reminders.js ...');

// node 0.10 and 0.12 have no mkdtempSync.
var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'iptv-rem-')) : path.join(os.tmpdir(), 'iptv-rem-' + process.pid + '-' + Date.now());
if (!fs.mkdtempSync) fs.mkdirSync(dir);
var file = path.join(dir, 'reminders.json');
var now = Date.UTC(2026, 10, 30, 19, 0);
var fired = [];
function setup() { reminders.init({ file: file, nowMs: function () { return now; }, fire: function (r) { fired.push(r.title); } }); }
setup();

var MIN = 60000;
var a = { id: 'pa1b2c3:x101', start: now + 30 * MIN, end: now + 90 * MIN, title: 'Leeds v Fulham' };
var b = { id: 'pa1b2c3:x102', start: now + 120 * MIN, end: now + 180 * MIN, title: 'Final Score' };
assert.equal(reminders.set(a).ok, true);
assert.equal(reminders.set(a).reminders.length, 1, 'set twice is one');
assert.equal(reminders.set(b).ok, true);
assert.equal(reminders.set({ id: 'not an id', start: now + MIN, end: now + 2 * MIN, title: 'x' }).error, 'reminder');
assert.equal(reminders.set({ id: a.id, start: now - MIN, end: now + MIN, title: 'On now' }).error, 'started');
assert.equal(fs.statSync(file).mode & 511, 384, 'kept 0600');
console.log('  ✓ a programme to come is set once, and one already started or malformed is refused');

// A restart keeps them.
setup();
assert.deepEqual(reminders.all().map(function (r) { return r.title; }), ['Leeds v Fulham', 'Final Score']);
reminders.check();
assert.deepEqual(fired, [], 'nothing yet');
now = a.start - reminders.LEAD_MS;
reminders.check();
reminders.check();
assert.deepEqual(fired, ['Leeds v Fulham'], 'said once, a minute before');
assert.deepEqual(reminders.all().map(function (r) { return r.title; }), ['Final Score']);
console.log('  ✓ kept over a restart, and said once a minute before the start');

// The TV off through the whole programme: gone unsaid.
now = b.end + MIN;
reminders.check();
assert.deepEqual(fired, ['Leeds v Fulham']);
assert.deepEqual(reminders.all(), []);
var c = { id: 'pa1b2c3:x103', start: now + 10 * MIN, end: now + 20 * MIN, title: 'Later', on: true };
reminders.set(c);
c.on = false;
assert.deepEqual(reminders.set(c).reminders, [], 'taken off');
console.log('  ✓ one whose programme ended unseen goes unsaid, and one can be taken off');

// No timer while nothing waits: most TVs never set a reminder.
reminders.start();
assert.equal(reminders.armed(), false, 'none set, no timer');
reminders.set({ id: 'pa1b2c3:x104', start: now + 10 * MIN, end: now + 20 * MIN, title: 'Soon' });
assert.equal(reminders.armed(), true, 'one set, the check runs');
reminders.set({ id: 'pa1b2c3:x104', start: now + 10 * MIN, end: now + 20 * MIN, title: 'Soon', on: false });
assert.equal(reminders.armed(), false, 'taken off, the timer goes');
reminders.set({ id: 'pa1b2c3:x105', start: now + 10 * MIN, end: now + 20 * MIN, title: 'Said' });
now += 10 * MIN;
reminders.check();
assert.equal(reminders.armed(), false, 'said, the timer goes');
reminders.stop();
console.log('  ✓ the check runs only while a reminder waits');

fs.unlinkSync(file);
fs.rmdirSync(dir);
console.log('ALL test-iptv-reminders.js assertions passed!\n');
