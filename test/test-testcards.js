'use strict';
// Full-screen test cards (lib/testcards.js): opening, changing, adjusting and closing one, and the files they need.
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var cards = require('../server/lib/testcards');
var say = require('../server/lib/say');

var root = path.join(os.tmpdir(), 'glasshouse-testcards-' + process.pid);
var appDir = path.join(root, cards.APP);
var calls, installs, now, state, front, held, sets;
function luna(uri, payload, cb) {
  calls.push([uri.split('/').pop(), payload.id]);
  if (/getPowerState/.test(uri)) return cb({ returnValue: true, state: state });
  if (/getForegroundAppInfo/.test(uri)) return cb({ returnValue: true, appId: front });
  if (/launch/.test(uri)) return cb({ returnValue: payload.id !== 'refused' });
  cb({ returnValue: true });
}
function rows(section, cb, ttl, descTtl, only) {
  var all = [
    { id: 'brightness', type: 'number', title: 'Black level', value: 50, min: 0, max: 100 },
    { id: 'contrast', type: 'number', title: 'Contrast', value: 85, min: 0, max: 100 },
    { id: 'gamma', type: 'choice', title: 'Gamma', value: 'high2', choices: [{ value: 'high2', label: 'High 2' }] },
    { id: 'colorTemperature', type: 'number', title: 'Colour temperature', value: -50, min: -50, max: 50, active: false },
    { id: 'sharpness', type: 'number', title: 'Sharpness', value: 0, min: 0, max: 50 }
  ];
  cb({ rows: all.filter(function (r) { return only.indexOf(r.id) !== -1; }) });
}
function fresh(opts) {
  calls = []; installs = 0; now = 1000; state = 'Active'; front = 'com.webos.app.hdmi1'; held = []; sets = [];
  var o = { luna: luna, collect: rows, appRoot: root, now: function () { return now; },
    set: function (id, value, cb) { sets.push([id, value]); cb({ ok: true }); },
    install: function (cb) { installs++; put(); cb({ ok: true }); },
    busSubscribe: function (uri) { held.push(uri); return { stop: function () { held.push('stop'); } }; } };
  for (var k in opts || {}) o[k] = opts[k];
  cards.init(o);
}
function put() {
  [root, appDir].forEach(function (d) { if (!fs.existsSync(d)) fs.mkdirSync(d); });
  fs.writeFileSync(path.join(appDir, 'appinfo.json'), '{}');
}
function clear() {
  try { fs.unlinkSync(path.join(appDir, 'appinfo.json')); fs.rmdirSync(appDir); fs.rmdirSync(root); } catch (e) {}
}
function show(id) { var r; cards.show(id, function (x) { r = x; }); return r; }
function page() { var r; cards.page(function (x) { r = x; }); return r; }

clear();
// The first card installs the app, then opens it; the next only tells the page.
fresh();
assert.strictEqual(cards.showing(), null);
assert.deepEqual(show('black'), { ok: true, card: 'black' });
assert.strictEqual(installs, 1);
assert.deepEqual(calls[calls.length - 1], ['launch', cards.APP]);
assert.strictEqual(cards.list().showing, 'black');
var p = page();
assert.strictEqual(p.card, 'black');
assert.strictEqual(p.next, 'white');
assert.strictEqual(p.previous, 'sharpness', 'round from the first to the last');
assert.deepEqual(p.settings, [{ id: 'brightness', title: 'Black level', value: 50, min: 0, max: 100 }]);
assert.strictEqual(held.length, 1, 'the screen saver is held back');
var before = calls.length;
assert.deepEqual(show('grey'), { ok: true, card: 'grey' });
assert.strictEqual(calls.length, before, 'no second launch');
// A greyed out setting is left out, and a choice shows its label.
assert.deepEqual(page().settings, [{ id: 'gamma', title: 'Gamma', label: 'High 2' }]);

// The remote's up and down change the card's own setting.
show('white');
cards.adjust(86, function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(sets, [['contrast', 86]]);
['86', NaN, null, undefined, Infinity].forEach(function (v) { cards.adjust(v, function (r) { assert.strictEqual(r.ok, false); }); });
assert.strictEqual(sets.length, 1);

// Closing tells the page to go, and brings back what was on the screen.
assert.deepEqual(show(null), { ok: true, card: null });
assert.strictEqual(cards.list().showing, null);
assert.deepEqual(page(), { card: null });
assert.deepEqual(calls[calls.length - 1], ['launch', 'com.webos.app.hdmi1']);
assert.strictEqual(held[held.length - 1], 'stop');
before = calls.length;
assert.deepEqual(page(), { card: null }, 'a page left over is told to go');
assert.strictEqual(calls.length, before, 'without opening anything again');
cards.adjust(50, function (r) { assert.strictEqual(r.ok, false, 'nothing is changed with no card up'); });

// LG's Home comes back on its own.
fresh(); front = 'com.webos.app.home';
show('black'); show(null); before = calls.length; page();
assert.strictEqual(calls.length, before);

// A page that stops asking has gone.
fresh(); show('black'); page(); now += 3999;
assert.strictEqual(cards.showing(), 'black'); now += 2;
assert.strictEqual(cards.showing(), null);
// One that never opened is given longer.
fresh(); show('black'); now += 14000; assert.strictEqual(cards.showing(), 'black');
now += 2000; assert.strictEqual(cards.showing(), null);

// Standby, an unknown card, a refused launch and a failed install.
fresh(); state = 'Active Standby';
assert.strictEqual(show('black').ok, false);
assert(!calls.some(function (c) { return c[0] === 'launch'; }), 'nothing opens in standby');
fresh(); state = 'Screen Saver'; assert.strictEqual(show('black').ok, true, 'over a screen saver it does');
fresh(); assert.strictEqual(show('../black').ok, false); assert.strictEqual(calls.length, 0);
fresh({ luna: function (uri, payload, cb) { if (/launch/.test(uri)) return cb({ returnValue: false }); luna(uri, payload, cb); } });
assert.strictEqual(show('black').error, 'The TV could not open the test card.');
assert.strictEqual(cards.showing(), null);
clear();
fresh({ install: function (cb) { cb({ ok: false }); } });
assert.strictEqual(show('black').error, 'The TV could not install the app that shows the test cards.');
assert.strictEqual(cards.showing(), null);
clear();

// Every card has its video, deploy.sh sends it, and its settings are rows of the Picture tab.
var server = path.join(__dirname, '..', 'server');
var deploy = fs.readFileSync(path.join(server, 'deploy.sh'), 'utf8');
var lgs = fs.readFileSync(path.join(server, 'lib', 'lgsettings.js'), 'utf8');
cards.CARDS.forEach(function (c) {
  var file = 'assets/testcards/' + c.id + '.mp4';
  assert(fs.statSync(path.join(server, file)).size > 1000, file);
  assert(deploy.indexOf(file) !== -1, file + ' is not in deploy.sh');
  c.settings.forEach(function (id) { assert(lgs.indexOf("picture({ id: '" + id + "'") !== -1, id); });
});
// The words on the TV are translated.
say.init(path.join(server, 'assets', 'i18n'));
var de = JSON.parse(say.translateBody(JSON.stringify(cards.list()), 'de'));
assert.strictEqual(de.cards[0].title, 'Schwarzwert');
assert(/Balken 1/.test(de.cards[0].hint));
console.log('test-testcards: ok');
