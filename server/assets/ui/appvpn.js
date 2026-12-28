/*
 * The VPN for apps, in the Apps tab's Network view (lib/appvpn.js): the
 * profiles, with .conf files added from here, and the profile each app uses.
 * The section stays hidden where Glasshouse came without its VPN program.
 */
let vpnData = null;
let vpnTimer = null;
let vpnBusy = false;
// The profile whose name and networks are being edited.
let vpnEditing = '';

// With the rest of the Apps tab; appVpn is whether the TV has the VPN program.
function renderAppVpn(d) {
  const disc = q('disc-appvpn');
  if (!disc) return;
  disc.hidden = !d.appVpn;
  if (!d.appVpn) { vpnData = null; return; }
  if (vpnData) drawVpn();
  vpnWatch();
}

function vpnShown() {
  return typeof activeTab !== 'undefined' && activeTab === 'apps' && appsSubView === 'network' && !document.hidden;
}

// Kept up to date only while it is looked at.
function vpnWatch() {
  if (vpnTimer || !vpnShown() || !(appsData && appsData.appVpn)) return;
  loadVpn();
  vpnTimer = setInterval(() => {
    if (vpnShown()) return loadVpn();
    clearInterval(vpnTimer);
    vpnTimer = null;
  }, 3000);
}
document.addEventListener('visibilitychange', vpnWatch);

async function loadVpn() {
  if (vpnBusy) return;
  try {
    const r = await fetch(api('/api/appvpn'), { cache: 'no-store' });
    const j = await r.json();
    if (vpnBusy) return;
    if (!j.profiles) throw new Error(j.error || 'HTTP ' + r.status);
    vpnData = j;
    drawVpn();
  } catch (e) { if (!vpnData) vpnSay([e.message]); }
}

