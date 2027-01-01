// Server > Advanced > Network > DNS servers: whole-TV automatic or custom DNS
// with preflight validation, local-resolver verification, and automatic rollback.

let tvDnsData = null;
let tvDnsBusy = false;
let tvDnsRequest = 0;

function dnsPreviewSvg(custom) {
  const paths = custom
    ? `<g fill="none" stroke="#30de61" stroke-width="1.8" stroke-linejoin="round">
        <path d="M50 37h48"/>
        <rect x="102" y="24" width="32" height="11" rx="2"/>
        <rect x="102" y="39" width="32" height="11" rx="2"/>
      </g>
      <circle cx="109" cy="29.5" r="1.8" fill="#30de61"/>
      <circle cx="109" cy="44.5" r="1.8" fill="#30de61"/>
      <path d="M116 29.5h12M116 44.5h12" stroke="rgba(255,255,255,.55)" stroke-width="1.6" stroke-linecap="round"/>`
    : `<g fill="none" stroke="#30de61" stroke-width="1.8" stroke-linejoin="round">
        <path d="M50 37h52"/>
        <rect x="102" y="34" width="32" height="12" rx="2"/>
        <path d="M110 34v-9M126 34v-9" stroke-linecap="round"/>
      </g>
      <circle cx="110" cy="40" r="1.8" fill="#30de61"/>
      <circle cx="118" cy="40" r="1.8" fill="rgba(255,255,255,.45)"/>
      <circle cx="126" cy="40" r="1.8" fill="rgba(255,255,255,.45)"/>`;
  return `<svg class="hm-ab-svg" viewBox="0 0 156 80" aria-hidden="true">${privacyPreviewTV()}${paths}</svg>`;
}

function dnsMarkDirty() {
  const input = q('tv-dns-input');
  const box = q('tv-dns-custom-box');
  if (input) input.dataset.dirty = '1';
  if (box) box.dataset.edit = 'yes';
  dnsSetResult('', '', false);
}

function dnsClearDirty() {
  const input = q('tv-dns-input');
  const box = q('tv-dns-custom-box');
  if (input) delete input.dataset.dirty;
  if (box) delete box.dataset.edit;
}

function dnsSetResult(text, tone, dismissible) {
  const el = q('tv-dns-result');
  const wrap = q('tv-dns-dismiss-wrap');
  if (!el) return;
  if (tone === 'err') noteError(el, text);
  else el.textContent = text || '';
  el.style.color = tone === 'ok' ? 'var(--green)' : '';
  el.hidden = !text;
  if (wrap) wrap.hidden = !(text && dismissible);
}

function dnsCard(custom, active, enabled) {
  const b = q(custom ? 'tv-dns-custom' : 'tv-dns-auto');
  if (!b) return;
  setPickCard(b, {
    picture: `<span class="hm-s hm-s-ab ab-ads">${dnsPreviewSvg(custom)}</span>`,
    on: active,
    disabled: !enabled,
    name: custom
      ? t('server.dns.custom', 'Custom')
      : t('server.dns.automatic', 'Automatic'),
    desc: custom
      ? t('server.dns.customDesc', 'Use up to three DNS server addresses of your choice (IPv4 or IPv6).')
      : t('server.dns.autoDesc', 'Default. Uses the DNS servers provided by your router.')
  });
}

function dnsDescribeCode(code) {
  if (code === 'timeout') return t('server.dns.errTimeout', 'timed out');
  if (code === 'unreachable') return t('server.dns.errUnreachable', 'unreachable');
  if (code === 'no_answer') return t('server.dns.errNoAnswer', 'answered with no records');
  if (code === 'bad_response') return t('server.dns.errBadResponse', 'unexpected reply');
  if (code === 'invalid_address') return t('server.dns.errInvalid', 'invalid address');
  return t('server.dns.errFailed', 'did not respond');
}

function dnsFormatChecks(checks) {
  if (!Array.isArray(checks) || !checks.length) return '';
  return checks.map(c => {
    if (c.ok) return c.latencyMs != null ? `${c.server} (${c.latencyMs} ms)` : c.server;
    return `${c.server} (${dnsDescribeCode(c.code)})`;
  }).join(', ');
}

