// The Inputs tab: which inputs are offered, the input bar, and the No Signal screen.

const INPUT_BAR = 'com.tvweb.inputbar';
let inputsData = null;
let inputsCat = null;
let inputsSaving = false;
let inputsTopView = 'inputs';
let inputsAllowCommunity = false;

function setInputsTopView(view) {
  inputsTopView = view === 'community' && inputsAllowCommunity ? 'community' : 'inputs';
  syncInputsTopView(inputsAllowCommunity);
  if (inputsTopView === 'community' && typeof commState === 'object' && commState.nosignal && !commState.nosignal.loaded && typeof loadCommunity === 'function') {
    loadCommunity('nosignal', false);
  }
}

function syncInputsTopView(allow) {
  inputsAllowCommunity = !!allow;
  const pane = q('inputspane');
  const nav = q('inputs-top-subnav');
  const commBtn = q('inputs-top-community');
  if (commBtn) commBtn.hidden = !inputsAllowCommunity;
  if (!inputsAllowCommunity && inputsTopView === 'community') inputsTopView = 'inputs';
  if (nav) {
    nav.hidden = !inputsAllowCommunity;
    const btns = nav.querySelectorAll('button[data-inputs-top]');
    for (let i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('on', btns[i].getAttribute('data-inputs-top') === inputsTopView);
    }
    if (typeof syncSubtabs === 'function') syncSubtabs(nav);
  }
  if (pane) pane.setAttribute('data-inputs-top', inputsTopView);
}

let signalInfoData = null;

async function loadInputs() {
  // The remote keys say whether a key opens the input bar; the Apps data has them.
  if (!appsData) loadApps();
  const [info, cat, signal] = await Promise.all([
    fetch(api('/api/inputs'), { cache: 'no-store' }).then(r => r.json()).catch(() => null),
    homeGet('/api/home/catalogue').catch(() => null),
    fetch(api('/api/signalinfo'), { cache: 'no-store' }).then(r => r.json()).catch(() => null)
  ]);
  signalInfoData = signal && signal.ok ? signal : null;
  inputsData = info && info.ok ? info : null;
  if (!inputsSaving) inputsCat = cat;
  renderInputs();
}

function renderInputs() {
  const shown = [renderInputBar(), renderSignalInfo(), renderInputList(), renderNoSignal(), renderInputBanner()];
  q('inputs-none').hidden = shown.some(Boolean);
}

/*
 * Glasshouse Home's Inputs row, which the input bar follows, here so it can be
 * arranged with Glasshouse Home switched off. Each change is saved to that
 * same layout.
 */
