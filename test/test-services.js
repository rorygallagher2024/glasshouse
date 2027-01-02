/**
 * test/test-services.js - Unit tests for background service debloating subsystem
 */

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var services = require('../server/lib/services');
var waitFor = require('./wait-for').waitFor;

console.log('Running test-services.js ...');

// 1. CATALOG integrity
(function testCatalogIntegrity() {
  assert.strictEqual(Array.isArray(services.CATALOG), true);
  assert.strictEqual(services.CATALOG.length >= 8, true);

  var ids = {};
  for (var i = 0; i < services.CATALOG.length; i++) {
    var item = services.CATALOG[i];
    assert.strictEqual(typeof item.id, 'string', 'item id must be string');
    // A retired entry is only put back, never shown, and a hidden one is named where its switch is.
    if (!item.hidden || item.title) {
      assert.strictEqual(typeof item.title, 'string', 'item title must be string');
      assert.strictEqual(typeof item.desc, 'string', 'item desc must be string');
      assert.strictEqual(typeof item.badge, 'string', 'item badge must be string');
    }
    assert.strictEqual(!ids[item.id], true, 'item id must be unique: ' + item.id);
    ids[item.id] = true;

    // A systemd unit (or list of units), an upstart job, the program a stub is mounted over, or a name for LG's block list
    var hasTarget = !!(item.unit || (Array.isArray(item.units) && item.units.length) || item.upstart || item.stub || (Array.isArray(item.stubs) && item.stubs.length) || item.blocked);
    assert.strictEqual(hasTarget, true, 'service ' + item.id + ' must declare unit, units, upstart, stub, stubs or blocked');
  }

  assert.strictEqual('mycar' in ids, true);
  assert.strictEqual('camera' in ids, true);
  assert.strictEqual('rdxd' in ids, true);
  assert.strictEqual('uploadd' in ids, true);

  console.log('  ✓ CATALOG contains valid debloatable services with metadata');
})();

// 1b. The boot hook runs its work in the background, so the hooks after it do
// not wait; an older hook is rewritten at start, and an unchanged one left be.
(function testBootHook() {
  var dir = path.join(os.tmpdir(), 'tvweb-services-hook-' + process.pid);
  var initDir = path.join(dir, 'init.d');
  fs.mkdirSync(dir);
  fs.mkdirSync(initDir);
  var hook = path.join(initDir, '20-tvweb-services');
  fs.writeFileSync(path.join(dir, 'disabled_services.json'), JSON.stringify(['uploadd']));
  fs.writeFileSync(hook, '#!/bin/sh\n# tvweb managed disabled services\nif which systemctl >/dev/null 2>&1; then\n  systemctl daemon-reload\nfi\n');
  services.init({ stateDir: dir, initDir: initDir });
  var text = fs.readFileSync(hook, 'utf8');
  var lines = text.split('\n');
  assert.strictEqual(lines[2], '(', 'the work is in a subshell');
  assert.ok(/^\) <\/dev\/null >\/dev\/null 2>&1 &$/.test(lines[lines.length - 2]), 'run in the background');
  assert.ok(text.indexOf('systemctl stop --no-block "uploadd.service"') !== -1);
  assert.ok(text.indexOf('killall -q "uploadd" 2>/dev/null') !== -1, 'boot hook kills uploadd outside its unit');
  console.log('  ✓ an older boot hook is rewritten at start, its work in the background');

  var old = new Date(2020, 0, 1);
  fs.utimesSync(hook, old, old);
  services.init({ stateDir: dir, initDir: initDir });
  assert.strictEqual(fs.statSync(hook).mtime.getTime(), old.getTime(), 'not written again');
  console.log('  ✓ an unchanged boot hook is not written again');

  fs.unlinkSync(hook);
  fs.rmdirSync(initDir);
  fs.unlinkSync(path.join(dir, 'disabled_services.json'));
  fs.rmdirSync(dir);
})();

// 2. Reject unknown service toggle
(function testUnknownServiceToggle() {
  services.toggleService('nonexistent-service', true, function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.indexOf('Unknown service ID') !== -1, true);
    console.log('  ✓ toggleService rejects unknown service IDs');
  });
})();

// 2b. The voice assistant is Remote keys' to switch, not the list's
(function testHiddenService() {
  var item = services.CATALOG.filter(function (x) { return x.id === 'voiceconductor'; })[0];
  assert.ok(item && item.hidden);
  services.toggleService('voiceconductor', true, function (res) {
    assert.strictEqual(res.ok, false);
    console.log('  ✓ toggleService leaves the hidden voice assistant to Remote keys');
  });
})();

// 3. getServices returns supported flag and array
(function testGetServicesResponse() {
  services.getServices(function (res) {
    assert.strictEqual(typeof res.ok, 'boolean');
    assert.strictEqual(typeof res.supported, 'boolean');
    assert.strictEqual(Array.isArray(res.services), true);
    console.log('  ✓ getServices produces valid services payload');
  });
})();

// 4. Retired services are dropped from the list of those switched off
(function testRetiredServices() {
  var ids = services.CATALOG.map(function (item) { return item.id; });
  assert.strictEqual(ids.indexOf('alwaysready'), -1);
  assert.strictEqual(ids.indexOf('tvdataexchanger'), -1);

  var dir = path.join(os.tmpdir(), 'tvweb-services-' + process.pid);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'disabled_services.json'),
                   JSON.stringify(['alwaysready', 'mycar', 'tvdataexchanger']));
  services.init({ stateDir: dir });
  var left = JSON.parse(fs.readFileSync(path.join(dir, 'disabled_services.json'), 'utf8'));
  assert.deepEqual(left, ['mycar']);
  assert.strictEqual(services.isDisabled('alwaysready'), false);
  fs.unlinkSync(path.join(dir, 'disabled_services.json'));
  fs.rmdirSync(dir);
  console.log('  ✓ init drops retired services from the switched-off list');
})();

