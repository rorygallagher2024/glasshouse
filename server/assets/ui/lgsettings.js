// LG's own settings as controls, used by the Privacy, Advanced, Game, Audio
// and Picture tabs.

/* LG's own settings from lgsettings.js, as switches: its ads and promotions,
   and what it may upload. Only the rows the TV reports come back, so a
   section with none stays hidden. */
function renderLgSettings(rows) {
  renderLgSection(rows, 'promotions', 'pv-promo');
  renderLgSection(rows, 'uploads', 'pv-uploads');
  // Not all of these are private when off, so they are drawn as plain switches.
  const own = rows.filter(r => r.section === 'hbbtv');
  q('pv-hbbtv-d').hidden = !own.length;
  q('pv-hbbtv').innerHTML = own.map(r => lgsRow(r)).join('');
}
function renderLgSection(rows, section, box) {
  const own = rows.filter(r => r.section === section);
  const d = q(box + '-d');
  if (d) d.hidden = !own.length;
  const cur = q(box + '-cur');
  if (cur) {
    const onCount = own.filter(r => r.on).length;
    cur.textContent = own.length
      ? t('pv.groupOn', '{on} of {total} on', { on: onCount, total: own.length }) : '';
  }
  const table = q(box);
  if (table) table.innerHTML = own.map(r =>
    `<div class="prot-row"><div class="prot-main"><div class="prot-title">${esc(r.title)}</div>` +
    `<div class="prot-desc">${esc(r.desc)}</div></div>` +
    `<div class="prot-status">${renderToggle({
      cls: r.on ? 'warn' : 'good',
      label: r.on ? t('common.on', 'On') : t('common.off', 'Off'),
      next: r.on ? '0' : '1',
      attrs: 'data-id="' + esc(r.id) + '"'
    })}</div></div>`).join('');
}
document.addEventListener('click', async e => {
  const b = e.target.closest('#pv-promo button[data-id], #pv-uploads button[data-id]');
  if (!b) return;
  b.disabled = true;
  await sendCommand('lgSetting', { id: b.dataset.id, on: b.dataset.next === '1' });
  loadPrivacy();
});

/* ---- LG's own settings --------------------------------------------------
   One row of lgsettings.js as a control: a pill for a switch, a list for a
   choice, a stepper for a number. After a change, the loader named by the
   nearest data-reload redraws the rows. */
function lgsControl(r) {
  // A setting the TV has greyed out, such as Deep Colour off an HDMI input.
  const id = ' data-lgs="' + esc(r.id) + '"' + (r.active === false ? ' disabled' : '');
  if (r.type === 'choice') {
    return '<select class="pill-sel"' + id + '>' +
      r.choices.map(c => '<option value="' + esc(c.value) + '"' + (c.value === r.value ? ' selected' : '') +
        (c.active === false ? ' disabled' : '') + '>' + esc(c.label) + '</option>').join('') +
      '</select>';
  }
  if (r.type === 'number') {
    // As LG's menu shows it: the sound settings' balance as Left and Right, the
    // rest as signed numbers. A track, where a picture setting has one, shows
    // what the slider changes.
    const fmt = r.section === 'sound' ? '' : (r.track || 'signed');
    const cls = r.track ? ' class="lgs-track" data-track="' + esc(r.track) + '"' : '';
    return '<label class="lgs-range"><input type="range"' + id + cls + (fmt ? ' data-fmt="' + fmt + '"' : '') +
      ' min="' + r.min + '" max="' + r.max + '" step="1" value="' + r.value + '"' +
      ' aria-label="' + esc(r.title) + '"><span class="num">' + esc(lgsNumber(r.min, r.value, fmt)) + '</span></label>';
  }
  return renderToggle({
    cls: r.on ? 'good' : 'idle',
    label: r.on ? t('common.on', 'On') : t('common.off', 'Off'),
    attrs: 'data-lgs="' + esc(r.id) + '" data-on="' + (r.on ? '0' : '1') + '"' + (r.active === false ? ' disabled' : '')
  });
}

