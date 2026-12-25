/**
 * test/test-saver-preview-page.js - A screen saver's preview page is served
 * sandboxed, with the kinds of file a page loads and nothing else, and a saver on the TV can
 * ask for its settings as they are now
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var path = require('path');
var env = require('./mocks/mock-env').createMockEnv({ files: {} });
env.install();

var routes = require('../server/lib/routes');
var screensavers = require('../server/lib/screensavers');

console.log('Running test-saver-preview-page.js ...');

screensavers.init({
  luna: env.mockLuna,
  config: { port: 8080, allowControl: true, token: 'tok' },
  qtLocale: function () { return 'fi_FI'; },
  saverRoots: [{ dir: path.join(__dirname, 'fixtures', 'savers-settings'), builtin: false },
               { dir: path.join(__dirname, 'fixtures', 'savers-builtin'), builtin: true }]
});
routes.init({ config: { allowControl: true, token: 'tok', web: { enabled: true } }, configFile: '/var/lib/tvweb/config.json', screensavers: screensavers });

function get(url, cb, from) {
  var res = {
    setHeader: function () {},
    writeHead: function (code, headers) { res.code = code; res.headers = headers; },
    end: function (body) { cb(res.code, res.headers, String(body || '')); }
  };
  routes.handleRequest({ method: 'GET', url: url, headers: { host: 'tv:8080' }, connection: { remoteAddress: from || '192.0.2.7', localAddress: from || '192.0.2.8' } }, res);
}
function finish(e) {
  env.restore();
  if (e) { console.error(e.stack); process.exit(1); }
  console.log('ALL test-saver-preview-page.js assertions passed!\n');
}

var dial = screensavers.screensaverList().modes.filter(function (m) { return m.id === 'user-dial'; })[0];
assert.deepEqual(dial.previewPage, { url: '/saver-preview/user-dial/preview.html', locale: 'fi_FI', clock12: false });

get('/saver-preview/user-dial/preview.html', function (code, headers, body) {
  try {
    assert.strictEqual(code, 200);
    assert.ok(body.indexOf('postMessage') !== -1);
    var policy = headers['Content-Security-Policy'];
    assert.ok(/^sandbox allow-scripts; default-src 'none';/.test(policy), policy);
    assert.ok(policy.indexOf('allow-same-origin') === -1 && policy.indexOf('connect-src') === -1, policy);
    console.log('  ✓ the page is served in a sandbox that may connect to nothing');
  } catch (e) { return finish(e); }
  var refused = ['user-dial/main.qml', 'user-dial/saver.json', 'user-dial/missing.png', 'user-dial/', 'user-dial/../dial/preview.html',
    'user-dial/%2e%2e/dial/preview.html', 'user-dial/..%2fdial%2fpreview.html', 'chooser/main.qml', 'nobody/preview.html'];
  (function next() {
    var rel = refused.shift();
    if (!rel) {
      console.log('  ✓ QML, saver.json, other screen savers and paths out of the folder are refused');
      return asks();
    }
    get('/saver-preview/' + rel, function (c) {
      try { assert.notStrictEqual(c, 200, rel); } catch (e) { return finish(e); }
      next();
    });
  })();
});

function asks() {
  var url = '/api/screensaver/choice?saver=';
  get(url + 'user-dial', function (code, headers, body) {
    try {
      assert.strictEqual(code, 200);
      assert.deepEqual(JSON.parse(body), { ok: true, choice: 'dial=gold' });
    } catch (e) { return finish(e); }
    get(url + 'chooser', function (c) {
      try { assert.strictEqual(c, 404); } catch (e) { return finish(e); }
      get(url + 'user-dial', function (c2) {
        try {
          assert.strictEqual(c2, 401);
          console.log('  ✓ a saver on the TV is told its settings, and another device needs the token');
        } catch (e) { return finish(e); }
        finish();
      });
    }, '127.0.0.1');
  }, '127.0.0.1');
}
