/* Screenshot tiles use the translated choice title, including their accessible label. */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
try { vm.runInNewContext('(async function () {})'); }
catch (e) { console.log('test-remotekeys-ui.js skipped: browser JavaScript needs Node 8+'); process.exit(0); }
var source = fs.readFileSync(path.join(__dirname, '../server/assets/ui/apps.js'), 'utf8');
source = source.slice(source.indexOf('const RK_GROUPS'), source.indexOf('// Opens a key\'s picker'));
var nodes = {}, document = { activeElement: {} };
function node(id) {
  return nodes[id] || (nodes[id] = { contains: function () { return false; } });
}
var context = vm.createContext({
  q: node, document: document, renderInputs: function () {},
  api: function (url) { return url; },
  t: function (key, english, vars) { return english.replace(/\{(\w+)\}/g, function (_, name) { return vars[name]; }); }
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/format.js'), 'utf8'), context);
vm.runInContext(source, context);
var captureId = 'capture:DISPLAY:1920x1080';
var key = { key: 'netflix', title: 'Netflix', action: 'open', id: captureId,
  opens: 'Screenshot · Full screen · 1920×1080' };
context.appsData = { writable: true, remoteKeys: {
  keys: [key], choices: [{ id: captureId, kind: 'capture', title: 'Captura <pantalla> · 1920×1080' }]
} };
context.renderRemoteKeys(context.appsData);
var html = node('apps-rk-list').innerHTML;
assert.ok(html.indexOf('aria-label="Netflix key: Captura &lt;pantalla&gt; · 1920×1080"') >= 0);
assert.ok(html.indexOf('<span class="rk-does">Captura &lt;pantalla&gt; · 1920×1080</span>') >= 0);
assert.ok(html.indexOf('Screenshot · Full screen') < 0);
assert.strictEqual(key.opens, 'Screenshot · Full screen · 1920×1080', 'rendering leaves the API response intact');

// A key set to an add-on's action shows the action's label in the page's language.
var full = fs.readFileSync(path.join(__dirname, '../server/assets/ui/apps.js'), 'utf8');
var from = full.indexOf('function rkAddonTitle');
vm.runInContext(full.slice(from, full.indexOf('function rkChoiceIcon', from)), context);
context.I18N = { lang: function () { return 'fr'; } };
context.rkChoiceIcon = function () { return ''; };
var addonId = 'addon:weather:compact';
context.appsData = { writable: true, remoteKeys: {
  keys: [{ key: 'red', title: 'Red', action: 'open', id: addonId, opens: 'Weather: Compact view' }],
  choices: [{ id: addonId, kind: 'addon', title: 'Weather: Compact view', addonTitle: 'Weather', app: 'com.tvweb.addon.weather',
    label: { en: 'Compact view', fr: 'Vue compacte' } }]
} };
context.renderRemoteKeys(context.appsData);
html = node('apps-rk-list').innerHTML;
assert.ok(html.indexOf('aria-label="Red key: Opens Weather: Vue compacte"') >= 0, html);
assert.ok(html.indexOf('Weather: Vue compacte</span>') >= 0);

// Quick Access hides when folding for a remote without number keys and 0 slots set (#2164).
context.qaData = { keys: [{ key: 1, id: '' }, { key: 2, id: '' }] };
context.foldQuickAccess({ folding: true, selected: [{ id: 'mr25ga', numberKeys: false }] });
assert.strictEqual(node('disc-quickaccess').hidden, true);
context.foldQuickAccess({ folding: false, selected: [{ id: 'mr25ga', numberKeys: false }] });
assert.strictEqual(node('disc-quickaccess').hidden, false);
context.qaData = { keys: [{ key: 1, id: 'netflix' }] };
context.foldQuickAccess({ folding: true, selected: [{ id: 'mr25ga', numberKeys: false }] });
assert.strictEqual(node('disc-quickaccess').hidden, false);
assert.strictEqual(node('disc-quickaccess').open, false);

// Dim the picture while muted: under Volume display, and on its own where a TV has none (webOS 4 and 11).
function muteDimHtml(rk) {
  rk.keys = [];
  rk.choices = [];
  context.renderRemoteKeys({ writable: true, remoteKeys: rk });
  return node('apps-rk-list').innerHTML;
}
html = muteDimHtml({ muteDim: false, volumeStyleOffered: true, volumeStyle: 'lg' });
assert.ok(html.indexOf('id="apps-rk-mute-dim"') > html.indexOf('id="apps-rk-volume-style"'), html);
assert.ok(/id="apps-rk-mute-dim" data-on="" onclick="rkSetMuteDim\(this\)"[^>]*>Off</.test(html), html);
html = muteDimHtml({ muteDim: true, volumeStyleOffered: false });
assert.ok(html.indexOf('apps-rk-volume-style') < 0);
assert.ok(/id="apps-rk-mute-dim" data-on="1"[^>]*>On</.test(html), html);

from = full.indexOf('async function rkSetMuteDim');
vm.runInContext(full.slice(from, full.indexOf('function toggleRemoteOnly', from)), context);
var sent = [], reads = 0;
context.sendCommand = function (action, value) { sent.push([action, value]); return Promise.resolve(); };
context.refreshRemoteKeys = function () { reads++; return Promise.resolve(); };
context.rkSetMuteDim({ dataset: { on: '' } }).then(function () {
  return context.rkSetMuteDim({ dataset: { on: '1' } });
}).then(function () {
  assert.deepEqual(sent, [['muteDim', 'on'], ['muteDim', 'off']]);
  assert.strictEqual(reads, 2, 'the tab reads the setting again');
  console.log('test-remotekeys-ui.js passed');
}).catch(function (e) { console.error(e); process.exit(1); });
