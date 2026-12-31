/**
 * test/test-saver-manifests.js - Screen savers read from folders with a saver.json
 */

var assert = require('assert');
var path = require('path');
var mockEnv = require('./mocks/mock-env');

var APP = '/usr/palm/applications/com.webos.app.screensaver';
var STAGE = '/var/lib/tvweb/screensaver';
var BUILTIN = path.join(__dirname, '..', 'server', 'assets', 'screensavers');
var USER = path.join(__dirname, 'fixtures', 'savers');

var env = mockEnv.createMockEnv({ files: {} });
env.install();

var say = require('../server/lib/say');
var screensavers = require('../server/lib/screensavers');

console.log('Running test-saver-manifests.js ...');

screensavers.init({
  luna: env.mockLuna,
  config: { port: 8080, allowControl: true },
  saverRoots: [{ dir: BUILTIN, builtin: true }, { dir: USER, builtin: false }]
});

function byId(list, id) { return list.filter(function (m) { return m.id === id; })[0]; }

// 1. Glasshouse's own come first, in their order, then the TV's own by name
(function testOrder() {
  var ids = screensavers.catalog().map(function (e) { return e.id; });
  assert.strictEqual(ids[0], 'stock');
  assert.strictEqual(ids[1], 'clock');
  assert.strictEqual(ids[ids.length - 1].indexOf('user-'), 0, 'added ones come last');
  assert.ok(ids.indexOf('vitals') < ids.indexOf('user-mine'));
  assert.strictEqual(ids.indexOf('Bad_Name'), -1);
  assert.strictEqual(ids.indexOf('user-.hidden'), -1, 'a hidden folder is left out');
  console.log('  ✓ Glasshouse\'s own come first in their order, then the TV\'s own');
})();

// 2. A folder's name is its id; an added one's starts user-, so none clash
(function testIds() {
  var list = screensavers.catalog();
  assert.strictEqual(byId(list, 'clock').label, 'Clock');
  assert.strictEqual(byId(list, 'user-clock').label, 'My clock');
  assert.strictEqual(byId(list, 'user-mine').builtin, false);
  assert.strictEqual(byId(list, 'clock').builtin, true);
  console.log('  ✓ ids are folder names, user- for added ones, so a same-named folder does not clash');
})();

// 3. Something wrong with a folder lists it, unavailable, with the reason
(function testProblems() {
  var modes = screensavers.screensaverList().modes;
  var mine = byId(modes, 'user-mine');
  assert.strictEqual(mine.available, true);
  assert.strictEqual(mine.note, undefined);
  assert.strictEqual(mine.author, 'A Tester');
  assert.strictEqual(mine.license, 'MIT');
  [['user-broken', /could not be read/],
   ['user-greedy', /readings/],
   ['user-sneaky', /__TVWEB_LEVEL__ without "level"/],
   ['user-newer', /format 2/],
   ['user-Bad_Name', /folder name, "Bad_Name", can only have lowercase letters/]].forEach(function (c) {
    var m = byId(modes, c[0]);
    assert.ok(m, c[0] + ' listed');
    assert.strictEqual(m.available, false, c[0] + ' unavailable');
    assert.ok(c[1].test(m.note), c[0] + ': ' + m.note);
  });
  var listener = byId(modes, 'user-listener');
  assert.ok(listener && listener.available, 'community savers may ask for audio levels');
  console.log('  ✓ a folder with something wrong, its name included, is listed, unavailable, with the reason');
})();

// 4. Only a saver that can be picked counts as the one in use
(function testMode() {
  env.files[path.join(APP, '.tvweb-screensaver')] = 'user-mine';
  assert.strictEqual(screensavers.screensaverMode(), 'user-mine');
  env.files[path.join(APP, '.tvweb-screensaver')] = 'user-broken';
  assert.strictEqual(screensavers.screensaverMode(), 'stock');
  env.files[path.join(APP, '.tvweb-screensaver')] = 'mine';
  assert.strictEqual(screensavers.screensaverMode(), 'stock', 'an added one only by its user- id');
  console.log('  ✓ the one in use is read by id, and one with a problem counts as LG\'s');
})();