function renderInputList() {
  const grp = q('inputs-grp-list');
  const cat = inputsCat;
  const byId = {};
  ((cat && cat.devices) || []).forEach(d => { byId[d.id] = d; });
  const order = cat ? ((cat.order && cat.order.dev) || (cat.devices || []).map(d => d.id)).filter(id => byId[id]) : [];
  const rk = appsData && appsData.remoteKeys;
  const barUsed = !!(rk && rk.keys && rk.keys.some(k => k.action === 'open' && k.id === INPUT_BAR));
  const homeUsed = !!(cat && cat.enabled) || !!(typeof homeLauncherActive !== 'undefined' && homeLauncherActive);
  const show = order.length > 0 && (barUsed || homeUsed);
  grp.hidden = !show;
  if (!show) return false;
  const active = document.activeElement;
  if (active && active.classList && active.classList.contains('inp-name-in')) return true;
  const writable = !!(inputsData && inputsData.writable);
  const layout = cat.layout || {};
  const hidden = (layout.hidden && layout.hidden.dev) || [];
  const unusedOff = layout.hideUnused === true;
  const showMedia = layout.showMediaServers === true;
  const sort = layout.sort && layout.sort.dev === 'recent' ? 'recent' : 'custom';
  const movable = writable && sort !== 'recent';
  const sortRow = `<div class="prot-row">
    <div class="prot-main"><div class="prot-title"><label for="inputs-sort">${esc(t('home.sort', 'Order'))}</label></div>
      <div class="prot-desc">${esc(sort === 'recent'
        ? t('home.sortRecentDesc', 'The tile opened last comes first, whether it was opened from Glasshouse Home or not. Tiles not yet opened follow in this row’s own order.')
        : t('home.sortCustomDesc', 'As arranged here, or by holding OK on Glasshouse Home.'))}</div></div>
    <div class="prot-status"><select id="inputs-sort" class="pill-sel" ${writable ? '' : 'disabled'} onchange="inputsSetSort(this.value)">
      <option value="custom"${sort === 'custom' ? ' selected' : ''}>${esc(t('home.sortCustom', 'Your order'))}</option>
      <option value="recent"${sort === 'recent' ? ' selected' : ''}>${esc(t('home.sortRecent', 'Last opened'))}</option>
    </select></div></div>`;
  const unusedRow = `<div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(t('home.hideUnused', 'Hide inputs with nothing connected'))}</div>
      <div class="prot-desc">${esc(t('home.hideUnusedDesc', 'Leaves inputs with nothing plugged in out of the Inputs row, instead of showing them greyed out. They still show while arranging.'))}</div></div>
    <div class="prot-status">${renderToggle({ id: 'home-hide-unused', cls: unusedOff ? 'good' : 'idle', label: unusedOff ? t('common.on', 'On') : t('common.off', 'Off'),
      on: unusedOff, disabled: !writable, onclick: `inputsSave({ hideUnused: ${unusedOff ? 'false' : 'true'} })` })}</div></div>`;
  const mediaRow = `<div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(t('inputs.showMediaServers', 'Show media servers'))}</div>
      <div class="prot-desc">${esc(t('inputs.showMediaServersDesc', 'Shows DLNA media servers discovered on your network alongside your TV’s inputs. Leave off to hide all current and future media servers.'))}</div></div>
    <div class="prot-status">${renderToggle({ id: 'inputs-show-media-servers', cls: showMedia ? 'good' : 'idle', label: showMedia ? t('common.on', 'On') : t('common.off', 'Off'),
      on: showMedia, disabled: !writable, onclick: `inputsSave({ showMediaServers: ${showMedia ? 'false' : 'true'} })` })}</div></div>`;
  const rows = order.map((id, i) => {
    const d = byId[id], isShown = hidden.indexOf(id) === -1;
    const leftOut = !!(d.unused && unusedOff);
    const ico = typeof window.glasshouseDevIcon === 'function' ? window.glasshouseDevIcon(d) : '';
    let path;
    if (d.tuner) path = t('ctl.liveTv', 'Live TV');
    else if (d.kind === 'dms') path = t('inputs.kind.dms', 'Media server');
    else if (d.kind === 'usb') path = t('inputs.kind.usb', 'USB');
    else if (d.kind === 'av') path = t('inputs.kind.av', 'AV');
    else if (d.kind === 'component') path = t('inputs.kind.component', 'Component');
    else if (d.kind === 'airplay') path = 'AirPlay';
    else if (d.kind === 'screenshare') path = t('inputs.kind.screenshare', 'Screen Share');
    else if (d.kind === 'allinputs') path = t('inputs.kind.allinputs', 'All inputs');
    else path = d.via ? t('home.dev.through', 'HDMI {port}, through {via}', { port: d.port, via: d.via }) : t('home.dev.port', 'HDMI {port}', { port: d.port });
    const isActionTile = !!(d.tuner || d.kind === 'airplay' || d.kind === 'screenshare' || d.kind === 'allinputs');
    const defName = d.defaultName || d.name;
    const nameHtml = d.tuner
      ? `<div class="inp-name" translate="no">${esc(d.name)}</div>`
      : `<input type="text" class="inp-name inp-name-in" translate="no" maxlength="60" value="${esc(d.name)}" placeholder="${esc(defName)}" data-dev-name="${esc(id)}" data-cur="${esc(d.name)}" data-def="${esc(defName)}" aria-label="${esc(t('inputs.nameLabel', 'Input name'))}" ${writable ? '' : 'disabled'} onkeydown="inputsNameKey(event, this)" onblur="inputsRename(this)">`;
    const stateHtml = isActionTile
      ? ''
      : leftOut
        ? `<span class="pill idle">${esc(t('home.leftOut', 'Left out'))}</span>`
        : d.unused
          ? `<span class="inp-status"><i></i>${esc(t('home.dev.unused', 'Nothing connected'))}</span>`
          // Plugged in by the TV's count, but no picture coming in, as the
          // Metrics tab's HDMI view shows it.
          : d.noSignal
            ? `<span class="inp-status nosig"><i></i>${esc(t('home.dev.noSignal', 'No signal'))}</span>`
            : `<span class="inp-status conn"><i></i>${esc(t('home.dev.connected', 'Connected'))}</span>`;
    return `<div class="inp-card home-tile${!isShown || leftOut ? ' home-hidden' : ''}${d.unused ? ' inp-unused' : isActionTile || d.noSignal ? '' : ' inp-conn'}">
      <div class="inp-head">
        <div class="inp-ico">${ico}</div>
        <div class="inp-txt">
          ${nameHtml}
          <div class="inp-port">${esc(path)}</div>
          ${stateHtml ? `<div class="inp-state">${stateHtml}</div>` : ''}
        </div>
      </div>
      <div class="inp-foot">
        <div class="inp-moves">
          <button type="button" class="pill idle home-move" ${movable && i > 0 ? '' : 'disabled'} onclick="inputsMove(${i}, -1)" aria-label="${esc(t('home.earlier', 'Earlier'))}">←</button>
          <button type="button" class="pill idle home-move" ${movable && i < order.length - 1 ? '' : 'disabled'} onclick="inputsMove(${i}, 1)" aria-label="${esc(t('home.later', 'Later'))}">→</button>
        </div>
        <button type="button" class="pill ${isShown ? 'good' : 'idle'}" ${writable ? '' : 'disabled'} data-dev="${esc(id)}" onclick="inputsToggleInput(this)">${esc(isShown ? t('home.shown', 'Shown') : t('home.hidden', 'Hidden'))}</button>
      </div>
    </div>`;
  });
  q('inputs-list').innerHTML = `<div class="prot-table">${sortRow}${unusedRow}${mediaRow}</div><div class="inp-grid">${rows.join('')}</div>`;
  return true;
}

