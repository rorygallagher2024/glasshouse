// System > Whole-TV DNS: automatic or custom DNS with preflight validation,
// read-back verification, health check, and automatic rollback.

let tvDnsData = null;
let tvDnsMode = 'automatic';
let tvDnsModeDirty = false;
let tvDnsBusy = false;

function dnsSetStatus(text) {
  const el = q('tvdns-status');
  if (!el) return;
  el.textContent = text || '';
  el.hidden = !text;
}

function dnsSetError(text) {
  const el = q('tvdns-error');
  if (!el) return;
  if (!text && tvDnsData && tvDnsData.criticalError && tvDnsData.criticalError.message) {
    text = t('adv.dns.criticalError', 'Rollback failed: {error}. Restore DNS manually in LG Settings.', { error: tvDnsData.criticalError.message });
  }
  el.textContent = text || '';
  el.hidden = !text;
}

function dnsSetBusy(on) {
  tvDnsBusy = !!on;
  for (const id of ['tvdns-mode-auto', 'tvdns-mode-custom', 'tvdns-save', 'tvdns-cf', 'tvdns-restore', 'tvdns-1', 'tvdns-2', 'tvdns-3']) {
    const el = q(id);
    if (el) el.disabled = tvDnsBusy;
  }
  if (!tvDnsBusy) dnsRenderControls();
}

function dnsSetMode(mode, fromUser) {
  tvDnsMode = mode === 'custom' ? 'custom' : 'automatic';
  if (fromUser !== false) tvDnsModeDirty = true;
  const autoBtn = q('tvdns-mode-auto');
  const customBtn = q('tvdns-mode-custom');
  const form = q('tvdns-form');
  const autoActions = q('tvdns-auto-actions');
  if (autoBtn) {
    autoBtn.classList.toggle('on', tvDnsMode === 'automatic');
    autoBtn.setAttribute('aria-pressed', String(tvDnsMode === 'automatic'));
  }
  if (customBtn) {
    customBtn.classList.toggle('on', tvDnsMode === 'custom');
    customBtn.setAttribute('aria-pressed', String(tvDnsMode === 'custom'));
  }
  if (form) form.hidden = tvDnsMode !== 'custom';
  if (autoActions) autoActions.hidden = tvDnsMode !== 'automatic';
  dnsRenderControls();
}

function dnsRenderControls() {
  if (!tvDnsData) return;
  const caps = tvDnsData.capabilities || {};
  const writable = !!tvDnsData.writable;
  const serverBusy = !!tvDnsData.busy;
  const lockAll = tvDnsBusy || serverBusy || !writable;
  const customUsable = !!(caps.customDns && caps.customDns.status !== 'unavailable' && caps.customDns.status !== 'unsupported');
  const autoUsable = !!(caps.automaticDns && caps.automaticDns.status !== 'unavailable' && caps.automaticDns.status !== 'unsupported');

  const saveBtn = q('tvdns-save');
  if (saveBtn) {
    saveBtn.disabled = lockAll || !customUsable;
    saveBtn.title = (caps.customDns && caps.customDns.reason) || '';
  }
  const restoreBtn = q('tvdns-restore');
  if (restoreBtn) {
    restoreBtn.disabled = lockAll || !autoUsable;
    restoreBtn.title = (caps.automaticDns && caps.automaticDns.reason) || '';
  }
  const cfBtn = q('tvdns-cf');
  if (cfBtn) cfBtn.disabled = lockAll || !customUsable;
  for (const id of ['tvdns-mode-auto', 'tvdns-mode-custom', 'tvdns-1', 'tvdns-2', 'tvdns-3']) {
    const el = q(id);
    if (el) el.disabled = lockAll;
  }
}