// A service the hub starts on demand is held down by a stub mounted over its
// program, at the switch, at start and in the boot hook, and put back by unmounting.
(function testStubbedService() {
  var dir = path.join(os.tmpdir(), 'tvweb-services-stub-' + process.pid);
  var root = path.join(dir, 'root'), initDir = path.join(dir, 'init.d'), mounts = path.join(dir, 'mounts');
  [dir, initDir, root, root + '/usr', root + '/usr/sbin'].forEach(function (d) { fs.mkdirSync(d); });
  var target = root + '/usr/sbin/iconnectivity';
  fs.writeFileSync(target, 'lg');
  fs.writeFileSync(mounts, '/dev/root / squashfs ro 0 0\n');
  var calls = [];
  function fakeRun(cmd, args, cb) {
    calls.push([cmd].concat(args).join(' '));
    if (cmd === 'mount') fs.appendFileSync(mounts, 'tmpfs ' + args[2] + ' tmpfs rw 0 0\n');
    if (cmd === 'umount') fs.writeFileSync(mounts, fs.readFileSync(mounts, 'utf8').split('\n').filter(function (l) { return l.split(' ')[1] !== args[0]; }).join('\n'));
    setImmediate(function () { cb(null, '', ''); });
  }
  services.init({ stateDir: dir, initDir: initDir, stubRoot: root, mounts: mounts, mountInfo: path.join(dir, 'mountinfo'), run: fakeRun });
  assert.deepEqual(services.stubTargets().indexOf(target) !== -1, true, 'the uninstall knows where to unmount');
  services.getServices(function (r) {
    // Switched from the Devices section as Network device scans, beside LG's Auto device detection.
    assert.strictEqual(r.services.some(function (x) { return x.id === 'iconnectivity'; }), false, 'not in the list');
    assert.strictEqual(services.available('iconnectivity'), true, 'there to switch where its program is');
    services.toggleService('iconnectivity', true, function (refused) {
    assert.strictEqual(refused.ok, false, 'not switched as a listed service');
    services.switchHidden('iconnectivity', true, function (off) {
      assert.strictEqual(off.ok, true);
      assert.deepEqual(calls, ['mount --bind ' + path.join(dir, 'service-stub') + ' ' + target]);
      assert.strictEqual(fs.readFileSync(path.join(dir, 'service-stub'), 'utf8'), '#!/bin/sh\nexit 0\n');
      var hook = fs.readFileSync(path.join(initDir, '20-tvweb-services'), 'utf8');
      assert.ok(hook.indexOf('mount --bind "' + path.join(dir, 'service-stub') + '" "' + target + '"') !== -1, 'the boot hook mounts it again');
      services.switchHidden('iconnectivity', true, function () {
        assert.strictEqual(calls.length, 1, 'not mounted twice');
        services.switchHidden('iconnectivity', false, function (on) {
          assert.strictEqual(on.ok, true);
          assert.deepEqual(calls.slice(1), ['umount ' + target]);
          assert.strictEqual(fs.existsSync(path.join(initDir, '20-tvweb-services')), false, 'no hook with nothing switched off');
          console.log('  ✓ a service the hub starts on demand is held down by a stub mounted over its program, and put back');
          testRetiredStub();
        });
      });
    });
    });
  });
})();

// Smart Home Device Polling is no longer offered: held down by an earlier release, it is put back at start.
function testRetiredStub() {
  var dir = path.join(os.tmpdir(), 'tvweb-services-retired-' + process.pid);
  var root = path.join(dir, 'root'), initDir = path.join(dir, 'init.d'), mounts = path.join(dir, 'mounts');
  var prog = '/usr/palm/services/com.webos.iotframework/com.webos.iotframework';
  [dir, initDir, root].forEach(function (d) { fs.mkdirSync(d); });
  fs.mkdirSync(root + '/usr'); fs.mkdirSync(root + '/usr/palm'); fs.mkdirSync(root + '/usr/palm/services');
  fs.mkdirSync(root + '/usr/palm/services/com.webos.iotframework');
  fs.writeFileSync(root + prog, 'lg');
  fs.writeFileSync(mounts, 'tmpfs ' + root + prog + ' tmpfs rw 0 0\n');
  fs.writeFileSync(path.join(dir, 'disabled_services.json'), JSON.stringify(['iotframework', 'iconnectivity']));
  var calls = [];
  function fakeRun(cmd, args, cb) {
    calls.push([cmd].concat(args).join(' '));
    setImmediate(function () { cb(null, '', ''); });
  }
  services.init({ stateDir: dir, initDir: initDir, stubRoot: root, mounts: mounts, mountInfo: path.join(dir, 'mountinfo'), run: fakeRun });
  setImmediate(function () {
    assert.ok(calls.indexOf('umount ' + root + prog) !== -1, 'unmounted: ' + calls.join('; '));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'disabled_services.json'), 'utf8')), ['iconnectivity'], 'taken off the switched-off list, the rest kept');
    services.switchHidden('iotframework', true, function (r) {
      assert.strictEqual(r.ok, false, 'and it cannot be switched off again');
      console.log('  ✓ Smart Home Device Polling, no longer offered, is put back at start');
      testUpdaterHeldDown();
    });
  });
}

// Live Pick and sports alerts (#2604): held down by the stub, and once back, started by the call the TV starts them with.
function testStartCall() {
  var dir = path.join(os.tmpdir(), 'tvweb-services-startcall-' + process.pid);
  var root = path.join(dir, 'root'), initDir = path.join(dir, 'init.d'), mounts = path.join(dir, 'mounts'), did = [], pids = [88];
  [dir, initDir, root, root + '/usr', root + '/usr/sbin'].forEach(function (d) { fs.mkdirSync(d); });
  var target = root + '/usr/sbin/sportsalarm';
  fs.writeFileSync(target, 'lg');
  fs.writeFileSync(mounts, '');
  services.init({
    stateDir: dir, initDir: initDir, stubRoot: root, mounts: mounts, mountInfo: path.join(dir, 'mountinfo'), stopWaitMs: 5,
    luna: function (uri, params, cb) { did.push(uri); setImmediate(function () { cb({ returnValue: true }); }); },
    run: function (cmd, args, cb) {
      did.push(cmd);
      fs.writeFileSync(mounts, cmd === 'mount' ? 'tmpfs ' + args[2] + ' tmpfs rw 0 0\n' : '');
      setImmediate(function () { cb(null, '', ''); });
    },
    running: function () { return pids.length ? { sportsalarm: pids.slice() } : {}; },
    kill: function () { pids = []; }
  });
  services.getServices(function (r) {
    assert.deepEqual(r.services.map(function (x) { return x.id; }), ['sportsalarm'], 'listed where its program is, and Live Pick not');
    services.toggleService('sportsalarm', true, function (off) {
      assert.strictEqual(off.ok, true);
      assert.deepEqual(pids, [], 'the one running is stopped');
      assert.deepEqual(did, ['mount'], 'held down, and not called');
      services.toggleService('sportsalarm', false, function (on) {
        assert.strictEqual(on.ok, true);
        assert.deepEqual(did, ['mount', 'umount', 'com.webos.service.sportsalarm/start'], 'called once it is back');
        services.init({ stubRoot: '', mounts: '/proc/mounts', systemctl: null, running: null, kill: null, stopWaitMs: 500 });
        console.log('  ✓ sports alerts are held down, and started again when switched back on');
        testOthersMountsKept(testVoiceAnsweredFor);
      });
    });
  });
}

