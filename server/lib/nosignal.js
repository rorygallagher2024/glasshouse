'use strict';
/*
 * lib/nosignal.js - LG's No Signal screen as just "No Signal", an icon or Art
 *
 * An input with nothing coming in shows LG's No Signal screen, drawn by the
 * input app (com.webos.app.inputcommon, QML) in its Screensaver.qml: an
 * animated picture, the heading and a line of advice under it, drifting over
 * the screen. Switched on, a copy of the TV's own file is mounted over it with
 * two lines changed, so for No Signal only the picture and the line under the
 * heading are not drawn; the other messages it shows (a scrambled channel, no
 * CI module) keep theirs, and the text still drifts.
 *
 * The file is under qml/UserInterfaceLayer/Containers/BgViewLayer on webOS 9
 * (a C2, 9.2.2) and qml/TvComponent/ScreenSaver on webOS 4 (a B8, 4.4.3), with
 * the same two lines. Each must be there exactly once, as on those two, or
 * nothing is mounted: a firmware that changed them keeps LG's screen. On webOS
 * 9 and later, LG's "No Signal Image" gallery photo hides RandomMoveItem via
 * noSignalPhotoModel and paints PhotoSlide instead, so those two lines are
 * also adjusted when present.
 *
 * The input app holds the file it loaded until it starts again, so it is
 * restarted, and only while no input with a picture is on screen, as
 * restarting it blanks the input in front for a moment, and while no input is
 * open behind an app: on a C9 (webOS 4.10) an HDMI input open in the background
 * when it restarted never came back to the screen until a reboot (#1755). A
 * B8 (webOS 4.4) closed it instead. A mount does not
 * outlive a reboot; the server mounts it again at start. A TV boots onto its
 * last input with the input app started before the server (5 s into a C2's
 * boot, 7 s into a B8's), so an input with nothing coming in does not hold the
 * restart back: its No Signal screen is drawn again, plain, with nothing lost.
 *
 * On a C3 (webOS 11.2) each input runs its own input app process, and LG's
 * preload manager opens some in the background by itself (HDMI 1 and live TV,
 * about 76 s and some minutes into a boot), after the server has mounted the
 * file, so they load the new screen already. So where /proc shows which
 * process is which and when it started, only processes started before the
 * file last changed are restarted, by their pid, and only an input of one of
 * those holds the restart back; with none left nothing is restarted. A
 * preloaded input no longer holds it back for good, and an input that already
 * has the new screen is not touched. Where any of that is not known, the
 * input app is restarted whole, as before.
 *
 * On a C2 (webOS 9.2.2) the inputs are not started but restored, each in its
 * own process, from a CRIU checkpoint of the input app made about 5 s into a
 * boot (or kept in flash from an earlier one), before the server mounts
 * anything, so with LG's screen loaded; a killed one is restored from it
 * again. A process started after the change can so still have the old screen.
 * Each time the file changes, the input app's checkpoints are deleted, as for
 * LG's Home (lib/homescreen-webos9), so the next input opened starts fresh and
 * loads it (the TV makes a new checkpoint from that start), and a process
 * restored from one (its command line carries "snapshot":true, from the
 * launch that made it) counts as started before the change.
 *
 * Art mode draws the picture frame's pictures (lib/art) full screen under
 * LG's drifting box, which fades once the first picture is in, so until then,
 * or with nothing to show, LG's "No Signal" stays. It asks Art's address only
 * while the No Signal screen shows.
 *
 * Strict ES5: runs on node 0.12 (0.10 on webOS 2).
 */
var fs = require('fs');
var path = require('path');
var execFile = require('./children').execFile;
var util = require('./util');
var qmlcheck = require('./qmlcheck');
var say = require('./say');
var msg = say.msg;

var USER_NOSIGNALS_DIR = '/var/lib/tvweb/nosignals';
var USER_PREFIX = 'user-';
// One of Glasshouse's own screen savers as the No Signal screen: 'saver-<id>'.
var SAVER_PREFIX = 'saver-';
var BUILTIN_SAVERS_DIR = path.join(__dirname, '..', 'assets', 'screensavers');
var ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
var NS_MANIFEST = 'nosignal.json';
var NS_MANIFEST_FORMAT = 1;
var MAX_NS_FILES = 200;
var MAX_NS_BYTES = 5 * 1024 * 1024;