function dnsRender() {
  if (!tvDnsData) return;
  const st = tvDnsData.state || {};
  const caps = tvDnsData.capabilities || {};

  const pill = q('tvdns-pill');
  if (pill) {
    if (st.mode === 'custom') {
      pill.textContent = t('adv.dns.pillCustom', 'Custom');
      pill.className = 'pill good';
    } else if (st.mode === 'automatic') {
      pill.textContent = t('adv.dns.pillAuto', 'Automatic');
      pill.className = 'pill idle';
    } else {
      pill.textContent = t('adv.dns.pillUnknown', 'Unknown');
      pill.className = 'pill warn';
    }
  }

  const cur = q('tvdns-current');
  if (cur) {
    const servers = Array.isArray(st.servers) && st.servers.length ? st.servers.join(', ') : t('adv.dns.none', 'None reported');
    const modeLabel = st.mode === 'custom'
      ? t('adv.dns.custom', 'Custom')
      : (st.mode === 'automatic' ? t('adv.dns.automatic', 'Automatic') : t('adv.dns.pillUnknown', 'Unknown'));
    const iface = st.interfaceType === 'wired' ? t('adv.dns.wired', 'Ethernet')
      : (st.interfaceType === 'wifi' ? (st.ssid || 'Wi-Fi') : t('adv.dns.noInterface', 'Disconnected'));
    cur.textContent = t('adv.dns.currentLine', 'Active: {mode} · {servers} · {iface}', { mode: modeLabel, servers: servers, iface: iface });
  }

  const anyDirty = ['tvdns-1', 'tvdns-2', 'tvdns-3'].some(id => {
    const el = q(id);
    return el && el.dataset.dirty;
  });
  if (!tvDnsModeDirty && !anyDirty) {
    dnsSetMode(st.mode === 'custom' ? 'custom' : 'automatic', false);
  }

  const list = st.mode === 'custom' && st.configuredServers && st.configuredServers.length
    ? st.configuredServers
    : (st.servers || []);
  ['tvdns-1', 'tvdns-2', 'tvdns-3'].forEach((id, idx) => {
    const el = q(id);
    if (el && !el.dataset.dirty) el.value = list[idx] || '';
  });

  if (tvDnsData.criticalError && tvDnsData.criticalError.message) {
    dnsSetError(t('adv.dns.criticalError', 'Rollback failed: {error}. Restore DNS manually in LG Settings.', { error: tvDnsData.criticalError.message }));
  }

  const notes = [];
  if (!tvDnsData.writable) notes.push(t('adv.dns.readOnly', 'Controls are disabled in config; DNS is read-only.'));
  if (caps.automaticDns && caps.automaticDns.status === 'unavailable') {
    notes.push(caps.automaticDns.reason || t('adv.dns.autoUnavailable', 'Restoring automatic DNS requires ConnMan D-Bus on this TV.'));
  }
  if ((caps.customDns && caps.customDns.status === 'unknown') || (caps.automaticDns && caps.automaticDns.status === 'unknown')) {
    notes.push(t('adv.dns.unverified', 'DNS write support has not been verified on this TV yet.'));
  }
  const capsEl = q('tvdns-caps');
  if (capsEl) {
    capsEl.textContent = notes.join(' ');
    capsEl.hidden = notes.length === 0;
  }

  dnsRenderControls();
}

function dnsApplyCloudflarePreset() {
  const cf = (tvDnsData && tvDnsData.presets && tvDnsData.presets.cloudflare) || ['1.1.1.1', '1.0.0.1'];
  const el1 = q('tvdns-1'), el2 = q('tvdns-2'), el3 = q('tvdns-3');
  if (el1) { el1.value = cf[0] || ''; el1.dataset.dirty = '1'; }
  if (el2) { el2.value = cf[1] || ''; el2.dataset.dirty = '1'; }
  if (el3) { el3.value = ''; el3.dataset.dirty = '1'; }
  dnsSetError('');
}

async function dnsPost(url, body) {
  const res = await fetch(api(url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {})
  });
  let data = null;
  try { data = await res.json(); } catch (e) {}
  return { ok: res.ok && data && data.ok !== false, status: res.status, data: data || {} };
}

async function loadTvDns() {
  try {
    const res = await fetch(api('/api/network/dns'), { cache: 'no-store' });
    const d = await res.json();
    if (!res.ok || !d || d.ok === false) throw new Error((d && d.error) || t('common.unknownError', 'unknown error'));
    tvDnsData = d;
    dnsRender();
    loadTvDnsHealth();
  } catch (e) {
    dnsSetError(e.message);
  }
}

function dnsHealthPart(label, obj) {
  if (!obj) return '';
  if (obj.status === 'ok') {
    const ms = obj.latencyMs != null ? ' (' + obj.latencyMs + ' ms)' : '';
    return label + ': ' + t('adv.dns.healthOk', 'OK') + ms;
  }
  if (obj.status === 'mismatch') return label + ': ' + t('adv.dns.healthMismatch', 'mismatch');
  if (obj.status === 'fail') return label + ': ' + t('adv.dns.healthFail', 'failed');
  return label + ': ' + t('adv.dns.healthUnavailable', 'unavailable');
}

function dnsRenderHealth(h) {
  const el = q('tvdns-health');
  if (!el) return;
  if (!h || !h.ok) { el.hidden = true; el.textContent = ''; return; }
  const parts = [];
  if (h.overall) {
    const label = h.overall === 'healthy' ? t('adv.dns.overallHealthy', 'Healthy')
      : (h.overall === 'degraded' ? t('adv.dns.overallDegraded', 'Degraded')
        : (h.overall === 'offline' ? t('adv.dns.overallOffline', 'Offline') : t('adv.dns.pillUnknown', 'Unknown')));
    parts.push(label);
  }
  if (h.internet) parts.push(dnsHealthPart(t('adv.dns.inetLabel', 'Internet'), h.internet));
  if (h.resolver) parts.push(dnsHealthPart(t('adv.dns.resolverLabel', 'Resolver'), h.resolver));
  if (h.dns && Array.isArray(h.dns.servers) && h.dns.servers.length) {
    parts.push(dnsFormatChecks(h.dns.servers));
  }
  el.textContent = parts.join(' · ');
  el.hidden = parts.length === 0;
}