function dnsFormatFailure(data) {
  let msg = (data && data.error) || t('server.dns.failed', 'Could not update DNS servers.');
  if (data && Array.isArray(data.checks) && data.checks.length) {
    msg += ' ' + dnsFormatChecks(data.checks) + '.';
  }
  if (data && data.rollback) {
    msg += data.rollback.ok
      ? ' ' + t('server.dns.rollbackOk', 'Previous DNS settings were restored.')
      : ' ' + t('server.dns.rollbackFailed', 'Automatic restore failed: {error}', { error: data.rollback.error || t('common.unknownError', 'unknown error') });
  }
  return msg;
}

function dnsCanWrite() {
  if (!tvDnsData || tvDnsBusy || tvDnsData.busy || !tvDnsData.writable) return false;
  const st = tvDnsData.state || {};
  return !!tvDnsData.supported && !!st.connected && st.mode !== 'unknown';
}

function dnsRenderControls() {
  if (!tvDnsData) return;
  const st = tvDnsData.state || {};
  const canWrite = dnsCanWrite();
  const isCustom = st.mode === 'custom';
  const box = q('tv-dns-custom-box');
  const editing = !!(box && box.dataset.edit);

  dnsCard(false, st.mode === 'automatic' && !editing, canWrite);
  dnsCard(true, isCustom || editing, canWrite);

  if (box) box.hidden = !(isCustom || editing);
  const cancelBtn = q('tv-dns-cancel');
  if (cancelBtn) cancelBtn.hidden = !editing;

  const input = q('tv-dns-input');
  if (input) input.disabled = !canWrite;
  for (const id of ['tv-dns-save', 'tv-dns-preset-cf', 'tv-dns-preset-quad9', 'tv-dns-preset-google']) {
    const el = q(id);
    if (el) el.disabled = !canWrite;
  }
}

function dnsRender() {
  if (!tvDnsData) return;
  const st = tvDnsData.state || {};
  const servers = Array.isArray(st.servers) ? st.servers : [];

  const summary = q('tv-dns-summary');
  if (summary) {
    if (st.mode === 'custom' && st.configuredServers && st.configuredServers.length) {
      summary.textContent = st.configuredServers.join(', ');
    } else if (st.mode === 'automatic') {
      summary.textContent = t('server.dns.automatic', 'Automatic');
    } else if (servers.length) {
      summary.textContent = servers.join(', ');
    } else {
      summary.textContent = t('server.dns.unavailableShort', 'Unavailable');
    }
  }

  const note = q('tv-dns-note');
  if (note) {
    let text = '';
    if (!tvDnsData.supported) {
      text = t('server.dns.unsupportedNote', 'Changing whole-TV DNS is not supported on this TV. You can still view the active DNS servers below, or set per-app DNS on the Apps tab.');
    } else if (!st.connected) {
      text = t('server.dns.disconnectedNote', 'No active network connection found.');
    } else if (!tvDnsData.writable) {
      text = t('server.dns.readOnly', 'Controls are disabled in server configuration; DNS settings are read-only.');
    }
    note.textContent = text;
    note.hidden = !text;
  }

  const input = q('tv-dns-input');
  if (input && !input.dataset.dirty) {
    const list = st.mode === 'custom' && st.configuredServers && st.configuredServers.length
      ? st.configuredServers
      : [];
    input.value = list.join(', ');
  }

  if (tvDnsData.criticalError && tvDnsData.criticalError.message) {
    dnsSetResult(
      t('server.dns.criticalError', 'Previous DNS restore failed: {error}. Restore DNS in LG Settings if needed.', { error: tvDnsData.criticalError.message }),
      'err',
      !!tvDnsData.writable
    );
  }

  const details = q('tv-dns-details');
  if (details) {
    const conn = !st.connected
      ? t('server.dns.disconnected', 'Disconnected')
      : st.interfaceType === 'wired'
        ? t('server.dns.ethernet', 'Ethernet')
        : st.interfaceType === 'wifi'
          ? (st.ssid ? `${t('server.dns.wifi', 'Wi-Fi')} · ${st.ssid}` : t('server.dns.wifi', 'Wi-Fi'))
          : t('server.dns.connected', 'Connected');
    const activeDns = servers.length ? servers.join(' · ') : t('server.dns.none', 'None reported');
    details.innerHTML =
      '<div>' + pvRow(esc(t('server.dns.connection', 'Connection')), '', '<span style="overflow-wrap:anywhere">' + esc(conn) + '</span>') + '</div>' +
      '<div>' + pvRow(esc(t('server.dns.active', 'Active DNS')), '', '<span style="overflow-wrap:anywhere" translate="no">' + esc(activeDns) + '</span>') + '</div>';
  }

  dnsRenderControls();
}

