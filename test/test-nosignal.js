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

// signal: HDMI 1's hdmiSignalExist, as a C2 reports it; left out while undefined, as on a B8.
var signal;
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
    ? { returnValue: true, devices: [signal === undefined ? { appId: 'com.webos.app.hdmi1', activate: sending } : { appId: 'com.webos.app.hdmi1', activate: sending, hdmiSignalExist: signal }, { appId: 'com.webos.app.hdmi2', activate: true }] }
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
// sam's CRIU checkpoints, as on a C2: none until a test makes them.
var ckptTmp = path.join(root, 'checkpoint'), ckptFlash = path.join(root, 'cmn_data', 'checkpoint');
function opts(procDir) {
  return { luna: luna, exec: exec, stateDir: state, appQml: qml, mountinfo: mountinfo, pendingFile: path.join(root, 'pending'), retryMs: 20, emptyAgainMs: 20, reopenPollMs: 5, reopenWaitMs: 60,
    config: { port: 8080, token: 'a b' }, inputNames: { hdmi2: 'Apple TV' }, procDir: procDir || path.join(root, 'noproc'),
    checkpointDirs: [ckptTmp, ckptFlash],
    kill: function (pid) { kills.push(pid); noProcess(pid); } };
}
function uptime(s) { mkdirs(proc); fs.writeFileSync(path.join(proc, 'uptime'), s + '.00 10.00\n'); }
// A process gone: its fake /proc entry taken away (fs.rmSync is not in Node 0.10).
function noProcess(pid) {
  var d = path.join(proc, String(pid));
  ['cmdline', 'stat'].forEach(function (f) { try { fs.unlinkSync(path.join(d, f)); } catch (e) { /* not there */ } });
  try { fs.rmdirSync(d); } catch (e) { /* not there */ }
}
// An input app process started s seconds after boot, as on a C3; restored:
// from the boot's checkpoint, with the command line of the launch that made it,
// as on a C2.
function inputProcess(pid, s, restored) {
  var d = path.join(proc, String(pid)); mkdirs(d);
  fs.writeFileSync(path.join(d, 'cmdline'), '/usr/bin/com.webos.app.inputcommon\u0000' + (restored
    ? '{"event":"launch","reason":"undefined","appId":"com.webos.app.inputcommon","parameters":{"snapshot":true}}'
    : '{"reason":"preload"}') + '\u0000');
  var fields = ['S']; for (var i = 0; i < 18; i++) fields.push('0');
  fs.writeFileSync(path.join(d, 'stat'), pid + ' (com.webos.app.i) ' + fields.concat([String(s * 100), '0', '0']).join(' ') + '\n');
}
nosignal.init(opts());

