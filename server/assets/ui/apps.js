// The Apps tab: installed apps, tiles, background services and saved web pages.

let appsData = null;
/*
 * Tiles with a hide or unhide on its way, by id: true to hide. Kept across
 * redraws, and the list is read from the server again only once none are left,
 * so a quick run of clicks never shows a count part of the way through.
 */
const tilePending = {};
let appsLoading = false;
let appsAgain = false;
let appsSubView = 'installed';

function setAppsSubView(view) {
  const valid = ['installed', 'catalog', 'addons', 'background', 'network'];
  appsSubView = valid.includes(view) ? view : 'installed';
  if (appsSubView === 'network' && q('apps-sub-net') && q('apps-sub-net').hidden) appsSubView = 'installed';
  const pane = q('appspane');
  if (pane && typeof pane.setAttribute === 'function') pane.setAttribute('data-apps-view', appsSubView);
  const nav = q('apps-subnav');
  if (nav && typeof nav.querySelectorAll === 'function') {
    const btns = nav.querySelectorAll('button[data-apps-view]');
    for (let i = 0; i < btns.length; i++) {
      const on = btns[i].getAttribute('data-apps-view') === appsSubView;
      btns[i].classList.toggle('on', on);
    }
    if (typeof syncSubtabs === 'function') syncSubtabs(nav);
  }
  if (appsSubView === 'background' && typeof activeTab !== 'undefined' && activeTab === 'apps') loadApps();
  if (appsSubView === 'addons' && typeof loadAddonsView === 'function') loadAddonsView();
  if (appsSubView === 'network' && typeof vpnWatch === 'function') vpnWatch();
}

function updateAppsOverview() {
  const d = appsData;
  const cat = typeof catalogData !== 'undefined' ? catalogData : null;
  if (d) {
    const inst = d.installed || [];
    const pages = d.savedPages || [];
    // A partial sum would understate storage when a TV omits some sizes.
    const totalBytes = inst.every(a => a.size > 0) ? inst.reduce((s, a) => s + a.size, 0) : 0;
    q('apps-kpi-installed-n').textContent = String(inst.length);
    q('apps-kpi-installed-sub').textContent = [
      totalBytes && typeof fmtSize === 'function' ? fmtSize(totalBytes) : '',
      pages.length ? (pages.length === 1 ? t('apps.pages.one', '1 page') : t('apps.pages.count', '{n} pages', { n: pages.length })) : ''
    ].filter(Boolean).join(' · ');

    const running = d.running || [];
    const totalMb = running.reduce((s, a) => s + (a.mb || 0), 0);
    const svcs = d.services || [];
    const disabledSvcs = svcs.filter(s => s.disabled).length;
    q('apps-kpi-bg-n').textContent = running.length && totalMb ? totalMb + ' MB' : String(running.length);
    q('apps-kpi-bg-sub').textContent = running.length
      ? (running.length === 1 ? t('apps.count.one', '1 app') : t('apps.count', '{n} apps', { n: running.length }))
      : (svcs.length
        ? (disabledSvcs > 0
          ? t('apps.services.disabledOf', '{disabled} disabled of {n}', { disabled: disabledSvcs, n: svcs.length })
          : (svcs.length === 1 ? t('apps.services.one', '1 service') : t('apps.services.count', '{n} services', { n: svcs.length })))
        : t('apps.running.none', 'None running'));

    const hasDns = Array.isArray(d.appDns);
    const customDns = hasDns ? d.appDns.filter(a => a.servers.length > 0 || !!a.doh).length : 0;
    q('apps-kpi-net-n').textContent = hasDns ? String(customDns) : '\u2014';
    q('apps-kpi-net-sub').textContent = !hasDns ? '' : !customDns ? t('apps.dns.noneSet', 'None set')
      : customDns === 1 ? t('apps.dns.setOne', '1 app with its own') : t('apps.dns.set', '{n} apps with their own', { n: customDns });
  }
  const catCard = q('apps-kpi-catalog');
  const updPill = q('apps-sub-updates');
  if (cat && cat.ok) {
    const allCat = (cat.apps || []).concat(cat.others || []);
    const updates = allCat.filter(a => a.state === 'update').length;
    q('apps-kpi-catalog-n').textContent = String((cat.apps || []).length);
    q('apps-kpi-catalog-sub').textContent = updates > 0
      ? (updates === 1 ? t('apps.updates.one', '1 update') : t('apps.updates.count', '{n} updates', { n: updates }))
      : ((cat.repos || []).length
        ? ((cat.repos || []).length === 1 ? t('apps.catalogs.one', '1 catalog') : t('apps.catalogs.count', '{n} catalogs', { n: (cat.repos || []).length }))
        : 'Homebrew Channel');
    if (catCard && catCard.classList) catCard.classList.toggle('has-updates', updates > 0);
    if (updPill) {
      updPill.textContent = updates > 0 ? String(updates) : '';
      updPill.hidden = updates === 0;
    }
  } else if (cat && cat.error) {
    q('apps-kpi-catalog-n').textContent = '\u2014';
    q('apps-kpi-catalog-sub').textContent = t('common.unavailable', 'Unavailable');
    if (catCard && catCard.classList) catCard.classList.remove('has-updates');
    if (updPill) updPill.hidden = true;
  }
}

async function loadApps() {
  if (appsLoading) { appsAgain = true; return; }
  appsLoading = true;
  try {
    const r = await fetch(api('/api/apps'), { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    if (d && d.ok) {
      appsData = d;
      renderAppsPanel();
    }
  } catch (e) {
    console.error('loadApps failed:', e);
  } finally {
    appsLoading = false;
  }
  if (appsAgain) { appsAgain = false; loadApps(); }
}

// The address without its scheme, as a reminder of which page a tile opens.
function pageHost(url) {
  try { return new URL(url).host.replace(/^www\./, ''); } catch (e) { return url || ''; }
}

// Offered once a second browser that opens saved pages, Chromium, is installed.
function renderPageBrowser(d) {
  const browsers = d.pageBrowsers || [];
  const wrap = q('apps-page-browser-wrap'), sel = q('apps-page-browser');
  wrap.hidden = browsers.length < 2;
  if (wrap.hidden || document.activeElement === sel) return;
  sel.innerHTML = browsers.map(b =>
    `<option value="${esc(b.id)}"${b.id === d.pageBrowser ? ' selected' : ''}>${esc(b.title)}</option>`).join('');
  sel.disabled = !d.writable;
}

async function setPageBrowser(sel) {
  sel.disabled = true;
  await sendCommand('setPageBrowser', sel.value);
  sel.disabled = false;
  loadApps();
}

function renderSavedPages(d) {
  renderPageBrowser(d);
  const pages = d.savedPages || [];
  q('apps-pages-summary').textContent = !pages.length ? t('apps.pages.none', 'None yet')
    : pages.length === 1 ? t('apps.pages.one', '1 page') : t('apps.pages.count', '{n} pages', { n: pages.length });
  q('page-add').hidden = !d.writable;
  const pageList = q('apps-pages-list');
  if (!pages.length) {
    pageList.innerHTML = `<div class="sub" style="padding:14px 0">${esc(t('apps.pages.none', 'None yet'))}</div>`;
    return;
  }
  pageList.innerHTML = pages.map(p => {
    const id = esc(p.launchPointId);
    const where = pageHost(p.address);
    return `<div class="prot-row" id="page-${id}">
      <div class="prot-main">
        <div class="prot-title">${esc(p.title)}</div>
        <div class="prot-desc">${esc(where || t('apps.pages.saved', 'Saved page'))}${p.renamed ? ' &middot; ' + esc(t('apps.pages.renamed', 'renamed')) : ''}</div>
      </div>
      <div class="prot-status page-acts">
        <button type="button" class="pill idle" onclick="editPage('${id}')" ${d.writable ? '' : 'disabled'}>${esc(t('apps.pages.edit', 'Edit'))}</button>
        <button type="button" class="pill bad" onclick="removePage('${id}')" ${d.writable ? '' : 'disabled'}>${esc(t('apps.pages.remove', 'Remove'))}</button>
      </div>
    </div>`;
  }).join('');
}

function editPage(lpId) {
  const p = ((appsData && appsData.savedPages) || []).find(x => x.launchPointId === lpId);
  const row = q('page-' + lpId);
  if (!p || !row) return;
  const id = esc(lpId);
  const cancel = `onkeydown="if(event.key==='Escape')renderSavedPages(appsData)"`;
  row.innerHTML = `<div class="prot-main">
      <form class="toast-form page-edit" onsubmit="event.preventDefault();savePage('${id}')">
        <input type="text" id="page-url-${id}" maxlength="2048" autocomplete="off" spellcheck="false"
          placeholder="${esc(t('apps.pages.url', 'Web address'))}" value="${esc(p.address)}" aria-label="${esc(t('apps.pages.url', 'Web address'))}" ${cancel}>
        <input type="text" id="page-name-${id}" maxlength="60" autocomplete="off" spellcheck="false"
          placeholder="${esc(p.renamed ? t('apps.pages.resetName', 'Empty puts back its own title') : t('apps.pages.name', 'Name'))}" value="${esc(p.title)}"
          aria-label="${esc(t('apps.pages.name', 'Name'))}" ${cancel}>
        <button type="submit">${esc(t('apps.pages.save', 'Save'))}</button>
        <button type="button" onclick="renderSavedPages(appsData)">${esc(t('common.cancel', 'Cancel'))}</button>
      </form>
      <div class="sub page-add-msg" id="page-msg-${id}" role="alert"></div>
    </div>`;
  const inp = q('page-name-' + lpId);
  inp.focus();
  inp.select();
}

async function addPage() {
  const url = q('page-add-url'), name = q('page-add-name'), btn = q('page-add-btn'), msg = q('page-add-msg');
  msg.textContent = '';
  if (!url.value.trim()) return url.focus();
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  try {
    const r = await fetch(api('/api/apps/add-page'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: url.value, title: name.value })
    });
    const j = await r.json().catch(() => ({}));
    // Beside the field it is about, and in a sentence's case: the server's
    // messages are written to follow "Could not add it:" elsewhere.
    if (!r.ok || !j.ok) {
      const e = j.error || t('apps.pages.addFailed', 'Could not add it');
      msg.textContent = e.charAt(0).toUpperCase() + e.slice(1) + '.';
      url.focus();
    } else { url.value = ''; name.value = ''; }
  } catch (e) { msg.textContent = e.message; }
  finally {
    if (btn) { btn.disabled = false; btn.classList.remove('busy'); }
  }
  loadApps();
}

async function removePage(lpId) {
  const p = ((appsData && appsData.savedPages) || []).find(x => x.launchPointId === lpId);
  if (!p || !confirm(t('apps.pages.remove.confirm', 'Remove "{name}" from the home screen?', { name: p.title }))) return;
  try {
    const r = await fetch(api('/api/apps/remove-page'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ launchPointId: lpId })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) showErr(j.error || t('apps.pages.removeFailed', 'Could not remove it'));
  } catch (e) { showErr(e.message); }
  loadApps();
}

async function savePage(lpId) {
  const name = q('page-name-' + lpId), url = q('page-url-' + lpId), msg = q('page-msg-' + lpId);
  if (!name || !url) return;
  msg.textContent = '';
  try {
    const r = await fetch(api('/api/apps/edit-page'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ launchPointId: lpId, title: name.value, address: url.value })
    });
    const j = await r.json().catch(() => ({}));
    // A refused edit stays open with the reason, so nothing typed is lost.
    if (!r.ok || !j.ok) {
      const e = j.error || t('apps.pages.saveFailed', 'Could not save it');
      msg.textContent = e.charAt(0).toUpperCase() + e.slice(1) + '.';
      return;
    }
  } catch (e) { msg.textContent = e.message; return; }
  loadApps();
}

let pushedAppsBusy = false;
let pushedAppsError = '';

function renderPushedApps(d) {
  const wrap = q('apps-pushed-wrap');
  if (!wrap) return;
  const pa = d && d.pushedApps;
  wrap.hidden = !pa;
  if (!pa) return;
  const on = !!pa.enabled;
  updateToggle('btn_apps_pushed', {
    cls: (pushedAppsBusy ? 'busy ' : '') + (on ? 'good' : 'idle'),
    label: on ? t('common.on', 'On') : t('common.off', 'Off'),
    on: on,
    disabled: !d.writable || pushedAppsBusy
  });
  const btn = q('btn_apps_pushed');
  if (btn) btn.setAttribute('aria-pressed', String(on));
  const note = q('apps-pushed-adblock-note');
  if (note) {
    note.hidden = !pa.adblockFull;
    note.textContent = pa.adblockFull
      ? t('apps.pushed.adblockFull', 'Already blocked at the network level while Everything ad blocking is on.')
      : '';
  }
  const st = q('apps-pushed-status');
  if (!st) return;
  const removed = Array.isArray(pa.removed) ? pa.removed : [];
  if (pushedAppsError) {
    st.textContent = pushedAppsError;
    st.hidden = false;
  } else if (removed.length > 0) {
    const names = removed.slice(0, 5).map(r => r.title || r.id).join(', ');
    st.textContent = t('apps.pushed.removed', 'Removed: {names}', { names: names });
    st.hidden = false;
  } else {
    st.textContent = '';
    st.hidden = true;
  }
}

async function togglePushedApps() {
  if (!appsData || !appsData.pushedApps || pushedAppsBusy) return;
  pushedAppsBusy = true;
  pushedAppsError = '';
  const want = !appsData.pushedApps.enabled;
  renderPushedApps(appsData);
  try {
    const r = await fetch(api('/api/apps/pushed-apps'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: want })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok || !j.status) throw new Error((j && j.error) || t('common.unknownError', 'unknown error'));
    appsData.pushedApps = j.status;
  } catch (e) {
    pushedAppsError = e.message;
  } finally {
    pushedAppsBusy = false;
    renderPushedApps(appsData);
  }
}

function renderInstalledApps() {
  const d = appsData;
  const instList = q('apps-installed-list');
  const instSummary = q('apps-installed-summary');
  const installed = (d && d.installed) || [];
  const searchWrap = q('apps-installed-search-wrap');
  const searchEl = q('apps-installed-search');
  const canSort = installed.length > 1 && installed.some(app => app.size > 0);
  q('apps-largest-label').hidden = !canSort;
  if (searchWrap) searchWrap.hidden = installed.length <= 4 && !canSort && !(searchEl && searchEl.value);
  const term = searchEl ? String(searchEl.value || '').trim().toLowerCase() : '';
  const shown = term
    ? installed.filter(a => (a.title || '').toLowerCase().includes(term) || (a.id || '').toLowerCase().includes(term) || (a.vendor || '').toLowerCase().includes(term))
    : installed.slice();
  if (canSort && q('apps-largest').checked) {
    shown.sort((a, b) => (b.size || 0) - (a.size || 0));
  }

  const appCount = n => n === 1 ? t('apps.count.one', '1 app') : t('apps.count', '{n} apps', { n });
  if (instSummary) instSummary.textContent = term ? shown.length + ' / ' + installed.length : appCount(installed.length);
  if (!instList) return;

  if (installed.length === 0) {
    if (instList.classList) instList.classList.remove('catalog-grid');
    instList.innerHTML = `<div class="sub" style="padding:16px 0">${esc(t('apps.installed.none', 'No removable apps found on the TV.'))}</div>`;
    return;
  }
  if (!shown.length) {
    if (instList.classList) instList.classList.remove('catalog-grid');
    instList.innerHTML = `<div class="sub" style="padding:16px 0">${esc(t('apps.install.noMatch', 'No apps match.'))}</div>`;
    return;
  }
  if (instList.classList) instList.classList.add('catalog-grid');
  const running = new Map((d.running || []).map(app => [app.id, app]));
  instList.innerHTML = shown.map(app => {
    const title = app.title || app.id;
    const monogram = esc(String(title).trim().charAt(0).toUpperCase() || '?');
    const iconUrl = api('/api/apps/icon?id=' + encodeURIComponent(app.id));
    const size = app.size && typeof fmtSize === 'function' ? fmtSize(app.size) : '';
    const meta = [size, app.version ? 'v' + app.version : '', app.vendor].filter(Boolean).join(' · ');
    const live = running.get(app.id);
    const status = live && (live.foreground ? t('apps.running.inFront', 'In front') : t('pv.running', 'Running'));
    const disabled = !d.writable || uninstalling[app.id] ? 'disabled' : '';
    const launch = t('apps.launch.button', 'Launch');
    const remove = uninstalling[app.id] ? t('apps.uninstall.working', 'Uninstalling\u2026') : t('apps.uninstall.button', 'Uninstall');
    return `<div class="app-entry">
      <span class="catalog-card-ico-wrap"><span class="catalog-card-monogram" aria-hidden="true">${monogram}</span><img class="catalog-card-ico" src="${iconUrl}" width="46" height="46" loading="lazy" alt="" onerror="this.style.display='none'"></span>
      <div class="app-info">
        <div class="catalog-card-title">${esc(title)}</div>
        <div class="app-details">${status ? `<span class="app-running">${esc(status)}</span>` : ''}${esc(meta)}</div>
      </div>
      <button type="button" class="app-open" title="${esc(launch)}" aria-label="${esc(launch + ' ' + title)}" onclick="sendCommand('launchApp','${jsq(app.id)}')" ${disabled}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2l10 6-10 6z" fill="currentColor"/></svg>
        <span>${esc(launch)}</span>
      </button>
      <button type="button" class="app-remove" title="${esc(remove)}" aria-label="${esc(remove + ' ' + title)}" onclick="confirmUninstall('${jsq(app.id)}', '${jsq(title)}')" ${disabled}>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>
      </button>
      ${rowErrorNote(app.id)}
    </div>`;
  }).join('');
}