var INPUT_APP = 'com.webos.app.inputcommon';
var APP_QML = '/usr/palm/applications/' + INPUT_APP + '/qml/';
var CANDIDATES = ['UserInterfaceLayer/Containers/BgViewLayer/Screensaver.qml', 'TvComponent/ScreenSaver/Screensaver.qml'];
var DYNAMIC_MARKER = 'id: glasshouseNoSignal\n';
var PATCHES = [
  // The animated picture above the heading.
  { find: /(\n[ \t]*visible: element\.isDynamic && \(headerText\.text \|\| bodyText\.text\))(?=\n)/g,
    add: ' && currentKey !== "noSignal"',
    addDynamic: ' && (currentKey !== "noSignal" || glasshouseNoSignal.mode === "lg")' },
  // The line of advice under it.
  { find: /(\n[ \t]*visible: text\.length > 0)(?=\n)/g,
    add: ' && currentKey !== "noSignal"',
    addDynamic: ' && (currentKey !== "noSignal" || glasshouseNoSignal.mode === "lg")' }
];
var HEADER_START = /\n([ \t]*)ScreensaverMainText \{\s*\n[ \t]*id: headerText(?=\n)/g;
var HEADER_ID = /(\n([ \t]*)id: headerText)(?=\n)/g;
// webOS 9+ "No Signal Image" photo slide and RandomMoveItem guard (absent on webOS 4).
var PHOTO_MODEL = /(\n[ \t]*photoModel:\s*)noSignalPhotoModel(?=\n)/g;
var MOVER_PHOTO_VISIBLE = /(\n[ \t]*visible:\s*visibleScreensaver)\s*&&\s*(noSignalPhotoModel\s*&&\s*!noSignalPhotoModel\.enabled(?:\s*&&\s*!noSignalPhotoModel\.opene?d)?)(?=\n)/g;
// Art: drawn under LG's drifting box, which fades once a picture is in.
var MOVER_START = /\n([ \t]*)RandomMoveItem \{(?=\n)/g;
var MOVER_ID = /(\n([ \t]*)id: element)(?=\n)/g;

/*
 * The picture frame's pictures (lib/art) as the No Signal screen: the same
 * address it asks, each picture fading into the next and drifting slowly, its
 * label for a moment, always or never, with LG's own "No Signal" above it.
 * It fills the screen even where LG draws its box small, and asks for
 * pictures only while it shows, letting them go when it does not.
 */
function artBlock(indent, api, nested) {
  var lines = [
    'Item {',
    '    id: glasshouseArt',
    '    property bool active: ' + (nested ? 'glasshouseNoSignal.active && glasshouseNoSignal.mode === "art"' : 'currentKey === "noSignal" && screensaverRoot.visible'),
    '    property string api: ' + JSON.stringify(api),
    '    property string origin: api.split("/api/")[0]',
    '    property real t: Math.random() * 10000',
    '    property int seconds: 600',
    '    property int seq: -1',
    '    property string commandUrl: api.replace("/api/art/next", "/api/art/command") + (api.indexOf("?") === -1 ? "?" : "&") + "view=nosignal"',
    '    property string fit: "fit"',
    '    property string caption: "brief"',
    '    property string locale: ""',
    '    property int waits: 0',
    '    property bool started: false',
    '    property var info: null',
    '    property bool labelUp: false',
    '    property int corner: Math.floor(Math.random() * 4)',
    '    property real k: height / 1080',
    '    visible: active',
    nested ? '    anchors.fill: parent' : '    x: -screensaverRoot.x',
    nested ? '' : '    y: -screensaverRoot.y',
    nested ? '' : '    width: screensaverRoot.parent ? screensaverRoot.parent.width : screensaverRoot.width',
    nested ? '' : '    height: screensaverRoot.parent ? screensaverRoot.parent.height : screensaverRoot.height',
    '    onActiveChanged: {',
    '        if (active) { glasshouseArtAsk.interval = 300; glasshouseArtAsk.restart(); return; }',
    '        glasshouseArtAsk.stop();',
    '        seq = -1;',
    '        glasshouseArtOut.stop();',
    '        started = false;',
    '        labelUp = false;',
    '        glasshouseArtA.waiting = false; glasshouseArtA.opacity = 0; glasshouseArtA.source = "";',
    '        glasshouseArtB.waiting = false; glasshouseArtB.opacity = 0; glasshouseArtB.source = "";',
    '    }',
    // As the screen saver's (assets/screensavers/art/main.qml).
    '    function dated(i) {',
    '        if (!i) return "";',
    '        var p = /^(\\d{4})-(\\d\\d)-(\\d\\d)$/.exec(i.day || "");',
    '        if (!p) return i.date || "";',
    '        try {',
    '            var l = locale ? Qt.locale(locale) : Qt.locale();',
    '            var f = l.dateFormat(Locale.LongFormat).replace(/^dddd\\S*\\s*/, "").replace(/,?\\s*dddd\\S*$/, "");',
    '            if (!/d/.test(f) || !/M/.test(f) || !/yyyy/.test(f) || /ddd/.test(f)) f = "d MMMM yyyy";',
    '            return new Date(p[1], p[2] - 1, p[3]).toLocaleDateString(l, f);',
    '        } catch (e) { return i.date || ""; }',
    '    }',
    '    function later(seconds) { glasshouseArtAsk.interval = Math.max(1, seconds) * 1000; glasshouseArtAsk.restart(); }',
    '    function ask(dir) {',
    '        if (!active) return;',
    '        var x = new XMLHttpRequest();',
    '        x.onreadystatechange = function () {',
    '            if (x.readyState !== XMLHttpRequest.DONE) return;',
    '            var d = null;',
    '            try { d = JSON.parse(x.responseText); } catch (e) { d = null; }',
    '            if (!d) { later(30); return; }',
    '            if (d.seconds) seconds = d.seconds;',
    '            if (seq < 0 && typeof d.seq === "number") seq = d.seq;',
    '            if (d.fit) fit = d.fit;',
    '            if (d.caption) caption = d.caption;',
    '            if (d.locale) locale = d.locale;',
    '            if (!d.ok || !d.image) { later(d.waiting ? (waits++ < 5 ? 3 : 10) : 60); return; }',
    '            var f = glasshouseArtA.opacity > 0.5 ? glasshouseArtB : glasshouseArtA;',
    '            f.details = d.info || null;',
    '            f.seed = Math.random() * 1000;',
    '            f.fadeMs = dir ? 800 : 3000;',
    '            f.waiting = true;',
    '            f.source = "";',
    '            f.source = origin + d.image;',
    '        };',
    '        x.open("GET", api + (dir ? (api.indexOf("?") === -1 ? "?" : "&") + "dir=" + dir : ""));',
    '        x.send();',
    '    }',
    '    function shown(f) {',
    '        var other = f === glasshouseArtA ? glasshouseArtB : glasshouseArtA;',
    '        other.fadeMs = f.fadeMs;',
    '        f.z = 2; other.z = 1;',
    '        f.opacity = 1; other.opacity = 0;',
    '        started = true;',
    '        waits = 0;',
    '        labelUp = false;',
    '        info = f.details;',
    '        corner = (corner + 1 + Math.floor(Math.random() * 3)) % 4;',
    '        glasshouseArtIn.restart();',
    '        later(seconds);',
    '    }',
    '    function poll() {',
    '        if (!active) return;',
    '        var x = new XMLHttpRequest();',
    '        x.onreadystatechange = function () {',
    '            if (x.readyState !== XMLHttpRequest.DONE) return;',
    '            var d = null;',
    '            try { d = JSON.parse(x.responseText); } catch (e) { d = null; }',
    '            if (!d || typeof d.seq !== "number") return;',
    '            if (seq < 0) { seq = d.seq; return; }',
    '            if (d.seq === seq) return;',
    '            seq = d.seq;',
    '            waits = 0;',
    '            glasshouseArtAsk.stop();',
    '            ask(d.dir === "prev" ? "prev" : "next");',
    '        };',
    '        x.open("GET", commandUrl);',
    '        x.send();',
    '    }',
    '    Timer { id: glasshouseArtAsk; interval: 300; onTriggered: glasshouseArt.ask("") }',
    '    Timer { interval: 1500; running: glasshouseArt.active; repeat: true; onTriggered: glasshouseArt.poll() }',
    '    Timer { interval: 1000; running: glasshouseArt.active; repeat: true; onTriggered: glasshouseArt.t += 1 }',
    '    Timer {',
    '        id: glasshouseArtIn',
    '        interval: 3000',
    '        onTriggered: {',
    '            glasshouseArt.labelUp = glasshouseArt.caption !== "off";',
    '            if (glasshouseArt.labelUp && glasshouseArt.caption === "brief") glasshouseArtOut.restart();',
    '        }',
    '    }',
    '    Timer { id: glasshouseArtOut; interval: 20000; onTriggered: glasshouseArt.labelUp = false }',
    '    Rectangle { anchors.fill: parent; color: "black" }'
  ];
  ['glasshouseArtA', 'glasshouseArtB'].forEach(function (id) {
    lines.push(
      '    Image {',
      '        id: ' + id,
      '        property var details: null',
      '        property bool waiting: false',
      '        property real seed: 0',
      '        property int fadeMs: 3000',
      '        property bool filling: glasshouseArt.fit === "fill"',
      '        property real phase: glasshouseArt.t * 2 * Math.PI / 600 + seed',
      '        opacity: 0',
      '        visible: opacity > 0',
      '        Behavior on opacity { NumberAnimation { duration: ' + id + '.fadeMs; easing.type: Easing.InOutQuad } }',
      '        asynchronous: true',
      '        cache: false',
      '        smooth: true',
      '        autoTransform: true',
      '        fillMode: filling ? Image.PreserveAspectCrop : Image.PreserveAspectFit',
      '        sourceSize.width: 1920',
      '        sourceSize.height: 1080',
      '        width: glasshouseArt.width * (filling ? 1.06 : 0.86)',
      '        height: glasshouseArt.height * (filling ? 1.06 : 0.86)',
      '        x: (glasshouseArt.width - width) / 2 + 0.024 * glasshouseArt.width * Math.sin(phase)',
      '        y: (glasshouseArt.height - height) / 2 + 0.024 * glasshouseArt.height * Math.sin(phase * 0.73 + 1.7)',
      '        onStatusChanged: {',
      '            if (!waiting) return;',
      '            if (status === Image.Ready) { waiting = false; glasshouseArt.shown(' + id + '); }',
      '            else if (status === Image.Error) { waiting = false; glasshouseArt.later(20); }',
      '        }',
      '    }'
    );
  });
  lines.push(
    '    Rectangle {',
    '        z: 3',
    '        property real margin: 72 * glasshouseArt.k',
    '        width: glasshouseArtWords.width + 44 * glasshouseArt.k',
    '        height: glasshouseArtWords.height + 32 * glasshouseArt.k',
    '        radius: 4 * glasshouseArt.k',
    '        color: "black"',
    '        opacity: glasshouseArt.started && glasshouseArt.labelUp ? 0.82 : 0',
    '        visible: opacity > 0',
    '        Behavior on opacity { NumberAnimation { duration: 1500 } }',
    '        x: (glasshouseArt.corner % 2) ? glasshouseArt.width - width - margin : margin',
    '        y: glasshouseArt.corner >= 2 ? glasshouseArt.height - height - margin : margin',
    '        Text { textFormat: Text.PlainText; id: glasshouseArtCredit; visible: false; text: glasshouseArt.info && glasshouseArt.info.credit ? glasshouseArt.info.credit : ""; font.pixelSize: 19 * glasshouseArt.k }',
    '        Text { textFormat: Text.PlainText; id: glasshouseArtTitle; visible: false; text: glasshouseArt.info && glasshouseArt.info.title ? glasshouseArt.info.title : ""; font.pixelSize: 30 * glasshouseArt.k; font.italic: true }',
    '        Column {',
    '            id: glasshouseArtWords',
    '            x: 22 * glasshouseArt.k',
    '            y: 16 * glasshouseArt.k',
    '            spacing: 6 * glasshouseArt.k',
    '            Text { textFormat: Text.PlainText; text: headerText.text; visible: text !== ""; color: "#8c8c8c"; font.pixelSize: 19 * glasshouseArt.k; font.capitalization: Font.AllUppercase; font.letterSpacing: 2 * glasshouseArt.k }',
    '            Text { textFormat: Text.PlainText; text: glasshouseArt.info && glasshouseArt.info.title ? glasshouseArt.info.title : ""; visible: text !== ""; width: Math.min(glasshouseArtTitle.implicitWidth + 1, 760 * glasshouseArt.k); wrapMode: Text.WordWrap; maximumLineCount: 2; elide: Text.ElideRight; color: "#f2f2f2"; font.pixelSize: 30 * glasshouseArt.k; font.italic: true }',
    '            Text { textFormat: Text.PlainText; text: glasshouseArt.info ? [glasshouseArt.info.artist, glasshouseArt.dated(glasshouseArt.info)].filter(function (s) { return !!s; }).join(", ") : ""; visible: text !== ""; width: Math.min(implicitWidth, 760 * glasshouseArt.k); elide: Text.ElideRight; color: "#c8c8c8"; font.pixelSize: 24 * glasshouseArt.k }',
    '            Text { textFormat: Text.PlainText; text: glasshouseArt.info && glasshouseArt.info.credit ? glasshouseArt.info.credit : ""; visible: text !== ""; width: Math.min(glasshouseArtCredit.implicitWidth + 1, 760 * glasshouseArt.k); wrapMode: Text.WordWrap; color: "#8c8c8c"; font.pixelSize: 19 * glasshouseArt.k }',
    '        }',
    '    }',
    '    Rectangle {',
    '        z: 3',
    '        property string line: glasshouseArt.info ? [glasshouseArt.info.artist, glasshouseArt.info.credit].filter(function (s) { return !!s; }).join(" \\u00b7 ") : ""',
    '        width: glasshouseArtSmall.width + 20 * glasshouseArt.k',
    '        height: glasshouseArtSmall.height + 12 * glasshouseArt.k',
    '        radius: 3 * glasshouseArt.k',
    '        color: "black"',
    '        opacity: glasshouseArt.started && !glasshouseArt.labelUp && glasshouseArt.info && glasshouseArt.info.mustCredit ? 0.7 : 0',
    '        visible: opacity > 0',
    '        Behavior on opacity { NumberAnimation { duration: 1500 } }',
    '        x: (glasshouseArt.corner % 2) ? 40 * glasshouseArt.k : glasshouseArt.width - width - 40 * glasshouseArt.k',
    '        y: glasshouseArt.height - height - 36 * glasshouseArt.k',
    '        Text { textFormat: Text.PlainText; id: glasshouseArtSmallMeasure; visible: false; text: parent.line; font.pixelSize: 17 * glasshouseArt.k }',
    '        Text { textFormat: Text.PlainText; id: glasshouseArtSmall; x: 10 * glasshouseArt.k; y: 6 * glasshouseArt.k; text: parent.line; width: Math.min(glasshouseArtSmallMeasure.implicitWidth + 1, 900 * glasshouseArt.k); wrapMode: Text.WordWrap; color: "#b4b4b4"; font.pixelSize: 17 * glasshouseArt.k }',
    '    }',
    '}'
  );
  return lines.filter(function (l) { return l !== ''; }).map(function (l) { return indent + l; }).join('\n');
}

// LG moves the whole column. Paint the symbol only when shown or resized,
// so the drift needs no timer or per-frame canvas work.
function iconBlock(indent, dynamic) {
  var lines = [
    'Canvas {',
    '    id: glasshouseNoSignalIcon',
    '    anchors.horizontalCenter: parent.horizontalCenter',
    '    width: Math.round(256 * screensaverRoot.height / 1080)',
    '    height: Math.round(184 * screensaverRoot.height / 1080)',
    '    visible: currentKey === "noSignal"' + (dynamic ? ' && glasshouseNoSignal.mode === "icon"' : ''),
    '    onVisibleChanged: if (visible) requestPaint()',
    '    onWidthChanged: requestPaint()',
    '    onHeightChanged: requestPaint()',
    '    onPaint: {',
    '        if (!visible || width <= 0 || height <= 0) return',
    '        var c = getContext("2d")',
    '        c.clearRect(0, 0, width, height)',
    '        c.save()',
    '        c.scale(width / 256, height / 184)',
    '        c.translate(128, 92)',
    '        c.scale(1.32, 1.32)',
    '        c.lineJoin = "round"',
    '        c.lineCap = "round"',
    '        c.strokeStyle = "#dedede"',
    '        c.lineWidth = 6',
    '        c.beginPath()',
    '        c.moveTo(-74, -26)',
    '        c.lineTo(74, -26)',
    '        c.quadraticCurveTo(80, -26, 80, -20)',
    '        c.lineTo(80, 6)',
    '        c.lineTo(68, 17)',
    '        c.lineTo(68, 22)',
    '        c.quadraticCurveTo(68, 26, 64, 26)',
    '        c.lineTo(-64, 26)',
    '        c.quadraticCurveTo(-68, 26, -68, 22)',
    '        c.lineTo(-68, 17)',
    '        c.lineTo(-80, 6)',
    '        c.lineTo(-80, -20)',
    '        c.quadraticCurveTo(-80, -26, -74, -26)',
    '        c.closePath()',
    '        c.stroke()',
    '        c.beginPath()',
    '        c.moveTo(-54, -2)',
    '        c.lineTo(54, -2)',
    '        c.stroke()',
    '        c.lineWidth = 2.5',
    '        c.beginPath()',
    '        for (var i = -9; i <= 9; i++) {',
    '            c.moveTo(i * 5.7, -2)',
    '            c.lineTo(i * 5.7, i % 2 ? -9 : 5)',
    '        }',
    '        c.stroke()',
    '        c.beginPath()',
    '        c.moveTo(-36, -52)',
    '        c.lineTo(36, 52)',
    '        c.strokeStyle = "#000000"',
    '        c.lineWidth = 24',
    '        c.stroke()',
    '        c.strokeStyle = "#efefef"',
    '        c.lineWidth = 6',
    '        c.stroke()',
    '        c.restore()',
    '    }',
    '}'
  ];
  return lines.map(function (line) { return indent + line; }).join('\n');
}
// An input on screen, which restarting the input app would blank.
var INPUT_IN_FRONT = /^com\.webos\.app\.(hdmi|externalinput|livetv|inputcommon|livemenuplayer|livezoom|acrhdmi|adhdmi)/;
var RETRY_MS = 60000;
// A player changing its video mode leaves the input empty for a second or two,
// and one starting from off for about 25 s, so the input has to be empty at each
// look for a minute before it is restarted (#3162).
var EMPTY_AGAIN_MS = 10000;
var EMPTY_LOOKS = 7;
// After the restart on webOS 9, SAM learns the input closed about 1 s later and
// opens Home; an input launched before then is closed with it (a C2). So the
// input is opened again once Home is in front, or after REOPEN_WAIT_MS where
// it stays (webOS 4).
var HOME_IN_FRONT = /^com\.(webos\.app|tvweb)\.home$/;
var REOPEN_POLL_MS = 250;
var REOPEN_WAIT_MS = 5000;

var luna = null;
var execFn = execFile;
var stateDir = '/var/lib/tvweb';
var userNoSignalsDir = USER_NOSIGNALS_DIR;
var appQml = APP_QML;
var retryMs = RETRY_MS;
var emptyAgainMs = EMPTY_AGAIN_MS;
var reopenPollMs = REOPEN_POLL_MS;
var reopenWaitMs = REOPEN_WAIT_MS;
var mountinfo = '/proc/self/mountinfo';
var procDir = '/proc';
// USER_HZ, the unit of a process's start time in /proc/<pid>/stat: 100 on
// Linux on ARM and x86. A start later than now, read with it, means it is not,
// and the whole input app is restarted as before.
var CLOCK_TICKS = 100;
var killFn = function (pid) { process.kill(pid); };
// Where sam keeps the input app's CRIU checkpoint, and the copy in flash it is
// restored from when the first is gone.
var CHECKPOINT_DIRS = ['/tmp/checkpoint', '/mnt/lg/cmn_data/checkpoint'];
var checkpointDirs = CHECKPOINT_DIRS;
// The launch the boot's checkpoint was made from, in a restored process's command line.
var RESTORED = /"snapshot"\s*:\s*true/;
// Seconds after boot the file the input app loads last changed, or null when
// not known (a restart taken up from an earlier server without it).
var changedAt = null;
// A restart still owed, kept where a reboot clears it, so a server restart takes it up again.
var pendingFile = '/var/run/tvweb-nosignal-restart';
var retryTimer = null;
var restartPending = false;
var liveSeq = 0;
// The input open behind an app that holds the restart back, or ''.
var heldBy = '';
// Why the restart last waited, logged once each time it changes, or ''.
var waitingFor = '';
var inputNames = {};   // short id (hdmi2) to the input's name, as the Inputs tab shows it

// The input holding the restart back, by its name.
function heldByName() {
  if (!heldBy) return '';
  var short = heldBy.replace(/^com\.webos\.app\./, '');
  var m = /^hdmi(\d)$/.exec(short);
  return inputNames[short] || (m ? 'HDMI ' + m[1] : short);
}
var lastProblem = '';
var builtinSaversDir = BUILTIN_SAVERS_DIR;
var saverLevelFn = function () { return 0; };
var skipSavers = [];
var config = {};
var webosMajor = 0;
var customCache = null;

// Art's next picture, as the screen saver asks for it, with the token.
/*
 * The addresses the patched Screensaver.qml asks: on the TV itself, which
 * the server lets in without the token (routes.js fromTV). No token in them,
 * as the patched file is readable by any app on the TV, and a community
 * screen loaded into it can read its addresses.
 */
function artUrl() {
  var port = config.port || 8080;
  return 'http://127.0.0.1:' + port + '/api/art/next';
}

function customUrl(id, mainFile) {
  var port = config.port || 8080;
  return 'http://127.0.0.1:' + port + '/nosignal/' + encodeURIComponent(id) + '/' + encodeURIComponent(mainFile);
}

function liveUrl() {
  var port = config.port || 8080;
  return 'http://127.0.0.1:' + port + '/api/nosignal/live';
}

function live() {
  var mode = wanted();
  var custom = validCustomEntry(mode);
  var url = custom ? customUrl(custom.id, custom.main) : '';
  return { mode: mode, url: url, seq: liveSeq };
}

/*
 * Community No Signal screen wrapper: full-screen Loader inside
 * com.webos.app.inputcommon's Screensaver.qml. LG's drifting box hides while
 * the screen signals ready (hidesLg), and comes back after 3 s if loading stalls.
 */
function customNoSignalBlock(indent, loadUrl, nested) {
  var lines = [
    'Item {',
    '    id: glasshouseCustomNoSignal',
    '    property bool active: ' + (nested ? 'glasshouseNoSignal.active && glasshouseNoSignal.customUrl !== ""' : 'currentKey === "noSignal" && screensaverRoot.visible'),
    '    property bool late: false',
    '    property bool itemHides: glasshouseCustomNoSignalLoader.item && glasshouseCustomNoSignalLoader.item.hidesLg !== undefined ? !!glasshouseCustomNoSignalLoader.item.hidesLg : (glasshouseCustomNoSignalLoader.status === Loader.Ready)',
    '    property bool hidesLg: glasshouseCustomNoSignalLoader.status === Loader.Ready ? itemHides : (!late && glasshouseCustomNoSignalLoader.status !== Loader.Error)',
    '    visible: active',
    nested ? '    anchors.fill: parent' : '    x: -screensaverRoot.x',
    nested ? '' : '    y: -screensaverRoot.y',
    nested ? '' : '    width: screensaverRoot.parent ? screensaverRoot.parent.width : screensaverRoot.width',
    nested ? '' : '    height: screensaverRoot.parent ? screensaverRoot.parent.height : screensaverRoot.height',
    '    onActiveChanged: { if (active) late = false; }',
    '    Timer { interval: 3000; running: glasshouseCustomNoSignal.active && glasshouseCustomNoSignalLoader.status !== Loader.Ready; onTriggered: glasshouseCustomNoSignal.late = true }',
    '    Rectangle { anchors.fill: parent; color: "black" }',
    '    Loader {',
    '        id: glasshouseCustomNoSignalLoader',
    '        anchors.fill: parent',
    '        asynchronous: true',
    '        active: glasshouseCustomNoSignal.active',
    '        source: active ? ' + (nested ? 'glasshouseNoSignal.customUrl' : JSON.stringify(loadUrl)) + ' : ""',
    '        onSourceChanged: { glasshouseCustomNoSignal.late = false; }',
    '        onLoaded: { if (item && item.headingText !== undefined) item.headingText = Qt.binding(function () { return headerText.text; }); }',
    '    }',
    '}'
  ];
  return lines.filter(function (l) { return l !== ''; }).map(function (l) { return indent + l; }).join('\n');
}

/*
 * Dynamic No Signal controller mounted once inside Screensaver.qml. Polls
 * /api/nosignal/live only while No Signal is on screen so switching between
 * LG, plain, icon, Art and community screens takes effect live without
 * restarting com.webos.app.inputcommon.
 */
function dynamicNoSignalBlock(indent, mode, customLoadUrl, artApi, liveApi) {
  var childIndent = indent + '    ';
  var lines = [
    'Item {',
    '    id: glasshouseNoSignal',
    '    property string mode: ' + JSON.stringify(mode),
    '    property string customUrl: ' + JSON.stringify(customLoadUrl || ''),
    '    property int seq: 0',
    '    property string liveApi: ' + JSON.stringify(liveApi),
    '    property bool active: currentKey === "noSignal" && screensaverRoot.visible',
    '    property bool hidesLg: (mode === "art" && glasshouseArt.started) || (customUrl !== "" && glasshouseCustomNoSignal.hidesLg)',
    '    visible: active',
    '    x: -screensaverRoot.x',
    '    y: -screensaverRoot.y',
    '    width: screensaverRoot.parent ? screensaverRoot.parent.width : screensaverRoot.width',
    '    height: screensaverRoot.parent ? screensaverRoot.parent.height : screensaverRoot.height',
    '    Component.onCompleted: { if (active) sync(); }',
    '    onActiveChanged: { if (active) sync(); }',
    '    function sync() {',
    '        if (!active) return;',
    '        var x = new XMLHttpRequest();',
    '        x.onreadystatechange = function () {',
    '            if (x.readyState !== XMLHttpRequest.DONE) return;',
    '            var d = null;',
    '            try { d = JSON.parse(x.responseText); } catch (e) { d = null; }',
    '            if (!d || typeof d.mode !== "string") return;',
    '            var nextUrl = typeof d.url === "string" ? d.url : "";',
    '            var nextSeq = typeof d.seq === "number" ? d.seq : 0;',
    '            if (d.mode !== mode) mode = d.mode;',
    '            if (nextUrl !== customUrl || (nextUrl !== "" && nextSeq !== seq)) {',
    '                customUrl = "";',
    '                seq = nextSeq;',
    '                customUrl = nextUrl;',
    '            } else {',
    '                seq = nextSeq;',
    '            }',
    '        };',
    '        x.open("GET", liveApi);',
    '        x.send();',
    '    }',
    '    Timer { interval: 1000; running: glasshouseNoSignal.active; repeat: true; onTriggered: glasshouseNoSignal.sync() }'
  ];
  return lines.map(function (l) { return indent + l; }).join('\n') + '\n' +
    artBlock(childIndent, artApi, true) + '\n' +
    customNoSignalBlock(childIndent, '', true) + '\n' +
    indent + '}';
}

function manifestText(v) {
  if (typeof v === 'string' && v) return { en: v };
  if (v && typeof v === 'object' && typeof v.en === 'string' && v.en) return v;
  return null;
}

function scanFiles(dir) {
  var out = [];
  (function walk(rel) {
    var entries = fs.readdirSync(path.join(dir, rel));
    for (var i = 0; i < entries.length; i++) {
      var r = rel ? rel + '/' + entries[i] : entries[i];
      var st = fs.lstatSync(path.join(dir, r));
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) walk(r);
      else if (st.isFile()) out.push({ rel: r, size: st.size });
    }
  })('');
  return out;
}

function readCustomDir(dir, id) {
  var localId = USER_PREFIX + id;
  var entry = {
    id: id,
    localId: localId,
    dir: dir,
    label: id,
    description: '',
    author: '',
    license: '',
    homepage: '',
    version: '',
    main: 'main.qml',
    cautions: []
  };
  function problem(text) { entry.problem = text; return entry; }
  if (!ID_RE.test(id)) {
    return problem(msg('srv.saver.badFolder', 'Its folder name, "{name}", can only have lowercase letters, digits and -, starting with a letter or digit, up to 32 characters.', { name: id }));
  }
  var m;
  try { m = JSON.parse(fs.readFileSync(path.join(dir, NS_MANIFEST), 'utf8')); }
  catch (err) {
    return problem(msg('srv.saver.badManifest', '{file} could not be read: {error}', { file: NS_MANIFEST, error: err.message }));
  }
  if (!m || typeof m !== 'object') return problem(msg('srv.saver.notObject', '{file} is not a JSON object.', { file: NS_MANIFEST }));
  var name_ = manifestText(m.name), desc = manifestText(m.description);
  if (name_) entry.label = say.define('nosignal.' + localId + '.name', name_.en, name_);
  if (desc) entry.description = say.define('nosignal.' + localId + '.desc', desc.en, desc);
  entry.version = typeof m.version === 'string' ? m.version : '';
  entry.author = typeof m.author === 'string' ? m.author : '';
  entry.license = typeof m.license === 'string' ? m.license : '';
  entry.homepage = typeof m.homepage === 'string' ? m.homepage : '';
  if (m.manifest !== NS_MANIFEST_FORMAT) {
    return problem(msg('srv.saver.format', '{file} is in format {format}, and this Glasshouse reads format {known}.',
                       { file: NS_MANIFEST, format: String(m.manifest), known: String(NS_MANIFEST_FORMAT) }));
  }
  if (!name_ || !desc || !entry.version) {
    return problem(msg('srv.saver.missing', '{file} needs a name, a description and a version.', { file: NS_MANIFEST }));
  }
  entry.main = m.main === undefined ? 'main.qml' : m.main;
  if (typeof entry.main !== 'string' || !/^[\w.-]+\.qml$/.test(entry.main)) {
    return problem(msg('srv.nosignal.badMain', '{file}: main must name a .qml file.', { file: NS_MANIFEST }));
  }
  var need = m.requires && typeof m.requires.webos === 'number' ? m.requires.webos : 0;
  if (need && webosMajor && webosMajor < need) {
    return problem(msg('srv.saver.needsWebos', 'It needs webOS {need} or later.', { need: String(need) }));
  }
  var files;
  try { files = scanFiles(dir); }
  catch (err2) { return problem(msg('srv.saver.unreadable', 'Its folder could not be read: {error}', { error: err2.message })); }
  var bytes = 0, hasMain = false;
  for (var i = 0; i < files.length; i++) {
    bytes += files[i].size;
    if (files[i].rel === entry.main) hasMain = true;
  }
  if (!hasMain) return problem(msg('srv.saver.noMain', '{main} is missing from its folder.', { main: entry.main }));
  if (files.length > MAX_NS_FILES || bytes > MAX_NS_BYTES) {
    return problem(msg('srv.saver.tooBig', 'Its folder is over the limit of {files} files and {mb} MB.',
                       { files: String(MAX_NS_FILES), mb: String(MAX_NS_BYTES / 1048576) }));
  }
  var sources = [];
  for (var k = 0; k < files.length; k++) {
    if (!/\.qml$/i.test(files[k].rel)) continue;
    var src;
    try { src = fs.readFileSync(path.join(dir, files[k].rel), 'utf8'); }
    catch (err3) { return problem(msg('srv.saver.unreadable', 'Its folder could not be read: {error}', { error: err3.message })); }
    var wrong = qmlcheck.problem(src, files[k].rel, webosMajor || 0);
    if (wrong) return problem(wrong);
    sources.push(src);
  }
  entry.cautions = qmlcheck.reachesFiles(sources);
  return entry;
}

function validateFolder(dir, name) {
  var e = readCustomDir(dir, name);
  return { ok: !e.problem, screen: e, error: e.problem || null };
}

function scanCustom() {
  var list = [], byId = {};
  var entries = [];
  try { entries = fs.readdirSync(userNoSignalsDir); } catch (e) { entries = []; }
  entries.sort();
  for (var i = 0; i < entries.length; i++) {
    var name = entries[i];
    if (name.charAt(0) === '.') continue;
    var full = path.join(userNoSignalsDir, name);
    var st;
    try { st = fs.lstatSync(full); } catch (e2) { continue; }
    if (st.isSymbolicLink() || !st.isDirectory()) continue;
    var e = readCustomDir(full, name);
    list.push(e);
    byId[e.localId] = e;
  }
  customCache = { list: list, byId: byId };
  return customCache;
}

function customCatalog() {
  return customCache || scanCustom();
}

/*
 * Glasshouse's own screen savers that can be the No Signal screen: those that
 * take nothing from Glasshouse but their level, so not the clock, the news,
 * Home Assistant, the picture frame (which has its own card) or video. A
 * saver is a window of its own; loaded into the input app's screen it is an
 * Item instead, so its file is changed as it is sent (saverQml), and one
 * whose header is not as these are is left out rather than sent half changed.
 */
var saverCache = null;
var SAVER_WINDOW = /^WebOSWindow \{$/m;
var SAVER_EOS = /^import Eos\.Window 0\.1\n/m;
var SAVER_WINDOW_PROPS = /^    (windowType|appId|title|visible|color):.*\n/mg;

function saverQml(text, level) {
  var t = String(text || '');
  var win = t.match(/^WebOSWindow \{$/mg), eos = t.match(/^import Eos\.Window 0\.1\n/mg), props = t.match(SAVER_WINDOW_PROPS);
  if (!win || win.length !== 1 || !eos || eos.length !== 1 || !props || props.length !== 5) return null;
  t = t.replace(SAVER_EOS, '').replace(SAVER_WINDOW_PROPS, '');
  // Black behind it, and LG's own "No Signal" left drifting over it, as the picture frame's label carries it.
  return t.replace(SAVER_WINDOW, 'Item {\n    property bool hidesLg: false\n    Rectangle { anchors.fill: parent; color: "black"; z: -1 }')
    .replace(/__TVWEB_LEVEL__/g, String(level ? 1 : 0));
}

function scanSavers() {
  var list = [], byId = {};
  var names = [];
  try { names = fs.readdirSync(builtinSaversDir).sort(); } catch (e) { names = []; }
  for (var i = 0; i < names.length; i++) {
    var dir = path.join(builtinSaversDir, names[i]);
    var m = null;
    try { m = JSON.parse(fs.readFileSync(path.join(dir, 'saver.json'), 'utf8')); } catch (e) { m = null; }
    if (!m || !ID_RE.test(names[i]) || skipSavers.indexOf(names[i]) !== -1) continue;
    var uses = Array.isArray(m.uses) ? m.uses : [];
    if (uses.some(function (u) { return u !== 'level'; })) continue;
    var main = typeof m.main === 'string' && m.main ? m.main : 'main.qml';
    var text = null;
    try { text = fs.readFileSync(path.join(dir, main), 'utf8'); } catch (e) { text = null; }
    if (!saverQml(text, 0)) continue;
    var name_ = manifestText(m.name);
    var e = { id: SAVER_PREFIX + names[i], saver: names[i], dir: dir, main: main,
      label: name_ ? say.define('saver.' + names[i] + '.name', name_.en, name_) : names[i] };
    list.push(e); byId[e.id] = e;
  }
  saverCache = { list: list, byId: byId };
  return saverCache;
}

function saverCatalog() { return saverCache || scanSavers(); }

function savers() {
  return saverCatalog().list.map(function (e) {
    return { id: e.id, saver: e.saver, label: e.label, preview: '/assets/screensaver-previews/' + e.saver + '.webp' };
  });
}

function invalidateCatalog() {
  customCache = null;
  liveSeq += 1;
}

function listCustom() {
  var raw = customCatalog().list;
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var s = raw[i];
    out.push({
      id: s.id,
      localId: s.localId,
      label: s.label,
      description: s.description,
      author: s.author,
      license: s.license,
      homepage: s.homepage,
      version: s.version,
      main: s.main,
      cautions: s.cautions,
      preview: previewFile(s.localId) ? '/api/nosignal/preview?id=' + encodeURIComponent(s.localId) : undefined,
      problem: s.problem || null
    });
  }
  return out;
}

// A picture of the screen, shipped in its folder: preview.jpg, .png or .webp.
var PREVIEW_FILES = [
  { name: 'preview.jpg', mime: 'image/jpeg' },
  { name: 'preview.jpeg', mime: 'image/jpeg' },
  { name: 'preview.png', mime: 'image/png' },
  { name: 'preview.webp', mime: 'image/webp' }
];

function previewFile(localId) {
  var e = customCatalog().byId[String(localId || '')];
  if (!e || !e.dir) return null;
  for (var i = 0; i < PREVIEW_FILES.length; i++) {
    var file = path.join(e.dir, PREVIEW_FILES[i].name);
    try {
      var st = fs.lstatSync(file);
      if (!st.isSymbolicLink() && st.isFile()) return { file: file, mime: PREVIEW_FILES[i].mime };
    } catch (err) {}
  }
  return null;
}

/** @returns {{ file: string, text?: string } | null} */
function resolve(id, relPath) {
  if (!ID_RE.test(String(id || '')) || typeof relPath !== 'string' || !relPath) return null;
  var saverEntry = String(id).indexOf(SAVER_PREFIX) === 0 ? saverCatalog().byId[id] : null;
  if (String(id).indexOf(SAVER_PREFIX) === 0 && !saverEntry) return null;
  if (relPath.indexOf('\\') !== -1 || relPath.charAt(0) === '/') return null;
  var parts = relPath.split('/');
  for (var i = 0; i < parts.length; i++) {
    if (!parts[i] || parts[i] === '.' || parts[i] === '..' || parts[i].charAt(0) === '.') return null;
  }
  var base = path.resolve(saverEntry ? saverEntry.dir : path.join(userNoSignalsDir, id));
  var cur = base;
  try {
    var baseSt = fs.lstatSync(base);
    if (baseSt.isSymbolicLink() || !baseSt.isDirectory()) return null;
    for (var j = 0; j < parts.length; j++) {
      cur = path.join(cur, parts[j]);
      var st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) return null;
      if (j < parts.length - 1 ? !st.isDirectory() : !st.isFile()) return null;
    }
  } catch (e) { return null; }
  if (path.resolve(cur).indexOf(base + path.sep) !== 0) return null;
  // A saver's own file, changed into a No Signal screen at the level its screen saver is drawn at.
  if (saverEntry && relPath === saverEntry.main) {
    var text = null;
    try { text = fs.readFileSync(cur, 'utf8'); } catch (e) { return null; }
    var qml = saverQml(text, saverLevelFn());
    return qml ? { file: cur, text: qml } : null;
  }
  return { file: cur };
}

function init(opts) {
  opts = opts || {};
  luna = opts.luna || null;
  config = opts.config || {};
  execFn = opts.exec || execFile;
  stateDir = opts.stateDir || '/var/lib/tvweb';
  userNoSignalsDir = opts.userNoSignalsDir || (opts.stateDir && opts.stateDir !== '/var/lib/tvweb' ? path.join(stateDir, 'nosignals') : USER_NOSIGNALS_DIR);
  appQml = opts.appQml || APP_QML;
  builtinSaversDir = opts.builtinSaversDir || BUILTIN_SAVERS_DIR;
  saverLevelFn = typeof opts.saverLevel === 'function' ? opts.saverLevel : function () { return 0; };
  skipSavers = Array.isArray(opts.skipSavers) ? opts.skipSavers : [];
  saverCache = null;
  retryMs = opts.retryMs || RETRY_MS;
  emptyAgainMs = opts.emptyAgainMs || EMPTY_AGAIN_MS;
  reopenPollMs = opts.reopenPollMs || REOPEN_POLL_MS;
  reopenWaitMs = opts.reopenWaitMs || REOPEN_WAIT_MS;
  mountinfo = opts.mountinfo || '/proc/self/mountinfo';
  procDir = opts.procDir || '/proc';
  killFn = opts.kill || function (pid) { process.kill(pid); };
  checkpointDirs = opts.checkpointDirs || CHECKPOINT_DIRS;
  changedAt = null;
  pendingFile = opts.pendingFile || '/var/run/tvweb-nosignal-restart';
  webosMajor = opts.webos ? parseInt(String(opts.webos), 10) : 0;
  customCache = null;
  restartPending = false;
  liveSeq = 0;
  heldBy = '';
  waitingFor = '';
  inputNames = opts.inputNames || {};
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

function flagFile() { return path.join(stateDir, 'nosignal_plain'); }
function ownDir() { return path.join(stateDir, 'nosignal'); }
function ownFile() { return path.join(ownDir(), 'Screensaver.qml'); }
function origFile() { return path.join(ownDir(), 'Screensaver.lg.qml'); }

function normalizeMode(val) {
  if (val === 'icon') return 'icon';
  if (val === 'art') return 'art';
  if (typeof val === 'string' && val.indexOf(USER_PREFIX) === 0 && ID_RE.test(val.slice(USER_PREFIX.length))) return val;
  if (typeof val === 'string' && val.indexOf(SAVER_PREFIX) === 0 && ID_RE.test(val.slice(SAVER_PREFIX.length))) return val;
  if (val === 'plain' || val === true || val === 'on' || val === 'true') return 'plain';
  return 'lg';
}

function validCustomEntry(mode) {
  if (typeof mode === 'string' && mode.indexOf(SAVER_PREFIX) === 0) return saverCatalog().byId[mode] || null;
  if (typeof mode !== 'string' || mode.indexOf(USER_PREFIX) !== 0) return null;
  var e = customCatalog().byId[mode];
  return e && !e.problem ? e : null;
}

function wanted() {
  if (!fs.existsSync(flagFile())) return 'lg';
  try {
    var saved = fs.readFileSync(flagFile(), 'utf8').trim();
    if (saved === 'icon' || saved === 'art') return saved;
    if ((saved.indexOf(USER_PREFIX) === 0 || saved.indexOf(SAVER_PREFIX) === 0) && ID_RE.test(saved.slice(saved.indexOf('-') + 1))) {
      return validCustomEntry(saved) ? saved : 'lg';
    }
    return 'plain';
  } catch (e) {
    return 'plain';
  }
}

function modeLabel(mode) {
  if (mode === 'icon') return 'disconnected-cable';
  if (mode === 'art') return 'picture frame';
  if (mode === 'plain') return 'plain';
  var custom = validCustomEntry(mode);
  if (custom) return custom.saver ? 'screen saver ' + custom.saver : custom.label || custom.id;
  return 'LG\'s';
}

function target() {
  for (var i = 0; i < CANDIDATES.length; i++) {
    var f = appQml + CANDIDATES[i];
    if (fs.existsSync(f)) return f;
  }
  return null;
}

// Whether this server's copy is mounted over the file.
function mounted(file) {
  var info;
  try { info = fs.readFileSync(mountinfo, 'utf8'); } catch (e) { return false; }
  return info.split('\n').some(function (line) {
    var parts = line.split(' ');
    return parts[4] === file && parts[3] && parts[3].indexOf('/nosignal/') !== -1;
  });
}

function replaceIfUnique(text, find, replacement) {
  var found = text.match(find);
  if (!found || found.length !== 1) return text;
  return text.replace(find, replacement);
}

/*
 * The TV's own file patched for the requested mode ('plain', 'icon', 'art'
 * or 'user-<id>'), or null where a line this looks for is not there exactly once.
 * Where RandomMoveItem and headerText are both present (webOS 4 B8, webOS 9+
 * C2/C3/C4/G4), injects glasshouseNoSignal so all modes switch live via
 * /api/nosignal/live without restarting inputcommon.
 */
function patch(text, mode, artApi) {
  var out = String(text || '');
  var custom = validCustomEntry(mode);
  if (typeof mode === 'string' && (mode.indexOf(USER_PREFIX) === 0 || mode.indexOf(SAVER_PREFIX) === 0) && !custom) return null;
  var heads = out.match(HEADER_START);
  var headIds = out.match(HEADER_ID);
  var movers = out.match(MOVER_START);
  var moverIds = out.match(MOVER_ID);
  var hasHeader = !!(heads && heads.length === 1 && headIds && headIds.length === 1);
  var hasMover = !!(movers && movers.length === 1 && moverIds && moverIds.length === 1);
  if (mode === 'icon' && !hasHeader) return null;
  if ((mode === 'art' || custom) && !hasMover) return null;
  var dynamic = hasMover;
  for (var i = 0; i < PATCHES.length; i++) {
    var found = out.match(PATCHES[i].find);
    if (!found || found.length !== 1) return null;
    out = out.replace(PATCHES[i].find, '$1' + (dynamic ? PATCHES[i].addDynamic : PATCHES[i].add));
  }
  if (dynamic) {
    out = replaceIfUnique(out, PHOTO_MODEL, '$1(glasshouseNoSignal.mode === "lg" ? noSignalPhotoModel : ({ enabled: false, currentIdx: 0, imgArray: [], numOfFileNotFoundError: 0, numOfTryCountInError: 0, updateFile: function () {}, initImgPathToDefault: function () {} }))');
    out = replaceIfUnique(out, MOVER_PHOTO_VISIBLE, '$1 && ((currentKey === "noSignal" && glasshouseNoSignal.mode !== "lg") || ($2))');
    if (hasHeader) {
      out = out.replace(HEADER_START, function (match, indent) {
        return '\n' + iconBlock(indent, true) + match;
      });
      out = out.replace(HEADER_ID, function (match, line, indent) {
        return line + '\n' + indent + 'visible: currentKey !== "noSignal" || glasshouseNoSignal.mode !== "icon"';
      });
    }
    out = out.replace(MOVER_START, function (match, indent) {
      var customLoadUrl = custom ? customUrl(custom.id, custom.main) : '';
      return '\n' + dynamicNoSignalBlock(indent, mode, customLoadUrl, artApi || artUrl(), liveUrl()) + match;
    });
    out = out.replace(MOVER_ID, function (match, line, indent) {
      return line + '\n' + indent + 'opacity: currentKey === "noSignal" && glasshouseNoSignal.hidesLg ? 0 : 1';
    });
    return out;
  }
  out = replaceIfUnique(out, PHOTO_MODEL, '$1({ enabled: false, currentIdx: 0, imgArray: [] })');
  out = replaceIfUnique(out, MOVER_PHOTO_VISIBLE, '$1 && (currentKey === "noSignal" || ($2))');
  if (mode === 'icon') {
    if (!heads || heads.length !== 1) return null;
    out = out.replace(HEADER_START, function (match, indent) {
      return '\n' + iconBlock(indent, false) + match;
    });
    if (!headIds || headIds.length !== 1) return null;
    out = out.replace(HEADER_ID, function (match, line, indent) {
      return line + '\n' + indent + 'visible: currentKey !== "noSignal"';
    });
  }
  return out;
}

function problem(text) {
  if (text !== lastProblem) console.error('nosignal: ' + text);
  lastProblem = text;
}

/*
 * Whether the input an app shows has nothing coming in: the input manager's
 * `activate` for it is false (an empty HDMI port on a B8 and a C2, and a C2's
 * port with a device connected but sending nothing), or, where it says,
 * `hdmiSignalExist` is false. A MacBook asleep on a C2's HDMI 2 keeps the
 * link up, so `activate` stays true while the TV draws No Signal; only
 * `hdmiSignalExist` is false then, and it is true while a picture comes in.
 * Anything else, a failed call included, counts as a picture.
 */
function nothingComingIn(reply, appId) {
  var devices = reply && Array.isArray(reply.devices) ? reply.devices : [];
  for (var i = 0; i < devices.length; i++) {
    var d = devices[i];
    if (d && d.appId === appId) return d.activate === false || d.hdmiSignalExist === false;
  }
  return false;
}

// An input SAM lists as running other than the one in front, or ''.
// old: from oldInputs; an input whose process already has the new screen is left out.
function inputsBehind(running, front, old) {
  for (var i = 0; i < running.length; i++) {
    var id = running[i] && running[i].id;
    if (typeof id === 'string' && id !== INPUT_APP && id !== front && INPUT_IN_FRONT.test(id)) {
      if (old && !old.pids[String(running[i].processid)]) continue;
      return id;
    }
  }
  return '';
}

// Seconds since boot, or null.
function uptimeNow() {
  try {
    var s = parseFloat(fs.readFileSync(path.join(procDir, 'uptime'), 'utf8'));
    return isFinite(s) && s > 0 ? s : null;
  } catch (e) { return null; }
}

// A file, link or folder and all in it, gone; false where something stayed.
function removeAll(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return true; }
  try {
    if (st.isDirectory()) {
      var ok = fs.readdirSync(p).map(function (n) { return removeAll(path.join(p, n)); }).every(Boolean);
      fs.rmdirSync(p);
      return ok;
    }
    fs.unlinkSync(p);
    return true;
  } catch (e) { return false; }
}

// The input app's CRIU checkpoints deleted, so the next input opened starts
// fresh and loads the file as it is now, rather than being restored with the
// one it had when the checkpoint was made.
function dropCheckpoints() {
  var dropped = [];
  checkpointDirs.forEach(function (d) {
    [INPUT_APP, 'hash_check_' + INPUT_APP].forEach(function (n) {
      var p = path.join(d, n);
      if (!fs.existsSync(p)) return;
      if (removeAll(p)) dropped.push(p);
      else problem('could not delete the input app\'s checkpoint ' + p);
    });
  });
  if (dropped.length) console.log('nosignal: deleted the input app\'s checkpoints (' + dropped.join(', ') + '), so the next input opened loads the new No Signal screen');
}

// The file the input app loads has just changed.
function changedNow() {
  changedAt = uptimeNow();
  dropCheckpoints();
}

// The input app's processes, pid to seconds after boot it started, or null
// where /proc cannot be read. A process restored from a checkpoint has the
// file the checkpoint was made with, so it counts as started at boot (0).
function inputProcesses() {
  var names, out = {};
  try { names = fs.readdirSync(procDir); } catch (e) { return null; }
  for (var i = 0; i < names.length; i++) {
    if (!/^\d+$/.test(names[i])) continue;
    var cmd, stat;
    try {
      cmd = fs.readFileSync(path.join(procDir, names[i], 'cmdline'), 'utf8');
      if (path.basename(cmd.split('\u0000')[0]) !== INPUT_APP) continue;
      stat = fs.readFileSync(path.join(procDir, names[i], 'stat'), 'utf8');
    } catch (e) { continue; }   // gone meanwhile
    // Field 22, counted from the one after the name, which may hold spaces.
    var fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    var start = parseInt(fields[19], 10);
    if (!(start >= 0)) return null;
    out[names[i]] = RESTORED.test(cmd) ? 0 : start / CLOCK_TICKS;
  }
  return out;
}

/*
 * The input app processes started before the file last changed, as
 * { pids: { pid: true }, count }, or null where that is not known: the change
 * not timed, /proc not readable, or an input SAM lists with no process found.
 */
function oldInputs(running) {
  if (changedAt === null) return null;
  var procs = inputProcesses(), now = uptimeNow();
  if (!procs || now === null) return null;
  var pids = {}, count = 0;
  for (var pid in procs) {
    if (procs[pid] > now + 1) return null;
    if (procs[pid] <= changedAt) { pids[pid] = true; count++; }
  }
  for (var i = 0; i < running.length; i++) {
    var id = running[i] && running[i].id;
    // The input app's own entry hosts the inputs and holds nothing back itself.
    if (typeof id !== 'string' || id === INPUT_APP || !INPUT_IN_FRONT.test(id)) continue;
    if (!Object.prototype.hasOwnProperty.call(procs, String(running[i].processid))) return null;
  }
  return { pids: pids, count: count };
}

function processOf(running, appId) {
  for (var i = 0; i < running.length; i++) {
    if (running[i] && running[i].id === appId) return String(running[i].processid);
  }
  return '';
}

/*
 * Restarts the input app: now if no input is in front or the one in front has
 * nothing coming in, otherwise once that is so.
 */
function restartWhenFree() {
  restartPending = true;
  // With the change's time, which a server started again in the same boot (the
  // file is gone after a reboot) takes up with the restart.
  try { fs.writeFileSync(pendingFile, changedAt === null ? '1\n' : 'changed ' + changedAt + '\n', 'utf8'); } catch (e) { /* asked again only until the server restarts */ }
  if (retryTimer) return;
  var ask = function (uri, params, cb) {
    if (luna) return luna(uri, params, cb);
    cb(null);
  };
  var later = function () {
    if (!restartPending || retryTimer) return;
    retryTimer = setTimeout(check, retryMs);
    if (retryTimer.unref) retryTimer.unref();
  };
  // The input in front at the last look, where that found nothing coming in, and how many looks running.
  var emptyInput = '', emptyLooks = 0;
  // reopen: the input in front. On webOS 9 (a C2) the input closes with the
  // input app and Home opens about 1 s later; an input launched before that is
  // closed too, so it is launched once Home is in front. On webOS 4 (a B8) it
  // stays, and opening it again after the wait changes nothing. Where another
  // app comes to the front meanwhile, it is left there.
  var reopenOnceClosed = function (reopen) {
    var waited = 0;
    var look = function () {
      ask('com.webos.applicationManager/getForegroundAppInfo', {}, function (r) {
        var front = r && typeof r.appId === 'string' ? r.appId : '';
        if (HOME_IN_FRONT.test(front) || waited >= reopenWaitMs) {
          return ask('com.webos.applicationManager/launch', { id: reopen }, function () {});
        }
        if (front && front !== reopen && front !== INPUT_APP) {
          return console.log('nosignal: ' + reopen + ' is not opened again, as ' + front + ' came in front');
        }
        waited += reopenPollMs;
        var t = setTimeout(look, reopenPollMs);
        if (t.unref) t.unref();
      });
    };
    look();
  };
  // later(), with the reason logged when it is a new one.
  var wait = function (why) {
    if (why !== waitingFor) console.log('nosignal: the input app restart waits: ' + why);
    waitingFor = why;
    later();
  };
  var done = function () {
    restartPending = false;
    heldBy = '';
    waitingFor = '';
    try { fs.unlinkSync(pendingFile); } catch (e) { /* not there */ }
  };
  // old: from oldInputs; then only its processes are stopped, else all of them.
  var restart = function (reopen, old) {
    done();
    var after = function () {
      console.log('nosignal: the input app restarted' + (old ? ' (' + Object.keys(old.pids).join(', ') + ')' : '') +
        ', so its No Signal screen is ' + modeLabel(wanted()));
      if (reopen) reopenOnceClosed(reopen);
    };
    if (!old) return execFn('/usr/bin/killall', [INPUT_APP], { timeout: 5000 }, after);
    Object.keys(old.pids).forEach(function (pid) {
      try { killFn(parseInt(pid, 10)); } catch (e) { /* gone meanwhile */ }
    });
    setTimeout(after, 0);
  };
  var check = function () {
    retryTimer = null;
    var wasEmpty = emptyInput, looks = emptyLooks + 1;
    emptyInput = '';
    emptyLooks = 0;
    if (!restartPending) return;
    ask('com.webos.applicationManager/getForegroundAppInfo', {}, function (r) {
      var appId = r && typeof r.appId === 'string' ? r.appId : '';
      ask('com.webos.applicationManager/running', {}, function (rr) {
        if (!restartPending) return;
        // Not known which apps run: asked again later, as one may be an input.
        if (!rr || !Array.isArray(rr.running)) return wait('sam has not said which apps run');
        var old = oldInputs(rr.running);
        if (old && !old.count) {
          done();
          console.log('nosignal: each input app process started after the change, so the No Signal screen is ' + modeLabel(wanted()) + ' without a restart');
          return;
        }
        var behind = inputsBehind(rr.running, appId, old);
        if (behind) {
          if (behind !== heldBy) console.log('nosignal: the input app restarts once ' + behind + ', open behind ' + (appId || 'another app') + ', is closed');
          heldBy = behind;
          return later();
        }
        heldBy = '';
        if (!INPUT_IN_FRONT.test(appId)) return restart(null, old);
        // The input in front already has the new screen: nothing on screen blanks.
        if (old && !old.pids[processOf(rr.running, appId)]) return restart(null, old);
        ask('com.webos.service.eim/getAllInputStatus', {}, function (inputs) {
          if (!restartPending) return;
          if (!inputs || !Array.isArray(inputs.devices)) return wait('the input manager has not said which inputs have a picture');
          if (!nothingComingIn(inputs, appId)) return wait(appId + ', in front, has a picture');
          if (wasEmpty !== appId) looks = 1;
          if (looks < EMPTY_LOOKS) {
            if (retryTimer) return;
            emptyInput = appId;
            emptyLooks = looks;
            retryTimer = setTimeout(check, emptyAgainMs);
            if (retryTimer.unref) retryTimer.unref();
            return;
          }
          // Asked again just before: on a wake, Glasshouse Home opens over the
          // input a few seconds in, and reopening the input then puts it back
          // over Home, which a webOS 11.2 C3 left unable to open until the
          // TV restarted.
          ask('com.webos.applicationManager/getForegroundAppInfo', {}, function (now) {
            if (!restartPending) return;
            var stillFront = now && typeof now.appId === 'string' ? now.appId : '';
            if (stillFront === appId) restart(appId, old);
            else wait(appId + ' is no longer in front');
          });
        });
      });
    });
  };
  check();
}

// A restart the last server still owed, with the change's time where it kept it.
function takeUpOwed() {
  var m = null;
  try { m = /^changed (\d+(?:\.\d+)?)\s*$/.exec(fs.readFileSync(pendingFile, 'utf8')); } catch (e) { /* asked as before */ }
  changedAt = m ? parseFloat(m[1]) : null;
  restartWhenFree();
}

/*
 * Mounts the copy, or takes it away, to match the setting. cb({ ok, ... }) once
 * the mount is done; the input app's restart may follow later.
 */
function writePatched(text, mode, saveOrig) {
  var next = patch(text, mode);
  if (!next) {
    problem('this firmware\'s No Signal screen is not the one known, so it is left as LG made it');
    return null;
  }
  try {
    util.mkdirp(ownDir());
    if (saveOrig) fs.writeFileSync(origFile(), text, 'utf8');
    fs.writeFileSync(ownFile(), next, 'utf8');
  } catch (e) {
    problem('could not write the ' + modeLabel(mode) + ' No Signal screen: ' + e.message);
    return null;
  }
  return next;
}

function mountOwn(file, mode, cb) {
  execFn('/bin/mount', ['--bind', ownFile(), file], { timeout: 5000 }, function (err) {
    if (err) problem('could not mount the ' + modeLabel(mode) + ' No Signal screen: ' + err.message);
    else {
      lastProblem = '';
      liveSeq += 1;
      console.log('nosignal: the ' + modeLabel(mode) + ' No Signal screen is mounted');
      changedNow();
      restartWhenFree();
    }
    cb(status());
  });
}

function apply(cb) {
  cb = cb || function () {};
  var file = target();
  if (!file) return cb(status());
  var mode = wanted();
  // Clean up flag if a previously selected custom screen was deleted outside set().
  if (mode === 'lg' && fs.existsSync(flagFile())) {
    try {
      var saved = fs.readFileSync(flagFile(), 'utf8').trim();
      if ((saved.indexOf(USER_PREFIX) === 0 || saved.indexOf(SAVER_PREFIX) === 0) && !validCustomEntry(saved)) fs.unlinkSync(flagFile());
    } catch (e) {}
  }
  var on = mode !== 'lg', isMounted = mounted(file);
  if (on && !isMounted) {
    var text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
      problem('could not read the No Signal screen: ' + e.message);
      return cb(status());
    }
    if (!writePatched(text, mode, true)) return cb(status());
    return mountOwn(file, mode, cb);
  }
  if (on && isMounted) {
    if (!fs.existsSync(origFile())) {
      // Upgraded while plain was mounted: recover LG's copy before re-patching.
      return execFn('/bin/umount', [file], { timeout: 5000 }, function (err) {
        if (err) {
          problem('could not unmount the No Signal screen: ' + err.message);
          return cb(status());
        }
        var raw;
        try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
          problem('could not read the No Signal screen: ' + e.message);
          return cb(status());
        }
        if (!writePatched(raw, mode, true)) return cb(status());
        mountOwn(file, mode, cb);
      });
    }
    var origText, currentOwn = '';
    try { origText = fs.readFileSync(origFile(), 'utf8'); } catch (e2) {
      problem('could not read the saved No Signal screen: ' + e2.message);
      return cb(status());
    }
    try { currentOwn = fs.readFileSync(ownFile(), 'utf8'); } catch (e3) { /* rewrite */ }
    var targetOwn = patch(origText, mode);
    if (!targetOwn) {
      problem('this firmware\'s No Signal screen is not the one known, so it is left as LG made it');
      return cb(status());
    }
    if (currentOwn !== targetOwn) {
      var wasDynamic = currentOwn.indexOf(DYNAMIC_MARKER) !== -1;
      if (!writePatched(origText, mode, false)) return cb(status());
      lastProblem = '';
      liveSeq += 1;
      console.log('nosignal: switched to the ' + modeLabel(mode) + ' No Signal screen');
      if (!wasDynamic) {
        changedNow();
        restartWhenFree();
      } else if (!restartPending && fs.existsSync(pendingFile)) {
        takeUpOwed();
      }
    } else if (!restartPending && fs.existsSync(pendingFile)) {
      takeUpOwed();
    }
    return cb(status());
  }
  if (!on && isMounted) {
    var mountedOwn = '';
    try { mountedOwn = fs.readFileSync(ownFile(), 'utf8'); } catch (e4) { /* unknown */ }
    var mountedDynamic = mountedOwn.indexOf(DYNAMIC_MARKER) !== -1;
    // A restart still owed means the input app may be running an older,
    // fixed patch (one from before the live switching, after an update),
    // which only a restart takes away: it is kept.
    var owed = restartPending || fs.existsSync(pendingFile);
    return execFn('/bin/umount', [file], { timeout: 5000 }, function (err) {
      if (err) problem('could not unmount the No Signal screen: ' + err.message);
      else {
        lastProblem = '';
        liveSeq += 1;
        console.log('nosignal: LG\'s No Signal screen is back');
        if (mountedDynamic && !owed) {
          restartPending = false;
          heldBy = '';
          if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
          try { fs.unlinkSync(pendingFile); } catch (e5) { /* not there */ }
        } else {
          changedNow();
          restartWhenFree();
        }
      }
      cb(status());
    });
  }
  if (!restartPending && fs.existsSync(pendingFile)) takeUpOwed();
  cb(status());
}

