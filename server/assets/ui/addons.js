// The Apps tab's Add-ons view: installed add-ons, with their settings and
// actions, above the catalog's (lib/addons.js, lib/catalog.js).

let addonsData = null;
let addonsSaving = '';

async function loadAddons() {
  try {
    const r = await fetch(api('/api/addons'), { cache: 'no-store' });
    const d = await r.json();
    if (!r.ok || !d || !d.ok) throw new Error((d && d.error) || t('addons.loadFailed', 'Could not load add-ons.'));
    addonsData = d;
  } catch (e) {
    const note = q('addons-note');
    if (note) note.textContent = e.message;
    return;
  }
  renderAddons();
}

function addonsWritable() {
  return !!(addonsData && addonsData.writable);
}

function addonField(a, i, f) {
  const id = 'addon-' + a.id + '-' + i;
  const help = launcherText(f.help);
  const title = `<label class="prot-title" for="${id}">${esc(launcherText(f.label))}</label>` +
    (help ? `<div class="prot-desc">${esc(help)}</div>` : '');
  const save = value => `addonSaveSetting('${esc(a.id)}', ${i}, ${value})`;
  let control;
  if (f.type === 'toggle') {
    control = `<button type="button" class="pill pill-toggle ${f.value ? 'good' : 'idle'}" id="${id}" aria-pressed="${f.value}"
      onclick="${save(String(!f.value))}">${esc(f.value ? t('common.on', 'On') : t('common.off', 'Off'))}</button>`;
  } else if (f.type === 'select') {
    control = `<select class="pill-sel" id="${id}" onchange="${save('this.value')}">` +
      f.options.map(o => `<option value="${esc(o.value)}"${o.value === f.value ? ' selected' : ''}>${esc(launcherText(o.label))}</option>`).join('') +
      '</select>';
  } else if (f.type === 'number') {
    const attr = k => f[k] !== undefined ? ` ${k}="${f[k]}"` : '';
    control = `<input class="pill-sel home-ls-num" type="number" id="${id}" value="${f.value}"${attr('min')}${attr('max')}${attr('step')}
      onchange="${save("this.value === '' ? null : Number(this.value)")}">`;
  } else {
    const ph = launcherText(f.placeholder);
    return `<div class="prot-row"><div class="prot-main">${title}
      <input class="home-ls-text" type="text" id="${id}" value="${esc(f.value)}" maxlength="${f.maxLength}" autocomplete="off" spellcheck="false"
        ${ph ? `placeholder="${esc(ph)}"` : ''} onchange="${save('this.value')}"></div></div>`;
  }
  return `<div class="prot-row"><div class="prot-main">${title}</div><div class="prot-status">${control}</div></div>`;
}

function renderAddons() {
  const box = q('addons-installed');
  const sec = q('addons-installed-sec');
  if (!box || !addonsData) return;
  const list = addonsData.addons || [];
  if (sec) sec.hidden = !list.length;
  const count = q('addons-installed-count');
  if (count) count.textContent = list.length ? String(list.length) : '';
  const drawn = JSON.stringify([list, I18N.lang(), addonsSaving, addonsWritable()]);
  // Not while a field is being typed in: drawing again would lose it.
  if (!box.dataset.blurHooked) {
    box.dataset.blurHooked = '1';
    box.addEventListener('focusout', () => setTimeout(renderAddons, 0));
  }
  if (box.dataset.drawn === drawn || box.contains(document.activeElement)) return;
  box.dataset.drawn = drawn;
  const can = addonsWritable() && !addonsSaving;
  box.innerHTML = list.map(a => {
    const dis = can ? '' : 'disabled';
    const acts = [];
    if (a.revoked) {
      acts.push(`<button type="button" class="pill bad" ${dis} onclick="communityRemove('addon','${esc(a.id)}')">${esc(t('home.launcher.remove', 'Remove'))}</button>`);
    } else {
      acts.push(`<button type="button" class="pill good" ${dis} onclick="addonOpen('${esc(a.id)}', '')">${esc(t('addons.open', 'Open'))}</button>`);
      a.actions.forEach(x => {
        acts.push(`<button type="button" class="pill idle" ${dis} onclick="addonOpen('${esc(a.id)}', '${esc(x.id)}')">${esc(launcherText(x.label))}</button>`);
      });
    }
    const changed = a.settings.some(f => f.value !== f.default);
    const settings = a.settings.length
      ? `<div class="prot-table">${a.settings.map((f, i) => addonField(a, i, f)).join('')}</div>
         <div class="comm-actions"><button type="button" class="pill idle" ${can && changed ? '' : 'disabled'}
           onclick="addonResetSettings('${esc(a.id)}')">${esc(t('home.launcher.settingsReset', 'Reset to defaults'))}</button></div>`
      : '';
    const meta = [];
    if (a.author) meta.push(t('ss.by', 'by {author}', { author: a.author }));
    if (a.version) meta.push('v' + a.version);
    const src = a.sourceUrl
      ? `<a class="comm-src" href="${esc(a.sourceUrl)}" target="_blank" rel="noopener">${esc(t('community.source', 'Source'))}</a>`
      : '';
    const revNote = a.revoked
      ? `<div class="pv-note warn">${esc(a.revokedReason || t('community.revokedDefault', 'Removed from the catalog for safety reasons. Uninstall it now.'))}</div>`
      : '';
    return `<div class="addon-card${a.revoked ? ' revoked' : ''}">
      <div class="comm-head"><div class="comm-title">${esc(a.title)}</div></div>
      ${revNote}
      <div class="comm-meta">${esc(meta.join(' · '))}${meta.length && src ? ' · ' : ''}${src}</div>
      ${addonPermissionsLine(a.permissions)}
      <div class="comm-actions">${acts.join('')}</div>
      ${settings}
    </div>`;
  }).join('');
}

function addonById(id) {
  return ((addonsData && addonsData.addons) || []).find(a => a.id === id) || null;
}

async function addonPost(path, body) {
  const r = await fetch(api(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const d = await r.json();
  if (!r.ok || !d || !d.ok) throw new Error((d && d.error) || t('addons.failed', 'That did not work.'));
  return d;
}

async function addonSaveSettings(id, values) {
  if (!addonsWritable() || addonsSaving) return;
  const note = q('addons-note');
  addonsSaving = id;
  if (note) note.textContent = '';
  renderAddons();
  try {
    await addonPost('/api/addons/settings', { id, settings: values });
  } catch (e) {
    if (note) note.textContent = e.message;
  } finally {
    addonsSaving = '';
    // Drawn again from what was saved, a refused value included.
    await loadAddons();
  }
}

function addonSaveSetting(id, i, value) {
  const f = addonById(id)?.settings[i];
  if (f) addonSaveSettings(id, { [f.key]: value });
}

function addonResetSettings(id) {
  const values = {};
  (addonById(id)?.settings || []).forEach(f => { if (f.value !== f.default) values[f.key] = null; });
  if (Object.keys(values).length) addonSaveSettings(id, values);
}

async function addonOpen(id, action) {
  const note = q('addons-note');
  if (note) note.textContent = '';
  try {
    await addonPost('/api/addons/open', { id, action });
  } catch (e) {
    if (note) note.textContent = e.message;
  }
}

function loadAddonsView() {
  loadAddons();
  loadCommunity('addon', false);
}