/* Not renderApps: that one draws the launcher grid in the control tab, and a
   second declaration of the same name in this scope silently replaces it. */
function renderAppsPanel() {
  if (!appsData) return;
  const d = appsData;
  renderPushedApps(d);
  renderInstalledApps();

  renderSavedPages(d);

  renderRunningApps(d);
  renderPreload(d);
  renderInputApps(d);
  renderBackgroundServices(d);
  renderAppDns(d);
  if (typeof renderAppVpn === 'function') renderAppVpn(d);
  updateAppsOverview();
  renderRemoteKeys(d);
  showRemoteTab();
}

// Monochrome 24x24 vector glyphs matching devicons.js stroke weight for remote
// actions and media controls; inputs reuse window.glasshouseDevIcon.
const RK_PICK_SVGS = {
  'action:screenOff': '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 20h8M4 4l16 16"/>',
  // A full sun with all its rays for up, an outline with short ones for down.
  'action:brightnessUp': '<circle cx="12" cy="12" r="3.5" fill="currentColor"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  'action:brightnessDown': '<circle cx="12" cy="12" r="3.5"/><path d="M12 4.5v1M12 18.5v1M4.5 12h1M18.5 12h1"/>',
  'action:soundOutput': '<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9.5a3.6 3.6 0 0 1 0 5M18 7a7.2 7.2 0 0 1 0 10"/>',
  'action:powerOff': '<path d="M12 3v8"/><path d="M17.5 6.8a7.5 7.5 0 1 1-11 0"/>',
  // A microphone with sound waves: held, the key talks to Home Assistant.
  'action:haVoice': '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M20.5 8.5v5M3.5 8.5v5"/>',
  'action:piccap': '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.8 10.6c.7.6 1.3 1.5 1.3 2.4h5c0-.9.6-1.8 1.3-2.4A6 6 0 0 0 12 3z"/>',
  ha: '<path d="M4 11l8-7 8 7"/><path d="M6 10v9h12v-9"/><circle cx="12" cy="14" r="2"/>',
  'media:up': '<path d="M12 20V4M5 11l7-7 7 7"/>',
  'media:down': '<path d="M12 4v16M5 13l7 7 7-7"/>',
  'media:left': '<path d="M20 12H4M11 5l-7 7 7 7"/>',
  'media:right': '<path d="M4 12h16M13 5l7 7-7 7"/>',
  'media:ok': '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
  'media:play': '<polygon points="7,5 19,12 7,19"/>',
  'media:pause': '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  // A play triangle and pause bars together, for the toggle.
  'media:playpause': '<polygon points="4,6 11,12 4,18"/><rect x="14" y="6" width="3" height="12" rx="1"/><rect x="18" y="6" width="3" height="12" rx="1"/>',
  'media:stop': '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  'media:rewind': '<polygon points="11,6 4,12 11,18"/><polygon points="20,6 13,12 20,18"/>',
  'media:fastForward': '<polygon points="4,6 11,12 4,18"/><polygon points="13,6 20,12 13,18"/>',
  'media:volumeUp': '<polygon points="3,9 7,9 12,5 12,19 7,15 3,15"/><path d="M16 9a4.5 4.5 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>',
  'media:volumeDown': '<polygon points="4,9 8,9 13,5 13,19 8,15 4,15"/><path d="M17 9.5a4 4 0 0 1 0 5"/>',
  'media:mute': '<polygon points="3,9 7,9 12,5 12,19 7,15 3,15"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  'media:red': '<circle cx="12" cy="12" r="6" fill="var(--red)" stroke="none"/>',
  'media:green': '<circle cx="12" cy="12" r="6" fill="var(--green)" stroke="none"/>',
  'media:yellow': '<circle cx="12" cy="12" r="6" fill="#f2c230" stroke="none"/>',
  'media:blue': '<circle cx="12" cy="12" r="6" fill="var(--blue)" stroke="none"/>',
  // webOS 11: the Glasshouse IPTV guide on the Guide key, and the input bar on the Input key.
  guide: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M9 10v9"/>',
  // LG's Home: a plain house, where Home Assistant's has a dot inside.
  lgHome: '<path d="M4 11l8-7 8 7"/><path d="M6 10v9h4v-5h4v5h4v-9"/>',
  inputbar: '<rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 17h2M11 17h2M15 17h2"/>'
};

function qaChoiceKind(id, choices) {
  const c = Array.isArray(choices) && choices.find(x => x.id === id);
  if (c && c.kind) return c.kind;
  if (id === 'com.webos.app.livetv' || /^com\.webos\.app\.hdmi\d+$/.test(id || '')) return 'input';
  return 'app';
}

function qaInputDevice(id, title) {
  const devs = typeof inputsCat !== 'undefined' && inputsCat && Array.isArray(inputsCat.devices) ? inputsCat.devices : null;
  if (devs) {
    if (id === 'com.webos.app.livetv') {
      const tv = devs.find(d => d && d.tuner);
      if (tv) return tv;
    }
    const m = /^com\.webos\.app\.hdmi(\d+)$/.exec(id || '');
    if (m) {
      const dev = devs.find(d => d && String(d.port) === m[1]);
      if (dev) return dev;
    }
  }
  return { id, name: title || id, tuner: id === 'com.webos.app.livetv' };
}

function qaDevSvg(dev) {
  if (typeof window.glasshouseDevIcon === 'function') return typeof inputIconHtml === 'function' ? inputIconHtml(dev) : window.glasshouseDevIcon(dev);
  return '<i class="dico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9h14v3l-2 3H7l-2-3z"/><path d="M8 15v3h8v-3"/></svg></i>';
}

// Choices that are Glasshouse's own show its icon: its Home, the IPTV guide.
const RK_GLASSHOUSE_IDS = { 'action:appSwitcher': true, 'action:iptvGuideOnly': true, 'action:homeGuide': true, 'action:programmeInfo': true, 'com.tvweb.iptv': true, 'com.tvweb.home': true, 'com.tvweb.dashboard': true, 'com.tvweb.homebar': true, 'com.tvweb.settingsbar': true };
function rkChoiceIconHint(id) {
  const lists = [typeof rkData !== 'undefined' && rkData && rkData.choices, typeof qaData !== 'undefined' && qaData && qaData.choices];
  for (const list of lists) {
    const c = Array.isArray(list) && list.find(x => x.id === id);
    if (c && c.icon) return c.icon;
  }
  return RK_GLASSHOUSE_IDS[id] ? 'glasshouse' : '';
}
// Glasshouse's own choices, in their own group in this order: its Home, Home's
// guide, its bars and the dashboard. A choice not listed here keeps its group.
const RK_GLASSHOUSE_ORDER = ['com.webos.app.home', 'com.tvweb.home', 'com.tvweb.iptv', 'action:homeGuide', 'action:programmeInfo', 'action:iptvGuideOnly', 'com.tvweb.homebar', 'com.tvweb.habar', 'com.tvweb.inputbar', 'action:appSwitcher', 'com.tvweb.settingsbar', 'com.tvweb.dashboard'];
function rkIsGlasshouse(c) {
  if (c.id === 'com.webos.app.home') return c.icon === 'glasshouse';
  return RK_GLASSHOUSE_ORDER.indexOf(c.id) !== -1 || /^com\.tvweb\.(?!addon\.)/.test(c.id);
}
function rkGlasshouseFirst(list) {
  const at = id => { const i = RK_GLASSHOUSE_ORDER.indexOf(id); return i === -1 ? RK_GLASSHOUSE_ORDER.length : i; };
  return list.slice().sort((a, b) => at(a.id) - at(b.id));
}
// An add-on choice's name: the add-on's, and the action's label in the page's language where it has one.
function rkAddonTitle(c) {
  if (!c.label) return c.addonTitle || c.title;
  const lang = I18N.lang();
  const label = c.label[lang] || c.label[lang.split('-')[0]] || c.label.en || '';
  return t('apps.remoteKeys.addonAction', '{addon}: {action}', { addon: c.addonTitle, action: label });
}
function rkChoiceIcon(id, kind, title) {
  const k = kind || qaChoiceKind(id, null);
  if (k === 'addon') {
    const c = typeof rkData !== 'undefined' && rkData && Array.isArray(rkData.choices) && rkData.choices.find(x => x.id === id);
    return rkIcon(c && c.app ? c.app : 'com.tvweb.addon.' + String(id).slice(6).split(':')[0]);
  }
  const hint = rkChoiceIconHint(id);
  if (hint === 'glasshouse') return rkIcon('com.tvweb.dashboard');
  if (hint === 'lgHome') {
    return `<span class="rk-ico rk-ico-svg" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${RK_PICK_SVGS.lgHome}</svg></span>`;
  }
  if (k === 'input') return `<span class="rk-ico rk-ico-svg" aria-hidden="true">${qaDevSvg(qaInputDevice(id, title))}</span>`;
  if (k === 'switcher') return `<span class="rk-ico rk-ico-svg" aria-hidden="true">${qaDevSvg({ kind: 'allinputs' })}</span>`;
  const svg = RK_PICK_SVGS[id] || RK_PICK_SVGS[k];
  if (svg) {
    return `<span class="rk-ico rk-ico-svg" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${svg}</svg></span>`;
  }
  return rkIcon(id);
}

let qaData = null;      // the last quickAccess answer (lib/quickaccess.js): what holding 1 to 9 opens
// The picker's value for a hold as LG has it: no app id has a colon.
const QA_LG = 'lg:';

// What the remote's keys do (lib/remotekeys.js): a tile per key, grouped as
// the remote groups them and in its order from the top, each showing what it
// does now. Choosing a tile opens a picker under its row with As LG has it,
// Nothing, the inputs, the apps and the media controls. Every button is one
// box: its name, then what a press and a hold do. The numbers are laid out as
// on the remote, and held for LG's Quick Access until their press is changed.
const RK_GROUPS = [
  { id: 'number', title: () => t('apps.remoteKeys.numbers', 'Number keys'), keys: ['num1', 'num2', 'num3', 'num4', 'num5', 'num6', 'num7', 'num8', 'num9', 'num0'] },
  { id: 'channel', title: () => t('apps.remoteKeys.channel', 'Channel keys'), keys: ['channelup', 'channeldown', 'previouschannel'] },
  { id: 'assistant', title: () => t('apps.remoteKeys.assistant', 'Voice assistant buttons'), keys: ['voice', 'ai', 'alexa', 'googleassistant', 'yandex'] },
  { id: 'menu', title: () => t('apps.remoteKeys.menu', 'Menu keys'), keys: ['homehub', 'apps', 'input', 'guide', 'settings', 'screenremote', 'multikey', 'multikeyhold', 'recent', 'livetv'] },
  { id: 'streaming', title: () => t('apps.remoteKeys.streaming', 'Streaming buttons'),
    keys: ['netflix', 'amazon', 'disneyplus', 'rakutentv', 'lgchannels', 'new', 'movies', 'youtube', 'stan', 'ivi', 'okko', 'kinopoisk', 'shop', 'vkvideo', 'premier', 'hulu', 'iplayer', 'freeviewplay', 'slingtv', 'globoplay', 'shahid'] },
  { id: 'colour', title: () => t('apps.remoteKeys.colour', 'Color keys'), keys: ['red', 'green', 'yellow', 'blue'] },
  // Anything else, including keys a later server offers.
  { id: 'other', title: () => t('apps.remoteKeys.other', 'Other keys'), keys: null }
];
// A USB keyboard's F1 to F12, in a section of their own inside Remote keys.
const RK_FKEYS = ['kbdF1', 'kbdF2', 'kbdF3', 'kbdF4', 'kbdF5', 'kbdF6', 'kbdF7', 'kbdF8', 'kbdF9', 'kbdF10', 'kbdF11', 'kbdF12'];
const isFKey = k => /^kbdF\d+$/.test(k.key);
// The colour keys' own colours, the one place colour is the key's name.
const RK_COLOURS = { red: 'var(--red)', green: 'var(--green)', yellow: '#f2c230', blue: 'var(--blue)' };
let rkData = null;     // the last remoteKeys answer, for the picker
let rkOpen = null;     // the key whose picker is open; held:<key> for its hold, or hold:1 to hold:9 for LG's Quick Access
let rkDirty = false;   // a redraw skipped while a choice was open
let rkCols = 0;        // the columns its grid had when it opened
let rkWritable = false;
let rkFirst = null;    // the keys listed first, as changed: those that were when the tab was opened, so none moves as it is set
let rkGroupOpen = {};  // the groups opened or closed by hand; otherwise open only where nothing is changed
let rkMoreOpen = false;  // the other countries' keys, folded until opened
let rkChangedOpen = true;
let rkOtherOpen = false; // the other remotes' keys, folded until opened
// The keyboard's F-keys: null follows whether one is set (open if so), true or
// false once opened or closed by hand.
let rkFKeysOpen = null;

function rkIcon(id) {
  return `<img class="rk-ico" src="${esc(api('/api/apps/icon?id=' + encodeURIComponent(id)))}" alt="" onerror="this.style.visibility='hidden'">`;
}

// What a key does, as its tile shows it.
function rkDoes(k, kindOf) {
  if (k.action === 'lg') return `<span class="rk-lg">${esc(t('apps.remoteKeys.lg', 'Default'))}</span>`;
  if (k.action === 'nothing') return `<span class="rk-none" aria-hidden="true">⦸</span>${esc(t('apps.remoteKeys.doesNothing', 'Does nothing'))}`;
  const kind = kindOf(k.id);
  if (kind === 'switcher') return `${rkChoiceIcon(k.id, 'switcher', '')}${esc(t('apps.remoteKeys.inputSwitcher', 'Input switcher'))}`;
  if (kind === 'ha') return `${rkChoiceIcon(k.id, 'ha', '')}${esc(t('apps.remoteKeys.toHomeAssistant', 'To Home Assistant'))}`;
  if (kind === 'action' || kind === 'media' || kind === 'guide') return `${rkChoiceIcon(k.id, kind, k.opens)}${esc(k.opens)}`;
  if (kind === 'capture') return esc(k.opens);
  // An add-on's name and action can run long: it wraps rather than being cut, so the action shows.
  if (kind === 'addon') return `${rkChoiceIcon(k.id, kind, k.opens)}<span class="rk-addon-name" translate="no">${esc(k.opens)}</span>`;
  return `${rkChoiceIcon(k.id, kind, k.opens)}<span translate="no">${esc(k.opens)}</span>`;
}

