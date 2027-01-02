// The readouts, the app launcher and tick(), the 2s telemetry poll that fills them.

const ROWS = [
  { k: 'cpu', label: t('metrics.processor', 'Processor') },
  { k: 'mem', label: t('metrics.memory', 'Memory') },
  // Compressed swap is often full in normal use. Neither it nor network
  // throughput has a warning threshold.
  { k: 'swap', label: t('metrics.swap', 'Swap') },
  { k: 'net', label: t('metrics.network', 'Network') }
];

/*
 * The hero stays white through the whole normal operating band, and only takes
 * colour when something is actually wrong. Colouring an ordinary reading just
 * trains you to ignore it.
 *
 * Observed on this panel: ~37C idle, ~61C sustained during Dolby Vision
 * playback. 75C therefore leaves real headroom above anything seen in normal
 * use, so amber means "worth a look" rather than "business as usual".
 */
var TEMP_WARN = 75, TEMP_CRIT = 85;
// The picture mode's name in the page's language. mode is the server's
// English; the list of modes carries the translated label.
function picModeName(pic) {
  const m = (pic.modes || []).find(x => x.value === pic.mode_raw);
  return (m && m.label) || pic.mode || '';
}

function thermal(deg) {
  if (deg >= TEMP_CRIT) return 'var(--red)';
  if (deg >= TEMP_WARN) return 'var(--cand)';
  return 'var(--w100)';
}
function headroom(pct, warn) {
  if (pct >= warn) return 'var(--red)';
  if (pct >= warn * 0.8) return 'var(--cand)';
  return 'var(--green)';
}

function toggleSourceMenu(e) {
  if (e) e.stopPropagation();
  const btn = q('source'), menu = q('source-menu');
  if (!btn || !menu || !btn.classList.contains('has-menu')) return;
  const open = !menu.hidden;
  menu.hidden = open;
  btn.setAttribute('aria-expanded', String(!open));
}

function closeSourceMenu() {
  const btn = q('source'), menu = q('source-menu');
  if (menu && !menu.hidden) menu.hidden = true;
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function pickSourceInput(k) {
  closeSourceMenu();
  sendCommand('input', k);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const menu = q('source-menu'), btn = q('source');
    if (menu && !menu.hidden && !menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
      closeSourceMenu();
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeSourceMenu();
  });
}

q('readouts').innerHTML = ROWS.map(r =>
  `<div class="r" id="row-${r.k}">
     <div class="lbl">${r.label}</div>
     <div class="v num" id="val-${r.k}">—</div>
     <svg id="trend-${r.k}" viewBox="0 0 244 52" preserveAspectRatio="none" aria-hidden="true"></svg>
     <div class="sub" id="sub-${r.k}"></div>
   </div>`).join('');

// The sound system followed over ARC has not reported its level, so none is shown.
let volumeUnknown = false;

// A TV counter can keep its last value on a dedicated ARC output. Preserve
// combined speaker routes and the server's own direct soundbar controls.
function dashboardVolumeSource(d) {
  const arcOnly = d.audio_output ? d.audio_output === 'HDMI ARC' :
    ['external_arc', 'ext_speaker_arc', 'hdmi_arc', 'earc'].includes(d.sound?.output_raw?.replace(/^mastervolume_/, ''));
  const reported = typeof d.sound_system_volume === 'number' ? d.sound_system_volume : null;
  // Some eARC soundbars share their level and slider with the TV (#406).
  if (arcOnly && d.volume_syncable === true && !d.sound_system_direct) {
    return { followed: false, system: null };
  }
  return { followed: arcOnly || d.sound_system_volume !== undefined, system: reported };
}
let hist = [], lastOk = 0, muted = false, installedApps = [], lastAppId = '', lastMemTotalMb = 0;

const POPULAR_APPS = [
  'youtube.leanback.v4', 'netflix', 'amazon', 'com.apple.appletv',
  'spotify-beehive', 'bbc.iplayer.3.0', 'com.fvp.itv', 'com.fvp.ch4',
  'demand5', 'bbc.sounds.1.0', 'org.webosbrew.hbchannel',
  'com.webos.app.browser', 'com.webos.app.igallery', 'lgchannels.uk'
];

function cleanAppTitle(title, id) {
  if (id === 'demand5' || title === '5') return 'My5';
  if (id === 'spotify-beehive') return 'Spotify';
  if (id === 'amazon') return 'Prime Video';
  if (id === 'org.webosbrew.hbchannel') return 'Homebrew';
  if (id === 'com.webos.app.browser') return t('app.browser', 'Browser');
  if (id === 'com.webos.app.igallery') return t('app.gallery', 'Gallery');
  if (id === 'com.webos.app.btspeakerapp') return 'BT Audio';
  if (id === 'com.webos.app.amazon-echo') return 'Alexa';
  if (id === 'com.webos.app.google-home') return 'Google';
  if (id === 'com.webos.app.photovideo') return t('app.photos', 'Photos');
  if (id === 'com.webos.app.connectionwizard') return t('app.connector', 'Connector');
  if (id === 'com.webos.app.notificationcenter') return t('app.alerts', 'Alerts');
  if (id === 'com.open.hidden.menu') return t('app.serviceMenu', 'Service Menu');
  if (id === 'com.webos.app.remoteservice') return 'LG Remote';
  if (id === 'com.webos.app.accessibility') return t('app.accessibility', 'Accessibility');
  if (id === 'com.theadelab.amclient-lg') return 'Amazon Music';
  return title;
}

function renderApps(currentAppId) {
  const container = q('apps');
  if (!container || !installedApps.length) return;

  // Opening the Apps panel is already the "show me the apps" step, so the
  // whole list renders. Popular ones and whatever is running sort first.
  const sorted = installedApps.slice().sort((a, b) => {
    const aPop = POPULAR_APPS.indexOf(a.id);
    const bPop = POPULAR_APPS.indexOf(b.id);
    if (aPop !== -1 && bPop !== -1) return aPop - bPop;
    if (aPop !== -1) return -1;
    if (bPop !== -1) return 1;
    return a.title.localeCompare(b.title);
  });

  container.innerHTML = sorted.map(a => {
    const clean = cleanAppTitle(a.title, a.id);
    const btnId = 'app_' + a.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const isCur = currentAppId && (a.id === currentAppId || a.id === ('com.webos.app.' + currentAppId));
    return `<button id="${btnId}" class="${isCur ? 'on' : ''}" title="${esc(a.title)}" onclick="sendCommand('launchApp','${jsq(a.id)}')">${esc(clean)}</button>`;
  }).join('');
  renderRemoteApps(sorted, currentAppId);
}

