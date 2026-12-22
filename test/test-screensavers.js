/**
 * test/test-screensavers.js - Unit tests for screensaver subsystem
 */

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var mockEnv = require('./mocks/mock-env');

var SCREENSAVER_APP_DIR = '/usr/palm/applications/com.webos.app.screensaver';

// Build a mock env that includes screensaver marker files
var env = mockEnv.createMockEnv({
  files: {
    // no marker => stock mode; the system app's stock manifest is QML
    '/usr/palm/applications/com.webos.app.screensaver/appinfo.json':
      '{"type":"qml","main":"qml/main.qml"}'
  }
});
env.install();

var screensavers = require('../server/lib/screensavers');

console.log('Running test-screensavers.js ...');

// 1. screensaverMode defaults to stock when no marker file exists
(function testModeDefaultsToStock() {
  assert.strictEqual(screensavers.screensaverMode(), 'stock');
  console.log('  ✓ screensaverMode returns stock when marker is absent');
})();

// 2. screensaverMode reads the marker file
(function testModeReadsMarker() {
  env.files[path.join(SCREENSAVER_APP_DIR, '.tvweb-screensaver')] = 'clock';
  assert.strictEqual(screensavers.screensaverMode(), 'clock');

  env.files[path.join(SCREENSAVER_APP_DIR, '.tvweb-screensaver')] = 'starfield';
  assert.strictEqual(screensavers.screensaverMode(), 'starfield');

  // Invalid mode falls back to stock
  env.files[path.join(SCREENSAVER_APP_DIR, '.tvweb-screensaver')] = 'nonexistent';
  assert.strictEqual(screensavers.screensaverMode(), 'stock');

  // "stock" in the marker also returns stock
  env.files[path.join(SCREENSAVER_APP_DIR, '.tvweb-screensaver')] = 'stock';
  assert.strictEqual(screensavers.screensaverMode(), 'stock');

  console.log('  ✓ screensaverMode reads marker and validates against known screensavers');
})();

// 3. screensaverLevel defaults to dim
(function testLevelDefaultsToDim() {
  // No brightness marker file
  env.files[path.join(SCREENSAVER_APP_DIR, '.tvweb-brightness')] = null;
  assert.strictEqual(screensavers.screensaverLevel(), 'dim');
  console.log('  ✓ screensaverLevel returns dim when brightness marker is absent');
})();

// 4. screensaverLevel reads "bright"
(function testLevelReadsBright() {
  env.files[path.join(SCREENSAVER_APP_DIR, '.tvweb-brightness')] = 'bright';
  assert.strictEqual(screensavers.screensaverLevel(), 'bright');

  // any other value falls back to dim
  env.files[path.join(SCREENSAVER_APP_DIR, '.tvweb-brightness')] = 'unknown';
  assert.strictEqual(screensavers.screensaverLevel(), 'dim');

  console.log('  ✓ screensaverLevel reads bright marker and rejects unknown values');
})();

// 5. screensaverList returns all modes with correct structure
(function testScreensaverList() {
  // Reset to clock mode, dim level
  env.files[path.join(SCREENSAVER_APP_DIR, '.tvweb-screensaver')] = 'clock';
  env.files[path.join(SCREENSAVER_APP_DIR, '.tvweb-brightness')] = null;

  // Glasshouse's own, and the test folders as ones added on the TV
  screensavers.init({
    luna: env.mockLuna,
    saverRoots: [
      { dir: path.join(__dirname, '..', 'server', 'assets', 'screensavers'), builtin: true },
      { dir: path.join(__dirname, 'fixtures', 'savers'), builtin: false }
    ],
    config: { port: 8080, allowControl: true },
    injectKey: null,
    KEY_BACK: null
  });

  var list = screensavers.screensaverList();
  assert.strictEqual(list.ok, true);
  assert.strictEqual(list.current, 'clock');
  assert.strictEqual(list.level, 'dim');
  assert.strictEqual(list.writable, true);
  assert.ok(Array.isArray(list.modes));
  assert.ok(list.external, 'list.external must exist');
  assert.strictEqual(typeof list.external.active, 'boolean');
  assert.strictEqual(typeof list.external.hook, 'boolean');

  // stock is always available
  var stock = list.modes.filter(function (m) { return m.id === 'stock'; })[0];
  assert.ok(stock, 'stock mode must exist');
  assert.strictEqual(stock.available, true);
  assert.strictEqual(stock.active, false);

  // clock is active and available
  var clock = list.modes.filter(function (m) { return m.id === 'clock'; })[0];
  assert.ok(clock, 'clock mode must exist');
  assert.strictEqual(clock.active, true);
  assert.strictEqual(clock.available, true);

  // one whose saver.json does not parse is listed, but NOT available
  var broken = list.modes.filter(function (m) { return m.id === 'user-broken'; })[0];
  assert.ok(broken, 'user-broken mode must exist');
  assert.strictEqual(broken.available, false);
  assert.ok(broken.note, 'and says why');

  console.log('  ✓ screensaverList returns all modes with correct active/available flags');
})();

