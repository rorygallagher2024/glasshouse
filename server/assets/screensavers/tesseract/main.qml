/*
 * Tesseract screen saver: a four-dimensional cube turning through the fourth
 * dimension, drawn as fine lines of light on black.
 *
 * All of it is worked out on the graphics chip, in one mesh: 32 edges and 16
 * corners, a flat strip each. The vertex shader turns the corners in the XW,
 * ZW and YW planes, projects them from 4D to 3D and from 3D to the screen, and
 * lays each strip along its edge. The fragment shader draws the line and the
 * wider faint one round it. Only the time is set from here. As QML items moved
 * from script, the same picture took most of one core on a B8.
 *
 * The far edges are thinner, fainter and more violet than the near ones.
 *
 * Kind to the panel: the background is black, every line moves all the time,
 * and the whole figure drifts gently about the middle of the screen.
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

    // Dim or bright, written in when the screen saver is staged. Dim lowers
    // the colours themselves as well as the alpha.
    property int level: __TVWEB_LEVEL__

    // Seconds, round a three-hour cycle that every period in the shader
    // divides, so nothing jumps when it starts again.
    property real elapsed: 0
    NumberAnimation on elapsed { from: 0; to: 10800; duration: 10800000; loops: Animation.Infinite }

    ShaderEffect {
        anchors.fill: parent
        property real time: win.elapsed
        property real gain: win.level > 0 ? 1.0 : 0.6
        // Four rows of two points for each of the 48 strips. The first and last
        // fold to one point, so nothing is drawn between one strip and the next.
        mesh: GridMesh { resolution: Qt.size(1, 191) }

        vertexShader: "
            uniform highp mat4 qt_Matrix;
            attribute highp vec4 qt_Vertex;
            attribute highp vec2 qt_MultiTexCoord0;
            uniform highp float time;
            uniform highp float gain;
            varying mediump vec3 line;
            varying mediump vec4 body;
            varying mediump vec3 light;

            // An angle that goes round once in this many seconds.
            highp float phase(highp float period) {
                return mod(time, period) * 6.2831853 / period;
            }
            highp mat2 turn(highp float a) {
                highp float c = cos(a), s = sin(a);
                return mat2(c, s, -s, c);
            }
            // A corner of the tesseract, in pixels from the middle of the
            // figure, and its depth from 0 (far) to 1 (near).
            highp vec3 project(highp vec4 p) {
                p.xw = turn(phase(240.0)) * p.xw;
                p.zw = turn(phase(360.0) + 0.6) * p.zw;
                p.yw = turn(0.35 * sin(phase(450.0))) * p.yw;
                highp vec3 q = p.xyz / (3.6 - p.w);
                q.xz = turn(phase(540.0)) * q.xz;
                q.yz = turn(0.42 + 0.22 * sin(phase(300.0))) * q.yz;
                return vec3(vec2(q.x, -q.y) * 2800.0 / (4.6 - q.z),
                            clamp(0.5 + 0.22 * p.w + 0.9 * q.z, 0.0, 1.0));
            }
            void main() {
                highp float row = floor(qt_MultiTexCoord0.y * 191.0 + 0.5);
                highp float id = floor(row / 4.0);
                highp float part = row - id * 4.0;
                highp float side = part < 0.5 || part > 2.5 ? -1.0 : qt_MultiTexCoord0.x * 2.0 - 1.0;

                // The two corners this strip joins: for the last 16, the same one.
                bool isEdge = id < 31.5;
                highp float axis = floor(id / 8.0);
                highp float n = isEdge ? id - axis * 8.0 : id - 32.0;
                highp vec4 bits = mod(floor(n / vec4(1.0, 2.0, 4.0, 8.0) + 0.01), 2.0) * 2.0 - 1.0;
                highp vec4 from = bits;
                highp vec4 along = vec4(0.0);
                if (isEdge) {
                    if (axis < 0.5) { from = vec4(-1.0, bits.xyz); along.x = 2.0; }
                    else if (axis < 1.5) { from = vec4(bits.x, -1.0, bits.yz); along.y = 2.0; }
                    else if (axis < 2.5) { from = vec4(bits.xy, -1.0, bits.z); along.z = 2.0; }
                    else { from = vec4(bits.xyz, -1.0); along.w = 2.0; }
                }
                highp vec3 a = project(from);
                highp vec3 b = project(from + along);
                highp float depth = 0.5 * (a.z + b.z);

                // Half the width of the line and of its glow, and how solid each is.
                body = isEdge
                    ? vec4(0.5 + 0.8 * depth, 3.5 + 4.5 * depth, 0.30 + 0.65 * depth, 0.05 + 0.10 * depth)
                    : vec4(1.25 + 1.75 * depth, 6.0 + 7.0 * depth, 0.45 + 0.55 * depth, 0.05 + 0.10 * depth);
                light = gain * (vec3(0.46, 0.32, 0.96) + vec3(0.36, 0.60, 0.04) * depth);

                highp float span = distance(a.xy, b.xy);
                highp vec2 way = span > 0.001 ? (b.xy - a.xy) / span : vec2(1.0, 0.0);
                highp float reach = body.y + 1.0;
                highp float at = part < 1.5 ? -reach : span + reach;
                line = vec3(-at, at - span, side * reach);
                highp vec2 middle = vec2(960.0 + 90.0 * sin(phase(600.0)), 540.0 + 45.0 * sin(phase(450.0) + 1.0));
                gl_Position = qt_Matrix * vec4(middle + a.xy + way * at + vec2(-way.y, way.x) * side * reach, 0.0, 1.0);
            }
        "
        fragmentShader: "
            uniform lowp float qt_Opacity;
            varying mediump vec3 line;
            varying mediump vec4 body;
            varying mediump vec3 light;
            void main() {
                // How far from the line, round its ends too, in pixels.
                mediump float off = length(vec2(max(max(line.x, line.y), 0.0), line.z));
                mediump float core = body.z * clamp(body.x + 0.5 - off, 0.0, 1.0);
                mediump float glow = body.w * clamp(body.y + 0.5 - off, 0.0, 1.0);
                mediump float a = core + glow * (1.0 - core);
                gl_FragColor = qt_Opacity * vec4(light * a, a);
            }
        "
    }
}
