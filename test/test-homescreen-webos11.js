/**
 * test/test-homescreen-webos11.js - on webOS 11 LG's Home screen parts are
 * switched off with an overlay holding a changed home.xml, only once the
 * experimental switch is on, and put back after a restart of the TV
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var childProcess = require('child_process');

console.log('Running test-homescreen-webos11.js ...');

// home.xml as an OLED65C45LA on 11.2.0 (43.21.96) has it.
var LG = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<home version="2.0">',
  '\t<layout windowType="overlay" pageType="none" pageCount="2" defaultPage="1">',
  '\t\t<page pageBodyType="container">',
  '\t\t\t<item id="mypage" itemWidth="3840" itemHeight="2160" focusType="scope" autoFocus="false"/>',
  '\t\t</page>',
  '\t\t<page pageBodyType="container">',
  '\t\t\t<item id="herobanner" itemWidth="3840" itemHeight="936" focusType="scope" autoFocus="false"/>',
  '\t\t\t<item id="margin" itemWidth="3840" itemHeight="60" focusType="none"/>',
  '\t\t\t<item id="qcardList" itemWidth="3840" itemHeight="180" focusType="scope" autoFocus="false"/>',
  '\t\t\t<item id="margin" itemWidth="3840" itemHeight="72" focusType="none"/>',
  '\t\t\t<item id="appList" itemWidth="3840" itemHeight="252" focusType="scope" autoFocus="false"/>',
  '\t\t\t<item id="margin" itemWidth="3840" itemHeight="72" focusType="none"/>',
  '\t\t\t<item id="recommendedShelf" itemWidth="3798" itemHeight="531" focusType="scope" autoFocus="true"/>',
  '\t\t</page>',
  '\t</layout>',
  '</home>'
].join('\n');

var root = path.join(os.tmpdir(), 'gh-home11-' + process.pid);
var assets = path.join(root, 'assets');
var state = path.join(root, 'state');
[root, assets, state].forEach(function (d) { fs.mkdirSync(d); });
fs.writeFileSync(path.join(assets, 'home.xml'), LG);
var l10n = path.join(root, 'l10n');
fs.mkdirSync(l10n);
fs.writeFileSync(path.join(l10n, 'de.json'), JSON.stringify({ 'Start a new experience with webOS.': 'Ein neues Erlebnis mit webOS.', 'Go to Apps': 'Zu den Apps', 'Settings': 'Einstellungen' }));
fs.writeFileSync(path.join(l10n, 'en.json'), JSON.stringify({ 'Settings': 'Settings' }));
fs.writeFileSync(path.join(l10n, 'README'), 'not json');
fs.symlinkSync(l10n, path.join(assets, 'i18n'));
fs.mkdirSync(path.join(assets, 'images'));
['hd', '2k', '4k'].forEach(function (d) {
  var dir = path.join(assets, 'images', d);
  fs.mkdirSync(dir);
  ['bg_banner_img.astc', 'bg_banner_img_network.astc', 'bg_banner_img_wee.astc', 'bg_banner_img_network_wee.astc'].forEach(function (n) {
    fs.writeFileSync(path.join(dir, n), 'astc');
  });
});
var mounts = path.join(root, 'mounts');
var filesystems = path.join(root, 'filesystems');
fs.writeFileSync(mounts, '');
fs.writeFileSync(filesystems, 'nodev\ttmpfs\nnodev\toverlay\n');
var proc = path.join(root, 'proc');
fs.mkdirSync(proc);
[['100', '/usr/bin/flutter-client\0-i\0com.webos.app.home\0'],
 ['101', 'com.webos.app.home\0'],
 ['102', '/usr/bin/flutter-client\0-i\0com.webos.app.starfish_flutter_systemui\0'],
 ['103', '/bin/sh\0-c\0echo -i com.webos.app.home\0'],
 ['self', '']].forEach(function (p) {
  fs.mkdirSync(path.join(proc, p[0]));
  fs.writeFileSync(path.join(proc, p[0], 'cmdline'), p[1]);
});
var killed = [];
var killFails = false;
process.kill = function (pid, sig) {
  if (killFails) { var e = new Error('kill EPERM'); e.code = 'EPERM'; throw e; }
  killed.push(pid + ' ' + sig);
};

function rmTree(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory()) fs.readdirSync(p).forEach(function (n) { rmTree(path.join(p, n)); });
  if (st.isDirectory()) fs.rmdirSync(p); else fs.unlinkSync(p);
}

var overlay = path.join(root, 'overlay');
var upper = path.join(overlay, 'upper');
var runs = [];
childProcess.execFile = function (file, args, opts, cb) {
  var rec = { cmd: args[1], stdin: '' };
  runs.push(rec);
  if (rec.cmd.indexOf("rm -rf '" + overlay + "'") !== -1) rmTree(overlay);
  if (/mount -t overlay/.test(rec.cmd)) fs.writeFileSync(mounts, 'overlay ' + assets + ' overlay rw 0 0\n');
  else if (/^umount /.test(rec.cmd)) fs.writeFileSync(mounts, '');
  process.nextTick(function () { cb(null, '', ''); });
  return { stdin: { end: function (s) { rec.stdin = String(s || ''); } } };
};

var home11 = require('../server/lib/homescreen-webos11');
var config = {};
function setup(version) {
  home11.init({ luna: function (u, p, cb) { process.nextTick(function () { cb({ returnValue: true, appId: 'com.webos.app.hdmi1' }); }); },
                config: config, webosVersion: version, assetsDir: assets, stateDir: state,
                overlayDir: overlay, mountsFile: mounts, procDir: proc, filesystemsFile: filesystems,
                checkpointDirs: [path.join(root, 'cp')] });
}
function checked(fn) {
  return function (arg) {
    try { fn(arg); } catch (e) {
      console.error('  ✗ ' + e.message);
      process.exit(1);
    }
  };
}

function mainRows(xml) {
  var pages = xml.split('<page ').slice(1);
  var main = pages.filter(function (p) { return p.indexOf('id="herobanner"') !== -1; })[0] || '';
  var list = [];
  main.split('\n').forEach(function (l) {
    var m = /<item id="(\w+)"[^>]*itemHeight="(\d+)"/.exec(l);
    if (m) list.push({ id: m[1], h: Number(m[2]) });
  });
  return list;
}
function belowApps(list) {
  var after = false, sum = 0;
  list.forEach(function (r) { if (after) sum += r.h; if (r.id === 'appList') after = true; });
  return sum;
}
function total(list) { return list.reduce(function (a, r) { return a + r.h; }, 0); }

var lgRows = mainRows(LG);
[['quickCards'], ['recommended'], ['quickCards', 'recommended'], ['myPage', 'quickCards', 'recommended']].forEach(function (hidden) {
  var xml = home11.buildLayout(LG, hidden);
  var r = mainRows(xml);
  assert.strictEqual(total(r), total(lgRows), hidden.join('+') + ': same total height');
  var lgBelow = belowApps(lgRows) - (hidden.indexOf('recommended') !== -1 ? 531 : 0);
  assert.strictEqual(belowApps(r), lgBelow, hidden.join('+') + ': apps row stays at the bottom');
  var recHidden = hidden.indexOf('recommended') !== -1;
  var appLine = xml.split('\n').filter(function (l) { return l.indexOf('id="appList"') !== -1; })[0];
  assert.ok(recHidden ? /autoFocus="true"/.test(appLine) : /autoFocus="false"/.test(appLine),
    hidden.join('+') + ': appList takes autoFocus when recommendedShelf is removed');
  var myHidden = hidden.indexOf('myPage') !== -1;
  assert.strictEqual(xml.indexOf('id="mypage"') === -1, myHidden, hidden.join('+') + ': myPage presence');
  assert.ok(myHidden ? /pageCount="1" defaultPage="0"/.test(xml) : /pageCount="2" defaultPage="1"/.test(xml),
    hidden.join('+') + ': pageCount/defaultPage');
});
var both = home11.buildLayout(LG, ['quickCards', 'recommended']);
assert.ok(/id="herobanner"[^>]*itemHeight="1707"/.test(both), '936 + 60 + 180 + 531');
assert.deepEqual(mainRows(both).map(function (r) { return r.id; }), ['herobanner', 'margin', 'appList', 'margin']);
console.log('  ✓ the banner takes the height of hidden rows, appList takes focus without Recommended, and My Page drops cleanly');

setup('10.3.1');
assert.strictEqual(home11.supported(), false, 'webOS 10 has its own module');
setup('12.0.0');
assert.strictEqual(home11.supported(), false, 'webOS 12 is not offered');
setup('11.2.0');
assert.strictEqual(home11.supported(), true);
console.log('  ✓ offered on webOS 11 only, where the layout is the one recognised');

home11.setPart('quickCards', false, checked(function (refused) {
  assert.strictEqual(refused.ok, false, 'not before the experimental switch is on');
  assert.strictEqual(runs.length, 0);
  config.allowHomeLayout = true;
  console.log('  ✓ nothing changes until the experimental switch is on');

  home11.setPart('quickCards', false, checked(function (r) {
    assert.strictEqual(r.ok, true);
    var mount = runs.filter(function (x) { return /mount -t overlay/.test(x.cmd); })[0];
    assert.ok(mount.cmd.indexOf('lowerdir=' + assets) !== -1, 'LG\'s folder underneath');
    var xml = fs.readFileSync(path.join(upper, 'home.xml'), 'utf8');
    assert.ok(xml.indexOf('qcardList') === -1 && xml.indexOf('recommendedShelf') !== -1);
    assert.ok(!fs.existsSync(path.join(upper, 'i18n')) && !fs.existsSync(path.join(upper, 'images')), 'banner left as LG has it');
    assert.deepEqual(killed, ['100 SIGTERM', '101 SIGTERM'], 'the home app under either name, no other Flutter app or shell');
    assert.ok(!runs.some(function (x) { return /pkill|pidof/.test(x.cmd); }));
    assert.strictEqual(fs.readFileSync(path.join(state, 'home-webos11-lg.xml'), 'utf8'), LG, 'LG\'s copy kept');
    console.log('  ✓ hiding a part mounts LG\'s layout without it over the folder, and restarts the home app');

    home11.setPart('myPage', false, checked(function () {
      var xml = fs.readFileSync(path.join(upper, 'home.xml'), 'utf8');
      assert.ok(xml.indexOf('mypage') === -1 && /pageCount="1" defaultPage="0"/.test(xml), 'myPage removed');
      assert.ok(xml.indexOf('qcardList') === -1, 'still hidden, read from LG\'s copy while mounted');
      console.log('  ✓ hiding My Page drops page 0, and LG\'s copy is used while mounted');

      fs.writeFileSync(mounts, '');
      var before = runs.length;
      home11.reapply(checked(function () {
        assert.ok(runs.slice(before).some(function (x) { return /mount -t overlay/.test(x.cmd); }), 'mounted again');
        before = runs.length;
        home11.reapply(checked(function () {
          assert.strictEqual(runs.length, before, 'nothing while still mounted, as after a server restart');
          console.log('  ✓ after a restart of the TV the layout is put back, and not twice');

          killFails = true;
          home11.setPart('recommended', false, checked(function (failed) {
            assert.strictEqual(failed.ok, false, 'a home app that could not be restarted is reported');
            assert.ok(/restart/.test(failed.error));
            killFails = false;
            console.log('  ✓ a failed restart of the home app is reported');

            home11.setPart('bannerText', false, checked(function (r1) {
              assert.strictEqual(r1.ok, true, r1.error);
              var de = JSON.parse(fs.readFileSync(path.join(upper, 'i18n', 'de.json'), 'utf8'));
              assert.deepEqual(de, { 'Start a new experience with webOS.': '', 'Go to Apps': '', 'Settings': 'Einstellungen' });
              var en = JSON.parse(fs.readFileSync(path.join(upper, 'i18n', 'en.json'), 'utf8'));
              assert.strictEqual(en['Go to Apps'], '', 'added where a language shows the key as it is');
              assert.strictEqual(fs.readFileSync(path.join(upper, 'i18n', 'README'), 'utf8'), 'not json');
              assert.ok(!fs.lstatSync(path.join(upper, 'i18n')).isSymbolicLink(), 'a folder of its own over LG\'s symlink');
              assert.strictEqual(JSON.parse(fs.readFileSync(path.join(l10n, 'de.json'), 'utf8'))['Go to Apps'], 'Zu den Apps', 'LG\'s files untouched');
              console.log('  ✓ hiding the banner text lays a copy of LG\'s language files over its symlink with the two strings blank');

              var b0 = home11.banner();
              assert.deepEqual(b0.shapes, ['3840x936', '3840x1176', '3840x1467', '3840x1707']);
              delete b0.shapes;
              assert.deepEqual(b0, { choice: 'lg', own: false, width: 3840, height: 1707 });
              home11.setBanner('own', checked(function (noOwn) {
                assert.strictEqual(noOwn.ok, false, 'nothing uploaded yet');
                home11.setBanner('black', checked(function (r2) {
                  assert.strictEqual(r2.ok, true, r2.error);
                  ['hd', '2k', '4k'].forEach(function (d) {
                    ['bg_banner_img.astc', 'bg_banner_img_network.astc', 'bg_banner_img_wee.astc', 'bg_banner_img_network_wee.astc'].forEach(function (n) {
                      var f = path.join(upper, 'images', d, n);
                      assert.ok(fs.existsSync(f), f);
                      var buf = fs.readFileSync(f);
                      assert.strictEqual(buf.length, 32, '32-byte solid-black ASTC');
                      assert.strictEqual(buf.slice(0, 4).toString('hex'), '13aba15c', 'ASTC magic');
                    });
                  });
                  assert.ok(fs.existsSync(path.join(upper, 'i18n', 'de.json')), 'the text stays hidden');
                  assert.strictEqual(home11.banner().choice, 'black');
                  console.log('  ✓ a black banner writes a 32-byte black ASTC texture over each banner image in each size folder');

                  var jpeg = fs.readFileSync(path.join(__dirname, 'fixtures', 'home-wallpaper.jpg'));
                  var EventEmitter = require('events').EventEmitter;
                  var req = new EventEmitter();
                  req.headers = { 'content-length': String(jpeg.length) };
                  home11.uploadBanner(req, checked(function (r3) {
                    assert.strictEqual(r3.ok, true, r3.error);
                    assert.deepEqual(fs.readFileSync(path.join(upper, 'images', '4k', 'bg_banner_img.astc')), jpeg, 'the upload laid over LG\'s ASTC');
                    assert.deepEqual(fs.readFileSync(path.join(upper, 'images', '4k', 'bg_banner_img_network.astc')), jpeg);
                    assert.strictEqual(home11.banner().choice, 'own');

                    var wide = Buffer.concat([jpeg.slice(0, 2), require('../server/lib/util').toBuffer('fffe000677696465', 'hex'), jpeg.slice(2)]);
                    var wideReq = new EventEmitter();
                    wideReq.url = '/api/homescreen/banner?shape=3840x1467';
                    wideReq.headers = { 'content-length': String(wide.length) };
                    var restarts = killed.length;
                    home11.uploadBanner(wideReq, checked(function (r5) {
                      assert.strictEqual(r5.ok, true, r5.error);
                      assert.strictEqual(killed.length, restarts, 'a shape the banner does not have now is only kept');
                      home11.setPart('quickCards', true, checked(function () {
                        assert.deepEqual(fs.readFileSync(path.join(upper, 'images', '4k', 'bg_banner_img.astc')), wide, 'Quick Cards shown: the picture cropped for 3840x1467');
                        home11.setBanner('lg', checked(function () {
                          assert.ok(!fs.existsSync(path.join(upper, 'images')), 'LG\'s picture back');
                          assert.ok(home11.banner().own, 'the upload kept to choose again');
                          killed = [];
                          home11.restore(checked(function (back) {
                            assert.strictEqual(back.changed, true);
                            assert.strictEqual(killed.length, 2, 'restarted after putting LG\'s layout back too');
                            assert.ok(runs.slice(before).some(function (x) { return /^umount /.test(x.cmd); }));
                            assert.deepEqual(home11.parts().map(function (p) { return p.shown; }), [true, true, true, true]);
                            assert.strictEqual(home11.banner().choice, 'lg');
                            assert.strictEqual(home11.banner().own, false, 'the upload removed too');
                            console.log('  ✓ uploaded JPEGs work across banner shapes, and putting LG\'s Home screen back unmounts and forgets everything');
                            checkUnderMount(function () {
                              console.log('ALL test-homescreen-webos11.js assertions passed!\n');
                            });
                          }));
                        }));
                      }));
                    }));
                    process.nextTick(function () { wideReq.emit('data', wide); wideReq.emit('end'); });
                  }));
                  process.nextTick(function () { req.emit('data', jpeg); req.emit('end'); });
                }));
              }));
            }));
          }));
        }));
      }));
    }));
  }));
}));

function mkdirp(dir) {
  if (fs.existsSync(dir)) return;
  mkdirp(path.dirname(dir));
  fs.mkdirSync(dir);
}

/*
 * Glasshouse Home's bind mount over com.webos.app.home hides home.xml: an empty
 * app folder stands for it, and binding the parent folder stands for a symlink
 * to LG's real app folder.
 */
