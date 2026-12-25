/*
 * test/test-home-early.js - the apps and inputs Glasshouse Home opens before
 * the server answers: what lib/home-early keeps beside the page, and the page
 * (assets/home-early.js) in the two pages the TV opens itself (home-app and
 * home-input-app): drawing it, opening a tile and giving way to Home.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var vm = require('vm');
var early = require('../server/lib/home-early');

console.log('Running test-home-early.js ...');

var root = path.join(os.tmpdir(), 'home-early-' + process.pid);
var app = path.join(root, 'app'), none = path.join(root, 'none'), icons = path.join(root, 'icons'), second = path.join(root, 'second');
[root, app, none, icons, second].forEach(function (d) { fs.mkdirSync(d); });
fs.writeFileSync(path.join(app, 'index.html'), 'page');
fs.writeFileSync(path.join(second, 'index.html'), 'page');
fs.writeFileSync(path.join(icons, 'a.png'), 'icon a');

function cat(over) {
  var c = {
    apps: [{ id: 'a', title: 'App </script> A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'Hidden' }, { id: 'f', title: 'In folder' },
      { id: 'page:1', title: 'Saved page' }, { id: 'airplay', title: 'AirPlay' }],
    devices: [{ id: 'tv', name: 'TV', input: 'tv', tuner: true }, { id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', unused: true },
      { id: 'hdmi2:x', name: 'Apple TV', input: 'hdmi2', uniqueId: 4 }, { id: 'airplay', name: 'AirPlay', kind: 'airplay', appId: 'airplay' },
      { id: 'allinputs', name: 'All Inputs', kind: 'allinputs', appId: 'com.webos.app.inputmgr' }],
    order: { app: ['b', 'lg-home', 'a', 'c', 'f', 'page:1', 'airplay', 'gone'], dev: ['hdmi2:x', 'tv', 'hdmi1', 'airplay', 'allinputs'] },
    layout: { rows: ['dev', 'iptv', 'app'], hiddenRows: [], hideUnused: true, folder: ['f'], hidden: { app: ['c'], dev: [] } },
    text: { allInputs: 'Alle Eingänge' }
  };
  Object.keys(over || {}).forEach(function (k) { c.layout[k] = over[k]; });
  return c;
}
function ids(row) { return row.tiles.map(function (t) { return t.id; }); }

var rows = early.build(cat());
assert.deepEqual(rows.map(function (r) { return r.key; }), ['dev', 'app'], 'rows in Home\'s order, the others left out');
assert.deepEqual(ids(rows[1]), ['b', 'a'], 'hidden, in the folder, saved pages, LG Home and AirPlay left out');
assert.deepEqual(ids(rows[0]), ['com.webos.app.hdmi2', 'com.webos.app.livetv', 'com.webos.app.inputmgr']);
assert.deepEqual(rows[0].tiles[0].params, { id: 'uniqueId', value: '4' }, 'the source behind the port is asked for');
assert.strictEqual(rows[0].tiles[2].name, 'Alle Eingänge');
assert.deepEqual(early.build(cat({ hiddenRows: ['app'] })).map(function (r) { return r.key; }), ['dev'], 'a hidden row stays hidden');
console.log('  ✓ the list is what Home shows, less what needs the server');

function init(dirs) {
  early.init({ dirs: dirs, delayMs: 5,
    icon: function (id, cb) { setImmediate(function () { cb(id === 'a' ? path.join(icons, 'a.png') : null); }); } });
}
function kept() {
  var box = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(app, 'early', 'list.js'), 'utf8'), box);
  return JSON.parse(JSON.stringify(box.window.glasshouseEarly));
}

init([none]);
early.write(cat(), function (changed) {
  assert.strictEqual(changed, false);
  assert.ok(!fs.existsSync(path.join(none, 'early')), 'nothing where the app is not installed');
  init([app, none, second]);
  var oldMask = process.umask(63); // 077
  early.write(cat(), function (changed2) {
  process.umask(oldMask);
  assert.strictEqual(changed2, true);
  var dir = path.join(app, 'early');
  assert.deepEqual(fs.readdirSync(path.join(second, 'early')).sort(), fs.readdirSync(dir).sort(), 'both pages have the same');
  assert.ok(fs.existsSync(path.join(dir, 'home-early.js')));
  assert.strictEqual(fs.statSync(dir).mode & 511, 493, 'the web user can open the folder');
  fs.readdirSync(dir).forEach(function (f) { assert.strictEqual(fs.statSync(path.join(dir, f)).mode & 511, 420, f); });
  assert.ok(fs.readFileSync(path.join(dir, 'list.js'), 'utf8').indexOf('</script>') === -1);
  var list = kept(), a = list.rows[1].tiles[1];
  assert.strictEqual(a.name, 'App </script> A');
  assert.strictEqual(fs.readFileSync(path.join(dir, a.icon), 'utf8'), 'icon a');
  assert.ok(!list.rows[1].tiles[0].icon, 'an app without an icon has its letter');
  console.log('  ✓ kept beside the page, readable whatever the umask');

  early.write(cat(), function (again) {
    assert.strictEqual(again, false, 'nothing written when nothing changed');
    early.write(cat({ hidden: { app: ['a'], dev: [] } }), function () {
      assert.ok(!fs.existsSync(path.join(dir, a.icon)), 'an icon no longer used is removed');
      console.log('  ✓ written only on a change, and tidied');
      early.note(cat({ hidden: { app: ['b'], dev: [] } }));
      early.note(cat({ hidden: { app: [], dev: [] } }));
      // Written a moment later: waited for, as a busy computer can take a while.
      var tries = 0;
      (function settled() {
        var now = ids(kept().rows[1]);
        if (now.join() !== 'b,a,c' && tries++ < 250) return setTimeout(settled, 20);
        assert.deepEqual(now, ['b', 'a', 'c'], 'the last of several changes');
        page();
      })();
    });
  });
  });
});

// ---------------------------------------------------------------- the pages
function El() { this.children = []; this.style = {}; this.className = ''; this.textContent = ''; }
El.prototype.appendChild = function (c) { this.children.push(c); };
Object.defineProperty(El.prototype, 'innerHTML', {
  get: function () { return this.html; },
  set: function (h) {
    this.html = h;
    this.children = h.split('<div class="row">').slice(1).map(function (r) {
      var row = new El(), track = new El();
      track.children = (r.match(/class="tile [a-z]+"/g) || []).map(function (c, i) {
        var t = new El();
        t.className = c.slice(7, -1);
        t.offsetLeft = 98 + i * 426;
        t.offsetWidth = 418;
        return t;
      });
      row.children = [new El(), track];
      return row;
    });
  }
});

// One of the pages with a clock, a server that is up or not, and the TV's bridge.
function openPage(name, opts) {
  var assets = path.join(__dirname, '../server/assets');
  var html = fs.readFileSync(path.join(assets, name, 'index.html'), 'utf8');
  ['devicons.js', 'list.js', 'home-early.js'].reduce(function (at, f) {
    var i = html.indexOf('<script src="early/' + f + '"></script>');
    assert.ok(i > at, name + ' loads ' + f + ' in order');
    return i;
  }, 0);
  var src = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  var status = new El();
  var p = { now: 1000, timers: [], calls: [], asked: [], went: null, on: {}, up: !!opts.up, reply: { ok: true }, status: status };
  function FakeDate() { return new Date(p.now); }
  FakeDate.now = function () { return p.now; };
  var doc = p.doc = {
    hidden: false, head: new El(), body: new El(),
    getElementById: function () { return status; },
    createElement: function () { return new El(); },
    addEventListener: function (t, fn) { (p.on[t] = p.on[t] || []).push(fn); }
  };
  var win = { glasshouseEarly: opts.list, glasshouseStart: opts.start, PalmSystem: { launchParams: opts.params || '{}' },
    PalmServiceBridge: function () {
      var b = this;
      b.call = function (uri, body) { p.calls.push([uri, JSON.parse(body)]); b.onservicecallback(JSON.stringify({ returnValue: !opts.refuse })); };
    } };
  var seq = 0;
  var box = {
    Date: FakeDate, window: win, document: doc,
    setTimeout: function (fn, ms) { p.timers.push({ id: ++seq, at: p.now + (ms || 0), fn: fn }); return seq; },
    clearTimeout: function (id) { p.timers = p.timers.filter(function (t) { return t.id !== id; }); },
    location: { replace: function (u) { p.went = u; } },
    XMLHttpRequest: function () {
      var x = this;
      x.open = function (m, u) { p.asked.push(u); };
      x.setRequestHeader = function () {};
      x.send = function () { if (p.up) { x.status = 200; x.responseText = JSON.stringify(p.reply); x.onload(); } else x.onerror(); };
    }
  };
  p.run = function (ms) {
    var end = p.now + ms;
    for (;;) {
      p.timers.sort(function (a, b) { return a.at - b.at; });
      if (!p.timers.length || p.timers[0].at > end) break;
      var t = p.timers.shift();
      p.now = Math.max(p.now, t.at);
      t.fn();
    }
    p.now = end;
  };
  p.fire = function (type, e) { (p.on[type] || []).forEach(function (fn) { fn(e || {}); }); };
  p.press = function () {
    for (var i = 0; i < arguments.length; i++) p.fire('keydown', { keyCode: arguments[i], preventDefault: function () {} });
  };
  p.box = function () { return doc.body.children[0] || null; };
  p.shown = function () { return !!p.box() && p.box().style.display !== 'none'; };
  p.note = function () { return p.box().children[0].textContent; };
  p.last = function () { return p.asked[p.asked.length - 1]; };
  vm.runInNewContext(fs.readFileSync(path.join(assets, 'home-early.js'), 'utf8'), box);
  vm.runInNewContext(src, box);
  return p;
}
/*
 * The input's page with Start on Glasshouse IPTV on (start.js, written by
 * lib/iptvstart): it opens the last physical input where the server is not
 * there for it, and nothing over what the server opened.
 */