// 5. Staging copies the whole folder and fills in only what it asked for
(function testStaging() {
  env.files[path.join(APP, '.tvweb-screensaver')] = 'user-mine';
  env.files[path.join(APP, '.tvweb-brightness')] = 'bright';
  screensavers.restageScreensaver();
  var main = env.files[path.join(STAGE, 'qml', 'main.qml')];
  assert.ok(main, 'main.qml staged');
  assert.ok(main.indexOf('property int level: 1') !== -1, 'level filled in');
  assert.ok(env.files[path.join(STAGE, 'qml', 'art', 'dot.txt')], 'its other files staged, below the folder too');
  assert.ok(!env.files[path.join(STAGE, 'qml', 'saver.json')], 'saver.json itself is not staged');
  console.log('  ✓ staging copies the folder and fills in only what uses asks for');
})();

// 6. A built-in that asks for stats gets the address, with the token
(function testStats() {
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8123, allowControl: true, token: 'abc' },
    saverRoots: [{ dir: BUILTIN, builtin: true }]
  });
  env.files[path.join(APP, '.tvweb-screensaver')] = 'vitals';
  screensavers.restageScreensaver();
  var main = env.files[path.join(STAGE, 'qml', 'main.qml')];
  assert.ok(main.indexOf('http://127.0.0.1:8123/api/stats?k=abc') !== -1, 'stats address filled in');
  assert.strictEqual(main.indexOf('__TVWEB_'), -1, 'no placeholder left');
  console.log('  ✓ a built-in that asks for stats gets the address with the token');
})();

// 3b. With the Now playing card on, it is the last child of the staged saver, with its component beside it
(function testNowPlayingCard() {
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8123, allowControl: true, token: 'abc' },
    saverRoots: [{ dir: BUILTIN, builtin: true }],
    nowPlaying: { active: function () { return true; } }
  });
  env.files[path.join(APP, '.tvweb-screensaver')] = 'vitals';
  screensavers.restageScreensaver();
  var main = env.files[path.join(STAGE, 'qml', 'main.qml')];
  assert.ok(/GlasshouseNowPlaying \{ anchors\.fill: parent; z: 1000001; feed: "http:\/\/127\.0\.0\.1:8123\/api\/nowplaying" \}\n\}\s*$/.test(main), 'the card last, with its address');
  assert.ok(/Item \{/.test(env.files[path.join(STAGE, 'qml', 'GlasshouseNowPlaying.qml')] || ''), 'its component staged beside it');
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8123, allowControl: true, token: 'abc' },
    saverRoots: [{ dir: BUILTIN, builtin: true }],
    nowPlaying: { active: function () { return false; } }
  });
  screensavers.restageScreensaver();
  assert.strictEqual(env.files[path.join(STAGE, 'qml', 'main.qml')].indexOf('GlasshouseNowPlaying'), -1, 'off: not in it');
  console.log('  ✓ the Now playing card goes into the staged screen saver only while it is on');
})();

// 6b. A community saver asking for audio gets the levels address without the dashboard token
(function testAudio() {
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8123, allowControl: true, token: 'abc' },
    saverRoots: [{ dir: BUILTIN, builtin: true }, { dir: USER, builtin: false }]
  });
  env.files[path.join(APP, '.tvweb-screensaver')] = 'user-listener';
  screensavers.restageScreensaver();
  var main = env.files[path.join(STAGE, 'qml', 'main.qml')];
  assert.ok(main.indexOf('"http://127.0.0.1:8123/api/audio/levels"') !== -1, 'audio address filled in without token');
  assert.strictEqual(main.indexOf('?k=abc'), -1, 'dashboard token is not leaked to community savers');
  assert.strictEqual(main.indexOf('__TVWEB_'), -1, 'no placeholder left');
  console.log('  ✓ a community saver asking for audio gets the levels address without the token');
})();