// LG's updater (#2506): held down by the stub, its unit or job stopped as well, and both put back.
function testUpdaterHeldDown() {
  var dir = path.join(os.tmpdir(), 'tvweb-services-updater-' + process.pid);
  var root = path.join(dir, 'root'), initDir = path.join(dir, 'init.d'), mounts = path.join(dir, 'mounts'), tDir = path.join(dir, 'transient');
  [dir, initDir, root, root + '/usr', root + '/usr/sbin', root + '/etc', root + '/etc/systemd', root + '/etc/systemd/system'].forEach(function (d) { fs.mkdirSync(d); });
  var target = root + '/usr/sbin/update', mask = path.join(tDir, 'update.service'), cmds = [], pids = [77], killed = [];
  var standin = path.join(dir, 'service-standin'), answers = path.join(dir, 'standin-update.conf');
  fs.writeFileSync(target, 'lg');
  fs.writeFileSync(path.join(dir, 'standin-bin'), 'answers');
  fs.writeFileSync(root + '/etc/systemd/system/update.service', '[Unit]\n');
  fs.writeFileSync(mounts, '');
  services.init({
    stateDir: dir, initDir: initDir, stubRoot: root, mounts: mounts, mountInfo: path.join(dir, 'mountinfo'), transientDir: tDir,
    lsmUnitPaths: [], reloadFlag: path.join(dir, 'reload'), systemctl: '/fake/systemctl', stopWaitMs: 5,
    standinBin: path.join(dir, 'standin-bin'), procRoot: path.join(dir, 'proc'),
    luna: function (uri, params, cb) { cb({ returnValue: true, firmwareVersion: '05.50.70' }); },
    run: function (cmd, args, cb) {
      cmds.push([cmd].concat(args).join(' '));
      // A bind mount shows the same file at both paths, as a hard link does.
      if (cmd === 'mount') {
        fs.writeFileSync(mounts, 'tmpfs ' + args[2] + ' tmpfs rw 0 0\n');
        fs.unlinkSync(args[2]);
        fs.linkSync(args[1], args[2]);
      }
      if (cmd === 'umount') { fs.writeFileSync(mounts, ''); fs.unlinkSync(args[1]); fs.writeFileSync(args[1], 'lg'); }
      setImmediate(function () { cb(null, '', ''); });
    },
    running: function () { return pids.length ? { update: pids.slice() } : {}; },
    kill: function (pid) { killed.push(pid); pids = []; }
  });
  services.toggleService('lgupdater', true, function (listed) {
    assert.strictEqual(listed.ok, false, 'not one of the listed services');
    services.switchHidden('lgupdater', true, function (off) {
      assert.strictEqual(off.ok, true);
      assert.deepEqual(pids, [], 'the one running is stopped');
      assert.deepEqual(cmds, ['mount --bind ' + standin + ' ' + target, '/fake/systemctl daemon-reload', '/fake/systemctl stop --no-block update.service']);
      assert.strictEqual(fs.readFileSync(standin, 'utf8'), 'answers', 'a copy, so an update can replace the program');
      assert.ok(fs.statSync(standin).mode & 64, 'that can run');
      var says = {};
      fs.readFileSync(answers, 'utf8').trim().split('\n').forEach(function (line) { says[line.split(' ')[0]] = JSON.parse(line.slice(line.indexOf(' ') + 1)); });
      assert.strictEqual(says.getExpertMode.expertMode, false);
      assert.strictEqual(says.getVersion.version, 89157633, 'as LG\'s own updater gives it for 05.50.70');
      assert.strictEqual(says.getCurrentSWInformation.major_ver + '.' + says.getCurrentSWInformation.minor_ver, '05.50.70');
      assert.strictEqual(services.standinAnswers('').trim().split('\n').length, 1, 'no made-up version without the firmware');
      assert.strictEqual(fs.readlinkSync(mask), '/dev/null', 'its unit masked');
      var hook = fs.readFileSync(path.join(initDir, '20-tvweb-services'), 'utf8');
      var held = hook.indexOf('mount --bind "'), ended = hook.indexOf('killall -q "update"');
      assert.ok(hook.indexOf('mount --bind "' + standin + '" "' + target) === held && hook.indexOf('mount --bind "' + path.join(dir, 'service-stub')) > held, 'the stand-in first, the plain stub if it is missing');
      assert.ok(held !== -1 && ended > held && ended < hook.indexOf('daemon-reload'), 'at boot held first, then ended, before the slow reload: ' + hook);
      assert.ok(hook.indexOf('systemctl stop --no-block "update.service"') !== -1 && hook.indexOf('initctl stop "update"') !== -1, 'on systemd and on upstart');
      // The stand-in running as pid 88, and something else as 99.
      ['', '/88', '/99'].forEach(function (p) { fs.mkdirSync(path.join(dir, 'proc') + p); });
      fs.linkSync(standin, path.join(dir, 'proc', '88', 'exe'));
      fs.writeFileSync(path.join(dir, 'proc', '99', 'exe'), 'other');
      cmds = [];
      killed = [];
      services.switchHidden('lgupdater', false, function (on) {
        assert.strictEqual(on.ok, true);
        assert.deepEqual(killed, [88], 'the stand-in is ended, so LG\'s own updater answers again');
        assert.deepEqual(cmds, ['umount -l ' + target, '/fake/systemctl daemon-reload', '/fake/systemctl start --no-block update.service']);
        assert.strictEqual(fs.existsSync(mask), false, 'unmasked');
        assert.strictEqual(fs.existsSync(path.join(initDir, '20-tvweb-services')), false, 'nothing left at boot');
        console.log('  ✓ LG\'s updater is held down with its unit, at the switch and at boot, answered for, and put back');
        testStandinReplacesStub(dir, target, mounts, cmds);
      });
    });
  });
}

// A TV that starts this version with the plain stub of an earlier one still mounted gets the stand-in (#2982).
function testStandinReplacesStub(dir, target, mounts, cmds) {
  var old = path.join(dir, 'service-stub'), info = path.join(dir, 'mountinfo');
  fs.writeFileSync(old, '#!/bin/sh\nexit 0\n');
  fs.unlinkSync(target);
  fs.linkSync(old, target);
  fs.writeFileSync(mounts, 'tmpfs ' + target + ' tmpfs rw 0 0\n');
  fs.writeFileSync(info, '100 56 179:55 ' + old + ' ' + target + ' rw,relatime shared:1 - ext4 /dev/root rw\n');
  fs.writeFileSync(path.join(dir, 'disabled_services.json'), '["lgupdater"]');
  cmds.length = 0;
  services.init({ stateDir: dir, mountInfo: info, standinBin: path.join(dir, 'standin-bin') });
  waitFor(function () {
    return cmds.filter(function (c) { return /^u?mount/.test(c); }).length >= 2;
  }, function () {
    var mountsMade = cmds.filter(function (c) { return /^u?mount/.test(c); });
    assert.deepEqual(mountsMade, ['umount -l ' + target, 'mount --bind ' + path.join(dir, 'service-standin') + ' ' + target]);
    cmds.length = 0;
    services.init({ stateDir: dir, mountInfo: info, standinBin: path.join(dir, 'standin-bin') });
    setTimeout(function () {
      assert.deepEqual(cmds.filter(function (c) { return /^u?mount/.test(c); }), [], 'and is left alone at the next start');
      services.init({ stubRoot: '', mounts: '/proc/mounts', systemctl: null, running: null, kill: null, luna: null, stopWaitMs: 500 });
      console.log('  ✓ the plain stub of an earlier version gives way to the stand-in');
      testStartCall();
    }, 100);
  }, 'stand-in replacing stub');
}

function removeTree(at) {
  if (!fs.lstatSync(at).isDirectory()) return fs.unlinkSync(at);
  fs.readdirSync(at).forEach(function (name) { removeTree(path.join(at, name)); });
  fs.rmdirSync(at);
}

