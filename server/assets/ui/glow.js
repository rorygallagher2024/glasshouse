/*
 * Screen glow: the top of the dashboard takes a soft light from the colours
 * on the TV's screen, left and right, as a room does from the TV. Off until
 * switched on, under Preferences or with the footer's button, kept per
 * browser, and offered only where the Server tab allows it and the TV has a
 * capture service. Read from /api/screen-colour every few seconds, only while
 * the page shows and the screen is on, and not while the source says a game
 * is playing (ALLM), so a game's frames are left alone, nor while PicCap or
 * Hue Sync is capturing the screen itself. LG's Game picture mode alone does
 * not stop it: a computer is often shown in it for its low latency. After
 * three failed reads in a row, such as while the server restarts for an
 * update, it fades and asks every 30 s instead, and comes back by itself.
 */
const GLOW_KEY = 'glasshouse.glow';
const GLOW_MS = 3000;
const GLOW_RETRY_MS = 30000;
let glowWanted = false;   // this browser's choice
let glowAllowedHere = false;   // the Server tab's
let glowTimer = null;
let glowFails = 0;
let glowGame = false;
let glowReady = false;
// What is capturing the screen in the glow's place, 'piccap' or 'huesync', or ''.
let glowBusy = '';

try {
  // ?glow=1 and ?glow=0 still switch it, for a link or a kiosk.
  const p = new URLSearchParams(location.search).get('glow');
  if (p === '1') localStorage.setItem(GLOW_KEY, '1');
  if (p === '0') localStorage.removeItem(GLOW_KEY);
  glowWanted = localStorage.getItem(GLOW_KEY) === '1';
} catch (e) { glowWanted = false; }

function glowSetup() {
  if (glowReady) return true;
  if (!window.CSS || !CSS.registerProperty) return false;
  // Registered as colours, so a change of colour fades rather than jumps.
  ['--glow-l', '--glow-r'].forEach(name => {
    try { CSS.registerProperty({ name, syntax: '<color>', inherits: true, initialValue: 'transparent' }); } catch (e) {}
  });
  const el = document.createElement('div');
  el.id = 'screen-glow';
  el.setAttribute('aria-hidden', 'true');
  document.body.prepend(el);
  document.addEventListener('visibilitychange', glowSchedule);
  glowReady = true;
  return true;
}

function glowActive() { return glowWanted && glowAllowedHere; }

