/* Written by Glasshouse: the remote keys set on its Remote tab, read from the
 * configd value glasshouse.remoteKeys. First in com.webos.surfacemanager.keyFilters,
 * so a key set there never reaches LG's filters. */
var glasshouseKeyIds = {};
var glasshouseIptvPress = false;
var glasshouseCodes = {};
// What holding a key does, the code its short press is handed back to LG with, and the keys now down.
var glasshouseHoldIds = {};
var glasshouseHoldCodes = {};
var glasshouseHoldDown = {};
// Holds by the key a remote sends for a button held, and those now down.
var glasshouseHeldIds = {};
var glasshouseHeldDown = {};
// Glasshouse Home: the toast for Home until it is in place, and whether it is.
var glasshouseStarting = "";
var glasshouseHomeReady = false;
var glasshouseHoldingHome = false;
var glasshouseHoldOver = false;
var glasshouseMediaCodes = {"up":103,"down":108,"left":105,"right":106,"ok":28,"play":207,"pause":119,"stop":128,"rewind":168,"fastForward":208,"volumeUp":115,"volumeDown":114,"mute":113,"red":398,"green":399,"yellow":400,"blue":401};
var glasshouseMediaRepeats = {"up":true,"down":true,"left":true,"right":true,"volumeUp":true,"volumeDown":true};
// tvpower's state, and whether the Screen off key went down with the picture on.
var glasshousePowerState = "Active";
var glasshouseScreenOffArmed = false;
var glasshousePowerOffArmed = {};
var glasshouseBarPress = 0;
var glasshouseBrightnessStep = 10;
var glasshousePiccapBusy = false;
var glasshouseHomeAdjust = false;
var glasshouseInputBarPressCloses = false;
var glasshouseGuideApp = "";
var glasshouseChannelCodes = {};
var glasshousePiccapRun = 0;
var glasshouseVoiceCard = null;
var glasshouseVoicePress = 0;
var glasshouseVoiceLabels = {};
function glasshouseVoiceMake() {
    if (glasshouseVoiceCard) return glasshouseVoiceCard;
    try {
        var host = typeof views !== "undefined" && views && views.starfishVolume ? views.starfishVolume.parent : null;
        if (!host || typeof Qt === "undefined" || typeof Qt.createQmlObject !== "function") return null;
        var kids = host.children || [];
        for (var i = kids.length - 1; i >= 0; i--) {
            if (kids[i] && kids[i].objectName === "glasshouseVoiceCard") kids[i].destroy();
        }
        glasshouseVoiceCard = Qt.createQmlObject("import QtQuick 2.4\nItem {\n    id: card\n    objectName: \"glasshouseVoiceCard\"\n    anchors.fill: parent\n    enabled: false\n    property real s: width > 0 ? width / 1920 : 1\n    property string family: \"\\\"LG Smart UI\\\"\"\n    // listening, thinking, done or error.\n    property string mode: \"listening\"\n    property bool open: false\n    property real level: 0\n    property real phase: 0\n    property string heard: \"\"\n    property string reply: \"\"\n    property string labelListening: \"Listening\"\n    property string labelThinking: \"Thinking\"\n    property bool answered: mode === \"done\" || mode === \"error\"\n    property string status: mode === \"listening\" ? labelListening : mode === \"thinking\" ? labelThinking : \"\"\n    opacity: open ? 1 : 0\n    visible: opacity > 0\n    Behavior on opacity { NumberAnimation { duration: card.open ? 200 : 420; easing.type: Easing.OutCubic } }\n    // The level eases toward each one the server sends, about eight a second.\n    property real shown: 0\n    Behavior on shown { NumberAnimation { duration: 140; easing.type: Easing.OutQuad } }\n    onLevelChanged: shown = level\n    function listen(label) {\n        if (label) labelListening = label;\n        hide.stop();\n        heard = \"\"; reply = \"\"; level = 0; shown = 0;\n        mode = \"listening\";\n        open = true;\n    }\n    function update(v) {\n        if (!v || typeof v.state !== \"string\") return;\n        if (v.state === \"listening\" && !open) listen(\"\");\n        if (typeof v.heard === \"string\" && v.heard) heard = v.heard;\n        if (typeof v.reply === \"string\") reply = v.reply;\n        level = v.state === \"listening\" && typeof v.level === \"number\" ? v.level : 0;\n        mode = v.state;\n        open = true;\n        // Long enough to read: a few seconds, and more for a long answer, up to 20 s.\n        // With brief set (opt-in while TTS speaks the reply), dismiss after 2.5 s.\n        if (answered) {\n            hide.interval = (v.brief && mode === \"done\") ? 2500 : Math.min(20000, 3500 + 55 * reply.length + 20 * heard.length);\n            hide.restart();\n        } else hide.stop();\n    }\n    Timer { id: hide; onTriggered: card.open = false }\n    // A backstop: a card left listening or thinking with no word from the server goes.\n    Timer { interval: 25000; running: card.open && !card.answered; onTriggered: card.open = false }\n    Timer {\n        interval: 33; repeat: true\n        running: card.visible && !card.answered\n        onTriggered: card.phase += card.mode === \"thinking\" ? 0.11 : 0.28\n    }\n\n    // A shade from the top of the screen down, so the words read over any picture.\n    Rectangle {\n        anchors.left: parent.left\n        anchors.right: parent.right\n        anchors.top: parent.top\n        height: Math.min(card.height, words.y + words.height + 220 * card.s)\n        Behavior on height { NumberAnimation { duration: 320; easing.type: Easing.OutCubic } }\n        gradient: Gradient {\n            GradientStop { position: 0.0; color: \"#C8000000\" }\n            GradientStop { position: 0.55; color: \"#8C000000\" }\n            GradientStop { position: 1.0; color: \"#00000000\" }\n        }\n    }\n\n    // The capsule at the top: the badge, the bars while listening or thinking, and what it is doing.\n    Item {\n        id: pill\n        property real h: 84 * card.s\n        property real pad: 16 * card.s\n        // Not \"badge\": that is the id of the round badge below, which a binding here would find instead.\n        property real badgeSize: 52 * card.s\n        property real gap: 20 * card.s\n        property real barsWidth: card.answered ? 0 : 7 * 6 * card.s + 6 * 7 * card.s\n        property real labelWidth: card.answered ? 0 : statusText.implicitWidth\n        width: pad + badgeSize + (barsWidth > 0 ? gap + barsWidth : 0) + (labelWidth > 0 ? gap + labelWidth + 10 * card.s : 0) + pad\n        height: h\n        x: (card.width - width) / 2\n        y: (card.open ? 56 : 18) * card.s\n        scale: card.open ? 1 : 0.92\n        Behavior on width { NumberAnimation { duration: 300; easing.type: Easing.OutCubic } }\n        Behavior on y { NumberAnimation { duration: card.open ? 360 : 420; easing.type: Easing.OutBack; easing.overshoot: card.open ? 1.4 : 0 } }\n        Behavior on scale { NumberAnimation { duration: 300; easing.type: Easing.OutCubic } }\n        Rectangle {\n            anchors.fill: parent\n            radius: height / 2\n            color: \"#F0222224\"\n            border.width: Math.max(1, card.s)\n            border.color: Qt.rgba(1, 1, 1, 0.08)\n            antialiasing: true\n        }\n        Item {\n            id: badge\n            width: pill.badgeSize\n            height: pill.badgeSize\n            x: pill.pad\n            y: (pill.h - height) / 2\n            Rectangle {\n                id: halo\n                anchors.centerIn: parent\n                width: parent.width\n                height: parent.height\n                radius: width / 2\n                color: \"#18BCF2\"\n                antialiasing: true\n                property real breath: 0\n                visible: card.mode === \"listening\"\n                scale: 1.08 + breath * 0.22 + card.shown * 0.45\n                opacity: (0.32 - breath * 0.18) * (0.6 + card.shown * 0.4)\n                SequentialAnimation on breath {\n                    running: halo.visible && card.visible\n                    loops: Animation.Infinite\n                    NumberAnimation { from: 0; to: 1; duration: 900; easing.type: Easing.InOutSine }\n                    NumberAnimation { from: 1; to: 0; duration: 900; easing.type: Easing.InOutSine }\n                }\n            }\n            Rectangle {\n                anchors.fill: parent\n                radius: width / 2\n                color: card.mode === \"error\" ? \"#4A4A4E\" : \"#18BCF2\"\n                antialiasing: true\n                Behavior on color { ColorAnimation { duration: 250 } }\n            }\n            Canvas {\n                id: glyph\n                anchors.fill: parent\n                property string kind: card.mode === \"done\" ? \"tick\" : card.mode === \"error\" ? \"alert\" : \"mic\"\n                property real draw: 1\n                onKindChanged: { draw = kind === \"tick\" ? 0 : 1; if (kind === \"tick\") tickIn.restart(); requestPaint(); }\n                onDrawChanged: requestPaint()\n                onWidthChanged: requestPaint()\n                NumberAnimation { id: tickIn; target: glyph; property: \"draw\"; from: 0; to: 1; duration: 360; easing.type: Easing.OutCubic }\n                onPaint: {\n                    var c = getContext(\"2d\"), w = width, u = w / 56;\n                    c.reset();\n                    c.strokeStyle = \"white\"; c.fillStyle = \"white\";\n                    c.lineCap = \"round\"; c.lineJoin = \"round\";\n                    if (kind === \"mic\") {\n                        c.lineWidth = 3.2 * u;\n                        c.beginPath();\n                        c.moveTo(23 * u, 17 * u); c.lineTo(23 * u, 27 * u);\n                        c.arc(28 * u, 27 * u, 5 * u, Math.PI, 0, true);\n                        c.lineTo(33 * u, 17 * u);\n                        c.arc(28 * u, 17 * u, 5 * u, 0, Math.PI, true);\n                        c.closePath(); c.fill();\n                        c.beginPath(); c.arc(28 * u, 26 * u, 10 * u, 0.15 * Math.PI, 0.85 * Math.PI, false); c.stroke();\n                        c.beginPath(); c.moveTo(28 * u, 36 * u); c.lineTo(28 * u, 41 * u); c.stroke();\n                    } else if (kind === \"tick\") {\n                        c.lineWidth = 4 * u;\n                        var len1 = Math.sqrt(98), len2 = Math.sqrt(421), d = draw * (len1 + len2);\n                        c.beginPath(); c.moveTo(18 * u, 29 * u);\n                        if (d <= len1) c.lineTo((18 + 7 * d / len1) * u, (29 + 7 * d / len1) * u);\n                        else {\n                            c.lineTo(25 * u, 36 * u);\n                            var f = (d - len1) / len2;\n                            c.lineTo((25 + 14 * f) * u, (36 - 15 * f) * u);\n                        }\n                        c.stroke();\n                    } else {\n                        c.lineWidth = 4.4 * u;\n                        c.beginPath(); c.moveTo(28 * u, 17 * u); c.lineTo(28 * u, 31 * u); c.stroke();\n                        c.beginPath(); c.arc(28 * u, 39 * u, 2.6 * u, 0, 2 * Math.PI, false); c.fill();\n                    }\n                }\n            }\n        }\n        Row {\n            id: bars\n            x: pill.pad + pill.badgeSize + pill.gap\n            y: (pill.h - height) / 2\n            height: 42 * card.s\n            spacing: 7 * card.s\n            opacity: card.answered ? 0 : 1\n            visible: opacity > 0\n            Behavior on opacity { NumberAnimation { duration: 180 } }\n            Repeater {\n                model: 7\n                Rectangle {\n                    property real shape: [0.55, 0.8, 0.95, 1, 0.95, 0.8, 0.55][index]\n                    property real wave: 0.5 + 0.5 * Math.sin(card.phase - index * 0.85)\n                    property real amount: card.mode === \"thinking\" ? 0.16 + 0.34 * wave\n                        : Math.min(1, 0.12 + card.shown * shape * (0.6 + 0.4 * wave))\n                    width: 6 * card.s\n                    height: Math.max(width, bars.height * amount)\n                    y: (bars.height - height) / 2\n                    radius: width / 2\n                    color: \"white\"\n                    opacity: card.mode === \"thinking\" ? 0.55 + 0.45 * wave : 0.95\n                    antialiasing: true\n                }\n            }\n        }\n        Text {\n            id: statusText\n            text: card.status\n            x: pill.pad + pill.badgeSize + pill.gap + pill.barsWidth + pill.gap\n            y: (pill.h - height) / 2\n            opacity: card.answered ? 0 : 1\n            Behavior on opacity { NumberAnimation { duration: 160 } }\n            font.family: card.family\n            font.pixelSize: 28 * card.s\n            font.weight: Font.Medium\n            color: \"white\"\n        }\n    }\n\n    // The words, below the capsule across most of the screen: what was heard in grey, then the answer.\n    Column {\n        id: words\n        width: Math.min(card.width - 320 * card.s, 1500 * card.s)\n        x: (card.width - width) / 2\n        y: pill.y + pill.h + 44 * card.s\n        spacing: 18 * card.s\n        opacity: card.open && (card.heard.length > 0 || card.answered) ? 1 : 0\n        Behavior on opacity { NumberAnimation { duration: 260 } }\n        Text {\n            id: heardText\n            width: parent.width\n            visible: card.heard.length > 0\n            text: \"\\u201C\" + card.heard + \"\\u201D\"\n            horizontalAlignment: Text.AlignHCenter\n            wrapMode: Text.WordWrap\n            maximumLineCount: 2\n            elide: Text.ElideRight\n            font.family: card.family\n            font.pixelSize: (card.answered ? 30 : 40) * card.s\n            Behavior on font.pixelSize { NumberAnimation { duration: 260; easing.type: Easing.OutCubic } }\n            color: card.answered ? \"#B4B4B8\" : \"white\"\n            Behavior on color { ColorAnimation { duration: 260 } }\n        }\n        Text {\n            id: replyText\n            width: parent.width\n            visible: card.answered && text.length > 0\n            text: card.reply\n            // One line centred under the capsule; a longer answer reads as a paragraph.\n            horizontalAlignment: lineCount > 1 ? Text.AlignLeft : Text.AlignHCenter\n            wrapMode: Text.WordWrap\n            lineHeight: 1.18\n            // As many lines as fit above the bottom of the screen.\n            maximumLineCount: Math.max(2, Math.floor((card.height - y - parent.y - 120 * card.s) / (font.pixelSize * 1.18 * 1.25)))\n            elide: Text.ElideRight\n            font.family: card.family\n            font.pixelSize: 40 * card.s\n            font.weight: Font.Medium\n            color: \"white\"\n        }\n    }\n}", host, "glasshouseVoiceCard") || null;
        if (glasshouseVoiceCard && glasshouseVoiceLabels.thinking) glasshouseVoiceCard.labelThinking = glasshouseVoiceLabels.thinking;
        if (glasshouseVoiceCard && glasshouseVoiceLabels.listening) glasshouseVoiceCard.labelListening = glasshouseVoiceLabels.listening;
    } catch (e) {
        glasshouseVoiceCard = null;
        console.warn("glasshouse keyfilter: " + e + "; no voice card");
    }
    return glasshouseVoiceCard;
}
function glasshouseVoicePost(body) {
    try {
        var x = new XMLHttpRequest();
        x.open("POST", "http://127.0.0.1:8931/api/havoice");
        x.setRequestHeader("Content-Type", "application/json");
        x.send(JSON.stringify(body));
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; Home Assistant voice not reached");
    }
}
function glasshouseVoiceKey(pressed, autoRepeat) {
    if (autoRepeat) return;
    if (pressed) {
        var card = glasshouseVoiceMake();
        if (card) card.listen(glasshouseVoiceLabels.listening || "");
        else if (true) {
            try { applicationManager.launch("com.tvweb.inputbar", JSON.stringify({ "glasshouse": "voice" })); } catch (e) {}
        }
        glasshouseVoicePost({ "press": ++glasshouseVoicePress });
    } else {
        glasshouseVoicePost({ "release": glasshouseVoicePress });
    }
}
function glasshouseVoiceChanged(payload) {
    try {
        var r = typeof payload === "string" ? JSON.parse(payload) : payload;
        var v = r && r.configs && r.configs["glasshouse.voice"];
        if (!v || typeof v !== "object") return;
        var age = Date.now() - (typeof v.at === "number" ? v.at : 0);
        if (age < 0 || age > 15000) return;
        var card = glasshouseVoiceMake();
        if (card) card.update(v);
    } catch (e) {}
}

