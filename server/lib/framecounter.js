'use strict';
/*
 * The frame rate in a top corner of the screen while a game is on, drawn by
 * the key filter in the compositor where LG's volume view is, as lib/voicecard's
 * card is: no app is opened, and the remote's keys go to the game's input as
 * before. Offered where that can be drawn (webOS 5 to 10).
 *
 * The filter keeps it only while it is switched on. Every 5 s it looks whether
 * an HDMI input is in front with the picture on, which asks nothing of any
 * service; only then does it ask the server, once a second while there is a
 * rate to show. The server answers with none outside a Game picture mode.
 *
 * It stays up for hours on an OLED panel, so it is small, grey rather than
 * white, on a faint plate, and moves by a few pixels every minute.
 *
 * Strict ES5 for node 0.12 on webOS 4.
 */
var COUNTER = 'glasshouseFrameCounter';
var CORNERS = ['left', 'right'];

var COUNTER_QML = [
  'import QtQuick 2.4',
  'Item {',
  '    id: counter',
  '    objectName: "' + COUNTER + '"',
  '    anchors.fill: parent',
  '    enabled: false',
  '    property real s: width > 0 ? width / 1920 : 1',
  '    property string corner: "right"',
  '    property string url: ""',
  '    // Whether an HDMI input is in front, asked of the filter.',
  '    property var inFront: null',
  '    property string rate: ""',
  '    property string unit: ""',
  '    property int moved: 0',
  '    property var asking: null',
  '    property int asks: 0',
  '    function nothing() { rate = ""; }',
  '    function tick() {',
  '        if (!inFront || !inFront()) {',
  '            if (asking) { asking.abort(); asking = null; }',
  '            return nothing();',
  '        }',
  '        // One request at a time; one unanswered for 5 ticks is given up.',
  '        if (asking && ++asks < 5) return;',
  '        if (asking) { asking.abort(); nothing(); }',
  '        asks = 0;',
  '        var x = new XMLHttpRequest();',
  '        asking = x;',
  '        x.onreadystatechange = function () {',
  '            if (x.readyState !== 4 || asking !== x) return;',
  '            asking = null;',
  '            var r = null;',
  '            try { r = JSON.parse(x.responseText); } catch (e) {}',
  '            if (!r || typeof r.rate !== "number" || r.rate <= 0) return nothing();',
  '            unit = r.vrr ? "fps" : "Hz";',
  '            rate = String(Math.round(r.rate));',
  '        };',
  '        x.open("GET", url);',
  '        x.send();',
  '    }',
  '    Timer { interval: counter.rate !== "" ? 1000 : 5000; repeat: true; running: true; triggeredOnStart: true; onTriggered: counter.tick() }',
  '    Timer { interval: 60000; repeat: true; running: counter.rate !== ""; onTriggered: counter.moved = (counter.moved + 1) % 6 }',
  '    Rectangle {',
  '        visible: counter.rate !== ""',
  '        property real step: 2 * counter.s * (counter.moved < 4 ? counter.moved : 6 - counter.moved)',
  '        x: counter.corner === "left" ? 28 * counter.s + step : counter.width - width - 28 * counter.s - step',
  '        y: 24 * counter.s + step',
  '        width: words.width + 24 * counter.s',
  '        height: 42 * counter.s',
  '        radius: 10 * counter.s',
  '        color: "#59000000"',
  '        Row {',
  '            id: words',
  '            anchors.centerIn: parent',
  '            spacing: 6 * counter.s',
  '            Text {',
  '                id: digits',
  '                text: counter.rate',
  '                color: "#B4B4B8"',
  '                font.family: "\\"LG Smart UI\\""',
  '                font.pixelSize: 28 * counter.s',
  '                font.weight: Font.Medium',
  '            }',
  '            Text {',
  '                anchors.baseline: digits.baseline',
  '                text: counter.unit',
  '                color: "#8E8E93"',
  '                font.family: "\\"LG Smart UI\\""',
  '                font.pixelSize: 18 * counter.s',
  '            }',
  '        }',
  '    }',
  '}'
].join('\n');

function isCorner(value) { return CORNERS.indexOf(value) !== -1; }

// The filter's part: the counter made and taken off as glasshouse.remoteKeys says.
function filterSource(port) {
  return [
    'var glasshouseCounter = null;',
    'function glasshouseInputInFront() {',
    '    try {',
    '        if (glasshousePowerState !== "Active") return false;',
    '        for (var i = 1; i <= 4; i++) if (global.isForegroundApp("com.webos.app.hdmi" + i) === true) return true;',
    '    } catch (e) {}',
    '    return false;',
    '}',
    'function glasshouseCounterSet(corner) {',
    '    try {',
    '        if (!corner) {',
    '            if (glasshouseCounter) glasshouseCounter.destroy();',
    '            glasshouseCounter = null;',
    '        }',
    '        var host = typeof views !== "undefined" && views && views.starfishVolume ? views.starfishVolume.parent : null;',
    '        if (!host) return;',
    '        if (!glasshouseCounter) {',
    // The compositor keeps an item made by an earlier copy of the filter.
    '            var kids = host.children || [];',
    '            for (var i = kids.length - 1; i >= 0; i--) {',
    '                if (kids[i] && kids[i].objectName === ' + JSON.stringify(COUNTER) + ') kids[i].destroy();',
    '            }',
    '            if (!corner) return;',
    '            glasshouseCounter = Qt.createQmlObject(' + JSON.stringify(COUNTER_QML) + ', host, ' + JSON.stringify(COUNTER) + ');',
    '            glasshouseCounter.url = "http://127.0.0.1:' + port + '/api/game/counter";',
    '            glasshouseCounter.inFront = glasshouseInputInFront;',
    '        }',
    '        glasshouseCounter.corner = corner;',
    '    } catch (e) {',
    '        glasshouseCounter = null;',
    '        console.warn("glasshouse keyfilter: " + e + "; no frame rate on screen");',
    '    }',
    '}'
  ].join('\n');
}

// In glasshouseKeysChanged, where value is glasshouse.remoteKeys.
function filterConfig() {
  return '        glasshouseCounterSet(value.frameCounter === "left" || value.frameCounter === "right" ? value.frameCounter : "");';
}

module.exports = {
  COUNTER: COUNTER,
  COUNTER_QML: COUNTER_QML,
  isCorner: isCorner,
  filterSource: filterSource,
  filterConfig: filterConfig
};
