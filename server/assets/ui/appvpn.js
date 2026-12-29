/*
 * The VPN for apps, in the Apps tab's Network view (lib/appvpn.js): the
 * profiles in GlassTunnel, and the one each app uses. The section stays hidden
 * without GlassTunnel installed.
 */
let vpnData = null;
let vpnTimer = null;
let vpnBusy = false;

// With the rest of the Apps tab; appVpn is whether the TV has GlassTunnel.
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
    const r = await fetch(api('/api/appvpn?lang=' + I18N.lang()), { cache: 'no-store' });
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
    const r = await fetch(api('/api/appvpn?lang=' + I18N.lang()), {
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
  q('vpn-profiles').innerHTML = vpnProfiles();
  if (!held('vpn-apps')) q('vpn-apps').innerHTML = vpnApps();
}

function vpnProfiles() {
  if (!vpnData.profiles.length) {
    return `<div class="sub vpn-empty">${esc(t('apps.vpn.empty', 'No VPN profiles yet. Add the .conf files from your VPN provider or your own server.'))}</div>`;
  }
  return vpnData.profiles.map(p => {
    const goes = p.networks.length ? t('apps.vpn.only', 'Only {networks}', { networks: p.networks.join(', ') })
      : p.wide ? t('apps.vpn.all', 'All traffic') : t('apps.vpn.own', 'Only the networks in the file');
    const data = p.down || p.up ? ' · ↓ ' + (fmtSize(p.down) || '0') + ' ↑ ' + (fmtSize(p.up) || '0') : '';
    const on = p.used && p.state === 'connected' ? ' on' : p.error || p.state === 'waiting' ? ' wait' : '';
    return `<div class="prot-row">
      <div class="prot-main">
        <div class="prot-title" translate="no">${esc(p.name)}</div>
        <div class="prot-desc"><span class="vpn-dot${on}"></span>${esc(vpnState(p))}</div>
        <div class="prot-desc">${esc(goes + data)}</div>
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

// Only a web address is opened: not javascript:, nor one with spaces or control characters.
function vpnPageUrl(url) {
  return typeof url === 'string' && /^https?:\/\/[^\s\x00-\x1f\x7f-\x9f]+$/i.test(url) ? url : '';
}

// GlassTunnel's own page takes the files, so the keys in them never come here.
// The window is opened before asking, or the browser would block it.
async function addVpnFiles() {
  const page = window.open('', '_blank');
  const failed = await vpnChange({ action: 'add' });
  const url = vpnPageUrl(vpnData && vpnData.url);
  const error = failed || (url ? '' : t('common.actionFailed', 'Action failed'));
  if (page && error) page.close();
  vpnSay(error ? [error] : []);
  if (error) return;
  if (page) page.location = url;
  else q('vpn-msg').innerHTML = `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(t('apps.vpn.add', 'Add .conf files'))}</a>`;
}