async function inputsSave(patch) {
  inputsSaving = true;
  try { await homePost('/api/home/layout', patch); } catch (e) { showErr(e.message); }
  inputsSaving = false;
  loadInputs();
  if (typeof homeStatus !== 'undefined' && homeStatus) loadHome(true);
}

function inputsSetSort(value) {
  const layout = (inputsCat && inputsCat.layout) || {};
  const cur = layout.sort && layout.sort.dev === 'recent' ? 'recent' : 'custom';
  if (value === cur) return;
  inputsSave({ sort: { dev: value } });
}

function inputsMove(i, d) {
  const cat = inputsCat;
  const byId = {};
  ((cat && cat.devices) || []).forEach(x => { byId[x.id] = x; });
  const order = cat ? ((cat.order && cat.order.dev) || (cat.devices || []).map(x => x.id)).filter(id => byId[id]) : [];
  const j = i + d;
  if (j < 0 || j >= order.length) return;
  const next = order.slice();
  [next[i], next[j]] = [next[j], next[i]];
  inputsSave({ order: { dev: next } });
}

function inputsToggleInput(btn) {
  btn.disabled = true;
  const id = btn.dataset.dev;
  const layout = (inputsCat && inputsCat.layout) || {};
  const hidden = ((layout.hidden && layout.hidden.dev) || []).filter(x => x !== id);
  if (btn.classList.contains('good')) hidden.push(id);
  inputsSave({ hidden: { dev: hidden } });
}

function inputsNameKey(e, el) {
  if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
  else if (e.key === 'Escape') { e.preventDefault(); el.value = el.dataset.cur || ''; el.blur(); }
}

function inputsRename(el) {
  const id = el.dataset.devName;
  const cur = el.dataset.cur || '';
  const def = el.dataset.def || '';
  const raw = el.value.replace(/\s+/g, ' ').trim();
  const next = raw || def;
  if (next === cur) { el.value = cur; return; }
  el.dataset.cur = next;
  inputsSave({ deviceNames: { [id]: next === def ? '' : next } });
}

function renderInputsPreview(kind) {
  if (kind === 'inplg') {
    return `<span class="hm-s hm-s-inplg">
      <span class="hm-bar-scene"></span>
      <span class="hm-inplg-panel"><i class="on"></i><i></i><i></i><i></i></span>
    </span>`;
  }
  return `<span class="hm-s hm-s-inpbar">
    <span class="hm-bar-scene"></span>
    <span class="hm-bar-shade"></span>
    <span class="hm-inpbar-row">
      <span class="hm-inpbar-tile focus now"><i></i><b></b></span>
      <span class="hm-inpbar-tile"><i></i><b></b></span>
      <span class="hm-inpbar-tile"><i></i><b></b></span>
    </span>
  </span>`;
}

function setInputsCard(btn, kind, title, sub, active, disabled) {
  if (!btn) return;
  btn.className = 'hm-card' + (active ? ' on' : '');
  btn.disabled = !!disabled;
  btn.setAttribute('aria-pressed', String(!!active));
  const badge = active ? t('ss.inUse', 'In use') : '';
  btn.innerHTML = `<span class="hm-screen">
      ${renderInputsPreview(kind)}
      <span class="hm-badge"${badge ? '' : ' hidden'}>${esc(badge)}</span>
    </span>
    <span class="hm-meta">
      <span class="hm-name">${esc(title)}</span>
      <span class="hm-sub">${esc(sub)}</span>
    </span>`;
}

