/**
 * test/test-compat.js - lib/compat's table: each webOS version tried, untried
 * or not offered, the report links filled in from the TV, and the docs'
 * compatibility table saying the same as the code.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var compat = require('../server/lib/compat');

console.log('Running test-compat.js ...');

assert.strictEqual(compat.standing('home', '9.2.2'), 'tried');
assert.strictEqual(compat.standing('home', '8.3.0'), 'untried');
assert.strictEqual(compat.standing('home', '12.0.1'), 'untried');
assert.strictEqual(compat.standing('home', '2.2.3'), 'tried');
assert.strictEqual(compat.standing('home', '1.4.0'), 'untried', 'no version is known not to run Glasshouse Home');
assert.strictEqual(compat.standing('inputBar', '11.2.0'), 'tried');
assert.strictEqual(compat.standing('inputBar', '12.0.1'), 'untried');
assert.strictEqual(compat.standing('inputBar', '3.9.3'), 'unsupported');
assert.strictEqual(compat.standing('inputBar', null), 'untried', 'a version not read is untried, not refused');
assert.strictEqual(compat.standing('palmbus', '7.6.0'), 'tried', 'palmbus on by default on webOS 7');
assert.strictEqual(compat.standing('palmbus', '10.3.1'), 'tried', 'palmbus on by default on webOS 10');
assert.strictEqual(compat.standing('palmbus', '8.4.0'), 'untried');
console.log('  ✓ each version is tried, untried or not offered');

var tv = { webos: '8.3.0', model: 'OLED55C34LA', firmware: '33.20.75', glasshouse: '0.151.0' };
var untried = compat.info('home', tv);
assert.strictEqual(untried.reason, undefined);
var body = decodeURIComponent(untried.report.problem.split('&body=')[1]);
assert.ok(untried.report.problem.indexOf(compat.REPO + '/issues/new?title=') === 0);
['webOS: 8.3.0', 'Model: OLED55C34LA', 'Firmware: 33.20.75', 'Glasshouse: 0.151.0'].forEach(function (line) {
  assert.ok(body.indexOf(line) !== -1, 'the report says ' + line);
});
assert.ok(decodeURIComponent(untried.report.works).indexOf(' works on webOS 8.3.0 (OLED55C34LA)') !== -1);
assert.strictEqual(compat.info('home', { webos: '9.2.2' }).report, undefined, 'no links where it is tried');
assert.ok(/remote key filters/.test(compat.info('inputBar', { webos: '3.9.3' }).reason));
['2.2.3', '4.4.3', '10.3.1', '11.2.0'].forEach(function (v) { assert.strictEqual(compat.standing('homeBar', v), 'tried'); });
['8.3.0', '12.0.1'].forEach(function (v) { assert.strictEqual(compat.standing('homeBar', v), 'untried'); });
['1.4.0', '3.9.3'].forEach(function (v) { assert.strictEqual(compat.standing('homeBar', v), 'unsupported'); });
assert.ok(/remote key filters/.test(compat.info('homeBar', { webos: '3.9.3' }).reason));
var bar = compat.info('homeBar', tv).report;
assert.ok(decodeURIComponent(bar.problem).indexOf('title=Glasshouse Bar does not work on webOS 8.3.0') !== -1, 'names the bar it came from');
assert.ok(decodeURIComponent(bar.works).indexOf('Feature: Glasshouse Bar\n') !== -1);
assert.ok(decodeURIComponent(compat.issueUrl('inputBar', true, tv)).indexOf('The input bar and Glasshouse Settings work on') !== -1, 'both together, plural');
assert.strictEqual(untried.report.details, 'Feature: Glasshouse Home\nwebOS: 8.3.0\nModel: OLED55C34LA\nFirmware: 33.20.75\nGlasshouse: 0.151.0', 'the details to copy');
assert.strictEqual(body.indexOf(untried.report.details), 0, 'the issue opens with the same details');
console.log('  ✓ report links carry the TV\'s webOS, model, firmware and Glasshouse version, and which bar');

// docs/features-by-version.md's table, row by row, against the code: each cell lists
// versions as "N", "N and later" or "N and earlier".
function covers(cell, v) {
  return cell.split(',').some(function (part) {
    var m = /(\d+)( and later| and earlier)?/.exec(part);
    if (!m) return false;
    var n = parseInt(m[1], 10);
    return m[2] === ' and later' ? v >= n : m[2] === ' and earlier' ? v <= n : v === n;
  });
}
var docs = fs.readFileSync(path.join(__dirname, '..', 'docs', 'features-by-version.md'), 'utf8');
var rows = { home: 'Glasshouse Home, Minimal and custom launchers', homeBar: 'Glasshouse Bar', inputBar: 'The input bar and Glasshouse Settings', palmbus: 'Faster communication with the TV (palmbus)',
  inputApps: 'Closing LG\'s input apps when not in use' };
var STANDINGS = ['tried', 'untried', 'unsupported'];
Object.keys(rows).forEach(function (id) {
  var line = docs.split('\n').filter(function (l) { return l.trim().indexOf('| ' + rows[id] + ' |') === 0; })[0];
  assert.ok(line, 'the docs have a row for ' + rows[id]);
  var cells = line.split('|').slice(2, 5);
  for (var v = 1; v <= 14; v++) {
    var want = STANDINGS.indexOf(compat.standing(id, v + '.0'));
    var said = -1;
    cells.forEach(function (cell, i) { if (covers(cell, v)) said = i; });
    assert.strictEqual(said, want, rows[id] + ': the docs put webOS ' + v + ' under ' + STANDINGS[said] + ', the code under ' + STANDINGS[want]);
  }
});
console.log('  ✓ the docs\' table says the same as lib/compat');

// The page's main tables: a feature is marked as not available on exactly the
// versions where the code does not offer it. Most of those limits are one line
// of a module that needs a TV to ask, so they are read from its source.
function source(file) { return fs.readFileSync(path.join(__dirname, '..', 'server', file), 'utf8'); }
// The versions in a /^(4|5|6)\./ or /^[56]\./ that follows `after`.
function listed(file, after) {
  var src = source(file), at = src.indexOf(after);
  assert.ok(at !== -1, file + ' still has ' + after);
  var m = /\/\^(?:\(([\d|]+)\)|\[(\d+)\])\\\./.exec(src.slice(at, at + 400));
  assert.ok(m, file + ': the versions after ' + after);
  return (m[1] ? m[1].split('|') : m[2].split('')).map(Number);
}
function inList(list) { return function (v) { return list.indexOf(v) !== -1; }; }
function needs(saver) {
  var need = JSON.parse(source('assets/screensavers/' + saver + '/saver.json')).requires.webos;
  return function (v) { return v >= need; };
}
function offers(id) { return function (v) { return compat.standing(id, v + '.0') !== 'unsupported'; }; }
var besideLgHome = inList(listed('lib/home.js', 'function isStandalone()'));
var ownInput = inList(listed('lib/home.js', 'function inputVersion()'));
assert.ok(/parseInt\(String\(telemetry\.detectWebosVersion\(\) \|\| ''\), 10\) >= 5;/.test(source('tvweb.js')), 'the receiver buttons start at webOS 5');
var limits = {
  'Glasshouse Home': offers('home'),
  'Glasshouse Bar': offers('homeBar'),
  // webOS 2 opens these from a Magic Remote button, outside lib/compat.
  'Input bar': function (v) { return v === 2 || offers('inputBar')(v); },
  'Glasshouse Settings': function (v) { return v === 2 || offers('inputBar')(v); },
  'Home button opens Glasshouse Bar': offers('inputBar'),
  'Start on Glasshouse Home': ownInput,
  "Hide LG's Home": function (v) { return !besideLgHome(v); },
  'Animations': function (v) { return compat.animates(v + '.0'); },
  "LG's notifications": function (v) { return compat.stylesNotices(v + '.0'); },
  'Hide apps from LG\'s Home': function (v) { return v >= 11 || v < 10; },
  'Switch off parts of LG\'s Home': function (v) { return source('lib/homescreen.js').indexOf('versionRe: /^' + v + '\\./') !== -1; },
  "The TV's own channels in the guide": inList(listed('tvweb.js', 'tunerSupported: function')),
  '3D screen savers': needs('pelagia'),
  'Video screen saver': needs('video'),
  'Volume buttons on a receiver': function (v) { return v >= 5; }
};
var seen = [];
docs.split('\n').forEach(function (line) {
  var m = /^\| \[([^\]]+)\]/.exec(line);
  if (!m || !limits[m[1]]) return;
  var cells = line.split('|').slice(2, 12);
  assert.strictEqual(cells.length, 10, m[1] + ': a cell for each of webOS 2 to 11');
  seen.push(m[1]);
  for (var v = 2; v <= 11; v++) {
    assert.strictEqual(cells[v - 2].indexOf('\u2796') === -1, limits[m[1]](v),
      m[1] + ': the docs and the code do not agree on whether webOS ' + v + ' has it');
  }
});
assert.deepEqual(seen.sort(), Object.keys(limits).sort(), 'every feature with a limit has its row');
console.log('  ✓ the main tables leave out the versions the code does');

assert.deepEqual([null, '', '3.9.0', '4.4.3', '5.6.2', '6.3.2', '9.2.2', '10.1.0', '11.0.0', '12.0.0'].map(compat.animates), [false, false, false, true, true, false, false, false, true, true]);
assert.deepEqual([null, '', '3.9.0', '4.4.3', '5.6.2', '6.3.2', '9.2.2', '10.1.0', '11.0.0', '12.0.0'].map(compat.stylesNotices), [false, false, false, false, true, true, true, true, false, false]);
console.log('  ✓ Animations are offered on webOS 4 and 5, and from webOS 11');
console.log('test-compat.js passed');
