/*
 * test/test-homebar.js - Glasshouse Bar (lib/homebar): chosen, LG's Home is
 * given its place back, the app installed and the Home key pointed at it, and
 * it is kept loaded; a step that fails leaves the TV as it was; switched off,
 * the Home key is LG's again and the app removed. While chosen, an app that
 * closes goes back to the last input.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var homebar = require('../server/lib/homebar');
var waitFor = require('./wait-for').waitFor;

console.log('Running test-homebar.js ...');

var dir = path.join(os.tmpdir(), 'homebar-' + process.pid);
fs.mkdirSync(dir);
var events = [], launches = [], homeKey = '', allowed = true, keyRefused = false, homeOn = true, homeFront = false, preloads = 0, byKey = false, lastCard = '', systemLastInput = '';
// webOS 11: the Home key's library changed by lib/guidepatch, which applyKeys does as the choice stands.
// general.lastAppHandlerPolicy, null on a TV without it; policyRefused has the TV refuse a write.
var policy = null, policyWrites = [], policyRefused = false, policyUnread = false, policyRaw = '';
var barHome = '', homeToInput = false;
var relay = false, relayWants = [], usesPress = false, lgHomes = 0;
var native = false, libraryOn = false, libraryRefused = false;
function FakeSub() { this.handlers = {}; }
FakeSub.prototype.start = function () { events.push('watch running'); sub = this; };
var sub = null;
homebar.init({
  luna: function (uri, params, cb) {
    if (uri === 'com.webos.service.settings/setSystemSettings') {
      assert.strictEqual(params.category, 'general');
      policyWrites.push(params.settings.lastAppHandlerPolicy);
      if (!policyRefused) policy = params.settings.lastAppHandlerPolicy;
      return setImmediate(function () { cb({ returnValue: !policyRefused }); });
    }
    if (uri === 'com.webos.service.settings/getSystemSettings' && params.keys[0] === 'lastAppHandlerPolicy') {
      return setImmediate(function () { if (policyRaw) return cb(null, policyRaw); cb(policyUnread ? null : policy === null ? { returnValue: false } : { returnValue: true, settings: { lastAppHandlerPolicy: policy } }); });
    }
    if (uri === 'com.webos.service.settings/getSystemSettings') {
      return setImmediate(function () { cb({ returnValue: true, settings: systemLastInput ? { lastInputApp: systemLastInput } : {} }); });
    }
    if (uri === 'com.webos.applicationManager/launch' && params.preload === 'full') preloads++;
    else if (uri === 'com.webos.applicationManager/launch') {
      launches.push(params);
      events.push('launch ' + params.id);
      if (params.id === lastCard || params.id === systemLastInput) setTimeout(function () { homeFront = false; }, 10);
    }
    setImmediate(function () { cb({ returnValue: true }); });
  },
  stateDir: dir,
  Subscription: FakeSub,
  delaysMs: 10,
  app: function (action, cb) { events.push(action + ' app'); setImmediate(function () { cb({ ok: true }); }); },
  setHomeKey: function (id, cb) {
    if (keyRefused) return setImmediate(function () { cb({ ok: false }); });
    homeKey = id;
    events.push('Home key ' + (id || 'LG'));
    setImmediate(function () { cb({ ok: true }); });
  },
  allowed: function () { return allowed; },
  native: function () { return native; },
  nativeOn: function () { return libraryOn; },
  applyKeys: function (cb) {
    events.push('keys ' + (homebar.enabled() ? 'bar' : 'LG'));
    if (!libraryRefused) libraryOn = homebar.enabled();
    setImmediate(function () { cb(true); });
  },
  relay: function () { return relay; },
  relayWant: function (on) { relayWants.push(on); },
  usePress: function () { return usesPress; },
  openLgHome: function () { lgHomes++; },
  holdMs: 40,
  standing: function () { return 'tried'; },
  homeInFront: function () { return homeFront; },
  lastCardApp: function () { return lastCard; },
  homeOff: function (cb) { events.push(homeOn ? 'Glasshouse Home off' : 'LG Home already'); homeOn = false; setImmediate(function () { cb({ ok: true }); }); },
  byKey: function () { return byKey; },
  homeToInput: function () { return homeToInput; },
  lastAppRetryMs: [20, 20, 20],
  barHome: function () { return barHome; }
});

var steps = [
  function (next) {
    assert.strictEqual(homebar.besideHome(), '', 'a Home press opens the Bar only where lib/home.js says');
    barHome = 'com.webos.app.home';
    assert.strictEqual(homebar.besideHome(), 'com.webos.app.home');
    allowed = false;
    assert.strictEqual(homebar.besideHome(), '', 'and where the Bar is offered');
    allowed = true;
    barHome = '';
    next();
  },
  function (next) {
    allowed = false;
    homebar.enable(function (r) {
      assert.strictEqual(r.ok, false, 'not offered where the input bar is not');
      assert.deepEqual(events, []);
      allowed = true;
      next();
    });
  },
  function (next) {
    keyRefused = true;
    homebar.enable(function (r) {
      assert.strictEqual(r.ok, false);
      assert.deepEqual(events, ['install app', 'Glasshouse Home off', 'remove app'], 'the app taken away again');
      assert.strictEqual(homebar.enabled(), false);
      assert.strictEqual(launches.length, 0);
      keyRefused = false;
      events = [];
      console.log('  ✓ not offered where the input bar is not, and a refused Home key leaves the TV as it was');
      next();
    });
  },
  function (next) {
    homebar.enable(function (r) {
      assert.strictEqual(r.ok, true, r.error);
      assert.deepEqual(events, ['install app', 'LG Home already', 'Home key com.tvweb.homebar', 'watch running']);
      assert.strictEqual(launches.length, 0, 'does not pop up the bar when Home was not in front');
      assert.strictEqual(homebar.enabled(), true);
      assert.deepEqual(homebar.status(), { enabled: true, offered: true, standing: 'tried' });
      // Not running: preloaded, and again after it closes.
      sub.handlers.message({ running: [] });
      waitFor(function () { return preloads === 1; }, function () {
        sub.handlers.message({ running: [{ id: 'com.tvweb.homebar' }] });
        sub.handlers.message({ running: [] });
        waitFor(function () { return preloads === 2; }, function () {
          console.log('  ✓ chosen, the Home key opens it and it is kept loaded');
          next();
        }, 'a preload after a close', 3000);
      }, 'the first preload', 2000);
    });
  },
  function (next) {
    events = [];
    homebar.disable(function (r) {
      assert.strictEqual(r.ok, true, r.error);
      assert.deepEqual(events, ['Home key LG', 'remove app']);
      assert.strictEqual(homeKey, '');
      assert.strictEqual(homebar.enabled(), false);
      // Closed now, nothing is preloaded.
      var before = preloads;
      sub.handlers.message({ running: [{ id: 'com.tvweb.homebar' }] });
      sub.handlers.message({ running: [] });
      setTimeout(function () {
        assert.strictEqual(preloads, before, 'not preloaded once switched off');
        console.log('  ✓ switched off, the Home key is LG\'s again, the app removed and nothing preloaded');
        next();
      }, 100);
    });
  },
  // webOS 11: the remote key filter is LG's own, the Home key's library is changed instead.
  function (next) {
    allowed = false; native = true; events = [];
    assert.deepEqual(homebar.status(), { enabled: false, offered: true, standing: 'tried', native: true });
    homebar.enable(function (r) {
      assert.strictEqual(r.ok, true, r.error);
      assert.deepEqual(events, ['install app', 'LG Home already', 'keys bar']);
      assert.strictEqual(homebar.enabled(), true);
      assert.strictEqual(libraryOn, true, 'the Home key\'s library is changed');
      assert.strictEqual(homeKey, '', 'and no key filter is touched');
      events = [];
      homebar.disable(function (r2) {
        assert.strictEqual(r2.ok, true, r2.error);
        assert.deepEqual(events, ['keys LG', 'remove app']);
        assert.strictEqual(libraryOn, false, 'LG\'s library is back');
        assert.strictEqual(homebar.enabled(), false);
        console.log('  ✓ on webOS 11 chosen, the Home key\'s library is changed, and switched off it is put back');
        next();
      });
    });
  },
  function (next) {
    libraryRefused = true; events = [];
    homebar.enable(function (r) {
      assert.strictEqual(r.ok, false, 'a change the TV did not take is a failure');
      assert.deepEqual(events, ['install app', 'LG Home already', 'keys bar', 'keys LG', 'remove app'], 'the app taken away again');
      assert.strictEqual(homebar.enabled(), false);
      libraryRefused = false; native = false; allowed = true; events = [];
      console.log('  ✓ on webOS 11 a change the TV did not take leaves the TV as it was');
      next();
    });
  },
  // webOS 2: no key filter, the Magic Remote's Home taken by lib/homerelay.
  function (next) {
    allowed = false; relay = true; events = []; launches = [];
    var loads = preloads;
    homebar.homeKey(true);
    assert.strictEqual(launches.length, 0, 'the button is not the Bar\'s until it is chosen');
    homebar.enable(function (r) {
      assert.strictEqual(r.ok, true, r.error);
      assert.deepEqual(events, ['install app', 'LG Home already']);
      assert.deepEqual(relayWants, [true], 'the button is taken');
      assert.strictEqual(homeKey, '', 'and no key filter is touched');
      assert.ok(homebar.status().relay, 'the dashboards say which remote opens it');
      launches = [];
      homebar.homeKey(true);
      homebar.homeKey(false);
      assert.strictEqual(launches.length, 1, 'opened as the button goes down');
      assert.strictEqual(launches[0].id, 'com.tvweb.homebar');
      assert.ok(launches[0].params.press > 0, 'with a number of its own');
      usesPress = true;
      homebar.homeKey(true);
      homebar.homeKey(false);
      assert.strictEqual(launches.length, 1, 'a press that ended the screen saver opens nothing');
      usesPress = false;
      // Loaded, its page would stand in front of Live TV and take its buttons.
      homebar.poke();
      homebar.runningChanged({ running: [{ id: 'com.tvweb.homebar' }] });
      homebar.runningChanged({ running: [] });
      setTimeout(function () {
        assert.strictEqual(preloads, loads, 'never loaded ahead of a press');
        assert.strictEqual(lgHomes, 0, 'a short press is not a held one');
        // A busy server gets to the timer of a held button before it reads the release.
        homebar.homeKey(true);
        setTimeout(function () { homebar.homeKey(false); }, 80);
        setTimeout(function () {
          assert.strictEqual(lgHomes, 0, 'nor is one whose release was read late');
          homebar.homeKey(true);
          waitFor(function () { return lgHomes === 1; }, function () {
            homebar.homeKey(false);
            assert.strictEqual(launches[launches.length - 1].params.press > 0, true);
            assert.strictEqual(homebar.openLgHome(), true, 'its LG Home tile');
            assert.strictEqual(lgHomes, 2);
            homebar.disable(function (r2) {
              assert.strictEqual(r2.ok, true, r2.error);
              assert.deepEqual(relayWants, [true, false], 'the button is LG\'s again');
              assert.strictEqual(homebar.openLgHome(), false);
              allowed = true;
              assert.strictEqual(homebar.status().relay, undefined, 'never where the key filter opens it');
              relay = false; events = [];
              console.log('  ✓ on webOS 2 the Magic Remote\'s Home opens it, and a held one opens LG\'s Home');
              next();
            });
          }, 'a held button', 2000);
        }, 300);
      }, 80);
    });
  },
  // A remote key set to open it, beside Glasshouse Home (#1499).
  function (next) {
    byKey = true;
    var before = preloads;
    homebar.keySet();
    assert.deepEqual(homebar.status(), { enabled: false, offered: true, standing: 'tried', byKey: true });
    sub.handlers.message({ running: [{ id: 'com.tvweb.homebar' }] });
    sub.handlers.message({ running: [] });
    waitFor(function () { return preloads > before; }, function () {
      homebar.enable(function (r) {
        assert.strictEqual(r.ok, true, r.error);
        events = [];
        homebar.disable(function (r2) {
          assert.strictEqual(r2.ok, true, r2.error);
          assert.deepEqual(events, ['Home key LG'], 'its app stays while a key opens it');
          var after = preloads;
          sub.handlers.message({ running: [{ id: 'com.tvweb.homebar' }] });
          sub.handlers.message({ running: [] });
          waitFor(function () { return preloads > after; }, function () {
            byKey = false;
            console.log('  ✓ opened by a remote key, it is kept loaded, and its app stays when it stops being the launcher');
            homeOn = true;
            homeFront = true;
            lastCard = 'com.webos.app.hdmi2';
            launches = [];
            events = [];
            homebar.enable(function (r3) {
              assert.strictEqual(r3.ok, true, r3.error);
              assert.strictEqual(homeFront, false, 'waited for Home to move behind the previous app before release');
              assert.deepEqual(events, [
                'install app',
                'launch com.webos.app.hdmi2',
                'Glasshouse Home off',
                'Home key com.tvweb.homebar',
                'launch com.tvweb.homebar'
              ]);
              assert.strictEqual(launches.length, 2);
              assert.strictEqual(launches[0].id, 'com.webos.app.hdmi2');
              assert.strictEqual(launches[1].id, 'com.tvweb.homebar');
              assert.strictEqual(typeof launches[1].params.press, 'number');
              homebar.disable(function () {
                lastCard = '';
                systemLastInput = 'com.webos.app.livetv';
                homeOn = true;
                homeFront = true;
                launches = [];
                events = [];
                homebar.enable(function (r4) {
                  assert.strictEqual(r4.ok, true, r4.error);
                  assert.deepEqual(events, [
                    'install app',
                    'launch com.webos.app.livetv',
                    'Glasshouse Home off',
                    'Home key com.tvweb.homebar',
                    'launch com.tvweb.homebar'
                  ]);
                  systemLastInput = '';
                  homeFront = false;
                  homebar.disable(function () {
                    console.log('  ✓ switching while Glasshouse Home is in front leaves Home for the previous card app before release and launches Glasshouse Bar');
                    next();
                  });
                });
              });
            });
          }, 'a preload for the key after the launcher is switched off', 3000);
        });
      });
    }, 'a preload for the key', 3000);
  },
  // An app that closes goes back to the last input, not LG's Home.
  function (next) {
    var file = path.join(dir, 'homebar.json');
    function kept() { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null; }
    assert.deepEqual(policyWrites, [], 'a TV without the setting is left alone');
    policy = 'lastInputApp';
    homebar.enable(function () {
      setTimeout(function () {
        assert.deepEqual(policyWrites, [], 'nor one that goes back to the last input already');
        assert.deepEqual(kept(), { enabled: true });
        homebar.disable(function () {
          setTimeout(function () {
            assert.deepEqual(policyWrites, []);
            policy = 'idleApp';
            homebar.enable(function () {
              waitFor(function () { return policy === 'lastInputApp'; }, function () {
                assert.deepEqual(kept(), { enabled: true, lastApp: 'idleApp' });
                // Set to LG's Home again behind its back: put right at the next start, LG's own still kept.
                policy = 'idleApp';
                homebar.start();
                waitFor(function () { return policy === 'lastInputApp'; }, function () {
                  // Written again at the next start, as sam can come up without it after a restart of the TV, and settings not answer yet.
                  var writes = policyWrites.length;
                  policyUnread = true;
                  homebar.start();
                  waitFor(function () { return policyWrites.length > writes; }, function () {
                    policyUnread = false;
                    assert.strictEqual(policy, 'lastInputApp');
                    assert.deepEqual(kept(), { enabled: true, lastApp: 'idleApp' }, 'LG\'s own still kept');
                    policyRefused = true;
                    homebar.disable(function (r) {
                      assert.strictEqual(r.ok, true, r.error);
                      setTimeout(function () {
                        assert.strictEqual(homebar.enabled(), false);
                        assert.deepEqual(kept(), { enabled: false, lastApp: 'idleApp' }, 'a refused write is not forgotten');
                        policyRefused = false;
                        homebar.start();
                        waitFor(function () { return policy === 'idleApp' && !kept(); }, function () {
                          console.log('  ✓ while chosen an app that closes goes back to the last input, and LG\'s own choice is put back after');
                          next();
                        }, 'LG\'s choice put back at the next start', 2000);
                      }, 50);
                    });
                  }, 'the same value written again at a start', 2000);
                }, 'the setting put right at a start', 2000);
              }, 'the last input chosen', 2000);
            });
          }, 50);
        });
      }, 50);
    });
  },
  // The same for Glasshouse Home where it asks, LG's value kept through a change of launcher.
  function (next) {
    var file = path.join(dir, 'homebar.json');
    function kept() { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null; }
    homeToInput = true;
    homebar.syncLastApp(function (ok, set) {
      assert.ok(ok && set);
      assert.strictEqual(policy, 'lastInputApp');
      assert.deepEqual(kept(), { enabled: false, lastApp: 'idleApp' });
      // Put back and changed again before the TV has answered.
      homeToInput = false;
      homebar.syncLastApp();
      homeToInput = true;
      homebar.syncLastApp(function () {
        assert.strictEqual(policy, 'lastInputApp');
        assert.deepEqual(kept(), { enabled: false, lastApp: 'idleApp' }, 'LG\'s own not lost');
        homeToInput = false;
        homebar.syncLastApp(function (back, still) {
          assert.ok(back && !still);
          assert.strictEqual(policy, 'idleApp');
          assert.strictEqual(kept(), null);
          policy = null;
          homeToInput = true;
          homebar.syncLastApp(function (fine, without) {
            assert.ok(fine && !without, 'a TV without the setting says so');
            homeToInput = false;
            assert.strictEqual(homebar.lastInputSet(), false);
            console.log('  ✓ Glasshouse Home can have an app that closes go back to the last input too');
            policyRaw = '{"returnValue":false,"errorText":"There is no matched result from DB"}';
            homeToInput = true;
            var writes = policyWrites.length;
            homebar.syncLastApp(function (read, already) {
              assert.ok(read && already, 'a CX without the setting goes back to the last input by itself');
              assert.strictEqual(policyWrites.length, writes, 'and nothing is written');
              policyRaw = '';
              homeToInput = false;
              homebar.syncLastApp(function () { next(); });
            });
          });
        });
      });
    });
  },
  // A C1 (webOS 6.5.3) did not answer the write as the server came up after a full restart.
  function (next) {
    policy = 'idleApp';
    homeToInput = true;
    policyRefused = true;
    homebar.syncLastApp(function (ok) {
      assert.strictEqual(ok, false);
      assert.strictEqual(homebar.lastInputSet(), false, 'not counted on until the TV has taken it');
      policyRefused = false;
      waitFor(function () { return homebar.lastInputSet(); }, function () {
        assert.strictEqual(policy, 'lastInputApp');
        // Uninstalling while one is due: LG's value stays.
        policyRefused = true;
        homebar.syncLastApp(function () {
          policyRefused = false;
          homebar.restoreLastApp(function (ok) {
            assert.ok(ok);
            setTimeout(function () {
              assert.strictEqual(policy, 'idleApp', 'not written again after it was put back');
              homeToInput = false;
              console.log('  ✓ a write the TV did not take is asked for again, but not once it is put back');
              next();
            }, 60);
          });
        });
      }, 'the write asked for again', 2000);
    });
  },
  // No answer to the first read is asked for again too; a refusal, only in the raw reply, is a TV without the setting.
  function (next) {
    policy = 'idleApp';
    homeToInput = true;
    policyUnread = true;
    homebar.syncLastApp(function (ok) {
      assert.strictEqual(ok, false);
      policyUnread = false;
      waitFor(function () { return policy === 'lastInputApp'; }, function () {
        homeToInput = false;
        homebar.syncLastApp(function () {
          policyRaw = '{"returnValue":false}';
          homeToInput = true;
          homebar.syncLastApp(function (fine, set) {
            assert.ok(fine && !set);
            homeToInput = false;
            console.log('  ✓ a read without an answer is asked again, a refused one is not');
            next();
          });
        });
      }, 'the read asked for again', 2000);
    });
  }
];
(function run(i) {
  if (i >= steps.length) {
    fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
    fs.rmdirSync(dir);
    console.log('ALL test-homebar.js assertions passed!');
    process.exit(0);
  }
  steps[i](function () { run(i + 1); });
})(0);
