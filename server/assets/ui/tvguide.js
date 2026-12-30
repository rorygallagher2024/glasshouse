// ---------------------------------------------------------------- a channel's programme guide

/*
 * Over the channel manager (tvchannels.js): which entry of its source's
 * guides a channel takes its programmes from. It matches by itself, by ID or
 * name; here the owner sees with what, and chooses another entry or hides
 * its programmes. Opened from a channel, or from the list of those that have
 * no programmes.
 */
const tvg = {
  view: null,      // the open panel: { channel, fromList, state, list, gen, busy, error }, channel null for the list of those with no programmes
  drawn: {},       // what tvgDraw last drew in each part of it
  timer: null,     // until what is typed is searched for, or a search is tried again
  gaps: [],        // /api/iptv/guidegaps: the ids of the channels with no programmes though their source has a guide
  reading: false,  // and whether the TV is reading any source's guides
  poll: null
};

function tvgGapChannels() {
  const ids = new Set(tvg.gaps);
  return tvm.lineup ? tvm.lineup.channels.filter(c => ids.has(c.id)) : [];
}

// The channels with no programmes, and again every two seconds while the TV reads its guides, or the panel says that it does.
async function tvgLoadGaps() {
  try {
    const r = await homeGet('/api/iptv/guidegaps');
    Object.assign(tvg, { gaps: r.ids || [], reading: !!r.reading });
  } catch (e) { /* what was known stands */ }
  clearTimeout(tvg.poll);
  if (tvg.reading || tvg.view?.state?.reading) tvg.poll = setTimeout(tvgPoll, 2000);
}

async function tvgPoll() {
  if (!tvm.open) return;
  const had = tvg.gaps.join();
  await tvgLoadGaps();
  // A name being typed in the lineup is left alone: saving it draws the lineup again.
  if (tvg.gaps.join() !== had && !tvm.editing) renderTvmLineup();
  renderTvg();
  if (tvg.view?.state?.reading) tvgLoadState();
}

// Offered above the lineup.
function tvgLeadHtml(usable) {
  const n = tvgGapChannels().length;
  return n ? `<div class="tvm-note tvm-same-lead">${esc(n === 1 ? t('home.tvm.guide.lead1', '1 channel has no programmes.') : t('home.tvm.guide.lead', '{n} channels have no programmes.', { n }))}
    <button type="button" class="pill idle" ${usable} onclick="tvgOpen(null)">${esc(t('home.tvm.guide.show', 'Show…'))}</button></div>` : '';
}

// For a channel, or with none for the list of those with no programmes.
function tvgOpen(id, fromList) {
  clearTimeout(tvg.timer);
  tvg.view = { channel: id && tvm.lineup.channels.find(c => c.id === id), fromList, state: null, list: null, gen: 0, busy: false, error: '' };
  q('tvm-guide').hidden = false;
  q('tvm-guide-find').value = '';
  renderTvg();
  q('tvm-guide-list').scrollTop = 0;
  q('tvm-guide-done').focus();
  if (id) tvgLoadState();
}

function tvgClose() {
  clearTimeout(tvg.timer);
  tvg.view = null;
  q('tvm-guide').hidden = true;
}

// Where the channel's programmes come from, and the entries once there are any.
async function tvgLoadState() {
  const v = tvg.view;
  try {
    v.state = await homeGet('/api/iptv/guidestate?id=' + encodeURIComponent(v.channel.id));
    v.error = '';
  } catch (e) { v.error = tvmError(e.message); }
  if (tvg.view !== v) return;
  if (v.state && v.state.reading && !tvg.reading) tvgLoadGaps();
  if (v.state && v.state.hasEntries && !v.list && !v.busy) tvgLoadList();
  renderTvg();
}

