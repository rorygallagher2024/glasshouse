/**
 * test/test-nosignal.js - the plain, icon and Art No Signal screens (lib/nosignal):
 * LG's file patched only where the expected lines are there once, mounted and
 * updated or taken away, and the input app restarted only once no input is in front.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var nosignal = require('../server/lib/nosignal');
var waitFor = require('./wait-for').waitFor;

console.log('Running test-nosignal.js ...');

var root = path.join(os.tmpdir(), 'nosignal-' + process.pid);
var state = path.join(root, 'state'), qml = path.join(root, 'qml') + '/';
var file = qml + 'UserInterfaceLayer/Containers/BgViewLayer/Screensaver.qml';
var mountinfo = path.join(root, 'mountinfo');
function mkdirs(d) { d.split('/').reduce(function (p, s) { p = p + s + '/'; if (s && !fs.existsSync(p)) fs.mkdirSync(p); return p; }, ''); }
mkdirs(state); mkdirs(path.dirname(file));

// Only the lines the patch depends on, laid out as LG's are on a C2 and a B8.
var LG = [
  'Item {',
  '    property string currentKey: ""',
  '    RandomMoveItem {',
  '        id: element',
  '            AnimatedImage {',
  '                visible: element.isDynamic && (headerText.text || bodyText.text)',
  '                source: "../../Images/screensaver/screensaver12frame.gif"',
  '            }',
  '            ScreensaverMainText {',
  '                id: headerText',
  '            }',
  '            ScreensaverSubText {',
  '                id: bodyText',
  '                visible: text.length > 0',
  '            }',
  '            ScreensaverSubText {',
  '                visible: photoBody.text.length > 0',
  '            }',
  '    }',
  '}', ''].join('\n');
var LG_PHOTO = [
  'Item {',
  '    property string currentKey: ""',
  '    PhotoSlide {',
  '        id: photoSlide',
  '        photoModel: noSignalPhotoModel',
  '    }',
  '    RandomMoveItem {',
  '        id: element',
  '        visible: visibleScreensaver && noSignalPhotoModel && !noSignalPhotoModel.enabled && !noSignalPhotoModel.opend',
  '            AnimatedImage {',
  '                visible: element.isDynamic && (headerText.text || bodyText.text)',
  '                source: "../../Images/screensaver/screensaver12frame.gif"',
  '            }',
  '            ScreensaverMainText {',
  '                id: headerText',
  '            }',
  '            ScreensaverSubText {',
  '                id: bodyText',
  '                visible: text.length > 0',
  '            }',
  '    }',
  '}', ''].join('\n');
fs.writeFileSync(file, LG);
fs.writeFileSync(mountinfo, '');

var execs = [], launched = [], foreground = 'com.webos.app.hdmi1', sending = true, behind = [], onInputsAsked = null, onKillall = null, pidOf = {}, kills = [];
function exec(cmd, args, opts, cb) {
  execs.push([cmd].concat(args).join(' '));
  if (cmd === '/bin/mount') fs.writeFileSync(mountinfo, '1 2 179:59 ' + state + '/nosignal/Screensaver.qml ' + args[2] + ' rw - ext4 x rw\n');
  if (cmd === '/bin/umount') fs.writeFileSync(mountinfo, '');
  if (cmd === '/usr/bin/killall' && onKillall) onKillall();
  setTimeout(function () { cb(null, '', ''); }, 0);
}
function luna(uri, params, cb) {
  if (uri === 'com.webos.applicationManager/launch') launched.push(params.id + (foreground === 'com.webos.app.home' ? ' over Home' : ''));
  if (uri === 'com.webos.service.eim/getAllInputStatus' && onInputsAsked) onInputsAsked();
  var reply = uri === 'com.webos.service.eim/getAllInputStatus'
    ? { returnValue: true, devices: [{ appId: 'com.webos.app.hdmi1', activate: sending }, { appId: 'com.webos.app.hdmi2', activate: true }] }
    : uri === 'com.webos.applicationManager/running'
      // SAM's list: the app in front, the input app, and any left open behind it.
      // processid only where a test gives one (pidOf), as SAM lists it on a C3.
      ? { returnValue: true, running: [{ id: foreground }, { id: 'com.webos.app.inputcommon' }, { id: 'airplay' }].concat(behind.map(function (id) { return { id: id }; })).map(function (a) {
        if (pidOf[a.id]) a.processid = pidOf[a.id];
        return a;
      }) }
      : { returnValue: true, appId: foreground };
  setTimeout(function () { cb(reply); }, 0);
}
// A /proc of our own: none at first, so the input app is restarted whole.
var proc = path.join(root, 'proc');
function opts(procDir) {
  return { luna: luna, exec: exec, stateDir: state, appQml: qml, mountinfo: mountinfo, pendingFile: path.join(root, 'pending'), retryMs: 20, reopenPollMs: 5, reopenWaitMs: 60,
    config: { port: 8080, token: 'a b' }, inputNames: { hdmi2: 'Apple TV' }, procDir: procDir || path.join(root, 'noproc'),
    kill: function (pid) { kills.push(pid); noProcess(pid); } };
}
function uptime(s) { mkdirs(proc); fs.writeFileSync(path.join(proc, 'uptime'), s + '.00 10.00\n'); }
// A process gone: its fake /proc entry taken away (fs.rmSync is not in Node 0.10).
function noProcess(pid) {
  var d = path.join(proc, String(pid));
  ['cmdline', 'stat'].forEach(function (f) { try { fs.unlinkSync(path.join(d, f)); } catch (e) { /* not there */ } });
  try { fs.rmdirSync(d); } catch (e) { /* not there */ }
}
// An input app process started s seconds after boot, as on a C3.
function inputProcess(pid, s) {
  var d = path.join(proc, String(pid)); mkdirs(d);
  fs.writeFileSync(path.join(d, 'cmdline'), '/usr/bin/com.webos.app.inputcommon\u0000{"reason":"preload"}\u0000');
  var fields = ['S']; for (var i = 0; i < 18; i++) fields.push('0');
  fs.writeFileSync(path.join(d, 'stat'), pid + ' (com.webos.app.i) ' + fields.concat([String(s * 100), '0', '0']).join(' ') + '\n');
}
nosignal.init(opts());

