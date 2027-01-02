// The release check, in-place upgrade and rollback, and the app on the TV's home screen.

// Releases are cut on the upstream repo, so the tag link points there.
const REPO = 'https://github.com/rorygallagher2024/glasshouse';

// A git build's version carries its commit as build metadata, 0.80.1+55e51e5 or
// 0.80.1+55e51e5.dirty; releases and the updater know only the part before it.
const bareVersion = v => String(v || '').split('+')[0];

aboutHouse(q('srv-about').querySelector('.srv-about-art'));

// The Server tab's About, from any tab's footer.
function openAbout() {
  q('about-modal-body').innerHTML = q('srv-about').innerHTML;
  aboutHouse(q('about-modal-body').querySelector('.srv-about-art'));
  setModalOpen(q('about-modal'), q('about-modal-close'));
}

function closeAbout() {
  setModalClose(q('about-modal'));
  q('about-modal-body').innerHTML = '';
}

function setVersion(v) {
  const el = q('version');
  if (!v || el.dataset.v === v) return;   // static between restarts, so set it once
  const had = el.dataset.v;
  el.dataset.v = v;
  el.textContent = 'v' + v;
  // A git build's version may have no release yet, so it links to its commit.
  const commit = v.split('+')[1];
  el.href = commit ? REPO + '/commit/' + commit.split('.')[0] : REPO + '/releases/tag/v' + v;
  el.hidden = false;
  // It came back on a different version, so an upgrade landed: the "newer
  // version" hint beside this is now about the one that is running.
  if (had) loadUpdate();
}

// ---- release check and in-place upgrade ----
let updBusy = false;
// While an install or rollback has the server restarting: tick() should not dim
// the page or report the TV unreachable for an absence it was told to expect.
let updRestarting = false;
let updInstalled = null;
let updViaHomebrewChannel = false;
// What the last install or rollback came to, kept across re-renders until the next action.
let updArrival = '';

const AUTO_INSTALL_DAYS = [0, 1, 2, 3, 5, 7];

function autoInstallDelayLabel(days) {
  if (days === 0) return t('server.autoInstall.delay.immediate', 'Straight away');
  if (days === 1) return t('server.autoInstall.delay.oneDay', '1 day');
  return t('server.autoInstall.delay.days', '{n} days', { n: days });
}

