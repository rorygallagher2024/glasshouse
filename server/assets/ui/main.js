// Start-up: the opening tab, the column layout and the polling that drives the page.

/*
 * The restart drops this connection mid-flight, so failures here are expected
 * until the server is listening again. Give up after ~30s rather than spinning:
 * a config that stops the server booting needs the log, not another poll.
 */
async function waitForServer() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1000));
    try {
      const r = await fetch(api('/api/caps'), { cache: 'no-store' });
      if (r.ok) {
        cfgMsg(t('mqtt.applied', 'Applied.'), 'good');
        const saveBtn = q('cfg-save-btn');
        if (saveBtn) { saveBtn.disabled = false; saveBtn.classList.remove('busy'); }
        if (typeof loadSettings === 'function') await loadSettings(true);
        setTimeout(() => {
          if (q('cfg-msg') && q('cfg-msg').textContent === t('mqtt.applied', 'Applied.')) {
            cfgMsg(t('mqtt.save.note', 'Saving restarts the server. The dashboard reconnects on its own.'));
          }
        }, 4000);
        tick();
        return;
      }
    } catch (e) { /* still down */ }
  }
  cfgMsg(t('mqtt.notBack', 'Saved, but the server did not come back. Check the log on the TV.'), 'bad');
  const saveBtn = q('cfg-save-btn');
  if (saveBtn) { saveBtn.disabled = false; saveBtn.classList.remove('busy'); }
}

/*
 * Which tab to open on. ?tab= names one; the older ?privacy=1 and ?controls=1
 * still work, since they are in bookmarks and in the screenshot tooling. Failing
 * both, the last tab this browser used.
 */
(function initTab() {
  const p = new URLSearchParams(location.search);
  let want = p.get('tab');
  if (!want && p.get('privacy') === '1') want = 'privacy';
  if (!want && p.get('apps') === '1') want = 'apps';
  if (!want && p.get('controls') === '1') want = 'control';
  // ?open= names a disclosure inside Metrics or Control, so it has to pick that tab too -
  // otherwise the link opens something on a panel that is not showing.
  if (!want && p.get('open')) want = /^(dpad|pointer|keyboard)$/.test(p.get('open')) ? 'control' : 'metrics';
  // Bookmarks from when Connections lived under Metrics.
  if (/^(hdmi|usb|connections)$/.test(p.get('open'))) want = 'inputs';
  if (remoteView) want = 'control';
  if (!want) { try { want = localStorage.getItem('tab'); } catch (e) { /* private window */ } }
  showTab(want || 'control');
  if (p.get('expand') === '1') document.querySelectorAll('.pv-d').forEach(d => d.open = true);
})();

const openSection = new URLSearchParams(location.search).get('open');
if (openSection === 'metrics' || openSection === 'system' || openSection === 'info') {
  if (typeof setMetricsSubView === 'function') setMetricsSubView('advanced');
} else if (openSection === 'hdmi' || openSection === 'usb' || openSection === 'connections') {
  setInputsTopView('connections');
} else if (openSection === 'storage' || openSection === 'disk') {
  if (typeof setMetricsSubView === 'function') setMetricsSubView('storage');
} else if (openSection === 'processes' || openSection === 'performance') {
  if (typeof setMetricsSubView === 'function') setMetricsSubView('performance');
} else if (openSection === 'activity') {
  if (typeof setMetricsSubView === 'function') setMetricsSubView('activity');
} else if (openSection === 'watch') {
  if (typeof setMetricsSubView === 'function') setMetricsSubView('watch');
} else if (openSection === 'screenshots') {
  if (typeof setToolsSubView === 'function') setToolsSubView('screenshots');
} else if (openSection === 'advanced' && new URLSearchParams(location.search).get('tab') === 'server') {
  if (typeof setServerSubView === 'function') setServerSubView('advanced', false);
} else if (openSection && new URLSearchParams(location.search).get('tab') === 'advanced') {
  setAdvSubView(openSection);
} else if (openSection && new URLSearchParams(location.search).get('tab') === 'picture') {
  setPicSubView(openSection);
}

