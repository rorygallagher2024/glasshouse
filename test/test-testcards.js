'use strict';
// Full-screen test cards (lib/testcards.js): opening, changing and closing one, and the files they need.
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var cards = require('../server/lib/testcards');
var say = require('../server/lib/say');

var root = path.join(os.tmpdir(), 'glasshouse-testcards-' + process.pid);
var appDir = path.join(root, cards.APP);
var calls, installs, now, state, front, hdr;
function luna(uri, payload, cb) {
  calls.push([uri.split('/').pop(), payload.id]);
  if (/getPowerState/.test(uri)) return cb({ returnValue: true, state: state });
  if (/getForegroundAppInfo/.test(uri)) return cb({ returnValue: true, appId: front });
  if (/launch/.test(uri)) return cb({ returnValue: payload.id !== 'refused' });
  cb({ returnValue: true });
}
function fresh(opts) {
  calls = []; installs = 0; now = 1000; state = 'Active'; front = 'com.webos.app.hdmi1'; hdr = true;
  var o = { luna: luna, lunaCached: function (uri, payload, ttl, cb) { cb({ configs: { 'tv.model.supportHDR': hdr } }); }, appRoot: root, now: function () { return now; },
    install: function (cb) { installs++; put(); cb({ ok: true }); } };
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
function list() { var r; cards.list(function (x) { r = x; }); return r; }
function page() { var r; cards.page(function (x) { r = x; }); return r; }

clear();
// The first card installs the app, then opens it; the next only tells the page.
fresh();
assert.strictEqual(cards.showing(), null);
assert.deepEqual(show('black'), { ok: true, card: 'black' });
assert.strictEqual(installs, 1);
assert.deepEqual(calls[calls.length - 1], ['launch', cards.APP]);
assert.strictEqual(list().showing, 'black');
var p = page();
assert.strictEqual(p.card, 'black');
assert.strictEqual(p.next, 'white');
assert.strictEqual(p.previous, 'hdr-100', 'round from the first to the last');
assert.deepEqual(p.bars, [17, 18, 19, 20, 22, 24, 27, 31]);
assert.strictEqual(p.hdr, false);
var before = calls.length;
assert.deepEqual(show('grey'), { ok: true, card: 'grey' });
assert.ok(!calls.slice(before).some(function (c) { return c[0] === 'launch'; }), 'no second launch');
// With the screen saver over the card, choosing one ends it.
function ended() { return calls.some(function (c) { return c[0] === 'turnOnScreen'; }); }
assert.strictEqual(ended(), false);
state = 'Screen Saver';
assert.deepEqual(show('grey'), { ok: true, card: 'grey' });
assert.strictEqual(ended(), true);
state = 'Active';
assert.strictEqual(page().bars, undefined);

// A TV without HDR has the SDR cards only, and goes round those.
assert.strictEqual(list().cards.length, 13);
assert.strictEqual(page().next, 'sharpness');
hdr = false;
assert.deepEqual(list().cards.map(function (c) { return c.id; }), ['black', 'white', 'colour', 'grey', 'sharpness']);
show('sharpness');
assert.strictEqual(page().next, 'black');
hdr = true;
assert.strictEqual(page().next, 'hdr-steps');
show('hdr-5');
assert.strictEqual(page().hdr, true);

// Closing tells the page to go, and brings back what was on the screen.
assert.deepEqual(show(null), { ok: true, card: null });
assert.strictEqual(list().showing, null);
assert.deepEqual(page(), { card: null });
assert.deepEqual(calls[calls.length - 1], ['launch', 'com.webos.app.hdmi1']);
before = calls.length;
assert.deepEqual(page(), { card: null }, 'a page left over is told to go');
assert.strictEqual(calls.length, before, 'without opening anything again');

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

// Every card has its video, and deploy.sh sends it.
var server = path.join(__dirname, '..', 'server');
var deploy = fs.readFileSync(path.join(server, 'deploy.sh'), 'utf8');
cards.CARDS.forEach(function (c) {
  var file = 'assets/testcards/' + c.id + '.mp4';
  assert(fs.statSync(path.join(server, file)).size > 1000, file);
  assert(deploy.indexOf(file) !== -1, file + ' is not in deploy.sh');
});
// The words on the TV are translated.
say.init(path.join(server, 'assets', 'i18n'));
var de = JSON.parse(say.translateBody(JSON.stringify(list()), 'de'));
assert.strictEqual(de.cards[0].title, 'Schwarzwert');
assert(/^Balken bei 17, 18/.test(de.cards[0].desc), de.cards[0].desc);
console.log('test-testcards: ok');