var glasshouseCounter = null;
function glasshouseInputInFront() {
    try {
        if (glasshousePowerState !== "Active") return false;
        for (var i = 1; i <= 4; i++) if (global.isForegroundApp("com.webos.app.hdmi" + i) === true) return true;
    } catch (e) {}
    return false;
}
function glasshouseCounterSet(corner) {
    try {
        if (!corner) {
            if (glasshouseCounter) glasshouseCounter.destroy();
            glasshouseCounter = null;
        }
        var host = typeof views !== "undefined" && views && views.starfishVolume ? views.starfishVolume.parent : null;
        if (!host) return;
        if (!glasshouseCounter) {
            var kids = host.children || [];
            for (var i = kids.length - 1; i >= 0; i--) {
                if (kids[i] && kids[i].objectName === "glasshouseFrameCounter") kids[i].destroy();
            }
            if (!corner) return;
            glasshouseCounter = Qt.createQmlObject("import QtQuick 2.4\nItem {\n    id: counter\n    objectName: \"glasshouseFrameCounter\"\n    anchors.fill: parent\n    enabled: false\n    property real s: width > 0 ? width / 1920 : 1\n    property string corner: \"right\"\n    property string url: \"\"\n    // Whether an HDMI input is in front, asked of the filter.\n    property var inFront: null\n    property string rate: \"\"\n    property string unit: \"\"\n    property int moved: 0\n    property var asking: null\n    property int asks: 0\n    function nothing() { rate = \"\"; }\n    function tick() {\n        if (!inFront || !inFront()) {\n            if (asking) { asking.abort(); asking = null; }\n            return nothing();\n        }\n        // One request at a time; one unanswered for 5 ticks is given up.\n        if (asking && ++asks < 5) return;\n        if (asking) { asking.abort(); nothing(); }\n        asks = 0;\n        var x = new XMLHttpRequest();\n        asking = x;\n        x.onreadystatechange = function () {\n            if (x.readyState !== 4 || asking !== x) return;\n            asking = null;\n            var r = null;\n            try { r = JSON.parse(x.responseText); } catch (e) {}\n            if (!r || typeof r.rate !== \"number\" || r.rate <= 0) return nothing();\n            unit = r.vrr ? \"fps\" : \"Hz\";\n            rate = String(Math.round(r.rate));\n        };\n        x.open(\"GET\", url);\n        x.send();\n    }\n    Timer { interval: counter.rate !== \"\" ? 1000 : 5000; repeat: true; running: true; triggeredOnStart: true; onTriggered: counter.tick() }\n    Timer { interval: 60000; repeat: true; running: counter.rate !== \"\"; onTriggered: counter.moved = (counter.moved + 1) % 6 }\n    Rectangle {\n        visible: counter.rate !== \"\"\n        property real step: 2 * counter.s * (counter.moved < 4 ? counter.moved : 6 - counter.moved)\n        x: counter.corner === \"left\" ? 28 * counter.s + step : counter.width - width - 28 * counter.s - step\n        y: 24 * counter.s + step\n        width: words.width + 24 * counter.s\n        height: 42 * counter.s\n        radius: 10 * counter.s\n        color: \"#59000000\"\n        Row {\n            id: words\n            anchors.centerIn: parent\n            spacing: 6 * counter.s\n            Text {\n                id: digits\n                text: counter.rate\n                color: \"#B4B4B8\"\n                font.family: \"\\\"LG Smart UI\\\"\"\n                font.pixelSize: 28 * counter.s\n                font.weight: Font.Medium\n            }\n            Text {\n                anchors.baseline: digits.baseline\n                text: counter.unit\n                color: \"#8E8E93\"\n                font.family: \"\\\"LG Smart UI\\\"\"\n                font.pixelSize: 18 * counter.s\n            }\n        }\n    }\n}", host, "glasshouseFrameCounter");
            glasshouseCounter.url = "http://127.0.0.1:8931/api/game/counter";
            glasshouseCounter.inFront = glasshouseInputInFront;
        }
        glasshouseCounter.corner = corner;
    } catch (e) {
        glasshouseCounter = null;
        console.warn("glasshouse keyfilter: " + e + "; no frame rate on screen");
    }
}
var glasshouseBarSpinner = null;
function glasshouseBarSpinnerFront(id) {
    try {
        return !!(id && typeof global !== "undefined" && typeof global.isForegroundApp === "function" && global.isForegroundApp(id) === true);
    } catch (e) {
        return false;
    }
}
function glasshouseBarSpinnerShow(id) {
    try {
        if (!id || glasshouseBarSpinnerFront(id)) return;
        var host = typeof views !== "undefined" && views && views.starfishVolume ? views.starfishVolume.parent : null;
        if (!host) return;
        if (!glasshouseBarSpinner) {
            var kids = host.children || [];
            for (var i = kids.length - 1; i >= 0; i--) {
                if (kids[i] && kids[i].objectName === "glasshouseBarSpinner") kids[i].destroy();
            }
            glasshouseBarSpinner = Qt.createQmlObject("import QtQuick 2.4\nItem {\n    id: spinner\n    objectName: \"glasshouseBarSpinner\"\n    anchors.fill: parent\n    enabled: false\n    property real s: width > 0 ? width / 1920 : 1\n    property string target: \"\"\n    property string place: \"bottom\"\n    property bool armed: false\n    property bool shown: false\n    property var checkFront: null\n    function hide() {\n        armed = false;\n        shown = false;\n        target = \"\";\n        delayTimer.stop();\n        pollTimer.stop();\n        maxTimer.stop();\n    }\n    function arm(appId, where) {\n        target = appId;\n        place = where || \"bottom\";\n        armed = true;\n        shown = false;\n        delayTimer.restart();\n        pollTimer.restart();\n        maxTimer.restart();\n    }\n    Timer {\n        id: delayTimer\n        interval: 220\n        repeat: false\n        onTriggered: {\n            if (!spinner.armed) return;\n            if (spinner.checkFront && spinner.checkFront(spinner.target)) return spinner.hide();\n            spinner.shown = true;\n        }\n    }\n    Timer {\n        id: pollTimer\n        interval: 60\n        repeat: true\n        onTriggered: {\n            if (!spinner.armed) return spinner.hide();\n            if (spinner.checkFront && spinner.checkFront(spinner.target)) spinner.hide();\n        }\n    }\n    Timer {\n        id: maxTimer\n        interval: 12000\n        repeat: false\n        onTriggered: spinner.hide()\n    }\n    Rectangle {\n        visible: spinner.shown\n        width: 56 * spinner.s\n        height: 56 * spinner.s\n        radius: 28 * spinner.s\n        color: \"#CC181A1E\"\n        border.width: Math.max(1, 1.5 * spinner.s)\n        border.color: \"#38FFFFFF\"\n        x: spinner.place === \"right\" ? spinner.width - width - 72 * spinner.s : (spinner.width - width) / 2\n        y: spinner.place === \"right\" ? (spinner.height - height) / 2 : spinner.height - height - 120 * spinner.s\n        Canvas {\n            id: ring\n            anchors.centerIn: parent\n            width: 32 * spinner.s\n            height: 32 * spinner.s\n            onPaint: {\n                var ctx = getContext(\"2d\");\n                ctx.clearRect(0, 0, width, height);\n                var cx = width / 2, cy = height / 2, r = (width / 2) - 3 * spinner.s;\n                ctx.lineWidth = Math.max(2, 3 * spinner.s);\n                ctx.lineCap = \"round\";\n                ctx.strokeStyle = \"rgba(255,255,255,0.22)\";\n                ctx.beginPath();\n                ctx.arc(cx, cy, r, 0, Math.PI * 2);\n                ctx.stroke();\n                ctx.strokeStyle = \"#FFFFFF\";\n                ctx.beginPath();\n                ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI * 0.25);\n                ctx.stroke();\n            }\n            RotationAnimation on rotation {\n                from: 0; to: 360; duration: 850\n                loops: Animation.Infinite\n                running: spinner.shown\n            }\n        }\n    }\n}", host, "glasshouseBarSpinner");
            glasshouseBarSpinner.checkFront = glasshouseBarSpinnerFront;
        }
        glasshouseBarSpinner.arm(id, id === "com.tvweb.settingsbar" ? "right" : "bottom");
    } catch (e) {
        glasshouseBarSpinner = null;
    }
}

