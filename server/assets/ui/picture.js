// The Picture tab: LG's picture settings for the picture on screen, grouped as
// LG's own Picture menu groups them. Which settings show, their choices and
// their ranges are the TV's; a setting the TV lacks or hides is left out.
let pictureTimer = null;
let pictureRevision = 0;
let pictureShown = '';
let pictureDayShown = '';
let cardShowing = null;

function picturePolling(on) {
  clearTimeout(pictureTimer);
  pictureTimer = null;
  // Sooner while a test card is up, as the remote changes its setting too.
  if (on && !document.hidden) pictureTimer = setTimeout(() => loadPicture(true), cardShowing ? 2000 : 5000);
}

// The sections in LG's order. White balance and colour management are on Advanced.
const PICTURE_GROUPS = [
  ['brightness', () => t('pic.brightness', 'Brightness')],
  ['colour', () => t('pic.colour', 'Colour')],
  ['clarity', () => t('pic.clarity', 'Clarity')],
  ['motion', () => t('pic.motion', 'Motion')],
  ['aspect', () => t('pic.aspect', 'Aspect ratio')]
];
const CMS_COLOURS = ['red', 'green', 'blue', 'cyan', 'magenta', 'yellow'];

// The input LG keeps these settings for, as the TV names it.
function pictureInput(dim, inputs) {
  const input = dim && dim.input;
  const port = /^hdmi[_-]?(\d+)(?:_[a-z0-9]+)?$/i.exec(input || '');
  if (port) {
    const key = 'hdmi' + port[1];
    const name = (inputs || {})[input] || (inputs || {})[key];
    return name && name.replace(/\s/g, '').toLowerCase() !== key ? name : 'HDMI ' + port[1];
  }
  if (input === 'default') return t('pic.input.apps', 'apps');
  if (input === 'dtv' || input === 'atv' || input === 'tv') return t('pic.input.tv', 'TV channels');
  return input || t('pic.input.unknown', 'this input');
}

function pictureRange(range) {
  if (!range) return '';
  const lowLatency = /ALLM$/.test(range);
  const raw = lowLatency ? range.slice(0, -4) : range;
  const base = ({ sdr: 'SDR', hdr: 'HDR', hdr10: 'HDR10', hlg: 'HLG', dolbyHdr: 'Dolby Vision', technicolorHdr: 'Technicolor HDR' })[raw] || raw;
  return lowLatency ? t('metrics.stream.lowLatency', '{format} \u00b7 Low latency', { format: base }) : base;
}

async function loadPicture(fromPoll) {
  clearTimeout(pictureTimer);
  pictureTimer = null;
  const revision = ++pictureRevision;
  try {
    const res = await fetch(api('/api/picture'), { cache: 'no-store' });
    const d = await res.json();
    if (!res.ok || !d || d.ok === false) throw new Error((d && d.error) || t('common.unknownError', 'unknown error'));
    if (revision !== pictureRevision) return;
    renderPicture(d, fromPoll === true);
    pictureError('');
  } catch (e) {
    if (revision === pictureRevision && fromPoll !== true) {
      pictureError(e.message);
      if (q('pic-export-table')) q('pic-export-table').hidden = true;
    }
  } finally {
    if (revision === pictureRevision && activeTab === 'picture') picturePolling(true);
  }
}

function pictureError(message) {
  const el = q('pic-error');
  el.innerHTML = message ? `<b>${esc(t('pic.readFailed', 'The TV’s picture settings could not be read.'))}</b>${esc(sentence(message))}` : '';
  el.hidden = !message;
}

