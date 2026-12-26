/**
 * test/test-clock-format.js - the clocks follow the TV's own 12 or 24 hour
 * setting (lib/clock): what the caps, the update summary and the heartbeat
 * tell them, and the value written into the staged clock screen saver.
 *
 * Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
 */
var assert = require('assert');
var events = require('events');
var fs = require('fs');
var os = require('os');
var path = require('path');
var vm = require('vm');
var mockEnv = require('./mocks/mock-env');

console.log('Running test-clock-format.js ...');

// The screen saver's own paths are absolute under /var, which mockEnv takes
// over; config.json's is not, so it stays a real file.
var CFG = path.join(os.tmpdir(), 'tvweb-clock-' + process.pid + '.json');
var SAVER_DIR = '/var/lib/tvweb/screensaver';
var APP_DIR = '/usr/palm/applications/com.webos.app.screensaver';

// The source QML, on the real filesystem: it is what the staged copy is
// written from, with the placeholders filled in.
var SRC_DIR = path.join(os.tmpdir(), 'tvweb-clock-qml-' + process.pid);
var SRC = path.join(SRC_DIR, 'clock.qml');
try { fs.mkdirSync(SRC_DIR); } catch (e) {}
fs.writeFileSync(SRC,
  'Item {\n    property int level: __TVWEB_LEVEL__\n    property bool hour12: __TVWEB_CLOCK12__\n    property string tvLocale: "__TVWEB_LOCALE__"\n}\n', 'utf8');
fs.writeFileSync(CFG, JSON.stringify({ port: 8080 }), 'utf8');

var env = mockEnv.createMockEnv({
  files: (function () {
    var files = {};
    // Read through the mount point: the staged files sit in the stage
    // directory, which is bind-mounted over the app's own.
    files[path.join(APP_DIR, '.tvweb-screensaver')] = 'clock';
    files[path.join(APP_DIR, '.tvweb-brightness')] = 'dim';
    files[path.join(SAVER_DIR, 'qml', 'main.qml')] = 'staged by an earlier run';
    files[path.join(APP_DIR, 'appinfo.json')] = '{"id":"com.webos.app.screensaver","type":"qml"}';
    files['/var/lib/tvweb/screensaver-stock-type'] = 'qml';
    return files;
  })()
});

function createMockReq(url, remoteAddress) {
  var req = new events.EventEmitter();
  req.url = url;
  req.method = 'GET';
  req.headers = {};
  req.connection = { remoteAddress: remoteAddress || '127.0.0.1' };
  return req;
}

function createMockRes(cb) {
  var res = {
    statusCode: null,
    body: '',
    writeHead: function (code) { res.statusCode = code; },
    end: function (chunk) {
      if (chunk) res.body += chunk.toString();
      if (cb) cb(res);
    }
  };
  return res;
}

function capsBody() {
  var body = null;
  routes.handleRequest(createMockReq('/api/caps'), createMockRes(function (res) {
    assert.strictEqual(res.statusCode, 200);
    body = JSON.parse(res.body);
  }));
  return body;
}

var routes = require('../server/lib/routes');
var controls = require('../server/lib/controls');
var screensavers = require('../server/lib/screensavers');
var clock = require('../server/lib/clock');
require('../server/lib/say').init(path.join(__dirname, '../server/assets/i18n'));

// What getPreferences answers: { timeFormat } or null for a TV without it.
var answer = null;
var asked = 0;
// What settingsservice answers for localeInfo, or null.
var localeAnswer = null;
// And without a category, asked only when the answer above has no locale.
var localeAnswerAnyCategory = null;
var written = [];
function luna(uri, payload, cb) {
  if (uri === 'com.webos.settingsservice/getSystemSettings') {
    if (payload.category) {
      assert.deepEqual(payload, { category: 'option', keys: ['localeInfo'] });
      return cb(localeAnswer);
    }
    assert.deepEqual(payload, { keys: ['localeInfo'] });
    return cb(localeAnswerAnyCategory);
  }
  if (uri === 'com.webos.service.systemservice/getPreferences') {
    asked++;
    assert.deepEqual(payload, { keys: ['timeFormat'] });
    return cb(answer);
  }
  if (uri === 'com.webos.service.systemservice/setPreferences') {
    written.push(payload);
    if (answer && answer.returnValue === false) return cb(answer);
    answer = { returnValue: true, timeFormat: payload.timeFormat };
    return cb({ returnValue: true });
  }
  cb(null);
}
var changes = [];
clock.init({ luna: luna, onChange: function (on) { changes.push(on); } });

