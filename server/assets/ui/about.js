/*
 * The drawing behind About Glasshouse: a wireframe glasshouse that builds
 * itself, then turns slowly while a light passes over its panes. Drawn in the
 * page's own text colour, so it follows the theme. It runs only while it is on
 * screen, at 30 frames a second, and stands still where less motion is asked for.
 * The docs' home page draws it too (docs/javascripts), so it needs nothing else
 * of the dashboard's but --fg, the text colour as "r,g,b".
 */
const aboutHouse = (() => {
  const HALF = 1, DEEP = 1.7, EAVES = 1.05, RIDGE = 1.8, BAYS = 7;
  const lines = [], panes = [], floor = [];
  // at: when the line is drawn as the house goes up, 0 first and 1 last.
  const line = (a, b, weight, at) => lines.push({ a, b, weight, at });
  const roofAt = x => EAVES + (RIDGE - EAVES) * (1 - Math.abs(x));
  const bay = i => -DEEP + 2 * DEEP * i / BAYS;
  for (let i = 0; i <= BAYS; i++) {
    const z = bay(i), end = i === 0 || i === BAYS, weight = end ? 1 : 0.5, late = i / BAYS * 0.25;
    [-HALF, HALF].forEach(x => {
      line([x, 0, z], [x, EAVES, z], weight, 0.15 + late);
      line([x, EAVES, z], [0, RIDGE, z], weight, 0.45 + late);
    });
    if (!end) continue;
    line([-HALF, 0, z], [HALF, 0, z], 1, 0);
    line([-HALF, EAVES, z], [HALF, EAVES, z], 0.6, 0.4);
    [-0.5, 0, 0.5].forEach(x => line([x, 0, z], [x, roofAt(x), z], 0.5, 0.55));
    [-1, -0.5, 0, 0.5].forEach(x => panes.push([[x, 0, z], [x + 0.5, 0, z], [x + 0.5, roofAt(x + 0.5), z], [x, roofAt(x), z]]));
  }
  [-HALF, HALF].forEach(x => {
    [[0, 1, 0], [EAVES / 2, 0.4, 0.4], [EAVES, 1, 0.4]].forEach(r => line([x, r[0], -DEEP], [x, r[0], DEEP], r[1], r[2]));
    line([x / 2, roofAt(0.5), -DEEP], [x / 2, roofAt(0.5), DEEP], 0.4, 0.7);
    for (let i = 0; i < BAYS; i++) {
      const z = bay(i), next = bay(i + 1), mid = roofAt(0.5);
      panes.push([[x, 0, z], [x, 0, next], [x, EAVES, next], [x, EAVES, z]]);
      panes.push([[x, EAVES, z], [x, EAVES, next], [x / 2, mid, next], [x / 2, mid, z]]);
      panes.push([[x / 2, mid, z], [x / 2, mid, next], [0, RIDGE, next], [0, RIDGE, z]]);
    }
  });
  line([0, RIDGE, -DEEP], [0, RIDGE, DEEP], 1, 0.7);
  const REACH = 7, STEP = 0.7;
  for (let i = -REACH; i <= REACH; i++) for (let j = -REACH; j < REACH; j++) {
    const fade = 1 - Math.hypot(i, j + 0.5) / REACH;
    if (fade <= 0) continue;
    floor.push({ a: [i * STEP, 0, j * STEP], b: [i * STEP, 0, (j + 1) * STEP], fade });
    floor.push({ a: [j * STEP, 0, i * STEP], b: [(j + 1) * STEP, 0, i * STEP], fade });
  }

  const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = a => { const n = Math.sqrt(dot(a, a)) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const glass = panes.map(p => ({ p, normal: unit(cross(minus(p[1], p[0]), minus(p[3], p[0]))),
    middle: [0, 1, 2].map(k => (p[0][k] + p[1][k] + p[2][k] + p[3][k]) / 4) }));

  const AWAY = 7.4, TILT = 0.27, SHADES = 32;

  // seconds: since it came on screen. built: 0 to 1, how much of the house stands.
  function draw(canvas, seconds, built, surround, still) {
    const wide = canvas.clientWidth, high = canvas.clientHeight, ratio = Math.min(2, window.devicePixelRatio || 1);
    if (!wide || !high) return;
    if (canvas.width !== Math.round(wide * ratio) || canvas.height !== Math.round(high * ratio)) {
      canvas.width = Math.round(wide * ratio);
      canvas.height = Math.round(high * ratio);
    }
    const ctx = canvas.getContext('2d'), style = getComputedStyle(canvas);
    const ink = surround ? style.color : 'rgb(' + style.getPropertyValue('--fg').trim() + ')';
    const turn = 0.62 + seconds * 0.1, sin = Math.sin(turn), cos = Math.cos(turn), sinT = Math.sin(TILT), cosT = Math.cos(TILT);
    // Beside the words it keeps clear of them; above them it is in the middle.
    const size = Math.min(high * (surround ? 1.73 : 1.55), wide * 1.15), midX = wide * (!surround && canvas.offsetLeft > 0 ? 0.58 : 0.5), midY = high * (surround ? 0.48 : 0.52);
    // A point of the house, turned: x right, y up, z towards the reader.
    const turned = p => {
      const x = p[0] * cos + p[2] * sin, z = p[2] * cos - p[0] * sin, y = p[1] - 0.72;
      return [x, y * cosT - z * sinT, y * sinT + z * cosT];
    };
    const seen = p => { const at = turned(p), k = size / (AWAY - at[2]); return [midX + at[0] * k, midY - at[1] * k, at[2]]; };
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, wide, high);
    ctx.lineCap = 'round';

    // Lines of one shade are drawn together.
    const shades = [];
    const add = (a, b, alpha) => {
      const s = Math.min(SHADES - 1, Math.round(alpha * SHADES));
      if (s > 0) (shades[s] = shades[s] || []).push(a, b);
    };
    floor.forEach(f => add(seen(f.a), seen(f.b), 0.2 * f.fade * Math.min(1, built * 2)));
    lines.forEach(l => {
      const grown = Math.max(0, Math.min(1, (built - l.at * 0.75) * 4));
      if (!grown) return;
      const tip = [0, 1, 2].map(k => l.a[k] + (l.b[k] - l.a[k]) * grown), a = seen(l.a), b = seen(tip);
      // Nearer lines stand out.
      const near = 0.55 + (a[2] + b[2]) * 0.11;
      add(a, b, Math.max(0.08, near) * l.weight * (surround ? 1 : 0.72));
      // Its reflection in the floor, fainter with height.
      add(seen([l.a[0], -l.a[1], l.a[2]]), seen([tip[0], -tip[1], tip[2]]), 0.13 * l.weight * (1 - (l.a[1] + tip[1]) / 4));
    });
    if (surround) surround(ctx, midX, midY, size, seconds - BUILD_SECONDS, built, ink, still);
    ctx.lineWidth = surround ? 1.25 : 1;
    ctx.strokeStyle = ink;
    shades.forEach((points, s) => {
      ctx.globalAlpha = s / SHADES;
      ctx.beginPath();
      for (let i = 0; i < points.length; i += 2) {
        ctx.moveTo(points[i][0], points[i][1]);
        ctx.lineTo(points[i + 1][0], points[i + 1][1]);
      }
      ctx.stroke();
    });

    // The light's reflection: a pane shines as it faces halfway between the light and the reader.
    const swing = seconds * 0.45, light = [Math.sin(swing) * 6, 1.6 + Math.cos(swing * 0.6) * 1.6, 3.5], eye = [0, 0, AWAY];
    const lit = Math.max(0, built * 4 - 3);
    ctx.globalAlpha = 1;
    if (!lit) return;
    ctx.fillStyle = ink;
    glass.forEach(g => {
      const at = turned(g.middle), n = turned([g.normal[0], g.normal[1] + 0.72, g.normal[2]]);
      const to = unit(minus(light, at)), from = unit(minus(eye, at));
      const shine = Math.pow(Math.abs(dot(n, unit([to[0] + from[0], to[1] + from[1], to[2] + from[2]]))), 26);
      const alpha = ((surround ? 0.045 : 0.02) + shine * 0.42) * lit;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      g.p.forEach((p, i) => { const s = seen(p); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); });
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  const FRAME_MS = 1000 / 30, BUILD_SECONDS = 2.6, STILL_AT = 6;

  // Draws in canvas while it is on screen, until it leaves the page.
  return function show(canvas, surround) {
    if (!canvas || !canvas.getContext || typeof IntersectionObserver !== 'function') return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    let onScreen = false, frame = 0, last = 0, seconds = 0;
    const paint = () => { if (calm.matches) draw(canvas, STILL_AT, 1, surround, true); else draw(canvas, seconds, Math.min(1, seconds / BUILD_SECONDS), surround); };
    const next = now => {
      frame = 0;
      if (!canvas.isConnected) return watch.disconnect();
      if (!onScreen) return;
      const gone = now - last;
      if (gone >= FRAME_MS - 4) {
        // After a pause it goes on from where it was.
        seconds += Math.min(gone, 100) / 1000;
        last = now;
        paint();
      }
      // Standing still, it is looked at again now and then for a change of size or theme.
      if (calm.matches) setTimeout(() => { if (!frame && onScreen) frame = requestAnimationFrame(next); }, 500);
      else frame = requestAnimationFrame(next);
    };
    const watch = new IntersectionObserver(entries => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen && !frame) frame = requestAnimationFrame(next);
    });
    watch.observe(canvas);
  };
})();
