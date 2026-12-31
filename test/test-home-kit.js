/**
 * test/test-home-kit.js - Custom launcher kit (assets/home-kit.js):
 * Glasshouse.weather, Glasshouse.ha (entities, act, openBar), the wheel,
 * the heartbeat's onBeat and setIptv, Glasshouse.iptv and storage.onChange.
 *
 * Strict ES5: runs on node 0.10 / 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-home-kit.js ...');

var src = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home-kit.js'), 'utf8');
var routes = {};
var sent = [];

function FakeXHR() {
  this.method = '';
  this.url = '';
  this.status = 200;
  this.responseText = '';
  this.headers = {};
}
FakeXHR.prototype.open = function (m, u) { this.method = m; this.url = u; };
FakeXHR.prototype.setRequestHeader = function (k, v) { this.headers[k] = v; };
// While hold is set, requests wait in held until release() answers them.
var hold = false, held = [];
function release() {
  var list = held; held = [];
  list.forEach(function (x) { x.answer(); });
}
FakeXHR.prototype.send = function (body) {
  var parsed = body ? JSON.parse(body) : null;
  sent.push({ method: this.method, url: this.url, body: parsed });
  this.parsed = parsed;
  if (hold) { held.push(this); return; }
  this.answer();
};
FakeXHR.prototype.answer = function () {
  var parsed = this.parsed;
  var key = this.method + ' ' + this.url;
  var reply = routes[key];
  if (typeof reply === 'function') reply = reply(parsed);
  reply = reply || { status: 200, body: { ok: true } };
  this.status = reply.status || 200;
  this.responseText = JSON.stringify(reply.body);
  if (typeof this.onload === 'function') this.onload();
};

var listeners = {};
var timers = [];
var sandbox = {
  window: {},
  document: {
    hasFocus: function () { return true; },
    visibilityState: 'visible',
    addEventListener: function (name, fn) { listeners[name] = fn; }
  },
  location: { replace: function () {}, reload: function () {} },
  XMLHttpRequest: FakeXHR,
  setTimeout: function (fn) { timers.push(fn); return timers.length; },
  clearTimeout: function (id) { if (id) timers[id - 1] = null; }
};
// Node 0.10 copies the sandbox globals when the context is created.
var steps = [], stream;
sandbox.PalmSystem = {};
sandbox.EventSource = function () {
  stream = this;
  this.readyState = 1;
  this.close = function () { this.readyState = 2; };
};
sandbox.window = sandbox;
vm.runInNewContext(src, sandbox);

var G = sandbox.Glasshouse;
assert.strictEqual(G.version, 8);
assert.strictEqual(sent[0].url, '/api/home/beat');
assert.strictEqual('iptv' in sent[0].body, false, 'no IPTV flag until the launcher sets one');

routes['GET /api/home/catalogue'] = { body: { ok: true, layout: { wheelDirection: 'vertical' } } };
var wheelDirection;
G.catalogue(function (err, cat) { wheelDirection = cat.wheelDirection; });
assert.strictEqual(wheelDirection, 'vertical');
[true, false].forEach(function (is12) {
  routes['GET /api/home/catalogue'].body.clockHour12 = is12;
  G.catalogue(function (err, cat) { assert.strictEqual(cat.clockHour12, is12, 'the owner\'s clock format'); });
});
G.onWheel(function (step, direction) { steps.push([step, direction]); });
stream.onmessage({ data: '1' });
listeners.mousewheel({ wheelDelta: -120, preventDefault: function () {} });
assert.deepEqual(steps, [[1, 'vertical']], 'one notch when both the reader and browser report it');
sandbox.document.hidden = true;
listeners.visibilitychange();
assert.strictEqual(stream.readyState, 2);
stream.onmessage({ data: '1' });
sandbox.document.hidden = false;
listeners.visibilitychange();
stream.readyState = 0;
listeners.mousewheel({ wheelDelta: 120, preventDefault: function () {} });
G.onWheel(null);
listeners.mousewheel({ wheelDelta: -120 });
assert.deepEqual(steps, [[1, 'vertical'], [-1, 'vertical']], 'ignore stale turns and use the browser while reconnecting');

// 1. Weather unconfigured -> (null, null)
routes['GET /api/home/weather'] = { status: 200, body: { ok: false } };
var got = null;
G.weather(function (err, w) { got = { err: err, w: w }; });
assert.strictEqual(got.err, null);
assert.strictEqual(got.w, null);

// 2. Weather configured -> normalised object
routes['GET /api/home/weather'] = { status: 200, body: { ok: true, condition: 'Clear', temp: 14, city: 'London', source: 'internet', unit: 'C', high: 16, low: 0, rain: 20 } };
G.weather(function (err, w) { got = { err: err, w: w }; });
assert.strictEqual(got.err, null);
assert.deepEqual(got.w, { condition: 'Clear', temp: 14, city: 'London', unit: 'C', high: 16, low: 0, rain: 20 });
console.log('  ✓ Glasshouse.weather handles configured and unconfigured states');

// 3. HA unconfigured -> (null, [])
routes['GET /api/ha/bar/state'] = { status: 200, body: { ok: true, configured: false, tiles: [] } };
G.ha.entities(function (err, list) { got = { err: err, list: list }; });
assert.strictEqual(got.err, null);
assert.deepEqual(got.list, []);

// 4. HA entities configured -> normalised tiles
routes['GET /api/ha/bar/state'] = {
  status: 200,
  body: {
    ok: true,
    configured: true,
    tiles: [
      {
        id: 'light.living',
        domain: 'light',
        label: 'Living Room',
        state: 'on',
        active: true,
        adjustable: true,
        valueText: 'On · 80%',
        subText: '',
        pct: 80,
        readOnly: false,
        hasTemp: true,
        hasColor: false,
        kelvin: 3000,
        minKelvin: 2200,
        maxKelvin: 6500
      }
    ]
  }
};
G.ha.entities(function (err, list) { got = { err: err, list: list }; });
assert.strictEqual(got.err, null);
assert.strictEqual(got.list.length, 1);
assert.strictEqual(got.list[0].id, 'light.living');
assert.strictEqual(got.list[0].name, 'Living Room');
assert.strictEqual(got.list[0].active, true);
assert.strictEqual(got.list[0].pct, 80);
assert.strictEqual(got.list[0].kelvin, 3000);
assert.strictEqual(got.list[0].rgb, null);
assert.strictEqual(got.list[0].hs, null);
assert.strictEqual(got.list[0].colorMode, '');
console.log('  ✓ Glasshouse.ha.entities normalises configured tiles and empty state');

// A scene can change the colour outside the launcher, including on view-only lights.
var lamp = routes['GET /api/ha/bar/state'].body.tiles[0];
lamp.readOnly = true;
lamp.hasColor = true;
lamp.colorMode = 'hs';
lamp.rgb = [0, 128, 255];
lamp.hs = [210, 100];
G.ha.entities(function (err, list) { got = { err: err, list: list }; });
assert.ifError(got.err);
assert.strictEqual(got.list[0].readOnly, true);
assert.strictEqual(got.list[0].colorMode, 'hs');
assert.deepEqual(got.list[0].rgb, [0, 128, 255]);
assert.deepEqual(got.list[0].hs, [210, 100]);
lamp.colorMode = 'color_temp';
lamp.rgb = [255, 190, 115];
delete lamp.hs;
G.ha.entities(function (err, list) { got = { err: err, list: list }; });
assert.ifError(got.err);
assert.strictEqual(got.list[0].colorMode, 'color_temp');
assert.strictEqual(got.list[0].kelvin, 3000);
assert.deepEqual(got.list[0].rgb, [255, 190, 115]);
assert.strictEqual(got.list[0].hs, null);
console.log('  ✓ Glasshouse.ha.entities returns the current light colour on each read');

// A speaker's track and controls come through as given; other entities have none.
assert.strictEqual(got.list[0].media, null);
routes['GET /api/ha/bar/state'].body.tiles.push({
  id: 'media_player.kitchen', domain: 'media_player', label: 'Kitchen', state: 'playing', active: true,
  media: { playing: true, title: 'Song', artist: 'Band', album: '', position: 12, duration: 200, positionAt: 1797600000000,
    groupMembers: ['media_player.kitchen', 'media_player.lounge'], canPlayPause: true, canNext: true, canPrevious: false }
});
G.ha.entities(function (err, list) { got = { err: err, list: list }; });
assert.ifError(got.err);
assert.strictEqual(got.list[1].media.title, 'Song');
assert.deepEqual(got.list[1].media.groupMembers, ['media_player.kitchen', 'media_player.lounge']);
assert.strictEqual(got.list[1].media.canPrevious, false);
routes['GET /api/ha/bar/state'].body.tiles.pop();
console.log('  ✓ Glasshouse.ha.entities passes on a media player\'s track and controls');

// 5. HA act (default toggle + explicit value) and openBar
sent.length = 0;
routes['POST /api/ha/bar/act'] = { status: 200, body: { ok: true, state: 'off' } };
routes['POST /api/ha/bar/open'] = { status: 200, body: { ok: true } };

G.ha.act('light.living', function (err, r) { got = { err: err, r: r }; });
assert.strictEqual(got.err, null);
assert.strictEqual(got.r.state, 'off');
assert.deepEqual(sent[0].body, { id: 'light.living', action: 'toggle' });

G.ha.act('light.living', 'brightness', 50, function (err) { got = { err: err }; });
assert.strictEqual(got.err, null);
assert.deepEqual(sent[1].body, { id: 'light.living', action: 'brightness', value: 50 });

G.ha.act('media_player.kitchen', 'next', function (err) { got = { err: err }; });
assert.strictEqual(got.err, null);
assert.deepEqual(sent[2].body, { id: 'media_player.kitchen', action: 'next' });

G.ha.openBar(function (err) { got = { err: err }; });
assert.strictEqual(got.err, null);
assert.strictEqual(sent[3].url, '/api/ha/bar/open');
console.log('  ✓ Glasshouse.ha.act and openBar send expected payloads');

// 6. onBeat: the heartbeat's readings, in the documented shape.
function nextBeat() {
  for (var i = timers.length - 1; i >= 0; i--) {
    if (timers[i]) { var fn = timers[i]; timers[i] = null; return fn(); }
  }
  throw new Error('no heartbeat scheduled');
}
routes['POST /api/home/beat'] = { body: { ok: true, covered: false, saver: false, screenOff: false,
  build: '', launcher: '', layoutVersion: 1, internalField: 'x',
  weather: { condition: 'Rain', temp: 9, city: 'Leeds', source: 'internet' },
  info: [{ icon: 'trash-can', label: 'Bins', value: 'Tuesday' },
         { icon: 'thermometer', label: 'Hall', before: '', v: '19.5', unit: '°C' }],
  board: { title: 'Scores', lines: [{ icon: '', label: 'Leeds 2-1 Hull', value: "67'" }] },
  news: ['Headline one'],
  remoteBattery: { level: 12, step: null, low: true } } };
var views = [];
G.onBeat(function (v) { views.push(v); });
G.onBeat(function () { throw new Error('a launcher error does not stop the others'); });
nextBeat();
assert.strictEqual(views.length, 1);
assert.deepEqual(views[0], {
  covered: false, saver: false, screenOff: false,
  weather: { condition: 'Rain', temp: 9, city: 'Leeds', unit: null, high: null, low: null, rain: null },
  info: [{ icon: 'trash-can', label: 'Bins', value: 'Tuesday', unit: '', before: '' },
         { icon: 'thermometer', label: 'Hall', value: '19.5', unit: '°C', before: '' }],
  board: { title: 'Scores', lines: [{ icon: '', label: 'Leeds 2-1 Hull', value: "67'" }] },
  news: ['Headline one'],
  remoteBattery: { level: 12, step: null, low: true }
});
routes['POST /api/home/beat'].body = { ok: true, build: '', launcher: '', layoutVersion: 1 };
nextBeat();
assert.deepEqual(views[1], { covered: false, saver: false, screenOff: false, weather: null,
  info: [], board: null, news: [], remoteBattery: null }, 'nothing set up');
console.log('  ✓ Glasshouse.onBeat passes the heartbeat readings and nothing else');

// 7. setIptv: sent at once, then with every heartbeat; one heartbeat loop throughout.
sent.length = 0;
G.setIptv(true);
assert.strictEqual(sent.length, 1, 'a heartbeat at once');
assert.strictEqual(sent[0].body.iptv, true);
G.setIptv(true);
assert.strictEqual(sent.length, 1, 'no change, no extra heartbeat');
nextBeat();
assert.strictEqual(sent[1].body.iptv, true, 'kept on later heartbeats');
assert.strictEqual(timers.filter(Boolean).length, 1, 'still one heartbeat loop');
hold = true;
nextBeat();
G.setIptv(false);
assert.strictEqual(sent.length, 3, 'waits for the heartbeat on its way');
hold = false;
release();
assert.strictEqual(sent.length, 4);
assert.strictEqual(sent[3].body.iptv, false);
assert.strictEqual(timers.filter(Boolean).length, 1, 'one heartbeat loop after the change');
console.log('  ✓ Glasshouse.setIptv says so at once and with each heartbeat');

// 8. IPTV: the lineup, the favourites in their own order, playing and the guide.
routes['GET /api/iptv/lineup'] = { body: { ok: true, revision: 3, sections: [],
  channels: [
    { id: 'p1:a1', pl: 'p1', key: 'a1', name: 'News One', group: 'News', number: '1', logo: '/api/iptv/logo?pl=p1&id=0123456789abcdef', fav: true },
    { id: 'p1:b2', pl: 'p1', key: 'b2', name: 'Films', group: '', number: '2', locked: true },
    { id: 'p1:c3', pl: 'p1', key: 'c3', name: 'Gone', number: '3', missing: true },
    { id: 'p1:d4', pl: 'p1', key: 'd4', name: 'Radio Four', number: '4', radio: true, fav: true, unplayable: 'drm' },
    { id: 'p1:e5', pl: 'p1', key: 'e5', name: 'New', number: '5', pending: true }
  ],
  favourites: ['p1:d4', 'p1:a1', 'p1:c3'] } };
G.iptv.channels(function (err, list) { got = { err: err, list: list }; });
assert.ifError(got.err);
assert.deepEqual(got.list, [
  { id: 'p1:a1', number: '1', title: 'News One', group: 'News', logo: '/api/iptv/logo?pl=p1&id=0123456789abcdef',
    favourite: true, radio: false, locked: false, playable: true },
  { id: 'p1:b2', number: '2', title: 'Films', group: '', logo: null, favourite: false, radio: false, locked: true, playable: true },
  { id: 'p1:d4', number: '4', title: 'Radio Four', group: '', logo: null, favourite: true, radio: true, locked: false, playable: false },
  { id: 'p1:e5', number: '5', title: 'New', group: '', logo: null, favourite: false, radio: false, locked: false, playable: false }
]);
G.iptv.favourites(function (err, list) { got = { err: err, list: list }; });
assert.ifError(got.err);
assert.deepEqual(got.list.map(function (c) { return c.id; }), ['p1:d4', 'p1:a1'], 'Home row order, missing ones left out');
routes['GET /api/iptv/lineup'] = { status: 404, body: { ok: false, error: 'not found' } };
G.iptv.channels(function (err, list) { got = { err: err, list: list }; });
assert.strictEqual(got.err, null);
assert.deepEqual(got.list, [], 'no IPTV, no channels');
routes['GET /api/iptv/lineup'] = { status: 500, body: { ok: false, error: 'busy' } };
G.iptv.favourites(function (err, list) { got = { err: err, list: list }; });
assert.strictEqual(got.err.message, 'busy');
assert.deepEqual(got.list, []);
sent.length = 0;
G.open('iptv', 'p1:a1', function (err) { got = { err: err }; });
assert.strictEqual(got.err, null);
assert.deepEqual([sent[0].url, sent[0].body], ['/api/iptv/play', { id: 'p1:a1' }]);
routes['POST /api/iptv/play'] = { body: { ok: false, error: 'channel not in lineup' } };
G.open('iptv', 'p1:zz', function (err) { got = { err: err }; });
assert.strictEqual(got.err.message, 'channel not in lineup');
G.iptv.guide(function (err) { got = { err: err }; });
assert.strictEqual(sent[sent.length - 1].url, '/api/iptv/open');
G.open('radio', 'x', function (err) { got = { err: err }; });
assert.ok(/iptv/.test(got.err.message));
console.log('  ✓ Glasshouse.iptv lists, plays and opens the guide');

// 9. storage.onChange: the dashboard saved the launcher's settings.
routes['GET /api/home/store'] = { body: { ok: true, launcher: 'own', values: { units: 'c' } } };
routes['POST /api/home/beat'] = { body: { ok: true, build: '', launcher: '', layoutVersion: 1, launcherSettings: 'own-1' } };
nextBeat();
var units = null, changes = 0;
G.storage.onChange(function () {
  changes++;
  G.storage.get('units', function (err, v) { units = v; });
});
G.storage.get('units', function (err, v) { units = v; });
assert.strictEqual(units, 'c');
nextBeat();
assert.strictEqual(changes, 0, 'nothing changed');
routes['GET /api/home/store'].body.values = { units: 'f' };
routes['POST /api/home/beat'].body.launcherSettings = 'own-2';
nextBeat();
assert.strictEqual(changes, 1);
assert.strictEqual(units, 'f', 'read again before the launcher is told');
console.log('  ✓ Glasshouse.storage.onChange follows settings saved on the dashboard');

// 10. setHidden and setOrder: write to Glasshouse Home's shared layout.
sent.length = 0;
routes['POST /api/home/hidden'] = { body: { ok: true } };
routes['POST /api/home/layout'] = { body: { ok: true } };

G.setHidden('app', 'youtube.leanback.v4', true, function (err) { got = { err: err }; });
assert.strictEqual(got.err, null);
assert.deepEqual([sent[0].url, sent[0].body], ['/api/home/hidden', { kind: 'app', id: 'youtube.leanback.v4', hidden: true }]);

G.setHidden('input', 'hdmi2', false, function (err) { got = { err: err }; });
assert.strictEqual(got.err, null);
assert.deepEqual([sent[1].url, sent[1].body], ['/api/home/hidden', { kind: 'dev', id: 'hdmi2', hidden: false }]);

G.setHidden('channel', 'ch1', true, function (err) { got = { err: err }; });
assert.ok(/app or input/.test(got.err.message));

G.setHidden('app', '', true, function (err) { got = { err: err }; });
assert.ok(/id is required/.test(got.err.message));

G.setOrder('app', ['netflix', '', 42, 'youtube.leanback.v4'], function (err) { got = { err: err }; });
assert.strictEqual(got.err, null);
assert.deepEqual([sent[2].url, sent[2].body], ['/api/home/layout', { order: { app: ['netflix', 'youtube.leanback.v4'] }, sort: { app: 'custom' } }]);

G.setOrder('input', ['hdmi2', 'hdmi1'], function (err) { got = { err: err }; });
assert.strictEqual(got.err, null);
assert.deepEqual([sent[3].url, sent[3].body], ['/api/home/layout', { order: { dev: ['hdmi2', 'hdmi1'] }, sort: { dev: 'custom' } }]);

G.setOrder('channel', ['ch1'], function (err) { got = { err: err }; });
assert.ok(/app or input/.test(got.err.message));

G.setOrder('app', 'netflix', function (err) { got = { err: err }; });
assert.ok(/array/.test(got.err.message));
console.log('  ✓ Glasshouse.setHidden and setOrder write to the shared Home layout');


/*
 * Where Home is an app of its own (webOS 2 to 6), a page loaded ahead and not shown yet stays, however long another
 * app is in front. The server loads one again as soon as it closes, so one
 * that closed itself was loaded again every two minutes.
 */