var config = { web: { enabled: false }, token: '', allowControl: true };
controls.init({ luna: luna, config: config });
routes.init({
  config: config,
  configFile: CFG,
  version: '0.118.0',
  clock: clock,
  telemetry: { collectStats: function (cb) { cb({ ok: true }); } },
  piccapStatus: function (cb) { cb(null); },
  fromHomebrewChannel: function () { return false; },
  updater: { updateSummary: function () { return { ok: true, writable: true }; } },
  privacy: { tvUpdatesBlocked: function () { return false; } },
  home: {
    barOpened: function () { return false; },
    catalogueReply: function (cb) { cb({ ok: true, rev: 'r1' }); }
  }
});

function jsonBody(url) {
  var body = null;
  routes.handleRequest(createMockReq(url), createMockRes(function (res) {
    assert.strictEqual(res.statusCode, 200);
    body = JSON.parse(res.body);
  }));
  return body;
}

function statsBody() {
  var body = null;
  routes.handleRequest(createMockReq('/api/stats'), createMockRes(function (res) {
    assert.strictEqual(res.statusCode, 200);
    body = JSON.parse(res.body);
  }));
  return body;
}

// 1. A TV that gives no setting keeps 24-hour time.
(function testNoSetting() {
  answer = null;
  clock.refresh();
  assert.strictEqual(clock.hour12(), false);
  assert.strictEqual(routes.updateSummary().clockHour12, false);
  assert.strictEqual(capsBody().clockHour12, false);
  assert.deepEqual(changes, [], 'no answer is not a change');
  console.log('  ✓ a TV that gives no setting keeps 24-hour time');
})();

// 2. HH12 and HH24, as webOS 7 gives them (#934), reach every reader.
(function testTvSetting() {
  answer = { returnValue: true, timeFormat: 'HH12' };
  clock.refresh();
  assert.strictEqual(clock.hour12(), true);
  assert.strictEqual(capsBody().clockHour12, true, 'the dashboard\'s clock');
  assert.strictEqual(routes.updateSummary().clockHour12, true);
  assert.deepEqual(changes, [true], 'the change is announced once');
  clock.refresh();
  assert.deepEqual(changes, [true], 'the same answer again is no change');
  answer = { returnValue: true, timeFormat: 'HH24' };
  clock.refresh();
  assert.strictEqual(capsBody().clockHour12, false);
  assert.deepEqual(changes, [true, false]);
  console.log('  ✓ the TV\'s HH12 or HH24 reaches the caps and the summary, and a change is announced');
})();

// 3. hour12() answers at once, and asks the TV again once a minute has gone.
(function testStale() {
  var before = asked, realNow = Date.now;
  clock.hour12();
  assert.strictEqual(asked, before, 'a fresh answer is not asked again');
  Date.now = function () { return realNow() + 61000; };
  try { clock.hour12(); } finally { Date.now = realNow; }
  assert.strictEqual(asked, before + 1, 'a stale one is');
  console.log('  ✓ the setting is read again at most once a minute');
})();

