/*
 * test/test-home-square-channels.js - IPTV channels in the square app-style
 * mode use an icon and name only. Their programme and progress details stay
 * out of the tile, while the ordinary channel-card mode keeps them.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-home-square-channels.js ...');

var page = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home.html'), 'utf8');
var from = page.indexOf('  var TILE = {');
var to = page.indexOf('  var haTiles =', from);
assert.ok(from !== -1 && to > from, 'TILE renderer found');

var now = new Date().getTime();
var ctx = {
  layout: { squareChannels: false },
  barWidths: [],
  esc: function (s) { return String(s); },
  t: function (key, english) { return english; },
  hm: function () { return '12:00'; },
  iptv: {
    hasLogo: function () { return false; },
    glyphHtml: function () { return '<img src="/channel-logo.png" alt="">'; },
    tvUnplayable: function () { return ''; },
    tvNow: function () { return { title: 'Morning News', start: now - 300000 }; },
    tvNext: function () { return { title: 'Next programme', start: now + 1800000 }; },
    pctOf: function () { return 50; }
  }
};
ctx = vm.createContext(ctx);
vm.runInContext(page.slice(from, to) + '\nthis.TILE = TILE;', ctx);

var channel = { id: 'pl:news', name: 'News Channel', group: 'News' };
var card = ctx.TILE.iptv(channel, 0);
assert.strictEqual(card.indexOf(' square'), -1, 'ordinary mode stays a wide card');
assert.ok(card.indexOf('Morning News') !== -1, 'ordinary mode keeps the current programme');

ctx.layout.squareChannels = true;
var square = ctx.TILE.iptv(channel, 0);
assert.ok(/class="tile ch tv square/.test(square), 'square mode is marked on the tile');
assert.ok(square.indexOf('data-initial="N"') !== -1, 'a channel without a logo gets its initial');
assert.ok(square.indexOf('>News Channel</div>') !== -1, 'the channel name stays below the icon');
assert.strictEqual(square.indexOf('Morning News'), -1, 'programme details leave the square tile');
assert.strictEqual(square.indexOf('Next programme'), -1, 'the next programme leaves the square tile');

ctx.iptv.hasLogo = function () { return true; };
var withLogo = ctx.TILE.iptv(channel, 0);
assert.ok(withLogo.indexOf('/channel-logo.png') !== -1, 'the channel logo remains the icon');

console.log('  \u2713 square channel tiles keep the logo and name, without programme cards');
console.log('\nALL test-home-square-channels.js assertions passed!\n');
