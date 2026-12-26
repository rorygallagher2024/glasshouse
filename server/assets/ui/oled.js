// The OLED care tab.

let oledWritable = true;
// The protections shown, by key; null until the tab has been read, so search offers them all.
let oledSettable = null;

// Built when the tab renders rather than at load, so the text is looked up
// after the page's language is known.
const OLED_ROWS = () => [
  { key: 'screenShift', name: t('oled.shift', 'Screen Shift'), sub: t('oled.shift.sub', 'Pixel orbiting'),
    desc: t('oled.shift.desc', 'Nudges the whole picture by a pixel at a time so a static edge never sits on the same line for long. Costs nothing visually.'),
    kind: 'shift' },
  { key: 'logoDimming', name: t('oled.logo', 'Logo Dimming'), sub: t('oled.logo.sub', 'Local dimming'),
    desc: t('oled.logo.desc', 'Dims only the static logos and banners a channel leaves in a corner, and leaves the rest of the picture alone.'),
    kind: 'logo' },
  { key: 'tpc', name: t('oled.tpc', 'Temporal Peak Control'), sub: 'ASBL', guarded: true,
    desc: t('oled.tpc.desc', 'Lowers overall brightness when a bright image is held, which is what makes a mostly-white screen fade after a few seconds. Switching it off keeps full brightness and puts more heat through the panel.'),
    kind: 'protection' },
  { key: 'gsr', name: t('oled.gsr', 'Global Stress Reduction'), sub: 'GSR', guarded: true,
    desc: t('oled.gsr.desc', 'Dims the whole screen when it detects a stationary element such as a HUD or news ticker. Switching it off stops the dimming and leaves that element burning in at full brightness.'),
    kind: 'protection' }
];

// Draw one landscape when OLED Care first opens. Only the picture inside
// the bezel moves. The displacement and timing are exaggerated for scale.
function oledIllustration() {
  let contours = '';
  for (let i = 0; i < 22; i++) {
    const h = i * 3;
    contours += `M-40 ${113 + h} Q12 ${39 + h * 1.6} 64 ${83 + h}
      T156 ${106 + h} C205 ${96 + h} 215 ${38 + h * 1.8} 266 ${75 + h}
      S322 ${97 + h} 370 ${57 + h * 1.5}`;
  }
  return `<svg viewBox="0 0 400 270" fill="none" stroke="currentColor" stroke-linejoin="round">
    <defs>
      <clipPath id="oc-glass"><rect width="320" height="180" rx="2"/></clipPath>
      <linearGradient id="oc-lines" x2="0" y2="1">
        <stop stop-color="currentColor"/><stop offset="1" stop-color="currentColor" stop-opacity=".09"/>
      </linearGradient>
      <linearGradient id="oc-sun" x2="0" y2="1">
        <stop stop-color="var(--green)" stop-opacity=".5"/><stop offset="1" stop-color="var(--green)" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <path opacity=".18" d="M12 231l266 24 112-15M60 225l250 22 72-10M100 220l228 20"/>
    <path opacity=".7" d="M148 200v18l-48 9v4l146 13 42-7v-4l-50-14v-11M100 227l146 13 42-7m-42 7v4m-18-36v18l-128 1m128-1 60 7"/>
    <g transform="matrix(1 .085 0 1 40 10)">
      <path opacity=".5" d="M-4-4l6-3h321l4 3v184l-3 4M324-4l3-1"/>
      <rect x="-4" y="-4" width="328" height="188" rx="4" fill="var(--bg)"/>
      <rect width="320" height="180" rx="2" opacity=".4"/>
      <g clip-path="url(#oc-glass)">
        <g class="oc-picture">
          <g class="oc-scene">
            <path opacity=".42" d="M22 29h2m18 23h1m28-28h1m22 22h2m19-33h1m76 11h2m8 35h1m30-24h1m14-21h2m51 46h1"/>
            <circle cx="141" cy="74" r="31" fill="url(#oc-sun)" stroke="var(--green)"/>
            <path stroke="var(--green)" opacity=".55" d="M109 77h64m-62 5h60m-58 6h56m-50 7h44"/>
            <path d="${contours}" stroke="url(#oc-lines)" stroke-width=".85"/>
            <path opacity=".38" d="M-20 95l62-40 61 34 33-12 40 20 35-17 19 4 41-36 70 46"/>
          </g>
          <g class="oc-logo">
            <path stroke="var(--green)" d="M265 23v-8h8m23 0h8v8m0 15v8h-8m-23 0h-8v-8"/>
            <use href="#gh-mark" transform="translate(262 8) scale(.088)"/>
          </g>
          <g class="oc-hud" stroke="var(--green)">
            <path stroke-width="3" d="M18 157h65m-65 6h48"/>
            <circle cx="160" cy="90" r="10"/><path d="M160 74v10m0 12v10m-16-16h10m12 0h10"/>
          </g>
        </g>
      </g>
    </g>
  </svg>`;
}