// The Remote tab: there where the TV has Quick Access or remote keys to set.
let remoteAvailable = null;
async function loadRemoteAvailable() {
  try {
    const r = await fetch(api('/api/remote/available'), { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    if (!d.ok || typeof d.available !== 'boolean') return;
    remoteAvailable = d.available;
    showRemoteTab();
  } catch (e) { console.error('loadRemoteAvailable failed:', e); }
}

function showRemoteTab() {
  const has = appsData ? !!(appsData.quickAccess || appsData.remoteKeys) : remoteAvailable;
  const btn = q('tab-btn-remote');
  if (btn) btn.hidden = !has;
  if (has === false && activeTab === 'remote') showTab('control');
}

// One switch inside Remote keys, shown only when every remote in use has a finished
// button list in the catalogue (canFold); off shows every button again.
function renderRemoteChoice(rk) {
  const row = q('apps-remote-filter');
  if (!row) return;
  const rs = rk && rk.remotes;
  const show = !!(rs && rs.canFold);
  row.hidden = !show;
  if (!show) return;
  const only = rs.mode !== 'all';
  updateToggle('btn_remote_only', {
    cls: only ? 'good' : 'idle',
    label: only ? t('common.on', 'On') : t('common.off', 'Off'),
    on: only,
    disabled: !rkWritable
  });
  const names = ((rs.selected && rs.selected.length) ? rs.selected : (rs.detected || []).filter(x => x.id))
    .map(r => r.title).join(', ');
  const detEl = q('apps-remote-detected');
  if (detEl) {
    detEl.hidden = !names;
    detEl.textContent = names ? t('apps.remote.detected', 'Detected: {name}', { name: names }) : '';
  }
}

// A key's name as its tile shows it. Remotes print only three dots on the button LG calls More actions.
function rkTitle(k) {
  if (k.extra) return (((rkData && rkData.remotes && rkData.remotes.layout) || {}).labels || {})[k.key] || k.title;
  return k.title === '\u2026' ? t('apps.remoteKeys.moreButton', '\u2026 (More actions)') : k.title;
}

// Whether a button has been changed, in what pressing or holding it does.
const rkSet = k => k.action !== 'lg' || !!(k.hold && k.hold.id);

// Works out afresh which keys are listed first.
function rkStartOver() {
  rkPlace = '';
  rkFromMap = false;
  rkFirst = null;
  rkGroupOpen = {};
}

// A button's box: its name, and a row each for its press and its hold.
function rkBox(name, rows, attrs) {
  return `<div class="rk-box"${attrs || ''}><span class="rk-name" translate="no">${name}</span>${rows}</div>`;
}

const RK_NAVIGATION = ['num2', 'num4', 'num5', 'num6', 'num8'];

function rkNavigation(on) {
  const title = t('apps.remoteKeys.numberPad', 'Use number keys for navigation');
  const hint = on ? t('apps.remoteKeys.numberPadLocked', 'Turn off navigation to change these keys.')
    : t('apps.remoteKeys.numberPadHint', 'These keys lose number entry and Quick Access. Turn this off to restore their previous assignments.');
  return `<div class="prot-table"><div class="prot-row row-alone">
      <div class="prot-main"><div class="prot-title">${esc(title)}<br><bdi dir="ltr">2&nbsp;↑ &nbsp; 4&nbsp;← &nbsp; 5&nbsp;OK &nbsp; 6&nbsp;→ &nbsp; 8&nbsp;↓</bdi></div>
        <div class="prot-desc">${esc(hint)}</div></div>
      <div class="prot-status">${renderToggle({ cls: on ? 'good' : 'idle', label: on ? t('common.on', 'On') : t('common.off', 'Off'),
        on, disabled: !rkWritable, attrs: 'aria-label="' + esc(title) + '" aria-pressed="' + on + '"', onclick: 'rkToggleNavigation(this)' })}</div>
    </div></div>`;
}

// LG's Quick Access stays saved but is unavailable while the preset takes a number.
function rkNavigationJobs(rk, qa, confirmed) {
  const jobs = [];
  const title = id => {
    const choice = rk.choices.find(c => c.id === id);
    if (!choice) return id || t('apps.remoteKeys.doesNothing', 'Does nothing');
    return choice.kind === 'addon' ? rkAddonTitle(choice) : choice.title;
  };
  RK_NAVIGATION.forEach(key => {
    const n = Number(key.slice(3));
    const old = rk.numberPad.assigned[key];
    if (old) {
      confirmed[key] = old;
      if (old.press !== null) jobs.push(rkPressLabel(n) + ': ' + title(old.press));
      if (old.hold) jobs.push(rkHoldLabel(n) + ': ' + title(old.hold));
    } else if (qa) {
      const held = qa.keys.find(k => k.key === n);
      if (held && held.id) {
        jobs.push(rkHoldLabel(n) + ': ' + (held.title || held.id));
        confirmed[key] = { quickAccess: held.id, channel: held.channel || '' };
      }
    }
  });
  return jobs;
}

async function rkToggleNavigation(btn) {
  const pad = rkData.numberPad;
  const body = { numberPad: !pad.on };
  if (!pad.on) {
    body.confirmed = {};
    const jobs = rkNavigationJobs(rkData, qaData, body.confirmed);
    if (jobs.length && !confirm(t('apps.remoteKeys.numberPadConfirm', 'Replace these assignments until navigation is turned off?') + '\n\n' + jobs.join('\n'))) return;
  }
  closeRemoteKeyPicker(false, false);
  btn.disabled = true;
  btn.classList.add('busy');
  await rkSetOption(body);
  btn.classList.remove('busy');
  btn.disabled = !rkWritable;
  if (typeof loadHaVoice === 'function') loadHaVoice();
}

/*
 * The number pad, as on the remote. 1 to 9 as LG has them are held for its
 * Quick Access; one whose press is set has a hold of its own where the TV
 * allows it. Either row may be missing on a TV. While only the buttons of the
 * remotes in use are shown and none has numbers, a number is left out unless
 * it has been set. Those in first are listed apart, before the groups, and
 * leave a gap on the pad: { first, pad }.
 */
function rkNumberPad(keys, qa, remotes, pressRow, holdRow, first) {
  const selected = (remotes && remotes.selected) || [];
  const noNumbers = !!(remotes && remotes.folding && selected.length && selected.every(r => r.numberKeys === false));
  const cell = n => {
    const press = keys.find(k => k.key === 'num' + n);
    const hold = qa && qa.keys.find(k => k.key === n);
    const pressSet = !!press && press.action !== 'lg';
    if (noNumbers ? !(press && rkSet(press)) && !(hold && hold.id && !hold.lgDefault) : !press && !hold) return '';
    const holdName = t('apps.remoteKeys.hold', 'Hold');
    let holdHtml = '';
    if (press && press.hold) {
      holdHtml = holdRow(press, n === 0 && qa && !pressSet ? t('apps.quickAccess.zeroOpens', 'Quick Access list') : '');
    } else if (qa && n === 0 && !pressSet) {
      holdHtml = `<div class="rk-key rk-row rk-fixed"><span class="rk-when">${esc(holdName)}</span>
        <span class="rk-does"><span class="rk-lg">${esc(t('apps.quickAccess.zeroOpens', 'Quick Access list'))}</span></span></div>`;
    } else if (hold && !pressSet) {
      const text = hold.id ? hold.title : t('apps.quickAccess.reset', 'None');
      const does = !hold.id ? `<span class="rk-lg">${esc(text)}</span>`
        : `${rkChoiceIcon(hold.id, qaChoiceKind(hold.id, qa.choices), hold.title)}<span translate="no">${esc(text)}</span>`;
      holdHtml = `<button type="button" class="rk-key rk-row${hold.changed ? ' rk-changed' : ''}" data-key="hold:${n}"
          aria-expanded="false" aria-label="${esc(rkHoldLabel(n) + ': ' + text)}" ${hold.id && !hold.installed ? `title="${esc(hold.id)}"` : ''}
          ${rkWritable ? '' : 'disabled'} onclick="toggleRemoteKey(this)">
        <span class="rk-when">${esc(holdName)}</span><span class="rk-does">${does}</span></button>`;
    }
    return rkBox(String(n), (press ? pressRow(press) : '') + holdHtml, ` data-num="${n}"`);
  };
  const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];
  // Those the navigation switch has taken stay on the pad with it.
  const navigation = rkData && rkData.numberPad;
  const apart = n => first['num' + n] && !(navigation && navigation.on && RK_NAVIGATION.includes('num' + n));
  const switchRow = navigation && (!noNumbers || navigation.on) ? rkNavigation(navigation.on) : '';
  const listed = numbers.filter(apart).map(cell).join('');
  if (!numbers.some(n => !apart(n) && cell(n))) return { first: listed, pad: listed && switchRow };
  const cells = numbers.map(n => apart(n) ? (n ? '<div class="rk-gap"></div>' : '') : cell(n)).join('');
  return { first: listed, pad: `${qa ? `<p class="sub rk-pad-desc">${esc(t('apps.remoteKeys.padDesc', 'Holding a number is LG\u2019s Quick Access. A number set to do something when pressed no longer types itself, and no longer opens its Quick Access choice when held.'))}</p>` : ''}
    ${switchRow}
    <div class="rk-grid rk-pad">${cells}</div>` };
}

// A hold not set: LG's own, or none once the press is changed.
function rkNoHold(k) {
  return k.action === 'lg' ? t('apps.remoteKeys.lg', 'Default') : t('apps.quickAccess.reset', 'None');
}

function rkHoldLabel(name) {
  return t('apps.remoteKeys.keyLabel', '{key} key', { key: name }) + ', ' + t('apps.remoteKeys.hold', 'Hold');
}
function rkPressLabel(name) {
  return t('apps.remoteKeys.keyLabel', '{key} key', { key: name }) + ', ' + t('apps.remoteKeys.press', 'Press');
}

// The list already accounts for the TV's key filter, Quick Access and locked number pad.
// Use its rows as the source of truth for both the diagram and the action picker.
let rkPlace = '';
let rkFromMap = false;

// Adjusting the drawing: the page shows the drawing and what can be changed about it, not the assignments.
let rkAdjust = false;
const rkAdjustable = () => !!(rkWritable && rkData && rkData.remotes && rkData.remotes.learning);
const rkAdjusting = () => rkAdjust && rkAdjustable();

function rkMapBox(key) {
  const list = q('apps-rk-list');
  if (key.startsWith('num')) return list.querySelector(`.rk-box[data-num="${key.slice(3)}"]`);
  const row = list.querySelector(`.rk-key[data-key="${CSS.escape(key)}"]`);
  return row && row.closest('.rk-box');
}

function rkMapSelect(cap) {
  const panel = q('rk-inspector');
  const title = document.createElement('span');
  title.className = 'rk-name';
  title.setAttribute('aria-live', 'polite');
  title.textContent = cap.title;
  panel.replaceChildren(title);
  for (const id of ['rk-handset', 'rk-extra-list']) {
    for (const button of q(id).querySelectorAll('button')) button.setAttribute('aria-pressed', button === cap);
  }
  if (rkAdjusting()) return renderRemotePlace(panel, cap);
  const box = rkMapBox(cap.dataset.press);
  if (!box) {
    const note = document.createElement('p');
    note.className = 'sub rk-fixed';
    note.textContent = t('remote.fixed', 'This button cannot be reassigned.');
    panel.append(note);
    return;
  }
  const actions = document.createElement('div');
  actions.className = 'rk-map-actions';
  for (const row of box.querySelectorAll('.rk-row')) {
    const proxy = row.cloneNode(true);
    proxy.classList.remove('rk-key', 'rk-open');
    if (row.dataset.key) {
      proxy.dataset.mapKey = row.dataset.key;
      delete proxy.dataset.key;
      proxy.setAttribute('aria-expanded', 'false');
    }
    actions.append(proxy);
  }
  panel.append(actions);
}

function rkMapClick(cap) {
  rkCancelLearning();
  rkPlace = cap.dataset.remotePlace;
  // Closing a picker can flush a redraw, which replaces the selected button.
  closeRemoteKeyPicker();
  if (cap.isConnected) rkMapSelect(cap);
  // Beside the drawing the card is in view already. It is off screen only below the drawing
  // on a narrow screen, or above the extra buttons.
  if (cap.hasAttribute('data-extra') || matchMedia('(max-width:800px)').matches) {
    q('rk-inspector').querySelector('.rk-name').scrollIntoView({block:'nearest'});
  }
}

// An explicit placement wins. Move the displaced key into the vacated place.
function rkPlacedKey(place, positions) {
  if (positions[place]) return positions[place];
  let key = place;
  let previous;
  while ((previous = Object.keys(positions).find(id => positions[id] === key))) key = previous;
  return key;
}

// What a key is called, whatever place of the drawing it sits at.
function rkKeyName(key) {
  const basic = {
    power: () => t('ctl.powerOff', 'Power off'), home: () => t('ctl.home', 'Home'), back: () => t('ctl.back', 'Back'),
    up: () => t('ctl.up', 'Up'), down: () => t('ctl.down', 'Down'), left: () => t('ctl.left', 'Left'), right: () => t('ctl.right', 'Right'),
    volumeup: () => t('ctl.volumeUp', 'Volume up'), volumedown: () => t('ctl.volumeDown', 'Volume down'), mute: () => t('ctl.mute', 'Mute')
  }[key];
  if (basic) return basic();
  if (key === 'ok') return 'OK';
  const known = rkData && rkData.keys.find(k => k.key === key);
  return (known && known.title) || (/^num\d$/.test(key) ? key.slice(3) : key);
}

function renderRemoteMap() {
  const stack = q('apps-rk-list').querySelector('.rk-stack');
  if (!stack) return;
  const extraList = q('rk-extra-list');
  extraList.innerHTML = '';
  const adjusting = rkAdjusting();
  const glyph = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  const remotes = rkData && rkData.remotes;
  if (!rkAdjustable() && !stack.querySelector('.rk-box')) return;
  const layoutEdit = (remotes && remotes.layout) || {};
  const positions = layoutEdit.positions || {};
  const labels = layoutEdit.labels || {};
  const faces = {}; // what each key looks like on the drawing, to show it wherever it was learned
  const cap = (place, face, label = '', extra = false) => {
    faces[place] = face;
    const key = rkPlacedKey(place, positions);
    const box = rkMapBox(key);
    const own = labels[place];
    // Another key learned here: show and name that key, and mark the place.
    const moved = !extra && key !== place;
    const title = esc(own || (moved ? rkKeyName(key) : (box && box.querySelector('.rk-name').textContent.trim()) || label || key));
    const changed = !adjusting && !!(box && box.querySelector('.rk-changed'));
    const attr = `class="${extra ? 'pill' : 'rk-cap'}${changed ? ' assigned' : ''}${moved ? ' rk-moved' : ''}" data-press="${key}"${
      moved ? ` data-moved="${esc(rkKeyName(place))}"` : ''}`;
    const content = own && !extra ? `<span class="rk-custom">${esc(own)}</span>` :
      moved ? `<span class="rk-custom">${esc(rkKeyName(key))}</span>` : face || title;
    return `<button type="button" ${attr} data-remote-place="${place}"${extra ? ' data-extra' : ''}${box || adjusting ? '' : ' data-fixed'} title="${title}" aria-label="${title}"
      aria-controls="rk-inspector" onclick="rkMapClick(this)">${content}</button>`;
  };
  // A Bluetooth name identifies a family, but can leave the shortcut order ambiguous.
  const paired = remotes && (remotes.selected && remotes.selected.length ? remotes.selected : remotes.detected);
  const model = paired && paired.length === 1 && !remotes.unknown && paired[0];
  const family = model && ({
    MR18: 'classic', MR19: 'classic', MR20: 'classic', MR21N: 'pad', MR22N: 'pad', MR23: 'pad', MR24: 'pad', MR24N: 'pad',
    MR25GA: 'compact', MR26GA: 'compact', MR26GABR: 'compact', MR26GADE: 'compact', MR26GC: 'compact'
  })[model.id];
  const compact = family === 'compact', classic = family === 'classic';
  const row = (...items) => '<div class="rk-hand-row">' + items.join('') + '</div>';
  const pair = (left, right) => row(left, '<i></i>', right);
  const band = (name, ...items) => `<div class="rk-hand-row rk-${name}">${items.join('')}</div>`;
  const power = cap('power',glyph('M12 2v9M7 5a9 9 0 1 0 10 0'),t('ctl.powerOff', 'Power off'));
  const input = () => cap('input',glyph('M4 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4M2 12h12m-4-4 4 4-4 4'));
  const home = cap('home',glyph('M3 11l9-8 9 8v10h-7v-6h-4v6H3Z'),t('ctl.home', 'Home'));
  const back = cap('back',glyph('M9 4 3 10l6 6M3 10h11q7 0 7 9'),t('ctl.back', 'Back'));
  const guide = () => cap('guide',glyph('M3 4h18v16H3ZM3 9h18M3 14h18M9 9v5m6 0v6'));
  const settings = () => cap('settings',glyph('M10 2h4l1 3 3 1 3 4-2 2 2 2-3 4-3 1-1 3h-4l-1-3-3-1-3-4 2-2-2-2 3-4 3-1ZM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0'));
  const mic = () => cap(rkMapBox('voice') ? 'voice' : 'ai',compact ? 'AI' : glyph('M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10a7 7 0 0 0 14 0M12 17v4M9 21h6'));
  const mute = cap('mute',glyph('M3 9h4l5-5v16l-5-5H3ZM16 10l5 5m0-5-5 5'),t('ctl.mute', 'Mute'));
  const multi = () => cap('multikey',model && (model.id === 'MR26GA' || model.id === 'MR26GADE') ? '♡' : '?');
  const wheel = '<div class="rk-wheel">' + cap('ok', '<i></i>', 'OK') +
    cap('up', '↑', t('ctl.up', 'Up')) + cap('down', '↓', t('ctl.down', 'Down')) +
    cap('left', '←', t('ctl.left', 'Left')) + cap('right', '→', t('ctl.right', 'Right')) + '</div>';
  const louder = cap('volumeup', '+', t('ctl.volumeUp','Volume up'));
  const quieter = cap('volumedown', '−', t('ctl.volumeDown','Volume down'));
  const rockers = middle => band('levels',
    '<div class="rk-rocker">' + louder + quieter + '</div>',
    '<div class="rk-pair">' + middle + '</div>',
    '<div class="rk-rocker">' + cap('channelup',glyph('M6 15l6-6 6 6')) + cap('channeldown',glyph('M6 9l6 6 6-6')) + '</div>');
  const digits = () => {
    if (compact || (!family && !adjusting && !stack.querySelector('.rk-box[data-num] button'))) return '';
    const pad = [1,2,3,4,5,6,7,8,9].map(n => cap('num' + n, String(n)));
    if (family) pad.push(classic ? cap('programlist',glyph('M5 6h14M5 12h14M5 18h14'), 'List') : guide());
    pad.push(cap('num0','0'));
    if (family) pad.push(cap('screenremote','•••'));
    return '<div class="rk-hand-row rk-digits">' + pad.join('') + '</div>';
  };
  const colours = () => '<div class="rk-hand-row rk-colours">' + Object.keys(RK_COLOURS).map(k =>
    cap(k,`<i style="background:${RK_COLOURS[k]}"></i>`)).join('') + '</div>';
  const streaming = RK_GROUPS.find(g => g.id === 'streaming').keys;
  const services = () => {
    const order = !compact ? [] : model.id === 'MR26GA' ? ['ivi','okko','shop','lgchannels','premier','vkvideo'] :
      ['netflix','amazon','disneyplus','stan','globoplay','lgchannels','slingtv','rakutentv','youtube'];
    const known = (model && remotes.diagramKeys) || [];
    const keys = [...new Set(order.concat(streaming, ['googleassistant','alexa']))].filter(k =>
      (adjusting && known.includes(k)) || (rkMapBox(k) && (!family || rkData.keys.some(b => b.key === k && !b.offRemote && !b.elsewhere))));
    // The MR25 catalogue includes both regional alternatives for the same slot.
    if (compact && keys.includes('slingtv') && keys.includes('rakutentv')) keys.splice(keys.indexOf('rakutentv'),1);
    if (adjusting && !keys.length && !family) keys.push('netflix', 'amazon', 'disneyplus', 'lgchannels', 'rakutentv', 'alexa');
    const short = {netflix:'Netflix',disneyplus:'Disney+',alexa:'Alexa',lgchannels:'LG<br>Channels',amazon:'Prime',googleassistant:'Google',rakutentv:'Rakuten',slingtv:'Sling'};
    return keys.length ? '<div class="rk-hand-row rk-services">' +
      keys.slice(0,6).map(k => cap(k,short[k])).join('') + '</div>' : '';
  };
  let layout;
  if (compact) {
    const hub = cap('homehub',glyph('M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M7 12l5-5 5 5v4H7Z'));
    layout = band('top',power,multi()) + band('upper',hub,guide()) + band('centre',mic()) +
      band('lower',home,cap('screenremote','123')) + wheel + band('back',back,settings()) +
      band('bar',louder,cap('channelup', '⌃'),'<i aria-hidden="true"></i>',quieter,cap('channeldown', '⌄')) + services();
  } else if (classic) {
    const outline = 'M84 1C50 1 27 21 22 49C-7 245 -6 457 26 631Q27 637 32 637H136Q141 637 142 631C174 457 175 245 146 49C141 21 118 1 84 1Z';
    const shell = `<svg class="rk-shell" aria-hidden="true" viewBox="0 0 168 638"><path d="${outline}"/><path d="M6 397C12 521 49 603 84 603S156 521 162 397"/></svg>`;
    const zoom = glyph('M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15 15l6 6M7 10h6M10 7v6');
    const movies = cap('movies',glyph('M3 5h18v14H3ZM3 10h18M6 5l3 5m3-5 3 5'));
    layout = shell + band('top',power,cap('stb','STB')) + digits() + rockers(mute + mic()) +
      band('lower',home,settings()) + wheel + band('back',back,guide()) +
      band('shortcuts',cap('netflix','Netflix'),input(),cap('amazon','Prime')) + colours() +
      band('media',...(model.id === 'MR18' ? [cap('teletext','Text'),cap('textoption','T.Opt'),cap('livezoom',zoom)] :
        model.id === 'MR19' ? [movies,cap('play', '▷'),cap('pause', 'Ⅱ')] : [cap('play', '▷'),cap('pause', 'Ⅱ'),movies]));
  } else if (family) {
    const grid = glyph('M4 4h3v3H4ZM11 4h3v3h-3ZM18 4h3v3h-3ZM4 11h3v3H4ZM11 11h3v3h-3ZM18 11h3v3h-3ZM4 18h3v3H4ZM11 18h3v3h-3ZM18 18h3v3h-3Z');
    layout = band('top',power) + digits() + rockers(mute) +
      band('centre',rkMapBox('apps') && !rkMapBox('voice') ? cap('apps',grid) : mic()) +
      band('lower',home,input()) + wheel + band('back',back,settings()) + colours() + services();
  } else {
    layout = pair(power,input()) + digits() + rockers(mic() + mute) + row(home,guide(),settings()) + wheel +
      row(back,cap('apps',glyph('M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h6v6h-6Z')),
        rkMapBox('multikey') ? multi() : cap('info',glyph('M12 11v6M12 7v.5M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0'))) +
      colours() + services();
  }
  if (adjusting) extraList.innerHTML = rkData.keys.filter(k => k.extra).map(k => cap(k.key, '', k.title, true)).join('');
  q('rk-extras-caption').hidden = !extraList.innerHTML;
  const legend = Object.keys(positions).length ?
    `<p class="sub rk-legend">${esc(t('remote.adjust.legend', 'Dashed: another button sits here on your remote.'))}</p>` : '';
  const ask = rkAdjustable() && !adjusting ? `<button type="button" class="link-btn rk-adjust-ask" onclick="rkSetAdjust(true)">${esc(t('remote.adjust.start', 'Edit remote layout'))}</button>` : '';
  const body = (family ? '<div class="rk-model">' + esc(model.title) + '</div>' : '') +
    `<div class="rk-handset rk-${family || 'generic'}" id="rk-handset" dir="ltr">${layout}</div>`;
  stack.insertAdjacentHTML('beforebegin', `<div class="rk-diagram">${body}${legend}${ask}</div>`);
  stack.insertAdjacentHTML('afterbegin', '<div id="rk-inspector"></div>');
  const handset = q('rk-handset');
  // A moved key wears its own symbol; one that has none, or a name of its own, keeps the text.
  for (const moved of handset.querySelectorAll('.rk-moved')) {
    const face = faces[moved.dataset.press];
    if (!labels[moved.dataset.remotePlace] && face && face !== '<i></i>') moved.innerHTML = face;
  }
  const caps = [...handset.querySelectorAll('button'), ...extraList.querySelectorAll('button')];
  const selected = caps.find(cap => cap.dataset.remotePlace === rkPlace);
  // Nothing is chosen until the person chooses it.
  if (selected) rkMapSelect(selected);
  else q('rk-inspector').innerHTML = `<span class="rk-name">${esc(t('remote.adjust.choose', 'First choose a button'))}</span>
    <p class="sub">${esc(adjusting ?
      t('remote.adjust.chooseHint', 'Tap the button on the drawing that you want to change. Then say what is wrong with it.') :
      t('remote.chooseHint', 'Tap a button on the drawing to see what it does.'))}</p>`;
  fitRemoteLabels(handset);
}

function rkPickerTile(list, key) {
  return list.querySelector(rkFromMap ? `[data-map-key="${CSS.escape(key)}"]` : `.rk-key[data-key="${CSS.escape(key)}"]`);
}

function renderRemoteKeys(d) {
  const disc = q('disc-remotekeys');
  const list = q('apps-rk-list');
  const rk = d.remoteKeys;
  const qa = d.quickAccess || null;
  if (!disc) return;
  disc.hidden = !rk && !qa;
  if (disc.hidden) {
    q('rk-nav').hidden = true;
    q('remotepane').classList.toggle('rk-editing', false);
  }
  if (disc.hidden) {
    if (q('apps-remote-filter')) q('apps-remote-filter').hidden = true;
    return;
  }
  const allKeys = rk ? rk.keys : [];
  const heldChanged = qa ? qa.keys.filter(k => k.changed).length : 0;
  // The remote's keys only: the F-keys count in their own section.
  const changed = allKeys.reduce((n, k) => n + (isFKey(k) ? 0 : (k.action !== 'lg' ? 1 : 0) + (k.hold && k.hold.id ? 1 : 0)), 0) + heldChanged;
  if (q('apps-rk-summary')) {
    q('apps-rk-summary').textContent = changed
      ? t('apps.remoteKeys.count', '{n} changed', { n: changed })
      : t('apps.remoteKeys.asLg', 'Default');
  }
  rkData = rk || null;
  qaData = qa;
  rkWritable = !!d.writable;
  const adjusting = rkAdjusting();
  q('rk-nav').hidden = q('rk-identify').hidden = !rkAdjustable();
  q('rk-layout-tab').classList.toggle('on', adjusting);
  q('rk-buttons-tab').classList.toggle('on', !adjusting);
  syncSubtabs(q('rk-nav'));
  q('remotepane').classList.toggle('rk-editing', adjusting);
  q('rk-buttons-hint').hidden = q('apps-rk-summary').hidden = adjusting;
  const title = q('rk-summary-title');
  title.dataset.t = adjusting ? 'remote.layout' : 'apps.remoteKeys';
  title.textContent = adjusting ? t('remote.layout', 'Remote layout') : t('apps.remoteKeys', 'Remote keys');
  const profile = rk && rk.remotes;
  const layout = profile && profile.layout;
  const edited = layout && (Object.keys(layout.labels || {}).length || Object.keys(layout.positions || {}).length || (layout.learned || []).length);
  q('rk-share').hidden = !edited;
  q('rk-pending').hidden = !(layout && layout.pending && layout.pending.length);
  q('rk-other').hidden = !(profile && profile.otherLayout);
  q('rk-reset-row').hidden = !edited && !(profile && profile.otherLayout);
  q('rk-add').hidden = !(profile && profile.canLearnExtra);
  q('rk-additions').hidden = q('rk-add').hidden && !allKeys.some(k => k.extra);
  disc.classList.toggle('rk-adjusting', adjusting);
  q('rk-adjust-bar').hidden = q('rk-adjust-more').hidden = !adjusting;
  renderRemoteChoice(rk);
  const reset = q('apps-remote-reset');
  if (reset) {
    reset.hidden = !heldChanged && !allKeys.some(rkSet);
    q('btn_remote_reset').disabled = !rkWritable;
  }
  if (rk) {
    renderInputs();
    if (typeof renderSettingsBar === 'function') renderSettingsBar();
  }
  // Left alone while a choice is being made in it.
  if (!list || (rkOpen && list.contains(document.activeElement))) {
    if (list && rkOpen) rkDirty = true;
    return;
  }
  const kinds = {};
  const choices = rk ? rk.choices : [];
  choices.forEach(c => { kinds[c.id] = c.kind; });
  const kindOf = id => kinds[id] || 'app';
  // What a press or a hold does, in words, for the row's label.
  const says = k => k.action === 'open' && kindOf(k.id) === 'ha' ? t('apps.remoteKeys.toHomeAssistant', 'To Home Assistant')
    : k.action === 'open' && ['media', 'action', 'guide', 'capture'].includes(kindOf(k.id)) ? k.opens
    : k.action === 'open' ? t('apps.remoteKeys.opens', 'Opens {app}', { app: k.opens })
    : k.action === 'nothing' ? t('apps.remoteKeys.doesNothing', 'Does nothing') : t('apps.remoteKeys.lg', 'Default');
  const named = k => {
    if (kindOf(k.id) === 'capture') return { ...k, opens: choices.find(c => c.id === k.id).title };
    if (kindOf(k.id) === 'addon') return { ...k, opens: rkAddonTitle(choices.find(c => c.id === k.id)) };
    return k;
  };
  const locked = id => rk && rk.numberPad && rk.numberPad.on && RK_NAVIGATION.includes(id.replace(/^held:/, ''));
  const row = (id, when, label, k, does) => `<button type="button" class="rk-key rk-row${k.action !== 'lg' ? ' rk-changed' : ''}" data-key="${esc(id)}"
        aria-expanded="false" aria-label="${esc(label)}" ${rkWritable && !locked(id) ? '' : 'disabled'} onclick="toggleRemoteKey(this)">
      <span class="rk-when">${esc(when)}</span><span class="rk-does">${does}</span></button>`;
  const pressRow = k => {
    k = named(k);
    return row(k.key, t('apps.remoteKeys.press', 'Press'), rkPressLabel(rkTitle(k)) + ': ' + says(k), k, rkDoes(k, kindOf));
  };
  // A hold of a button's own. Unset, LG's own hold stays while the press is LG's too, and there is none otherwise.
  const holdRow = (k, unset) => {
    const h = named({ action: k.hold.id ? 'open' : 'lg', id: k.hold.id, opens: k.hold.opens });
    const none = unset || rkNoHold(k);
    return row('held:' + k.key, t('apps.remoteKeys.hold', 'Hold'), rkHoldLabel(rkTitle(k)) + ': ' + (k.hold.id ? says(h) : none), h,
      k.hold.id ? rkDoes(h, kindOf) : `<span class="rk-lg">${esc(none)}</span>`);
  };
  // webOS 11 has the ? button's hold as a key of its own: one box for both.
  const question = allKeys.find(k => k.key === 'multikey'), questionHeld = allKeys.find(k => k.key === 'multikeyhold');
  const box = k => {
    if (k === questionHeld && question) return '';
    const dot = RK_COLOURS[k.key] ? `<i class="rk-dot" style="background:${RK_COLOURS[k.key]}"></i>` : '';
    let rows = k === questionHeld ? '' : pressRow(k);
    if (k === questionHeld || (k === question && questionHeld)) {
      const h = named(questionHeld);
      rows += row(h.key, t('apps.remoteKeys.hold', 'Hold'), rkHoldLabel(rkTitle(question || h)) + ': ' + says(h), h, rkDoes(h, kindOf));
    } else if (k.hold) rows += holdRow(k);
    return rkBox(dot + esc(rkTitle(k)), rows);
  };
  if (!rkFirst) {
    rkFirst = {};
    allKeys.forEach(k => { if (rkSet(k) && !isFKey(k) && !locked(k.key)) rkFirst[k === questionHeld && question ? question.key : k.key] = true; });
    if (qa) qa.keys.forEach(k => { if (k.changed && !locked('num' + k.key)) rkFirst['num' + k.key] = true; });
  }
  const anyFirst = Object.keys(rkFirst).length > 0;
  const folded = !!(rk && rk.remotes && rk.remotes.mode === 'auto');
  // A key only another country's remotes have waits at the end, folded away,
  // unless it has been changed, or left off the page while folding to a known remote.
  const away = allKeys.filter(k => k.elsewhere && !rkFirst[k.key] && !(folded && k.offRemote));
  // Keys none of the remotes in use has, where the server knows them all (the catalogue); one that is
  // changed stays in sight whatever the remote.
  const otherRemotes = allKeys.filter(k => k.offRemote && (folded || !k.elsewhere) && !rkFirst[k.key] && !(folded && rkSet(k)) && !isFKey(k) && !k.numberKey);
  const fkeys = RK_FKEYS.map(name => allKeys.find(k => k.key === name)).filter(Boolean);
  const placed = new Set(away.concat(otherRemotes, fkeys).map(k => k.key));
  const fold = (g, html) => {
    const open = g.id in rkGroupOpen ? rkGroupOpen[g.id] : !anyFirst;
    return `<details class="rk-more"${open ? ' open' : ''} ontoggle="rkGroupOpen.${g.id} = this.open">
      <summary class="rk-grp">${esc(g.title())}</summary>${html}</details>`;
  };
  const first = [];
  const groups = RK_GROUPS.map(g => {
    if (g.id === 'number') {
      const numbers = allKeys.filter(k => g.keys.indexOf(k.key) !== -1);
      numbers.forEach(k => placed.add(k.key));
      const pad = rkNumberPad(numbers, qa, rk && rk.remotes, pressRow, holdRow, rkFirst);
      first.push(pad.first);
      return pad.pad && fold(g, pad.pad);
    }
    // In the group's own order, as the remote has them.
    const inGroup = g.keys ? g.keys.map(name => allKeys.find(k => k.key === name)).filter(Boolean) : allKeys;
    const keys = inGroup.filter(k => !placed.has(k.key));
    keys.forEach(k => placed.add(k.key));
    first.push(keys.filter(k => rkFirst[k.key]).map(box).join(''));
    const rest = keys.filter(k => !rkFirst[k.key]).map(box).join('');
    return rest && fold(g, `<div class="rk-grid">${rest}</div>`);
  }).join('');
  const changedKeys = first.join('') ? `<details class="rk-more rk-first${changed ? ' rk-first-on' : ''}"${rkChangedOpen ? ' open' : ''} ontoggle="rkChangedOpen = this.open">
      <summary class="rk-grp">${esc(t('apps.remoteKeys.changed', 'Changed'))}${changed ? ` <span class="rk-first-count">${changed}</span>` : ''}</summary>
      <div class="rk-grid" id="apps-rk-changed">${first.join('')}</div></details>` : '';
  const more = away.length ? `<details class="rk-more"${rkMoreOpen ? ' open' : ''} ontoggle="rkMoreOpen = this.open">
      <summary class="rk-grp">${esc(t('apps.remoteKeys.elsewhere', 'Buttons on remotes sold elsewhere ({n})', { n: away.length }))}</summary>
      <div class="rk-grid">${away.map(box).join('')}</div></details>` : '';
  // The settings of the Brightness keys, in a section of their own that shows once a key is set to one.
  let stepRow = '';
  if (allKeys.some(k => k.id === 'action:brightnessUp' || k.id === 'action:brightnessDown')) {
    const sizes = [5, 10, 15, 20, 25];
    if (sizes.indexOf(rk.brightnessStep) === -1) sizes.push(rk.brightnessStep);
    sizes.sort((a, b) => a - b);
    stepRow = `<div class="prot-row">
      <div class="prot-main"><div class="prot-title"><label for="apps-rk-step">${esc(t('apps.remoteKeys.step', 'Brightness step'))}</label></div>
        <div class="prot-desc">${esc(t('apps.remoteKeys.stepDesc', 'How many points one press of a Brightness up or Brightness down key moves the picture, out of 100.'))}</div></div>
      <div class="prot-status"><select id="apps-rk-step" class="pill-sel" ${rkWritable ? '' : 'disabled'} onchange="rkSetBrightnessStep(this.value)">
        ${sizes.map(n => `<option value="${n}"${n === rk.brightnessStep ? ' selected' : ''}>${n}</option>`).join('')}
      </select></div></div>`;
  }
  // How the level bar a Brightness key shows looks, where the filter and the bar's app can show it.
  let barStyleRow = '';
  if (stepRow && rk.brightnessBar) {
    barStyleRow = `<div class="prot-row">
      <div class="prot-main"><div class="prot-title"><label for="apps-rk-bar-style">${esc(t('apps.remoteKeys.barStyle', 'Level bar style'))}</label></div>
        <div class="prot-desc">${esc(t('apps.remoteKeys.barStyleDesc', 'How the bar that a Brightness key shows looks: laid out like the TV\'s volume bar, a horizontal bar low on the screen, the same bar vertical at the right edge, or no bar.'))}</div></div>
      <div class="prot-status"><select id="apps-rk-bar-style" class="pill-sel" ${rkWritable ? '' : 'disabled'} onchange="rkSetBrightnessBarStyle(this.value)">
        ${[['lg', t('apps.remoteKeys.barStyleLg', 'LG style')], ['horizontal', t('apps.remoteKeys.barStyleHorizontal', 'Horizontal')],
           ['vertical', t('apps.remoteKeys.barStyleVertical', 'Vertical')], ['none', t('apps.remoteKeys.barStyleNone', 'No bar')]]
          .map(o => `<option value="${o[0]}"${o[0] === (rk.brightnessBarStyle || 'lg') ? ' selected' : ''}>${esc(o[1])}</option>`).join('')}
      </select></div></div>`;
  }
  const brightness = stepRow ? `<div class="rk-grp">${esc(t('apps.remoteKeys.brightnessSection', 'Brightness key settings'))}</div><div class="prot-table">${stepRow}${barStyleRow}</div>` : '';
  // The outputs a Sound output key goes through, once a key is set to one.
  const sound = !rk || !rk.soundOutputs ? '' : `<div class="rk-grp">${esc(t('apps.remoteKeys.soundSection', 'Sound output key settings'))}</div><div class="prot-table"><div class="prot-row rk-sound">
      <div class="prot-main"><div class="prot-title">${esc(t('apps.remoteKeys.soundOutputs', 'Outputs to use'))}</div>
        <div class="prot-desc">${esc(t('apps.remoteKeys.soundDesc', 'Each press moves the sound to the next one ticked. Leave out any with nothing connected.'))}</div></div>
      <div class="ss-pool-box">${rk.soundOutputs.map(o => `<label class="ss-pool-item${rkWritable ? '' : ' dis'}">
        <input type="checkbox" value="${esc(o.id)}" ${o.on ? 'checked' : ''} ${rkWritable ? '' : 'disabled'} onchange="rkSaveSoundOutputs(this)">
        <span class="ss-pool-name">${esc(o.title)}</span></label>`).join('')}</div></div></div>`;
  // otherRemotes keys are always left out of the groups above. With Display only buttons for
  // your remote on (mode 'auto'), they are dead on the remote in use and left off the page
  // entirely; off (mode 'all'), they come back under Buttons on other remotes (and Buttons on
  // remotes sold elsewhere for other countries' keys), in case another remote has them.
  const other = otherRemotes.length && !folded ? `<details class="rk-more"${rkOtherOpen ? ' open' : ''} ontoggle="rkOtherOpen = this.open">
      <summary class="rk-grp">${esc(t('apps.remoteKeys.otherRemotes', 'Buttons on other remotes ({n})', { n: otherRemotes.length }))}</summary>
      <div class="rk-grid">${otherRemotes.map(box).join('')}</div></details>` : '';
  // A USB keyboard's F-keys, offered where the TV's key filters can take them (webOS 4 to 10).
  // Folded unless one is set; opened or closed by hand, it stays so.
  const fChanged = fkeys.filter(rkSet).length;
  const fOpen = rkFKeysOpen === null ? fChanged > 0 : rkFKeysOpen;
  const keyboard = fkeys.length ? `<details class="rk-more" id="apps-rk-fkeys"${fOpen ? ' open' : ''} ontoggle="rkFKeysOpen = this.open">
      <summary class="rk-grp">${esc(t('apps.remoteKeys.fkeys', 'Keyboard keys (F1 to F12)'))}</summary>
      <p class="sub">${esc(t('apps.remoteKeys.fkeysDesc', 'Remap F1 to F12 on a USB keyboard plugged into the TV. Hold Fn if your top row defaults to media keys.'))}</p>
      <div class="rk-grid">${fkeys.map(box).join('')}</div></details>` : '';
  // webOS 11 tells a hold apart on these alone.
  const holdNote = rk && rk.native && qa && questionHeld
    ? `<p class="sub rk-pad-desc">${esc(t('apps.remoteKeys.holdSome', 'On this TV, only the number keys and the ? button can be set to do something when held.'))}</p>` : '';
  // webOS 2 passes the Magic Remote's buttons through Glasshouse, and no other remote's.
  const magicNote = rk && rk.magicOnly
    ? `<p class="sub rk-pad-desc">${esc(t('apps.remoteKeys.magicOnly', 'Only the Magic Remote\u2019s buttons can be changed on this TV. Glasshouse must be running for them to work. Three quick Home presses give every button back to LG for 30 seconds.'))}</p>` : '';
  // Preserve the editor and its status across redraws of the button list.
  const editor = q('rk-adjust-more');
  if (list.contains(editor)) list.after(editor);
  list.innerHTML = '<div class="rk-layout"><div class="rk-stack">' +
    magicNote + holdNote + changedKeys + groups + more + other + keyboard + '</div></div>' + brightness + sound;
  renderRemoteMap();
  if (adjusting) q('rk-inspector').after(editor);
  rkDirty = false;
  if (rkOpen) {
    const tile = rkPickerTile(list, rkOpen);
    rkOpen = null;
    if (tile) toggleRemoteKey(tile);
  }
}

// Opens a key's picker as a full row after the tile's own row, so the tiles
// around it keep their places; the arrow points up at the tile.
function toggleRemoteKey(tile) {
  const list = q('apps-rk-list');
  const was = rkOpen;
  const fromMap = !!(tile && tile.dataset.mapKey);
  const tileKey = tile && (tile.dataset.mapKey || tile.dataset.key);
  closeRemoteKeyPicker();
  if (!list || !tileKey || (was === tileKey && fromMap === rkFromMap)) return;
  rkFromMap = fromMap;
  tile = rkPickerTile(list, tileKey);
  if (!tile) return;
  const held = /^hold:(\d)$/.exec(tileKey);
  const own = /^held:(\w+)$/.exec(tileKey);
  const from = held ? qaData : rkData;
  const k = from && from.keys.find(x => held ? x.key === Number(held[1]) : x.key === (own ? own[1] : tileKey));
  if (!k) return;
  rkOpen = tileKey;
  tile.classList.add('rk-open');
  tile.setAttribute('aria-expanded', 'true');
  // A button's press and hold share a cell of the grid.
  const cell = tile.closest('.rk-box') || tile;
  const grid = cell.parentElement;
  const tiles = Array.from(grid.children);
  const cols = rkColumns(grid);
  rkCols = cols;
  const i = tiles.indexOf(cell);
  const after = tiles[Math.min(tiles.length - 1, (Math.floor(i / cols) + 1) * cols - 1)];
  const label = held ? rkHoldLabel(k.key) : own ? rkHoldLabel(rkTitle(k))
    : k.key === 'multikeyhold' ? rkTitle(k) : rkPressLabel(rkTitle(k));
  const pick = document.createElement('div');
  pick.className = 'rk-pick';
  pick.setAttribute('role', 'group');
  pick.setAttribute('aria-label', label);
  const find = t('apps.remoteKeys.find', 'Search what it can do');
  pick.innerHTML = `<div class="rk-pick-head"><span translate="no">${esc(label)}</span>
      <button type="button" class="rk-close" onclick="closeRemoteKeyPicker(true)">${esc(t('apps.remoteKeys.close', 'Close'))}</button></div>
    ${held ? rkHoldChoices(k) : rkKeyChoices(k, !!own)}
    <div class="sub rk-no-match" role="status" hidden>${esc(t('home.tv.nothing', 'Nothing matches.'))}</div>`;
  if (pick.querySelector('.rk-sec')) {
    pick.querySelector('.rk-pick-head').insertAdjacentHTML('afterend', `<input type="search" class="apps-filter-in rk-find" placeholder="${esc(find)}" aria-label="${esc(find)}"
      maxlength="60" autocomplete="off" oninput="rkFilterChoices(this)">`);
  }
  if (fromMap) {
    grid.after(pick);
    const cap = q('rk-handset').querySelector('[aria-pressed=true]');
    if (cap && cap.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cap.animate([{transform:'scale(1)'},{transform:'scale(.91)'},{transform:'scale(1)'}], {
        duration:held || own || tileKey === 'multikeyhold' ? 620 : 200
      });
    }
    if (pick.getBoundingClientRect().top > window.innerHeight - 200) {
      grid.scrollIntoView({block:'start'});
    }
  } else after.after(pick);
  rkAimArrow(tile, pick);
  const on = pick.querySelector('.rk-opt.on') || pick.querySelector('.rk-opt');
  if (on) on.focus({ preventScroll: true });
}

// One group of choices in the picker, left out where it has none.
function rkSection(title, html) {
  return html ? `<div class="rk-sec"><div class="rk-sub">${esc(title)}</div>${html}</div>` : '';
}
function rkOptLabel(text) { return `<span class="rk-opt-label" translate="no">${esc(text)}</span>`; }

// Leaves the choices whose name, or whose group's name, has what was typed.
function rkFilterChoices(input) {
  const pick = input.closest('.rk-pick');
  const term = input.value.trim().toLowerCase();
  const has = el => !!el && el.textContent.toLowerCase().includes(term);
  let shown = 0;
  pick.querySelectorAll('.rk-opts').forEach(opts => {
    const sec = opts.closest('.rk-sec');
    const whole = !term || has(sec && sec.querySelector('.rk-sub'));
    opts.querySelectorAll('.rk-opt').forEach(o => {
      o.hidden = !whole && !has(o);
      if (!o.hidden) shown++;
    });
  });
  pick.querySelectorAll('.rk-sec').forEach(sec => { sec.hidden = !sec.querySelector('.rk-opt:not([hidden])'); });
  pick.querySelector('.rk-no-match').hidden = shown > 0;
}

// What holding a number can open: LG's Quick Access takes an app or an input.
function rkHoldChoices(k) {
  // As LG has it is the choice while Glasshouse has not changed the key; None
  // and the rest only once it has, so an unchanged key shows one choice.
  const isOn = value => value === QA_LG ? !k.changed : k.changed && value === (k.id || '');
  const opt = (value, html) => `<button type="button" class="rk-opt${isOn(value) ? ' on' : ''}"
      data-value="${esc(value)}" aria-pressed="${isOn(value)}" onclick="chooseRemoteKey(this)">${html}</button>`;
  const grid = (list, kind) => list.length
    ? `<div class="rk-opts rk-opts-grid">${list.map(c => opt(c.id, `${rkChoiceIcon(c.id, kind, c.title)}${rkOptLabel(c.title)}`)).join('')}</div>` : '';
  const inputs = qaData.choices.filter(c => c.kind === 'input');
  const ghs = rkGlasshouseFirst(qaData.choices.filter(c => c.kind === 'app' && rkIsGlasshouse(c)));
  const apps = qaData.choices.filter(c => c.kind === 'app' && !rkIsGlasshouse(c));
  // A key set to something not offered here (a channel, a hidden LG app) still shows it.
  const gone = k.id && !qaData.choices.some(c => c.id === k.id)
    ? opt(k.id, `${rkChoiceIcon(k.id, qaChoiceKind(k.id, qaData.choices), k.title)}${rkOptLabel(k.title)}`) : '';
  return `<div class="rk-opts">${opt(QA_LG, esc(t('apps.remoteKeys.lg', 'Default')))}${opt('', esc(t('apps.quickAccess.reset', 'None')))}${gone}</div>
    ${rkSection(t('apps.remoteKeys.inputs', 'Inputs'), grid(inputs, 'input'))}
    ${rkSection('Glasshouse', grid(ghs, 'app'))}
    ${rkSection(t('apps.remoteKeys.apps', 'Apps'), grid(apps, 'app'))}`;
}

// What pressing a key can do or, with held, what holding it can.
function rkKeyChoices(k, held) {
  const all = rkData.choices.filter(c => (!held || !c.pressOnly) && (k.key !== 'stb' || c.id !== 'action:haVoice') && !(k.unavailableChoices || []).includes(c.id));
  const cur = held ? k.hold.id || 'lg' : k.action === 'open' ? k.id : k.action;
  const opt = (value, html, extra) => `<button type="button" class="rk-opt${value === cur ? ' on' : ''}${extra || ''}"
      data-value="${esc(value)}" aria-pressed="${value === cur}" onclick="chooseRemoteKey(this)">${html}</button>`;
  const grid = (list, kind) => list.length
    ? `<div class="rk-opts rk-opts-grid">${list.map(c => opt(c.id, `${rkChoiceIcon(c.id, kind || c.kind, c.title)}${rkOptLabel(c.title)}`)).join('')}</div>` : '';
  // webOS 11's Input key opens an app, an input or Glasshouse's input bar, by an id of limited length.
  const nativeInput = k.nativeInput === true;
  // webOS 11's Settings key opens either LG's Settings or Glasshouse Settings.
  const nativeSettings = k.nativeSettings === true;
  const fits = c => !nativeInput || c.id.length <= k.maxIdLength;
  const media = nativeSettings ? [] : all.filter(c => c.kind === 'media');
  const inputs = nativeSettings ? [] : all.filter(c => c.kind === 'input' && fits(c));
  const offered = c => c.id === 'action:iptvGuideOnly' ? k.key === 'guide' : c.kind === 'app' || (c.kind === 'action' && !k.noScreenOff) || (c.kind === 'guide' && k.homeGuide);
  const ghs = nativeSettings ? [] : rkGlasshouseFirst(all.filter(c =>
    offered(c) && rkIsGlasshouse(c) && fits(c) && !(k.noProgrammeInfo && c.id === 'action:programmeInfo')));
  const apps = nativeSettings ? [] : all.filter(c => c.kind === 'app' && !rkIsGlasshouse(c) && fits(c));
  // Installed add-ons, and each way one can be opened: an action (with a label) not on webOS 11's keys that open an app alone.
  const addons = nativeSettings ? [] : all.filter(c => c.kind === 'addon' && !(k.noAddonActions && c.label) && (!nativeInput || c.app.length <= k.maxIdLength));
  // webOS 11's Input key, Settings key, and the AI, Alexa and Home Hub buttons: Glasshouse's bar among their choices.
  const barChoice = (nativeInput || k.inputBar ? all.filter(c => c.kind === 'inputbar').map(c => opt(c.id, `${rkChoiceIcon(c.id, 'inputbar', c.title)}<span>${esc(c.title)}</span>`)).join('') : '') +
    (nativeSettings ? all.filter(c => c.kind === 'settingsbar').map(c => opt(c.id, `${rkChoiceIcon(c.id, 'settingsbar', c.title)}<span>${esc(c.title)}</span>`)).join('') : '');
  const captures = nativeSettings || k.noCapture ? [] : all.filter(c => c.kind === 'capture');
  const capture = captures.find(c => c.id === cur);
  const captureParts = capture ? capture.id.split(':') : ['capture', 'DISPLAY', '1920x1080'];
  // LG's input switcher and Screen off, beside As LG has it and Nothing.
  const switchers = nativeInput || nativeSettings ? '' : all.filter(c => c.kind === 'switcher')
    .map(c => opt(c.id, `${rkChoiceIcon(c.id, 'switcher', '')}<span>${esc(t('apps.remoteKeys.inputSwitcher', 'Input switcher'))}</span>`)).join('') +
    // On webOS 11, Screen off only on the keys whose presses the TV logs.
    (k.noScreenOff ? '' : all.filter(c => c.kind === 'action' && !rkIsGlasshouse(c)).map(c => opt(c.id, `${rkChoiceIcon(c.id, 'action', c.title)}<span>${esc(c.title)}</span>`)).join('')) +
    // webOS 11: the Guide key, where Glasshouse can change LG's key handler for it.
    // Only on a key whose presses Home Assistant receives.
    (k.homeAssistant ? all.filter(c => c.kind === 'ha').map(c => opt(c.id, `${rkChoiceIcon(c.id, 'ha', c.title)}<span>${esc(c.title)}</span>`)).join('') : '');
  // A key set to something no longer offered (an app since removed) still shows it.
  const now = held ? k.hold : k;
  const gone = (held ? now.id : k.action === 'open') && !all.some(c => c.id === now.id)
    ? opt(now.id, `${rkChoiceIcon(now.id, qaChoiceKind(now.id, all), now.opens)}${rkOptLabel(now.opens)}`) : '';
  const notes = held
    ? `<div class="pv-note">${esc(t('apps.remoteKeys.holdDelay', 'With a hold set, a short press acts when you let go, so it can feel slightly slower. Other buttons aren\u2019t affected.'))}</div>`
    : `${k.blocksApp ? `<div class="pv-note">${esc(t('apps.remoteKeys.blocksAlexa', 'Setting this key stops Alexa from opening until it is set back to Default. Amazon still shows that Alexa is loading for a few seconds.'))}</div>` : ''}
    ${k.observedColor ? `<div class="pv-note">${esc(t('apps.remoteKeys.observedColor', 'Glasshouse must be running for this shortcut. The key may still perform its original action in the current app.'))}</div>` : ''}
    ${k.replacesVoice ? `<div class="pv-note">${esc(t('apps.remoteKeys.replacesVoice', 'Set to anything else, this button no longer starts voice control. Default brings it back.'))}</div>` : ''}
    ${k.homeGuide ? `<div class="pv-note">${esc(t('apps.remoteKeys.guideNative', 'On this TV the Guide key needs a change to LG’s key handler. Setting it restarts the TV’s screen once, and again each time the TV starts.'))}</div>` : ''}
    ${k.guideInputs ? `<div class="pv-note">${esc(k.guideInputs === 'iptv'
      ? t('apps.remoteKeys.guideInputsIptv', 'While Live TV or an HDMI input is on screen, the TV opens its own guide instead, unless this key opens the Glasshouse IPTV guide.')
      : t('apps.remoteKeys.guideInputs', 'While Live TV or an HDMI input is on screen, the TV opens its own guide instead.'))}</div>` : ''}
    ${k.nativeInput ? `<div class="pv-note">${esc(t('apps.remoteKeys.inputNative', 'On this TV the Input key needs a change to LG’s key handler. Setting it, or setting it back to LG’s list, restarts the TV’s screen once, and the change is made again each time the TV starts.'))}</div>` : ''}
    ${k.nativeSettings ? `<div class="pv-note">${esc(t('apps.remoteKeys.settingsNative', 'On this TV the Settings key needs a change to LG’s key handler. Setting it, or setting it back to LG’s Settings, restarts the TV’s screen once, and the change is made again each time the TV starts.'))}</div>` : ''}
    ${k.channelNative ? `<div class="pv-note">${esc(t('apps.remoteKeys.channelNative', 'On this TV the channel keys need a change to LG’s key handler. Setting one, or setting one back to Default, restarts the TV’s screen once, and the change is made again each time the TV starts. While set, the key no longer changes the channel.'))}</div>` : ''}
    ${k.observedChannel ? `<div class="pv-note">${esc(t('apps.remoteKeys.observedChannel', 'Glasshouse must be running for this shortcut. The key may still change the channel.'))}</div>` : ''}
    ${k.numberKey ? `<div class="pv-note">${esc(t('apps.remoteKeys.numberKey', 'Set to anything else, this key no longer types its number, in Live TV or a PIN, and holding it no longer opens what Quick Access sets for it. Default brings both back.'))}</div>` : ''}
    ${k.turnsOffVoice ? `<div class="pv-note">${esc(t('apps.remoteKeys.turnsOffVoice', 'Setting this key switches off LG\'s voice assistant, so voice search, the AI assistant and the microphone stop working until it is set back to Default.'))}</div>` : ''}`;
  return `${notes}
    <div class="rk-opts">${opt('lg', esc(held ? rkNoHold(k) : t('apps.remoteKeys.lg', 'Default')))}${held || k.noNothing ? '' : opt('nothing', `<span aria-hidden="true">⦸</span> ${esc(t('apps.remoteKeys.nothing', 'Nothing'))}`)}${switchers}${barChoice}${gone}</div>
    ${rkSection(t('apps.remoteKeys.inputs', 'Inputs'), grid(inputs, 'input'))}
    ${rkSection('Glasshouse', grid(ghs))}
    ${rkSection(t('apps.remoteKeys.apps', 'Apps'), grid(apps, 'app'))}
    ${rkSection(t('apps.remoteKeys.addons', 'Add-ons'), grid(addons.map(c => ({ ...c, title: rkAddonTitle(c) })), 'addon'))}
    ${rkSection(t('apps.remoteKeys.buttons', 'Buttons'), grid(media, 'media'))}
    ${rkSection(t('apps.remoteKeys.screenshots', 'Screenshots'), captures.length ? `<div class="rk-capture-groups">
    <div class="rk-opts" role="group" aria-label="${esc(t('tools.screenshots.method', 'Capture'))}">
      ${opt('capture:DISPLAY:' + captureParts[2], esc(t('tools.screenshots.display', 'Full screen')))}
      ${opt('capture:VIDEO:' + captureParts[2], esc(t('tools.screenshots.video', 'Video only')))}
      ${opt('capture:GRAPHIC:' + captureParts[2], esc(t('tools.screenshots.graphic', 'Graphics only')))}
    </div>
    <div class="rk-opts" role="group" aria-label="${esc(t('tools.screenshots.resolution', 'Resolution'))}">
      ${['3840x2160', '1920x1080', '960x540'].map(size => opt('capture:' + captureParts[1] + ':' + size, size.replace('x', '×'))).join('')}
    </div>
    </div>` : '')}`;
}

function rkColumns(grid) {
  return Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length);
}