// One change at a time. Resolves to '' or to why it was refused.
async function vpnChange(body) {
  vpnBusy = true;
  try {
    const r = await fetch(api('/api/appvpn'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const j = await r.json().catch(() => ({}));
    if (j.profiles) vpnData = j;
    return r.ok && j.ok ? '' : j.error || t('common.actionFailed', 'Action failed');
  } catch (e) { return e.message; } finally { vpnBusy = false; }
}

function vpnSay(lines) { q('vpn-msg').textContent = lines.join('\n'); }

function vpnState(p) {
  if (p.error) return p.error;
  if (p.state === 'waiting') return t('apps.vpn.waiting', 'Waiting for the VPN server');
  if (p.state === 'connected') return t('apps.vpn.connected', 'Connected');
  if (p.state === 'ready') return t('apps.vpn.ready', 'Ready');
  return t('common.off', 'Off');
}

function drawVpn() {
  const active = vpnData.profiles.filter(p => p.used);
  q('vpn-state').textContent = active.map(p => p.name + ': ' + vpnState(p)).join(' · ');
  q('vpn-add').disabled = !vpnData.writable;
  // Nothing is drawn again under the owner's hands.
  const at = document.activeElement;
  const held = id => at && at !== document.body && q(id).contains && q(id).contains(at) && /^(SELECT|INPUT)$/.test(at.tagName);
  if (!vpnEditing) q('vpn-profiles').innerHTML = vpnProfiles();
  if (!held('vpn-apps')) q('vpn-apps').innerHTML = vpnApps();
}

function vpnProfiles() {
  if (!vpnData.profiles.length) {
    return `<div class="sub vpn-empty">${esc(t('apps.vpn.empty', 'No VPN profiles yet. Add the .conf files from your VPN provider or your own server.'))}</div>`;
  }
  const off = vpnData.writable ? '' : 'disabled';
  return vpnData.profiles.map(p => {
    const goes = p.networks.length ? t('apps.vpn.only', 'Only {networks}', { networks: p.networks.join(', ') })
      : p.wide ? t('apps.vpn.all', 'All traffic') : t('apps.vpn.own', 'Only the networks in the file');
    const data = p.down || p.up ? ' · ↓ ' + (fmtSize(p.down) || '0') + ' ↑ ' + (fmtSize(p.up) || '0') : '';
    const on = p.used && p.state === 'connected' ? ' on' : p.error || p.state === 'waiting' ? ' wait' : '';
    return `<div class="prot-row" id="vpn-${esc(p.id)}">
      <div class="prot-main">
        <div class="prot-title" translate="no">${esc(p.name)}</div>
        <div class="prot-desc"><span class="vpn-dot${on}"></span>${esc(vpnState(p))}</div>
        <div class="prot-desc">${esc(goes + data)}</div>
      </div>
      <div class="prot-status page-acts">
        <button type="button" class="pill idle" onclick="editVpn('${jsq(p.id)}')" ${off}>${esc(t('apps.pages.edit', 'Edit'))}</button>
        <button type="button" class="pill bad" onclick="deleteVpn('${jsq(p.id)}')" ${off}>${esc(t('common.remove', 'Remove'))}</button>
      </div>
    </div>`;
  }).join('');
}

function vpnPicker(chosen, attrs) {
  const gone = chosen && !vpnData.profiles.some(p => p.id === chosen);
  const options = [{ id: '', name: t('apps.vpn.none', 'No VPN') }].concat(vpnData.profiles)
    .concat(gone ? [{ id: chosen, name: t('apps.vpn.gone', 'Deleted profile') }] : []);
  return `<select class="pill-sel" ${attrs} ${vpnData.writable ? '' : 'disabled'}>
    ${options.map(p => `<option value="${esc(p.id)}"${p.id === chosen ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
  </select>`;
}

// The apps with a VPN, a row to give one to another app, and the VPN for all the rest.
function vpnApps() {
  if (!vpnData.profiles.length && !vpnData.rest && !Object.keys(vpnData.apps).length) return '';
  const all = (appsData && appsData.installed) || [];
  const title = id => (all.find(a => a.id === id) || { title: id }).title;
  const rows = Object.keys(vpnData.apps).sort((a, b) => title(a).localeCompare(title(b))).map(id => `<div class="prot-row">
      <div class="prot-main"><div class="prot-title" translate="no">${esc(title(id))}</div></div>
      <div class="prot-status">${vpnPicker(vpnData.apps[id], `onchange="setAppVpn('${jsq(id)}', this)"
        aria-label="${esc(t('apps.vpn.profile', 'VPN for {name}', { name: title(id) }))}"`)}</div>
    </div>`);
  const others = all.filter(a => !vpnData.apps[a.id]);
  if (vpnData.profiles.length && others.length) {
    rows.push(`<div class="prot-row">
      <div class="prot-main"><select class="pill-sel" id="vpn-app" onchange="q('vpn-app-profile').disabled=!this.value"
        aria-label="${esc(t('apps.vpn.chooseApp', 'Choose an app'))}" ${vpnData.writable ? '' : 'disabled'}>
        <option value="">${esc(t('apps.vpn.chooseApp', 'Choose an app'))}</option>
        ${others.map(a => `<option value="${esc(a.id)}">${esc(a.title)}</option>`).join('')}
      </select></div>
      <div class="prot-status">${vpnPicker('', `id="vpn-app-profile" onchange="setAppVpn(q('vpn-app').value, this)"
        aria-label="${esc(t('apps.vpn', 'VPN for apps'))}"`).replace('<select ', '<select disabled ')}</div>
    </div>`);
  }
  const name = t('apps.vpn.rest', 'All other apps');
  rows.push(`<div class="prot-row">
      <div class="prot-main"><div class="prot-title">${esc(name)}</div></div>
      <div class="prot-status">${vpnPicker(vpnData.rest, `onchange="setAppVpn('', this)"
        aria-label="${esc(t('apps.vpn.profile', 'VPN for {name}', { name }))}"`)}</div>
    </div>`);
  return rows.join('');
}

// appId is '' for all other apps.
async function setAppVpn(appId, sel) {
  sel.disabled = true;
  const error = await vpnChange({ action: 'app', id: appId, profile: sel.value });
  if (sel.blur) sel.blur();
  vpnSay(error ? [error] : []);
  if (vpnData) drawVpn();
}

// Several files at once, each named after its file; what is wrong with one
// does not keep the others out.
async function addVpnFiles(files) {
  const problems = [], add = q('vpn-add');
  add.disabled = true;
  for (const f of Array.from(files)) {
    vpnSay([t('apps.vpn.adding', 'Adding {name}…', { name: f.name })]);
    const error = f.size > 200 * 1024 ? t('srv.vpn.badFile', 'Choose a .conf file under 200 KB.')
      : await vpnChange({ action: 'add', name: f.name.replace(/\.[^.]*$/, ''), conf: await f.text() });
    if (error) problems.push(f.name + ': ' + error);
  }
  q('vpn-file').value = '';
  add.disabled = false;
  vpnSay(problems);
  if (vpnData) drawVpn();
}

function editVpn(id) {
  const p = vpnData.profiles.find(x => x.id === id), row = q('vpn-' + id);
  if (!p || !row) return;
  if (vpnEditing) closeVpnEdit();
  vpnEditing = id;
  q('vpn-' + id).innerHTML = `<div class="prot-main">
      <form class="vpn-edit" onsubmit="event.preventDefault();saveVpn()" onkeydown="if(event.key==='Escape')closeVpnEdit()">
        <label for="vpn-name">${esc(t('apps.pages.name', 'Name'))}</label>
        <input type="text" id="vpn-name" maxlength="60" autocomplete="off" value="${esc(p.name)}" required>
        <label for="vpn-networks">${esc(t('apps.vpn.networks', 'Only these networks'))}</label>
        <input type="text" id="vpn-networks" maxlength="1000" autocomplete="off" autocapitalize="off" spellcheck="false"
          value="${esc(p.networks.join(', '))}" aria-describedby="vpn-networks-help">
        <div class="sub" id="vpn-networks-help">${esc(t('apps.vpn.networks.help', 'Only traffic to these addresses uses the VPN, such as 192.168.50.0/24 for a home network or 192.168.50.10 for one server. Leave it empty to follow the profile.'))}</div>
        <div class="btns">
          <button type="submit" class="pill good">${esc(t('apps.pages.save', 'Save'))}</button>
          <button type="button" class="pill idle" onclick="closeVpnEdit()">${esc(t('common.cancel', 'Cancel'))}</button>
        </div>
        <div class="err-note" id="vpn-edit-msg" role="alert"></div>
      </form>
    </div>`;
  q('vpn-name').focus();
}

function closeVpnEdit() {
  vpnEditing = '';
  drawVpn();
}

async function saveVpn() {
  const error = await vpnChange({ action: 'edit', id: vpnEditing, name: q('vpn-name').value, networks: q('vpn-networks').value });
  // Refused, the fields stay as they were typed with the reason under them.
  if (error) q('vpn-edit-msg').textContent = error;
  else closeVpnEdit();
}

async function deleteVpn(id) {
  const p = vpnData.profiles.find(x => x.id === id);
  if (!p || !confirm(t('apps.vpn.remove.confirm', 'Remove "{name}" and its keys from the TV?', { name: p.name }))) return;
  const error = await vpnChange({ action: 'delete', id });
  vpnSay(error ? [error] : []);
  drawVpn();
}
