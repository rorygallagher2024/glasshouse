/**
 * test/test-samrescan.js - sam is made to read its apps again by nudging
 * configd's blocked-app list, which is put back exactly as LG had it; without
 * the list (webOS 4) the caller is told to restart sam instead (#366). One app
 * is reread with a block and a release, the release always sent after a block
 * and tried again if refused.
 *
 * Strict ES5: runs on node 0.12.
 */
require('./fake-clock').install();
var assert = require('assert');
var samrescan = require('../server/lib/samrescan');

console.log('Running test-samrescan.js ...');

var KEY = samrescan.KEY, NUDGE = samrescan.NUDGE_ID;

// A configd holding the list (or not), recording each list written to it.
function fakeTV(list, opts) {
  opts = opts || {};
  var tv = { list: list, writes: [], failWrites: opts.failWrites || 0,
             // sam's block and release: the calls made, in order, and whether
             // sam has the call at all (webOS 4 answers neither).
             samCalls: [], hasBlock: opts.hasBlock !== false, failReleases: opts.failReleases || 0,
             // webOS 8.4.0 (a G3) and 9.2.2 (a C2): the block, and no release.
             hasRelease: opts.hasRelease !== false,
             blockAnswerLost: !!opts.blockAnswerLost, blocked: {} };
  tv.luna = function (uri, payload, cb) {
    var r;
    if (uri === 'com.webos.applicationManager/blockSystemApp' || uri === 'com.webos.applicationManager/releaseBlockSystemApp') {
      var m = uri.split('/')[1];
      tv.samCalls.push(m + ' ' + payload.id);
      if (!tv.hasBlock || (m === 'releaseBlockSystemApp' && !tv.hasRelease)) r = { returnValue: false, errorText: 'Unknown method' };
      else if (m === 'releaseBlockSystemApp' && tv.failReleases > 0 && tv.blocked[payload.id]) { tv.failReleases--; r = { returnValue: false }; }
      else {
        tv.blocked[payload.id] = m === 'blockSystemApp';
        // A block sam made but whose answer never came back, as when the call times out.
        r = m === 'blockSystemApp' && tv.blockAnswerLost ? null : { returnValue: true };
      }
    } else if (uri === 'com.webos.service.config/getConfigs') {
      var configs = {};
      if (tv.list) configs[KEY] = tv.list.slice();
      r = tv.list ? { returnValue: true, configs: configs } : { returnValue: true, configs: {}, missingConfigs: [KEY] };
    } else if (uri === 'com.webos.service.config/setConfigs') {
      if (tv.failWrites > 0 && tv.writes.length) { tv.failWrites--; r = { returnValue: false }; }
      else { tv.list = payload.configs[KEY].slice(); r = { returnValue: true }; }
      tv.writes.push(payload.configs[KEY].slice());
    } else {
      r = { returnValue: true };
    }
    setTimeout(function () { cb(r); }, 1);
  };
  return tv;
}

// A failure inside a timer would otherwise hang the suite rather than fail it.
function checked(fn) {
  return function (arg) {
    try { fn(arg); } catch (e) {
      console.error('  ✗ ' + e.message);
      process.exit(1);
    }
  };
}

var steps = [];
function step(fn) { steps.push(fn); }
function next() { var f = steps.shift(); if (f) f(); else { console.log('ALL test-samrescan.js assertions passed!\n'); process.exit(0); } }

// 1. No list (webOS 4): nothing written, and the caller restarts sam.
step(function () {
  var tv = fakeTV(null);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  samrescan.refresh(null, checked(function (ok) {
    assert.strictEqual(ok, false);
    assert.strictEqual(tv.writes.length, 0, 'nothing written to configd');
    console.log('  ✓ without the list, nothing is written and the caller restarts sam');
    next();
  }));
});

