/**
 * test/test-dashboard-view.js - Unit tests for TV dashboard view builders
 */

require('./fake-clock').install();
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-dashboard-view.js ...');

var htmlPath = path.join(__dirname, '..', 'server', 'assets', 'dashboard.html');
var html = fs.readFileSync(htmlPath, 'utf8');
var scriptMatch = html.match(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'Expected inline script in dashboard.html');

var dummyEl = {
  style: {},
  classList: { add: function () {}, remove: function () {} },
  children: [],
  scrollLeft: 0,
  getBoundingClientRect: function () { return { left: 0, width: 0 }; }
};
for (var i = 0; i < 10; i++) {
  dummyEl.children.push({
    style: {},
    classList: { add: function () {}, remove: function () {} },
    getBoundingClientRect: function () { return { left: 0, width: 0 }; }
  });
}

var sandbox = {
  t: function (k, d) { return d; },
  fetch: function () {
    var p = { then: function () { return p; }, catch: function () { return p; } };
    return p;
  },
  document: {
    getElementById: function () { return dummyEl; },
    querySelectorAll: function () { return []; },
    addEventListener: function () {}
  },
  window: { location: { search: '' }, addEventListener: function () {} },
  location: { search: '' },
  setInterval: function () {},
  setTimeout: function () {}
};

// In Node 0.10, runInNewContext copies sandbox properties in once before execution
// and copies globals out once after execution. Assigning sandbox.rows or reading
// sandbox.sel from outside after execution does not observe the context's internal
// variables. Running the paging scenario inside the context ensures it works across
// all node versions (0.10 through 24).
var testPagingSnippet = [
  'var __testPagingResults = (function () {',
  '  rows = [',
  '    { label: "Row 0" },',
  '    { label: "Row 1" },',
  '    { label: "Row 2" },',
  '    { label: "Header A", head: true },',
  '    { label: "Row 4" },',
  '    { label: "Row 5" },',
  '    { label: "Row 6" },',
  '    { label: "Row 7" },',
  '    { label: "Row 8" },',
  '    { label: "Row 9" },',
  '    { label: "Row 10" }',
  '  ];',
  '  sel = 0;',
  '  var res = [];',
  '  page(1); res.push(sel);',
  '  page(1); res.push(sel);',
  '  page(1); res.push(sel);',
  '  page(-1); res.push(sel);',
  '  page(-1); res.push(sel);',
  '  page(-1); res.push(sel);',
  '  return res;',
  '})();'
].join('\n');

// runInNewContext rather than createContext and runInContext: node 0.10's
// createContext returns a copy instead of the sandbox itself.
// The scripts of its own the page loads first, as its <script src> tags do.
var loaded = ['iptv-names.js', 'iptv-finder.js', 'dashboard-iptv.js'].map(function (name) {
  assert.ok(html.indexOf('<script src="/assets/' + name + '"></script>') !== -1, name + ' is loaded by dashboard.html');
  return fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', name), 'utf8');
}).join('\n;');
// Run inside the context too: these scenarios set the page's own variables.
var testCatalogSnippet = [
  'var __testCatalog = (function () {',
  '  var MAIN = "https://main/apps.json", OTHER = "https://other/repo.json", out = {}, posts = [];',
  '  function pick(r) { return r.filter(function (x) { return !x.head; }).map(function (x) { return [x.key, x.act, x.repo]; }); }',
  '  var realPost = installPost, realFetch = fetch;',
  '  installPost = function (path, body) { posts.push([path, body]); };',
  '  tab = tabIndex("apps"); sub = null; busy = false; inst = null;',
  '  data.apps = { ok: true, installed: [{ id: "x.app", title: "X" }] };',
  '  rows = appsRows(data.apps); sel = firstSel();',
  '  out.before = pick(rows);',
  '  cat.data = { ok: true, apps: [{ id: "a.b", title: "B", repo: MAIN, state: "none" }],',
  '    others: [{ id: "yt", title: "A tube", repo: OTHER, state: "update", version: "2", installedVersion: "1" }] };',
  '  refreshAppsUpdates();',
  '  out.after = pick(rows); out.selected = rows[sel].key;',
  '  out.catalog = pick(catalogRows());',
  '  cat.data.ok = false; cat.data.apps = [];',
  '  out.mainDown = pick(catalogRows());',
  '  data.apps.writable = false;',
  '  out.readOnly = pick(appsRows(data.apps));',
  '  startInstall("yt", OTHER);',
  '  out.sub = sub; out.posts = posts;',
  '  installPost = realPost; sub = null; busy = false; inst = null; instOwn = false; cat.data = null; delete data.apps; rows = []; sel = 0; tab = 0;',
  '  return JSON.stringify(out);',
  '})();'
].join('\n');
vm.runInNewContext(loaded + '\n;' + scriptMatch[1] + '\n;' + testPagingSnippet + '\n;' + testCatalogSnippet, sandbox);

