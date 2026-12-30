/*
 * lib/switchoff.js - the picture closing to a line and a dot as the TV
 * switches off, as on an old tube TV, in place of LG's logo
 *
 * With LG Logo Display on, the TV's power service asks the compositor for a
 * picture before it switches off, and waits for its answer, 3 seconds at
 * most. The compositor shows MasterBrand.qml, LG's logo fading in and out.
 * This bind-mounts a drawing of its own over that file, which answers in the
 * same way after about a second.
 *
 * The compositor keeps a file it has loaded, so where it has shown one of
 * the two since the TV started, the other shows after a restart. The mount
 * does not outlive a restart: it is made again at each server start.
 *
 * Measured on an OLED42C24LA (webOS 9.2.2). An OLED65B8SLC (webOS 4.4.3)
 * shows nothing as it switches off and has no such file.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var execFile = require('./children').execFile;
var util = require('./util');
var msg = require('./say').msg;

var LG_FILE = '/usr/lib/qt5/qml/MasterBrand/MasterBrand.qml';
var NAME = 'MasterBrand.qml';
// What the drawing relies on, as LG's own file uses it.
var NEEDS = [/\bimport SystemUIComponent 1\.0/, /\bStarfishSystemUIWindow\s*\{/, /\blifeCycleStatus\b/, /\bresponseOffLogoRequest\(true\)/];

var QML = [
  'import QtQuick 2.4',
  'import SystemUIComponent 1.0',
  '',
  'StarfishSystemUIWindow {',
  '    id: root',
  '    objectName: "appRoot"',
  '    property real s: width > 0 ? width / 1920 : 1',
  '    property bool told: false',
  '',
  '    // The TV waits for this before it switches off.',
  '    function finish() {',
  '        if (told) return;',
  '        told = true;',
  '        root.responseOffLogoRequest(true);',
  '    }',
  '',
  '    Connections {',
  '        target: root.lifeCycleStatus',
  '        onLaunch: {',
  '            if (payload.reason === "preload") return root.hide();',
  '            root.told = false;',
  '            root.show();',
  '            effect.restart();',
  '            late.restart();',
  '        }',
  '        onClose: root.exit()',
  '    }',
  '    Timer { id: late; interval: 2000; onTriggered: root.finish() }',
  '',
  '    // The picture pales as it closes from above and below.',
  '    Rectangle { id: pale; anchors.fill: parent; color: "#ffffff"; opacity: 0 }',
  '    Rectangle { id: above; color: "#000000"; x: 0; y: 0; width: parent.width; height: 0 }',
  '    Rectangle { color: "#000000"; x: 0; y: parent.height - height; width: parent.width; height: above.height }',
  '',
  '    Item {',
  '        id: beam',
  '        anchors.centerIn: parent',
  '        width: parent.width',
  '        height: 6 * root.s',
  '        opacity: 0',
  '        Repeater {',
  '            model: 6',
  '            Rectangle {',
  '                property real spread: (index + 1) * 7 * root.s',
  '                anchors.centerIn: parent',
  '                width: beam.width + spread',
  '                height: beam.height + spread',
  '                radius: height / 2',
  '                color: "#9fc4ff"',
  '                opacity: 0.09',
  '            }',
  '        }',
  '        Rectangle { anchors.fill: parent; radius: height / 2; color: "#ffffff" }',
  '    }',
  '',
  '    SequentialAnimation {',
  '        id: effect',
  '        PropertyAction { target: beam; property: "width"; value: root.width }',
  '        PropertyAction { target: beam; property: "opacity"; value: 0 }',
  '        ParallelAnimation {',
  '            NumberAnimation { target: above; property: "height"; from: 0; to: root.height / 2; duration: 260; easing.type: Easing.InCubic }',
  '            NumberAnimation { target: pale; property: "opacity"; from: 0; to: 0.6; duration: 260; easing.type: Easing.InQuad }',
  '        }',
  '        PropertyAction { target: beam; property: "opacity"; value: 1 }',
  '        NumberAnimation { target: beam; property: "width"; to: 10 * root.s; duration: 240; easing.type: Easing.OutCubic }',
  '        NumberAnimation { target: beam; property: "opacity"; to: 0; duration: 420; easing.type: Easing.InQuad }',
  '        ScriptAction { script: root.finish() }',
  '    }',
  '}',
  ''
].join('\n');

var config = {};
var writeSettings = null;
var lunaFn = null;
var execFn = execFile;
var stateDir = '/var/lib/tvweb';
var mountinfo = '/proc/self/mountinfo';
var lgFile = LG_FILE;
var known = null;

function init(opts) {
  config = opts.config || {};
  writeSettings = opts.writeSettings || null;
  lunaFn = opts.luna || null;
  execFn = opts.exec || execFile;
  stateDir = opts.stateDir || '/var/lib/tvweb';
  mountinfo = opts.mountinfo || '/proc/self/mountinfo';
  lgFile = opts.lgFile || LG_FILE;
  known = null;
}

function ownFile() { return path.join(stateDir, 'switchoff', NAME); }

// LG's file by its real path, as mountinfo names it, or null where there is none.
function target() {
  try { return fs.realpathSync(lgFile); } catch (e) { return null; }
}

function mounted(file) {
  var info;
  try { info = fs.readFileSync(mountinfo, 'utf8'); } catch (e) { return false; }
  return info.split('\n').some(function (line) {
    var parts = line.split(' ');
    return parts[4] === file && /\/switchoff\//.test(parts[3] || '');
  });
}

function supported() {
  if (known !== null) return known;
  var file = target(), text = '';
  if (file) {
    if (mounted(file)) known = true;
    else {
      try { text = fs.readFileSync(file, 'utf8'); } catch (e) {}
    }
  }
  if (known === null) known = NEEDS.every(function (re) { return re.test(text); });
  return known;
}

function wanted() { return config.switchOffPicture === 'crt'; }

/*
 * What shows as the TV switches off: 'crt', 'logo' or 'off', from LG Logo
 * Display as read. Undefined where there is nothing to choose.
 */
