// Community catalog UI for the Screensaver, Home, Inputs and Apps tabs (lib/catalog.js).

const commState = {
  screensaver: { loaded: false, busy: false, data: null },
  launcher: { loaded: false, busy: false, data: null },
  nosignal: { loaded: false, busy: false, data: null },
  addon: { loaded: false, busy: false, data: null }
};

function commIds(kind) {
  if (kind === 'screensaver') {
    return { summary: 'ss-community-summary', list: 'ss-community-list',
      note: 'ss-community-note', url: 'ss-community-url', btn: 'ss-community-url-btn',
      off: 'ss-community-url-off', refresh: 'ss-community-refresh',
      badge: 'ss-comm-updates', bar: 'ss-comm-update-bar', updateAll: 'ss-community-update-all' };
  }
  if (kind === 'addon') {
    return { summary: 'addon-community-summary', list: 'addon-community-list',
      note: 'addon-community-note', refresh: 'addon-community-refresh',
      badge: 'apps-addon-updates', bar: 'addon-comm-update-bar', updateAll: 'addon-community-update-all' };
  }
  if (kind === 'nosignal') {
    return { summary: 'ns-community-summary', list: 'ns-community-list',
      note: 'ns-community-note', url: 'ns-community-url', btn: 'ns-community-url-btn',
      off: 'ns-community-url-off', refresh: 'ns-community-refresh',
      badge: 'ns-comm-updates', bar: 'ns-comm-update-bar', updateAll: 'ns-community-update-all' };
  }
  return { summary: 'home-community-summary', list: 'home-community-list',
    note: 'home-community-note', url: 'home-community-url', btn: 'home-community-url-btn',
    off: 'home-community-url-off', refresh: 'home-community-refresh',
    badge: 'home-comm-updates', bar: 'home-comm-update-bar', updateAll: 'home-community-update-all' };
}

function communityOpenSection(kind) {
  if (kind === 'launcher') {
    if (typeof setHomeTopView === 'function') setHomeTopView('community');
    return;
  }
  if (kind === 'screensaver') {
    if (typeof setSsTopView === 'function') setSsTopView('community');
    return;
  }
  if (kind === 'nosignal') {
    if (typeof setInputsTopView === 'function') setInputsTopView('community');
    return;
  }
  if (kind === 'addon' && typeof setAppsSubView === 'function') setAppsSubView('addons');
}

function renderCommunityUpdateBar(kind, updates, locked, busy) {
  const bar = q(commIds(kind).bar);
  if (!bar) return;
  if (!updates.length) {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }
  const heading = updates.length === 1
    ? t('community.updatesAvailOne', '1 community update available')
    : t('community.updatesAvail', '{n} community updates available', { n: updates.length });
  const detail = updates.map(u => u.title + (u.version ? ' v' + u.version : '')).join(' · ');
  const btnLbl = busy
    ? t('community.updating', 'Updating…')
    : updates.length === 1
      ? t('community.update', 'Update')
      : t('community.updateAll', 'Update all');
  bar.hidden = false;
  bar.innerHTML = `<div class="comm-upd-bar-main">
      <span class="ss-live-dot" aria-hidden="true"></span>
      <div class="comm-upd-bar-text">
        <div class="comm-upd-bar-title">${esc(heading)}</div>
        <div class="comm-upd-bar-items">${esc(detail)}</div>
      </div>
    </div>
    <div class="comm-upd-bar-acts">
      <button type="button" class="pill good" ${locked ? 'disabled' : ''} onclick="communityUpdateAll('${esc(kind)}')">${esc(btnLbl)}</button>
      <button type="button" class="pill idle" onclick="communityOpenSection('${esc(kind)}')">${esc(t('community.view', 'View'))}</button>
    </div>`;
}

async function loadCommunity(kind, refresh) {
  const st = commState[kind];
  const ids = commIds(kind);
  if (!st || !q(ids.list)) return;
  const note = q(ids.note);
  if (refresh && note) note.textContent = t('community.refreshing', 'Refreshing catalog…');
  try {
    const url = api('/api/community?kind=' + encodeURIComponent(kind) + (refresh ? '&refresh=1' : ''));
    const r = await fetch(url, { cache: 'no-store' });
    const d = await r.json();
    if (!r.ok || !d || !d.ok) throw new Error((d && d.error) || t('community.loadFailed', 'Could not load the community catalog.'));
    st.loaded = true;
    st.data = d;
    if (d.error) noteError(note, d.error); else if (note) note.textContent = '';
    renderCommunity(kind);
  } catch (e) {
    noteError(note, e.message);
  }
}