// 1. sysRows omits eMMC health when emmcWear is false or health is unknown
(function testEmmcHealthVisibility() {
  var rowsNoWear = sandbox.sysRows({
    ok: true,
    emmc: { health: 'unknown' },
    capabilities: { emmcWear: false }
  });
  assert.strictEqual(
    rowsNoWear.some(function (r) { return r.label === 'eMMC health'; }),
    false,
    'eMMC health omitted when emmcWear is false'
  );

  var rowsUnknown = sandbox.sysRows({
    ok: true,
    emmc: { health: 'unknown' }
  });
  assert.strictEqual(
    rowsUnknown.some(function (r) { return r.label === 'eMMC health'; }),
    false,
    'eMMC health omitted when health is unknown'
  );

  var rowsHealthy = sandbox.sysRows({
    ok: true,
    emmc: { health: '>90% (Healthy)' },
    capabilities: { emmcWear: true }
  });
  assert.strictEqual(
    rowsHealthy.some(function (r) { return r.label === 'eMMC health'; }),
    true,
    'eMMC health included when wear is available and healthy'
  );

  console.log('  ✓ sysRows omits eMMC health when unavailable or unknown');
})();

// 2. OLED Care is dropped on a TV without an OLED panel, as Game and Screen
// Saver are where the TV has neither
(function testOledTabOptional() {
  var oledTab = sandbox.TABS.filter(function (s) { return s.key === 'oled'; })[0];
  assert.ok(oledTab, 'the OLED Care tab exists');
  assert.strictEqual(oledTab.optional, true, 'and is dropped when /api/oledcare says it is unavailable');
  assert.deepEqual(sandbox.oledRows({ ok: true, isOled: false }), [], 'no rows on an LCD TV');
  console.log('  ✓ the OLED Care tab is optional, with no rows on a TV without an OLED panel');
})();

// 3. optionRows groups Power & standby and Timers with separate headers
(function testOptionRowsGrouping() {
  var rows = sandbox.optionRows({
    ok: true,
    quickBoot: true,
    wakeOnLan: true,
    powerTimers: {
      on: { enabled: true, time: '07:00', days: [1, 2, 3, 4, 5] },
      off: { enabled: false, time: '23:00', days: [] }
    }
  });
  var headers = rows.filter(function (r) { return r.head; }).map(function (r) { return r.label; });
  assert.ok(headers.indexOf('Power & standby') !== -1, 'has Power & standby section');
  assert.ok(headers.indexOf('Timers') !== -1, 'has separate Timers section');
  console.log('  ✓ optionRows groups Power & standby and Timers with distinct headers');
})();

