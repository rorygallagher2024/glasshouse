// A slow flight across a dust lane. Only the meteors need a script timer.
import QtQuick 2.4
import QtQuick.Particles 2.0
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

    property int level: __TVWEB_LEVEL__
    property real attenuation: level > 0 ? 1 : 1.85

    // A single cloud texture keeps the cost of the distant dust independent
    // of its detail. Offset the orbits so the camera never stops at both axes.
    Image {
        id: dust
        source: "dust.jpg"
        width: 2400
        height: 1440
        opacity: win.level > 0 ? 1 : 0.55
        smooth: true
        SequentialAnimation on x {
            loops: Animation.Infinite
            NumberAnimation { from: -470; to: -10; duration: 126000; easing.type: Easing.InOutSine }
            NumberAnimation { from: -10; to: -470; duration: 126000; easing.type: Easing.InOutSine }
        }
        SequentialAnimation on y {
            loops: Animation.Infinite
            NumberAnimation { from: -180; to: -350; duration: 47000; easing.type: Easing.OutSine }
            NumberAnimation { from: -350; to: -10; duration: 94000; easing.type: Easing.InOutSine }
            NumberAnimation { from: -10; to: -180; duration: 47000; easing.type: Easing.InSine }
        }
    }

    ParticleSystem {
        id: sys
        anchors.fill: parent
    }

    // Negative proportional velocities send each star away from the same
    // vanishing point. Near stars travel further as they brighten.
    ImageParticle {
        system: sys
        groups: ["distant"]
        source: "star.png"
        color: Qt.darker("#a6cafa", win.attenuation)
        colorVariation: 0.09
    }
    Emitter {
        system: sys
        group: "distant"
        width: win.width; height: win.height
        startTime: 27000
        emitRate: 72
        lifeSpan: 27000; lifeSpanVariation: 5400
        size: 2; sizeVariation: 1; endSize: 4
        velocity: TargetDirection {
            targetX: 1070; targetY: 472
            proportionalMagnitude: true
            magnitude: -0.004
        }
    }

    ImageParticle {
        system: sys
        groups: ["middle"]
        source: "star.png"
        color: Qt.darker("#d6e6ff", win.attenuation)
        colorVariation: 0.09
    }
    Emitter {
        system: sys
        group: "middle"
        width: win.width; height: win.height
        startTime: 20200
        emitRate: 25
        lifeSpan: 20200; lifeSpanVariation: 4040
        size: 3; sizeVariation: 1; endSize: 8
        velocity: TargetDirection {
            targetX: 1070; targetY: 472
            proportionalMagnitude: true
            magnitude: -0.013
        }
    }

    ImageParticle {
        system: sys
        groups: ["foreground"]
        source: "star.png"
        color: Qt.darker("#fff2df", win.attenuation)
        colorVariation: 0.09
    }
    Emitter {
        system: sys
        group: "foreground"
        width: win.width; height: win.height
        startTime: 16200
        emitRate: 5.2
        lifeSpan: 16200; lifeSpanVariation: 3240
        size: 5; sizeVariation: 2; endSize: 15
        velocity: TargetDirection {
            targetX: 1070; targetY: 472
            proportionalMagnitude: true
            magnitude: -0.038
        }
    }

    ImageParticle {
        system: sys
        groups: ["glints"]
        source: "glint.png"
        color: Qt.darker("#adcfff", win.attenuation)
        colorVariation: 0.09
    }
    Emitter {
        system: sys
        group: "glints"
        width: win.width; height: win.height
        startTime: 19100
        emitRate: 1.25
        lifeSpan: 19100; lifeSpanVariation: 3820
        size: 24; sizeVariation: 9; endSize: 72
        velocity: TargetDirection {
            targetX: 1070; targetY: 472
            proportionalMagnitude: true
            magnitude: -0.016
        }
    }

    ImageParticle {
        system: sys
        groups: ["gold"]
        source: "glint.png"
        color: Qt.darker("#ffd6ac", win.attenuation)
        colorVariation: 0.09
    }
    Emitter {
        system: sys
        group: "gold"
        width: win.width; height: win.height
        startTime: 16300
        emitRate: 0.55
        lifeSpan: 16300; lifeSpanVariation: 3260
        size: 22; sizeVariation: 5; endSize: 52
        velocity: TargetDirection {
            targetX: 1070; targetY: 472
            proportionalMagnitude: true
            magnitude: -0.021
        }
    }

    // Two gradient strips and a glowing head give the meteor a continuous
    // trail even when it travels dozens of pixels between frames.
    Item {
        id: trajectory
        Item {
            id: meteor
            opacity: 0
            // The gradient runs down the local y axis, rotated behind the head.
            Item {
                rotation: 90
                scale: Math.min(1, meteor.x / 540)
                Rectangle {
                    x: -5; width: 10; height: 370
                    gradient: Gradient {
                        GradientStop { position: 0; color: "#808fdcff" }
                        GradientStop { position: 0.22; color: "#205daaff" }
                        GradientStop { position: 1; color: "#004074ff" }
                    }
                }
                Rectangle {
                    x: -1; width: 2; height: 540
                    gradient: Gradient {
                        GradientStop { position: 0; color: "#ffffff" }
                        GradientStop { position: 0.36; color: "#908bdbff" }
                        GradientStop { position: 1; color: "#007a95ff" }
                    }
                }
            }
            Image {
                source: "glint.png"
                width: 90; height: 90; x: -45; y: -45
                // Mipmaps keep this lone small Image out of Qt's texture atlas.
                // Avoiding the atlas saves about 10 MiB on the B8.
                mipmap: true
            }
        }
    }

    ParallelAnimation {
        id: streak
        NumberAnimation { target: meteor; property: "x"; from: 0; to: 1660; duration: 1120 }
        SequentialAnimation {
            NumberAnimation { target: meteor; property: "opacity"; from: 0; to: win.level ? 1 : 0.55; duration: 300; easing.type: Easing.InQuad }
            NumberAnimation { target: meteor; property: "opacity"; to: 0; duration: 820; easing.type: Easing.OutQuad }
        }
    }

    Timer {
        interval: 3500
        running: true
        onTriggered: {
            var left = Math.random() < 0.68;
            var tilt = 16 + Math.random() * 28;
            trajectory.rotation = left ? 180 - tilt : tilt;
            trajectory.x = (left ? 1110 : -150) + Math.random() * 950;
            trajectory.y = -50 + Math.random() * 420;
            streak.restart();
            interval = 11000 + Math.random() * 9000;
            restart();
        }
    }
}
