// Control > Wi-Fi: scan, connect, disconnect, saved networks, auto-connect,
// IPv4 (DHCP / manual) and DNS (with Cloudflare and 192.168.1.3 presets).

let wifiData = null;           // GET /api/network response
let wifiNetworks = [];         // merged available/scanned networks
let wifiSelectedSsid = null;   // row currently expanded with small Connect button
let wifiOverwriteSsid = null;  // SSID waiting for explicit saved-password overwrite confirm
let wifiForgetSsid = null;     // SSID waiting for two-step forget confirm
let wifiIpMode = 'dhcp';       // 'dhcp' | 'manual'
let wifiIpModeDirty = false;   // true while the user is editing IPv4 mode/fields
let wifiBusy = false;
let wifiScanned = false;
let wifiRollbackTick = null;

function wifiSetError(message) {
  const el = q('wifi-error');
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
}

function wifiSetNote(message) {
  const el = q('wifi-note');
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
}

function wifiSetBusy(on) {
  wifiBusy = !!on;
  const list = q('wifi-list');
  const scanBtn = q('wifi-scan-btn');
  if (list) list.setAttribute('aria-busy', String(wifiBusy));
  if (scanBtn) scanBtn.disabled = wifiBusy;
}

function wifiSecurityLabel(sec, secured) {
  if (!secured || !sec || sec === 'none' || sec === 'open') return t('ctl.wifi.open', 'Open');
  if (/psk/i.test(sec)) return 'WPA';
  if (/ieee8021x|eap/i.test(sec)) return 'EAP';
  if (/wep/i.test(sec)) return 'WEP';
  return sec.toUpperCase();
}

function wifiSignalLabel(sig) {
  if (typeof sig !== 'number' || !isFinite(sig)) return '';
  return sig <= 0 ? sig + ' dBm' : Math.round(sig) + '%';
}

function wifiUpdateSummary() {
  const cur = q('ctl-wifi-cur');
  if (!cur) return;
  const st = wifiData && wifiData.status;
  const ssid = st && st.wifi && st.wifi.state === 'connected' && st.wifi.ssid ? st.wifi.ssid : '';
  const wired = st && st.active && st.active.type === 'wired';
  cur.textContent = ssid || (wired ? t('ctl.wifi.wired', 'Ethernet') : '');
}

function wifiUpdateRollbackBanner() {
  const banner = q('wifi-rollback-banner');
  const txt = q('wifi-rollback-text');
  if (!banner || !txt) return;
  clearInterval(wifiRollbackTick);
  wifiRollbackTick = null;
  const pending = wifiData && wifiData.pendingRollback;
  if (!pending || !pending.active) {
    banner.hidden = true;
    return;
  }
  const update = () => {
    const left = Math.max(0, Math.ceil((pending.expiresAt - Date.now()) / 1000));
    txt.textContent = t('ctl.wifi.rollbackCountdown', 'Keep new IPv4 settings? Reverting in {s}s unless confirmed.', { s: left });
    if (left <= 0) {
      clearInterval(wifiRollbackTick);
      wifiRollbackTick = null;
      wifiLoadStatus();
    }
  };
  banner.hidden = false;
  update();
  wifiRollbackTick = setInterval(update, 1000);
}

function wifiCap(key) {
  const report = wifiData && wifiData.capabilities && wifiData.capabilities.report;
  if (report && report[key] && typeof report[key].status === 'string') return report[key];
  return { status: 'unknown', reason: null };
}

function wifiCapUsable(key) {
  const st = wifiCap(key).status;
  return st !== 'unsupported' && st !== 'unavailable';
}