// Keep the port visible beside a device name. The Apps summary also reads
// the button's textContent, so the port is a separate visual label.
function controlSourceButton(id, name, center) {
  const match = /^hdmi[_-]?(\d+)$/i.exec(id);
  const port = match && 'HDMI ' + match[1];
  const named = port && String(name).replace(/\s/g, '').toUpperCase() !== port.replace(' ', '');
  const label = named ? name + ' · ' + port : name;
  const icon = match
    ? '<path d="M2 6.5h20v7l-3 3.5H5l-3-3.5zM6 11h12M8 11v2m4-2v2m4-2v2"/>'
    : '<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>';
  return `<button type="button" id="in_${esc(id)}"${center ? ' class="span-center"' : ''} aria-label="${esc(label)}"
    onclick="sendCommand('input','${jsq(id)}')"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span class="lbl" title="${esc(label)}"${named ? ' data-port="' + port + '"' : ''}>${esc(name)}</span></button>`;
}

// The apps along the foot of the remote. Drawn again only when the list changes, so the icons are not fetched over and over.
let remoteAppsHtml = '';
function renderRemoteApps(sorted, currentAppId) {
  const row = q('rp-apps');
  if (!row) return;
  const html = sorted.map(a => {
    const name = cleanAppTitle(a.title, a.id);
    return `<button type="button" class="rp-app" data-app="${esc(a.id)}" title="${esc(a.title)}" onclick="sendCommand('launchApp','${jsq(a.id)}')"><span class="rp-app-ico"><b aria-hidden="true">${esc(name.charAt(0))}</b><img src="${esc(api('/api/apps/icon?id=' + encodeURIComponent(a.id)))}" alt="" loading="lazy" onload="this.previousElementSibling.hidden=true" onerror="this.remove()"></span><span class="rp-app-name">${esc(name)}</span></button>`;
  }).join('');
  if (html !== remoteAppsHtml) {
    row.innerHTML = remoteAppsHtml = html;
    row.hidden = !sorted.length;
  }
  row.querySelectorAll('.rp-app').forEach(b => {
    b.classList.toggle('on', !!currentAppId && (b.dataset.app === currentAppId || b.dataset.app === 'com.webos.app.' + currentAppId));
    b.disabled = remoteAsleep();
  });
}

const SLOTS = 56;
/*
 * A section whose every cell has been hidden - Storage on a set with no wear
 * counters and no app storage figure - would otherwise render as a heading
 * over empty space, which reads as a failure rather than an absence.
 */
function pruneEmptySections() {
  document.querySelectorAll('.grp-sec').forEach(function (sec) {
    const cells = Array.from(sec.querySelectorAll('.cols > *, .readouts .r, .hw-specs > *'));
    if (cells.length === 0) return;
    if (cells.every(function (c) { return c.hidden; })) {
      sec.hidden = true;
      sec.dataset.pruned = '1';
    } else if (sec.dataset.pruned) {
      sec.hidden = false;
      delete sec.dataset.pruned;
    }
  });
}

function trace(vals) {
  // Empty means there is nothing to draw, not "leave the last drawing up".
  if (!vals.length) { q('trace').innerHTML = ''; return; }
  const lo = Math.min(...vals), hi = Math.max(...vals), span = (hi - lo) || 1;
  const recent = vals.slice(-SLOTS);
  // Always lay out SLOTS columns, right-aligned, padding the left with empty
  // ones. Otherwise two samples become two full-width bars - a grey slab
  // rather than a trace.
  const pad = SLOTS - recent.length;
  let out = '';
  for (let i = 0; i < pad; i++) out += '<i class="void"></i>';
  recent.forEach((v, i) => {
    const cls = i === recent.length - 1 ? 'now' : (i > recent.length - 14 ? 'warm' : '');
    out += `<i class="${cls}" style="height:${8 + (v - lo) / span * 92}%"></i>`;
  });
  q('trace').innerHTML = out;
}

// Keep the last minute in this browser. A suspended page or a missed poll
// leaves a gap instead of drawing a trend through a period with no readings.
const overviewSamples = [];
function recordOverview(now, cpu, mem, swap, net) {
  const previous = overviewSamples[overviewSamples.length - 1];
  if (previous && now < previous.time) overviewSamples.length = 0;
  while (overviewSamples.length && now - overviewSamples[0].time > 60000) overviewSamples.shift();
  overviewSamples.push({ time: now, cpu, mem, swap, net });
  if (overviewSamples.length > 120) overviewSamples.shift();
}

function overviewTrend(key) {
  const latest = overviewSamples[overviewSamples.length - 1];
  if (!latest || !Number.isFinite(latest[key])) return '';
  // Percentages share the same scale. Network traffic has no known ceiling.
  const max = key === 'net' ? Math.max(1, ...overviewSamples.map(s => s.net || 0)) : 100;
  let path = '', area = '', last = null, start, x, y;
  for (const sample of overviewSamples) {
    if (!Number.isFinite(sample[key])) {
      if (last) area += ` L${x} 52H${start}Z`;
      last = null;
      continue;
    }
    const gap = !last || sample.time - last.time > 6000;
    if (gap && last) area += ` L${x} 52H${start}Z`;
    x = Math.round(240 - (latest.time - sample.time) / 250);
    y = Math.round(49 - 46 * Math.max(0, Math.min(1, sample[key] / max)));
    if (gap) start = x;
    const point = (gap ? 'M' : 'L') + x + ' ' + y;
    path += point;
    area += point;
    last = sample;
  }
  return `<path d="${area} L240 52H${start}Z" fill="currentColor" opacity=".09"/>
    <path d="${path}" vector-effect="non-scaling-stroke" fill="none" stroke="currentColor" stroke-width="1.6"/>
    <circle cx="240" cy="${y}" r="3" fill="currentColor"/>`;
}

function drawOverview() {
  if (activeTab !== 'metrics' || metricsSubView !== 'overview') return;
  for (const { k } of ROWS) {
    const chart = q('trend-' + k);
    const html = overviewTrend(k);
    if (chart.lastDrawing !== html) {
      chart.innerHTML = html;
      chart.lastDrawing = html;
    }
  }
}

function row(k, val, pct, sub, warn) {
  q('val-' + k).innerHTML = Number.isFinite(pct) ? val : '—';
  q('trend-' + k).style.color = !warn || !Number.isFinite(pct) ? 'var(--w80)' : headroom(pct, warn);
  q('sub-' + k).textContent = sub || '';
}

// For the Game tab, which names inputs as the TV does.
let lastInputNames = {};

/* The HDMI cards come from /api/hdmi, which asks the TV's input service, so
   they are not refreshed on every tick. They are when what is on screen
   changes: an input chosen, the TV switched on, a source starting to send.
   Loaded once only, they kept "Device seen, no signal" from a page opened
   while the TV was in standby. */
let lastHdmiKey = null;
// The outputs with a button of their own, by every id the TV gives them.
const SOUND_BUTTON = {
  tv_speaker: 'tv_speaker', internal: 'tv_speaker', external_arc: 'external_arc',
  optical: 'optical', external_optical: 'optical', headphone: 'headphone', bt_soundbar: 'bt_soundbar'
};

let moreOutputs = [];

