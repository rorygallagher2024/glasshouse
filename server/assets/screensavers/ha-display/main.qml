/*
 * Home Assistant: Data Display screen saver: sequences through 2 to 100
 * configured Home Assistant entities one at a time on pure black, gliding
 * gently around the screen to protect OLED panels and handling unreachable
 * entities gracefully.
 *
 * QtQuick 2.4 and Eos.Window 0.1 for compatibility with webOS 4 through webOS 10+.
 */
import QtQuick 2.4
import Eos.Window 0.1

WebOSWindow {
    id: win

    width: 1920
    height: 1080

    windowType: "_WEBOS_WINDOW_TYPE_SCREENSAVER"
    appId: "com.webos.app.screensaver"
    title: "Screen Saver"
    visible: true
    color: "black"

    FontLoader { id: thinFace;  source: "file:///usr/share/fonts/MuseoSans-Thin.ttf" }
    FontLoader { id: misoFace;  source: "file:///usr/share/fonts/Miso-Light.ttf" }
    FontLoader { id: lgLight;   source: "file:///usr/share/fonts/LG_Display-Light.ttf" }
    FontLoader { id: lgRegular; source: "file:///usr/share/fonts/LG_Display-Regular.ttf" }

    Text { id: metric; visible: false; text: "0" }

    property string digitFamily: ""

    function chooseDigitFamily(px) {
        var cands = [lgLight, lgRegular, misoFace, thinFace];
        metric.font.pixelSize = px;
        for (var i = 0; i < cands.length; i++) {
            if (cands[i].status !== FontLoader.Ready) continue;
            metric.font.family = cands[i].name;
            if (metric.width > 0 && metric.width / px < 0.9) return cands[i].name;
        }
        return "";
    }

    property real unit: win.height / 1080
    property int level: __TVWEB_LEVEL__
    property color inkBright: level > 0 ? "#f5f6f7" : "#9fa0a1"
    property color inkDim:    level > 0 ? "#b4b5b7" : "#757677"
    property color inkAccent: "__TVWEB_COLOR__"
    property int stepMs: __TVWEB_CHOICE__
    property var items: __TVWEB_HA_LIST__

    property int currentIndex: 0
    property int pendingIndex: 0
    property int probeIndex: 0
    property bool allDown: false
    property real baseX: 0
    property real baseY: 0
    Behavior on baseX { NumberAnimation { duration: 2400; easing.type: Easing.InOutQuad } }
    Behavior on baseY { NumberAnimation { duration: 2400; easing.type: Easing.InOutQuad } }

    property string shownLabel: ""
    property string shownValue: ""
    property string shownUnit: ""
    property string shownKind: ""
    property bool numeric: /^-?\d+(\.\d+)?$/.test(shownValue)
    property real fraction: numeric && shownUnit === "%" && Number(shownValue) >= 0 && Number(shownValue) <= 100 ? Number(shownValue) / 100 : -1
    property string icon: {
        if (!numeric) return "state";
        if (shownKind === "temperature" || /^°[CF]$/.test(shownUnit)) return "temperature";
        if (shownKind === "battery") return "battery";
        if (shownKind === "humidity" || shownKind === "moisture") return "water";
        if (shownKind === "power" || shownKind === "energy" || /^[kM]?Wh?$/.test(shownUnit)) return "power";
        return "reading";
    }

    property var cache: ({})

    function isUnavailableState(raw) {
        if (raw === undefined || raw === null) return true;
        var s = String(raw);
        return s === "" || s === "unavailable" || s === "unknown";
    }

    function formatNumeric(raw) {
        if (isUnavailableState(raw)) return "—";
        var s = String(raw);
        if (/^-?\d+(\.\d+)?$/.test(s)) {
            var num = parseFloat(s);
            if (!isNaN(num)) return (Math.round(num * 10) / 10).toString();
        }
        return s;
    }

    function countCacheState() {
        var live = 0, unfetched = 0;
        if (!items) return { live: 0, unfetched: 0 };
        for (var i = 0; i < items.length; i++) {
            if (cache[i] === undefined) unfetched++;
            else if (cache[i].ok) live++;
        }
        return { live: live, unfetched: unfetched };
    }

    function fetchIndex(idx, done) {
        if (!items || idx < 0 || idx >= items.length) return;
        var item = items[idx];
        if (!item || !item.url || item.url.indexOf("__TVWEB_HA_") === 0) return;
        var xhr = new XMLHttpRequest();
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var prev = cache[idx];
            var fallbackLbl = item.label || (prev && prev.label) || item.entity || "";
            if (xhr.status === 200) {
                try {
                    var d = JSON.parse(xhr.responseText);
                    var attrs = d.attributes || {};
                    var lbl = item.label || d.label || attrs.friendly_name || fallbackLbl;
                    if (isUnavailableState(d.state)) {
                        cache[idx] = { ok: false, label: lbl, value: "—", unit: "" };
                    } else {
                        cache[idx] = {
                            ok: true,
                            label: lbl,
                            value: formatNumeric(d.state),
                            kind: attrs.device_class || "",
                            unit: attrs.unit_of_measurement || ""
                        };
                    }
                } catch (e) {
                    cache[idx] = { ok: false, label: fallbackLbl, value: "—", unit: "" };
                }
            } else {
                cache[idx] = { ok: false, label: fallbackLbl, value: "—", unit: "" };
            }

            if (cache[idx].ok && win.allDown) {
                win.allDown = false;
                win.pendingIndex = idx;
                swapAnim.restart();
            } else if (idx === win.currentIndex && !win.allDown) {
                displayEntry(cache[idx]);
            }
            if (done) done();
        };
        xhr.open("GET", item.url, true);
        xhr.send();
    }

    function pickNextIndex() {
        if (!items || items.length < 2) return 0;
        var counts = countCacheState();
        var canSkipBad = (counts.live + counts.unfetched) >= 2;
        var skippedOne = -1;
        for (var step = 1; step <= items.length; step++) {
            var cand = (win.currentIndex + step) % items.length;
            var c = cache[cand];
            if (canSkipBad && c && !c.ok) {
                if (skippedOne === -1) skippedOne = cand;
                continue;
            }
            if (skippedOne !== -1) fetchIndex(skippedOne);
            return cand;
        }
        return (win.currentIndex + 1) % items.length;
    }

    function displayEntry(entry) {
        win.shownLabel = entry.label;
        win.shownValue = entry.value;
        win.shownUnit = entry.unit;
        win.shownKind = entry.kind || "";
    }

    function showIndex(idx) {
        if (!items || items.length < 2) {
            win.allDown = false;
            win.shownLabel = "Home Assistant";
            win.shownValue = "Add at least 2 entities";
            win.shownUnit = "";
            return;
        }
        var counts = countCacheState();
        if (counts.live === 0 && counts.unfetched === 0) {
            win.allDown = true;
            win.shownLabel = "Home Assistant";
            win.shownValue = "Unavailable";
            win.shownUnit = "";
            return;
        }
        win.allDown = false;
        win.currentIndex = idx;
        var entry = cache[idx];
        if (entry) {
            displayEntry(entry);
        } else {
            var item = items[idx];
            win.shownLabel = (item && (item.label || item.entity)) || "";
            win.shownValue = "…";
            win.shownUnit = "";
        }
        // Refresh the shown entry and warm the next candidate in sequence.
        fetchIndex(idx);
        fetchIndex((idx + 1) % items.length);
    }

    function commitAdvance() {
        showIndex(pendingIndex);
    }

    function moveAnchor() {
        var marginX = Math.round(90 * win.unit);
        var marginY = Math.round(160 * win.unit);
        // A later reading can be wider than the first one at this position.
        var maxW = block.width;
        var maxH = block.height;
        var spanX = Math.max(0, win.width - maxW - marginX * 2);
        var spanY = Math.max(0, win.height - maxH - marginY * 2);
        var nx = marginX + Math.random() * spanX;
        var ny = marginY + Math.random() * spanY;
        for (var i = 0; i < 6; i++) {
            nx = marginX + Math.random() * spanX;
            ny = marginY + Math.random() * spanY;
            if (Math.abs(nx - baseX) > win.width / 6 || Math.abs(ny - baseY) > win.height / 6) break;
        }
        baseX = nx;
        baseY = ny;
    }

    Item {
        id: block

        x: win.baseX
        y: win.baseY
        width: 1180
        height: 360

        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 48

            Canvas {
                id: emblem
                y: 44
                width: 214
                height: 214
                property real portion: win.fraction
                property string symbol: win.icon
                onPortionChanged: requestPaint()
                onSymbolChanged: requestPaint()
                onPaint: {
                    var c = getContext("2d");
                    c.clearRect(0, 0, width, height);
                    c.lineCap = "round";
                    c.lineJoin = "round";
                    c.lineWidth = portion < 0 ? 2 : 6;
                    c.strokeStyle = win.level ? "#48494b" : "#303134";
                    c.beginPath();
                    c.arc(107,107,100,0,2*Math.PI);
                    c.stroke();
                    c.strokeStyle = win.inkAccent;
                    if (portion > 0) {
                        c.beginPath();
                        c.arc(107,107,100,-Math.PI/2,(2*portion-0.5)*Math.PI);
                        c.stroke();
                    }
                    c.lineWidth = 5;
                    c.beginPath();
                    if (symbol === "power") {
                        c.moveTo(117,49); c.lineTo(64,117); c.lineTo(103,117);
                        c.lineTo(96,165); c.lineTo(150,96); c.lineTo(111,96); c.closePath();
                    } else if (symbol === "temperature") {
                        c.moveTo(91,108); c.lineTo(91,67); c.arc(107,67,16,Math.PI,2*Math.PI);
                        c.lineTo(123,108); c.arc(107,130,27.2,-0.942,4.084);
                        c.moveTo(107,130); c.lineTo(107,82);
                        c.moveTo(115,130); c.arc(107,130,8,0,2*Math.PI);
                    } else if (symbol === "water") {
                        c.moveTo(107,52); c.bezierCurveTo(97,73,67,95,67,118);
                        c.bezierCurveTo(67,172,147,172,147,118);
                        c.bezierCurveTo(147,95,117,73,107,52);
                        c.moveTo(84,118); c.quadraticCurveTo(84,137,103,141);
                    } else if (symbol === "battery") {
                        c.rect(55,79,94,56); c.moveTo(159,98); c.lineTo(159,116);
                        if (portion > 0) {
                            c.fillStyle = win.inkAccent;
                            c.fillRect(65,89,74*portion,36);
                        }
                    } else if (symbol === "state") {
                        c.arc(107,107,42,0,2*Math.PI);
                        c.moveTo(107,102); c.lineTo(107,128);
                        c.moveTo(107,85); c.lineTo(107,86);
                    } else {
                        c.moveTo(49,110); c.lineTo(78,110); c.lineTo(95,62);
                        c.lineTo(120,152); c.lineTo(137,110); c.lineTo(165,110);
                    }
                    c.stroke();
                }
            }
            Item {
                width: Math.max(labelText.width, valRow.width)
                height: block.height
                Text {
                    id: labelText
                    width: Math.min(implicitWidth, 910)
                    font.pixelSize: 48
                    fontSizeMode: Text.HorizontalFit
                    minimumPixelSize: 32
                    elide: Text.ElideRight
                    maximumLineCount: 1
                    color: win.inkDim
                    text: win.shownLabel
                    textFormat: Text.PlainText
                }
                Row {
                    id: valRow
                    y: 62
                    height: 214
                    spacing: 22
                    Text {
                        id: valText
                        property real room: 910 - (unitText.visible ? unitText.width + valRow.spacing : 0)
                        width: Math.min(implicitWidth, room)
                        height: parent.height
                        verticalAlignment: Text.AlignVCenter
                        font.family: win.numeric ? win.digitFamily : labelText.font.family
                        // Qt can elide a two-line state before trying a smaller font.
                        // Allow about half an em per character across both lines.
                        font.pixelSize: win.numeric ? 204 : Math.min(112, Math.max(48,
                            Math.floor(3.6 * room / Math.max(1, text.length))))
                        wrapMode: win.numeric ? Text.NoWrap : Text.Wrap
                        fontSizeMode: win.numeric ? Text.HorizontalFit : Text.Fit
                        minimumPixelSize: 48
                        elide: Text.ElideRight
                        maximumLineCount: win.numeric ? 1 : 2
                        color: win.allDown ? win.inkDim : win.inkAccent
                        text: win.shownValue
                        textFormat: Text.PlainText
                    }
                    Text {
                        id: unitText
                        visible: win.shownUnit.length > 0
                        y: valText.baselineOffset - baselineOffset
                        width: Math.min(implicitWidth, 300)
                        font.pixelSize: 78
                        fontSizeMode: Text.HorizontalFit
                        minimumPixelSize: 36
                        maximumLineCount: 1
                        elide: Text.ElideRight
                        color: win.inkBright
                        text: win.shownUnit
                        textFormat: Text.PlainText
                    }
                }
                Row {
                    y: 304
                    spacing: 10
                    visible: !win.allDown && win.items.length >= 2
                    Repeater {
                        model: win.items.length <= 10 ? win.items.length : 0
                        Rectangle {
                            height: 6
                            radius: 3
                            width: index === win.currentIndex ? 40 : 12
                            color: index === win.currentIndex ? win.inkAccent : win.inkDim
                            opacity: index === win.currentIndex ? 1 : 0.4
                        }
                    }
                    Text {
                        visible: win.items.length > 10
                        text: (win.currentIndex + 1) + " / " + win.items.length
                        font.pixelSize: 32
                        color: win.inkDim
                    }
                }
            }
        }
    }

    SequentialAnimation {
        id: swapAnim
        NumberAnimation { target: block; property: "opacity"; to: 0.0; duration: 340; easing.type: Easing.InOutQuad }
        ScriptAction { script: win.commitAdvance() }
        NumberAnimation { target: block; property: "opacity"; to: 1.0; duration: 380; easing.type: Easing.InOutQuad }
    }

    Timer {
        interval: Math.max(3000, win.stepMs)
        running: items && items.length >= 2
        repeat: true
        onTriggered: {
            if (win.allDown) {
                win.probeIndex = (win.probeIndex + 1) % items.length;
                fetchIndex(win.probeIndex);
                return;
            }
            win.pendingIndex = pickNextIndex();
            swapAnim.restart();
        }
    }

    Timer {
        interval: 60000
        running: true
        repeat: true
        onTriggered: win.moveAnchor()
    }

    Component.onCompleted: {
        digitFamily = chooseDigitFamily(204);
        moveAnchor();
        showIndex(0);
    }
}
