// The Tools tab: System logs and diagnostic tools.

let toolsSources = { system: true, glasshouse: true, kernel: false };
let toolsLimit = 100;
let toolsLevel = 'all';
let toolsQuery = '';
let toolsLive = true;
let toolsAutoScroll = true;
// Whether the log, on the page and in what Copy and Export give, has its
// private details taken out. On unless unticked: a log is most often copied,
// or photographed, to be posted somewhere public.
let toolsRedact = true;
let toolsEntries = [];
// The open row, by what it is rather than where: new lines on a live tab move
// every row, so a position would drift onto another entry.
let toolsExpandedKey = null;
const entryKey = e => e.source + '|' + e.ts + '|' + e.raw;
let toolsPollTimer = null;
// Tools' sub-tabs: 'logs' (System logs) or 'screenshots'.
let toolsSubView = 'logs';

function setToolsSubView(view) {
  toolsSubView = view === 'screenshots' ? 'screenshots' : 'logs';
  const pane = q('toolspane');
  if (pane) pane.setAttribute('data-tools-view', toolsSubView);
  document.querySelectorAll('#tools-subnav button[data-tools-view]').forEach(b => {
    const on = b.getAttribute('data-tools-view') === toolsSubView;
    b.classList.toggle('on', on);
  });
  if (typeof syncSubtabs === 'function') syncSubtabs(q('tools-subnav'));
  if (toolsSubView === 'logs' && activeTab === 'tools') { toolsAutoScroll = true; loadLogs(); }
  scheduleToolsPoll();
  if (typeof updateScreenshots === 'function') updateScreenshots();
}
let toolsInFlight = false;
let toolsMeta = null;
// Where the last read ended, so a poll is sent only what is new. Valid only
// for the sources and line limit it was read with.
let toolsCursor = '';
let toolsCursorKey = '';