function startsOnIptv(list) {
  var LAUNCH = 'luna://com.webos.applicationManager/launch';
  var start = { fallback: 'com.webos.app.hdmi2' };
  var p = openPage('home-input-app', { list: list, start: start });
  p.run(59000);
  assert.ok(!p.shown(), 'Home\'s list is not for it');
  assert.deepEqual(p.calls, []);
  p.run(2000);
  assert.deepEqual(p.calls, [[LAUNCH, { id: 'com.webos.app.hdmi2' }]], 'the server never answered');
  p.doc.hidden = true;
  p.fire('visibilitychange');
  p.up = true;
  var asked = p.asked.length;
  p.run(120000);
  assert.strictEqual(p.asked.length, asked, 'a server that comes later opens nothing over it');
  assert.strictEqual(p.calls.length, 1);

  p = openPage('home-input-app', { start: start, up: true });
  p.run(120000);
  assert.deepEqual(p.calls, [], 'opened by the server: nothing left to do');

  p = openPage('home-input-app', { start: start, up: true });
  p.reply = { ok: false, off: true };
  p.fire('visibilitychange');
  assert.strictEqual(p.calls.length, 1, 'switched off: the last input at once');

  p = openPage('home-input-app', { start: start });
  p.up = true;
  p.reply = { ok: true, wait: true, asleep: true };
  p.run(300000);
  assert.deepEqual(p.calls, [], 'nothing is opened while the TV is in standby');

  p = openPage('home-input-app', { start: start, refuse: true });
  p.run(66000);
  assert.strictEqual(p.calls.length, 2, 'a refused launch is tried again');
  console.log('  ✓ starting on Glasshouse IPTV, a server that does not answer leaves the last input');
}