// 1b. No list in configd, but sam reads it (webOS 7): the nudge starts from
// the country's list sam blocks meanwhile, and leaves exactly that behind.
var fs = require('fs');
var os = require('os');
var path = require('path');
var tmpDirs = [];
function samFiles(samText, countries, hasBlock) {
  var dir = path.join(os.tmpdir(), 'samrescan-' + process.pid + '-' + tmpDirs.length);
  tmpDirs.push(dir);
  fs.mkdirSync(dir);
  fs.mkdirSync(path.join(dir, 'lists'));
  fs.writeFileSync(path.join(dir, 'sam'), samText);
  if (hasBlock) fs.writeFileSync(path.join(dir, 'block.schema'), '{}');
  Object.keys(countries).forEach(function (c) {
    fs.writeFileSync(path.join(dir, 'lists', c + '.json'), JSON.stringify({ blocked_applist: countries[c] }));
  });
  return { samBin: path.join(dir, 'sam'), countryLists: path.join(dir, 'lists'), blockSchema: path.join(dir, 'block.schema') };
}
function removeSamFiles() {
  tmpDirs.forEach(function (dir) {
    fs.readdirSync(path.join(dir, 'lists')).forEach(function (f) { fs.unlinkSync(path.join(dir, 'lists', f)); });
    fs.rmdirSync(path.join(dir, 'lists'));
    fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
    fs.rmdirSync(dir);
  });
  tmpDirs = [];
}
step(function () {
  var tv = fakeTV(null);
  var f = samFiles('\u0000no_' + KEY + '\u0000', { IND: ['com.webos.app.livepick-full', 'google.assistant.promo'] });
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5, samBin: f.samBin, countryLists: f.countryLists, blockSchema: f.blockSchema });
  samrescan.refresh(null, checked(function (ok) {
    assert.strictEqual(ok, true);
    assert.deepEqual(tv.writes[0], ['com.webos.app.livepick-full', 'google.assistant.promo', NUDGE]);
    assert.deepEqual(tv.list, ['com.webos.app.livepick-full', 'google.assistant.promo']);
    console.log('  ✓ with no list in configd, the nudge starts from the country\'s list sam blocks');
    next();
  }));
});
step(function () {
  var tv = fakeTV(null);
  var f = samFiles('a sam without the key', { IND: ['netflix'] });
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5, samBin: f.samBin, countryLists: f.countryLists, blockSchema: f.blockSchema });
  samrescan.refresh(null, checked(function (ok) {
    assert.strictEqual(ok, false);
    assert.strictEqual(tv.writes.length, 0, 'nothing written for a sam that does not read the list');
    var tv2 = fakeTV(null);
    var f2 = samFiles(KEY, { IND: ['netflix'], GBR: [] });
    samrescan.init({ luna: tv2.luna, nudgeMs: 5, pollMs: 5, samBin: f2.samBin, countryLists: f2.countryLists, blockSchema: f2.blockSchema });
    samrescan.refresh(null, checked(function (ok2) {
      assert.strictEqual(ok2, false);
      assert.strictEqual(tv2.writes.length, 0, 'nothing written where the country is not clear');
      // webOS 10 and 11: sam has blockSystemApp, and ignores the list.
      var tv3 = fakeTV(null);
      var f3 = samFiles(KEY, { GRC: [] }, true);
      samrescan.init({ luna: tv3.luna, nudgeMs: 5, pollMs: 5, samBin: f3.samBin, countryLists: f3.countryLists, blockSchema: f3.blockSchema });
      samrescan.refresh(null, checked(function (ok3) {
        assert.strictEqual(ok3, false);
        assert.strictEqual(tv3.writes.length, 0, 'nothing written where sam rereads app by app');
        removeSamFiles();
        console.log('  ✓ no country list is used where sam does not read the key, has blockSystemApp, or two countries are kept');
        next();
      }));
    }));
  }));
});

// 2. LG's own entries are put back exactly, after the nudge id was added.
step(function () {
  var tv = fakeTV(['com.webos.app.roomconnect', 'netflix']);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  samrescan.refresh(null, checked(function (ok) {
    assert.strictEqual(ok, true);
    assert.deepEqual(tv.writes[0], ['com.webos.app.roomconnect', 'netflix', NUDGE]);
    assert.deepEqual(tv.list, ['com.webos.app.roomconnect', 'netflix']);
    console.log('  ✓ the nudge adds an id no app has, then puts LG\'s list back exactly');
    next();
  }));
});