// 4. The staged screen saver has the TV's hour cycle written into its QML.
(function testStagedScreensaver() {
  env.install();
  screensavers.init({
    luna: null,
    assetPath: function (qml) { return qml === 'screensavers/clock.qml' ? SRC : null; },
    config: config,
    hour12: clock.hour12,
    qtLocale: clock.qtLocale
  });
  answer = { returnValue: true, timeFormat: 'HH12' };
  clock.refresh();
  screensavers.restageScreensaver();
  var staged = env.files[path.join(SAVER_DIR, 'qml', 'main.qml')];
  assert.ok(staged.indexOf('property bool hour12: true') !== -1, staged);
  assert.ok(staged.indexOf('__TVWEB_') === -1, 'every placeholder is filled in');
  assert.ok(staged.indexOf('property int level: 0') !== -1, 'the level still goes in');
  answer = { returnValue: true, timeFormat: 'HH24' };
  clock.refresh();
  screensavers.restageScreensaver();
  staged = env.files[path.join(SAVER_DIR, 'qml', 'main.qml')];
  assert.ok(staged.indexOf('property bool hour12: false') !== -1, staged);
  assert.ok(staged.indexOf('property string tvLocale: ""') !== -1, 'no language before the TV has said');
  localeAnswer = { returnValue: true, settings: { localeInfo: { locales: { UI: 'sv-SE', TV: 'sv-SE' } } } };
  changes = [];
  clock.refresh();
  assert.strictEqual(clock.qtLocale(), 'sv_SE', 'as Qt names it');
  assert.strictEqual(changes.length, 1, 'a new language is announced, to restage the saver');
  screensavers.restageScreensaver();
  staged = env.files[path.join(SAVER_DIR, 'qml', 'main.qml')];
  assert.ok(staged.indexOf('property string tvLocale: "sv_SE"') !== -1, staged);
  clock.refresh();
  assert.strictEqual(changes.length, 1, 'the same language again is no change');
  localeAnswer = { returnValue: true, settings: { localeInfo: { locales: { UI: 'not a locale!' } } } };
  clock.refresh();
  assert.strictEqual(clock.qtLocale(), 'sv_SE', 'a malformed answer keeps the last');
  localeAnswer = { returnValue: true, settings: {} };
  localeAnswerAnyCategory = { returnValue: true, settings: { localeInfo: { locales: { UI: 'de-DE' } } } };
  clock.refresh();
  assert.strictEqual(clock.qtLocale(), 'de_DE', 'asked again without a category');
  env.restore();
  console.log('  ✓ the staged screen saver is written with the TV\'s hour cycle and menu language, asked for with or without a category');
})();

// 5. The Advanced tab's clockHour12 control writes HH12 or HH24 through systemservice.
(function testSetClockHour12() {
  changes = [];
  written = [];
  var res = null;
  controls.doControl('clockHour12', 'on', function (r) { res = r; });
  assert.deepEqual(res, { ok: true, clockHour12: true });
  assert.deepEqual(written, [{ timeFormat: 'HH12' }]);
  assert.strictEqual(clock.hour12(), true);
  assert.strictEqual(capsBody().clockHour12, true);
  assert.strictEqual(statsBody().clockHour12, true);
  assert.strictEqual(routes.updateSummary().clockHour12, true);
  assert.strictEqual(jsonBody('/api/home/bar-open').clockHour12, true);
  assert.strictEqual(jsonBody('/api/home/catalogue').clockHour12, true);
  assert.deepEqual(changes, [true]);

  controls.doControl('clockHour12', 'off', function (r) { res = r; });
  assert.deepEqual(res, { ok: true, clockHour12: false });
  assert.deepEqual(written, [{ timeFormat: 'HH12' }, { timeFormat: 'HH24' }]);
  assert.strictEqual(clock.hour12(), false);
  assert.strictEqual(statsBody().clockHour12, false);
  assert.strictEqual(jsonBody('/api/home/bar-open').clockHour12, false);
  assert.strictEqual(jsonBody('/api/home/catalogue').clockHour12, false);
  assert.deepEqual(changes, [true, false]);
  console.log('  ✓ clockHour12 sets HH12 or HH24 in systemservice and updates every reader');
})();

// The language chosen on the TV app takes the place of the TV's own (#1717).
(function testTvLanguage() {
  var res = null, count = changes.length, saved = [];
  controls.init({ luna: luna, config: config, writeSettings: function (patch, cb) { saved.push(patch); cb(null); } });
  assert.strictEqual(clock.qtLocale(), 'de_DE');
  controls.doControl('tvLanguage', 'sv', function (r) { res = r; });
  assert.deepEqual(res, { ok: true });
  assert.strictEqual(clock.qtLocale(), 'sv');
  assert.strictEqual(changes.length, count + 1, 'announced, to restage the saver');
  controls.doControl('tvLanguage', 'pt-br', function (r) { res = r; });
  assert.strictEqual(clock.qtLocale(), 'pt_BR');
  controls.doControl('tvLanguage', 'en', function (r) { res = r; });
  assert.strictEqual(clock.qtLocale(), 'en_GB');
  controls.doControl('tvLanguage', 'de', function (r) { res = r; });
  assert.strictEqual(clock.qtLocale(), 'de_DE', 'the TV\'s own region where it speaks the same language');
  ['xx', '../en', 'EN', null, 5].forEach(function (bad) {
    controls.doControl('tvLanguage', bad, function (r) { res = r; });
    assert.strictEqual(res.ok, false, String(bad));
  });
  assert.strictEqual(clock.language(), 'de', 'a refused one changes nothing');
  controls.doControl('tvLanguage', '', function (r) { res = r; });
  assert.deepEqual(res, { ok: true });
  assert.strictEqual(clock.language(), '');
  assert.deepEqual(saved.map(function (p) { return p.tvLanguage; }), ['sv', 'pt-br', 'en', 'de', '']);
  assert.strictEqual(clock.qtLocale(), 'de_DE', 'back to the TV\'s own');
  console.log('  ✓ a language chosen on the TV app is used in place of the TV\'s');
})();