function renderUpdate(d) {
  const pill = q('upd-pill'), desc = q('upd-desc'), msg = q('upd-msg');
  const inst = q('upd-install'), roll = q('upd-rollback'), chk = q('upd-check');
  updInstalled = d.installed;
  updViaHomebrewChannel = !!d.viaHomebrewChannel;
  // The release, large; a local build's own part (after +) small beside it.
  const plus = String(d.installed || '').indexOf('+');
  q('upd-title').textContent = plus < 0 ? (d.installed || '\u2014') : d.installed.slice(0, plus);
  q('upd-build').textContent = plus < 0 ? '' : d.installed.slice(plus);
  q('upd-build').hidden = plus < 0;

  const working = d.state === 'checking' || d.state === 'downloading' || d.state === 'installing';
  pill.className = 'pill ' + (d.state === 'error' ? 'bad'
    : d.available ? 'warn' : d.state === 'current' ? 'good' : 'idle');
  pill.textContent = d.state === 'error' ? t('server.state.failed', 'failed')
    : d.state === 'offline' ? t('server.state.offline', 'offline')
    : d.state === 'checking' ? t('server.state.checking', 'checking')
    : d.state === 'downloading' ? t('server.state.downloading', 'downloading')
    : d.state === 'installing' ? t('server.state.installing', 'installing')
    : d.available ? 'v' + d.latest
    : d.state === 'current' ? t('server.state.current', 'up to date')
    : d.state === 'installed' ? t('server.state.restarting', 'restarting')
    : t('server.state.unchecked', 'not checked');

  desc.textContent = !d.available ? ''
    : t('server.available', 'v{version} is out. Installing it replaces the server and restarts it.', { version: d.latest });
  desc.hidden = !d.available;
  // Kept as it was by an answer that leaves it out.
  if (d.autoInstallNext !== undefined) {
    const next = d.available && !working ? d.autoInstallNext : null;
    q('upd-when').hidden = !next;
    q('upd-when').textContent = !next ? ''
      : next.at ? t('server.auto.from', 'v{version} installs by itself from {date}, while the TV is off or just after it is switched on.',
        { version: next.version, date: new Date(next.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }) })
        : t('server.auto.next', 'v{version} installs by itself the next time the TV is off, or just after it is next switched on.', { version: next.version });
  }
  renderWhatsNew(d);
  if (d.daemon !== undefined) {
    renderServerHealth(d.daemon);
  }

  updateToggle('upd-auto', {
    cls: d.autoCheck ? 'good' : 'idle',
    label: d.autoCheck ? t('common.on', 'On') : t('common.off', 'Off'),
    on: d.autoCheck,
    disabled: !d.writable
  });

  if (typeof d.askOnTv === 'boolean') {
    updateToggle('upd-asktv', {
      cls: d.askOnTv ? 'good' : 'idle',
      label: d.askOnTv ? t('common.on', 'On') : t('common.off', 'Off'),
      on: d.askOnTv,
      disabled: !d.writable
    });
    q('upd-asktv-row').hidden = !d.autoCheck;
  }
  if (typeof d.autoInstall === 'boolean') {
    updateToggle('upd-autoinst', {
      cls: d.autoInstall ? 'good' : 'idle',
      label: d.autoInstall ? t('common.on', 'On') : t('common.off', 'Off'),
      on: d.autoInstall,
      disabled: !d.writable
    });
    q('upd-autoinst-row').hidden = !d.autoCheck;
    const delaySel = q('upd-autodelay');
    q('upd-autodelay-box').hidden = !(d.autoCheck && d.autoInstall);
    const days = typeof d.autoInstallDays === 'number' ? d.autoInstallDays : 3;
    const list = AUTO_INSTALL_DAYS.includes(days) ? AUTO_INSTALL_DAYS : AUTO_INSTALL_DAYS.concat(days).sort((a, b) => a - b);
    const html = list.map(n => `<option value="${n}">${esc(autoInstallDelayLabel(n))}</option>`).join('');
    if (delaySel.innerHTML !== html) delaySel.innerHTML = html;
    delaySel.value = String(days);
    delaySel.disabled = !d.writable;
    // The General view names the usual three days only while that is the wait.
    q('upd-autoinst-3').hidden = days !== 3;
    q('upd-autoinst-own').hidden = days === 3;
  }

  // Answers from actions that predate the setting leave it as it was.
  if (typeof d.tvUpdatesBlocked === 'boolean') {
    updateToggle('upd-tvblock', {
      cls: d.tvUpdatesBlocked ? 'good' : 'idle',
      label: d.tvUpdatesBlocked ? t('server.tvUpdates.blocked', 'Blocked') : t('server.tvUpdates.allowed', 'Allowed'),
      on: d.tvUpdatesBlocked,
      disabled: !d.writable
    });
  }

  // LG's updater itself: only beside blocked updates, and where the TV has it. An action's answer may leave it out.
  const lgu = q('upd-lgupdater-row');
  if (lgu && d.tvUpdaterStopped !== undefined) {
    lgu.hidden = typeof d.tvUpdaterStopped !== 'boolean' || !(d.tvUpdatesBlocked || d.tvUpdaterStopped);
    updateToggle('upd-lgupdater', {
      cls: d.tvUpdaterStopped ? 'good' : 'idle',
      label: d.tvUpdaterStopped ? t('common.on', 'On') : t('common.off', 'Off'),
      on: !!d.tvUpdaterStopped,
      disabled: !d.writable
    });
  }

  // LG's switch for store apps updating by themselves: only where the TV has it.
  const appRow = q('upd-appauto-row');
  if (appRow && d.appAutoUpdate !== undefined) {
    appRow.hidden = typeof d.appAutoUpdate !== 'boolean';
    if (typeof d.appAutoUpdate === 'boolean') {
      updateToggle('upd-appauto', {
        cls: d.appAutoUpdate ? 'good' : 'idle',
        label: d.appAutoUpdate ? t('common.on', 'On') : t('common.off', 'Off'),
        on: d.appAutoUpdate,
        disabled: !d.writable
      });
    }
  }

  renderDebugger(d);

  const tileRow = q('exp-tilehiding-row');
  if (tileRow && d.allowTileHiding !== undefined) {
    tileRow.hidden = typeof d.allowTileHiding !== 'boolean';
    if (!tileRow.hidden) {
      updateToggle('exp-tilehiding', {
        cls: d.allowTileHiding ? 'good' : 'idle',
        label: d.allowTileHiding ? t('common.on', 'On') : t('common.off', 'Off'),
        on: d.allowTileHiding,
        disabled: !d.writable
      });
    }
  }

  if (typeof d.prometheusEnabled === 'boolean') {
    updateToggle('srv-prometheus', {
      cls: d.prometheusEnabled ? 'good' : 'idle',
      label: d.prometheusEnabled ? t('common.on', 'On') : t('common.off', 'Off'),
      on: d.prometheusEnabled,
      disabled: !d.writable
    });
  }
  // null until the TV has been asked for a capture.
  if (d.screenGlowSupported !== undefined) glowOffer(d.screenGlowSupported !== false);
  if (d.watchHistory) {
    updateToggle('srv-watch', {
      cls: d.watchHistory.enabled ? 'good' : 'idle',
      label: d.watchHistory.enabled ? t('common.on', 'On') : t('common.off', 'Off'),
      on: d.watchHistory.enabled,
      disabled: !d.writable
    });
    const clear = q('srv-watch-clear');
    clear.hidden = !d.watchHistory.kept;
    clear.disabled = !d.writable;
  }
  if (d.ntpSettings) {
    renderNtp(d.ntp, d.ntpSettings, d.writable);
  }
  const portInput = q('port-input');
  if (portInput && d.daemon) {
    portInput.disabled = !d.writable;
    q('port-save').disabled = !d.writable;
    if (document.activeElement !== portInput && !portInput.dataset.dirty) portInput.value = d.daemon.port;
  }
  if (d.backupDaily) renderBackupDaily(d.backupDaily, d.writable);

  const hlRow = q('exp-homelayout-row');
  if (hlRow) {
    hlRow.hidden = !d.homeLayout;
    if (d.homeLayout) {
      updateToggle('exp-homelayout', {
        cls: d.homeLayout.allowed ? 'good' : 'idle',
        label: d.homeLayout.allowed ? t('common.on', 'On') : t('common.off', 'Off'),
        on: d.homeLayout.allowed,
        disabled: !d.writable
      });
    }
  }

  const ssRow = q('exp-screensaver-row');
  if (ssRow) {
    ssRow.hidden = !d.isWebos10;
    if (typeof d.allowExperimentalScreensavers === 'boolean') {
      updateToggle('exp-screensaver', {
        cls: d.allowExperimentalScreensavers ? 'good' : 'idle',
        label: d.allowExperimentalScreensavers ? t('common.on', 'On') : t('common.off', 'Off'),
        on: d.allowExperimentalScreensavers,
        disabled: !d.writable
      });
    }
  }

  const nkfRow = q('exp-nativekeyfilter-row');
  if (nkfRow) {
    nkfRow.hidden = typeof d.allowNativeKeyFilter !== 'boolean';
    if (!nkfRow.hidden) {
      updateToggle('exp-nativekeyfilter', {
        cls: d.allowNativeKeyFilter ? 'good' : 'idle',
        label: d.allowNativeKeyFilter ? t('common.on', 'On') : t('common.off', 'Off'),
        on: d.allowNativeKeyFilter,
        disabled: !d.writable
      });
    }
  }

  renderExpFast(d.screen120, d.writable);

  const fullRow = q('exp-fullscreen-row');
  if (fullRow) {
    fullRow.hidden = typeof d.fastFullscreen !== 'boolean';
    if (!fullRow.hidden) updateToggle('exp-fullscreen', {
      cls: d.fastFullscreen ? 'good' : 'idle',
      label: d.fastFullscreen ? t('common.on', 'On') : t('common.off', 'Off'),
      on: d.fastFullscreen,
      disabled: !d.writable || changingFullscreen
    });
  }

  const pbRow = q('exp-palmbus-row');
  if (pbRow) {
    const pb = d.palmbus;
    const showPb = !!(pb && pb.available && (pb.standing !== 'tried' || pb.off || pb.setting === false));
    pbRow.hidden = !showPb;
    if (showPb) {
      updateToggle('exp-palmbus', {
        cls: pb.on ? 'good' : 'idle',
        label: pb.on ? t('common.on', 'On') : t('common.off', 'Off'),
        on: pb.on,
        disabled: !d.writable
      });
      const parts = [];
      // The reason, and what goes the usual way, are for a report (pb.report.details), not this line.
      if (pb.off) parts.push(t('server.experimental.palmbus.off', 'It switched itself off after problems on this TV. Switch it on to try again.'));
      else if (pb.setting === null) parts.push(pb.byDefault
        ? t('server.experimental.palmbus.defaultOn', 'On by default for this TV\u2019s webOS version.')
        : t('server.experimental.palmbus.defaultOff', 'Off by default for this TV\u2019s webOS version.'));
      else parts.push(pb.setting
        ? t('server.experimental.palmbus.switchedOn', 'Switched on.')
        : t('server.experimental.palmbus.switchedOff', 'Switched off.'));
      const note = q('exp-palmbus-note');
      note.textContent = parts.join(' ');
      if (pb.setting !== null && d.writable) {
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'link-btn';
        back.textContent = t('server.experimental.palmbus.useDefault', 'Use the default');
        back.onclick = () => setExpPalmbus('default');
        note.appendChild(document.createTextNode(' '));
        note.appendChild(back);
      }
      q('exp-palmbus-compat').innerHTML = pb.standing === 'untried' && pb.report
        ? homeCompatNote(t('server.experimental.palmbus.untried', 'Not yet reported working on webOS {version}. If anything stops working while it is on, switch it off, and let us know either way.', { version: pb.webos || '?' }), pb.report)
        : '';
    }
  }

  const pointerRow = q('srv-touchpad');
  if (pointerRow && d.pointer) {
    pointerRow.hidden = !d.pointer.supported;
    updateToggle('exp-pointer', {
      cls: d.pointer.enabled ? 'good' : 'idle',
      label: d.pointer.enabled ? t('common.on', 'On') : t('common.off', 'Off'),
      on: d.pointer.enabled,
      disabled: !d.writable
    });
    q('exp-pointer-settings').hidden = !d.pointer.enabled;
    q('exp-pointer-transport').value = d.pointer.transport;
    q('exp-pointer-transport').disabled = !d.writable;
    const rate = q('exp-pointer-rate');
    if (!rate.options.length) [60, 120, 240].forEach(n => rate.add(new Option(t('server.experimental.pointer.rate.value', '{n} updates per second', { n }), String(n))));
    rate.value = String(d.pointer.updatesPerSecond);
    rate.disabled = !d.writable;
    applyPointerSettings(Object.assign({ allowControl: !!d.writable }, d.pointer));
  }

  if (d.state === 'error' || d.state === 'offline') noteError(msg, d.error || t('server.checkFailed', 'the check failed'));
  else msg.textContent = d.state === 'installed' ? t('server.installed', 'Installed. The server is restarting - this page reconnects on its own.')
    : updArrival;

  chk.hidden = !d.writable;
  chk.disabled = working || updBusy;
  inst.hidden = !(d.available && d.writable);
  inst.disabled = working || updBusy;
  inst.textContent = t('server.install', 'Install v{version}', { version: d.latest });
  inst.dataset.v = d.latest || '';
  roll.hidden = !(d.rollbackTo && d.writable);
  roll.disabled = working || updBusy;
  roll.textContent = t('server.rollback', 'Roll back to v{version}', { version: d.rollbackTo });
  roll.dataset.v = d.rollbackTo || '';
  if (q('upd-prog').hidden) q('upd-btns').hidden = chk.hidden && inst.hidden;

  const vn = q('version-new');
  if (d.available) {
    vn.textContent = '\u2192 v' + d.latest;
    vn.href = REPO + '/releases/tag/v' + d.latest;
    vn.hidden = false;
  } else {
    vn.hidden = true;
  }
}