// The remote on the Control tab opens on its touchpad or keyboard with ?open=.
if (openSection === 'pointer' || openSection === 'keyboard') remoteMode(openSection === 'pointer' ? 'touch' : 'keys', true);

/*
 * Fill the column containers. Runs when the number of columns changes and once
 * the first stats arrive - several groups are hidden until then, and measuring
 * before they appear puts everything in one column.
 *
 * Deliberately not run on expand: that is the whole point. A group stays where
 * the reader last saw it.
 */
function flowColumns(host, n) {
  if (!host) return;
  if (!host._items) host._items = Array.from(host.children);
  const items = host._items;
  while (host.firstChild) host.removeChild(host.firstChild);

  if (n < 2) {
    items.forEach(el => host.appendChild(el));
    return;
  }

  const wrap = document.createElement('div');
  wrap.className = 'lcols';
  wrap.style.setProperty('--n', n);
  const cols = [];
  for (let i = 0; i < n; i++) {
    const c = document.createElement('div');
    c.className = 'lcol';
    wrap.appendChild(c);
    cols.push(c);
  }
  host.appendChild(wrap);

  // Measure in one column, then give each group to whichever column is
  // shortest so far. Filling in document order left one column holding a
  // single group and stranded the last one at the foot of the page.
  items.forEach(el => cols[0].appendChild(el));
  const h = items.map(el => el.getBoundingClientRect().height);
  cols.forEach(c => { while (c.firstChild) c.removeChild(c.firstChild); });
  /*
   * data-col pins a group to a column, so related ones stay together however
   * tall they happen to be. It is ignored when there are fewer columns than
   * the number asks for, and anything unpinned goes to the shortest column.
   */
  const tally = new Array(n).fill(0);
  items.forEach((el, i) => {
    el.classList.remove('lhead');
    const pin = parseInt(el.getAttribute('data-col'), 10);
    let k;
    if (!isNaN(pin) && pin >= 0 && pin < n) {
      k = pin;
    } else {
      k = 0;
      for (let j = 1; j < n; j++) if (tally[j] < tally[k]) k = j;
    }
    cols[k].appendChild(el);
    tally[k] += h[i];
  });
  /*
   * Mark the top group of each column, rather than styling :first-child: the
   * column heading is in the list too and is display:none here, so the first
   * child is not always the first thing anyone can see.
   */
  cols.forEach(c => {
    const head = Array.prototype.find.call(c.children,
      el => el.getBoundingClientRect().height > 0);
    if (head) head.classList.add('lhead');
  });
}

/*
 * A hidden panel measures zero, which put every group in the first column, so
 * a host is only laid out while its tab is showing - and then only when the
 * column count has actually changed.
 */
function layoutHost(host, n, force) {
  if (!host || host.offsetParent === null) return;
  if (!force && host._cols === n) return;
  host._cols = n;
  flowColumns(host, n);
}

function relayout(force) {
  const w = window.innerWidth;
  // The remote view is one column, however wide its window.
  layoutHost(document.querySelector('.col-controls'), !remoteView && w >= 820 ? 2 : 1, force);
  // Two columns at most: the third held the HDMI ports, now a view of their own.
}

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => relayout(false), 150);
});
relayout(true);

let pollTimer = null;

function startPolling() {
  if (pollTimer || document.hidden) return;
  pollTimer = setInterval(tick, 2000);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopPolling();
    stopCpuPolling();
    if (activeTab === 'picture') picturePolling(false);
    if (activeTab === 'audio') audioPolling(false);
    if (activeTab === 'game') gamePolling(false);
  } else {
    tick();
    startPolling();
    if (cpuPanelOpen()) startCpuPolling();
    if (activeTab === 'picture') loadPicture(true);
    if (activeTab === 'audio') loadAudio(true);
    if (activeTab === 'game') gamePolling(true);
  }
});

let recSetupItems = [];
let recSetupDemo = false;

tick();
startPolling();
loadUpdate();   // reads what the server already knows; it does not reach GitHub
loadRecommendedSetup();