function oledPreviews(rows) {
  const tv = q('oc-tv');
  const buttons = q('oc-previews');
  if (!tv.firstChild) tv.innerHTML = oledIllustration();
  const preview = key => {
    tv.dataset.mode = key;
    // Replaying the selected effect must also work with the keyboard.
    if (tv.getAnimations) tv.getAnimations({ subtree: true }).forEach(animation => {
      animation.currentTime = 0;
      animation.play();
    });
    for (const button of buttons.children) {
      button.setAttribute('aria-pressed', button.dataset.preview === key);
    }
  };
  buttons.innerHTML = rows.map(r =>
    `<button type="button" data-preview="${r.key}">${esc(r.name)}</button>`).join('');
  buttons.onclick = event => {
    const button = event.target.closest('button');
    if (button) preview(button.dataset.preview);
  };
  preview(oledSettable.includes(tv.dataset.mode) ? tv.dataset.mode : 'logoDimming');
}

async function loadOledCare() {
  let d;
  try {
    d = await (await fetch(api('/api/oledcare'), { cache: 'no-store' })).json();
  } catch (e) { showErr(e.message); return; }
  if (!d || !d.ok) { showErr((d && d.error) || t('oled.readFailed', 'Could not read the panel protections')); return; }
  oledWritable = d.writable;

  const state = v => v === null || v === undefined ? null : !!v;
  const onOff = on => on ? t('common.on', 'On') : t('common.off', 'Off');
  // A protection the TV gives no way to see or change is left out: LG runs it
  // either way, and a row with nothing to press only raises a question.
  const rows = OLED_ROWS().filter(r => r.kind !== 'protection' || state(d[r.key]) !== null);
  oledSettable = rows.map(r => r.key);
  oledPreviews(rows);
  const html = rows.map(r => {
    // Marked apart only when they can actually be changed here - the warning
    // that explains the colour is hidden otherwise.
    let pill;
    const cls = (r.guarded && d.serviceControls) ? ' guarded' : '';
    if (r.kind === 'shift') {
      const on = /on/i.test(d.screenShift || '');
      pill = renderToggle({
        cls: on ? 'good' : 'idle',
        label: onOff(on),
        next: on ? 'off' : 'on',
        attrs: 'data-oled="screenShift"'
      });
    } else if (r.kind === 'logo') {
      const v = String(d.logoDimming || 'off').toLowerCase();
      const label = v === 'strong' ? t('oled.logo.high', 'High') : v === 'light' ? t('oled.logo.light', 'Light') : t('common.off', 'Off');
      pill = renderToggle({
        cls: v === 'off' ? 'idle' : 'good',
        label: label,
        next: v === 'off' ? 'light' : (v === 'light' ? 'strong' : 'off'),
        attrs: 'data-oled="logoDimming"'
      });
    } else {
      const on = state(d[r.key]);
      if (!d.serviceControls) {
        pill = `<span class="pill ${on ? 'good' : 'bad'} fixed">${onOff(on)}</span>`;
      } else {
        pill = renderToggle({
          cls: on ? 'good' : 'bad',
          label: onOff(on),
          next: on ? '0' : '1',
          attrs: 'data-oled="' + esc(r.key) + '"'
        });
      }
    }
    return `<div class="oled-row${cls}">
      <div class="oled-main">
        <div class="oled-name">${r.name}<span class="oled-sub">${r.sub}</span></div>
        <div class="oled-desc">${r.desc}</div>
      </div>
      <div class="oled-ctl">${pill}</div>
    </div>`;
  }).join('');

  q('oled-rows').innerHTML = html;

  const hrs = v => v === null || v === undefined ? null :
    (v >= 100 ? Math.round(v).toLocaleString() : (Math.round(v * 10) / 10).toString());
  q('oc-hours').textContent = d.panelHours === null ? '—' : Number(d.panelHours).toLocaleString();
  const inHours = v => hrs(v) === null ? '\u2014' : t('oled.hoursShort', '{n} h', { n: hrs(v) });
  // At 0 a pass is due, not late: the TV runs it the next time it is switched off.
  const due = v => v !== null && v !== undefined && v <= 0;
  const idle = st => !st || /^idle$/i.test(st);
  q('oc-comp').textContent = due(d.hoursUntilComp) ? t('oled.due', 'Due') : inHours(d.hoursUntilComp);
  q('oc-refr').textContent = due(d.hoursUntilRefresher) ? t('oled.due', 'Due') : inHours(d.hoursUntilRefresher);

  function progress(id, remaining, interval) {
    const bar = q(id);
    const track = bar.parentElement;
    track.hidden = remaining == null;
    if (track.hidden) return;
    const pct = due(remaining) ? 100 : Math.min(99, Math.max(0, Math.round(100 * (1 - remaining / interval))));
    bar.style.width = pct + '%';
    bar.classList.toggle('ready', due(remaining));
    track.setAttribute('aria-valuenow', pct);
  }
  progress('oc-comp-bar', d.hoursUntilComp, d.compInterval > 0 ? d.compInterval : 4);
  progress('oc-refr-bar', d.hoursUntilRefresher, d.refresherInterval > 0 ? d.refresherInterval : 2000);
  // compStatus and refresherStatus are the TV's own words, in English.
  const dueSub = t('oled.due.sub', 'Runs the next time the TV is switched off');
  q('oc-comp-sub').textContent = due(d.hoursUntilComp) && idle(d.compStatus) ? dueSub
    : d.compStatus ? d.compStatus : t('oled.comp.sub', '4-hour short cycle');
  q('oc-refr-sub').textContent = due(d.hoursUntilRefresher) && idle(d.refresherStatus) ? dueSub
    : d.refresherStatus ? d.refresherStatus : t('oled.refresher.sub', '2,000-hour calibration');
  const counts = [
    { n: d.compCycles, name: t('oled.cycles.comp', 'Short cycles completed'),
      desc: t('tv.oled.shortCyclesCompleted.hint', 'How many short compensation passes the panel has run.') },
    { n: d.refresherCycles, name: t('oled.cycles.refresher', 'Pixel refresher cycles'),
      desc: t('tv.oled.pixelRefresherCycles.hint', 'How many long calibrations the panel has run. These are the ones that matter for wear.') },
    { n: d.failureAlerts, name: t('oled.cycles.failures', 'Refresher failure alerts'),
      desc: t('oled.cycles.failures.desc', 'Maintenance passes the TV recorded as not finishing. Normally zero.') },
    { n: d.gsrStressCount, name: t('oled.cycles.gsr', 'GSR stress events'),
      desc: t('oled.cycles.gsr.desc', 'How often the panel has detected static image stress conditions. A rising count means static content is being shown for long stretches, even if GSR dimming is switched off.') }
  ].filter(c => c.n !== null && c.n !== undefined);
  q('oc-cycles').innerHTML = counts.map(c => `<div class="oc-count">
      <div class="oc-count-top"><span>${esc(c.name)}</span><b class="num">${Number(c.n).toLocaleString()}</b></div>
      <div class="oc-count-desc">${esc(c.desc)}</div>
    </div>`).join('');
  q('oc-counts').hidden = !counts.length;
  q('oled-warn').hidden = !d.serviceControls;
  q('oled-rows').querySelectorAll('button.pill').forEach(b => { b.disabled = !d.writable; });
  loadSlots();
}