function state(lgLogo) {
  if (lgLogo === undefined || !supported()) return undefined;
  return !lgLogo ? 'off' : wanted() ? 'crt' : 'logo';
}

function apply(cb) {
  cb = cb || function () {};
  if (!supported()) return cb({ ok: true });
  var file = target(), on = mounted(file);
  if (wanted()) {
    // Written in place, so a mount made by an earlier version shows this one.
    try {
      util.mkdirp(path.dirname(ownFile()));
      fs.writeFileSync(ownFile(), QML);
    } catch (e) {
      console.error('switch-off picture: could not write it: ' + e.message);
      return cb({ ok: false, error: e.message });
    }
    if (on) return cb({ ok: true });
  } else if (!on) return cb({ ok: true });
  execFn(on ? '/bin/umount' : '/bin/mount', on ? [file] : ['--bind', ownFile(), file], { timeout: 5000 }, function (err) {
    if (err) {
      console.error('switch-off picture: could not ' + (on ? 'put LG\'s back: ' : 'mount it: ') + err.message);
      return cb({ ok: false, error: err.message });
    }
    console.log('switch-off picture: ' + (on ? 'LG\'s own is back' : 'the old TV is in place of LG\'s logo'));
    cb({ ok: true });
  });
}

// 'crt', 'logo' or 'off'. The TV asks for a picture only with LG Logo Display on.
function set(value, cb) {
  if (['crt', 'logo', 'off'].indexOf(value) === -1) return cb({ ok: false, error: 'unknown switch-off picture' });
  if (!supported()) return cb({ ok: false, error: msg('srv.switchOff.unsupported', 'this TV has no switch-off picture to change') });
  if (!writeSettings || !lunaFn) return cb({ ok: false, error: 'not available' });
  var chosen = value === 'crt' ? 'crt' : undefined;
  writeSettings({ switchOffPicture: chosen }, function (err) {
    if (err) return cb({ ok: false, error: msg('srv.saveSettingFailed', 'could not save the setting: {error}', { error: err.message }) });
    config.switchOffPicture = chosen;
    apply(function (r) {
      if (!r.ok) return cb(r);
      lunaFn('com.webos.service.settings/setSystemSettings',
             { category: 'other', settings: { lgLogoDisplay: value === 'off' ? 'off' : 'on' } }, function (s) {
        cb({ ok: !!(s && s.returnValue) });
      });
    });
  });
}

module.exports = { init: init, apply: apply, set: set, state: state, supported: supported, QML: QML };
