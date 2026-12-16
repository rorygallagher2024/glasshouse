/**
 * test/test-home-kit.js - Custom launcher kit (assets/home-kit.js):
 * Glasshouse.weather and Glasshouse.ha (entities, act, openBar).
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
FakeXHR.prototype.send = function (body) {
  var self = this;
  var parsed = body ? JSON.parse(body) : null;
  sent.push({ method: this.method, url: this.url, body: parsed });
  var key = this.method + ' ' + this.url;
  var reply = routes[key];
  if (typeof reply === 'function') reply = reply(parsed);
  reply = reply || { status: 200, body: { ok: true } };
  this.status = reply.status || 200;
  this.responseText = JSON.stringify(reply.body);
  if (typeof this.onload === 'function') this.onload();
};

var listeners = {};
var sandbox = {
  window: {},
  document: {
    hasFocus: function () { return true; },
    visibilityState: 'visible',
    addEventListener: function (name, fn) { listeners[name] = fn; }
  },
  location: { replace: function () {}, reload: function () {} },
  XMLHttpRequest: FakeXHR,
  setTimeout: function () { return 0; }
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
assert.strictEqual(G.version, 4);

routes['GET /api/home/catalogue'] = { body: { ok: true, layout: { wheelDirection: 'vertical' } } };
var wheelDirection;
G.catalogue(function (err, cat) { wheelDirection = cat.wheelDirection; });
assert.strictEqual(wheelDirection, 'vertical');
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
routes['GET /api/home/weather'] = { status: 200, body: { ok: true, condition: 'Clear', temp: 14, city: 'London', source: 'open-meteo' } };
G.weather(function (err, w) { got = { err: err, w: w }; });
assert.strictEqual(got.err, null);
assert.deepEqual(got.w, { condition: 'Clear', temp: 14, city: 'London' });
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

G.ha.openBar(function (err) { got = { err: err }; });
assert.strictEqual(got.err, null);
assert.strictEqual(sent[2].url, '/api/ha/bar/open');
console.log('  ✓ Glasshouse.ha.act and openBar send expected payloads');

console.log('test-home-kit.js: all passed');
