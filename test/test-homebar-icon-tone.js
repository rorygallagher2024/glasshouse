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
console.log('test-homebar-icon-tone.js passed');