async function loadRecommendedSetup() {
  const card = q('rec-setup-card');
  if (!card || remoteView) return;
  recSetupDemo = new URLSearchParams(location.search).get('setupDemo') === '1';
  let d;
  try {
    d = await (await fetch(api('/api/setup/recommended' + (recSetupDemo ? '?demo=1' : '')), { cache: 'no-store' })).json();
  } catch (e) { return; }
  if (!d || !d.ok || !d.eligible || !Array.isArray(d.items) || !d.items.length) {
    card.hidden = true;
    return;
  }
  recSetupItems = d.items;
  const writable = d.writable !== false || recSetupDemo;
  q('rec-setup-list').innerHTML = d.items.map(it =>
    `<label class="rec-item"><input type="checkbox" value="${esc(it.id)}"${it.checked !== false ? ' checked' : ''}${writable ? '' : ' disabled'}>` +
    `<div><div class="rec-item-t">${esc(it.title)}</div><div class="rec-item-d">${esc(it.desc)}</div></div></label>`
  ).join('');
  q('rec-setup-apply').disabled = !writable;
  q('rec-setup-skip').disabled = !writable;
  q('rec-setup-msg').textContent = '';
  card.hidden = false;
}

async function applyRecommendedSetup() {
  const card = q('rec-setup-card');
  const applyBtn = q('rec-setup-apply'), skipBtn = q('rec-setup-skip'), msgEl = q('rec-setup-msg');
  const ids = Array.from(q('rec-setup-list').querySelectorAll('input[type=checkbox]:checked')).map(el => el.value);
  if (!ids.length) return dismissRecommendedSetup();
  applyBtn.disabled = skipBtn.disabled = true;
  msgEl.textContent = t('setup.rec.applying', 'Applying recommended setup\u2026');
  try {
    const r = await (await fetch(api('/api/setup/recommended' + (recSetupDemo ? '?demo=1' : '')), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, demo: recSetupDemo })
    })).json();
    if (r && (r.ok || (r.applied && r.applied.length))) {
      msgEl.textContent = t('setup.rec.done', 'Recommended settings applied.');
      setTimeout(() => { card.hidden = true; }, 1200);
      if (typeof loadApps === 'function') loadApps();
      if (typeof loadSettingsBar === 'function') loadSettingsBar();
      return;
    }
    noteError(msgEl, (r && r.error) || t('common.failed', 'That did not work.'));
  } catch (e) {
    noteError(msgEl, e.message || t('common.failed', 'That did not work.'));
  }
  applyBtn.disabled = skipBtn.disabled = false;
}

async function dismissRecommendedSetup() {
  const card = q('rec-setup-card');
  try {
    await fetch(api('/api/setup/recommended' + (recSetupDemo ? '?demo=1' : '')), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dismiss: true, demo: recSetupDemo })
    });
  } catch (e) {}
  if (card) card.hidden = true;
}

/*
 * Rows in a two-column table go in pairs. Where a run of them ends on one of
 * its own, that one takes the whole width, so its rule meets the page's edge
 * rather than stopping half way. Which rows show differs between TVs, so this
 * is worked out on the page as they show and hide.
 */
const PAIRED_TABLES = '#advpane .prot-table,#serverpane .prot-table,#inputspane .prot-table,#audiopane .prot-table,' +
  '#ambientpane .prot-table,#privpane .prot-table,#appspane .prot-table:not(.catalog-grid),#picpane .prot-table,' +
  '#homepane .home-custom-table,#iptvpane .prot-table,#hw-specs';
function pairRows() {
  document.querySelectorAll(PAIRED_TABLES).forEach(tbl => {
    let run = [];
    const close = () => { if (run.length % 2) run[run.length - 1].classList.add('row-alone'); run = []; };
    for (const c of tbl.children) c.classList.remove('row-alone');
    if (getComputedStyle(tbl).display !== 'grid') return;
    for (const c of tbl.children) {
      if (c.hidden || getComputedStyle(c).display === 'none') continue;
      if (getComputedStyle(c).gridColumnEnd === '-1') close();
      else run.push(c);
    }
    close();
  });
}
let pairQueued = false;
if (typeof MutationObserver === 'function') {
  new MutationObserver(() => {
    if (pairQueued) return;
    pairQueued = true;
    requestAnimationFrame(() => { pairQueued = false; pairRows(); });
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
  pairRows();
}