// A range either side of 0 reads the way LG labels it: balance as Left and
// Right, tint as R and G, colour temperature as Warm and Cool, and the rest of
// the picture settings as signed numbers.
function lgsNumber(min, v, fmt) {
  if (min >= 0 || v === 0) return String(v);
  if (fmt === 'tint') return v < 0 ? t('lgs.tintRed', 'R{n}', { n: -v }) : t('lgs.tintGreen', 'G{n}', { n: v });
  if (fmt === 'temperature') return v < 0 ? t('lgs.warm', 'Warm {n}', { n: -v }) : t('lgs.cool', 'Cool {n}', { n: v });
  if (fmt) return v < 0 ? '\u2212' + (-v) : '+' + v;
  return v < 0 ? t('lgs.left', 'Left {n}', { n: -v }) : t('lgs.right', 'Right {n}', { n: v });
}

// The type of the device on an HDMI input (inputtype.js), kept by Glasshouse.
async function setInputType(sel) {
  sel.disabled = true;
  await sendCommand('inputType', { port: Number(sel.dataset.inputType), type: sel.value });
  loadAdvSettings();
}

async function setLgs(el, value) {
  const box = el.closest('[data-reload]');
  await sendCommand('lgSetting', value === true || value === false ? { id: el.dataset.lgs, on: value } : { id: el.dataset.lgs, value });
  if (box && typeof window[box.dataset.reload] === 'function') window[box.dataset.reload]();
}
document.addEventListener('click', e => {
  const b = e.target.closest('button[data-lgs]');
  if (!b) return;
  b.disabled = true;
  setLgs(b, b.dataset.on === '1');
});
document.addEventListener('change', e => {
  const type = e.target.closest('select[data-input-type]');
  if (type) return setInputType(type);
  const sel = e.target.closest('select[data-lgs]');
  if (sel) setLgs(sel, sel.value);
  const range = e.target.closest('input[type=range][data-lgs]');
  // A point of multipoint white balance names its entry and colour.
  if (range) {
    const point = range.dataset.wbp && range.dataset.wbp.split(':');
    setLgs(range, point ? { point: Number(point[0]), channel: point[1], value: Number(range.value) } : Number(range.value));
  }
});
document.addEventListener('input', e => {
  const range = e.target.closest('input[type=range][data-lgs]');
  if (range) range.closest('.lgs-range').querySelector('.num').textContent = lgsNumber(Number(range.min), Number(range.value), range.dataset.fmt);
});

/*
 * HDMI inputs, a row each. A B8 keeps Deep Colour per port; a C2 keeps one,
 * for the input on screen, which LG reports as the dimension's gameInput, so
 * it goes in that input's row. types is each input's device type, null where
 * the TV has none (inputtype.js).
 */