/*
 * The input bar: the Input key's choice between LG's list of inputs and the
 * bar, which is the remote key's setting, made here.
 */
function renderInputBar() {
  const grp = q('inputs-grp-bar');
  const rk = appsData && appsData.remoteKeys;
  const bar = inputsData && inputsData.inputBar;
  const opens = k => k.action === 'open' && k.id === INPUT_BAR;
  const input = rk && rk.keys && rk.keys.find(k => k.key === 'input');
  // Offered where the Input key can be set to it: wherever it can work (lib/compat).
  const offered = !!(rk && input && bar && (bar.allowed || opens(input)));
  grp.hidden = !offered;
  if (!offered) return false;
  const writable = !!(appsData.writable && inputsData.writable);
  // Not yet reported working on this webOS (lib/compat): said so, with links to report how it went.
  q('inputs-bar-compat').innerHTML = (bar.standing === 'untried' && bar.report
    ? homeCompatNote(t('inputs.compat.untried', 'The input bar has not yet been reported working on webOS {version}. If it misbehaves, set the Input key back to LG\u2019s list.', { version: bar.webos || '?' }), bar.report)
    : '') + (input.nativeInput ? `<div class="pv-note">${esc(t('apps.remoteKeys.inputNative', 'On this TV the Input key needs a change to LG’s key handler. Setting it, or setting it back to LG’s list, restarts the TV’s screen once, and the change is made again each time the TV starts.'))}</div>` : '');
  const ours = opens(input), lg = input.action === 'lg';
  setInputsCard(q('inputs-bar-lg'), 'inplg', t('inputs.bar.lg', 'LG\u2019s list'),
    t('inputs.bar.isLg', 'LG\u2019s own list of inputs, as the TV came.'), lg, !writable);
  setInputsCard(q('inputs-bar-ours'), 'inpbar', t('apps.inputBar', 'Glasshouse Input bar'),
    t('inputs.bar.isOurs', 'Each press steps to the next input, and the TV switches a second after the last.'), ours, !writable);
  const note = q('inputs-bar-choice-note');
  note.hidden = lg || ours;
  note.textContent = lg || ours ? ''
    : t('inputs.bar.isOther', 'Set to something else on the Remote tab: {opens}.', { opens: input.opens || t('apps.remoteKeys.doesNothing', 'Does nothing') });
  const layout = (inputsCat && inputsCat.layout) || {};
  const transparent = layout.inputBarTransparent === true;
  const onOk = layout.inputBarSwitchOnOk === true;
  q('inputs-bar-opts').innerHTML = `<div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(t('inputs.bar.switchOnOk', 'Switch only on OK'))}</div>
      <div class="prot-desc">${esc(t('inputs.bar.switchOnOkDesc', 'Moving along the bar only picks an input, and OK switches to it. Off, the TV switches a second after the last press.'))}</div></div>
    <div class="prot-status">${renderToggle({ id: 'inputs-bar-switch-on-ok', cls: onOk ? 'good' : 'idle', label: onOk ? t('common.on', 'On') : t('common.off', 'Off'),
      on: onOk, disabled: !writable, onclick: `inputsSave({ inputBarSwitchOnOk: ${onOk ? 'false' : 'true'} })` })}</div></div>
    <div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(t('inputs.bar.transparent', 'Transparent tiles'))}</div>
      <div class="prot-desc">${esc(t('inputs.bar.transparentDesc', 'Lets the picture show through the bar\u2019s tiles.'))}</div></div>
    <div class="prot-status">${renderToggle({ id: 'inputs-bar-transparent', cls: transparent ? 'good' : 'idle', label: transparent ? t('common.on', 'On') : t('common.off', 'Off'),
      on: transparent, disabled: !writable, onclick: `inputsSave({ inputBarTransparent: ${transparent ? 'false' : 'true'} })` })}</div></div>`;
  return true;
}

/*
 * The signal info overlay (lib/signalinfo.js): a strip with the picture's
 * format over it, shown when the signal changes or kept up, and a fuller
 * panel on a second press. A remote key opens it too (Remote tab).
 */