// 3. A nudge id left by a run cut short is not kept as LG's.
step(function () {
  var tv = fakeTV(['netflix', NUDGE]);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  samrescan.refresh(null, checked(function () {
    assert.deepEqual(tv.list, ['netflix']);
    console.log('  ✓ a nudge id left behind is dropped, not put back');
    next();
  }));
});

// 4. Waits for sam to catch up, and gives up so the caller can restart it.
step(function () {
  var tv = fakeTV([]);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  var asked = 0;
  samrescan.refresh(function (done) { asked++; done(asked >= 3); }, checked(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(asked, 3, 'asked until sam had it');
    samrescan.refresh(function (done) { done(false); }, checked(function (ok2) {
      assert.strictEqual(ok2, false, 'never caught up');
      assert.deepEqual(tv.list, [], 'the list is back even so');
      console.log('  ✓ it waits for sam to have the change, and gives up if it never does');
      next();
    }));
  }));
});

// 5. Two at once: the second does not read the list mid-nudge.
step(function () {
  var tv = fakeTV(['netflix']);
  samrescan.init({ luna: tv.luna, nudgeMs: 20, pollMs: 5 });
  var done = 0;
  function both() {
    if (++done < 2) return;
    tv.writes.forEach(function (w) {
      assert.ok(w.filter(function (id) { return id === NUDGE; }).length <= 1, 'one nudge id at most: ' + w);
    });
    assert.deepEqual(tv.list, ['netflix']);
    console.log('  ✓ nudges asked for together run one after another');
    next();
  }
  samrescan.refresh(null, checked(both));
  samrescan.refresh(null, checked(both));
});

// 6. A failed restore is tried again.
step(function () {
  var tv = fakeTV(['netflix'], { failWrites: 1 });
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  samrescan.refresh(null, checked(function (ok) {
    assert.strictEqual(ok, true);
    assert.deepEqual(tv.list, ['netflix']);
    console.log('  ✓ putting the list back is tried again if configd refuses it');
    next();
  }));
});

// 7. One app: a release to ask whether sam has one, a block then a release,
//    nothing written to configd, and the caller waits for sam to report the change.
step(function () {
  var tv = fakeTV([]);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  var asked = 0;
  samrescan.rereadApp('com.webos.app.screensaver', function (done) { asked++; done(asked >= 2); }, checked(function (ok) {
    assert.strictEqual(ok, true);
    assert.deepEqual(tv.samCalls, ['releaseBlockSystemApp com.webos.app.screensaver', 'blockSystemApp com.webos.app.screensaver', 'releaseBlockSystemApp com.webos.app.screensaver']);
    assert.strictEqual(tv.blocked['com.webos.app.screensaver'], false, 'released');
    assert.strictEqual(tv.writes.length, 0, 'the configd list is not touched');
    assert.strictEqual(asked, 2, 'asked until sam had it');
    console.log('  ✓ one app is reread with a block then a release, and the change waited for');
    next();
  }));
});

// 8. sam without either call (webOS 4): the release is unknown, so nothing is
//    blocked, and the caller falls back.
step(function () {
  var tv = fakeTV(null, { hasBlock: false });
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  samrescan.rereadApp('com.webos.app.screensaver', null, checked(function (ok) {
    assert.strictEqual(ok, false);
    assert.deepEqual(tv.samCalls, ['releaseBlockSystemApp com.webos.app.screensaver']);
    console.log('  ✓ where sam has neither call nothing is blocked, and the caller falls back');
    next();
  }));
});

// 8a. sam with the block and no release (a G3 on webOS 8.4.0, #1493; a C2 on
//     9.2.2): nothing is blocked, as nothing could release it, and the answer
//     is kept for the next app.
step(function () {
  var tv = fakeTV(null, { hasRelease: false });
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  samrescan.rereadApp('com.webos.app.home', null, checked(function (ok) {
    assert.strictEqual(ok, false, 'the caller falls back');
    assert.deepEqual(tv.samCalls, ['releaseBlockSystemApp com.webos.app.home']);
    assert.strictEqual(tv.blocked['com.webos.app.home'], undefined, 'LG\'s Home is never blocked');
    samrescan.rereadApp('com.webos.app.screensaver', null, checked(function (ok2) {
      assert.strictEqual(ok2, false);
      assert.strictEqual(tv.samCalls.length, 1, 'not asked again');
      console.log('  ✓ where sam can block but not release, nothing is blocked');
      next();
    }));
  }));
});