async function downloadPicture() {
  const button = q('pic-export');
  if (button.disabled) return;
  button.disabled = true;
  pictureError('');
  try {
    const res = await fetch(api('/api/picture/export'), { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok || data.format !== 'glasshouse-picture-settings' || data.version !== 1) {
      throw new Error(data.error || t('common.unknownError', 'unknown error'));
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    // The input and mode tell apart several exports from one day.
    const part = v => String(v || '').replace(/^com\.webos\.app\./, '').replace(/[^A-Za-z0-9_-]+/g, '');
    const dim = data.dimension || {};
    a.download = ['glasshouse-picture', part(dim.input), part(dim.pictureMode), data.created.slice(0, 10)].filter(Boolean).join('-') + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (e) {
    pictureError(e.message);
  } finally {
    button.disabled = false;
  }
}

// The tab's views: search and ?open= name one.
function setPicSubView(view) {
  const pane = q('picpane'), nav = q('pic-subnav');
  if (!nav.querySelector('[data-pic-view="' + view + '"]')) return;
  pane.setAttribute('data-pic-view', view);
  nav.querySelectorAll('[role="tab"]').forEach(btn => btn.classList.toggle('on', btn.getAttribute('data-pic-view') === view));
  syncSubtabs(nav);
}

// Leaves out a view this TV has nothing for.
function syncPicSubTabs(has) {
  const nav = q('pic-subnav');
  nav.querySelectorAll('[data-pic-view]').forEach(btn => {
    const view = btn.getAttribute('data-pic-view');
    btn.hidden = has[view] === false;
    if (btn.hidden && btn.classList.contains('on')) setPicSubView('settings');
  });
  nav.hidden = has.profiles === false && has.advanced === false && has.cards === false;
}

// The tab is shown only where the TV offers picture settings, as the Game tab
// is only where it has a Game Optimizer.
async function checkPictureTab() {
  let d;
  try { d = await (await fetch(api('/api/picture'), { cache: 'no-store' })).json(); } catch (e) { return; }
  setPictureAvailable(!!(d && d.available));
}

function setPictureAvailable(on) {
  if (q('tab-btn-picture')) q('tab-btn-picture').hidden = !on;
  if (!on && activeTab === 'picture') showTab('control');
}

function renderPicture(d, fromPoll) {
  setPictureAvailable(d.available !== false);
  if (d.available === false) return;
  profileDay(d);
  // A poll that finds nothing new leaves the page alone, and one that does
  // waits while a control is in use, so a slider is not redrawn under a drag.
  const shown = JSON.stringify([d.rows, d.dimension, d.inputs, d.writable, d.saved, d.testCards]);
  if (fromPoll && shown === pictureShown) return;
  if (fromPoll && document.activeElement && document.activeElement.closest('#picpane select, #picpane input')) return;
  pictureShown = shown;
  pictureWritable = !!d.writable;
  lastPictureDim = d.dimension || {};
  lastPictureInputs = d.inputs || null;
  pictureSaved = d.saved || {};

  const rows = d.rows || [];
  // Shown once the settings are on the page, not alone while they load.
  if (q('pic-export-table')) q('pic-export-table').hidden = !rows.length;
  // Reset only where it would change something the tab shows, and can.
  if (q('pic-reset-row')) q('pic-reset-row').hidden = !d.writable || !rows.some(r => r.def !== undefined);
  const mode = rows.find(r => r.id === 'pictureMode');
  const dim = d.dimension || {};
  q('pic-now').hidden = !mode;
  if (mode) {
    const name = (mode.choices.find(c => c.value === mode.value) || {}).label || mode.value;
    q('pic-mode').textContent = name;
    const range = pictureRange(dim.dynamicRange);
    const input = pictureInput(dim, d.inputs);
    const port = /^hdmi[_-]?(\d+)(?:_[a-z0-9]+)?$/i.exec(dim.input || '');
    const hdmi = port ? 'HDMI ' + port[1] : '';
    q('pic-source').innerHTML = [input, hdmi !== input && hdmi, range].filter(Boolean)
      .map(part => '<span>' + esc(part) + '</span>').join('');
    const profile = (pictureSaved.pictures || []).find(p => p.on);
    q('pic-profile-now').innerHTML = profile ? '<button type="button" class="link-btn" data-pic-profiles>' + esc(t('pic.now.profile', 'Profile: {name}', { name: profile.called })) + '</button>' : '';
    q('pic-scope').textContent = range
      ? t('pic.scope', 'For {input}, in {range}. The TV keeps these settings for each input and picture mode, so they change with what is on screen.', { input: pictureInput(dim, d.inputs), range })
      : t('pic.scopeNoRange', 'For {input}. The TV keeps these settings for each input and picture mode, so they change with what is on screen.', { input: pictureInput(dim, d.inputs) });
    q('pic-mode-ctl').innerHTML = lgsControl(mode).replace(/<select\b/, '<select aria-label="' + esc(mode.title) + '"');
  }

  pictureDifferences(rows);
  q('pic-saved').innerHTML = rows.length ? savedPictures(d) : '';

  // Options of the mode itself, such as Filmmaker Mode's auto start, under it.
  const extra = rows.filter(r => r.group === 'mode' && r.id !== 'pictureMode');
  let html = extra.length ? '<div class="prot-table pic-extra">' + extra.map(pictureRow).join('') + '</div>' : '';
  PICTURE_GROUPS.forEach(([group, title]) => {
    const list = rows.filter(r => r.group === group);
    if (!list.length) return;
    // Settings the mode or the picture rule out are greyed, and said so once
    // under the heading rather than on each of them.
    const off = list.some(pictureOff);
    html += '<div class="pv-sec pic-sec">' + esc(title()) + '</div>' +
      (off ? pictureOffNote() : '') +
      '<div class="prot-table">' + list.map(pictureRow).join('') + '</div>';
  });
  const ai = rows.filter(r => r.section === 'aiPicture');
  if (ai.length) html += '<div class="pv-sec pic-sec">' + esc(t('pic.ai', 'AI')) + '</div><div class="prot-table">' + ai.map(pictureRow).join('') + '</div>';
  const wb = rows.filter(r => r.group === 'whiteBalance' && r.type !== 'points');
  const points = rows.find(r => r.type === 'points');
  const cms = rows.filter(r => r.group === 'cms');
  q('pic-groups').innerHTML = html;
  // Calibration, on a view of its own.
  q('pic-advanced').innerHTML = (wb.length
    ? pictureHead(t('pic.whiteBalance', 'White balance'), t('pic.whiteBalance.desc', 'Two-point calibration of the white point: gain sets each colour in the bright tones, offset in the dark. Leave at 0 without a meter.')) +
      (wb.some(pictureOff) ? pictureOffNote() : '') +
      '<div class="prot-table pic-wb">' + wb.map(pictureRow).join('') + '</div>' + (points ? pointsTable(points) : '') +
      (pictureWritable ? wbResetRow() : '') : '') + (cms.length ? cmsSection(cms) : '');
  q('pic-cards').innerHTML = testCards(d);
  syncPicSubTabs({ profiles: !!q('pic-saved').innerHTML, cards: !!d.testCards, advanced: !!(wb.length || cms.length) });
  if (!d.writable) q('picpane').querySelectorAll('button[data-lgs],select[data-lgs],input[data-lgs]').forEach(el => { el.disabled = true; });
}

function pictureHead(title, desc) {
  return '<div class="pv-sec pic-sec">' + esc(title) + '</div><div class="sub pic-sec-note">' + esc(desc) + '</div>';
}

function pictureOffNote() {
  return '<div class="sub pic-off-note">' + esc(t('pic.offNote', 'Greyed out: not available in the current picture mode, or for what is on screen.')) + '</div>';
}

/*
 * Picture profiles (lib/saved-pictures.js): the settings on screen kept under a
 * name, and switched to with one press.
 */
// Compare only scalar settings whose default LG supplies for this mode.
function pictureDifferences(rows) {
  const changes = [];
  for (const r of rows) {
    if (r.def == null || !['number', 'choice', 'switch'].includes(r.type)) continue;
    const value = r.type === 'switch' ? r.on : r.value;
    if (value == null || String(value) === String(r.def)) continue;
    const current = pictureDefaultShown(Object.assign({}, r, {def: value}));
    changes.push(`<div><span>${esc(r.title)}</span><span>${esc(pictureDefaultShown(r))} → <b>${esc(current)}</b></span></div>`);
  }
  const box = q('pic-diffs');
  box.hidden = !changes.length;
  box.querySelector('summary span').textContent = String(changes.length);
  box.querySelector('.pic-diff-list').innerHTML = changes.join('');
}

const pictureRanges = ['sdr', 'hdr', 'hlg', 'dolbyHdr', 'technicolorHdr'];
const pictureLevels = ['backlight', 'contrast', 'color', 'sharpness'];
function profileLevels(d, profile) {
  if (!profile.levels) return '';
  const values = [];
  for (const id of pictureLevels) {
    const row = (d.rows || []).find(r => r.id === id);
    const value = profile.levels[id];
    if (!row || value == null) continue;
    values.push(`<div><dt>${esc(row.title)}</dt><dd>${esc(String(value))}</dd></div>`);
  }
  return values.length ? '<dl class="pic-levels">' + values.join('') + '</dl>' : '';
}

// One of a profile's other settings (more in lib/saved-pictures.js): its name and value.
function settingText(x) {
  if (x.group) {
    return [x.group === 'cms' ? t('pic.cms', 'Colour management') : t('pic.whiteBalance', 'White balance'),
      x.changed ? t('pic.prof.adjusted', 'Adjusted') : t('pic.prof.untouched', 'Not adjusted')];
  }
  return [x.title, x.on !== undefined ? (x.on ? t('common.on', 'On') : t('common.off', 'Off'))
    : x.value !== undefined ? lgsNumber(x.min, x.value, x.track || 'signed') : x.label || ''];
}

// What else a profile changes, beyond the four numbers, and everything it holds.
const picturesOpen = new Set();
function otherSettings(list, id) {
  const pair = x => { const [name, value] = settingText(x); return `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`; };
  const changed = (list || []).filter(x => x.changed);
  return (changed.length ? `<div class="pic-changed"><div class="prot-desc">${esc(t('pic.prof.changed', 'Changed from LG\u2019s defaults'))}</div><dl>${changed.map(pair).join('')}</dl></div>` : '') +
    (id && list && list.length ? `<details class="pic-all" data-pic-all="${esc(id)}"${picturesOpen.has(id) ? ' open' : ''}><summary>${esc(t('pic.prof.all', 'All saved settings'))}</summary><dl>${list.map(pair).join('')}</dl></details>` : '');
}
document.addEventListener('toggle', e => {
  const id = e.target.dataset && e.target.dataset.picAll;
  if (id) picturesOpen[e.target.open ? 'add' : 'delete'](id);
}, true);

// The same for the picture on screen, from the rows on the page.
function changedNow(rows) {
  const out = [], groups = {};
  for (const r of rows || []) {
    if (r.section !== 'picture' || r.active === false || pictureLevels.includes(r.id)) continue;
    const calibration = r.group === 'whiteBalance' || r.group === 'cms';
    const differs = r.type === 'points' ? r.channels.some(c => c.def && String(c.values) !== String(c.def))
      : r.def !== undefined && String(r.type === 'switch' ? r.on : r.value) !== String(r.def);
    if (!differs || r.id === 'blackLevel') continue;
    if (calibration) { groups[r.group] = true; continue; }
    out.push({ title: r.title, changed: true, on: r.type === 'switch' ? r.on : undefined, value: r.type === 'number' ? r.value : undefined,
      min: r.min, track: r.track, label: r.type === 'choice' ? (r.choices.find(c => c.value === r.value) || {}).label : undefined });
  }
  return out.concat(['whiteBalance', 'cms'].filter(g => groups[g]).map(group => ({ group, changed: true })));
}

// Why the times are not changing the picture on screen, where they are not.
function timesNote(d, pictures) {
  const timed = pictures.filter(p => profileMinute(p) !== null);
  if (!timed.length) return '';
  const range = (d.dimension || {}).dynamicRange || 'sdr', here = timed.filter(p => (p.range || 'sdr') === range);
  let note = '';
  if (!here.length) {
    const names = [...new Set(timed.map(p => pictureRange(p.range || 'sdr')))].join(', ');
    note = t('pic.times.wait', '{now} is on screen, so your {range} times are waiting. When {range} comes back, the profile due by then comes on.', { now: pictureRange(range), range: names });
  } else if (!pictures.some(p => p.on)) {
    note = t('pic.times.own', 'The picture on screen isn\u2019t one of your profiles, so it won\u2019t change by itself. Press Use on a profile to start.');
  } else if (here.length === 1) {
    note = t('pic.times.one', '{name} stays on once its time comes. Give another {range} profile a time to switch back.', { name: here[0].called, range: pictureRange(range) });
  }
  return note ? '<div class="pic-note" role="status">' + esc(note) + '</div>' : '';
}

function timesHelp() {
  return '<div class="pic-how"><div class="prot-title">' + esc(t('pic.times', 'How daily times work')) + '</div><ul>' + [
    t('pic.times.range', 'SDR, HDR and Dolby Vision keep separate pictures. A profile for one never changes another: it waits until its own kind is on screen.'),
    t('pic.times.input', 'Each input keeps its own picture too. One that is already on a profile changes when you next watch it, even if the TV was off.'),
    t('pic.times.hand', 'A picture you have changed by hand is left alone until you press Use on a profile.')
  ].map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>';
}

// The test pattern from the top of Settings, drawn again with ids of its own.
let patternCount = 0;
function picturePattern(name, backlight) {
  const svg = document.querySelector('#pic-now .pic-pattern');
  if (!svg) return '';
  const n = ++patternCount;
  return `<span class="${name}"${backlight == null ? '' : ` style="--lit:${Math.min(100, backlight) / 100}"`}>` +
    svg.outerHTML.replace(/\bpic-(grey|grid|dial)\b/g, 'pic-$1-' + n) + '</span>';
}

// The picture on screen, as a profile would keep it.
function pictureNow(d) {
  const mode = (d.rows || []).find(r => r.id === 'pictureMode'), levels = {};
  for (const id of pictureLevels) {
    const row = (d.rows || []).find(r => r.id === id);
    if (row) levels[id] = row.value;
  }
  const name = mode ? (mode.choices.find(c => c.value === mode.value) || {}).label || mode.value : '';
  return { detail: [name, pictureRange((d.dimension || {}).dynamicRange)].filter(Boolean).join(' \u00b7 '), levels };
}

// The name for a new profile, kept while the page is redrawn.
let pictureName = '';
function profileName() {
  return `<div class="pic-name"><span class="home-info-input"><input type="text" name="called" maxlength="40" autocomplete="off" value="${esc(pictureName)}"
      placeholder="${esc(t('pic.prof.nameHint', 'Name, such as Night'))}" aria-label="${esc(t('pic.prof.nameLabel', 'Name for the profile'))}" aria-describedby="pic-new-err"></span>
      <button type="submit" class="pill">${esc(t('apps.pages.save', 'Save'))}</button></div>
    <div class="err-note" id="pic-new-err" role="alert"></div>`;
}

// What the tab says before there is a profile: what one is for, and the first step.
function profileIntro(d) {
  const night = t('home.wall.slotNight', 'Night');
  const day = [[night, 0, 7, 25], [t('pic.intro.day', 'Day'), 7, 17, 90], [t('home.wall.slotEvening', 'Evening'), 17, 22, 55], ['', 22, 24, 25]];
  const step = (n, title, text, more) => `<li><b>${n}</b><div><div class="prot-title">${esc(title)}</div><div class="prot-desc">${esc(text)}</div>${more || ''}</div></li>`;
  return `<div class="pic-intro">
    <div class="pic-demo" aria-hidden="true">${picturePattern('pic-demo-tv')}
      <div class="pic-day-track"><div class="pic-day-band" dir="ltr">${day.map(([name, from, to, lit]) =>
        `<i style="left:${from / .24}%;width:${(to - from) / .24}%;--lit:${lit / 100}">${name ? '<b>' + esc(name) + '</b>' : ''}</i>`).join('')}</div>
      <span class="wall-day-needle"></span></div></div>
    <form class="pic-intro-main" id="pic-new" novalidate>
      <div class="standby-title">${esc(t('pic.intro', 'The right picture, day and night'))}</div>
      <p>${esc(t('pic.intro.desc', 'A bright room and a dark one need different settings. Save each as a profile, then switch with one press or let the TV do it at a time you choose.'))}</p>
      ${profileName()}
      <div class="pic-intro-now">${esc(t('pic.new.saves', 'Saves the picture on screen now: {picture}.', { picture: pictureNow(d).detail }))}</div>${greyedLevels(d.rows)}
    </form>
  </div>
  <ol class="pic-steps">
    ${step(1, t('pic.step.set', 'Set the picture'), t('pic.step.set.desc', 'Choose a mode and adjust it until it looks right.'),
      `<button type="button" class="link-btn" data-pic-settings>${esc(t('pic.step.open', 'Open Settings'))}</button>`)}
    ${step(2, t('pic.step.save', 'Save it here'), t('pic.step.save.desc', 'A profile keeps the mode with its brightness, contrast, colour, white balance and more.'))}
    ${step(3, t('pic.step.use', 'Switch when you like'), t('pic.step.use.desc', 'Here, in the TV app or from Home Assistant. Or every day at a set time, sunrise or sunset.'))}
  </ol>`;
}

// The main settings a new profile would not hold, as LG's menu has them greyed out.
function greyedLevels(rows) {
  const names = (rows || []).filter(r => r.active === false && pictureLevels.includes(r.id)).map(r => r.title);
  return names.length ? '<div class="prot-desc pic-greyed">' + esc(t('pic.new.greyed', 'The TV has these greyed out right now, so they won\u2019t be saved: {settings}.', { settings: names.join(', ') })) + '</div>' : '';
}

// The last card: saves the picture on screen as another profile, or says which
// one it already is.
function newProfile(d, pictures) {
  const now = pictureNow(d), on = pictures.find(p => p.on);
  const head = `<div class="pic-profile-head">${picturePattern('pic-thumb', now.levels.backlight)}<div class="pic-profile-name">
    <div class="prot-title">${esc(t('pic.new', 'New profile'))}</div>${on ? '' : '<div class="prot-desc">' + esc(now.detail) + '</div>'}</div></div>`;
  const settings = kind => `<button type="button" class="${kind}" data-pic-settings>${esc(t('pic.step.open', 'Open Settings'))}</button>`;
  if (on) {
    return `<div class="pic-profile pic-new">${head}
      <div class="prot-desc">${esc(t('pic.new.same', 'The picture on screen is already saved as {name}. Change it on Settings, then come back to save it.', { name: on.called }))}</div>
      <div>${settings('pill idle')}</div></div>`;
  }
  return `<form class="pic-profile pic-new" id="pic-new" novalidate>${head}${profileLevels({ rows: (d.rows || []).filter(r => r.active !== false) }, now)}${otherSettings(changedNow(d.rows))}${greyedLevels(d.rows)}${profileName()}
    <div class="pic-profile-foot">${settings('link-btn')}</div></form>`;
}

function savedPictures(d) {
  const saved = d.saved || { pictures: [], undo: null };
  if (!saved.pictures.length) return d.writable ? profileIntro(d) : '';
  const unsaved = !saved.pictures.some(p => p.on);
  const card = p => {
    const range = pictureRange(p.range) || 'SDR', id = esc(p.id), called = esc(p.called);
    const use = p.on ? '<span class="pic-prof-on">' + inUseBadge() + '</span>'
      : !p.fits ? '<span class="pic-prof-off">' + esc(t('pic.prof.fits', 'Only for {range}', { range })) + '</span>'
      : d.writable ? `<button type="button" class="pill" data-pic-apply="${id}" aria-label="${esc(t('pic.prof.use', 'Use') + ': ' + p.called)}">${esc(t('pic.prof.use', 'Use'))}</button>` : '';
    const link = (what, text) => `<button type="button" class="link-btn" data-pic-${what}="${id}" data-called="${called}" aria-label="${esc(text + ': ' + p.called)}">${esc(text)}</button>`;
    return `<div class="pic-profile${p.on ? ' on' : ''}">
      <div class="pic-profile-head">${picturePattern('pic-thumb', (p.levels || {}).backlight)}<div class="pic-profile-name"><div class="prot-title" translate="no">${called}</div>
      <div class="prot-desc">${esc(p.detail)} · ${esc(range)}</div></div>${use}</div>
      ${profileLevels(d, p)}
      ${otherSettings(p.more, p.id)}
      ${pictureTime(d, p)}
      ${d.writable ? `<div class="pic-profile-foot">${p.fits && unsaved ? link('update', t('pic.prof.update', 'Replace with current picture')) : ''}${link('forget', t('pic.prof.delete', 'Delete'))}</div>` : ''}
    </div>`;
  };
  // A heading for each kind of picture once there are two, and the picture on
  // screen is saved among its own kind.
  const now = (d.dimension || {}).dynamicRange || 'sdr';
  const kinds = [...new Set(saved.pictures.map(p => p.range || 'sdr').concat(d.writable ? now : []))]
    .sort((a, b) => pictureRanges.indexOf(a.replace('ALLM', '')) - pictureRanges.indexOf(b.replace('ALLM', '')));
  const groups = kinds.map(kind => (kinds.length > 1 ? '<div class="lbl pic-kind">' + esc(pictureRange(kind)) +
      (kind === now ? ' <span>' + esc(t('pic.kind.now', 'On screen now')) + '</span>' : '') + '</div>' : '') +
    '<div class="pic-saved">' + saved.pictures.filter(p => (p.range || 'sdr') === kind).map(card).join('') +
    (d.writable && kind === now ? newProfile(d, saved.pictures) : '') + '</div>').join('');
  return timesNote(d, saved.pictures) +
    (saved.undo && d.writable ? '<div class="pic-undo"><span>' + esc(t('pic.prof.switched', 'Switched to {name}.', { name: saved.undo.called })) + '</span>' +
      '<button type="button" class="link-btn" id="pic-undo">' + esc(t('pic.prof.undo', 'Undo last change')) + '</button></div>' : '') +
    groups + sunPlace(d) + (saved.pictures.some(p => p.at) ? timesHelp() : '');
}

/*
 * The day's schedule above the profiles: midnight to midnight, a band for each
 * dynamic range, and a block from each profile's time to the next one's, lighter
 * for a brighter panel. With one time there is nothing to show.
 */
function profileMinute(p) {
  if (!p.at) return null;
  if (typeof p.at === 'string') return Number(p.at.slice(0, 2)) * 60 + Number(p.at.slice(3));
  const next = p.next && new Date(p.next);
  return next ? next.getHours() * 60 + next.getMinutes() : null;
}

// [{ range, parts: [{ p, from, to }] }], each part in minutes, to before from across midnight.
function profileSchedule(pictures) {
  const ranges = new Map();
  pictures.forEach(p => {
    const from = profileMinute(p), range = p.range || 'sdr';
    if (from === null) return;
    if (!ranges.has(range)) ranges.set(range, []);
    // Of two at the same minute the first is used.
    if (!ranges.get(range).some(x => x.from === from)) ranges.get(range).push({ p, from });
  });
  return [...ranges].map(([range, parts]) => {
    parts.sort((a, b) => a.from - b.from);
    parts.forEach((x, i) => { x.to = parts[(i + 1) % parts.length].from; });
    return { range, parts };
  });
}

function partAt(parts, minute) {
  return parts.find(x => x.from < x.to ? minute >= x.from && minute < x.to : minute >= x.from || minute < x.to);
}

function minuteTime(m) {
  return clockTime(String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'));
}

function profileBand(parts, minute) {
  const block = (x, from, to, named) => {
    const times = minuteTime(x.from) + ' \u2013 ' + minuteTime(x.to);
    const level = x.p.levels && x.p.levels.backlight;
    // The label keeps to the wider side of the Now line.
    const side = minute < from || minute >= to ? '' : minute - from < to - minute
      ? `;padding-left:${((minute - from) / 14.4).toFixed(3)}%` : `;padding-right:${((to - minute) / 14.4).toFixed(3)}%`;
    return `<i style="left:${(from / 14.4).toFixed(3)}%;width:${((to - from) / 14.4).toFixed(3)}%;--lit:${(level == null ? 50 : Math.min(100, level)) / 100}${side}" title="${esc(parts.length > 1 ? x.p.called + ' ' + times : x.p.called)}">` +
      (named ? `<b translate="no">${esc(x.p.called)}</b>${parts.length > 1 ? `<span>${esc(times)}</span>` : ''}` : '') + '</i>';
  };
  return '<div class="pic-day-band">' + parts.map(x => {
    if (parts.length === 1) return block(x, 0, 1440, true);
    if (x.from < x.to) return block(x, x.from, x.to, true);
    // Across midnight it is two blocks, named on the longer.
    const late = 1440 - x.from;
    return (x.to ? block(x, 0, x.to, x.to >= late) : '') + block(x, x.from, 1440, x.to < late);
  }).join('') + '</div>';
}

function profileDay(d) {
  const box = q('pic-day');
  const rows = profileSchedule((d.saved && d.saved.pictures) || []);
  const changing = rows.filter(r => r.parts.length > 1);
  box.hidden = !changing.length;
  if (box.hidden) return;
  // The heading is for the kind of picture on screen, where it has a schedule.
  const shown = changing.find(r => r.range === (d.dimension || {}).dynamicRange) || changing[0];
  const date = new Date(), minute = date.getHours() * 60 + date.getMinutes();
  const now = partAt(shown.parts, minute), next = partAt(shown.parts, now.to);
  const edge = minute < 60 ? ' at-start' : minute > 1380 ? ' at-end' : '';
  const html = `<div class="lbl pic-kicker">${esc(t('pic.day', 'Schedule'))}${rows.length > 1 || shown.range !== ((d.dimension || {}).dynamicRange || 'sdr') ? ' \u00b7 ' + esc(pictureRange(shown.range)) : ''}</div>
    <div class="standby-title">${esc(t('pic.day.until', '{name} until {time}', { name: now.p.called, time: minuteTime(now.to) }))}</div>
    <div class="pic-day-then">${esc(t('pic.day.then', 'Then {name} until {time}.', { name: next.p.called, time: minuteTime(next.to) }))}</div>
    <div class="pic-day-chart${rows.length > 1 ? ' ranged' : ''}${clock12 ? ' h12' : ''}" dir="ltr" aria-hidden="true">
      ${rows.length > 1 ? '<div class="pic-day-ranges">' + rows.map(r => '<span>' + esc(pictureRange(r.range)) + '</span>').join('') + '</div>' : ''}
      <div class="pic-day-track">${rows.map(r => profileBand(r.parts, minute)).join('')}
        <span class="wall-day-needle${edge}" style="left:${(minute / 14.4).toFixed(2)}%"><b>${esc(t('home.wall.now', 'Now'))}</b></span>
      </div>
      <div class="standby-scale">${['00', '06', '12', '18', '00'].map(h => '<span>' + esc(clockTime(h + ':00')) + '</span>').join('')}</div>
    </div>`;
  if (pictureDayShown !== html) { box.innerHTML = html; pictureDayShown = html; }
}

const SUN_OFFSETS = [5, 10, 15, 20, 30, 45, 60, 90, 120];

function sunEvent(event) {
  return event === 'sunrise' ? t('pic.prof.rise', 'Sunrise') : t('pic.prof.set', 'Sunset');
}

function sunOffset(n) {
  return n < 0 ? t('pic.prof.before', '{n} min before', { n: -n })
    : n > 0 ? t('pic.prof.after', '{n} min after', { n }) : t('pic.prof.noOffset', 'No offset');
}

// When a profile is used: at a set time, or from sunrise or sunset. One list
// says which, and what goes with it is beside it.
let pictureTiming = '';
function pictureTime(d, p) {
  const label = t('pic.prof.daily', 'Use every day');
  const sun = p.at && typeof p.at === 'object' ? p.at : null;
  if (!d.writable) {
    if (!p.at) return '';
    const when = sun ? sunEvent(sun.event) + (sun.offset ? ' \u00b7 ' + sunOffset(sun.offset) : '') : clockTime(p.at);
    return '<div class="prot-desc">' + esc(label + ': ' + when) + '</div>';
  }
  const id = esc(p.id), timed = typeof p.at === 'string' && p.at || pictureTiming === p.id;
  const option = (value, text, on) => `<option value="${value}"${on ? ' selected' : ''}>${esc(text)}</option>`;
  const kind = `<select class="pill-sel" data-pic-kind="${id}" aria-labelledby="pic-at-${id}">` +
    option('off', t('common.off', 'Off'), !sun && !timed) + option('time', t('pic.prof.setTime', 'Set time'), !sun && timed) +
    ['sunrise', 'sunset'].map(x => option(x, sunEvent(x), sun && sun.event === x)).join('') + '</select>';
  let beside = !timed ? '' : `<time-box optional aria-labelledby="pic-at-${id}" data-pic-at="${id}" value="${esc(p.at || '')}"></time-box>`;
  if (sun) {
    const offsets = SUN_OFFSETS.map(n => -n).reverse().concat(0, SUN_OFFSETS);
    // One set through the API can be any whole minute.
    if (!offsets.includes(sun.offset)) offsets.push(sun.offset);
    beside = `<select class="pill-sel" data-pic-offset="${id}" data-event="${esc(sun.event)}" aria-label="${esc(t('pic.prof.beforeAfter', 'Before or after'))}">` +
      offsets.sort((a, b) => a - b).map(n => option(n, sunOffset(n), n === sun.offset)).join('') + '</select>';
  }
  return `<div class="pic-at timer-ctl"><span id="pic-at-${id}">${esc(label)}</span>${kind}${beside}${sunNote(d, p)}</div>`;
}

// When the sun next brings it, or why it will not.
function sunNote(d, p) {
  if (!p.at || typeof p.at !== 'object') return '';
  return '<span class="pic-at-next">' + esc(p.next ? t('pic.prof.next', 'Next at {time}', { time: clockTime(new Date(p.next).toTimeString().slice(0, 5)) })
    : !d.saved.place ? t('pic.prof.needPlace', 'Add your location below to use this.')
    : t('pic.prof.noSun', 'The sun doesn\u2019t rise or set there at the moment.')) + '</span>';
}

// Where the sun is followed from, for every profile: the weather's place on
// Glasshouse Home while it shows one, or one typed here.
function sunPlace(d) {
  const saved = d.saved || { pictures: [] };
  if (!saved.pictures.some(p => p.at && typeof p.at === 'object')) return '';
  const place = saved.place;
  const title = '<div class="prot-title" id="pic-place-t">' + esc(t('pic.place', 'Location for sunrise and sunset')) + '</div>';
  if (place && place.live) {
    return '<div class="pic-place">' + title + '<div class="prot-desc">' +
      esc(t('pic.place.home', '{place}, from the weather on Glasshouse Home. The times are worked out on the TV.', { place: place.name })) + '</div></div>';
  }
  if (!d.writable) return '';
  const field = (name, text, limit) => `<label>${esc(text)}<span class="home-info-input"><input type="number" name="${name}" min="-${limit}" max="${limit}" step="any" autocomplete="off" value="${place ? esc(String(place[name])) : ''}" aria-describedby="pic-place-err"></span></label>`;
  return `<form class="pic-place" id="pic-place" novalidate aria-labelledby="pic-place-t">${title}
    <div class="prot-desc">${esc(t('pic.place.desc', 'The times are worked out on the TV, and your location isn\u2019t sent anywhere. It is kept to one decimal place, which is close enough. Use a minus sign for south or west.'))}</div>
    <div class="pic-place-row">${field('latitude', t('pic.place.lat', 'Latitude'), 90)}${field('longitude', t('pic.place.lon', 'Longitude'), 180)}
      <button class="pill idle" type="submit">${esc(t('apps.pages.save', 'Save'))}</button></div>
    <div class="err-note" id="pic-place-err" role="alert"></div></form>`;
}

// Draws the profiles again, and goes back to the control that was used.
async function reloadProfiles(selector) {
  pictureShown = '';
  await loadPicture();
  const el = selector && document.querySelector(selector);
  if (el) el.focus({ preventScroll: true });
}

// Sends what a form holds, with an error shown in the form.
async function saveForm(form, action, value, then) {
  const button = form.querySelector('[type="submit"]'), note = form.querySelector('.err-note');
  note.textContent = '';
  button.disabled = true;
  try {
    const r = await (await fetch(api('/api/control'), { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, value }) })).json();
    if (!r.ok) throw new Error(r.error || t('common.actionFailed', 'Action failed'));
    await then();
  } catch (e) {
    noteError(note, e.message);
  } finally { button.disabled = false; }
}

function savePlace(form) {
  const value = name => { const v = form.elements[name].value; return v === '' ? null : Number(v); };
  return saveForm(form, 'picturePlace', { latitude: value('latitude'), longitude: value('longitude') }, () => reloadProfiles('#pic-place button'));
}

function saveProfile(form) {
  const field = form.elements.called, name = field.value.trim();
  if (!name) {
    noteError(form.querySelector('.err-note'), t('pic.prof.nameFirst', 'Give the profile a name first.'));
    return field.focus();
  }
  if (!replaceProfile(name)) return;
  return saveForm(form, 'pictureSave', name, () => { pictureName = ''; return reloadProfiles('.pic-profile.on select'); });
}

// Asks before one of the same name is replaced.
function replaceProfile(name) {
  const old = (pictureSaved.pictures || []).find(p => p.called.toLowerCase() === name.toLowerCase());
  return !old || confirm(t('pic.prof.replace', 'Replace the profile {name} with the current settings?', { name: old.called }));
}

document.addEventListener('submit', e => {
  const id = e.target && e.target.id;
  if (id !== 'pic-place' && id !== 'pic-new') return;
  e.preventDefault();
  if (id === 'pic-place') savePlace(e.target); else saveProfile(e.target);
});
document.addEventListener('input', e => {
  if (e.target.name === 'called' && e.target.closest('#pic-new')) pictureName = e.target.value;
});

// A time is sent as it is typed, and the page redrawn once the field is left.
document.addEventListener('change', async e => {
  const el = e.target, data = el.dataset || {};
  if (data.picAt) return sendCommand('pictureTime', { id: data.picAt, at: el.value });
  if (data.picKind) {
    const sun = el.value === 'sunrise' || el.value === 'sunset';
    pictureTiming = el.value === 'time' ? data.picKind : '';
    await sendCommand('pictureTime', { id: data.picKind, at: sun ? { event: el.value, offset: 0 } : '' });
    return reloadProfiles(el.value === 'time' ? '[data-pic-at="' + data.picKind + '"] select' : '[data-pic-kind="' + data.picKind + '"]');
  }
  if (data.picOffset) {
    await sendCommand('pictureTime', { id: data.picOffset, at: { event: data.event, offset: Number(el.value) } });
    return reloadProfiles('[data-pic-offset="' + data.picOffset + '"]');
  }
});

document.addEventListener('click', async e => {
  const b = e.target.closest('#pic-saved button[data-pic-apply],#pic-saved button[data-pic-forget],#pic-saved button[data-pic-update],#pic-undo');
  if (!b || b.disabled) return;
  if (b.dataset.picForget && !confirm(t('pic.prof.deleteConfirm', 'Delete the profile {name}? Your picture stays as it is.', { name: b.dataset.called }))) return;
  if (b.dataset.picUpdate && !replaceProfile(b.dataset.called)) return;
  b.disabled = true;
  if (b.dataset.picApply) await sendCommand('pictureApply', b.dataset.picApply);
  else if (b.dataset.picForget) await sendCommand('pictureForget', b.dataset.picForget);
  else if (b.dataset.picUpdate) await sendCommand('pictureSave', b.dataset.called);
  else await sendCommand('pictureUndo');
  pictureShown = '';
  loadPicture();
});
document.addEventListener('click', e => {
  if (e.target.closest('[data-pic-settings]')) setPicSubView('settings');
  else if (e.target.closest('[data-pic-profiles]')) setPicSubView('profiles');
});
let pictureSaved = {};

/*
 * Test cards (lib/testcards.js), full screen on the TV, each beside the
 * settings it is for. The little pictures are drawn here; the black card's
 * steps are lighter than the real ones, or they would not show.
 */
const cardBars = (n, x, step, w, y, h, fill) => Array.from({ length: n }, (_, i) => `<path fill="${fill(i)}" d="M${x + i * step} ${y}h${w}v${h}h-${w}z"/>`).join('');
const cardGrey = v => `rgb(${v},${v},${v})`;
const CARD_PICTURES = {
  black: () => cardBars(8, 19, 15.8, 12.5, 24, 42, i => cardGrey(14 + i * 9)),
  white: () => '<path fill="#fff" d="M28 24h104v42H28z"/>' + cardBars(8, 34, 11.8, 8.5, 30, 30, i => cardGrey(244 - i * 9)),
  colour: () => cardBars(7, 15, 18.6, 18.6, 12, 36, i => ['#bfbfbf', '#bfbf00', '#00bfbf', '#00bf00', '#bf00bf', '#bf0000', '#0000bf'][i]) +
    cardBars(6, 15, 22, 20, 51, 21, i => ['#f4d0b1', '#e7b48f', '#d29e7c', '#b48061', '#865643', '#573229'][i]),
  grey: () => cardBars(11, 15, 11.8, 11.8, 14, 28, i => cardGrey(i * 25.5)) + cardBars(26, 15, 5, 5, 45, 28, i => cardGrey(255 - i * 10.2)),
  sharpness: () => '<path fill="#808080" d="M0 0h160v90H0z"/><path stroke="#1b1b1b" d="M16 15v25m9-25v25m9-25v25M16 50h45M16 57h45M16 64h45"/><path stroke="#e0e0e0" d="M99 15v25m9-25v25m9-25v25M99 50h45M99 57h45M99 64h45"/>' +
    '<g fill="none" stroke-width="6"><circle cx="80" cy="31" r="8" stroke="#1b1b1b"/><circle cx="80" cy="59" r="8" stroke="#e0e0e0"/></g>'
};
function cardPicture(id) {
  return `<svg class="tc-pic" viewBox="0 0 160 90" shape-rendering="${id === 'sharpness' ? 'auto' : 'crispEdges'}" aria-hidden="true">${(CARD_PICTURES[id] || (() => ''))()}</svg>`;
}

function testCards(d) {
  const tc = d.testCards;
  cardShowing = tc ? tc.showing : null;
  if (!tc) return '';
  const at = tc.cards.findIndex(c => c.id === tc.showing), card = tc.cards[at];
  const button = (id, text, kind) => `<button type="button" class="pill${kind || ''}" data-pic-card="${esc(id)}">${esc(text)}</button>`;
  let stage;
  if (card) {
    const rows = ['pictureMode'].concat(card.settings).map(id => (d.rows || []).find(r => r.id === id)).filter(Boolean);
    stage = `<div class="lbl pic-kicker" role="status">${esc(t('pic.card.on', 'On the TV now'))}</div>
      <div class="standby-title">${esc(card.title)}</div><p>${esc(card.hint)}</p>
      <div class="prot-table">${rows.map(pictureRow).join('')}</div>${rows.some(pictureOff) ? '<div class="prot-desc">' + esc(t('pic.offNote', 'Greyed out: not available in the current picture mode, or for what is on screen.')) + '</div>' : ''}
      <div class="tc-acts">${at ? button(tc.cards[at - 1].id, t('pic.card.previous', 'Previous card'), ' idle') : ''}${at < tc.cards.length - 1 ? button(tc.cards[at + 1].id, t('pic.card.next', 'Next card')) : ''}${button('', t('pic.card.close', 'Close on the TV'), ' idle')}</div>`;
  } else {
    stage = `<div class="standby-title">${esc(t('pic.card.intro', 'Set the picture up by eye'))}</div>
      <p>${esc(t('pic.card.intro.desc', 'Each card fills the TV and shows what one setting does. Work through them in order, with the room lit as you usually watch.'))}</p>
      <div class="tc-acts">${button(tc.cards[0].id, t('pic.card.start', 'Show the first card'))}</div>`;
  }
  return `<div class="tc-stage">${cardPicture(card ? card.id : tc.cards[0].id)}<div>${stage}</div></div>
    <div class="tc-list">${tc.cards.map(c => `<button type="button" class="tc-card" data-pic-card="${esc(c.id)}"${c === card ? ' aria-current="true"' : ''}>${cardPicture(c.id)}${esc(c.title)}</button>`).join('')}</div>
    <div class="err-note" id="pic-card-err" role="alert"></div>
    <div class="pic-how"><div class="prot-title">${esc(t('pic.card.hdmi', 'Using the result on an HDMI input'))}</div><ul>${[
      t('pic.card.hdmi.apart', 'The cards play as an app, and the TV keeps separate picture settings for apps and for each input.'),
      t('pic.card.hdmi.carry', 'To carry the result over, save it on Profiles, switch to the input and press Use.'),
      t('pic.card.hdmi.sdr', 'The cards are SDR. HDR and Dolby Vision have settings of their own.')
    ].map(x => '<li>' + esc(x) + '</li>').join('')}</ul><button type="button" class="link-btn" data-pic-profiles>${esc(t('pic.card.profiles', 'Open Profiles'))}</button></div>`;
}

// Held while a card opens: the first one also installs the app that shows it.
document.addEventListener('click', async e => {
  const b = e.target.closest('#pic-cards [data-pic-card]');
  if (!b || b.disabled) return;
  const all = q('pic-cards').querySelectorAll('[data-pic-card]');
  all.forEach(x => { x.disabled = true; });
  let error = '';
  try {
    const res = await fetch(api('/api/control'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'testCard', value: b.dataset.picCard || null }) });
    const r = await res.json();
    if (!r.ok) error = r.error || t('common.unknownError', 'unknown error');
  } catch (x) { error = x.message; }
  pictureShown = '';
  await loadPicture();
  if (error) { q('pic-cards').querySelectorAll('[data-pic-card]').forEach(x => { x.disabled = false; }); noteError(q('pic-card-err'), error); }
});