// 7. A name's translation comes from its saver.json
(function testTranslation() {
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8080, allowControl: true },
    saverRoots: [{ dir: BUILTIN, builtin: true }, { dir: USER, builtin: false }]
  });
  say.init(path.join(__dirname, '..', 'server', 'assets', 'i18n'));
  var body = say.translateBody(JSON.stringify(screensavers.screensaverList()), 'es');
  var modes = JSON.parse(body).modes;
  assert.strictEqual(byId(modes, 'user-mine').label, 'Mío');
  assert.strictEqual(byId(modes, 'clock').label, 'Reloj');
  assert.strictEqual(byId(modes, 'user-clock').label, 'My clock', 'no translation stays in English');
  console.log('  ✓ names are translated from their saver.json');
})();

// 8. QML that would leave it black cannot be picked; what reaches past the
// screen is noted, not refused
(function testQmlChecks() {
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8080, allowControl: true },
    webosVersion: '5.6.2',
    saverRoots: [{ dir: BUILTIN, builtin: true }, { dir: USER, builtin: false }]
  });
  var modes = screensavers.screensaverList().modes;
  [['user-braces', /unbalanced braces, 2 open and 1 close/],
   ['user-toonew', /QtQuick 2\.12, and this TV has QtQuick 2\.9/],
   ['user-anchored', /line 4: anchors\.fill is ignored on a direct child of a Row/],
   ['user-since', /line 3: topPadding needs QtQuick 2\.6, and it imports 2\.4/]].forEach(function (c) {
    var m = byId(modes, c[0]);
    assert.strictEqual(m.available, false, c[0]);
    assert.ok(c[1].test(m.note), c[0] + ': ' + m.note);
  });
  var talker = byId(modes, 'user-talker');
  assert.strictEqual(talker.available, true, talker.note);
  assert.deepEqual(talker.cautions, ['It reaches the network.', 'It can play sound.']);
  assert.strictEqual(byId(modes, 'user-mine').cautions, undefined);
  assert.strictEqual(byId(modes, 'vitals').cautions, undefined, 'Glasshouse\'s own are not noted');
  // Where the TV's QtQuick is not known, a newer import is left to the TV
  screensavers.init({ luna: env.mockLuna, config: {}, webosVersion: '7.1.0',
    saverRoots: [{ dir: USER, builtin: false }] });
  assert.strictEqual(byId(screensavers.screensaverList().modes, 'user-toonew').available, true);
  console.log('  ✓ QML that would show black cannot be picked; the network and sound are noted');
})();

// 9. Retired built-in savers (such as music-highway) migrate to user- when in use
(function testRetiredMigration() {
  var fs = require('fs');
  var os = require('os');
  env.restore();
  var tmp = path.join(__dirname, '.tmp-saver-migrate-' + process.pid);
  var bDir = path.join(tmp, 'builtin');
  var uDir = path.join(tmp, 'user');
  fs.mkdirSync(tmp);
  fs.mkdirSync(bDir);
  fs.mkdirSync(path.join(bDir, 'music-highway'));
  fs.mkdirSync(uDir);
  fs.writeFileSync(path.join(bDir, 'music-highway', 'saver.json'),
    JSON.stringify({ manifest: 1, version: '1.0.0', name: 'Music highway', description: 'Track.', author: 'vecluu', license: 'MIT', uses: ['level'] }));
  fs.writeFileSync(path.join(bDir, 'music-highway', 'main.qml'),
    'import QtQuick 2.4\nimport Eos.Window 0.1\nWebOSWindow { width: 1920; height: 1080; property int lvl: __TVWEB_LEVEL__ }\n');

  env.install();
  env.files[path.join(APP, '.tvweb-screensaver')] = 'music-highway';
  env.files[path.join(STAGE, '.tvweb-screensaver')] = 'music-highway';
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8080, allowControl: true },
    saverRoots: [{ dir: bDir, builtin: true }, { dir: uDir, builtin: false }]
  });
  screensavers.restageScreensaver();
  assert.ok(fs.existsSync(path.join(uDir, 'music-highway', 'saver.json')), 'moved to user savers');
  assert.ok(!fs.existsSync(path.join(bDir, 'music-highway')), 'legacy built-in copy cleaned up');
  assert.strictEqual(env.files[path.join(APP, '.tvweb-screensaver')], 'user-music-highway', 'marker rewritten to user-music-highway');
  assert.strictEqual(screensavers.screensaverMode(), 'user-music-highway');

  fs.unlinkSync(path.join(uDir, 'music-highway', 'main.qml'));
  fs.unlinkSync(path.join(uDir, 'music-highway', 'saver.json'));
  fs.rmdirSync(path.join(uDir, 'music-highway'));
  fs.rmdirSync(uDir);
  fs.rmdirSync(bDir);
  fs.rmdirSync(tmp);
  console.log('  ✓ retired built-in screen savers migrate cleanly to user savers when active');
})();