// 8b. A block sam made whose answer was lost is released all the same.
step(function () {
  var tv = fakeTV([], { blockAnswerLost: true });
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  samrescan.rereadApp('com.webos.app.screensaver', null, checked(function (ok) {
    assert.strictEqual(ok, false, 'the caller falls back');
    assert.strictEqual(tv.blocked['com.webos.app.screensaver'], false, 'not left blocked');
    console.log('  ✓ a block whose answer was lost is released all the same');
    next();
  }));
});

// 9. A refused release is tried again, so the app is not left blocked.
step(function () {
  var tv = fakeTV([], { failReleases: 2 });
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  samrescan.rereadApp('com.webos.app.screensaver', null, checked(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(tv.samCalls.length, 5, 'the release asked first, one block, three releases');
    assert.strictEqual(tv.blocked['com.webos.app.screensaver'], false, 'released in the end');
    console.log('  ✓ a refused release is tried again until the app is unblocked');
    next();
  }));
});

// 10. sam never reports the change: released even so, and the caller falls back.
step(function () {
  var tv = fakeTV([]);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5 });
  samrescan.rereadApp('com.webos.app.screensaver', function (done) { done(false); }, checked(function (ok) {
    assert.strictEqual(ok, false);
    assert.strictEqual(tv.blocked['com.webos.app.screensaver'], false, 'not left blocked');
    console.log('  ✓ if sam never reports the change the app is still released and the caller falls back');
    next();
  }));
});

// 11. An HDMI input without an active video signal (e.g. asleep device with PHY Lock[0]) is not reopened after sam restarts for tile hiding.
step(function () {
  var hdmiDir = path.join(os.tmpdir(), 'samrescan-hdmi-' + process.pid);
  fs.mkdirSync(hdmiDir);
  fs.mkdirSync(path.join(hdmiDir, 'port2'));
  // port 2 corresponds to HDMI 2 in HDMI_BASE_MAP
  fs.writeFileSync(path.join(hdmiDir, 'port2', 'status'), '[PHY Info]=> PHY Lock[0]\nis5Vconnected[1]\n');

  var tv = fakeTV(null);
  var launches = [];
  tv.luna = (function (inner) {
    return function (uri, payload, cb) {
      if (uri === 'com.webos.applicationManager/getForegroundAppInfo') return cb({ returnValue: true, appId: 'com.webos.app.hdmi2' });
      if (uri === 'com.webos.applicationManager/launch') { launches.push(payload.id); return cb({ returnValue: true }); }
      inner(uri, payload, cb);
    };
  })(tv.luna);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5, portStatusDir: hdmiDir,
                   exec: function (file, args, opts, cb) { process.nextTick(function () { cb(null); }); } });

  assert.strictEqual(samrescan.hasHdmiSignal('com.webos.app.hdmi2'), false, 'PHY Lock 0 is not active');
  assert.strictEqual(samrescan.hasHdmiSignal('netflix'), true, 'non-HDMI is always ok');
  assert.strictEqual(samrescan.hasHdmiSignal('com.webos.app.hdmi1'), true, 'missing status file is ok');

  // With active PHY Lock[1], it counts as a signal.
  fs.writeFileSync(path.join(hdmiDir, 'port2', 'status'), '[PHY Info]=> PHY Lock[1]\nis5Vconnected[1]\n');
  assert.strictEqual(samrescan.hasHdmiSignal('com.webos.app.hdmi2'), true, 'PHY Lock 1 is active');
  fs.unlinkSync(path.join(hdmiDir, 'port2', 'status'));
  fs.rmdirSync(path.join(hdmiDir, 'port2'));
  fs.rmdirSync(hdmiDir);
  console.log('  \u2713 an HDMI input counts as having a signal only with PHY Lock[1]');
  next();
});