// Greyed out for the mode or what is on screen, with no reason of its own.
function pictureOff(r) {
  return r.active === false && !r.inactive && r.section === 'picture';
}

/*
 * LG's default for a setting in this picture mode, shown the way the control
 * itself would: a mark under a slider at LG's value, which puts it back when
 * clicked, (default) beside LG's value in a list, and for a switch a line in
 * its description where it differs.
 * Nothing changes colour, as a setting moved from LG's value is not a fault.
 */
let pictureWritable = false;
function pictureDefaultShown(r) {
  if (r.type === 'switch') return r.def ? t('common.on', 'On') : t('common.off', 'Off');
  if (r.type === 'choice') return ((r.choices || []).find(c => c.value === r.def) || { label: String(r.def) }).label;
  return lgsNumber(r.min, r.def, r.track || 'signed');
}
// A choice's list with LG's value named as the default.
function pictureWithDefault(r) {
  if (r.def === undefined || r.type !== 'choice' || !r.choices) return r;
  return Object.assign({}, r, { choices: r.choices.map(c => c.value === r.def
    ? { value: c.value, label: t('pic.defaultOption', '{value} (default)', { value: c.label }) } : c) });
}
// The control's HTML with LG's default added: after any aria-label, which goes
// on the control's first select or button.
function pictureDefaultMark(r, html, setTo) {
  if (r.def === undefined) return html;
  const label = t('pic.defaultIs', 'Default value: {value}', { value: pictureDefaultShown(r) });
  if (r.type === 'switch') {
    // A switch has no scale to mark, so where it differs from LG's value, its description says so.
    if (r.on === r.def) return html;
    return html.replace('<div class="prot-desc">' + esc(r.desc), '<div class="prot-desc">' + esc(r.desc) + ' <span class="pic-def-note">' + esc(label) + '.</span>');
  }
  if (r.type !== 'number' || !(r.max > r.min) || r.def < r.min || r.def > r.max) return html;
  const at = (r.def - r.min) / (r.max - r.min);
  const style = ' style="--at:' + at.toFixed(4) + '"';
  const tick = pictureWritable && r.active !== false
    ? '<button type="button" class="pic-tick"' + style + ' data-lgs-def="' + esc(r.id) + '" data-def="' + esc(JSON.stringify(setTo === undefined ? r.def : setTo)) + '"' +
      ' title="' + esc(label + '. ' + t('pic.defaultSet', 'Put back LG’s default')) + '" aria-label="' + esc(r.title + ': ' + label + '. ' + t('pic.defaultSet', 'Put back LG’s default')) + '"></button>'
    : '<span class="pic-tick"' + style + ' title="' + esc(label) + '"></span>';
  return html.replace(/(<input type="range"[^>]*>)/, '<span class="pic-rng">$1' + tick + '</span>');
}
document.addEventListener('click', e => {
  const b = e.target.closest('#picpane button[data-lgs-def]');
  if (!b) return;
  e.preventDefault();
  b.disabled = true;
  const value = JSON.parse(b.dataset.def);
  const el = { dataset: { lgs: b.dataset.lgsDef }, closest: () => b.closest('[data-reload]') };
  setLgs(el, value);
});