// Release notes: what each release since the installed one brings, while an
// update is out, then the installed release and those before it. Each shows
// the summary at the top of its notes. Newer releases without one are counted.
function renderWhatsNew(d) {
  const box = q('upd-new'), row = q('upd-notes-row');
  if (!box) return;
  const newer = (d.available && d.whatsNew) || [];
  const recent = d.recent || [];
  const installed = bareVersion(d.installed);
  const list = newer.map(r => Object.assign({ tag: 'new' }, r))
    .concat(recent.map(r => Object.assign({ tag: r.version === installed ? 'installed' : '' }, r)));
  if (row) row.hidden = !list.length;
  if (!list.length) { setNotesHtml(box, ''); return; }
  const more = (d.available && d.whatsNewMore) || 0;
  const tag = r => r.tag === 'new' ? `<span class="app-badge warn">${esc(t('server.notes.new', 'New'))}</span>`
    : r.tag === 'installed' ? `<span class="app-badge good">${esc(t('community.installed', 'Installed'))}</span>` : '';
  setNotesHtml(box, `<div class="upd-new-h">${esc(t('server.releaseNotes', 'Release notes'))}</div>` +
    list.map((r, i) => `<details class="upd-new-r${r.tag ? ' ' + r.tag : ''}"${i === 0 ? ' open' : ''}>
      <summary class="upd-new-top"><span class="upd-new-v">v${esc(r.version)}</span>${tag(r)}</summary>
      <p>${esc(r.summary)}</p>
      ${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(t('server.fullNotes', 'Full release notes'))}</a>` : ''}
    </details>`).join('') +
    `<div class="upd-new-more">` + (more ? `<a href="${esc(REPO + '/releases')}" target="_blank" rel="noopener">${esc(more === 1
      ? t('server.whatsNew.moreOne', 'And 1 more release')
      : t('server.whatsNew.more', 'And {n} more releases', { n: more }))}</a>`
      : `<a href="${esc(REPO + '/releases')}" target="_blank" rel="noopener">${esc(t('server.allReleases', 'All releases'))}</a>`) + `</div>`);
}

// The notes are drawn again on every answer: set only when changed, so a
// link being hovered or a selection is not lost.
function setNotesHtml(el, html) {
  if (el.updHtml === html) return;
  el.innerHTML = html;
  el.updHtml = html;
}

function renderServerHealth(dm) {
  const row = q('server-health-row');
  if (!row) return;
  if (!dm) {
    row.hidden = true;
    return;
  }
  row.hidden = !dm.rss && dm.uptime == null;
  const bMem = q('server-badge-mem');
  const bUp = q('server-badge-uptime');

  if (bMem) {
    if (dm.rss) {
      const rssMb = Math.round(dm.rss / 1048576);
      q('server-rss').textContent = rssMb + ' MB';
      q('server-rss').setAttribute('aria-label', t('server.health.memory', '{n} MB of memory', { n: rssMb }));
      bMem.title = t('server.health.memTooltip', 'Memory (RSS)');
      bMem.hidden = false;
    } else {
      bMem.hidden = true;
    }
  }

  if (bUp) {
    if (dm.uptime != null) {
      const s = dm.uptime;
      const dd = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), mm = Math.floor((s % 3600) / 60);
      const upStr = dd ? t('metrics.uptime.days', '{d}d {h}h {m}m', { d: dd, h: hh, m: mm })
        : (hh ? t('metrics.uptime.hours', '{h}h {m}m', { h: hh, m: mm })
        : t('server.health.uptimeMins', '{m}m', { m: mm || 1 }));
      q('server-uptime').textContent = upStr;
      q('server-uptime').setAttribute('aria-label', t('server.health.running', 'Running for {time}', { time: upStr }));
      bUp.title = t('server.health.uptimeTooltip', 'Process uptime');
      bUp.hidden = false;
    } else {
      bUp.hidden = true;
    }
  }
}

async function loadUpdate() {
  try {
    const d = await (await fetch(api('/api/update'), { cache: 'no-store' })).json();
    if (d && d.ok) {
      renderUpdate(d);
      noteArrival(d);
      offerUpdatePopup(d);
    }
  } catch (e) { /* the footer hint is not worth an error banner */ }
}

// A page that ran an install or rollback reloads into the new version with
// ?updated= or ?rolledback=. Said once, then dropped from the address.
function noteArrival(d) {
  const p = new URLSearchParams(location.search);
  const up = p.get('updated'), back = p.get('rolledback');
  if (!up && !back) return;
  p.delete('updated');
  p.delete('rolledback');
  history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : ''));
  if (bareVersion(d.installed) === (up || back)) {
    updArrival = up ? t('server.arrived.updated', 'Updated to v{version}.', { version: up })
      : t('server.arrived.rolledBack', 'Rolled back to v{version}.', { version: back });
    q('upd-msg').textContent = updArrival;
  }
}

/*
 * The server says when it is downloading and installing, but nothing says how
 * long its restart will take - seconds usually, up to two minutes when the
 * watchdog has to step in - so the bar moves on time within each step and only
 * fills once the server answers on the version it was asked for.
 */
function makeProgress(boxId, stepId, barId, onShow, onSet) {
  return {
    timer: null,
    pct: 0,
    show(on) {
      clearInterval(this.timer);
      q(boxId).classList.remove('done');
      q(boxId).hidden = !on;
      if (onShow) onShow(on);
      this.set(0);
    },
    // Eases towards `to` without reaching it: 63% of the way there after `ms`.
    step(label, to, ms) {
      clearInterval(this.timer);
      q(stepId).textContent = label;
      const from = this.pct, t0 = Date.now();
      this.timer = setInterval(() => this.set(from + (to - from) * (1 - Math.exp(-(Date.now() - t0) / ms))), 250);
    },
    set(p) {
      this.pct = p;
      q(barId).style.width = p + '%';
      if (onSet) onSet(p);
    },
    done(label) {
      clearInterval(this.timer);
      q(stepId).textContent = label;
      q(boxId).classList.add('done');
      this.set(100);
    }
  };
}

const updProg = makeProgress('upd-prog', 'upd-step', 'upd-bar', on => { q('upd-btns').hidden = on; });

// With a deadline: a wedged server still accepts connections, and a request to
// it would otherwise wait out the browser's own timeout.
async function fetchJson(url, opts, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, Object.assign({ cache: 'no-store', signal: ctl.signal }, opts));
    return r.ok ? await r.json() : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const updControl = (action, value) => fetchJson(api('/api/control'), {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, value })
}, 120000);

/*
 * Waits for the server to answer on `version`, then reloads - this page belongs
 * to the version that was replaced. `confirmed` is false when the request itself
 * never came back; then the server answering on its old version, with nothing in
 * progress, means the change did not happen. `prog` and `msgEl` are the bar and
 * the message of whatever started it: the Server tab, or the update pop-up.
 */
async function awaitRestart(version, doneLabel, param, confirmed, oldVersion, prog = updProg, msgEl = q('upd-msg')) {
  updRestarting = true;
  // The work is done by now; what is left is waiting.
  prog.set(Math.max(prog.pct, 60));
  prog.step(t('server.step.restarting', 'Restarting the server'), 95, 20000);
  const t0 = Date.now();
  for (;;) {
    await new Promise(res => setTimeout(res, 1500));
    const d = await fetchJson(api('/api/update'), {}, 3000);
    if (d && bareVersion(d.installed) === version) break;
    if (d && !confirmed && d.installed === oldVersion && !/checking|downloading|installing/.test(d.state)) {
      updRestarting = false;
      updBusy = false;
      prog.show(false);
      renderUpdate(d);
      msgEl.textContent = t('server.notFinished', 'That did not finish. The TV is still on v{version}.', { version: oldVersion });
      return;
    }
    const waited = Date.now() - t0;
    msgEl.textContent = waited > 240000 ? t('server.notBack', 'The server has not come back. See Updating in the README to roll back.')
      : waited > 30000 ? t('server.slow', 'Taking longer than usual - it can take up to two minutes.')
      : '';
  }
  msgEl.textContent = '';
  prog.done(doneLabel);
  const u = new URL(location.href);
  u.searchParams.set('tab', 'server');
  u.searchParams.set(param, version);
  setTimeout(() => location.replace(String(u)), 1200);
}

/*
 * Opening the tab is the check. What is already known shows at once, and an
 * attempt under two minutes old stands - answered or not - so switching back and
 * forth between tabs does not reach GitHub, or retry an offline TV, each time.
 * Check now is the way to look again sooner.
 */
async function checkOnOpen() {
  const d = await fetchJson(api(serverSubView === 'advanced' ? '/api/update?debugger=1' : '/api/update'), {}, 5000);
  if (!d || !d.ok) return;
  renderUpdate(d);
  noteArrival(d);
  if (updBusy || !d.writable || (d.attemptedMs !== null && d.attemptedMs < 120000)) return;
  q('upd-pill').className = 'pill idle';
  q('upd-pill').textContent = t('server.state.checking', 'checking');
  const r = await updControl('updateCheck', 'open');
  if (r && r.ok && r.state !== 'checking') return renderUpdate(r);
  // Failed, or a check someone else started is still running.
  setTimeout(loadUpdate, r && r.state === 'checking' ? 2000 : 0);
}

async function checkNow() {
  updBusy = true;
  updArrival = '';
  q('upd-pill').className = 'pill idle';
  q('upd-pill').textContent = t('server.state.checking', 'checking');
  const btn = q('upd-check');
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  try {
    const r = await updControl('updateCheck');
    updBusy = false;
    if (r && r.ok && r.state !== 'checking') renderUpdate(r); else loadUpdate();
  } finally {
    if (btn) { btn.disabled = false; btn.classList.remove('busy'); }
  }
}

function installUpdate() {
  const v = q('upd-install').dataset.v;
  const prompt = updViaHomebrewChannel
    ? t('server.install.confirm.package', 'Install v{version}?\n\nThe Glasshouse app closes while its package is replaced, then the server restarts. No rollback copy is kept.', { version: v })
    : t('server.install.confirm', 'Install v{version}?\n\nThe server is replaced and restarted, and the previous version stays on the TV so it can be rolled back.', { version: v });
  if (!confirm(prompt)) return;
  return runInstall(v, updInstalled, updProg, q('upd-msg'));
}

// The install the Server tab's button and the update pop-up both run, each
// reporting on its own bar and message.
async function runInstall(v, from, prog, msgEl) {
  updBusy = true;
  updArrival = '';
  q('upd-msg').textContent = '';
  msgEl.textContent = '';
  prog.show(true);
  prog.step(t('server.step.downloading', 'Downloading v{version}', { version: v }), 45, 1500);
  let installing = false;
  const watch = setInterval(async () => {
    const d = await fetchJson(api('/api/update'), {}, 2500);
    if (!installing && d && d.state === 'installing') {
      installing = true;
      prog.step(t('server.step.installing', 'Installing v{version}', { version: v }), 58, 1500);
    }
  }, 1000);
  const r = await updControl('update');
  clearInterval(watch);
  if (!r || (r.ok && r.updated)) return awaitRestart(v, t('server.step.updated', 'Updated to v{version}', { version: v }), 'updated', !!r, from, prog, msgEl);
  updBusy = false;
  prog.show(false);
  await loadUpdate();
  msgEl.textContent = r.ok ? (r.note || t('server.nothingNewer', 'Nothing newer to install.'))
    : (r.error || t('server.updateFailed', 'The update failed.'));
}

async function toggleTvUpdates() {
  const b = q('upd-tvblock');
  b.disabled = true;
  const r = await sendCommand('blockTvUpdates', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function toggleTvUpdater() {
  const b = q('upd-lgupdater');
  const stop = !b.dataset.on;
  if (stop && !confirm(t('server.tvUpdater.confirm', "Stop LG's updater? LG's Software Update page and updates from USB won't work until this is switched off again."))) return;
  b.disabled = true;
  const r = await sendCommand('stopTvUpdater', stop);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function toggleAppAutoUpdate() {
  const b = q('upd-appauto');
  b.disabled = true;
  const r = await sendCommand('appAutoUpdate', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function toggleAutoCheck() {
  const b = q('upd-auto');
  b.disabled = true;
  const r = await sendCommand('updateAutoCheck', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function toggleAskOnTv() {
  const b = q('upd-asktv');
  b.disabled = true;
  const r = await sendCommand('updateAskOnTv', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function toggleAutoInstall() {
  const b = q('upd-autoinst');
  b.disabled = true;
  const r = await sendCommand('updateAutoInstall', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function setAutoInstallDelay(value) {
  const sel = q('upd-autodelay');
  sel.disabled = true;
  const r = await sendCommand('updateAutoInstallDelay', Number(value));
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

// ---- update pop-up ----
/*
 * Off until switched on, and kept in this browser: the pop-up only ever shows
 * here, and so does dismissing it. A dismissed version is not offered again; the
 * next release is.
 */
const updPopProg = makeProgress('updpop-prog', 'updpop-step', 'updpop-bar', on => { q('updpop-btns').hidden = on; });
let updPopupOpener = null;

function updPopupOn() {
  try { return localStorage.getItem('updPopup') === '1'; } catch (e) { return false; }
}

function updPopupDismissedVersion() {
  try { return localStorage.getItem('updPopupDismissed') || ''; } catch (e) { return ''; }
}

function renderUpdatePopupToggle() {
  const on = updPopupOn();
  updateToggle('upd-popup', {
    cls: on ? 'good' : 'idle',
    label: on ? t('common.on', 'On') : t('common.off', 'Off'),
    on,
    disabled: false
  });
}

function toggleUpdatePopup() {
  const on = !updPopupOn();
  try {
    localStorage.setItem('updPopup', on ? '1' : '0');
    // Switching it on again offers the release that was dismissed before.
    if (on) localStorage.removeItem('updPopupDismissed');
  } catch (e) { /* private window */ }
  renderUpdatePopupToggle();
}

// Not while an install is under way, nor while the server is already busy with one.
function offerUpdatePopup(d) {
  if (!d.available || !updPopupOn() || !q('updpop').hidden || updBusy || updRestarting) return;
  if (d.state === 'downloading' || d.state === 'installing' || d.state === 'installed') return;
  if (updPopupDismissedVersion() === String(d.latest)) return;
  showUpdatePopup(d);
}

function showUpdatePopup(d) {
  const box = q('updpop');
  const canInstall = d.writable;
  box.dataset.v = d.latest;
  q('updpop-title').textContent = t('server.popup.title', 'v{version} is out', { version: d.latest });
  // The release's own one-line summary, written to be read at a glance.
  const news = (d.whatsNew || []).filter(r => r.summary);
  const latest = news.find(r => r.version === d.latest) || news[0];
  q('updpop-summary').textContent = latest ? latest.summary : '';
  q('updpop-summary').hidden = !latest;
  q('updpop-desc').textContent = !d.writable
    ? t('server.popup.desc.noControls', 'Controls are turned off in the config, so it cannot be installed from here.')
    : d.viaHomebrewChannel
    ? t('server.popup.desc.package', 'Installing it closes the Glasshouse app, replaces its package and restarts the server. No rollback copy is kept.')
    : t('server.popup.desc', 'Installing it replaces the server and restarts it. The previous version stays on the TV for rollback.');
  q('updpop-from').textContent = 'v' + d.installed;
  q('updpop-to').textContent = 'v' + d.latest;
  q('updpop-msg').textContent = '';
  q('updpop-install').hidden = !canInstall;
  q('updpop-btns').classList.toggle('one', !canInstall);
  updPopupOpener = document.activeElement;
  box.hidden = false;
  document.addEventListener('keydown', updPopupKeys);
  (canInstall ? q('updpop-install') : q('updpop-dismiss')).focus();
}

function closeUpdatePopup() {
  document.removeEventListener('keydown', updPopupKeys);
  q('updpop').hidden = true;
  if (updPopupOpener && updPopupOpener.focus) updPopupOpener.focus();
  updPopupOpener = null;
}

function dismissUpdatePopup() {
  if (updBusy || updRestarting) return;
  try { localStorage.setItem('updPopupDismissed', q('updpop').dataset.v); } catch (e) { /* private window */ }
  closeUpdatePopup();
}

// Escape dismisses; Tab stays inside, as the page behind it is not reachable.
function updPopupKeys(e) {
  if (e.key === 'Escape') return dismissUpdatePopup();
  if (e.key !== 'Tab') return;
  const open = Array.from(q('updpop').querySelectorAll('button')).filter(b => !b.hidden && !b.disabled && b.offsetParent !== null);
  if (!open.length) return;
  const first = open[0], last = open[open.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

// The same install as the Server tab's button; the pop-up is the confirmation.
function installFromPopup() {
  return runInstall(q('updpop').dataset.v, updInstalled, updPopProg, q('updpop-msg'));
}

q('updpop').addEventListener('click', e => { if (e.target === q('updpop')) dismissUpdatePopup(); });
renderUpdatePopupToggle();

async function toggleExpTileHiding() {
  const b = q('exp-tilehiding');
  b.disabled = true;
  const r = await sendCommand('setTileHidingAllowed', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

// Network time (#633). A switch, and the server's box only while it is on:
// the server is kept while off, so switching back on needs no retyping.
let ntpEditing = false;

// How far out the clock is, as a person would say it: 1 h 56 min, 12 min, 40 s.
function ntpOut(s) {
  if (s < 60) return t('server.ntp.outS', '{s} s', { s });
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? t('server.ntp.outHM', '{h} h {m} min', { h, m }) : t('server.ntp.outM', '{m} min', { m });
}

function renderNtp(n, cfg, writable) {
  const toggle = q('ntp-toggle'), form = q('ntp-form'), status = q('ntp-status'), input = q('ntp-server');
  if (!toggle) return;
  const on = cfg.enabled;
  if (on) ntpEditing = false;
  updateToggle('ntp-toggle', {
    cls: on ? 'good' : 'idle',
    label: on ? t('common.on', 'On') : t('common.off', 'Off'),
    on: on || ntpEditing,
    disabled: !writable
  });
  form.hidden = !(on || ntpEditing);
  q('ntp-save').disabled = !writable;
  input.disabled = !writable;
  if (document.activeElement !== input && !input.dataset.dirty) {
    input.value = cfg.server ? (cfg.port && cfg.port !== 123 ? hostPort(cfg.server, cfg.port) : cfg.server) : '';
  }
  status.classList.remove('row-err');
  if (ntpEditing) {
    status.hidden = false;
    status.textContent = t('server.ntp.enter', 'Enter the time server and save to switch this on.');
    return;
  }
  if (!on || !n) { status.hidden = true; return; }
  status.hidden = false;
  if (n.notTakenS !== null && n.notTakenS !== undefined) {
    status.classList.add('row-err');
    status.textContent = t('server.ntp.notTaken', 'The TV is not taking the time from the server, so its clock is still {out} out. Glasshouse tries again every hour.',
      { out: ntpOut(Math.abs(n.notTakenS)) });
  } else if (n.error) {
    status.classList.add('row-err');
    status.textContent = t('server.ntp.failing', 'The time server has not answered, so the TV keeps the time it has. {error}', { error: n.error });
  } else {
    status.textContent = n.setAgoS !== null
      ? t('server.ntp.setAgo', 'Set the clock {set}; last checked {checked}.',
          { set: cfgAge(n.setAgoS * 1000), checked: cfgAge(n.answeredAgoS * 1000) })
      : n.answeredAgoS !== null
        ? t('server.ntp.rightAgo', 'Checked {checked}: the clock was already right.', { checked: cfgAge(n.answeredAgoS * 1000) })
        : t('server.ntp.asking', 'Asking the time server\u2026');
  }
}

async function toggleNtp() {
  const b = q('ntp-toggle'), input = q('ntp-server');
  // Switching on with no server saved opens the box for one first.
  if (!b.dataset.on && !input.value.trim()) {
    ntpEditing = true;
    loadUpdate();
    q('ntp-form').hidden = false;
    input.focus();
    return;
  }
  // Switching off a box opened for a first server just closes it.
  if (ntpEditing) {
    ntpEditing = false;
    delete input.dataset.dirty;
    loadUpdate();
    return;
  }
  b.disabled = true;
  const r = await sendCommand('setNtpEnabled', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

// The TV's name, as the sidebar and Home Assistant show it. Empty puts back LG
// and the model, which the server answers with.
async function saveTvName() {
  const input = q('tvname-input'), btn = q('tvname-save');
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  try {
    const r = await sendCommand('setDeviceName', input.value.trim());
    if (r && r.ok) {
      delete input.dataset.dirty;
      input.value = r.name;
      if (q('nav-tv')) q('nav-tv').textContent = r.name;
    }
  } finally {
    if (btn) { btn.disabled = false; btn.classList.remove('busy'); }
  }
}

async function saveNtpServer() {
  const input = q('ntp-server'), btn = q('ntp-save');
  if (!input.value.trim()) return input.focus();
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  try {
    const r = await sendCommand('setNtpServer', input.value.trim());
    delete input.dataset.dirty;
    // A refusal, such as a mistyped address, is shown by sendCommand.
    if (r && r.ok) renderUpdate(r); else loadUpdate();
  } finally {
    if (btn) { btn.disabled = false; btn.classList.remove('busy'); }
  }
}

async function saveDashboardPort() {
  const input = q('port-input'), btn = q('port-save'), status = q('port-status');
  const port = input.value.trim();
  if (!port) return input.focus();
  status.hidden = true;
  status.classList.add('row-err');
  btn.disabled = true; btn.classList.add('busy');
  try {
    const r = await sendCommand('setDashboardPort', port);
    delete input.dataset.dirty;
    if (r && r.ok && r.restarting) {
      // The server comes back on the new port; this page's address is then stale.
      status.classList.remove('row-err');
      status.textContent = t('server.port.moving', 'Saved. The server is restarting on port {port}; this page opens there when it is back.', { port: r.newPort });
      status.hidden = false;
      const next = location.protocol + '//' + location.hostname + ':' + r.newPort + location.pathname + location.search + location.hash;
      // A browser that forbids the probe would otherwise wait here for good, so
      // after about fifteen seconds the page goes to the new address regardless.
      let tries = 0;
      const tryNext = () => {
        if (++tries > 8) { location.href = next; return; }
        fetch(location.protocol + '//' + location.hostname + ':' + r.newPort + '/api/caps', { mode: 'no-cors' })
          .then(() => { location.href = next; })
          .catch(() => { setTimeout(tryNext, 1500); });
      };
      setTimeout(tryNext, 2500);
    } else if (r && r.ok) {
      loadUpdate();
    }
    // A refusal, such as a port already in use, is shown by sendCommand.
  } finally {
    btn.disabled = false; btn.classList.remove('busy');
  }
}

// The Server tab's sub-tabs: 'general' or 'advanced'. The one last chosen in
// this browser is shown again; Advanced used to be a section left open here.
let serverSubView = 'general';

function setServerSubView(view, keep) {
  serverSubView = view === 'advanced' ? 'advanced' : 'general';
  const pane = q('serverpane');
  if (pane) pane.setAttribute('data-server-view', serverSubView);
  document.querySelectorAll('#server-subnav button[data-server-view]').forEach(b => {
    b.classList.toggle('on', b.getAttribute('data-server-view') === serverSubView);
  });
  if (typeof syncSubtabs === 'function') syncSubtabs(q('server-subnav'));
  if (serverSubView === 'advanced') {
    if (keep !== false || pane?.getClientRects().length) checkDebugger();
    if (typeof loadLocalCheck === 'function') loadLocalCheck();
    if (typeof loadTvDns === 'function') loadTvDns();
  }
  if (keep === false) return;
  try { localStorage.setItem('serverView', serverSubView); } catch (e) {}
}

(function restoreServerSubView() {
  let view = null;
  try {
    view = localStorage.getItem('serverView');
    if (!view && localStorage.getItem('srvAdvOpen') === '1') view = 'advanced';
    localStorage.removeItem('srvAdvOpen');
  } catch (e) {}
  if (view) setServerSubView(view, false);
})();

async function togglePrometheus() {
  const b = q('srv-prometheus');
  b.disabled = true;
  const r = await sendCommand('setPrometheusEnabled', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function toggleWatchTime() {
  const b = q('srv-watch');
  b.disabled = true;
  const r = await sendCommand('setHistoryEnabled', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

// Stopping keeps what is there; this deletes it.
async function clearWatchTime() {
  if (!confirm(t('server.watch.clearConfirm', 'Delete all watch time kept on the TV?'))) return;
  const r = await sendCommand('clearHistory');
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

// ---- settings backup ----
function backupMessage(text, bad) {
  const m = q('backup-msg');
  if (bad) noteError(m, text); else m.textContent = text;
  m.hidden = !text;
}

// Hands a backup to the browser as a file named for its TV and day.
function downloadBackupFile(b) {
  const model = String((b.from && b.from.model) || 'tv').replace(/[^A-Za-z0-9_-]+/g, '-');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2)], { type: 'application/json' }));
  a.download = `glasshouse-backup-${model}-${b.created.slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function saveBackup() {
  try {
    const r = await fetch(api('/api/backup'), { cache: 'no-store' });
    const b = await r.json();
    if (!r.ok || b.format !== 'glasshouse-backup') throw new Error(b.error || r.status);
    downloadBackupFile(b);
    backupMessage(t('server.backup.saved', 'Saved {count} LG settings and Glasshouse’s own.', { count: Object.keys(b.lg || {}).length }));
  } catch (e) {
    backupMessage(t('server.backup.saveFailed', 'Could not make a backup — {error}', { error: e.message }), true);
  }
}

async function restoreBackup(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  let b;
  try { b = JSON.parse(await file.text()); } catch (e) { b = null; }
  restoreBackupData(b);
}

async function restoreBackupData(b) {
  if (!b || b.format !== 'glasshouse-backup') {
    return backupMessage(t('server.backup.notBackup', 'That file is not a Glasshouse backup'), true);
  }
  const from = (b.from && b.from.model) || t('server.backup.unknownTv', 'an unknown TV');
  const when = b.created ? new Date(b.created).toLocaleString() : '?';
  if (!confirm(t('server.backup.confirmSettings', 'Restore the settings saved from {tv} on {date}? This changes settings on this TV.', { tv: from, date: when }))) return;
  backupMessage(t('server.backup.restoring', 'Restoring…'));
  try {
    const r = await fetch(api('/api/backup'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b)
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || r.status);
    const lg = d.lg || {};
    const skipped = lg.skipped || [];
    const consent = skipped.filter(s => s.reason === 'consent');
    let text = t('server.backup.restoredSettings', 'Changed {changed} settings, {same} were already so, {skipped} skipped as this TV does not have them or they are not available now.', {
      changed: (lg.applied || []).length, same: lg.unchanged || 0, skipped: skipped.length - consent.length
    });
    if ((lg.failed || []).length) text += ' ' + t('server.backup.failedSome', '{count} could not be set.', { count: lg.failed.length });
    if (consent.length) text += ' ' + t('server.backup.acrLeftOff', 'Live content recognition is left off: switching it on agrees to LG’s terms, so a backup never does.');
    const apps = d.apps || {};
    if ((apps.toInstall || []).length) text += ' ' + t('server.backup.appsToInstall', '{count} apps from the backup can be installed from the Apps tab.', { count: apps.toInstall.length });
    if ((apps.manual || []).length) text += ' ' + t('server.backup.appsManual', 'Not in the Homebrew Channel catalog, to install by hand: {names}.', { names: apps.manual.map(a => a.title).join(', ') });
    if (d.logsLeft) text += ' ' + t('server.backup.logsLeft', 'Log forwarding was left as it is here. It is set on the Tools tab.');
    if (d.restart) text += ' ' + t('server.backup.restarting', 'Glasshouse restarts to apply its own settings.');
    backupMessage(text);
  } catch (e) {
    backupMessage(t('server.backup.restoreFailed', 'Could not restore — {error}', { error: e.message }), true);
  }
}

// ---- daily backups, kept on the TV ----
function renderBackupDaily(daily, writable) {
  updateToggle('backup-daily', {
    cls: daily.enabled ? 'good' : 'idle',
    label: daily.enabled ? t('common.on', 'On') : t('common.off', 'Off'),
    on: daily.enabled,
    disabled: !writable
  });
  const list = q('backup-saved');
  list.hidden = !daily.saved.length;
  list.innerHTML = daily.saved.map(s => {
    const day = new Date(s.date + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    return `<div class="bk"><span class="bk-date">${esc(day)}</span>` +
      `<span class="bk-size">${esc(t('server.backup.kb', '{kb} KB', { kb: Math.max(1, Math.round(s.size / 1024)) }))}</span>` +
      `<button type="button" class="link-btn" data-name="${esc(s.name)}" data-do="download">${esc(t('server.backup.download', 'Download'))}</button>` +
      `<button type="button" class="link-btn" data-name="${esc(s.name)}" data-do="restore"${writable ? '' : ' disabled'}>${esc(t('server.backup.restoreSaved', 'Restore'))}</button></div>`;
  }).join('');
  for (const b of list.querySelectorAll('button')) {
    b.onclick = () => (b.dataset.do === 'download' ? downloadSavedBackup : restoreSavedBackup)(b.dataset.name);
  }
}

async function toggleBackupDaily() {
  const b = q('backup-daily');
  b.disabled = true;
  const r = await sendCommand('setBackupDaily', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function fetchSavedBackup(name) {
  const r = await fetch(api('/api/backup/saved?name=' + encodeURIComponent(name)), { cache: 'no-store' });
  const b = await r.json();
  if (!r.ok || b.format !== 'glasshouse-backup') throw new Error(b.error || r.status);
  return b;
}

async function downloadSavedBackup(name) {
  try {
    downloadBackupFile(await fetchSavedBackup(name));
  } catch (e) {
    backupMessage(t('server.backup.readFailed', 'Could not read that backup — {error}', { error: e.message }), true);
  }
}

async function restoreSavedBackup(name) {
  let b;
  try { b = await fetchSavedBackup(name); } catch (e) {
    return backupMessage(t('server.backup.readFailed', 'Could not read that backup — {error}', { error: e.message }), true);
  }
  restoreBackupData(b);
}

async function toggleExpScreensaver() {
  const b = q('exp-screensaver');
  b.disabled = true;
  const r = await sendCommand('setWebos10ScreensaversAllowed', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function toggleExpNativeKeyFilter() {
  const b = q('exp-nativekeyfilter');
  b.disabled = true;
  const r = await sendCommand('setNativeKeyFilterAllowed', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
  // The Remote tab's buttons, Settings panel tab and bars come and go with it.
  if (appsData) refreshRemoteKeys();
  if (typeof settingsBarInfo !== 'undefined' && settingsBarInfo && typeof loadSettingsBar === 'function') loadSettingsBar();
  else if (typeof loadSettingsPanelAvailable === 'function') loadSettingsPanelAvailable();
  if (typeof homeStatus !== 'undefined' && homeStatus && typeof loadHome === 'function') loadHome();
  if (typeof inputsData !== 'undefined' && inputsData && typeof loadInputs === 'function') loadInputs();
}

// 120 frames a second (lib/fastscreen.js): only on a TV it was found possible on.
function renderExpFast(fast, writable) {
  const row = q('exp-fast-row'), note = q('exp-fast-note');
  if (!row) return;
  row.hidden = !(fast && fast.offered);
  if (row.hidden) return;
  updateToggle('exp-fast', {
    cls: fast.on ? 'good' : 'idle',
    label: fast.on ? t('common.on', 'On') : t('common.off', 'Off'),
    on: fast.on,
    disabled: !writable
  });
  note.textContent = fast.stopped ? t('server.experimental.fast.stopped', 'Left off, as the TV restarted soon after it was last switched on. Switch it on to try again.')
    : fast.pending === 'failed' ? t('server.experimental.fast.failed', "The TV's software did not allow the change.")
    : fast.pending === 'standby' ? t('server.experimental.fast.standby', 'To finish, put the TV in standby for two minutes. This is needed after each restart of the TV.')
    : fast.pending === 'restart' ? t('server.experimental.fast.restart', 'Restart the TV to finish switching it off.')
    : '';
  note.hidden = !note.textContent;
}

async function toggleExpFast() {
  const b = q('exp-fast'), on = !b.dataset.on;
  if (on && !confirm(t('server.experimental.fast.confirm', 'Switch on 120 frames a second? It has been tried on few TVs so far. If anything goes wrong, restart the TV.'))) return;
  b.disabled = true;
  const r = await sendCommand('setScreen120Hz', on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

let changingFullscreen = false;
async function toggleFastFullscreen() {
  const b = q('exp-fullscreen');
  if (changingFullscreen) return;
  changingFullscreen = true;
  b.disabled = true;
  const r = await sendCommand('setFastFullscreen', !b.dataset.on, b);
  changingFullscreen = false;
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function setExpPalmbus(value) {
  const b = q('exp-palmbus');
  b.disabled = true;
  const r = await sendCommand('setLunaViaPalmbus', value);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

function toggleExpPalmbus() { setExpPalmbus(!q('exp-palmbus').dataset.on); }

async function toggleExpPointer() {
  const b = q('exp-pointer');
  b.disabled = true;
  const r = await sendCommand('setPointerEnabled', !b.dataset.on);
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}

async function savePointerSettings() {
  const transport = q('exp-pointer-transport'), rate = q('exp-pointer-rate');
  transport.disabled = rate.disabled = true;
  const r = await sendCommand('setPointerSettings', {
    transport: transport.value, updatesPerSecond: Number(rate.value)
  });
  if (r && r.ok) renderUpdate(r); else loadUpdate();
}
q('exp-pointer-transport').addEventListener('change', savePointerSettings);
q('exp-pointer-rate').addEventListener('change', savePointerSettings);

// The switch is the saved preference. A failed firewall change must never
// reverse the next click or turn a retry into permission to open the port.
let debuggerBusy = false, debuggerTimer, debuggerChecks = 0, debuggerRequest = 0;
let debuggerSnapshot, debuggerStatus;
async function checkDebugger() {
  if (debuggerBusy) return;
  const request = ++debuggerRequest;
  const d = await fetchJson(api('/api/update?debugger=1'), {}, 5000);
  if (request !== debuggerRequest || debuggerBusy) return;
  if (d && d.ok) renderDebugger({ ...d, debuggerListeners: d.debuggerListeners || {} });
  else if (debuggerStatus) renderDebugger({ ...debuggerStatus, debuggerListeners: {} });
}
function renderDebugger(d) {
  const status = d.devtools, button = q('srv-devtools');
  if (!button || status === undefined || debuggerBusy) return;
  clearTimeout(debuggerTimer);
  const allowed = d.allowNetworkDebugger === true;
  const pending = status === null, off = status === 'off', unsupported = status === 'unsupported';
  const rules = q('debug-rules'), note = q('debug-note'), retry = q('debug-retry');
  if (!debuggerStatus || debuggerStatus.devtools !== status || debuggerStatus.allowNetworkDebugger !== allowed) {
    debuggerSnapshot = null;
  }
  debuggerStatus = { devtools: status, writable: d.writable, allowNetworkDebugger: allowed };
  if (d.debuggerListeners) debuggerSnapshot = d.debuggerListeners;
  button.hidden = unsupported;
  updateToggle(button, {
    cls: allowed ? 'warn' : 'idle',
    label: allowed ? t('common.on', 'On') : t('common.off', 'Off'),
    on: allowed, disabled: !d.writable || off || pending || unsupported
  });
  button.setAttribute('aria-pressed', String(allowed));
  const message = pending ? t('pv.connectivity.checking', 'Checking…')
    : off ? t('server.devtools.off', 'Not running')
    : status === 'allowed' ? t('server.devtools.allowed', 'Network access allowed') : '';
  note.hidden = !message;
  note.textContent = message;
  rules.hidden = !!message;
  if (!pending) debuggerChecks = 0;
  // Only refresh a pending result while the owner is looking at Advanced.
  if (pending && debuggerChecks < 4 && button.getClientRects().length) {
    debuggerTimer = setTimeout(() => {
      if (!document.hidden && button.getClientRects().length) checkDebugger();
    }, 1000 * Math.pow(2, debuggerChecks++));
  }
  if (rules.hidden) {
    retry.hidden = true;
    return;
  }
  const both = status === 'closed', v4 = both || status === 'closed4', v6 = both || status === 'closed6';
  const info = debuggerSnapshot || {};
  const family4 = v4 ? 'blocked' : info.v4, family6 = v6 ? 'blocked' : info.v6;
  const exposed = family4 === 'network' || family6 === 'network';
  const safe = family => ['blocked', 'none', 'local'].includes(family);
  const clear = safe(family4) && safe(family6);
  const result = q('debug-result');
  result.className = 'pill ' + (clear ? 'good' : 'warn');
  result.textContent = both ? t('server.devtools.protected', 'Firewall protection confirmed')
    : clear ? t('server.devtools.clear', 'No network exposure detected')
    : exposed ? t('server.devtools.incomplete', 'Protection incomplete')
    : v4 || v6 ? t('server.devtools.partial', 'Firewall protection partially confirmed')
    : t('server.devtools.unknown', 'Firewall protection unconfirmed');
  function showFamily(id, family) {
    const el = q(id);
    el.className = family === 'network' ? 'pill bad' : family === 'blocked' ? 'pill good' : '';
    el.textContent = family === 'blocked' ? t('pv.adblock.state.blocked', 'Blocked')
      : family === 'none' ? t('server.devtools.none', 'Not listening')
      : family === 'local' ? t('server.devtools.local', 'Local only')
      : family === 'network' ? t('server.devtools.exposed', 'Potentially exposed')
      : t('server.devtools.unconfirmed', 'Unconfirmed');
  }
  showFamily('debug-v4', family4);
  showFamily('debug-v6', family6);
  const reasons = [];
  if (info.missing && !both) reasons.push(t('server.devtools.missing', 'This TV lacks {family} firewall support.', { family: info.missing }));
  if (exposed) reasons.push(t('server.devtools.risk', 'The debugger is listening and blocking is unconfirmed. Devices on the network may be able to connect without a password.'));
  else if (clear && !both) reasons.push(t('server.devtools.quiet', 'The debugger is not currently listening for network connections over {family}.', { family: v4 ? 'IPv6' : v6 ? 'IPv4' : 'IPv4 / IPv6' }));
  const explanation = q('debug-explain');
  explanation.textContent = reasons.join(' ');
  explanation.hidden = !reasons.length;
  retry.hidden = !d.writable || clear || allowed || unsupported;
  retry.disabled = retry.hidden;
}

async function toggleNetworkDebugger(retry) {
  const b = q('srv-devtools');
  if (debuggerBusy || b.disabled || (retry && q('debug-retry').hidden)) return;
  ++debuggerRequest;
  debuggerSnapshot = null;
  debuggerBusy = b.disabled = q('debug-retry').disabled = true;
  clearTimeout(debuggerTimer);
  const r = await sendCommand('setNetworkDebuggerAllowed', retry ? 'retry' : !b.dataset.on);
  debuggerBusy = false;
  if (r && r.ok) renderUpdate(r);
  await checkDebugger();
}

// ---- the app on the TV's home screen ----
/*
 * Offered here because an in-place update installs no app: it copies files and
 * runs nothing, so without this the only way to get the tile is to re-run
 * deploy.sh. Hidden where the TV will not take an unsigned app.
 */
let tvAppBusy = false;

function renderTvApp(d) {
  const row = q('tvapp-row');
  if (!row) return;
  row.hidden = !(d && d.supported);
  updateToggle('tvapp-btn', {
    cls: d.installed ? 'good' : 'idle',
    label: d.installed ? t('server.tvApp.added', 'Added') : t('server.tvApp.notAdded', 'Not added'),
    on: d.installed,
    disabled: !d.writable || tvAppBusy
  });
  q('tvapp-desc').textContent = d.installed
    ? t('server.tvApp.desc.added', 'Opens this dashboard on the TV itself, driven by the remote. Remove it to take the tile off the home screen.')
    : t('server.tvApp.desc', 'Adds a tile that opens this dashboard on the TV itself, driven by the remote.');
}

async function loadTvApp() {
  try {
    const d = await (await fetch(api('/api/tvapp'), { cache: 'no-store' })).json();
    renderTvApp(d);
  } catch (e) { /* leave the row hidden */ }
}

async function toggleTvApp() {
  if (tvAppBusy) return;
  const btn = q('tvapp-btn');
  const adding = !btn.dataset.on;
  if (!adding && !confirm(t('server.tvApp.remove.confirm', "Take the dashboard off the TV's home screen?"))) return;
  tvAppBusy = true;
  btn.disabled = true;
  btn.textContent = adding ? t('server.tvApp.adding', 'Adding\u2026') : t('server.tvApp.removing', 'Removing\u2026');
  const r = await sendCommand(adding ? 'tvAppInstall' : 'tvAppRemove');
  tvAppBusy = false;
  if (!r || !r.ok) noteError(q('upd-msg'), (r && r.error) || t('server.tvApp.failed', 'Could not change it.'));
  loadTvApp();
}

async function rollbackUpdate() {
  const v = q('upd-rollback').dataset.v, from = updInstalled;
  if (!confirm(t('server.rollback.confirm', 'Put v{version} back?', { version: v }))) return;
  updBusy = true;
  updArrival = '';
  q('upd-msg').textContent = '';
  updProg.show(true);
  updProg.step(t('server.step.restoring', 'Restoring v{version}', { version: v }), 45, 1500);
  const r = await updControl('updateRollback');
  if (!r || r.ok) return awaitRestart(v, t('server.step.rolledBack', 'Rolled back to v{version}', { version: v }), 'rolledback', !!r, from);
  updBusy = false;
  updProg.show(false);
  await loadUpdate();
  noteError(q('upd-msg'), r.error || t('server.rollbackFailed', 'The rollback failed.'));
}
