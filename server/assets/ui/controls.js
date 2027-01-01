// The Control, System and Ambient Light tabs: power, volume, backlight and the TV's switches.

let errTimer = null;
function clearErr() {
  if (errTimer) { clearTimeout(errTimer); errTimer = null; }
  const e = q('err');
  if (e) { e.textContent = ''; e.style.display = 'none'; }
  const offMsg = q('offline-msg');
  if (offMsg) offMsg.style.display = '';
  const off = q('offline');
  const isOffline = q('panels') && q('panels').classList.contains('stale') && (Date.now() - lastOk > 6000);
  if (off && !isOffline) off.hidden = true;
}

function showErr(m) {
  if (errTimer) clearTimeout(errTimer);
  const off = q('offline'), offMsg = q('offline-msg'), e = q('err');
  if (offMsg) offMsg.style.display = 'none';
  if (e) { e.textContent = sentence(m); e.style.display = 'inline'; }
  if (off) off.hidden = false;
  errTimer = setTimeout(clearErr, 6000);
}

// An Advanced tab setting: its row shows only once the TV reports a value.
function advPill(row, id, on) {
  const r = q('row-' + row), b = q(id);
  if (r) r.hidden = on === undefined;
  if (!b || on === undefined) return;
  updateToggle(b, {
    cls: on ? 'good' : 'idle',
    label: on ? t('common.on', 'On') : t('common.off', 'Off'),
    on: on
  });
}
function flip(id) { const el = q(id); return el && el.dataset.on ? 'off' : 'on'; }
function toggleLight(which) { sendCommand(which, flip(which === 'standbyLight' ? 'lt_standby' : 'lt_logo')); }
function toggleQuickBoot() { sendCommand('quickBoot', flip('btn_quickboot')); }
function toggleBtStandby() { sendCommand('btStandby', flip('btn_btstandby')); }
function renderUsbPower(mode) {
  const row = q('row-usbpower'), sel = q('sel_usbpower');
  if (!row || !sel) return;
  row.hidden = mode === undefined;
  q('usb-power-link').hidden = row.hidden;
  // Not under an open list.
  if (mode !== undefined && document.activeElement !== sel) sel.value = mode;
}

// A tile for each USB socket, ticked where USB power is for it.
let usbSockets = null;
let usbPickLoad = { of: '', at: 0 };

// With each reading of the TV: at once when its USB power has changed, else now and then for what is plugged in.
function usbPicksTick(d) {
  if (d.usbPower === undefined || activeTab !== 'advanced') return;
  const of = d.usbPower + d.usbPowered;
  if (of === usbPickLoad.of && Date.now() - usbPickLoad.at < 5000) return;
  usbPickLoad = { of, at: Date.now() };
  loadUsbPicks();
}

async function loadUsbPicks() {
  try {
    const r = await fetch(api('/api/usb'), { cache: 'no-store' });
    const d = await r.json();
    // Not over a choice still on its way to the TV.
    if (!d.ok || getLease('usbSockets') !== undefined) return;
    usbSockets = d.sockets;
    renderUsbPicks();
  } catch (e) { /* the row above says when the TV can't be reached */ }
}

function usbPickState(s) {
  if (!s.chosen) return t('adv.usbPower.always', 'Always on');
  if (s.inUse) return t('adv.usbPower.inUse', 'In use, stays on');
  return s.on ? t('metrics.usb.powerOn', 'Power on') : t('metrics.usb.powerOff', 'Power off');
}

function renderUsbPicks() {
  const box = q('usb-picks');
  q('usb-picks-sec').hidden = !usbSockets.length;
  // Built once for the sockets the TV has, so a tick keeps the keyboard's focus as the rest changes.
  if (box.children.length !== usbSockets.length) {
    box.innerHTML = usbSockets.map(s => '<label class="usb-pick"><span class="usb-pick-n" translate="no">USB ' + s.n + '</span>' +
      '<input type="checkbox" class="tvm-cb" onchange="pickUsbSocket(' + s.n + ', this.checked)">' +
      '<span class="usb-pick-s">' + USB_JACK + '<span></span></span><span class="usb-pick-d"></span></label>').join('');
  }
  usbSockets.forEach((s, i) => {
    const el = box.children[i], what = s.devices.map(d => d.name || usbKind(d.kind)).join(', ');
    el.classList.toggle('picked', s.chosen);
    el.classList.toggle('dark', !s.on);
    el.querySelector('input').checked = s.chosen;
    el.querySelector('.usb-pick-s span').textContent = usbPickState(s);
    el.querySelector('.usb-pick-d').textContent = what;
    el.title = what;
  });
}

async function pickUsbSocket(n, on) {
  usbSockets.forEach(s => { if (s.n === n) s.chosen = on; });
  renderUsbPicks();
  setLease('usbSockets', n + ':' + on, 10000);
  const mine = leases.usbSockets;
  await sendCommand('usbSockets', usbSockets.filter(s => s.chosen).map(s => s.n));
  // A later tick waits for its own answer.
  if (leases.usbSockets && leases.usbSockets !== mine) return;
  clearLease('usbSockets');
  loadUsbPicks();
}
function toggleHomeAutoLaunch(id) { sendCommand('homeAutoLaunch', flip(id || 'home-autolaunch')); }
function toggleClockHour12() { sendCommand('clockHour12', flip('btn_clock12')); }
function toggleLgLogo() { sendCommand('lgLogo', flip('btn_lglogo')); }
function togglePiccap() { sendCommand('piccap', flip('btn_piccap')); }
// Starting can take up to ~9 s of retries on the TV, which refuses setting
// changes meanwhile: the settings are locked for it, as a setting change
// locks this switch.
async function toggleHuesync() {
  if (huesyncSettingsBusy) return;
  const next = flip('btn_huesync');
  huesyncSettingsBusy = true;
  const settings = q('huesync-settings');
  const locked = ['btn_huesync', 'ctl_huesync'].map(q)
    .concat(settings ? [...settings.querySelectorAll('input, select, button')] : []);
  locked.forEach(el => { if (el) el.disabled = true; });
  try {
    await sendCommand('huesync', next);
  } finally {
    huesyncSettingsBusy = false;
    tick();
  }
}
function toggleWol() { sendCommand('wakeOnLan', flip('btn_wol')); }

function renderAmbientPower(which, on) {
  advPill(which, 'btn_' + which, on);
  const quick = q('ctl_' + which);
  if (!quick) return;
  quick.hidden = on === undefined;
  if (on === undefined) return;
  quick.classList.toggle('on', !!on);
  quick.setAttribute('aria-pressed', String(!!on));
  q('ctl_' + which + '_state').textContent = on ? t('common.on', 'On') : t('common.off', 'Off');
}
function toggleDeviceDetection() { sendCommand('deviceDetection', flip('btn_devdetect')); }
function toggleDeviceScans() { sendCommand('deviceScans', flip('btn_devscans')); }
function toggleAlwaysReady() { sendCommand('alwaysReady', flip('btn_ar')); }
function toggleAlwaysReadyScreen() { sendCommand('alwaysReadyScreen', flip('btn_ars')); }
function toggleNightlyRefresh() { sendCommand('nightlyRefresh', flip('btn_nightlyrefresh')); }

