/**
 * test/test-hacamera-app.js - The camera app started out of sight waits for a
 * card and closes itself where none comes, and Glasshouse Home asks for it as
 * a camera's tile takes focus, never while the page is unseen.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');

console.log('Running test-hacamera-app.js ...');

function asset(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', name), 'utf8');
}

var appHtml = asset('hacamera-app/index.html');
var appScript = appHtml.slice(appHtml.indexOf('<script>') + 8, appHtml.lastIndexOf('</script>'));

// The app as launched with params; timers and requests are kept, not run.
function app(params) {
  var seen = { closed: 0, activated: 0, timers: [], xhrs: [], relaunch: null };
  var palm = { launchParams: JSON.stringify(params), activate: function () { seen.activated++; } };
  function XMLHttpRequest() {}
  XMLHttpRequest.prototype.open = function (method, url) { this.url = url; };
  XMLHttpRequest.prototype.send = function () { seen.xhrs.push(this); };
  vm.runInNewContext(appScript, {
    window: { PalmSystem: palm, close: function () { seen.closed++; } },
    document: { addEventListener: function (type, fn) { if (type === 'webOSRelaunch') seen.relaunch = fn; } },
    XMLHttpRequest: XMLHttpRequest,
    setTimeout: function (fn, ms) { seen.timers.push({ fn: fn, ms: ms, live: true }); return seen.timers.length; },
    clearTimeout: function (id) { if (id) seen.timers[id - 1].live = false; }
  });
  seen.params = function (next) { palm.launchParams = JSON.stringify(next); };
  seen.again = function (next) { seen.params(next); seen.relaunch(); };
  seen.live = function () { return seen.timers.filter(function (t) { return t.live; }); };
  return seen;
}

var none = app({});
assert.strictEqual(none.closed, 1, 'no card and no warm-up: nothing to show');

var carded = app({ token: 'abc' });
assert.strictEqual(carded.xhrs.length, 1);
assert.strictEqual(carded.activated, 1, 'a card that came before the page had run still comes to the front');
assert.strictEqual(carded.live().length, 0);

var warm = app({ warm: true });
assert.strictEqual(warm.closed, 0);
assert.strictEqual(warm.xhrs.length, 0, 'nothing is asked of the server while waiting');
assert.strictEqual(warm.live().length, 1);
assert.strictEqual(warm.live()[0].ms, 90000);
warm.again({ warm: true });
assert.strictEqual(warm.live().length, 1);
assert.strictEqual(warm.timers.length, 2, 'asked for again, the wait starts again');
warm.again({ token: 'abc' });
assert.strictEqual(warm.live().length, 0);
assert.strictEqual(warm.activated, 1, 'the window comes to the front with the card');
assert.strictEqual(warm.xhrs.length, 1);
assert.ok(/\/api\/hacamera\/current\?token=abc&/.test(warm.xhrs[0].url));

var second = app({ token: 'abc' });
second.params({ token: 'def' });
second.xhrs[0].responseText = '{"card":null}';
second.xhrs[0].onload();
assert.strictEqual(second.closed, 0);
assert.ok(/token=def&/.test(second.xhrs[1].url), 'a second card, asked for before the first was read, is the one shown');

var unused = app({ warm: true });
unused.live()[0].fn();
assert.strictEqual(unused.closed, 1, 'closed where no card comes');
console.log('  \u2713 the app started ahead waits for a card, then closes itself');

var home = asset('home.html');
var trigger = home.slice(home.indexOf('function haTileInFocus'), home.indexOf('function haKeysWanted'));
var asked = [], at = { row: 'ha', item: { id: 'camera.street', camera: true }, unseen: false, resting: false };
var box = {
  state: { arranging: false, bar: -1, rail: false }, haCard: null,
  document: { documentElement: { classList: { contains: function () { return at.resting; } } } },
  haRowActive: function () { return true; },
  isUnseen: function () { return at.unseen; },
  rowKey: function () { return at.row; },
  colOf: function () { return 0; },
  items: function () { return [at.item]; },
  postJson: function (url) { asked.push(url); }
};
vm.runInNewContext(trigger, box);
assert.ok(/function syncHaKeys\(\) \{[^}]*warmCamera\(\);/.test(home), 'looked at wherever the keys of the tile in focus are');
box.warmCamera();
box.warmCamera();
assert.deepEqual(asked, ['/api/hacamera/warm'], 'once as the tile takes focus, not at every redraw');
at.row = 'apps';
box.warmCamera();
at.row = 'ha';
box.warmCamera();
assert.strictEqual(asked.length, 2, 'again when the focus comes back');

// The focus arriving at the tile, under a condition that asks for nothing.
function arrives(set, unset) {
  at.row = 'apps';
  box.warmCamera();
  at.row = 'ha';
  set();
  var before = asked.length;
  box.warmCamera();
  unset();
  assert.strictEqual(asked.length, before);
}
arrives(function () { at.unseen = true; }, function () { at.unseen = false; });
arrives(function () { at.resting = true; }, function () { at.resting = false; });
arrives(function () { box.state.bar = 0; }, function () { box.state.bar = -1; });
arrives(function () { at.item = { id: 'light.hall' }; }, function () { at.item = { id: 'camera.street', camera: true }; });
console.log('  \u2713 Home starts the camera app as a camera takes focus');

console.log('\nALL test-hacamera-app.js assertions passed!\n');