// The Reset in LG's Picture menu: every setting of this picture mode, for this
// input, back to LG's.
async function resetPicture() {
  const button = q('pic-reset');
  if (button.disabled) return;
  const mode = q('pic-mode').textContent;
  if (!confirm(t('pic.resetConfirm', 'Reset {mode} to LG’s default settings?\n\nEvery picture setting of {mode} for {input} goes back to how LG set it. Other inputs and picture modes, and the aspect ratio, stay as they are. This cannot be undone.',
    { mode, input: pictureInput(lastPictureDim, lastPictureInputs) }))) return;
  button.disabled = true;
  // sendCommand shows a refusal, such as an ISF-locked mode, as it does any other.
  await sendCommand('pictureReset');
  button.disabled = false;
  loadPicture();
}
// The Reset in LG's White Balance menu, at the end of the section.
function wbResetRow() {
  return '<div class="prot-table pic-wb-reset"><div class="prot-row"><div class="prot-main"><div class="prot-title">' +
    esc(t('pic.wbResetTitle', 'Reset white balance')) + '</div><div class="prot-desc">' +
    esc(t('pic.wbResetDesc', 'Puts the white balance of this picture mode, for this input, back to LG’s defaults, as Reset in LG’s own White Balance menu does.')) +
    '</div></div><div class="prot-status"><button type="button" class="pill idle" id="pic-wb-reset" onclick="resetWhiteBalance()">' +
    esc(t('pic.reset', 'Reset')) + '</button></div></div></div>';
}