function hdmiTable(rows, dims, inputs, types) {
  const cols = [['type', t('lgs.hdmi.type', 'Device type')], ['deepColor', t('lgs.hdmi.deepColor', 'Deep Colour')], ['chroma444', t('lgs.hdmi.chroma444', '4:4:4 pass through')]]
    .filter(c => c[0] === 'type' ? types : rows.some(r => r.column === c[0]));
  const single = rows.find(r => r.column === 'deepColor' && !r.port);
  const on = /^hdmi(\d)$/.exec((dims.other && dims.other.gameInput) || '');
  const onPort = on ? Number(on[1]) : 0;
  const typed = n => types && types.ports.find(p => p.port === n);
  const ports = [1, 2, 3, 4].filter(n => typed(n) || rows.some(r => r.port === n) || (single && n === onPort));
  if (!ports.length) return '';
  // Each cell carries its column's heading, which a phone shows beside it.
  const cell = (n, [col, heading]) => {
    const r = rows.find(x => x.port === n && x.column === col) || (col === 'deepColor' && n === onPort ? single : null);
    const control = col === 'type' ? typed(n) && inputTypeControl(typed(n), types.choices) : r && lgsControl(r);
    return control ? '<div data-h="' + esc(heading) + '">' + control + '</div>' : '<div class="none"><span class="na">&mdash;</span></div>';
  };
  const said = types ? '<div class="pv-sub">' + esc(t('lgs.hdmi.intro.type', 'Device type tells the TV what is on an input. PC gives sharper text, with less done to the picture. Glasshouse sets it again if the TV forgets it when a cable is unplugged.')) + '</div>' : '';
  const intro = [t('lgs.hdmi.intro.deepColor', 'Deep Colour lets an input take 4K HDR and high frame rates. The picture can drop out for a moment while the TV and the device agree a change.')];
  if (single) intro.push(t('lgs.hdmi.intro.gameOptimizer', 'Turning it off also turns off Game Optimizer for that input.'));
  if (cols.some(c => c[0] === 'chroma444'))
    intro.push(t('lgs.hdmi.intro.chroma444', '4:4:4 pass through keeps coloured text from a PC sharp.'));
  intro.push(t('lgs.hdmi.intro.onScreen', 'As in LG\u2019s own menu, these can only be changed for the input on screen.'));
  return said + (!rows.length ? '' : '<div class="pv-sub">' + esc(intro.join(' ')) + '</div>') +
    '<div class="hdmi-grid" style="grid-template-columns:minmax(150px,1.3fr)' + cols.map(c => c[0] === 'type' ? ' minmax(250px,1.6fr)' : ' minmax(130px,1fr)').join('') + '">' +
    '<div class="hh">' + esc(t('lgs.hdmi.input', 'Input')) + '</div>' + cols.map(c => '<div class="hh">' + esc(c[1]) + '</div>').join('') +
    ports.map(n => {
      const port = 'hdmi' + n, name = (inputs || lastInputNames)[port];
      const label = name && name.replace(/\s/g, '').toLowerCase() !== port ? name : 'HDMI ' + n;
      return '<div class="in"><b>' + esc(label) + '</b>' + (label !== 'HDMI ' + n ? '<span>HDMI ' + n + '</span>' : '') + '</div>' +
        cols.map(c => cell(n, c)).join('');
    }).join('') + '</div>';
}

// Set by the TV first, with the type the TV has for it where that is one of the choices.
function inputTypeControl(p, choices) {
  const tv = p.value === 'auto' && choices.find(c => c.value === p.tv);
  const auto = tv ? t('lgs.hdmi.type.autoIs', 'Set by the TV ({type})', { type: tv.label }) : t('lgs.hdmi.type.auto', 'Set by the TV');
  return '<select class="pill-sel" data-input-type="' + p.port + '" aria-label="' + esc(t('lgs.hdmi.type.for', 'Device type, HDMI {port}', { port: p.port })) + '">' +
    [{ value: 'auto', label: auto }].concat(choices).map(c => '<option value="' + esc(c.value) + '"' + (c.value === p.value ? ' selected' : '') + '>' + esc(c.label) + '</option>').join('') + '</select>';
}

// Without the rows that only matter while another is on, such as how fast audio
// guidance speaks.
function lgsShown(rows) {
  return rows.filter(r => !r.needs || rows.some(x => x.id === r.needs && x.on));
}

// One of lgsettings.js's rows, for a .prot-table.
function lgsRow(r, note) {
  return '<div class="prot-row"><div class="prot-main"><div class="prot-title">' + esc(r.title) + '</div>' +
    '<div class="prot-desc">' + esc(r.desc) + (r.active === false ? ' ' + esc(lgsInactive(r)) : '') +
    '</div>' + (note ? '<div class="prot-desc" id="lgs-' + esc(r.id) + '-note">' +
      esc(note.label) + (note.detail ? '<br>' + esc(note.detail) : '') + '</div>' : '') +
    '</div><div class="prot-status">' + lgsControl(r) + '</div></div>';
}

