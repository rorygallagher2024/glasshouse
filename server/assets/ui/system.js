// HDMI diagnostics, processes and CPU use.

let currentHdmiInputs = null;
let currentHdmiDiag = null;
let currentColSpace = null;
let currentHdmiEarcPort = null;

function renderHdmiJackSvg() {
  return `<svg class="port-jack" viewBox="0 0 26 15" width="22" height="13" aria-hidden="true">` +
    `<path d="M 3,2 H 23 V 8 L 20,13 H 6 L 3,8 Z" fill="none" stroke="currentColor" stroke-width="1.3"/>` +
    `<rect x="7" y="5" width="12" height="2" rx="0.5" fill="currentColor"/>` +
  `</svg>`;
}

function formatColorDepth(cd) {
  if (!cd) return '';
  const m = String(cd).match(/^(\d+)\s*-?\s*(?:bit)?$/i);
  return m ? m[1] + '-bit' : String(cd);
}

function renderHdmiPort(i, diag, colSpace) {
  const s = i.signal;
  const isEarc = i.earc !== undefined ? i.earc : (currentHdmiEarcPort ? i.port === currentHdmiEarcPort : i.port === 2);
  const earcBadge = isEarc ? '<span class="port-cap" translate="no">eARC</span>' : '';
  const jackSvg = renderHdmiJackSvg();

  if (!s && !i.deviceSeen) {
    // A cable in the port with nothing on its other end, where the TV can tell.
    const emptyState = i.cableOnly ? t('metrics.hdmi.cableOnly', 'Cable only') : t('metrics.hdmi.empty', 'Empty');
    const unconnected = i.cableOnly ? t('metrics.hdmi.noDevice', 'Nothing on the other end') : t('metrics.hdmi.unconnected', 'Unconnected');
    return `<div class="port empty">` +
           `<div class="ptop">` +
             `<span class="pn num">${i.port}</span>` +
             `<div class="pstatus-wrap">${earcBadge}${jackSvg}<span class="pst">${emptyState}</span></div>` +
           `</div>` +
           `<div class="pl empty">${unconnected}</div>` +
           `</div>`;
  }

  const cls = i.active ? 'port live' : 'port seen';
  const state = i.active ? t('metrics.hdmi.active', 'Active') : t('metrics.hdmi.idle', 'Idle');
  const isMatchDiag = i.active || (diag && diag.port === i.port);

  const badges = [];
  if (s) {
    if (s.resolution) {
      const mode = [s.resolution.replace('x', '×'),
                    s.refreshHz ? s.refreshHz + ' Hz' : null,
                    s.interlaced ? t('metrics.hdmi.interlaced', 'interlaced') : null].filter(Boolean).join(' · ');
      badges.push(`<span class="hdmi-badge res num">${esc(mode)}</span>`);
    }
    const colorDepth = formatColorDepth(s.colorDepth);
    if (isMatchDiag && diag) {
      if (diag.phy_mode) badges.push(`<span class="hdmi-badge">${esc(diag.phy_mode)}</span>`);
      if (diag.chroma) badges.push(`<span class="hdmi-badge">${esc(diag.chroma)}</span>`);
      if (colorDepth) badges.push(`<span class="hdmi-badge">${esc(colorDepth)}</span>`);
      if (diag.hdcp && diag.hdcp !== 'None') badges.push(`<span class="hdmi-badge">HDCP ${esc(diag.hdcp.replace(/^HDCP\s*/i, ''))}</span>`);
      if (colSpace) badges.push(`<span class="hdmi-badge">${esc(colSpace)}</span>`);
      if (s.pixelClockMhz) badges.push(`<span class="hdmi-badge num">${s.pixelClockMhz} MHz</span>`);
      if (diag.allm) badges.push(`<span class="hdmi-badge feat" translate="no">ALLM</span>`);
      if (diag.vrr) badges.push(`<span class="hdmi-badge feat green" translate="no">VRR</span>`);
      if (diag.qms) badges.push(`<span class="hdmi-badge feat" translate="no">QMS</span>`);
    } else {
      if (colorDepth) badges.push(`<span class="hdmi-badge">${esc(colorDepth)}</span>`);
      if (s.pixelClockMhz) badges.push(`<span class="hdmi-badge num">${s.pixelClockMhz} MHz</span>`);
    }
  }

  const detailsHtml = badges.length
    ? `<div class="pbadges">${badges.join('')}</div>`
    : `<div class="pd">${t('metrics.hdmi.noSignal', 'Device seen, no signal')}</div>`;

  return `<div class="${cls}">` +
         `<div class="ptop">` +
           `<span class="pn num">${i.port}</span>` +
           `<div class="pstatus-wrap">${earcBadge}${jackSvg}<span class="pst">${state}</span></div>` +
         `</div>` +
         `<div class="pl">${esc(i.label)}</div>` +
         detailsHtml +
         `</div>`;
}

