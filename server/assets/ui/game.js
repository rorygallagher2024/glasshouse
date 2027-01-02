// The Game tab.

/* ---- game tab --------------------------------------------------------
   LG's Game Optimizer: its settings from /api/game, and the live frame rate
   from /api/game/fps, polled once a second only while the tab is open. The
   server holds the input binding only while it is being asked. */
let gameTimer = null;
const VRR_NAMES = { gsync: 'G-Sync', freesync: 'FreeSync' };
// The hour's readings the server kept, [seconds, rate] each, and when it last answered.
let gameHistory = [];
let gameHistoryAt = 0;

// The frame rate drawn on the TV itself (lib/framecounter), where the TV can draw it.
function gameCounterRow(d) {
  if (!d.counter || !d.counter.offered) return '';
  const now = d.counter.corner || 'off';
  return `<div class="oled-row"><div><div class="oled-name"><label for="gm-counter">${esc(t('game.counter', 'Frame rate on screen'))}</label></div>
      <div class="oled-desc">${esc(t('game.counterDesc', 'Shows it small in a top corner of the TV while an HDMI input is in a Game picture mode. Without VRR, it shows the signal\'s refresh rate.'))}</div></div>
    <div class="oled-ctl"><select id="gm-counter" class="pill-sel" ${d.writable ? '' : 'disabled'} onchange="saveGameCounter(this)">
      ${[['off', t('common.off', 'Off')], ['left', t('home.video.topLeft', 'Top left')], ['right', t('home.video.topRight', 'Top right')]]
        .map(o => `<option value="${o[0]}"${o[0] === now ? ' selected' : ''}>${esc(o[1])}</option>`).join('')}
    </select></div></div>`;
}

async function saveGameCounter(control) {
  control.disabled = true;
  let error = null;
  try {
    const r = await (await fetch(api('/api/remotekeys'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ frameCounter: control.value })
    })).json();
    if (!r || !r.ok) error = (r && r.error) || t('common.unknownError', 'unknown error');
  } catch (e) { error = e.message; }
  if (error) alert(t('apps.remoteKeys.failed', 'Could not change it: {error}', { error }));
  await loadGame();
}

// An input by the name it was given, or its port when it has none.
function inputName(port) {
  const m = /^hdmi[_-]?(\d+)(?:_[a-z0-9]+)?$/i.exec(port || '');
  const key = m ? 'hdmi' + m[1] : port;
  const name = lastInputNames[port] || lastInputNames[key];
  const bare = m ? 'HDMI ' + m[1] : port.toUpperCase().replace(/(\d)$/, ' $1');
  return name && name.replace(/\s/g, '').toLowerCase() !== key ? name + ' (' + bare + ')' : bare;
}

async function loadGame() {
  let d;
  try { d = await (await fetch(api('/api/game'), { cache: 'no-store' })).json(); } catch (e) { return; }
  if (q('tab-btn-game')) q('tab-btn-game').hidden = !d.available;
  if (!d.available) return;
  // LG reports "none" while the TV is not on an input it games on.
  const where = d.input && d.input !== 'none' ? inputName(d.input.toLowerCase()) : '';
  q('gm-scope').textContent = (where ? t('game.scope', 'LG keeps these for each input and genre. Showing {input}.', { input: where }) : '') +
    (d.pictureMode && d.pictureMode !== 'game' ? ' ' + t('game.notGameMode', 'They apply while the picture mode is Game Optimizer.') : '');
  q('game-rows').innerHTML = gameCounterRow(d) + d.rows.map(r =>
    '<div class="oled-row"><div><div class="oled-name">' + esc(r.title) + '</div>' +
    '<div class="oled-desc">' + esc(r.desc) + '</div></div><div class="oled-ctl">' + lgsControl(r) + '</div></div>').join('');
}

async function pollFps() {
  let d;
  try { d = await (await fetch(api('/api/game/fps?since=' + (gameHistory.length ? gameHistory[gameHistory.length - 1][0] : -3600)), { cache: 'no-store' })).json(); } catch (e) { return; }
  const f = (d && d.fps) || {};
  const vrr = f.vrrType && f.vrrType !== 'off';
  // Without VRR the TV's reading is the signal's fixed rate, not the game's.
  const hasRate = f.frameRate > 0;
  if (vrr && hasRate) {
    q('gm-lbl').textContent = t('game.frameRate', 'Frame rate');
    q('gm-fps').textContent = Math.round(f.frameRate);
    q('gm-unit').textContent = 'fps';
    q('gm-note').textContent = '';
  } else if (hasRate) {
    q('gm-lbl').textContent = t('game.refreshRate', 'Refresh rate');
    q('gm-fps').textContent = Math.round(f.frameRate);
    q('gm-unit').textContent = 'Hz';
    q('gm-note').textContent = t('game.noVrr', 'The frame rate shows here while a game uses VRR.');
  } else {
    q('gm-lbl').textContent = t('game.frameRate', 'Frame rate');
    q('gm-fps').textContent = '\u2014';
    q('gm-unit').textContent = '';
    q('gm-note').textContent = t('game.nothing', 'Nothing is playing on an HDMI input.');
  }
  q('gm-fps').parentElement.classList.toggle('empty', !hasRate);
  q('gm-vrr').classList.toggle('gm-active', !!vrr && hasRate);
  q('gm-vrr').textContent = vrr ? VRR_NAMES[f.vrrType] || f.vrrType.toUpperCase() : t('common.off', 'Off');
  q('gm-input').textContent = f.port ? inputName(f.port.toLowerCase()) : '\u2014';
  addHistory(d);
}