function set(val, cb) {
  var mode = normalizeMode(val);
  if (mode.indexOf(USER_PREFIX) === 0) {
    var entry = customCatalog().byId[mode];
    if (!entry) return cb({ ok: false, error: msg('srv.community.unknown', 'Unknown community item.') });
    if (entry.problem) return cb({ ok: false, error: entry.problem });
  }
  if (mode.indexOf(SAVER_PREFIX) === 0 && !saverCatalog().byId[mode]) {
    return cb({ ok: false, error: msg('srv.nosignal.noSaver', 'That screen saver cannot be the No Signal screen.') });
  }
  try {
    if (mode === 'lg') {
      if (fs.existsSync(flagFile())) fs.unlinkSync(flagFile());
    } else {
      fs.writeFileSync(flagFile(), mode + '\n', 'utf8');
    }
  } catch (e) { return cb({ ok: false, error: e.message }); }
  apply(cb);
}

// What the dashboards show: offered where the TV has the screen this knows.
function status() {
  var file = target(), mode = wanted(), available = false, art = false;
  var customScreens = listCustom();
  if (file) {
    var isMounted = mounted(file);
    // Mounted, the TV's own is the copy kept beside ours.
    var lgText = null;
    try { lgText = fs.readFileSync(isMounted ? origFile() : file, 'utf8'); } catch (e) { lgText = null; }
    available = isMounted || (lgText !== null && !!patch(lgText, 'icon'));
    art = lgText !== null && !!patch(lgText, 'art');
    return { ok: true, available: available, art: art, custom: art, customScreens: customScreens, savers: art ? savers() : [], on: mode !== 'lg', mode: mode, applied: isMounted, restartPending: restartPending, heldBy: restartPending ? heldByName() : '' };
  }
  return { ok: true, available: false, art: false, custom: false, customScreens: customScreens, savers: [], on: mode !== 'lg', mode: mode, applied: false, restartPending: false, heldBy: '' };
}

module.exports = {
  init: init,
  apply: apply,
  set: set,
  status: status,
  live: live,
  patch: patch,
  validateFolder: validateFolder,
  listCustom: listCustom,
  savers: savers,
  saverQml: saverQml,
  previewFile: previewFile,
  invalidateCatalog: invalidateCatalog,
  resolve: resolve,
  USER_NOSIGNALS_DIR: USER_NOSIGNALS_DIR
};