// 11b. Neither the nudge nor the block and release (webOS 7 for Glasshouse Home,
//      #1412): sam is restarted, the app in front opened again afterwards.
step(function () {
  var tv = fakeTV(null, { hasBlock: false });
  var commands = [];
  tv.luna = (function (inner) {
    return function (uri, payload, cb) {
      if (uri === 'com.webos.applicationManager/getForegroundAppInfo') return cb({ returnValue: true, appId: 'netflix' });
      if (uri === 'com.webos.applicationManager/launch') { commands.push('launch ' + payload.id); return cb({ returnValue: true }); }
      inner(uri, payload, cb);
    };
  })(tv.luna);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5,
                   exec: function (file, args, opts, cb) { commands.push(args[1]); process.nextTick(function () { cb(null); }); } });
  var asked = 0;
  samrescan.restart(function (done) { asked++; done(asked >= 2); }, checked(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(commands.length, 3, 'the restart, its dependents started again, then the app in front: ' + commands.join(' | '));
    assert.ok(commands[0].indexOf('sam.service') !== -1, 'the restart names the unit');
    assert.ok(commands[1].indexOf('is-failed') !== -1, 'a dependent unit left failed is started again');
    assert.ok(commands[1].indexOf('restart --no-block extinput-integration.service') !== -1,
      'the HDMI input service subscribes to the new sam');
    assert.strictEqual(commands[2], 'launch netflix');
    assert.strictEqual(asked, 2, 'asked until sam had it');
    console.log('  \u2713 with neither nudge nor block and release, sam is restarted and the app in front opened again');
    next();
  }));
});

// 11c. sam never comes back, or Home was in front: nothing is launched, and the
//     caller is told the restart did not take.
step(function () {
  var tv = fakeTV(null);
  var launches = [];
  tv.luna = (function (inner) {
    return function (uri, payload, cb) {
      if (uri === 'com.webos.applicationManager/getForegroundAppInfo') return cb({ returnValue: true, appId: 'com.webos.app.home' });
      if (uri === 'com.webos.applicationManager/launch') { launches.push(payload.id); return cb({ returnValue: true }); }
      inner(uri, payload, cb);
    };
  })(tv.luna);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5,
                   exec: function (file, args, opts, cb) { process.nextTick(function () { cb(null); }); } });
  samrescan.restart(function (done) { done(false); }, checked(function (ok) {
    assert.strictEqual(ok, false, 'not left thinking sam came back');
    assert.deepEqual(launches, [], 'Home is not launched again');
    console.log('  \u2713 a restart sam does not come back from is reported, and Home in front is not launched again');
    next();
  }));
});

// 12. Realtek /proc/lgtv-driver/hdmi_status matches hwport rather than HDMI_BASE_MAP.
step(function () {
  var missingHdmi20 = path.join(os.tmpdir(), 'samrescan-no-hdmi20-' + process.pid);
  var rtkDir = path.join(os.tmpdir(), 'samrescan-rtk-' + process.pid);
  fs.mkdirSync(rtkDir);
  // HDMI 1 is on hdmi.p0 (hwport:1) while hdmi.p3 has hwport:4 (opposite of HDMI_BASE_MAP)
  fs.writeFileSync(path.join(rtkDir, 'hdmi.p0'), 'hpd_state : 1\nhwport:1\nphy_lock_status:0\n');
  fs.writeFileSync(path.join(rtkDir, 'hdmi.p3'), 'hpd_state : 1\nhwport:4\nphy_lock_status:1\n');

  var tv = fakeTV(null);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5,
                   portStatusDir: missingHdmi20, realtekStatusDir: rtkDir,
                   exec: function (file, args, opts, cb) { process.nextTick(function () { cb(null); }); } });

  assert.strictEqual(samrescan.hasHdmiSignal('com.webos.app.hdmi1'), false, 'Realtek matches hwport:1 with phy_lock_status:0');
  fs.writeFileSync(path.join(rtkDir, 'hdmi.p0'), 'hpd_state : 1\nhwport:1\nphy_lock_status:1\n');
  fs.writeFileSync(path.join(rtkDir, 'hdmi.p3'), 'hpd_state : 1\nhwport:4\nphy_lock_status:0\n');
  assert.strictEqual(samrescan.hasHdmiSignal('com.webos.app.hdmi1'), true, 'Realtek matches hwport:1 with phy_lock_status:1');

  fs.unlinkSync(path.join(rtkDir, 'hdmi.p0'));
  fs.unlinkSync(path.join(rtkDir, 'hdmi.p3'));
  fs.rmdirSync(rtkDir);
  console.log('  \u2713 Realtek hdmi_status follows hwport and phy_lock_status');
  next();
});