// 3b. The service menu is a part of System, above Power, and Audio lists only what can be changed
(function testServiceMenuAndAudio() {
  assert.strictEqual(sandbox.TABS.some(function (s) { return s.key === 'service'; }), false, 'no page of its own');
  function heads(rows) { return rows.filter(function (r) { return r.head; }).map(function (r) { return r.label; }); }
  var rows = sandbox.optionRows({ ok: true, quickBoot: true, allowControl: true,
    serviceMenu: { ok: true, app: true, lockable: true, locked: false, writable: true } });
  assert.ok(heads(rows).indexOf('Service menu') > heads(rows).indexOf('Power & standby'));
  assert.strictEqual(rows.filter(function (r) { return r.act === 'lock' || r.act === 'menu'; }).length, 3);
  if (heads(rows).indexOf('Power') !== -1) assert.strictEqual(heads(rows).pop(), 'Power', 'Power stays last');
  rows = sandbox.optionRows({ ok: true, quickBoot: true, serviceMenu: { ok: true, app: false, lockable: false, writable: true } });
  assert.strictEqual(heads(rows).indexOf('Service menu'), -1, 'left out where the TV has none');

  var audio = { ok: true, writable: true, soundTestAvailable: true, identity: { model: 'X' }, live: { input: null }, receiver: { link: 'eARC' },
    tv: { formats: [{ id: 'dts', name: 'DTS', advertised: false }], playbackDeclarations: [{ name: 'AC3', channels: 6 }] },
    sonos: { id: 's1', device: { model: 'Arc', source: 'tv', format: 'Dolby Atmos', modes: { night: true } } },
    override: { offered: false } };
  rows = sandbox.audioRows(audio);
  assert.deepEqual(heads(rows), ['Sound', 'Arc']);
  assert.ok(rows.every(function (r) { return r.head || r.act; }), 'every row can be pressed');
  audio.sonos.device = null;
  audio.override = { offered: true, available: true, backend: 'native-apps' };
  assert.deepEqual(heads(sandbox.audioRows(audio)), ['Sound', 'Experimental DTS forwarding']);
  console.log('  ✓ the service menu is in System, and Audio lists only what can be changed');
})();

// Ambient Light keeps both integrations and every Hue Sync control directly accessible.
(function testHuesyncRows() {
  var settings = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/huesync-settings.json'), 'utf8')).settings;
  var hs = { streaming: true, writable: true, settings: settings };
  function options() { return sandbox.ambientRows({ ok: true, huesyncStreaming: hs }); }
  function row(key) { return options().filter(function (r) { return r.key === key; })[0]; }
  assert.strictEqual(options().filter(function (r) { return r.head && r.label === 'Hue Sync'; }).length, 1);
  assert.strictEqual(row('streaming').label, 'Hue Sync Enabled');
  assert.strictEqual(row('streaming').act, 'huesync');
  assert.strictEqual(row('streaming').next, false);
  assert.strictEqual(row('brightness').act, 'huesyncAdjust');
  assert.strictEqual(row('brightness').min, 0);
  assert.strictEqual(row('brightness').max, 100);
  assert.strictEqual(row('intensity').next, 3, 'intensity stays numeric');
  assert.strictEqual(row('sync_mode').next, '1', 'mode stays a string');
  assert.strictEqual(row('current_ec').next, 'area-example-b', 'duplicate area names still use distinct IDs');
  assert.strictEqual(row('auto_start').act, 'huesyncSetting', 'startup switches are on the main page');
  assert.strictEqual(options().filter(function (r) { return r.act === 'huesyncSetting'; }).length, 7);
  assert.strictEqual(options().some(function (r) { return r.act === 'open'; }), false, 'there is no settings submenu');
  hs.writable = false;
  assert.strictEqual(row('streaming').act, null);
  assert.strictEqual(row('brightness').act, null);
  assert.strictEqual(options().filter(function (r) { return r.act; }).length, 0, 'all controls respect read-only mode');
  hs.writable = true;
  hs.diagnostics = { busy: true };
  assert.strictEqual(row('intensity').act, null);
  hs.diagnostics = { bridge: { Authorized: false } };
  assert.strictEqual(row('streaming').act, null);
  hs.diagnostics = {};
  settings._stale = ['brightness', 'ec_list'];
  assert.strictEqual(row('brightness').act, null);
  assert.strictEqual(row('current_ec').act, null);
  assert.strictEqual(row('intensity').act, 'huesyncSetting');
  delete settings._stale;
  var partial = sandbox.ambientRows({ ok: true, huesyncStreaming: { streaming: false, writable: true, settings: { brightness: 20 } } });
  assert.strictEqual(partial.filter(function (r) { return r.key === 'auto_start'; }).length, 0, 'unsupported switches are omitted');
  var empty = sandbox.ambientRows({ ok: true });
  assert.strictEqual(empty.filter(function (r) { return r.key === 'huesyncMore' || r.act === 'huesync'; }).length, 0);
  assert.strictEqual(empty.length, 0, 'there are no rows without an ambient light integration');
  assert.strictEqual(sandbox.optionRows({ ok: true, huesyncStreaming: hs }).some(function (r) { return r.act === 'huesync'; }), false, 'System contains no ambient light controls');
  console.log('  \u2713 Hue Sync ambient rows, native values and write permissions');
})();

