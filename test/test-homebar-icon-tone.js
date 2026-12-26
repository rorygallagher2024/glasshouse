/**
 * test/test-homebar-icon-tone.js - Glasshouse Bar icon tone classification:
 * dark near-neutral logos on transparent ground are inverted, while saturated
 * dark-luminance logos (Netflix red, Homebrew Channel magenta, Disney+ blue)
 * keep their colours.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-homebar-icon-tone.js ...');

var html = fs.readFileSync(path.join(__dirname, '../server/assets/homebar-app/index.html'), 'utf8');
var fnMatch = /function classifyIconPixels\(d\)[\s\S]*?\n  \}/.exec(html);
assert.ok(fnMatch, 'classifyIconPixels helper found in homebar-app/index.html');

var ctx = { Math: Math };
vm.runInNewContext(fnMatch[0], ctx);
var classify = ctx.classifyIconPixels;

// Builds a 24x24 RGBA array with clearRatio transparent pixels and the rest filled with (r, g, b, 255).
function sample(r, g, b, clearRatio) {
  var total = 24 * 24;
  var clearCount = Math.round(total * clearRatio);
  var out = new Array(total * 4);
  for (var i = 0; i < total; i++) {
    var at = i * 4;
    if (i < clearCount) {
      out[at] = out[at + 1] = out[at + 2] = out[at + 3] = 0;
    } else {
      out[at] = r;
      out[at + 1] = g;
      out[at + 2] = b;
      out[at + 3] = 255;
    }
  }
  return out;
}

assert.strictEqual(classify(sample(0, 0, 0, 0.5)), 'dark', 'black monochrome icon on clear ground');
assert.strictEqual(classify(sample(35, 35, 35, 0.5)), 'dark', 'dark grey monochrome icon on clear ground');
assert.strictEqual(classify(sample(30, 36, 44, 0.5)), 'dark', 'dark low-chroma slate icon on clear ground');
assert.strictEqual(classify(sample(255, 255, 255, 0.5)), 'lite', 'white monochrome icon on clear ground');
assert.strictEqual(classify(sample(0, 0, 0, 0.1)), '', 'opaque square icon is not inverted');
assert.strictEqual(classify(sample(229, 9, 20, 0.5)), '', 'Netflix red (#E50914) is not inverted');
assert.strictEqual(classify(sample(207, 6, 82, 0.5)), '', 'Homebrew Channel magenta (#CF0652) is not inverted');
assert.strictEqual(classify(sample(17, 60, 207, 0.5)), '', 'Disney+ blue is not inverted');
assert.strictEqual(classify(sample(0, 31, 127, 0.5)), '', 'deep navy blue logo is not inverted');

console.log('  ✓ dark neutral icons invert while saturated red, magenta and blue logos keep their colours');

// The app's own colour behind a logo alone.
var iconTone = { white: { tone: 'lite', lum: 1 }, black: { tone: 'dark', lum: 0 }, full: { tone: '', lum: null } };
var names = ['bareLum', 'brightness', 'plateOf', 'toneOf'];
var source = names.map(function (name) {
  var m = new RegExp('  function ' + name + '\\([^)]*\\) \\{(?: [^\\n]*\\}\\n|[\\s\\S]*?\\n  \\})').exec(html);
  assert.ok(m, name + ' found in homebar-app/index.html');
  return m[0];
}).join('\n');
// Together, as they call each other: Node 0.10 gives each vm run its own globals.
var bar = new Function('iconTone', source + '\nreturn { ' + names.map(function (name) { return name + ': ' + name; }).join(', ') + ' };')(iconTone);
// A square of (r, g, b) from `inset` in, on clear ground.
function square(r, g, b, inset) {
  var out = [];
  for (var y = 0; y < 24; y++) {
    for (var x = 0; x < 24; x++) {
      var on = x >= inset && x < 24 - inset && y >= inset && y < 24 - inset;
      out.push(on ? r : 0, on ? g : 0, on ? b : 0, on ? 255 : 0);
    }
  }
  return out;
}
assert.ok(bar.bareLum(square(255, 255, 255, 8)) > 0.99, 'a white logo alone');
assert.strictEqual(bar.bareLum(square(255, 255, 255, 0)), null, 'an icon with its own background');
assert.strictEqual(bar.bareLum(square(0, 0, 0, 12)), null, 'an empty icon');
assert.strictEqual(bar.plateOf({ icon: 'white', color: '#e50914' }), '#e50914');
assert.strictEqual(bar.plateOf({ icon: 'white', color: '#ffffff' }), '', 'a colour the logo is lost on');
assert.strictEqual(bar.plateOf({ icon: 'full', color: '#e50914' }), '', 'an icon with its own background');
assert.strictEqual(bar.plateOf({ icon: 'white' }), '', 'no colour given');
assert.strictEqual(bar.toneOf({ icon: 'black', color: '#e50914' }), '', 'a dark logo on its colour is not inverted');
assert.strictEqual(bar.toneOf({ icon: 'black' }), 'dark', 'and still is without one');
console.log('  ✓ a logo alone sits on its app\'s colour where it stands out from it');
console.log('test-homebar-icon-tone.js passed');