// Why a setting is greyed out: colour management says which (lgsettings.js colourManagementState).
function lgsInactive(r) {
  if (r.inactive === 'game') return t('pic.cms.game', 'Not used in Game mode.');
  if (r.inactive === 'equaliser') return t('lgs.equaliserInactive', 'Used only in the Standard sound mode, on the TV’s own speakers.');
  if (r.inactive === 'colourAdjustment') return t('pic.cms.needsUser', 'Set Colour adjustment to User Selection to use these.');
  return r.section === 'picture' || r.section === 'aiPicture'
    ? t('lgs.pictureInactive', 'Not available in the current picture mode, or for what is on screen.')
    : t('lgs.inactive', 'Not available with the TV’s current input or sound output.');
}

// The Remote tab's Pointer rows, left hidden on a TV that reports none.
async function loadRemotePointer() {
  let d;
  try { d = await (await fetch(api('/api/lgsettings?section=pointer'), { cache: 'no-store' })).json(); } catch (e) { return; }
  const rows = (d.rows || []).filter(r => r.section === 'pointer');
  q('disc-remote-pointer').hidden = !rows.length;
  q('remote-lgs-pointer').innerHTML = rows.map(r => lgsRow(r)).join('');
}

// The Advanced tab's HDMI inputs and the SIMPLINK rows in Devices. Sound, and
// each input's audio format, are on the Audio tab.
var advLgsDevices = false;   // read by tick(), which can run before this line on the first load
var advLgsTimers = false;    // as advLgsDevices, for the Timers section
const SETTINGS_BAR = 'com.tvweb.settingsbar';
let settingsBarInfo = null;

function renderSettingsBarPreview(kind) {
  if (kind === 'setlg') {
    return `<span class="hm-s hm-s-setlg">
      <span class="hm-bar-scene"></span>
      <span class="hm-setlg-strip"><i class="on"></i><i></i><i></i><i></i><i></i></span>
    </span>`;
  }
  return `<span class="hm-s hm-s-setbar">
    <span class="hm-bar-scene"></span>
    <span class="hm-setbar-panel"><i class="on"></i><i class="bar"></i><i></i><i></i></span>
  </span>`;
}

function setSettingsBarCard(btn, kind, name, desc, on, disabled) {
  setPickCard(btn, { picture: renderSettingsBarPreview(kind), name, desc, on, disabled });
}

// The Settings panel tab, and the line about it in System, where the TV can have
// it. null until the TV has said.
function showSettingsPanelTab(has) {
  q('tab-btn-settingspanel').hidden = !has;
  if (has === false && activeTab === 'settingspanel') showTab('control');
}

function renderSettingsBar() {
  const rk = typeof appsData !== 'undefined' && appsData && appsData.remoteKeys;
  const bar = settingsBarInfo && settingsBarInfo.settingsBar;
  const opens = k => k.action === 'open' && k.id === SETTINGS_BAR;
  const key = rk && rk.keys && rk.keys.find(k => k.key === 'settings');
  if (!rk || !bar) return;
  const offered = !!(key && (bar.allowed || opens(key)));
  showSettingsPanelTab(offered);
  if (!offered) return;
  const writable = !!(appsData.writable && settingsBarInfo.writable);
  q('settings-bar-compat').innerHTML = bar.standing === 'untried' && bar.report
    ? homeCompatNote(t('adv.settingsBar.untried', 'Glasshouse Settings has not yet been reported working on webOS {version}. If it misbehaves, set the Settings key back to LG\u2019s Settings.', { version: bar.webos || '?' }), bar.report)
    : '';
  const ours = opens(key), lg = key.action === 'lg';
  setSettingsBarCard(q('settings-bar-lg'), 'setlg', t('adv.settingsBar.lg', 'LG\u2019s Settings'),
    t('adv.settingsBar.isLg', 'LG\u2019s own quick settings menu, as the TV came.'), lg, !writable);
  setSettingsBarCard(q('settings-bar-ours'), 'setbar', t('adv.settingsBar.title', 'Glasshouse Settings'),
    t('adv.settingsBar.isOurs', 'Simple picture, sound, sleep and screen-off controls over the picture.'), ours, !writable);
  const note = q('settings-bar-choice-note');
  note.hidden = lg || ours;
  note.textContent = lg || ours ? ''
    : t('inputs.bar.isOther', 'Set to something else on the Remote tab: {opens}.', { opens: key.opens || t('apps.remoteKeys.doesNothing', 'Does nothing') });
}