// Another tool's mounts over the same programs are not Glasshouse's to take off, whichever way its own switches are.
function testOthersMountsKept(next) {
  var dir = path.join(os.tmpdir(), 'tvweb-services-others-' + process.pid), root = path.join(dir, 'root'), sbin = root + '/usr/sbin/';
  var mounts = path.join(dir, 'mounts'), info = path.join(dir, 'mountinfo'), did = [];
  [dir, root, root + '/usr', root + '/usr/sbin', root + '/etc', root + '/etc/systemd', root + '/etc/systemd/system', path.join(dir, 'proc')].forEach(function (d) { fs.mkdirSync(d); });
  ['voiceconductor', 'voiceinput', 'sportsalarm'].forEach(function (n) { fs.writeFileSync(sbin + n, 'lg'); });
  ['voiceconductor', 'voiceinput'].forEach(function (n) { fs.writeFileSync(root + '/etc/systemd/system/' + n + '.service', '[Unit]\n'); });
  fs.writeFileSync(path.join(dir, 'standin-bin'), 'answers');
  // Each program with the files mounted over it, the last on top.
  function mounted(list) {
    var lines = [], rows = [];
    Object.keys(list).forEach(function (n) {
      list[n].forEach(function (file, i) {
        lines.push('/dev/root ' + sbin + n + ' ext4 rw 0 0');
        rows.push((100 + i) + ' 56 179:55 ' + file + ' ' + sbin + n + ' rw,relatime shared:1 - ext4 /dev/root rw');
      });
    });
    fs.writeFileSync(mounts, lines.concat('').join('\n'));
    fs.writeFileSync(info, rows.concat('').join('\n'));
  }
  var theirs = '/var/lib/webosbrew/lifesgoodwithoutspying.stub', mine = '/var/lib/' + path.basename(dir) + '/';
  function start() {
    did = [];
    services.init({
      stateDir: dir, initDir: path.join(dir, 'init.d'), stubRoot: root, mounts: mounts, mountInfo: info, transientDir: path.join(dir, 'transient'),
      procRoot: path.join(dir, 'proc'), lsmUnitPaths: [], reloadFlag: path.join(dir, 'reload'), systemctl: '/fake/systemctl', stopWaitMs: 2,
      standinBin: path.join(dir, 'standin-bin'), running: function () { return {}; }, kill: function () {}, spawn: function (program) { did.push('started ' + path.basename(program)); },
      run: function (cmd, args, cb) {
        if (/mount$/.test(cmd)) did.push(path.basename(cmd) + ' ' + path.basename(args[args.length - 1]));
        setImmediate(function () { cb(null, '', ''); });
      }
    });
  }
  function targets() { return services.stubTargets().map(function (t) { return path.basename(t); }); }
  mounted({ voiceconductor: [theirs], voiceinput: [theirs], sportsalarm: [theirs] });
  start();
  setTimeout(function () {
    assert.deepEqual(did, [], 'a start with nothing switched off leaves them');
    assert.ok(targets().indexOf('voiceconductor') === -1 && targets().indexOf('sportsalarm') === -1, 'nor does an uninstall take them');
    assert.ok(targets().indexOf('livepick') !== -1, 'the rest are still undone');
    services.toggleService('voice', true, function () {
      services.toggleService('voice', false, function () {
        services.toggleService('sportsalarm', true, function () {
          services.toggleService('sportsalarm', false, function () {
            assert.deepEqual(did, [], 'switched on and off here, they stay too');
            // Glasshouse's own, left by an earlier run: its file still there, or deleted since. Another's on top of one is left.
            mounted({ voiceconductor: [mine + 'voiceconductor-standin'], voiceinput: [mine + 'voiceinput-standin//deleted'] });
            start();
            setTimeout(function () {
              assert.deepEqual(did, ['umount voiceconductor', 'umount voiceinput']);
              mounted({ voiceconductor: [mine + 'voiceconductor-standin', theirs], voiceinput: [theirs, mine + 'voiceinput-standin'] });
              start();
              setTimeout(function () {
                assert.deepEqual(did, ['umount voiceinput'], 'only the one on top counts');
                services.init({ stubRoot: '', mounts: '/proc/mounts', systemctl: null, running: null, kill: null, luna: null, stopWaitMs: 500 });
                removeTree(dir);
                console.log('  \u2713 mounts of another tool over the same programs are left alone');
                next();
              }, 150);
            }, 150);
          });
        });
      });
    });
  }, 150);
}