// 6. screensaverList reflects writable=false when allowControl is not set
(function testListNotWritable() {
  screensavers.init({
    luna: env.mockLuna,
    config: { port: 8080 },
    injectKey: null,
    KEY_BACK: null
  });

  var list = screensavers.screensaverList();
  assert.strictEqual(list.writable, false);
  console.log('  ✓ screensaverList reports writable=false without allowControl');
})();

// 7. The catalog has Glasshouse's own, each read from its folder
(function testCatalog() {
  screensavers.init({ luna: env.mockLuna, saverRoots: [
    { dir: path.join(__dirname, '..', 'server', 'assets', 'screensavers'), builtin: true }
  ] });
  var all = screensavers.catalog();
  var ids = all.map(function (e) { return e.id; });
  assert.ok(ids.indexOf('stock') !== -1, 'catalog must include stock');
  assert.ok(ids.indexOf('clock') !== -1, 'catalog must include clock');
  assert.ok(ids.indexOf('ambient') !== -1, 'catalog must include ambient');
  assert.ok(ids.indexOf('starfield') !== -1, 'catalog must include starfield');
  assert.ok(ids.indexOf('fireworks') !== -1, 'catalog must include fireworks');
  assert.ok(ids.indexOf('pelagia') !== -1, 'catalog must include Pelagia');
  assert.ok(ids.indexOf('vitals') !== -1, 'catalog must include vitals');
  assert.ok(ids.indexOf('bokeh') !== -1, 'catalog must include bokeh');
  assert.ok(ids.indexOf('harmonograph') !== -1, 'catalog must include harmonograph');
  assert.ok(ids.indexOf('filament') !== -1, 'catalog must include filament');
  assert.ok(ids.indexOf('currents') !== -1, 'catalog must include currents');
  assert.ok(ids.indexOf('veils') !== -1, 'catalog must include veils');
  assert.ok(ids.indexOf('tesseract') !== -1, 'catalog must include tesseract');
  assert.ok(ids.indexOf('art') !== -1, 'catalog must include art');
  assert.ok(ids.indexOf('news') !== -1, 'catalog must include news');
  assert.strictEqual(ids.length, 22, 'catalog must have exactly 22 entries');
  assert.ok(ids.indexOf('video') !== -1, 'catalog must include the Video screen saver');
  var video = all.filter(function (s) { return s.id === 'video'; })[0];
  assert.strictEqual(video.runtime, 'web', 'Video uses the browser playback runtime');
  assert.strictEqual(video.main, 'web/index.html', 'Video starts its web page');
  assert.ok(video.problem, 'Video needs a configured playlist');
  assert.ok(ids.indexOf('ha-display') !== -1, 'ha-display must be in catalog');

  // Each of Glasshouse's own reads cleanly from its folder
  for (var i = 0; i < all.length; i++) {
    if (all[i].id !== 'video') assert.ok(!all[i].problem, all[i].id + ': ' + all[i].problem);
    assert.strictEqual(all[i].builtin, true);
  }

  console.log('  ✓ the catalog has Glasshouse\'s screen savers and LG\'s, each read from its folder');
})();