// Key code by name; a name this firmware lacks is left out.
function glasshouseKeyCodes() {
    var codes = {};
    try { codes["netflix"] = WebOS.Key_webOS_Netflix; } catch (e) {}
    try { codes["amazon"] = WebOS.Key_webOS_Amazon; } catch (e) {}
    try { codes["disneyplus"] = WebOS.Key_webOS_Disneyplus; } catch (e) {}
    try { codes["lgchannels"] = WebOS.Key_webOS_LGChannels; } catch (e) {}
    try { codes["rakutentv"] = WebOS.Key_webOS_RakutenTV; } catch (e) {}
    try { codes["movies"] = WebOS.Key_webOS_USP; } catch (e) {}
    try { codes["hulu"] = WebOS.Key_webOS_Hulu; } catch (e) {}
    try { codes["iplayer"] = WebOS.Key_webOS_IPlayer; } catch (e) {}
    try { codes["freeviewplay"] = WebOS.Key_webOS_FreeviewPlay; } catch (e) {}
    try { codes["slingtv"] = WebOS.Key_webOS_SlingTV; } catch (e) {}
    try { codes["globoplay"] = WebOS.Key_webOS_Globoplay; } catch (e) {}
    try { codes["shahid"] = WebOS.Key_webOS_Shahid; } catch (e) {}
    try { codes["ivi"] = WebOS.Key_webOS_IVI; } catch (e) {}
    try { codes["okko"] = WebOS.Key_webOS_Okko; } catch (e) {}
    try { codes["kinopoisk"] = WebOS.Key_webOS_Kinopoisk; } catch (e) {}
    try { codes["shop"] = WebOS.Key_webOS_Shop; } catch (e) {}
    try { codes["alexa"] = WebOS.Key_webOS_ALEXA; } catch (e) {}
    try { codes["googleassistant"] = WebOS.Key_webOS_GoogleVoice; } catch (e) {}
    try { codes["yandex"] = WebOS.Key_webOS_Yandex; } catch (e) {}
    try { codes["voice"] = WebOS.Key_webOS_Voice; } catch (e) {}
    try { codes["apps"] = WebOS.Key_webOS_Apps; } catch (e) {}
    try { codes["homehub"] = Qt.Key_Video; } catch (e) {}
    try { codes["multikey"] = WebOS.Key_webOS_Multikey; } catch (e) {}
    try { codes["screenremote"] = WebOS.Key_webOS_ScreenRemote; } catch (e) {}
    try { codes["teletext"] = WebOS.Key_webOS_Teletext; } catch (e) {}
    try { codes["textoption"] = WebOS.Key_webOS_TextOption; } catch (e) {}
    try { codes["livezoom"] = WebOS.Key_webOS_LiveZoom; } catch (e) {}
    try { codes["ad"] = WebOS.Key_webOS_AudioDescription; } catch (e) {}
    try { codes["programlist"] = WebOS.Key_webOS_ProgramList; } catch (e) {}
    try { codes["num1"] = Qt.Key_1; } catch (e) {}
    try { codes["num2"] = Qt.Key_2; } catch (e) {}
    try { codes["num3"] = Qt.Key_3; } catch (e) {}
    try { codes["num4"] = Qt.Key_4; } catch (e) {}
    try { codes["num5"] = Qt.Key_5; } catch (e) {}
    try { codes["num6"] = Qt.Key_6; } catch (e) {}
    try { codes["num7"] = Qt.Key_7; } catch (e) {}
    try { codes["num8"] = Qt.Key_8; } catch (e) {}
    try { codes["num9"] = Qt.Key_9; } catch (e) {}
    try { codes["num0"] = Qt.Key_0; } catch (e) {}
    try { codes["channelup"] = WebOS.Key_webOS_ChannelUp; } catch (e) {}
    try { codes["channeldown"] = WebOS.Key_webOS_ChannelDown; } catch (e) {}
    try { codes["recent"] = WebOS.Key_webOS_Recent; } catch (e) {}
    try { codes["guide"] = WebOS.Key_webOS_TVGuide; } catch (e) {}
    try { codes["input"] = WebOS.Key_webOS_InputSource; } catch (e) {}
    try { codes["settings"] = WebOS.Key_webOS_Settings; } catch (e) {}
    try { codes["livetv"] = WebOS.Key_webOS_InputTV; } catch (e) {}
    try { codes["search"] = Qt.Key_Search; } catch (e) {}
    try { codes["info"] = WebOS.Key_webOS_Info; } catch (e) {}
    try { codes["help"] = Qt.Key_Help; } catch (e) {}
    try { codes["red"] = WebOS.Key_webOS_Red; } catch (e) {}
    try { codes["green"] = WebOS.Key_webOS_Green; } catch (e) {}
    try { codes["yellow"] = WebOS.Key_webOS_Yellow; } catch (e) {}
    try { codes["blue"] = WebOS.Key_webOS_Blue; } catch (e) {}
    try { codes["kbdF1"] = Qt.Key_F1; } catch (e) {}
    try { codes["kbdF2"] = Qt.Key_F2; } catch (e) {}
    try { codes["kbdF3"] = Qt.Key_F3; } catch (e) {}
    try { codes["kbdF4"] = Qt.Key_F4; } catch (e) {}
    try { codes["kbdF5"] = Qt.Key_F5; } catch (e) {}
    try { codes["kbdF6"] = Qt.Key_F6; } catch (e) {}
    try { codes["kbdF7"] = Qt.Key_F7; } catch (e) {}
    try { codes["kbdF8"] = Qt.Key_F8; } catch (e) {}
    try { codes["kbdF9"] = Qt.Key_F9; } catch (e) {}
    try { codes["kbdF10"] = Qt.Key_F10; } catch (e) {}
    try { codes["kbdF11"] = Qt.Key_F11; } catch (e) {}
    try { codes["kbdF12"] = Qt.Key_F12; } catch (e) {}
    return codes;
}

// The key a remote sends in place of a button held, by the button's name.
function glasshouseHeldCodes() {
    var codes = {};
    try { codes["guide"] = WebOS.Key_webOS_ProgramList; } catch (e) {}
    try { codes["input"] = Qt.Key_Video; } catch (e) {}
    try { codes["settings"] = Qt.Key_Option; } catch (e) {}
    return codes;
}

function glasshouseKeysChanged(payload) {
    try {
        var r = typeof payload === "string" ? JSON.parse(payload) : payload;
        var value = (r && r.configs && r.configs["glasshouse.remoteKeys"]) || {};
        var set = value.keys || {};
        var codes = glasshouseKeyCodes(), ids = {};
        for (var name in set) {
            if (set.hasOwnProperty(name) && codes[name] !== undefined && typeof set[name] === "string") ids[codes[name]] = set[name];
        }
        // Home, only while Glasshouse Home sets it.
        if (typeof value.home === "string" && value.home) ids[Qt.Key_Super_L] = value.home;
        var holds = value.holds || {}, backs = value.holdCodes || {}, holdIds = {}, holdCodes = {};
        for (var held in holds) {
            if (!holds.hasOwnProperty(held) || codes[held] === undefined || typeof holds[held] !== "string") continue;
            holdIds[codes[held]] = holds[held];
            if (typeof backs[held] === "number") holdCodes[codes[held]] = backs[held];
        }
        // A key set to something itself, press or hold, keeps that.
        var sends = glasshouseHeldCodes(), heldIds = {};
        for (var button in sends) {
            var sent = sends[button];
            if (sent === undefined || !holdIds.hasOwnProperty(codes[button])) continue;
            if (!ids.hasOwnProperty(sent) && !holdIds.hasOwnProperty(sent)) heldIds[sent] = holdIds[codes[button]];
        }
        // A remote that sends a button's own key when held, and the other when pressed.
        var swapped = value.swapped || [];
        for (var i = 0; i < swapped.length; i++) {
            var own = codes[swapped[i]], pressSends = sends[swapped[i]];
            if (own === undefined || pressSends === undefined) continue;
            delete heldIds[pressSends];
            // With the press set and no hold, the hold is None: LG gets neither.
            if (holdIds.hasOwnProperty(own)) heldIds[own] = holdIds[own];
            else if (ids.hasOwnProperty(own)) heldIds[own] = "";
            if (ids.hasOwnProperty(own)) ids[pressSends] = ids[own];
            delete holdIds[own];
            delete holdCodes[own];
            delete ids[own];
        }
        glasshouseHeldIds = heldIds;
        glasshouseHoldIds = holdIds;
        glasshouseHoldCodes = holdCodes;
        glasshouseKeyIds = ids;
        glasshouseCodes = codes;
        glasshouseHomeAdjust = value.homeAdjust === true;
        glasshouseHomeBar = value.homeBar === true;
        glasshouseHomeTv = value.homeTv === true;
        glasshouseInputBarPressCloses = value.inputBarPressCloses === true;
        glasshouseGuideApp = typeof value.guideApp === "string" ? value.guideApp : "";
        glasshouseChannelCodes = {};
        if (codes.channelup !== undefined) glasshouseChannelCodes[codes.channelup] = true;
        if (codes.channeldown !== undefined) glasshouseChannelCodes[codes.channeldown] = true;
        glasshousePowerOffArmed = {};
        glasshouseStarting = typeof value.starting === "string" ? value.starting : "";
        glasshouseOsd = value.osd === true;
        glasshouseOsdStyle = value.osdStyle === "horizontal" || value.osdStyle === "vertical" ? value.osdStyle : "lg";
        glasshouseSpeaker = value.speakerBar === true;
        glasshouseVolumeStyle = value.volumeStyle === "dial" || value.volumeStyle === "slim" ? value.volumeStyle : "lg";
        glasshouseVolumeDim = value.volumeHdrDim !== false;
        glasshouseBlueGrey = value.blueGrey === true;
        glasshouseBlack = value.black === true;
        if (!glasshouseSpeaker) glasshouseSpeakerClear();
        else if (glasshouseSpeakerLast) glasshouseSpeakerApply(glasshouseSpeakerLast);
        if (glasshouseOsd || glasshouseSpeakerLevel >= 0 || glasshouseVolumeStyle !== "lg") glasshouseVolumeSync(glasshouseCompositorBar());
        else glasshouseDropBar();
        glasshouseVoiceLabels = value.voiceLabels && typeof value.voiceLabels === "object" ? value.voiceLabels : {};
        if (glasshouseVoiceCard && glasshouseVoiceLabels.thinking) glasshouseVoiceCard.labelThinking = glasshouseVoiceLabels.thinking;
        glasshouseCounterSet(value.frameCounter === "left" || value.frameCounter === "right" ? value.frameCounter : "");
        glasshouseBrightnessServer = value.serverHolds === true;
        glasshouseBrightnessStep = typeof value.brightnessStep === "number" && value.brightnessStep >= 1 ? value.brightnessStep : 10;
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; keys left as they were");
    }
}