// LG's voice services switched off are still answered for: without that LG's Settings fails behind its Network page.
function testVoiceAnsweredFor() {
  var dir = path.join(os.tmpdir(), 'tvweb-services-voice-answers-' + process.pid);
  var root = path.join(dir, 'root'), sbin = root + '/usr/sbin/', mounts = path.join(dir, 'mounts'), proc = path.join(dir, 'proc');
  [dir, proc, root, root + '/usr', root + '/usr/sbin', root + '/etc', root + '/etc/systemd', root + '/etc/systemd/system'].forEach(function (d) { fs.mkdirSync(d); });
  var names = ['voiceconductor', 'voiceinput'];
  // What runs, and what is mounted, by name; the stand-ins are in proc.
  var lg = { voiceconductor: [50], voiceinput: [60] }, mounted = {}, pid = 200, log = [], kept = [];
  names.forEach(function (n) {
    fs.writeFileSync(sbin + n, 'lg');
    fs.writeFileSync(root + '/etc/systemd/system/' + n + '.service', '[Unit]\n');
  });
  fs.writeFileSync(mounts, '');
  fs.writeFileSync(path.join(dir, 'standin-bin'), 'answers');
  function standins() {
    return fs.readdirSync(proc).map(function (p) { return fs.readFileSync(path.join(proc, p, 'name'), 'utf8'); }).sort().join(' ');
  }
  function writeMounts() { fs.writeFileSync(mounts, Object.keys(mounted).map(function (t) { return 'tmpfs ' + t + ' tmpfs rw 0 0\n'; }).join('')); }
  function own() { return log.filter(function (l) { return !/systemctl/.test(l); }); }
  // applyKept's settling wait alone does not keep Node running.
  var awake = setInterval(function () {}, 1000);
  var opts = {
    stateDir: dir, initDir: path.join(dir, 'init.d'), stubRoot: root, mounts: mounts, mountInfo: path.join(dir, 'mountinfo'), transientDir: path.join(dir, 'transient'), procRoot: proc,
    lsmUnitPaths: [], reloadFlag: path.join(dir, 'reload'), systemctl: '/fake/systemctl', stopWaitMs: 2, keepSettleMs: 2,
    standinBin: path.join(dir, 'standin-bin'), kept: function () { return kept; },
    luna: function (uri, params, cb) { cb({ returnValue: true }); },
    run: function (cmd, args, cb) {
      var what = [path.basename(cmd)].concat(args).join(' '), at = args[args.length - 1];
      log.push(what.split(dir).join(''));
      if (cmd === 'mount') { mounted[at] = true; fs.unlinkSync(at); fs.linkSync(args[1], at); writeMounts(); }
      if (cmd === 'umount') { delete mounted[at]; fs.unlinkSync(at); fs.writeFileSync(at, 'lg'); writeMounts(); }
      names.forEach(function (n) {
        if (what.indexOf(n + '.service') === -1) return;
        if (/ (re)?start /.test(what)) {
          assert.strictEqual(fs.readFileSync(sbin + n, 'utf8'), 'lg', 'the unit starts LG\'s own ' + n);
          lg[n] = [++pid];
        }
        // The first stop is left to the signals.
        if (/ stop /.test(what) && lg[n][0] > 100) lg[n] = [];
      });
      setImmediate(function () { cb(null, '', ''); });
    },
    running: function () { return lg; },
    kill: function (p) {
      var at = path.join(proc, String(p));
      if (!fs.existsSync(at)) { names.forEach(function (n) { if (lg[n].indexOf(p) !== -1) { lg[n] = []; log.push('lg ended ' + n); } }); return; }
      log.push('ended ' + fs.readFileSync(path.join(at, 'name'), 'utf8'));
      fs.unlinkSync(path.join(at, 'exe'));
      fs.unlinkSync(path.join(at, 'name'));
      fs.rmdirSync(at);
    },
    spawn: function (program, args) {
      var n = path.basename(program), at = path.join(proc, String(++pid));
      assert.strictEqual(lg[n].length, 0, 'only once LG\'s own has let the name go');
      assert.deepEqual([program].concat(args), [sbin + n, path.join(dir, 'standin-' + n + '.conf'), 'com.webos.service.' + n]);
      log.push('started ' + n);
      fs.mkdirSync(at);
      fs.linkSync(program, path.join(at, 'exe'));
      fs.writeFileSync(path.join(at, 'name'), n);
    }
  };
  services.init(opts);
  services.toggleService('voice', true, function () {
    assert.strictEqual(standins(), 'voiceconductor voiceinput');
    var line = fs.readFileSync(path.join(dir, 'standin-voiceconductor.conf'), 'utf8').trim();
    assert.strictEqual(line.split(' ')[0], 'getSupportedLanguages');
    assert.deepEqual(JSON.parse(line.slice(line.indexOf(' ') + 1)), { returnValue: true, voiceLanguages: {}, voiceEngines: {} });
    assert.strictEqual(fs.readFileSync(path.join(dir, 'standin-voiceinput.conf'), 'utf8'), '', 'voiceinput refuses every call');
    names.forEach(function (n) { assert.ok(services.stubTargets().indexOf(sbin + n) !== -1, n + ' unmounted by the uninstall'); });
    log = [];
    // The server starting again finds them there, and an update's program takes their place.
    services.init(opts);
    setTimeout(function () {
      assert.deepEqual(own(), [], 'left alone at the next start');
      fs.writeFileSync(opts.standinBin, 'newer');
      services.init(opts);
      waitFor(function () {
        return standins() === 'voiceconductor voiceinput' &&
          fs.readFileSync(sbin + 'voiceconductor', 'utf8') === 'newer' &&
          fs.readFileSync(sbin + 'voiceinput', 'utf8') === 'newer';
      }, function () {
        assert.deepEqual(own().slice(0, 4), ['ended voiceconductor', 'umount -l /root/usr/sbin/voiceconductor',
          'mount --bind /voiceconductor-standin /root/usr/sbin/voiceconductor', 'started voiceconductor']);
        assert.strictEqual(standins(), 'voiceconductor voiceinput');
        assert.strictEqual(fs.readFileSync(sbin + 'voiceinput', 'utf8'), 'newer');
        log = [];
        // Home Assistant voice needs LG's voiceinput, and the assistant beside it as that starts.
        kept = ['voiceinput.service'];
        services.applyKept(function () {
          var order = log.join('; ');
          var ended = order.indexOf('ended voiceconductor'), lent = order.indexOf('start voiceconductor.service'), back = order.indexOf('started voiceconductor');
          assert.ok(ended !== -1 && ended < lent && lent < back, order);
          assert.strictEqual(standins(), 'voiceconductor', 'voiceinput is LG\'s own');
          kept = [];
          services.applyKept(function () {
            assert.strictEqual(standins(), 'voiceconductor voiceinput', 'answered for again: ' + log.join('; '));
            // Remote keys holds the assistant as well: it is answered for until both let go.
            services.switchHidden('voiceconductor', true, function () {
              services.toggleService('voice', false, function () {
                assert.strictEqual(standins(), 'voiceconductor', 'still held by Remote keys');
                services.switchHidden('voiceconductor', false, function () {
                  assert.strictEqual(standins(), '');
                  names.forEach(function (n) { assert.strictEqual(fs.readFileSync(sbin + n, 'utf8'), 'lg', 'LG\'s own ' + n + ' is back'); });
                  services.init({ stubRoot: '', mounts: '/proc/mounts', systemctl: null, running: null, kill: null, luna: null, stopWaitMs: 500 });
                  clearInterval(awake);
                  console.log('  ✓ LG\'s voice services are answered for while they are held, and put back');
                  testStopLeftoverUnitProcess();
                });
              });
            });
          });
        });
      }, 'voice stand-ins replaced with newer binary');
    }, 100);
  });
}

// Disabling a systemd-backed service also stops any matching bin process left running outside the unit (#1869).
function testStopLeftoverUnitProcess() {
  var dir = path.join(os.tmpdir(), 'tvweb-services-unit-' + process.pid);
  var tDir = path.join(dir, 'transient'), initDir = path.join(dir, 'init.d');
  [dir, tDir, initDir].forEach(function (d) { fs.mkdirSync(d); });
  var cmds = [], killed = [], camPids = [4321];
  services.init({
    stateDir: dir,
    initDir: initDir,
    transientDir: tDir,
    systemctl: '/fake/systemctl',
    stopWaitMs: 5,
    run: function (cmd, args, cb) {
      cmds.push([cmd].concat(args).join(' '));
      setImmediate(function () { cb(null, '', ''); });
    },
    running: function () {
      return camPids.length ? { 'com.webos.service.camera2': camPids.slice() } : {};
    },
    kill: function (pid, sig) {
      killed.push(pid + ':' + sig);
      camPids = [];
    }
  });
  services.toggleService('camera', true, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.disabled, true);
    assert.strictEqual(res.running, false);
    assert.ok(cmds.indexOf('/fake/systemctl stop --no-block com.webos.service.camera.service') !== -1);
    assert.deepEqual(killed, ['4321:SIGTERM'], 'stops camera2 process running outside the unit');
    assert.strictEqual(camPids.length, 0);
    console.log('  ✓ disabling a unit-backed service stops matching bin processes outside the unit (#1869)');
    testStopIgnoresSigterm(dir, tDir, initDir);
  });
}