async function resetWhiteBalance() {
  const button = q('pic-wb-reset');
  if (!button || button.disabled) return;
  const mode = q('pic-mode').textContent;
  if (!confirm(t('pic.wbResetConfirm', 'Reset the white balance of {mode} to LG’s defaults?\n\nThe method, gain, offset and every point of {mode} for {input} go back to how LG set them. Other inputs and picture modes stay as they are. This cannot be undone.',
    { mode, input: pictureInput(lastPictureDim, lastPictureInputs) }))) return;
  button.disabled = true;
  await sendCommand('whiteBalanceReset');
  button.disabled = false;
  loadPicture();
}
let lastPictureDim = {};
let lastPictureInputs = null;

function pictureRow(r) {
  const off = pictureOff(r);
  // The control stays disabled; the note is the group's, under its heading.
  let html = lgsRow(pictureWithDefault(r));
  if (off) html = html.replace(' ' + esc(lgsInactive(r)), '').replace('<div class="prot-row">', '<div class="prot-row pic-off">');
  html = html.replace(/<(select|button)\b/, '<$1 aria-label="' + esc(r.title) + '"');
  return pictureDefaultMark(r, html);
}

/*
 * Multipoint white balance: a row for each signal level, from the darkest,
 * and a slider for each colour and the brightness the TV keeps at it. LG's
 * default is marked on each, as on the other sliders.
 */