function wifiSetIpMode(mode, fromUser) {
  wifiIpMode = mode === 'manual' ? 'manual' : 'dhcp';
  if (fromUser !== false) wifiIpModeDirty = true;
  const dhcpBtn = q('wifi-mode-dhcp');
  const manualBtn = q('wifi-mode-manual');
  const fields = q('wifi-ip-fields');
  if (dhcpBtn) dhcpBtn.classList.toggle('on', wifiIpMode === 'dhcp');
  if (manualBtn) manualBtn.classList.toggle('on', wifiIpMode === 'manual');
  if (fields) fields.hidden = wifiIpMode !== 'manual';
  const ipSave = q('wifi-ip-save');
  if (ipSave) {
    const writable = !!(wifiData && wifiData.writable);
    ipSave.disabled = !writable || !wifiCapUsable(wifiIpMode === 'manual' ? 'staticIpv4' : 'dhcp');
  }
  wifiHideMismatch();
}

function wifiHideMismatch() {
  const box = q('wifi-mismatch-box');
  if (box) box.hidden = true;
}

function wifiRenderDetails() {
  if (!wifiData) return;
  const st = wifiData.status || {};
  const active = st.active || st.wifi || st.wired;
  const caps = wifiData.capabilities || {};
  const writable = !!wifiData.writable;

  const curInfo = q('wifi-cur-info');
  if (curInfo) {
    if (active) {
      const ifaceLabel = active.type === 'wifi' ? (active.ssid || 'Wi-Fi') : t('ctl.wifi.wired', 'Ethernet');
      const modeLabel = active.method === 'manual' ? t('ctl.wifi.manual', 'Manual IP') : 'DHCP';
      const dnsText = Array.isArray(active.dns) && active.dns.length
        ? (active.dnsSource === 'connman-configured'
          ? t('ctl.wifi.dnsConfigured', '{list} (configured)', { list: active.dns.join(', ') })
          : active.dns.join(', '))
        : (active.dnsSource === 'unavailable'
          ? t('ctl.wifi.dnsUnavailable', 'Unavailable')
          : (active.dnsSource === 'unsupported'
            ? t('ctl.wifi.dnsUnsupported', 'Unsupported format')
            : t('ctl.wifi.dnsNone', 'Automatic')));
      curInfo.textContent = `${ifaceLabel} · ${modeLabel} · ${active.address || '—'} / ${active.netmask || '—'} · GW ${active.gateway || '—'} · DNS ${dnsText}`;
    } else {
      curInfo.textContent = t('ctl.wifi.disconnected', 'Not connected');
    }
  }

  const ipv6El = q('wifi-ipv6-info');
  if (ipv6El) {
    const v6 = active && active.ipv6;
    if (v6 && v6.address) {
      ipv6El.hidden = false;
      ipv6El.textContent = t('ctl.wifi.ipv6Preserved', 'IPv6 preserved (read-only): {addr}', { addr: v6.address });
    } else {
      ipv6El.hidden = true;
    }
  }

  const capsEl = q('wifi-caps-note');
  if (capsEl) {
    const notes = [];
    if (!writable) notes.push(t('ctl.wifi.readOnly', 'Controls are disabled in config; settings are read-only.'));
    const autoCap = wifiCap('autoConnect');
    if (autoCap.status === 'unsupported' || autoCap.status === 'unavailable') {
      notes.push(autoCap.reason || t('ctl.wifi.autoConnectUnavailable', 'Per-network Auto-connect toggle requires ConnMan busctl on this TV.'));
    }
    if (wifiData.wifiSwitchingLocked !== false) {
      notes.push(t('ctl.wifi.switchLockedNote', 'Switching to a different Wi-Fi network or disconnecting requires a verified Ethernet connection.'));
    }
    const report = caps.report || {};
    const unverified = Object.keys(report).filter(k => report[k] && report[k].status === 'unknown');
    if (unverified.length) {
      notes.push(t('ctl.wifi.unverifiedCaps', 'Some network actions have not been verified on this TV yet.'));
    }
    const blocked = Object.keys(report).filter(k => k !== 'autoConnect' && report[k] && (report[k].status === 'unsupported' || report[k].status === 'unavailable'));
    if (blocked.length) {
      notes.push(t('ctl.wifi.blockedCaps', 'Unavailable on this firmware: {list}.', { list: blocked.join(', ') }));
    }
    if (wifiData.lastRollbackFailure && wifiData.lastRollbackFailure.error) {
      notes.push(t('ctl.wifi.lastRollbackFailed', 'Last automatic rollback failed: {error}', { error: wifiData.lastRollbackFailure.error }));
    }
    capsEl.hidden = notes.length === 0;
    capsEl.textContent = notes.join(' ');
  }

  const bootChk = q('wifi-boot-reconnect');
  if (bootChk) {
    bootChk.checked = !!(wifiData.prefs && wifiData.prefs.wifiReconnectOnBoot);
    bootChk.disabled = !writable;
  }

  const btnCaps = {
    'wifi-scan-btn': 'wifiScan',
    'wifi-ip-save': wifiIpMode === 'manual' ? 'staticIpv4' : 'dhcp',
    'wifi-dhcp-restore': 'dhcp',
    'wifi-dns-save': 'dns',
    'wifi-dns-clear': 'dnsReset',
    'wifi-hidden-btn': 'wifiConnect'
  };
  const switchLocked = !(wifiData && wifiData.wifiSwitchingLocked === false);
  for (const id of Object.keys(btnCaps)) {
    const el = q(id);
    if (!el) continue;
    const cap = wifiCap(btnCaps[id]);
    const lockedHidden = id === 'wifi-hidden-btn' && switchLocked;
    el.disabled = !writable || !wifiCapUsable(btnCaps[id]) || lockedHidden;
    el.title = lockedHidden
      ? t('ctl.wifi.switchLockedShort', 'Switching Wi-Fi networks is temporarily disabled.')
      : (cap.reason || '');
  }

  if (active) {
    const ipIn = q('wifi-ip');
    const maskIn = q('wifi-netmask');
    const gwIn = q('wifi-gateway');
    const dns1In = q('wifi-dns1');
    const dns2In = q('wifi-dns2');
    if (ipIn && !ipIn.dataset.dirty) ipIn.value = active.address || '';
    if (maskIn && !maskIn.dataset.dirty) maskIn.value = active.netmask || '';
    if (gwIn && !gwIn.dataset.dirty) gwIn.value = active.gateway || '';
    if (dns1In && !dns1In.dataset.dirty) dns1In.value = (active.dns && active.dns[0]) || '';
    if (dns2In && !dns2In.dataset.dirty) dns2In.value = (active.dns && active.dns[1]) || '';
    const anyIpDirty = (ipIn && ipIn.dataset.dirty) || (maskIn && maskIn.dataset.dirty) || (gwIn && gwIn.dataset.dirty);
    if (!wifiIpModeDirty && !anyIpDirty) {
      wifiSetIpMode(active.method === 'manual' ? 'manual' : 'dhcp', false);
    }
  }
  wifiUpdateSummary();
  wifiUpdateRollbackBanner();
}

