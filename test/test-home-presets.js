/**
 * test/test-home-presets.js - Glasshouse Home starting layout presets:
 * each preset sets only its own layout and appearance fields, returns a
 * snapshot of the previous visual state so it can be undone, keeps personal
 * lists and workarounds untouched, and only turns haRow on for the full
 * dashboard preset when Home Assistant entities are configured.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var home = require('../server/lib/home');

console.log('Running test-home-presets.js ...');

var dir = path.join(os.tmpdir(), 'tvweb-home-presets-' + process.pid);
var appDir = path.join(dir, 'lg-home');
var lgFiles = path.join(dir, 'lg-home-files');
var stageDir = path.join(dir, 'home-takeover');

function rmrf(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory()) {
    fs.readdirSync(p).forEach(function (f) { rmrf(path.join(p, f)); });
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}
process.on('exit', function () {
  home.stop();
  rmrf(dir);
});

var haAvail = false;
function setup(initial) {
  home.stop();
  rmrf(dir);
  fs.mkdirSync(dir);
  fs.mkdirSync(lgFiles);
  fs.writeFileSync(path.join(lgFiles, 'appinfo.json'), JSON.stringify({ id: 'com.webos.app.home', type: 'native' }));
  fs.symlinkSync(lgFiles, appDir);
  if (initial) fs.writeFileSync(path.join(dir, 'home.json'), JSON.stringify(initial));
  home.init({
    luna: function (uri, p, cb) {
      var r = { returnValue: true };
      if (uri === 'com.webos.applicationManager/getAppInfo') r.appInfo = { id: 'com.webos.app.home', type: 'native' };
      if (uri === 'com.webos.service.settings/getSystemSettings') r.settings = {};
      process.nextTick(function () { cb(r); });
    },
    stateDir: dir,
    webosVersion: '9.2.2',
    takeoverDir: stageDir,
    lgHomeDir: appDir,
    haBar: {
      available: function () { return haAvail; },
      listConfig: function () { return { entities: haAvail ? ['light.room'] : [] }; },
      sync: function () {}
    }
  });
}

function runAll(done) {
  var seeded = {
    order: { app: ['com.webos.app.youtube', 'netflix'], dev: ['hdmi2'], ch: [], rec: [], iptv: [], ha: [] },
    hidden: { app: ['com.webos.app.lgchannels'], dev: [], ch: [], rec: [], iptv: [], ha: [] },
    folder: ['netflix'],
    channels: ['1_1_1_0_0_0_0'],
    appNames: { netflix: 'My Netflix' },
    deviceNames: { hdmi2: 'Console' },
    infoLines: [{ entity: 'sensor.temp', label: 'Temp' }],
    remoteWakeFix: 'off',
    hideLgHomeAtStart: true,
    darkening: 85,
    showAppLabels: false,
    hiddenRows: ['rec', 'ha'],
    haRow: false
  };
  var seededHidden = ['rec', 'ha'];
  haAvail = false;
  setup(seeded);

  // 1. status() exposes all 5 presets; full omits haRow when HA is unavailable.
  home.status(function (st) {
    assert.strictEqual(st.ok, true);
    assert(Array.isArray(st.layoutPresets), 'layoutPresets array present');
    assert.deepEqual(
      st.layoutPresets.map(function (p) { return p.id; }),
      ['classic', 'dock', 'cards', 'full']
    );
    var fullOff = st.layoutPresets.filter(function (p) { return p.id === 'full'; })[0];
    assert.strictEqual(fullOff.settings.haRow, undefined);
    // Classic is the layout Glasshouse Home starts with, so a new install shows it as active.
    var classic = st.layoutPresets.filter(function (p) { return p.id === 'classic'; })[0];
    var fresh = home.normalise({});
    Object.keys(classic.settings).forEach(function (k) {
      assert.deepEqual(classic.settings[k], fresh[k], 'Classic\'s ' + k + ' is the default');
    });
    st.layoutPresets.forEach(function (p) {
      assert.strictEqual(p.settings.hiddenRows, undefined, p.id + ' leaves the rows shown alone');
    });

    // 2. Applying 'dock' updates layout keys, returns previous snapshot, preserves personal data.
    home.setLayout({ preset: 'dock' }, function (rDock) {
      assert.strictEqual(rDock.ok, true);
      assert.strictEqual(rDock.layout.rowsBottom, true);
      assert.strictEqual(rDock.layout.centerRows, true);
      assert.strictEqual(rDock.layout.clockPosition, 'center');
      assert.strictEqual(rDock.layout.iconShape, 'squircle');
      assert.strictEqual(rDock.layout.darkening, 45);
      assert.strictEqual(rDock.layout.showAppLabels, false);
      assert.strictEqual(rDock.layout.showLastOn, false);
      assert.deepEqual(rDock.layout.hiddenRows, seededHidden, 'a preset leaves the rows shown as they were');
      // Previous snapshot captured the seeded visual state
      assert.strictEqual(rDock.previous.darkening, 85);
      assert.strictEqual(rDock.previous.showAppLabels, false);
      assert.strictEqual(rDock.previous.rowsBottom, false);
      assert.strictEqual(rDock.previous.haRow, false);
      // Personal data & TV workarounds untouched
      assert.deepEqual(rDock.layout.order.app, ['com.webos.app.youtube', 'netflix']);
      assert.deepEqual(rDock.layout.folder, ['netflix']);
      assert.deepEqual(rDock.layout.channels, ['1_1_1_0_0_0_0']);
      assert.strictEqual(rDock.layout.appNames.netflix, 'My Netflix');
      assert.strictEqual(rDock.layout.deviceNames.hdmi2, 'Console');
      assert.deepEqual(rDock.layout.infoLines, [{ entity: 'sensor.temp', attribute: '', label: 'Temp', before: '' }]);
      assert.strictEqual(rDock.layout.remoteWakeFix, 'off');

      // 3. Applying 'cards' enables wide app cards, transparency & focus pulse.
      home.setLayout({ preset: 'cards' }, function (rCards) {
        assert.strictEqual(rCards.ok, true);
        assert.strictEqual(rCards.layout.appCards, true);
        assert.strictEqual(rCards.layout.cardFade, 40);
        assert.strictEqual(rCards.layout.focusPulse, true);
        assert.deepEqual(rCards.layout.hiddenRows, seededHidden);

        // 4. Applying 'full' without HA keeps haRow false; with HA available it enables haRow.
        home.setLayout({ preset: 'full' }, function (rFullNoHa) {
          assert.strictEqual(rFullNoHa.ok, true);
          assert.strictEqual(rFullNoHa.layout.livePreview, true);
          assert.strictEqual(rFullNoHa.layout.picture, true);
          assert.strictEqual(rFullNoHa.layout.haRow, false);

          haAvail = true;
          home.status(function (stHa) {
            var fullHa = stHa.layoutPresets.filter(function (p) { return p.id === 'full'; })[0];
            assert.strictEqual(fullHa.settings.haRow, true);
            home.setLayout({ preset: 'full' }, function (rFullHa) {
              assert.strictEqual(rFullHa.ok, true);
              assert.strictEqual(rFullHa.layout.haRow, true);
              assert.deepEqual(rFullHa.layout.hiddenRows, seededHidden.filter(function (r) { return r !== 'ha'; }), 'only the Home Assistant row is added');

              // 5. Undo via rDock.previous restores original visual state.
              home.setLayout(rDock.previous, function (rUndo) {
                assert.strictEqual(rUndo.ok, true);
                assert.strictEqual(rUndo.layout.darkening, 85);
                assert.strictEqual(rUndo.layout.view, 'standard');
                assert.strictEqual(rUndo.layout.appCards, false);
                assert.strictEqual(rUndo.layout.livePreview, false);
                assert.strictEqual(rUndo.layout.haRow, false);

                // 6. Unknown preset rejects cleanly without changing saved layout.
                home.setLayout({ preset: 'nonexistent' }, function (rBad) {
                  assert.strictEqual(rBad.ok, false);
                  home.status(function (stAfter) {
                    assert.strictEqual(stAfter.layout.darkening, 85);
                    done();
                  });
                });
              });
            });
          });
        });
      });
    });
  });
}

runAll(function () {
  console.log('test-home-presets.js OK');
});