function redactToolsText(str) {
  if (!str) return str;
  return String(str)
    .replace(/(:\/\/[^:]+:)[^@\s]+(@)/g, '$1<REDACTED>$2')
    .replace(/((\?|&)(?:k|token|key|api_key|auth)=)[^&\s"'`>]+/gi, '$1<REDACTED>')
    .replace(/(Bearer\s+)[A-Za-z0-9_\-\.]+/gi, '$1<REDACTED>')
    .replace(/(["']?(?:password|passwd|secret|client_secret|access_token|refresh_token)["']?\s*[:=]\s*["']?)[^"',\s}]+(["']?)/gi, '$1<REDACTED>$2')
    .replace(/(["']?(?:serial(?:_?number)?|device_?id|esn)["']?\s*[:=]\s*["']?)[A-Za-z0-9_-]{6,}(["']?)/gi, '$1<SERIAL>$2')
    .replace(/(["']?(?:zip_?code|post_?code|postal_?code|latitude|longitude)["']?\s*[:=]\s*["']?)[^"',}\r\n]+(["']?)/gi, '$1<LOCATION>$2')
    .replace(/(ssid["':=\s]+["'])[^\r\n"']*(["'])/gi, '$1<SSID>$2')
    .replace(/\b([0-9A-Fa-f]{2}[:-]){5}([0-9A-Fa-f]{2})\b/g, '<MAC>')
    .replace(/(?:\bfe80:[0-9a-fA-F:]+\b|\b(?:[0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{1,4}\b|\b[0-9a-fA-F]{1,4}::[0-9a-fA-F:]*\b)/gi, '<IPV6>')
    .replace(/\b(?!(?:127\.0\.0\.1|0\.0\.0\.0)\b)(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\b/g, '<IP>');
}

// An entry's texts as they are shown. The page is drawn again on every poll, so
// each entry is worked out once.
const toolsHidden = new WeakMap();
function shownEntry(e) {
  if (!toolsRedact) return e;
  let hidden = toolsHidden.get(e);
  if (!hidden) {
    hidden = { msg: redactToolsText(e.msg), proc: redactToolsText(e.proc), raw: redactToolsText(e.raw) };
    toolsHidden.set(e, hidden);
  }
  return hidden;
}

function setToolsRedact(on) {
  toolsRedact = !!on;
  renderToolsLogs();
}

function setToolsSwitch(id, on) {
  const btn = q(id);
  if (!btn) return;
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function formatLogTime(isoStr) {
  if (!isoStr) return '—';
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr.substring(11, 23) || isoStr;
    const pad = (n, len = 2) => String(n).padStart(len, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  } catch (e) {
    return isoStr;
  }
}

function levelShort(lvl) {
  if (!lvl) return 'INFO';
  const l = lvl.toLowerCase();
  if (l === 'error' || l === 'err') return 'ERR';
  if (l === 'warning' || l === 'warn') return 'WARN';
  if (l === 'debug') return 'DBG';
  return 'INFO';
}

function highlightText(text, qry) {
  const safe = esc(text || '');
  if (!qry) return safe;
  const escapedQry = qry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${escapedQry})`, 'gi');
  return safe.replace(re, '<mark class="log-hl">$1</mark>');
}

function extractJsonPayload(text) {
  if (!text) return null;
  const idx = text.indexOf('{');
  if (idx === -1) return null;
  const candidate = text.substring(idx).trim();
  try {
    return JSON.parse(candidate);
  } catch (e) {
    return null;
  }
}

function colorizeJson(obj) {
  const jsonStr = JSON.stringify(obj, null, 2);
  return esc(jsonStr).replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\\-]?\d+)?)/g, match => {
    let cls = 'json-num';
    if (/^"/.test(match)) {
      cls = /:$/.test(match) ? 'json-key' : 'json-str';
    } else if (/true|false/.test(match)) {
      cls = 'json-bool';
    } else if (/null/.test(match)) {
      cls = 'json-null';
    }
    return `<span class="${cls}">${match}</span>`;
  });
}

let debugExpiry = 0;
let debugRefresh = null;
let debugChanging = false;
let debugRevision = 0;

function renderToolsDebug() {
  clearTimeout(debugRefresh);
  const fixed = toolsMeta.debugConfigured;
  const left = Math.max(0, debugExpiry - Date.now());
  const on = fixed || left > 0;
  const btn = q('tools-debug-switch');
  q('tools-debug').hidden = !toolsMeta.debugAllowed && !on;
  btn.disabled = debugChanging || fixed || !toolsMeta.debugAllowed;
  btn.classList.toggle('idle', !on);
  btn.classList.toggle('good', !!on);
  btn.setAttribute('aria-pressed', String(!!on));
  q('tools-debug-description').hidden = !!fixed;
  btn.textContent = on ? t('common.on', 'On') : t('common.off', 'Off');
  const duration = q('tools-debug-duration');
  duration.hidden = on;
  duration.disabled = debugChanging;
  const status = q('tools-debug-left');
  status.hidden = !on;
  if (fixed) status.textContent = t('tools.debug.fixed', 'Enabled in server settings');
  else if (left) {
    const seconds = Math.ceil(left / 1000);
    status.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (!document.hidden && activeTab === 'tools' && toolsSubView === 'logs') {
      debugRefresh = setTimeout(renderToolsDebug, left % 1000 || 1000);
    }
  }
}

async function toggleToolsDebug() {
  if (debugChanging || !toolsMeta || toolsMeta.debugConfigured) return;
  const minutes = debugExpiry > Date.now() ? 0 : Number(q('tools-debug-duration').value);
  debugChanging = true;
  renderToolsDebug();
  try {
    const res = await (await fetch(api('/api/logs/debug'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ minutes })
    })).json();
    if (!res.ok) throw new Error();
    debugExpiry = Date.now() + res.debugMs;
  } catch (err) {
    showErr(t('common.actionFailed', 'Action failed'));
  } finally {
    debugRevision++;
    debugChanging = false;
    renderToolsDebug();
  }
}

async function loadLogs(silent = false) {
  if (toolsInFlight) return;
  toolsInFlight = true;
  const revision = debugRevision;
  if (!silent) {
    const list = q('tools-log-entries');
    if (list && !toolsEntries.length) {
      list.innerHTML = `<div class="tools-term-empty">${esc(t('tools.loading', 'Loading system logs...'))}</div>`;
    }
  }

  const activeSrcs = Object.keys(toolsSources).filter(k => toolsSources[k]);
  const srcParam = activeSrcs.length ? activeSrcs.join(',') : 'none';
  const key = srcParam + '|' + toolsLimit;
  const useSince = silent && toolsCursor && toolsCursorKey === key;
  const url = `/api/logs?sources=${encodeURIComponent(srcParam)}&limit=${toolsLimit}` +
    (useSince ? `&since=${encodeURIComponent(toolsCursor)}` : '');

  try {
    const res = await (await fetch(api(url), { cache: 'no-store' })).json();
    if (!res || !res.ok) {
      throw new Error((res && res.error) || 'Failed to fetch logs');
    }
    toolsMeta = res;
    if (!debugChanging && revision === debugRevision) {
      debugExpiry = Date.now() + (res.debugMs || 0);
      renderToolsDebug();
    }
    toolsCursor = res.cursor || '';
    toolsCursorKey = key;
    const fresh = res.entries || [];
    if (useSince && res.incremental) {
      if (fresh.length) {
        toolsEntries = toolsEntries.concat(fresh)
          .sort((a, b) => (a.boot || 0) - (b.boot || 0) || a.mono - b.mono)
          .slice(-toolsLimit);
      }
    } else {
      toolsEntries = fresh;
    }
    updateToolsStats();
    // An incremental poll that brought nothing leaves the list as it is.
    if (!(useSince && res.incremental && !fresh.length)) renderToolsLogs();
  } catch (e) {
    if (!silent) {
      const list = q('tools-log-entries');
      if (list) {
        list.innerHTML = `<div class="tools-term-empty text-err">${esc(e.message)}</div>`;
      }
    }
  } finally {
    toolsInFlight = false;
  }
}

function updateToolsStats() {
  if (!toolsMeta) return;
  const counts = { all: toolsEntries.length, errors: 0, warnings: 0, info: 0 };
  for (const entry of toolsEntries) {
    if (entry.level === 'error') counts.errors++;
    else if (entry.level === 'warning') counts.warnings++;
    else if (entry.level === 'info') counts.info++;
  }
  for (const key of Object.keys(counts)) {
    const el = q('tools-cnt-' + key);
    el.textContent = String(counts[key]);
    el.classList.toggle('nonzero', counts[key] > 0);
  }
  const refBtn = q('tools-refresh-btn');
  if (refBtn) refBtn.hidden = toolsLive;
}

function getFilteredEntries() {
  const qry = toolsQuery.toLowerCase().trim();
  return toolsEntries.filter(e => {
    if (toolsLevel === 'error' && e.level !== 'error') return false;
    if (toolsLevel === 'warning' && e.level !== 'warning') return false;
    if (toolsLevel === 'info' && e.level !== 'info') return false;

    if (qry) {
      const matchMsg = e.msg && e.msg.toLowerCase().includes(qry);
      const matchProc = e.proc && e.proc.toLowerCase().includes(qry);
      const matchSrc = e.source && e.source.toLowerCase().includes(qry);
      const matchRaw = e.raw && e.raw.toLowerCase().includes(qry);
      if (!matchMsg && !matchProc && !matchSrc && !matchRaw) return false;
    }
    return true;
  });
}

function renderToolsLogs() {
  const container = q('tools-log-entries');
  if (!container) return;

  const filtered = getFilteredEntries();
  const countEl = q('tools-search-count');
  if (countEl) {
    countEl.textContent = t('tools.showingCount', '{visible} of {total}', {
      visible: filtered.length,
      total: toolsEntries.length
    });
  }

  if (!filtered.length) {
    container.innerHTML = `
      <div class="tools-term-empty">
        <div>${esc(t('tools.empty', 'No log entries found matching the filter.'))}</div>
        ${toolsQuery || toolsLevel !== 'all' ? `<button type="button" class="pill" style="margin-top:12px" onclick="resetToolsFilters()">${esc(t('tools.clearFilter', 'Clear filter'))}</button>` : ''}
      </div>`;
    return;
  }

  let html = '';
  for (let i = 0; i < filtered.length; i++) {
    const e = filtered[i];
    const isExpanded = toolsExpandedKey === entryKey(e);
    const timeFormatted = formatLogTime(e.ts);
    const uptime = e.mono != null ? t('tools.uptimeOffset', '+{sec}s uptime', { sec: e.mono.toFixed(1) }) : '';
    const fullTimeTip = esc(e.ts + (uptime ? ' (' + uptime + ')' : ''));
    const lvl = levelShort(e.level);
    const shown = shownEntry(e);
    const displayMsg = shown.msg;
    // Glasshouse lines start with their process ("mqtt: ..."), which the
    // Process column already shows.
    const displayRaw = shown.raw;
    const displayProc = shown.proc;
    const rowMsg = displayProc && displayMsg && displayMsg.indexOf(displayProc + ': ') === 0
      ? displayMsg.slice(displayProc.length + 2) : displayMsg;

    let detailHtml = '';
    if (isExpanded) {
      const jsonPayload = extractJsonPayload(displayMsg);
      detailHtml = `
        <div class="log-detail" onclick="event.stopPropagation()">
          <div class="log-detail-meta">
            <div><span class="lbl">${esc(t('tools.col.time', 'Time'))}:</span> <code>${esc(e.ts)}</code></div>
            ${uptime ? `<div><span class="lbl">${esc(t('tools.uptime', 'Uptime'))}:</span> <code>${esc(uptime)}</code></div>` : ''}
            <div><span class="lbl">${esc(t('tools.col.source', 'Source'))}:</span> <code>${esc(e.source)}</code></div>
            <div><span class="lbl">${esc(t('tools.col.process', 'Process'))}:</span> <code>${esc(displayProc)}</code></div>
            <div><span class="lbl">${esc(t('tools.col.level', 'Level'))}:</span> <span class="log-lvl lvl-${lvl}">${lvl}</span></div>
          </div>
          <div class="log-detail-sec">
            <div class="log-detail-head">
              <span>${esc(t('tools.rawLine', 'Raw log line'))}</span>
              <button type="button" class="pill" onclick="copyToolsRaw(${i}, this)">${esc(t('tools.copyRaw', 'Copy raw'))}</button>
            </div>
            <pre class="log-raw-box"><code>${esc(displayRaw)}</code></pre>
          </div>
          ${jsonPayload ? `
          <div class="log-detail-sec">
            <div class="log-detail-head">
              <span>${esc(t('tools.structuredJson', 'Structured event payload'))}</span>
            </div>
            <pre class="log-json-box"><code>${colorizeJson(jsonPayload)}</code></pre>
          </div>` : ''}
        </div>`;
    }

    html += `
      <button type="button" aria-expanded="${isExpanded}" class="log-row lvl-${e.level}${isExpanded ? ' expanded' : ''}" data-idx="${i}" onclick="toggleToolsLogDetail(${i})">
        <span class="term-col term-col-time" title="${fullTimeTip}">${timeFormatted}</span>
        <span class="term-col term-col-src"><span class="log-src src-${esc(e.source)}">${esc(e.source)}</span></span>
        <span class="term-col term-col-lvl"><span class="log-lvl lvl-${lvl}">${lvl}</span></span>
        <span class="term-col term-col-proc" title="${esc(displayProc)}">${highlightText(displayProc, toolsQuery)}</span>
        <span class="term-col term-col-msg">${highlightText(rowMsg, toolsQuery)}</span>
      </button>
      ${detailHtml}`;
  }

  const focused = document.activeElement;
  const previous = container.contains(focused) && focused.matches('.log-row') &&
    container.renderedEntries[focused.dataset.idx];
  container.renderedEntries = filtered;
  const index = previous ? filtered.findIndex(entry => entryKey(entry) === entryKey(previous)) : -1;
  container.innerHTML = html;
  const focusedRow = index >= 0 && container.querySelector('[data-idx="' + index + '"]');

  if (focusedRow) focusedRow.focus({ preventScroll: true });
  if (toolsAutoScroll && !focusedRow) {
    container.scrollTop = container.scrollHeight;
  }
  setupToolsScrollListener();
  showToolsJump();
}

function toggleToolsSource(src) {
  toolsSources[src] = !toolsSources[src];
  const btn = document.querySelector(`.tools-src-btn[data-src="${src}"]`);
  if (btn) {
    btn.classList.toggle('active', toolsSources[src]);
    btn.classList.toggle('on', toolsSources[src]);
    btn.setAttribute('aria-pressed', toolsSources[src] ? 'true' : 'false');
  }
  toolsExpandedKey = null;
  loadLogs(false);
}

function setToolsLimit(lim) {
  toolsLimit = lim;
  document.querySelectorAll('.tools-lim-btn').forEach(b => {
    const isAct = parseInt(b.dataset.limit, 10) === lim;
    b.classList.toggle('active', isAct);
    b.classList.toggle('on', isAct);
  });
  toolsExpandedKey = null;
  loadLogs(false);
}

function setToolsLevelFilter(lvl) {
  if (toolsLevel === lvl) {
    toolsLevel = 'all';
  } else {
    toolsLevel = lvl;
  }
  document.querySelectorAll('.tools-lvl-btn').forEach(b => {
    const isAct = b.dataset.level === toolsLevel;
    b.setAttribute('aria-pressed', String(isAct));
    b.classList.toggle('active', isAct);
  });
  toolsExpandedKey = null;
  updateToolsStats();
  renderToolsLogs();
}

function onToolsSearchInput(val) {
  toolsQuery = val || '';
  const clearBtn = q('tools-search-clear');
  if (clearBtn) clearBtn.hidden = !toolsQuery;
  toolsExpandedKey = null;
  renderToolsLogs();
}

function clearToolsSearch() {
  const inp = q('tools-search-input');
  if (inp) {
    inp.value = '';
    inp.focus();
  }
  toolsQuery = '';
  const clearBtn = q('tools-search-clear');
  if (clearBtn) clearBtn.hidden = true;
  renderToolsLogs();
}

function resetToolsFilters() {
  clearToolsSearch();
  setToolsLevelFilter('all');
}

function toggleToolsLive() {
  toolsLive = !toolsLive;
  const dot = q('tools-live-dot');
  const txt = q('tools-live-text');
  const refBtn = q('tools-refresh-btn');
  setToolsSwitch('tools-live-btn', toolsLive);
  if (dot) dot.classList.toggle('paused', !toolsLive);
  if (txt) txt.textContent = toolsLive ? t('tools.live', 'Live') : t('tools.paused', 'Paused');
  if (refBtn) refBtn.hidden = toolsLive;
  scheduleToolsPoll();
}

function setAutoScroll(on) {
  toolsAutoScroll = !!on;
  setToolsSwitch('tools-autoscroll-btn', toolsAutoScroll);
  showToolsJump();
}

function toggleToolsAutoScroll() {
  if (!toolsAutoScroll) {
    scrollToolsToBottom();
  } else {
    setAutoScroll(false);
  }
}

function scrollToolsToBottom() {
  const container = q('tools-log-entries');
  if (container) {
    setAutoScroll(true);
    try {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    } catch (_) {
      container.scrollTop = container.scrollHeight;
    }
  }
}

function toggleToolsLogDetail(idx) {
  const e = getFilteredEntries()[idx];
  const key = e ? entryKey(e) : null;
  toolsExpandedKey = toolsExpandedKey === key ? null : key;
  renderToolsLogs();
}

// One line per entry, as Copy and Export both give it, with private details
// taken out while Redact is on.
function logLine(e) {
  const { msg, proc } = shownEntry(e);
  return `[${e.ts}] [${e.source.toUpperCase()}] [${levelShort(e.level)}] [${proc}] ${msg}`;
}

function copyToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) resolve();
      else reject(new Error('copy refused'));
    } catch (err) {
      reject(err);
    }
  });
}

async function copyToolsLogs() {
  const filtered = getFilteredEntries();
  if (!filtered.length) return;
  const lines = filtered.map(logLine);
  const text = lines.join('\n');
  try {
    await copyToClipboard(text);
    const btn = q('tools-copy-btn');
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = t('tools.copied', 'Copied!');
      btn.classList.add('good');
      setTimeout(() => {
        btn.textContent = orig;
        btn.classList.remove('good');
      }, 2000);
    }
  } catch (e) {
    showErr(t('tools.copyFailed', 'Could not copy the log lines.'));
  }
}

async function copyToolsRaw(idx, btn) {
  const filtered = getFilteredEntries();
  const e = filtered[idx];
  if (!e) return;
  const { raw } = shownEntry(e);
  try {
    await copyToClipboard(raw);
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = t('tools.copied', 'Copied!');
      btn.classList.add('good');
      setTimeout(() => {
        btn.textContent = orig;
        btn.classList.remove('good');
      }, 1500);
    }
  } catch (err) {
    showErr(t('tools.copyFailed', 'Could not copy the log lines.'));
  }
}

// LG's power timeout log, which names the service that did not answer when
// the TV last failed to suspend and restarted instead. It outlives that
// restart, so the export carries it even when the logs above start after it.
// Empty when the TV has none or does not answer in time.
async function powerTimeoutsSection() {
  try {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 3000) : null;
    const r = await (await fetch(api('/api/logs/power-timeouts'), { cache: 'no-store', signal: ctl ? ctl.signal : undefined })).json();
    if (timer) clearTimeout(timer);
    if (!r || !r.ok || !r.exists || !r.text) return '';
    const text = (toolsRedact ? redactToolsText(r.text) : r.text).replace(/\s+$/, '');
    if (!text) return '';
    return `\n\n# LG power timeouts (${r.path}${r.truncated ? ', last 32 KB' : ''})\n${text}\n`;
  } catch (e) {
    return '';
  }
}

async function downloadToolsLogs() {
  const filtered = getFilteredEntries();
  if (!filtered.length) return;
  const header = `# Glasshouse & webOS System Logs\n# Exported: ${new Date().toISOString()}\n# Entries: ${filtered.length}\n# Private details hidden: ${toolsRedact ? 'yes' : 'no'}\n\n`;
  const lines = filtered.map(logLine);
  const content = header + lines.join('\n') + await powerTimeoutsSection();
  saveToolsLog(content, 'glasshouse-logs');
}

// Sample on download, even when Performance has never been opened. A
// failed or slow sample must not prevent the log from being saved.
async function diagnosticProcesses(path, unit) {
  if (typeof AbortController !== 'function') return '';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await (await fetch(api(path), { cache: 'no-store', signal: ctl.signal })).json();
    if (!res.ok || !res.top.length) return '';
    return '\n\n# ' + unit + ' ' + new Date().toISOString() + '\n' + res.top.map(p => {
      const value = unit === 'CPU' ? p.pct + '%' : p.mb + ' MB';
      const label = [processOwner(p), p.name].filter(Boolean).join(' · ').replace(/[\r\n\t]/g, ' ');
      return redactToolsText(`${p.pid}\t${value}\t${label}`);
    }).join('\n');
  } catch (err) {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

// A report can be posted publicly. Always redact it, even when the viewer
// is showing private details or filtering out Glasshouse entries.
async function downloadDiagnostics() {
  const button = q('tools-debug-download');
  button.disabled = true;
  try {
    const res = await (await fetch(api('/api/logs?sources=glasshouse&limit=1000&redact=1'), { cache: 'no-store' })).json();
    if (!res.ok || !res.entries.length) throw new Error();
    const samples = await Promise.all([diagnosticProcesses('/api/cpu', 'CPU'), diagnosticProcesses('/api/processes', 'RAM')]);
    const log = res.entries.map(e => redactToolsText(logLine(e))).join('\n');
    saveToolsLog(log + samples.join(''), 'glasshouse-diagnostics');
  } catch (err) {
    showErr(t('common.actionFailed', 'Action failed'));
  } finally {
    button.disabled = false;
  }
}

function saveToolsLog(content, prefix) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  const nowStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  a.href = URL.createObjectURL(blob);
  a.download = `${prefix}-${nowStr}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
}

function scheduleToolsPoll() {
  if (toolsPollTimer) clearTimeout(toolsPollTimer);
  // Not while the browser tab is hidden: a dashboard left open on this tab in
  // a background window would otherwise poll the TV indefinitely.
  if (!toolsLive || activeTab !== 'tools' || toolsSubView !== 'logs' || document.hidden) return;
  toolsPollTimer = setTimeout(async () => {
    if (activeTab === 'tools' && toolsLive) {
      await loadLogs(true);
    }
    scheduleToolsPoll();
  }, 2500);
}

// Track user scroll on terminal to decouple auto-scroll if scrolled up
function setupToolsScrollListener() {
  const container = q('tools-log-entries');
  if (container && !container._toolsScrollBound) {
    container._toolsScrollBound = true;
    container.addEventListener('scroll', () => {
      const distFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
      if (distFromBottom > 40 && toolsAutoScroll) {
        setAutoScroll(false);
      } else if (distFromBottom < 15 && !toolsAutoScroll) {
        setAutoScroll(true);
      }
    });
  }
}

// Offered only while scrolled away from the newest line.
function showToolsJump() {
  const btn = q('tools-scroll-btn');
  if (btn) btn.hidden = toolsAutoScroll;
}

document.addEventListener('DOMContentLoaded', setupToolsScrollListener);

// Back in view: catch up at once rather than after the next interval.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && activeTab === 'tools' && toolsMeta) renderToolsDebug();
  if (document.hidden) {
    if (toolsPollTimer) clearTimeout(toolsPollTimer);
    toolsPollTimer = null;
  } else if (activeTab === 'tools' && toolsLive) {
    loadLogs(true);
    scheduleToolsPoll();
  }
});

/*
 * Whether these logs also go to a log server (#633). Read-only: forwarding is
 * set up in config.json, which the docs page linked here explains.
 */
const LOG_FORWARDING_DOCS = 'https://rorygallagher2024.github.io/glasshouse/syslog/';

async function loadLogForwarding() {
  const el = q('tools-fwd');
  if (!el) return;
  try {
    const d = await (await fetch(api('/api/update'), { cache: 'no-store' })).json();
    if (!d || !d.ok) return;
    const s = d.syslog;
    const link = `<a href="${LOG_FORWARDING_DOCS}" target="_blank" rel="noopener">${esc(t('tools.fwd.docs', 'How log forwarding works'))}</a>`;
    if (!s) {
      el.innerHTML = esc(t('tools.fwd.off', 'These logs are not sent anywhere else. A log server on the network can be set up to receive them.')) + ' ' + link;
    } else {
      const sourceNames = { system: t('tools.src.system', 'System'), glasshouse: t('tools.src.glasshouse', 'Glasshouse'), kernel: t('tools.src.kernel', 'Kernel') };
      const sent = Object.keys(s.messages || {}).reduce((n, k) => n + (s.messages[k] || 0), 0);
      const where = s.port && s.port !== 514 ? hostPort(s.server, s.port) : s.server;
      el.innerHTML = esc(t('tools.fwd.on', 'Also sent to the log server {server}: {sources}, {redact}. {sent} sent since Glasshouse started{failed}.', {
        server: where,
        sources: s.sources.map(k => sourceNames[k] || k).join(', '),
        redact: s.redact ? t('tools.fwd.redacted', 'with personal details removed') : t('tools.fwd.unredacted', 'including personal details'),
        sent: sent.toLocaleString(),
        failed: s.errors ? t('tools.fwd.failed', ', {n} failed', { n: s.errors.toLocaleString() }) : ''
      })) + ' ' + link;
    }
    el.hidden = false;
  } catch (e) { /* the logs still show without it */ }
}