function wifiRenderList() {
  const host = q('wifi-list');
  if (!host) return;
  const writable = !!(wifiData && wifiData.writable);
  const st = wifiData && wifiData.status;
  const currentSsid = st && st.wifi && st.wifi.state === 'connected' && st.wifi.ssid ? st.wifi.ssid : null;
  const switchLocked = !(wifiData && wifiData.wifiSwitchingLocked === false);
  if (!wifiNetworks.length) {
    host.innerHTML = `<div class="wifi-empty">${esc(wifiScanned
      ? t('ctl.wifi.noneFound', 'No Wi-Fi networks found.')
      : t('ctl.wifi.tapScan', 'Press Scan to list nearby Wi-Fi networks.'))}</div>`;
    return;
  }
  host.innerHTML = wifiNetworks.map(n => {
    const selected = wifiSelectedSsid === n.ssid;
    const jssid = jsq(n.ssid);
    const sig = wifiSignalLabel(n.signal);
    const sec = wifiSecurityLabel(n.security, n.secured);
    const dot = n.connected ? '<span class="wifi-dot" aria-label="Connected"></span>' : '';
    const isDiffSsid = switchLocked && (!currentSsid || n.ssid !== currentSsid);
    // Small Connect / Disconnect button placed left of the Wi-Fi name when selected.
    let leftBtn = '';
    if (selected && writable) {
      if (n.connected) {
        const disCap = wifiCap('wifiDisconnect');
        const disLocked = !(wifiData && wifiData.disconnectLocked === false);
        const disAttr = (!wifiCapUsable('wifiDisconnect') || disLocked) ? ' disabled' : '';
        const disTitle = disLocked
          ? t('ctl.wifi.disconnectLockedShort', 'Disconnecting Wi-Fi requires a verified Ethernet connection.')
          : (disCap.reason || '');
        leftBtn = `<button type="button" class="wifi-row-btn" title="${esc(disTitle)}"${disAttr} onclick="event.stopPropagation();wifiDisconnect('${jssid}','${jsq(n.servicePath || '')}')">${esc(t('ctl.wifi.disconnect', 'Disconnect'))}</button>`;
      } else {
        const conCap = wifiCap('wifiConnect');
        const disabled = !wifiCapUsable('wifiConnect') || isDiffSsid;
        const conAttr = disabled ? ' disabled' : '';
        const conTitle = isDiffSsid
          ? t('ctl.wifi.switchLockedShort', 'Switching Wi-Fi networks is temporarily disabled.')
          : (conCap.reason || '');
        leftBtn = `<button type="button" class="wifi-row-btn is-good" title="${esc(conTitle)}"${conAttr} onclick="event.stopPropagation();wifiConnectRow('${jssid}')">${esc(t('ctl.wifi.connect', 'Connect'))}</button>`;
      }
    }
    let prompt = '';
    if (selected && !n.connected && n.secured && writable && !isDiffSsid) {
      const ow = wifiOverwriteSsid === n.ssid;
      const hint = ow
        ? t('ctl.wifi.overwriteHint', 'Already saved. Press Replace to overwrite password.')
        : (n.saved ? t('ctl.wifi.savedPassHint', 'Leave blank to use saved password') : t('ctl.wifi.passPlaceholder', 'Wi-Fi password'));
      prompt = `<form class="wifi-pass-form" onsubmit="event.preventDefault();wifiConnectRow('${jssid}', ${ow ? 'true' : 'false'});">
        <input type="password" id="wifi-pass-input" maxlength="64" autocomplete="new-password" placeholder="${esc(hint)}" aria-label="${esc(t('ctl.wifi.passPlaceholder', 'Wi-Fi password'))}">
        <button type="submit">${esc(ow ? t('ctl.wifi.replace', 'Replace') : t('ctl.wifi.connect', 'Connect'))}</button>
        <button type="button" onclick="wifiCancelSelect()">${esc(t('common.cancel', 'Cancel'))}</button>
      </form>`;
    }
    const badge = n.saved && !n.connected ? `<span>${esc(t('ctl.wifi.savedTag', 'Saved'))}</span>` : '';
    return `<div class="wifi-row${n.connected ? ' is-connected' : ''}">
      <div class="wifi-row-main" onclick="wifiSelectRow('${jssid}')">
        ${leftBtn}
        ${dot}
        <span class="wifi-name" translate="no">${esc(n.ssid)}</span>
        <span class="wifi-meta">${badge}<span>${esc(sec)}</span>${sig ? `<span>${esc(sig)}</span>` : ''}</span>
      </div>
      ${prompt}
    </div>`;
  }).join('');
}