// The patch.
var plain = nosignal.patch(LG, 'plain');
assert.ok(plain.indexOf('visible: element.isDynamic && (headerText.text || bodyText.text) && currentKey !== "noSignal"') !== -1, 'the picture is left out for No Signal');
assert.ok(plain.indexOf('                visible: text.length > 0 && currentKey !== "noSignal"\n') !== -1, 'and the line under the heading');
assert.ok(plain.indexOf('visible: photoBody.text.length > 0\n') !== -1, 'other lines are left as they are');
assert.strictEqual(plain.indexOf('glasshouseNoSignalIcon'), -1, 'plain leaves out the cable icon');
var icon = nosignal.patch(LG, 'icon');
assert.ok(icon.indexOf('            Canvas {\n                id: glasshouseNoSignalIcon\n') !== -1, 'the icon sits before the heading');
assert.ok(icon.indexOf('glasshouseNoSignalIcon') < icon.indexOf('            ScreensaverMainText {'), 'and inside the drifting column');
assert.ok(icon.indexOf('                id: headerText\n                visible: currentKey !== "noSignal"\n') !== -1, 'heading hidden for No Signal');
assert.strictEqual(nosignal.patch(LG.replace('visible: text.length > 0\n', 'visible: true\n'), 'plain'), null, 'a line missing leaves LG\'s screen');
assert.strictEqual(nosignal.patch(LG + '                visible: text.length > 0\n', 'plain'), null, 'and so does a line there twice');
assert.strictEqual(nosignal.patch(LG.replace('id: headerText\n', 'id: otherHeader\n'), 'icon'), null, 'missing header leaves LG\'s screen in icon mode');
// Art: under LG's drifting box, which fades once a picture is in, asking Art's address with the token.
var art = nosignal.patch(LG, 'art');
assert.ok(art.indexOf('    Item {\n        id: glasshouseArt\n') !== -1, 'the pictures sit beside the box, at its level');
assert.ok(art.indexOf('id: glasshouseArt') < art.indexOf('    RandomMoveItem {'), 'and before it, so the box is drawn over them');
assert.ok(art.indexOf('        id: element\n        opacity: currentKey === "noSignal" && glasshouseArt.started ? 0 : 1\n') !== -1, 'the box fades once a picture is in');
assert.ok(art.indexOf('property string api: "http://127.0.0.1:8080/api/art/next?k=a%20b"') !== -1, 'Art\'s address, with the token');
assert.ok(art.indexOf('visible: element.isDynamic && (headerText.text || bodyText.text) && currentKey !== "noSignal"') !== -1, 'LG\'s picture left out, as plain');
assert.ok(art.indexOf('text: headerText.text') !== -1, 'LG\'s own words for No Signal on the label');
assert.strictEqual(nosignal.patch(LG.replace('    RandomMoveItem {\n', '    Item {\n'), 'art'), null, 'no drifting box, no Art');
assert.ok(nosignal.patch(LG.replace('    RandomMoveItem {\n', '    Item {\n'), 'icon'), 'while the others are still offered');
// webOS 9+ No Signal Image photo slide and RandomMoveItem guard.
['plain', 'icon', 'art'].forEach(function (mode) {
  var patchedPhoto = nosignal.patch(LG_PHOTO, mode);
  assert.ok(patchedPhoto.indexOf('photoModel: ({ enabled: false, currentIdx: 0, imgArray: [] })') !== -1, mode + ' disables LG PhotoSlide model');
  assert.ok(patchedPhoto.indexOf('visible: visibleScreensaver && (currentKey === "noSignal" || (noSignalPhotoModel && !noSignalPhotoModel.enabled && !noSignalPhotoModel.opend))') !== -1, mode + ' shows RandomMoveItem for No Signal');
});
var patchedOpened = nosignal.patch(LG_PHOTO.replace('!noSignalPhotoModel.opend', '!noSignalPhotoModel.opened'), 'plain');
assert.ok(patchedOpened.indexOf('currentKey === "noSignal" || (noSignalPhotoModel && !noSignalPhotoModel.enabled && !noSignalPhotoModel.opened)') !== -1, 'also matches opened spelling');
assert.deepEqual(nosignal.status(), { ok: true, available: true, art: true, custom: true, customScreens: [], on: false, mode: 'lg', applied: false, restartPending: false, heldBy: '' });
console.log('  ✓ LG\'s file is patched only where the expected lines are there once');