/* The frame rate over the last hour. The TV records a reading a second only
   while something asks for them, this tab or the drawer's Game page, so the gaps are
   when neither was open. */
function addHistory(d) {
  if (!d || !Array.isArray(d.history)) return;
  for (let i = 0; i + 1 < d.history.length; i += 2) gameHistory.push([d.history[i], d.history[i + 1]]);
  gameHistoryAt = d.at;
  gameHistory = gameHistory.filter(p => p[0] > d.at - 3600);
  q('gm-history').hidden = gameHistory.length < 2;
  if (gameHistory.length > 1) drawHistory();
}

let gameHover = null;
function drawHistory() {
  const c = q('gm-graph'), box = c.getBoundingClientRect();
  if (!box.width) return;
  const rates = gameHistory.map(p => p[1]);
  const mean = Math.round(rates.reduce((a, b) => a + b, 0) / rates.length);
  const low = Math.round(Math.min(...rates)), high = Math.round(Math.max(...rates));
  const stats = [[t('game.average', 'Average'), mean], [t('game.lowest', 'Lowest'), low], [t('game.highest', 'Highest'), high]];
  q('gm-stats').innerHTML = stats.map(([k, v]) => '<span>' + esc(k) + '<b>' + v + ' fps</b></span>').join('');
  c.setAttribute('aria-label', t('game.history', 'Frame rate history') + ': ' + stats.map(x => x.join(' ')).join(', '));

  const dpr = window.devicePixelRatio || 1, w = box.width - 38, h = box.height - 24;
  c.width = Math.round(box.width * dpr);
  c.height = Math.round(box.height * dpr);
  const g = c.getContext('2d'), css = getComputedStyle(c), ink = css.getPropertyValue('--w100').trim(), soft = css.getPropertyValue('--w80').trim();
  g.scale(dpr, dpr);
  // At least two minutes across, so the first readings do not fill the width.
  const from = Math.min(gameHistory[0][0], gameHistoryAt - 120), span = gameHistoryAt - from;
  const top = Math.max(60, Math.ceil(high / 30) * 30);
  const x = at => (at - from) / span * w, y = v => 8 + (1 - v / top) * (h - 8);
  g.font = '14px ' + css.fontFamily;
  g.fillStyle = soft;
  g.strokeStyle = soft;
  g.textBaseline = 'middle';
  g.textAlign = 'right';
  g.lineWidth = 1;
  for (const v of [0, top / 2, top]) {
    g.globalAlpha = .3;
    g.beginPath(); g.moveTo(0, Math.round(y(v)) + .5); g.lineTo(w, Math.round(y(v)) + .5); g.stroke();
    g.globalAlpha = 1;
    if (v) g.fillText(v, box.width, y(v));
  }
  const clock = at => new Date(at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  g.textBaseline = 'bottom';
  g.textAlign = 'left'; g.fillText(clock(from), 0, box.height);
  g.textAlign = 'right'; g.fillText(clock(gameHistoryAt), w, box.height);
  g.strokeStyle = soft;
  g.lineWidth = 1.6;
  g.lineJoin = 'round';
  g.beginPath();
  gameHistory.forEach((p, i) => {
    const joined = i && p[0] - gameHistory[i - 1][0] <= 5;
    if (joined) g.lineTo(x(p[0]), y(p[1]));
    else { g.moveTo(x(p[0]), y(p[1])); g.lineTo(x(p[0]) + 1, y(p[1])); }
  });
  g.stroke();
  const last = gameHistory[gameHistory.length - 1];
  g.fillStyle = ink;
  g.beginPath(); g.arc(x(last[0]), y(last[1]), 3, 0, 7); g.fill();

  // The reading under the pointer.
  const tip = q('gm-tip');
  tip.hidden = gameHover === null;
  if (gameHover === null) return;
  const at = from + Math.max(0, Math.min(1, gameHover / w)) * span;
  const near = gameHistory.reduce((a, b) => Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a);
  g.fillStyle = ink;
  g.beginPath(); g.arc(x(near[0]), y(near[1]), 4.5, 0, 7); g.fill();
  tip.textContent = new Date(near[0] * 1000).toLocaleTimeString() + ' \u00b7 ' + Math.round(near[1]) + ' fps';
  // Keep the reading inside the chart if it shrinks before the next pointer event or poll.
  tip.style.left = 'clamp(min(50%, 80px), ' + (100 * x(near[0]) / box.width) + '%, max(50%, 100% - 80px))';
}
q('gm-graph').addEventListener('pointermove', e => { gameHover = e.offsetX; drawHistory(); });
q('gm-graph').addEventListener('pointerleave', () => { gameHover = null; drawHistory(); });

function gamePolling(on) {
  clearInterval(gameTimer);
  gameTimer = null;
  if (!on || document.hidden) return;
  loadGame();
  pollFps();
  gameTimer = setInterval(pollFps, 1000);
}