// The patch (dynamic controller where RandomMoveItem and headerText are present).
var plain = nosignal.patch(LG, 'plain');
assert.ok(plain.indexOf('visible: element.isDynamic && (headerText.text || bodyText.text) && (currentKey !== "noSignal" || glasshouseNoSignal.mode === "lg")') !== -1, 'the picture is left out for non-LG No Signal modes');
assert.ok(plain.indexOf('                visible: text.length > 0 && (currentKey !== "noSignal" || glasshouseNoSignal.mode === "lg")\n') !== -1, 'and the line under the heading');
assert.ok(plain.indexOf('visible: photoBody.text.length > 0\n') !== -1, 'other lines are left as they are');
assert.ok(plain.indexOf('id: glasshouseNoSignal\n') !== -1, 'dynamic controller injected');
assert.ok(plain.indexOf('property string mode: "plain"') !== -1, 'initial mode baked in');
assert.ok(plain.indexOf('property string liveApi: "http://127.0.0.1:8080/api/nosignal/live"') !== -1, 'live poll address');
// The patched file is readable by any app on the TV: the token is never in it.
assert.strictEqual(plain.indexOf('a%20b'), -1, 'no token in the patched file');
var icon = nosignal.patch(LG, 'icon');
assert.ok(icon.indexOf('            Canvas {\n                id: glasshouseNoSignalIcon\n') !== -1, 'the icon sits before the heading');
assert.ok(icon.indexOf('glasshouseNoSignalIcon') < icon.indexOf('            ScreensaverMainText {'), 'and inside the drifting column');
assert.ok(icon.indexOf('visible: currentKey === "noSignal" && glasshouseNoSignal.mode === "icon"') !== -1, 'icon shown only in icon mode');
assert.ok(icon.indexOf('                id: headerText\n                visible: currentKey !== "noSignal" || glasshouseNoSignal.mode !== "icon"\n') !== -1, 'heading hidden only in icon mode');
assert.strictEqual(nosignal.patch(LG.replace('visible: text.length > 0\n', 'visible: true\n'), 'plain'), null, 'a line missing leaves LG\'s screen');
assert.strictEqual(nosignal.patch(LG + '                visible: text.length > 0\n', 'plain'), null, 'and so does a line there twice');
assert.strictEqual(nosignal.patch(LG.replace('id: headerText\n', 'id: otherHeader\n'), 'icon'), null, 'missing header leaves LG\'s screen in icon mode');
// Art: nested inside glasshouseNoSignal beside the box, which fades once a picture is in.
var art = nosignal.patch(LG, 'art');
assert.ok(art.indexOf('    Item {\n        id: glasshouseNoSignal\n') !== -1, 'the controller sits beside the box, at its level');
assert.ok(art.indexOf('id: glasshouseNoSignal') < art.indexOf('    RandomMoveItem {'), 'and before it, so the box is drawn over them');
assert.ok(art.indexOf('        id: element\n        opacity: currentKey === "noSignal" && glasshouseNoSignal.hidesLg ? 0 : 1\n') !== -1, 'the box fades once Art or a custom screen hides it');
assert.ok(art.indexOf('property string api: "http://127.0.0.1:8080/api/art/next"') !== -1, 'Art\'s address');
assert.strictEqual(art.indexOf('a%20b'), -1, 'no token in the Art patch');
assert.ok(art.indexOf('text: headerText.text') !== -1, 'LG\'s own words for No Signal on the label');
assert.strictEqual(nosignal.patch(LG.replace('    RandomMoveItem {\n', '    Item {\n'), 'art'), null, 'no drifting box, no Art');
var staticIcon = nosignal.patch(LG.replace('    RandomMoveItem {\n', '    Item {\n'), 'icon');
assert.ok(staticIcon && staticIcon.indexOf('id: glasshouseNoSignal\n') === -1, 'without RandomMoveItem, icon still patches statically');
// webOS 9+ No Signal Image photo slide and RandomMoveItem guard.
['plain', 'icon', 'art'].forEach(function (mode) {
  var patchedPhoto = nosignal.patch(LG_PHOTO, mode);
  assert.ok(patchedPhoto.indexOf('photoModel: (glasshouseNoSignal.mode === "lg" ? noSignalPhotoModel : ({ enabled: false, currentIdx: 0, imgArray: [], numOfFileNotFoundError: 0, numOfTryCountInError: 0, updateFile: function () {}, initImgPathToDefault: function () {} }))') !== -1, mode + ' gates LG PhotoSlide model on lg mode');
  assert.ok(patchedPhoto.indexOf('visible: visibleScreensaver && ((currentKey === "noSignal" && glasshouseNoSignal.mode !== "lg") || (noSignalPhotoModel && !noSignalPhotoModel.enabled && !noSignalPhotoModel.opend))') !== -1, mode + ' shows RandomMoveItem for non-LG No Signal');
});
var patchedOpened = nosignal.patch(LG_PHOTO.replace('!noSignalPhotoModel.opend', '!noSignalPhotoModel.opened'), 'plain');
assert.ok(patchedOpened.indexOf('(currentKey === "noSignal" && glasshouseNoSignal.mode !== "lg") || (noSignalPhotoModel && !noSignalPhotoModel.enabled && !noSignalPhotoModel.opened)') !== -1, 'also matches opened spelling');
var st0 = nosignal.status();
var saverIds = st0.savers.map(function (sv) { return sv.saver; });
delete st0.savers;
assert.deepEqual(st0, { ok: true, available: true, art: true, custom: true, customScreens: [], on: false, mode: 'lg', applied: false, restartPending: false, heldBy: '' });
console.log('  ✓ LG\'s file is patched only where the expected lines are there once');

// Glasshouse's own screen savers as the No Signal screen: those that take only their level.
assert.deepEqual(saverIds, ['bokeh', 'currents', 'filament', 'fireworks', 'harmonograph', 'incense', 'murmuration', 'neo', 'pelagia', 'starfield', 'tesseract', 'veils', 'vortex'],
  'the savers that need nothing but their level, not the clock, news, Home Assistant, the picture frame or video');