// 10. Clock's Show option draws the seconds and date, and Clock with date's old
// id, stored on a TV or sent by an automation, is taken as Clock with that option
(function testClockDate() {
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8080, allowControl: true },
    saverRoots: [{ dir: BUILTIN, builtin: true }]
  });
  var ids = screensavers.catalog().map(function (e) { return e.id; });
  assert.strictEqual(ids.indexOf('clock-date'), -1, 'no longer a saver of its own');

  // Its folder, which an update leaves behind, is not listed either.
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8080, allowControl: true },
    saverRoots: [{ dir: BUILTIN, builtin: true }, { dir: path.join(__dirname, 'fixtures', 'savers-left-behind'), builtin: true }]
  });
  ids = screensavers.catalog().map(function (e) { return e.id; });
  assert.strictEqual(ids.indexOf('clock-date'), -1, 'the folder an update leaves is not listed');

  var clock = byId(screensavers.screensaverList().modes, 'clock');
  assert.strictEqual(clock.choicesLabel, 'Show');
  assert.deepEqual(clock.choices.map(function (c) { return c.id; }), ['time', 'date']);
  assert.strictEqual(clock.choice, 'time', 'the time alone by default, as Clock always was');

  function staged() { return env.files[path.join(STAGE, 'qml', 'main.qml')]; }

  env.files[path.join(APP, '.tvweb-screensaver')] = 'clock';
  env.files[path.join(APP, '.tvweb-brightness')] = 'dim';
  delete env.files[path.join(APP, '.tvweb-choice')];
  screensavers.restageScreensaver();
  assert.ok(staged().indexOf('property bool withDate: false') !== -1, 'time alone');
  assert.strictEqual(staged().indexOf('__TVWEB_'), -1, 'no placeholder left');
  assert.ok(/property bool hour12: (true|false)/.test(staged()), 'the TV\'s 12/24-hour setting filled in');

  // A TV that had Clock with date in use before the update.
  env.files[path.join(APP, '.tvweb-screensaver')] = 'clock-date';
  assert.strictEqual(screensavers.screensaverMode(), 'clock', 'the old id reads as Clock');
  assert.strictEqual(screensavers.screensaverChoice(), 'date', 'with the date');
  screensavers.restageScreensaver();
  assert.ok(staged().indexOf('property bool withDate: true') !== -1, 'restaged with the date');
  assert.ok(staged().indexOf('Qt.formatDate') !== -1, 'the day and date are drawn');
  assert.strictEqual(env.files[path.join(STAGE, '.tvweb-screensaver')], 'clock', 'stored again under its new id');
  assert.strictEqual(env.files[path.join(STAGE, '.tvweb-choice')], 'date');
  assert.strictEqual(byId(screensavers.screensaverList().modes, 'clock').active, true, 'shown as Clock in use');
  console.log('  \u2713 Clock with date is Clock\'s Show option, and its old id still works');

  // Brightness: 100% and 65% are the two levels Clock is drawn at, as Bright
  // and Dim were; between and below, a black layer over the nearer one above.
  delete env.files[path.join(APP, '.tvweb-choice')];
  env.files[path.join(APP, '.tvweb-screensaver')] = 'clock';
  [['bright', 1, null], ['dim', 0, null], ['100', 1, null], ['65', 0, null], ['80', 1, '0.2'], ['40', 0, '0.385'], ['5', 0, '0.923'], ['2', 0, '0.923']]
    .forEach(function (c) {
      env.files[path.join(APP, '.tvweb-brightness')] = c[0];
      screensavers.restageScreensaver();
      var qml = staged();
      assert.ok(qml.indexOf('property int level: ' + c[1]) !== -1, c[0] + ': level ' + c[1]);
      var layer = /Rectangle \{ anchors\.fill: parent; color: "black"; opacity: ([\d.]+); z: 1000000 \}\n\}\s*$/.exec(qml);
      assert.strictEqual(layer ? layer[1] : null, c[2], c[0] + ': layer');
    });
  env.files[path.join(APP, '.tvweb-brightness')] = '40';
  assert.strictEqual(screensavers.screensaverBrightness(), 40);
  assert.strictEqual(screensavers.screensaverLevel(), 'dim', 'Dim to what still reads one');
  console.log('  \u2713 brightness keeps Bright and Dim as they were, with a layer between and below, down to 5%');
})();