function renderCommunity(kind) {
  const st = commState[kind];
  const ids = commIds(kind);
  const box = q(ids.list);
  const d = st && st.data;
  if (!box || !d) return;

  const items = Array.isArray(d.items) ? d.items : [];
  if (kind === 'screensaver' && typeof ssSyncCommunityPreviews === 'function') ssSyncCommunityPreviews(items);
  if (kind === 'nosignal' && typeof nsSyncCommunityPreviews === 'function') nsSyncCommunityPreviews(items);
  if (kind === 'launcher' && typeof homeSyncCommunityPreviews === 'function') homeSyncCommunityPreviews(items);
  const installedCount = items.filter(x => x.installed).length;
  const updatable = items.filter(x => x.installed && x.updateAvailable && !x.revoked);
  const updateCount = updatable.length;
  const badge = q(ids.badge);
  if (badge) {
    badge.textContent = updateCount ? String(updateCount) : '';
    badge.hidden = !updateCount;
  }
  const sum = q(ids.summary);
  if (sum) {
    sum.textContent = items.length
      ? (installedCount
        ? (updateCount
          ? t('community.summaryUpdates', '{total} available · {installed} installed · {updates} to update', { total: items.length, installed: installedCount, updates: updateCount })
          : t('community.summaryInstalled', '{total} available · {installed} installed', { total: items.length, installed: installedCount }))
        : t('community.summaryCount', '{total} available', { total: items.length }))
      : '';
  }

  const locked = !d.writable || st.busy || (kind === 'launcher' && typeof homeLauncherBusy === 'boolean' && homeLauncherBusy);
  renderCommunityUpdateBar(kind, updatable, locked, !!st.busy);
  const updAllBtn = q(ids.updateAll);
  if (updAllBtn) {
    updAllBtn.hidden = !updateCount;
    updAllBtn.disabled = locked;
  }
  const urlOff = q(ids.off);
  const urlBtn = q(ids.btn);
  const urlIn = q(ids.url);
  const refBtn = q(ids.refresh);
  if (refBtn) refBtn.disabled = !!st.busy;
  if (urlOff) urlOff.hidden = !!d.urlInstallAllowed || !d.writable;
  if (urlBtn) urlBtn.disabled = locked || !d.urlInstallAllowed;
  if (urlIn) urlIn.disabled = locked || !d.urlInstallAllowed;

  if (!items.length) {
    box.innerHTML = `<div class="sub">${esc(t('community.empty', 'No community items are available right now.'))}</div>`;
    return;
  }

  const visual = kind !== 'addon';
  box.innerHTML = items.map(item => {
    const meta = [];
    if (item.author) meta.push(t('ss.by', 'by {author}', { author: item.author }));
    if (item.installed && item.installedVersion) meta.push('v' + item.installedVersion);
    else if (item.version) meta.push('v' + item.version);
    if (item.license) meta.push(item.license);

    const preview = visual ? galleryThumbnail({
      preview: item.previewUrl, on: item.active,
      updateVersion: item.installed && item.updateAvailable && !item.revoked ? item.version : ''
    }) : item.previewUrl
      ? `<img class="comm-preview" src="${esc(item.previewUrl)}" alt="" loading="lazy" onerror="this.remove()">`
      : '';
    const srcLink = item.sourceUrl
      ? `<a class="comm-src" href="${esc(item.sourceUrl)}" target="_blank" rel="noopener">${esc(t('community.source', 'Source'))}</a>`
      : '';
    let statusTag = '';
    if (item.active && !visual) statusTag = inUseBadge();
    else if (item.installed && !item.active) statusTag = `<span class="ss-tag">${esc(t('community.installed', 'Installed'))}</span>`;

    const actions = [];
    if (item.revoked) {
      if (item.installed) {
        actions.push(`<button type="button" class="pill bad" ${locked ? 'disabled' : ''} onclick="communityRemove('${esc(kind)}','${esc(item.id)}')">${esc(t('home.launcher.remove', 'Remove'))}</button>`);
      }
    } else if (!item.installed) {
      const lbl = item.size ? t('community.installSize', 'Install ({size})', { size: fmtSize(item.size) }) : t('community.install', 'Install');
      actions.push(`<button type="button" class="pill idle" ${locked ? 'disabled' : ''} onclick="communityInstall('${esc(kind)}','${esc(item.id)}')">${esc(lbl)}</button>`);
    } else {
      if (item.updateAvailable) {
        actions.push(`<button type="button" class="pill good" ${locked ? 'disabled' : ''} onclick="communityInstall('${esc(kind)}','${esc(item.id)}')">${esc(t('community.updateTo', 'Update to v{version}', { version: item.version }))}</button>`);
      }
      if (kind === 'launcher' && !item.active) {
        actions.push(`<button type="button" class="pill idle" ${locked ? 'disabled' : ''} onclick="homeLauncherUse('${esc(item.localId)}')">${esc(t('community.use', 'Use'))}</button>`);
      } else if (kind === 'nosignal' && !item.active) {
        actions.push(`<button type="button" class="pill idle" ${locked ? 'disabled' : ''} onclick="setNoSignal('${esc(item.localId)}')">${esc(t('community.use', 'Use'))}</button>`);
      } else if (kind === 'addon') {
        actions.push(`<button type="button" class="pill idle" ${locked ? 'disabled' : ''} onclick="addonOpen('${esc(item.id)}', '')">${esc(t('addons.open', 'Open'))}</button>`);
      }
      actions.push(`<button type="button" class="pill idle" ${locked ? 'disabled' : ''} onclick="communityRemove('${esc(kind)}','${esc(item.id)}')">${esc(t('home.launcher.remove', 'Remove'))}</button>`);
    }

    const revNote = item.revoked
      ? `<div class="pv-note warn">${esc(item.revokedReason || t('community.revokedDefault', 'Removed from the catalog for safety reasons. Uninstall it now.'))}</div>`
      : '';

    return `<div class="comm-card${visual && item.active ? ' selected' : ''}${item.installed ? ' installed' : ''}${item.installed && item.updateAvailable && !item.revoked ? ' has-update' : ''}${item.revoked ? ' revoked' : ''}">
      ${preview}
      <div class="comm-body">
        <div class="comm-head">
          <div class="comm-title">${esc(item.title)}</div>
          ${statusTag}
        </div>
        ${item.description ? `<div class="comm-desc">${esc(item.description)}</div>` : ''}
        ${revNote}
        <div class="comm-meta">${esc(meta.join(' · '))}${meta.length && srcLink ? ' · ' : ''}${srcLink}</div>
        ${kind === 'addon' ? addonPermissionsLine(item.permissions) : ''}
        <div class="comm-actions">${actions.join('')}</div>
        ${st.failed && st.failed[item.id] || ''}
      </div>
    </div>`;
  }).join('');
}