// service-logger ignores SIGTERM: the switch answers once SIGKILL has ended it, not after systemd's 90 s.
function testStopIgnoresSigterm(dir, tDir, initDir) {
  var cmds = [], killed = [], pids = [2804];
  services.init({
    stateDir: dir, initDir: initDir, transientDir: tDir, systemctl: '/fake/systemctl', stopWaitMs: 5,
    run: function (cmd, args, cb) { cmds.push([cmd].concat(args).join(' ')); setImmediate(function () { cb(null, '', ''); }); },
    running: function () { return pids.length ? { 'service-logger': pids.slice() } : {}; },
    kill: function (pid, sig) { killed.push(sig); if (sig === 'SIGKILL') pids = []; }
  });
  services.toggleService('servicelogger', true, function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.running, false);
    assert.ok(cmds.indexOf('/fake/systemctl stop --no-block service-logger.service') !== -1, cmds.join('; '));
    assert.strictEqual(killed[killed.length - 1], 'SIGKILL');
    assert.strictEqual(pids.length, 0);
    services.init({ systemctl: null, running: null, kill: null, stopWaitMs: 500 });
    console.log('  ✓ a service that ignores SIGTERM is killed, and the switch answers in seconds');
    testMultiUnitVoiceAndSharedHold();
  });
}

// Multi-unit Voice Control & Microphone masks only present units, deduplicates the boot hook,
// and coordinates shared voiceconductor.service with Remote keys' hidden voiceconductor entry.
function testMultiUnitVoiceAndSharedHold() {
  var dir = path.join(os.tmpdir(), 'tvweb-services-voice-' + process.pid);
  var root = path.join(dir, 'root'), tDir = path.join(dir, 'transient'), initDir = path.join(dir, 'init.d');
  [dir, root, root + '/etc', root + '/etc/systemd', root + '/etc/systemd/system', tDir, initDir].forEach(function (d) { fs.mkdirSync(d); });
  // Simulate webOS 5-8: voiceinput + voiceconductor exist, microphone unit does not.
  fs.writeFileSync(root + '/etc/systemd/system/voiceinput.service', '[Unit]\n');
  fs.writeFileSync(root + '/etc/systemd/system/voiceconductor.service', '[Unit]\n');
  var cmds = [], killed = [], procs = { voiceinput: [101], voiceconductor: [102] };
  services.init({
    stateDir: dir, initDir: initDir, stubRoot: root, transientDir: tDir,
    systemctl: '/fake/systemctl', stopWaitMs: 5,
    run: function (cmd, args, cb) { cmds.push([cmd].concat(args).join(' ')); setImmediate(function () { cb(null, '', ''); }); },
    running: function () { return procs; },
    kill: function (pid, sig) {
      killed.push(pid + ':' + sig);
      Object.keys(procs).forEach(function (k) { procs[k] = procs[k].filter(function (p) { return p !== pid; }); });
    }
  });
  assert.strictEqual(services.available('voice'), true, 'voice is available when its units exist');
  services.toggleService('voice', true, function (r1) {
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(fs.existsSync(path.join(tDir, 'voiceinput.service')), true);
    assert.strictEqual(fs.existsSync(path.join(tDir, 'voiceconductor.service')), true);
    assert.strictEqual(fs.existsSync(path.join(tDir, 'com.webos.service.microphone.service')), false, 'absent unit is not masked');
    assert.ok(cmds.indexOf('/fake/systemctl stop --no-block voiceinput.service voiceconductor.service') !== -1, cmds.join('; '));
    assert.strictEqual(killed.length, 2, 'stops both voice processes');

    // Remote keys also disables hidden voiceconductor; boot hook must list voiceconductor.service only once.
    services.switchHidden('voiceconductor', true, function (r2) {
      assert.strictEqual(r2.ok, true);
      var hook = fs.readFileSync(path.join(initDir, '20-tvweb-services'), 'utf8');
      assert.strictEqual(hook.split('ln -sf /dev/null "/run/systemd/transient/voiceconductor.service"').length - 1, 1, 'deduplicated in boot hook');
      // Masked, reloaded, then stopped, so a unit the boot started cannot start again unmasked.
      assert.ok(hook.lastIndexOf('ln -sf /dev/null') < hook.indexOf('systemctl daemon-reload'), 'every mask before the reload');
      assert.ok(hook.indexOf('systemctl daemon-reload') < hook.indexOf('systemctl stop --no-block'), 'the reload before any stop');
      // The hub's voice helpers are no units: ended by name after the stops.
      assert.ok(/killall -q [^\n]*"voiceinput_sound"/.test(hook), hook);
      assert.ok(hook.lastIndexOf('systemctl stop --no-block') < hook.indexOf('killall -q'), 'helpers ended after the stops');
      // One that ignores SIGTERM is killed, rather than left to systemd's 90 s stop timeout.
      assert.ok(hook.indexOf('systemctl kill -s KILL "voiceinput.service"') > hook.lastIndexOf('systemctl stop --no-block'), hook);
      assert.ok(hook.indexOf('sleep 3') < hook.indexOf('systemctl kill -s KILL'), 'a moment to stop first');

      // Remote keys releases voiceconductor (AI key back to Default), while voice stays off: voiceconductor must stay masked.
      cmds = [];
      services.switchHidden('voiceconductor', false, function (r3) {
        assert.strictEqual(r3.ok, true);
        assert.strictEqual(r3.running, false);
        assert.strictEqual(fs.existsSync(path.join(tDir, 'voiceconductor.service')), true, 'still masked while voice is off');
        assert.strictEqual(cmds.length, 0, 'not restarted while voice holds it');

        // Re-hold voiceconductor via Remote keys, then turn voice back on: voiceinput starts, voiceconductor stays masked.
        services.switchHidden('voiceconductor', true, function () {
          cmds = [];
          services.toggleService('voice', false, function (r4) {
            assert.strictEqual(r4.ok, true);
            assert.strictEqual(fs.existsSync(path.join(tDir, 'voiceinput.service')), false, 'voiceinput unmasked');
            assert.strictEqual(fs.existsSync(path.join(tDir, 'voiceconductor.service')), true, 'voiceconductor still held by Remote keys');
            assert.ok(cmds.indexOf('/fake/systemctl start voiceinput.service') !== -1, cmds.join('; '));
            assert.strictEqual(cmds.join('; ').indexOf('start voiceconductor.service'), -1, 'voiceconductor not started');

            // Finally release voiceconductor: now it unmasks and starts.
            cmds = [];
            services.switchHidden('voiceconductor', false, function (r5) {
              assert.strictEqual(r5.ok, true);
              assert.strictEqual(fs.existsSync(path.join(tDir, 'voiceconductor.service')), false, 'voiceconductor unmasked');
              assert.ok(cmds.indexOf('/fake/systemctl start voiceconductor.service') !== -1, cmds.join('; '));
              services.init({ stubRoot: '', systemctl: null, running: null, kill: null, stopWaitMs: 500 });
              console.log('  ✓ multi-unit Voice Control masks present units and shares voiceconductor safely with Remote keys');
              testKeptForHaVoice();
            });
          });
        });
      });
    });
  });
}