function wifiRenderSaved() {
  const host = q('wifi-saved-list');
  if (!host) return;
  const saved = (wifiData && wifiData.savedWifi) || [];
  const caps = (wifiData && wifiData.capabilities) || {};
  const writable = !!(wifiData && wifiData.writable);
  const autoCap = wifiCap('autoConnect');
  const forgetCap = wifiCap('wifiForget');
  const autoUsable = wifiCapUsable('autoConnect');
  const forgetUsable = wifiCapUsable('wifiForget');
  if (!saved.length) {
    const savedCap = wifiCap('wifiSaved');
    const msgText = (savedCap.status === 'unsupported' || savedCap.status === 'unavailable')
      ? (savedCap.reason || t('ctl.wifi.savedUnavailable', 'Saved Wi-Fi networks are unavailable on this TV.'))
      : t('ctl.wifi.noSaved', 'No saved Wi-Fi networks reported.');
    host.innerHTML = `<div class="wifi-empty">${esc(msgText)}</div>`;
    return;
  }
  host.innerHTML = saved.map(s => {
    const jssid = jsq(s.ssid);
    const jpath = jsq(s.servicePath || '');
    const forgetting = wifiForgetSsid === s.ssid;
    const autoBtn = autoUsable
      ? `<button type="button" class="wifi-row-btn${s.autoConnect ? ' on' : ''}" title="${esc(autoCap.reason || '')}" ${writable ? '' : 'disabled'} onclick="wifiToggleAutoConnect('${jssid}','${jpath}',${s.autoConnect ? 'false' : 'true'})">${esc(s.autoConnect ? t('ctl.wifi.autoOn', 'Auto: On') : t('ctl.wifi.autoOff', 'Auto: Off'))}</button>`
      : '';
    const forgetBtn = `<button type="button" class="wifi-row-btn${forgetting ? ' is-bad' : ''}" title="${esc(forgetCap.reason || '')}" ${writable && forgetUsable ? '' : 'disabled'} onclick="wifiForget('${jssid}','${jpath}')">${esc(forgetting ? t('ctl.wifi.confirmForget', 'Confirm') : t('ctl.wifi.forget', 'Forget'))}</button>`;
    return `<div class="wifi-row">
      <div class="wifi-row-main">
        ${s.connected ? '<span class="wifi-dot" aria-label="Connected"></span>' : ''}
        <span class="wifi-name" translate="no">${esc(s.ssid)}</span>
        <span class="wifi-meta">${autoBtn}${forgetBtn}</span>
      </div>
    </div>`;
  }).join('');
}