(function testAmbientIntegrations() {
  var keys = sandbox.TABS.map(function (section) { return section.key; });
  var ambient = sandbox.TABS[keys.indexOf('ambient')];
  assert.strictEqual(keys.indexOf('ambient'), keys.indexOf('audio') + 1, 'Ambient Light follows Audio');
  assert.strictEqual(keys.indexOf('saver'), keys.indexOf('ambient') + 1, 'Screen Saver follows Ambient Light');
  assert.strictEqual(ambient.url, '/api/stats', 'ambient controls need no unrelated LG settings');
  assert.strictEqual(ambient.build, sandbox.ambientRows);
  assert.strictEqual(ambient.optional, true, 'the menu is omitted when neither integration is available');
  var pc = { running: true, writable: true };
  var hs = { streaming: true, writable: true };
  var combined = sandbox.ambientRows({ ok: true, piccapCapture: pc, huesyncStreaming: hs });
  var capture = combined.filter(function (r) { return r.key === 'piccap'; })[0];
  assert.deepEqual(combined.filter(function (r) { return r.head; }).map(function (r) { return r.label; }), ['Hue Sync', 'PicCap'], 'each available integration has its own category, Hue Sync first');
  assert.strictEqual(capture.label, 'PicCap Enabled');
  assert.ok(capture.hint.indexOf('Hyperion or HyperHDR') !== -1);
  assert.strictEqual(capture.act, 'piccap');
  assert.strictEqual(capture.next, false);
  assert.strictEqual(combined.filter(function (r) { return r.key === 'streaming'; })[0].next, false,
    'both integrations can be on independently');
  pc.running = false;
  pc.writable = false;
  var only = sandbox.ambientRows({ ok: true, piccapCapture: pc });
  assert.strictEqual(only.length, 2, 'PicCap has a category and switch without Hue Sync');
  assert.strictEqual(only[0].label, 'PicCap');
  assert.strictEqual(only[0].head, true);
  assert.strictEqual(only[1].value, 'Off', 'an installed but stopped integration stays visible');
  assert.strictEqual(only[1].next, true);
  assert.strictEqual(only[1].act, null, 'PicCap respects read-only mode');
  assert.strictEqual(sandbox.SUBLISTS.huesyncMore, undefined, 'no ambient submenu remains');
  console.log('  \u2713 top-level Ambient Light menu, independent integrations and empty state');
})();