function glasshouseInputBarParams() { return glasshouseInputBarPressCloses ? JSON.stringify({ "pressCloses": true, "press": ++glasshouseBarPress }) : "{}"; }
function glasshouseBarInFront() {
    try {
        return typeof global !== "undefined" && typeof global.isForegroundApp === "function" &&
            typeof global.sendKeyToFocusWindow === "function" && global.isForegroundApp("com.tvweb.inputbar") === true;
    } catch (e) {
        return false;
    }
}

function glasshouseHomeInFront(id) {
    try {
        return typeof global !== "undefined" && typeof global.isForegroundApp === "function" &&
            global.isForegroundApp(id || glasshouseKeyIds[Qt.Key_Super_L] || "com.webos.app.home") === true;
    } catch (e) {
        return false;
    }
}

var glasshouseBrightnessBusy = false;
var glasshouseBrightnessHeld = 0;
var glasshouseBrightnessSteps = 0;
var glasshouseBrightnessRun = 0;
var glasshouseBrightnessPress = 0;
var glasshouseBrightnessPending = [];
var glasshouseBrightnessLevel = -1;
var glasshouseBrightnessServer = false;
var glasshouseOsd = false;
var glasshouseOsdStyle = "lg";
var glasshouseOsdPress = 0;
var glasshouseOsdBar = null;
var glasshouseSpeakerLevel = -1;
var glasshouseSpeaker = false;
var glasshouseSpeakerLast = null;
var glasshouseVolumeStyle = "lg";
var glasshouseVolumeDim = true;
var glasshouseBlueGrey = false;
var glasshouseBlack = false;
var glasshouseHdr = false;
function glasshouseCompositorBar() {
    if (glasshouseOsdBar !== null) return glasshouseOsdBar;
    glasshouseOsdBar = false;
    try {
        var host = typeof views !== "undefined" && views && views.starfishVolume ? views.starfishVolume.parent : null;
        if (!host || typeof Qt === "undefined" || typeof Qt.createQmlObject !== "function") return false;
        var kids = host.children || [];
        for (var i = kids.length - 1; i >= 0; i--) {
            if (kids[i] && kids[i].objectName === "glasshouseBrightnessBar") kids[i].destroy();
        }
        glasshouseOsdBar = Qt.createQmlObject("import QtQuick 2.4\nimport QtGraphicalEffects 1.0\nItem {\n    id: bar\n    objectName: \"glasshouseBrightnessBar\"\n    anchors.fill: parent\n    enabled: false\n    opacity: 0\n    visible: opacity > 0\n    // The screen in units of 1920 x 1080, as LG scales its own views.\n    property real s: width > 0 ? width / 1920 : 1\n    // LG's imagePath: its 4k and qhd pictures at exactly 2 and 4/3, the 1080p ones otherwise.\n    property string img: \"file:///usr/lib/qml/WebOSCompositor/images/\" + (Math.abs(s - 2) < 0.000001 ? \"4k/\" : Math.abs(s - 4 / 3) < 0.000001 ? \"qhd/\" : \"\")\n    property int level: 0\n    // lg: LG's own pictures; lgdrawn: the same layout drawn; h and v: the pill, low on the screen and upright at the right edge;\n    // dial: a ring at the right edge; slim: a thin bar low on the screen.\n    property string mode: \"lg\"\n    property string digits: String(level)\n    property var digitWidths: [51, 39, 48, 49, 50, 48, 51, 45, 51, 51]\n    property var iconMargins: [18, 81, 131, 171]\n    property string family: \"\\\"LG Smart UI\\\",\\\"LG Smart UI Dingbat\\\"\"\n    // LG's volume bar and mute icon (StarfishVolume, StarfishVolumeMute), set by the filter.\n    property Item volumeBar: null\n    property Item volumeMute: null\n    // brightness: a Brightness key's level, with the sun; volume: an external speaker's level, pushed from outside, with LG's speaker.\n    property string kind: \"brightness\"\n    // The external speaker's last level pushed (-1: none) and its style. LG's volume bar (not its\n    // view, which has no such property) is exterior while the sound goes out over ARC or optical.\n    property int speakerLevel: -1\n    property string speakerStyle: \"lg\"\n    property bool speakerMuted: false\n    // The volume shown is muted: the speaker is crossed, and the fill and number are fainter.\n    property bool muted: false\n    property real mutedFade: muted ? 0.4 : 1\n    property bool speakerOwns: speakerLevel >= 0 && volumeBar !== null && volumeBar.exterior === true\n    // The TV's own volume: \"lg\" leaves LG's bar alone, \"dial\" or \"slim\" take its place while it shows a level.\n    // audio is LG's audio service (LS.audioService), set by the filter where the compositor has it.\n    property string volumeStyle: \"lg\"\n    property var audio: null\n    // Use LG's live badge flag, which includes the output and region checks.\n    property bool showOrchestra: kind === \"volume\" && (mode === \"dial\" || mode === \"slim\") &&\n                                 volumeBar !== null && volumeBar.harmony === true && lgBarShowsLevel()\n    // Whether this item stands in for LG's bar now, showing the TV's own volume.\n    property bool tvOwns: false\n    // The level that fills the track: 100, or LG's maximum for the TV's own volume.\n    property real full: 100\n    property real fill: full > 0 ? Math.max(0, Math.min(1, level / full)) : 0\n    // HDR: written by the server while the picture is HDR; hdrDim: the setting. Glasshouse's\n    // own volume looks are then drawn darker, as white is far brighter in HDR.\n    property bool hdr: false\n    property bool hdrDim: true\n    property real tone: kind === \"volume\" && hdr && hdrDim ? 0.6 : 1\n    // The Colour setting of the Appearance tab: the pill, dial and slim bar are drawn on this. The\n    // blue-grey is the middle of the bars' gradient (inputbar-app's #2a3540 to #0c121b), as the graphite is.\n    property bool blueGrey: false\n    property bool black: false\n    property color face: black ? \"#000000\" : blueGrey ? \"#F01B242E\" : \"#F0222224\"\n    property color ink: Qt.rgba(tone, tone, tone, 1)\n    property color faint: Qt.rgba(tone, tone, tone, 0.22)\n    // Whether every picture of LG's bar loaded from this TV.\n    property bool ready: trackImage.status === Image.Ready && fillImage.status === Image.Ready && capTop.status === Image.Ready &&\n                         capBottom.status === Image.Ready && arrowUp.status === Image.Ready && arrowDown.status === Image.Ready\n    // LG's pictures are used where they all loaded and the compositor's volume view is LG's: that is where this layout comes from.\n    property bool nativeLook: ready && volumeBar !== null\n    // The pill low on the screen does not meet LG's volume bar; the other looks are at its place.\n    property bool rightEdge: mode !== \"h\" && mode !== \"slim\"\n    function show(value, style, which, max, isMuted) {\n        mode = style === \"horizontal\" ? \"h\" : style === \"vertical\" ? \"v\" : style === \"dial\" ? \"dial\" : style === \"slim\" ? \"slim\" : (nativeLook ? \"lg\" : \"lgdrawn\");\n        kind = which === \"volume\" || which === \"tv\" ? \"volume\" : \"brightness\";\n        muted = isMuted === true;\n        full = typeof max === \"number\" && max > 0 ? max : 100;\n        level = Math.max(0, Math.min(full, Math.round(value)));\n        if (which !== \"tv\") tvOwns = false;\n        fade.stop();\n        opacity = 1;\n        hold.restart();\n        // A speaker's first level comes with LG's bar already open for the key: hidden as it is on the next one.\n        if (which === \"volume\" && speakerOwns && lgOpen) hideLg(true);\n        if (rightEdge && volumeBar && volumeBar.isOpen && !lgHidden) volumeBar.closeView();\n        return true;\n    }\n    function hide() { hold.stop(); fade.start(); }\n    // Drawn over LG's volume view: fading both at once would leave the track at\n    // three quarters for a moment, so this one stays until LG's has faded in\n    // underneath (opened), then fades out over it. Restarting hold on opening\n    // keeps it from sticking on screen if opened never arrives.\n    function giveWay(done) {\n        if (tvOwns) { endTv(); return; }\n        if (!rightEdge || opacity <= 0) return;\n        if (done) { hold.stop(); fade.start(); }\n        else hold.restart();\n    }\n    // Over ARC LG's volume bar shows only the level the speaker first reported, so while a\n    // speaker level has been pushed this one takes its place. LG opens its bar again on every\n    // volume update, so closing it only races it: it is shrunk to nothing as it opens, and put\n    // back as it closes. Its open animation fades its content's opacity back to 1, so opacity\n    // would not hold; nothing of LG's sets its scale.\n    property bool lgHidden: false\n    property bool lgOpen: false\n    property real lgScale: 1\n    function hideLg(hide) {\n        if (!volumeBar || hide === lgHidden) return;\n        if (hide) { lgScale = volumeBar.scale; volumeBar.scale = 0; }\n        else volumeBar.scale = lgScale;\n        lgHidden = hide;\n    }\n    function lgVolume(done) {\n        if (speakerOwns) { if (!done) { hideLg(true); show(speakerLevel, speakerStyle, \"volume\", 100, speakerMuted); } return; }\n        if (tvLevelShown()) { if (!done) showTv(); return; }\n        giveWay(done);\n    }\n    // LG's bar shows a level: not muted, not \"not controllable\", not a speaker whose level the TV does not follow.\n    function tvLevelShown() {\n        return volumeStyle !== \"lg\" && audio !== null && volumeBar !== null && lgBarShowsLevel() &&\n            audio.muted !== true && audio.disabled !== true && typeof audio.volume === \"number\" && audio.volume >= 0;\n    }\n    // webOS 5 (a CX, 5.6.2) has volumeBarVisible on its inner indicator only, as not\n    // muted, not disabled, not exterior and not the partial view: the same test here.\n    function lgBarShowsLevel() {\n        if (volumeBar.volumeBarVisible !== undefined) return volumeBar.volumeBarVisible === true;\n        return volumeBar.exterior !== true && volumeBar.partialViewState !== true;\n    }\n    // In LG's bar's place while it is open: LG's view keeps its own timing, and this one follows its close.\n    function showTv() {\n        hideLg(true);\n        tvOwns = true;\n        show(audio.volume, volumeStyle, \"tv\", audio.volumeMax);\n    }\n    function tvChanged() {\n        if (!tvOwns) return;\n        if (!tvLevelShown()) { endTv(); return; }\n        full = audio.volumeMax > 0 ? audio.volumeMax : 100;\n        level = Math.max(0, Math.min(full, Math.round(audio.volume)));\n        hold.restart();\n    }\n    // LG's bar closed, or turned to its mute or \"not controllable\" icon: it is given back.\n    function endTv() {\n        if (!tvOwns) return;\n        tvOwns = false;\n        hideLg(false);\n        hold.stop();\n        fade.start();\n    }\n    Connections { target: bar.volumeBar; ignoreUnknownSignals: true; onOpening: { bar.lgOpen = true; bar.lgVolume(false); } onOpened: bar.lgVolume(true); onClosed: { bar.lgOpen = false; bar.hideLg(false); bar.endTv(); } }\n    Connections { target: bar.audio; ignoreUnknownSignals: true; onVolumeChanged: bar.tvChanged(); onMutedChanged: bar.tvChanged(); onDisabledChanged: bar.tvChanged(); onVolumeMaxChanged: bar.tvChanged() }\n    Connections { target: bar.volumeMute; ignoreUnknownSignals: true; onOpening: bar.giveWay(false); onOpened: bar.giveWay(true) }\n    // For the TV's own volume LG's bar closing ends it; the hold is only a backstop should closed not come.\n    Timer { id: hold; interval: bar.tvOwns ? 4000 : bar.mode === \"h\" || bar.mode === \"v\" ? 1600 : 1500; onTriggered: { if (bar.tvOwns) bar.endTv(); else fade.start(); } }\n    NumberAnimation { id: fade; target: bar; property: \"opacity\"; to: 0; duration: 150 }\n    Text { id: widest; visible: false; text: \"000\"; font.family: bar.family; font.pixelSize: 36 * bar.s; font.weight: Font.Medium }\n\n    // LG's layout: the track at the right edge with + above and - below, the sun and the number to its left.\n    Item {\n        id: indicator\n        anchors.fill: parent\n        visible: bar.mode === \"lg\" || bar.mode === \"lgdrawn\"\n        // The box of LG's track picture: 36 x 570, the tube 18 x 552 in the middle of it.\n        Item {\n            id: track\n            width: 36 * bar.s\n            height: 570 * bar.s\n            anchors.right: parent.right\n            anchors.rightMargin: 51 * bar.s\n            anchors.verticalCenter: parent.verticalCenter\n            Image { id: trackImage; anchors.fill: parent; source: bar.img + \"vol_bar_bg.png\"; visible: bar.mode === \"lg\" }\n            Image {\n                id: capTop\n                source: bar.img + \"vol_gage_top.png\"\n                anchors.top: parent.top\n                anchors.topMargin: 8 * bar.s\n                anchors.horizontalCenter: parent.horizontalCenter\n                visible: bar.mode === \"lg\" && bar.level >= 100\n                opacity: bar.mutedFade\n            }\n            Image {\n                id: fillImage\n                source: bar.img + \"vol_gage.png\"\n                fillMode: Image.Stretch\n                height: Math.max(0, Math.min(534 * bar.s, (bar.level - 1) * 534 * bar.s / 98))\n                anchors.bottom: capBottom.top\n                anchors.horizontalCenter: parent.horizontalCenter\n                visible: bar.mode === \"lg\" && bar.level > 1\n                opacity: bar.mutedFade\n            }\n            Image {\n                id: capBottom\n                source: bar.img + \"vol_gage_bottom.png\"\n                anchors.bottom: parent.bottom\n                anchors.bottomMargin: 10 * bar.s\n                anchors.horizontalCenter: parent.horizontalCenter\n                visible: bar.mode === \"lg\" && bar.level > 0\n                opacity: bar.mutedFade\n            }\n            Rectangle {\n                id: tube\n                visible: bar.mode === \"lgdrawn\"\n                anchors.centerIn: parent\n                width: 18 * bar.s\n                height: 552 * bar.s\n                radius: 9 * bar.s\n                color: Qt.rgba(55 / 255, 58 / 255, 65 / 255, 0.66)\n                border.width: Math.max(1, bar.s)\n                border.color: \"#e5e9eb\"\n                antialiasing: true\n            }\n            Rectangle {\n                visible: bar.mode === \"lgdrawn\" && bar.level > 0\n                opacity: bar.mutedFade\n                width: 18 * bar.s\n                height: Math.max(18 * bar.s, Math.round(bar.level * 547 / 100 * bar.s))\n                radius: 9 * bar.s\n                color: \"#e4e7e6\"\n                anchors.bottom: tube.bottom\n                anchors.bottomMargin: 3 * bar.s\n                anchors.horizontalCenter: tube.horizontalCenter\n                antialiasing: true\n            }\n        }\n        Image { id: arrowUp; source: bar.img + \"vol_up.png\"; visible: bar.mode === \"lg\"; anchors.horizontalCenter: track.horizontalCenter; anchors.bottom: track.top; anchors.bottomMargin: -3 * bar.s }\n        Image { id: arrowDown; source: bar.img + \"vol_dn.png\"; visible: bar.mode === \"lg\"; anchors.horizontalCenter: track.horizontalCenter; anchors.top: track.bottom; anchors.topMargin: -4 * bar.s }\n        // The + and - of the drawn look: 17 long and 3.8 thick in a 24 box, 10 above the tube and 9 below it.\n        Item {\n            visible: bar.mode === \"lgdrawn\"\n            width: 24 * bar.s\n            height: width\n            anchors.horizontalCenter: track.horizontalCenter\n            anchors.bottom: track.top\n            anchors.bottomMargin: 1 * bar.s\n            Rectangle { anchors.centerIn: parent; width: 17 * bar.s; height: 3.8 * bar.s; radius: height / 2; color: \"#e5e9eb\"; antialiasing: true }\n            Rectangle { anchors.centerIn: parent; width: 3.8 * bar.s; height: 17 * bar.s; radius: width / 2; color: \"#e5e9eb\"; antialiasing: true }\n        }\n        Item {\n            visible: bar.mode === \"lgdrawn\"\n            width: 24 * bar.s\n            height: width\n            anchors.horizontalCenter: track.horizontalCenter\n            anchors.top: track.bottom\n            Rectangle { anchors.centerIn: parent; width: 17 * bar.s; height: 3.8 * bar.s; radius: height / 2; color: \"#e5e9eb\"; antialiasing: true }\n        }\n        // A thin sun about as big as LG's speaker: 38 across, 3 wide strokes.\n        Item {\n            id: sun\n            width: 72 * bar.s\n            height: width\n            anchors.verticalCenter: parent.verticalCenter\n            anchors.right: track.left\n            anchors.rightMargin: bar.iconMargins[bar.digits.length] * bar.s\n            layer.enabled: true\n            layer.effect: DropShadow { transparentBorder: true; verticalOffset: Math.ceil(2.5 * bar.s); color: \"#b3000000\"; radius: 8; samples: 17 }\n            Image { id: speakerImage; anchors.centerIn: parent; source: bar.img + \"ic_speaker.png\"; visible: bar.kind === \"volume\" && !bar.muted && status === Image.Ready }\n            // Where this webOS has no ic_speaker.png, and while muted.\n            Canvas {\n                anchors.centerIn: parent\n                width: 38 * bar.s\n                height: width\n                visible: bar.kind === \"volume\" && (bar.muted || speakerImage.status !== Image.Ready)\n                property color ink: \"#E6E5E5\"\n                property bool crossed: bar.muted\n                onInkChanged: requestPaint()\n                onCrossedChanged: requestPaint()\n                onWidthChanged: requestPaint()\n                onPaint: {\n                    var c = getContext(\"2d\"), u = width / 38;\n                    c.reset();\n                    c.fillStyle = ink;\n                    c.beginPath(); c.moveTo(4 * u, 14 * u); c.lineTo(11 * u, 14 * u); c.lineTo(20 * u, 6 * u);\n                    c.lineTo(20 * u, 32 * u); c.lineTo(11 * u, 24 * u); c.lineTo(4 * u, 24 * u); c.closePath(); c.fill();\n                    c.strokeStyle = ink; c.lineWidth = 3 * u; c.lineCap = \"round\";\n                    if (crossed) {\n                        c.beginPath(); c.moveTo(25 * u, 14 * u); c.lineTo(35 * u, 24 * u); c.moveTo(35 * u, 14 * u); c.lineTo(25 * u, 24 * u); c.stroke();\n                        return;\n                    }\n                    c.beginPath(); c.arc(21 * u, 19 * u, 7 * u, -Math.PI / 4, Math.PI / 4); c.stroke();\n                    c.beginPath(); c.arc(21 * u, 19 * u, 13 * u, -Math.PI / 4, Math.PI / 4); c.stroke();\n                }\n            }\n            Rectangle {\n                visible: bar.kind === \"brightness\"\n                anchors.centerIn: parent\n                width: 17 * bar.s\n                height: width\n                radius: width / 2\n                color: \"transparent\"\n                border.width: 3 * bar.s\n                border.color: \"#E6E5E5\"\n                antialiasing: true\n            }\n            // Four bars through the middle, each a ray on either side of the ring.\n            Repeater {\n                model: bar.kind === \"brightness\" ? 4 : 0\n                Item {\n                    anchors.centerIn: parent\n                    width: 38 * bar.s\n                    height: 3 * bar.s\n                    rotation: index * 45\n                    Rectangle { x: 0; width: 7 * bar.s; height: parent.height; radius: height / 2; color: \"#E6E5E5\"; antialiasing: true }\n                    Rectangle { x: parent.width - width; width: 7 * bar.s; height: parent.height; radius: height / 2; color: \"#E6E5E5\"; antialiasing: true }\n                }\n            }\n        }\n        Row {\n            opacity: bar.mutedFade\n            anchors.left: sun.right\n            anchors.verticalCenter: parent.verticalCenter\n            Repeater {\n                model: bar.digits.length\n                Text {\n                    text: bar.digits.charAt(index)\n                    width: bar.digitWidths[Number(text)] * bar.s\n                    horizontalAlignment: Text.AlignHCenter\n                    font.family: bar.family\n                    font.pixelSize: 85 * bar.s\n                    color: \"#E6E5E5\"\n                    layer.enabled: true\n                    layer.effect: DropShadow { transparentBorder: true; verticalOffset: Math.ceil(2.5 * bar.s); color: \"#b3000000\"; radius: 8; samples: 17 }\n                }\n            }\n        }\n    }\n\n    // The pill: 80 across, padded 32, the sun, a track of 460 and the number in 3 digits' room; low on the screen (h) or upright at the right edge (v).\n    Item {\n        id: pill\n        visible: bar.mode === \"h\" || bar.mode === \"v\"\n        property bool horizontal: bar.mode === \"h\"\n        property real pad: 32 * bar.s\n        property real ico: 38 * bar.s\n        property real gap: 24 * bar.s\n        property real len: 460 * bar.s\n        property real thick: 11 * bar.s\n        property real after: pad + ico + gap + len + gap\n        width: horizontal ? after + widest.implicitWidth + pad : 80 * bar.s\n        height: horizontal ? 80 * bar.s : after + widest.implicitHeight + pad\n        x: horizontal ? (bar.width - width) / 2 : bar.width - width - 60 * bar.s\n        y: horizontal ? bar.height - height - 80 * bar.s : (bar.height - height) / 2\n        Rectangle { anchors.fill: parent; radius: 40 * bar.s; color: bar.face }\n        Item {\n            width: pill.ico\n            height: width\n            x: pill.horizontal ? pill.pad : (pill.width - width) / 2\n            y: pill.horizontal ? (pill.height - height) / 2 : pill.pad\n            property real u: width / 48\n            Canvas {\n                anchors.centerIn: parent\n                width: parent.width\n                height: width\n                visible: bar.kind === \"volume\"\n                property color ink: bar.ink\n                property bool crossed: bar.muted\n                onInkChanged: requestPaint()\n                onCrossedChanged: requestPaint()\n                onWidthChanged: requestPaint()\n                onPaint: {\n                    var c = getContext(\"2d\"), u = width / 38;\n                    c.reset();\n                    c.fillStyle = ink;\n                    c.beginPath(); c.moveTo(4 * u, 14 * u); c.lineTo(11 * u, 14 * u); c.lineTo(20 * u, 6 * u);\n                    c.lineTo(20 * u, 32 * u); c.lineTo(11 * u, 24 * u); c.lineTo(4 * u, 24 * u); c.closePath(); c.fill();\n                    c.strokeStyle = ink; c.lineWidth = 3 * u; c.lineCap = \"round\";\n                    if (crossed) {\n                        c.beginPath(); c.moveTo(25 * u, 14 * u); c.lineTo(35 * u, 24 * u); c.moveTo(35 * u, 14 * u); c.lineTo(25 * u, 24 * u); c.stroke();\n                        return;\n                    }\n                    c.beginPath(); c.arc(21 * u, 19 * u, 7 * u, -Math.PI / 4, Math.PI / 4); c.stroke();\n                    c.beginPath(); c.arc(21 * u, 19 * u, 13 * u, -Math.PI / 4, Math.PI / 4); c.stroke();\n                }\n            }\n            Rectangle { visible: bar.kind === \"brightness\"; anchors.centerIn: parent; width: 16 * parent.u; height: width; radius: width / 2; color: \"white\"; antialiasing: true }\n            Repeater {\n                model: bar.kind === \"brightness\" ? 4 : 0\n                Item {\n                    anchors.centerIn: parent\n                    width: 38 * parent.u\n                    height: 3 * parent.u\n                    rotation: index * 45\n                    Rectangle { x: 0; width: 6 * parent.parent.u; height: parent.height; radius: height / 2; color: \"white\"; antialiasing: true }\n                    Rectangle { x: parent.width - width; width: 6 * parent.parent.u; height: parent.height; radius: height / 2; color: \"white\"; antialiasing: true }\n                }\n            }\n        }\n        Rectangle {\n            id: pillTrack\n            width: pill.horizontal ? pill.len : pill.thick\n            height: pill.horizontal ? pill.thick : pill.len\n            x: pill.horizontal ? pill.pad + pill.ico + pill.gap : (pill.width - width) / 2\n            y: pill.horizontal ? (pill.height - height) / 2 : pill.pad + pill.ico + pill.gap\n            radius: pill.thick / 2\n            color: bar.faint\n            antialiasing: true\n            Rectangle {\n                visible: bar.level > 0\n                opacity: bar.mutedFade\n                width: pill.horizontal ? parent.width * bar.fill : parent.width\n                height: pill.horizontal ? parent.height : parent.height * bar.fill\n                y: pill.horizontal ? 0 : parent.height - height\n                radius: pill.thick / 2\n                color: bar.ink\n                antialiasing: true\n            }\n        }\n        Text {\n            text: bar.digits\n            opacity: bar.mutedFade\n            width: widest.implicitWidth\n            horizontalAlignment: pill.horizontal ? Text.AlignRight : Text.AlignHCenter\n            font.family: bar.family\n            font.pixelSize: 36 * bar.s\n            font.weight: Font.Medium\n            color: bar.ink\n            x: pill.horizontal ? pill.after : (pill.width - width) / 2\n            y: pill.horizontal ? (pill.height - implicitHeight) / 2 : pill.after\n        }\n    }\n\n    // The dial: the pill's grey as a disc at the right edge, where LG's bar is, the track as a ring\n    // filled clockwise from the top, and the number in the middle.\n    Item {\n        id: dial\n        objectName: \"glasshouseVolumeDial\"\n        visible: bar.mode === \"dial\"\n        width: 148 * bar.s\n        height: width\n        x: bar.width - width - 60 * bar.s\n        y: (bar.height - height) / 2\n        Rectangle { id: dialFace; anchors.fill: parent; radius: width / 2; color: bar.face; antialiasing: true }\n        Canvas {\n            id: dialRing\n            anchors.fill: parent\n            property real fill: bar.fill\n            property color ink: bar.ink\n            property color faint: bar.faint\n            property real dimmed: bar.mutedFade\n            onFillChanged: requestPaint()\n            onDimmedChanged: requestPaint()\n            onInkChanged: requestPaint()\n            onWidthChanged: requestPaint()\n            onVisibleChanged: if (visible) requestPaint()\n            onPaint: {\n                var c = getContext(\"2d\"), r = width / 2, line = 9 * bar.s, ring = r - 16 * bar.s - line / 2;\n                var top = -Math.PI / 2;\n                c.reset();\n                c.lineWidth = line;\n                c.lineCap = \"round\";\n                c.strokeStyle = faint;\n                c.beginPath(); c.arc(r, r, ring, 0, 2 * Math.PI, false); c.stroke();\n                if (fill <= 0) return;\n                c.strokeStyle = ink;\n                c.globalAlpha = dimmed;\n                c.beginPath();\n                if (fill >= 1) c.arc(r, r, ring, 0, 2 * Math.PI, false);\n                else c.arc(r, r, ring, top, top + 2 * Math.PI * fill, false);\n                c.stroke();\n            }\n        }\n        Text {\n            visible: !bar.muted\n            anchors.centerIn: parent\n            text: bar.digits\n            font.family: bar.family\n            font.pixelSize: 40 * bar.s\n            font.weight: Font.Medium\n            color: bar.ink\n        }\n        // Muted, the crossed speaker is in the number's place.\n        Canvas {\n            anchors.centerIn: parent\n            width: 46 * bar.s\n            height: width\n            visible: bar.muted\n            property color ink: bar.ink\n            property bool crossed: bar.muted\n            onInkChanged: requestPaint()\n            onCrossedChanged: requestPaint()\n            onWidthChanged: requestPaint()\n            onPaint: {\n                var c = getContext(\"2d\"), u = width / 38;\n                c.reset();\n                c.fillStyle = ink;\n                c.beginPath(); c.moveTo(4 * u, 14 * u); c.lineTo(11 * u, 14 * u); c.lineTo(20 * u, 6 * u);\n                c.lineTo(20 * u, 32 * u); c.lineTo(11 * u, 24 * u); c.lineTo(4 * u, 24 * u); c.closePath(); c.fill();\n                c.strokeStyle = ink; c.lineWidth = 3 * u; c.lineCap = \"round\";\n                if (crossed) {\n                    c.beginPath(); c.moveTo(25 * u, 14 * u); c.lineTo(35 * u, 24 * u); c.moveTo(35 * u, 14 * u); c.lineTo(25 * u, 24 * u); c.stroke();\n                    return;\n                }\n                c.beginPath(); c.arc(21 * u, 19 * u, 7 * u, -Math.PI / 4, Math.PI / 4); c.stroke();\n                c.beginPath(); c.arc(21 * u, 19 * u, 13 * u, -Math.PI / 4, Math.PI / 4); c.stroke();\n            }\n        }\n    }\n\n    // The slim bar: a low, narrow pill at the bottom of the screen with the speaker, a thin track and the number.\n    Item {\n        id: slim\n        objectName: \"glasshouseVolumeSlim\"\n        visible: bar.mode === \"slim\"\n        property real pad: 22 * bar.s\n        property real ico: 26 * bar.s\n        property real gap: 16 * bar.s\n        property real len: 320 * bar.s\n        property real thick: 6 * bar.s\n        width: pad + ico + gap + len + gap + slimWidest.implicitWidth + pad\n        height: 52 * bar.s\n        x: (bar.width - width) / 2\n        y: bar.height - height - 64 * bar.s\n        Rectangle { id: slimFace; anchors.fill: parent; radius: height / 2; color: Qt.rgba(bar.face.r, bar.face.g, bar.face.b, 0.88); antialiasing: true }\n        Item {\n            width: slim.ico\n            height: width\n            x: slim.pad\n            y: (slim.height - height) / 2\n            Canvas {\n                anchors.centerIn: parent\n                width: parent.width\n                height: width\n                visible: true\n                property color ink: bar.ink\n                property bool crossed: bar.muted\n                onInkChanged: requestPaint()\n                onCrossedChanged: requestPaint()\n                onWidthChanged: requestPaint()\n                onPaint: {\n                    var c = getContext(\"2d\"), u = width / 38;\n                    c.reset();\n                    c.fillStyle = ink;\n                    c.beginPath(); c.moveTo(4 * u, 14 * u); c.lineTo(11 * u, 14 * u); c.lineTo(20 * u, 6 * u);\n                    c.lineTo(20 * u, 32 * u); c.lineTo(11 * u, 24 * u); c.lineTo(4 * u, 24 * u); c.closePath(); c.fill();\n                    c.strokeStyle = ink; c.lineWidth = 3 * u; c.lineCap = \"round\";\n                    if (crossed) {\n                        c.beginPath(); c.moveTo(25 * u, 14 * u); c.lineTo(35 * u, 24 * u); c.moveTo(35 * u, 14 * u); c.lineTo(25 * u, 24 * u); c.stroke();\n                        return;\n                    }\n                    c.beginPath(); c.arc(21 * u, 19 * u, 7 * u, -Math.PI / 4, Math.PI / 4); c.stroke();\n                    c.beginPath(); c.arc(21 * u, 19 * u, 13 * u, -Math.PI / 4, Math.PI / 4); c.stroke();\n                }\n            }\n        }\n        Rectangle {\n            width: slim.len\n            height: slim.thick\n            x: slim.pad + slim.ico + slim.gap\n            y: (slim.height - height) / 2\n            radius: height / 2\n            color: bar.faint\n            antialiasing: true\n            Rectangle {\n                visible: bar.level > 0\n                opacity: bar.mutedFade\n                width: Math.max(height, parent.width * bar.fill)\n                height: parent.height\n                radius: height / 2\n                color: bar.ink\n                antialiasing: true\n            }\n        }\n        Text { id: slimWidest; visible: false; text: \"000\"; font.family: bar.family; font.pixelSize: 26 * bar.s; font.weight: Font.Medium }\n        Text {\n            text: bar.digits\n            opacity: bar.mutedFade\n            width: slimWidest.implicitWidth\n            horizontalAlignment: Text.AlignRight\n            font.family: bar.family\n            font.pixelSize: 26 * bar.s\n            font.weight: Font.Medium\n            color: bar.ink\n            x: slim.pad + slim.ico + slim.gap + slim.len + slim.gap\n            y: (slim.height - implicitHeight) / 2\n        }\n    }\n\n    Rectangle {\n        id: orchestraBadge\n        property Item volumeLook: bar.mode === \"dial\" ? dial : slim\n        visible: bar.showOrchestra\n        width: orchestraLabel.implicitWidth + 22 * bar.s\n        height: 28 * bar.s\n        radius: height / 2\n        color: bar.mode === \"dial\" ? dialFace.color : slimFace.color\n        antialiasing: true\n        x: volumeLook.x + (volumeLook.width - width) / 2\n        y: bar.mode === \"dial\" ? dial.y + dial.height + 8 * bar.s : slim.y - height - 8 * bar.s\n        Text {\n            id: orchestraLabel\n            anchors.centerIn: parent\n            text: \"WOW Orchestra\"\n            font.family: bar.family\n            font.pixelSize: 16 * bar.s\n            font.weight: Font.Medium\n            color: bar.ink\n        }\n    }\n}", host, "glasshouseBrightnessBar") || false;
        if (glasshouseOsdBar) {
            glasshouseVolumeViews(glasshouseOsdBar, views.starfishVolume);
            glasshouseOsdBar.speakerLevel = glasshouseSpeakerLevel;
            glasshouseVolumeSync(glasshouseOsdBar);
        }
    } catch (e) {
        glasshouseOsdBar = false;
        console.warn("glasshouse keyfilter: " + e + "; the brightness bar opens as an app");
    }
    return glasshouseOsdBar;
}
function glasshouseVolumeViews(bar, view) {
    var list = [view];
    for (var i = 0; i < list.length && i < 50; i++) {
        var kids = list[i].children || [];
        for (var j = 0; j < kids.length; j++) {
            var kid = kids[j];
            if (!kid || kid === bar) continue;
            if (typeof kid.restartClosingTimer === "function" && typeof kid.closeView === "function") bar.volumeBar = kid;
            else if (kid.moveDirection !== undefined && typeof kid.closeView === "function") bar.volumeMute = kid;
            list.push(kid);
        }
    }
}
function glasshouseVolumeSync(bar) {
    if (!bar) return;
    try {
        bar.volumeStyle = glasshouseVolumeStyle;
        bar.hdrDim = glasshouseVolumeDim;
        bar.hdr = glasshouseHdr;
        bar.blueGrey = glasshouseBlueGrey;
        bar.black = glasshouseBlack;
        if (glasshouseVolumeStyle === "lg" || bar.audio) return;
        var reader = Qt.createQmlObject("import QtQuick 2.4\nimport WebOSCompositorBase 1.0\nQtObject { property var service: LS.audioService }", bar, "glasshouseAudio");
        if (reader && reader.service) bar.audio = reader.service;
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; the TV's volume stays LG's");
    }
}
function glasshouseHdrChanged(payload) {
    try {
        var r = typeof payload === "string" ? JSON.parse(payload) : payload;
        if (!r || !r.configs || !r.configs.hasOwnProperty("glasshouse.volumeHdr")) return;
        glasshouseHdr = r.configs["glasshouse.volumeHdr"] === true;
        if (glasshouseOsdBar) glasshouseOsdBar.hdr = glasshouseHdr;
    } catch (e) {}
}
function glasshouseDropBar() {
    try { if (glasshouseOsdBar && typeof glasshouseOsdBar.hideLg === "function") glasshouseOsdBar.hideLg(false); } catch (e) {}
    try { if (glasshouseOsdBar) glasshouseOsdBar.destroy(); } catch (e) {}
    glasshouseOsdBar = null;
}
function glasshouseSpeakerClear() {
    glasshouseSpeakerLevel = -1;
    try { if (glasshouseOsdBar) { glasshouseOsdBar.speakerLevel = -1; glasshouseOsdBar.speakerMuted = false; } } catch (e) {}
}
function glasshouseSpeakerChanged(payload) {
    try {
        var r = typeof payload === "string" ? JSON.parse(payload) : payload;
        var v = r && r.configs && r.configs["glasshouse.speakerVolume"];
        if (!v || typeof v.level !== "number") return;
        glasshouseSpeakerLast = v;
        glasshouseSpeakerApply(v);
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; speaker level not drawn");
    }
}
function glasshouseSpeakerApply(v) {
    try {
        if (!glasshouseSpeaker || v.level < 0) return glasshouseSpeakerClear();
        glasshouseSpeakerLevel = Math.min(100, Math.round(v.level));
        var bar = glasshouseCompositorBar();
        if (!bar) return;
        bar.speakerLevel = glasshouseSpeakerLevel;
        var style = glasshouseVolumeStyle !== "lg" ? glasshouseVolumeStyle : glasshouseOsdStyle;
        bar.speakerStyle = style;
        bar.speakerMuted = v.muted === true;
        var age = Date.now() - (typeof v.at === "number" ? v.at : 0);
        if (age >= 0 && age < 4000) bar.show(glasshouseSpeakerLevel, style, "volume", 100, v.muted === true);
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; speaker level not drawn");
    }
}
function glasshouseBrightnessShow(level, press) {
    if (!glasshouseOsd) return;
    var bar = glasshouseCompositorBar();
    try { if (bar && bar.show(level, glasshouseOsdStyle) === true) return; } catch (e) {}
    if (press === glasshouseOsdPress) return;
    glasshouseOsdPress = press;
    try { applicationManager.launch("com.tvweb.inputbar", JSON.stringify({ "glasshouse": "osd", "kind": "brightness", "level": level, "style": glasshouseOsdStyle, "blueGrey": glasshouseBlueGrey ? true : undefined, "black": glasshouseBlack ? true : undefined })); } catch (e) {}
}
function glasshouseBrightnessKey(direction, pressed, autoRepeat) {
    if (glasshouseBrightnessServer) return glasshouseBrightnessTell(direction, pressed, autoRepeat);
    if (!pressed) { glasshouseBrightnessHeld = 0; glasshouseBrightnessLevel = -1; return; }
    if (autoRepeat) return;
    glasshouseBrightnessHeld = direction;
    glasshouseBrightnessSteps = 0;
    glasshouseBrightnessLevel = -1;
    glasshouseBrightnessRequest(direction, ++glasshouseBrightnessPress);
}
function glasshouseBrightnessTell(direction, pressed, autoRepeat) {
    if (autoRepeat) return;
    var body = pressed ? { "delta": direction * glasshouseBrightnessStep, "press": ++glasshouseBrightnessPress } : { "release": glasshouseBrightnessPress };
    glasshouseBrightnessHeld = pressed ? direction : 0;
    try {
        var x = new XMLHttpRequest();
        x.open("POST", "http://127.0.0.1:8931/api/remotekeys/brightness/hold");
        x.setRequestHeader("Content-Type", "application/json");
        x.send(JSON.stringify(body));
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; brightness not changed");
    }
}
function glasshouseBrightnessRequest(direction, press) {
    if (glasshouseBrightnessBusy) {
        if (glasshouseBrightnessPending.length < 5) glasshouseBrightnessPending.push({ direction: direction, press: press });
        return;
    }
    glasshouseBrightness(direction, press);
}
function glasshouseBrightnessNext(direction, atEnd, press) {
    glasshouseBrightnessBusy = false;
    if (glasshouseBrightnessPending.length) {
        var queued = glasshouseBrightnessPending.shift();
        glasshouseBrightness(queued.direction, queued.press);
        return;
    }
    if (atEnd || glasshouseBrightnessHeld !== direction || press !== glasshouseBrightnessPress || ++glasshouseBrightnessSteps > 60) return;
    try {
        genericTimer.set(glasshouseBrightnessSteps === 1 ? 400 : 100, function () {
            if (glasshouseBrightnessHeld === direction && press === glasshouseBrightnessPress) glasshouseBrightnessRequest(direction, press);
        });
    } catch (e) {}
}
function glasshouseBrightness(direction, press) {
    var delta = direction * glasshouseBrightnessStep;
    glasshouseBrightnessBusy = true;
    var run = ++glasshouseBrightnessRun;
    try { genericTimer.set(1500, function () { if (run === glasshouseBrightnessRun) glasshouseBrightnessBusy = false; }); } catch (e) {}
    var known = glasshouseBrightnessLevel >= 0 && glasshouseBrightnessSteps > 0 && press === glasshouseBrightnessPress ? glasshouseBrightnessLevel : -1;
    glasshouseBrightnessAsk(direction, press, delta, known);
}
function glasshouseBrightnessAsk(direction, press, delta, known) {
    try {
        var x = new XMLHttpRequest();
        x.onreadystatechange = function () {
            if (x.readyState !== 4) return;
            var r = null;
            try { r = JSON.parse(x.responseText); } catch (e) {}
            if (x.status === 200 && r && r.ok && typeof r.level === "number") {
                glasshouseBrightnessLevel = r.level;
                glasshouseBrightnessShow(r.level, press);
                glasshouseBrightnessNext(direction, r.unchanged === true || r.level === 0 || r.level === 100, press);
                return;
            }
            glasshouseBrightnessHere(direction, press, delta, known);
        };
        x.open("POST", "http://127.0.0.1:8931/api/remotekeys/brightness");
        x.setRequestHeader("Content-Type", "application/json");
        x.send(JSON.stringify({ "delta": delta, "from": known >= 0 ? known : null }));
    } catch (e) {
        glasshouseBrightnessHere(direction, press, delta, known);
    }
}
function glasshouseBrightnessHere(direction, press, delta, known) {
    if (known >= 0) return glasshouseBrightnessWrite(direction, press, delta, known);
    lunaCall.send("com.webos.service.settings", "/getSystemSettings", JSON.stringify({ "category": "picture", "keys": ["backlight"] }), function (payload) {
        try {
            var r = typeof payload === "string" ? JSON.parse(payload) : payload;
            glasshouseBrightnessWrite(direction, press, delta, r && r.settings ? Math.round(parseFloat(r.settings.backlight)) : NaN);
        } catch (e) {
            glasshouseBrightnessBusy = false;
            console.warn("glasshouse keyfilter: " + e);
        }
    });
}
function glasshouseBrightnessWrite(direction, press, delta, current) {
    try {
        var level = Math.max(0, Math.min(100, current + delta));
        if (isNaN(current)) { glasshouseBrightnessLevel = -1; glasshouseBrightnessNext(direction, true, press); return; }
        if (level === current) { glasshouseBrightnessLevel = current; glasshouseBrightnessShow(current, press); glasshouseBrightnessNext(direction, true, press); return; }
        lunaCall.send("com.webos.service.settings", "/setSystemSettings", JSON.stringify({ "category": "picture", "settings": { "backlight": String(level) } }), function () {
            glasshouseBrightnessLevel = level;
            glasshouseBrightnessShow(level, press);
            glasshouseBrightnessNext(direction, level === 0 || level === 100, press);
        });
    } catch (e) {
        glasshouseBrightnessBusy = false;
        console.warn("glasshouse keyfilter: " + e);
    }
}

