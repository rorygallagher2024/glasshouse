/*
 * News screen saver: the time and date, with the headlines of the feeds given
 * on the Home tab running along the bottom.
 *
 * The server reads the feeds at most every 10 minutes and gives the headlines
 * through /api/news (filled in for __TVWEB_NEWS__); this file asks once a
 * minute and takes a new set at the end of a run, so a headline is never cut
 * off mid-way. The clock moves every minute and the strip a little with it,
 * and the text itself is always moving.
 *
 * QtQuick 2.4 and Eos.Window 0.1, as the Clock saver: what a webOS 4 set has.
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

    // A headline shown on its own is measured here, on one line at the full size.
    Text { id: probe; visible: false; textFormat: Text.StyledText; wrapMode: Text.NoWrap; font.pixelSize: win.tickerPx }

    property string digitFamily: ""

    // The first face whose "0" comes out a plausible digit width at this size:
    // Museo Sans lays digits out far too wide at clock sizes on a B8.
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

    property bool hour12: __TVWEB_CLOCK12__
    property string tvLocale: "__TVWEB_LOCALE__"
    property string newsUrl: "__TVWEB_NEWS__"
    // Where the headlines sit, as picked on the Screensaver tab: along the
    // bottom at the left, centre or right, or under the clock, moving with it.
    property string place: "__TVWEB_CHOICE__"
    property bool withClock: place === "clock"

    // The headlines, eight a run and the next eight the run after, so the
    // moving text stays a few thousand pixels wide rather than all of them.
    property var items: []
    property var waiting: null
    property int at: 0
    property int batch: 8
    property string note: ""
    // Pixels a second, as chosen for Home's strip and given with the
    // headlines: 60 or 100.
    property real speed: 60
    // Each headline on its own for this long, fading to the next, as Home's
    // strip shows them unless set to running: 0 runs them right to left.
    property int flipMs: 8000
    // The headlines' size, and the smallest one too long for its line is shown at.
    property int tickerPx: Math.round(48 * win.unit)
    property int tickerMinPx: Math.round(34 * win.unit)
    property var flipPart: []
    property int flipAt: 0
    property bool flipShown: false

    function two(n) { return n < 10 ? "0" + n : "" + n }

    // The weekday and date in the TV's language: the screen saver app's own
    // QML locale is en_US whatever the TV is set to.
    function dateText(d) {
        var text = win.tvLocale ? d.toLocaleDateString(Qt.locale(win.tvLocale), "dddd d MMMM")
                                : Qt.formatDate(d, "dddd d MMMM");
        return text.charAt(0).toUpperCase() + text.slice(1);
    }

    function escaped(s) {
        return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }

    // One run of the strip: each headline after its source, dimmer.
    function runOf(items) {
        var parts = [];
        for (var i = 0; i < items.length; i++) {
            parts.push("<font color=\"" + win.inkDim + "\">" + win.escaped(items[i].source || "") + "</font>&nbsp;&nbsp;" +
                       win.escaped(items[i].title || ""));
        }
        return parts.join("&nbsp;&nbsp;&nbsp;&nbsp;<font color=\"" + win.inkDim + "\">•</font>&nbsp;&nbsp;&nbsp;&nbsp;");
    }

    function fetchNews() {
        if (!win.newsUrl || win.newsUrl.indexOf("__TVWEB_") === 0) return;
        var xhr = new XMLHttpRequest();
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4 || xhr.status !== 200) return;
            try {
                var d = JSON.parse(xhr.responseText);
                var items = d.items || [];
                win.note = items.length ? "" : (d.note || "");
                if (d.speed > 0) win.speed = d.speed;
                if (typeof d.flipMs === "number") win.flipMs = d.flipMs;
                // A failed read keeps what runs; new headlines wait for the
                // next run.
                if (items.length) win.waiting = items;
                if (!ticker.text && win.waiting) win.startRun();
            } catch (e) {}
        };
        xhr.open("GET", win.newsUrl, true);
        xhr.send();
    }

    function startRun() {
        if (win.waiting) {
            win.items = win.waiting;
            win.waiting = null;
            if (win.at >= win.items.length) win.at = 0;
        }
        if (!win.items.length) return;
        var part = win.items.slice(win.at, win.at + win.batch);
        win.at = win.at + win.batch >= win.items.length ? 0 : win.at + win.batch;
        run.stop();
        flipTimer.stop();
        if (win.flipMs > 0) {
            var margin = win.withClock ? 0 : Math.round(112 * win.unit);
            ticker.x = margin;
            ticker.width = strip.width - margin * 2;
            ticker.elide = Text.ElideRight;
            ticker.horizontalAlignment = win.withClock || win.place === "center" ? Text.AlignHCenter
                                       : win.place === "right" ? Text.AlignRight : Text.AlignLeft;
            win.flipPart = part;
            win.flipAt = 0;
            win.nextFlip();
            return;
        }
        sourceLine.text = "";
        ticker.elide = Text.ElideNone;
        ticker.font.pixelSize = win.tickerPx;
        ticker.wrapMode = Text.NoWrap;
        ticker.maximumLineCount = 1;
        ticker.horizontalAlignment = Text.AlignLeft;
        ticker.width = Qt.binding(function () { return ticker.implicitWidth; });
        ticker.opacity = 1;
        win.flipShown = false;
        ticker.text = win.runOf(part);
        // A whole distance, a multiple of 6 pixels, so the run lasts whole
        // milliseconds at 60 and 100 pixels a second.
        var distance = Math.max(Math.ceil((strip.width + ticker.paintedWidth) / 6) * 6, win.speed);
        run.from = strip.width;
        run.to = strip.width - distance;
        run.duration = Math.round(distance / win.speed * 1000);
        run.start();
    }

    // A headline on its own is read whole: one too long for its line is
    // shown smaller, down to tickerMinPx, then on two lines, and only one too
    // long for those is cut short.
    function fitHeadline(text) {
        probe.text = text;
        var wide = probe.implicitWidth, room = ticker.width;
        var px = wide > room && wide > 0 ? Math.max(win.tickerMinPx, Math.floor(win.tickerPx * room / wide * 0.98)) : win.tickerPx;
        var twoLines = wide * px / win.tickerPx > room;
        ticker.font.pixelSize = px;
        ticker.wrapMode = twoLines ? Text.WordWrap : Text.NoWrap;
        ticker.maximumLineCount = twoLines ? 2 : 1;
        ticker.text = text;
    }

    // Fade out, then the next headline in; after the run's last, the next run.
    function nextFlip() {
        if (win.flipShown) {
            win.flipShown = false;
            ticker.opacity = 0;
            flipTimer.interval = 400;
            flipTimer.restart();
            return;
        }
        if (win.flipAt >= win.flipPart.length) { win.startRun(); return; }
        var story = win.flipPart[win.flipAt];
        sourceLine.text = story.source || "";
        win.fitHeadline(win.escaped(story.title || ""));
        win.flipAt = win.flipAt + 1;
        ticker.opacity = 1;
        win.flipShown = true;
        flipTimer.interval = 400 + win.flipMs;
        flipTimer.restart();
    }

    Timer { id: flipTimer; repeat: false; onTriggered: win.nextFlip() }

    property string timeText: ""
    property int digitSize: 222

    Item {
        id: block
        width: win.withClock ? 1200 : 900
        height: dateLine.y + dateLine.height + (noteLine.visible ? 84 : 0)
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

        Text {
            id: noteLine
            y: dateLine.y + dateLine.height + 12
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            font.pixelSize: 34
            color: win.inkDim
            visible: win.note !== "" && ticker.text === ""
            text: win.note
            textFormat: Text.PlainText
            wrapMode: Text.Wrap
            maximumLineCount: 2
            elide: Text.ElideRight
        }
    }

    // The strip: the whole width, clipped, a little higher or lower each
    // minute with the clock; or, under the clock, a little wider than it and
    // moving with it.
    Item {
        id: strip
        x: win.withClock ? Math.max(0, Math.min(win.width - width, block.x + (block.width - width) / 2)) : 0
        width: win.withClock ? Math.round(1200 * win.unit) : win.width
        // Reserve two lines and a source so changing stories never shifts the clock.
        height: 192
        y: win.height - height - Math.round(43 * win.unit)
        clip: true

        Behavior on y { NumberAnimation { duration: 2600; easing.type: Easing.InOutQuad } }

        Item {
            id: byline
            x: ticker.x
            y: 16
            width: ticker.width
            height: 38
            opacity: ticker.opacity
            visible: sourceLine.text !== ""
            Text {
                id: sourceLine
                width: Math.min(implicitWidth, parent.width - 144)
                x: ticker.horizontalAlignment === Text.AlignHCenter ? (parent.width-width)/2
                   : ticker.horizontalAlignment === Text.AlignRight ? parent.width-width : 0
                font.pixelSize: 30
                font.letterSpacing: 1.5
                color: win.inkDim
                textFormat: Text.PlainText
                elide: Text.ElideRight
                maximumLineCount: 1
            }
            Repeater {
                model: 2
                Rectangle {
                    visible: index ? ticker.horizontalAlignment !== Text.AlignRight : ticker.horizontalAlignment !== Text.AlignLeft
                    x: index ? sourceLine.x + sourceLine.width + 20 : sourceLine.x - 72
                    y: 18
                    width: 52
                    height: 2
                    color: win.inkDim
                    opacity: 0.55
                }
            }
        }
        Text {
            id: ticker
            y: byline.visible ? 66 : (parent.height - height) / 2
            textFormat: Text.StyledText
            font.pixelSize: win.tickerPx
            color: win.inkBright
            wrapMode: Text.NoWrap
            text: ""

            Behavior on opacity { NumberAnimation { duration: 400 } }

            NumberAnimation on x {
                id: run
                running: false
                // At the end of a run the next set, which may be new.
                onStopped: { if (ticker.x <= run.to + 1) win.startRun(); }
            }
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

    // The clock somewhere new every minute, above the strip, never touching
    // an edge; the strip a few pixels up or down.
    function move() {
        var margin = Math.round(40 * win.unit);
        var spanX = Math.max(0, win.width - block.width - margin * 2);
        if (win.withClock) {

            var gap = 32;
            var spanUnder = Math.max(0, win.height - block.height - gap - strip.height - margin * 2);
            // From the new place, not block.y, which its Behavior is still moving.
            var underY = margin + Math.random() * spanUnder;
            block.x = margin + Math.random() * spanX;
            block.y = underY;
            strip.y = underY + block.height + gap;
            return;
        }
        var spanY = Math.max(0, win.height - strip.height - 63 - block.height - margin * 2);
        block.x = margin + Math.random() * spanX;
        block.y = margin + Math.random() * spanY;
        strip.y = win.height - strip.height - Math.round((23 + Math.random() * 40) * win.unit);
    }

    Timer { id: tick; onTriggered: win.refresh() }
    Timer { interval: 60000; running: true; repeat: true; onTriggered: { win.move(); win.fetchNews(); } }

    Component.onCompleted: {
        digitFamily = chooseDigitFamily(win.digitSize);
        refresh();
        move();
        fetchNews();
    }
}
