/*
 * Clock screen saver: the time, or the time with seconds and the day and date
 * under it, as picked from its options.
 *
 * Mounted over com.webos.app.screensaver, so it runs as the platform's own
 * screen saver and is dismissed the same way. QtQuick 2.4 and Eos.Window are
 * the versions a webOS 4 set has; a webOS 9 set imports them too.
 *
 * Black ground rather than a dark grey: on an OLED that is the pixels off.
 */
import QtQuick 2.4
import Eos.Window 0.1

WebOSWindow {
    id: win

    // Sized for the compositor's 1920x1080 layout rather than from Screen,
    // which can report smaller: a 43LM5760PTC drew the window in a corner.
    width: 1920
    height: 1080

    windowType: "_WEBOS_WINDOW_TYPE_SCREENSAVER"
    appId: "com.webos.app.screensaver"
    title: "Screen Saver"
    visible: true
    color: "black"

    // Loaded by path rather than family name, which differs between the two
    // firmwares.
    FontLoader { id: thinFace;  source: "file:///usr/share/fonts/MuseoSans-Thin.ttf" }

    // Candidates for the digits, best first. Miso and LG Display Regular are on
    // both firmwares; LG Display Light is on webOS 4 only.
    FontLoader { id: misoFace;  source: "file:///usr/share/fonts/Miso-Light.ttf" }
    FontLoader { id: lgLight;   source: "file:///usr/share/fonts/LG_Display-Light.ttf" }
    FontLoader { id: lgRegular; source: "file:///usr/share/fonts/LG_Display-Regular.ttf" }

    Text { id: metric; visible: false; text: "0" }

    property string digitFamily: ""
    property int digitSize: Math.round(248 * unit)

    /*
     * Pick a face by measuring it at the size it will actually be drawn.
     *
     * Measured on a B8: Museo Sans lays a digit out at 1.6em at 232px and at a
     * correct 0.6em at 38px, so the same face is fine for the date line and
     * useless for the clock. Rather than encode which face is good on which
     * model, ask each one how wide a "0" comes out and take the first answer
     * that is plausible for a digit.
     */
    function chooseDigitFamily(px) {
        var cands = [lgLight, lgRegular, misoFace, thinFace];
        metric.font.pixelSize = px;
        for (var i = 0; i < cands.length; i++) {
            if (cands[i].status !== FontLoader.Ready) continue;
            metric.font.family = cands[i].name;
            if (metric.width > 0 && metric.width / px < 0.9) return cands[i].name;
        }
        return "";   // whatever the platform defaults to
    }

    property real unit: win.height / 1080

    /*
     * Dim or bright, written in when the screen saver is staged.
     *
     * Dim is deliberately short of white: a screen saver is shown for hours at
     * a time and the point of it is to spare the panel. Bright is for a set in
     * a bright room, and is the reason the position still changes every minute.
     */
    property int level: __TVWEB_LEVEL__
    property color inkBright: level > 0 ? "#f5f6f7" : "#9fa0a1"
    property color inkDim:    level > 0 ? "#b4b5b7" : "#757677"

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

    // The option picked: the seconds and the date line, or the time alone.
    property bool withDate: __TVWEB_CHOICE__

    function two(n) { return n < 10 ? "0" + n : "" + n }

    Item {
        id: block

        width: stack.width
        height: stack.height

        // The move itself is slow and eased, so a glance at the screen never
        // catches it jumping.
        Behavior on x { NumberAnimation { duration: 2600; easing.type: Easing.InOutQuad } }
        Behavior on y { NumberAnimation { duration: 2600; easing.type: Easing.InOutQuad } }

        Item {
            id: stack
            width: timeRow.width
            height: win.withDate ? dateLine.y + dateLine.height : timeRow.height

            Row {
                id: timeRow
                // Proportional figures need fixed cells to keep the time still.
                Text {
                    id: gauge
                    visible: false
                    font.family: win.digitFamily
                    font.pixelSize: win.digitSize
                    text: "0"
                }
                Item {
                    property int gap: Math.round(58 * win.unit)
                    width: gauge.width * 4 + gap
                    height: gauge.height
                    Repeater {
                        model: 4
                        Text {
                            x: index * gauge.width + (index >= 2 ? parent.gap : 0)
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
                            anchors.horizontalCenter: parent.horizontalCenter
                            y: Math.round(parent.height * (index ? 0.60 : 0.37))
                            width: Math.round(15 * win.unit); height: width; radius: width / 2
                            color: win.inkDim
                        }
                    }
                }

                Item {
                    visible: win.withDate || win.hour12
                    width: Math.round(28 * win.unit) + Math.max(seconds.width, merText.width)
                    height: gauge.height
                    Text {
                        id: merText
                        visible: win.hour12
                        anchors.horizontalCenter: seconds.horizontalCenter
                        y: win.withDate ? Math.round(parent.height * 0.22) : gauge.baselineOffset - baselineOffset
                        font.pixelSize: Math.round(36 * win.unit)
                        font.letterSpacing: 2
                        color: win.inkDim
                    }
                    Row {
                        id: seconds
                        visible: win.withDate
                        anchors.right: parent.right
                        y: gauge.baselineOffset - secondGauge.baselineOffset
                        Text {
                            id: secondGauge
                            visible: false
                            text: "0"
                            font.family: win.digitFamily
                            font.pixelSize: Math.round(86 * win.unit)
                        }
                        Repeater {
                            model: 2
                            Text {
                                width: secondGauge.width
                                horizontalAlignment: Text.AlignHCenter
                                font.family: win.digitFamily
                                font.pixelSize: secondGauge.font.pixelSize
                                color: win.inkDim
                                text: win.two(win.shownSecond).charAt(index)
                            }
                        }
                    }
                }
            }

            Rectangle {
                id: minute
                visible: win.withDate
                width: parent.width
                height: Math.max(2, Math.round(3 * win.unit))
                y: gauge.baselineOffset + Math.round(42 * win.unit)
                color: win.level ? "#303236" : "#202124"
                Rectangle {
                    height: parent.height
                    width: Math.round(parent.width * win.shownSecond / 60)
                    color: win.inkDim
                }
            }

            // Let the platform choose a face with the TV language's glyphs.
            Text {
                id: dateLine
                visible: win.withDate
                y: minute.y + Math.round(24 * win.unit)
                width: parent.width
                height: Math.round(60 * win.unit)
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
                font.pixelSize: Math.round(44 * win.unit)
                fontSizeMode: Text.Fit
                minimumPixelSize: Math.round(22 * win.unit)
                color: win.inkDim
            }
        }
    }

    property string timeText: ""
    property int shownSecond: 0
    property int shownDay: -1

    function refresh() {
        var now = new Date();
        var hour = now.getHours();
        if (win.hour12) merText.text = hour < 12 ? "AM" : "PM";
        win.timeText = win.two(win.hour12 ? (hour % 12) || 12 : hour) + win.two(now.getMinutes());
        // Resynchronise at wall-clock boundaries, including after a slow frame.
        tick.interval = (win.withDate ? 1000 : (60 - now.getSeconds()) * 1000) - now.getMilliseconds();
        tick.restart();
        if (!win.withDate) return;
        win.shownSecond = now.getSeconds();
        var day = now.getFullYear() * 1000 + now.getMonth() * 40 + now.getDate();
        if (day !== win.shownDay) {
            win.shownDay = day;
            dateLine.text = win.dateText(now);
        }
    }

    /*
     * Somewhere new every minute, inside a margin wide enough that the block
     * never touches an edge. Rejecting a spot close to the current one keeps it
     * from shuffling in place, which would defeat the point.
     */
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

    Component.onCompleted: {
        digitFamily = chooseDigitFamily(win.digitSize);
        refresh();
        move();
    }
}