function applyOptimistic(action, value) {
  if (action === 'volume') {
    const v = Number(value) || 0;
    setLease('volume', v);
    if (q('vol-slider')) q('vol-slider').value = v;
    if (q('vol-fill')) q('vol-fill').style.width = v + '%';
    if (q('vol') && !muted) q('vol').textContent = v;
    if (q('hdr-vol-val') && !muted) q('hdr-vol-val').textContent = v;
    if (q('hdr-vol-fill')) q('hdr-vol-fill').style.width = v + '%';
  } else if (action === 'mute') {
    const m = !!value;
    setLease('mute', m);
    muted = m;
    if (q('mute')) q('mute').classList.toggle('on', m);
    if (q('vol-wrap')) q('vol-wrap').classList.toggle('muted', m);
    const curVol = volumeUnknown ? '—' : q('vol-slider') ? q('vol-slider').value : '';
    if (q('vol')) q('vol').textContent = m ? t('ctl.muted', 'MUTED') : curVol;
    if (q('hdr-vol')) {
      q('hdr-vol').classList.toggle('muted', m);
      q('hdr-vol').setAttribute('aria-pressed', String(m));
    }
    if (q('hdr-vol-val')) q('hdr-vol-val').textContent = m ? t('ctl.muted', 'MUTED') : curVol;
  } else if (action === 'sleepTimer') {
    const st = String(value);
    setLease('sleepTimer', st);
    ['off','10','30','60','90','120'].forEach(v => {
      const b = q('sl_' + v);
      if (b) b.classList.toggle('on', st === v);
    });
    if (q('tl-cur')) {
      q('tl-cur').textContent = st === 'off' ? t('common.off', 'Off') : t('ctl.sleep.minutes', '{n} min', { n: st });
    }
  } else if (action === 'pictureMode') {
    const pm = String(value);
    setLease('pictureMode', pm);
    const box = q('picmodes');
    if (box) {
      for (let b of box.querySelectorAll('button')) {
        const matches = b.id.replace('pm_', '') === pm;
        b.classList.toggle('on', matches);
        if (matches && q('picmode-lbl')) q('picmode-lbl').textContent = b.textContent.toUpperCase();
      }
    }
  } else if (action === 'energySaving') {
    const es = String(value);
    setLease('energySaving', es);
    if (q('energy-lbl')) q('energy-lbl').textContent = (ENERGY_STEPS[es] || es || '—').toUpperCase();
    const esBox = q('energysteps');
    if (esBox) {
      for (let b of esBox.querySelectorAll('button')) {
        b.classList.toggle('on', b.id.replace('es_', '') === es);
      }
    }
  } else if (action === 'soundOutput') {
    const so = String(value);
    setLease('soundOutput', so);
    holdVolumeControls();
    const soBtns = q('soundouts') ? q('soundouts').querySelectorAll('button') : [];
    for (let b of soBtns) {
      if (!b.id.startsWith('so_')) continue;
      const matches = b.id.replace('so_', '') === so;
      b.classList.toggle('on', matches);
      if (matches && q('soundout-lbl')) q('soundout-lbl').textContent = b.textContent.toUpperCase();
    }
    renderMoreOutputs(moreOutputs, so);
    const extra = moreOutputs.find(o => o.id === so);
    if (extra && q('soundout-lbl')) q('soundout-lbl').textContent = extra.name.toUpperCase();
  } else if (action === 'input') {
    const inp = String(value);
    setLease('input', inp);
    const inBtns = q('inputs') ? q('inputs').querySelectorAll('button') : [];
    for (let b of inBtns) {
      const matches = b.id === 'in_' + inp;
      b.setAttribute('aria-pressed', String(matches));
      b.classList.toggle('on', matches);
      if (matches && q('currapp-lbl')) q('currapp-lbl').textContent = b.textContent;
    }
    if (q('source-menu')) {
      for (const b of q('source-menu').querySelectorAll('button[data-src-in]')) {
        b.classList.toggle('on', b.getAttribute('data-src-in') === inp);
      }
    }
  } else if (action === 'launchApp') {
    const appId = String(value);
    setLease('input', appId);
    const inBtns = q('inputs') ? q('inputs').querySelectorAll('button') : [];
    for (let b of inBtns) {
      b.classList.toggle('on', false);
      b.setAttribute('aria-pressed', 'false');
    }
    const appBtns = q('apps') ? q('apps').querySelectorAll('button') : [];
    for (let b of appBtns) {
      const matches = b.id === 'app_' + appId.replace(/[^a-zA-Z0-9_-]/g, '_') || b.id === 'app_com_webos_app_' + appId;
      b.classList.toggle('on', matches);
      if (matches && q('currapp-lbl')) q('currapp-lbl').textContent = b.textContent;
    }
  } else if (action === 'quickBoot') {
    const on = value === 'on' || value === true;
    setLease('quickBoot', on);
    advPill('quickboot', 'btn_quickboot', on);
  } else if (action === 'usbPower') {
    setLease('usbPower', value);
    renderUsbPower(value);
  } else if (action === 'btStandby') {
    const on = value === 'on' || value === true;
    setLease('btStandby', on);
    advPill('btstandby', 'btn_btstandby', on);
  } else if (action === 'homeAutoLaunch') {
    const on = value === 'on' || value === true;
    setLease('homeAutoLaunch', on);
    advPill('homeautolaunch', 'btn_homeautolaunch', on);
    const hb = q('home-autolaunch');
    if (hb) updateToggle(hb, { cls: on ? 'good' : 'idle', label: on ? t('common.on', 'On') : t('common.off', 'Off'), on: on });
    if (typeof homeStatus === 'object' && homeStatus) homeStatus.homeAutoLaunch = on;
  } else if (action === 'alwaysReady') {
    const on = value === 'on' || value === true;
    setLease('alwaysReady', on);
    advPill('ar', 'btn_ar', on);
    arOffRow(on ? lastArOff : undefined);
  } else if (action === 'alwaysReadyOffStart') {
    lastArOff = standbyWindow(value);
    setLease(action, lastArOff.start);
  } else if (action === 'alwaysReadyScreen') {
    const on = value === 'on' || value === true;
    setLease('alwaysReadyScreen', on);
    advPill('ars', 'btn_ars', on);
  } else if (action === 'powerTimer') {
    const cur = shownPowerTimer(value.timer);
    if (cur) {
      setLease('powerTimer.' + value.timer, powerTimerKey(Object.assign({}, cur, value)));
      powerTimerRows(lastPowerTimers);
    }
  } else if (action === 'wakeOnLan') {
    const on = value === 'on' || value === true;
    setLease('wakeOnLan', on);
    advPill('wol', 'btn_wol', on);
  } else if (action === 'clockHour12') {
    const on = value === 'on' || value === true;
    setLease('clockHour12', on);
    setClock12(on);
    advPill('clock12', 'btn_clock12', on);
    if (typeof homeStatus === 'object' && homeStatus) {
      homeStatus.clockHour12 = on;
      if (typeof renderHomeColours === 'function') renderHomeColours();
    }
  } else if (action === 'switchOffPicture') {
    setLease('switchOffPicture', value);
  } else if (action === 'lgLogo') {
    const on = value === 'on' || value === true;
    setLease('lgLogo', on);
    advPill('lglogo', 'btn_lglogo', on);
  } else if (action === 'piccap') {
    const on = value === 'on' || value === true;
    setLease('piccap', on);
    renderAmbientPower('piccap', on);
  } else if (action === 'huesync') {
    const on = value === 'on' || value === true;
    setLease('huesync', on);
    renderAmbientPower('huesync', on);
  } else if (action === 'standbyLight') {
    const on = value === 'on' || value === true;
    setLease('standbyLight', on);
    advPill('standby', 'lt_standby', on);
  } else if (action === 'logoLight') {
    const on = value === 'on' || value === true;
    setLease('logoLight', on);
    advPill('logolight', 'lt_logo', on);
  } else if (action === 'deviceDetection') {
    const on = value === 'on' || value === true;
    setLease('deviceDetection', on);
    advPill('devdetect', 'btn_devdetect', on);
  } else if (action === 'deviceScans') {
    const on = value === 'on' || value === true;
    setLease('deviceScans', on);
    advPill('devscans', 'btn_devscans', on);
  }
  if (['alwaysReady', 'alwaysReadyScreen', 'alwaysReadyOffStart', 'quickBoot', 'wakeOnLan'].includes(action)) renderStandbyPreview();
}

// Tracks what the TV's field has actually received so far, so each keystroke
// (including backspace) can be sent as a small diff instead of the whole line.
let kbSynced = '';
let kbSyncing = false;
let kbResyncNeeded = false;

function kbCommonPrefixLen(a, b) {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i++;
  return i;
}

// A keystroke's change, sent on its own: sendCommand refreshes every reading
// after each command, which held typing up when it ran for every letter.
async function kbSend(action, value) {
  try {
    const r = await fetch(api('/api/control'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, value })
    });
    const j = await r.json();
    // A web app the box cannot type into says so under the box, not on each key.
    if (!j.ok && j.method !== 'none') showErr(j.error || t('common.actionFailed', 'Action failed'));
    return j;
  } catch (e) {
    showErr(e.message);
    return null;
  }
}

// Where the server typed the last change, which it chooses by the app in front:
// shown under the hint so a box that does nothing says which way it tried.
function renderKeyboardRoute(method) {
  const via = document.getElementById('kb-via');
  if (!via) return;
  via.textContent =
    method === 'ime' ? t('ctl.keyboard.via.ime', 'Typed through LG\u2019s input method.')
    : method === 'page' ? t('ctl.keyboard.via.page', 'Typed into the app\u2019s page.')
    : method === 'keys' ? t('ctl.keyboard.via.keys', 'Typing as key presses; lowercase only.')
    : method === 'none' ? t('ctl.keyboard.via.none', 'This app does not take typing from here. Use the keyboard it shows on the TV, or, where it opens LG\u2019s, the box types into that.')
    : '';
}

// Backspace in a box that is already empty has nothing of the box's to delete.
// Left alone, nothing is sent, and the page's own Backspace shortcut (the TV's
// Back key) stays out of it: YouTube leaves its search on a Back. Deleting the
// last character is unaffected: the box is not empty yet when the key goes down.
// The TV's own field cannot be read, so this is judged by the box alone.
function kbIgnoreBackspaceInEmptyBox(event) {
  if (event.key !== 'Backspace' || event.isComposing || event.target.value !== '') return;
  event.preventDefault();
  event.stopPropagation();
}