function glasshousePowerChanged(payload) {
    try {
        var r = typeof payload === "string" ? JSON.parse(payload) : payload;
        if (r && typeof r.state === "string") glasshousePowerState = r.state;
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e);
    }
}

// Down with the picture on, the release blanks it; down with it off, the key only wakes it.
function glasshouseScreenOffKey(pressed, autoRepeat) {
    if (pressed) {
        if (!autoRepeat) glasshouseScreenOffArmed = glasshousePowerState === "Active";
        return;
    }
    if (!glasshouseScreenOffArmed) return;
    glasshouseScreenOffArmed = false;
    lunaCall.send("com.webos.service.tvpower", "/power/turnOffScreen", "{}", function () {});
}

function glasshouseTogglePiccap() {
    if (glasshousePiccapBusy) return;
    glasshousePiccapBusy = true;
    var run = ++glasshousePiccapRun;
    try { genericTimer.set(2000, function () { if (run === glasshousePiccapRun) glasshousePiccapBusy = false; }); } catch (e) {}
    try {
        var x = new XMLHttpRequest();
        x.onreadystatechange = function () {
            if (x.readyState !== 4) return;
            if (x.status === 200) { glasshousePiccapBusy = false; return; }
            glasshouseTogglePiccapHere();
        };
        x.open("POST", "http://127.0.0.1:8931/api/remotekeys/piccap");
        x.setRequestHeader("Content-Type", "application/json");
        x.send("{}");
    } catch (e) {
        glasshouseTogglePiccapHere();
    }
}
function glasshouseTellBarPress(id, press, home) { glasshouseTell("/api/bar/press", { "app": id, "press": press, "home": home }); }
function glasshouseOpenBar(id, home) {
    applicationManager.launch(id, JSON.stringify({ "glasshouse": "bar", "press": ++glasshouseBarPress, "home": home }));
    glasshouseBarSpinnerShow(id);
    glasshouseTellBarPress(id, glasshouseBarPress, home);
}
function glasshouseTell(where, body) {
    try {
        var x = new XMLHttpRequest();
        x.open("POST", "http://127.0.0.1:8931" + where);
        x.setRequestHeader("Content-Type", "application/json");
        x.send(JSON.stringify(body));
    } catch (e) {}
}
function glasshouseTogglePiccapHere() {
    lunaCall.send("org.webosbrew.piccap.service", "/status", "{}", function (payload) {
        try {
            var r = typeof payload === "string" ? JSON.parse(payload) : payload;
            if (!r || r.returnValue === false || typeof r.isRunning !== "boolean") {
                glasshousePiccapBusy = false;
                return;
            }
            lunaCall.send("org.webosbrew.piccap.service", r.isRunning ? "/stop" : "/start", "{}", function () {
                glasshousePiccapBusy = false;
            });
        } catch (e) {
            glasshousePiccapBusy = false;
            console.warn("glasshouse keyfilter: " + e);
        }
    });
}