// Shown on the item's own card, where the button was pressed, until it is tried again.
function communityFailed(st, id, title, reason) {
  (st.failed = st.failed || {})[id] = errorBox(reason, t('apps.install.notInstalled', '{name} was not installed.', { name: title || id }));
}

// What an add-on's permissions let it do, in the owner's words.
function addonPermissionText(p) {
  if (p === 'screen') return t('addons.perm.screen', 'Read what is on the screen');
  if (p === 'screenImage') return t('addons.perm.screenImage', 'See a low-resolution picture of the screen');
  if (p === 'powerChanges') return t('addons.perm.powerChanges', 'Run in the background when the TV wakes or enters standby');
  if (p === 'powerStartup') return t('addons.perm.powerStartup', 'Run in the background when the TV starts up');
  if (p === 'receiverControl') return t('addons.perm.receiverControl', 'Send volume and mute commands to your receiver over the local network');
  if (p === 'receiverVolume') return t('addons.perm.receiverVolume', 'Read the volume from a receiver at an address you enter');
  if (p === 'sourceChanges') return t('addons.perm.sourceChanges', 'Run in the background and see which app or input is selected');
  if (p === 'messages') return t('addons.perm.messages', 'Receive messages from Home Assistant');
  return p;
}

function addonPermissionsLine(perms) {
  if (!Array.isArray(perms) || !perms.length) return '';
  return `<div class="comm-perms">${esc(t('addons.permissions', 'Permissions: {list}', { list: perms.map(addonPermissionText).join(', ') }))}</div>`;
}

/*
 * Installs or updates one item. An add-on that needs permissions is refused
 * until the owner agrees: the list is shown, and the install sent again with
 * it. Throws on a failure; returns false when the owner says no.
 */
async function communityPostInstall(kind, id, title) {
  let permissions;
  for (;;) {
    const r = await fetch(api('/api/community/install'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(permissions ? { kind, id, permissions } : { kind, id })
    });
    const d = await r.json();
    if (d && d.needsPermission && Array.isArray(d.permissions) && !permissions) {
      const list = d.permissions.map(p => '• ' + addonPermissionText(p)).join('\n');
      const prompt = d.permissions.includes('receiverVolume')
        ? t('addons.permConfirmReceiver', '{name} asks to:\n\n{list}\n\nReceiver access continues even when the add-on is closed. Install it?', { name: title || id, list })
        : d.permissions.includes('sourceChanges') || d.permissions.includes('powerChanges') || d.permissions.includes('powerStartup')
        ? t('addons.permConfirmBg', '{name} requests these permissions:\n\n{list}\n\nInstall this add-on?', { name: title || id, list })
        : t('addons.permConfirm', '{name} asks to:\n\n{list}\n\nIt can only do this while it is open on the TV. Install it?', { name: title || id, list });
      if (!confirm(prompt)) return false;
      permissions = d.permissions;
      continue;
    }
    if (!r.ok || !d || !d.ok) throw new Error((d && d.error) || t('community.installFailed', 'Installation failed.'));
    return true;
  }
}