function renderHdmiGrid() {
  const grid = q('hdmi-grid');
  if (!grid || !currentHdmiInputs) return;
  grid.innerHTML = currentHdmiInputs.map(i => renderHdmiPort(i, currentHdmiDiag, currentColSpace)).join('');
}

function renderHdmiDiag(diag, colSpace) {
  currentHdmiDiag = diag;
  currentColSpace = colSpace;
  if (currentHdmiInputs) renderHdmiGrid();
  const el = q('hdmi-diag-row');
  if (el) el.hidden = true;
}

async function loadHdmi() {
  try {
    const r = await fetch(api('/api/hdmi'), { cache: 'no-store' });
    const d = await r.json();
    currentHdmiInputs = d.inputs;
    currentHdmiEarcPort = d.earcPort || null;
    const act = d.inputs.find(i => i.active);
    q('hdmi-cur').textContent = ': ' + (act ? act.label : t('metrics.hdmi.noInput', 'no active input'));
    renderHdmiGrid();
    if (typeof renderHdmiLinks === 'function') renderHdmiLinks(d);
  } catch (e) {
    q('hdmi-grid').innerHTML = `<div class="sub">${esc(t('metrics.hdmi.failed', 'Could not read HDMI state \u2014 {error}', { error: e.message }))}</div>`;
  }
}

// Always on screen now, so it loads when the tab it sits on does.
let hdmiLoaded = false;
function loadHdmiOnce() {
  if (hdmiLoaded) return;
  hdmiLoaded = true;
  loadHdmi();
}

function processOwner(p) {
  return p.shared ? t('metrics.processes.shared', 'Shared system process') : p.appName || '';
}

function processLabel(p) {
  const owner = processOwner(p);
  const pid = typeof p.pid === 'number' ? `<span class="p-pid">${p.pid}</span>` : '';
  const title = owner ? `<strong>${esc(owner)}</strong>` : '';
  return `<div class="p-name">${title}<bdi>${esc(p.name)}</bdi>${pid}</div>`;
}

function usageTone(pct, warn, crit) {
  if (pct >= crit) return 'bad';
  if (pct >= warn) return 'warn';
  return 'good';
}

async function loadProcesses() {
  try {
    const r = await fetch(api('/api/processes'), { cache: 'no-store' });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || 'failed');
    q('proc-cur').textContent = t('metrics.processes.summary', '{count} running · {mb} MB resident',
      { count: d.count, mb: d.totalMb.toLocaleString() });
    const ramMb = d.ramMb || (typeof lastMemTotalMb === 'number' ? lastMemTotalMb : 0) || d.totalMb;
    q('proc-list').innerHTML = d.top.map(p => {
      const pct = ramMb > 0 ? (p.mb / ramMb) * 100 : null;
      const pctHtml = pct !== null
        ? ` <span class="p-pct ${usageTone(pct, 5, 15)}">${pct.toFixed(1)}%</span>`
        : '';
      return `<div class="proc">${processLabel(p)}` +
        `<div class="p-mb">${p.mb.toFixed(1)} MB${pctHtml}</div></div>`;
    }).join('');
  } catch (e) {
    q('proc-list').innerHTML =
      `<div class="sub">${esc(t('metrics.processes.failed', 'Could not read the process list \u2014 {error}', { error: e.message }))}</div>`;
  }
}

let cpuTimer = null;
let cpuInFlight = false;