// Sends what changed in the box. full, the whole box, asks the server to pick
// the route that suits the app in front.
async function kbSyncLive() {
  const el = document.getElementById('kb-text');
  if (!el) return;
  if (kbSyncing) { kbResyncNeeded = true; return; }
  const cur = el.value;
  if (cur === kbSynced) return;
  kbSyncing = true;
  const prefixLen = kbCommonPrefixLen(kbSynced, cur);
  const del = kbSynced.length - prefixLen;
  const text = cur.slice(prefixLen);
  const sentAsOf = cur;
  try {
    const r = await kbSend('sendText', { text, replace: del, full: cur });
    if (r && r.ok) {
      kbSynced = sentAsOf;
      renderKeyboardRoute(r.method);
    } else if (r && r.method === 'none') {
      renderKeyboardRoute('none');
    } else if (r && r.sent !== undefined) {
      // A key press cannot be read back: after part of a change went through,
      // what the TV has is unknown, so the box starts again rather than
      // typing any of it twice.
      el.value = '';
      kbSynced = '';
      renderKeyboardRoute('');
    }
  } finally {
    kbSyncing = false;
    if (kbResyncNeeded) { kbResyncNeeded = false; kbSyncLive(); }
  }
}

// Enter: the text is already on the TV, so this submits it by the route it
// went: LG's input method, as its keyboard's Enter does (OK would press the key
// LG's keyboard has in focus), Enter in an app's page, or OK for a native app.
// The box starts again empty, as the TV's field has moved on.
async function sendTypedText() {
  await kbSyncLive();
  while (kbSyncing) await new Promise(resolve => setTimeout(resolve, 50));
  const el = document.getElementById('kb-text');
  if (!el) return;
  const r = await kbSend('sendText', { text: '', replace: 0, full: el.value, enter: true });
  if (r && r.ok) renderKeyboardRoute(r.method);
  el.value = '';
  kbSynced = '';
}

// Whether LG's on-screen keyboard is up, where the TV says (webOS 6 and later);
// a hint only, as some apps draw a keyboard of their own.
function renderKeyboardHint(d) {
  const hint = document.getElementById('kb-hint');
  if (!hint) return;
  hint.textContent = d.keyboardUp === true
    ? t('ctl.keyboard.up', 'LG\u2019s keyboard is up on the TV: what you type here goes to its field as you type, backspace included, and Enter submits it.')
    : d.keyboardUp === false
      ? t('ctl.keyboard.down', 'LG\u2019s keyboard is not up on the TV. Select a text field there first, such as a search box or a web address. Some apps use a keyboard of their own instead.')
      : t('ctl.keyboard.hint', 'Focus a text field on the TV first, such as a search box or a web address. What you type here goes to it as you type, backspace included, and Enter submits it.');
}

// btn: the button pressed, where no event says. again: a held button's repeat, whose TV reading waits for the release.
async function sendCommand(action, value, btn, again) {
  let triggerBtn = btn || null;
  if (!triggerBtn && typeof window !== 'undefined' && window.event && window.event.target && window.event.target.closest) {
    triggerBtn = window.event.target.closest('button');
  }
  if (!triggerBtn && typeof document !== 'undefined' && document.activeElement && document.activeElement.tagName === 'BUTTON') {
    triggerBtn = document.activeElement;
  }
  // Busy blocks pointer events. Each volume tap counts even while the server waits for a CEC release.
  const busyButton = action === 'volumeStep' ? null : triggerBtn;
  if (busyButton) busyButton.classList.add('busy');
  // The remote on its own: a short buzz on a press, where the phone has one (Android; iOS has none).
  if (remoteView && triggerBtn && !again && navigator.vibrate) { try { navigator.vibrate(8); } catch (e) {} }
  setBusy(true, 'tx');
  applyOptimistic(action, value);
  try {
    const r = await fetch(api('/api/control'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: action === 'volume' && volumeDirect ? 'soundSystemVolume' : action, value })
    });
    setBusy(true, 'rx');
    const j = await r.json();
    if (!j.ok) {
      clearLease(action);
      if (action !== 'volumeStep' || !j.skipped) showErr(j.error || t('common.actionFailed', 'Action failed'));
      setTimeout(tick, 0);
    } else {
      clearErr();
    }
    // The one signal info button: lit while LG's overlay is up.
    if (action === 'signalInfo' && typeof j.shown === 'boolean' && q('btn-signalinfo')) {
      q('btn-signalinfo').classList.toggle('on', j.shown);
      q('btn-signalinfo').setAttribute('aria-pressed', String(j.shown));
    }
    if (!again) setTimeout(tick, 320);
    return j;
  } catch (e) {
    clearLease(action);
    showErr(e.message);
    setTimeout(tick, 0);
  } finally {
    if (busyButton) busyButton.classList.remove('busy');
    if (action === 'soundOutput') volSettleUntil = 0;
    setBusy(false);
  }
}
/* LG's On and Off Timers. Each timer's row shows only where the TV has it.
   A change is held by a lease until the TV reports it, as the switches are. */
let lastPowerTimers = null;
function powerTimerKey(tm) {
  return JSON.stringify({ enabled: !!tm.enabled, time: tm.time, days: tm.days.slice().sort() });
}
function shownPowerTimer(which) {
  const tm = lastPowerTimers && lastPowerTimers[which];
  if (!tm) return null;
  const leased = getLease('powerTimer.' + which, powerTimerKey(tm));
  return leased !== undefined ? Object.assign({}, tm, JSON.parse(leased)) : tm;
}
function powerTimerDayLabels() {
  return [t('adv.timer.sun', 'Sun'), t('adv.timer.mon', 'Mon'), t('adv.timer.tue', 'Tue'), t('adv.timer.wed', 'Wed'),
          t('adv.timer.thu', 'Thu'), t('adv.timer.fri', 'Fri'), t('adv.timer.sat', 'Sat')];
}
function powerTimerRows(timers) {
  lastPowerTimers = timers || null;
  ['on', 'off'].forEach(which => {
    const row = q('row-' + which + 'timer');
    if (!row) return;
    const tm = shownPowerTimer(which);
    row.hidden = !tm;
    if (!tm) return;
    advPill(which + 'timer', 'btn_' + which + 'timer', tm.enabled);
    const time = q('time_' + which + 'timer');
    if (time && !time.contains(document.activeElement)) time.value = tm.time;
    const days = q('days_' + which + 'timer');
    if (days && !days.children.length) {
      // Monday first, as LG's menu lists them; the value is LG's, Sunday as 0.
      const labels = powerTimerDayLabels();
      [1, 2, 3, 4, 5, 6, 0].forEach(d => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = labels[d];
        b.dataset.day = String(d);
        b.onclick = () => togglePowerTimerDay(which, d);
        days.appendChild(b);
      });
    }
    if (days) for (const b of days.children) b.classList.toggle('on', tm.days.indexOf(Number(b.dataset.day)) !== -1);
  });
  if (q('adv-timers')) {
    q('adv-timers').hidden = !shownPowerTimer('on') && !shownPowerTimer('off') && !advLgsTimers;
  }
}
function setPowerTimer(which, patch) {
  if (patch.time === '') return;
  sendCommand('powerTimer', Object.assign({ timer: which }, patch));
}
function togglePowerTimer(which) {
  const tm = shownPowerTimer(which);
  if (tm) setPowerTimer(which, { enabled: !tm.enabled });
}
function togglePowerTimerDay(which, day) {
  const tm = shownPowerTimer(which);
  if (!tm) return;
  const days = tm.days.indexOf(day) === -1 ? tm.days.concat([day]) : tm.days.filter(d => d !== day);
  setPowerTimer(which, { days: days.sort() });
}

// Shown only while Always-on is on: with it off, the TV sleeps every night anyway.
function arOffRow(win) {
  const row = q('row-aroff'), sel = q('sel_aroff');
  if (!row || !sel) return;
  row.hidden = !win;
  if (!win || document.activeElement === sel) return;
  const pad = h => String(h).padStart(2, '0') + ':00';
  if (!sel.options.length) {
    for (let h = 0; h < 24; h++) sel.add(new Option('', String(h)));
  }
  if (sel.dataset.clock12 !== String(clock12)) {
    sel.dataset.clock12 = clock12;
    for (const o of sel.options) if (!o.dataset.custom) o.textContent = clockTime(pad(+o.value)) + ' – ' + clockTime(pad((+o.value + 5) % 24));
  }
  const start = parseInt(win.start, 10);
  // LG's menu can set minutes; show such a window as it is rather than round it.
  let custom = sel.querySelector('option[data-custom]');
  if (win.start.slice(3) !== '00') {
    if (!custom) { custom = new Option('', ''); custom.dataset.custom = '1'; custom.disabled = true; sel.add(custom, 0); }
    custom.textContent = clockTime(win.start) + ' – ' + clockTime(win.end);
    sel.value = '';
  } else {
    if (custom) custom.remove();
    sel.value = String(start);
  }
}

/* OLED light, or Backlight on an LCD. Sent once on release, like volume, and
   held by a lease so the next tick does not snap it back before the TV has
   taken it. */
let blDragging = false;

function showBacklight(v) {
  if (q('bl-slider')) q('bl-slider').value = v;
  if (q('bl-fill')) q('bl-fill').style.width = v + '%';
  if (q('bl-lbl')) q('bl-lbl').textContent = v;
}

