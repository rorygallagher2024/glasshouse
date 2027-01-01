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
  return nodes[id] || (nodes[id] = { contains: function () { return false; }, querySelector: function () { return null; } });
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
assert.ok(html.indexOf('aria-label="Netflix key, Press: Captura &lt;pantalla&gt; · 1920×1080"') >= 0);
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
assert.ok(html.indexOf('aria-label="Red key, Press: Opens Weather: Vue compacte"') >= 0, html);
assert.ok(html.indexOf('Weather: Vue compacte</span>') >= 0);

// The number pad: a press and a hold for each number, Quick Access's hold gone once the press is set.
context.qaChoiceKind = function () { return 'app'; };
function pad(keys, qa, remotes) {
  context.renderRemoteKeys({ writable: true, quickAccess: qa, remoteKeys: { keys: keys, choices: [], remotes: remotes } });
  return node('apps-rk-list').innerHTML;
}
function press(n, set) { return { key: 'num' + n, title: String(n), numberKey: true, action: set ? 'nothing' : 'lg', id: '', opens: '' }; }
var holds = { choices: [], keys: [{ key: 1, id: 'netflix', title: 'Netflix', installed: true, changed: true }, { key: 2, id: '', title: '', installed: true }] };
html = pad([press(1), press(2, true)], holds);
assert.ok(html.indexOf('aria-label="1 key, Press: Default"') >= 0, html);
assert.ok(/data-key="hold:1"[^>]*aria-label="1 key, Hold: Netflix"/.test(html.replace(/\s+/g, ' ')), html);
assert.ok(html.indexOf('data-key="hold:2"') < 0 && html.indexOf('data-key="held:num2"') < 0, html);
assert.strictEqual(node('apps-rk-summary').textContent, '2 changed', 'presses and holds are counted together');
// Where the TV tells a hold apart, a number whose press is set has one of its own.
var held = press(2, true);
held.hold = { id: 'youtube', opens: 'YouTube' };
html = pad([press(1), held], holds);
assert.ok(/data-key="held:num2"[^>]*aria-label="2 key, Hold: Opens YouTube"/.test(html.replace(/\s+/g, ' ')), html);
assert.strictEqual(node('apps-rk-summary').textContent, '3 changed');
// The navigation preset lists matching choices too, and a hold for an app or LG's Quick Access.
var previous = { num4: { press: '', hold: '' }, num5: { press: 'media:ok', hold: '' }, num6: { press: 'netflix', hold: 'media:pause' } };
var navigation = { numberPad: { on: false, assigned: previous },
  keys: [press(1), press(2), press(4, true), press(5, true), press(6, true), press(8)],
  choices: [{ id: 'media:ok', title: 'OK' }, { id: 'netflix', title: 'Netflix' }, { id: 'media:pause', title: 'Pause' }]
};
var quick = { choices: [], keys: [{ key: 2, id: 'youtube', title: 'YouTube' }] };
context.renderRemoteKeys({ writable: true, quickAccess: quick, remoteKeys: navigation });
html = node('apps-rk-list').innerHTML;
assert.ok(/Number keys[\s\S]*Use number keys for navigation[\s\S]*rk-grid rk-pad/.test(html));
var prompt = '', changed;
context.confirm = function (message) { prompt = message; return false; };
context.closeRemoteKeyPicker = function () {};
context.rkSetOption = function (body) { changed = body; };
var toggle = { classList: { add: function () {}, remove: function () {} } };
context.rkToggleNavigation(toggle);
assert.strictEqual(changed, undefined, 'cancel changes nothing');
assert.deepEqual(prompt.split('\n').slice(2), ['2 key, Hold: YouTube', '4 key, Press: Does nothing', '5 key, Press: OK',
  '6 key, Press: Netflix', '6 key, Hold: Pause']);
