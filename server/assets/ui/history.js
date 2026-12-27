// Watch time: hours per app and input, from the server's history.

// The server keeps UTC hours; they are grouped into this browser's days.
const WATCH_TOP = 5;
const SCREEN_OFF_KEY = 'screen_off';
const SCREEN_SAVER_KEY = 'screen_saver';
// The TV on with nothing watched: listed apart, and left out of the totals and bars.
const isIdleKey = k => k === SCREEN_OFF_KEY || k === SCREEN_SAVER_KEY;

function watchDuration(sec) {
  const m = Math.round(sec / 60), h = Math.floor(m / 60);
  return h ? t('metrics.uptime.hours', '{h}h {m}m', { h, m: m % 60 }) : t('metrics.uptime.mins', '{m}m', { m });
}

function localDayKey(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
}

function watchName(key, titles) {
  if (key === SCREEN_OFF_KEY) return t('metrics.watch.screenOff', 'Screen off');
  if (key === SCREEN_SAVER_KEY) return t('metrics.watch.screenSaver', 'Screen saver');
  return titles[key] || key;
}

let watchPeriod = 7;
let watchSelection = null;
let watchData = null;

function watchDate(d) {
  return d.toLocaleDateString(undefined, {day:'numeric', month:'short'});
}

function watchBuckets(hours) {
  const days = {};
  const today = localDayKey(new Date());
  const hourly = Array.from({length:24}, () => ({}));
  function add(bucket, values) {
    for (const key in values) bucket[key] = (bucket[key] || 0) + values[key];
  }
  for (const [stamp, values] of Object.entries(hours)) {
    const date = new Date(stamp + ':00:00Z');
    const key = localDayKey(date);
    add(days[key] || (days[key] = {}), values);
    if (key === today) add(hourly[date.getHours()], values);
  }
  function sum(count, offset = 0) {
    const values = {};
    for (let day = offset; day < offset + count; day++) add(values, days[localDayKey(daysAgo(day))] || {});
    return values;
  }
  return {days, hourly, sum, today};
}

function watchedSeconds(values) {
  return Object.keys(values).reduce((sum, k) => sum + (isIdleKey(k) ? 0 : values[k]), 0);
}

function setWatchPeriod(days) {
  watchPeriod = days;
  watchSelection = null;
  if (watchData) drawWatchTime();
}

function selectWatchBar(key) {
  watchSelection = watchSelection === key ? null : key;
  drawWatchTime();
}

function watchSourceIcon(key, name) {
  if (/^hdmi\d+$|^livetv$/.test(key)) return inputIconHtml({name, input:key, tuner:key === 'livetv'});
  const app = installedApps.find(a => a.id === key || a.title === name);
  const image = app ? `<img alt="" loading="lazy" src="${esc(api('/api/apps/icon?id=' + encodeURIComponent(app.id)))}" onerror="this.remove()">` : '';
  return `<span aria-hidden="true">${esc(name.charAt(0))}</span>${image}`;
}