function initBacklightSlider() {
  const wrap = q('bl-wrap');
  const slider = q('bl-slider');
  if (!wrap || !slider) return;
  let active = false;
  const at = e => {
    const r = wrap.getBoundingClientRect();
    return Math.max(0, Math.min(100, Math.round(((e.clientX - r.left) / r.width) * 100)));
  };
  const send = async v => {
    showBacklight(v);
    setLease('backlight', v);
    await sendCommand('backlight', v);
  };
  const stop = e => {
    active = false;
    blDragging = false;
    wrap.classList.remove('dragging');
    try { wrap.releasePointerCapture(e.pointerId); } catch (err) {}
  };
  wrap.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    active = true;
    blDragging = true;
    wrap.classList.add('dragging');
    try { wrap.setPointerCapture(e.pointerId); } catch (err) {}
    showBacklight(at(e));
  });
  wrap.addEventListener('pointermove', e => { if (active) showBacklight(at(e)); });
  wrap.addEventListener('pointerup', async e => {
    if (!active) return;
    stop(e);
    await send(at(e));
  });
  wrap.addEventListener('pointercancel', e => {
    if (!active) return;
    stop(e);
    clearLease('backlight');
    setTimeout(tick, 0);
  });
  slider.addEventListener('keydown', async e => {
    const steps = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 };
    let v;
    if (steps[e.key]) v = Number(slider.value) + steps[e.key];
    else if (e.key === 'Home') v = 0;
    else if (e.key === 'End') v = 100;
    else return;
    e.preventDefault();
    await send(Math.max(0, Math.min(100, v)));
  });
}

// The slider is a soundbar's own level, set over the network.
let volumeDirect = false;
let volDragging = false;
let volActive = false;
// While a sound output change settles: the server answers once the TV has
// moved the sound over, and until then the volume and mute may be refused.
// The time limit only covers an answer that never comes.
let volSettleUntil = 0;

function holdVolumeControls() {
  volSettleUntil = Date.now() + 10000;
  if (q('vol-slider')) q('vol-slider').disabled = true;
  if (q('vol-wrap')) q('vol-wrap').classList.add('off');
  if (q('mute')) q('mute').disabled = true;
  if (q('hdr-vol')) q('hdr-vol').disabled = true;
  if (q('vol-steps')) q('vol-steps').querySelectorAll('button').forEach(b => { b.disabled = true; });
}

function applyLiveVolume(pct) {
  const slider = q('vol-slider');
  const fill = q('vol-fill');
  if (slider) slider.value = pct;
  if (fill) fill.style.width = pct + '%';
  if (q('vol')) q('vol').textContent = pct;
  if (q('vol-wrap')) q('vol-wrap').classList.remove('muted');
  if (q('hdr-vol-fill')) q('hdr-vol-fill').style.width = pct + '%';
  if (q('hdr-vol-val')) q('hdr-vol-val').textContent = pct;
  if (q('hdr-vol')) {
    q('hdr-vol').classList.remove('muted');
    q('hdr-vol').setAttribute('aria-pressed', 'false');
  }
  muted = false;
  if (q('mute')) q('mute').classList.remove('on');
  return pct;
}

function setVolFromPointer(e) {
  const wrap = q('vol-wrap');
  if (!wrap) return 0;
  const rect = wrap.getBoundingClientRect();
  return applyLiveVolume(Math.max(0, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100))));
}

function initVolSlider() {
  const wrap = q('vol-wrap');
  const slider = q('vol-slider');
  if (!wrap || !slider) return;

  wrap.addEventListener('pointerdown', e => {
    if (e.button !== 0 || slider.disabled) return;
    volActive = true;
    volDragging = true;
    wrap.classList.add('dragging');
    try { wrap.setPointerCapture(e.pointerId); } catch (err) {}
    setVolFromPointer(e);
  });

  wrap.addEventListener('pointermove', e => {
    if (!volActive) return;
    setVolFromPointer(e);
  });

  async function finishVol(e) {
    if (!volActive) return;
    volActive = false;
    wrap.classList.remove('dragging');
    try { wrap.releasePointerCapture(e.pointerId); } catch (err) {}
    const val = setVolFromPointer(e);
    setLease('volume', val);
    volDragging = false;
    await sendCommand('volume', val);
  }

  function cancelVol(e) {
    if (!volActive) return;
    volActive = false;
    volDragging = false;
    wrap.classList.remove('dragging');
    try { wrap.releasePointerCapture(e.pointerId); } catch (err) {}
    clearLease('volume');
    setTimeout(tick, 0);
  }

  wrap.addEventListener('pointerup', finishVol);
  wrap.addEventListener('pointercancel', cancelVol);

  slider.addEventListener('keydown', async e => {
    let step = 0;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') step = 1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') step = -1;
    else if (e.key === 'PageUp') step = 10;
    else if (e.key === 'PageDown') step = -10;
    else if (e.key === 'Home') {
      e.preventDefault();
      slider.value = 0;
      if (q('vol-fill')) q('vol-fill').style.width = '0%';
      if (q('vol')) q('vol').textContent = 0;
      wrap.classList.remove('muted');
      muted = false;
      if (q('mute')) q('mute').classList.remove('on');
      setLease('volume', 0);
      await sendCommand('volume', 0);
      return;
    } else if (e.key === 'End') {
      e.preventDefault();
      slider.value = 100;
      if (q('vol-fill')) q('vol-fill').style.width = '100%';
      if (q('vol')) q('vol').textContent = 100;
      wrap.classList.remove('muted');
      muted = false;
      if (q('mute')) q('mute').classList.remove('on');
      setLease('volume', 100);
      await sendCommand('volume', 100);
      return;
    }
    if (step !== 0) {
      e.preventDefault();
      const current = Number(slider.value) || 0;
      const next = Math.max(0, Math.min(100, current + step));
      applyLiveVolume(next);
      setLease('volume', next);
      await sendCommand('volume', next);
    }
  });

  const hdrVol = q('hdr-vol');
  if (hdrVol) {
    let hdrDown = false, hdrScrubbed = false, hdrStartX = 0;
    const hdrPct = e => {
      const r = hdrVol.getBoundingClientRect();
      return Math.max(0, Math.min(100, Math.round(((e.clientX - r.left) / r.width) * 100)));
    };
    hdrVol.addEventListener('pointerdown', e => {
      if (e.button !== 0 || hdrVol.disabled) return;
      hdrDown = true;
      hdrScrubbed = false;
      hdrStartX = e.clientX;
    });
    hdrVol.addEventListener('pointermove', e => {
      if (!hdrDown || slider.disabled) return;
      if (!hdrScrubbed && Math.abs(e.clientX - hdrStartX) < 5) return;
      if (!hdrScrubbed) {
        hdrScrubbed = true;
        volDragging = true;
        hdrVol.classList.add('dragging');
        try { hdrVol.setPointerCapture(e.pointerId); } catch (err) {}
      }
      applyLiveVolume(hdrPct(e));
    });
    hdrVol.addEventListener('pointerup', async e => {
      if (!hdrDown) return;
      hdrDown = false;
      if (hdrScrubbed) {
        hdrScrubbed = false;
        hdrVol.classList.remove('dragging');
        try { hdrVol.releasePointerCapture(e.pointerId); } catch (err) {}
        const val = applyLiveVolume(hdrPct(e));
        setLease('volume', val);
        volDragging = false;
        await sendCommand('volume', val);
      } else {
        await sendCommand('mute', !muted);
      }
    });
    hdrVol.addEventListener('pointercancel', e => {
      if (!hdrDown) return;
      hdrDown = false;
      if (hdrScrubbed) {
        hdrScrubbed = false;
        volDragging = false;
        hdrVol.classList.remove('dragging');
        try { hdrVol.releasePointerCapture(e.pointerId); } catch (err) {}
        clearLease('volume');
        setTimeout(tick, 0);
      }
    });
    hdrVol.addEventListener('keydown', async e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!hdrVol.disabled) await sendCommand('mute', !muted);
      } else if (!slider.disabled && (e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const step = (e.key === 'ArrowRight' || e.key === 'ArrowUp') ? 1 : -1;
        const next = Math.max(0, Math.min(100, (Number(slider.value) || 0) + step));
        applyLiveVolume(next);
        setLease('volume', next);
        await sendCommand('volume', next);
      }
    });
  }
}
initVolSlider();
initBacklightSlider();