// The arrow sits under the middle of the chosen tile.
function rkAimArrow(tile, pick) {
  const g = pick.parentElement.getBoundingClientRect(), r = tile.getBoundingClientRect();
  pick.style.setProperty('--rk-arrow', Math.round(r.left - g.left + r.width / 2) + 'px');
}

function closeRemoteKeyPicker(refocus, flush) {
  const list = q('apps-rk-list');
  const closedKey = rkOpen;
  const pick = list && list.querySelector('.rk-pick');
  if (pick) pick.remove();
  const tile = list && closedKey ? rkPickerTile(list, closedKey) : null;
  const shouldFlush = flush !== false && rkDirty && appsData;
  if (tile) {
    tile.classList.remove('rk-open');
    tile.setAttribute('aria-expanded', 'false');
    if (refocus && !shouldFlush) tile.focus();
  }
  rkOpen = null;
  if (shouldFlush) {
    rkDirty = false;
    renderRemoteKeys(appsData);
    if (refocus && closedKey && list) {
      const fresh = rkPickerTile(list, closedKey);
      if (fresh) fresh.focus();
    }
  }
}

async function fetchRemoteKeys() {
  try {
    const r = await fetch(api('/api/remotekeys'), { cache: 'no-store' });
    if (!r.ok) return null;
    const rk = await r.json();
    return rk && rk.ok ? rk : null;
  } catch (e) {
    return null;
  }
}