async function communityRefreshTab(kind) {
  if (kind === 'screensaver') await loadScreensavers();
  else if (kind === 'nosignal') await loadInputs();
  else if (kind === 'addon') await loadAddons();
  else await loadHome();
}

async function communityUpdateAll(kind) {
  const st = commState[kind];
  const ids = commIds(kind);
  const note = q(ids.note);
  if (!st || st.busy || !st.data || !Array.isArray(st.data.items)) return;
  const updatable = st.data.items.filter(x => x.installed && x.updateAvailable && !x.revoked);
  if (!updatable.length) return;
  st.busy = true;
  renderCommunity(kind);
  const errors = [];
  try {
    for (let i = 0; i < updatable.length; i++) {
      const item = updatable[i];
      if (note) {
        note.textContent = updatable.length === 1
          ? t('community.updating', 'Updating…')
          : t('community.updatingProgress', 'Updating {done} of {total}…', { done: i + 1, total: updatable.length });
      }
      if (st.failed) delete st.failed[item.id];
      try {
        await communityPostInstall(kind, item.id, item.title);
      } catch (e) {
        errors.push((item.title || item.id) + ': ' + e.message);
        communityFailed(st, item.id, item.title, e.message);
      }
    }
    if (note) note.textContent = '';
    if (errors.length && typeof showErr === 'function') showErr(errors.join(' · '));
    await communityRefreshTab(kind);
    await loadCommunity(kind, false);
  } finally {
    st.busy = false;
    renderCommunity(kind);
  }
}

async function communityInstall(kind, id, fromPicker) {
  const st = commState[kind];
  const ids = commIds(kind);
  const note = q(ids.note);
  if (!st || st.busy) return;
  st.busy = true;
  if (fromPicker) {
    homeLauncherBusy = true;
    st.installing = id;
    renderHome();
  }
  if (note) note.textContent = t('community.installing', 'Installing…');
  if (st.failed) delete st.failed[id];
  renderCommunity(kind);
  const item = (st.data && Array.isArray(st.data.items) ? st.data.items : []).find(x => x.id === id);
  try {
    await communityPostInstall(kind, id, item && item.title);
    if (note) note.textContent = '';
    await communityRefreshTab(kind);
    await loadCommunity(kind, false);
  } catch (e) {
    if (note) note.textContent = '';
    communityFailed(st, id, item && item.title, e.message);
    if (fromPicker) showErr(e.message);
  } finally {
    st.busy = false;
    if (fromPicker) {
      homeLauncherBusy = false;
      st.installing = '';
      renderHome();
    }
    renderCommunity(kind);
  }
}

async function communityInstallUrl(kind) {
  const st = commState[kind];
  const ids = commIds(kind);
  const input = q(ids.url);
  const note = q(ids.note);
  const url = input ? input.value.trim() : '';
  if (!url || !st || st.busy) return;
  st.busy = true;
  if (note) note.textContent = t('community.installing', 'Installing…');
  renderCommunity(kind);
  try {
    const r = await fetch(api('/api/community/install'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, url })
    });
    const d = await r.json();
    if (!r.ok || !d || !d.ok) throw new Error((d && d.error) || t('community.installFailed', 'Installation failed.'));
    if (input) input.value = '';
    if (note) note.textContent = '';
    await communityRefreshTab(kind);
    await loadCommunity(kind, false);
  } catch (e) {
    noteError(note, e.message);
  } finally {
    st.busy = false;
    renderCommunity(kind);
  }
}

async function communityRemove(kind, id) {
  const st = commState[kind];
  const ids = commIds(kind);
  const note = q(ids.note);
  if (!st || st.busy) return;
  st.busy = true;
  if (note) note.textContent = '';
  renderCommunity(kind);
  try {
    const r = await fetch(api('/api/community/remove'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, id })
    });
    const d = await r.json();
    if (!r.ok || !d || !d.ok) throw new Error((d && d.error) || t('community.removeFailed', 'Could not remove item.'));
    await communityRefreshTab(kind);
    await loadCommunity(kind, false);
  } catch (e) {
    noteError(note, e.message);
  } finally {
    st.busy = false;
    renderCommunity(kind);
  }
}