function pointsTable(r) {
  const names = { red: t('pic.cms.red', 'Red'), green: t('pic.cms.green', 'Green'), blue: t('pic.cms.blue', 'Blue'),
    luminance: t('pic.cms.luminance', 'Luminance') };
  const off = r.active === false;
  // HDR methods name their points by code value rather than a percentage.
  const code = r.unit === 'code';
  const cell = (ch, i, level) => {
    const title = code ? t('pic.wb.codeTitle', '{colour} at code value {level}', { colour: names[ch.channel], level })
      : t('pic.wb.pointTitle', '{colour} at {level}%', { colour: names[ch.channel], level });
    const row = { id: r.id, section: 'picture', type: 'number', title, min: ch.min, max: ch.max, value: ch.values[i],
      track: ch.channel === 'luminance' ? undefined : ch.channel, active: off || ch.active === false ? false : undefined,
      def: ch.def ? ch.def[i] : undefined };
    const html = lgsControl(row).replace('<input type="range"', '<input type="range" data-wbp="' + i + ':' + ch.channel + '"');
    return '<div><span class="pic-part">' + esc(names[ch.channel]) + '</span>' +
      pictureDefaultMark(row, html, row.def === undefined ? undefined : { point: i, channel: ch.channel, value: row.def }) + '</div>';
  };
  return '<div class="pic-wbp-t">' + esc(r.title) + '</div><div class="sub pic-wbp-d">' + esc(r.desc) +
    (off ? ' ' + esc(lgsInactive(r)) : '') + '</div>' +
    '<div class="pic-cms pic-wbp' + (off ? ' off' : '') + '" style="--wbp-n:' + r.channels.length + '"><div class="hh">' + esc(code ? t('pic.wb.code', 'Code value') : t('pic.wb.level', 'Signal level')) + '</div>' +
    r.channels.map(ch => '<div class="hh">' + esc(names[ch.channel]) + '</div>').join('') +
    r.levels.map((level, i) => '<div class="in">' + esc(level) + (code ? '' : '%') + '</div>' + r.channels.map(ch => cell(ch, i, level)).join('')).join('') +
    '</div>';
}