var steps = [
  function (next) {
    // Switched on with an input in front: mounted, the restart held back.
    nosignal.set(true, function (r) {
      assert.strictEqual(r.on, true);
      assert.strictEqual(r.mode, 'plain');
      assert.strictEqual(r.applied, true);
      assert.deepEqual(execs, ['/bin/mount --bind ' + state + '/nosignal/Screensaver.qml ' + file]);
      assert.strictEqual(fs.readFileSync(path.join(state, 'nosignal', 'Screensaver.qml'), 'utf8'), plain);
      setTimeout(function () {
        assert.strictEqual(execs.length, 1, 'no restart while an input is on screen');
        assert.strictEqual(nosignal.status().restartPending, true);
        foreground = 'com.webos.app.home';
        waitFor(function () { return execs.length === 2; }, function () {
          assert.strictEqual(execs[1], '/usr/bin/killall com.webos.app.inputcommon', 'restarted once Home is in front');
          assert.strictEqual(nosignal.status().restartPending, false);
          console.log('  ✓ switched on, it is mounted, and the input app restarted once no input is in front');
          next();
        }, 'the restart once Home is in front', 2000);
      }, 80);
    });
  },
  function (next) {
    // An input open behind an app: on a C9 (webOS 4.10) it never came back
    // after the input app restarted (#1755), so the restart waits for it.
    execs = []; foreground = 'com.webos.app.browser'; behind = ['com.webos.app.hdmi2'];
    nosignal.set('art', function () {
      setTimeout(function () {
        assert.strictEqual(execs.length, 0, 'no restart while an input is open behind the browser');
        assert.strictEqual(nosignal.status().restartPending, true);
        assert.strictEqual(nosignal.status().heldBy, 'Apple TV', 'the Inputs tab names it');
        behind = [];
        waitFor(function () { return execs.length === 1; }, function () {
          assert.deepEqual(execs, ['/usr/bin/killall com.webos.app.inputcommon']);
          assert.strictEqual(nosignal.status().heldBy, '');
          foreground = 'com.webos.app.home';
          nosignal.set('plain', function () {
            waitFor(function () { return execs.length === 2; }, function () {
              console.log('  ✓ an input open behind an app holds the restart back until it is closed');
              next();
            }, 'the restart back to plain', 2000);
          });
        }, 'the restart once the input is closed', 2000);
      }, 100);
    });
  },
  function (next) {
    // Switching between plain and icon while mounted updates the file in place from LG's saved copy.
    execs = [];
    nosignal.set('icon', function (r) {
      assert.strictEqual(r.on, true);
      assert.strictEqual(r.mode, 'icon');
      assert.strictEqual(r.applied, true);
      assert.strictEqual(fs.readFileSync(path.join(state, 'nosignal', 'Screensaver.qml'), 'utf8'), icon);
      assert.strictEqual(fs.readFileSync(path.join(state, 'nosignal', 'Screensaver.lg.qml'), 'utf8'), LG);
      waitFor(function () { return execs.length === 1; }, function () {
        assert.deepEqual(execs, ['/usr/bin/killall com.webos.app.inputcommon']);
        console.log('  ✓ switched to the disconnected cable icon while mounted, updating in place');
        next();
      }, 'the restart after switching to icon', 2000);
    });
  },
  function (next) {
    // To Art in place, and the saved copy still says Art can be offered.
    execs = [];
    nosignal.set('art', function (r) {
      assert.strictEqual(r.mode, 'art');
      assert.strictEqual(r.art, true);
      assert.strictEqual(fs.readFileSync(path.join(state, 'nosignal', 'Screensaver.qml'), 'utf8'), art);
      waitFor(function () { return execs.length === 1; }, function () {
        nosignal.set('icon', function () {
          waitFor(function () { return execs.length === 2; }, function () {
            console.log('  ✓ switched to Art and back while mounted');
            next();
          }, 'the restart back to icon', 2000);
        });
      }, 'the restart after switching to Art', 2000);
    });
  },
  function (next) {
    // Again at a server start: already mounted, nothing more.
    execs = [];
    nosignal.apply(function (r) {
      assert.strictEqual(r.applied, true);
      assert.deepEqual(execs, []);
      // But a restart the last server still owed is taken up.
      foreground = 'com.webos.app.hdmi1';
      nosignal.set(false, function () {
        assert.strictEqual(nosignal.status().restartPending, true);
        nosignal.init(opts());
        assert.strictEqual(nosignal.status().restartPending, false);
        execs = []; foreground = 'com.webos.app.home';
        nosignal.set(true, function () {
          waitFor(function () { return execs.length === 2; }, function () {
            assert.strictEqual(execs[1], '/usr/bin/killall com.webos.app.inputcommon');
            console.log('  ✓ a restart owed when the server stopped is made by the next one');
            next();
          }, 'the owed restart', 2000);
        });
      });
    });
  },
  function (next) {
    // Switched off: unmounted and restarted, Home in front.
    execs = [];
    nosignal.set(false, function (r) {
      assert.strictEqual(r.on, false);
      assert.strictEqual(r.applied, false);
      waitFor(function () { return execs.length === 2; }, function () {
        assert.deepEqual(execs, ['/bin/umount ' + file, '/usr/bin/killall com.webos.app.inputcommon']);
        console.log('  ✓ switched off, LG\'s screen is back and the input app restarted');
        next();
      }, 'the unmount and restart', 2000);
    });
  },
  function (next) {
    // An input in front with nothing coming in, as after a boot onto an empty
    // one: there is no picture to blank, so the restart does not wait.
    execs = []; foreground = 'com.webos.app.hdmi1'; sending = false;
    nosignal.set(true, function () {
      waitFor(function () { return launched.length === 1; }, function () {
        assert.strictEqual(execs[1], '/usr/bin/killall com.webos.app.inputcommon');
        assert.deepEqual(launched, ['com.webos.app.hdmi1'], 'the input is opened again after the wait where it stays, as on webOS 4');
        console.log('  ✓ an input with nothing coming in does not hold the restart back, and is opened again');
        foreground = 'com.webos.app.home'; sending = true;
        nosignal.set(false, function () {
          waitFor(function () { return execs.length === 4; }, next, 'the restart on switching off', 2000);
        });
      }, 'the restart over an empty input', 2000);
    });
  },
  function (next) {
    // A C3 after a boot: the boot's input app process (4 s) has HDMI 1 in
    // front with nothing coming in; live TV, preloaded after the mount (76 s),
    // is open behind. It already has the new screen, so it holds nothing back,
    // and only the boot's process is stopped.
    fs.mkdirSync(proc); uptime(30); inputProcess(2509, 4);
    nosignal.init(opts(proc));
    execs = []; launched = []; kills = []; foreground = 'com.webos.app.hdmi1'; sending = false;
    pidOf = { 'com.webos.app.hdmi1': 2509 };
    nosignal.set(true, function () {
      inputProcess(3100, 76); uptime(80);
      behind = ['com.webos.app.livetv']; pidOf['com.webos.app.livetv'] = 3100;
      waitFor(function () { return launched.length === 1; }, function () {
        assert.deepEqual(kills, [2509], 'only the process started before the mount');
        assert.deepEqual(execs, ['/bin/mount --bind ' + state + '/nosignal/Screensaver.qml ' + file], 'no killall');
        assert.deepEqual(launched, ['com.webos.app.hdmi1'], 'the input in front opened again');
        assert.strictEqual(nosignal.status().restartPending, false);
        console.log('  ✓ an input opened after the change does not hold the restart, and only older processes are stopped');
        next();
      }, 'the restart of the old process', 2000);
    });
  },
  function (next) {
    // An input whose process started before the change still holds it back
    // (#1755); one started after does not, and is not stopped.
    noProcess(3100);   // live TV closed meanwhile
    inputProcess(2600, 90); uptime(200);
    execs = []; launched = []; kills = []; foreground = 'com.webos.app.browser'; sending = true;
    behind = ['com.webos.app.hdmi2', 'com.webos.app.livetv']; pidOf['com.webos.app.hdmi2'] = 2600;
    nosignal.set('icon', function () {
      inputProcess(3300, 250); uptime(260);
      pidOf['com.webos.app.livetv'] = 3300;
      setTimeout(function () {
        assert.deepEqual(kills, [], 'held while an older input is open behind');
        assert.strictEqual(nosignal.status().heldBy, 'Apple TV');
        behind = ['com.webos.app.livetv'];
        waitFor(function () { return kills.length === 1; }, function () {
          assert.deepEqual(kills, [2600], 'live TV, opened after the change, is left as it is');
          assert.deepEqual(execs, []);
          console.log('  ✓ an input opened before the change still holds the restart back');
          next();
        }, 'the restart once the older input is closed', 2000);
      }, 100);
    });
  },
  function (next) {
    // An input SAM lists with no process found: not known, so held as before.
    execs = []; kills = []; foreground = 'com.webos.app.home';
    behind = ['com.webos.app.hdmi3']; pidOf['com.webos.app.hdmi3'] = 9999;
    nosignal.set('plain', function () {
      setTimeout(function () {
        assert.deepEqual(execs, [], 'held as before');
        assert.deepEqual(kills, []);
        // And with the time since boot not readable, restarted whole.
        behind = []; fs.unlinkSync(path.join(proc, 'uptime'));
        waitFor(function () { return execs.length === 1; }, function () {
          assert.deepEqual(execs, ['/usr/bin/killall com.webos.app.inputcommon']);
          assert.deepEqual(kills, []);
          console.log('  ✓ where a process is not known, the input app is restarted whole');
          next();
        }, 'the whole restart', 2000);
      }, 100);
    });
  },
  function (next) {
    // A restart owed by the last server, with the change's time: none of the
    // processes now running is older, so nothing is restarted.
    fs.writeFileSync(path.join(root, 'pending'), 'changed 245\n');
    noProcess(9999);
    nosignal.init(opts(proc));
    execs = []; kills = []; behind = ['com.webos.app.livetv']; uptime(300);
    nosignal.apply(function () {
      waitFor(function () { return !nosignal.status().restartPending; }, function () {
        assert.deepEqual(kills, []); assert.deepEqual(execs, []);
        assert.strictEqual(fs.existsSync(path.join(root, 'pending')), false);
        // With an older time, the older process is stopped (live TV, now
        // closed, would otherwise hold it back).
        behind = [];
        fs.writeFileSync(path.join(root, 'pending'), 'changed 251\n');
        nosignal.init(opts(proc));
        nosignal.apply(function () {
          waitFor(function () { return kills.length === 1; }, function () {
            assert.deepEqual(kills, [3300]); assert.deepEqual(execs, []);
            // Back to no /proc, and off, for the steps after.
            behind = []; pidOf = {}; nosignal.init(opts());
            nosignal.set(false, function () {
              waitFor(function () { return execs.length === 2; }, function () {
                console.log('  ✓ an owed restart keeps the change\'s time, and restarts only what is older');
                next();
              }, 'the restart on switching off', 2000);
            });
          }, 'the owed restart of the older process', 2000);
        });
      }, 'the owed restart taken up', 2000);
    });
  },
  function (next) {
    // webOS 9 closes the input with the input app and opens Home about 1 s
    // later, closing an input launched before then: it is launched once Home
    // is in front.
    execs = []; launched = []; foreground = 'com.webos.app.hdmi1'; sending = false;
    onKillall = function () {
      foreground = '';
      setTimeout(function () {
        assert.deepEqual(launched, [], 'not launched while SAM has nothing in front');
        foreground = 'com.webos.app.home';
      }, 30);
    };
    nosignal.set(true, function () {
      waitFor(function () { return launched.length === 1; }, function () {
        assert.deepEqual(launched, ['com.webos.app.hdmi1 over Home'], 'the input is opened again once Home is in front');
        console.log('  ✓ an empty input closed with the input app is opened again once Home has opened');
        onKillall = null; foreground = 'com.webos.app.home'; sending = true;
        nosignal.set(false, function () {
          waitFor(function () { return execs.length === 4; }, next, 'the restart on switching off', 2000);
        });
      }, 'the input opened again over Home', 2000);
    });
  },
  function (next) {
    // Another app opened after the restart: the input is not put over it.
    execs = []; launched = []; foreground = 'com.webos.app.hdmi1'; sending = false;
    onKillall = function () { foreground = 'netflix'; };
    nosignal.set(true, function () {
      waitFor(function () { return execs.length === 2; }, function () {
        setTimeout(function () {
          assert.deepEqual(launched, [], 'the input is not opened over the app');
          console.log('  ✓ an app opened after the restart is not covered by the input');
          onKillall = null; foreground = 'com.webos.app.home'; sending = true;
          nosignal.set(false, function () {
            waitFor(function () { return execs.length === 4; }, next, 'the restart on switching off', 2000);
          });
        }, 120);
      }, 'the restart over an empty input', 2000);
    });
  },
  function (next) {
    // Home opened over the empty input while the inputs were asked, as on a
    // wake: the input is not opened again over it, and the restart is made
    // once Home is in front.
    execs = []; launched = []; foreground = 'com.webos.app.hdmi1'; sending = false;
    onInputsAsked = function () { foreground = 'com.webos.app.home'; };
    nosignal.set(true, function () {
      waitFor(function () { return nosignal.status().restartPending === false; }, function () {
        assert.ok(execs.indexOf('/usr/bin/killall com.webos.app.inputcommon') !== -1, 'restarted once Home is in front');
        assert.deepEqual(launched, [], 'the input is not opened again over Home');
        console.log('  ✓ Home opening over an empty input while it is checked is not covered by the input again');
        onInputsAsked = null; sending = true;
        nosignal.set(false, function () {
          waitFor(function () { return nosignal.status().restartPending === false && execs.length >= 3; }, next, 'the restart on switching off', 2000);
        });
      }, 'the restart with Home in front', 2000);
    });
  },
  function (next) {
    // Community No Signal screens: validateFolder, listCustom, resolve, patch, set, and fallback.
    var customDir = path.join(state, 'nosignals');
    var dvdDir = path.join(customDir, 'dvd');
    var badDir = path.join(customDir, 'bad');
    mkdirs(dvdDir); mkdirs(badDir);
    fs.writeFileSync(path.join(dvdDir, 'nosignal.json'), JSON.stringify({
      manifest: 1, version: '1.0.0', name: 'DVD style', description: 'Bouncing logo', author: 'mmmago', license: 'MIT', main: 'main.qml'
    }));
    fs.writeFileSync(path.join(dvdDir, 'main.qml'), 'import QtQuick 2.4\nItem { property bool hidesLg: true }\n');
    fs.writeFileSync(path.join(dvdDir, 'dvd.png'), 'pngbytes');
    fs.writeFileSync(path.join(badDir, 'nosignal.json'), JSON.stringify({
      manifest: 1, version: '1.0.0', name: 'Bad', description: 'Broken', author: 'test', license: 'MIT'
    }));
    fs.writeFileSync(path.join(badDir, 'main.qml'), 'import QtQuick 2.4\nItem { width: 100\n');
    nosignal.invalidateCatalog();

    var valOk = nosignal.validateFolder(dvdDir, 'dvd');
    assert.strictEqual(valOk.ok, true, valOk.error);
    assert.strictEqual(valOk.screen.localId, 'user-dvd');
    var listed = nosignal.listCustom();
    assert.strictEqual(listed.length, 2);
    assert.strictEqual(listed[0].id, 'bad');
    assert.ok(listed[0].problem, 'invalid custom screen records problem');
    assert.strictEqual(listed[1].id, 'dvd');
    assert.strictEqual(listed[1].problem, null);
    assert.ok(nosignal.resolve('dvd', 'main.qml'));
    assert.ok(nosignal.resolve('dvd', 'dvd.png'));
    assert.strictEqual(nosignal.resolve('dvd', '../bad/main.qml'), null);
    assert.strictEqual(nosignal.resolve('dvd', '.hidden'), null);

    // A picture shipped in the folder is offered as the screen's preview.
    assert.strictEqual(listed[1].preview, undefined, 'no preview without a preview file');
    assert.strictEqual(nosignal.previewFile('user-dvd'), null);
    fs.writeFileSync(path.join(dvdDir, 'preview.png'), 'pngbytes');
    var dvdPrev = nosignal.previewFile('user-dvd');
    assert.ok(dvdPrev && dvdPrev.mime === 'image/png', 'preview.png is found');
    assert.strictEqual(nosignal.listCustom()[1].preview, '/api/nosignal/preview?id=user-dvd');
    assert.strictEqual(nosignal.previewFile('user-missing'), null);
    assert.strictEqual(nosignal.previewFile('../dvd'), null);

    var patchedDvd = nosignal.patch(LG, 'user-dvd');
    assert.ok(patchedDvd.indexOf('id: glasshouseCustomNoSignal') !== -1);
    assert.ok(patchedDvd.indexOf('http://127.0.0.1:8080/nosignal/dvd/main.qml') !== -1);
    assert.ok(patchedDvd.indexOf('opacity: currentKey === "noSignal" && glasshouseCustomNoSignal.hidesLg ? 0 : 1') !== -1);
    assert.strictEqual(nosignal.patch(LG, 'user-bad'), null, 'invalid custom screen refuses patch');

    execs = [];
    nosignal.set('user-dvd', function (r) {
      assert.strictEqual(r.mode, 'user-dvd');
      assert.strictEqual(r.applied, true);
      assert.strictEqual(r.custom, true);
      waitFor(function () { return execs.length === 2; }, function () {
        // Removing custom folder falls back cleanly to LG's screen on next apply().
        fs.unlinkSync(path.join(dvdDir, 'dvd.png'));
        fs.unlinkSync(path.join(dvdDir, 'preview.png'));
        fs.unlinkSync(path.join(dvdDir, 'main.qml'));
        fs.unlinkSync(path.join(dvdDir, 'nosignal.json'));
        fs.rmdirSync(dvdDir);
        nosignal.invalidateCatalog();
        execs = [];
        nosignal.apply(function (r2) {
          assert.strictEqual(r2.mode, 'lg');
          assert.strictEqual(r2.applied, false);
          waitFor(function () { return execs.length === 2; }, function () {
            console.log('  ✓ custom No Signal folder validation, resolve, Loader patch, set and fallback');
            next();
          }, 'fallback unmount restart', 2000);
        });
      }, 'custom set restart', 2000);
    });
  },
  function (next) {
    // webOS 9+: per-input processes let a foreground no-signal input restart
    // its own process right away while another old input stays open behind it.
    var o = opts(proc); o.retryMs = 5000;
    inputProcess(4100, 100); inputProcess(4200, 110); uptime(200);
    nosignal.init(o);
    execs = []; launched = []; kills = [];
    foreground = 'com.webos.app.hdmi2'; sending = true;
    behind = ['com.webos.app.hdmi1'];
    pidOf = { 'com.webos.app.hdmi1': 4100, 'com.webos.app.hdmi2': 4200 };
    nosignal.set('icon', function () {
      setTimeout(function () {
        assert.deepEqual(kills, [], 'active foreground input is not blanked');
        // Switching to the empty HDMI 1 triggers onAppChanged immediately
        // without waiting for retryMs (5000 ms), restarting only PID 4100.
        foreground = 'com.webos.app.hdmi1'; sending = false;
        behind = ['com.webos.app.hdmi2'];
        nosignal.onAppChanged();
        waitFor(function () { return launched.length === 1; }, function () {
          assert.deepEqual(kills, [4100], 'restarts only the foreground empty input');
          assert.deepEqual(launched, ['com.webos.app.hdmi1'], 'reopens the empty input');
          assert.strictEqual(nosignal.status().restartPending, true, 'still pending for background HDMI 2');
          assert.strictEqual(nosignal.status().heldBy, 'Apple TV');
          // Once the reopened HDMI 1 has a newer PID and HDMI 2 closes, pending clears.
          inputProcess(4300, 210); uptime(215);
          pidOf['com.webos.app.hdmi1'] = 4300;
          behind = [];
          nosignal.onAppChanged();
          waitFor(function () { return !nosignal.status().restartPending; }, function () {
            assert.deepEqual(kills, [4100, 4200], 'background process cleaned up once closed');
            // Shared PID (webOS 4 style) with another input behind stays held back.
            noProcess(4300);
            inputProcess(4400, 150); uptime(300);
            kills = []; launched = [];
            foreground = 'com.webos.app.hdmi1'; sending = false;
            behind = ['com.webos.app.hdmi2'];
            pidOf = { 'com.webos.app.hdmi1': 4400, 'com.webos.app.hdmi2': 4400 };
            nosignal.set('plain', function () {
              setTimeout(function () {
                assert.deepEqual(kills, [], 'shared inputcommon PID is not killed while another input shares it');
                assert.strictEqual(nosignal.status().heldBy, 'Apple TV');
                behind = []; pidOf = {}; noProcess(4400);
                nosignal.init(opts());
                foreground = 'com.webos.app.home'; sending = true;
                nosignal.set(false, function () {
                  waitFor(function () { return !nosignal.status().restartPending; }, function () {
                    console.log('  ✓ per-process foreground no-signal input restarts without being blocked by background inputs, and onAppChanged rechecks immediately');
                    next();
                  }, 'cleanup off', 2000);
                });
              }, 80);
            });
          }, 'clear pending once background input closes', 2000);
        }, 'foreground empty input per-PID restart', 2000);
      }, 60);
    });
  },
  function (next) {
    // A firmware whose file differs: offered as unavailable, nothing mounted.
    execs = [];
    fs.writeFileSync(file, LG.replace('visible: text.length > 0\n', 'visible: shown\n'));
    assert.strictEqual(nosignal.status().available, false);
    nosignal.set(true, function (r) {
      assert.strictEqual(r.applied, false);
      assert.deepEqual(execs, [], 'nothing mounted over an unknown screen');
      nosignal.set(false, function () { next(); });
    });
  }
];
(function run(i) {
  if (i >= steps.length) {
    console.log('ALL test-nosignal.js assertions passed!');
    process.exit(0);
  }
  steps[i](function () { run(i + 1); });
})(0);