function wifiSelectRow(ssid) {
  if (wifiSelectedSsid === ssid) {
    wifiSelectedSsid = null;
    wifiOverwriteSsid = null;
  } else {
    wifiSelectedSsid = ssid;
    wifiOverwriteSsid = null;
  }
  wifiSetError('');
  wifiRenderList();
}

function wifiCancelSelect() {
  wifiSelectedSsid = null;
  wifiOverwriteSsid = null;
  wifiRenderList();
}

async function wifiPost(endpoint, body) {
  const res = await fetch(api(endpoint), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {})
  });
  let data = null;
  try { data = await res.json(); } catch (e) {}
  return { status: res.status, ok: res.ok && data && data.ok !== false, data: data || {} };
}

async function wifiLoadStatus() {
  try {
    const res = await fetch(api('/api/network'), { cache: 'no-store' });
    const d = await res.json();
    if (!res.ok || !d || d.ok === false) throw new Error((d && d.error) || t('common.unknownError', 'unknown error'));
    wifiData = d;
    wifiRenderDetails();
    wifiRenderSaved();
    wifiRenderList();
    if (!wifiNetworks.length && d.savedWifi && d.savedWifi.length) {
      wifiNetworks = d.savedWifi.slice(0);
      wifiRenderList();
    }
  } catch (e) {
    wifiSetError(e.message);
  }
}