// 4. page() jumps through rows skipping headers and clamps to bounds
(function testPagePaging() {
  assert.strictEqual(typeof sandbox.page, 'function', 'page function exists');
  var res = sandbox.__testPagingResults;
  assert.ok(res && res.length === 6, 'paging results recorded');
  // Page down by 6 selectable rows: 0 -> 1 -> 2 -> (skip 3) -> 4 -> 5 -> 6 -> 7
  assert.strictEqual(res[0], 7, 'pages down 6 selectable rows skipping header');
  // Page down again: from 7, only 8, 9, 10 remain (3 rows) -> clamps to last row 10
  assert.strictEqual(res[1], 10, 'clamps to last row at bottom');
  // Page down again when already at bottom: stays at 10
  assert.strictEqual(res[2], 10, 'stays at last row when already at bottom');
  // Page up by 6 selectable rows: from 10 -> 9 -> 8 -> 7 -> 6 -> 5 -> 4
  assert.strictEqual(res[3], 4, 'pages up 6 selectable rows');
  // Page up again: from 4 -> (skip 3) -> 2 -> 1 -> 0 -> clamps to 0
  assert.strictEqual(res[4], 0, 'clamps to first row at top');
  // Page up again: stays at 0
  assert.strictEqual(res[5], 0, 'stays at first row when already at top');
  console.log('  ✓ page() jumps 6 rows, skips headers, and respects list bounds');
})();

// 4b. Added catalogs' apps are on the TV too, and updates are first on the Apps tab
(function testOtherCatalogs() {
  var r = JSON.parse(sandbox.__testCatalog), other = 'https://other/repo.json';
  assert.strictEqual(r.before[0][0], 'catalog', 'no updates are shown before the catalog is in');
  assert.deepEqual(r.after[0], ['yt', 'catalogInstall', other], 'the update comes first, naming its catalog');
  assert.strictEqual(r.selected, 'catalog', 'the selection stays on its row as the update appears');
  assert.deepEqual(r.catalog.slice(1), [['yt', 'catalogInstall', other], ['a.b', 'catalogInstall', 'https://main/apps.json']]);
  assert.deepEqual(r.mainDown.slice(1).map(function (x) { return x[0]; }), ['retry', 'yt'], 'shown without the main catalog');
  assert.ok(r.readOnly.every(function (x) { return x[1] !== 'catalogInstall'; }), 'no updates with controls off');
  assert.strictEqual(r.sub, 'catalog', 'progress is shown on the catalog screen');
  assert.deepEqual(r.posts, [['/api/apps/install/fetch', { id: 'yt', auto: true, repo: other }]]);
  console.log('  \u2713 added catalogs are listed, with updates first on the Apps tab');
})();

// 5. updateRows includes server health info when provided
(function testUpdateRowsServerHealth() {
  assert.strictEqual(typeof sandbox.updateRows, 'function', 'updateRows function exists');
  var rows = sandbox.updateRows({
    ok: true,
    installed: '0.92.0',
    daemon: {
      uptime: 3600,
      port: 8080,
      rss: 20971520
    }
  });
  var healthRow = rows.filter(function (r) { return r.label === 'Server health'; })[0];
  assert.ok(healthRow, 'has Server health row');
  assert.strictEqual(healthRow.value, '1h 0m · 20 MB RAM', 'formats server health value correctly');
  console.log('  ✓ updateRows includes Server health row');
})();