// Home Assistant voice keeps voiceinput running though Voice Control & Microphone
// is switched off, started beside voiceconductor for a moment, and lets it go again.
function testKeptForHaVoice() {
  var dir = path.join(os.tmpdir(), 'tvweb-services-kept-' + process.pid);
  var root = path.join(dir, 'root'), tDir = path.join(dir, 'transient'), initDir = path.join(dir, 'init.d');
  [dir, root, root + '/etc', root + '/etc/systemd', root + '/etc/systemd/system', tDir, initDir].forEach(function (d) { fs.mkdirSync(d); });
  fs.writeFileSync(root + '/etc/systemd/system/voiceinput.service', '[Unit]\n');
  fs.writeFileSync(root + '/etc/systemd/system/voiceconductor.service', '[Unit]\n');
  var cmds = [], woken = [], kept = [], procs = { voiceinput: [], voiceconductor: [] };
  // applyKept's settle timer is unref'd, so that alone would let node exit mid-test.
  var hold = setTimeout(function () { assert.fail('applyKept never answered'); }, 5000);
  services.init({
    stateDir: dir, initDir: initDir, stubRoot: root, transientDir: tDir,
    systemctl: '/fake/systemctl', stopWaitMs: 5, keepSettleMs: 5,
    run: function (cmd, args, cb) { cmds.push([cmd].concat(args).join(' ')); setImmediate(function () { cb(null, '', ''); }); },
    luna: function (uri, payload, cb) { woken.push(uri); setImmediate(function () { cb({ returnValue: true }); }); },
    running: function () { return procs; },
    kill: function () {},
    kept: function () { return kept; }
  });
  services.toggleService('voice', true, function (r1) {
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(fs.existsSync(path.join(tDir, 'voiceinput.service')), true);
    // A key set to Home Assistant voice: voiceinput is kept.
    kept = ['voiceinput.service'];
    cmds = [];
    services.applyKept(function () {
      var masked = function (u) { try { fs.lstatSync(path.join(tDir, u)); return true; } catch (e) { return false; } };
      assert.strictEqual(masked('voiceinput.service'), false, 'voiceinput unmasked while kept');
      assert.strictEqual(masked('voiceconductor.service'), true, 'voiceconductor masked again after the start');
      var order = cmds.join('; ');
      assert.ok(order.indexOf('start voiceconductor.service') !== -1, order);
      assert.ok(order.indexOf('start voiceconductor.service') < order.indexOf('restart voiceinput.service'), 'voiceconductor first: ' + order);
      assert.ok(order.indexOf('restart voiceinput.service') < order.indexOf('stop --no-block voiceconductor.service'), 'then stopped: ' + order);
      assert.deepEqual(woken, [
        'com.webos.service.voiceinput.sound/getDevices',
        'com.webos.service.voiceinput.preprocessor/getDevices',
        'com.webos.service.voiceinput.hidraw/getDevices'
      ], 'kept voiceinput wakes its audio helpers');
      var hook = fs.readFileSync(path.join(initDir, '20-tvweb-services'), 'utf8');
      assert.strictEqual(hook.indexOf('"/run/systemd/transient/voiceinput.service"'), -1, 'the boot hook leaves a kept unit alone');
      assert.strictEqual(/killall -q [^\n]*"voiceinput_sound"/.test(hook), false, 'nor ends its helpers');
      // Run again with nothing changed: nothing to do.
      cmds = [];
      services.applyKept(function () {
        assert.strictEqual(cmds.length, 0, cmds.join('; '));
        // The key set to something else: voiceinput is switched off again.
        kept = [];
        services.applyKept(function () {
          assert.strictEqual(masked('voiceinput.service'), true, 'voiceinput masked again');
          assert.ok(cmds.indexOf('/fake/systemctl stop --no-block voiceinput.service') !== -1, cmds.join('; '));
          clearTimeout(hold);
          services.init({ stubRoot: '', systemctl: null, running: null, kill: null, kept: null, stopWaitMs: 500 });
          console.log('  ✓ Home Assistant voice keeps voiceinput, started beside voiceconductor, and lets it go');
          testLsmReadyHeldOverReload();
        });
      });
    });
  });
}

// #2080: LG's lsm-ready.service restarts WebAppMgr at a daemon-reload after
// boot-done. Each reload is made with a drop-in that skips it while a flag is
// up, and the flag stays up for a while after the reload returns.
function testLsmReadyHeldOverReload() {
  var dir = path.join(os.tmpdir(), 'tvweb-services-lsm-' + process.pid);
  var root = path.join(dir, 'root'), tDir = path.join(dir, 'transient'), initDir = path.join(dir, 'init.d');
  [dir, root, root + '/etc', root + '/etc/systemd', root + '/etc/systemd/system', tDir, initDir, dir + '/run'].forEach(function (d) { fs.mkdirSync(d); });
  fs.writeFileSync(root + '/etc/systemd/system/voiceinput.service', '[Unit]\n');
  fs.writeFileSync(root + '/etc/systemd/system/voiceconductor.service', '[Unit]\n');
  var lsmUnit = path.join(dir, 'lsm-ready.service');
  var dropInDir = path.join(dir, 'run', 'systemd', 'system', 'lsm-ready.service.d');
  var flag = path.join(dir, 'run', 'tvweb-daemon-reload');
  var atReload = [];
  function setup() {
    services.init({
      stateDir: dir, initDir: initDir, stubRoot: root, transientDir: tDir,
      systemctl: '/fake/systemctl', stopWaitMs: 5,
      lsmUnitPaths: [lsmUnit], lsmDropInDir: dropInDir, reloadFlag: flag, reloadHoldMs: 30,
      run: function (cmd, args, cb) {
        if (args[0] === 'daemon-reload') {
          var conf = null;
          try { conf = fs.readFileSync(path.join(dropInDir, 'tvweb.conf'), 'utf8'); } catch (e) {}
          atReload.push({ flag: fs.existsSync(flag), conf: conf });
        }
        setImmediate(function () { cb(null, '', ''); });
      },
      running: function () { return {}; },
      kill: function () {}
    });
  }
  function done() {
    services.init({ stubRoot: '', systemctl: null, running: null, kill: null, stopWaitMs: 500,
      lsmUnitPaths: ['/etc/systemd/system/lsm-ready.service', '/lib/systemd/system/lsm-ready.service'],
      lsmDropInDir: '/run/systemd/system/lsm-ready.service.d', reloadFlag: '/run/tvweb-daemon-reload', reloadHoldMs: 15000 });
    console.log('ALL test-services.js assertions passed!\n');
  }

  // A TV without LG's unit: nothing written.
  setup();
  services.toggleService('voice', true, function (r0) {
    assert.strictEqual(r0.ok, true);
    assert.strictEqual(atReload.length, 1, 'one reload');
    // Node 0.10 and 0.12 (webOS 4) have no deepStrictEqual.
    assert.strictEqual(atReload[0].flag, false, 'no flag without lsm-ready');
    assert.strictEqual(atReload[0].conf, null, 'no drop-in without lsm-ready');
    // The boot hook checks for the unit itself, as it runs before the server.
    var hook = fs.readFileSync(path.join(initDir, '20-tvweb-services'), 'utf8');
    var reload = hook.indexOf('systemctl daemon-reload');
    assert.ok(hook.indexOf('touch "' + flag + '"') !== -1 && hook.indexOf('touch "' + flag + '"') < reload, 'the boot hook raises the flag first: ' + hook);
    assert.ok(hook.indexOf('[ -e "' + lsmUnit + '" ]') !== -1 && hook.indexOf('[ -e "' + lsmUnit + '" ]') < reload, 'only where LG has the unit');
    assert.ok(hook.indexOf('rm -f "' + flag + '"') > reload, 'and lowers it after');
    assert.ok(hook.indexOf("'ConditionPathExists=!" + flag + "'") !== -1, hook);

    fs.writeFileSync(lsmUnit, '[Unit]\n');
    atReload = [];
    services.toggleService('voice', false, function (r1) {
      assert.strictEqual(r1.ok, true);
      assert.strictEqual(atReload.length, 1);
      assert.strictEqual(atReload[0].flag, true, 'the flag is up during the reload');
      assert.ok(/^ConditionPathExists=!.*tvweb-daemon-reload$/m.test(atReload[0].conf), atReload[0].conf);
      assert.strictEqual(fs.existsSync(flag), true, 'and still up just after it');
      waitFor(function () { return !fs.existsSync(flag); }, function () {
        assert.strictEqual(fs.existsSync(flag), false, 'down once the hold is over');
        console.log('  ✓ LG\'s lsm-ready is held off while a reload of ours settles (#2080)');
        testUploaddBlockedHelper(done);
      }, 'daemon-reload hold flag cleared');
    });
  });
}