function updateSoundoutsLayout() {
  const sel = q('so_more');
  const soBox = q('soundouts');
  if (!soBox) return;
  const visibleBtns = Array.from(soBox.querySelectorAll('button')).filter(b => !b.hidden);
  if (sel && !sel.hidden) {
    visibleBtns.forEach(b => { b.classList.remove('span-full'); b.classList.remove('span-center'); });
    sel.classList.remove('span-full');
    sel.classList.toggle('span-center', visibleBtns.length % 2 === 0);
  } else if (visibleBtns.length % 2 !== 0) {
    if (sel) { sel.classList.remove('span-full'); sel.classList.remove('span-center'); }
    visibleBtns.forEach((b, i) => {
      b.classList.remove('span-full');
      b.classList.toggle('span-center', i === visibleBtns.length - 1);
    });
  } else {
    visibleBtns.forEach(b => { b.classList.remove('span-full'); b.classList.remove('span-center'); });
    if (sel) { sel.classList.remove('span-full'); sel.classList.remove('span-center'); }
  }
}

// The TV's other outputs go in More. One of them in use shows as a button of
// its own before the list, so More always reads as the way to the rest.
function renderMoreOutputs(outputs, current) {
  moreOutputs = outputs;
  const sel = q('so_more'), extra = q('soundout-extra');
  if (!sel) return;
  const inUse = outputs.find(o => o.id === current);
  const rest = outputs.filter(o => o !== inUse);
  const sig = rest.map(o => o.id + '=' + o.name).join('|');
  if (sel.dataset.sig !== sig) {
    sel.dataset.sig = sig;
    sel.replaceChildren(new Option(t('sound.more', 'More…'), ''),
      ...rest.map(o => new Option(o.name, o.id)));
  }
  sel.value = '';
  sel.hidden = !rest.length;
  if (extra) {
    extra.hidden = !inUse;
    extra.textContent = inUse ? inUse.name : '';
  }
  updateSoundoutsLayout();
}

function hdmiKey(d) {
  // The colour format is in the key too: a source switching RGB to YCbCr, or
  // SDR to HDR, keeps the same resolution and refresh.
  const diag = d.hdmi_diag || {}, pe = d.picture_engine || {};
  return [d.app_id || '', (d.powerState && d.powerState.raw) || '', d.signal || '', !!d.screenSaver,
          diag.chroma || '', diag.hdcp || '', d.colorimetry || pe.colorimetry || '', pe.hdr_mode || ''].join('|');
}

const remoteModel = rem => String(rem.model || '').replace(/^LGE\s*/i, '');

// A room's light as a share of the bar: by tenfold steps, as eyes take light, up to a sunlit room's 1000 lux.
function lightShare(lux) { return Math.min(1, Math.log10(lux + 1) / 3); }

function renderRemoteBattery(rem) {
  const hasBattery = !!(rem && Number.isFinite(rem.battery) && rem.battery >= 0 && rem.battery <= 100);
  if (hasBattery) {
    q('remoteblock').hidden = false;
    q('remote-pct').textContent = rem.battery;
    const gFill = q('remote-gauge-fill');
    gFill.style.width = Math.max(0, Math.min(100, rem.battery)) + '%';
    gFill.style.background = rem.battery <= 15 ? 'var(--red)' : rem.battery <= 30 ? 'var(--cand)' : 'var(--green)';
    // Seen on hovering over the drawing. System info has the rest.
    const name = [t('metrics.remote.name', 'Magic Remote'), remoteModel(rem)].filter(Boolean).join(' ');
    if (q('remote-name').textContent !== name) q('remote-name').textContent = name;
    // The body it has, as the Remote tab draws it: plain where the model is not known.
    const year = Number((/MR(\d\d)/i.exec(rem.model) || [])[1]);
    q('remote-art').setAttribute('class', 'meter-device ' + (year >= 18 && year <= 20 ? 'classic'
      : year >= 21 && year <= 24 ? 'pad' : year >= 25 && year <= 26 ? 'compact' : 'generic'));
    if (q('remote-signal-row')) {
      q('remote-signal-row').hidden = !rem.signal;
      if (rem.signal) {
        const isWeak = rem.signal === 'weak';
        q('remote-signal-val').textContent = isWeak ? t('metrics.remote.signalWeak', 'Weak') : t('metrics.remote.signalGood', 'Good');
        q('remote-signal-val').style.color = isWeak ? 'var(--cand)' : '';
      }
    }
    const rPill = q('remote-pill');
    if (rPill) {
      const isConn = !!rem.connected;
      rPill.className = 'pill ' + (isConn ? 'good' : 'idle');
      rPill.textContent = isConn ? t('metrics.remote.connected', 'Connected') : t('metrics.remote.standby', 'Standby');
      rPill.title = rem.mac ? t('metrics.remote.bluetooth', 'Bluetooth: {address}', { address: rem.mac }) + ' · ' + (isConn ? t('metrics.remote.connected', 'Connected') : t('metrics.remote.standby', 'Standby')) : '';
    }
  } else {
    q('remoteblock').hidden = true;
  }
}

// The screens behind the drawn one: one for every 10 Hz, always over the same
// depth, so a faster rate stands closer together.
function refreshFrames(hz) {
  const n = Math.max(1, Math.round(hz / 10));
  const dx = 54 / n, dy = 28.8 / n;
  let path = '';
  for (let i = 1; i <= n; i++) {
    path += 'M' + (22 + dx * i).toFixed(1) + ' ' + (32 - dy * (i - 2)).toFixed(1) +
      'v' + (-2 * dy).toFixed(1) + 'l63 33.6v44l' + (-dx).toFixed(1) + ' ' + (-dy).toFixed(1);
  }
  return path;
}