// 11. An installed Homebrew Channel app's screen saver is listed, from its app,
// and staged as its QML alone: it loads the rest from its own folder (#1067)
(function testAppSavers() {
  var APPS = path.join(__dirname, 'fixtures', 'saver-apps');
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8080, allowControl: true },
    webosVersion: '9.2.2',
    saverRoots: [{ dir: BUILTIN, builtin: true }, { dir: APPS, builtin: false, apps: true }]
  });
  var modes = screensavers.screensaverList().modes;
  var dvd = byId(modes, 'app-org-example-dvd');
  assert.ok(dvd, 'listed by its app id');
  assert.strictEqual(dvd.label, 'DVD Saver', 'named after its app');
  assert.strictEqual(dvd.fromApp, 'DVD Saver');
  assert.strictEqual(dvd.author, 'A Tester');
  assert.strictEqual(dvd.available, true, dvd.note);
  assert.strictEqual(dvd.builtin, false);
  assert.strictEqual(dvd.cautions, undefined);
  assert.deepEqual(byId(modes, 'app-org-example-aerial').cautions, ['It reaches the network.', 'It can play sound.']);
  assert.strictEqual(byId(modes, 'app-org-example-gifs').available, true, 'Idlegif\'s file name too');
  assert.strictEqual(byId(modes, 'app-org-example-aerial').label, 'Aerial Example (org.example.aerial)',
    'two apps of one name are told apart, by their id where one names no vendor');
  assert.strictEqual(byId(modes, 'app-org-other-aerial').label, 'Aerial Example (Someone Else)');
  assert.strictEqual(byId(modes, 'app-org-example-tool'), undefined, 'an app with no screen saver is left out');
  var newer = byId(modes, 'app-org-example-newer');
  assert.strictEqual(newer.available, false, 'QML too new for the TV cannot be picked');
  assert.ok(/QtQuick/.test(newer.note));
  assert.ok(modes.indexOf(dvd) > modes.indexOf(byId(modes, 'vitals')), 'after Glasshouse\'s own');

  env.files[path.join(APP, '.tvweb-screensaver')] = 'app-org-example-aerial';
  screensavers.restageScreensaver();
  var main = env.files[path.join(STAGE, 'qml', 'main.qml')];
  assert.ok(main && main.indexOf('import QtMultimedia 5.6') !== -1, 'its QML staged as main.qml');
  assert.ok(!env.files[path.join(STAGE, 'qml', 'appinfo.json')], 'nor the app\'s other files');
  env.files[path.join(APP, '.tvweb-screensaver')] = 'app-org-example-removed';
  assert.strictEqual(screensavers.screensaverMode(), 'stock', 'one whose app has gone counts as LG\'s');
  console.log('  ✓ an installed app\'s screen saver is listed from its app and staged as its QML alone');
})();