// Whether the TV can have it, asked once as the page loads, without the rest.
async function loadSettingsPanelAvailable() {
  try {
    const r = await (await fetch(api('/api/settingsbar'), { cache: 'no-store' })).json();
    if (r && r.ok) showSettingsPanelTab(!!r.offered);
  } catch (e) { /* the tab stays hidden */ }
}

async function loadSettingsBar() {
  if (typeof appsData !== 'undefined' && !appsData && typeof loadApps === 'function') loadApps();
  try {
    const r = await (await fetch(api('/api/settingsbar'), { cache: 'no-store' })).json();
    settingsBarInfo = r && r.ok ? r : null;
  } catch (e) { settingsBarInfo = null; }
  if (settingsBarInfo) showSettingsPanelTab(!!settingsBarInfo.offered);
  renderSettingsBar();
  if (settingsBarInfo && settingsBarInfo.settingsBar && settingsBarInfo.settingsBar.allowed) loadSettingsBarControls();
}

// What the panel shows: { controls, shown, own }, from /api/settingsbar/controls.
let settingsBarChoice = null;
let settingsBarSaving = false;

// The chosen controls this TV has now. The others keep their place in what is saved.
function settingsBarRows() {
  const c = settingsBarChoice;
  return c.shown.filter(id => !c.controls.some(x => x.id === id && !x.now));
}

function renderSettingsBarControls() {
  const box = q('settings-bar-controls');
  if (!box) return;
  const c = settingsBarChoice;
  box.hidden = !c;
  if (!c) return;
  const off = settingsBarSaving || !(settingsBarInfo && settingsBarInfo.writable);
  const dis = no => (off || no ? ' disabled' : '');
  const acts = [[t('ss.entityList.moveUp', 'Move up'), -1, '&uarr;'], [t('ss.entityList.moveDown', 'Move down'), 1, '&darr;'],
    [t('ss.entityList.remove', 'Remove'), 0, '&times;']];
  q('settings-bar-list').innerHTML = settingsBarRows().map((id, i, rows) => {
    const ctl = c.controls.find(x => x.id === id) || { title: id };
    return '<div class="sb-ctl-row" data-drag-id="' + esc(id) + '">' + dragGrip(!off) + '<div class="sb-ctl-name">' + esc(ctl.title) +
      '</div><div class="ss-li-acts">' + acts.map(([name, dir, sign]) => {
        return '<button type="button" aria-label="' + esc(name + ': ' + ctl.title) + '" title="' + esc(name) + '" onclick="settingsBarMove(' + i + ',' + dir + ')"' +
          dis(dir && !rows[i + dir]) + '>' + sign + '</button>';
      }).join('') + '</div></div>';
  }).join('') + '<div class="sb-ctl-row"><div class="sb-ctl-name">' + esc(t('settingsbar.lgSettings', 'LG Settings')) + '</div></div>';
  const groups = [['picture', t('tab.picture', 'Picture')], ['sound', t('tab.audio', 'Audio')], ['tv', t('ctl.channels.tv', 'TV')]];
  const add = q('settings-bar-add');
  const left = c.controls.filter(x => c.shown.indexOf(x.id) === -1);
  add.innerHTML = '<option value="">' + esc(t('adv.settingsBar.add', 'Add a control')) + '</option>' + groups.map(([id, title]) => {
    const own = left.filter(x => x.section === id);
    return own.length ? '<optgroup label="' + esc(title) + '">' +
      own.map(x => '<option value="' + esc(x.id) + '">' + esc(x.title) + '</option>').join('') + '</optgroup>' : '';
  }).join('');
  add.disabled = off || !left.length;
  const reset = q('settings-bar-reset');
  reset.hidden = !c.own;
  reset.disabled = off;
}