// 8. trigger returns error when luna is not available
(function testTriggerNoLuna() {
  screensavers.init({
    luna: null,
    config: {},
    injectKey: null,
    KEY_BACK: null
  });

  screensavers.trigger(function (result) {
    assert.strictEqual(result.ok, false);
    assert.ok(result.error.indexOf('luna') !== -1 || result.error.indexOf('not available') !== -1);
    console.log('  ✓ trigger returns error when luna bus is unavailable');

    // 9. clearStagedScreensaver cleans up staged files and markers in SCREENSAVER_DIR
    (function testClearStagedScreensaver() {
      var stagedMarker = path.join(screensavers.SCREENSAVER_DIR, '.tvweb-screensaver');
      var stagedLevel = path.join(screensavers.SCREENSAVER_DIR, '.tvweb-brightness');
      var stagedAppinfo = path.join(screensavers.SCREENSAVER_DIR, 'appinfo.json');

      env.files[stagedMarker] = 'clock';
      env.files[stagedLevel] = 'bright';
      env.files[stagedAppinfo] = '{"type":"qml"}';

      assert.strictEqual(fs.existsSync(stagedMarker), true);
      screensavers.clearStagedScreensaver();
      assert.strictEqual(fs.existsSync(stagedMarker), false);
      assert.strictEqual(fs.existsSync(stagedLevel), false);
      assert.strictEqual(fs.existsSync(stagedAppinfo), false);
      console.log('  ✓ clearStagedScreensaver cleans up all staged markers and files');
    })();

    // 10. init auto-heals orphaned staged markers when mode is stock
    (function testInitAutoHealsOrphanedMarker() {
      env.files[path.join(SCREENSAVER_APP_DIR, '.tvweb-screensaver')] = null;
      assert.strictEqual(screensavers.screensaverMode(), 'stock');

      var stagedMarker = path.join(screensavers.SCREENSAVER_DIR, '.tvweb-screensaver');
      env.files[stagedMarker] = 'clock';
      assert.strictEqual(fs.existsSync(stagedMarker), true);

      screensavers.init();
      assert.strictEqual(fs.existsSync(stagedMarker), false);
      console.log('  ✓ init auto-heals orphaned staged markers when mode is stock');
    })();

    // 11. Home Assistant offers every screen saver in the catalog
    (function testHaOffersEveryScreensaver() {
      var ha = require('../server/lib/ha');
      var sel = ha.buildEntities({}).filter(function (e) { return e.id === 'screensaver_mode'; })[0];
      screensavers.catalog().filter(function (e) { return !e.problem; }).forEach(function (e) {
        var k = e.id, label = e.label;
        assert.ok(sel.payload.options.indexOf(label) !== -1, label + ' missing from Home Assistant');
        assert.ok(sel.payload.value_template.indexOf('"' + k + '":"' + label + '"') !== -1, k + ' not mapped');
      });
      assert.strictEqual(sel.payload.options.indexOf('Video'), -1, 'Video is not offered until its playlist is configured');
      // Clock with date stays offered, sent by its old id and shown for Clock's date option.
      assert.ok(sel.payload.options.indexOf('Clock with date') !== -1, 'Clock with date kept');
      assert.ok(sel.payload.command_template.indexOf('"Clock with date":"clock-date"') !== -1);
      assert.ok(sel.payload.value_template.indexOf('"clock/date":"Clock with date"') !== -1);
      console.log('  ✓ Home Assistant offers every screen saver in the catalog');
    })();

    // 12. trigger falls back to applicationManager/launch when tvpower returns Invalid State change Request
    (function testTriggerFallbackInvalidState() {
      var appLaunched = null;
      var fallbackLuna = function (uri, params, cb) {
        if (uri === 'com.webos.service.tvpower/power/getPowerState') return cb({ returnValue: true, state: 'Active' });
        if (uri === 'com.webos.applicationManager/getForegroundAppInfo') return cb({ returnValue: true, appId: 'netflix' });
        if (uri === 'com.webos.service.tvpower/power/turnOnScreenSaver') {
          return cb({ returnValue: false, errorText: 'Invalid State change Request' });
        }
        if (uri === 'com.webos.applicationManager/launch') {
          appLaunched = params && params.id;
          return cb({ returnValue: true });
        }
        cb({ returnValue: true });
      };
      screensavers.init({
        luna: fallbackLuna,
        config: {},
        injectKey: function () {},
        KEY_BACK: 412,
        mediaState: function (cb) { cb({ state: 'idle', fullScreen: false }); }
      });
      screensavers.trigger(function (result) {
        assert.strictEqual(result.ok, true);
        assert.strictEqual(appLaunched, 'com.webos.app.screensaver');
        console.log('  ✓ trigger falls back to launching screensaver when tvpower returns Invalid State change Request');

        // 13. trigger falls back to applicationManager/launch when tvpower returns screenSaverEnabled value is off
        (function testTriggerFallbackScreenSaverDisabled() {
          var saverLaunched = null;
          var disabledLuna = function (uri, params, cb) {
            if (uri === 'com.webos.service.tvpower/power/getPowerState') return cb({ returnValue: true, state: 'Active' });
            if (uri === 'com.webos.applicationManager/getForegroundAppInfo') return cb({ returnValue: true, appId: 'youtube' });
            if (uri === 'com.webos.service.tvpower/power/turnOnScreenSaver') {
              return cb({ returnValue: false, errorText: 'screenSaverEnabled value is off' });
            }
            if (uri === 'com.webos.applicationManager/launch') {
              saverLaunched = params && params.id;
              return cb({ returnValue: true });
            }
            cb({ returnValue: true });
          };
          screensavers.init({
            luna: disabledLuna,
            config: {},
            injectKey: function () {},
            KEY_BACK: 412,
            mediaState: function (cb) { cb({ state: 'idle', fullScreen: false }); }
          });
          screensavers.trigger(function (result) {
            assert.strictEqual(result.ok, true);
            assert.strictEqual(saverLaunched, 'com.webos.app.screensaver');
            console.log('  ✓ trigger falls back to launching screensaver when tvpower returns screenSaverEnabled value is off');

            // 14. Random mode and pool functionality
            (function testRandomScreensavers() {
              var tmpConfig = '/tmp/test-random-config.json';
              screensavers.init({
                randomConfigFile: tmpConfig
              });

              // Default pool includes custom savers
              var defPool = screensavers.defaultRandomPool();
              assert.ok(defPool.indexOf('clock') !== -1);
              assert.ok(defPool.indexOf('starfield') !== -1);
              assert.strictEqual(defPool.indexOf('stock'), -1, 'stock must not be in default pool');
              assert.strictEqual(defPool.indexOf('random'), -1, 'random must not be in default pool');

              // Setting pool filters invalid entries
              screensavers.setRandomPool(['clock', 'starfield', 'invalid-one']);
              var pool = screensavers.getRandomPool();
              assert.deepEqual(pool, ['clock', 'starfield']);

              // Enable random mode
              screensavers.saveRandomConfig({ enabled: true });
              assert.strictEqual(screensavers.isRandomEnabled(), true);

              // screensaverList contains random mode
              var list = screensavers.screensaverList();
              var rnd = list.modes.filter(function (m) { return m.id === 'random'; })[0];
              assert.ok(rnd, 'Random mode must be present in screensaverList');
              assert.strictEqual(rnd.label, 'Random');
              assert.ok(list.random, 'list.random must exist');
              assert.deepEqual(list.random.pool, ['clock', 'starfield']);

              // pickNextRandomSaver avoids consecutive duplicate
              var next = screensavers.pickNextRandomSaver('clock');
              assert.strictEqual(next.id, 'starfield');
              var next2 = screensavers.pickNextRandomSaver('starfield');
              assert.strictEqual(next2.id, 'clock');

              // advanceRandomSaver stages the selected saver, and leaves the
              // record of LG's stock type alone: the manifest it reads is our mounted copy.
              var stockType = '/var/lib/tvweb/screensaver-stock-type';
              env.files[stockType] = 'flutter';
              env.files['/proc/self/mountinfo'] = '1 2 0:1 /var/lib/tvweb/screensaver ' + SCREENSAVER_APP_DIR + ' rw\n';
              screensavers.advanceRandomSaver();
              env.files['/proc/self/mountinfo'] = null;
              var staged = screensavers.stagedScreensaver();
              assert.ok(staged === 'clock' || staged === 'starfield');
              assert.strictEqual(env.files[stockType], 'flutter', 'the stock type is not overwritten from the mounted manifest');
              env.files[stockType] = null;

              // onPowerChange: transition from Screen Saver to Active advances random saver
              var curStaged = screensavers.stagedScreensaver();
              screensavers.onPowerChange({ state: 'Screen Saver' });
              screensavers.onPowerChange({ state: 'Active' });
              var newStaged = screensavers.stagedScreensaver();
              // With pool of 2, advancing must swap to the other saver
              assert.notStrictEqual(newStaged, curStaged);

              // Test controls doControl for screensaverRandomPool
              var controls = require('../server/lib/controls');
              controls.init({
                screensavers: screensavers,
                telemetry: { clearCache: function () {} },
                config: { allowControl: true }
              });

              controls.doControl('screensaverRandomPool', { toggle: 'fireworks' }, function (r) {
                assert.strictEqual(r.ok, true);
                assert.ok(screensavers.getRandomPool().indexOf('fireworks') !== -1);

                controls.doControl('screensaverRandomPool', { toggle: 'fireworks' }, function (r2) {
                  assert.strictEqual(r2.ok, true);
                  assert.strictEqual(screensavers.getRandomPool().indexOf('fireworks'), -1);

                  // cleanup
                  try { fs.unlinkSync(tmpConfig); } catch (e) {}
                  console.log('  ✓ random mode, pool management, controls, and advance-on-dismiss work as expected');
                  testHaScreensaverGating();
                });
              });
            })();
          });
        })();
      });
    })();

    // 14. HA screen savers are unavailable when Home Assistant API is unconfigured, and available once configured
    function testHaScreensaverGating() {
      env.restore();
      var configured = false;
      var gateEnv = mockEnv.createMockEnv({
        files: {
          '/var/lib/tvweb/config.json': JSON.stringify({ allowControl: true }),
          '/usr/palm/applications/com.webos.app.screensaver/appinfo.json': '{"id":"com.webos.app.screensaver","type":"qml"}',
          '/usr/palm/applications/com.webos.app.screensaver/.tvweb-screensaver': 'clock'
        }
      });
      gateEnv.install();
      screensavers.init({
        luna: gateEnv.mockLuna,
        config: { allowControl: true },
        haEntity: {
          configured: function () { return configured; },
          read: function (id, cb) { cb({ ok: true, entity_id: id, state: '1', attributes: {} }); }
        },
        injectKey: function (k, cb) { cb(true); },
        KEY_BACK: 412,
        mediaState: function (cb) { cb({ state: 'idle', fullScreen: false }); }
      });

      var listOff = screensavers.screensaverList();
      assert.strictEqual(listOff.haConfigured, false);
      assert.strictEqual(screensavers.getRandomPool().indexOf('ambient'), -1);
      assert.strictEqual(screensavers.getRandomPool().indexOf('ha-display'), -1);
      var ambOff = listOff.modes.filter(function (m) { return m.id === 'ambient'; })[0];
      var dispOff = listOff.modes.filter(function (m) { return m.id === 'ha-display'; })[0];
      var clkOff = listOff.modes.filter(function (m) { return m.id === 'clock'; })[0];
      assert.strictEqual(ambOff.available, false);
      assert.strictEqual(ambOff.needsHa, true);
      assert.strictEqual(dispOff.available, false);
      assert.strictEqual(dispOff.needsHa, true);
      assert.strictEqual(clkOff.available, true);

      screensavers.setScreensaver('ha-display', 'dim', function (res) {
        assert.strictEqual(res.ok, false);
        assert.ok(res.error.indexOf('Connect to Home Assistant') !== -1);

        configured = true;
        var listOn = screensavers.screensaverList();
        assert.strictEqual(listOn.haConfigured, true);
        assert.notStrictEqual(screensavers.getRandomPool().indexOf('ambient'), -1);
        assert.strictEqual(screensavers.getRandomPool().indexOf('ha-display'), -1);
        var ambOn = listOn.modes.filter(function (m) { return m.id === 'ambient'; })[0];
        var dispOn = listOn.modes.filter(function (m) { return m.id === 'ha-display'; })[0];
        assert.strictEqual(ambOn.available, true);
        assert.strictEqual(dispOn.available, true);
        assert.strictEqual(dispOn.entityList.min, 2);
        assert.strictEqual(dispOn.entityList.max, 100);

        // Burn-in guard: trigger refuses when ha-display has fewer than min entities
        gateEnv.files['/usr/palm/applications/com.webos.app.screensaver/.tvweb-screensaver'] = 'ha-display';
        screensavers.trigger(function (trigErr) {
          assert.strictEqual(trigErr.ok, false);
          assert.ok(trigErr.error.indexOf('2') !== -1);
          console.log('  ✓ HA screen savers gate availability on HA API and refuse <2 entities on start');
          gateEnv.restore();

          // Preview URLs and local user-saver preview resolution
          testPreviews();
        });
      });
    }
  });
})();