// The entries to choose from, by name or as searched: the first page, or with more the next one of the same search.
async function tvgLoadList(more) {
  clearTimeout(tvg.timer);
  const v = tvg.view, gen = ++v.gen, text = q('tvm-guide-find').value.trim();
  const shown = more && v.list.q === text ? v.list.channels : [];
  let list = null, error = '';
  v.busy = true;
  renderTvg();
  try { list = await homeGet(`/api/iptv/guidelist?id=${encodeURIComponent(v.channel.id)}&q=${encodeURIComponent(text)}&from=${shown.length}`); } catch (e) { error = e.message; }
  if (tvg.view !== v || gen !== v.gen) return;
  // Another search took its place on the TV, or the TV is short of memory for one: asked again.
  const again = { replaced: 1000, memory: 15000 }[error];
  if (again) tvg.timer = setTimeout(tvgLoadList, again, more);
  v.busy = !!again;
  v.error = error && error !== 'replaced' ? tvmError(error) : '';
  if (list) v.list = { q: text, total: list.total, close: shown.length ? v.list.close : list.close, channels: shown.concat(list.channels) };
  renderTvg();
  if (list && !shown.length) q('tvm-guide-list').scrollTop = 0;
}

function tvgFind() {
  clearTimeout(tvg.timer);
  tvg.timer = setTimeout(tvgLoadList, 300);
}

// An entry, { off: true } to hide its programmes, or null to match by itself: shown at once, and taken back if the TV refuses it.
async function tvgSet(to) {
  const v = tvg.view, had = v.state;
  Object.assign(v, { error: '', state: { ...had, choice: to, used: null, reading: true } });
  renderTvg();
  const done = await tvmEdit({ action: 'guide', id: v.channel.id, to }, true);
  if (tvg.view !== v) return;
  if (done) return tvgLoadState();
  // The message at the page's foot is behind the panel.
  Object.assign(v, { error: tvm.toast.text, state: had });
  renderTvg();
}
function tvgPick(i) { tvgSet(tvg.view.list.close.concat(tvg.view.list.channels)[i]); }

// Where the channel's programmes come from, in a sentence.
function tvgStateText(s) {
  if (s.choice && s.choice.off) return t('home.tvm.guide.off', 'Programme info is hidden.');
  if (s.reading) return t('home.tvm.guide.reading', 'The TV is reading the guides…');
  if (s.failed) return t('home.tvm.guide.failed', 'The guides could not be read. The TV tries again later.');
  if (s.used) {
    const entry = s.used.name;
    return s.listings ? t('home.tvm.guide.chosen', 'The programmes come from {entry}.', { entry }) : t('home.tvm.guide.quiet', '{entry} lists nothing for now or next.', { entry });
  }
  if (s.choice) return t('home.tvm.guide.gone', '{entry} was not in the guides when they were last read.', { entry: s.choice.name });
  if (s.listings) return t('home.tvm.guide.source', 'The programmes come from the channel’s source.');
  return s.hasEntries ? t('home.tvm.guide.none', 'No guide entry matches this channel’s name or ID.')
    : t('home.tvm.guide.noGuide', 'This source has no guide to choose from.');
}

// The entries, a number for each from first on, by which tvgPick knows it.
function tvgEntriesHtml(entries, first) {
  // The one just chosen has its tick while the guides are read; hidden, none has.
  const { choice, used } = tvg.view.state, its = choice && choice.off ? {} : used || choice || {};
  return entries.map((e, i) => {
    const on = its.feed === e.feed && its.id === e.id;
    return `<li><button type="button" class="tvm-guide-e${on ? ' on' : ''}" aria-pressed="${on}" onclick="tvgPick(${first + i})">
      <span class="tvm-guide-n"><span translate="no">${esc(e.name)}</span><small translate="no">${esc(e.id)}</small></span>
      <small>${e.extra ? esc(t('home.tv.extraGuide', 'Extra guide {n}', { n: e.extra })) : ''}</small>${on ? TVM_ICON.tick : ''}</button></li>`;
  }).join('');
}

function tvgListHtml(l) {
  const head = text => `<li class="tvm-sub">${esc(text)}</li>`, left = l.total - l.channels.length;
  return (l.close.length ? head(t('home.tvm.guide.close', 'Closest names')) + tvgEntriesHtml(l.close, 0) : '') +
    (l.q ? '' : head(t('home.tvm.guide.all', 'All channels in this source’s guides, A to Z'))) + tvgEntriesHtml(l.channels, l.close.length) +
    (left > 0 ? `<li><button type="button" class="tvm-link" onclick="tvgLoadList(true)">${esc(t('home.tv.more', 'Show {n} more of {total}', { n: Math.min(TVM_PAGE, left), total: l.total.toLocaleString() }))}</button></li>` : '');
}