function drawWatchTime() {
  const {days, hourly, sum, titles} = watchData;
  const count = watchPeriod;
  const values = sum(count);
  const top = Object.keys(values).filter(k => !isIdleKey(k)).sort((a,b) => values[b] - values[a]).slice(0, WATCH_TOP);
  const bars = count === 1 ? hourly.map((v, hour) => {
    const label = String(hour).padStart(2, '0') + ':00';
    return {key:label, label, values:v, tick:hour % 4 === 0 ? label.slice(0,2) : ''};
  }) : Array.from({length:count}, (_, i) => {
    const date = daysAgo(count - i - 1);
    const key = localDayKey(date);
    const tick = count === 7 ? date.toLocaleDateString(undefined, {weekday:'short'}) : i % 5 === 0 ? date.getDate() : '';
    return {key, values:days[key] || {}, label:watchDate(date), tick};
  });
  const peak = Math.max(1, ...bars.map(b => watchedSeconds(b.values)));
  const selected = bars.find(b => b.key === watchSelection);
  const range = offset => count === 1 ? watchDate(daysAgo(offset))
    : watchDate(daysAgo(offset + count - 1)) + ' – ' + watchDate(daysAgo(offset));
  q('watch-range').textContent = range(0);
  q('watch-peak').textContent = peak > 1 ? watchDuration(peak) : '';
  q('watchblock').querySelectorAll('[data-days]').forEach(btn => {
    const period = Number(btn.dataset.days);
    btn.setAttribute('aria-pressed', period === count);
    btn.querySelector('strong').textContent = watchDuration(watchedSeconds(sum(period)));
  });
  const chart = q('watch-bars');
  const focus = chart.contains(document.activeElement) && document.activeElement.dataset.key;
  chart.dataset.count = count;
  chart.innerHTML = bars.map(b => {
    const parts = top.map(k => b.values[k] || 0);
    const seconds = watchedSeconds(b.values);
    parts.push(seconds - parts.reduce((a,b) => a + b, 0));
    const tip = esc(t('metrics.watch.dayTip', '{day}: {time}', {day:b.label, time:watchDuration(seconds)}));
    return `<button type="button" class="wb" data-key="${b.key}" aria-label="${tip}" title="${tip}" aria-pressed="${b === selected}" onclick="selectWatchBar(this.dataset.key)">
      <span class="wb-stack">${parts.map((s,i) => s ? `<b class="ws${i < top.length ? i : WATCH_TOP}" style="height:${s/peak*100}%"></b>` : '').join('')}</span>
      <span class="wb-day">${esc(String(b.tick))}</span></button>`;
  }).join('');
  if (focus) chart.querySelector('[data-key="' + focus + '"]')?.focus({preventScroll:true});

  // The TV has no record of days before counting began. Avoid a misleading comparison.
  q('watch-previous').hidden = !Object.keys(days).some(day => day <= localDayKey(daysAgo(count * 2 - 1)));
  q('watch-before').textContent = range(count) + ' · ' + watchDuration(watchedSeconds(sum(count, count)));
  const shown = selected ? selected.values : values;
  const seconds = watchedSeconds(shown);
  q('watch-caption').textContent = (selected ? selected.label : t('metrics.watch', 'Watch time')) + ' · ' + watchDuration(seconds);
  q('watch-all').hidden = !selected;
  const rows = Object.keys(shown).filter(k => !isIdleKey(k) && shown[k]).sort((a,b) => shown[b] - shown[a]);
  const list = rows.map(key => {
    const name = watchName(key, titles);
    const i = top.indexOf(key);
    return `<div class="watch-source">
      <span class="watch-icon">${watchSourceIcon(key, name)}</span>
      <span class="watch-name" translate="no">${esc(name)}</span><span>${esc(watchDuration(shown[key]))}</span>
      <span class="watch-track"><b class="ws${i < 0 ? WATCH_TOP : i}" style="width:${shown[key]/seconds*100}%"></b></span>
    </div>`;
  });
  const previousDetails = q('watch-list').querySelector('details');
  const focused = previousDetails && previousDetails.contains(document.activeElement);
  if (rows.length > WATCH_TOP) {
    const rest = list.splice(WATCH_TOP);
    list.push(`<details${previousDetails && previousDetails.open ? ' open' : ''}><summary>${esc(t('metrics.watch.other', 'Other'))} · ${esc(watchDuration(rows.slice(WATCH_TOP).reduce((n,k) => n + shown[k],0)))}</summary>${rest.join('')}</details>`);
  }
  if (!list.length && !seconds) list.push(`<div class="sub">${esc(t('metrics.watch.empty', 'Nothing counted yet. Time is counted while the screen is on.'))}</div>`);
  for (const key of [SCREEN_OFF_KEY, SCREEN_SAVER_KEY]) {
    if (shown[key]) list.push(`<div class="watch-idle"><span>${esc(watchName(key,titles))}</span><span>${esc(watchDuration(shown[key]))}</span></div>`);
  }
  q('watch-list').innerHTML = list.join('');
  if (focused) q('watch-list').querySelector('summary')?.focus({preventScroll:true});
}