function testPreviews() {
  var os = require('os');
  var fs = require('fs');
  var previewDir = path.join(os.tmpdir(), 'tvweb-saver-previews-' + process.pid);
  var userSaver = path.join(previewDir, 'my-custom');
  function cleanup() {
    try { fs.unlinkSync(path.join(userSaver, 'saver.json')); } catch (e) {}
    try { fs.unlinkSync(path.join(userSaver, 'main.qml')); } catch (e) {}
    try { fs.unlinkSync(path.join(userSaver, 'preview.png')); } catch (e) {}
    try { fs.rmdirSync(userSaver); } catch (e) {}
    try { fs.rmdirSync(previewDir); } catch (e) {}
  }
  cleanup();
  fs.mkdirSync(previewDir);
  fs.mkdirSync(userSaver);
  fs.writeFileSync(path.join(userSaver, 'saver.json'), JSON.stringify({
    manifest: 1, name: 'Custom', description: 'Preview test', version: '1.0.0'
  }));
  fs.writeFileSync(path.join(userSaver, 'main.qml'), 'import QtQuick 2.4\nRectangle { color: "black" }\n');
  fs.writeFileSync(path.join(userSaver, 'preview.png'), 'png');

  var pEnv = mockEnv.createMockEnv({
    files: {
      '/var/lib/tvweb/config.json': JSON.stringify({ allowControl: true }),
      '/usr/palm/applications/com.webos.app.screensaver/appinfo.json': '{"id":"com.webos.app.screensaver","type":"qml"}',
      '/usr/palm/applications/com.webos.app.screensaver/.tvweb-screensaver': 'clock'
    }
  });
  pEnv.install();
  screensavers.init({
    luna: pEnv.mockLuna,
    saverRoots: [
      { dir: path.join(__dirname, '..', 'server', 'assets', 'screensavers'), builtin: true },
      { dir: previewDir, builtin: false }
    ],
    config: { allowControl: true }
  });
  var list = screensavers.screensaverList();
  var clock = list.modes.filter(function (m) { return m.id === 'clock'; })[0];
  var stock = list.modes.filter(function (m) { return m.id === 'stock'; })[0];
  var rnd = list.modes.filter(function (m) { return m.id === 'random'; })[0];
  var custom = list.modes.filter(function (m) { return m.id === 'user-my-custom'; })[0];
  assert.strictEqual(clock.preview, '/assets/screensaver-previews/clock.webp');
  assert.strictEqual(stock.preview, '/assets/screensaver-previews/stock.webp');
  assert.strictEqual(rnd.preview, '/assets/screensaver-previews/random.webp');
  assert.strictEqual(custom.preview, '/api/screensaver/preview?id=user-my-custom');
  assert.ok(screensavers.previewFile('clock'));
  assert.ok(screensavers.previewFile('random'));
  assert.strictEqual(screensavers.previewFile('user-my-custom').mime, 'image/png');
  assert.strictEqual(screensavers.previewFile('../etc/passwd'), null);
  assert.strictEqual(screensavers.previewFile('nonexistent'), null);

  console.log('  ✓ preview URLs and local user preview files resolve safely');
  cleanup();
  pEnv.restore();
  console.log('ALL test-screensavers.js assertions passed!\n');
}