async function loadCpu() {
  // Each read holds the request open for the length of the sample, so a slow
  // one must not have a second stacked behind it.
  if (cpuInFlight) return;
  cpuInFlight = true;
  if (!q('cpu-list').firstChild) q('cpu-list').innerHTML = `<div class="sub">${esc(t('metrics.cpu.measuring', 'Measuring\u2026'))}</div>`;
  try {
    const r = await fetch(api('/api/cpu'), { cache: 'no-store' });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || 'failed');
    q('cpu-cur').textContent = t('metrics.cpu.summary', '{busy}% busy · {active} active', { busy: d.busy.toFixed(1), active: d.active });
    q('cpu-list').innerHTML = d.top.length
      ? d.top.map(p =>
          `<div class="proc">${processLabel(p)}` +
          `<div class="p-mb ${usageTone(p.pct, 10, 25)}">${p.pct.toFixed(1)}%</div></div>`).join('')
      : `<div class="sub">${esc(t('metrics.cpu.idle', 'Nothing used any CPU over the sample.'))}</div>`;
  } catch (e) {
    q('cpu-list').innerHTML =
      `<div class="sub">${esc(t('metrics.cpu.failed', 'Could not measure CPU usage \u2014 {error}', { error: e.message }))}</div>`;
  } finally {
    cpuInFlight = false;
  }
}

/*
 * Measured while the panel is open and not otherwise: every read costs the TV
 * two passes over /proc and holds a request open for the sample itself, which
 * is not worth spending on a panel nobody is looking at.
 */
let metricsSubView = 'overview';

function startCpuPolling() {
  if (cpuTimer) return;
  loadCpu();
  cpuTimer = setInterval(loadCpu, 3000);
}

function stopCpuPolling() {
  if (!cpuTimer) return;
  clearInterval(cpuTimer);
  cpuTimer = null;
}

function cpuPanelOpen() {
  return typeof activeTab !== 'undefined' && activeTab === 'metrics' && metricsSubView === 'performance';
}

function setMetricsSubView(view) {
  const valid = ['overview', 'performance', 'storage', 'hdmi', 'watch', 'activity', 'advanced'];
  // System info was called Advanced, and held the process lists.
  if (view === 'info') view = 'advanced';
  metricsSubView = valid.indexOf(view) !== -1 ? view : 'overview';
  const pane = q('tab-metrics');
  if (pane) pane.setAttribute('data-metrics-view', metricsSubView);
  const nav = q('metrics-subnav');
  if (nav) {
    nav.querySelectorAll('[role="tab"]').forEach(btn => {
      btn.classList.toggle('on', btn.getAttribute('data-metrics-view') === metricsSubView);
    });
    if (typeof syncSubtabs === 'function') syncSubtabs(nav);
  }
  if (activeTab === 'metrics' && metricsSubView === 'watch') watchPolling(true);
  if (metricsSubView === 'overview' && typeof relayout === 'function') relayout(false);
  if (cpuPanelOpen()) {
    loadProcesses();
    startCpuPolling();
  } else {
    stopCpuPolling();
  }
  if (typeof perfViewChanged === 'function') perfViewChanged();
  if (typeof tvActivityViewChanged === 'function') tvActivityViewChanged();
  if (typeof storageViewChanged === 'function') storageViewChanged();
  if (typeof hdmiViewChanged === 'function') hdmiViewChanged();
  if (typeof sysinfoViewChanged === 'function') sysinfoViewChanged();
}

// The System tab's views: ?open= names one, and search opens the one a setting is in.
function setAdvSubView(view) {
  const pane = q('advpane'), nav = q('adv-subnav');
  if (!pane || !nav || !nav.querySelector('[data-adv-view="' + view + '"]')) return;
  pane.setAttribute('data-adv-view', view);
  nav.querySelectorAll('[role="tab"]').forEach(btn => {
    btn.classList.toggle('on', btn.getAttribute('data-adv-view') === view);
  });
  syncSubtabs(nav);
}

// Leaves out a view this TV has nothing for, once its settings have been asked for.
let advAsked = false;
function syncAdvSubTabs() {
  if (!advAsked) return;
  document.querySelectorAll('#adv-subnav [data-adv-view]').forEach(btn => {
    const view = document.querySelector('#advpane [data-adv-sub="' + btn.getAttribute('data-adv-view') + '"]');
    btn.hidden = !view.querySelector('.pv-sec:not([hidden]),#idle-off-table:not([hidden])');
  });
}