async function refreshRemoteKeys() {
  if (!appsData) return loadApps();
  const rk = await fetchRemoteKeys();
  if (!rk) return loadApps();
  appsData.remoteKeys = rk.supported ? rk : null;
  renderRemoteKeys(appsData);
  showRemoteTab();
}

async function chooseRemoteKey(btn) {
  const key = rkOpen;
  if (!key) return;
  const v = btn.dataset.value;
  const held = /^hold:(\d)$/.exec(key);
  const own = /^held:(\w+)$/.exec(key);
  const body = held ? (v === QA_LG ? { key: Number(held[1]), lg: true } : { key: Number(held[1]), id: v })
    : own ? (v === 'lg' ? { key: own[1], action: v, hold: true } : { key: own[1], action: 'open', id: v, hold: true })
    : v === 'lg' || v === 'nothing' ? { key, action: v } : { key, action: 'open', id: v };
  document.querySelectorAll('#apps-rk-list .rk-pick .rk-opt').forEach(b => { b.disabled = true; });
  btn.classList.add('busy');
  let error = null;
  try {
    const res = await fetch(api(held ? '/api/quickaccess' : '/api/remotekeys'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const r = await res.json();
    if (!r || !r.ok) error = (r && r.error) || t('common.unknownError', 'unknown error');
  } catch (e) {
    error = e.message;
  }
  const rk = appsData && !held ? await fetchRemoteKeys() : null;
  if (rkOpen === key) {
    // Skip flushing the pre-change appsData when fresh keys are about to render.
    if (rk && appsData) rkDirty = false;
    closeRemoteKeyPicker(false, !(rk && appsData));
  }
  if (error) alert(t('apps.remoteKeys.failed', 'Could not change it: {error}', { error }));
  // The Home Assistant tab's Voice switch follows a key set to it, or set away from it, here.
  if (!held && typeof loadHaVoice === 'function') loadHaVoice();
  if (rk && appsData) {
    appsData.remoteKeys = rk.supported ? rk : null;
    renderRemoteKeys(appsData);
    showRemoteTab();
    if (!rkOpen) {
      const list = q('apps-rk-list');
      const fresh = list && rkPickerTile(list, key);
      if (fresh) fresh.focus();
    }
  } else {
    await loadApps();
  }
}

function rkSetBrightnessStep(value) {
  return rkSetOption({ brightnessStep: Number(value) });
}

async function rkSetOption(body) {
  let error = null;
  try {
    const res = await fetch(api('/api/remotekeys'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const r = await res.json();
    if (!r || !r.ok) error = (r && r.error) || t('common.unknownError', 'unknown error');
  } catch (e) {
    error = e.message;
  }
  if (error) alert(t('apps.remoteKeys.failed', 'Could not change it: {error}', { error }));
  if (error && body.numberPad) return loadApps();
  await refreshRemoteKeys();
}

function rkSaveSoundOutputs(el) {
  const ticks = Array.from(el.closest('.ss-pool-box').querySelectorAll('input:checked'));
  return rkSetOption({ soundOutputs: ticks.map(i => i.value) });
}

async function rkSetBrightnessBarStyle(value) {
  let error = null;
  try {
    const res = await fetch(api('/api/remotekeys'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brightnessBarStyle: value })
    });
    const r = await res.json();
    if (!r || !r.ok) error = (r && r.error) || t('common.unknownError', 'unknown error');
  } catch (e) {
    error = e.message;
  }
  if (error) alert(t('apps.remoteKeys.failed', 'Could not change it: {error}', { error }));
  await refreshRemoteKeys();
}

// Every button as LG has it, pressed and held.
async function resetRemoteKeys(btn) {
  if (!confirm(t('apps.remoteKeys.resetConfirm', 'Put every button on the remote back to Default, both pressed and held?'))) return;
  btn.disabled = true;
  btn.classList.add('busy');
  let error = null;
  const paths = [];
  if (rkData && rkData.keys.some(k => k.action !== 'lg')) paths.push('/api/remotekeys');
  if (qaData && qaData.keys.some(k => k.changed)) paths.push('/api/quickaccess');
  for (const path of paths) {
    try {
      const res = await fetch(api(path), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset: true })
      });
      const r = await res.json();
      if (!r || !r.ok) error = (r && r.error) || t('common.unknownError', 'unknown error');
    } catch (e) {
      error = e.message;
    }
  }
  btn.classList.remove('busy');
  closeRemoteKeyPicker(false, false);
  rkStartOver();
  if (error) alert(t('apps.remoteKeys.failed', 'Could not change it: {error}', { error }));
  if (typeof loadHaVoice === 'function') loadHaVoice();
  await loadApps();
}