var LEFT = 37, UP = 38, RIGHT = 39, DOWN = 40, OK = 13;

function page() {
  var list = kept();
  var p = openPage('home-app', { list: list, up: true });
  p.run(2000);
  assert.ok(/home\.html/.test(p.went));
  assert.ok(!p.shown(), 'never shown where the server answers at once');

  p = openPage('home-app', { list: undefined });
  p.run(31000);
  assert.ok(!p.shown(), 'the logo alone without a list');
  assert.ok(p.status.textContent, 'and the slow line');

  p = openPage('home-app', { list: list, params: '{"preload":true}' });
  p.run(3000);
  assert.ok(!p.shown(), 'nothing drawn while preloaded');
  console.log('  ✓ shown only when the server is late and there is a list');

  p = openPage('home-app', { list: list });
  p.run(1000);
  assert.ok(p.shown());
  assert.ok(p.box().children[1].html.indexOf('App &lt;/script&gt; A') !== -1);
  p.press(RIGHT, RIGHT, RIGHT, DOWN, RIGHT, OK);
  assert.deepEqual(p.calls, [['luna://com.webos.applicationManager/launch', { id: 'a', params: {} }]]);
  p.press(UP, LEFT, LEFT, OK);
  assert.deepEqual(p.calls[1][1], { id: 'com.webos.app.hdmi2', params: { id: 'uniqueId', value: '4' } });
  assert.ok(!/opened=1/.test(p.last()));
  p.up = true;
  p.run(1500);
  assert.ok(/opened=1/.test(p.last()), 'the server is told something was opened');
  assert.strictEqual(p.went, null, 'not swapped under a finger still pressing');
  p.press(RIGHT);
  p.run(2000);
  assert.strictEqual(p.went, null);
  p.run(1000);
  assert.ok(/home\.html/.test(p.went), 'the view once the keys rest');
  console.log('  ✓ arrows and OK open a tile, and the view waits for the keys to rest');

  p = openPage('home-app', { list: list, refuse: true });
  p.run(1000);
  p.press(OK);
  assert.strictEqual(p.note(), list.text.refused);
  p.run(1300);
  assert.ok(!/opened=1/.test(p.last()));
  p.run(5000);
  assert.strictEqual(p.note(), list.text.starting);
  console.log('  ✓ a refused launch says so');

  p = openPage('home-input-app', { list: list });
  p.run(1000);
  assert.ok(p.shown(), 'on the input the TV starts on');
  p.press(RIGHT, OK);
  assert.strictEqual(p.calls[0][1].id, 'com.webos.app.livetv');
  var asked = p.asked.length;
  p.up = true;
  p.run(2000);
  assert.strictEqual(p.asked.length, asked, 'Home is not asked for under a finger still pressing');
  p.doc.hidden = true;
  p.fire('visibilitychange');
  p.run(5000);
  assert.strictEqual(p.asked.length, asked, 'nor once something else is in front');
  p.doc.hidden = false;
  p.fire('visibilitychange');
  assert.ok(p.asked.length > asked, 'asked again when back in front');
  assert.ok(!p.shown(), 'and the list gone once Home opens');
  p.run(3000);
  assert.ok(!p.shown());

  p = openPage('home-input-app', { list: list, up: true });
  p.reply = { ok: true, wait: true };
  p.fire('visibilitychange');
  p.run(1500);
  assert.ok(p.shown(), 'also while the server waits for Home to have its place');
  console.log('  ✓ the input the TV starts on offers them too');

  startsOnIptv(list);

  early.stop();
  console.log('test-home-early.js passed');
}
