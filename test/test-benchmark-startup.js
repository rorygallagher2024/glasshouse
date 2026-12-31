'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var bench = require('../scripts/benchmark-startup');

var html = fs.readFileSync(path.join(__dirname, '../server/assets/home.html'), 'utf8');
var page = bench.instrument(html);
assert.throws(function () { bench.instrument(page); }, /key handler/);
assert.throws(function () { bench.instrument(html + html); }, /key handler/);

// Exercise the generated listener without a TV or any network requests.
var focus = null, movedTo = null, handler, sent = [], handled = [];
var context = {
  document: {
    querySelector: function () { return focus; },
    addEventListener: function (name, fn, capture) {
      assert.strictEqual(name, 'keydown');
      assert.strictEqual(capture, true);
      handler = fn;
    }
  },
  onKeyDown: function (e) { handled.push(e.keyCode); focus = movedTo; },
  Image: function () { sent.push(this); },
  Date: { now: function () { return 1234567890123; } }
};
var start = page.indexOf('function observe(');
vm.runInNewContext(page.slice(start, page.indexOf('}, true);', start) + 9), context);
var right = { keyCode: 39 };
movedTo = {};
handler(right); // Initial selection.
handler(right); // Same tile.
movedTo = {};
handler({ keyCode: 40 });
assert.strictEqual(sent.length, 0);
movedTo = {};
handler(right);
movedTo = {};
handler(right);
assert.strictEqual(sent.length, 1);
assert.strictEqual(sent[0].src, 'http://127.0.0.1:18149/1234567890123');
assert.deepEqual(handled, [39, 39, 40, 39, 39]);

var launch = '[1.000] SAM NL_APP_LAUNCH_BEGIN {"app_id":"com.tvweb.home"}\n';
var show = '[1.250] LSM NL_VSC {"app_id":"com.tvweb.home","visible":true}\n';
var log = launch.replace('1.000', '0.500') + launch + show.replace('true', 'false') +
  show.replace('home', 'dashboard') + show;
assert.deepEqual(bench.result(log, 900, [1300, 1450], 1501, 1600),
  { visible_ms: 250, focus_ms: 501, right_ms: [300, 450] });
assert.throws(function () { bench.events(launch, 900); }, /Missing/);
assert.throws(function () { bench.events(show, 900); }, /Missing/);
assert.throws(function () { bench.events(log + launch, 900); }, /twice/);
assert.throws(function () { bench.result(log, 900, [1300], 1200, 1600); }, /timestamps/);
assert.throws(function () { bench.result(log, 900, [1300], 1700, 1600); }, /timestamps/);