function toggleRemoteOnly() {
  const rs = rkData && rkData.remotes;
  if (!rs) return;
  rkSetRemotes(rs.mode === 'all');
}

// checked: fold to the remote(s) detected ('auto'); unchecked: every button ('all').
async function rkSetRemotes(checked) {
  const btn = q('btn_remote_only');
  if (btn) btn.disabled = true;
  let error = null;
  try {
    const res = await fetch(api('/api/remotekeys'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ remotes: { mode: checked ? 'auto' : 'all' } })
    });
    const r = await res.json();
    if (!r || !r.ok) error = (r && r.error) || t('common.unknownError', 'unknown error');
  } catch (e) {
    error = e.message;
  }
  if (error) alert(t('apps.remoteKeys.failed', 'Could not change it: {error}', { error }));
  await refreshRemoteKeys();
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && rkOpen) closeRemoteKeyPicker(true);
});
// A phone's address bar showing or hiding is a resize too, so the picker stays
// open: it moves only when the columns change, and its arrow follows the tile.
window.addEventListener('resize', () => {
  if (!rkOpen) return;
  const list = q('apps-rk-list');
  const tile = list && rkPickerTile(list, rkOpen);
  const pick = list && list.querySelector('.rk-pick');
  if (!tile || !pick) return;
  if (rkColumns((tile.closest('.rk-box') || tile).parentElement) === rkCols) return rkAimArrow(tile, pick);
  const key = rkOpen;
  closeRemoteKeyPicker(false);
  toggleRemoteKey(rkPickerTile(list, key));
});