// webOS 10 and 11: com.palm.uploadd.service is Type=dynamic, so uploadd is also
// held on LG's blocked-services.json when run-service is present.
function testUploaddBlockedHelper(finish) {
  var dir = path.join(os.tmpdir(), 'tvweb-services-uploadd-' + process.pid);
  var root = path.join(dir, 'root'), tDir = path.join(dir, 'transient'), initDir = path.join(dir, 'init.d');
  var dirs = [dir, tDir, initDir, root, root + '/usr', root + '/usr/bin', root + '/usr/share',
    root + '/usr/share/luna-service2', root + '/usr/share/luna-service2/services.d',
    root + '/etc', root + '/etc/systemd', root + '/etc/systemd/system',
    root + '/var', root + '/var/preferences', root + '/var/preferences/servicemanager'];
  dirs.forEach(function (d) { fs.mkdirSync(d); });
  fs.writeFileSync(root + '/etc/systemd/system/uploadd.service', '[Unit]\n');
  fs.writeFileSync(root + '/usr/bin/run-service', '#!/bin/sh\n');
  fs.writeFileSync(root + '/usr/share/luna-service2/services.d/com.palm.uploadd.service', '[D-BUS Service]\n');
  var blockFile = root + '/var/preferences/servicemanager/blocked-services.json';
  fs.writeFileSync(blockFile, JSON.stringify({ blockedServices: ['com.webos.service.signlanguageavatar'] }));
  function blocked() { return JSON.parse(fs.readFileSync(blockFile, 'utf8')).blockedServices; }

  services.init({
    stateDir: dir, initDir: initDir, stubRoot: root, transientDir: tDir,
    lsmUnitPaths: [], systemctl: '/fake/systemctl', stopWaitMs: 5,
    run: function (cmd, args, cb) { setImmediate(function () { cb(null, '', ''); }); },
    running: function () { return {}; },
    kill: function () {}
  });
  services.toggleService('uploadd', true, function (off) {
    assert.strictEqual(off.ok, true);
    assert.deepEqual(blocked(), ['com.webos.service.signlanguageavatar', 'com.palm.uploadd'], 'com.palm.uploadd added to LG block list');
    services.toggleService('uploadd', false, function (on) {
      assert.strictEqual(on.ok, true);
      assert.deepEqual(blocked(), ['com.webos.service.signlanguageavatar'], 'com.palm.uploadd removed while keeping LG entry');
      services.toggleService('uploadd', true, function () {
        services.releaseBlocked();
        assert.deepEqual(blocked(), ['com.webos.service.signlanguageavatar'], 'releaseBlocked clears uploadd helper');
        console.log('  ✓ uploadd holds com.palm.uploadd on LG\'s service block list on webOS 10/11');
        testLivepickPlusStub(finish);
      });
    });
  });
}

// webOS 11 ships /usr/sbin/livepick-plus in place of /usr/sbin/livepick.
function testLivepickPlusStub(finish) {
  var dir = path.join(os.tmpdir(), 'tvweb-services-livepickplus-' + process.pid);
  var root = path.join(dir, 'root'), initDir = path.join(dir, 'init.d'), mounts = path.join(dir, 'mounts');
  [dir, initDir, root, root + '/usr', root + '/usr/sbin'].forEach(function (d) { fs.mkdirSync(d); });
  var target = root + '/usr/sbin/livepick-plus';
  fs.writeFileSync(target, 'lg');
  fs.writeFileSync(mounts, '');
  var did = [], pids = [91];
  services.init({
    stateDir: dir, initDir: initDir, stubRoot: root, mounts: mounts, mountInfo: path.join(dir, 'mountinfo'), stopWaitMs: 5, systemctl: null,
    luna: function (uri, params, cb) { did.push(uri); setImmediate(function () { cb({ returnValue: true }); }); },
    run: function (cmd, args, cb) {
      did.push([cmd].concat(args).join(' '));
      fs.writeFileSync(mounts, cmd === 'mount' ? 'tmpfs ' + args[2] + ' tmpfs rw 0 0\n' : '');
      setImmediate(function () { cb(null, '', ''); });
    },
    running: function () { return pids.length ? { 'livepick-plus': pids.slice() } : {}; },
    kill: function () { pids = []; }
  });
  var targets = services.stubTargets();
  assert.ok(targets.indexOf(root + '/usr/sbin/livepick') !== -1 && targets.indexOf(target) !== -1, 'stubTargets lists both livepick paths');
  services.getServices(function (r) {
    var lp = r.services.filter(function (x) { return x.id === 'livepick'; })[0];
    assert.ok(lp, 'livepick offered when livepick-plus exists');
    assert.strictEqual(lp.unit, 'livepick-plus');
    services.toggleService('livepick', true, function (off) {
      assert.strictEqual(off.ok, true);
      assert.deepEqual(pids, [], 'livepick-plus process stopped');
      assert.strictEqual(did.length, 1);
      assert.ok(did[0].indexOf('mount --bind ') === 0 && did[0].indexOf(target) !== -1, did[0]);
      var hook = fs.readFileSync(path.join(initDir, '20-tvweb-services'), 'utf8');
      assert.ok(hook.indexOf(target) !== -1, 'boot hook stubs livepick-plus');
      services.toggleService('livepick', false, function (on) {
        assert.strictEqual(on.ok, true);
        assert.deepEqual(did.slice(1), ['umount ' + target], 'unmounted without calling old livepick/wakeup');
        console.log('  ✓ Live Pick detects and stubs /usr/sbin/livepick-plus on webOS 11');
        finish();
      });
    });
  });
}