(function () {
  function behind(launchParams, then) {
    var now = 0, closed = 0, on = {}, waiting = [];
    var box = {
      document: {
        hidden: false, visibilityState: 'visible',
        hasFocus: function () { return false; },
        addEventListener: function (name, fn) { (on[name] = on[name] || []).push(fn); }
      },
      location: { replace: function () {}, reload: function () {} },
      PalmSystem: { launchParams: launchParams },
      XMLHttpRequest: FakeXHR,
      Date: function () { this.getTime = function () { return now; }; },
      setTimeout: function (fn) { waiting.push(fn); return waiting.length; },
      clearTimeout: function (id) { if (id) waiting[id - 1] = null; },
      close: function () { closed++; }
    };
    box.window = box;
    routes['POST /api/home/beat'] = { body: { ok: true, covered: true, standalone: true, enabled: true } };
    vm.runInNewContext(src, box);
    function minutes(n) {
      for (var end = now + n * 60000; now < end;) {
        now += 5000;
        var due = waiting; waiting = [];
        due.forEach(function (fn) { if (fn) fn(); });
      }
    }
    then({ minutes: minutes, closed: function () { return closed; },
      fire: function (name, detail) { (on[name] || []).forEach(function (fn) { fn({ detail: detail }); }); } });
  }
  behind('{}', function (p) {
    p.minutes(3);
    assert.ok(p.closed() > 0, 'one that was opened closes two minutes behind another app');
  });
  behind('{"preload":true}', function (p) {
    p.minutes(30);
    assert.strictEqual(p.closed(), 0, 'one loaded ahead stays');
    p.fire('webOSRelaunch', { preload: true });
    p.minutes(5);
    assert.strictEqual(p.closed(), 0, 'being loaded ahead again is not being opened');
    p.fire('webOSRelaunch', {});
    p.minutes(1);
    assert.strictEqual(p.closed(), 0, 'the two minutes start once it has been opened');
    p.minutes(2);
    assert.ok(p.closed() > 0, 'opened, it closes as any other');
  });
  console.log('  ✓ a page loaded ahead stays until it has been shown');
})();
console.log('test-home-kit.js: all passed');