async function loadTvDnsHealth() {
  try {
    const res = await fetch(api('/api/network/dns/health'), { cache: 'no-store' });
    const h = await res.json();
    if (res.ok && h && h.ok) dnsRenderHealth(h);
  } catch (e) {}
}

function dnsDescribeCode(code) {
  if (code === 'timeout') return t('adv.dns.errTimeout', 'timed out (no reply)');
  if (code === 'unreachable') return t('adv.dns.errUnreachable', 'unreachable (check internet connection or IP)');
  if (code === 'no_answer') return t('adv.dns.errNoAnswer', 'answered with no records');
  if (code === 'bad_response') return t('adv.dns.errBadResponse', 'unexpected response');
  if (code === 'invalid_address') return t('adv.dns.errInvalid', 'invalid address');
  return t('adv.dns.errFailed', 'did not respond');
}

function dnsFormatChecks(checks) {
  if (!Array.isArray(checks) || !checks.length) return '';
  return checks.map(c => {
    if (c.ok) {
      return c.latencyMs != null
        ? c.server + ' (' + c.latencyMs + ' ms)'
        : c.server + ' (' + t('adv.dns.ok', 'ok') + ')';
    }
    return c.server + ' (' + dnsDescribeCode(c.code) + ')';
  }).join(', ');
}

function dnsFormatFailure(data) {
  let msg = data.error || t('adv.dns.failed', 'DNS update failed.');
  if (Array.isArray(data.checks) && data.checks.length) {
    msg += ' ' + dnsFormatChecks(data.checks) + '.';
  } else if (data.details) {
    msg += ' (' + data.details + ')';
  }
  if (data.rollback) {
    msg += data.rollback.ok
      ? ' ' + t('adv.dns.rollbackOk', 'Previous DNS state was restored and verified.')
      : ' ' + t('adv.dns.rollbackFailed', 'Automatic rollback failed: {error}', { error: data.rollback.error || t('common.unknownError', 'unknown error') });
  }
  return msg;
}

async function dnsSaveCustom() {
  if (tvDnsBusy) return;
  const servers = ['tvdns-1', 'tvdns-2', 'tvdns-3']
    .map(id => q(id) ? q(id).value.trim() : '')
    .filter(Boolean);
  if (!servers.length) {
    return dnsSetError(t('adv.dns.enterOne', 'Enter at least one DNS server address.'));
  }
  dnsSetBusy(true);
  dnsSetError('');
  dnsSetStatus(t('adv.dns.applying', 'Validating and applying DNS servers…'));
  try {
    const r = await dnsPost('/api/network/dns', { mode: 'custom', servers: servers });
    if (!r.ok) {
      dnsSetStatus('');
      dnsSetError(dnsFormatFailure(r.data));
    } else {
      tvDnsModeDirty = false;
      for (const id of ['tvdns-1', 'tvdns-2', 'tvdns-3']) {
        const el = q(id);
        if (el) delete el.dataset.dirty;
      }
      const checked = dnsFormatChecks(r.data.checks);
      dnsSetStatus(checked
        ? t('adv.dns.appliedChecks', 'Custom DNS saved and verified: {checks}', { checks: checked })
        : t('adv.dns.applied', 'Custom DNS applied and verified.'));
    }
  } catch (e) {
    dnsSetStatus('');
    dnsSetError(e.message);
  }
  dnsSetBusy(false);
  loadTvDns();
}

async function dnsRestoreAutomatic() {
  if (tvDnsBusy) return;
  dnsSetBusy(true);
  dnsSetError('');
  dnsSetStatus(t('adv.dns.restoring', 'Restoring automatic DNS…'));
  try {
    const r = await dnsPost('/api/network/dns/automatic', {});
    if (!r.ok) {
      dnsSetStatus('');
      dnsSetError(dnsFormatFailure(r.data));
    } else {
      tvDnsModeDirty = false;
      for (const id of ['tvdns-1', 'tvdns-2', 'tvdns-3']) {
        const el = q(id);
        if (el) delete el.dataset.dirty;
      }
      const checked = dnsFormatChecks(r.data.checks);
      dnsSetStatus(checked
        ? t('adv.dns.restoredChecks', 'Automatic DNS restored and verified: {checks}', { checks: checked })
        : t('adv.dns.restored', 'Automatic DNS restored and verified.'));
    }
  } catch (e) {
    dnsSetStatus('');
    dnsSetError(e.message);
  }
  dnsSetBusy(false);
  loadTvDns();
}

(function initTvDnsUi() {
  for (const id of ['tvdns-1', 'tvdns-2', 'tvdns-3']) {
    const el = q(id);
    if (el) el.addEventListener('input', () => { el.dataset.dirty = '1'; });
  }
})();
