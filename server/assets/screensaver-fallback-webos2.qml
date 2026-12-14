/*
 * webOS 2's main.qml for a custom screen saver: it loads the saver from
 * glasshouse-saver.qml, and shows a dim clock in its place where that fails.
 * Qt there is 5.2, and a saver that imports or sets anything newer makes
 * qml-runner exit at once, which leaves the picture under the screen saver
 * on screen until a key is pressed (49UF850V, webOS 2.2.3).
 *
 * QtQuick 2.0 only, so this file loads whatever the saver asks for.
 */
import QtQuick 2.0
import Eos.Window 0.1

WebOSWindow {
    id: fallback
    width: 1920
    height: 1080
    windowType: "_WEBOS_WINDOW_TYPE_SCREENSAVER"
    appId: "com.webos.app.screensaver"
    title: "Screen Saver"
    color: "black"
    // Shown only when the saver does not load: the saver opens its own window.
    visible: false

    property var saver: null

    Text {
        id: clock
        color: "#555555"
        font.pixelSize: 120
        // Moved once a minute, so no part of the panel holds the same digits.
        function place() {
            x = Math.random() * (fallback.width - width);
            y = Math.random() * (fallback.height - height);
        }
    }

    Timer {
        property int ticks: 0
        interval: 1000
        repeat: true
        running: fallback.visible
        triggeredOnStart: true
        onTriggered: {
            clock.text = Qt.formatTime(new Date(), "hh:mm");
            if (ticks++ % 60 === 0) clock.place();
        }
    }

    Component.onCompleted: {
        var component = Qt.createComponent("glasshouse-saver.qml");
        if (component.status === Component.Ready) saver = component.createObject(null);
        if (!saver) {
            console.log("screensaver: glasshouse-saver.qml did not load: " + component.errorString());
            fallback.visible = true;
        }
    }
}
