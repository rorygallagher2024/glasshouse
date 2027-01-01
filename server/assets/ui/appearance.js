// The Appearance tab: the colour, transparency and animations shared by the bars and Glasshouse Settings, and the Magic Remote pointer.

// The status it was last drawn from, and whether a choice is on its way to the TV.
let appearanceStatus = null;
let appearanceSaving = false;

// Where Glasshouse Home can run: its settings file keeps both, and it is what the bars read.
function showAppearanceTab(st) {
  const has = !!(st && st.supported && (st.supported.ok || st.enabled || st.restorePending));
  q('tab-btn-appearance').hidden = !has;
  if (!has && activeTab === 'appearance') showTab('control');
}

async function loadAppearance() {
  if (appearanceSaving) return;
  loadNoticeSound();
  try {
    const st = await homeGet('/api/home');
    if (appearanceSaving) return;
    appearanceStatus = st;
  } catch (e) { showErr(e.message); return; }
  setHomeAvailable(appearanceStatus);
  renderAppearance();
}

function renderAppearance() {
  const st = appearanceStatus;
  if (!st || !st.layout) return;
  const tone = st.layout.surfaceTone;
  const blueGrey = tone === 'blue-grey', black = tone === 'black';
  // Black is always solid; the choice made for the others is kept for them.
  const transparent = st.layout.inputBarTransparent === true && !black;
  const locked = appearanceSaving || st.writable === false;
  const shown = q('appearance-preview');
  shown.classList.toggle('blue-grey', blueGrey);
  shown.classList.toggle('black', black);
  shown.classList.toggle('transparent', transparent);
  const colour = q('appearance-colour');
  colour.value = blueGrey || black ? tone : 'graphite';
  colour.disabled = locked;
  const btn = q('appearance-transparent');
  updateToggle(btn, { cls: transparent ? 'good' : 'idle', label: transparent ? t('common.on', 'On') : t('common.off', 'Off'), on: transparent });
  btn.disabled = locked || black;
  q('appearance-black-note').hidden = !black;
  // Not offered on a TV where they are not smooth (compat.animates).
  q('appearance-animate-row').hidden = typeof st.layout.animateOverlays !== 'boolean';
  const animate = st.layout.animateOverlays === true, animateBtn = q('appearance-animate');
  updateToggle(animateBtn, { cls: animate ? 'good' : 'idle', label: animate ? t('common.on', 'On') : t('common.off', 'Off'), on: animate });
  animateBtn.disabled = locked;
  // Nor this where LG's notices cannot be changed (compat.stylesNotices).
  q('appearance-notices-row').hidden = typeof st.layout.styleNotices !== 'boolean';
  const notices = st.layout.styleNotices === true, noticesBtn = q('appearance-notices');
  updateToggle(noticesBtn, { cls: notices ? 'good' : 'idle', label: notices ? t('common.on', 'On') : t('common.off', 'Off'), on: notices });
  noticesBtn.disabled = locked;
  const pointer = st.layout.showPointer !== false, pointerBtn = q('appearance-pointer');
  updateToggle(pointerBtn, { cls: pointer ? 'good' : 'idle', label: pointer ? t('common.on', 'On') : t('common.off', 'Off'), on: pointer });
  pointerBtn.disabled = locked;
}

// Drawn at once, and drawn back if the TV refuses it.
async function saveAppearance(patch) {
  if (!appearanceStatus || appearanceSaving) return;
  const before = appearanceStatus.layout;
  appearanceSaving = true;
  appearanceStatus.layout = Object.assign({}, before, patch);
  renderAppearance();
  try {
    appearanceStatus.layout = (await homePost('/api/home/layout', patch)).layout;
  } catch (e) {
    appearanceStatus.layout = before;
    showErr(e.message);
  }
  appearanceSaving = false;
  renderAppearance();
}

function toggleAppearanceTransparent() {
  if (appearanceStatus) saveAppearance({ inputBarTransparent: appearanceStatus.layout.inputBarTransparent !== true });
}

function toggleAppearanceAnimate() {
  if (appearanceStatus) saveAppearance({ animateOverlays: appearanceStatus.layout.animateOverlays !== true });
}

function toggleAppearanceNotices() {
  if (appearanceStatus) saveAppearance({ styleNotices: appearanceStatus.layout.styleNotices !== true });
}

function toggleAppearancePointer() {
  if (appearanceStatus) saveAppearance({ showPointer: appearanceStatus.layout.showPointer === false });
}

// The chime with notifications and camera cards (lib/chime.js). Not offered on a TV that cannot play it.
let noticeSound = null;

async function loadNoticeSound() {
  try { noticeSound = await homeGet('/api/notification-sound'); } catch (e) { return; }
  const btn = q('appearance-sound'), on = noticeSound.on;
  q('appearance-sound-row').hidden = !noticeSound.available;
  updateToggle(btn, { cls: on ? 'good' : 'idle', label: on ? t('common.on', 'On') : t('common.off', 'Off'), on });
  btn.disabled = !noticeSound.writable;
  const choiceRow = q('appearance-sound-choice-row'), sel = q('appearance-sound-choice');
  if (choiceRow && sel) {
    choiceRow.hidden = !noticeSound.available || !on;
    if (noticeSound.sound) sel.value = noticeSound.sound;
    sel.disabled = !noticeSound.writable;
  }
}

async function toggleNoticeSound() {
  const btn = q('appearance-sound');
  btn.disabled = true;
  await sendCommand('notificationSound', noticeSound.on ? 'off' : 'on', btn);
  btn.disabled = false;
  await loadNoticeSound();
}

async function changeNoticeSoundName(name) {
  const sel = q('appearance-sound-choice');
  if (sel) sel.disabled = true;
  await sendCommand('notificationSoundName', name, sel);
  if (sel) sel.disabled = false;
  await loadNoticeSound();
}
