/*
 * Ambient screen saver: a clean digital clock, date, and up to three live Home
 * Assistant readings, drifting on black to protect OLED panels.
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
    property bool hour12: __TVWEB_CLOCK12__
    // The TV's menu language, such as sv_SE: LG's screen saver app keeps en_US.
    property string tvLocale: "__TVWEB_LOCALE__"

    // "dddd d MMMM" keeps one order everywhere, with the names in the TV's
    // language, and a capital first, as the day starts a line of its own.
    function dateText(d) {
        var text = win.tvLocale ? d.toLocaleDateString(Qt.locale(win.tvLocale), "dddd d MMMM")
                                : Qt.formatDate(d, "dddd d MMMM");
        return text.charAt(0).toUpperCase() + text.slice(1);
    }
    property bool showLabels: __TVWEB_CHOICE__

    property var first: null
    property var second: null
    property var third: null
    property var readings: [first, second, third].filter(function (r) { return !!r; })

    function symbol(kind, unit) {
        if (kind === "temperature" || /^[°][CF]$/.test(unit)) return "temperature";
        if (kind === "humidity" || kind === "moisture") return "water";
        if (kind === "battery") return "battery";
        if (kind === "illuminance" || unit === "lx") return "sun";
        if (kind === "power" || kind === "energy" || /^[kM]?Wh?$/.test(unit)) return "power";
        return "reading";
    }

    function two(n) { return n < 10 ? "0" + n : "" + n }

    function formatVal(raw, unitStr) {
        if (raw === undefined || raw === null || raw === "unavailable" || raw === "unknown") return "";
        var s = String(raw);
        var txt = s;
        if (/^-?\d+(\.\d+)?$/.test(s)) {
            var num = parseFloat(s);
            if (!isNaN(num)) txt = (Math.round(num * 10) / 10).toString();
        }
        return unitStr ? (txt + " " + unitStr) : txt;
    }

    function setSlot(idx, data) {
        var attrs = data && data.attributes || {};
        var unitName = attrs.unit_of_measurement || "";
        var value = formatVal(data && data.state, unitName);
        var label = data && (data.label || attrs.friendly_name) || "";
        var icon = symbol(attrs.device_class, unitName);
        var previous = idx === 1 ? first : idx === 2 ? second : third;
        if (!value && !previous) return;
        if (previous && previous.value === value && previous.label === label && previous.icon === icon) return;
        var item = value ? { value: value, label: label, icon: icon } : null;
        if (idx === 1) first = item;
        else if (idx === 2) second = item;
        else third = item;
    }

    function fetchSensor(url, idx) {
        if (!url || url.indexOf("__TVWEB_HA_") === 0) {
            setSlot(idx, null);
            return;
        }
        var xhr = new XMLHttpRequest();
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var data = null;
            if (xhr.status === 200) {
                try { data = JSON.parse(xhr.responseText); } catch (e) {}
            }
            setSlot(idx, data);
        };
        xhr.open("GET", url, true);
        xhr.send();
    }

    function fetchAll() {
        fetchSensor("__TVWEB_HA_sensor_1__", 1);
        fetchSensor("__TVWEB_HA_sensor_2__", 2);
        fetchSensor("__TVWEB_HA_sensor_3__", 3);
    }

    property string timeText: ""
    property int digitSize: 222

    Item {
        id: block
        // Reserve the full footprint before the asynchronous readings arrive.
        width: 1140
        height: 482
        Behavior on x { NumberAnimation { duration: 2600; easing.type: Easing.InOutQuad } }
        Behavior on y { NumberAnimation { duration: 2600; easing.type: Easing.InOutQuad } }

        Item {
            id: timeRow
            anchors.horizontalCenter: parent.horizontalCenter
            property int gap: 52
            width: gauge.width * 4 + gap + (win.hour12 ? merText.width + 24 : 0)
            height: gauge.height
            Text {
                id: gauge
                visible: false
                font.family: win.digitFamily
                font.pixelSize: win.digitSize
                text: "0"
            }
            Repeater {
                model: 4
                Text {
                    x: index * gauge.width + (index >= 2 ? timeRow.gap : 0)
                    width: gauge.width
                    horizontalAlignment: Text.AlignHCenter
                    font.family: win.digitFamily
                    font.pixelSize: win.digitSize
                    color: win.inkBright
                    text: win.timeText.charAt(index)
                }
            }
            Repeater {
                model: 2
                Rectangle {
                    x: Math.round(2 * gauge.width + (timeRow.gap - width) / 2)
                    y: Math.round(parent.height * (index ? 0.60 : 0.37))
                    width: 14; height: width; radius: 7
                    color: win.inkDim
                }
            }
            Text {
                id: merText
                visible: win.hour12
                anchors.right: parent.right
                y: gauge.baselineOffset - baselineOffset
                font.pixelSize: 36
                color: win.inkDim
            }
        }
        Text {
            id: dateLine
            y: gauge.baselineOffset + 34
            width: parent.width
            height: 60
            horizontalAlignment: Text.AlignHCenter
            font.pixelSize: 44
            fontSizeMode: Text.Fit
            minimumPixelSize: 24
            color: win.inkDim
        }

        Row {
            id: strip
            anchors.horizontalCenter: parent.horizontalCenter
            y: dateLine.y + 112
            Repeater {
                model: win.readings.length
                Item {
                    id: cell
                    property var reading: win.readings[index]
                    width: strip.countWidth
                    height: 124
                    Rectangle {
                        visible: index > 0
                        width: 2
                        height: win.showLabels ? 88 : 52
                        y: 12
                        color: win.level ? "#38393b" : "#242526"
                    }
                    Row {
                        anchors.horizontalCenter: parent.horizontalCenter
                        height: 76
                        spacing: 14
                        Canvas {
                            width: 44; height: 44
                            y: (parent.height - height) / 2
                            property string icon: cell.reading ? cell.reading.icon : ""
                            onIconChanged: requestPaint()
                            onPaint: {
                                var c = getContext("2d");
                                c.clearRect(0, 0, width, height);
                                c.strokeStyle = win.inkAccent;
                                c.lineWidth = 2.6;
                                c.lineCap = "round";
                                c.lineJoin = "round";
                                c.beginPath();
                                if (icon === "temperature") {
                                    c.moveTo(16,24); c.lineTo(16,10); c.arc(22,10,6,Math.PI,2*Math.PI);
                                    c.lineTo(28,24); c.arc(22,31,9.22,-0.86,4.00);
                                    c.moveTo(22,31); c.lineTo(22,16);
                                    c.moveTo(25,31); c.arc(22,31,3,0,2*Math.PI);
                                } else if (icon === "water") {
                                    c.moveTo(22,3); c.bezierCurveTo(18,11,8,20,8,26);
                                    c.bezierCurveTo(8,45,36,45,36,26);
                                    c.bezierCurveTo(36,20,26,11,22,3);
                                    c.moveTo(15,26); c.quadraticCurveTo(15,32,21,33);
                                } else if (icon === "battery") {
                                    c.rect(3,11,33,22); c.moveTo(41,19); c.lineTo(41,25);
                                } else if (icon === "sun") {
                                    c.arc(22,22,10,0,Math.PI*2);
                                    for (var i = 0; i < 8; i++) {
                                        var a = i * Math.PI / 4;
                                        c.moveTo(22+15*Math.cos(a),22+15*Math.sin(a));
                                        c.lineTo(22+20*Math.cos(a),22+20*Math.sin(a));
                                    }
                                } else if (icon === "power") {
                                    c.moveTo(25,3); c.lineTo(8,25); c.lineTo(20,25);
                                    c.lineTo(18,41); c.lineTo(36,18); c.lineTo(24,18); c.closePath();
                                } else {
                                    c.moveTo(3,23); c.lineTo(11,23); c.lineTo(17,8);
                                    c.lineTo(26,36); c.lineTo(32,23); c.lineTo(41,23);
                                }
                                c.stroke();
                            }
                        }
                        Text {
                            height: parent.height
                            width: Math.min(implicitWidth, cell.width - 94)
                            verticalAlignment: Text.AlignVCenter
                            font.pixelSize: 58
                            minimumPixelSize: 30
                            fontSizeMode: Text.HorizontalFit
                            elide: Text.ElideRight
                            textFormat: Text.PlainText
                            text: cell.reading ? cell.reading.value : ""
                            color: win.inkAccent
                        }
                    }
                    Text {
                        visible: win.showLabels
                        y: 79
                        width: parent.width - 34
                        anchors.horizontalCenter: parent.horizontalCenter
                        horizontalAlignment: Text.AlignHCenter
                        font.pixelSize: 32
                        minimumPixelSize: 25
                        fontSizeMode: Text.HorizontalFit
                        elide: Text.ElideRight
                        textFormat: Text.PlainText
                        text: cell.reading ? cell.reading.label : ""
                        color: win.inkDim
                    }
                }
            }
            property int countWidth: win.readings.length === 3 ? 380 : win.readings.length === 2 ? 440 : 660
        }
    }

    function refresh() {
        var now = new Date();
        var hour = now.getHours();
        if (win.hour12) merText.text = hour < 12 ? "AM" : "PM";
        win.timeText = win.two(win.hour12 ? (hour % 12) || 12 : hour) + win.two(now.getMinutes());
        dateLine.text = win.dateText(now);
        tick.interval = (60 - now.getSeconds()) * 1000 - now.getMilliseconds();
        tick.restart();
    }

    function move() {
        var margin = Math.round(120 * win.unit);
        var spanX = Math.max(0, win.width - block.width - margin * 2);
        var spanY = Math.max(0, win.height - block.height - margin * 2);
        var nx = 0, ny = 0;
        for (var i = 0; i < 8; i++) {
            nx = margin + Math.random() * spanX;
            ny = margin + Math.random() * spanY;
            if (Math.abs(nx - block.x) > win.width / 6 || Math.abs(ny - block.y) > win.height / 6) break;
        }
        block.x = nx;
        block.y = ny;
    }

    Timer { id: tick; onTriggered: win.refresh() }
    Timer { interval: 60000; running: true; repeat: true; onTriggered: win.move() }
    Timer { interval: 30000; running: true; repeat: true; onTriggered: win.fetchAll() }

    Component.onCompleted: {
        digitFamily = chooseDigitFamily(win.digitSize);
        refresh();
        fetchAll();
        move();
    }
}