// Size and checksum of each stored calibration file; the section stays hidden
// on a TV that does not have the folder.
async function loadSlots() {
  const box = q('oled-slots');
  if (!box) return;
  let d;
  try {
    d = await (await fetch(api('/api/lutslots'), { cache: 'no-store' })).json();
  } catch (e) { box.hidden = true; return; }
  if (!d || !d.ok || !d.available || !d.slots.length) { box.hidden = true; return; }
  q('oled-slot-rows').innerHTML = d.slots.map(s => `<div class="oled-row">
      <div class="oled-main">
        <div class="oled-name">${esc(s.mode)} ${esc(s.profile)}<span class="oled-sub">${esc(s.kind)}</span></div>
        <div class="oled-desc">${esc(t('oled.slots.size', '{n} bytes', { n: Number(s.bytes).toLocaleString() }))}${s.sizeMatches === false ? ' \u2014 ' + esc(t('oled.slots.badSize', 'unexpected size')) : ''}<br><code>${esc(String(s.sha256 || '').substr(0, 16))}</code></div>
      </div>
    </div>`).join('');
  box.hidden = false;
}

document.addEventListener('click', async ev => {
  if (!ev.target.closest) return;
  const btn = ev.target.closest('#oled-rows button.pill[data-oled]');
  if (!btn || btn.disabled) return;
  const key = btn.dataset.oled, next = btn.dataset.next;
  btn.disabled = true;
  if (key === 'screenShift') {
    await sendCommand('screenShift', next);
  } else if (key === 'logoDimming') {
    await sendCommand('logoDimming', next);
  } else {
    const on = next === '1';
    if (!on && !confirm(t('oled.protection.confirm', 'Switching this off removes a protection against burn-in. Continue?'))) {
      btn.disabled = false;
      return;
    }
    await sendCommand('oledProtection', { key, enabled: on });
  }
  loadOledCare();
});