var glasshousePassCode = 0;
var glasshousePassUntil = 0;
function glasshouseSendKey(code) {
    lunaCall.send("com.webos.service.networkinput", "/test/sendKeyCode", JSON.stringify({ "keyCode": code }), function () {});
}

// Sends the media key a key is set to, by its name after "media:".
function glasshouseMedia(name) {
    if (!glasshouseMediaCodes.hasOwnProperty(name)) return;
    // Colour keys can also be in glasshouseKeyIds; pass the injected key through once.
    if (glasshouseCodes && glasshouseCodes.hasOwnProperty(name)) {
        glasshousePassCode = glasshouseCodes[name];
        glasshousePassUntil = Date.now() + 500;
    }
    glasshouseSendKey(glasshouseMediaCodes[name]);
}

// Opens Home once the app manager runs Glasshouse Home under its id, and
// says it is starting until then. The key has been kept from LG's filters.
function glasshouseHomePressed() {
    lunaCall.send("com.webos.applicationManager", "/getAppInfo", JSON.stringify({ "id": "com.webos.app.home" }), function (payload) {
        try {
            var r = typeof payload === "string" ? JSON.parse(payload) : payload;
            if (r && r.appInfo && r.appInfo.type === "web") {
                glasshouseHomeReady = true;
                applicationManager.launch("com.webos.app.home", JSON.stringify({ "activateType": "home", "launchType": "homeKey" }));
                return;
            }
            lunaCall.send("com.webos.notification", "/createToast",
                JSON.stringify({ "sourceId": lunaCall.appId, "message": glasshouseStarting }), function () {});
        } catch (e) {
            console.warn("glasshouse keyfilter: " + e);
        }
    });
}