// Six colours down, saturation, hue and luminance across, each colour named
// beside its own swatch.
function cmsSection(rows) {
  const parts = [['saturation', t('pic.cms.saturation', 'Saturation')], ['hue', t('pic.cms.hue', 'Hue')], ['luminance', t('pic.cms.luminance', 'Luminance')]];
  const names = { red: t('pic.cms.red', 'Red'), green: t('pic.cms.green', 'Green'), blue: t('pic.cms.blue', 'Blue'),
    cyan: t('pic.cms.cyan', 'Cyan'), magenta: t('pic.cms.magenta', 'Magenta'), yellow: t('pic.cms.yellow', 'Yellow') };
  const colours = CMS_COLOURS.filter(c => rows.some(r => r.cms === c));
  // Colour adjustment, where it switches them on, heads them, with why they are greyed out.
  const gate = rows.find(r => !r.cms);
  const off = rows.find(r => r.cms && r.inactive);
  const head = (gate ? '<div class="prot-table pic-cms-gate">' + pictureRow(gate) + '</div>' : '') +
    (off ? '<div class="sub pic-cms-note">' + esc(lgsInactive(off)) + '</div>' : '');
  // On a phone the columns stack, so each slider carries its own label.
  const cell = (c, part) => {
    const r = rows.find(x => x.cms === c && x.part === part[0]);
    return '<div><span class="pic-part">' + esc(part[1]) + '</span>' + (r ? pictureDefaultMark(r, lgsControl(r)) : '<span class="na">&mdash;</span>') + '</div>';
  };
  return pictureHead(t('pic.cms', 'Colour management'), t('pic.cms.desc', 'Adjusts one colour at a time: how strong it is, which way its hue leans, and how bright it is.')) +
    head + '<div class="pic-cms' + (off ? ' off' : '') + '"><div class="hh"></div>' + parts.map(p => '<div class="hh">' + esc(p[1]) + '</div>').join('') +
    colours.map(c => '<div class="in"><i class="pic-sw" data-colour="' + c + '"></i>' + esc(names[c]) + '</div>' + parts.map(p => cell(c, p)).join('')).join('') +
    '</div>';
}