function renderWatchTime(d) {
  q('metrics-sub-watch').hidden = q('watchblock').hidden = !d.enabled;
  syncSubtabs(q('metrics-subnav'));
  if (!d.enabled) {
    watchData = watchSelection = null;
    if (metricsSubView === 'watch') setMetricsSubView('overview');
    return;
  }
  const data = watchBuckets(d.hours || {});
  if (!watchData || watchData.today !== data.today) watchSelection = null;
  watchData = {...data, titles:d.titles || {}};
  drawWatchTime();
  const note = q('watch-note');
  note.hidden = d.clockSet !== false;
  note.textContent = t('metrics.watch.clockUnset', 'The TV’s clock is not set yet, so the time since it started is added once it is.');
}

async function loadWatchTime() {
  try {
    const full = metricsSubView === 'watch';
    const r = await fetch(api('/api/history?days=' + (full ? 61 : 1)), { cache: 'no-store' });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || 'failed');
    if (activeTab !== 'metrics' || full !== (metricsSubView === 'watch')) return;
    if (full || !d.enabled) renderWatchTime(d);
    else {
      q('metrics-sub-watch').hidden = false;
      syncSubtabs(q('metrics-subnav'));
    }
  } catch (e) {
    q('watch-list').innerHTML =
      `<div class="sub">${esc(t('metrics.watch.failed', 'Could not read watch time — {error}', { error: e.message }))}</div>`;
  }
}

/*
 * The numbers move while the tab is watched, as the other readings do: the
 * server counts the time in front up to the moment it is asked.
 */
const WATCH_REFRESH_MS = 30000;
let watchTimer = null;

function watchPolling(on) {
  clearInterval(watchTimer);
  watchTimer = null;
  if (!on || document.hidden) return;
  loadWatchTime();
  watchTimer = setInterval(loadWatchTime, WATCH_REFRESH_MS);
}

document.addEventListener('visibilitychange', () => watchPolling(activeTab === 'metrics'));

let tvActivityTimer = null;
let tvActivityReading = false;

function tvActivityViewChanged() {
  if (activeTab === 'metrics' && metricsSubView === 'activity' && !document.hidden) {
    if (!tvActivityTimer) {
      loadTvActivity();
      tvActivityTimer = setInterval(loadTvActivity, 5000);
    }
  } else if (tvActivityTimer) {
    clearInterval(tvActivityTimer);
    tvActivityTimer = null;
  }
}

function tvActivityLabel(event) {
  if (event.kind === 'saverStart') return t('metrics.activity.saverStart', 'Screensaver started');
  if (event.kind === 'saverEnd') return t('metrics.activity.saverEnd', 'Screensaver ended');
  if (event.kind === 'app') return event.input
    ? t('metrics.activity.input', 'Input changed to {name}', { name: event.title || event.key })
    : t('metrics.activity.app', 'App in front: {name}', { name: event.title || event.key });
  return perfEventName(event);
}

async function loadTvActivity() {
  if (tvActivityReading) return;
  const list = q('tv-activity-list');
  if (!list) return;
  tvActivityReading = true;
  try {
    const response = await fetch(api('/api/tv-activity'), { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error('activity unavailable');
    list.innerHTML = data.events.map(event => {
      const when = new Date(event.t);
      return `<div class="prot-row"><div class="prot-main"><div class="prot-title">${esc(tvActivityLabel(event))}</div></div>
        <time class="prot-status num" datetime="${when.toISOString()}">${esc(when.toLocaleString())}</time></div>`;
    }).join('') || `<p class="sub">${esc(t('metrics.activity.empty', 'No activity recorded yet.'))}</p>`;
  } catch (e) {
    list.innerHTML = `<div class="pv-note bad" role="alert">${esc(t('metrics.activity.failed', 'Could not load TV activity.'))}</div>`;
  } finally {
    tvActivityReading = false;
  }
}

document.addEventListener('visibilitychange', tvActivityViewChanged);