function dnsEditCustom() {
  if (!dnsCanWrite()) return;
  const box = q('tv-dns-custom-box');
  if (!box) return;
  box.dataset.edit = 'yes';
  box.hidden = false;
  dnsSetResult('', '', false);
  dnsRenderControls();
  const input = q('tv-dns-input');
  if (input) input.focus();
}

function dnsCancelCustom() {
  dnsClearDirty();
  dnsSetResult('', '', false);
  if (tvDnsData) dnsRender();
  const auto = q('tv-dns-auto');
  if (auto && tvDnsData && tvDnsData.state && tvDnsData.state.mode === 'automatic') auto.focus();
}

function dnsApplyPreset(name) {
  if (!dnsCanWrite()) return;
  const presets = (tvDnsData && tvDnsData.presets) || {
    cloudflare: ['1.1.1.1', '1.0.0.1'],
    quad9: ['9.9.9.9', '149.112.112.112'],
    google: ['8.8.8.8', '8.8.4.4']
  };
  const list = presets[name];
  if (!Array.isArray(list)) return;
  const box = q('tv-dns-custom-box');
  const input = q('tv-dns-input');
  if (box) box.dataset.edit = 'yes';
  if (input) {
    input.value = list.join(', ');
    input.dataset.dirty = '1';
    input.focus();
  }
  dnsSetResult('', '', false);
  dnsRenderControls();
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
  const box = q('tv-dns-box'), pane = q('serverpane');
  if (!box || (!box.open && (!pane || pane.hidden || pane.getAttribute('data-server-view') !== 'advanced'))) return;
  const id = ++tvDnsRequest;
  try {
    const res = await fetch(api('/api/network/dns'), { cache: 'no-store' });
    const d = await res.json();
    if (id !== tvDnsRequest) return;
    if (!res.ok || !d || d.ok === false) throw new Error((d && d.error) || t('common.unknownError', 'unknown error'));
    tvDnsData = d;
    dnsRender();
  } catch (e) {
    if (id !== tvDnsRequest) return;
    dnsSetResult(e.message, 'err', false);
  }
}

async function dnsChooseAutomatic() {
  if (!dnsCanWrite()) return;
  const st = (tvDnsData && tvDnsData.state) || {};
  if (st.mode === 'automatic') {
    dnsCancelCustom();
    return;
  }
  tvDnsBusy = true;
  dnsRenderControls();
  dnsSetResult(t('server.dns.restoring', 'Restoring automatic DNS…'), '', false);
  try {
    const r = await dnsPost('/api/network/dns/automatic', {});
    if (!r.ok) {
      dnsSetResult(dnsFormatFailure(r.data), 'err', false);
    } else {
      dnsClearDirty();
      dnsSetResult(t('server.dns.restored', 'Automatic DNS restored.'), 'ok', false);
    }
  } catch (e) {
    dnsSetResult(e.message, 'err', false);
  }
  tvDnsBusy = false;
  await loadTvDns();
}

async function dnsSaveCustom() {
  if (!dnsCanWrite()) return;
  const input = q('tv-dns-input');
  const raw = input ? input.value.trim() : '';
  if (!raw) {
    dnsSetResult(t('server.dns.enterOne', 'Enter at least one DNS server address.'), 'err', false);
    return;
  }
  tvDnsBusy = true;
  dnsRenderControls();
  dnsSetResult(t('server.dns.applying', 'Testing and saving DNS servers…'), '', false);
  try {
    const r = await dnsPost('/api/network/dns', { mode: 'custom', servers: raw });
    if (!r.ok) {
      dnsSetResult(dnsFormatFailure(r.data), 'err', false);
    } else {
      dnsClearDirty();
      dnsSetResult(t('server.dns.applied', 'Custom DNS saved and verified.'), 'ok', false);
    }
  } catch (e) {
    dnsSetResult(e.message, 'err', false);
  }
  tvDnsBusy = false;
  await loadTvDns();
}

async function dnsDismissError() {
  if (tvDnsBusy) return;
  try {
    await dnsPost('/api/network/dns/dismiss', {});
    if (tvDnsData) tvDnsData.criticalError = null;
    dnsSetResult('', '', false);
  } catch (e) {
    dnsSetResult(e.message, 'err', false);
  }
}