// System apps hidden from LG's Home screen, and from Glasshouse Home, on the
// Home tab (lgHomeOptions in lib/routes.js).
function renderSystemTiles(d) {
  const appCount = n => n === 1 ? t('apps.count.one', '1 app') : t('apps.count', '{n} apps', { n });
  const tileHidingEnabled = !!d.tileHidingEnabled;
  const tilesDisc = q('disc-system-tiles');
  const tilesList = q('apps-tiles-list');
  const hiddenCount = q('apps-hidden-count');
  const tilesSummary = q('apps-tiles-summary');
  const warningBox = q('tile-hiding-warning');
  const btnOff = q('tile-hiding-off');
  const btnOn = q('tile-hiding-on');
  const tiles = d.systemTiles || [];
  // A tile with a hide or unhide on its way counts as it will be.
  const willHide = tile => tilePending.hasOwnProperty(tile.id) ? tilePending[tile.id] : !!tile.hidden;
  const numHidden = tiles.filter(willHide).length;

  if (tilesDisc) {
    tilesDisc.hidden = d.tileHidingAvailable === false;
  }

  if (btnOff && btnOn) {
    btnOff.classList.toggle('on', !tileHidingEnabled);
    btnOn.classList.toggle('on', tileHidingEnabled);
    btnOff.disabled = !d.writable;
    btnOn.disabled = !d.writable || (!!d.tileHidingHeld && !tileHidingEnabled);
  }
  // Only where the TV has no nudge: there each cold boot restarts sam to hide
  // the tiles again, which is what blanks the screen for a moment.
  if (warningBox) {
    warningBox.hidden = !tileHidingEnabled || !!d.tileHidingHeld || d.tileHidingNudge === true;
  }
  q('tile-hiding-held').hidden = !d.tileHidingHeld;
  q('tile-hiding-overridden').hidden = !d.tileHidingOverridden;

  if (hiddenCount) {
    if (!tileHidingEnabled) {
      hiddenCount.style.display = 'none';
    } else {
      hiddenCount.style.display = '';
      hiddenCount.textContent = numHidden > 0
        ? t('apps.tiles.hiddenOf', '{hidden} hidden of {n} apps', { hidden: numHidden, n: tiles.length })
        : t('apps.tiles.allVisible', 'All {n} apps visible', { n: tiles.length });
    }
  }

  if (tilesSummary) {
    if (!tileHidingEnabled) {
      tilesSummary.textContent = t('common.off', 'Off');
    } else {
      tilesSummary.textContent = numHidden > 0 ? t('apps.tiles.hidden', '{n} hidden', { n: numHidden }) : appCount(tiles.length);
    }
  }

  if (tilesList) {
    if (!tileHidingEnabled) {
      tilesList.innerHTML = `<div class="sub" style="padding:16px 0">${esc(t('apps.tiles.stock', 'All built-in apps are visible (stock behavior). Select On (Custom) above to hide apps from the home launcher.'))}</div>`;
    } else if (tiles.length === 0) {
      tilesList.innerHTML = `<div class="sub" style="padding:16px 0">${esc(t('apps.tiles.none', 'No eligible system apps found.'))}</div>`;
    } else {
      // A tile per app, as Remote keys has: choosing one hides or shows it.
      tilesList.innerHTML = `<div class="rk-grid">${tiles.map(tile => {
        const pending = tilePending.hasOwnProperty(tile.id);
        const isHidden = willHide(tile);
        const state = pending ? (isHidden ? t('apps.tile.hiding', 'Hiding\u2026') : t('apps.tile.restoring', 'Restoring\u2026'))
          : isHidden ? t('apps.tile.hidden', 'Hidden') : t('apps.tile.shown', 'Shown');
        const name = tile.title || tile.id;
        return `<button type="button" class="rk-key sys-tile${isHidden ? ' sys-hidden sys-changed' : ''}" aria-pressed="${isHidden}"
            aria-label="${esc(name + ': ' + state)}" ${!d.writable || pending ? 'disabled' : ''}
            onclick="toggleTileVisibility('${jsq(tile.id)}', ${!isHidden})">
          <span class="rk-does">${rkIcon(tile.id)}<span translate="no">${esc(name)}</span></span>
          <span class="rk-name">${esc(state)}</span>
        </button>`;
      }).join('')}</div>`;
    }
  }
}

// Apps LG keeps loaded in the background (#624).
// Parts of LG's Home screen, and inputs as tiles on it (lib/homescreen.js).
function renderHomeScreen(d) {
  const disc = q('disc-homescreen');
  const hs = d.homeScreen;
  if (!disc) return;
  disc.hidden = !hs;
  if (!hs) return;
  // On webOS 10 the feature is experimental: shown, but off until switched on.
  const exp = hs.experimental;
  const usable = !!d.writable && (!exp || exp.allowed);
  const expBox = q('apps-home-exp');
  if (expBox) {
    expBox.hidden = !exp;
    if (exp) {
      updateToggle('btn-home-allow', {
        cls: exp.allowed ? 'good' : 'idle',
        label: exp.allowed ? t('common.on', 'On') : t('common.off', 'Off'),
        on: exp.allowed,
        disabled: !d.writable
      });
    }
  }
  const hidden = hs.parts.filter(p => !p.shown).length;
  const summary = q('apps-home-summary');
  if (summary) {
    summary.textContent = hidden
      ? t('apps.home.hiddenOf', '{n} of {total} hidden', { n: hidden, total: hs.parts.length })
      : hs.banner && hs.banner.choice !== 'lg' ? t('apps.home.bannerChanged', 'Banner picture changed')
      : t('apps.home.asLg', 'As LG has it');
  }
  const parts = q('apps-home-parts');
  if (parts) {
    parts.innerHTML = hs.parts.map(p => `<div class="prot-row">
      <div class="prot-main">
        <div class="prot-title">${esc(p.title)}</div>
        <div class="prot-desc">${esc(p.desc)}</div>
      </div>
      <div class="prot-status">
        ${renderToggle({
          id: 'btn-home-' + esc(p.id),
          cls: p.shown ? 'good' : 'idle',
          label: p.shown ? t('apps.home.shown', 'Shown') : t('apps.home.hidden', 'Hidden'),
          disabled: !usable,
          onclick: "setHomePart('" + esc(p.id) + "', " + (!p.shown) + ")"
        })}
      </div>
    </div>`).join('');
  }
  renderHomeBanner(hs.banner, usable);
  const inputs = q('apps-home-inputs');
  const inputsHead = q('apps-home-inputs-h');
  const showInputs = !!(hs.inputs && hs.inputs.length);
  if (inputsHead) inputsHead.hidden = !showInputs;
  if (inputs) {
    inputs.hidden = !showInputs;
    // A tile per input, as for the system apps: choosing one adds or removes it.
    inputs.innerHTML = showInputs ? `<div class="rk-grid">${hs.inputs.map(i => toggleTile({
      id: 'btn-home-' + i.id,
      appId: 'com.webos.app.' + i.id,
      name: i.title,
      state: i.onHome ? t('apps.home.onHome', 'On Home') : t('apps.home.notOnHome', 'Not on Home'),
      dim: !i.onHome,
      changed: false,
      disabled: !usable,
      onclick: "setHomeInput('" + jsq(i.id) + "', " + (!i.onHome) + ")"
    })).join('')}</div>` : '';
  }
  const restore = q('btn-home-restore');
  if (restore) {
    restore.disabled = !usable;
    restore.textContent = t('apps.home.restore', 'Put back LG’s Home screen');
  }
}

/*
 * A tile that switches one thing on or off: the app's icon and name, and its
 * state beneath, dimmed while off. The state is orange where it is a change
 * from LG's own setting. For the inputs on Home and the apps kept ready, as
 * for the system apps.
 */
function toggleTile(o) {
  return `<button type="button" class="rk-key sys-tile${o.dim ? ' sys-hidden' : ''}${o.changed ? ' sys-changed' : ''}" id="${esc(o.id)}"
      aria-pressed="${!o.dim}" aria-label="${esc(o.name + ': ' + o.state)}" ${o.disabled ? 'disabled' : ''}
      onclick="${o.onclick}">
    <span class="rk-does">${o.noIcon ? '<span class="rk-ico" aria-hidden="true"></span>' : rkIcon(o.appId)}<span translate="no">${esc(o.name)}</span></span>
    ${o.note ? `<span class="qa-note">${esc(o.note)}</span>` : ''}
    <span class="rk-name">${esc(o.state)}</span>
  </button>`;
}

// While a change is on its way: a tile says so in its state line, a plain
// button in its label.
function markBusy(btn) {
  if (!btn) return;
  btn.disabled = true;
  btn.classList.add('busy');
  const state = btn.querySelector('.rk-name');
  (state || btn).textContent = t('apps.service.updating', 'Updating\u2026');
}

async function postHomeScreen(btnId, body) {
  const btn = q(btnId);
  markBusy(btn);
  let error = null;
  try {
    const res = await fetch(api('/api/homescreen'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const r = await res.json();
    if (!r || !r.ok) error = (r && r.error) || t('common.unknownError', 'unknown error');
  } catch (e) {
    error = e.message;
  } finally {
    if (btn) btn.classList.remove('busy');
  }
  if (error) alert(t('apps.home.failed', 'Could not change the Home screen: {error}', { error }));
  loadHome();
}

// The banner's picture on webOS 10: LG's, black, or the owner's own, uploaded.
let homeBannerSize = null;
let homeBannerUploading = false;
function renderHomeBanner(banner, usable) {
  const box = q('apps-home-banner');
  if (!box) return;
  box.hidden = !banner;
  if (!banner) return;
  homeBannerSize = { width: banner.width, height: banner.height, shapes: banner.shapes || [] };
  const label = { lg: t('apps.home.banner.lg', 'LG’s'), black: t('apps.home.banner.black', 'Black'),
    own: banner.own ? t('apps.home.banner.own', 'Your own') : t('apps.home.banner.upload', 'Your own…') };
  q('apps-home-banner-choice').innerHTML = ['lg', 'black', 'own'].map(name =>
    `<button type="button" id="btn-home-banner-${name}" class="${name === banner.choice ? 'on' : ''}${name === 'own' && homeBannerUploading ? ' busy' : ''}"
      ${!usable || homeBannerUploading ? 'disabled' : ''} aria-pressed="${name === banner.choice}"
      onclick="setHomeBanner('${name}', ${banner.own})">${esc(label[name])}</button>`).join('') +
    (banner.own ? `<button type="button" id="btn-home-banner-replace" ${!usable || homeBannerUploading ? 'disabled' : ''}
      onclick="chooseHomeBanner()">${esc(t('apps.home.banner.replace', 'Upload another…'))}</button>` : '');
}

function setHomeBanner(choice, haveOwn) {
  q('apps-home-banner-note').textContent = '';
  if (choice === 'own' && !haveOwn) return chooseHomeBanner();
  return postHomeScreen('btn-home-banner-' + choice, { banner: choice });
}

function chooseHomeBanner() {
  const input = q('home-banner-file');
  input.value = '';
  input.click();
}

function homeBannerPicked(input) {
  if (input.files[0]) uploadHomeBanner(input.files[0]);
}

// The home app fits the picture to the banner's height, so one crop fills only
// one of the banner's shapes. Cropped to each and sent as JPEGs of up to 3840
// across, the layout's own width (the server refuses larger), the shape the
// banner has now first, which the server shows.
function cropHomeBanner(img, shape) {
  const [width, height] = shape.split('x').map(Number);
  const aspect = width / height;
  let sw = img.naturalWidth, sh = Math.round(sw / aspect);
  if (sh > img.naturalHeight) { sh = img.naturalHeight; sw = Math.round(sh * aspect); }
  const outW = Math.min(3840, sw), outH = Math.max(1, Math.round(outW / aspect));
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, outW, outH);
  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88));
}

async function uploadHomeBanner(file) {
  const note = q('apps-home-banner-note');
  const size = homeBannerSize || { width: 3492, height: 900, shapes: [] };
  const now = size.width + 'x' + size.height;
  const shapes = [now].concat(size.shapes.filter(s => s !== now));
  homeBannerUploading = true;
  note.textContent = t('apps.home.banner.uploading', 'Uploading the picture. The Home screen starts again with it.');
  let url;
  try {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 25 * 1024 * 1024) {
      throw new Error(t('home.wall.chooseImage', 'Choose a JPEG, PNG or WebP image up to 25 MB.'));
    }
    url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error(t('home.wall.unreadable', 'The image could not be opened.')));
      img.src = url;
    });
    for (const shape of shapes) {
      const blob = await cropHomeBanner(img, shape);
      if (!blob || blob.size > 5 * 1024 * 1024) throw new Error(t('home.wall.tooLarge', 'The prepared image is too large. Choose a smaller image.'));
      const res = await fetch(api('/api/homescreen/banner?shape=' + shape), { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
      const r = await res.json();
      if (!res.ok || !r.ok) throw new Error(r.error || t('home.wall.uploadFailed', 'The image could not be uploaded.'));
    }
    note.textContent = '';
  } catch (e) { note.textContent = e.message; }
  finally {
    if (url) URL.revokeObjectURL(url);
    homeBannerUploading = false;
    loadHome();
  }
}

function setHomePart(id, shown) { return postHomeScreen('btn-home-' + id, { part: id, shown }); }
function setHomeInput(id, onHome) { return postHomeScreen('btn-home-' + id, { input: id, onHome }); }
function restoreHome() { return postHomeScreen('btn-home-restore', { restore: true }); }

// The experimental switch, from the Apps tab or Server -> Advanced.
async function toggleHomeLayoutAllowed(btnId) {
  const b = q(btnId);
  const turnOn = !(b && b.dataset.on);
  if (turnOn && !confirm(t('apps.home.exp.confirm', 'Switch on Home screen layout?\n\nOn webOS 10 and 11 Glasshouse lays its own Home screen layout over LG’s each time the TV starts, so LG’s can show for a moment first, and it has been tried on only a few TVs. Put back LG’s Home screen, or switching this off, undoes it.'))) return;
  await postHomeScreen(btnId, { allow: turnOn });
  if (typeof loadUpdate === 'function') loadUpdate();
}

function renderBackgroundServices(d) {
  const svcsList = q('apps-services-list');
  const svcsDisc = q('disc-system-services');
  const svcsSummary = q('apps-services-summary');
  const svcs = d.services || [];
  if (!svcsDisc) return;
  if (!svcs.length) { svcsDisc.hidden = true; return; }
  svcsDisc.hidden = false;
  const numDisabled = svcs.filter(s => s.disabled).length;
  if (svcsSummary) {
    svcsSummary.textContent = numDisabled > 0
      ? t('apps.services.disabledOf', '{disabled} disabled of {n}', { disabled: numDisabled, n: svcs.length })
      : svcs.length === 1 ? t('apps.services.one', '1 service') : t('apps.services.count', '{n} services', { n: svcs.length });
  }
  if (!svcsList) return;
  svcsList.innerHTML = svcs.map(svc => {
    const id = esc(svc.id);
    const title = esc(svc.title);
    const badge = esc(svc.badge || '');
    const desc = esc(svc.desc || '');
    const unit = esc(svc.unit || '');
    const isDisabled = !!svc.disabled;
    const stillRunning = isDisabled && svc.running;
    return `<div class="prot-row">
      <div class="prot-main">
        <div class="prot-title">${title} <span class="prot-sub">&middot; ${unit}</span></div>
        <div class="prot-desc">${desc}</div>
      </div>
      <div class="prot-status">
        ${badge ? `<span class="app-badge">${badge}</span>` : ''}
        ${renderToggle({
          id: 'btn-svc-' + id,
          cls: stillRunning ? 'warn' : isDisabled ? 'idle' : 'good',
          label: stillRunning ? t('apps.service.stillRunning', 'Disabled, still running') : isDisabled ? t('apps.service.disabled', 'Disabled') : t('apps.service.active', 'Active'),
          disabled: !d.writable,
          onclick: "toggleService('" + id + "', " + (!isDisabled) + ")",
          attrs: stillRunning ? `title="${esc(t('apps.service.restarted', 'Switched off, but something on the TV has started it again.'))}"` : ''
        })}
      </div>
    </div>`;
  }).join('');
}

