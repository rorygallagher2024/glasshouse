/*
 * City lights seen through a defocused lens. All planes share one aperture
 * texture. Qt Quick handles motion, size and fading without a script timer.
 */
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
    property real attenuation: level > 0 ? 1 : 2.1

    ParticleSystem {
        id: sys
        anchors.fill: parent
    }

    // Rotate the lights to use textured quads on GPUs with small point limits.
    // Keep the wider, softer lights sparse to limit the pixels blended.
    ImageParticle {
        system: sys
        groups: ["harbour"]
        source: "bokeh.png"
        color: Qt.darker("#36a9bd", win.attenuation)
        colorVariation: 0.025
        rotationVariation: 180
    }
    ImageParticle {
        system: sys
        groups: ["lanterns"]
        source: "bokeh.png"
        color: Qt.darker("#ff964b", win.attenuation)
        colorVariation: 0.025
        rotationVariation: 180
    }
    ImageParticle {
        system: sys
        groups: ["brake"]
        source: "bokeh.png"
        color: Qt.darker("#ff4931", win.attenuation)
        colorVariation: 0.025
        rotationVariation: 180
    }
    ImageParticle {
        system: sys
        groups: ["pearl"]
        source: "bokeh.png"
        color: Qt.darker("#ffdeae", win.attenuation)
        colorVariation: 0.025
        rotationVariation: 180
    }
    ImageParticle {
        system: sys
        groups: ["blue"]
        source: "bokeh.png"
        color: Qt.darker("#315b91", win.attenuation)
        colorVariation: 0.025
        rotationVariation: 180
    }
    ImageParticle {
        system: sys
        groups: ["copper"]
        source: "bokeh.png"
        color: Qt.darker("#b45431", win.attenuation)
        colorVariation: 0.025
        rotationVariation: 180
    }

    // Distant lights drift slowly. Passing headlights move in opposite
    // directions, growing or shrinking through the focal plane.
    Emitter {
        system: sys
        group: "blue"
        startTime: 26000
        x: 100; y: 160; width: 1990; height: 540
        emitRate: 1.62
        lifeSpan: 26000; lifeSpanVariation: 5200
        size: 36; sizeVariation: 26; endSize: 51
        velocity: PointDirection { x: -3; y: 0; xVariation: 2; yVariation: 2 }
    }
    Emitter {
        system: sys
        group: "pearl"
        startTime: 17500
        x: 120; y: 420; width: 2040; height: 230
        emitRate: 1.4
        lifeSpan: 17500; lifeSpanVariation: 3500
        size: 26; sizeVariation: 16; endSize: 61
        velocity: PointDirection { x: -7; y: -1; xVariation: 2; yVariation: 2 }
    }
    Emitter {
        system: sys
        group: "harbour"
        startTime: 19500
        x: -290; y: 280; width: 1200; height: 495
        emitRate: 0.94
        lifeSpan: 19500; lifeSpanVariation: 3900
        size: 197; sizeVariation: 106; endSize: 58
        velocity: PointDirection { x: 9; y: 1; xVariation: 2; yVariation: 2 }
    }
    Emitter {
        system: sys
        group: "lanterns"
        startTime: 16500
        x: 850; y: 310; width: 1550; height: 492
        emitRate: 1.08
        lifeSpan: 16500; lifeSpanVariation: 3300
        size: 86; sizeVariation: 45; endSize: 214
        velocity: PointDirection { x: -14; y: -3; xVariation: 4; yVariation: 2 }
    }
    Emitter {
        system: sys
        group: "brake"
        startTime: 12500
        x: 165; y: 626; width: 2030; height: 190
        emitRate: 0.8
        lifeSpan: 12500; lifeSpanVariation: 2500
        size: 64; sizeVariation: 32; endSize: 114
        velocity: PointDirection { x: -32; y: 0; xVariation: 8; yVariation: 2 }
    }
    Emitter {
        system: sys
        group: "pearl"
        startTime: 15600
        x: -340; y: 440; width: 2220; height: 315
        emitRate: 0.75
        lifeSpan: 15600; lifeSpanVariation: 3100
        size: 128; sizeVariation: 76; endSize: 57
        velocity: PointDirection { x: 19; y: 3; xVariation: 5; yVariation: 2 }
    }
    Emitter {
        system: sys
        group: "blue"
        startTime: 17800
        x: -690; y: 20; width: 1610; height: 1030
        emitRate: 0.37
        lifeSpan: 17800; lifeSpanVariation: 3500
        size: 273; sizeVariation: 142; endSize: 447
        velocity: PointDirection { x: 38; y: 5; xVariation: 10; yVariation: 2 }
    }
    Emitter {
        system: sys
        group: "copper"
        startTime: 14300
        x: 860; y: 120; width: 1820; height: 985
        emitRate: 0.29
        lifeSpan: 14300; lifeSpanVariation: 2800
        size: 370; sizeVariation: 148; endSize: 220
        velocity: PointDirection { x: -43; y: -4; xVariation: 11; yVariation: 2 }
    }
}
