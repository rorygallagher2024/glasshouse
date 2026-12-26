/*
 * The logos found for the TV's own channels, redrawn (server/assets/iptv-logo-copies.js).
 * Pictures are letters, one a pixel: "." nothing, W white, P half white and half red, K black, R red, B blue, Y yellow.
 */
var assert = require('assert');
var COLOURS = { '.': [0, 0, 0, 0], W: [255, 255, 255, 255], K: [0, 0, 0, 255], P: [238, 138, 138, 255], R: [220, 20, 20, 255], B: [20, 20, 160, 255], Y: [255, 230, 0, 255] };

console.log('Running test-iptv-logo-copies.js ...');

global.document = /** @type {any} */ ({ createElement: function () {
  var px = null, c = /** @type {any} */ ({ getContext: function () {
    return {
      // Pictures here are small enough that none is scaled.
      drawImage: function (i) { px = i.rows ? new Uint8ClampedArray([].concat.apply([], i.rows.join('').split('').map(function (l) { return COLOURS[l]; }))) : i.pixels(); },
      getImageData: function () { return { data: new Uint8ClampedArray(px) }; },
      putImageData: function (d) { px = d.data; }
    };
  }, pixels: function () { return new Uint8ClampedArray(px); }, toDataURL: function () { return px; } });
  return c;
} });
var copies = require('../server/assets/iptv-logo-copies.js');

function picture(rows) { return { rows: rows, naturalWidth: rows[0].length, naturalHeight: rows.length }; }
// The pixel of a copy in this column and row: [r, g, b, a].
function at(copy, rows, x, y) { return [].slice.call(copy, (y * rows[0].length + x) * 4, (y * rows[0].length + x) * 4 + 4); }

// A white bar inside a red box, and one on nothing beside it.
var beside = ['RRRRRRR.......', 'RRRRRRR.......', 'RRWWWRR..WWWW.', 'RRWWWRR..WWWW.', 'RRWWWRR..WWWW.', 'RRRRRRR.......', 'RRRRRRR.......'];
var one = copies.one(picture(beside));
assert.equal(at(one, beside, 3, 3)[3], 0, 'white in a colour is cut out for one colour');
assert.equal(at(one, beside, 0, 3)[3], 255);
assert.equal(at(one, beside, 11, 3)[3], 255, 'white on nothing stays');
var ink = copies.ink(picture(beside));
assert.deepEqual(at(ink, beside, 11, 3), [0, 0, 0, 255], 'on a white tile, white on nothing is dark');
assert.deepEqual(at(ink, beside, 3, 3), [255, 255, 255, 255], 'and white in a colour stays');
assert.deepEqual(at(ink, beside, 0, 0), COLOURS.R, 'as the colours do');

// Black in a colour, with no white.
var black = beside.map(function (r) { return r.slice(0, 7).replace(/W/g, 'K'); });
assert.equal(at(copies.one(picture(black)), black, 3, 3)[3], 0, 'black in a colour is cut out where there is no white');
assert.equal(copies.ink(picture(black)), null, 'nothing white: no picture for a white tile');
assert.ok(copies.ink(picture(black), true), 'unless asked for');

// Black in a white box on nothing.
var box = black.map(function (r) { return r.replace(/R/g, 'W'); });
assert.equal(at(copies.one(picture(box)), box, 3, 3)[3], 0);
assert.deepEqual(at(copies.ink(picture(box)), box, 3, 3), [255, 255, 255, 255], 'black in a white box turns white as the box turns dark');

// Yellow in a blue box: one colour would leave the box alone.
var yellow = beside.map(function (r) { return r.slice(0, 7).replace(/R/g, 'B').replace(/W/g, 'Y'); });
assert.equal(copies.one(picture(yellow)), null, 'one that one colour would make a box of keeps its colours');

// The edge of lettering is shaded, and as much of it is cut out as is white.
var soft = ['RRRRRRRRR', 'RRPPPPPRR', 'RRPWWWPRR', 'RRPWWWPRR', 'RRPWWWPRR', 'RRPPPPPRR', 'RRRRRRRRR'];
var edge = at(copies.one(picture(soft)), soft, 2, 3)[3];
assert.ok(edge > 90 && edge < 165, 'a shaded edge stays shaded: ' + edge);
assert.equal(at(copies.one(picture(soft)), soft, 1, 3)[3], 255, 'and the colour beside it whole');

console.log('ALL test-iptv-logo-copies.js assertions passed!');