// 13. A screen saver's own reads: the entities it declares, and none other
(function testEntityReads() {
  var ENTS = path.join(__dirname, 'fixtures', 'saver-entities');
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8080, allowControl: true, token: 'tok' },
    saverRoots: [{ dir: BUILTIN, builtin: true }, { dir: ENTS, builtin: false }]
  });
  var modes = screensavers.screensaverList().modes;
  var good = byId(modes, 'user-ha-reads');
  assert.ok(good, 'a saver declaring entities is listed');
  assert.strictEqual(good.available, true, good.note);

  var badId = byId(modes, 'user-ha-bad-id');
  assert.strictEqual(badId.available, false, 'an entity id that is not one is refused');
  assert.ok(/entity id/.test(badId.note), badId.note);
  var noEnts = byId(modes, 'user-ha-uses-only');
  assert.strictEqual(noEnts.available, false, 'ha in uses needs entities');
  assert.ok(/entities and "ha"/.test(noEnts.note), noEnts.note);

  env.files[path.join(APP, '.tvweb-screensaver')] = 'user-ha-reads';
  screensavers.restageScreensaver();
  var main = env.files[path.join(STAGE, 'qml', 'main.qml')];
  assert.ok(main.indexOf('http://127.0.0.1:8080/api/entity/sensor.example_daylight') !== -1,
    'the declared entity has an address');
  assert.strictEqual(main.indexOf('__TVWEB_HA_'), -1, 'no placeholder left');
  assert.deepEqual(screensavers.screensaverEntities(), {
    daylight: 'sensor.example_daylight',
    sunrise: 'sensor.example_sunrise'
  }, 'the staged saver is what the server serves, and nothing else');
  console.log('  \u2713 a screen saver is given an address for each entity it declares');

  // A slot left blank in saver.json is the owner's to fill in: no address, and nothing served.
  var blank = byId(modes, 'user-ha-blank');
  assert.strictEqual(blank.available, true, blank.note);
  assert.strictEqual(byId(blank.entities, 'spare').entity, '', 'the blank slot is listed empty');
  env.files[path.join(APP, '.tvweb-screensaver')] = 'user-ha-blank';
  screensavers.restageScreensaver();
  var blankMain = env.files[path.join(STAGE, 'qml', 'main.qml')];
  assert.ok(blankMain.indexOf('spareUrl: ""') !== -1, 'the blank slot has no address');
  assert.ok(blankMain.indexOf('/api/entity/sensor.example_power') !== -1, 'the filled one has its own');
  assert.deepEqual(screensavers.screensaverEntities(), { power: 'sensor.example_power' },
    'a blank slot is not served');
  console.log('  \u2713 a slot left blank in saver.json is given no address');
})();

