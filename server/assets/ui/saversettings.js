/*
 * The settings a screen saver declares in its saver.json, under it on the
 * Screensaver tab (lib/saversettings.js keeps them). They belong to the option
 * picked, so picking another shows that one's.
 */
const SS_SET_WAIT_MS = 600;
let ssSetKey_ = '';
let ssSetSaver = '';
let ssSetValues = {};
let ssSetTimer = 0;
let ssSetBusy = false;
let ssSetPage = null;

function renderSsSettings(active, locked) {
  const settings = active && active.settings;
  q('ss-set-row').hidden = !settings;
  if (!settings) { renderSsSettingsPreview({}); return; }
  renderSsSettingsPreview(active);
  // A change on its way would be drawn over with the value before it.
  if (ssSetTimer || ssSetBusy) return;
  ssSetSaver = active.id;
  ssSetPage = active.previewPage ? { ...active.previewPage, value: settings.value } : null;
  ssSettingsPreviewSend({});
  q('ss-set-reset').hidden = !settings.changed;
  q('ss-set-reset').disabled = locked;
  const key = JSON.stringify([active.id, locked, settings.groups]);
  if (key === ssSetKey_) return;
  ssSetKey_ = key;
  const box = q('ss-set-groups');
  const focused = box.contains(document.activeElement) ? document.activeElement.id : '';
  box.innerHTML = settings.groups.map(g => `<div class="ss-video-col">
      ${g.label ? `<div class="ss-set-head">${esc(g.label)}</div>` : ''}
      ${g.items.map(s => ssSettingHtml(s, locked)).join('')}
    </div>`).join('');
  if (focused && q(focused)) q(focused).focus();
}

/*
 * The screen saver's own page, drawing it with the settings as they are being
 * changed. It is the saver's code, so it runs in a frame with an origin of its
 * own, and is only ever told what the QML is given, the TV's language and
 * clock. It asks for them once it is ready.
 */
function renderSsSettingsPreview(active) {
  const box = q('ss-set-preview'), page = active.previewPage;
  box.hidden = !page;
  q('ss-set-body').classList.toggle('has-preview', !!page);
  const src = page ? page.url : '';
  if ((box.dataset.src || '') === src) return;
  box.dataset.src = src;
  box.innerHTML = src ? `<iframe sandbox="allow-scripts" src="${esc(src)}" title="${esc(active.label)}" tabindex="-1"></iframe>` : '';
}

// Changes follow the value as lib/saversettings.js puts them: the last counts.
function ssSettingsAppend(value, changes) {
  return [value].concat(Object.entries(changes).map(([id, v]) =>
    id + '=' + (typeof v === 'boolean' ? (v ? '1' : '0') : v))).filter(Boolean).join('&');
}

function ssSettingsPreviewSend(extra) {
  const frame = q('ss-set-preview').querySelector('iframe');
  if (!frame || !ssSetPage) return;
  const choice = ssSettingsAppend(ssSetPage.value, { ...ssSetValues, ...extra });
  // Its origin is its own, so there is none to name.
  frame.contentWindow.postMessage({ choice, locale: ssSetPage.locale, clock12: ssSetPage.clock12 }, '*');
}

window.addEventListener('message', e => {
  const frame = q('ss-set-preview').querySelector('iframe');
  if (frame && e.source === frame.contentWindow && e.data === 'ready') ssSettingsPreviewSend({});
});

function ssSettingValue(el) {
  return el.type === 'range' ? Number(el.value) : el.type === 'color' ? el.value.slice(1).toLowerCase() : el.value;
}

function ssSettingHtml(s, locked) {
  const id = 'ss-set-' + s.id;
  const attrs = `id="${id}" data-ss-set="${esc(s.id)}" aria-labelledby="${id}-lbl"${locked ? ' disabled' : ''}`;
  let control;
  if (s.type === 'list') {
    control = `<select class="pill-sel ss-sel" ${attrs}>${s.options.map(o =>
      `<option value="${esc(o.value)}"${o.value === s.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  } else if (s.type === 'range') {
    control = `<div class="lgs-range"><input type="range" ${attrs} min="${s.min}" max="${s.max}" step="${s.step}"
      value="${s.value}" data-unit="${esc(s.unit)}"><span class="num" id="${id}-num">${esc(s.value + s.unit)}</span></div>`;
  } else if (s.type === 'color') {
    control = `<input type="color" ${attrs} value="#${esc(s.value)}">`;
  } else {
    control = renderToggle({ cls: s.value ? 'good' : 'idle', on: s.value, attrs,
      label: s.value ? t('common.on', 'On') : t('common.off', 'Off') });
  }
  return `<div class="ss-set ss-set-${esc(s.type)}"><div class="ss-level-lbl" id="${id}-lbl">${esc(s.label)}</div>${control}</div>`;
}

// Sent once the changes stop, so a slider moved by its keys is saved once.
function ssSettingChanged(id, value) {
  ssSetValues[id] = value;
  ssSettingsPreviewSend({});
  clearTimeout(ssSetTimer);
  ssSetTimer = setTimeout(ssSettingsSend, SS_SET_WAIT_MS);
}

async function ssSettingsSend() {
  ssSetTimer = 0;
  // One at a time: the next goes once this one is answered.
  if (ssSetBusy) return;
  const values = ssSetValues;
  ssSetValues = {};
  // The preview keeps them until the server's answer has them.
  if (ssSetPage) ssSetPage.value = ssSettingsAppend(ssSetPage.value, values);
  ssSetBusy = true;
  await sendCommand('screensaverSettings', { saver: ssSetSaver, values });
  ssSetBusy = false;
  if (Object.keys(ssSetValues).length) { if (!ssSetTimer) ssSettingsSend(); return; }
  // Drawn again even where nothing changed: a refused value goes back.
  ssSetKey_ = '';
  loadScreensavers();
}

// Changes not sent yet, before something else is picked for the saver.
async function ssSettingsFlush() {
  if (!ssSetTimer) return;
  clearTimeout(ssSetTimer);
  await ssSettingsSend();
}

async function ssSettingsReset() {
  clearTimeout(ssSetTimer);
  ssSetTimer = 0;
  ssSetValues = {};
  q('ss-set-reset').disabled = true;
  await sendCommand('screensaverSettings', { saver: ssSetSaver, values: null });
  ssSetKey_ = '';
  loadScreensavers();
}

function initSsSettings() {
  const box = q('ss-set-groups');
  box.addEventListener('input', e => {
    const el = e.target;
    if (el.type === 'range') q(el.id + '-num').textContent = el.value + el.dataset.unit;
    if (el.dataset.ssSet) ssSettingsPreviewSend({ [el.dataset.ssSet]: ssSettingValue(el) });
  });
  box.addEventListener('change', e => {
    const el = e.target, id = el.dataset.ssSet;
    if (!id) return;
    ssSettingChanged(id, ssSettingValue(el));
  });
  box.addEventListener('click', e => {
    const btn = e.target.closest('button[data-ss-set]');
    if (!btn) return;
    const on = !btn.dataset.on;
    updateToggle(btn, { cls: on ? 'good' : 'idle', label: on ? t('common.on', 'On') : t('common.off', 'Off'), on });
    ssSettingChanged(btn.dataset.ssSet, on);
  });
}

initSsSettings();
