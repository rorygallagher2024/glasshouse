'use strict';
/*
 * OLED care: the bars open a few pixels to the side, and the settings and TV
 * menus a few pixels up or down, further on every five and a half hours. Each page has
 * its own copy, as each is a separate app on the TV: here they are the same.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');

var assets = path.join(__dirname, '..', 'server', 'assets');
var PAGES = ['homebar-app/index.html', 'inputbar-app/index.html', 'inputbar-app/switcher.js', 'habar.html', 'settingsbar.html', 'home-iptv-ui.js'];

var copies = PAGES.map(function (f) {
  var m = /function careShift\(\) \{.*\}/.exec(fs.readFileSync(path.join(assets, f), 'utf8'));
  assert.ok(m, f + ' shifts');
  return m[0];
});
copies.forEach(function (c, i) { assert.strictEqual(c, copies[0], PAGES[i] + ' has the same shift'); });

function at(ms) { return new Function('Date', copies[0] + ' return careShift();')({ now: function () { return ms; } }); }

var HOUR = 3600000, start = 5.5 * HOUR * 12 * 9000, seen = {}, last = null, moves = 0;
for (var h = 0; h < 132; h++) {
  var x = at(start + h * HOUR);
  assert.ok(x >= -6 && x <= 6, 'a few pixels at most');
  if (last !== null && x !== last) {
    moves++;
    assert.strictEqual(Math.abs(x - last), 2, 'never a jump');
    assert.strictEqual(Math.floor((h - 1) / 5.5) + 1, Math.floor(h / 5.5), 'only every five and a half hours');
  }
  last = x;
  seen[x] = true;
}
assert.strictEqual(moves, 23, 'moves on every five and a half hours');
assert.strictEqual(Object.keys(seen).length, 7, 'every place is used');

// Watched at the same time each evening, it is not in the same place each evening.
var evenings = {};
for (var d = 0; d < 11; d++) evenings[at(start + (d * 24 + 20) * HOUR)] = true;
assert.ok(Object.keys(evenings).length === 7, 'not one place for one time of day');

console.log('  ✓ OLED care: bars and menus open up to 6 px along, 2 px at a time, every five and a half hours');