// Pointer events are queued so a tap cannot overtake the movement before it.
// WebSocket avoids an HTTP round trip between batches; POST is the fallback.
let pointerQueue = [];
let pointerSending = false;
let pointerMoveTimer = null;
let pointerSocket = null;
let pointerEnabled = false;
let pointerTransport = 'websocket';
let pointerRate = 120;
async function flushPointerQueue() {
  if (!pointerQueue.length) return;
  if (pointerSocket && pointerSocket.readyState === WebSocket.OPEN) {
    while (pointerQueue.length) {
      let body = pointerQueue.shift();
      if (body.move) {
        while (pointerQueue.length && pointerQueue[0].move) body.move = body.move.concat(pointerQueue.shift().move);
      }
      pointerSocket.send(JSON.stringify(body));
    }
    return;
  }
  if (pointerSending) return;
  pointerSending = true;
  let body = pointerQueue.shift();
  if (body.move) {
    while (pointerQueue.length && pointerQueue[0].move) body.move = body.move.concat(pointerQueue.shift().move);
  }
  try {
    const r = await fetch(api('/api/pointer'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const j = await r.json();
    if (!j.ok) showErr(j.error || t('common.actionFailed', 'Action failed'));
    else clearErr();
  } catch (e) {
    showErr(e.message);
  } finally {
    pointerSending = false;
    flushPointerQueue();
  }
}
function connectPointerSocket() {
  if (!pointerEnabled || pointerTransport !== 'websocket' || pointerSocket || !q('disc-pointer').open) return;
  pointerSocket = new WebSocket(api('/api/pointer').replace(/^http/, 'ws'));
  const current = pointerSocket;
  pointerSocket.addEventListener('open', flushPointerQueue);
  pointerSocket.addEventListener('message', e => {
    const result = JSON.parse(e.data);
    if (!result.ok) showErr(result.error || t('common.actionFailed', 'Action failed'));
  });
  pointerSocket.addEventListener('close', () => {
    if (pointerSocket !== current) return;
    pointerSocket = null;
    flushPointerQueue();
  });
}
function sendPointer(body) {
  pointerQueue.push(body);
  if (!pointerSocket) connectPointerSocket();
  flushPointerQueue();
}
function queuePointerMove(dx, dy) {
  if (pointerQueue.length && pointerQueue[pointerQueue.length - 1].move) {
    pointerQueue[pointerQueue.length - 1].move.push({ dx, dy });
  } else {
    pointerQueue.push({ move: [{ dx, dy }] });
  }
  if (pointerMoveTimer) return;
  pointerMoveTimer = setTimeout(() => {
    pointerMoveTimer = null;
    flushPointerQueue();
  }, 1000 / pointerRate);
}

/*
 * The pad. A mouse moves the cursor 1.5 TV pixels a page pixel. A finger is
 * given more, and more again the faster it moves, so one swipe can cross the
 * TV's screen and a slow one still places the cursor. Two fingers scroll, as
 * the wheel does. A tap clicks.
 */
(function initPointerPad() {
  const pad = q('pointer-pad');
  if (!pad) return;
  let active = null;
  const touches = new Map();
  let scrollLast = null, scrollCarry = 0, scrollCarryX = 0;
  const gain = (e, dist, dt) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return 1.5;
    const speed = dt > 0 ? dist / dt : 0;           // page px a ms
    return 2.5 * (1 + Math.min(2.5, speed * 1.4));
  };
  const centre = () => {
    let x = 0, y = 0;
    touches.forEach(p => { x += p.x; y += p.y; });
    return { x: x / touches.size, y: y / touches.size };
  };
  pad.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch (err) {}
    if (e.pointerType === 'touch') touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size >= 2) {
      // A second finger: scrolling, not moving, and no click at the end.
      active = null;
      scrollLast = centre();
      scrollCarry = scrollCarryX = 0;
      pad.classList.add('dragging');
      return;
    }
    active = { id: e.pointerId, x: e.clientX, y: e.clientY, carryX: 0, carryY: 0, moved: 0, at: Date.now(), t: e.timeStamp };
    pad.classList.add('dragging');
  });
  pad.addEventListener('pointermove', e => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size >= 2 && scrollLast) {
      const c = centre();
      // Natural scrolling: fingers up, the page moves on down. 20 page pixels a step.
      scrollCarry += (scrollLast.y - c.y) / 20;
      scrollCarryX += (scrollLast.x - c.x) / 20;
      scrollLast = c;
      const dy = scrollCarry < 0 ? Math.ceil(scrollCarry) : Math.floor(scrollCarry);
      const dx = scrollCarryX < 0 ? Math.ceil(scrollCarryX) : Math.floor(scrollCarryX);
      if (dx || dy) {
        scrollCarry -= dy;
        scrollCarryX -= dx;
        sendPointer({ scroll: { dx, dy } });
      }
      return;
    }
    if (!active || e.pointerId !== active.id) return;
    const mx = e.clientX - active.x, my = e.clientY - active.y;
    const dist = Math.abs(mx) + Math.abs(my);
    const g = gain(e, dist, e.timeStamp - active.t);
    active.carryX += mx * g;
    active.carryY += my * g;
    active.moved += dist;
    active.x = e.clientX;
    active.y = e.clientY;
    active.t = e.timeStamp;
    const dx = active.carryX < 0 ? Math.ceil(active.carryX) : Math.floor(active.carryX);
    const dy = active.carryY < 0 ? Math.ceil(active.carryY) : Math.floor(active.carryY);
    if (!dx && !dy) return;
    active.carryX -= dx;
    active.carryY -= dy;
    queuePointerMove(dx, dy);
  });
  const finish = (e, cancelled) => {
    touches.delete(e.pointerId);
    try { pad.releasePointerCapture(e.pointerId); } catch (err) {}
    if (touches.size < 2) scrollLast = null;
    if (!active || e.pointerId !== active.id) {
      if (!active && !touches.size) pad.classList.remove('dragging');
      return;
    }
    const tap = !cancelled && active.moved < 10 && Date.now() - active.at < 400;
    active = null;
    pad.classList.remove('dragging');
    if (tap) sendPointer({ click: true });
  };
  pad.addEventListener('pointerup', e => finish(e, false));
  pad.addEventListener('pointercancel', e => finish(e, true));
  pad.addEventListener('wheel', e => {
    e.preventDefault();
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const dx = Math.round(e.deltaX * scale / 40);
    const dy = Math.round(e.deltaY * scale / 40);
    if (dx || dy) sendPointer({ scroll: { dx, dy } });
  }, { passive: false });
})();
q('pointer-click').addEventListener('click', () => sendPointer({ click: true }));
function closePointerSocket() {
  if (!pointerSocket) return;
  const current = pointerSocket;
  pointerSocket = null;
  current.close();
}
q('disc-pointer').addEventListener('toggle', () => {
  if (q('disc-pointer').open) connectPointerSocket();
  else closePointerSocket();
});
window.addEventListener('pagehide', closePointerSocket);
function applyPointerSettings(settings) {
  pointerEnabled = !!settings.enabled;
  pointerTransport = settings.transport === 'http' ? 'http' : 'websocket';
  pointerRate = [60, 120, 240].indexOf(Number(settings.updatesPerSecond)) !== -1 ? Number(settings.updatesPerSecond) : 120;
  q('disc-pointer').hidden = !pointerEnabled || settings.allowControl === false;
  if (!pointerEnabled || settings.allowControl === false || pointerTransport === 'http') closePointerSocket();
  else connectPointerSocket();
}

function toggleMute() {
  muted = !muted;
  setLease('mute', muted);
  q('mute').classList.toggle('on', muted);
  if (q('vol-wrap')) q('vol-wrap').classList.toggle('muted', muted);
  const s = q('vol-slider');
  q('vol').textContent = muted ? t('ctl.muted', 'MUTED') : (!s || s.disabled ? '—' : s.value);
  sendCommand('mute', muted);
}
// The chime with notifications and camera cards (lib/chime.js).
let noticeSoundOn = false;
async function loadNoticeSound() {
  if (!q('disc-remote-tools').open) return;
  let d;
  try { d = await (await fetch(api('/api/notification-sound'))).json(); } catch (e) { return; }
  if (!d || !d.ok) return;
  noticeSoundOn = d.on;
  const btn = q('btn-notice-sound');
  btn.textContent = d.on ? t('common.on', 'On') : t('common.off', 'Off');
  btn.className = 'pill pill-toggle ' + (d.on && d.available ? 'good' : 'idle');
  btn.setAttribute('aria-pressed', String(d.on));
  btn.disabled = !d.writable || !d.available;
  q('notice-sound-desc').textContent = d.available
    ? t('ctl.noticeSound.desc', 'Plays a chime with camera cards, and with notifications from Home Assistant or this page. An automation can choose for itself.')
    : t('ctl.noticeSound.none', "This TV can't play a sound with notifications.");
  q('notice-sound-row').hidden = false;
}
async function toggleNoticeSound() {
  const btn = q('btn-notice-sound');
  btn.disabled = true;
  await sendCommand('notificationSound', noticeSoundOn ? 'off' : 'on', btn);
  btn.disabled = false;
  await loadNoticeSound();
}
q('disc-remote-tools').addEventListener('toggle', loadNoticeSound);

