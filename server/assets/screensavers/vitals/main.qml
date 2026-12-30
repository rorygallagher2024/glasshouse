// Panel vitals. The clock keeps time locally. Only the readings need the TV.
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

    property int level: __TVWEB_LEVEL__
    property bool hour12: __TVWEB_CLOCK12__
    FontLoader { id: light; source: "file:///usr/share/fonts/MuseoSans-Light.ttf" }
    FontLoader { id: medium; source: "file:///usr/share/fonts/MuseoSans-Medium.ttf" }
    // LG Display Light is present on the B8, but some newer sets only ship Regular.
    FontLoader { id: thinDigits; source: "file:///usr/share/fonts/LG_Display-Light.ttf" }
    FontLoader { id: digits; source: "file:///usr/share/fonts/LG_Display-Regular.ttf" }
    property string face: light.status === FontLoader.Ready ? light.name : ""
    property string strong: medium.status === FontLoader.Ready ? medium.name : face
    property string numberFace: thinDigits.status === FontLoader.Ready ? thinDigits.name
                               : digits.status === FontLoader.Ready ? digits.name : face
    property color ink: level ? "#f5f6f7" : "#9fa0a1"
    property color secondary: level ? "#b4b5b7" : "#757677"
    // Glasshouse supplies the accent at the selected brightness.
    property color accent: "__TVWEB_COLOR__"
    property date now: new Date()
    property int second: now.getSeconds()
    property string tvLocale: "__TVWEB_LOCALE__"
    function dateText(format) {
        return tvLocale ? now.toLocaleDateString(Qt.locale(tvLocale), format) : Qt.formatDate(now, format)
    }
    property var pages: []
    property string modelName: ""
    property string runtime: ""
    property int nextSlot: 0
    property int changing: -1
    property bool reversed: Math.random() < 0.5
    property int turns: 0

    function known(v) {
        return v !== null && v !== undefined && v !== "" && isFinite(Number(v))
    }
    function setting(value) {
        return value ? String(value).charAt(0).toUpperCase() + String(value).slice(1) : ""
    }
    function grouped(v) {
        var value = String(Math.round(v)), result = ""
        for (var i = 0; i < value.length; i++) {
            if (i && (value.length - i) % 3 === 0) result += ","
            result += value.charAt(i)
        }
        return result
    }
    function hours(minutes) {
        var m = Math.max(0, Math.round(minutes))
        return (m >= 60 ? Math.floor(m / 60) + "h " : "") + m % 60 + "m"
    }
    function uptime(seconds) {
        if (!known(seconds)) return ""
        return seconds >= 86400 ? Math.floor(seconds / 86400) + "d " + Math.floor(seconds / 3600) % 24 + "h" : hours(seconds / 60)
    }
    function traffic(bytes) {
        if (!known(bytes)) return ""
        return bytes >= 1073741824 ? (bytes / 1073741824).toFixed(1) + " GB" : Math.round(bytes / 1048576) + " MB"
    }
    function rate(bytes) {
        if (!known(bytes)) return ""
        return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB/s" : Math.round(bytes / 1024) + " KB/s"
    }
    function info(a, b) {
        return a && b ? a + " · " + b : a || b || ""
    }

    // The first six entries are on screen. Exchange one with the head of
    // the queue, keeping every reading visible for a full turn.
    function rotateReading() {
        if (pages.length <= 6) return
        var queue = pages.slice()
        queue.push(queue[changing])
        queue[changing] = queue.splice(6, 1)[0]
        pages = queue
    }

    function collect(d) {
        var list = []
        function add(title, value, line, extra, bars) {
            if (value) list.push({title: title, value: value, line: line || extra || "",
                                  extra: line ? extra || "" : "", bars: bars || []})
        }
        var oled = d.oled || {}, system = d.system || {}, hw = d.hardware || {}
        var model = String((d.device && d.device.model) || d.model || "").split(".")[0]
        modelName = info(model, system.webos ? "webOS " + system.webos : "")
        runtime = known(d.uptime) ? "Uptime " + uptime(d.uptime) : ""
        var due = oled.hours_until_comp
        var clean = known(due) ? (due <= 0 ? "Short clean due" : "Short clean in " + hours(due * 60)) : ""
        var cycles = known(oled.comp_cycles) ? grouped(oled.comp_cycles) + " short cleans" : ""
        if (!cycles && known(oled.hours_since_comp)) cycles = hours(oled.hours_since_comp * 60) + " since clean"
        var longClean = oled.hours_until_refresher
        var panel = known(oled.panel_hours) ? grouped(oled.panel_hours) + " h" : ""
        add("OLED panel", panel || clean, panel ? clean : "", cycles)

        var cores = (d.cores || []).filter(known).slice(0, 8)
        var coreCount = d.coresTotal || cores.length
        var temp = known(d.temp) && d.temp > 0 ? Math.round(d.temp) + "°C" : ""
        var load = known(d.load) ? Math.round(d.load) + "%" : ""
        var freq = d.mhz > 0 ? d.mhz + " MHz" : ""
        add("Processor", temp || load, info(temp && load ? load + " load" : "", freq),
            info(coreCount ? coreCount + " cores" : "", hw.soc_arch), cores)

        var mem = d.mem || {}, swap = d.swap || {}, disk = d.appStorage || {}
        if (mem.total > 0 && known(mem.avail)) {
            add("Memory", Math.round((1 - mem.avail / mem.total) * 100) + "%",
                Math.round(mem.avail / 1024) + " MB available", info((mem.total / 1048576).toFixed(1) + " GB RAM",
                swap.total && known(swap.free) ? Math.round((1 - swap.free / swap.total) * 100) + "% swap" : ""))
        }
        var net = d.net || {}, wifi = d.wifi || {}, totals = d.netTotal || {}
        var link = known(wifi.level) ? wifi.level + " dBm" : totals.iface
        add("Network", known(net.rx) ? rate(net.rx) + " ↓" : known(net.tx) ? rate(net.tx) + " ↑" : "",
            info(known(net.rx) && known(net.tx) ? rate(net.tx) + " ↑" : "", link),
            known(totals.rx) ? traffic(totals.rx) + " received" : "")

        var picture = d.picture || {}, hdmi = d.hdmi_diag || {}
        var signal = String(d.signal || "").replace("x", "×")
        var parts = signal.split(/ *@ */)
        var features = info(hdmi.allm === true || hdmi.allm === "ON" ? "ALLM" : "",
                            hdmi.vrr === true || hdmi.vrr === "ON" ? "VRR" : "")
        var source = info(hdmi.port ? "HDMI " + hdmi.port : "", parts[1])
        var format = String(picture.dynamicRange || d.colorimetry || hdmi.chroma || "").split(" · ")[0]
        var mode = signal ? picture.mode : ""
        if (format && picture.mode && String(picture.mode).indexOf(format) === 0) format = d.colorimetry || hdmi.chroma || ""
        add("Picture", parts[0] || picture.mode, info(source, features), info(mode, format))

        var remote = d.remote || {}, sound = d.sound || {}
        var volume = d.muted ? "Muted" : known(d.volume) ? "Volume " + d.volume : ""
        var output = sound.output || d.audio_output
        if (known(remote.battery)) {
            add("Remote battery", remote.battery + "%", info(remote.model, remote.connected ? "Connected" : remote.paired ? "Paired" : ""),
                info(volume, output))
        } else add("Sound", volume || output, volume ? output : "", remote.model)

        var flash = d.emmc || {}
        var free = known(disk.freeMb) ? (disk.freeMb >= 1024 ? (disk.freeMb / 1024).toFixed(1) + " GB" : grouped(disk.freeMb) + " MB") : ""
        add("Storage", known(disk.pct) ? Math.round(disk.pct) + "%" : free,
            free ? (known(disk.pct) ? free + " available" : "Available") : "", info(flash.wear ? "eMMC wear " + flash.wear : "", flash.eol))
        var onTime = uptime(d.powerState && d.powerState.onTime && d.powerState.onTime.ontime)
        add("System", onTime || uptime(d.uptime), onTime ? "Screen on" : "Since restart", system.firmware ? "Firmware " + system.firmware : "")
        var care = info(oled.screen_shift ? "Shift " + setting(oled.screen_shift) : "", oled.logo_dimming ? "Logo " + setting(oled.logo_dimming) : "")
        if (known(longClean)) {
            add("OLED care", longClean <= 0 ? "Due" : grouped(longClean) + " h", "Pixel refresher", care)
        } else if (known(oled.hours_since_comp)) {
            add("OLED care", hours(oled.hours_since_comp * 60), "Since short clean", care)
        } else if (care) {
            add("OLED care", setting(oled.screen_shift) || setting(oled.logo_dimming),
                oled.screen_shift ? "Screen shift" : "Logo dimming",
                oled.screen_shift && oled.logo_dimming ? "Logo dimming " + setting(oled.logo_dimming) : "")
        }
        if (cores.length) add("CPU cores", known(d.loadPeak) ? Math.round(d.loadPeak) + "%" : freq,
            known(d.loadPeak) ? "Peak load" : "Frequency", cores.map(function(v) { return Math.round(v) + "%" }).join("  "), cores)
        var privacy = d.privacy && d.privacy.adblock
        add("Network totals", traffic(totals.rx), info("Received", known(totals.tx) ? traffic(totals.tx) + " sent" : ""),
            info(totals.iface, privacy && privacy.enabled && known(privacy.count) ? grouped(privacy.count) + " blocked" : ""))

        // Refresh values in place so polling cannot restart the rotation.
        var ordered = []
        pages.forEach(function(old) {
            for (var i = 0; i < list.length; i++) {
                if (list[i].title === old.title) { ordered.push(list.splice(i, 1)[0]); break }
            }
        })
        pages = ordered.concat(list)
    }

    function poll() {
        var req = new XMLHttpRequest()
        req.onreadystatechange = function () {
            if (req.readyState !== XMLHttpRequest.DONE || req.status !== 200) return
            try { collect(JSON.parse(req.responseText)) } catch (e) {}
        }
        req.open("GET", "__TVWEB_URL__")
        req.send()
    }

    // Move between non-adjacent heights and exchange sides while fully dark.
    function relocate() {
        var range = height - stage.height - 112
        var step = range * (0.35 + Math.random() * 0.3)
        stage.x = 64 + Math.round(Math.random() * (width - stage.width - 128))
        stage.y = 56 + Math.round((stage.y - 56 + step) % range)
        reversed = !reversed
    }

    Item {
        id: stage
        width: 1696
        height: 604
        property real fade: 1
        opacity: fade

        Item {
            id: dial
            x: !win.pages.length ? (stage.width - width) / 2 : win.reversed ? stage.width - width : 0
            y: win.modelName || win.runtime ? 24 : 98
            width: 408
            height: width

            // Draw the graduation once. Only the seconds marker moves.
            Canvas {
                opacity: win.level ? 1 : 0.65
                anchors.fill: parent
                onPaint: {
                    var c = getContext("2d")
                    c.clearRect(0, 0, width, height)
                    c.save()
                    c.translate(width / 2, height / 2)
                    for (var i = 0; i < 120; i++) {
                        var major = i % 10 === 0
                        c.strokeStyle = major ? "#c9cdd2" : i % 2 === 0 ? "#646970" : "#373a3f"
                        c.lineWidth = major ? 3 : 2
                        c.beginPath()
                        c.moveTo(0, -193)
                        c.lineTo(0, major ? -170 : i % 2 === 0 ? -180 : -186)
                        c.stroke()
                        c.rotate(Math.PI / 60)
                    }
                    c.restore()
                }
            }
            Item {
                anchors.fill: parent
                rotation: win.second * 6
                Repeater {
                    model: 12
                    Item {
                        anchors.fill: parent
                        rotation: -(index + 1) * 3
                        Rectangle {
                            anchors.horizontalCenter: parent.horizontalCenter
                            y: 10
                            width: 3
                            height: 18 - index
                            color: win.accent
                            opacity: (12 - index) / 12
                        }
                    }
                }
                Rectangle { anchors.horizontalCenter: parent.horizontalCenter; y: 3; width: 16; height: 16; radius: 8; color: win.accent }
            }
            Text {
                anchors.centerIn: parent
                anchors.verticalCenterOffset: -81
                width: 258
                horizontalAlignment: Text.AlignHCenter
                fontSizeMode: Text.HorizontalFit
                minimumPixelSize: 16
                color: win.accent
                font.family: win.strong
                font.pixelSize: 26
                font.letterSpacing: 4
                text: win.dateText("ddd").toUpperCase()
            }
            Text {
                anchors.centerIn: parent
                width: 304
                horizontalAlignment: Text.AlignHCenter
                font.family: win.numberFace
                font.pixelSize: 108
                fontSizeMode: Text.HorizontalFit
                minimumPixelSize: 44
                color: win.ink
                text: Qt.formatTime(win.now, win.hour12 ? "h:mm AP" : "HH:mm").split(" ")[0]
            }
            Text {
                anchors.centerIn: parent
                anchors.verticalCenterOffset: 83
                width: 264
                horizontalAlignment: Text.AlignHCenter
                fontSizeMode: Text.HorizontalFit
                minimumPixelSize: 16
                color: win.secondary
                font.family: win.face
                font.pixelSize: 25
                text: win.dateText("d MMMM") + (win.hour12 ? "   " + Qt.formatTime(win.now, "AP") : "")
            }

            Text {
                y: 440; width: parent.width
                horizontalAlignment: Text.AlignHCenter
                font.family: win.face; font.pixelSize: 26
                fontSizeMode: Text.HorizontalFit; minimumPixelSize: 18
                color: win.secondary
                text: win.modelName
            }
            Text {
                y: 482; width: parent.width
                horizontalAlignment: Text.AlignHCenter
                font.family: win.face; font.pixelSize: 26
                color: win.secondary
                text: win.runtime
            }
        }

        Item {
            id: readings
            width: 1182; height: parent.height
            x: win.reversed ? 0 : stage.width - width
            property int count: Math.min(6, win.pages.length)
            property int columns: Math.min(3, Math.max(1, count))
            property color rule: win.level ? "#303236" : "#202124"
            Rectangle {
                visible: readings.count > 3
                width: parent.width; height: 1; y: 302; color: readings.rule
            }
            Repeater {
                model: readings.count
                Item {
                    id: cell
                    property var item: win.pages[index]
                    property int row: Math.floor(index / 3)
                    property int across: row ? readings.count - 3 : readings.columns
                    width: 394; height: 302
                    x: (index % 3) * width + (3 - across) * width / 2
                    y: readings.count > 3 ? row * height : height / 2
                    Rectangle {
                        visible: index % 3 !== 0
                        width: 1; height: parent.height; color: readings.rule
                    }
                    Item {
                        anchors.fill: parent
                        opacity: win.changing === index ? win.transitionOpacity : 1
                        Canvas {
                            x: 36; y: 51; width: 34; height: 34
                            property string icon: cell.item ? cell.item.title : ""
                            onIconChanged: requestPaint()
                            onPaint: {
                                var c = getContext("2d")
                                c.clearRect(0, 0, width, height)
                                c.strokeStyle = win.accent
                                c.lineWidth = 2
                                c.lineCap = "round"
                                c.lineJoin = "round"
                                c.beginPath()
                                if (icon === "Processor" || icon === "CPU cores") {
                                    c.moveTo(2,18); c.lineTo(10,18); c.lineTo(14,5); c.lineTo(20,29); c.lineTo(24,18); c.lineTo(32,18)
                                } else if (icon === "Memory") {
                                    c.rect(2,7,30,18)
                                    for (var m = 8; m < 29; m += 6) {
                                        c.moveTo(m,25); c.lineTo(m,29); c.moveTo(m,14); c.lineTo(m,18)
                                    }
                                } else if (icon === "Remote battery") {
                                    c.rect(2,9,26,16); c.moveTo(32,14); c.lineTo(32,20)
                                    for (var b = 8; b < 21; b += 6) { c.moveTo(b,14); c.lineTo(b,20) }
                                } else if (icon.indexOf("Network") === 0) {
                                    for (var n = 0; n < 3; n++) {
                                        c.moveTo(2+n*5,12+n*5); c.quadraticCurveTo(17,0+n*9,32-n*5,12+n*5)
                                    }
                                    c.moveTo(19,27); c.arc(17,27,2,0,Math.PI*2)
                                } else if (icon === "Picture") {
                                    c.rect(3,6,28,22); c.rect(10,12,14,10)
                                } else if (icon === "Storage") {
                                    c.rect(3,5,28,24); c.moveTo(3,19); c.lineTo(31,19); c.moveTo(22,24); c.lineTo(26,24)
                                } else if (icon === "Sound") {
                                    c.moveTo(3,12); c.lineTo(9,12); c.lineTo(17,5); c.lineTo(17,29); c.lineTo(9,22); c.lineTo(3,22); c.closePath()
                                    c.moveTo(23,11); c.quadraticCurveTo(30,17,23,23)
                                } else {
                                    c.rect(2,6,30,19); c.moveTo(11,29); c.lineTo(23,29)
                                }
                                c.stroke()
                            }
                        }
                        Text {
                            x: 84; y: 46; height: 44; width: 280
                            verticalAlignment: Text.AlignVCenter
                            color: win.ink
                            font.family: win.strong; font.pixelSize: 29
                            text: cell.item ? cell.item.title : ""
                            textFormat: Text.PlainText
                        }
                        Text {
                            x: 36; y: 99; height: 78; width: 322 - bars.width
                            verticalAlignment: Text.AlignVCenter
                            font.family: win.numberFace; font.pixelSize: 62
                            fontSizeMode: Text.HorizontalFit; minimumPixelSize: 28
                            color: win.ink
                            text: cell.item ? cell.item.value : ""
                            textFormat: Text.PlainText
                        }
                        Row {
                            id: bars
                            anchors.right: parent.right; anchors.rightMargin: 38
                            y: 117; spacing: 6
                            Repeater {
                                model: cell.item ? cell.item.bars : []
                                Rectangle {
                                    width: 7; height: Math.max(3, Math.min(40, 4 * Math.sqrt(Math.max(0, modelData))))
                                    y: 40 - height; radius: 2; color: win.accent
                                }
                            }
                        }
                        Repeater {
                            model: 2
                            Text {
                                x: 36; y: 188 + 40 * index; width: 322
                                font.family: win.face; font.pixelSize: 26
                                fontSizeMode: Text.HorizontalFit; minimumPixelSize: 19
                                elide: Text.ElideRight
                                color: win.secondary
                                text: cell.item ? (index ? cell.item.extra : cell.item.line) : ""
                                textFormat: Text.PlainText
                            }
                        }
                    }
                }
            }
        }
    }

    property real transitionOpacity: 1
    SequentialAnimation {
        id: change
        NumberAnimation { target: win; property: "transitionOpacity"; to: 0; duration: 320 }
        ScriptAction { script: win.rotateReading() }
        NumberAnimation { target: win; property: "transitionOpacity"; to: 1; duration: 420 }
    }
    SequentialAnimation {
        id: move
        NumberAnimation { target: stage; property: "fade"; to: 0; duration: 480 }
        ScriptAction { script: win.relocate() }
        NumberAnimation { target: stage; property: "fade"; to: 1; duration: 620 }
    }
    Timer {
        interval: 1000; running: true; repeat: true
        onTriggered: {
            var sample = new Date()
            win.second = sample.getSeconds()
            if (Math.floor(sample.getTime() / 60000) !== Math.floor(win.now.getTime() / 60000)) win.now = sample
        }
    }
    Timer {
        interval: 4000; running: true; repeat: true
        onTriggered: {
            if (++win.turns % 6 === 0) move.restart()
            else if (win.pages.length > 6) {
                win.changing = win.nextSlot
                win.nextSlot = (win.nextSlot + 1) % 6
                change.restart()
            }
        }
    }
    Timer { interval: 60000; running: true; repeat: true; onTriggered: win.poll() }

    Component.onCompleted: {
        stage.x = 64 + Math.round(Math.random() * (width - stage.width - 128))
        stage.y = 56 + Math.round(Math.random() * (height - stage.height - 112))
        poll()
    }
}