async function tick() {
  try {
    const r = await fetch(api('/api/stats'), { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status === 401 ? t('common.unauthorised', 'Unauthorised \u2014 token missing or wrong') : 'HTTP ' + r.status);
    const d = await r.json();
    // A soundbar fault must not mark the whole dashboard offline.
    try { soundbarTVPlayback(d); } catch (err) { console.error(err); }
    q('panels').classList.remove('stale');
    if (!errTimer) {
      q('offline').hidden = true;
      if (q('offline-msg')) q('offline-msg').style.display = '';
      if (q('err')) q('err').style.display = 'none';
    }
    const firstData = !lastOk;
    lastOk = Date.now();

    renderKeyboardHint(d);
    glowNoteStats(d);
    const hk = hdmiKey(d);
    if (lastHdmiKey !== null && hk !== lastHdmiKey && hdmiViewOpen()) loadHdmi();
    lastHdmiKey = hk;

    const model = (d.device && d.device.model) || '';
    // The model in the footer, and the TV's own name under the sidebar's mark,
    // so a home with several TVs can tell their dashboards apart.
    const deviceName = (d.device && d.device.name) || model;
    if (q('nav-tv') && q('nav-tv').textContent !== deviceName) q('nav-tv').textContent = deviceName;
    const nameInput = q('tvname-input');
    if (nameInput && document.activeElement !== nameInput && !nameInput.dataset.dirty) nameInput.value = (d.device && d.device.name) || '';
    // Only where the name is not already the model: a B8 (webOS 4.4) reports none.
    const footModel = model && deviceName.indexOf(model) === -1 ? 'LG ' + model : '';
    if (q('foot-tv')) q('foot-tv').textContent = footModel;
    const want = model ? 'Glasshouse · ' + model : 'Glasshouse';
    if (document.title !== want) document.title = want;
    // Panel state first: without it, a blanked screen still reads as though
    // something were being displayed.
    const ps = d.powerState || {};
    const o = d.oled || {};
    pwStandby = ps.raw === 'Active Standby';
    const isComp = (o.comp_status === 'Running');
    const isStandby = !isComp && (ps.systemOn === false || ps.raw === 'Standby' || ps.raw === 'Active Standby');
    const isScreenOff = !isComp && !isStandby && ps.screenOn === false;
    const isOn = !isComp && !isStandby && !isScreenOff && ps.screenOn !== false && (ps.systemOn === true || ps.label === 'On');
    const stEl = q('state'), srcEl = q('source').closest('.src');
    stEl.classList.toggle('comp', isComp);
    stEl.classList.toggle('standby', isStandby);
    stEl.classList.toggle('off', isScreenOff);
    stEl.classList.toggle('on', isOn);
    if (isComp) {
      stEl.querySelector('span').textContent = t('state.activeStandby', 'Active Standby');
      q('source').textContent = t('state.compRunning', 'Completing Panel Maintenance (Short Cycle)');
    } else {
      stEl.querySelector('span').textContent = ps.label || '—';
      q('source').textContent = d.display_title || d.app_name || d.app || '—';
    }
    srcEl.classList.toggle('dim', ps.screenOn === false && !isComp);
    // In standby the source and picture lines are the last ones seen, not what
    // the TV is doing, so they are labelled as such. With only the screen off
    // it is still playing them.
    const asleep = ps.systemOn === false && !isComp;
    // The state above says Standby; with nothing seen since the server
    // started, the headline is the TV's own name.
    const nothingSeen = asleep && q('source').textContent === '—';
    if (nothingSeen) q('source').textContent = deviceName || '—';
    srcEl.classList.toggle('last', asleep && !nothingSeen);
    srcEl.classList.toggle('blank', nothingSeen);
    if (typeof renderRadioLine === 'function') renderRadioLine(asleep ? null : d.radio || null);
    const sleepEl = q('hdr-sleep');
    if (sleepEl) {
      const sl = d.sleepTimer && d.sleepTimer !== 'off' ? d.sleepTimer : '';
      sleepEl.hidden = asleep || !sl;
      if (sl) {
        // The minutes left, on a TV that says; as set on one that does not.
        const n = d.sleepLeft ? Math.ceil(d.sleepLeft / 60) : sl;
        sleepEl.title = t('header.sleep', 'Sleep timer {n} min', { n });
        sleepEl.querySelector('span').textContent = t('ctl.sleep.minutes', '{n} min', { n });
      }
    }
    const pic = d.picture || {};

    // Summarise the collapsed groups so their current values are readable
    // without opening them. Must sit after `pic` is declared - referencing a
    // const before its declaration throws, and tick() swallows that silently
    // for the first six seconds, so the whole render just stops updating.
    if (q('ds-cur')) {
      // sleep timer + front lights
      const stLeased = getLease('sleepTimer', d.sleepTimer || 'off');
      const st = stLeased !== undefined ? stLeased : (d.sleepTimer || 'off');
      ['off','10','30','60','90','120'].forEach(v => {
        const b = q('sl_' + v);
        if (b) b.classList.toggle('on', st === v);
      });
      const lights = d.lights || {};
      // Each setting shows only where the TV has it; Display only when it has any.
      const qbVal = getLease('quickBoot', d.quickBoot);
      advPill('quickboot', 'btn_quickboot', qbVal !== undefined ? qbVal : d.quickBoot);
      const btsVal = getLease('btStandby', d.btStandby);
      advPill('btstandby', 'btn_btstandby', btsVal !== undefined ? btsVal : d.btStandby);
      const usbVal = getLease('usbPower', d.usbPower);
      renderUsbPower(usbVal !== undefined ? usbVal : d.usbPower);
      usbPicksTick(d);
      const halVal = getLease('homeAutoLaunch', d.homeAutoLaunch);
      const halNow = halVal !== undefined ? halVal : d.homeAutoLaunch;
      if (typeof halNow === 'boolean' && typeof homeStatus === 'object' && homeStatus && homeStatus.homeAutoLaunch !== halNow) {
        homeStatus.homeAutoLaunch = halNow;
        const hb = q('home-autolaunch');
        if (hb) updateToggle(hb, { cls: halNow ? 'good' : 'idle', label: halNow ? t('common.on', 'On') : t('common.off', 'Off'), on: halNow });
      }
      // Before the times below, which are shown by it.
      const clock12Val = getLease('clockHour12', d.clockHour12);
      const clock12Now = clock12Val !== undefined ? clock12Val : d.clockHour12;
      setClock12(clock12Now === true);
      const pendingStart = getLease('alwaysReadyOffStart', d.alwaysReadyOff?.start);
      lastArOff = pendingStart ? standbyWindow(parseInt(pendingStart, 10)) : d.alwaysReadyOff;
      const arLeased = getLease('alwaysReady', d.alwaysReady);
      const arVal = arLeased !== undefined ? arLeased : d.alwaysReady;
      advPill('ar', 'btn_ar', arVal);
      const arsVal = getLease('alwaysReadyScreen', d.alwaysReadyScreen);
      advPill('ars', 'btn_ars', arsVal !== undefined ? arsVal : d.alwaysReadyScreen);
      arOffRow(arVal ? lastArOff : undefined);
      const nrRow = q('row-nightlyrefresh');
      if (nrRow) {
        const nrSupported = typeof d.nightlyRefresh === 'boolean';
        nrRow.hidden = !(arVal && d.alwaysReadyOff && nrSupported);
        if (!nrRow.hidden) {
          const nrVal = getLease('nightlyRefresh', d.nightlyRefresh);
          advPill('nightlyrefresh', 'btn_nightlyrefresh', nrVal !== undefined ? nrVal : d.nightlyRefresh);
        }
      }
      powerTimerRows(d.powerTimers);
      const wolVal = getLease('wakeOnLan', d.wakeOnLan);
      advPill('wol', 'btn_wol', wolVal !== undefined ? wolVal : d.wakeOnLan);
      renderStandbyPreview();
      advPill('clock12', 'btn_clock12', clock12Now);
      if (typeof clock12Now === 'boolean' && typeof homeStatus === 'object' && homeStatus && homeStatus.clockHour12 !== clock12Now) {
        homeStatus.clockHour12 = clock12Now;
        if (typeof renderHomeColours === 'function') renderHomeColours();
      }
      const logoVal = getLease('lgLogo', d.lgLogo);
      // One choice in its place where the TV's own switch-off picture can be changed.
      const offPicture = d.switchOffPicture;
      advPill('lglogo', 'btn_lglogo', offPicture ? undefined : logoVal !== undefined ? logoVal : d.lgLogo);
      q('row-switchoff').hidden = !offPicture;
      if (offPicture) q('switchoff-sel').value = getLease('switchOffPicture', offPicture) || offPicture;
      const sbVal = getLease('standbyLight', lights.standby);
      advPill('standby', 'lt_standby', sbVal !== undefined ? sbVal : lights.standby);
      const ltLogoVal = getLease('logoLight', lights.logo);
      advPill('logolight', 'lt_logo', lights.hasLogo ? (ltLogoVal !== undefined ? ltLogoVal : lights.logo) : undefined);
      if (q('adv-display')) q('adv-display').hidden = d.clockHour12 === undefined;
      if (q('adv-lights')) q('adv-lights').hidden = lights.standby === undefined && !lights.hasLogo;
      const pc = d.piccapCapture;
      const pcVal = getLease('piccap', pc ? pc.running : undefined);
      renderAmbientPower('piccap', pc ? (pcVal !== undefined ? pcVal : pc.running) : undefined);
      for (const id of ['btn_piccap', 'ctl_piccap']) q(id).disabled = !!pc && pc.writable === false;
      const hs = d.huesyncStreaming;
      renderHuesyncSettings(hs);
      const hsVal = getLease('huesync', hs ? hs.streaming : undefined);
      renderAmbientPower('huesync', hs ? (hsVal !== undefined ? hsVal : hs.streaming) : undefined);
      q('ambient-huesync').hidden = !hs;
      q('ambient-piccap').hidden = !pc;
      q('ambient-empty').hidden = !!pc || !!hs;
      q('control-ambient').hidden = !pc && !hs;
      const devVal = getLease('deviceDetection', d.deviceDetection);
      advPill('devdetect', 'btn_devdetect', devVal !== undefined ? devVal : d.deviceDetection);
      const scanVal = getLease('deviceScans', d.deviceScans);
      advPill('devscans', 'btn_devscans', scanVal !== undefined ? scanVal : d.deviceScans);
      if (q('adv-devices')) q('adv-devices').hidden = d.deviceDetection === undefined && d.deviceScans === undefined && !advLgsDevices;
      if (typeof syncAdvSubTabs === 'function') syncAdvSubTabs();
      if (q('tl-cur')) {
        showSleepTimer(st, st === d.sleepTimer ? d.sleepLeft : 0);
        if (activeTab === 'settingspanel' && settingsBarChoice) refreshSettingsPreviewTime();
      }

      q('ds-cur').textContent = picModeName(pic);
      if (q('snd-cur')) q('snd-cur').textContent = soundOutputLabel(d.sound?.output_raw, d.audio_output || '');
    }

    renderRemoteBattery(d.remote);

    /* The badge names the format the source is sending, and the picture
       settings' family only where the TV reports no format: in standby, or
       with nothing from its video output service. The format is cached for 4 s
       and the family for 10 s, so across a change they can disagree for a
       poll; following the format whenever there is one keeps the badge from
       flipping between the two. Low latency is the family's ALLM suffix
       either way. */
    const fmt = d.signal_format;
    let dr = pic.dynamicRange || '', drClass = '';
    if (fmt && fmt.type) {
      dr = fmt.type_display || fmt.type;
      if (/ALLM$/.test(pic.dynamicRange_raw || '')) dr = t('metrics.stream.lowLatency', '{format} \u00b7 Low latency', { format: dr });
      drClass = /^dolby_vision/.test(fmt.type) ? 'dv' : fmt.type === 'sdr' ? 'sdr' : 'hdr';
    } else if (dr) {
      drClass = /dolby/i.test(dr) ? 'dv' : /hdr/i.test(dr) ? 'hdr' : 'sdr';
    }
    const drBadge = dr ? `<span class="stream-tag ${drClass}">${esc(dr)}</span>` : '';
    const modeName = picModeName(pic);
    const modeBadge = modeName ? `<span class="stream-mode stream-pic">${esc(modeName)}</span>` : '';
    const resStr = d.signal ? `<span class="stream-mode">${esc(d.signal)}</span>` : '';
    lastInputNames = d.inputs || {};
    if (typeof inputsPortStats === 'function') inputsPortStats(d);

    const primList = [drBadge, resStr, modeBadge].filter(Boolean);
    q('stream-primary').innerHTML = primList.length ? primList.join('') : '';

    if (typeof hdmiStats === 'function') hdmiStats(d);
    renderHdmiDiag(d.hdmi_diag, d.colorimetry || (d.picture_engine && d.picture_engine.colorimetry) || '');

    // temp is null in two different situations: the sensor is warming up
    // (~80s after boot, file exists but reads 0), or the platform has no
    // thermal sensor at all (webOS 3.x - no /proc/lg/pm/temperature, empty
    // /sys/class/thermal, no hwmon). capabilities.thermal separates them.
    // Never push null into hist: Math.min/max coerce it to 0, which is where
    // the old "MIN 0 MAX 0" came from on sensorless sets.
    const noThermal = !!(d.capabilities && d.capabilities.thermal === false);
    if (q('tempblock')) q('tempblock').hidden = noThermal;
    const hasTemp = !(d.temp === null || d.temp === undefined);
    q('temp').textContent = hasTemp ? d.temp : '\u2014';
    q('degsym').hidden = !hasTemp;
    q('tempbig').classList.toggle('none', !hasTemp);
    if (hasTemp) {
      document.documentElement.style.setProperty('--hot', thermal(d.temp));
      // Seed from the server's ring buffer on first paint so the trace says
      // something immediately, then track locally at the UI's own cadence.
      if (!hist.length && Array.isArray(d.temps) && d.temps.length) hist = d.temps.slice(-240);
      else { hist.push(d.temp); if (hist.length > 240) hist.shift(); }
    }
    trace(hist);
    q('trange').textContent = noThermal ? t('metrics.temp.noSensor', 'NO THERMAL SENSOR')
      : hist.length ? t('metrics.temp.range', 'MIN {min}   MAX {max}', { min: Math.min(...hist), max: Math.max(...hist) })
      : t('metrics.temp.warmingUp', 'WARMING UP');
    q('mhz').textContent = d.mhz ? d.mhz + ' MHZ' : '';

    /* The core figures are positional, so the c0/c1 prefixes were four
       redundant labels competing for a 132px column - at three digits each the
       last core was being ellipsised away exactly when the TV was busy. */
    /* Only the cores that are online, so the count moves as the TV parks and
       wakes them - say how many are down rather than leaving that unexplained. */
    const live = d.cores || [];
    const parked = Math.max(0, (d.coresTotal || live.length) - live.length);
    const cores = live.map(v => v + '%').join('  ·  ') +
      (parked ? '  ·  ' + t('metrics.cpu.parked', '{n} parked', { n: parked }) : '');
    row('cpu', d.load + '<small>%</small>', d.load, cores, 85);

    lastMemTotalMb = d.mem.total ? d.mem.total / 1024 : 0;
    const mu = d.mem.total ? 100 * (d.mem.total - d.mem.avail) / d.mem.total : NaN;
    q('row-mem').hidden = !d.mem.total;
    row('mem', mu.toFixed(0) + '<small>%</small>', mu,
        mb(d.mem.total - d.mem.avail) + ' / ' + mb(d.mem.total) + ' MB', 90);

    const su = d.swap.total ? 100 * (d.swap.total - d.swap.free) / d.swap.total : NaN;
    q('row-swap').hidden = !d.swap.total;
    row('swap', su.toFixed(0) + '<small>%</small>', su,
        mb(d.swap.total - d.swap.free) + ' / ' + mb(d.swap.total) + ' MB' +
        (d.swap.backing ? ' ' + d.swap.backing : ''));

    // Wired sets report no wlan0; hide rather than showing a blank signal.
    q('row-net').hidden = !(d.wifi || d.net);
    const rx = d.net && Number.isFinite(d.net.rx) ? d.net.rx / 1024 : NaN, tx = d.net ? (d.net.tx / 1024) : 0;
    /* Totals are per-interface and come from whichever link the rate was
       measured on, so a Wi-Fi set reads its own counters, not a dormant eth0. */
    const nt = d.netTotal;
    const netParts = [];
    // row() writes the sub-line as textContent, so the SSID goes in unescaped.
    if (d.ssid) netParts.push(d.ssid);
    if (d.wifi && d.wifi.level) netParts.push(d.wifi.level + ' dBm');
    else if (d.wifiPercent) netParts.push(t('metrics.sys.signalPercent', 'Signal {percent}%', { percent: d.wifiPercent }));
    if (tx > 0) netParts.push(t('metrics.net.up', '{rate} kB/s up', { rate: tx.toFixed(0) }));
    if (nt) netParts.push('↓ ' + bytes(nt.rx) + ' ↑ ' + bytes(nt.tx));
    row('net', rx.toFixed(0) + '<small>kB/s</small>', rx,
        netParts.join('  ·  ') || t('metrics.net.connected', 'Connected'));
    recordOverview(lastOk, d.load, mu, su, rx);
    drawOverview();

    // System info: what the TV is, what it runs and how it is connected.
    if (typeof sysinfoStats === 'function') sysinfoStats(d);

    /* The ambient sensor is a reading rather than panel wear, so it stays on
       the System tab while the panel figures live with the protections. */
    if (q('refreshblock')) q('refreshblock').hidden = !d.screen_refresh_hz;
    if (d.screen_refresh_hz && q('refresh-hz')) {
      q('refresh-hz').textContent = d.screen_refresh_hz;
      q('refresh-frames').setAttribute('d', refreshFrames(d.screen_refresh_hz));
    }
    const lux = d.lightSensor;
    if (q('luxblock')) q('luxblock').hidden = !lux;
    if (lux && q('lux')) {
      const level = Math.max(0, Math.round(lux.lux));
      q('lux').textContent = level;
      const share = lightShare(level);
      q('lux-fill').style.width = (share * 100).toFixed(0) + '%';
      // The lamp's light, never quite out: a dark room still reads a little.
      q('lux-glow').style.opacity = (0.15 + 0.85 * share).toFixed(2);
      q('lux-sub').textContent = (level < 10 ? t('metrics.light.dark', 'Dark') : level < 50 ? t('metrics.light.dim', 'Dim')
        : level < 200 ? t('metrics.light.moderate', 'Moderate') : t('metrics.light.bright', 'Bright')) +
        ' \u00b7 ' + t('metrics.light.from', 'approximate, from the TV\u2019s light sensor');
    }

    const st_ = d.appStorage;
    q('appstore-cell').hidden = !st_;
    if (st_) {
      q('appstore').textContent = (st_.freeMb / 1024).toFixed(1);
      q('appstore-sub').textContent = t('metrics.storage.used', '{pct}% of {total} GB used', { pct: st_.pct, total: (st_.totalMb / 1024).toFixed(1) });
    }
    /* Flash wear is independent of panel type, but the counters do not exist
       on webOS 3.x - drop the cells rather than print "unknown" twice. */
    const wear_ = !(d.capabilities && d.capabilities.emmcWear === false) &&
      !!(d.emmc && d.emmc.wear && d.emmc.wear !== 'unknown');
    q('flash-row').hidden = !wear_;
    q('meter-storage').hidden = !st_ && !wear_;
    if (wear_) {
      const wear = (d.emmc && d.emmc.wear) || '';
      q('flash-wear').textContent = wear.replace('-', '–') || '—';
      // The flash reports its wear in tenths of its life ("0-10%"), one
      // segment each; a band past 100% fills them all.
      const upper = /(\d+)%/.exec(wear.replace(/^.*-/, ''));
      const tenths = upper ? Math.min(10, Math.ceil(parseInt(upper[1], 10) / 10)) : /exceed/i.test(wear) ? 10 : 0;
      const meter = q('flash-meter');
      if (meter.dataset.tenths !== String(tenths)) {
        meter.dataset.tenths = String(tenths);
        meter.innerHTML = Array.from({ length: 10 }, (_, i) => `<i${i < tenths ? ' class="on"' : ''}></i>`).join('');
      }
      /* emmc.health is the wear band inverted - the same register, arithmetic
         the other way up - so showing both said one thing twice. pre_eol_info
         is a separate register and the only one that can warn on its own. */
      const eol = (d.emmc && d.emmc.eol) || '';
      const health = q('flash-health');
      health.className = 'pill ' + (eol === 'Urgent' ? 'bad' : eol === 'Warning' ? 'warn' : eol === 'Normal' ? 'good' : 'idle');
      health.textContent = eol === 'Urgent' ? t('metrics.flashHealth.urgent', 'Urgent')
        : eol === 'Warning' ? t('metrics.flashHealth.warning', 'Warning')
        : eol === 'Normal' ? t('metrics.flashHealth.normal', 'Normal') : '—';
    }
    pruneEmptySections();

    const mLeased = getLease('mute', d.muted);
    muted = mLeased !== undefined ? mLeased : !!d.muted;
    if (!volDragging) {
      // A sound system's own level over ARC (Show the sound system's volume): shown in
      // place of the TV's count, which setting a level would move instead, so it is stepped
      // unless the server can set the sound system's own.
      // It is null until the sound system reports one: no level is shown then.
      const {followed, system} = dashboardVolumeSource(d);
      volumeUnknown = followed && system === null;
      const vLeased = followed && !d.sound_system_direct ? undefined : getLease('volume', followed ? system : d.volume);
      const v = vLeased !== undefined ? vLeased : followed ? system || 0 : (typeof d.volume === 'number' ? d.volume : 0);
      // The server says how the volume can be changed: set, stepped (a
      // receiver on HDMI ARC/eARC takes only up and down), or not at all.
      volumeDirect = followed && d.sound_system_direct === true;
      const ctl = volumeDirect ? 'level' : followed && d.volume_control === 'level' ? 'steps' : d.volume_control || (d.volume === null ? 'none' : 'level');
      const level = ctl === 'level';
      const settling = Date.now() < volSettleUntil;
      /* On HDMI ARC the slider sets the TV's own level, which a receiver that
         keeps its own may ignore while still following the remote's keys
         (a C1 with an AV receiver on eARC, #437), so - and + show beside it. */
      const arc = /arc/.test((d.sound && d.sound.output_raw) || '');
      const steps = ctl === 'steps' || (level && arc);
      if (q('vol-row')) q('vol-row').classList.toggle('both', level && steps);
      if (q('vol-steps')) {
        q('vol-steps').hidden = !steps;
        q('vol-steps').querySelectorAll('button').forEach(b => { b.disabled = settling; });
      }
      if (q('vol-wrap')) {
        q('vol-wrap').hidden = ctl === 'steps';
        q('vol-wrap').classList.toggle('off', ctl === 'none' || settling);
        q('vol-wrap').title = ctl === 'none' ? t('ctl.volumeExternal', 'The volume is set on the sound device') : '';
      }
      if (q('vol-slider')) {
        q('vol-slider').value = v;
        q('vol-slider').disabled = !level || settling;
      }
      // Mute is refused wherever the volume is ("Current Scenario doesn't
      // support mute"), and passed on where up and down are.
      if (q('mute')) q('mute').disabled = ctl === 'none' || settling;
      if (q('vol-fill')) q('vol-fill').style.width = (level ? v : 0) + '%';
      q('vol').title = volumeUnknown ? t('ctl.volumeExternal', 'The volume is set on the sound device') : '';
      q('vol').textContent = muted ? t('ctl.muted', 'MUTED') : level || system !== null ? v : '—';
      if (q('vol-wrap')) q('vol-wrap').classList.toggle('muted', muted);
      const hdrVol = q('hdr-vol'), hdrVolVal = q('hdr-vol-val'), hdrVolFill = q('hdr-vol-fill');
      if (hdrVol && hdrVolVal) {
        const showHdrVol = !asleep && ctl !== 'none' && (level || muted || followed);
        hdrVol.hidden = !showHdrVol;
        hdrVol.classList.toggle('muted', muted);
        hdrVol.classList.toggle('can-slide', level && !settling);
        hdrVol.disabled = settling;
        hdrVol.setAttribute('aria-pressed', String(muted));
        hdrVolVal.textContent = muted ? t('ctl.muted', 'MUTED') : volumeUnknown ? '—' : String(v);
        if (hdrVolFill) hdrVolFill.style.width = (level || system !== null ? v : 0) + '%';
      }
    }
    q('mute').classList.toggle('on', muted);

    if (d.inputs && !q('inputs').dataset.built) {
      const inKeys = Object.keys(d.inputs);
      q('inputs').innerHTML = inKeys.map(k => controlSourceButton(k, d.inputs[k], false)).join('') +
        controlSourceButton('livetv', t('ctl.liveTv', 'Live TV'), inKeys.length % 2 === 0);
      q('inputs').dataset.built = '1';
    }

    const inLeased = getLease('input', d.app);
    const activeApp = inLeased !== undefined ? inLeased : d.app;
    const srcBtn = q('source'), srcMenu = q('source-menu');
    if (srcBtn && srcMenu) {
      if (d.inputs && !srcMenu.dataset.built) {
        const inKeys = Object.keys(d.inputs);
        srcMenu.innerHTML = inKeys.map(k =>
          `<button type="button" role="menuitem" data-src-in="${esc(k)}" onclick="pickSourceInput('${jsq(k)}')"><span>${esc(d.inputs[k])}</span></button>`
        ).join('') +
          `<button type="button" role="menuitem" data-src-in="livetv" onclick="pickSourceInput('livetv')"><span>${esc(t('ctl.liveTv', 'Live TV'))}</span></button>`;
        srcMenu.dataset.built = '1';
      }
      const canSwitch = !!(d.inputs && !asleep && !isComp);
      srcBtn.classList.toggle('has-menu', canSwitch);
      if (!canSwitch) closeSourceMenu();
      for (const b of srcMenu.querySelectorAll('button[data-src-in]')) {
        b.classList.toggle('on', !!(activeApp && b.getAttribute('data-src-in') === activeApp));
      }
    }
    if (activeApp) {
      lastAppId = activeApp;
      const inBtns = q('inputs') ? q('inputs').querySelectorAll('button') : [];
      let foundInBtn = false;
      for (let b of inBtns) {
        const isCur = b.id === 'in_' + activeApp;
        b.classList.toggle('on', isCur);
        if (b.getAttribute('aria-pressed') !== String(isCur)) b.setAttribute('aria-pressed', String(isCur));
        if (isCur) {
          if (q('currapp-lbl')) q('currapp-lbl').textContent = b.textContent;
          foundInBtn = true;
        }
      }
      if (!foundInBtn && q('currapp-lbl')) {
        q('currapp-lbl').textContent = (d.app_name || d.display_title || activeApp);
      }
    } else {
      if (q('currapp-lbl')) q('currapp-lbl').textContent = isComp ? t('ctl.app.maintenance', 'Maintenance')
        : (ps.label || t('ctl.app.standby', 'Standby'));
      const inBtns = q('inputs') ? q('inputs').querySelectorAll('button') : [];
      for (let b of inBtns) {
        b.classList.toggle('on', false);
        b.setAttribute('aria-pressed', 'false');
      }
    }

    if (d.apps && d.apps.length) {
      if (!installedApps.length) {
        installedApps = d.apps;
        renderApps(activeApp);
      } else {
        const appBtns = q('apps') ? q('apps').querySelectorAll('button') : [];
        for (let b of appBtns) {
          b.classList.toggle('on', !!(activeApp && (b.id === 'app_' + activeApp.replace(/[^a-zA-Z0-9_-]/g, '_') || b.id === 'app_com_webos_app_' + activeApp)));
        }
      }
    }

    /* The screen saver is drawn by whatever app registered for it, and an
       input registers nothing - so it cannot run over HDMI or Live TV. Say why
       rather than leaving a button that does nothing when pressed. */
    // The tab is about the panel, so an LCD set has no use for it.
    isOledSet = !!d.oled;
    if (q('tab-btn-oledcare')) q('tab-btn-oledcare').hidden = !isOledSet;
    // If it was showing when the set turned out not to be an OLED, leave it.
    if (!isOledSet && activeTab === 'oledcare') showTab('control');

    // LG's signal info overlay, where the TV's hotkey app has it (not webOS 4).
    const noSignalInfo = !!(d.capabilities && d.capabilities.signalInfo === false);
    if (q('signalinfo-set')) q('signalinfo-set').hidden = noSignalInfo;

    ambientAvailable = !!(d.huesyncStreaming || d.piccapCapture);
    q('tab-btn-ambient').hidden = !ambientAvailable;
    if (!ambientAvailable && activeTab === 'ambient') showTab('control');

    const ssOnInput = /^hdmi[1-4]$/.test(d.app || '') || d.app === 'livetv';
    // In standby, with the screen off or during pixel compensation the TV
    // refuses ("Invalid State change Request"), so the buttons say why first.
    const ssTvOff = isStandby || isScreenOff || isComp;
    if (typeof iptvPowerChanged === 'function') iptvPowerChanged(isStandby || isComp);
    refuseScreensaver(q('btn_ss'), ssTvOff && !d.screenSaver ? SS_TV_OFF : ssOnInput ? SS_ONLY_IN_APPS : '');
    /* Same control on the Screensaver tab, where it says which way it will go:
       there is one command and the TV decides, so the label follows the TV. */
    if (q('ss-toggle')) {
      const ssOn = !!d.screenSaver;
      // Rewriting the label replaces the text node under the pointer, which
      // costs the tooltip the same way rewriting the title does.
      setIfChanged(q('ss-toggle'), 'textContent',
                   ssOn ? t('ss.dismiss', 'Dismiss screen saver') : t('ss.start', 'Start screen saver'));
      q('ss-toggle').classList.toggle('on', ssOn);
      // Dismissing works from anywhere; only starting one needs an app.
      const ssBlocked = (typeof ssBlockedReason === 'string' && !ssOn) ? ssBlockedReason : '';
      refuseScreensaver(q('ss-toggle'),
        !ssWritable ? t('common.controlsOff', 'Controls are disabled in config.json.')
        : ssSwitching ? SS_SWITCHING
        : (ssTvOff && !ssOn) ? SS_TV_OFF
        : ssBlocked ? ssBlocked
        : (ssOnInput && !ssOn) ? SS_ONLY_IN_APPS : '');
    }

    if (d.picture) {
      const pmLeased = getLease('pictureMode', d.picture.mode_raw);
      const curPm = pmLeased !== undefined ? pmLeased : d.picture.mode_raw;
      if (q('picmode-lbl') && !pmLeased) q('picmode-lbl').textContent = (d.picture.mode || d.picture.mode_raw || '').toUpperCase();
      /* Rebuild only when the set actually changes - it changes when the source
         does, and rewriting the buttons on every tick would kill the :active
         state mid-press. */
      const modes = d.picture.modes || [];
      const sig = modes.map(m => m.value).join(',');
      const box = q('picmodes');
      if (box && box.dataset.sig !== sig) {
        box.dataset.sig = sig;
        box.innerHTML = modes.map(m =>
          `<button id="pm_${esc(m.value)}" onclick="sendCommand('pictureMode','${jsq(m.value)}')">${esc(m.label)}</button>`
        ).join('');
      }
      if (box) {
        for (let b of box.querySelectorAll('button')) {
          const isCur = b.id.replace('pm_', '') === curPm;
          b.classList.toggle('on', isCur);
          // The button carries the mode's name in the page's language.
          if (isCur && q('picmode-lbl')) q('picmode-lbl').textContent = b.textContent.toUpperCase();
        }
      }

      if (!blDragging && typeof d.picture.backlight === 'number') {
        const blLeased = getLease('backlight', d.picture.backlight);
        showBacklight(blLeased !== undefined ? blLeased : d.picture.backlight);
      }
      if (q('bl-name')) q('bl-name').textContent = isOledSet === false
        ? t('ctl.backlight', 'Backlight') : t('ctl.oledLight', 'OLED light');

      const esLeased = getLease('energySaving', d.picture.energySaving);
      const es = esLeased !== undefined ? esLeased : (d.picture.energySaving || '');
      if (q('energy-lbl')) q('energy-lbl').textContent = (ENERGY_STEPS[es] || es || '—').toUpperCase();
      const esBox = q('energysteps');
      if (esBox) {
        for (let b of esBox.querySelectorAll('button')) {
          b.classList.toggle('on', b.id.replace('es_', '') === es);
        }
      }
    }

    if (d.sound) {
      // The format of what is playing: set only while something plays.
      const fmtIn = d.sound.input;
      if (q('sound-format-set')) q('sound-format-set').hidden = !(fmtIn && fmtIn.codec);
      if (fmtIn && fmtIn.codec && q('sound-format')) {
        q('sound-format').textContent = (fmtIn.immersive ? fmtIn.codec + ' \u00b7 ' + fmtIn.immersive : fmtIn.codec).toUpperCase();
      }
      // The TV reports optical as external_optical (B8, C2) and its speakers as
      // internal on some firmware; the buttons carry the other id.
      const soRaw = { external_optical: 'optical', internal: 'tv_speaker' }[d.sound.output_raw] || d.sound.output_raw || '';
      const soLeased = getLease('soundOutput', soRaw);
      const curSo = soLeased !== undefined ? soLeased : soRaw;
      if (q('soundout-lbl') && !soLeased) q('soundout-lbl').textContent = soundOutputLabel(soRaw, d.sound.output || d.sound.output_raw || '').toUpperCase();
      // Bluetooth only with an audio device connected: without one the TV
      // opens its own pairing prompt and falls back to the speakers.
      const noBt = d.sound.bt_audio === false;
      // Once the TV has said which outputs it offers, a button shows only if
      // it is one of them, and the rest go in More.
      const offered = Array.isArray(d.sound.outputs) ? d.sound.outputs : null;
      const onButtons = offered ? new Set(offered.map(o => SOUND_BUTTON[o.id]).filter(Boolean)) : null;
      const soBtns = q('soundouts') ? q('soundouts').querySelectorAll('button') : [];
      for (let b of soBtns) {
        if (!b.id.startsWith('so_')) continue;
        const id = b.id.replace('so_', '');
        const isCur = id === curSo;
        b.hidden = !isCur && ((onButtons && !onButtons.has(id)) || (id === 'bt_soundbar' && noBt));
        b.classList.toggle('on', isCur);
        if (isCur && soLeased && q('soundout-lbl')) q('soundout-lbl').textContent = b.textContent.toUpperCase();
      }
      renderMoreOutputs(offered ? offered.filter(o => !SOUND_BUTTON[o.id]) : [], curSo);
    }

    setVersion(d.tvwebVersion);
    // The TV's name where the network's DNS has one, or else the address
    // easier to read.
    const tvName = d.hostname || d.address || d.address6;
    q('tv-name').textContent = tvName || '';
    q('tv-name').hidden = !tvName;
    // Several groups stay hidden until the first payload says the TV has them,
    // so the columns are only worth filling once that has happened.
    if (firstData) relayout(true);
  } catch (e) {
    if (updRestarting) return;
    q('panels').classList.add('stale');
    if (Date.now() - lastOk <= 6000) return;
    if (e.offline) {
      if (q('offline-msg')) q('offline-msg').style.display = '';
      if (q('err')) q('err').style.display = 'none';
      q('offline').hidden = false;
    } else {
      showErr(e.message || t('common.unreachable', 'Can’t reach the TV'));
    }
  }
}

// The steps the picture service accepts, in the TV's own order.
const ENERGY_STEPS = {
  auto: t('energy.auto', 'Auto'), off: t('common.off', 'Off'), min: t('energy.min', 'Minimum'),
  med: t('energy.med', 'Medium'), max: t('energy.max', 'Maximum'), screen_off: t('ctl.screenOff', 'Screen off')
};
