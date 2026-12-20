import QtQuick 2.2

Loader {
    source: "preview/qml/main.qml"
    onStatusChanged: if (status === Loader.Error) Qt.quit()

    // Close even if the Glasshouse server stops with the preview on screen.
    Timer {
        running: true
        interval: 40000
        onTriggered: Qt.quit()
    }
}