async function wifiScan(active) {
  if (wifiBusy) return;
  wifiSetBusy(true);
  wifiSetError('');
  wifiSetNote(active ? t('ctl.wifi.scanning', 'Scanning for Wi-Fi networks…') : '');
  try {
    const url = active ? '/api/network/wifi/scan' : '/api/network/wifi/list';
    const res = await fetch(api(url), { cache: 'no-store' });
    const d = await res.json();
    wifiScanned = true;
    if (Array.isArray(d.networks)) wifiNetworks = d.networks;
    if (!res.ok || !d.ok) {
      wifiSetError(d.error || t('ctl.wifi.scanFailed', 'Could not scan for Wi-Fi networks.'));
    } else if (d.warning) {
      wifiSetNote(d.warning);
    } else {
      wifiSetNote('');
    }
  } catch (e) {
    wifiSetError(e.message);
  }
  wifiSetBusy(false);
  wifiRenderList();
}

async function wifiConnectRow(ssid, overwrite) {
  const net = wifiNetworks.find(x => x.ssid === ssid);
  const passEl = q('wifi-pass-input');
  const password = passEl ? passEl.value : '';
  wifiSetError('');
  wifiSetNote(t('ctl.wifi.connecting', 'Connecting to {ssid}…', { ssid: ssid }));
  try {
    const r = await wifiPost('/api/network/wifi/connect', {
      ssid: ssid,
      password: password,
      securityType: net ? net.security : 'auto',
      overwriteSaved: !!overwrite
    });
    if (passEl) passEl.value = '';
    if (r.status === 409 && r.data.needsOverwriteConfirm) {
      wifiOverwriteSsid = ssid;
      wifiSetNote(r.data.error);
      wifiRenderList();
      return;
    }
    if (!r.ok) {
      wifiSetNote('');
      wifiSetError(r.data.error || t('ctl.wifi.connectFailed', 'Could not connect to Wi-Fi network.'));
      return;
    }
    wifiSelectedSsid = null;
    wifiOverwriteSsid = null;
    wifiSetNote(t('ctl.wifi.connectedNote', 'Connection request sent for {ssid}.', { ssid: ssid }));
    setTimeout(() => { wifiLoadStatus(); wifiScan(false); }, 1500);
  } catch (e) {
    wifiSetNote('');
    wifiSetError(e.message);
  }
}

async function wifiConnectHidden() {
  const ssidEl = q('wifi-hidden-ssid');
  const passEl = q('wifi-hidden-pass');
  const ssid = ssidEl ? ssidEl.value.trim() : '';
  const password = passEl ? passEl.value : '';
  if (!ssid) return wifiSetError(t('ctl.wifi.badSsid', 'Enter a Wi-Fi network name.'));
  wifiSetError('');
  wifiSetNote(t('ctl.wifi.connecting', 'Connecting to {ssid}…', { ssid: ssid }));
  const r = await wifiPost('/api/network/wifi/connect', {
    ssid: ssid,
    password: password,
    securityType: password ? 'psk' : 'none',
    hidden: true
  });
  if (passEl) passEl.value = '';
  if (!r.ok) {
    wifiSetNote('');
    return wifiSetError(r.data.error || t('ctl.wifi.connectFailed', 'Could not connect to Wi-Fi network.'));
  }
  if (ssidEl) ssidEl.value = '';
  wifiSetNote(t('ctl.wifi.connectedNote', 'Connection request sent for {ssid}.', { ssid: ssid }));
  setTimeout(() => { wifiLoadStatus(); wifiScan(false); }, 1500);
}

async function wifiDisconnect(ssid, servicePath) {
  wifiSetError('');
  const r = await wifiPost('/api/network/wifi/disconnect', { ssid: ssid, servicePath: servicePath });
  if (!r.ok) return wifiSetError(r.data.error || t('ctl.wifi.disconnectFailed', 'Could not disconnect Wi-Fi.'));
  wifiSelectedSsid = null;
  wifiSetNote(t('ctl.wifi.disconnectedNote', 'Wi-Fi disconnected.'));
  setTimeout(() => { wifiLoadStatus(); wifiScan(false); }, 1000);
}

