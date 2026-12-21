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
    property int page: 0
    property var current: pages[page] || null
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
        return a && b ? a + "    ·    " + b : a || b || ""
    }

    // Keep related values together. A missing sensor leaves no placeholder
    // reading or invented countdown on a TV that cannot report it.
    function collect(d) {
        var list = []
        function add(title, first, label, second, other, detail, fraction) {
            if (!first && !second) return
            list.push({title: title, values: [first || second, first ? second || "" : ""],
                       labels: [first ? label : other, other], detail: detail || "",
                       fill: known(fraction) ? Math.max(0, Math.min(1, fraction)) : -1})
        }
        var oled = d.oled || {}, system = d.system || {}, hw = d.hardware || {}
        var model = String((d.device && d.device.model) || d.model || "").split(".")[0]
        var due = oled.hours_until_comp
        var clean = known(due) ? (due <= 0 ? "Due" : hours(due * 60)) : ""
        var longClean = oled.hours_until_refresher
        var detail = known(longClean) ? (longClean <= 0 ? "Pixel refresher due" : "Pixel refresher in " + grouped(longClean) + " h") : ""
        add("OLED panel", known(oled.panel_hours) ? grouped(oled.panel_hours) + " h" : "", "Panel hours",
            clean, "Until short clean", info(detail, known(oled.comp_cycles) ? grouped(oled.comp_cycles) + " short cleans" : ""),
            known(due) && oled.comp_interval_hours > 0 ? 1 - due / oled.comp_interval_hours : null)

        add("Processor", known(d.temp) && d.temp > 0 ? Math.round(d.temp) + "°C" : "", "Temperature",
            known(d.load) ? Math.round(d.load) + "%" : "", "CPU load",
            hw.soc_arch, known(d.load) ? d.load / 100 : null)
        var mem = d.mem || {}, swap = d.swap || {}, disk = d.appStorage || {}
        if (mem.total > 0 && known(mem.avail)) {
            var used = 1 - mem.avail / mem.total
            add("Memory", Math.round(used * 100) + "%", "In use", Math.round(mem.avail / 1024) + " MB", "Available",
                info((mem.total / 1048576).toFixed(1) + " GB RAM", swap.total && known(swap.free) ?
                     Math.round((1 - swap.free / swap.total) * 100) + "% swap in use" : ""), used)
        }
        var net = d.net || {}, wifi = d.wifi || {}, privacy = d.privacy && d.privacy.adblock
        add("Network", rate(net.rx), "Download", rate(net.tx), "Upload",
            info(known(wifi.level) ? "Wi-Fi   " + wifi.level + " dBm" : (d.netTotal && d.netTotal.iface),
                 privacy && privacy.enabled && known(privacy.count) ? grouped(privacy.count) + " blocked" : ""))
        var remote = d.remote || {}, sound = d.sound || {}
        add(known(remote.battery) ? "Remote & sound" : "Sound", known(remote.battery) ? remote.battery + "%" : "", "Remote battery",
            d.muted ? "Muted" : known(d.volume) ? String(d.volume) : "", "Volume",
            info(info(remote.model, remote.connected ? "Connected" : remote.paired ? "Paired" : ""), sound.output || d.audio_output), known(remote.battery) ? remote.battery / 100 : null)
        var picture = d.picture || {}, hdmi = d.hdmi_diag || {}
        var colour = info(d.colorimetry, hdmi.chroma)
        if (hdmi.allm) colour = info(colour, "ALLM")
        if (hdmi.vrr) colour = info(colour, "VRR")
        add("Picture", d.signal ? String(d.signal).replace("x", "×") : picture.mode, d.signal ? "Input signal" : "Picture mode",
            "", "", info(d.signal ? picture.mode : picture.dynamicRange, colour))
        var flash = d.emmc || {}
        add("Storage", known(disk.pct) ? Math.round(disk.pct) + "%" : "", "In use",
            known(disk.freeMb) ? (disk.freeMb >= 1024 ? (disk.freeMb / 1024).toFixed(1) + " GB" : grouped(disk.freeMb) + " MB") : "",
            "Available", info(flash.wear ? "eMMC wear   " + flash.wear : "", flash.eol), known(disk.pct) ? disk.pct / 100 : null)
        add("System", uptime(d.uptime), "Since restart", uptime(d.powerState && d.powerState.onTime && d.powerState.onTime.ontime),
            "Screen on", info(system.webos ? "webOS " + system.webos : "", system.firmware ? "Firmware " + system.firmware : ""))
        if (oled.screen_shift || oled.logo_dimming) {
            add("OLED care", setting(oled.screen_shift), "Screen shift", setting(oled.logo_dimming), "Logo dimming",
                info(known(oled.hours_since_comp) ? hours(oled.hours_since_comp * 60) + " since short clean" : "",
                     known(oled.comp_interval_hours) ? oled.comp_interval_hours + " h interval" : ""))
        }
        if (d.cores && d.cores.length) {
            var cores = []
            for (var n = 0; n < d.cores.length; n++) {
                if (known(d.cores[n])) cores.push(Math.round(d.cores[n]) + "%")
            }
            add("CPU cores", known(d.loadPeak) ? Math.round(d.loadPeak) + "%" : "", "Peak load",
                d.mhz > 0 ? d.mhz + " MHz" : "", "Frequency", cores.join("    ·    "))
        }
        var totals = d.netTotal || {}
        add("Network totals", traffic(totals.rx), "Received", traffic(totals.tx), "Sent", totals.iface)
        for (var i = 0; i < list.length; i++) list[i].model = model
        pages = list
        if (page >= list.length) page = 0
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
        width: 1160
        height: 408
        property real fade: 1
        opacity: fade

        Item {
            id: dial
            x: !win.current ? (stage.width - width) / 2 : win.reversed ? stage.width - width : 0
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
                font.pixelSize: 21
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
        }

        Item {
            id: readings
            visible: !!win.current
            x: win.reversed ? 0 : 500
            width: 660
            height: 300
            anchors.verticalCenter: parent.verticalCenter
            Canvas {
                width: 54
                height: 42
                onPaint: {
                    var c = getContext("2d")
                    c.clearRect(0, 0, width, height)
                    c.strokeStyle = stroke
                    c.lineWidth = 3
                    c.lineJoin = "round"
                    c.lineCap = "round"
                    c.beginPath()
                    c.moveTo(2, 23); c.lineTo(13, 23); c.lineTo(20, 6); c.lineTo(29, 36)
                    c.lineTo(36, 17); c.lineTo(40, 23); c.lineTo(52, 23)
                    c.stroke()
                }
                property color stroke: win.accent
                onStrokeChanged: requestPaint()
            }
            Text {
                x: 74
                height: 42
                verticalAlignment: Text.AlignVCenter
                color: win.ink
                font.family: win.strong
                font.pixelSize: 30
                text: win.current ? win.current.title : ""
            }
            Text {
                anchors.right: parent.right
                height: 42
                width: 315
                verticalAlignment: Text.AlignVCenter
                horizontalAlignment: Text.AlignRight
                elide: Text.ElideRight
                color: win.secondary
                font.family: win.face
                font.pixelSize: 23
                text: win.current ? win.current.model : ""
            }
            Repeater {
                model: 2
                Item {
                    x: index * 350
                    width: win.current && win.current.values[1] ? 310 : 660
                    visible: !!win.current && !!win.current.values[index]
                    Text {
                        width: parent.width
                        y: 68
                        height: 94
                        verticalAlignment: Text.AlignVCenter
                        font.family: win.numberFace
                        font.pixelSize: 81
                        fontSizeMode: Text.HorizontalFit
                        minimumPixelSize: 26
                        elide: Text.ElideRight
                        color: win.ink
                        text: win.current ? win.current.values[index] : ""
                    }
                    Text {
                        y: 164
                        color: win.secondary
                        font.family: win.face
                        font.pixelSize: 26
                        text: win.current ? win.current.labels[index] : ""
                    }
                }
            }
            Rectangle {
                y: 225
                height: 3
                width: parent.width
                color: win.level ? "#303236" : "#1f2123"
                Rectangle {
                    width: win.current && win.current.fill > 0 ? Math.round(parent.width * win.current.fill) : 0
                    height: parent.height
                    color: win.accent
                }
            }
            Text {
                y: 252
                width: parent.width
                elide: Text.ElideRight
                font.family: win.face
                font.pixelSize: 24
                color: win.secondary
                text: win.current ? win.current.detail : ""
            }
        }
    }

    SequentialAnimation {
        id: change
        property bool moving: false
        NumberAnimation { target: change.moving ? stage : readings; property: change.moving ? "fade" : "opacity"; to: 0; duration: 480 }
        ScriptAction {
            script: {
                if (change.moving) win.relocate()
                if (win.pages.length) win.page = (win.page + 1) % win.pages.length
            }
        }
        NumberAnimation { target: change.moving ? stage : readings; property: change.moving ? "fade" : "opacity"; to: 1; duration: 620 }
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
        interval: 11000; running: true; repeat: true
        onTriggered: {
            change.moving = (++win.turns % 2 === 0)
            change.restart()
        }
    }
    Timer { interval: 60000; running: true; repeat: true; onTriggered: win.poll() }

    Component.onCompleted: {
        stage.x = 64 + Math.round(Math.random() * (width - stage.width - 128))
        stage.y = 56 + Math.round(Math.random() * (height - stage.height - 112))
        poll()
    }
}