async function loadSettingsBarControls() {
  try {
    const r = await (await fetch(api('/api/settingsbar/controls'), { cache: 'no-store' })).json();
    if (!settingsBarSaving) settingsBarChoice = r && r.ok ? r : null;
  } catch (e) { if (!settingsBarSaving) settingsBarChoice = null; }
  renderSettingsBarControls();
}

// The controls to show, in order, or null for the ones it comes with.
async function saveSettingsBarControls(ids) {
  if (settingsBarSaving) return;
  const before = settingsBarChoice;
  settingsBarSaving = true;
  if (ids) settingsBarChoice = Object.assign({}, before, { shown: ids });
  renderSettingsBarControls();
  try { settingsBarChoice = await homePost('/api/settingsbar/controls', { controls: ids }); }
  catch (e) { settingsBarChoice = before; showErr(e.message); }
  settingsBarSaving = false;
  renderSettingsBarControls();
}

dragList('settings-bar', (id, targetId, after) => {
  const ids = orderAfterDrop(settingsBarChoice.shown, id, targetId, after);
  if (ids) saveSettingsBarControls(ids);
});

// One place up (-1) or down (1), or out of the panel (0).
function settingsBarMove(i, dir) {
  const shown = settingsBarChoice.shown, rows = settingsBarRows();
  saveSettingsBarControls(dir ? orderAfterDrop(shown, rows[i], rows[i + dir], dir > 0) : shown.filter(id => id !== rows[i]));
}

function settingsBarAdd(id) {
  if (id) saveSettingsBarControls(settingsBarChoice.shown.concat(id));
}

async function setSettingsKey(ours) {
  q('settings-bar-lg').disabled = q('settings-bar-ours').disabled = true;
  try {
    await homePost('/api/remotekeys', ours ? { key: 'settings', action: 'open', id: SETTINGS_BAR } : { key: 'settings', action: 'lg' });
  } catch (e) { showErr(e.message); }
  if (typeof loadApps === 'function') await loadApps();
  loadSettingsBar();
}

async function loadAdvSettings() {
  let d;
  try { d = await (await fetch(api('/api/lgsettings?section=hdmi,devices,timers,accessibility,subtitles'), { cache: 'no-store' })).json(); }
  catch (e) { advAsked = true; syncAdvSubTabs(); return; }
  const devices = (d.rows || []).filter(r => r.section === 'devices');
  const hdmi = (d.rows || []).filter(r => r.section === 'hdmi' && r.column !== 'audioFormat');
  const hdmiHtml = hdmi.length || d.inputTypes ? hdmiTable(hdmi, d.dimensions || {}, d.inputs, d.inputTypes) : '';
  q('adv-hdmi').hidden = !hdmiHtml;
  q('adv-lgs-hdmi').innerHTML = hdmiHtml;
  advLgsDevices = devices.length > 0;
  if (advLgsDevices) q('adv-devices').hidden = false;
  q('adv-lgs-devices').innerHTML = devices.map(r => lgsRow(r)).join('');
  const timers = (d.rows || []).filter(r => r.section === 'timers');
  advLgsTimers = timers.length > 0;
  if (advLgsTimers) q('adv-timers').hidden = false;
  q('adv-lgs-timers').innerHTML = timers.map(r => lgsRow(r)).join('');
  const access = lgsShown((d.rows || []).filter(r => r.section === 'accessibility'));
  q('adv-accessibility').hidden = !access.length;
  q('adv-lgs-accessibility').innerHTML = access.map(r => lgsRow(r)).join('');
  const subs = (d.rows || []).filter(r => r.section === 'subtitles');
  q('adv-subtitles').hidden = !subs.length;
  q('adv-lgs-subtitles').innerHTML = subs.map(r => lgsRow(r)).join('');
  advAsked = true;
  syncAdvSubTabs();
}