async function wifiForget(ssid, servicePath) {
  if (wifiForgetSsid !== ssid) {
    wifiForgetSsid = ssid;
    wifiRenderSaved();
    return;
  }
  wifiForgetSsid = null;
  wifiSetError('');
  const r = await wifiPost('/api/network/wifi/forget', { ssid: ssid, servicePath: servicePath });
  if (!r.ok) return wifiSetError(r.data.error || t('ctl.wifi.forgetFailed', 'Could not remove saved Wi-Fi network.'));
  wifiSetNote(t('ctl.wifi.forgottenNote', 'Removed {ssid}.', { ssid: ssid }));
  wifiLoadStatus();
  wifiScan(false);
}

async function wifiToggleAutoConnect(ssid, servicePath, enabled) {
  wifiSetError('');
  const r = await wifiPost('/api/network/wifi/autoconnect', { ssid: ssid, servicePath: servicePath, enabled: !!enabled });
  if (!r.ok) return wifiSetError(r.data.error || t('ctl.wifi.autoConnectFailed', 'Could not update automatic connection.'));
  wifiLoadStatus();
}

async function wifiToggleBootReconnect(enabled) {
  wifiSetError('');
  const r = await wifiPost('/api/network/wifi/autoconnect', { wifiReconnectOnBoot: !!enabled });
  if (!r.ok) return wifiSetError(r.data.error || t('ctl.wifi.autoConnectFailed', 'Could not update automatic connection.'));
  wifiLoadStatus();
}

function wifiApplyStaticPreset() {
  const preset = (wifiData && wifiData.presets && wifiData.presets.staticIpv4) || {
    ip: '192.168.1.3', netmask: '255.255.255.0', gateway: '192.168.1.1'
  };
  wifiSetIpMode('manual');
  const ipIn = q('wifi-ip'), maskIn = q('wifi-netmask'), gwIn = q('wifi-gateway');
  if (ipIn) { ipIn.value = preset.ip; ipIn.dataset.dirty = '1'; }
  if (maskIn) { maskIn.value = preset.netmask; maskIn.dataset.dirty = '1'; }
  if (gwIn) { gwIn.value = preset.gateway; gwIn.dataset.dirty = '1'; }
  wifiHideMismatch();
}

function wifiApplyCloudflarePreset() {
  const cf = (wifiData && wifiData.presets && wifiData.presets.dnsCloudflare) || ['1.1.1.1', '1.0.0.1'];
  const d1 = q('wifi-dns1'), d2 = q('wifi-dns2');
  if (d1) { d1.value = cf[0] || ''; d1.dataset.dirty = '1'; }
  if (d2) { d2.value = cf[1] || ''; d2.dataset.dirty = '1'; }
}

async function wifiSaveIpv4(confirmMismatch) {
  wifiSetError('');
  wifiHideMismatch();
  const payload = { method: wifiIpMode, confirmMismatch: !!confirmMismatch };
  if (wifiIpMode === 'manual') {
    payload.address = (q('wifi-ip') && q('wifi-ip').value.trim()) || '';
    payload.netmask = (q('wifi-netmask') && q('wifi-netmask').value.trim()) || '';
    payload.gateway = (q('wifi-gateway') && q('wifi-gateway').value.trim()) || '';
  }
  const r = await wifiPost('/api/network/ipv4', payload);
  if (r.status === 409 && r.data.requiresConfirm) {
    const box = q('wifi-mismatch-box');
    const txt = q('wifi-mismatch-text');
    if (box && txt) {
      txt.textContent = r.data.error;
      box.hidden = false;
    }
    return;
  }
  if (!r.ok) return wifiSetError(r.data.error || t('ctl.wifi.ipv4Failed', 'Could not update IPv4 settings.'));
  wifiIpModeDirty = false;
  for (const id of ['wifi-ip', 'wifi-netmask', 'wifi-gateway']) {
    const el = q(id);
    if (el) delete el.dataset.dirty;
  }
  wifiSetNote(t('ctl.wifi.ipv4Saved', 'IPv4 settings updated.'));
  wifiLoadStatus();
}