function init() {
    try {
        genericTimer.set(90000, function () { glasshouseHoldOver = true; });
    } catch (e) {
        glasshouseHoldOver = true;
        console.warn("glasshouse keyfilter: " + e + "; Home not held");
    }
    try {
        lunaCall.subscribe("com.webos.service.config", "/getConfigs",
            JSON.stringify({ "configNames": ["glasshouse.remoteKeys"], "subscribe": true }), glasshouseKeysChanged, true);
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; no keys set");
    }
    try {
        lunaCall.subscribe("com.webos.service.config", "/getConfigs",
            JSON.stringify({ "configNames": ["glasshouse.speakerVolume"], "subscribe": true }), glasshouseSpeakerChanged, true);
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; no speaker level");
    }
    try {
        lunaCall.subscribe("com.webos.service.config", "/getConfigs",
            JSON.stringify({ "configNames": ["glasshouse.volumeHdr"], "subscribe": true }), glasshouseHdrChanged, true);
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; volume not dimmed in HDR");
    }
    try {
        lunaCall.subscribe("com.webos.service.config", "/getConfigs",
            JSON.stringify({ "configNames": ["glasshouse.voice"], "subscribe": true }), glasshouseVoiceChanged, true);
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; no voice card");
    }
    try {
        lunaCall.subscribe("com.webos.service.tvpower", "/power/getPowerState",
            JSON.stringify({ "subscribe": true }), glasshousePowerChanged, true);
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; power state not followed");
    }
}