var veils = nosignal.resolve('saver-veils', 'main.qml');
assert.ok(veils && typeof veils.text === 'string', 'the saver\'s file is sent changed');
assert.ok(/^Item \{\n    property bool hidesLg: false\n    Rectangle \{ anchors\.fill: parent; color: "black"; z: -1 \}$/m.test(veils.text), 'an Item over black, leaving LG\'s "No Signal" over it');
['WebOSWindow', 'Eos.Window', 'windowType', 'appId:', '__TVWEB_'].forEach(function (gone) {
  assert.strictEqual(veils.text.indexOf(gone), -1, gone + ' is taken out');
});
assert.ok(veils.text.indexOf('property int level: 0') !== -1, 'drawn at the level the screen saver is, dim by default');
var oBright = opts(); oBright.saverLevel = function () { return 1; }; nosignal.init(oBright);
assert.ok(nosignal.resolve('saver-veils', 'main.qml').text.indexOf('property int level: 1') !== -1, 'and bright where the screen saver is');
assert.ok(nosignal.resolve('saver-starfield', 'star.png') && !nosignal.resolve('saver-starfield', 'star.png').text, 'its pictures sent as they are');
assert.strictEqual(nosignal.resolve('saver-clock', 'main.qml'), null, 'a saver that needs more is not sent');
assert.strictEqual(nosignal.resolve('saver-veils', '../clock/main.qml'), null, 'nor anything outside its folder');
var oSkip = opts(); oSkip.skipSavers = ['veils']; nosignal.init(oSkip);
assert.strictEqual(nosignal.resolve('saver-veils', 'main.qml'), null, 'a folder left under an old name is not offered');
nosignal.init(opts());
assert.strictEqual(nosignal.saverQml('import QtQuick 2.4\nItem {\n}\n', 0), null, 'a file not shaped as a saver is left alone');
assert.ok(nosignal.patch(LG, 'saver-veils').indexOf('property string customUrl: "http://127.0.0.1:8080/nosignal/saver-veils/main.qml"') !== -1, 'loaded as a community screen is');
assert.strictEqual(nosignal.patch(LG, 'saver-clock'), null, 'not one that cannot be');
nosignal.init(opts());
console.log('  ✓ Glasshouse\'s own screen savers can be the No Signal screen, changed from windows as they are sent');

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
    // Switching between plain, icon and Art while dynamically mounted updates
    // the file and live() endpoint in place with zero input app restarts.
    execs = [];
    var seq0 = nosignal.live().seq;
    nosignal.set('icon', function (r) {
      assert.strictEqual(r.on, true);
      assert.strictEqual(r.mode, 'icon');
      assert.strictEqual(r.applied, true);
      assert.strictEqual(r.restartPending, false);
      assert.strictEqual(fs.readFileSync(path.join(state, 'nosignal', 'Screensaver.qml'), 'utf8'), icon);
      assert.strictEqual(fs.readFileSync(path.join(state, 'nosignal', 'Screensaver.lg.qml'), 'utf8'), LG);
      assert.strictEqual(nosignal.live().mode, 'icon');
      assert.ok(nosignal.live().seq > seq0, 'live seq incremented on switch');
      var seq1 = nosignal.live().seq;
      nosignal.set('art', function (r2) {
        assert.strictEqual(r2.mode, 'art');
        assert.strictEqual(r2.art, true);
        assert.strictEqual(r2.restartPending, false);
        assert.strictEqual(fs.readFileSync(path.join(state, 'nosignal', 'Screensaver.qml'), 'utf8'), art);
        assert.strictEqual(nosignal.live().mode, 'art');
        assert.ok(nosignal.live().seq > seq1);
        setTimeout(function () {
          assert.deepEqual(execs, [], 'no killall when switching modes dynamically');
          console.log('  ✓ switching between plain, icon and Art updates live without restarting the input app');
          next();
        }, 80);
      });
    });
  },
  function (next) {
    // Switched off while dynamically mounted: unmounted with no restart (running
    // inputcommon switches back to LG via /api/nosignal/live).
    execs = [];
    nosignal.set(false, function (r) {
      assert.strictEqual(r.on, false);
      assert.strictEqual(r.applied, false);
      assert.strictEqual(r.restartPending, false);
      assert.strictEqual(nosignal.live().mode, 'lg');
      setTimeout(function () {
        assert.deepEqual(execs, ['/bin/umount ' + file], 'unmounted without killing inputcommon');
        console.log('  ✓ switched off while dynamically mounted, unmounted without restart');
        next();
      }, 80);
    });
  },
  function (next) {
    // Switched back to LG's screen while a restart is still owed: the input app
    // may be running an older, fixed patch, so the restart is kept and made.
    execs = []; foreground = 'com.webos.app.browser'; behind = ['com.webos.app.hdmi2'];
    nosignal.set('plain', function () {
      setTimeout(function () {
        assert.strictEqual(nosignal.status().restartPending, true, 'restart owed while an input is open behind');
        execs = [];
        nosignal.set(false, function (r) {
          assert.strictEqual(r.applied, false);
          assert.strictEqual(r.restartPending, true, 'the owed restart is kept');
          behind = [];
          waitFor(function () { return execs.indexOf('/usr/bin/killall com.webos.app.inputcommon') !== -1; }, function () {
            assert.strictEqual(execs[0], '/bin/umount ' + file);
            foreground = 'com.webos.app.home';
            console.log('  ✓ switched back to LG\'s screen with a restart owed, the restart is still made');
            next();
          });
        });
      }, 80);
    });
  },
  function (next) {
    // An input open behind an app on first mount: on a C9 (webOS 4.10) it never
    // came back after the input app restarted (#1755), so the restart waits for it.
    execs = []; foreground = 'com.webos.app.browser'; behind = ['com.webos.app.hdmi2'];
    nosignal.set('art', function () {
      setTimeout(function () {
        assert.strictEqual(execs.length, 1, 'mounted, but no restart while an input is open behind the browser');
        assert.strictEqual(nosignal.status().restartPending, true);
        assert.strictEqual(nosignal.status().heldBy, 'Apple TV', 'the Inputs tab names it');
        behind = [];
        waitFor(function () { return execs.length === 2; }, function () {
          assert.strictEqual(execs[1], '/usr/bin/killall com.webos.app.inputcommon');
          assert.strictEqual(nosignal.status().heldBy, '');
          foreground = 'com.webos.app.home';
          nosignal.set(false, function () {
            console.log('  ✓ an input open behind an app holds the restart back until it is closed');
            next();
          });
        }, 'the restart once the input is closed', 2000);
      }, 100);
    });
  },
  function (next) {
    // Again at a server start: already mounted, nothing more; an owed restart is taken up.
    execs = []; foreground = 'com.webos.app.hdmi1'; sending = true;
    nosignal.set(true, function (r) {
      assert.strictEqual(r.applied, true);
      assert.strictEqual(nosignal.status().restartPending, true);
      nosignal.init(opts());
      assert.strictEqual(nosignal.status().restartPending, false);
      execs = []; foreground = 'com.webos.app.home';
      nosignal.apply(function (r2) {
        assert.strictEqual(r2.applied, true);
        waitFor(function () { return execs.length === 1; }, function () {
          assert.deepEqual(execs, ['/usr/bin/killall com.webos.app.inputcommon']);
          nosignal.set(false, function () {
            console.log('  ✓ a restart owed when the server stopped is made by the next one');
            next();
          });
        }, 'the owed restart', 2000);
      });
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
        nosignal.set(false, function () { next(); });
      }, 'the restart over an empty input', 2000);
    });
  },
  function (next) {
    // A C3 after a boot: the boot's input app process (4 s) has HDMI 1 in
    // front with nothing coming in; live TV, preloaded after the mount (76 s),
    // is open behind. It already has the new screen, so it holds nothing back,
    // and only the boot's process is stopped (when webosMajor is unset/4).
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
        nosignal.set(false, function () {
          console.log('  ✓ an input opened after the change does not hold the restart, and only older processes are stopped');
          next();
        });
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
          assert.strictEqual(execs.length, 1, 'only the mount, no killall');
          nosignal.set(false, function () {
            console.log('  ✓ an input opened before the change still holds the restart back');
            next();
          });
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
        assert.strictEqual(execs.length, 1, 'mounted, restart held as before');
        assert.deepEqual(kills, []);
        // And with the time since boot not readable, restarted whole.
        behind = []; fs.unlinkSync(path.join(proc, 'uptime'));
        waitFor(function () { return execs.length === 2; }, function () {
          assert.strictEqual(execs[1], '/usr/bin/killall com.webos.app.inputcommon');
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
              console.log('  ✓ an owed restart keeps the change\'s time, and restarts only what is older');
              next();
            });
          }, 'the owed restart of the older process', 2000);
        });
      }, 'the owed restart taken up', 2000);
    });
  },
  function (next) {
    // A C2 (webOS 9.2.2) after a reboot onto an input with nothing coming in.
    // sam restores the inputs from the input app's CRIU checkpoint, made about
    // 5 s into the boot with LG's screen loaded: the server mounts at 33 s,
    // HDMI 1 is restored at 80 s, so its process looks newer than the change
    // but still draws LG's No Signal screen. The checkpoints go with the
    // change, so the next start is fresh, and the restored process is stopped
    // and HDMI 1 opened again (it was left as it was before).
    mkdirs(path.join(ckptTmp, 'com.webos.app.inputcommon')); mkdirs(path.join(ckptFlash, 'com.webos.app.inputcommon'));
    mkdirs(path.join(ckptTmp, 'com.webos.app.home'));
    fs.writeFileSync(path.join(ckptFlash, 'com.webos.app.inputcommon', 'pages-1.img.ori'), 'x');
    fs.writeFileSync(path.join(ckptTmp, 'com.webos.app.inputcommon', 'core-2439.img'), 'x');
    fs.symlinkSync(path.join(ckptFlash, 'com.webos.app.inputcommon', 'pages-1.img.ori'), path.join(ckptTmp, 'com.webos.app.inputcommon', 'pages-1.img'));
    fs.writeFileSync(path.join(ckptTmp, 'hash_check_com.webos.app.inputcommon'), '');
    uptime(33);
    nosignal.init(opts(proc));
    execs = []; launched = []; kills = []; foreground = 'com.webos.app.home'; sending = false;
    // Held at first by an input sam lists whose process is not known yet.
    behind = ['com.webos.app.hdmi3']; pidOf = { 'com.webos.app.hdmi3': 9998 };
    nosignal.set('plain', function () {
      assert.ok(!fs.existsSync(path.join(ckptTmp, 'com.webos.app.inputcommon')), 'the checkpoint in /tmp is gone');
      assert.ok(!fs.existsSync(path.join(ckptTmp, 'hash_check_com.webos.app.inputcommon')), 'and its hash check');
      assert.ok(!fs.existsSync(path.join(ckptFlash, 'com.webos.app.inputcommon')), 'and its copy in flash');
      assert.ok(fs.existsSync(path.join(ckptTmp, 'com.webos.app.home')), 'other apps\' checkpoints are kept');
      setTimeout(function () {
        assert.deepEqual(kills, [], 'held meanwhile');
        inputProcess(2439, 80, true); uptime(94);
        // HDMI 1 with a picture first: waited for, and why logged once.
        var logged = [], log = console.log;
        console.log = function (line) { logged.push(String(line)); log.apply(console, arguments); };
        // A picture as a C2 reports one: activate and hdmiSignalExist both true.
        foreground = 'com.webos.app.hdmi1'; pidOf = { 'com.webos.app.hdmi1': 2439 }; behind = []; sending = true; signal = true;
        var waits = function () { return logged.filter(function (l) { return /restart waits/.test(l); }); };
        waitFor(function () { return waits().length > 0; }, function () { setTimeout(function () {
          console.log = log;
          assert.deepEqual(kills, [], 'not while the input in front has a picture');
          assert.deepEqual(waits(),
            ['nosignal: the input app restart waits: com.webos.app.hdmi1, in front, has a picture'], 'why it waits, logged once');
          // Nothing comes in at one look, as a player changes its video mode, and
          // later at six running, as one starts from off (#3162).
          var looks = 0;
          onInputsAsked = function () { looks++; signal = looks !== 2 && (looks < 4 || looks > 9); };
        waitFor(function () { return looks >= 12; }, function () {
          onInputsAsked = null;
          assert.deepEqual(kills, [], 'not for a player changing mode or starting');
          assert.ok(nosignal.status().restartPending, 'still owed');
          // The source goes to sleep: the link stays up (activate) but no signal
          // comes in, as a MacBook asleep on a C2's HDMI 2.
          signal = false;
        waitFor(function () { return launched.length === 1; }, function () {
          assert.deepEqual(kills, [2439], 'the restored process is stopped, though it started after the change, and with the link up but no signal');
          signal = undefined; sending = false;
          assert.deepEqual(launched, ['com.webos.app.hdmi1'], 'and the input in front opened again');
          assert.strictEqual(nosignal.status().restartPending, false);
          behind = []; pidOf = {}; nosignal.init(opts());
          nosignal.set(false, function () {
            console.log('  ✓ a C2 boot: the checkpoints go, and an input restored from one after the change is restarted');
            next();
          });
        }, 'the restart of the restored process', 2000);
        }, 'the looks around the blank', 2000);
        }, 100); }, 'why it waits', 2000);
      }, 100);
    });
  },
  function (next) {
    // webOS 4 / legacy reopenOnceClosed path: waits for Home or reopenWaitMs.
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
        nosignal.set(false, function () { next(); });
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
          nosignal.set(false, function () { next(); });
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
        nosignal.set(false, function () { next(); });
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
    assert.ok(patchedDvd.indexOf('opacity: currentKey === "noSignal" && glasshouseNoSignal.hidesLg ? 0 : 1') !== -1);
    assert.strictEqual(nosignal.patch(LG, 'user-bad'), null, 'invalid custom screen refuses patch');

    execs = [];
    nosignal.set('user-dvd', function (r) {
      assert.strictEqual(r.mode, 'user-dvd');
      assert.strictEqual(r.applied, true);
      assert.strictEqual(r.custom, true);
      assert.strictEqual(nosignal.live().mode, 'user-dvd');
      assert.strictEqual(nosignal.live().url, 'http://127.0.0.1:8080/nosignal/dvd/main.qml');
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
          assert.strictEqual(nosignal.live().mode, 'lg');
          assert.strictEqual(nosignal.live().url, '');
          setTimeout(function () {
            assert.deepEqual(execs, ['/bin/umount ' + file], 'fallback unmounts cleanly without restart');
            console.log('  ✓ custom No Signal folder validation, resolve, Loader patch, set and fallback');
            next();
          }, 80);
        });
      }, 'custom set restart', 2000);
    });
  },
  function (next) {
    // Switching between modes while mounted (including back to LG and on
    // webOS 9) never triggers a restart, while an unmounted old-static upgrade
    // still schedules one safely when Home is in front.
    var o = opts(proc); o.webos = '9.2.2';
    inputProcess(4100, 100); uptime(200);
    nosignal.init(o);
    execs = []; launched = []; kills = [];
    foreground = 'com.tvweb.home'; sending = true; behind = [];
    pidOf = {};
    nosignal.set('icon', function () {
      waitFor(function () { return kills.length === 1; }, function () {
        assert.deepEqual(kills, [4100], 'initial mount restarts older process once Home is in front');
        assert.strictEqual(nosignal.status().restartPending, false);
        // Subsequent mode switches require zero restarts even with inputs open.
        kills = []; execs = [];
        foreground = 'com.webos.app.hdmi1'; sending = false; behind = ['com.webos.app.hdmi2'];
        nosignal.set('plain', function () {
          assert.strictEqual(nosignal.status().restartPending, false);
          assert.strictEqual(nosignal.live().mode, 'plain');
          nosignal.set('art', function () {
            assert.strictEqual(nosignal.status().restartPending, false);
            assert.strictEqual(nosignal.live().mode, 'art');
            assert.deepEqual(kills, []);
            assert.deepEqual(execs, []);
            behind = []; pidOf = {}; noProcess(4100);
            nosignal.init(opts());
            foreground = 'com.webos.app.home'; sending = true;
            nosignal.set(false, function () {
              console.log('  ✓ once dynamically mounted, mode switches require zero restarts even with inputs open');
              next();
            });
          });
        });
      }, 'initial mount restart on webOS 9', 2000);
    });
  },
  function (next) {
    // A screen saver picked: saved, and loaded live like a community screen.
    nosignal.set('saver-clock', function (bad) {
      assert.strictEqual(bad.ok, false, 'a saver that cannot be one is refused');
      nosignal.set('saver-veils', function (r) {
        assert.strictEqual(r.mode, 'saver-veils');
        assert.strictEqual(nosignal.live().url, 'http://127.0.0.1:8080/nosignal/saver-veils/main.qml');
        nosignal.set(false, function () {
          console.log('  ✓ a screen saver picked for No Signal is saved and loaded live');
          next();
        });
      });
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