async function sendToast() {
  const inp = q('toast-input');
  const msg = inp ? inp.value.trim() : '';
  if (!msg) return;
  const btn = q('btn-toast');
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  try {
    await sendCommand('toast', msg);
    if (inp) inp.value = '';
    const tc = q('toast-count');
    if (tc) tc.textContent = '0/120';
    if (btn) {
      btn.classList.remove('busy');
      const label = btn.textContent;
      btn.textContent = t('ctl.toast.sent', 'Sent');
      btn.classList.add('on');
      setTimeout(() => {
        btn.textContent = label;
        btn.classList.remove('on');
        btn.disabled = false;
      }, 1400);
    }
  } catch (e) {
    if (btn) { btn.disabled = false; btn.classList.remove('busy'); }
  }
}
const toastInp = q('toast-input');
if (toastInp) {
  toastInp.addEventListener('input', () => {
    const el = q('toast-count');
    if (el) el.textContent = toastInp.value.length + '/120';
  });
}
async function openUrl() {
  const inp = q('url-input');
  let url = inp ? inp.value.trim() : '';
  if (!url) return;
  // "google.com" is what people type; the TV only takes a full address.
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = 'https://' + url;
  const btn = q('btn-url');
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  try {
    const r = await sendCommand('launch_url', url);
    if (r && r.ok && inp) inp.value = '';
    if (btn) {
      btn.classList.remove('busy');
      const label = btn.textContent;
      // The browser takes a moment to come up, so say it went rather than
      // leaving a button that looks like it did nothing.
      if (r && r.ok) {
        btn.textContent = t('ctl.openUrl.opened', 'Opened');
        btn.classList.add('on');
      }
      setTimeout(() => {
        btn.textContent = label;
        btn.classList.remove('on');
        btn.disabled = false;
      }, 1400);
    }
  } catch (e) {
    if (btn) { btn.disabled = false; btn.classList.remove('busy'); }
  }
}
// True while the TV is in Active Standby: switched off but still up, finishing
// panel compensation. The power button then turns it back on instead.
let pwStandby = false;

// installSnap is only set once the Apps tab has polled, so ask the server when
// it is unknown. An unreachable server counts as no install: the warning must
// not stand in the way of a reboot.
async function installRunning() {
  let s = installSnap;
  if (!s) {
    try {
      const r = await fetch(api('/api/apps/install/status'), { cache: 'no-store' });
      s = await r.json();
    } catch (e) { return false; }
  }
  return !!(s && INSTALL_BUSY[s.state]);
}

async function powerAction(a) {
  if (a === 'powerOn') return sendCommand(a);
  if (await installRunning() &&
      !confirm(t('ctl.power.installBusy', 'An app install is in progress. Interrupting it may leave the app half-installed. Continue anyway?'))) return;
  const msg = a === 'reboot'
    ? t('ctl.reboot.confirm', 'Reboot the TV now? It will be unavailable for about a minute.')
    : t('ctl.powerOff.confirm', 'Power off the TV now?');
  if (confirm(msg)) sendCommand(a);
}

let ctlAllowControl = true, ctlAllowPower = true;
// Switched off in config.json, the power buttons are not offered at all.
fetch(api('/api/caps')).then(r => r.json()).then(cp => {
  ctlAllowControl = cp.allowControl !== false;
  ctlAllowPower = !!cp.allowPower;
  if (!ctlAllowPower) { q('prb').hidden = true; q('rp-power').hidden = true; }
  applyPointerSettings({ enabled: cp.pointer, transport: cp.pointerTransport,
    updatesPerSecond: cp.pointerRate, allowControl: cp.allowControl });
  if (q('tab-control') && q('tab-control').dataset.ctlView === 'channels') renderCtlChannels();
}).catch(() => {});

/*
 * The remote from a keyboard while the Control tab is open (#831). Left to the
 * page: keys typed into a field, keys with Ctrl, Alt or Cmd, anything while a
 * dialog or the menu is open, and Enter or Space on a focused control, so the
 * page still works from the keyboard.
 */