// 6. Glasshouse Bar draws 12-hour or 24-hour time from /api/home/bar-open and /api/home/catalogue (#1855).
(function testHomebarClock() {
  var html = fs.readFileSync(path.join(__dirname, '../server/assets/homebar-app/index.html'), 'utf8');
  var scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(scriptMatch, 'homebar-app script found');
  function runBar(hour12, hour, minute) {
    var clockEl = { textContent: '', style: {} };
    var els = {
      clock: clockEl,
      backdrop: { className: '' },
      bar: { className: '', style: {} },
      caption: { style: {} },
      row: { innerHTML: '', style: {}, children: [], addEventListener: function () {}, querySelector: function () { return null; }, querySelectorAll: function () { return []; } },
      title: { textContent: '' }
    };
    function FakeDate() {}
    FakeDate.now = function () { return 1000; };
    FakeDate.prototype.getHours = function () { return hour; };
    FakeDate.prototype.getMinutes = function () { return minute; };
    function FakeXhr() {}
    FakeXhr.prototype.open = function (m, url) { this.url = url; };
    FakeXhr.prototype.send = function () {
      var x = this;
      x.status = 200;
      if (x.url.indexOf('/api/home/bar-open') !== -1) x.responseText = JSON.stringify({ ok: true, lgHomeUnder: false, clockHour12: hour12 });
      else if (x.url.indexOf('/api/home/catalogue') !== -1) x.responseText = JSON.stringify({ ok: true, clockHour12: hour12, apps: [{ id: 'a', title: 'App' }], inputs: [], layout: {} });
      else if (x.url.indexOf('/api/home/now') !== -1) x.responseText = JSON.stringify({ ok: true, kind: 'app' });
      else x.responseText = '{}';
      if (x.onload) x.onload();
    };
    var store = {};
    var sandbox = {
      Date: FakeDate,
      JSON: JSON,
      Math: Math,
      location: { protocol: 'http:' },
      localStorage: {
        getItem: function (k) { return store[k] || null; },
        setItem: function (k, v) { store[k] = String(v); }
      },
      document: {
        hidden: false,
        documentElement: { classList: { toggle: function () {}, contains: function () { return false; } } },
        body: { className: '' },
        head: { appendChild: function (el) { if (el.onload) el.onload(); } },
        createElement: function () { return {}; },
        getElementById: function (id) { return els[id] || { className: '', style: {}, textContent: '', addEventListener: function () {} }; },
        addEventListener: function () {}
      },
      XMLHttpRequest: FakeXhr,
      setTimeout: function () { return 1; },
      clearTimeout: function () {},
      setInterval: function () { return 1; },
      clearInterval: function () {}
    };
    sandbox.window = sandbox;
    sandbox.window.glasshouseDevIcon = function () { return ''; };
    vm.runInNewContext(scriptMatch[1], sandbox);
    return clockEl.textContent;
  }
  assert.strictEqual(runBar(true, 14, 5), '2:05 PM', '12-hour PM in Glasshouse Bar');
  assert.strictEqual(runBar(true, 0, 7), '12:07 AM', '12-hour midnight in Glasshouse Bar');
  assert.strictEqual(runBar(false, 14, 5), '14:05', '24-hour time in Glasshouse Bar');
  console.log('  ✓ Glasshouse Bar formats 12-hour and 24-hour time from the server setting (#1855)');
})();

try { fs.unlinkSync(CFG); } catch (e) {}
try { fs.unlinkSync(SRC); } catch (e) {}
try { fs.rmdirSync(SRC_DIR); } catch (e) {}

console.log('ALL test-clock-format.js assertions passed!');