async function wifiRestoreDhcp() {
  wifiSetError('');
  wifiHideMismatch();
  const r = await wifiPost('/api/network/dhcp', {});
  wifiIpModeDirty = false;
  if (!r.ok) {
    if (r.data && r.data.partial) {
      wifiSetNote(r.data.warning || t('ctl.wifi.dhcpPartial', 'IPv4 restored to DHCP, but DNS reset failed.'));
      return wifiLoadStatus();
    }
    return wifiSetError(r.data.error || t('ctl.wifi.dhcpFailed', 'Could not restore DHCP.'));
  }
  for (const id of ['wifi-ip', 'wifi-netmask', 'wifi-gateway', 'wifi-dns1', 'wifi-dns2']) {
    const el = q(id);
    if (el) delete el.dataset.dirty;
  }
  wifiSetNote(r.data.warning || t('ctl.wifi.dhcpRestored', 'Restored automatic DHCP settings.'));
  wifiLoadStatus();
}

async function wifiSaveDns() {
  wifiSetError('');
  const dns = [];
  const d1 = q('wifi-dns1') ? q('wifi-dns1').value.trim() : '';
  const d2 = q('wifi-dns2') ? q('wifi-dns2').value.trim() : '';
  if (d1) dns.push(d1);
  if (d2) dns.push(d2);
  const r = await wifiPost('/api/network/dns', { dns: dns });
  if (!r.ok) return wifiSetError(r.data.error || t('ctl.wifi.dnsFailed', 'Could not update DNS servers.'));
  wifiSetNote(t('ctl.wifi.dnsSaved', 'DNS servers updated.'));
  wifiLoadStatus();
}

async function wifiClearDns() {
  wifiSetError('');
  const r = await wifiPost('/api/network/dns', { dns: [] });
  if (!r.ok) return wifiSetError(r.data.error || t('ctl.wifi.dnsFailed', 'Could not update DNS servers.'));
  for (const id of ['wifi-dns1', 'wifi-dns2']) {
    const el = q(id);
    if (el) delete el.dataset.dirty;
  }
  wifiSetNote(t('ctl.wifi.dnsCleared', 'Switched back to automatic DNS.'));
  wifiLoadStatus();
}

async function wifiConfirmChange() {
  const r = await wifiPost('/api/network/confirm', {});
  if (!r.ok) return wifiSetError(r.data.error || t('common.unknownError', 'unknown error'));
  wifiSetNote(t('ctl.wifi.confirmed', 'IPv4 settings confirmed.'));
  wifiLoadStatus();
}

async function wifiRollbackNow() {
  const r = await wifiPost('/api/network/rollback', {});
  if (!r.ok && !(r.data && r.data.partial)) return wifiSetError(r.data.error || t('ctl.wifi.rollbackFailed', 'Could not restore previous settings.'));
  wifiIpModeDirty = false;
  for (const id of ['wifi-ip', 'wifi-netmask', 'wifi-gateway', 'wifi-dns1', 'wifi-dns2']) {
    const el = q(id);
    if (el) delete el.dataset.dirty;
  }
  wifiSetNote((r.data && r.data.warning) || t('ctl.wifi.reverted', 'Previous network settings restored.'));
  wifiLoadStatus();
}

function loadControlWifi() {
  const disc = q('disc-wifi');
  if (!disc || !disc.open) return;
  wifiLoadStatus();
  if (!wifiScanned) wifiScan(true);
}

function wifiStats(d) {
  if (!d || wifiData) return;
  const cur = q('ctl-wifi-cur');
  if (cur) cur.textContent = d.ssid || '';
}

(function initWifiUi() {
  const disc = q('disc-wifi');
  if (!disc) return;
  disc.addEventListener('toggle', loadControlWifi);
  for (const id of ['wifi-ip', 'wifi-netmask', 'wifi-gateway', 'wifi-dns1', 'wifi-dns2']) {
    const el = q(id);
    if (el) el.addEventListener('input', () => { el.dataset.dirty = '1'; });
  }
})();