// 14. XMLHttpRequest polling only Glasshouse's own local endpoints stays silent
(function testLocalXhrCautions() {
  var qmlcheck = require('../server/lib/qmlcheck');
  assert.deepEqual(qmlcheck.reaches(
    'import QtQuick 2.0\nItem { property string u: "__TVWEB_CHOICE_URL__"; function f() { var x = new XMLHttpRequest(); x.open("GET", u); } }'
  ), [], 'a saver asking for its own settings stays on the TV');
  assert.deepEqual(qmlcheck.reaches(
    'import QtQuick 2.4\nItem {\n  id: win\n  property string levelsUrl: "__TVWEB_AUDIO__"\n  function poll() {\n    var x = new XMLHttpRequest();\n    if (x.readyState !== XMLHttpRequest.DONE) return;\n    x.open("GET", win.levelsUrl);\n    x.send();\n  }\n}\n'
  ), [], 'XMLHttpRequest to a declared __TVWEB_AUDIO__ property is local');

  assert.deepEqual(qmlcheck.reaches(
    'import QtQuick 2.4\nItem {\n  function poll() {\n    var x = new XMLHttpRequest();\n    x.open("GET", "__TVWEB_HA_ALL__", true);\n    x.send();\n  }\n}\n'
  ), [], 'XMLHttpRequest with literal local placeholder is local');

  assert.deepEqual(qmlcheck.reaches(
    'import QtQuick 2.4\nItem {\n  id: win\n  property string levelsUrl: "__TVWEB_AUDIO__"\n  function poll() {\n    levelsUrl = other;\n    var x = new XMLHttpRequest();\n    x.open("GET", win.levelsUrl);\n  }\n}\n'
  ), ['It reaches the network.'], 'reassigned placeholder property still flags network');

  assert.deepEqual(qmlcheck.reaches(
    'import QtQuick 2.4\nItem {\n  id: win\n  property string levelsUrl: "__TVWEB_AUDIO__"\n  function poll() {\n    var x = new XMLHttpRequest();\n    x.open("GET", win.levelsUrl + "?x=1");\n  }\n}\n'
  ), ['It reaches the network.'], 'concatenated URL still flags network');

  assert.deepEqual(qmlcheck.reaches(
    'import QtQuick 2.4\nItem {\n  function poll(url) {\n    var x = new XMLHttpRequest();\n    x.open("GET", url);\n  }\n}\n'
  ), ['It reaches the network.'], 'arbitrary variable URL still flags network');

  assert.deepEqual(qmlcheck.reaches(
    'import QtQuick 2.4\nItem {\n  function poll() {\n    var x = new XMLHttpRequest();\n    x.open("POST", "__TVWEB_AUDIO__");\n  }\n}\n'
  ), ['It reaches the network.'], 'POST even to local placeholder still flags network');

  assert.deepEqual(qmlcheck.reaches(
    'import QtQuick 2.4\nimport QtWebSockets 1.0\nItem {\n  property string levelsUrl: "__TVWEB_AUDIO__"\n  function poll() { var x = new XMLHttpRequest(); x.open("GET", levelsUrl); }\n}\n'
  ), ['It reaches the network.'], 'network import still flags network alongside local XHR');
  console.log('  \u2713 local-only XHR skips the network note, while other XHR, reassignments and imports keep it');
})();