function renderRunningApps(d) {
  const list = q('apps-running-list');
  const summary = q('apps-running-summary');
  const actions = q('apps-running-actions');
  const closeAllBtn = q('btn-close-all-running');
  const running = d.running || [];
  const totalMb = running.reduce((sum, a) => sum + (a.mb || 0), 0);

  if (summary) {
    if (!running.length) {
      summary.textContent = t('apps.running.none', 'None running');
    } else if (running.length === 1) {
      summary.textContent = totalMb
        ? t('apps.running.summaryOneMb', '1 app · {mb} MB', { mb: totalMb })
        : t('apps.count.one', '1 app');
    } else {
      summary.textContent = totalMb
        ? t('apps.running.summaryMb', '{n} apps · {mb} MB', { n: running.length, mb: totalMb })
        : t('apps.count', '{n} apps', { n: running.length });
    }
  }

  if (actions) actions.style.display = running.length > 1 ? '' : 'none';
  if (closeAllBtn) {
    closeAllBtn.disabled = !d.writable;
    closeAllBtn.textContent = t('apps.running.closeAll', 'Close all');
  }

  if (!list) return;
  if (!running.length) {
    list.classList.remove('catalog-grid');
    list.innerHTML = `<div class="sub" style="padding:16px 0">${esc(t('apps.running.noneDesc', 'No apps are currently running in memory.'))}</div>`;
    return;
  }

  list.classList.add('catalog-grid');
  list.innerHTML = running.map(a => {
    const title = a.title || a.id;
    const monogram = esc(String(title).trim().charAt(0).toUpperCase() || '?');
    const iconUrl = api(a.iconUrl || ('/api/apps/icon?id=' + encodeURIComponent(a.id)));
    const badges = [];
    if (a.foreground) badges.push(`<span class="app-badge">${esc(t('apps.running.inFront', 'In front'))}</span>`);
    if (a.mb) badges.push(`<span class="app-badge">${esc(t('apps.running.mb', '{mb} MB', { mb: a.mb }))}</span>`);
    return `<div class="catalog-card" id="running-card-${esc(a.id)}">
      <div class="catalog-card-head">
        <span class="catalog-card-ico-wrap"><span class="catalog-card-monogram" aria-hidden="true">${monogram}</span><img class="catalog-card-ico" src="${iconUrl}" width="46" height="46" loading="lazy" alt="" onerror="this.style.display='none'"></span>
        <div class="catalog-card-main">
          <div class="catalog-card-title" title="${esc(title)}" translate="no">${esc(title)}</div>
          <div class="catalog-card-meta" translate="no">${esc(a.id)}</div>
        </div>
      </div>
      ${badges.length ? `<div class="catalog-card-badges">${badges.join('')}</div>` : ''}
      <div class="prot-status">
        <button type="button" class="pill bad" id="btn-close-app-${esc(a.id)}" onclick="closeRunningApp('${jsq(a.id)}')" ${d.writable ? '' : 'disabled'}>${esc(t('apps.running.close', 'Close'))}</button>
      </div>
    </div>`;
  }).join('');
}

async function sendCloseRunning(body, btn) {
  if (btn) {
    btn.disabled = true;
    btn.classList.add('busy');
    btn.textContent = t('apps.running.closing', 'Closing\u2026');
  }
  let error = null;
  try {
    const res = await fetch(api('/api/apps/close'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d || !d.ok) error = (d && d.error) || t('common.unknownError', 'unknown error');
  } catch (e) {
    error = e.message;
  } finally {
    if (btn) btn.classList.remove('busy');
  }
  await loadApps();
  if (error) alert(t('apps.running.closeFailed', 'Could not close app: {error}', { error }));
}

function closeRunningApp(appId) {
  return sendCloseRunning({ id: appId }, document.getElementById('btn-close-app-' + appId));
}

function closeAllRunningApps() {
  return sendCloseRunning({ all: true }, q('btn-close-all-running'));
}

function renderPreload(d) {
  const disc = q('disc-preload');
  const list = q('apps-preload-list');
  const summary = q('apps-preload-summary');
  const apps = d.preload || [];
  if (!disc) return;
  disc.hidden = !apps.length;
  if (!apps.length) return;
  const numOff = apps.filter(a => a.off).length;
  if (summary) {
    summary.textContent = numOff
      ? t('apps.preload.offOf', '{off} switched off of {n}', { off: numOff, n: apps.length })
      : apps.length === 1 ? t('apps.preload.one', '1 app') : t('apps.preload.count', '{n} apps', { n: apps.length });
  }
  if (!list) return;
  // A tile per app: choosing one switches it off or keeps it ready. Some of
  // LG's apps have no icon (Yandex Alice on a C2); the space stays, so the
  // names line up, and none is asked for.
  list.innerHTML = `<div class="rk-grid">${apps.map(a => toggleTile({
    id: 'btn-preload-' + a.id,
    appId: a.id,
    noIcon: a.noIcon,
    name: a.title,
    note: [a.memoryMb ? t('apps.preload.size', 'about {mb} MB when loaded', { mb: a.memoryMb }) : '',
      a.loaded ? t('apps.preload.loaded', 'loaded now') : ''].filter(Boolean).join(' · '),
    state: a.off ? t('apps.preload.off', 'Switched off') : t('apps.preload.kept', 'Kept ready'),
    dim: a.off,
    changed: a.off,
    disabled: !d.writable,
    onclick: "togglePreload('" + jsq(a.id) + "', " + (!a.off) + ")"
  })).join('')}</div>`;
}

async function togglePreload(appId, makeOff) {
  const btn = q('btn-preload-' + appId);
  markBusy(btn);
  let error = null;
  try {
    const res = await fetch(api('/api/preload/toggle'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: appId, off: makeOff })
    });
    const d = await res.json();
    if (d && d.ok) {
      const item = appsData && (appsData.preload || []).find(a => a.id === appId);
      if (item) item.off = makeOff;
    } else {
      error = (d && d.error) || t('common.unknownError', 'unknown error');
    }
  } catch (e) {
    error = e.message;
  } finally {
    if (btn) btn.classList.remove('busy');
  }
  if (appsData) renderPreload(appsData);
  if (error) alert(t('apps.preload.failed', 'Could not change it: {error}', { error }));
}

// LG's HDMI and Live TV apps closed while off screen (lib/inputapps.js).
function renderInputApps(d) {
  const sec = q('disc-input-apps');
  const ia = d && d.inputApps;
  if (!sec) return;
  sec.hidden = !ia;
  if (!ia) return;
  const btn = q('btn-input-apps');
  btn.textContent = ia.on ? t('common.on', 'On') : t('common.off', 'Off');
  btn.className = 'pill ' + (ia.on ? 'good' : 'idle');
  btn.setAttribute('aria-pressed', String(!!ia.on));
  btn.disabled = !d.writable;
  q('apps-input-apps-compat').innerHTML = ia.standing === 'untried' && ia.report
    ? homeCompatNote(t('apps.inputApps.untried', 'Not yet reported working on webOS {version}. If an input does not open, switch this off and restart the TV.', { version: ia.webos || '?' }), ia.report)
    : '';
}

async function toggleInputApps() {
  const ia = appsData && appsData.inputApps;
  if (!ia) return;
  q('btn-input-apps').disabled = true;
  const r = await sendCommand('closeInputApps', !ia.on);
  if (r && r.ok && r.inputApps) appsData.inputApps = r.inputApps;
  renderInputApps(appsData);
}

// DNS servers of an app's own (lib/appdns.js): a row per sandboxed app, its
// servers edited in place as a saved page's address is. appDns is null where
// the TV has no app sandboxes, and the section stays hidden.
function renderAppDns(d) {
  const disc = q('disc-appdns');
  const apps = d.appDns;
  if (!disc) return;
  disc.hidden = !apps;
  if (q('apps-sub-net')) q('apps-sub-net').hidden = !apps && !d.appVpn;
  if (typeof syncSubtabs === 'function') syncSubtabs(q('apps-subnav'));
  if (q('apps-kpi-net')) q('apps-kpi-net').hidden = !apps;
  if (!apps) {
    if (appsSubView === 'network' && !d.appVpn) setAppsSubView('installed');
    return;
  }
  const own = a => a.servers.length > 0 || !!a.doh;
  const numSet = apps.filter(own).length;
  q('apps-dns-summary').textContent = !numSet ? t('apps.dns.noneSet', 'None set')
    : numSet === 1 ? t('apps.dns.setOne', '1 app with its own') : t('apps.dns.set', '{n} apps with their own', { n: numSet });
  if (!apps.length) {
    q('apps-dns-list').innerHTML = `<div class="sub" style="padding:16px 0">${esc(t('apps.dns.noApps', 'No sandboxed app has been opened yet.'))}</div>`;
    return;
  }
  q('apps-dns-list').innerHTML = apps.map(a => {
    const id = esc(a.id);
    // A DNS-over-HTTPS address with the last failure to reach it, if any.
    const uses = a.doh ? esc(a.doh)
      : a.servers.length ? esc(a.servers.join(', ')) : esc(t('apps.dns.tvOwn', 'Using TV\'s DNS'));
    const fail = a.doh && a.dohError ? t('apps.dns.dohFailing', 'no answer: {error}', { error: a.dohError }) : '';
    const err = fail ? `<div class="err-note" role="alert">${esc(fail.charAt(0).toUpperCase() + fail.slice(1) + '.')}</div>` : '';
    return `<div class="prot-row" id="dns-${id}">
      <div class="prot-main">
        <div class="prot-title" translate="no">${esc(a.title)}</div>
        <div class="prot-desc">${uses}</div>${err}
      </div>
      <div class="prot-status page-acts">
        <button type="button" class="pill idle" onclick="editAppDns('${jsq(a.id)}')" ${d.writable ? '' : 'disabled'}>${esc(t('apps.dns.change', 'Change'))}</button>
        ${own(a) ? `<button type="button" class="pill bad" onclick="saveAppDns('${jsq(a.id)}', '')" ${d.writable ? '' : 'disabled'}>${esc(t('apps.dns.reset', 'Use the TV\'s DNS'))}</button>` : ''}
      </div>
    </div>`;
  }).join('');
}

function editAppDns(appId) {
  const a = ((appsData && appsData.appDns) || []).find(x => x.id === appId);
  const row = q('dns-' + appId);
  if (!a || !row) return;
  const jid = jsq(appId);
  row.innerHTML = `<div class="prot-main">
      <div class="prot-title" translate="no">${esc(a.title)}</div>
      <form class="toast-form page-edit" onsubmit="event.preventDefault();saveAppDns('${jid}', this.querySelector('input').value)">
        <input type="text" id="dns-in-${esc(appId)}" maxlength="300" autocomplete="off" spellcheck="false"
          placeholder="${esc(t('apps.dns.placeholder', 'Up to 3 addresses, such as 1.1.1.1, 1.0.0.1, or one https:// address'))}" value="${esc(a.doh || a.servers.join(', '))}"
          aria-label="${esc(t('apps.dns.servers', 'DNS servers'))}" onkeydown="if(event.key==='Escape')renderAppDns(appsData)">
        <button type="submit">${esc(t('apps.pages.save', 'Save'))}</button>
        <button type="button" onclick="renderAppDns(appsData)">${esc(t('common.cancel', 'Cancel'))}</button>
      </form>
      <div class="err-note" id="dns-msg-${esc(appId)}" role="alert"></div>
    </div>`;
  q('dns-in-' + appId).focus();
}

// Empty servers put the app back on the TV's DNS.
async function saveAppDns(appId, servers) {
  const msg = q('dns-msg-' + appId);
  if (msg) msg.textContent = '';
  try {
    const r = await fetch(api('/api/appdns'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: appId, servers })
    });
    const j = await r.json().catch(() => ({}));
    // A refused address leaves the field open with the reason beside it.
    if (!r.ok || !j.ok) {
      const e = j.error || t('apps.pages.saveFailed', 'Could not save it');
      const text = e.charAt(0).toUpperCase() + e.slice(1) + '.';
      if (msg) msg.textContent = text; else showErr(text);
      return;
    }
  } catch (e) {
    if (msg) msg.textContent = e.message; else showErr(e.message);
    return;
  }
  loadApps();
}

async function toggleService(serviceId, makeDisabled) {
  const btn = document.getElementById('btn-svc-' + serviceId);
  if (btn) {
    btn.disabled = true;
    btn.classList.add('busy');
    btn.textContent = t('apps.service.updating', 'Updating\u2026');
  }
  try {
    const res = await fetch(api('/api/services/toggle'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: serviceId, disabled: makeDisabled })
    });
    const d = await res.json();
    if (d && d.ok) {
      if (appsData && appsData.services) {
        const item = appsData.services.find(s => s.id === serviceId);
        if (item) {
          item.disabled = makeDisabled;
          if (typeof d.running === 'boolean') item.running = d.running;
        }
        renderAppsPanel();
      }
    } else {
      if (btn) {
        btn.disabled = false;
        btn.textContent = makeDisabled ? t('apps.service.active', 'Active') : t('apps.service.disabled', 'Disabled');
      }
      alert(t('apps.service.failed', 'Could not update service: {error}', { error: (d && d.error) || t('common.unknownError', 'unknown error') }));
    }
  } catch (e) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = makeDisabled ? t('apps.service.active', 'Active') : t('apps.service.disabled', 'Disabled');
    }
    alert(t('apps.service.failed', 'Could not update service: {error}', { error: e.message }));
  } finally {
    if (btn) btn.classList.remove('busy');
  }
}

/*
 * From the catalog or the installed list, which can both show the app: both
 * say it is going while it does (about ten seconds with tiles hidden, as the
 * home screen restarts), then the catalog's says so for a moment and the
 * installed list's row goes.
 */
async function confirmUninstall(appId, appTitle) {
  if (!confirm(t('apps.uninstall.confirm', 'Uninstall "{name}" from the TV?\n\nThis will permanently delete the application and its stored data.', { name: appTitle }))) {
    return;
  }
  delete rowError[appId];
  uninstalling[appId] = true;
  renderCatalog();
  renderAppsPanel();
  let error = null;
  let builtIn = false;
  try {
    const res = await fetch(api('/api/apps/uninstall'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: appId })
    });
    const d = await res.json();
    if (!d || !d.ok) error = (d && d.error) || t('common.unknownError', 'unknown error');
    else builtIn = !!d.builtIn;
  } catch (e) {
    error = e.message;
  }
  delete uninstalling[appId];
  if (error) {
    rowError[appId] = { title: t('apps.uninstall.notRemoved', '{name} was not uninstalled.', { name: appTitle }), text: sentence(error) };
    showErr(t('apps.uninstall.failed', 'Could not uninstall {name}: {error}', { name: appTitle, error }));
  } else {
    if (appsData && appsData.installed) appsData.installed = appsData.installed.filter(a => a.id !== appId);
    setCatalogState(appId, null);
    flashRow(appId, t('apps.uninstall.removed', 'Removed'), 'idle flash');
  }
  renderCatalog();
  renderAppsPanel();
  loadApps();
  loadCatalog();
  if (builtIn) alert(t('apps.uninstall.builtIn', '{name} was removed, but LG built an icon for it into the TV, and that stays. You can hide the icon on the Home tab.', { name: appTitle }));
}

async function toggleTileVisibility(appId, makeHidden) {
  if (tilePending.hasOwnProperty(appId)) return;
  tilePending[appId] = makeHidden;
  renderHome();
  const ep = makeHidden ? '/api/apps/hide' : '/api/apps/unhide';
  let error = null;
  let afterRestart = false;
  try {
    const res = await fetch(api(ep), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: appId })
    });
    const d = await res.json();
    if (!d || !d.ok) error = (d && d.error) || t('common.unknownError', 'unknown error');
    else afterRestart = !!d.afterRestart;
  } catch (e) {
    error = e.message;
  }
  delete tilePending[appId];
  const lg = homeStatus && homeStatus.lgHome;
  const tile = !error && lg && (lg.systemTiles || []).find(x => x.id === appId);
  if (tile) tile.hidden = makeHidden;
  if (Object.keys(tilePending).length) renderHome();
  else await loadHome();
  if (error) alert(t('apps.tile.failed', 'Could not update tile: {error}', { error }));
  // webOS 2 without the experimental switch: sam rereads its list at the next start.
  else if (afterRestart) alert(t('apps.tile.afterRestart', 'The app comes back on the Home screen after the TV next restarts. To bring it back straight away, turn on Home screen tile hiding under Server → Advanced → Experimental features.'));
}

async function setTileHiding(enabled) {
  const btnOff = q('tile-hiding-off');
  const btnOn = q('tile-hiding-on');
  const target = enabled ? btnOn : btnOff;
  if (btnOff) btnOff.disabled = true;
  if (btnOn) btnOn.disabled = true;
  if (target) target.classList.add('busy');
  try {
    const res = await fetch(api('/api/apps/tile-hiding'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: enabled })
    });
    const d = await res.json();
    if (d && d.ok) {
      if (homeStatus && homeStatus.lgHome) {
        homeStatus.lgHome.tileHidingEnabled = enabled;
        renderHome();
      }
      await loadHome();
      if (d.afterRestart) alert(t('apps.tiles.afterRestart', 'The apps hidden here come back on the Home screen after the TV next restarts.'));
    } else {
      alert(t('apps.tiles.failed', 'Could not update tile hiding: {error}', { error: (d && d.error) || t('common.unknownError', 'unknown error') }));
      renderHome();
    }
  } catch (e) {
    alert(t('apps.tiles.failed', 'Could not update tile hiding: {error}', { error: e.message }));
    renderHome();
  } finally {
    if (target) target.classList.remove('busy');
    if (btnOff) btnOff.disabled = false;
    if (btnOn) btnOn.disabled = false;
  }
}
