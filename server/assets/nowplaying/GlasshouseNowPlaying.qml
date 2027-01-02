import QtQuick 2.0

/*
 * Glasshouse's Now playing card: put over whichever QML screen saver is
 * staged while it is on (lib/screensavers, lib/nowplaying). It asks the
 * server every few seconds and shows a song that has just started in the
 * bottom right corner, fading in, standing for the seconds chosen and
 * fading out. It takes no keys and draws nothing in between.
 *
 * Sized from the screen saver's own size, 1920 wide being the design.
 */
Item {
    id: np
    property string feed: ""
    property real s: width > 0 ? width / 1920 : 1
    property int shownId: -1
    property int holdMs: 6000
    property real progress: 0
    property real progressTo: 0
    property bool hasCover: false
    // A song is seen first: one already playing as the screen saver starts is not news.
    property bool primed: false

    function coverUrl(id) {
        var at = feed.indexOf("?");
        var base = at === -1 ? feed : feed.slice(0, at);
        var query = at === -1 ? "" : feed.slice(at + 1);
        return base + "/cover?id=" + id + (query ? "&" + query : "");
    }

    function ask() {
        if (!feed) return;
        var x = new XMLHttpRequest();
        x.onreadystatechange = function () {
            if (x.readyState !== 4 || x.status !== 200) return;
            var r;
            try { r = JSON.parse(x.responseText); } catch (e) { return; }
            if (!r || !r.enabled) { poll.interval = 30000; return; }
            poll.interval = 2500;
            if (typeof r.seconds === "number") np.holdMs = r.seconds * 1000;
            var it = r.item;
            if (!np.primed) { np.primed = true; if (it) np.shownId = it.id; return; }
            if (!it || it.id === np.shownId || it.age > 10000) return;
            np.shownId = it.id;
            var blue = r.surfaceTone === "blue-grey";
            card.color = r.surfaceTone === "black" ? "#000000" :
                r.transparent ? (blue ? "#d10c121b" : "#d1111214") : (blue ? "#101923" : "#191a1d");
            show(it);
        };
        x.open("GET", feed);
        x.send();
    }

    function show(it) {
        title.text = it.title;
        artist.text = it.artist || it.album || "";
        where.text = it.where || "";
        np.hasCover = !!it.cover;
        art.source = it.cover ? coverUrl(it.id) : "";
        if (it.duration > 0) {
            np.progress = Math.min(1, it.position / it.duration);
            np.progressTo = Math.min(1, (it.position + np.holdMs / 1000 + 2) / it.duration);
        } else {
            np.progress = 0;
            np.progressTo = 0;
        }
        bar.visible = it.duration > 0;
        fade.stop();
        card.opacity = 0;
        card.lift = 22 * np.s;
        fade.start();
    }

    Timer { id: poll; interval: 2500; repeat: true; running: np.feed !== ""; triggeredOnStart: true; onTriggered: np.ask() }

    SequentialAnimation {
        id: fade
        ParallelAnimation {
            NumberAnimation { target: card; property: "opacity"; to: 1; duration: 900; easing.type: Easing.OutCubic }
            NumberAnimation { target: card; property: "lift"; to: 0; duration: 900; easing.type: Easing.OutCubic }
            NumberAnimation { target: np; property: "progress"; to: np.progressTo; duration: np.holdMs + 2300 }
        }
        PauseAnimation { duration: Math.max(0, np.holdMs - 900) }
        ParallelAnimation {
            NumberAnimation { target: card; property: "opacity"; to: 0; duration: 1400; easing.type: Easing.InOutQuad }
            NumberAnimation { target: card; property: "lift"; to: -8 * np.s; duration: 1400; easing.type: Easing.InQuad }
        }
    }

    Rectangle {
        id: card
        property real lift: 0
        opacity: 0
        visible: opacity > 0
        // As wide as the words need, between these, so they rarely wrap or cut.
        property real need: Math.max(where.implicitWidth, title.implicitWidth, artist.implicitWidth)
        width: Math.min(880 * np.s, Math.max(540 * np.s, need + words.x + 26 * np.s))
        height: 136 * np.s
        x: np.width - width - 65 * np.s
        y: np.height - height - 65 * np.s + lift
        radius: 19 * np.s
        color: "#191a1d"
        border.color: "#24ffffff"
        border.width: 1

        Image {
            id: art
            visible: np.hasCover && status === Image.Ready
            x: 18 * np.s
            anchors.verticalCenter: parent.verticalCenter
            width: 100 * np.s
            height: 100 * np.s
            sourceSize.width: 200
            sourceSize.height: 200
            fillMode: Image.PreserveAspectCrop
            asynchronous: true
            cache: false
        }

        Column {
            id: words
            x: np.hasCover ? 18 * np.s + 100 * np.s + 21 * np.s : 22 * np.s
            anchors.verticalCenter: parent.verticalCenter
            spacing: 3 * np.s
            width: card.width - x - 26 * np.s

            Text {
                id: where
                textFormat: Text.PlainText
                width: parent.width
                color: "#a9a9b1"
                font.pixelSize: 18 * np.s
                font.weight: Font.DemiBold
                elide: Text.ElideRight
                visible: text !== ""
            }
            Text {
                id: title
                textFormat: Text.PlainText
                width: parent.width
                color: "#f4f4f6"
                font.pixelSize: 26 * np.s
                font.weight: Font.DemiBold
                elide: Text.ElideRight
            }
            Text {
                id: artist
                textFormat: Text.PlainText
                width: parent.width
                color: "#c9c9cf"
                font.pixelSize: 21 * np.s
                elide: Text.ElideRight
                visible: text !== ""
            }
            Rectangle {
                id: bar
                width: parent.width
                height: Math.max(2, 3 * np.s)
                radius: height / 2
                color: "#1fffffff"
                Rectangle {
                    width: parent.width * np.progress
                    height: parent.height
                    radius: parent.radius
                    color: "#ece7df"
                }
            }
        }
    }
}