// 15. reachesFiles scans files individually without concatenating large data assets,
// while still tracking cross-file local XHR properties and reassignments
(function testReachesFilesAndCaching() {
  var qmlcheck = require('../server/lib/qmlcheck');
  var fs = require('fs');
  var dataFile = 'var ART = "' + new Array(4096).join('A') + '";';
  assert.deepEqual(qmlcheck.reachesFiles([
    'import QtQuick 2.4\nItem { property string levelsUrl: "__TVWEB_AUDIO__" }\n',
    'function poll() { var x = new XMLHttpRequest(); x.open("GET", levelsUrl); }\n',
    dataFile
  ]), [], 'cross-file local XHR property with a large data file stays silent');

  assert.deepEqual(qmlcheck.reachesFiles([
    'import QtQuick 2.4\nItem { property string levelsUrl: "__TVWEB_AUDIO__" }\n',
    'function poll() { var x = new XMLHttpRequest(); x.open("GET", levelsUrl); }\n',
    'function tamper() { levelsUrl = other; }\n'
  ]), ['It reaches the network.'], 'cross-file reassignment of local XHR property still flags network');

  assert.deepEqual(qmlcheck.reachesFiles([
    'import QtQuick 2.4\nItem { Text { text: "20\\u00b0" } }\n',
    'import QtMultimedia 5.0\nAudio {}\n',
    'function run() { fetch("/api/x"); }\n'
  ]), ['It reaches the network.', 'It can play sound.'], 'cautions across separate files combine cleanly');

  // Repeated catalog() calls reuse cached folder cautions without re-reading
  // non-builtin JS assets or re-running reachesFiles().
  env.restore();
  var tmpRoot = path.join(__dirname, '.tmp-saver-cache-' + process.pid);
  var dir = path.join(tmpRoot, 'bigart');
  var artPath = path.join(dir, 'preview-art.js');
  var reads = 0, reachesCalls = 0;
  var origRead = null;
  var origReachesFiles = qmlcheck.reachesFiles;
  fs.mkdirSync(tmpRoot);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'saver.json'), JSON.stringify({
    manifest: 1, version: '1.0.0', name: 'Big Art', description: 'Art.', author: 'Test', license: 'MIT', uses: []
  }));
  fs.writeFileSync(path.join(dir, 'main.qml'), 'import QtQuick 2.0\nItem { Text { text: "20\\u00b0" } }\n');
  fs.writeFileSync(artPath, dataFile);
  env.install();
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8080, allowControl: true },
    saverRoots: [{ dir: BUILTIN, builtin: true }, { dir: tmpRoot, builtin: false }]
  });
  screensavers.invalidateCatalog();
  origRead = fs.readFileSync;
  fs.readFileSync = function (p) {
    if (p === artPath) reads++;
    return origRead.apply(fs, arguments);
  };
  qmlcheck.reachesFiles = function () {
    reachesCalls++;
    return origReachesFiles.apply(qmlcheck, arguments);
  };
  try {
    var first = byId(screensavers.catalog(), 'user-bigart');
    assert.ok(first && !first.problem, 'saver loaded cleanly: ' + (first && first.problem));
    assert.deepEqual(first.cautions, [], 'pure data preview-art.js triggers no cautions');
    assert.strictEqual(reads, 1, 'first scan reads preview-art.js once');
    assert.strictEqual(reachesCalls, 1, 'first scan evaluates folder cautions once');

    screensavers.catalog();
    screensavers.catalog();
    assert.strictEqual(reads, 1, 'repeat catalog() scans do not re-read unchanged preview-art.js');
    assert.strictEqual(reachesCalls, 1, 'repeat catalog() scans reuse cached folder cautions');

    // Modifying the file invalidates the folder caution cache and picks up the new caution.
    env.restore();
    fs.writeFileSync(artPath, 'fetch("https://example.com/data");');
    env.install();
    origRead = fs.readFileSync;
    fs.readFileSync = function (p) {
      if (p === artPath) reads++;
      return origRead.apply(fs, arguments);
    };
    var updated = byId(screensavers.catalog(), 'user-bigart');
    assert.strictEqual(reads, 2, 'modified file is read again');
    assert.strictEqual(reachesCalls, 2, 'modified folder recomputes cautions');
    assert.deepEqual(updated.cautions, ['It reaches the network.'], 'updated caution is reflected');
  } finally {
    if (origRead) fs.readFileSync = origRead;
    qmlcheck.reachesFiles = origReachesFiles;
    env.restore();
    try { fs.unlinkSync(artPath); } catch (e) {}
    try { fs.unlinkSync(path.join(dir, 'main.qml')); } catch (e) {}
    try { fs.unlinkSync(path.join(dir, 'saver.json')); } catch (e) {}
    try { fs.rmdirSync(dir); } catch (e) {}
    try { fs.rmdirSync(tmpRoot); } catch (e) {}
    env.install();
    screensavers.init({
      luna: env.mockLuna,
      config: { port: 8080, allowControl: true },
      saverRoots: [{ dir: BUILTIN, builtin: true }, { dir: USER, builtin: false }]
    });
    screensavers.invalidateCatalog();
  }
  console.log('  \u2713 folder cautions are cached without retaining source text and invalidate when files change');
})();

env.restore();
console.log('ALL test-saver-manifests.js assertions passed!');