// 6. dashboard.html includes -webkit- flexbox and transform rules for webOS 2 WebKit (#746)
(function testWebos2FlexboxPrefixes() {
  assert.ok(/#main\{[^}]*display:-webkit-flex/.test(html), '#main has display:-webkit-flex');
  assert.ok(/#main\{[^}]*-webkit-flex:1 1 auto/.test(html), '#main has -webkit-flex:1 1 auto');
  assert.ok(/#list\{[^}]*-webkit-flex:1 1 62%/.test(html), '#list has -webkit-flex:1 1 62%');
  // A percentage height collapses #list to 0 px on WebKit 538.2 and Chromium 53.
  assert.ok(!/#list\{[^}]*height:/.test(html), '#list has no height of its own, so it is stretched');
  assert.ok(/if \(!list\.clientHeight\) list\.style\.height = /.test(html), 'a list still at 0 px is given #main\'s height');
  assert.ok(/else if \(d\.version !== pageVersion\) return reloadPage\(\);/.test(html), 'the TV app reloads when the server version changes');
  assert.ok(/#hint\{[^}]*-webkit-flex:0 0 31%/.test(html), '#hint has -webkit-flex:0 0 31%');
  assert.ok(/#hint\{[^}]*-webkit-align-self:center/.test(html), '#hint has -webkit-align-self:center');
  assert.ok(/\.row\{[^}]*display:-webkit-flex/.test(html), '.row has display:-webkit-flex');
  assert.ok(/\.row\{[^}]*-webkit-align-items:baseline/.test(html), '.row has -webkit-align-items:baseline');
  assert.ok(/\.val\.st\{[^}]*display:-webkit-inline-flex/.test(html), '.val.st has display:-webkit-inline-flex');
  assert.ok(/#rows\{[^}]*-webkit-transition:-webkit-transform/.test(html), '#rows transitions -webkit-transform');
  assert.ok(html.indexOf('rowsEl.style.webkitTransform = rowsEl.style.transform =') !== -1, 'position() sets webkitTransform');
  console.log('  ✓ dashboard.html layout includes -webkit- flexbox and transform prefixes for webOS 2 WebKit');
})();

// 7. Promise and fetch polyfills activate when missing (webOS 2 WebKit #746)
(function testPromiseAndFetchPolyfill() {
  var xhrs = [];
  function FakeXHR() {
    this.headers = {};
    this.status = 200;
    this.responseText = '{"ok":true,"test":123}';
    xhrs.push(this);
  }
  FakeXHR.prototype.open = function (m, u) { this.method = m; this.url = u; };
  FakeXHR.prototype.setRequestHeader = function (k, v) { this.headers[k] = v; };
  FakeXHR.prototype.send = function (b) {
    this.body = b;
    if (this.onload) this.onload();
  };

  var webos2Sandbox = {
    t: function (k, d) { return d; },
    XMLHttpRequest: FakeXHR,
    TypeError: TypeError,
    Promise: undefined,
    fetch: undefined,
    document: {
      getElementById: function () { return dummyEl; },
      querySelectorAll: function () { return []; },
      addEventListener: function () {}
    },
    location: { search: '' },
    setInterval: function () {},
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    addEventListener: function () {}
  };
  webos2Sandbox.window = webos2Sandbox;

  vm.runInNewContext(loaded + '\n;' + scriptMatch[1], webos2Sandbox);
  assert.strictEqual(typeof webos2Sandbox.window.Promise, 'function', 'polyfilled window.Promise');
  assert.strictEqual(typeof webos2Sandbox.window.fetch, 'function', 'polyfilled window.fetch');

  // Verify Promise chaining and resolution
  var pResolved = false;
  var fetchResolved = false;
  var safetyTimer = setTimeout(function () {
    assert.strictEqual(pResolved, true, 'Promise chaining resolved before timeout');
    assert.strictEqual(fetchResolved, true, 'Fetch over XHR resolved before timeout');
  }, 3000);

  function checkDone() {
    if (pResolved && fetchResolved) {
      clearTimeout(safetyTimer);
      console.log('  ✓ Promise and fetch polyfills support webOS 2 WebKit without native ES6');
      console.log('ALL test-dashboard-view.js assertions passed!\n');
      process.exit(0);
    }
  }

  webos2Sandbox.window.Promise.resolve('webos2')
    .then(function (val) {
      return webos2Sandbox.window.Promise.resolve(val + '-ok');
    })
    .then(function (val) {
      assert.strictEqual(val, 'webos2-ok');
      pResolved = true;
      checkDone();
    });

  // Verify fetch over FakeXHR
  webos2Sandbox.window.fetch('/api/test')
    .then(function (res) {
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.status, 200);
      return res.json();
    })
    .then(function (data) {
      assert.deepEqual(data, { ok: true, test: 123 });
      fetchResolved = true;
      checkDone();
    });
})();