// 13. canRereadApp and rereadApps handle multiple apps sequentially via blockSystemApp.
step(function () {
  var schemaDir = path.join(os.tmpdir(), 'samrescan-rereadapps-' + process.pid);
  fs.mkdirSync(schemaDir);
  var schema = path.join(schemaDir, 'app.block.schema');
  var missing = path.join(schemaDir, 'missing.schema');
  fs.writeFileSync(schema, '{"properties":{"id":{},"forceBlockSystemApp":{}}}');

  var tv = fakeTV(null);
  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5, blockSchema: missing });
  assert.strictEqual(samrescan.canRereadApp(), false, 'missing schema means cannot rereadApp');

  samrescan.init({ luna: tv.luna, nudgeMs: 5, pollMs: 5, blockSchema: schema });
  assert.strictEqual(samrescan.canRereadApp(), true, 'present schema means canRereadApp');

  samrescan.rereadApps([], null, checked(function (emptyOk) {
    assert.strictEqual(emptyOk, false, 'empty list returns false');
    var checkedIds = [];
    samrescan.rereadApps(['app.a', 'app.b'], function (id) {
      return function (done) {
        checkedIds.push(id);
        done(tv.blocked[id] === false);
      };
    }, checked(function (ok) {
      assert.strictEqual(ok, true, 'rereads all apps in order');
      assert.deepEqual(tv.samCalls, [
        'releaseBlockSystemApp app.a',
        'blockSystemApp app.a', 'releaseBlockSystemApp app.a',
        'blockSystemApp app.b', 'releaseBlockSystemApp app.b'
      ]);
      assert.deepEqual(checkedIds, ['app.a', 'app.b']);

      // Stops on first failure without touching later apps.
      var tvFail = fakeTV(null, { hasBlock: false });
      samrescan.init({ luna: tvFail.luna, nudgeMs: 5, pollMs: 5, blockSchema: schema });
      samrescan.rereadApps(['app.a', 'app.b'], null, checked(function (okFail) {
        assert.strictEqual(okFail, false, 'stops on refusal');
        assert.ok(tvFail.samCalls.every(function (c) { return c.indexOf('app.b') === -1; }), 'never tries second app after first fails');
        fs.unlinkSync(schema);
        fs.rmdirSync(schemaDir);
        console.log('  \u2713 canRereadApp and rereadApps reread apps sequentially and stop on refusal');
        next();
      }));
    }));
  }));
});

// readsList: whether sam's binary names the list (#1698), and null where it cannot be read.
step(function () {
  var watches = samFiles('...profile.blockedAppList...', {}, false);
  samrescan.init({ luna: null, samBin: watches.samBin, blockSchema: watches.blockSchema });
  assert.strictEqual(samrescan.readsList(), true, 'a 7.6.0 sam names the list');
  var a2 = samFiles('no such key here', {}, false);
  samrescan.init({ luna: null, samBin: a2.samBin, blockSchema: a2.blockSchema });
  assert.strictEqual(samrescan.readsList(), false, 'a 7.3.0 sam does not');
  assert.strictEqual(samrescan.canRereadApp(), false, 'and has no blockSystemApp');
  samrescan.init({ luna: null, samBin: '/nonexistent/sam' });
  assert.strictEqual(samrescan.readsList(), null, 'an unreadable binary says nothing');
  removeSamFiles();
  console.log('  \u2713 readsList tells whether sam watches profile.blockedAppList');
  next();
});

next();