function renderSignalInfo() {
  const grp = q('inputs-grp-signal');
  const info = signalInfoData;
  grp.hidden = !(info && info.allowed);
  if (grp.hidden) return false;
  const s = info.settings;
  const writable = !!(appsData && appsData.writable);
  const select = (id, key, value, options, active = s.enabled, numeric = false) => `<select id="${id}" class="pill-sel" ${writable && active ? '' : 'disabled'} onchange="signalInfoSave({ ${key}: ${numeric ? 'Number(this.value)' : 'this.value'} })">${
    options.map(o => `<option value="${o[0]}"${o[0] === value ? ' selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`;
  const row = (title, desc, control) => `<div class="prot-row"><div class="prot-main"><div class="prot-title">${esc(title)}</div>
    <div class="prot-desc">${esc(desc)}</div></div><div class="prot-status">${control}</div></div>`;
  q('inputs-signal-opts').innerHTML =
    row(t('inputs.signal.enable', 'Show signal info'),
      t('inputs.signal.enableDesc', 'Puts a strip with the input, resolution, frame rate, HDR type, colorimetry, chroma and bit depth over the picture.'),
      renderToggle({ id: 'inputs-signal-enabled', cls: s.enabled ? 'good' : 'idle', label: s.enabled ? t('common.on', 'On') : t('common.off', 'Off'),
        on: s.enabled, disabled: !writable, onclick: `signalInfoSave({ enabled: ${s.enabled ? 'false' : 'true'} })` })) +
    row(t('inputs.signal.mode', 'When to show it'),
      t('inputs.signal.modeDesc', 'Auto shows it for about 7 seconds when the signal or its format changes. Always keeps it up, dimmed, and moves it a few pixels now and then. Off shows it only from the remote key. It is hidden while a screen saver runs.'),
      select('inputs-signal-mode', 'mode', s.mode, [['auto', t('inputs.signal.modeAuto', 'Auto')], ['always', t('inputs.signal.modeAlways', 'Always')], ['off', t('inputs.signal.modeOff', 'Off')]])) +
    row(t('inputs.signal.corner', 'Position'),
      t('inputs.signal.cornerDesc', 'The corner of the picture it sits in.'),
      select('inputs-signal-corner', 'corner', s.corner, [['tl', t('inputs.signal.tl', 'Top left')], ['tr', t('inputs.signal.tr', 'Top right')], ['bl', t('inputs.signal.bl', 'Bottom left')], ['br', t('inputs.signal.br', 'Bottom right')]])) +
    row(t('inputs.signal.background', 'Background'),
      t('inputs.signal.backgroundDesc', 'Black, or half see-through so the picture shows behind the text.'),
      select('inputs-signal-background', 'background', s.background, [['black', t('inputs.signal.black', 'Black')], ['glass', t('inputs.signal.glass', 'See-through')]]));
  // The markers are drawn on the overlay with no picture data, and stay up with no strip.
  const flag = (key, title, desc) => row(title, desc,
    renderToggle({ id: `inputs-markers-${key}`, cls: s[key] ? 'good' : 'idle', label: s[key] ? t('common.on', 'On') : t('common.off', 'Off'),
      on: s[key], disabled: !writable || !s.markers, onclick: `signalInfoSave({ ${key}: ${s[key] ? 'false' : 'true'} })` }));
  const lines = [['white', t('inputs.markers.white', 'White')], ['red', t('inputs.markers.red', 'Red')], ['green', t('inputs.markers.green', 'Green')],
    ['yellow', t('inputs.markers.yellow', 'Yellow')], ['cyan', t('inputs.markers.cyan', 'Cyan')], ['magenta', t('inputs.markers.magenta', 'Magenta')]];
  q('inputs-markers-opts').innerHTML =
    row(t('inputs.markers.enable', 'Show markers'),
      t('inputs.markers.enableDesc', 'Draws lines over the picture and keeps them up until switched off. They are thin lines that do not move, so switch them off after use on an OLED. Hidden while a screen saver runs.'),
      renderToggle({ id: 'inputs-markers-enabled', cls: s.markers ? 'good' : 'idle', label: s.markers ? t('common.on', 'On') : t('common.off', 'Off'),
        on: s.markers, disabled: !writable, onclick: `signalInfoSave({ markers: ${s.markers ? 'false' : 'true'} })` })) +
    flag('grid', t('inputs.markers.grid', 'Grid'), t('inputs.markers.gridDesc', 'Lines across the picture, spaced from its centre.')) +
    row(t('inputs.markers.pitch', 'Grid spacing'), t('inputs.markers.pitchDesc', 'The distance between grid lines, in pixels of a 1920 by 1080 picture.'),
      select('inputs-markers-pitch', 'pitch', String(s.pitch), [['60', '60'], ['120', '120'], ['240', '240']], s.markers, true)) +
    flag('cross', t('inputs.markers.cross', 'Centre cross'), t('inputs.markers.crossDesc', 'A small cross at the centre of the picture.')) +
    flag('safeAction', t('inputs.markers.safeAction', 'Action safe area'), t('inputs.markers.safeActionDesc', 'A frame at 93 % of the picture\'s width and height.')) +
    flag('safeTitle', t('inputs.markers.safeTitle', 'Title safe area'), t('inputs.markers.safeTitleDesc', 'A frame at 90 % of the picture\'s width and height.')) +
    row(t('inputs.markers.aspect', 'Aspect frame'), t('inputs.markers.aspectDesc', 'A frame of that shape, centred in the picture.'),
      select('inputs-markers-aspect', 'aspect', s.aspect, [['off', t('inputs.markers.aspectOff', 'Off')], ['2.39', '2.39:1'], ['1.85', '1.85:1'], ['4:3', '4:3']], s.markers)) +
    row(t('inputs.markers.colour', 'Line colour'), t('inputs.markers.colourDesc', 'The colour of every marker.'),
      select('inputs-markers-colour', 'colour', s.colour, lines, s.markers)) +
    row(t('inputs.markers.thickness', 'Line width'), t('inputs.markers.thicknessDesc', 'In pixels of a 1920 by 1080 picture.'),
      select('inputs-markers-thickness', 'thickness', String(s.thickness), [['1', '1'], ['2', '2'], ['4', '4']], s.markers, true));
  q('inputs-signal-open').disabled = !writable;
  return true;
}

async function signalInfoSave(patch) {
  try {
    await homePost('/api/signalinfo/settings', patch);
  } catch (e) { showErr(e.message); }
  loadInputs();
}

async function signalInfoOpen() {
  try {
    await homePost('/api/signalinfo/open', {});
  } catch (e) { showErr(e.message); }
}

async function setInputKey(ours) {
  q('inputs-bar-lg').disabled = q('inputs-bar-ours').disabled = true;
  try {
    await homePost('/api/remotekeys', ours ? { key: 'input', action: 'open', id: INPUT_BAR } : { key: 'input', action: 'lg' });
  } catch (e) { showErr(e.message); }
  await loadApps();
  loadInputs();
}

/*
 * The No Signal screen: LG's own, three of Glasshouse's, the picture frame and
 * any installed from the community catalog, as a gallery of pictures like the
 * Screensaver tab's, under a stage showing the one in use. Offered where the
 * TV's own screen is the one the server knows how to change.
 */
let nsListKey_ = '';
let nsCommunityPreviews = {};
let nsCommunityUpdates = {};
let nsCommPreviewRequested = false;

function nsPreviewUrl(url) {
  if (!url) return '';
  return url.indexOf('/api/') === 0 ? api(url) : url;
}

function noSignalScreens(ns, mode) {
  const list = [
    { id: 'lg', name: t('inputs.noSignal.lg', 'LG’s screen'),
      desc: t('inputs.noSignal.lgDesc', 'Picture and advice with “No Signal”.'),
      preview: '/assets/nosignal-previews/lg.jpg' },
    { id: 'plain', name: t('ss.noSignal.plain', 'Just “No Signal”'),
      desc: t('ss.noSignal.desc', 'Leaves out the animated picture and the line of advice under it, so an input with nothing coming in shows only “No Signal”.'),
      preview: '/assets/nosignal-previews/plain.jpg' },
    { id: 'icon', name: t('inputs.noSignal.icon', 'Disconnected cable'),
      desc: t('inputs.noSignal.iconDesc', 'Shows a subtle disconnected cable icon instead of “No Signal”.'),
      preview: '/assets/nosignal-previews/icon.jpg' }
  ];
  if (ns.art || mode === 'art') {
    list.push({ id: 'art', name: t('inputs.noSignal.art', 'Picture frame'),
      desc: t('inputs.noSignal.artDesc2', 'The picture frame’s pictures, with “No Signal” on each picture’s label.'),
      preview: '/assets/screensaver-previews/art.jpg' });
  }
  // One card for Glasshouse's own screen savers; which one is picked beside the stage.
  const savers = Array.isArray(ns.savers) ? ns.savers : [];
  if (savers.length) {
    const picked = savers.find(s => s.id === mode) || savers.find(s => s.id === nsLastSaver()) || savers.find(s => s.saver === 'veils') || savers[0];
    list.push({ id: mode.indexOf('saver-') === 0 ? mode : picked.id, card: 'saver', name: t('inputs.noSignal.saver', 'A screen saver'),
      desc: t('inputs.noSignal.saverDesc', 'One of Glasshouse’s screen savers, with “No Signal” drifting over it.'),
      meta: `<div class="ss-meta">${esc(picked.label)}</div>`, preview: picked.preview });
  }
  (Array.isArray(ns.customScreens) ? ns.customScreens : []).forEach(s => {
    const bits = [
      s.author ? t('ss.by', 'by {author}', { author: s.author }) : '',
      s.version ? 'v' + s.version : '',
      s.license || ''
    ].filter(Boolean).join(' · ');
    const cautions = Array.isArray(s.cautions) ? s.cautions.join(' ') : '';
    const meta = s.problem
      ? `<div class="ss-meta bad">${esc(s.problem)}</div>`
      : (bits ? `<div class="ss-meta">${esc(bits)}</div>` : '') + (cautions ? `<div class="ss-meta warn">${esc(cautions)}</div>` : '');
    list.push({ id: s.localId, name: s.label || s.id, desc: s.description || '', meta: meta, broken: !!s.problem,
      preview: nsPreviewUrl(s.preview || nsCommunityPreviews[s.id] || ''),
      updateVersion: nsCommunityUpdates[s.id] || '', community: true });
  });
  return list;
}

// The screen saver last picked for No Signal, offered again when its card is chosen.
function nsLastSaver() {
  try { return localStorage.getItem('nosignalSaver') || ''; } catch (e) { return ''; }
}

function nsSyncCommunityPreviews(items) {
  let changed = false;
  const nextUpdates = {};
  (items || []).forEach(it => {
    if (!it || !it.id) return;
    if (it.previewUrl && nsCommunityPreviews[it.id] !== it.previewUrl) {
      nsCommunityPreviews[it.id] = it.previewUrl;
      changed = true;
    }
    if (it.installed && it.updateAvailable && !it.revoked && it.version) {
      nextUpdates[it.id] = it.version;
    }
  });
  const prevKeys = Object.keys(nsCommunityUpdates);
  const nextKeys = Object.keys(nextUpdates);
  if (prevKeys.length !== nextKeys.length || nextKeys.some(k => nsCommunityUpdates[k] !== nextUpdates[k])) {
    nsCommunityUpdates = nextUpdates;
    changed = true;
  }
  if (changed && inputsData) renderNoSignal();
}

function renderNoSignal() {
  const grp = q('inputs-grp-nosignal');
  const ns = (inputsData && inputsData.noSignal) || {};
  grp.hidden = !ns.available;
  if (!ns.available) return false;
  const locked = !(inputsData && inputsData.writable) || !!inputsNsSwitching;
  const mode = ns.mode || (ns.on ? 'plain' : 'lg');
  const screens = noSignalScreens(ns, mode);
  const count = t('inputs.noSignal.count', '{n} No Signal screens', { n: screens.length });
  if (q('ns-gallery-count').textContent !== count) q('ns-gallery-count').textContent = count;
  const box = q('ns-list');
  const key = (locked ? '1' : '0') + '|' + mode + '|' + screens.map(s => [s.id, s.preview, s.updateVersion || '', s.name, s.desc, s.meta || ''].join(':')).join('\n');
  if (key !== nsListKey_) {
    nsListKey_ = key;
    box.innerHTML = screens.map(s => galleryCardHtml({
      attr: 'ns', id: s.id, on: s.id === mode, disabled: locked || s.broken,
      preview: s.preview, name: s.name, desc: s.desc, meta: s.meta, updateVersion: s.updateVersion
    })).join('');
  }
  const cur = screens.find(s => s.id === mode);
  fillGalleryHero('ns', cur
    ? { title: cur.name, desc: cur.desc, meta: cur.meta, preview: cur.preview }
    : { title: mode });
  // Check the catalog once per session whenever a community screen is installed,
  // both for previews and to surface available updates.
  if (!nsCommPreviewRequested && typeof loadCommunity === 'function' && screens.some(s => s.community) &&
      (typeof commState !== 'object' || !commState.nosignal || (!commState.nosignal.loaded && !commState.nosignal.busy))) {
    nsCommPreviewRequested = true;
    loadCommunity('nosignal', false);
  }
  syncInputsTopView(!!(ns.custom || ns.art));
  // While the picture frame is the No Signal screen: what it shows now, and its
  // settings, shared with the Screensaver tab.
  const frame = q('inputs-frame');
  frame.hidden = mode !== 'art';
  if (!frame.hidden && typeof frameLoad === 'function') frameLoad(true);
  // While a screen saver is: which one, from Glasshouse's own that can be.
  const saverRow = q('inputs-saver');
  saverRow.hidden = mode.indexOf('saver-') !== 0;
  if (!saverRow.hidden) {
    const sel = q('ns-saver-sel');
    const opts = (ns.savers || []).map(s => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('');
    if (sel.dataset.opts !== opts) { sel.innerHTML = opts; sel.dataset.opts = opts; }
    sel.value = mode;
    sel.disabled = locked;
  }
  const desc = q('inputs-nosignal-desc');
  q('ns-hero-foot').hidden = !ns.restartPending;
  desc.textContent = !ns.restartPending ? ''
    : ns.heldBy
      ? t('ss.noSignal.pendingBehind', 'It takes effect once {input} is closed: it is open behind another app, and the TV’s input app restarts to show the new screen, which could leave that input blank.', { input: ns.heldBy })
      : t('ss.noSignal.pending', 'It takes effect once no input with a picture is on screen, such as at the Home screen.');
  return true;
}

// Hiding or closing LG's input banner on HDMI input switches.
function renderInputBanner() {
  const grp = q('inputs-grp-banner');
  const ib = inputsData && inputsData.inputBanner;
  grp.hidden = !ib;
  if (!ib) return false;
  const hideRow = q('inputs-row-hide-banner');
  if (hideRow) {
    hideRow.hidden = !ib.hideSupported;
    if (ib.hideSupported) {
      const hbtn = q('btn_hide_banner');
      hbtn.textContent = ib.hideBanner ? t('common.on', 'On') : t('common.off', 'Off');
      hbtn.className = 'pill ' + (ib.hideBanner ? 'good' : 'idle');
      hbtn.disabled = !(inputsData && inputsData.writable);
    }
  }
  const closeRow = q('inputs-row-close-banner');
  const showClose = ib.closeSupported !== false;
  if (closeRow) closeRow.hidden = !showClose;
  if (showClose) {
    const btn = q('btn_close_banner');
    btn.textContent = ib.closeBanner ? t('common.on', 'On') : t('common.off', 'Off');
    btn.className = 'pill ' + (ib.closeBanner ? 'good' : 'idle');
    btn.disabled = !(inputsData && inputsData.writable);
  }
  return true;
}

async function toggleHideBanner() {
  const ib = inputsData && inputsData.inputBanner;
  if (!ib) return;
  const btn = q('btn_hide_banner');
  btn.disabled = true;
  const r = await sendCommand('hideInputBanner', !ib.hideBanner);
  if (r && r.ok && r.inputBanner) inputsData.inputBanner = r.inputBanner;
  renderInputBanner();
}

async function toggleCloseBanner() {
  const ib = inputsData && inputsData.inputBanner;
  if (!ib) return;
  const btn = q('btn_close_banner');
  btn.disabled = true;
  const r = await sendCommand('closeInputBanner', !ib.closeBanner);
  if (r && r.ok && r.inputBanner) inputsData.inputBanner = r.inputBanner;
  renderInputBanner();
}

let inputsNsSwitching = false;

async function setNoSignal(mode) {
  const ns = (inputsData && inputsData.noSignal) || {};
  const cur = ns.mode || (ns.on ? 'plain' : 'lg');
  const isCustom = typeof mode === 'string' && (mode.indexOf('user-') === 0 || mode.indexOf('saver-') === 0);
  if (typeof mode === 'string' && mode.indexOf('saver-') === 0) { try { localStorage.setItem('nosignalSaver', mode); } catch (e) {} }
  const next = mode === 'icon' || mode === 'plain' || mode === 'art' || isCustom ? mode : 'lg';
  if (cur === next || inputsNsSwitching) return;
  inputsNsSwitching = true;
  renderNoSignal();
  try {
    await sendCommand('plainNoSignal', next);
  } finally {
    inputsNsSwitching = false;
  }
  await loadInputs();
  if (typeof commState === 'object' && commState.nosignal && commState.nosignal.loaded && typeof loadCommunity === 'function') {
    loadCommunity('nosignal', false);
  }
}

document.addEventListener('click', ev => {
  const card = ev.target.closest && ev.target.closest('.ss-card[data-ns]');
  if (card && !card.disabled && !card.classList.contains('on')) setNoSignal(card.dataset.ns);
});