context.confirm = function () { return true; };
context.rkToggleNavigation(toggle);
assert.deepEqual(changed, { numberPad: true, confirmed: {
  num2: { quickAccess: 'youtube', channel: '' }, num4: previous.num4, num5: previous.num5, num6: previous.num6
} });
navigation.numberPad = { on: true, assigned: {} };
context.renderRemoteKeys({ writable: true, remoteKeys: navigation });
html = node('apps-rk-list').innerHTML;
assert.ok(/data-key="num5"[^>]*disabled/.test(html) && !/data-key="num1"[^>]*disabled/.test(html));
assert.ok(/rk-pad"[\s\S]*data-num="2"[\s\S]*data-num="5"/.test(html), 'the keys it took stay on the pad, though changed');
context.confirm = function () { throw new Error('disabling does not replace any choices'); };
context.rkToggleNavigation(toggle);
assert.deepEqual(changed, { numberPad: false });
context.renderRemoteKeys({ writable: false, remoteKeys: navigation });
assert.ok(/disabled onclick="rkToggleNavigation/.test(node('apps-rk-list').innerHTML));

// Any button: a row for its press and one for its hold, LG's own while the press is, none once it is changed.
function button(action, holdId) {
  return { key: 'netflix', title: 'Netflix', action: action, id: '', opens: '', hold: { id: holdId || '', opens: holdId || '' } };
}
assert.ok(pad([button('lg')], null).indexOf('aria-label="Netflix key, Hold: Default"') >= 0);
assert.ok(pad([button('nothing')], null).indexOf('aria-label="Netflix key, Hold: None"') >= 0);
html = pad([{ key: 'netflix', title: 'Netflix', action: 'lg' }], null);
assert.ok(html.indexOf('data-key="netflix"') >= 0 && html.indexOf('Hold') < 0, 'no hold, and no row for one');
// A button of another remote stays in sight once its hold is set.
var away = button('lg', 'youtube');
away.offRemote = true;
assert.ok(pad([away], null, { mode: 'auto', folding: true, selected: [] }).indexOf('data-key="held:netflix"') >= 0);
// Quick Access on a TV whose keys cannot be set.
context.renderRemoteKeys({ writable: true, quickAccess: holds, remoteKeys: null });
assert.strictEqual(node('disc-remotekeys').hidden, false);
assert.ok(node('apps-rk-list').innerHTML.indexOf('data-key="hold:2"') >= 0);
context.renderRemoteKeys({ writable: true, quickAccess: null, remoteKeys: null });
assert.strictEqual(node('disc-remotekeys').hidden, true);
// Folded for a remote without number keys (#2164): only a number that has been set shows.
var noNumbers = { mode: 'auto', folding: true, selected: [{ id: 'mr25ga', numberKeys: false }] };
html = pad([], holds, noNumbers);
assert.ok(html.indexOf('data-key="hold:1"') >= 0 && html.indexOf('data-key="hold:2"') < 0, html);
assert.ok(pad([], { choices: [], keys: [{ key: 9, id: 'help', title: 'Help', installed: true, lgDefault: true }] }, noNumbers).indexOf('rk-box') < 0,
  'one LG set itself does not count');
assert.ok(pad([], holds, { mode: 'all', folding: false, selected: [] }).indexOf('data-key="hold:2"') >= 0);
// Remotes print only three dots on this button.
assert.ok(pad([{ key: 'screenremote', title: '\u2026', action: 'lg' }], null).indexOf('\u2026 (More actions)') >= 0);
// Off-remote buttons sold elsewhere stay hidden while folding, and come back when off, unknown or changed.
function huluKey(action, offRemote, holdId) {
  var k = { key: 'hulu', title: 'Hulu', action: action, id: '', opens: '', elsewhere: true };
  if (offRemote) k.offRemote = true;
  if (holdId !== undefined) k.hold = { id: holdId, opens: holdId };
  return k;
}
context.rkStartOver();
html = pad([huluKey('lg', true)], null, { mode: 'auto', folding: true, selected: [] });
assert.ok(html.indexOf('Buttons on remotes sold elsewhere') < 0 && html.indexOf('data-key="hulu"') < 0, html);
context.rkStartOver();
html = pad([huluKey('lg', true)], null, { mode: 'all', folding: false, selected: [] });
assert.ok(html.indexOf('Buttons on remotes sold elsewhere (1)') >= 0 && html.indexOf('data-key="hulu"') >= 0, html);
assert.ok(html.indexOf('Buttons on other remotes') < 0, html);
context.rkStartOver();
html = pad([huluKey('lg', false)], null, { mode: 'auto', folding: false, selected: [] });
assert.ok(html.indexOf('Buttons on remotes sold elsewhere (1)') >= 0 && html.indexOf('data-key="hulu"') >= 0, html);
context.rkStartOver();
html = pad([huluKey('nothing', true)], null, { mode: 'auto', folding: true, selected: [] });
assert.ok(html.indexOf('data-key="hulu"') >= 0 && html.indexOf('Buttons on remotes sold elsewhere') < 0, html);
context.rkStartOver();
html = pad([huluKey('lg', true, '')], null, { mode: 'auto', folding: true, selected: [] });
assert.ok(html.indexOf('data-key="hulu"') < 0, html);
html = pad([huluKey('lg', true, 'youtube')], null, { mode: 'auto', folding: true, selected: [] });
assert.ok(html.indexOf('data-key="held:hulu"') >= 0 && html.indexOf('Buttons on remotes sold elsewhere') < 0, html);

// The Audio tab's volume rows, and the volume's look on the Appearance tab. Dimming while muted is on its own where a TV shows no sound system's volume.
var audio = fs.readFileSync(path.join(__dirname, '../server/assets/ui/audio.js'), 'utf8');
vm.runInContext(audio.slice(audio.indexOf('async function loadAudioVolume'), audio.indexOf('// The audio path leads the tab')), context);
function volumeHtml(d) {
  d.writable = true;
  context.renderAudioVolume(d);
  return node('audio-volume-rows').innerHTML;
}
function looks() { return node('appearance-volume').innerHTML; }
html = volumeHtml({ muteDim: false, volumeStyleOffered: true, volumeStyle: 'lg', speakerBarOffered: true });
assert.ok(html.indexOf('saveAudioMuteDim') > html.indexOf('speakerVolumeBar'), html);
assert.ok(html.indexOf('volumeStyle') < 0, 'the look is not on the Audio tab');
assert.ok(looks().indexOf('id="appearance-volume-style"') >= 0, looks());
assert.ok(looks().indexOf('volumeHdrDim') < 0, 'no dimming in HDR for LG\'s own bar');
assert.strictEqual(node('audio-volume-head').textContent, 'Volume display');
volumeHtml({ muteDim: false, volumeStyleOffered: true, volumeStyle: 'dial' });
assert.ok(looks().indexOf('volumeHdrDim') >= 0, looks());
// webOS 11: LG's own bar or a look for the TV speakers, whatever a sound system is set to.
function chosen() { return (/value="([^"]+)" selected/.exec(looks()) || [])[1]; }
volumeHtml({ muteDim: false, speakerBarOffered: false, overlayStyleOffered: true, overlayStyle: 'vertical', tvVolumeBar: false });
assert.ok(looks().indexOf('id="appearance-overlay-style"') >= 0, looks());
assert.strictEqual(chosen(), 'lg', 'LG\'s own unless another is chosen');
assert.ok(looks().indexOf('HDMI ARC') < 0, 'nothing said of a sound system that is not followed');
volumeHtml({ muteDim: false, speakerBarOffered: true, overlayStyleOffered: true, overlayStyle: 'dial', tvVolumeBar: true });
assert.strictEqual(chosen(), 'dial');
// Chosen before the TV speakers could have it: theirs stays LG's, and the sound system's look is named.
html = volumeHtml({ muteDim: false, speakerBarOffered: true, overlayStyleOffered: true, overlayStyle: 'dial-corner', speakerVolumeBar: true, tvVolumeBar: false });
assert.strictEqual(chosen(), 'lg');
assert.ok(looks().indexOf('Sound system over HDMI ARC: Dial, bottom right.') >= 0, looks());
assert.ok(html.indexOf('tvVolumeBar') < 0, 'one place for it');
var sent = [], saveVolume = context.saveAudioVolume;
context.saveAudioVolume = function (body) { sent.push(JSON.parse(JSON.stringify(body))); };
context.saveOverlayLook({ value: 'dial' });
context.saveOverlayLook({ value: 'lg' });
context.saveAudioVolume = saveVolume;
assert.deepEqual(sent, [{ overlayStyle: 'dial', tvVolumeBar: true }, { tvVolumeBar: false }], 'LG\'s own keeps the look for a sound system');
html = volumeHtml({ muteDim: true, volumeStyleOffered: false });
assert.strictEqual(looks(), '');
assert.ok(/data-on="1" onclick="saveAudioMuteDim\(this\)"[^>]*>On</.test(html), html);
assert.strictEqual(node('audio-volume-head').textContent, 'While muted');
assert.strictEqual(node('audio-volume').hidden, false);

var sent = [], reads = 0;
context.sendCommand = function (action, value) { sent.push([action, value]); return Promise.resolve(); };
context.loadAudioVolume = function () { reads++; return Promise.resolve(); };
context.saveAudioMuteDim({ dataset: { on: '' } }).then(function () {
  return context.saveAudioMuteDim({ dataset: { on: '1' } });
}).then(function () {
  assert.deepEqual(sent, [['muteDim', 'on'], ['muteDim', 'off']]);
  assert.strictEqual(reads, 2, 'the tab reads the setting again');
  console.log('test-remotekeys-ui.js passed');
}).catch(function (e) { console.error(e); process.exit(1); });

// The Pointer rows: each its title and text only, however many there are.
var lgs = fs.readFileSync(path.join(__dirname, '../server/assets/ui/lgsettings.js'), 'utf8');
vm.runInContext(lgs.slice(lgs.indexOf('function lgsRow('), lgs.indexOf('// Why a setting is greyed out')) +
  lgs.slice(lgs.indexOf('async function loadRemotePointer'), lgs.indexOf('// The Advanced tab\'s HDMI inputs')), context);
context.lgsControl = function () { return ''; };
context.token = '';
var pointerRows = ['pointerSpeed', 'pointerSize', 'pointerShape'].map(function (id) {
  return { id: id, section: 'pointer', type: 'choice', title: id, desc: 'About ' + id };
});
context.fetch = function () {
  return Promise.resolve({ json: function () { return Promise.resolve({ ok: true, rows: pointerRows }); } });
};
context.loadRemotePointer().then(function () {
  var out = node('remote-lgs-pointer').innerHTML;
  assert.ok(out.indexOf('About pointerShape') >= 0, out);
  assert.ok(out.indexOf('undefined') < 0 && out.indexOf('-note"') < 0, out);
}).catch(function (e) { console.error(e); process.exit(1); });