const KEYBOARD_REMOTE = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Enter: 'ok', Escape: 'back', Backspace: 'back', h: 'home', m: 'settings'
};
let keyboardRemoteAt = 0;
document.addEventListener('keydown', e => {
  if (activeTab !== 'control' || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
  const el = e.target;
  if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
  if (document.querySelector('.modal-backdrop:not([hidden])') || document.body.classList.contains('nav-open')) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const rcu = KEYBOARD_REMOTE[key];
  if (!rcu && key !== ' ' && key !== 'k') return;
  if ((key === 'Enter' || key === ' ') && el && el !== document.body &&
      el.matches('button, a, summary, [tabindex]')) return;
  e.preventDefault();
  // A held key repeats about 30 times a second; the TV is sent at most one in 150 ms.
  const now = Date.now();
  if (e.repeat && now - keyboardRemoteAt < 150) return;
  keyboardRemoteAt = now;
  if (key === 'k') return toggleMute();
  if (key === ' ') return sendCommand('media', 'playPause');
  document.querySelectorAll('[data-rcu="' + rcu + '"]').forEach(btn => {
    btn.classList.add('key-hit');
    setTimeout(() => btn.classList.remove('key-hit'), 150);
  });
  sendCommand('rcu', rcu);
});

/*
 * The header's remote (#1586): the remote view in a frame over the page, the
 * page faded behind it, as a sheet from the foot on a phone. Back, on the
 * phone or in the browser, closes it: it is an entry in the history.
 *
 * The frame is made on opening and removed on closing, never left blank: a
 * blank frame is drawn in the light scheme, white over a dark page. It shows
 * once the remote has loaded, and is gone while shut, so nothing is read from
 * the TV then. Made fresh each time, its load adds nothing to the history, or
 * Back would step back inside it rather than close it.
 */
function remoteModal() { return q('remote-modal'); }
/*
 * The Android app is told while the remote is showing: its volume keys then
 * step the TV's volume, and its pull-to-refresh is off, which otherwise took
 * a drag down the touchpad and reloaded the page. So it is told on the Control
 * tab too, while the touchpad or Motion is up there. The top page only: a frame
 * has the bridge too.
 */
let appRemoteTold = false;
function tellAppRemote() {
  const root = document.documentElement.classList;
  const open = remoteView || root.contains('remote-open') ||
    (q('tab-control') && !q('tab-control').hidden && (root.contains('remote-mode-touch') || root.contains('remote-mode-motion')));
  if (open === appRemoteTold) return;
  try {
    if (window.top === window && window.GlasshouseApp && typeof window.GlasshouseApp.remoteState === 'function') {
      window.GlasshouseApp.remoteState(open);
      appRemoteTold = open;
    }
  } catch (e) {}
}
if (remoteView) tellAppRemote();
let remoteHideTimer = null;
function openRemote() {
  const m = remoteModal(), slot = q('remote-frame-slot');
  if (!m || !slot || remoteView || !m.hidden) return;
  clearTimeout(remoteHideTimer);
  slot.textContent = '';
  const frame = document.createElement('iframe');
  frame.className = 'remote-frame';
  frame.id = 'remote-frame';
  frame.title = t('header.remote', 'Remote');
  frame.addEventListener('load', () => {
    frame.classList.add('loaded');
    // Not once closed: the focus has gone elsewhere, such as to the menu.
    if (!document.documentElement.classList.contains('remote-open')) return;
    try { frame.contentWindow.focus(); } catch (e) {}
  }, { once: true });
  frame.src = location.pathname + '?view=remote&embed=1';
  slot.appendChild(frame);
  m.hidden = false;
  document.documentElement.classList.add('remote-open');
  tellAppRemote();
  requestAnimationFrame(() => requestAnimationFrame(() => m.classList.add('shown')));
  try { history.pushState({ remote: true }, '', location.href); } catch (e) {}
}
function hideRemote() {
  const m = remoteModal(), slot = q('remote-frame-slot');
  if (!m || m.hidden || !document.documentElement.classList.contains('remote-open')) return;
  m.classList.remove('shown');
  document.documentElement.classList.remove('remote-open');
  tellAppRemote();
  clearTimeout(remoteHideTimer);
  remoteHideTimer = setTimeout(() => { m.hidden = true; if (slot) slot.textContent = ''; }, 220);
  // Closed by opening the menu, the focus stays in the menu.
  const btn = q('hdr-remote'), nav = q('sidenav');
  if (btn && !(nav && nav.classList.contains('open'))) btn.focus();
}
// Hidden straight away, and its step in the history taken back after.
function closeRemote() {
  const back = history.state && history.state.remote;
  hideRemote();
  if (back) history.back();
}
window.addEventListener('popstate', () => { if (!(history.state && history.state.remote)) hideRemote(); });
// Esc on the page closes it (in the frame Esc is the remote's Back), before the Control tab's keys see it.
document.addEventListener('keydown', e => {
  const m = remoteModal();
  if (e.key !== 'Escape' || !m || m.hidden) return;
  e.preventDefault();
  closeRemote();
}, true);

/*
 * The remote's own layout (#remote-pad, the remote view only): Screen,
 * Input and Settings along the top, a ring D-pad, volume and playback
 * rockers beside Back, Home and Mute, and Buttons, Touchpad, Motion (in the
 * Android app) and Keyboard
 * along the foot. Its volume and mute follow the Control tab's, and its
 * Screen button the header's state.
 */
const REMOTE_MODE_KEY = 'remoteMode';
const REMOTE_MODES = ['buttons', 'touch', 'motion', 'keys', 'more'];
// The touchpad asked for as the page opened, before the server has said it is on.
let remoteModeWanted = '';
// quiet: as the page opens, where the keyboard box is not focused (a phone's keyboard would pop up).
function remoteMode(mode, quiet) {
  const touchOk = q('disc-pointer') && !q('disc-pointer').hidden;
  // Motion kept from the app, on a page opened in a browser: the touchpad instead.
  if (mode === 'motion' && !motionApp) mode = 'touch';
  remoteModeWanted = '';
  if ((mode === 'touch' || mode === 'motion') && !touchOk) { if (quiet) remoteModeWanted = mode; mode = 'buttons'; }
  if (REMOTE_MODES.indexOf(mode) === -1) mode = 'buttons';
  const root = document.documentElement;
  REMOTE_MODES.forEach(m => root.classList.toggle('remote-mode-' + m, m === mode));
  root.classList.remove('remote-inputs');
  if (q('rp-input')) q('rp-input').setAttribute('aria-expanded', 'false');
  document.querySelectorAll('#remote-modes [data-mode]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
  // The pointer's connection is up only while its pad is shown.
  if (q('disc-pointer')) q('disc-pointer').open = mode === 'touch' || mode === 'motion';
  if (q('disc-keyboard')) q('disc-keyboard').open = mode === 'keys';
  if (mode === 'keys' && !quiet && q('kb-text')) q('kb-text').focus();
  tellAppRemote();
  // Kept for the remote on its own. The Control tab always opens on the buttons.
  if (remoteView && !quiet) { try { localStorage.setItem(REMOTE_MODE_KEY, mode); } catch (e) {} }
}
// Input: the Control tab's sources in place of the buttons, until one is picked.
function remoteInputs() {
  const root = document.documentElement, open = !root.classList.contains('remote-inputs');
  if (open) remoteMode('buttons');
  root.classList.toggle('remote-inputs', open);
  if (q('rp-input')) q('rp-input').setAttribute('aria-expanded', String(open));
}
// Screen: off while it is on, on while it is off, as the header's state has it.
/*
 * The TV in standby, as the header has it (or finishing panel maintenance):
 * the TV takes nothing but Power on then. Screen off was refused ("Action
 * failed"), and the volume keys went nowhere while answering as if they had.
 */
function remoteAsleep() {
  const st = q('state');
  return !!st && (st.classList.contains('standby') || st.classList.contains('comp'));
}
// Power on where the dashboard offers the power buttons (allowPower).
/*
 * The row of modes in words where they fit, else as icons: a small phone in
 * the Android app has five, and some languages' words are long.
 */
function fitRemoteModes() {
  const row = q('remote-modes');
  if (!row || typeof ResizeObserver !== 'function') return;
  const fit = () => {
    row.classList.remove('tight');
    row.classList.toggle('tight', row.scrollWidth > row.clientWidth);
  };
  // The row for the screen's width, the buttons for a language arriving or Touchpad appearing.
  const watch = new ResizeObserver(() => requestAnimationFrame(fit));
  watch.observe(row);
  row.querySelectorAll('button').forEach(b => watch.observe(b));
}

function remotePowerOk() { return ctlAllowPower; }
// Screen: Power on in standby, on while the screen is off, otherwise off.
function remoteScreen() {
  const st = q('state');
  if (remoteAsleep()) { if (remotePowerOk()) sendCommand('powerOn'); return; }
  sendCommand(st && st.classList.contains('off') ? 'screenOn' : 'screenOff');
}
(function initRemotePad() {
  if (!q('remote-pad')) return;
  let mode = 'buttons';
  if (remoteView) {
    try { mode = localStorage.getItem(REMOTE_MODE_KEY) || 'buttons'; } catch (e) {}
    // Input shows the sources here, in place of the buttons.
    q('remote-box').insertBefore(q('control-source'), q('disc-pointer'));
  }
  const mirror = () => {
    const vol = q('vol'), mute = q('mute'), st = q('state'), touch = q('rp-mode-touch'), pointer = q('disc-pointer');
    if (vol && q('rp-vol') && q('rp-vol').textContent !== vol.textContent) q('rp-vol').textContent = vol.textContent;
    if (mute && q('rp-mute')) q('rp-mute').classList.toggle('on', mute.classList.contains('on'));
    if (st && q('rp-screen-label')) {
      const off = st.classList.contains('off'), asleep = remoteAsleep();
      const label = asleep ? t('ctl.powerOn', 'Power on') : off ? t('ctl.screenOn', 'Screen on') : t('ctl.screenOff', 'Screen off');
      if (q('rp-screen-label').textContent !== label) q('rp-screen-label').textContent = label;
      // In standby, everything but Power on is put aside.
      if (document.documentElement.classList.contains('remote-asleep') !== asleep) document.documentElement.classList.toggle('remote-asleep', asleep);
      // Written only when it changes: this runs on changes under what it writes to.
      document.querySelectorAll('#remote-pad button').forEach(b => {
        const want = asleep && (b.id !== 'rp-screen' || !remotePowerOk());
        if (b.disabled !== want) b.disabled = want;
      });
      ['disc-pointer', 'disc-keyboard'].forEach(id => {
        if (q(id)) q(id).querySelectorAll('button, input').forEach(el => {
          if (asleep && !el.dataset.asleep) { el.dataset.asleep = '1'; el.disabled = true; }
          else if (!asleep && el.dataset.asleep) { delete el.dataset.asleep; el.disabled = false; }
        });
      });
    }
    if (touch && pointer) {
      touch.hidden = pointer.hidden;
      if (q('rp-mode-motion')) q('rp-mode-motion').hidden = pointer.hidden || !motionApp;
      const root = document.documentElement;
      if (pointer.hidden && (root.classList.contains('remote-mode-touch') || root.classList.contains('remote-mode-motion'))) remoteMode('buttons', true);
      else if (!pointer.hidden && remoteModeWanted) remoteMode(remoteModeWanted, true);
    }
  };
  const watch = new MutationObserver(mirror);
  ['vol', 'mute', 'state', 'disc-pointer'].forEach(id => {
    if (q(id)) watch.observe(q(id), { attributes: true, childList: true, characterData: true, subtree: true });
  });
  mirror();
  remoteMode(mode, true);
  fitRemoteModes();
  // A source picked from Input: back to the buttons.
  if (q('inputs')) q('inputs').addEventListener('click', e => {
    if (e.target.closest('button') && document.documentElement.classList.contains('remote-inputs')) remoteMode('buttons');
  });
  // A key clicked with the mouse does not keep the focus: Enter is then the remote's OK, not that key again.
  q('remote-pad').addEventListener('click', e => { const b = e.detail && e.target.closest('button'); if (b) b.blur(); });
})();

/*
 * Holding an arrow, volume or channel key ([data-hold]) repeats it, as the
 * TV's own remote does. Each repeat waits for the TV's answer to the last, so a
 * slow TV gets fewer rather than a queue that runs on after the release.
 *
 * The first press goes on touching down, not on letting go. On the Control
 * tab a finger may be about to scroll the page, so there it waits for the tap.
 */
const HOLD_AFTER_MS = 400, HOLD_EVERY_MS = 130, HOLD_LIMIT_MS = 15000;
let heldKey = null;
function pressHeld(h, again) {
  const b = h.button;
  h.sent++;
  return b.dataset.rcu ? sendCommand('rcu', b.dataset.rcu, b, again) : sendCommand('volumeStep', Number(b.dataset.step), b, again);
}
async function repeatHeld(h) {
  const until = Date.now() + HOLD_LIMIT_MS;
  while (heldKey === h && !h.button.disabled && Date.now() < until) {
    const at = Date.now(), answer = await pressHeld(h, true);
    if (!answer || !answer.ok) break;
    await new Promise(done => setTimeout(done, Math.max(0, HOLD_EVERY_MS - (Date.now() - at))));
  }
}
function releaseHeld() {
  const h = heldKey;
  if (!h) return;
  heldKey = null;
  clearTimeout(h.timer);
  if (h.sent > 1) setTimeout(tick, 320);
}
document.addEventListener('pointerdown', e => {
  const button = e.button === 0 && e.target.closest && e.target.closest('[data-hold]');
  releaseHeld();
  if (!button || button.disabled) return;
  const h = heldKey = { button, sent: 0, timer: 0 };
  button._held = h;
  h.timer = setTimeout(() => repeatHeld(h), HOLD_AFTER_MS);
  if (e.pointerType !== 'touch' || remoteView) pressHeld(h);
});
['pointerup', 'pointercancel'].forEach(type => document.addEventListener(type, releaseHeld));
window.addEventListener('blur', releaseHeld);
document.addEventListener('visibilitychange', releaseHeld);
// The click that ends a press already sent. One from the keyboard has no press before it.
document.addEventListener('click', e => {
  const button = e.target.closest && e.target.closest('[data-hold]');
  if (!button || !button._held) return;
  const sent = button._held.sent;
  button._held = null;
  if (e.detail && sent) { e.stopPropagation(); e.preventDefault(); button.blur(); }
}, true);
// A long press is a held key here, not the phone's menu.
document.addEventListener('contextmenu', e => { if (heldKey && e.target.closest && e.target.closest('[data-hold]')) e.preventDefault(); });

let huesyncSettingsBusy = false;
let lastHuesyncSettings = {};
function renderHuesyncSettingToggle(el, on) {
  advPill(el.id, el.id, on);
  el.setAttribute('aria-pressed', String(on === true));
}
async function changeHuesyncSetting(el) {
  if (huesyncSettingsBusy) return;
  if (el.type === 'number' && (!el.validity.valid || el.value === '')) { el.reportValidity(); return; }
  const key = el.id.slice(8), previous = lastHuesyncSettings[key];
  huesyncSettingsBusy = true;
  el.disabled = true;
  try {
    const result = await sendCommand('huesyncSetting', { key,
      value: el.tagName === 'BUTTON' ? previous !== true : el.type === 'number' ? Number(el.value) :
        el.id === 'huesync-intensity' ? Number(el.value) : el.value });
    const actual = result && result.settings ? result.settings[key] : previous;
    if (el.tagName === 'BUTTON') renderHuesyncSettingToggle(el, actual);
    else el.value = actual === undefined ? '' : String(actual);
  } finally {
    huesyncSettingsBusy = false;
    el.disabled = false;
    tick();
  }
}

function renderHuesyncSettings(hs) {
  const container = q('huesync-settings');
  if (!container) return;
  const settings = hs && hs.settings || {};
  lastHuesyncSettings = settings;
  const diagnostics = hs && hs.diagnostics || {}, stale = settings._stale || [];
  const notReady = diagnostics.busy === true || diagnostics.ready &&
    (diagnostics.ready.ready === false || diagnostics.ready.supported === false) || diagnostics.bridge &&
    (diagnostics.bridge.Connected === false || diagnostics.bridge.Authorized === false);
  for (const id of ['btn_huesync', 'ctl_huesync']) {
    q(id).disabled = huesyncSettingsBusy || !!notReady || hs && hs.writable === false;
  }
  const advanced = ['background_lightning_video', 'background_lightning_games', 'auto_start', 'auto_start_notification'];
  container.hidden = !['brightness', 'intensity', 'sync_mode', 'current_ec', ...advanced].some(key => settings[key] !== undefined);
  const choices = {
    intensity: [t('adv.huesync.subtle', 'Subtle'), t('adv.huesync.moderate', 'Moderate'), t('adv.huesync.high', 'High'), t('adv.huesync.extreme', 'Extreme')].map((label, index) => ({ value: String(index), label })),
    sync_mode: [{ value: '0', label: t('adv.huesync.video', 'Video') }, { value: '1', label: t('adv.huesync.game', 'Game') }],
    current_ec: (settings.ec_list || []).map(area => ({ value: area.id, label: area.name }))
  };
  container.querySelectorAll('input, select, button').forEach(el => {
    const key = el.id.slice(8), value = settings[key];
    el.closest('.prot-row').hidden = value === undefined || (key === 'current_ec' && !choices.current_ec.length);
    el.disabled = huesyncSettingsBusy || hs && hs.writable === false || !!notReady || stale.includes(key) || key === 'current_ec' && stale.includes('ec_list');
    if (huesyncSettingsBusy || document.activeElement === el && el.tagName !== 'BUTTON') return;
    if (el.tagName === 'SELECT') {
      el.replaceChildren();
      (choices[key] || []).forEach(choice => {
        const option = document.createElement('option');
        option.value = choice.value;
        option.textContent = choice.label;
        el.appendChild(option);
      });
      el.value = String(value);
    } else if (el.tagName === 'BUTTON') renderHuesyncSettingToggle(el, value);
    else el.value = value === undefined ? '' : value;
  });
}

// Broadcast / satellite / cable channels sub-tab on Control.
// Loaded lazily once when the Control tab opens; hidden on TVs with no tuned channels.
let ctlChannelsState = { loaded: false, loading: false, channels: [], filter: 'all', limit: 120, tuning: '' };

function setCtlSubView(view) {
  const panel = q('tab-control');
  const next = view === 'channels' && ctlChannelsState.channels.length ? 'channels' : 'controls';
  if (panel) panel.dataset.ctlView = next;
  const nav = q('ctl-subnav');
  if (nav) {
    nav.querySelectorAll('.subtab').forEach(b => {
      const on = b.dataset.ctlView === next;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
  }
  if (next === 'channels') renderCtlChannels();
}

async function loadControlChannels() {
  if (remoteView || ctlChannelsState.loaded || ctlChannelsState.loading) return;
  ctlChannelsState.loading = true;
  try {
    const res = await fetch(api('/api/home/channels'));
    const r = await res.json();
    ctlChannelsState.loaded = true;
    const list = r && r.ok && r.tuner && Array.isArray(r.channels) ? r.channels : [];
    ctlChannelsState.channels = list;
    const nav = q('ctl-subnav');
    if (nav) nav.hidden = !list.length;
    if (!list.length) setCtlSubView('controls');
    else if (q('tab-control') && q('tab-control').dataset.ctlView === 'channels') renderCtlChannels();
  } catch (e) {
    // Unavailable on this TV or while offline: keep the sub-tab hidden.
  } finally {
    ctlChannelsState.loading = false;
  }
}

function setCtlChannelFilter(filter) {
  ctlChannelsState.filter = filter;
  ctlChannelsState.limit = 120;
  renderCtlChannels();
}

function showMoreCtlChannels() {
  ctlChannelsState.limit += 120;
  renderCtlChannels();
}

function clearCtlChannelSearch() {
  const input = q('ctl-ch-search');
  if (input) { input.value = ''; input.focus(); }
  renderCtlChannels();
}

function ctlFilteredChannels() {
  const f = ctlChannelsState.filter;
  const qEl = q('ctl-ch-search');
  const term = qEl ? qEl.value.trim().toLowerCase() : '';
  const clr = q('ctl-ch-clear');
  if (clr) clr.hidden = !term;
  return ctlChannelsState.channels.filter(c => {
    if (f === 'tv' && (c.radio || c.ip)) return false;
    if (f === 'radio' && !c.radio) return false;
    if (f === 'ip' && !c.ip) return false;
    if (!term) return true;
    return String(c.name || '').toLowerCase().includes(term) || String(c.number || '').toLowerCase().includes(term);
  });
}

function renderCtlChannelChips() {
  const box = q('ctl-ch-chips');
  if (!box) return;
  const all = ctlChannelsState.channels;
  const tvCount = all.filter(c => !c.radio && !c.ip).length;
  const radioCount = all.filter(c => !!c.radio).length;
  const ipCount = all.filter(c => !!c.ip).length;
  const chips = [{ id: 'all', label: t('common.all', 'All'), count: all.length }];
  if (tvCount && (radioCount || ipCount)) chips.push({ id: 'tv', label: t('ctl.channels.tv', 'TV'), count: tvCount });
  if (radioCount) chips.push({ id: 'radio', label: t('home.tvm.bandRadio', 'Radio'), count: radioCount });
  if (ipCount) chips.push({ id: 'ip', label: t('ctl.channels.lgChannels', 'LG Channels'), count: ipCount });
  if (chips.length <= 1) { box.innerHTML = ''; return; }
  if (!chips.some(c => c.id === ctlChannelsState.filter)) ctlChannelsState.filter = 'all';
  box.innerHTML = chips.map(c =>
    `<button type="button" class="chip${c.id === ctlChannelsState.filter ? ' on' : ''}" aria-pressed="${c.id === ctlChannelsState.filter ? 'true' : 'false'}" onclick="setCtlChannelFilter('${jsq(c.id)}')"><span>${esc(c.label)}</span><span class="chip-n num">${esc(c.count.toLocaleString())}</span></button>`
  ).join('');
}

function renderCtlChannels() {
  const grid = q('ctl-ch-grid');
  const empty = q('ctl-ch-empty');
  const more = q('ctl-ch-more');
  const moreInfo = q('ctl-ch-more-info');
  if (!grid) return;
  renderCtlChannelChips();
  const filtered = ctlFilteredChannels();
  const shown = filtered.slice(0, ctlChannelsState.limit);
  if (empty) empty.hidden = filtered.length > 0;
  if (more) more.hidden = filtered.length <= shown.length;
  if (moreInfo) moreInfo.textContent = t('home.tv.watchShownOf', 'Showing {n} of {total}', { n: shown.length.toLocaleString(), total: filtered.length.toLocaleString() });
  const disabled = !ctlAllowControl || pwStandby;
  grid.innerHTML = shown.map(c => {
    const isOpening = ctlChannelsState.tuning === c.id;
    const stateHtml = isOpening
      ? `<span class="iptv-ch-st busy">${esc(t('home.tv.opening', 'Opening…'))}</span>`
      : `<span class="iptv-ch-play" aria-hidden="true">&#9654;</span>`;
    return `<button type="button" class="iptv-ch-card bare${isOpening ? ' opening' : ''}${pwStandby ? ' standby' : ''}" ${disabled ? 'disabled' : ''} onclick="tuneCtlChannel('${jsq(c.id)}')">
      <div class="iptv-ch-head">
        ${c.number ? `<span class="iptv-ch-num num">${esc(c.number)}</span>` : ''}
        <span class="iptv-ch-name" translate="no">${esc(c.name || c.number || c.id)}</span>
        ${stateHtml}
      </div>
      <div class="iptv-ch-body"></div>
    </button>`;
  }).join('');
}

async function tuneCtlChannel(id) {
  if (!id || !ctlAllowControl || pwStandby) return;
  ctlChannelsState.tuning = id;
  renderCtlChannels();
  try {
    await sendCommand('openChannel', id);
  } finally {
    if (ctlChannelsState.tuning === id) ctlChannelsState.tuning = '';
    renderCtlChannels();
  }
}
