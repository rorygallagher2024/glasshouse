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
 *
 * Also drives the header's power status dot as a tiny 1x1 Rec.2020 PQ (cICP)
 * HDR PNG in dark theme on HDR displays, and uses Display-P3 glow colours on
 * wide-gamut displays.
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

// ---- HDR status LED & Display-P3 helpers ----------------------------------
const PQ_M1 = 2610 / 16384;
const PQ_M2 = (2523 / 4096) * 128;
const PQ_C1 = 3424 / 4096;
const PQ_C2 = (2413 / 4096) * 32;
const PQ_C3 = (2392 / 4096) * 32;

const hdrCrcTable = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function hdrCrc32(bytes, start, len) {
  let c = 0xffffffff;
  for (let i = start, end = start + len; i < end; i++) {
    c = hdrCrcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function hdrAdler32(bytes, start, len) {
  let a = 1, b = 0;
  for (let i = start, end = start + len; i < end; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function hdrWriteU32(buf, off, val) {
  buf[off] = (val >>> 24) & 0xff;
  buf[off + 1] = (val >>> 16) & 0xff;
  buf[off + 2] = (val >>> 8) & 0xff;
  buf[off + 3] = val & 0xff;
}

function hdrWriteChunk(buf, off, type, data) {
  const len = data.length;
  hdrWriteU32(buf, off, len);
  buf[off + 4] = type.charCodeAt(0);
  buf[off + 5] = type.charCodeAt(1);
  buf[off + 6] = type.charCodeAt(2);
  buf[off + 7] = type.charCodeAt(3);
  buf.set(data, off + 8);
  hdrWriteU32(buf, off + 8 + len, hdrCrc32(buf, off + 4, 4 + len));
  return off + 12 + len;
}

// SMPTE ST 2084 (PQ) inverse EOTF: absolute luminance in nits -> 16-bit code value.
function hdrNitsToPq16(nits) {
  if (!(nits > 0)) return 0;
  const y = nits >= 10000 ? 1 : nits / 10000;
  const ym = Math.pow(y, PQ_M1);
  const v = Math.pow((PQ_C1 + PQ_C2 * ym) / (1 + PQ_C3 * ym), PQ_M2);
  return Math.max(0, Math.min(65535, Math.round(v * 65535)));
}

function hdrCompToLinear(c) {
  const v = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

// Display-P3 (0..255) -> linear Rec.2020 (0..1), D65 white point.
function hdrP3ToLinear2020(rgb) {
  const r = hdrCompToLinear(rgb[0] / 255);
  const g = hdrCompToLinear(rgb[1] / 255);
  const b = hdrCompToLinear(rgb[2] / 255);
  return [
    Math.max(0, 0.7538330 * r + 0.1985974 * g + 0.0475696 * b),
    Math.max(0, 0.0457438 * r + 0.9417772 * g + 0.0124789 * b),
    Math.max(0, -0.0012103 * r + 0.0176017 * g + 0.9836086 * b)
  ];
}

// 1x1 16-bit RGB PNG with cICP [9, 16, 0, 1] (BT.2020 + PQ, full range).
function hdrLedPngBytes(rgb, nits) {
  const lin = hdrP3ToLinear2020(rgb);
  const r = hdrNitsToPq16(lin[0] * nits);
  const g = hdrNitsToPq16(lin[1] * nits);
  const b = hdrNitsToPq16(lin[2] * nits);
  const rawLen = 7; // 1 filter byte + 6 RGB16 bytes
  const zlibLen = 2 + 5 + rawLen + 4;
  const out = new Uint8Array(8 + 25 + 16 + (12 + zlibLen) + 12);
  out.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  let off = 8;

  const ihdr = new Uint8Array(13);
  hdrWriteU32(ihdr, 0, 1);
  hdrWriteU32(ihdr, 4, 1);
  ihdr[8] = 16;
  ihdr[9] = 2;
  off = hdrWriteChunk(out, off, 'IHDR', ihdr);
  off = hdrWriteChunk(out, off, 'cICP', new Uint8Array([9, 16, 0, 1]));

  const idat = new Uint8Array(zlibLen);
  idat[0] = 0x78;
  idat[1] = 0x01;
  idat[2] = 0x01;
  idat[3] = rawLen;
  idat[4] = 0;
  const nlen = (~rawLen) & 0xffff;
  idat[5] = nlen & 0xff;
  idat[6] = (nlen >>> 8) & 0xff;
  idat[7] = 0;
  idat[8] = r >>> 8; idat[9] = r & 0xff;
  idat[10] = g >>> 8; idat[11] = g & 0xff;
  idat[12] = b >>> 8; idat[13] = b & 0xff;
  hdrWriteU32(idat, 7 + rawLen, hdrAdler32(idat, 7, rawLen));
  off = hdrWriteChunk(out, off, 'IDAT', idat);
  hdrWriteChunk(out, off, 'IEND', new Uint8Array(0));
  return out;
}

const hdrLedCache = {};
function hdrLedUrl(kind) {
  if (hdrLedCache[kind]) return hdrLedCache[kind];
  if (typeof btoa !== 'function') return '';
  const bytes = kind === 'on'
    ? hdrLedPngBytes([48, 232, 102], 440)
    : hdrLedPngBytes([255, 178, 72], 390);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  hdrLedCache[kind] = 'data:image/png;base64,' + btoa(bin);
  return hdrLedCache[kind];
}

const glowHdrMq = typeof window.matchMedia === 'function' ? window.matchMedia('(dynamic-range: high)') : null;
const glowP3Mq = typeof window.matchMedia === 'function' ? window.matchMedia('(color-gamut: p3)') : null;
const glowSupportsP3 = !!(window.CSS && typeof CSS.supports === 'function' && CSS.supports('color', 'color(display-p3 1 0 0)'));
let glowLedKind = '';

function glowIsLightTheme() {
  const root = document.documentElement;
  return !!(root && typeof root.getAttribute === 'function' && root.getAttribute('data-theme') === 'light');
}
function glowHdrEnabled() { return !!(glowHdrMq && glowHdrMq.matches) && !glowIsLightTheme(); }
function glowUseP3() { return !!(glowSupportsP3 && glowP3Mq && glowP3Mq.matches); }

function glowUpdateLed(kind) {
  if (kind !== undefined) glowLedKind = kind;
  const st = q('state');
  if (!st || typeof st.querySelector !== 'function') return;
  const dot = st.querySelector('i');
  if (!dot) return;
  const want = glowHdrEnabled() && (glowLedKind === 'on' || glowLedKind === 'standby' || glowLedKind === 'comp');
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
  const url = hdrLedUrl(glowLedKind === 'on' ? 'on' : 'amber');
  if (url && img.src !== url) img.src = url;
  if (img.style) img.style.display = url ? 'block' : 'none';
}

if (glowHdrMq) {
  if (glowHdrMq.addEventListener) glowHdrMq.addEventListener('change', () => glowUpdateLed());
  else if (glowHdrMq.addListener) glowHdrMq.addListener(() => glowUpdateLed());
}
if (typeof MutationObserver === 'function' && document.documentElement) {
  try {
    new MutationObserver(() => glowUpdateLed()).observe(document.documentElement, {
      attributes: true, attributeFilter: ['data-theme']
    });
  } catch (e) {}
}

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
  glowUpdateLed(isComp ? 'comp' : isStandby ? 'standby' : isOn ? 'on' : 'off');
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
  if (glowUseP3()) {
    return `color(display-p3 ${(rgb[0] / 255).toFixed(4)} ${(rgb[1] / 255).toFixed(4)} ${(rgb[2] / 255).toFixed(4)} / ${a})`;
  }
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
