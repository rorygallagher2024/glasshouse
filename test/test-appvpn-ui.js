/**
 * test/test-appvpn-ui.js - the Apps tab's VPN for apps: hidden without
 * GlassTunnel, each profile with its state, an app's profile chosen, and
 * GlassTunnel's page opened for new files
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-appvpn-ui.js ...');

if (parseInt(process.versions.node.split('.')[0], 10) < 8) {
  console.log('  - skipped: UI files use async/await (needs Node 8+)');
  process.exit(0);
}

var elements = {}, posted = [], replies = [], timers = 0;
function element(id) {
  if (!elements[id]) {
    elements[id] = { id: id, innerHTML: '', textContent: '', value: '', hidden: false, disabled: false,
      focus: function () {}, contains: function (x) { return x === elements[id].holds; } };
  }
  return elements[id];
}
var body = {};
var document = { addEventListener: function () {}, hidden: false, body: body, activeElement: body };
var context = vm.createContext({
  token: '', I18N: { lang: function () { return 'pl'; } }, q: element, activeTab: 'apps', confirm: function () { return true; },
  t: function (key, english, vars) { return english.replace(/\{(\w+)\}/g, function (_, name) { return vars[name]; }); },
  fetch: function (url, opts) {
    assert.strictEqual(url, '/api/appvpn?lang=pl');
    if (opts.body) posted.push(JSON.parse(opts.body));
    var r = replies.shift() || state();
    return Promise.resolve({ ok: r.ok, status: 200, json: function () { return Promise.resolve(r); } });
  },
  setInterval: function () { return ++timers; }, clearInterval: function () {},
  showErr: function () {}, document: document, window: { addEventListener: function () {} }, console: console
});
['format.js', 'apps.js', 'appvpn.js'].forEach(function (file) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui', file), 'utf8'), context, { filename: file });
});

function state(more) {
  var s = { ok: true, writable: true, rest: 'home', apps: { 'youtube.leanback.v4': 'films', gone: 'deleted' }, profiles: [
    { id: 'films', name: 'Fil<ms>', networks: [], state: 'connected', used: true, wide: true, down: 5e6, up: 2048, error: '' },
    { id: 'home', name: 'Home', networks: ['192.168.50.0/24'], state: 'ready', used: false, wide: false, down: 0, up: 0, error: 'Keys refused' }] };
  for (var k in more) s[k] = more[k];
  return s;
}
function run(code) { return vm.runInContext(code, context); }
function render(appVpn) {
  context.given = { appVpn: appVpn, installed: [{ id: 'youtube.leanback.v4', title: 'YouTube' }, { id: 'org.jellyfin.webos', title: 'Jelly<fin>' }] };
  run('appsSubView = "network"; appsData = given; renderAppVpn(given);');
}
function html(id) { return element(id).innerHTML; }

render(false);
assert.strictEqual(element('disc-appvpn').hidden, true);
assert.strictEqual(timers, 0);
console.log('  ✓ hidden, and nothing asked, without GlassTunnel');

render(true);
assert.strictEqual(timers, 1);
run('loadVpn()').then(function () {
  assert.strictEqual(element('disc-appvpn').hidden, false);
  assert.strictEqual(element('vpn-state').textContent, 'Fil<ms>: Connected');
  assert.ok(html('vpn-profiles').indexOf('Fil&lt;ms&gt;') >= 0 && html('vpn-profiles').indexOf('Fil<ms>') < 0);
  assert.ok(/All traffic · ↓ [^<]+ ↑ /.test(html('vpn-profiles')));
  assert.ok(html('vpn-profiles').indexOf('Only 192.168.50.0/24') >= 0);
  assert.ok(html('vpn-profiles').indexOf('Keys refused') >= 0);
  console.log('  ✓ each profile with its state, networks and problem, escaped');

  assert.ok(/<option value="films" selected>/.test(html('vpn-apps')));
  assert.ok(/<option value="deleted" selected>Deleted profile</.test(html('vpn-apps')));
  assert.ok(html('vpn-apps').indexOf('<option value="org.jellyfin.webos">Jelly&lt;fin&gt;') >= 0);
  assert.ok(/All other apps[^]*setAppVpn\(''[^]*<option value="home" selected>/.test(html('vpn-apps')));
  return run('setAppVpn("org.jellyfin.webos", { value: "home" })');
}).then(function () {
  assert.deepStrictEqual(posted.pop(), { action: 'app', id: 'org.jellyfin.webos', profile: 'home' });
  console.log('  ✓ apps with a VPN are listed, and another is given one');

  var before = html('vpn-apps');
  document.activeElement = element('vpn-apps').holds = { tagName: 'SELECT' };
  replies = [state({ apps: {} })];
  return run('loadVpn()').then(function () {
    assert.strictEqual(html('vpn-apps'), before);
    document.activeElement = body;
    console.log('  ✓ an open list is not drawn again');
  });
}).then(function () {
  var page = { closed: false, close: function () { page.closed = true; } };
  context.window.open = function () { return page; };
  posted = [];
  replies = [state({ url: 'http://192.0.2.5:4000/key/' })];
  return run('addVpnFiles()').then(function () {
    assert.deepStrictEqual(posted, [{ action: 'add' }]);
    assert.strictEqual(page.location, 'http://192.0.2.5:4000/key/');
    assert.strictEqual(page.closed, false);
    replies = [state({ ok: false, error: 'No network.' })];
    return run('addVpnFiles()');
  }).then(function () {
    assert.strictEqual(page.closed, true);
    assert.strictEqual(element('vpn-msg').textContent, 'No network.');
    context.window.open = function () { return null; };
    replies = [state({ url: 'http://192.0.2.5:4000/<key>/' })];
    return run('addVpnFiles()');
  }).then(function () {
    assert.ok(html('vpn-msg').indexOf('href="http://192.0.2.5:4000/&lt;key&gt;/"') >= 0);
    console.log('  ✓ files are added on GlassTunnel\'s own page, or by a link where the browser opens none');
  });
}).then(function () {
  var bad = ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'http://192.0.2.5/a b', 'http://192.0.2.5/\n', '\u0001http://192.0.2.5/', undefined];
  return bad.reduce(function (before, url) {
    return before.then(function () {
      var page = { closed: false, close: function () { page.closed = true; } };
      context.window.open = function () { return page; };
      replies = [state({ url: url })];
      return run('addVpnFiles()').then(function () {
        assert.strictEqual(page.location, undefined, 'not opened: ' + url);
        assert.strictEqual(page.closed, true);
        assert.strictEqual(element('vpn-msg').textContent, 'Action failed');
        context.window.open = function () { return null; };
        element('vpn-msg').innerHTML = '';
        replies = [state({ url: url })];
        return run('addVpnFiles()');
      }).then(function () { assert.ok(html('vpn-msg').indexOf('href') < 0, 'no link: ' + url); });
    });
  }, Promise.resolve()).then(function () { console.log('  ✓ an address that is not http or https is neither opened nor linked'); });
}).then(function () {
  replies = [state({ writable: false })];
  return run('loadVpn()');
}).then(function () {
  assert.strictEqual(element('vpn-add').disabled, true);
  assert.strictEqual((html('vpn-apps').match(/<select[^>]*disabled/g) || []).length, 5);
  console.log('  ✓ read-only respected');
  console.log('test-appvpn-ui.js: all passed');
}).catch(function (e) { console.error(e); process.exit(1); });
