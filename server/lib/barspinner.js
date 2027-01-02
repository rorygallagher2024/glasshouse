'use strict';
/*
 * A small delayed loading ring drawn in the compositor (webOS 5 to 10) while
 * an overlay bar (Home bar, Input bar, Settings, Home Assistant bar) is
 * opening. Waits DELAY_MS before showing so fast opens never flash it, and
 * hides as soon as the target app comes to the front (or after MAX_MS).
 *
 * Strict ES5 for node 0.12 on webOS 4.
 */
var SPINNER = 'glasshouseBarSpinner';
// Warm opens take 60-240 ms on webOS 9 and ~350 ms on webOS 4; 400 ms keeps
// normal opens spinner-free while still showing feedback on cold/slow launches.
var DELAY_MS = 400;
var POLL_MS = 60;
var MAX_MS = 12000;

var SPINNER_QML = [
  'import QtQuick 2.4',
  'Item {',
  '    id: spinner',
  '    objectName: "' + SPINNER + '"',
  '    anchors.fill: parent',
  '    enabled: false',
  '    property real s: width > 0 ? width / 1920 : 1',
  '    property string target: ""',
  '    property string place: "bottom"',
  '    property bool armed: false',
  '    property bool shown: false',
  '    property var checkFront: null',
  '    function hide() {',
  '        armed = false;',
  '        shown = false;',
  '        target = "";',
  '        delayTimer.stop();',
  '        pollTimer.stop();',
  '        maxTimer.stop();',
  '    }',
  '    function arm(appId, where) {',
  '        target = appId;',
  '        place = where || "bottom";',
  '        armed = true;',
  '        shown = false;',
  '        delayTimer.restart();',
  '        pollTimer.restart();',
  '        maxTimer.restart();',
  '    }',
  '    Timer {',
  '        id: delayTimer',
  '        interval: ' + DELAY_MS,
  '        repeat: false',
  '        onTriggered: {',
  '            if (!spinner.armed) return;',
  '            if (spinner.checkFront && spinner.checkFront(spinner.target)) return spinner.hide();',
  '            spinner.shown = true;',
  '        }',
  '    }',
  '    Timer {',
  '        id: pollTimer',
  '        interval: ' + POLL_MS,
  '        repeat: true',
  '        onTriggered: {',
  '            if (!spinner.armed) return spinner.hide();',
  '            if (spinner.checkFront && spinner.checkFront(spinner.target)) spinner.hide();',
  '        }',
  '    }',
  '    Timer {',
  '        id: maxTimer',
  '        interval: ' + MAX_MS,
  '        repeat: false',
  '        onTriggered: spinner.hide()',
  '    }',
  '    Rectangle {',
  '        visible: spinner.shown',
  '        width: 56 * spinner.s',
  '        height: 56 * spinner.s',
  '        radius: 28 * spinner.s',
  '        color: "#CC181A1E"',
  '        border.width: Math.max(1, 1.5 * spinner.s)',
  '        border.color: "#38FFFFFF"',
  '        x: spinner.place === "right" ? spinner.width - width - 72 * spinner.s : (spinner.width - width) / 2',
  '        y: spinner.place === "right" ? (spinner.height - height) / 2 : spinner.height - height - 120 * spinner.s',
  '        Item {',
  '            id: ring',
  '            anchors.centerIn: parent',
  '            width: 2 * Math.round(14.5 * spinner.s); height: width',
  '            property int line: Math.max(2, Math.round(3 * spinner.s))',
  '            property color track: "#38FFFFFF"',
  '            property color ink: "#FFFFFF"',
  // Avoid clip: true inside RotationAnimation: rotating clipped items
  // segfaults surface-manager on webOS 6.5.3 (OLED55C14LB, #3160).
  '            Rectangle {',
  '                anchors.fill: parent; radius: width / 2; color: "transparent"',
  '                border.width: ring.line; border.color: ring.track; antialiasing: true',
  '            }',
  '            Repeater {',
  '                model: 8',
  '                Item {',
  '                    anchors.fill: parent; rotation: -index * 18',
  '                    Rectangle {',
  '                        anchors.horizontalCenter: parent.horizontalCenter',
  '                        width: ring.line; height: width; radius: width / 2',
  '                        color: ring.ink; opacity: Math.max(0.2, 1 - index * 0.11); antialiasing: true',
  '                    }',
  '                }',
  '            }',
  '            RotationAnimation on rotation {',
  '                from: 0; to: 360; duration: 850',
  '                loops: Animation.Infinite',
  '                running: spinner.shown',
  '            }',
  '        }',
  '    }',
  '}'
].join('\n');

function filterSource(settingsBarId) {
  return [
    'var glasshouseBarSpinner = null;',
    'function glasshouseBarSpinnerFront(id) {',
    '    try {',
    '        return !!(id && typeof global !== "undefined" && typeof global.isForegroundApp === "function" && global.isForegroundApp(id) === true);',
    '    } catch (e) {',
    '        return false;',
    '    }',
    '}',
    'function glasshouseBarSpinnerShow(id) {',
    '    try {',
    '        if (!id || glasshouseBarSpinnerFront(id)) return;',
    '        var host = typeof views !== "undefined" && views && views.starfishVolume ? views.starfishVolume.parent : null;',
    '        if (!host) return;',
    '        if (!glasshouseBarSpinner) {',
    '            var kids = host.children || [];',
    '            for (var i = kids.length - 1; i >= 0; i--) {',
    '                if (kids[i] && kids[i].objectName === ' + JSON.stringify(SPINNER) + ') kids[i].destroy();',
    '            }',
    '            glasshouseBarSpinner = Qt.createQmlObject(' + JSON.stringify(SPINNER_QML) + ', host, ' + JSON.stringify(SPINNER) + ');',
    '            glasshouseBarSpinner.checkFront = glasshouseBarSpinnerFront;',
    '        }',
    '        glasshouseBarSpinner.arm(id, id === ' + JSON.stringify(settingsBarId) + ' ? "right" : "bottom");',
    '    } catch (e) {',
    '        glasshouseBarSpinner = null;',
    '    }',
    '}'
  ].join('\n');
}

module.exports = {
  SPINNER: SPINNER,
  SPINNER_QML: SPINNER_QML,
  filterSource: filterSource
};