function glasshouseAct(key, id, pressed, autoRepeat) {
    if (id.indexOf("media:") === 0) {
        var media = id.substring(6);
        if (pressed && (!autoRepeat || glasshouseMediaRepeats.hasOwnProperty(media))) {
            if (!autoRepeat) console.info("glasshouse keyfilter: key", key, "sends", id);
            glasshouseMedia(media);
        }
    } else if (id === "action:haVoice") {
        if (pressed && !autoRepeat) console.info("glasshouse keyfilter: key", key, "listens for Home Assistant");
        glasshouseVoiceKey(pressed, autoRepeat);
    } else if (id.indexOf("addon:") === 0) {
        if (pressed && !autoRepeat) {
            var addon = id.substring(6).split(":");
            console.info("glasshouse keyfilter: key", key, "opens add-on", id);
            applicationManager.launch("com.tvweb.addon." + addon[0], JSON.stringify(addon[1] ? { "action": addon[1] } : {}));
        }
    } else if (id === "action:homeAssistant" || id.indexOf("capture:") === 0) {
        // Glasshouse reads the press from the remote itself.
    } else if (id === "action:homeGuide") {
        if (pressed && !autoRepeat) {
            console.info("glasshouse keyfilter: key", key, "opens Glasshouse Home's guide");
            var guideTarget = glasshouseHomeInFront("com.tvweb.iptv") ? "com.tvweb.iptv" : glasshouseGuideApp;
            applicationManager.launch(guideTarget || glasshouseKeyIds[Qt.Key_Super_L] || "com.webos.app.home", JSON.stringify({ "activateType": "home", "launchType": "homeKey", "glasshouse": "guide" }));
        }
    } else if (id === "action:signalInfo") {
        if (pressed && !autoRepeat) {
            console.info("glasshouse keyfilter: key", key, "opens LG's signal info");
            applicationManager.launch("com.webos.app.tvhotkey", JSON.stringify({ "activateType": "freesync-info" }));
        }
    } else if (id === "action:screenOff") {
        if (!pressed && glasshouseScreenOffArmed) console.info("glasshouse keyfilter: key", key, "turns the screen off");
        glasshouseScreenOffKey(pressed, autoRepeat);
    } else if (id === "action:brightnessUp" || id === "action:brightnessDown") {
        if (glasshouseHomeAdjust && glasshouseChannelCodes[key] && glasshouseHomeInFront()) {
            glasshouseBrightnessHeld = 0;
            return KeyPolicy.NextPolicy;
        }
        glasshouseBrightnessKey(id === "action:brightnessUp" ? 1 : -1, pressed, autoRepeat);
    } else if (id === "action:soundOutput") {
        if (pressed && !autoRepeat) {
            console.info("glasshouse keyfilter: key", key, "changes the sound output");
            glasshouseTell("/api/remotekeys/sound-output", {});
        }
    } else if (id === "action:piccap") {
        if (pressed && !autoRepeat) {
            console.info("glasshouse keyfilter: key", key, "toggles PicCap");
            glasshouseTogglePiccap();
        }
    } else if (id === "action:powerOff") {
        if (pressed && !autoRepeat) {
            var state = glasshousePowerState.toLowerCase().replace(/[\s_-]/g, "");
            glasshousePowerOffArmed[key] = state === "active" || state === "on" || state === "screenoff" || state === "screensaver";
        } else if (!pressed && glasshousePowerOffArmed[key]) {
            delete glasshousePowerOffArmed[key];
            lunaCall.send("com.webos.service.tvpower", "/power/powerOff", JSON.stringify({ "reason": "remoteKey" }), function () {});
        }
    } else if (id === "action:appSwitcher") {
        if (pressed && !autoRepeat) applicationManager.launch("com.tvweb.inputbar", JSON.stringify({ "glasshouse": "switcher" }));
    } else if (id === "com.tvweb.inputbar" && glasshouseBarInFront()) {
        if (!glasshouseInputBarPressCloses) { if (!autoRepeat) global.sendKeyToFocusWindow(Qt.Key_Right, pressed, 106); }
        else if (pressed && !autoRepeat) applicationManager.launch(id, glasshouseInputBarParams());
    } else if (pressed && !autoRepeat && id) {
        console.info("glasshouse keyfilter: key", key, "opens", id);
        var glasshouseBar = id === "com.tvweb.homebar" || id === "com.tvweb.habar" || id === "com.tvweb.settingsbar";
        if (glasshouseBar) glasshouseOpenBar(id);
        else applicationManager.launch(id, id === "com.webos.app.home"
            ? JSON.stringify({ "activateType": "home", "launchType": "homeKey" })
            : (id === "com.tvweb.inputbar" ? glasshouseInputBarParams() : "{}"));
        if (id === "com.tvweb.inputbar") glasshouseBarSpinnerShow(id);
    }
    return KeyPolicy.Accepted;
}

function glasshouseHoldKey(key, pressed, autoRepeat) {
    if (pressed) {
        if (autoRepeat) return;
        var down = { id: glasshouseHoldIds[key], fired: false, timer: -1 };
        glasshouseHoldDown[key] = down;
        try {
            down.timer = genericTimer.set(600, function () {
                if (glasshouseHoldDown[key] !== down) return;
                down.fired = true;
                try {
                    console.info("glasshouse keyfilter: key", key, "held");
                    glasshouseAct(key, down.id, true, false);
                } catch (e) {
                    console.warn("glasshouse keyfilter: " + e + "; hold not done");
                }
            });
        } catch (e) {
            console.warn("glasshouse keyfilter: " + e + "; no hold");
        }
        return;
    }
    var was = glasshouseHoldDown[key];
    delete glasshouseHoldDown[key];
    if (was.fired) {
        glasshouseAct(key, was.id, false, false);
        return;
    }
    try { genericTimer.cancel(was.timer); } catch (e) {}
    if (glasshouseKeyIds.hasOwnProperty(key)) {
        glasshouseAct(key, glasshouseKeyIds[key], true, false);
        glasshouseAct(key, glasshouseKeyIds[key], false, false);
    } else {
        glasshouseHandBack(key);
    }
}

function glasshouseHandBack(key) {
    var code = glasshouseHoldCodes[key];
    if (!code) return;
    glasshousePassCode = key;
    glasshousePassUntil = Date.now() + 1500;
    if (code <= 511) return glasshouseSendKey(code);
    var x = new XMLHttpRequest();
    x.open("POST", "http://127.0.0.1:8931/api/remotekeys/handback");
    x.setRequestHeader("Content-Type", "application/json");
    x.send(JSON.stringify({ "code": code }));
}

var glasshouseHomeBar = false;
var glasshouseHomeTv = false;
var glasshouseHomeBarDown = false;
function glasshouseHomeToBar(pressed, autoRepeat) {
    var kept = glasshouseHomeBarDown;
    if (!pressed) glasshouseHomeBarDown = false;
    if (!pressed || autoRepeat) return kept;
    glasshouseHomeBarDown = glasshouseHomeBar && glasshousePowerState === "Active" && (glasshouseHomeTv || !glasshouseHomeInFront());
    if (!glasshouseHomeBarDown) return false;
    console.info("glasshouse keyfilter: Home opens Glasshouse Bar");
    glasshouseOpenBar("com.tvweb.homebar", glasshouseKeyIds[Qt.Key_Super_L] || "com.webos.app.home");
    return true;
}

function handleGlasshouseKeys(key, pressed, autoRepeat) {
    try {
        // LG's filters open Home on the release, so a release whose press was kept
        // here is kept too, even where Home has opened in between.
        if (key === Qt.Key_Super_L && !pressed && glasshouseHoldingHome) {
            glasshouseHoldingHome = false;
            return KeyPolicy.Accepted;
        }
        if (key === Qt.Key_Super_L && pressed && glasshouseStarting && !glasshouseHomeReady && !glasshouseHoldOver) {
            glasshouseHoldingHome = true;
            if (!autoRepeat) glasshouseHomePressed();
            return KeyPolicy.Accepted;
        }
        if (glasshousePassCode && key === glasshousePassCode && Date.now() < glasshousePassUntil) {
            if (!pressed) glasshousePassCode = 0;
            return KeyPolicy.NextPolicy;
        }
        if (key === glasshouseCodes.guide) {
            if (!pressed && glasshouseIptvPress) {
                glasshouseIptvPress = false;
                return KeyPolicy.Accepted;
            }
            if (autoRepeat && glasshouseIptvPress) return KeyPolicy.Accepted;
            if (pressed && !autoRepeat) glasshouseIptvPress = false;
        }
        if (pressed ? glasshouseHeldIds.hasOwnProperty(key) : glasshouseHeldDown.hasOwnProperty(key)) {
            if (pressed && autoRepeat) return KeyPolicy.Accepted;
            var heldId = pressed ? glasshouseHeldIds[key] : glasshouseHeldDown[key];
            if (pressed) glasshouseHeldDown[key] = heldId;
            else delete glasshouseHeldDown[key];
            if (pressed) console.info("glasshouse keyfilter: key", key, "sent for a button held");
            glasshouseAct(key, heldId, pressed, false);
            return KeyPolicy.Accepted;
        }
        if (pressed ? glasshouseHoldIds.hasOwnProperty(key) : glasshouseHoldDown.hasOwnProperty(key)) {
            glasshouseHoldKey(key, pressed, autoRepeat);
            return KeyPolicy.Accepted;
        }
        if (key === Qt.Key_Super_L && glasshouseHomeToBar(pressed, autoRepeat)) return KeyPolicy.Accepted;
        if (!glasshouseKeyIds.hasOwnProperty(key)) return KeyPolicy.NextPolicy;
        var id = glasshouseKeyIds[key];
        if (id === "action:iptvGuideOnly") {
            if (key !== glasshouseCodes.guide || !pressed || autoRepeat || !glasshouseHomeInFront("com.tvweb.iptv")) return KeyPolicy.NextPolicy;
            applicationManager.launch("com.tvweb.iptv", JSON.stringify({ "glasshouse": "guide" }));
            glasshouseIptvPress = true;
            return KeyPolicy.Accepted;
        }
        return glasshouseAct(key, id, pressed, autoRepeat);
    } catch (e) {
        console.warn("glasshouse keyfilter: " + e + "; key passed on");
        return KeyPolicy.NextPolicy;
    }
}