// For a channel these do not list: the way to another guide, on the sources that take a link to one.
function tvgNoteHtml(v) {
  const p = tvm.playlists.find(x => x.id === v.channel.pl);
  const note = !v.list ? '' : v.state.cut ? t('home.tvm.guide.cut', 'The guides list more channels than the TV keeps for this search.') : t('home.tvm.guide.missing', 'Not in the list?');
  return esc(note) + (p && HOME_TV_GUIDE_KINDS.includes(p.kind)
    ? ` <button type="button" class="tvm-link" onclick="tvgAddGuide(${tvmArg(p.id)})">${esc(t('home.tvm.guide.add', 'Add a guide to {source}…', { source: p.label }))}</button>` : '');
}
async function tvgAddGuide(id) {
  await tvmClose();
  homeTvAddGuide(id);
}

// Drawn again only where it changed, as a press that a redraw falls into is lost, and with the keyboard on the button in the same place.
function tvgDraw(id, html) {
  if (tvg.drawn[id] === html) return;
  tvg.drawn[id] = html;
  const at = [...q(id).querySelectorAll('button')].indexOf(document.activeElement);
  q(id).innerHTML = html;
  const button = q(id).querySelectorAll('button')[at];
  if (button) button.focus({ preventScroll: true });
}

function tvgCountText(v) {
  if (v.busy) return t('tv.loading', 'Loading…');
  if (!v.list || !v.list.q) return '';
  return v.list.total ? t('home.tv.matches', '{n} found', { n: v.list.total.toLocaleString() }) : t('home.tv.nothing', 'Nothing matches.');
}

function tvgModesHtml(choice) {
  const mode = (on, to, label) => `<button type="button" class="chip${on ? ' on' : ''}" aria-pressed="${on}" onclick="tvgSet(${to})">${esc(label)}</button>`;
  return mode(!choice, 'null', t('home.tvm.guide.useAuto', 'Automatic')) + mode(!!choice && !!choice.off, '{off:true}', t('home.tvm.guide.useOff', 'Hide programme info'));
}

function renderTvgChannel(v) {
  const s = v.state, l = v.list;
  q('tvm-guide-h').textContent = t('home.tvm.guide.title', 'Programme guide for {name}', { name: tvmOwnName(v.channel) });
  q('tvm-guide-state').textContent = v.error || (s ? tvgStateText(s) : t('tv.loading', 'Loading…'));
  tvgDraw('tvm-guide-modes', s ? tvgModesHtml(s.choice) : '');
  tvgDraw('tvm-guide-count', esc(tvgCountText(v)));
  tvgDraw('tvm-guide-list', l ? tvgListHtml(l) : '');
  tvgDraw('tvm-guide-note', s ? tvgNoteHtml(v) : '');
  q('tvm-guide-find').hidden = !l;
  q('tvm-guide-back').hidden = !v.fromList;
}

function renderTvgGaps() {
  const list = tvgGapChannels();
  if (!list.length) return tvgClose();
  q('tvm-guide-h').textContent = t('home.tvm.guide.gapsTitle', 'Channels with no programmes');
  q('tvm-guide-state').textContent = t('home.tvm.guide.gapsDesc', 'Choose a channel to pick where its programmes come from.');
  tvgDraw('tvm-guide-list', list.map(c => `<li><button type="button" class="tvm-guide-e" onclick="tvgOpen(${tvmArg(c.id)}, true)">
      <span translate="no">${esc(tvmOwnName(c))}</span><small class="num">${esc(c.number)}</small></button></li>`).join(''));
  ['modes', 'count', 'note'].forEach(part => tvgDraw('tvm-guide-' + part, ''));
  q('tvm-guide-find').hidden = q('tvm-guide-back').hidden = true;
}

function renderTvg() {
  if (!tvg.view) return;
  if (tvg.view.channel) renderTvgChannel(tvg.view); else renderTvgGaps();
}