function glowRender() {
  const btn = q('glow-toggle');
  if (btn) {
    btn.hidden = !glowAllowedHere || !(window.CSS && CSS.registerProperty);
    btn.setAttribute('aria-pressed', glowWanted ? 'true' : 'false');
    const label = glowWanted && glowBusy ? (glowBusy === 'huesync'
      ? t('glow.toggleOffHueSync', 'Screen glow: paused while Hue Sync is capturing the screen (click to switch off)')
      : t('glow.toggleOffPiccap', 'Screen glow: paused while PicCap is capturing the screen (click to switch off)'))
      : glowWanted ? t('glow.toggleOff', 'Screen glow: on (click to switch off)') : t('glow.toggleOn', 'Screen glow: off (click to light the page from the TV’s screen)');
    btn.classList.toggle('glow-paused', !!(glowWanted && glowBusy));
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
  // Preferences' Off and On, the same choice as the footer's button.
  const pref = q('nav-pref-glow');
  if (pref) pref.hidden = !glowAllowedHere || !(window.CSS && CSS.registerProperty);
  const note = q('nav-pref-glow-note');
  if (note) {
    note.hidden = !(glowWanted && glowBusy);
    note.textContent = glowWanted && glowBusy ? glowPausedText() : '';
  }
  document.querySelectorAll('[data-glow-set]').forEach(b => {
    const on = (b.dataset.glowSet === 'on') === glowWanted;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  if (glowActive() && glowSetup()) document.documentElement.classList.add('glow');
  else glowFade();
}

// Why the glow is paused, where PicCap or Hue Sync is capturing the screen.
function glowPausedText() {
  return glowBusy === 'huesync' ? t('glow.pausedHueSync', 'Paused while Hue Sync is capturing the screen.')
    : t('glow.pausedPiccap', 'Paused while PicCap is capturing the screen.');
}

// The capture in the glow's place, said beside its switches when it changes.
function glowNoteBusy(busy) {
  busy = busy === 'piccap' || busy === 'huesync' ? busy : '';
  if (busy === glowBusy) return;
  glowBusy = busy;
  glowRender();
}

// From the Server tab's summary (update.js renderUpdate).
function glowAllowed(on) {
  glowAllowedHere = !!on;
  glowRender();
  glowSchedule();
}

document.querySelectorAll('[data-glow-set]').forEach(b => b.addEventListener('click', () => {
  if ((b.dataset.glowSet === 'on') !== glowWanted) toggleGlow();
}));

function toggleGlow() {
  glowWanted = !glowWanted;
  glowFails = 0;
  try {
    if (glowWanted) localStorage.setItem(GLOW_KEY, '1'); else localStorage.removeItem(GLOW_KEY);
  } catch (e) {}
  glowRender();
  glowSchedule(true);
}

// Precomputed 1x1 16-bit Rec.2020 PQ (cICP: 9,16,0,1) HDR PNGs for the header's
// 7 px power status dot in dark theme on (dynamic-range: high) displays:
// emerald (~440 nits) for On, amber (~390 nits) for Standby / Maintenance.
const HDR_LED_PNG = {
  on: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABEAIAAADA54+dAAAABGNJQ1AJEAABTSMj/gAAABJJREFUeAEBBwD4/wB9V6JCdq4JkALdoYAepgAAAABJRU5ErkJggg==',
  amber: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABEAIAAADA54+dAAAABGNJQ1AJEAABTSMj/gAAABJJREFUeAEBBwD4/wChxJGxYoYNQgOQMI4lbQAAAABJRU5ErkJggg=='
};
const hdrLedMq = typeof window.matchMedia === 'function' ? window.matchMedia('(dynamic-range: high)') : null;
let hdrLedKind = '';

function hdrLedEnabled() {
  const root = document.documentElement;
  const light = !!(root && typeof root.getAttribute === 'function' && root.getAttribute('data-theme') === 'light');
  return !!(hdrLedMq && hdrLedMq.matches) && !light;
}

function updateHdrLed(kind) {
  if (kind !== undefined) hdrLedKind = kind;
  const st = q('state');
  if (!st || typeof st.querySelector !== 'function') return;
  const dot = st.querySelector('i');
  if (!dot) return;
  const want = hdrLedEnabled() && (hdrLedKind === 'on' || hdrLedKind === 'standby' || hdrLedKind === 'comp');
  let img = typeof dot.querySelector === 'function' ? dot.querySelector('.hdr-led') : null;
  if (!want) {
    if (img && img.style) img.style.display = 'none';
    return;
  }
  if (!img && typeof dot.appendChild === 'function') {
    img = document.createElement('img');
    img.className = 'hdr-led';
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    dot.appendChild(img);
  }
  if (!img) return;
  const url = HDR_LED_PNG[hdrLedKind === 'on' ? 'on' : 'amber'];
  if (img.src !== url) img.src = url;
  if (img.style) img.style.display = 'block';
}

if (hdrLedMq) {
  if (hdrLedMq.addEventListener) hdrLedMq.addEventListener('change', () => updateHdrLed());
  else if (hdrLedMq.addListener) hdrLedMq.addListener(() => updateHdrLed());
}
if (typeof MutationObserver === 'function' && document.documentElement) {
  try {
    new MutationObserver(() => updateHdrLed()).observe(document.documentElement, {
      attributes: true, attributeFilter: ['data-theme']
    });
  } catch (e) {}
}

// From each reading of the stats (readouts.js tick): game mode and power state
// for the HDR status LED.
function glowNoteStats(d) {
  glowGame = !!(d && d.signal_format && d.signal_format.game_mode);
  const ps = (d && d.powerState) || {};
  const o = (d && d.oled) || {};
  const isComp = o.comp_status === 'Running';
  const isStandby = !isComp && (ps.systemOn === false || ps.raw === 'Standby' || ps.raw === 'Active Standby');
  const isScreenOff = !isComp && !isStandby && ps.screenOn === false;
  const isOn = !isComp && !isStandby && !isScreenOff && ps.screenOn !== false && (ps.systemOn === true || ps.label === 'On');
  updateHdrLed(isComp ? 'comp' : isStandby ? 'standby' : isOn ? 'on' : 'off');
}

function glowFade() {
  const root = document.documentElement;
  root.style.setProperty('--glow-l', 'transparent');
  root.style.setProperty('--glow-r', 'transparent');
}

function glowSchedule(now) {
  clearTimeout(glowTimer);
  glowTimer = null;
  if (!glowActive() || document.hidden) return;
  glowTimer = setTimeout(glowTick, now ? 0 : glowFails >= 3 ? GLOW_RETRY_MS : GLOW_MS);
}

/*
 * A side's colour as a glow: its hue, at least half saturated, at a fixed
 * brightness, so a dim picture still gives a colour rather than near black.
 * Grey stays grey. How strong it shows is the picture's brightness, as alpha.
 */
function glowRgb(c, a) {
  if (!c) return 'transparent';
  const max = Math.max(c[0], c[1], c[2]), min = Math.min(c[0], c[1], c[2]);
  if (!max) return 'transparent';
  const sat = (max - min) / max;
  const s = sat < 0.08 ? sat : Math.max(sat, 0.5), v = 0.9;
  // Each channel's place between the brightest and the dimmest, at the new saturation and brightness.
  const ch = x => Math.round(255 * v * (1 - s * (max - x) / ((max - min) || 1)));
  const rgb = sat < 0.08 ? [255 * v, 255 * v, 255 * v].map(Math.round) : c.map(ch);
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}

async function glowTick() {
  const st = q('state');
  if (!st || !st.classList.contains('on') || glowGame) {
    glowFade();
    return glowSchedule();
  }
  try {
    const d = await (await fetch(api('/api/screen-colour'), { cache: 'no-store' })).json();
    // Switched off on the Server tab, or the TV has no capture service: the switches go.
    if (d && (d.off || d.unsupported)) { glowAllowed(false); return; }
    // PicCap or Hue Sync is capturing: no glow until it stops, and no failure.
    glowNoteBusy(d && d.busy);
    if (d && d.busy) glowFade();
    else if (!d || !d.ok) glowFails++;
    else {
      glowFails = 0;
      // Stronger on a bright picture, and nothing from a dark one.
      const a = Math.min(0.9, 0.35 + d.light);
      const root = document.documentElement;
      root.style.setProperty('--glow-l', glowRgb(d.left, a));
      root.style.setProperty('--glow-r', glowRgb(d.right, a));
    }
  } catch (e) { glowFails++; }
  if (!glowActive() || glowFails >= 3) glowFade();
  glowSchedule();
}