function checkUnderMount(done) {
  var apps = path.join(root, 'apps');
  var hiddenApp = path.join(apps, 'com.webos.app.home');
  var hiddenAssets = path.join(hiddenApp, 'data', 'flutter_assets', 'assets');
  var lgApp = path.join(root, 'lg-apps', 'com.webos.app.home');
  var lgAssets = path.join(lgApp, 'data', 'flutter_assets', 'assets');
  var view = path.join(root, 'lg-apps-view');
  var savedStateFile = path.join(state, 'home-webos11.json');
  mkdirp(hiddenApp);
  mkdirp(lgAssets);
  fs.writeFileSync(path.join(lgAssets, 'home.xml'), LG);

  var syncRuns = [];
  var failMount = false;
  function runSync(file, args) {
    syncRuns.push(path.basename(file) + ' ' + args.join(' '));
    if (failMount) throw new Error('mount failed');
    if (/mount$/.test(file) && !/umount$/.test(file)) fs.symlinkSync(lgApp, path.join(view, 'com.webos.app.home'));
    else fs.unlinkSync(path.join(view, 'com.webos.app.home'));
  }
  function setupHidden(hidden) {
    fs.writeFileSync(mounts, hidden ?
      '/dev/mmcblk0p58 ' + hiddenApp + ' ext4 rw,nosuid,relatime,data=ordered 0 0\n' : '');
    home11.init({
      luna: function (u, p, cb) { process.nextTick(function () { cb({ returnValue: true, appId: 'com.webos.app.hdmi1' }); }); },
      config: config, webosVersion: '11.2.0', appDir: hiddenApp, assetsDir: hiddenAssets,
      stateDir: state, overlayDir: overlay, lgAppsView: view, mountsFile: mounts,
      procDir: proc, filesystemsFile: filesystems, checkpointDirs: [path.join(root, 'cp')],
      runSync: runSync
    });
  }

  config = {};
  setupHidden(false);
  assert.strictEqual(home11.supported(), false, 'no home.xml to read');
  assert.deepEqual(syncRuns, [], 'nothing mounted when Glasshouse Home is not over com.webos.app.home');

  failMount = true;
  setupHidden(true);
  assert.strictEqual(home11.supported(), false, 'mount failure leaves supported() false');
  assert.ok(!fs.existsSync(view), 'temporary view removed after mount failure');
  failMount = false;
  syncRuns = [];

  setupHidden(true);
  assert.strictEqual(home11.supported(), true, 'LG\'s home.xml read from under Glasshouse Home\'s bind mount');
  assert.deepEqual(syncRuns, ['mount --bind ' + apps + ' ' + view, 'umount ' + view], 'temporary bind taken off after the read');
  assert.ok(!fs.existsSync(view), 'and its folder removed');
  assert.strictEqual(home11.supported(), true);
  assert.deepEqual(home11.banner().shapes, ['3840x936', '3840x1176', '3840x1467', '3840x1707']);
  assert.strictEqual(syncRuns.length, 2, 'cached after the first read');

  config = { allowHomeLayout: true };
  var beforeRuns = runs.length;
  home11.setPart('quickCards', false, checked(function (rPart) {
    assert.strictEqual(rPart.ok, false, 'refused while Glasshouse Home covers com.webos.app.home');
    assert.ok(/Glasshouse Home/.test(rPart.error), rPart.error);
    assert.strictEqual(runs.length, beforeRuns, 'no overlay mounted while hidden');

    home11.setBanner('black', checked(function (rBan) {
      assert.strictEqual(rBan.ok, false, 'banner refused while Glasshouse Home covers com.webos.app.home');
      assert.ok(/Glasshouse Home/.test(rBan.error), rBan.error);

      fs.writeFileSync(savedStateFile, JSON.stringify({ hidden: ['quickCards'], banner: 'lg' }) + '\n');
      home11.reapply(checked(function () {
        assert.strictEqual(runs.length, beforeRuns, 'reapply skipped while Glasshouse Home covers com.webos.app.home');

        killed = [];
        home11.restore(checked(function (rRest) {
          assert.strictEqual(rRest.ok, true);
          assert.strictEqual(rRest.changed, true);
          assert.ok(!fs.existsSync(savedStateFile), 'saved choices cleared on restore under mount');
          assert.strictEqual(runs.length, beforeRuns, 'no unmount while Glasshouse Home covers com.webos.app.home');
          assert.strictEqual(killed.length, 0, 'no Home process killed on restore under mount');

          // Once Glasshouse Home is unmounted, edits work without re-running init().
          setupHidden(true);
          assert.strictEqual(home11.supported(), true);
          fs.writeFileSync(mounts, '');
          mkdirp(hiddenAssets);
          fs.writeFileSync(path.join(hiddenAssets, 'home.xml'), LG);
          home11.setPart('quickCards', false, checked(function (rAfter) {
            assert.strictEqual(rAfter.ok, true, rAfter.error);
            assert.ok(runs.slice(beforeRuns).some(function (x) { return /mount -t overlay/.test(x.cmd); }), 'overlay mounted once unmounted');
            console.log('  ✓ under Glasshouse Home\'s mount, webOS 11 reads home.xml, waits to apply changes, and works once unmounted');
            done();
          }));
        }));
      }));
    }));
  }));
}

process.on('exit', function () { rmTree(root); });
