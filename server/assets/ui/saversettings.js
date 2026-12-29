/*
 * The settings a screen saver declares in its saver.json, under it on the
 * Screensaver tab (lib/saversettings.js keeps them). They belong to the option
 * picked, so picking another shows that one's.
 */
const SS_SET_WAIT_MS = 600;
let ssSetKey_ = '';
let ssSetSaver = '';
let ssSetFields = [];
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
  ssSetFields = settings.fields;
  ssSetPage = active.previewPage ? { ...active.previewPage, value: settings.value } : null;
  ssSettingsPreviewSend({});
  q('ss-set-reset').hidden = !settings.fields.some(settingChanged);
  q('ss-set-reset').disabled = locked;
  const key = JSON.stringify([active.id, locked, settings.fields, I18N.lang()]);
  if (key === ssSetKey_) return;
  ssSetKey_ = key;
  const box = q('ss-set-groups');
  const focused = box.contains(document.activeElement) ? document.activeElement.id : '';
  drawSettings(box, settingGroups(settings.fields).map(g => `<div class="ss-video-col">
      ${g.label ? `<div class="set-head">${esc(g.label)}</div>` : ''}
      ${g.items.map(({ f }) => ssSettingHtml(f)).join('')}
    </div>`).join(''));
  box.querySelectorAll('button,input,select').forEach(el => { el.disabled = locked; });
  box.querySelectorAll('select').forEach(el => el.classList.add('ss-sel'));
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
// String() puts the commas between a multiselect's values.
function ssSettingsAppend(value, changes) {
  return [value].concat(Object.entries(changes).filter(([, v]) => v !== null).map(([key, v]) =>
    key + '=' + (typeof v === 'boolean' ? (v ? '1' : '0') : String(v).replace('#', '')))).filter(Boolean).join('&');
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
  if (el.classList.contains('set-ticks')) return settingTicked(el);
  if (el.type === 'range') return Number(el.value);
  // An emptied box goes back to what the option has.
  if (el.type === 'number') return el.value === '' ? null : Number(el.value);
  return el.value;
}

function ssSettingHtml(f) {
  const id = 'ss-set-' + f.key, help = launcherText(f.help);
  return `<div class="ss-set ss-set-${esc(f.type)}"><div>${settingLabel(f, id, 'ss-level-lbl')}${
    help ? `<div class="prot-desc">${esc(help)}</div>` : ''}</div><div>${settingControl(f, id)}</div></div>`;
}

// Sent once the changes stop, so a slider moved by its keys is saved once.
function ssSettingChanged(key, value) {
  ssSetValues[key] = value;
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
  const values = Object.fromEntries(ssSetFields.map(f => [f.key, null]));
  await sendCommand('screensaverSettings', { saver: ssSetSaver, values });
  ssSetKey_ = '';
  loadScreensavers();
}

function initSsSettings() {
  const box = q('ss-set-groups');
  box.addEventListener('input', e => {
    // One of a multiselect's boxes stands in the control that has the key.
    const el = e.target.closest('[data-key]'), value = el && ssSettingValue(el);
    if (el && value !== null) ssSettingsPreviewSend({ [el.dataset.key]: value });
  });
  box.addEventListener('change', e => {
    const el = e.target.closest('[data-key]');
    if (el) ssSettingChanged(el.dataset.key, ssSettingValue(el));
  });
  box.addEventListener('click', e => {
    const btn = e.target.closest('button[data-key]');
    if (!btn) return;
    const on = !btn.dataset.on;
    updateToggle(btn, { cls: on ? 'good' : 'idle', label: on ? t('common.on', 'On') : t('common.off', 'Off'), on });
    btn.setAttribute('aria-pressed', on);
    ssSettingChanged(btn.dataset.key, on);
  });
}

initSsSettings();
