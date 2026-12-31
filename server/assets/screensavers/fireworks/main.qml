// Fireworks. One clock drives four overlapping shells. The GPU reconstructs
// each trail from the star's flight, so there is no particle history to store.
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
    property real seed: Math.random() * 256
    property real elapsed: 0
    NumberAnimation on elapsed { from: 0; to: 409.6; duration: 409600; loops: Animation.Infinite }

    // Parameters stay fixed from lift to burnout, including across the clock wrap.
    function noise(n) {
        var v = Math.sin(n * 137.493 + seed) * 43758.545
        return v - Math.floor(v)
    }

    property var offsets: [1.95, 0.34, 4.87, 3.95]
    // Shell colours paired with a contrasting centre.
    property var colours: [
        "#ff4259", "#ffc061", "#57bfff", "#ff79af", "#71ffca", "#c58aff", "#ffd780", "#68ecff"
    ]

    property string physics: "
        uniform highp mat4 qt_Matrix;
        attribute highp vec4 qt_Vertex;
        attribute highp vec2 qt_MultiTexCoord0;
        uniform highp float age;
        uniform highp float radius;
        uniform highp float seed;
        uniform highp float kind;
        uniform highp vec2 origin;
        uniform lowp vec4 outer;
        uniform lowp vec4 inner;
        varying mediump vec4 spark;
        varying mediump vec3 tint;
        const float tau = 6.2831853;

        vec3 sphere(float i, float n) {
            float z = 1.0 - 2.0 * (i + 0.5) / n;
            float a = 2.399963 * i + seed;
            float r = sqrt(max(0.0, 1.0 - z*z));
            return vec3(r*cos(a),r*sin(a),z);
        }

        vec3 velocity(float id, vec3 hash) {
            // A peony with a second sphere inside it.
            bool core = id >= 108.0;
            vec3 v = core ? sphere(id-108.0,36.0)*0.46 : sphere(id,108.0);
            tint = core ? inner.rgb : outer.rgb;
            if (kind == 1.0) {
                // Two inclined rings surround a small central burst.
                if (!core) {
                    float ring = floor(id/54.0);
                    float a = (id - ring*54.0)*tau/54.0;
                    float tilt = 0.44 + 0.42*ring;
                    v = vec3(cos(a),sin(a)*sin(tilt),sin(a)*cos(tilt))*(1.1-0.26*ring);
                    tint = mix(outer.rgb,inner.rgb,ring);
                }
            } else if (kind == 2.0) {
                // Long hanging willow branches.
                v = sphere(id,144.0) * (0.62+0.48*hash.z);
                v.y -= 0.17;
                tint = mix(vec3(1.0,0.39,0.065),vec3(1.0,0.88,0.46),hash.x);
            } else if (kind == 3.0) {
                // Twelve brocade spokes, each with its own spray of stars.
                v = sphere(floor(id/12.0),12.0) + (hash-0.5)*0.16;
                tint = mix(outer.rgb,vec3(1.0,0.72,0.27),hash.y);
            }
            float roll = kind == 2.0 ? 0.0 : seed * 0.71;
            v.xy = mat2(cos(roll),sin(roll),-sin(roll),cos(roll))*v.xy;
            return v * (0.96 + 0.08*hash.y);
        }

        vec2 position(vec3 v, float t, vec3 hash) {
            float d = 1.0 - exp(-1.72*t);
            vec3 p = v*d;
            if (kind == 3.0) {
                float split = max(0.0,t-0.77-hash.x*0.15);
                p += sphere(floor(hash.z*36.0),36.0) * (1.0-exp(-3.4*split))*0.29;
            }
            p.x += 0.055*t*t*sin(seed) + 0.012*t*sin(5.0*t+hash.y*tau);
            p.y += (kind == 2.0 ? 0.14 : 0.085)*t*t - 0.09*t;
            return origin + radius * p.xy / (1.0 - 0.28*p.z);
        }

    "

    property string flight: physics + "
        void main() {
            // Each strand is a triangle strip with coincident vertices at
            // both ends. The two triangles linking it to the next have no area.
            float row = floor(qt_MultiTexCoord0.y * 2303.0 + 0.5);
            float id = floor(row / 16.0);
            float part = mod(row,16.0);
            float side = 2.0*qt_MultiTexCoord0.x - 1.0;
            if (part == 0.0 || part == 11.0 || part == 12.0 || part == 15.0) side = 0.0;
            vec3 hash = fract(sin(vec3(8.721,5.873,12.58)*(id+seed))*1943.3);
            vec3 v = velocity(id, hash);
            bool head = part >= 12.0;
            float life = (kind == 2.0 ? 3.45 : 2.34)*(0.66+hash.y*0.43);
            if (age > life+0.39) {
                gl_Position = vec4(-2.0,-2.0,0.0,1.0);
                return;
            }
            float span = kind == 2.0 ? 1.54 : (kind == 1.0 ? 0.55 : 1.18);
            float u = head ? 1.0 : clamp((part-1.0)/9.0,0.0,1.0);
            float t = age - (1.0-u)*min(age,span);
            vec2 p = position(v,t,hash);
            float energy = 1.0-smoothstep(life*0.52,life+0.39,age);
            if (kind == 3.0) {
                float breakLight = 1.0-smoothstep(0.0,0.21,abs(age-0.77-hash.x*0.15));
                tint = mix(tint,vec3(1.0,0.95,0.72),breakLight);
                energy *= 0.72 + 0.65*breakLight;
            }
            float depth = 1.0 + 0.34*v.z;
            float bright = 0.65+0.35*hash.x;
            tint = mix(tint,vec3(1.0,0.78,0.42),smoothstep(life*0.52,life,t));
            if (head) {
                float y = clamp(part-13.0,0.0,1.0)*2.0-1.0;
                float pulse = sin(t*(15.0+hash.x*18.0)+hash.z*tau);
                float size = (7.6+5.9*hash.x)*depth*(0.58+0.42*energy);
                p += vec2(side,y)*size;
                spark = vec4(side,y,energy*bright*(0.84+0.33*pulse),-1.0);
            } else {
                vec2 tangent = position(v,t+0.018,hash)-p;
                vec2 normal = vec2(-tangent.y,tangent.x)*inversesqrt(dot(tangent,tangent)+0.0001);
                p += normal*side*(1.6+1.95*u)*depth;
                spark = vec4(side,u,energy*bright*(0.24+0.76*u)*u, t*31.0+hash.x*13.0);
            }
            gl_Position = qt_Matrix * vec4(p,0.0,1.0);
        }
    "

    // Hot fragments shed from the main stars decelerate and drift away.
    // Draw only their small quads. No full-screen blur or feedback buffer.
    property string embers: physics + "
        void main() {
            float row = floor(qt_MultiTexCoord0.y*1727.0+0.5);
            float n = floor(row/4.0);
            float part = mod(row,4.0);
            vec2 uv = vec2(qt_MultiTexCoord0.x,part-1.0)*2.0-1.0;
            if (part < 0.5 || part > 2.5) uv = vec2(0.0);
            float id = mod(n,144.0);
            vec3 hash = fract(sin(vec3(8.721,5.873,12.58)*(id+seed))*1943.3);
            vec3 v = velocity(id,hash);
            vec3 drift = fract(sin(vec3(17.523,3.943,7.172)*(n+seed))*2941.3);
            float birth = (0.08+1.6*drift.x)*(kind == 2.0 ? 1.42 : 1.0);
            float t = age-birth;
            if (t < 0.0 || t >= 1.2) {
                gl_Position = vec4(-2.0,-2.0,0.0,1.0);
                return;
            }
            vec2 p = position(v,birth,hash);
            p += (drift.yz-0.5)*(90.0*t) + vec2(0.0,61.0*t*t);
            float glint = 0.5+0.5*cos(26.0*t+drift.y*31.0);
            float glow = (1.0-smoothstep(0.0,1.2,t))*(0.33+0.94*glint*glint);
            tint = mix(tint,vec3(1.0,0.72,0.29),0.5);
            spark = vec4(uv,glow,-1.0);
            gl_Position = qt_Matrix * vec4(p+uv*(4.6+4.5*drift.x),0.0,1.0);
        }
    "

    property string lift: "
        uniform highp mat4 qt_Matrix;
        attribute highp vec4 qt_Vertex;
        attribute highp vec2 qt_MultiTexCoord0;
        uniform highp float age;
        uniform highp float slant;
        uniform highp vec2 origin;
        varying mediump vec4 spark;
        varying mediump vec3 tint;
        void main() {
            float row = floor(qt_MultiTexCoord0.y*383.0+0.5);
            float id = floor(row/4.0);
            float part = mod(row,4.0);
            vec2 uv = vec2(qt_MultiTexCoord0.x,part-1.0)*2.0-1.0;
            if (part < 0.5 || part > 2.5) uv = vec2(0.0);
            float lag = id/96.0;
            float trail = 0.96*lag*lag;
            float t = max(0.0,trail-age)/1.28;
            vec2 p = origin + vec2(slant*t, (1120.0-origin.y)*t*(0.42+0.58*t));
            p += vec2(sin(id*32.9+age*6.0),cos(id*17.3))*lag*lag*28.0;
            float strength = (1.0-lag)*(1.0-smoothstep(trail,trail+0.04,age))*(1.0-smoothstep(0.0,0.34,age));
            float size = id < 0.5 ? 24.0 : 4.5+2.9*sin(id*43.1);
            tint = vec3(1.0,0.51+0.34*strength,0.22);
            spark = vec4(uv,strength*(0.65+0.35*cos(id*27.2)),-1.0);
            gl_Position = qt_Matrix*vec4(p+uv*size,0.0,1.0);
        }
    "

    property string starlight: "
        varying mediump vec4 spark;
        varying mediump vec3 tint;
        uniform lowp float qt_Opacity;
        void main() {
            mediump float x = spark.x;
            mediump float d = x*x;
            mediump float light;
            mediump vec3 rgb = tint;
            if (spark.w < 0.0) {
                d += spark.y*spark.y;
                light = max(0.0,1.0-d)*(0.45/(1.0+6.0*d)+1.85/(1.0+76.0*d));
                rgb = mix(tint,vec3(1.0),max(0.0,1.0-28.0*d));
            } else {
                mediump float dust = abs(fract(spark.w)-0.5);
                light = (0.54+0.71/(1.0+130.0*dust*dust))*(1.0-d)/(1.0+6.0*d);
            }
            mediump float intensity = light * spark.z * qt_Opacity;
            gl_FragColor = vec4(rgb*intensity,intensity*0.28);
        }
    "

    // Low-frequency smoke lit by the burst. Evaluate the ripples at the
    // vertices of a small grid rather than sampling noise for every pixel.
    property string smoke: "
        uniform highp mat4 qt_Matrix;
        attribute highp vec4 qt_Vertex;
        attribute highp vec2 qt_MultiTexCoord0;
        uniform highp float age;
        uniform highp float seed;
        varying mediump vec3 cloud;
        void main() {
            vec2 q = qt_MultiTexCoord0*2.0-1.0;
            float d = dot(q,q);
            vec2 p = q*(1.35-0.39*age) + vec2(seed,age*0.13);
            float w = sin(8.0*p.x+cos(11.0*p.y+seed)+age);
            float h = sin(13.0*p.y+2.1*w+cos(p.x*9.0));
            float fog = (0.62+0.22*w+0.15*h)*max(0.0,1.0-d);
            cloud = vec3(q,fog);
            gl_Position = qt_Matrix*qt_Vertex;
        }
    "

    Item {
        id: sky
        anchors.fill: parent
        Rectangle { anchors.fill: parent; color: "black" }
        Repeater {
            model: 4
            delegate: Item {
                id: shell
                anchors.fill: parent
                // A solo, a reply and a quicker pair. Keep the slot stagger fixed
                // while jittering individual launches within their quiet interval.
                property real clock: win.elapsed + win.offsets[index]
                property real age: clock % 6.4 - 1.28 - 0.45*win.noise(shot+19)
                property int shot: (Math.floor(clock/6.4) * 4 + index + (index < 2 ? 0 : 252)) % 256
                property int kind: Math.floor(win.noise(shot+7)*4)
                property int colourIndex: Math.floor(win.noise(shot+31)*8)
                property real scalePx: 288 + win.noise(shot+1)*202
                property real centreX: 366 + 1188*((shot*0.618034+win.seed)%1)
                property real centreY: 306 + win.noise(shot+12)*224
                property real slant: 410*(win.noise(shot+2)-0.5)
                property color hue: kind === 2 ? "#ffb34e" : win.colours[colourIndex]
                property real gain: win.level ? 1 : 0.54

                ShaderEffect {
                    visible: shell.age > -1.28 && shell.age < 0.34
                    anchors.fill: parent
                    property real age: shell.age
                    property real slant: shell.slant
                    property point origin: Qt.point(shell.centreX,shell.centreY)
                    mesh: GridMesh { resolution: Qt.size(1,383) }
                    vertexShader: win.lift
                    fragmentShader: win.starlight
                    opacity: shell.gain
                }

                ShaderEffect {
                    visible: shell.age >= 0 && shell.age < 2
                    mesh: GridMesh { resolution: Qt.size(32,32) }
                    vertexShader: win.smoke
                    property real seed: shell.shot
                    property real age: shell.age
                    property color hue: shell.hue
                    width: shell.scalePx*1.64
                    height: width
                    x: shell.centreX - width/2
                    y: shell.centreY - height/2
                    opacity: shell.gain
                    fragmentShader: "
                        varying mediump vec3 cloud;
                        uniform highp float age;
                        uniform lowp vec4 hue;
                        uniform lowp float qt_Opacity;
                        void main() {
                            mediump vec2 q = cloud.xy;
                            mediump float d = dot(q,q);
                            mediump float fire = max(0.0,1.0-age*3.8);
                            mediump float haze = (1.0-0.5*age)*cloud.z/(1.0+4.0*d);
                            mediump float glow = fire*fire/(1.0+110.0*d) + 0.32*haze;
                            gl_FragColor = qt_Opacity * glow * vec4(mix(hue.rgb,vec3(1.0),fire),0.4);
                        }
                    "
                }

                Repeater {
                    model: 2
                    delegate: ShaderEffect {
                        anchors.fill: parent
                        visible: age >= 0 && age < (kind === 2 ? 4.2 : 3)
                        opacity: shell.gain
                        property real age: shell.age
                        property real kind: shell.kind
                        property real radius: shell.scalePx
                        property real seed: win.noise(shell.shot+6)*31
                        property point origin: Qt.point(shell.centreX,shell.centreY)
                        property color outer: shell.hue
                        property color inner: win.colours[(shell.colourIndex+3)%8]
                        mesh: GridMesh { resolution: Qt.size(1,index === 0 ? 2303 : 1727) }
                        vertexShader: index === 0 ? win.flight : win.embers
                        fragmentShader: win.starlight
                    }
                }
            }
        }
    }
}
