/**
 * test/test-home-iptv-seam.js - Home and its Internet TV part agree on what
 * passes between them
 *
 * home.html loads home-iptv-ui.js only where a playlist is set up, and until
 * then calls stand-ins (IPTV_OFF). Every iptv.<name> the page calls needs a
 * stand-in and the module's own, or one of the two TVs, with and without a
 * playlist, finds it missing; every h.<name> the module reads needs handing
 * over in iptvHost(). Then runs the module's install() against a page made of
 * the host's names, to see it starts and gives back what it promises.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');

console.log('Running test-home-iptv-seam.js ...');

var assets = path.join(__dirname, '..', 'server', 'assets');
var page = fs.readFileSync(path.join(assets, 'home.html'), 'utf8');
var mod = fs.readFileSync(path.join(assets, 'home-iptv-ui.js'), 'utf8');

function names(src, re) {
  var out = {};
  src.replace(re, function (m, before, n) { out[n] = true; return m; });
  return Object.keys(out).sort();
}
function block(src, from, to) {
  var i = src.indexOf(from), j = src.indexOf(to, i);
  assert.ok(i !== -1 && j !== -1, from.trim() + ' is there');
  return src.slice(i, j);
}
function keys(src) { return names(src, /^( {4,6})([A-Za-z_$][\w$]*):/gm); }
function missing(want, have) { return want.filter(function (n) { return have.indexOf(n) === -1; }); }

var called = names(page, /(^|[^\w$.'\/-])iptv\.([A-Za-z_$][\w$]*)/g);
var stubs = keys(block(page, '  var IPTV_OFF = {', '\n  };'));
var given = keys(block(mod, '    return {\n', '\n    };'));
var host = keys(block(page, '  function iptvHost() {', '\n  }\n'));
var read = names(mod, /(^|[^\w$.])h\.([A-Za-z_$][\w$]*)/g);

assert.ok(called.length > 30, 'the page calls Internet TV through iptv');
assert.deepEqual(missing(called, stubs), [], 'every iptv.<name> the page calls has a stand-in');
assert.deepEqual(missing(called, given), [], 'every iptv.<name> the page calls is given by the module');
assert.deepEqual(missing(stubs, given), [], 'no stand-in is left for something the module no longer gives');
console.log('  ✓ every iptv.<name> Home calls has a stand-in and the module\'s own (' + called.length + ')');
assert.deepEqual(missing(read, host), [], 'every h.<name> the module reads is in iptvHost()');
assert.deepEqual(missing(host, read), [], 'iptvHost() hands over nothing the module does not read');
console.log('  ✓ every h.<name> the module reads is handed over (' + read.length + ')');

// The page holds nothing of the module's: its markup, styles and player are loaded with it.
['<section id="guide">', '<section id="adder">', '<div id="player"', '<script src="/assets/home-iptv.js">',
  '/* Internet TV. Its tiles keep'].forEach(function (s) {
  assert.equal(page.indexOf(s), -1, s + ' is not in home.html');
});
console.log('  ✓ home.html carries none of Internet TV\'s markup, styles or scripts');

// install() against a page with only what the host gives: it draws its markup and returns its calls.
(function () {
  var made = [];
  function el(id) {
    var e = { id: id, style: {}, children: [], className: '', listeners: {} };
    e.addEventListener = function (type, fn) { e.listeners[type] = fn; };
    e.appendChild = function (c) { e.children.push(c); return c; };
    e.setAttribute = e.removeAttribute = function () {};
    e.getAttribute = function () { return null; };
    e.querySelector = function () { return null; };
    e.querySelectorAll = function () { return []; };
    return e;
  }
  var byIdMap = {}, banner = el('banner'), body = el('stage'), inserted = [];
  banner.parentNode = body;
  body.insertBefore = function (c) { inserted.push(c); };
  var holder = el('holder'), kids = [el('guide'), el('adder'), el('player')];
  Object.defineProperty(holder, 'innerHTML', { set: function (html) {
    holder.html = html;
    var left = kids.slice();
    Object.defineProperty(holder, 'firstChild', { configurable: true, get: function () { return left[0]; } });
    body.insertBefore = function (c) { inserted.push(c); left.shift(); };
  } });
  var win = {
    TVWebHomeIptv: { create: function () { return { stop: function () {}, release: function () {} }; },
      bufferedAhead: function () { return 0; }, createCushionMemo: function () { return {}; } },
    localStorage: { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} },
    addEventListener: function () {}
  };
  var doc = {
    createElement: function () { var e = el(); made.push(e); return made.length === 1 ? holder : e; },
    querySelectorAll: function () { return []; },
    addEventListener: function () {}
  };
  var h = {};
  host.forEach(function (n) { h[n] = function () {}; });
  h.$ = function (id) { return byIdMap[id] || (byIdMap[id] = id === 'banner' ? banner : el(id)); };
  h.KEY = { left: 37, up: 38, right: 39, down: 40, ok: 13, back: 461 };
  h.state = {}; h.tilePreview = {}; h.previewState = {};
  h.t = function (k, en) { return en; };
  h.esc = function (s) { return String(s); };
  var run = new Function('window', 'document', 't', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'console',
    mod + '\nreturn window.TVWebHomeIptvUi;');
  var noop = function () {};
  var ui = run(win, doc, h.t, noop, noop, noop, noop, { log: noop, error: noop, warn: noop });
  assert.ok(ui && typeof ui.install === 'function', 'the module sets window.TVWebHomeIptvUi');
  var api = ui.install(h);
  assert.deepEqual(Object.keys(api).sort(), given, 'install() gives back what it lists');
  assert.equal(inserted.length, 3, 'its three panels go before the banner');
  assert.ok(/Add channels/.test(holder.html) && /Find a channel/.test(holder.html), 'its markup is in the page\'s language');
  assert.equal(typeof byIdMap.adQuery.listeners.input, 'function', 'the channel search listens for typing');
  assert.equal(api.adder.open, false);
  console.log('  ✓ install() draws its panels and gives back its calls');
})();

console.log('ALL test-home-iptv-seam.js assertions passed!\n');
