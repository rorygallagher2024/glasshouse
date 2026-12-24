/*
 * radio-scene.js - the wireframe glasshouse behind the radio screen's words
 *
 * A glasshouse on a wire ground, drawn by the TV's graphics chip (WebGL 1).
 * Where the TV lets its sound be read (/api/audio/levels), each bay of the
 * house lights with a part of the music, bass at one end and treble at the
 * other, the frame flashes on the beat, and rings run out from the walls. The
 * beat is told ahead from the tempo once that is known, so that it is on time
 * and not late by the time a reading takes. Elsewhere, or in silence, a slow light passes through the house and slow rings leave it.
 * Loaded by home-iptv-ui.js once this radio screen is chosen. Strict ES5.
 *
 * RadioScene.start(canvas, { hidden: function, still: function }) gives { stop },
 * or null where the TV cannot draw it. Nothing is drawn or asked for while
 * hidden() is true. While still() is, the last picture stays and the sound is
 * followed, so that it goes on in time with the music.
 */
(function () {
  'use strict';
  var HALF = 1, DEEP = 1.75, EAVES = 1.05, RIDGE = 1.8, BAYS = 8;
  // The ground: CELLS squares of STEP each way. RINGS past levels, a ring passing one in RING_MS.
  var CELLS = 36, STEP = 0.36, RINGS = 24, RING_MS = 50;
  var POLL_MS = 60, BUILD_SECONDS = 3;
  // A step longer than this is a stop, not a slow frame: the movement goes on from there.
  var STOP_MS = 100;
  // Where the TV's sound is known before it is heard, it is drawn this long before its time:
  // about what a frame takes to reach the screen.
  var SHOW_MS = 40;
  // A TV that cannot draw at every refresh (this slow over SLOW_FRAMES, twice) draws at every second one, evenly.
  var SLOW_MS = 22, SLOW_FRAMES = 90;
  // Answers without sound, or refused, before the screen moves by itself.
  var QUIET_POLLS = 30, REFUSED_POLLS = 3, ASK_AGAIN_MS = 30000, SAVER_ASK_MS = 1000;

  var PLACE = [
    'uniform vec2 uTurn, uTilt, uShift;',
    'uniform float uAspect, uRing[' + RINGS + '];',
    // The lift of the ground this far from the walls.
    'float ring(float r) {',
    '  float at = clamp(r * 4.0, 0.0, ' + (RINGS - 2) + '.0);',
    '  int i = int(at);',
    '  return mix(uRing[i], uRing[i + 1], fract(at));',
    '}',
    // x right, y up and w away from the eye, of a point of the ground or the house.
    'vec4 place(vec3 p) {',
    '  vec2 g = vec2(p.x * uTurn.y + p.z * uTurn.x, p.z * uTurn.y - p.x * uTurn.x);',
    '  float y = p.y - 0.72;',
    '  float w = 7.4 - (y * uTilt.x + g.y * uTilt.y);',
    '  return vec4(g.x * 2.7 / uAspect + uShift.x * w, (y * uTilt.y - g.y * uTilt.x) * 2.7 + uShift.y * w, 0.0, w);',
    '}'
  ].join('\n');

  // A line is a thin quad with soft edges: WebGL's own lines are one hard pixel wide.
  var LINE_V = [
    'attribute vec3 aFrom, aTo;',
    'attribute vec4 aLine;', // which end, which side, strength, when it is built (ground: under 0)
    'uniform vec2 uSize;',
    'uniform float uBuilt, uPulse;',
    PLACE,
    'float away(vec2 p) { return length(max(abs(p) - vec2(' + HALF.toFixed(2) + ', ' + DEEP.toFixed(2) + '), 0.0)); }',
    'varying float vSide, vInk;',
    'void main() {',
    '  vec3 a = aFrom, b = aTo;',
    '  float ink = aLine.z;',
    '  if (aLine.w < 0.0) {',
    '    float ra = length(a.xz), rb = length(b.xz);',
    '    float da = away(a.xz), db = away(b.xz);',
    '    a.y = ring(da) * smoothstep(0.0, 0.4, da);',
    '    b.y = ring(db) * smoothstep(0.0, 0.4, db);',
    '    float r = aLine.x < 0.5 ? ra : rb;',
    '    float lift = aLine.x < 0.5 ? a.y : b.y;',
    '    ink *= (1.0 - smoothstep(1.5, 6.3, r)) * smoothstep(r - 1.0, r, uBuilt * 14.0) * (0.55 + clamp(lift * 3.2, 0.0, 1.6));',
    '  } else {',
    '    float grown = clamp((uBuilt - aLine.w * 0.75) * 4.0, 0.0, 1.0);',
    '    b = mix(a, b, grown);',
    '    ink *= step(0.001, grown) * (0.8 + uPulse * 0.9);',
    '  }',
    '  vec4 pa = place(a), pb = place(b);',
    '  if (min(pa.w, pb.w) < 0.6) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
    '  vec2 sa = pa.xy / pa.w * uSize, sb = pb.xy / pb.w * uSize, along = sb - sa;',
    '  float len = length(along);',
    '  along = len > 0.001 ? along / len : vec2(1.0, 0.0);',
    '  vec4 p = aLine.x < 0.5 ? pa : pb;',
    '  vec2 at = (aLine.x < 0.5 ? sa : sb) + vec2(-along.y, along.x) * aLine.y * 3.0;',
    '  vSide = aLine.y * 1.5;',
    // Nearer lines stand out, and all of them fade towards the words along the bottom.
    '  vInk = ink * clamp(1.75 - p.w * 0.12, 0.25, 1.15) * mix(0.3, 1.0, smoothstep(-0.75, -0.2, p.y / p.w));',
    '  gl_Position = vec4(at / uSize, 0.0, 1.0);',
    '}'
  ].join('\n');
  var LINE_F = [
    'precision mediump float;',
    'uniform vec3 uInk;',
    'varying float vSide, vInk;',
    'void main() { gl_FragColor = vec4(uInk * vInk * clamp(1.45 - abs(vSide), 0.0, 1.0), 1.0); }'
  ].join('\n');
  var GLASS_V = [
    'attribute vec4 aPane;', // where, and its bay
    'uniform float uBand[' + BAYS + '], uBuilt, uPulse;',
    PLACE,
    'varying float vInk;',
    'void main() {',
    '  vInk = (0.012 + uPulse * 0.03 + uBand[int(aPane.w)] * 0.34) * clamp(uBuilt * 4.0 - 3.0, 0.0, 1.0) * (0.45 + aPane.y * 0.4);',
    '  gl_Position = place(aPane.xyz);',
    '}'
  ].join('\n');
  var GLASS_F = 'precision mediump float;\nuniform vec3 uInk;\nvarying float vInk;\nvoid main() { gl_FragColor = vec4(uInk * vInk, 1.0); }';

  // The lines as [from, to, strength, when built], and the panes as triangles.
  function model() {
    var lines = [], glass = [], i, j;
    function line(a, b, ink, at) { lines.push([a, b, ink, at]); }
    function pane(a, b, c, d, bay) {
      [a, b, c, a, c, d].forEach(function (p) { glass.push(p[0], p[1], p[2], bay); });
    }
    function roof(x) { return EAVES + (RIDGE - EAVES) * (1 - Math.abs(x)); }
    function along(n) { return -DEEP + 2 * DEEP * n / BAYS; }
    for (i = 0; i <= BAYS; i++) {
      var z = along(i), end = i === 0 || i === BAYS, late = i / BAYS * 0.25;
      [-HALF, HALF].forEach(function (x) {
        line([x, 0, z], [x, EAVES, z], end ? 0.8 : 0.42, 0.15 + late);
        line([x, EAVES, z], [0, RIDGE, z], end ? 0.8 : 0.42, 0.45 + late);
        if (i === BAYS) return;
        var n = along(i + 1), m = roof(0.5);
        pane([x, 0, z], [x, 0, n], [x, EAVES, n], [x, EAVES, z], i);
        pane([x, EAVES, z], [x, EAVES, n], [x / 2, m, n], [x / 2, m, z], i);
        pane([x / 2, m, z], [x / 2, m, n], [0, RIDGE, n], [0, RIDGE, z], i);
      });
      if (!end) continue;
      line([-HALF, 0, z], [HALF, 0, z], 0.8, 0);
      line([-HALF, EAVES, z], [HALF, EAVES, z], 0.5, 0.4);
      [-0.5, 0, 0.5].forEach(function (x) { line([x, 0, z], [x, roof(x), z], 0.4, 0.55); });
      [-1, -0.5, 0, 0.5].forEach(function (x) {
        pane([x, 0, z], [x + 0.5, 0, z], [x + 0.5, roof(x + 0.5), z], [x, roof(x), z], Math.min(i, BAYS - 1));
      });
    }
    [-HALF, HALF].forEach(function (x) {
      line([x, 0, -DEEP], [x, 0, DEEP], 0.8, 0);
      line([x, EAVES / 2, -DEEP], [x, EAVES / 2, DEEP], 0.32, 0.4);
      line([x, EAVES, -DEEP], [x, EAVES, DEEP], 0.8, 0.4);
      line([x / 2, roof(0.5), -DEEP], [x / 2, roof(0.5), DEEP], 0.32, 0.7);
    });
    line([0, RIDGE, -DEEP], [0, RIDGE, DEEP], 0.8, 0.7);
    for (i = -CELLS / 2; i <= CELLS / 2; i++) for (j = -CELLS / 2; j < CELLS / 2; j++) {
      var u = i * STEP, v = j * STEP, w = v + STEP;
      if (Math.sqrt(u * u + v * v) > 6.4) continue;
      line([u, 0, v], [u, 0, w], 0.3, -1);
      line([v, 0, u], [w, 0, u], 0.3, -1);
    }
    var ends = new Float32Array(lines.length * 40), order = new Uint16Array(lines.length * 6), at = 0, k = 0;
    lines.forEach(function (l, n) {
      [[0, -1], [0, 1], [1, -1], [1, 1]].forEach(function (c) {
        ends.set([l[0][0], l[0][1], l[0][2], l[1][0], l[1][1], l[1][2], c[0], c[1], l[2], l[3]], at);
        at += 10;
      });
      [0, 1, 2, 2, 1, 3].forEach(function (c) { order[k++] = n * 4 + c; });
    });
    return { ends: ends, order: order, glass: new Float32Array(glass) };
  }

  function program(gl, vertex, fragment, names) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].forEach(function (s) {
      var shader = gl.createShader(s[0]);
      gl.shaderSource(shader, s[1]);
      gl.compileShader(shader);
      gl.attachShader(p, shader);
    });
    names.forEach(function (name, i) { gl.bindAttribLocation(p, i, name); });
    gl.linkProgram(p);
    return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
  }

  function buffer(gl, kind, data) {
    var b = gl.createBuffer();
    gl.bindBuffer(kind, b);
    gl.bufferData(kind, data, gl.STATIC_DRAW);
    return b;
  }

  // The TV's sound: bands and level from 0 to 1, or by itself while there is none to read.
  function listener() {
    var bands = [], usual = [], level = 0, heard = false, music = null, beats = -1, struck = false, lastBeat = null, quiet = 0, refused = 0, waiting = false, askAt = 0, covered = false, stopped = false;
    // What is heard next, as [when, level, beats, each band], and the last of it drawn.
    var next = null, was = null;
    function answer(r) {
      waiting = false;
      if (stopped) return;
      // A screen saver is over the page.
      covered = !!(r && r.saver);
      if (covered) { askAt = Date.now() + SAVER_ASK_MS; return; }
      if (!r || !r.ok || !r.bands || r.bands.length < BAYS) {
        heard = false;
        // A start takes a moment. A TV that cannot is asked again only now and then.
        if (++refused >= REFUSED_POLLS * (r && !r.error ? 8 : 1)) { refused = 0; askAt = Date.now() + ASK_AGAIN_MS; }
        return;
      }
      refused = 0;
      quiet = r.silent ? quiet + 1 : 0;
      heard = quiet < QUIET_POLLS;
      music = !r.silent && r.music && r.music.locked && r.music.periodMs > 0 ? r.music : null;
      if (r.next) {
        var last = next && next.length ? next[next.length - 1][0] : was ? was[0] : 0;
        next = (next || []).concat(r.next.filter(function (n) { return n[0] > last; }));
        return;
      }
      next = null;
      hear(r.bands, r.level, r.beats, r.silent, 0.07);
    }
    function hear(now, loud, count, silent, share) {
      bands = now;
      // Each band against its own last second: what has just sounded stands out from what goes on.
      for (var i = 0; i < BAYS; i++) usual[i] = usual[i] === undefined ? bands[i] : usual[i] + (bands[i] - usual[i]) * share;
      level = loud;
      if (beats >= 0 && count > beats && !silent) struck = true;
      beats = count;
    }
    // Brings the sound to what is heard at this time.
    function reach(now) {
      while (next && next.length && next[0][0] <= now) {
        was = next.shift();
        hear(was.slice(3), was[1], was[2], false, 0.02);
      }
    }
    return {
      ask: function (now) {
        if (waiting || now < askAt) return;
        waiting = true;
        askAt = now + POLL_MS;
        var x = new XMLHttpRequest();
        x.open('GET', '/api/audio/levels?for=radio', true);
        x.timeout = 2000;
        x.onload = function () { var r = null; try { r = JSON.parse(x.responseText); } catch (e) {} answer(r); };
        x.onerror = x.ontimeout = function () { answer(null); };
        x.send();
      },
      band: function (i, seconds) {
        if (heard) return Math.min(1.25, Math.pow(Math.max(0, Math.min(1, bands[i])), 1.6) * 0.7 + Math.max(0, bands[i] - usual[i]) * 1.5);
        return Math.pow(Math.max(0, Math.sin(seconds * 0.55 - i * 0.42)), 4) * 0.6;
      },
      level: function (seconds) {
        if (heard) return Math.max(0, Math.min(1, level));
        return Math.pow(0.5 + 0.5 * Math.sin(seconds * 1.1), 3) * 0.5;
      },
      // Whether a beat falls now, and how strong: by the tempo where it is known, or else as one is heard.
      beat: function (now) {
        var hit = struck, n = null;
        struck = false;
        if (!heard) return 0;
        if (!music) { lastBeat = null; return hit ? 1 : 0; }
        n = music.beatIndex + Math.floor((now - music.beatAt) / music.periodMs);
        if (n === lastBeat) return 0;
        // A count that starts again is not a beat.
        var next = lastBeat !== null && n === lastBeat + 1;
        lastBeat = n;
        return next ? ((n - (music.downbeatIndex || 0)) % 4 === 0 ? 1 : 0.7) : 0;
      },
      covered: function () { return covered; },
      reach: reach,
      heard: function () { return heard; },
      stop: function () { stopped = true; }
    };
  }

  function start(canvas, opts) {
    var gl = null, how = { alpha: false, antialias: false, depth: false, stencil: false };
    try { gl = canvas.getContext('webgl', how) || canvas.getContext('experimental-webgl', how); } catch (e) {}
    if (!gl) return null;
    var lines = program(gl, LINE_V, LINE_F, ['aFrom', 'aTo', 'aLine']), panes = program(gl, GLASS_V, GLASS_F, ['aPane']);
    if (!lines || !panes) return null;
    var m = model(), count = m.order.length, corners = m.glass.length / 4;
    var ends = buffer(gl, gl.ARRAY_BUFFER, m.ends), glass = buffer(gl, gl.ARRAY_BUFFER, m.glass);
    buffer(gl, gl.ELEMENT_ARRAY_BUFFER, m.order);
    m = null;
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE); // light on black
    gl.clearColor(0, 0, 0, 1);
    var spots = {};
    [lines, panes].forEach(function (p, i) {
      ['uTurn', 'uTilt', 'uShift', 'uAspect', 'uRing', 'uSize', 'uBuilt', 'uPulse', 'uInk', 'uBand'].forEach(function (n) { spots[n + i] = gl.getUniformLocation(p, n); });
    });
    for (var a = 0; a < 3; a++) gl.enableVertexAttribArray(a);

    var sound = listener(), bands = new Float32Array(BAYS), rings = new Float32Array(RINGS), past = new Float32Array(RINGS + 1);
    var frame = 0, timer = null, last = 0, seconds = 0, ringAt = 0, base = 0, level = 0, pulse = 0, stopped = false, drawn = 0;
    // Every second refresh is let go: found too slow, or asked to be light. Frames and time counted towards the first.
    var half = false, odd = false, counted = 0, took = 0, slow = 0;
    // The usual time between frames, and how far the movement is behind the clock.
    var step = 0, behind = 0;
    // When the next frame may be drawn: with screen120Hz (lib/fastscreen.js) the web engine asks for hundreds a second.
    var due = 0;

    function common(i) {
      var turn = 0.62 + seconds * 0.07;
      gl.uniform2f(spots['uTurn' + i], Math.sin(turn), Math.cos(turn));
      gl.uniform2f(spots['uTilt' + i], Math.sin(0.3), Math.cos(0.3));
      // Never quite in one place, for an OLED panel.
      gl.uniform2f(spots['uShift' + i], Math.sin(seconds * 0.021) * 0.09, 0.3 + Math.sin(seconds * 0.034) * 0.03);
      gl.uniform1f(spots['uAspect' + i], canvas.width / canvas.height);
      gl.uniform1f(spots['uBuilt' + i], Math.min(1, seconds / BUILD_SECONDS));
      gl.uniform1f(spots['uPulse' + i], pulse);
      gl.uniform3f(spots['uInk' + i], 0.925, 0.906, 0.875);
    }

    function draw() {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(panes);
      common(1);
      gl.uniform1fv(spots.uBand1, bands);
      gl.bindBuffer(gl.ARRAY_BUFFER, glass);
      gl.disableVertexAttribArray(1);
      gl.disableVertexAttribArray(2);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, corners);
      gl.useProgram(lines);
      common(0);
      gl.uniform1fv(spots.uRing0, rings);
      gl.uniform2f(spots.uSize0, canvas.width, canvas.height);
      gl.bindBuffer(gl.ARRAY_BUFFER, ends);
      gl.enableVertexAttribArray(1);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 12);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 40, 24);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
      drawn++;
    }

    function move(gone) {
      seconds += gone / 1000;
      for (var i = 0; i < BAYS; i++) {
        var to = sound.band(i, seconds);
        // Quick to light, slow to fade.
        bands[i] += (to - bands[i]) * Math.min(1, gone / (to > bands[i] ? 20 : 200));
      }
      var now = sound.level(seconds);
      level += (now - level) * Math.min(1, gone / (now > level ? 20 : 140));
      pulse = Math.max(pulse * Math.exp(-gone / 130), sound.beat(Date.now() + SHOW_MS));
      // A ring is the loudness against its own average: a steady hum is flat ground.
      base += (level - base) * Math.min(1, gone / 1500);
      var lift = Math.max(-0.12, Math.min(0.5, (level - base) * 0.6 + pulse * 0.3));
      ringAt += gone;
      while (ringAt >= RING_MS) {
        ringAt -= RING_MS;
        for (i = RINGS; i > 0; i--) past[i] = past[i - 1];
        past[0] = lift;
      }
      var part = ringAt / RING_MS;
      // At the walls it is this moment's, and further out what it was.
      rings[0] = lift;
      for (i = 1; i < RINGS; i++) rings[i] = (past[i - 1] * part + past[i] * (1 - part)) * (1 - i / RINGS * 0.55);
    }

    function next(now) {
      frame = 0;
      if (stopped) return;
      var still = !!opts.still && opts.still();
      if (opts.hidden() || sound.covered() || still) {
        last = counted = took = 0;
        if (!opts.hidden()) sound.ask(Date.now());
        sound.reach(Date.now() + SHOW_MS);
        timer = setTimeout(function () { frame = requestAnimationFrame(next); }, still ? 100 : 300);
        return;
      }
      frame = requestAnimationFrame(next);
      var clock = performance.now();
      if (clock < due) return;
      due = Math.max(due + 1000 / 120, clock - 4);
      odd = !odd;
      if (odd && half) return;
      var gone = last ? now - last : 16;
      last = now;
      if (!half) watchPace(gone);
      sound.ask(Date.now());
      sound.reach(Date.now() + SHOW_MS);
      move(even(gone));
      draw();
    }
    /*
     * The same movement for every frame. A panel at 50 Hz takes an even 50 frames
     * a second from a page whose clock runs at 60, so the frames look 17, 17, 17
     * and 33 ms apart to the page: moving by those steps would show as a stutter.
     */
    function even(gone) {
      if (!step || gone > STOP_MS) { step = step || gone; behind = 0; return Math.min(gone, STOP_MS); }
      step += (gone - step) * 0.03;
      behind += gone - step;
      var catchUp = behind * 0.03;
      behind -= catchUp;
      return step + catchUp;
    }
    function watchPace(gone) {
      took += gone;
      if (++counted < SLOW_FRAMES) return;
      slow = took / counted > SLOW_MS ? slow + 1 : 0;
      half = slow >= 2;
      counted = took = 0;
    }
    function lost() { stop(); if (opts.lost) opts.lost(); }
    function stop() {
      if (stopped) return;
      stopped = true;
      sound.stop();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      canvas.removeEventListener('webglcontextlost', lost);
      // Its memory goes back at once, not when the page is next tidied.
      var end = gl.getExtension('WEBGL_lose_context');
      if (end) end.loseContext();
    }
    canvas.addEventListener('webglcontextlost', lost);
    frame = requestAnimationFrame(next);
    return { stop: stop, state: function () { return { drawn: drawn, heard: sound.heard(), seconds: seconds, half: half }; } };
  }

  /** @type {any} */ (window).RadioScene = { start: start };
})();
