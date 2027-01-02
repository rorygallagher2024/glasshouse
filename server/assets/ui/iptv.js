// ---------------------------------------------------------------- IPTV

/*
 * The owner's IPTV playlists (lib/iptv) and the channels added from them. The
 * server never sends a playlist's link, user name or password back: an edit
 * shows them blank, and leaving one blank keeps what is stored.
 */
let homeTv = null;          // /api/iptv/playlists
let homeTvForm = null;      // { kind, id } while the add or edit form is open
let homeTvArmed = null;     // playlist id waiting for Remove's second press
let homeTvPoll = null;
const HOME_TV_BYTES_PER_MB = 1024 * 1024;
/*
 * A list to start with for someone with no IPTV provider: the Free-TV
 * project's, which takes in only channels their broadcasters show free of
 * charge (github.com/Free-TV/IPTV), by country.
 */
const IPTV_FREE_URL = 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8';
const IPTV_ORG_COUNTRIES = [
  ['uk', 'United Kingdom'], ['ie', 'Ireland'], ['us', 'United States'], ['ca', 'Canada'],
  ['au', 'Australia'], ['de', 'Germany'], ['fr', 'France'], ['es', 'Spain'],
  ['it', 'Italy'], ['nl', 'Netherlands'], ['pl', 'Poland'], ['pt', 'Portugal'],
  ['br', 'Brazil'], ['se', 'Sweden']
];
const RADIO_BROWSER_MAX = 1000;
const RADIO_BROWSER_COUNTRIES = [
  ['', 'Worldwide'],
  ['AF', 'Afghanistan'], ['AL', 'Albania'], ['DZ', 'Algeria'], ['AS', 'American Samoa'],
  ['AD', 'Andorra'], ['AO', 'Angola'], ['AI', 'Anguilla'], ['AG', 'Antigua and Barbuda'],
  ['AR', 'Argentina'], ['AM', 'Armenia'], ['AW', 'Aruba'], ['AU', 'Australia'],
  ['AT', 'Austria'], ['AZ', 'Azerbaijan'], ['BS', 'Bahamas'], ['BH', 'Bahrain'],
  ['BD', 'Bangladesh'], ['BB', 'Barbados'], ['BY', 'Belarus'], ['BE', 'Belgium'],
  ['BZ', 'Belize'], ['BJ', 'Benin'], ['BM', 'Bermuda'], ['BT', 'Bhutan'],
  ['BO', 'Bolivia'], ['BQ', 'Bonaire'], ['BA', 'Bosnia and Herzegovina'], ['BW', 'Botswana'],
  ['BR', 'Brazil'], ['VG', 'British Virgin Islands'], ['BN', 'Brunei'], ['BG', 'Bulgaria'],
  ['BF', 'Burkina Faso'], ['BI', 'Burundi'], ['CV', 'Cabo Verde'], ['KH', 'Cambodia'],
  ['CM', 'Cameroon'], ['CA', 'Canada'], ['KY', 'Cayman Islands'], ['CF', 'Central African Republic'],
  ['TD', 'Chad'], ['CL', 'Chile'], ['CN', 'China'], ['CO', 'Colombia'],
  ['KM', 'Comoros'], ['CG', 'Congo'], ['CD', 'Congo (DRC)'], ['CK', 'Cook Islands'],
  ['CR', 'Costa Rica'], ['CI', 'Côte d’Ivoire'], ['HR', 'Croatia'], ['CU', 'Cuba'],
  ['CW', 'Curaçao'], ['CY', 'Cyprus'], ['CZ', 'Czechia'], ['DK', 'Denmark'],
  ['DJ', 'Djibouti'], ['DM', 'Dominica'], ['DO', 'Dominican Republic'], ['EC', 'Ecuador'],
  ['EG', 'Egypt'], ['SV', 'El Salvador'], ['GQ', 'Equatorial Guinea'], ['ER', 'Eritrea'],
  ['EE', 'Estonia'], ['SZ', 'Eswatini'], ['ET', 'Ethiopia'], ['FK', 'Falkland Islands'],
  ['FO', 'Faroe Islands'], ['FJ', 'Fiji'], ['FI', 'Finland'], ['FR', 'France'],
  ['GF', 'French Guiana'], ['PF', 'French Polynesia'], ['GA', 'Gabon'], ['GM', 'Gambia'],
  ['GE', 'Georgia'], ['DE', 'Germany'], ['GH', 'Ghana'], ['GI', 'Gibraltar'],
  ['GR', 'Greece'], ['GL', 'Greenland'], ['GD', 'Grenada'], ['GP', 'Guadeloupe'],
  ['GU', 'Guam'], ['GT', 'Guatemala'], ['GG', 'Guernsey'], ['GN', 'Guinea'],
  ['GW', 'Guinea-Bissau'], ['GY', 'Guyana'], ['HT', 'Haiti'], ['HN', 'Honduras'],
  ['HK', 'Hong Kong'], ['HU', 'Hungary'], ['IS', 'Iceland'], ['IN', 'India'],
  ['ID', 'Indonesia'], ['IR', 'Iran'], ['IQ', 'Iraq'], ['IE', 'Ireland'],
  ['IM', 'Isle of Man'], ['IL', 'Israel'], ['IT', 'Italy'], ['JM', 'Jamaica'],
  ['JP', 'Japan'], ['JE', 'Jersey'], ['JO', 'Jordan'], ['KZ', 'Kazakhstan'],
  ['KE', 'Kenya'], ['KI', 'Kiribati'], ['XK', 'Kosovo'], ['KW', 'Kuwait'],
  ['KG', 'Kyrgyzstan'], ['LA', 'Laos'], ['LV', 'Latvia'], ['LB', 'Lebanon'],
  ['LS', 'Lesotho'], ['LR', 'Liberia'], ['LY', 'Libya'], ['LI', 'Liechtenstein'],
  ['LT', 'Lithuania'], ['LU', 'Luxembourg'], ['MO', 'Macao'], ['MG', 'Madagascar'],
  ['MW', 'Malawi'], ['MY', 'Malaysia'], ['MV', 'Maldives'], ['ML', 'Mali'],
  ['MT', 'Malta'], ['MH', 'Marshall Islands'], ['MQ', 'Martinique'], ['MR', 'Mauritania'],
  ['MU', 'Mauritius'], ['YT', 'Mayotte'], ['MX', 'Mexico'], ['MD', 'Moldova'],
  ['MC', 'Monaco'], ['MN', 'Mongolia'], ['ME', 'Montenegro'], ['MS', 'Montserrat'],
  ['MA', 'Morocco'], ['MZ', 'Mozambique'], ['MM', 'Myanmar'], ['NA', 'Namibia'],
  ['NR', 'Nauru'], ['NP', 'Nepal'], ['NL', 'Netherlands'], ['NC', 'New Caledonia'],
  ['NZ', 'New Zealand'], ['NI', 'Nicaragua'], ['NE', 'Niger'], ['NG', 'Nigeria'],
  ['NU', 'Niue'], ['KP', 'North Korea'], ['MK', 'North Macedonia'], ['NO', 'Norway'],
  ['OM', 'Oman'], ['PK', 'Pakistan'], ['PW', 'Palau'], ['PS', 'Palestine'],
  ['PA', 'Panama'], ['PG', 'Papua New Guinea'], ['PY', 'Paraguay'], ['PE', 'Peru'],
  ['PH', 'Philippines'], ['PL', 'Poland'], ['PT', 'Portugal'], ['PR', 'Puerto Rico'],
  ['QA', 'Qatar'], ['RE', 'Réunion'], ['RO', 'Romania'], ['RU', 'Russia'],
  ['RW', 'Rwanda'], ['KN', 'Saint Kitts and Nevis'], ['LC', 'Saint Lucia'],
  ['PM', 'Saint Pierre and Miquelon'], ['VC', 'Saint Vincent and the Grenadines'],
  ['WS', 'Samoa'], ['SM', 'San Marino'], ['SA', 'Saudi Arabia'], ['SN', 'Senegal'],
  ['RS', 'Serbia'], ['SC', 'Seychelles'], ['SL', 'Sierra Leone'], ['SG', 'Singapore'],
  ['SX', 'Sint Maarten'], ['SK', 'Slovakia'], ['SI', 'Slovenia'], ['SO', 'Somalia'],
  ['ZA', 'South Africa'], ['KR', 'South Korea'], ['SS', 'South Sudan'], ['ES', 'Spain'],
  ['LK', 'Sri Lanka'], ['SD', 'Sudan'], ['SR', 'Suriname'], ['SE', 'Sweden'],
  ['CH', 'Switzerland'], ['SY', 'Syria'], ['TW', 'Taiwan'], ['TJ', 'Tajikistan'],
  ['TZ', 'Tanzania'], ['TH', 'Thailand'], ['TG', 'Togo'], ['TO', 'Tonga'],
  ['TT', 'Trinidad and Tobago'], ['TN', 'Tunisia'], ['TR', 'Türkiye'], ['TM', 'Turkmenistan'],
  ['TC', 'Turks and Caicos Islands'], ['TV', 'Tuvalu'], ['UG', 'Uganda'], ['UA', 'Ukraine'],
  ['AE', 'United Arab Emirates'], ['GB', 'United Kingdom'], ['US', 'United States'],
  ['UY', 'Uruguay'], ['VI', 'US Virgin Islands'], ['UZ', 'Uzbekistan'], ['VU', 'Vanuatu'],
  ['VA', 'Vatican City'], ['VE', 'Venezuela'], ['VN', 'Vietnam'], ['WF', 'Wallis and Futuna'],
  ['YE', 'Yemen'], ['ZM', 'Zambia'], ['ZW', 'Zimbabwe']
];
let iptvFreeBusy = false;
let iptvOrgCountry = 'uk';
let iptvOrgCountryPicked = false;
let radioBrowserCountry = 'GB';
let radioBrowserCountryPicked = false;
let iptvHealthPoll = null;

function defaultIptvOrgCountry(tvCountry) {
  const cc = String(tvCountry || '').trim().toLowerCase();
  const mapped = cc === 'gb' ? 'uk' : cc;
  return IPTV_ORG_COUNTRIES.some(([code]) => code === mapped) ? mapped : 'uk';
}

function defaultRadioBrowserCountry(tvCountry) {
  const cc = String(tvCountry || '').trim().toUpperCase();
  const mapped = cc === 'UK' ? 'GB' : cc;
  return RADIO_BROWSER_COUNTRIES.some(([code]) => code && code === mapped) ? mapped : 'GB';
}

let homeGuideKey = null;   // the remote's Guide key as lib/remotekeys has it, with the choices
let homeTvPause = null;    // /api/iptv/timeshift: whether live TV may pause, and the USB stick for it
let homeTvPin = null;      // /api/iptv/pin status: whether a PIN is set, and how many channels it locks
let homeTvOwn = null;      // what was made on Glasshouse Home: { lists, reminders, recordings, series, margins }
let homeTvLineup = null;   // /api/iptv/lineup: { channels, sections, favourites, lists }
let homeTvGuide = {};      // /api/iptv/guide: { [channelId]: [now, next] }
let iptvApp = null;        // /api/iptv/app: { supported, installed, startOnIptv, startOnIptvAvailable }
let iptvAppBusy = false;
let iptvOpening = false;
let iptvOpened = false;
let iptvOpenTimer = null;
let iptvSettingsFilter = 'all';
let iptvSubView = null;    // 'watch' | 'settings' (null = auto: watch when lineup has channels)
let iptvWatchFilter = 'all'; // 'all' | 'fav' | 'radio' | 'list:<id>' | 'sec:<id>'
const iptvQueries = { watch: '', radio: '', settings: '' };
// How many cards are drawn: the whole lineup in steps, so a long one is not drawn at once.
const IPTV_WATCH_STEP = 120;
let iptvWatchLimit = IPTV_WATCH_STEP;
let iptvPlayingId = null;  // channel id currently being launched
let iptvTvOff = null;      // true while TV is in standby / off (from readouts.js)
let iptvGuideTimer = null;
function iptvWritable() {
  return !!(homeTv && homeTv.writable !== false);
}
function iptvTvStandby() {
  if (iptvTvOff !== null) return iptvTvOff;
  return !!(homeTv && homeTv.tvOn === false);
}
function iptvPowerChanged(off) {
  const next = !!off;
  if (iptvTvOff === next) return;
  iptvTvOff = next;
  if (activeTab === 'iptv' && homeTv) {
    renderIptvOpenBtn();
    const note = q('iptv-standby-note');
    if (note) note.hidden = !iptvTvStandby();
    renderIptvWatchGrid();
  }
}

function iptvEffectiveSubView() {
  const hasLineup = !!(homeTvLineup && homeTvLineup.channels && homeTvLineup.channels.length);
  if (!hasLineup || homeTvForm) return 'settings';
  const hasTv = iptvHasTv(), hasRadio = iptvHasRadio();
  let v = iptvSubView || (hasTv ? 'watch' : hasRadio ? 'radio' : 'settings');
  if (v === 'watch' && !hasTv) v = hasRadio ? 'radio' : 'settings';
  if (v === 'radio' && !hasRadio) v = hasTv ? 'watch' : 'settings';
  return v;
}

function setIptvSubView(view) {
  const prev = iptvSubView;
  iptvSubView = view === 'settings' ? 'settings' : view === 'radio' ? 'radio' : 'watch';
  if (prev !== iptvSubView && (iptvSubView === 'watch' || iptvSubView === 'radio')) {
    iptvWatchFilter = 'all';
    iptvWatchLimit = IPTV_WATCH_STEP;
  }
  syncIptvSubView();
  if (iptvSubView === 'watch' || iptvSubView === 'radio') {
    const inp = q('iptv-watch-q');
    if (inp) inp.value = iptvQueries[iptvSubView];
    const clear = q('iptv-watch-clear');
    if (clear) clear.hidden = !iptvQueries[iptvSubView];
    if (inp) inp.placeholder = iptvSubView === 'radio'
      ? t('home.tv.radioSearch', 'Search radio stations…')
      : t('home.tv.watchSearch', 'Search channels or programmes…');
    renderIptvWatchChips();
    renderIptvWatchGrid();
  }
}

function syncIptvSubView() {
  const pane = q('iptvpane');
  const hasLineup = !!(homeTvLineup && homeTvLineup.channels && homeTvLineup.channels.length);
  const effective = iptvEffectiveSubView();
  if (pane) pane.setAttribute('data-iptv-view', effective);
  renderRadioLine();
  const nav = q('iptv-subnav');
  if (nav) {
    nav.hidden = !hasLineup;
    const btns = nav.querySelectorAll('button[data-iptv-view]');
    for (let i = 0; i < btns.length; i++) {
      const on = btns[i].getAttribute('data-iptv-view') === effective;
      btns[i].classList.toggle('on', on);
    }
    if (typeof syncSubtabs === 'function') syncSubtabs(nav);
  }
}

function iptvFold(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function iptvProgTime(ms) {
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function iptvSectionLabel(s) {
  if (!s) return '';
  if (s.name) return s.name;
  if (s.kind === 'group') return s.group ? (typeof tvmGroupLabel === 'function' ? tvmGroupLabel(s.group) : s.group) : t('home.tv.ungrouped', 'Channels');
  return t('home.tv.myChannels', 'My channels');
}

function iptvWatchSetFilter(f) {
  iptvWatchFilter = f || 'all';
  iptvWatchLimit = IPTV_WATCH_STEP;
  renderIptvWatchChips();
  renderIptvWatchGrid();
}

function iptvWatchSearch(val) {
  iptvQueries[iptvEffectiveSubView()] = String(val || '');
  iptvWatchLimit = IPTV_WATCH_STEP;
  const clr = q('iptv-watch-clear');
  if (clr) clr.hidden = !val;
  renderIptvWatchGrid();
}

function iptvWatchClearSearch() {
  iptvQueries[iptvEffectiveSubView()] = '';
  iptvWatchLimit = IPTV_WATCH_STEP;
  const inp = q('iptv-watch-q');
  if (inp) { inp.value = ''; inp.focus(); }
  const clr = q('iptv-watch-clear');
  if (clr) clr.hidden = true;
  renderIptvWatchGrid();
}

function iptvWatchShowMore() {
  iptvWatchLimit += IPTV_WATCH_STEP;
  renderIptvWatchGrid();
}

async function iptvPlayChannel(pl, key) {
  const id = pl + ':' + key;
  if (!iptvWritable() || iptvTvStandby() || iptvPlayingId) return;
  iptvPlayingId = id;
  renderIptvWatchGrid();
  try {
    await homePost('/api/iptv/play', { pl, key });
    // Refresh real nowPlaying state from the TV rather than assuming it started.
    const refreshPlaying = async () => {
      if (activeTab !== 'iptv') return;
      try {
        const [st, appSt] = await Promise.all([homeGet('/api/iptv/playlists'), homeGet('/api/iptv/app').catch(() => null)]);
        if (st && homeTv) {
          homeTv.nowPlaying = st.nowPlaying || null;
          homeTv.tvOn = st.tvOn;
        }
        if (appSt) iptvApp = appSt;
        renderIptvWatchGrid();
      } catch (e) {}
    };
    setTimeout(refreshPlaying, 1500);
    setTimeout(refreshPlaying, 4500);
  } catch (e) {
    showErr(e.message);
    try {
      const lu = await homeGet('/api/iptv/lineup');
      if (lu && lu.ok) { homeTvLineup = iptvNameTuner(lu); renderIptvWatchChips(); }
    } catch (e2) {}
  } finally {
    iptvPlayingId = null;
    renderIptvWatchGrid();
  }
}

async function iptvCheckHealth() {
  if (!iptvWritable()) return;
  try {
    const r = await homePost('/api/iptv/health', {});
    if (homeTv && r && r.health) homeTv.health = r.health;
    renderIptvHealthRow();
    scheduleIptvHealthPoll();
  } catch (e) { showErr(e.message); }
}

function scheduleIptvHealthPoll() {
  clearTimeout(iptvHealthPoll);
  if (activeTab !== 'iptv' || !homeTv || !homeTv.health || !homeTv.health.running) return;
  iptvHealthPoll = setTimeout(async () => {
    if (activeTab !== 'iptv') return;
    try {
      const [h, lu] = await Promise.all([homeGet('/api/iptv/health'), homeGet('/api/iptv/lineup')]);
      if (homeTv && h && h.health) homeTv.health = h.health;
      if (lu && lu.ok) homeTvLineup = iptvNameTuner(lu);
      if (homeTv && homeTv.health && homeTv.health.running) {
        renderIptvWatchChips();
        renderIptvWatchGrid();
        renderIptvHealthRow();
        scheduleIptvHealthPoll();
      } else {
        renderHomeTv();
      }
    } catch (e) {}
  }, 1500);
}

function homeTvHealthRowHtml() {
  const h = (homeTv && homeTv.health) || {};
  const badCount = homeTvLineup && homeTvLineup.channels
    ? homeTvLineup.channels.filter(c => c.unplayable).length
    : (h.issues || 0);
  const desc = h.running
    ? t('home.tv.healthChecking', 'Checking {done} / {total}…', { done: (h.checked || 0).toLocaleString(), total: (h.total || 0).toLocaleString() })
    : badCount
    ? t('home.tv.healthHiddenDesc', '{n} unavailable channels hidden from Watch and the TV guide. View or remove them in Manage channels.', { n: badCount.toLocaleString() })
    : t('home.tv.healthDesc', 'Check your lineup for offline, blocked or DRM-protected streams and hide them from Watch and the TV guide.');
  const btnLbl = h.running ? t('home.tv.healthBusy', 'Checking…') : t('home.tv.healthCheck', 'Check channels');
  return `<div class="prot-row" id="iptv-health-row">
    <div class="prot-main"><div class="prot-title">${esc(t('home.tv.healthTitle', 'Channel health'))}</div>
      <div class="prot-desc">${esc(desc)}</div></div>
    <div class="prot-status"><button type="button" class="pill idle" ${iptvWritable() && !h.running ? '' : 'disabled'} onclick="iptvCheckHealth()">${esc(btnLbl)}</button></div>
  </div>`;
}

function renderIptvHealthRow() {
  const row = q('iptv-health-row');
  if (row) row.outerHTML = homeTvHealthRowHtml();
}

function iptvVisibleBase() {
  const lu = homeTvLineup;
  if (!lu || !lu.channels) return [];
  return lu.channels.filter(c => !c.unplayable);
}

function iptvHasTv() {
  return iptvVisibleBase().some(c => !c.radio);
}

function iptvHasRadio() {
  return iptvVisibleBase().some(c => !!c.radio);
}

function iptvActiveBase() {
  const radioTab = iptvEffectiveSubView() === 'radio';
  return iptvVisibleBase().filter(c => radioTab ? !!c.radio : !c.radio);
}

function iptvFilteredChannels() {
  const lu = homeTvLineup;
  if (!lu || !lu.channels) return [];
  let list = iptvActiveBase();
  if (iptvWatchFilter === 'fav') {
    const favs = lu.favourites || [];
    const byId = new Map(list.map(c => [c.id, c]));
    list = favs.map(id => byId.get(id)).filter(Boolean);
    if (!list.length) list = iptvActiveBase().filter(c => c.fav);
  } else if (iptvWatchFilter.indexOf('list:') === 0) {
    const lid = iptvWatchFilter.slice(5);
    const l = (lu.lists || []).find(x => x.id === lid);
    const byId = new Map(list.map(c => [c.id, c]));
    list = l ? (l.ids || []).map(id => byId.get(id)).filter(Boolean) : [];
  } else if (iptvWatchFilter.indexOf('sec:') === 0) {
    const sid = iptvWatchFilter.slice(4);
    list = list.filter(c => c.sid === sid);
  }
  const needle = iptvFold(iptvQueries[iptvEffectiveSubView()].trim());
  if (!needle) return list;
  const terms = needle.split(/\s+/).filter(Boolean);
  const now = Date.now();
  return list.filter(c => {
    const { progNow, progNext } = iptvProgrammePair(c.id, now);
    const nowTitle = progNow && progNow.title;
    const nextTitle = progNext && progNext.title;
    const hay = iptvFold([c.number, c.name, c.group, nowTitle, nextTitle].filter(Boolean).join(' '));
    return terms.every(w => hay.indexOf(w) !== -1);
  });
}

function renderIptvWatchChips() {
  const box = q('iptv-watch-chips');
  if (!box || !homeTvLineup) return;
  const lu = homeTvLineup;
  const vis = iptvActiveBase();
  const byId = new Set(vis.map(c => c.id));
  const secCounts = {};
  vis.forEach(c => { secCounts[c.sid] = (secCounts[c.sid] || 0) + 1; });
  const secs = (lu.sections || []).filter(s => (secCounts[s.id] || 0) > 0);
  const lists = (lu.lists || []).map(l => ({ id: l.id, name: l.name, count: (l.ids || []).filter(id => byId.has(id)).length })).filter(l => l.count > 0);
  const favCount = vis.filter(c => c.fav).length;
  const chips = [{ id: 'all', label: t('home.tv.watchAll', 'All'), count: vis.length }];
  if (favCount) chips.push({ id: 'fav', label: t('home.tv.statStarred', 'On Home'), count: favCount });
  lists.forEach(l => chips.push({ id: 'list:' + l.id, label: l.name, count: l.count, raw: true }));
  if (secs.length > 1) secs.forEach(s => chips.push({ id: 'sec:' + s.id, label: iptvSectionLabel(s), count: secCounts[s.id] || 0, raw: s.kind === 'group' }));
  if (!chips.some(c => c.id === iptvWatchFilter)) iptvWatchFilter = 'all';
  box.innerHTML = chips.map(c => `<button type="button" class="chip${iptvWatchFilter === c.id ? ' on' : ''}" aria-pressed="${iptvWatchFilter === c.id ? 'true' : 'false'}" onclick="iptvWatchSetFilter('${jsq(c.id)}')">
    <span${c.raw ? ' translate="no"' : ''}>${esc(c.label)}</span><span class="chip-n num">${esc(c.count.toLocaleString())}</span></button>`).join('');
}

// Listings can start in the future, or roll over between guide refreshes.
function iptvProgrammePair(id, now) {
  const guide = homeTvGuide[id] || [];
  // Playback status may still name a programme hidden in the guide settings.
  return {
    progNow: guide.find(p => p && p.start <= now && now < p.end),
    progNext: guide.find(p => p && p.start > now)
  };
}

function iptvCardProgramme(c, now, sub) {
  const { progNow, progNext } = iptvProgrammePair(c.id, now);
  const pct = progNow && progNow.end > progNow.start
    ? Math.max(0, Math.min(100, Math.round(((now - progNow.start) / (progNow.end - progNow.start)) * 100)))
    : 0;
  const progHtml = progNow
    ? `<div class="iptv-ch-now"><span class="iptv-ch-prog" translate="no">${esc(progNow.title)}</span><span class="iptv-ch-time num">${esc(iptvProgTime(progNow.start))}&ndash;${esc(iptvProgTime(progNow.end))}</span></div>
       <div class="iptv-ch-bar"><i style="width:${pct}%"></i></div>
       ${progNext ? `<div class="iptv-ch-next"><span class="iptv-ch-next-lbl">${esc(t('home.tv.watchNext', 'Next'))}</span> <span translate="no">${esc(progNext.title)}</span></div>` : ''}`
    : progNext
    ? `<div class="iptv-ch-next"><span class="iptv-ch-next-lbl">${esc(t('home.tv.watchNext', 'Next'))} ${esc(iptvProgTime(progNext.start))}</span> <span translate="no">${esc(progNext.title)}</span></div>`
    : sub
    ? `<div class="iptv-ch-sub" translate="no">${esc(sub)}</div>`
    : '';
  const audio = c.radio ? tvmSoundTags(c) : [];
  if (audio.length) {
    const details = '<div class="iptv-station-meta">' + audio.map(esc).join(' · ') + '</div>';
    return { html: progHtml + details, fill: progNow || progNext ? '' : ' slim', progNow };
  }
  // Only a programme fills the card's height; a name, or a name and its group, keeps it short.
  const fill = !progHtml ? ' bare' : (progNow || progNext) ? '' : ' slim';
  return { html: progHtml, fill, progNow };
}

// Where the lineup mixes the TV's own channels with others, each says so by its name, but not under a filter that is them alone.
function iptvTagsTuner() {
  const lu = homeTvLineup;
  if (!lu || !lu.channels.some(c => !c.tuner)) return false;
  const own = (lu.sections || []).find(s => s.tuner);
  return !own || iptvWatchFilter !== 'sec:' + own.id;
}

/*
 * What is on the TV's own channels, read from the TV for the cards shown and
 * a few at a time, as it reads its listings slowly. Each card takes its
 * programme in place, so the one in focus keeps the focus.
 */
const IPTV_TV_NOW_STEP = 24;
let iptvTvNow = {};
let iptvTvNowAsked = {};
let iptvTvNowTimer = null;
let iptvTvNowRun = 0;

function iptvTvNowQueue() {
  clearTimeout(iptvTvNowTimer);
  iptvTvNowTimer = setTimeout(iptvTvNowRead, 150);
}

async function iptvTvNowRead() {
  const run = ++iptvTvNowRun, t = Date.now();
  const due = iptvFilteredChannels().slice(0, iptvWatchLimit).filter(c => {
    const g = homeTvGuide[c.id];
    return c.tuner && !(g && g[0] && g[0].end > t) && !(t - iptvTvNowAsked[c.id] < 60000);
  });
  while (due.length) {
    const part = due.splice(0, IPTV_TV_NOW_STEP);
    let r = null;
    try { r = await homeGet('/api/iptv/guide?tv=' + part.map(c => encodeURIComponent(c.key)).join(',')); } catch (e) {}
    if (!r || !r.guide || run !== iptvTvNowRun || activeTab !== 'iptv') return;
    part.forEach(c => { iptvTvNowAsked[c.id] = t; });
    Object.assign(iptvTvNow, r.guide);
    Object.assign(homeTvGuide, r.guide);
    iptvTvNowPaint(part.filter(c => r.guide[c.id]));
  }
}

function iptvTvNowPaint(channels) {
  const box = q('iptv-watch-results');
  if (!box) return;
  const cards = {}, now = Date.now();
  if (homeTv && homeTv.nowPlaying && channels.some(c => c.id === homeTv.nowPlaying.id)) renderIptvPlaying(now);
  box.querySelectorAll('.iptv-ch-card[data-id]').forEach(el => { cards[el.dataset.id] = el; });
  channels.forEach(c => {
    const el = cards[c.id];
    if (!el) return;
    const { html, fill } = iptvCardProgramme(c, now, '');
    el.querySelector('.iptv-ch-body').innerHTML = html;
    el.classList.toggle('bare', fill === ' bare');
    el.classList.remove('slim');
  });
}

// The player checks the station every 15 seconds. Only read the TV's copy.
let iptvTrackTimer = null;
function scheduleIptvTrack() {
  if (iptvTrackTimer || activeTab !== 'iptv') return;
  iptvTrackTimer = setTimeout(async () => {
    const visible = () => activeTab === 'iptv' && homeTv && !iptvTvStandby() &&
      q('iptvpane').dataset.iptvView === 'radio' && q('iptv-playing') && !q('iptv-playing').hidden;
    const previous = homeTv && homeTv.nowPlaying;
    try {
      if (!visible() || document.hidden || tvm.open) return;
      const state = await homeGet('/api/iptv/nowplaying');
      if (!visible() || homeTv.nowPlaying !== previous) return;
      homeTv.nowPlaying = state.nowPlaying;
      if (!state.nowPlaying || !previous || previous.id !== state.nowPlaying.id) renderIptvWatchGrid();
      else renderIptvPlaying(Date.now());
    } catch (e) {
      // Do not keep an old song on screen if the server is unreachable.
      if (visible() && previous && previous === homeTv.nowPlaying && previous.track) {
        delete homeTv.nowPlaying.track;
        renderIptvPlaying(Date.now());
      }
    } finally {
      iptvTrackTimer = null;
      if (visible()) scheduleIptvTrack();
    }
  }, 15000);
}

// The station playing, under the header on every tab but its own, which shows it larger.
let radioLine = null;      // stats' radio, null with none
function renderRadioLine(radio) {
  if (radio !== undefined) radioLine = radio;
  const line = q('radio-line');
  if (!line) return;
  const own = activeTab === 'iptv' && q('iptvpane').dataset.iptvView === 'radio';
  line.hidden = !radioLine || own;
  if (line.hidden) return;
  const track = [radioLine.artist, radioLine.title].filter(Boolean).join(' \u2013 ');
  if (q('radio-line-name').textContent !== radioLine.name) q('radio-line-name').textContent = radioLine.name;
  if (q('radio-line-track').textContent !== track) q('radio-line-track').textContent = track;
  q('radio-line-stop').hidden = typeof ctlAllowControl !== 'undefined' && !ctlAllowControl;
}

function openRadioTab() {
  iptvSubView = 'radio';
  showTab('iptv');
  if (homeTvLineup) setIptvSubView('radio');
  renderRadioLine();
}

async function stopRadioPlaying() {
  const btn = q('radio-line-stop');
  btn.classList.add('busy');
  try {
    await homePost('/api/iptv/stop', {});
    renderRadioLine(null);
    setTimeout(tick, 1500);
  } catch (e) {
    showErr(e.message);
  } finally {
    btn.classList.remove('busy');
  }
}

// The channel on the TV stays in view even when a search hides its card.
function renderIptvPlaying(now) {
  const panel = q('iptv-playing');
  if (!panel) return;
  const live = homeTv && homeTv.nowPlaying;
  const channel = live && homeTvLineup && !iptvTvStandby() && homeTvLineup.channels.find(c => c.id === live.id);
  const radio = iptvEffectiveSubView() === 'radio';
  panel.hidden = !channel || !!channel.radio !== radio || channel.locked || channel.unplayable;
  if (panel.hidden) {
    panel.textContent = '';
    panel.playingHtml = '';
    return;
  }
  const { html, progNow } = iptvCardProgramme(channel, now, '');
  const showLogo = channel.logo && (!homeLayout || homeLayout.showTvLogos !== false);
  const title = [channel.number, channel.name].filter(Boolean).join(' · ');
  if (radio) scheduleIptvTrack();
  const track = radio && live.track && live.track.title !== channel.name ? live.track : null;
  const indicator = radio
    ? '<span class="iptv-radio-playing" aria-hidden="true"><i></i><i></i><i></i><i></i></span>'
    : '<span class="iptv-dot ok" aria-hidden="true"></span>';
  const content = `
    ${showLogo ? `<span class="iptv-ch-logo"><img src="${esc(api(channel.logo))}" alt="" onerror="this.parentNode.hidden=true"></span>` : ''}
    <div class="iptv-ch-body">
      <div class="iptv-ch-head">
        <span class="iptv-ch-st on">${indicator}${esc(t('home.tv.watchPlaying', 'Playing'))}</span>
        ${progNow || track ? `<span class="iptv-ch-name" translate="no">${esc(title)}</span>` : ''}
      </div>
      ${track ? `<div class="iptv-hero-title" translate="no">${esc(track.title)}</div>
        ${track.artist ? `<div class="iptv-track-artist" translate="no">${esc(track.artist)}</div>` : ''}`
        : progNow ? '' : `<div class="iptv-hero-title" translate="no">${esc(title)}</div>`}
      ${html}
    </div>`;
  if (content !== panel.playingHtml) panel.innerHTML = panel.playingHtml = content;
}

function renderIptvWatchGrid() {
  const box = q('iptv-watch-results');
  if (!box || !homeTvLineup) return;
  const filtered = iptvFilteredChannels();
  const shown = filtered.slice(0, iptvWatchLimit);
  // The group under each name only where it tells channels apart: not with one group, or one chosen.
  const showGroup = iptvWatchFilter.indexOf('sec:') !== 0 && (homeTvLineup.sections || []).filter(s => s.count > 0).length > 1;
  const showLogos = !homeLayout || homeLayout.showTvLogos !== false;
  const now = Date.now();
  renderIptvPlaying(now);
  const standby = iptvTvStandby();
  const activeId = (!standby && homeTv && homeTv.nowPlaying && homeTv.nowPlaying.id) || '';
  const usable = iptvWritable() && !standby && !!(homeTv && homeTv.canOpen);
  const secNames = {};
  (homeTvLineup.sections || []).forEach(s => { secNames[s.id] = iptvSectionLabel(s); });
  if (!shown.length) {
    box.innerHTML = `<div class="iptv-watch-empty">${esc(t('home.tv.watchEmpty', 'No matching channels or programmes.'))}</div>`;
    return;
  }
  const tagTuner = iptvTagsTuner();
  const cards = shown.map(c => {
    const isPlaying = activeId === c.id;
    const isOpening = iptvPlayingId === c.id;
    const disabled = !usable || !!c.missing || !!c.unplayable || !!iptvPlayingId;
    const nameHtml = typeof tvmNameHtml === 'function' ? tvmNameHtml(c.name, { tags: tagTuner && c.tuner ? [c.group] : [] }) : `<span translate="no">${esc(c.name)}</span>`;
    const logoHtml = showLogos && c.logo
      ? `<span class="iptv-ch-logo"><img src="${esc(api(c.logo))}" alt="" loading="lazy" onerror="this.parentNode.hidden=true"></span>` : '';
    const stateHtml = isOpening
      ? `<span class="iptv-ch-st busy">${esc(t('home.tv.opening', 'Opening…'))}</span>`
      : isPlaying
      ? `<span class="iptv-ch-st on"><span class="iptv-dot ok" aria-hidden="true"></span>${esc(t('home.tv.watchPlaying', 'Playing'))}</span>`
      : c.locked
      ? `<span class="iptv-ch-st lock" title="${esc(t('home.tv.pinTitle', 'PIN lock'))}">PIN</span>`
      : `<span class="iptv-ch-play" aria-hidden="true">&#9654;</span>`;
    const { html: progHtml, fill } = iptvCardProgramme(c, now, showGroup && !(tagTuner && c.tuner) && (c.group || secNames[c.sid]));
    return `<button type="button" class="iptv-ch-card${fill}${isPlaying ? ' playing' : ''}${isOpening ? ' opening' : ''}${standby ? ' standby' : ''}" data-id="${esc(c.id)}" ${disabled ? 'disabled' : ''} onclick="iptvPlayChannel('${jsq(c.pl)}', '${jsq(c.key)}')">
      <div class="iptv-ch-head">
        ${c.number ? `<span class="iptv-ch-num num">${esc(c.number)}</span>` : ''}
        ${logoHtml}
        <span class="iptv-ch-name">${nameHtml}</span>
        ${stateHtml}
      </div>
      <div class="iptv-ch-body">${progHtml}</div>
    </button>`;
  }).join('');
  const moreHtml = filtered.length > shown.length
    ? `<div class="iptv-more">
        <span class="iptv-more-info num">${esc(t('home.tv.watchShownOf', 'Showing {n} of {total}', { n: shown.length.toLocaleString(), total: filtered.length.toLocaleString() }))}</span>
        <button type="button" class="pill idle" onclick="iptvWatchShowMore()">${esc(t('home.tv.watchMore', 'Show more'))}</button>
      </div>`
    : '';
  box.innerHTML = `<div class="iptv-watch-grid">${cards}</div>${moreHtml}`;
  iptvTvNowQueue();
}

function iptvWatchSectionHtml() {
  if (!homeTvLineup || !homeTvLineup.channels || !homeTvLineup.channels.length) return '';
  const view = iptvEffectiveSubView();
  return `<div class="iptv-watch" data-iptv-sub="watch">
    <div class="pv-note" id="iptv-standby-note" ${iptvTvStandby() ? '' : 'hidden'}>${esc(t('home.tv.watchStandby', 'The TV is in standby. Switch it on to watch a channel.'))}</div>
    ${homeTvLineup.cut ? `<div class="pv-note warn" role="status">${esc(t('home.tv.lineupCutNote', 'The lineup is full ({n} channels). Extra groups are not on the TV until you remove others in Choose channels.', { n: (homeTvLineup.max || 6000).toLocaleString() }))}</div>` : ''}
    <div class="iptv-watch-bar">
      <div class="chips iptv-chips" id="iptv-watch-chips" role="group"></div>
      <div class="iptv-search-wrap">
        <svg class="iptv-search-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>
        <input type="text" id="iptv-watch-q" value="${esc(iptvQueries[view])}" placeholder="${esc(view === 'radio' ? t('home.tv.radioSearch', 'Search radio stations…') : t('home.tv.watchSearch', 'Search channels or programmes…'))}" autocomplete="off" spellcheck="false" oninput="iptvWatchSearch(this.value)">
        <button type="button" class="iptv-search-clr" id="iptv-watch-clear" ${iptvQueries[view] ? '' : 'hidden'} aria-label="${esc(t('search.clear', 'Clear search'))}" onclick="iptvWatchClearSearch()">&times;</button>
      </div>
    </div>
    <div id="iptv-watch-results"></div>
  </div>`;
}

function scheduleIptvGuideRefresh() {
  clearTimeout(iptvGuideTimer);
  if (activeTab !== 'iptv' || !homeTvLineup || !homeTvLineup.channels || !homeTvLineup.channels.length) return;
  iptvGuideTimer = setTimeout(async () => {
    if (activeTab !== 'iptv') return;
    try {
      const [g, st] = await Promise.all([homeGet('/api/iptv/guide'), homeGet('/api/iptv/playlists')]);
      if (g && g.guide) homeTvGuide = Object.assign({}, iptvTvNow, g.guide);
      if (st && homeTv) homeTv.nowPlaying = st.nowPlaying || null;
      renderIptvWatchGrid();
    } catch (e) {}
    scheduleIptvGuideRefresh();
  }, 60000);
}

async function iptvToggleApp() {
  if (!iptvWritable() || iptvAppBusy || !iptvApp || !iptvApp.supported) return;
  iptvAppBusy = true;
  renderHomeTv();
  try {
    const r = await homePost('/api/iptv/app', { action: iptvApp.installed ? 'remove' : 'install' });
    iptvApp = r;
  } catch (e) {
    showErr(e.message);
  } finally {
    iptvAppBusy = false;
    renderHomeTv();
  }
}

async function iptvToggleStart() {
  if (!iptvWritable() || iptvAppBusy) return;
  iptvAppBusy = true;
  renderHomeTv();
  try {
    await homePost('/api/home/start-on-iptv', { startOnIptv: iptvApp.startOnIptv !== true });
    iptvApp = await homeGet('/api/iptv/app');
  } catch (e) {
    showErr(e.message);
  } finally {
    iptvAppBusy = false;
    renderHomeTv();
  }
}

async function iptvOpenOnTv() {
  if (!iptvWritable() || iptvTvStandby() || iptvOpening) return;
  iptvOpening = true;
  iptvOpened = false;
  clearTimeout(iptvOpenTimer);
  renderIptvOpenBtn();
  try {
    await homePost('/api/iptv/open', {});
    iptvOpened = true;
    iptvOpenTimer = setTimeout(() => { iptvOpened = false; renderIptvOpenBtn(); }, 2500);
    // Opening without Glasshouse Home installs com.tvweb.iptv on demand: refresh its status.
    try { iptvApp = await homeGet('/api/iptv/app'); renderHomeTv(); } catch (e) {}
  } catch (e) {
    showErr(e.message);
  } finally {
    iptvOpening = false;
    renderIptvOpenBtn();
  }
}

function renderIptvOpenBtn() {
  const btn = q('iptv-open-btn');
  if (!btn) return;
  btn.disabled = !iptvWritable() || iptvTvStandby() || iptvOpening;
  btn.className = 'pill ' + (iptvOpened ? 'good' : 'idle');
  btn.textContent = iptvOpening ? t('home.tv.opening', 'Opening…')
    : iptvOpened ? t('home.tv.opened', 'Opened')
    : t('home.tv.openGuide', 'Open guide on TV');
}

async function loadIptvTab() {
  // The launcher can change while another dashboard has this tab closed.
  try {
    const st = await homeGet('/api/home');
    if (st) {
      if (st.layout) homeLayout = st.layout;
      setHomeAvailable(st);
      if (!iptvAvailable && activeTab === 'iptv') return showTab('control');
    }
  } catch (e) {}
  await homeTvLoad();
  renderHomeTv();
  renderIptvLogos();
  renderIptvOverlays();
}

function renderIptvLogos() {
  const btn = q('home-show-tv-logos');
  if (!btn) return;
  const on = !homeLayout || homeLayout.showTvLogos !== false;
  updateToggle(btn, { cls: on ? 'good' : 'idle', label: on ? t('common.on', 'On') : t('common.off', 'Off'), on });
  btn.disabled = !iptvWritable();
  const row = q('home-tv-logo-colours-row'), cb = q('home-tv-logo-colours');
  if (row) row.hidden = !on;
  if (cb) {
    const colours = !!(homeLayout && homeLayout.tvLogoColours);
    updateToggle(cb, { cls: colours ? 'good' : 'idle', label: colours ? t('common.on', 'On') : t('common.off', 'Off'), on: colours });
    cb.disabled = !iptvWritable();
  }
}

async function homeTvLogoColours() {
  if (!iptvWritable()) return;
  const next = !(homeLayout && homeLayout.tvLogoColours);
  try {
    const r = await homePost('/api/home/layout', { tvLogoColours: next });
    if (r && r.layout) homeLayout = r.layout;
    else if (homeLayout) homeLayout.tvLogoColours = next;
  } catch (e) { showErr(e.message); }
  renderIptvLogos();
}

async function homeShowTvLogos() {
  if (!iptvWritable()) return;
  const next = !(!homeLayout || homeLayout.showTvLogos !== false);
  try {
    const r = await homePost('/api/home/layout', { showTvLogos: next });
    if (r && r.layout) homeLayout = r.layout;
    else if (homeLayout) homeLayout.showTvLogos = next;
  } catch (e) { showErr(e.message); }
  renderIptvLogos();
}

// On, Off, or on while the Appearance tab's Transparency is: guideOverlay and menuOverlay.
const iptvOverlayChoice = field => { const v = homeLayout && homeLayout[field]; return v === 'appearance' ? v : v ? 'on' : 'off'; };

function renderIptvOverlays() {
  ['guideOverlay', 'menuOverlay'].forEach(field => {
    const sel = q('iptv-' + field);
    if (!sel) return;
    sel.value = iptvOverlayChoice(field);
    sel.disabled = !iptvWritable();
  });
}

async function setIptvOverlay(field, val) {
  if (!iptvWritable() || !homeLayout) return;
  try {
    const r = await homePost('/api/home/layout', { [field]: val === 'appearance' ? val : val === 'on' });
    if (r && r.layout) homeLayout = r.layout;
  } catch (e) { showErr(e.message); }
  renderIptvOverlays();
}

// The radio screens, in the order Right on the TV's remote goes through them (home-iptv-ui.js).
function iptvRadioLooks() {
  return [
    ['nowPlaying', t('ss.np.title', 'Now playing')],
    ['wireframe', t('home.tv.radioWireframe', 'Wireframe glasshouse')],
    ['waveform', t('home.tv.radioWaveform', 'Scrolling waveform')],
    ['logo', t('home.tv.radioScreenLogo', 'Logo only')],
    ['text', t('home.tv.radioScreenText', 'Station name')],
    ['black', t('home.tv.radioScreenBlack', 'Black screen')]
  ];
}

function iptvRadioLookNow() {
  const raw = (homeLayout && homeLayout.radioScreen) || 'nowPlaying';
  return raw === 'glow' ? 'nowPlaying' : raw;
}

// Each radio screen as a small drawing of it, 320 by 180: the glasshouse as radio-scene.js places it.
function iptvRadioLookSvg(id) {
  const bar = (x, y, w, h, o) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="#ece7df" opacity="${o}"/>`;
  const words = place => `<g transform="${place}">
    <text x="-18" y="8" text-anchor="end" class="radio-look-clock">${homeStatus && homeStatus.clockHour12 ? '9:40' : '21:40'}</text>
    ${bar(-66, 18, 48, 4, 0.45)}<path d="M0-20V24" stroke="#ece7df" stroke-width=".7" opacity=".3"/>
    ${bar(18, -17, 40, 4, 0.45)}${bar(18, -5, 88, 7, 0.95)}${bar(18, 9, 60, 5, 0.6)}</g>`;
  let art = '';
  if (id === 'nowPlaying') art = words('translate(142 90) scale(1.35)');
  if (id === 'wireframe') {
    const turn = [Math.sin(0.62), Math.cos(0.62)], tilt = [Math.sin(0.33), Math.cos(0.33)];
    const at = (x, y, z) => {
      const right = x * turn[1] + z * turn[0], near = z * turn[1] - x * turn[0], up = y - 0.72;
      const w = 7.4 - (up * tilt[0] + near * tilt[1]);
      return (160 + 243 * right / w).toFixed(1) + ' ' + (62 - 243 * (up * tilt[1] - near * tilt[0]) / w).toFixed(1);
    };
    const line = (...points) => 'M' + points.map(p => at(...p)).join('L');
    const steps = (from, to, by) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, n) => from + n * by);
    const ground = steps(-4.2, 4.2, 0.6).map(n => line([n, 0, -4.2], [n, 0, 4.2]) + line([-4.2, 0, n], [4.2, 0, n])).join('');
    const frames = steps(-1.75, 1.75, 0.4375).map(z => line([-1, 0, z], [-1, 1.05, z], [0, 1.8, z], [1, 1.05, z], [1, 0, z])).join('')
      + line([-1, 0, -1.75], [1, 0, -1.75]) + line([-1, 0, 1.75], [1, 0, 1.75]);
    const rails = [[-1, 0], [-1, 1.05], [0, 1.8], [1, 1.05], [1, 0]].map(([x, y]) => line([x, y, -1.75], [x, y, 1.75])).join('');
    const pane = (z, o) => `<path d="${line([0, 1.8, z], [1, 1.05, z], [1, 1.05, z + 0.4375], [0, 1.8, z + 0.4375])}Z" style="fill:#ece7df;opacity:${o}"/>`;
    art = `<path d="${ground}" class="radio-look-line" opacity=".2"/>${pane(-1.3125, 0.18)}${pane(-0.4375, 0.4)}${pane(0, 0.24)}${pane(0.875, 0.32)}
      <path d="${frames}${rails}" class="radio-look-line" opacity=".85"/>${words('translate(136 146) scale(.9)')}`;
  }
  if (id === 'waveform') {
    // Two bars of a beat, louder on its first and third.
    const tall = Array.from({ length: 41 }, (_, n) => n % 2 ? 9 + [40, 14, 25, 8, 35, 18, 22, 6][Math.floor(n / 2) % 8] * (0.8 + 0.2 * Math.sin(n * 0.7)) : 3 + n % 6);
    const side = up => 'M0 66' + tall.map((h, n) => {
      const y = (66 + up * h).toFixed(1), was = (66 + up * (n ? tall[n - 1] : 0)).toFixed(1);
      return `C${n * 8 - 4} ${was} ${n * 8 - 4} ${y} ${n * 8} ${y}`;
    }).join('');
    art = `<linearGradient id="radio-look-fade"><stop stop-color="#ece7df" stop-opacity=".25"/><stop offset="1" stop-color="#ece7df"/></linearGradient>
      <path d="${side(-1)}${side(1)}" class="radio-look-line" style="stroke:url(#radio-look-fade);stroke-width:1.1"/>${words('translate(136 146) scale(.9)')}`;
  }
  if (id === 'logo') {
    art = `<rect x="133" y="48" width="54" height="54" rx="13" fill="#ece7df" opacity=".92"/>
      <path d="M153 86V64l17-4v22" fill="none" stroke="#000" stroke-width="3.4"/><circle cx="148.5" cy="86" r="4.8"/><circle cx="165.5" cy="82" r="4.8"/>${bar(118, 117, 84, 5, 0.5)}`;
  }
  if (id === 'text') art = `<text x="160" y="94" text-anchor="middle" class="radio-look-name">Glasshouse FM</text>${bar(118, 110, 84, 5, 0.5)}`;
  return `<svg viewBox="0 0 320 180" aria-hidden="true" translate="no">${art}</svg>`;
}

function renderIptvRadioScreen() {
  const now = iptvRadioLookNow();
  const names = Object.fromEntries(iptvRadioLooks());
  document.querySelectorAll('.radio-looks [data-look]').forEach(b => {
    const id = b.dataset.look;
    setPickCard(b, { picture: iptvRadioLookSvg(id), name: names[id], on: id === now, disabled: !iptvWritable() });
  });
}

function renderIptvRadioSaver() {
  const btn = q('home-radio-saver');
  if (!btn) return;
  const on = !!(homeLayout && homeLayout.radioSaver);
  updateToggle(btn, { cls: on ? 'good' : 'idle', label: on ? t('common.on', 'On') : t('common.off', 'Off'), on });
  btn.disabled = !iptvWritable();
}

async function homeRadioSaver() {
  if (!iptvWritable()) return;
  const next = !(homeLayout && homeLayout.radioSaver);
  try {
    const r = await homePost('/api/home/layout', { radioSaver: next });
    if (r && r.layout) homeLayout = r.layout;
  } catch (e) { showErr(e.message); }
  renderIptvRadioSaver();
}

function iptvRadioLookPick(e) {
  const card = e.target.closest('[data-look]');
  if (card && !card.disabled) homeSetRadioScreen(card.dataset.look);
}

async function homeSetRadioScreen(val) {
  if (!iptvWritable()) return;
  try {
    const r = await homePost('/api/home/layout', { radioScreen: val });
    if (r && r.layout) homeLayout = r.layout;
    else if (homeLayout) homeLayout.radioScreen = val;
  } catch (e) { showErr(e.message); }
  renderIptvRadioScreen();
}

async function homeTvLoad() {
  try { homeTv = await homeGet('/api/iptv/playlists'); } catch (e) { homeTv = null; }
  if (homeTv && homeTv.country) {
    if (!iptvOrgCountryPicked) iptvOrgCountry = defaultIptvOrgCountry(homeTv.country);
    if (!radioBrowserCountryPicked && !homeTvForm) radioBrowserCountry = defaultRadioBrowserCountry(homeTv.country);
  }
  try { iptvApp = await homeGet('/api/iptv/app'); } catch (e) { iptvApp = null; }
  try { homeTvPause = await homeGet('/api/iptv/timeshift'); } catch (e) { homeTvPause = null; }
  try { homeTvPin = await homePost('/api/iptv/pin', { action: 'status' }); } catch (e) { homeTvPin = null; }
  try {
    const [lu, rem, rec, gd] = await Promise.all([homeGet('/api/iptv/lineup'), homeGet('/api/iptv/reminders'), homeGet('/api/iptv/recordings'), homeGet('/api/iptv/guide').catch(() => null)]);
    iptvNameTuner(lu);
    homeTvLineup = { channels: lu.channels || [], sections: lu.sections || [], favourites: lu.favourites || [], lists: lu.lists || [], cut: !!lu.cut, max: lu.max || 6000 };
    homeTvGuide = Object.assign({}, iptvTvNow, gd && gd.guide);
    homeTvOwn = { lists: lu.lists || [], reminders: rem.reminders || [], recordings: rec.recordings || [], series: rec.series || [], margins: rec.margins || null,
      names: Object.fromEntries((lu.channels || []).map(c => [c.id, c.name])) };
  } catch (e) { homeTvOwn = null; homeTvLineup = null; homeTvGuide = {}; }
  try {
    const rk = await homeGet('/api/remotekeys');
    const key = rk.supported && (rk.keys || []).find(k => k.key === 'guide');
    homeGuideKey = key ? { key, offered: (rk.choices || []).some(c => c.id === 'action:homeGuide') } : null;
  } catch (e) { homeGuideKey = null; }
  // While a playlist is being read, the section follows it.
  clearTimeout(homeTvPoll);
  if (homeTv && (homeTv.playlists.some(p => p.refreshing || p.queued) || (homeTv.tuner && homeTv.tuner.logos && homeTv.tuner.logos.busy))) {
    homeTvPoll = setTimeout(async () => { if (activeTab !== 'iptv') return; await homeTvLoad(); renderHomeTv(); }, 3000);
  }
}

const homeTvDate = ms => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const homeTvTime = ms => {
  const d = new Date(ms);
  return Date.now() - ms < 20 * 3600000 ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : homeTvDate(ms);
};

// Why a read failed, in words; never the provider's own.
function homeTvError(e) {
  if (!e) return '';
  const status = e.status ? ' (' + e.status + ')' : '';
  return {
    login: t('home.tv.err.login', 'The provider refused the login. Check it, then Refresh.'),
    network: t('home.tv.err.network', 'The TV couldn’t reach the provider.'),
    aborted: t('home.tv.err.aborted', 'The TV stopped the download before it began. It tries again later.'),
    timeout: t('home.tv.err.timeout', 'The provider took too long to answer.'),
    http: t('home.tv.err.http', 'The provider answered with an error{status}.', { status }),
    busy: t('home.tv.err.busy', 'The provider asked the TV to wait{status}.', { status }),
    format: t('home.tv.err.format', 'That isn’t a playlist the TV can read.'),
    empty: t('home.tv.err.empty', 'The playlist has no live channels.'),
    truncated: t('home.tv.err.truncated', 'The download stopped part way.'),
    disk: t('home.tv.err.disk', 'The TV ran out of space to keep it.'),
    memory: t('home.tv.err.memory', 'The playlist is too big for the TV’s memory.'),
    'limit-download': t('home.tv.err.big', 'The playlist is larger than 300 MB.'),
    'limit-entries': t('home.tv.err.many', 'The playlist has more than 500,000 entries.'),
    'no-client': t('home.tv.err.client', 'The TV has no curl or wget to download with.')
  }[e.code] || t('home.tv.err.other', 'Reading it failed ({code}).', { code: e.code });
}

// Metadata parts for a playlist card, joined with middle dots.
function homeTvMeta(p) {
  const parts = [];
  if (p.refreshing) parts.push(p.progress ? t('home.tv.reading', 'Reading: {n} channels so far', { n: p.progress.toLocaleString() }) : t('home.tv.readingStart', 'Reading the playlist'));
  else if (p.queued && !p.ready) parts.push(t('home.tv.queued', 'Waiting to be read'));
  if (p.channels !== null) parts.push(t('home.tv.liveChannels', '{n} live channels', { n: p.channels.toLocaleString() }));
  if (p.refreshedAt && !p.refreshing) parts.push(t('home.tv.readAt', 'read {when}', { when: homeTvTime(p.refreshedAt) }));
  if (p.guideAt) parts.push(t('home.tv.guideAt', 'guide updated {when}', { when: homeTvTime(p.guideAt) }));
  const a = p.account;
  if (a && a.expires) parts.push(t('home.tv.ends', 'account ends {date}', { date: homeTvDate(a.expires) }));
  if (a && a.maxConnections) parts.push(a.maxConnections === 1 ? t('home.tv.oneStream', '1 stream at a time') : t('home.tv.streams', '{n} streams at a time', { n: a.maxConnections }));
  if (!parts.length) return p.host || '';
  parts[0] = parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
  return parts.join(' \u00b7 ');
}

function homeTvLogosHtml() {
  const on = !homeLayout || homeLayout.showTvLogos !== false;
  return `<div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(t('home.showTvLogos', 'Channel logos'))}</div>
      <div class="prot-desc">${esc(t('home.showTvLogosDescName', 'On IPTV: the playlist’s logo for each channel. Off shows the channel’s name in its place.'))}</div></div>
    <div class="prot-status"><button type="button" class="pill pill-toggle ${on ? 'good' : 'idle'}" id="home-show-tv-logos" ${iptvWritable() ? '' : 'disabled'} onclick="homeShowTvLogos()">${esc(on ? t('common.on', 'On') : t('common.off', 'Off'))}</button></div>
  </div>
  <div class="prot-row" id="home-tv-logo-colours-row"${on ? '' : ' hidden'}>
    <div class="prot-main"><div class="prot-title">${esc(t('home.tvLogoColours', 'Logos in their own colours'))}</div>
      <div class="prot-desc">${esc(t('home.tvLogoColoursDesc', 'Off draws each logo in one light colour, so they match. On keeps their own colours. A dark logo stays light either way, as it would not show on black.'))}</div></div>
    <div class="prot-status"><button type="button" class="pill pill-toggle ${homeLayout && homeLayout.tvLogoColours ? 'good' : 'idle'}" id="home-tv-logo-colours" ${iptvWritable() ? '' : 'disabled'} onclick="homeTvLogoColours()">${esc(homeLayout && homeLayout.tvLogoColours ? t('common.on', 'On') : t('common.off', 'Off'))}</button></div>
  </div>`;
}

function iptvPlaybackChoices() {
  if (!homeLayout) return '';
  const follow = homeLayout.guideHome ? [['home', t('home.tv.followHome', 'Follow Glasshouse Home')]] : [];
  function row(field, label, options) {
    const id = 'iptv-' + field;
    const choices = field === 'guidePreview' ? follow.concat(options) : options;
    return `<div class="prot-row iptv-guide-choice">
      <div class="prot-main"><div class="prot-title"><label for="${id}">${esc(label)}</label></div></div>
      <div class="prot-status"><select id="${id}" class="pill-sel" ${iptvWritable() ? '' : 'disabled'} onchange="saveIptvPlaybackChoice('${field}', this)">
        ${choices.map(([value, name]) => `<option value="${value}" ${homeLayout[field] === value ? 'selected' : ''}>${esc(name)}</option>`).join('')}
      </select></div>
    </div>`;
  }
  return row('guideView', t('home.tv.guideView', 'Guide layout'), [
    ['compact', t('home.tv.compact', 'Compact')], ['detailed', t('home.tv.detailed', 'Detailed')]
  ]) + row('guideTextSize', t('home.tv.guideTextSize', 'Guide text size'), [
    ['standard', t('home.tv.guideStandard', 'Standard')],
    ['large', t('home.video.large', 'Large')], ['extraLarge', t('home.video.extraLarge', 'Extra large')]
  ]) + row('guidePreview', t('home.tv.guidePreview', 'Guide live preview'), [
    ['off', t('common.off', 'Off')], ['on', t('common.on', 'On')]
  ]);
}

async function saveIptvPlaybackChoice(field, select) {
  if (!iptvWritable() || !homeLayout) return;
  select.disabled = true;
  try {
    const r = await homePost('/api/home/layout', { [field]: select.value });
    homeLayout = r.layout;
  } catch (e) { showErr(e.message); }
  select.value = homeLayout[field];
  select.disabled = !iptvWritable();
}

function iptvOverlaysHtml() {
  const choices = [['on', t('common.on', 'On')], ['off', t('common.off', 'Off')], ['appearance', t('home.tv.followAppearance', 'Follow Appearance')]];
  const row = (field, label, desc) => `<div class="prot-row iptv-guide-choice">
    <div class="prot-main"><div class="prot-title"><label for="iptv-${field}">${esc(label)}</label></div>
      <div class="prot-desc">${esc(desc)}</div></div>
    <div class="prot-status"><select id="iptv-${field}" class="pill-sel" ${iptvWritable() ? '' : 'disabled'} onchange="setIptvOverlay('${field}', this.value)">
      ${choices.map(([value, name]) => `<option value="${value}" ${iptvOverlayChoice(field) === value ? 'selected' : ''}>${esc(name)}</option>`).join('')}
    </select></div>
  </div>`;
  return row('guideOverlay', t('home.tv.guideOverlay', 'Keep the channel playing behind the guide'),
    t('home.tv.guideOverlayDesc', 'Follow Appearance keeps it playing while Transparency is on in the Appearance tab.')) +
    row('menuOverlay', t('home.tv.menuOverlay', 'See the channel through the banner and menus'),
      t('home.tv.menuOverlayDesc', 'For the player’s banner, channel list and menus. In Black they stay solid.'));
}

let iptvGuideTabsOpen = false;

function iptvGuideTabsAvailable() {
  const chans = (homeTvLineup && homeTvLineup.channels || []).filter(c => !c.missing && !c.unplayable && !c.pending);
  if (!chans.length) return { tabs: [], reordered: false };
  const base = [{ key: '~all', label: t('home.tv.guideAll', 'All'), count: chans.length }];
  const favCount = chans.filter(c => c.fav).length;
  if (favCount > 0 && favCount < chans.length) base.push({ key: '*', label: t('tv.iptv.onHome', 'On Home'), count: favCount });
  const radioCount = chans.filter(c => c.radio).length;
  if (radioCount > 0 && radioCount < chans.length) base.push({ key: '~radio', label: t('home.tvm.bandRadio', 'Radio'), count: radioCount });
  (homeTvLineup.lists || []).forEach(l => {
    const ids = new Set(l.ids || []);
    if (!ids.size) return;
    base.push({ key: 'L' + l.id, label: l.name, count: chans.filter(c => ids.has(c.id)).length, custom: true });
  });
  const { tidyGroup } = window.TVWebIptvNames;
  const sectionOf = c => c.sid || (c.tuner ? iptvTunerName(c.tuner) : tidyGroup(c.group));
  const bySec = new Map((homeTvLineup.sections || []).map(s => [s.id, s]));
  const counts = new Map();
  chans.forEach(c => {
    const key = sectionOf(c);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  const seen = new Set(base.map(x => x.key));
  counts.forEach((count, key) => {
    const sec = bySec.get(key);
    if (!key || seen.has(key) || (sec && sec.kind !== 'group' && !sec.name)) return;
    const label = sec ? (sec.name || (sec.tuner && iptvTunerName(sec.tuner)) || (sec.kind === 'group' && tidyGroup(sec.group))
      || t('home.tv.myChannels', 'My channels')) : key;
    base.push({ key, label, count, custom: true });
  });
  // As on the TV: one group holding every channel is All again, unless All is hidden.
  const only = sectionOf(chans[0]);
  const whole = only ? base.findIndex(x => x.key === only && x.count === chans.length) : -1;
  if (whole > 0 && !((homeLayout && homeLayout.guideTabHidden) || []).includes('~all')) base.splice(whole, 1);
  if (homeTvOwn && homeTvOwn.recordings && homeTvOwn.recordings.length) base.push({ key: 'R', label: t('home.tv.recordings', 'Recordings'), count: homeTvOwn.recordings.length });
  const order = (homeLayout && homeLayout.guideTabOrder) || [];
  const hidden = new Set((homeLayout && homeLayout.guideTabHidden) || []);
  const byKey = new Map(base.map(x => [x.key, x]));
  const ordered = [];
  order.forEach(k => { if (byKey.has(k) && !ordered.includes(byKey.get(k))) ordered.push(byKey.get(k)); });
  base.forEach(x => { if (!ordered.includes(x)) ordered.push(x); });
  const anyVisible = ordered.some(x => !hidden.has(x.key));
  return {
    tabs: ordered.map(x => ({ ...x, hidden: anyVisible && hidden.has(x.key) })),
    reordered: ordered.some((x, i) => x !== base[i])
  };
}

function homeGuideTabsHtml() {
  const { tabs, reordered } = iptvGuideTabsAvailable();
  const usable = iptvWritable();
  const visible = tabs.filter(x => !x.hidden);
  const opening = homeLayout && homeLayout.guideOpenTab;
  const playing = '~playing';
  const effective = opening === playing || visible.some(x => x.key === opening) ? opening
    : reordered ? visible[0].key : playing;
  const customised = !!((homeLayout && homeLayout.guideTabOrder && homeLayout.guideTabOrder.length) ||
    (homeLayout && homeLayout.guideTabHidden && homeLayout.guideTabHidden.length) || opening);
  if (!tabs.length && !customised) return '';
  const rows = tabs.map((tab, i) => `<div class="iptv-gtab-row${tab.hidden ? ' is-hidden' : ''}" data-drag-id="${esc(tab.key)}">
    ${dragGrip(usable)}
    <div class="iptv-gtab-name"><span${tab.custom ? ' translate="no"' : ''}>${esc(tab.label)}</span><b>${tab.count}</b></div>
    <div class="iptv-gtab-acts">
      <button type="button" class="pill idle home-move" ${usable && i > 0 ? '' : 'disabled'} onclick="iptvMoveGuideTab('${jsq(tab.key)}', -1)" aria-label="${esc(t('home.earlier', 'Earlier'))}">↑</button>
      <button type="button" class="pill idle home-move" ${usable && i < tabs.length - 1 ? '' : 'disabled'} onclick="iptvMoveGuideTab('${jsq(tab.key)}', 1)" aria-label="${esc(t('home.later', 'Later'))}">↓</button>
      <button type="button" class="pill pill-toggle ${tab.hidden ? 'idle' : 'good'}" ${usable && (tab.hidden || visible.length > 1) ? '' : 'disabled'} onclick="iptvToggleGuideTab('${jsq(tab.key)}')">${esc(tab.hidden ? t('home.hidden', 'Hidden') : t('home.shown', 'Shown'))}</button>
    </div>
  </div>`).join('');
  return `<details class="iptv-gtab-fold" id="iptv-guide-tabs-fold"${iptvGuideTabsOpen ? ' open' : ''} ontoggle="iptvGuideTabsOpen = this.open">
    <summary>
      <div class="prot-main">
        <div class="prot-title">${esc(t('home.tv.guideTabs', 'Guide filters'))}</div>
        <div class="prot-desc">${esc(t('home.tv.guideTabsDesc', 'Choose where the TV guide opens. Reorder or hide the filter tabs at the top of the TV guide.'))}</div>
      </div>
    </summary>
    <div class="prot-row">
      <div class="prot-main"><label class="prot-title" for="iptv-guide-open-tab">${esc(t('home.tv.guideOpensOn', 'Guide opens on'))}</label></div>
      <div class="prot-status"><select class="pill-sel" id="iptv-guide-open-tab" ${usable ? '' : 'disabled'} onchange="iptvSaveGuideTabs({ guideOpenTab: this.value })">
        <option value="${playing}" ${effective === playing ? 'selected' : ''}>${esc(t('home.tv.guideOpensPlaying', 'The playing channel’s list'))}</option>
        ${visible.map(tab => `<option value="${esc(tab.key)}" ${effective === tab.key ? 'selected' : ''}>${esc(t('home.tv.guideOpensAlways', 'Always: {name}', { name: tab.label }))}</option>`).join('')}
      </select></div>
    </div>
    ${tabs.length > 1 ? `<div class="iptv-gtab-list" data-drag-list="guide-tabs">${rows}</div>` : ''}
    ${customised ? `<div class="iptv-gtab-foot"><button type="button" class="pill idle" ${usable ? '' : 'disabled'} onclick="iptvResetGuideTabs()">${esc(t('home.tv.guideTabsReset', 'Reset to default'))}</button></div>` : ''}
  </details>`;
}

async function iptvSaveGuideTabs(patch) {
  if (!iptvWritable() || !homeLayout) return;
  try {
    const r = await homePost('/api/home/layout', patch);
    if (r && r.layout) homeLayout = r.layout;
  } catch (e) { showErr(e.message); }
  renderHomeTv();
}

dragList('guide-tabs', (id, targetId, after) => {
  const { tabs } = iptvGuideTabsAvailable();
  const keys = orderAfterDrop(tabs.map(x => x.key), id, targetId, after);
  if (keys) iptvSaveGuideTabs({ guideTabOrder: keys });
});

function iptvMoveGuideTab(key, delta) {
  const { tabs } = iptvGuideTabsAvailable();
  const keys = tabs.map(x => x.key);
  const i = keys.indexOf(key), j = i + delta;
  if (i < 0 || j < 0 || j >= keys.length) return;
  [keys[i], keys[j]] = [keys[j], keys[i]];
  iptvSaveGuideTabs({ guideTabOrder: keys });
}

function iptvToggleGuideTab(key) {
  const { tabs } = iptvGuideTabsAvailable();
  const hidden = new Set(tabs.filter(x => x.hidden).map(x => x.key));
  if (hidden.has(key)) hidden.delete(key);
  else {
    if (tabs.length - hidden.size <= 1) return;
    hidden.add(key);
  }
  iptvSaveGuideTabs({ guideTabHidden: [...hidden] });
}

function iptvResetGuideTabs() {
  iptvSaveGuideTabs({ guideTabOrder: [], guideTabHidden: [], guideOpenTab: '' });
}

function homeTvRadioScreenHtml() {
  const cur = iptvRadioLookNow();
  return `<div class="prot-row radio-looks-row">
    <div class="prot-main"><div class="prot-title" id="home-radio-screen-title">${esc(t('home.tv.radioScreen', 'Radio screen'))}</div>
      <div class="prot-desc">${esc(t('home.tv.radioScreenDesc', 'What the TV shows while listening to a radio station. Drifts across true black to protect OLED panels, with live track info where the station sends it; Black screen keeps the display dark.'))}</div></div>
    <div class="ss-grid radio-looks" id="home-radio-screen" role="group" aria-labelledby="home-radio-screen-title" onclick="iptvRadioLookPick(event)">${iptvRadioLooks().map(([id, name]) =>
      galleryCardHtml({ attr: 'look', id, picture: iptvRadioLookSvg(id), name, on: id === cur, disabled: !iptvWritable() })).join('')}</div>
  </div>
  <div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(t('home.tv.radioSaver', 'Screen saver during radio'))}</div>
      <div class="prot-desc">${esc(t('home.tv.radioSaverDesc', 'Your screen saver starts over a radio station after the TV\'s usual wait, and the station keeps playing.'))}</div></div>
    <div class="prot-status"><button type="button" class="pill pill-toggle ${homeLayout && homeLayout.radioSaver ? 'good' : 'idle'}" id="home-radio-saver" ${iptvWritable() ? '' : 'disabled'} aria-pressed="${!!(homeLayout && homeLayout.radioSaver)}" aria-label="${esc(t('home.tv.radioSaver', 'Screen saver during radio'))}" onclick="homeRadioSaver()">${homeLayout && homeLayout.radioSaver ? esc(t('common.on', 'On')) : esc(t('common.off', 'Off'))}</button></div>
  </div>`;
}

function iptvAppRowHtml() {
  if (!iptvApp || !iptvApp.supported) return '';
  const on = !!iptvApp.installed;
  const label = iptvAppBusy
    ? (on ? t('home.tv.appRemoving', 'Removing…') : t('home.tv.appInstalling', 'Installing…'))
    : (on ? t('common.on', 'On') : t('common.off', 'Off'));
  return `<div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(t('home.tv.appTitle', 'Glasshouse IPTV app'))}</div>
      <div class="prot-desc">${esc(t('home.tv.appDesc', 'Installs a standalone Glasshouse IPTV app on the TV so you can open IPTV from LG’s Home, Glasshouse Bar, Quick Access, the Guide button, or this dashboard even with Glasshouse Home off. Uses no memory while closed.'))}</div></div>
    <div class="prot-status"><button type="button" class="pill pill-toggle ${on ? 'good' : 'idle'}" id="iptv-app-btn" ${iptvWritable() && !iptvAppBusy ? '' : 'disabled'} onclick="iptvToggleApp()">${esc(label)}</button></div>
  </div>`;
}

// The Glasshouse IPTV app's own settings, only with it on the TV.
function iptvAppSettingRowsHtml() {
  if (!iptvApp || !(iptvApp.installed || iptvApp.startOnIptv)) return '';
  const toggleRow = (id, on, usable, click, title, desc) => `<div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(title)}</div>
      <div class="prot-desc">${esc(desc)}</div></div>
    <div class="prot-status"><button type="button" class="pill pill-toggle ${on ? 'good' : 'idle'}" id="${id}" ${usable ? '' : 'disabled'} onclick="${click}">${esc(on ? t('common.on', 'On') : t('common.off', 'Off'))}</button></div>
  </div>`;
  const row = (id, key, title, desc) =>
    toggleRow(id, !!(homeLayout && homeLayout[key]), iptvWritable() && homeLayout, `iptvToggleLayout('${key}')`, title, desc);
  // Turned on, it turns off Start on Glasshouse Home (Home tab), and that turns this off.
  const startRow = !iptvApp.startOnIptvAvailable ? '' :
    toggleRow('iptv-start-on', iptvApp.startOnIptv === true, iptvWritable() && !iptvAppBusy, 'iptvToggleStart()',
      t('home.tv.startOnIptv', 'Start on Glasshouse IPTV (experimental)'),
      t('home.tv.startOnIptvDesc', 'Starts the TV on Glasshouse IPTV instead of the last input. If Glasshouse is not ready in time, the last input opens. A device on an HDMI input is no longer switched on with the TV. Turns off Start on Glasshouse Home.'));
  if (!iptvApp.installed) return startRow;
  return startRow + row('iptv-open-last', 'iptvOpenLast', t('home.tv.openLast', 'Open on the last channel'),
    t('home.tv.openLastDesc', 'The Glasshouse IPTV app starts the channel you last watched in it instead of the guide.')) +
    row('iptv-back-previous', 'iptvBackPrevious', t('home.tv.backPrevious', 'Back goes to the previous channel'),
      t('home.tv.backPreviousDesc', 'In the Glasshouse IPTV app, Back switches between the last two channels, and goes from the guide to the channel you last watched. Press Home to leave the app.'));
}

async function iptvToggleLayout(key) {
  if (!iptvWritable() || !homeLayout) return;
  try {
    const r = await homePost('/api/home/layout', { [key]: !homeLayout[key] });
    if (r && r.layout) homeLayout = r.layout;
  } catch (e) { showErr(e.message); }
  renderHomeTv();
}

function filterIptvSettings(filter) {
  iptvSettingsFilter = filter;
  const settings = document.querySelector('#iptvpane [data-iptv-sub="settings"]');
  settings.querySelectorAll('[data-topic]').forEach(section => {
    section.hidden = filter !== 'all' && section.dataset.topic !== filter;
  });
  settings.querySelectorAll('[data-filter]').forEach(button => {
    const active = button.dataset.filter === filter;
    button.classList.toggle('on', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function iptvSettingsHtml(sections) {
  const visible = sections.filter(section => section.html);
  if (homeTvForm || !visible.some(section => section.id === iptvSettingsFilter)) iptvSettingsFilter = 'all';
  const choices = [{ id: 'all', title: t('home.tv.watchAll', 'All') }].concat(visible);
  const filters = visible.length < 2 ? '' : `<div class="chips iptv-settings-filters" role="group" aria-label="${esc(t('home.tv.subSettings', 'Settings'))}">
    ${choices.map(({ id, title }) => `<button type="button" data-filter="${id}" class="chip${id === iptvSettingsFilter ? ' on' : ''}" aria-pressed="${id === iptvSettingsFilter}" onclick="filterIptvSettings(this.dataset.filter)">${esc(title)}</button>`).join('')}
  </div>`;
  return `<div data-iptv-sub="settings">${filters}${visible.map(({ id, html }) =>
    `<div data-topic="${id}" ${iptvSettingsFilter !== 'all' && iptvSettingsFilter !== id ? 'hidden' : ''}>${html}</div>`).join('')}</div>`;
}

function renderHomeTv() {
  const box = q('home-tv');
  if (!box) return;
  if (!homeTv) { box.innerHTML = ''; return; }
  const usable = iptvWritable();
  const pls = homeTv.playlists || [];
  const hasAny = pls.length > 0;
  // The TV's own channels, found by its tuner (lib/iptv-tuner), are a source like a playlist, with a switch.
  const tunerCount = homeTv.tuner && homeTv.tuner.on ? homeTv.tuner.channels || 0 : 0;
  const hasSource = hasAny || tunerCount > 0;
  const hasReady = tunerCount > 0 || pls.some(p => p.ready);
  const sourceCount = pls.length + (tunerCount ? 1 : 0);
  const totalLive = pls.reduce((sum, p) => sum + (typeof p.channels === 'number' ? p.channels : 0), tunerCount);
  const lineupCount = homeTv.lineup || 0;
  const starredCount = homeTv.selected || 0;
  const canOpen = !!(homeTv.canOpen && hasReady);

  let heroHtml = '';
  if (!hasSource) {
    heroHtml = `<div class="iptv-hero iptv-hero-empty">
      <div class="iptv-hero-title">${esc(t('tab.iptv', 'TV & Radio'))}</div>
      <div class="iptv-hero-desc">${esc(t('home.tv.intro2', 'Live TV channels from the internet or a satellite tuner, on the TV with Glasshouse.'))}</div>
      <ul class="iptv-gets">
        <li>${esc(t('home.tv.getRow', 'A row of your channels on Glasshouse Home'))}</li>
        <li>${esc(t('home.tv.getGuide', 'A programme guide, opened with the remote’s Guide button'))}</li>
        <li>${esc(t('home.tv.getPause', 'Pause live TV and record to a USB stick'))}</li>
      </ul>
      ${homeTvForm ? '' : `<div class="iptv-add-lead">${esc(t('home.tv.addLead', 'Add the M3U link, Xtream login or satellite tuner your IPTV app uses. A login stays on the TV: this page never shows it again.'))}</div>
      <div class="iptv-add-cards">
        <button type="button" class="iptv-add-card" ${usable ? '' : 'disabled'} onclick="homeTvOpenForm('m3u')">
          <span class="iptv-add-title">${esc(t('home.tv.m3u', 'M3U link'))}</span>
          <span class="iptv-add-desc">${esc(t('home.tv.addM3uDesc', 'A playlist URL, with an optional XMLTV link for programme listings.'))}</span>
        </button>
        <button type="button" class="iptv-add-card" ${usable ? '' : 'disabled'} onclick="homeTvOpenForm('xtream')">
          <span class="iptv-add-title">${esc(t('home.tv.xtream', 'Xtream login'))}</span>
          <span class="iptv-add-desc">${esc(t('home.tv.addXtreamDesc', 'Server address, user name and password. Includes the TV guide automatically.'))}</span>
        </button>
        <button type="button" class="iptv-add-card" ${usable ? '' : 'disabled'} onclick="homeTvOpenForm('radiobrowser')">
          <span class="iptv-add-title">${esc(t('home.tv.radioSource', 'Internet radio'))}</span>
          <span class="iptv-add-desc">${esc(t('home.tv.addRadioDesc', 'Free live radio stations by country from Radio Browser, grouped by genre with station logos.'))}</span>
        </button>
      </div>
      <div class="iptv-add-tuners">
        <span>${esc(t('home.tv.tunerLead', 'Have a tuner on your network?'))}</span>
        <button type="button" class="pill idle" ${usable ? '' : 'disabled'} onclick="homeTvOpenForm('enigma2')">${esc(t('home.tv.enigma2', 'Satellite tuner'))}</button>
        <button type="button" class="pill idle" translate="no" ${usable ? '' : 'disabled'} onclick="homeTvOpenForm('hdhomerun')">HDHomeRun</button>
      </div>
      <div class="iptv-free">
        <div class="iptv-free-text">
          <div class="iptv-free-title">${esc(t('home.tv.freeTitle', 'No IPTV provider?'))}</div>
          <div class="iptv-free-desc">${esc(t('home.tv.freeDesc', 'Start with Free-TV (about 2,000 channels worldwide by country) or a country list from iptv-org. Some free streams are geo-restricted or go offline; Check channels hides dead ones.'))}</div>
        </div>
        <div class="iptv-free-acts">
          <button type="button" class="pill iptv-primary" ${usable && !iptvFreeBusy ? '' : 'disabled'} onclick="iptvAddFree()">${esc(iptvFreeBusy ? t('home.tv.freeAdding', 'Adding…') : t('home.tv.freeAdd', 'Add Free-TV'))}</button>
          <div class="iptv-free-org">
            <select id="iptv-org-country" class="pill-sel" aria-label="${esc(t('home.tv.orgCountry', 'iptv-org country'))}" ${usable && !iptvFreeBusy ? '' : 'disabled'} onchange="iptvOrgCountry=this.value;iptvOrgCountryPicked=true">
              ${IPTV_ORG_COUNTRIES.map(([cc, name]) => `<option value="${cc}"${iptvOrgCountry === cc ? ' selected' : ''}>${esc(name)}</option>`).join('')}
            </select>
            <button type="button" class="pill idle" ${usable && !iptvFreeBusy ? '' : 'disabled'} onclick="iptvAddIptvOrg()">${esc(t('home.tv.orgAdd', 'Add iptv-org'))}</button>
          </div>
        </div>
      </div>`}
    </div>`;
  } else {
    const unplayableCount = homeTvLineup && homeTvLineup.channels ? homeTvLineup.channels.filter(c => c.unplayable).length : 0;
    const shownLineup = Math.max(0, lineupCount - unplayableCount);
    const hiddenNote = unplayableCount ? ' ' + t('home.tv.heroHiddenNote', '{n} unavailable hidden.', { n: unplayableCount.toLocaleString() }) : '';
    const heroDesc = !hasReady
      ? t('home.tv.heroReading', 'Reading the playlist. Its channels can be picked once it is read, which takes up to a minute for a long one.')
      : !lineupCount
      ? t('home.tv.heroPick', 'Next, pick your channels: {n} are in your playlist. Add whole groups or single channels to the lineup, then put the ones you watch most on Glasshouse Home’s row.', { n: totalLive.toLocaleString() })
      : (starredCount
        ? t('home.tvm.entryStarred', '{n} channels in the lineup. {f} of them are on Glasshouse Home’s IPTV row.', { n: shownLineup.toLocaleString(), f: starredCount.toLocaleString() })
        : t('home.tvm.entryNoStar', '{n} channels in the lineup. Manage channels is where to put some on Glasshouse Home’s IPTV row.', { n: shownLineup.toLocaleString() })) + hiddenNote;
    heroHtml = `<div class="iptv-hero">
      <div class="iptv-hero-top">
        <div id="iptv-playing" hidden></div>
        <svg class="iptv-aerial" viewBox="0 0 100 90" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M36 80 50 26 64 80M30 80h40M39 68l16-19H45l16 19H39l25 12M61 68 36 80"/>
          <circle cx="50" cy="22" r="3.5" fill="currentColor"/>
          <path d="M41 13a13 13 0 0 0 0 18m18-18a13 13 0 0 1 0 18"/>
          <path opacity=".75" d="M34 7a22 22 0 0 0 0 30M66 7a22 22 0 0 1 0 30"/>
          <path opacity=".45" d="M26 2a31 31 0 0 0 0 40M74 2a31 31 0 0 1 0 40"/>
        </svg>
        <div class="iptv-hero-info">
          <div class="iptv-hero-title">${esc(t('tab.iptv', 'TV & Radio'))}</div>
          <div class="iptv-hero-desc">${esc(heroDesc)}</div>
        </div>
        <div class="iptv-hero-acts">
          ${hasReady ? `<button type="button" class="pill iptv-primary" onclick="tvmOpen()">${esc(lineupCount ? t('home.tvm.entryOpen', 'Manage channels') : t('home.tv.pickChannels', 'Pick channels'))}</button>` : ''}
          ${canOpen && lineupCount ? `<button type="button" class="pill ${iptvOpened ? 'good' : 'idle'}" id="iptv-open-btn" ${usable && !iptvTvStandby() && !iptvOpening ? '' : 'disabled'} onclick="iptvOpenOnTv()">${esc(iptvOpening ? t('home.tv.opening', 'Opening…') : iptvOpened ? t('home.tv.opened', 'Opened') : t('home.tv.openGuide', 'Open guide on TV'))}</button>` : ''}
        </div>
      </div>
      <div class="iptv-stats">
        <div class="iptv-stat"><span class="iptv-stat-v num">${esc(sourceCount.toLocaleString())}</span><span class="iptv-stat-k">${esc(sourceCount === 1 ? t('home.tv.statSourceOne', 'Source') : t('home.tv.statSources', 'Sources'))}</span></div>
        <div class="iptv-stat"><span class="iptv-stat-v num">${esc(totalLive.toLocaleString())}</span><span class="iptv-stat-k">${esc(t('home.tv.statLive', 'Live channels'))}</span></div>
        <div class="iptv-stat"><span class="iptv-stat-v num">${esc(shownLineup.toLocaleString())}</span><span class="iptv-stat-k">${esc(t('home.tv.statLineup', 'In lineup'))}</span></div>
        <div class="iptv-stat"><span class="iptv-stat-v num">${esc(starredCount.toLocaleString())}</span><span class="iptv-stat-k">${esc(t('home.tv.statStarred', 'On Home'))}</span></div>
      </div>
    </div>`;
  }

  const sourceCards = pls.map(p => {
    const err = p.loginRefused ? homeTvError({ code: 'login' }) : p.error ? homeTvError(p.error) + (p.ready ? ' ' + t('home.tv.keptOld', 'The list from before is still in use.') : '') : '';
    const kind = p.kind === 'hdhomerun' ? 'HDHomeRun' : p.kind === 'xtream' ? t('home.tv.xtream', 'Xtream login') : p.kind === 'enigma2' ? t('home.tv.enigma2', 'Satellite tuner') : p.kind === 'radiobrowser' ? t('home.tv.radioSource', 'Internet radio') : t('home.tv.m3u', 'M3U link');
    const armed = homeTvArmed === p.id;
    const dotCls = p.refreshing || (p.queued && !p.ready) ? 'busy' : (p.loginRefused || p.error) ? 'err' : p.ready ? 'ok' : '';
    return `<div class="iptv-source-card">
      <div class="iptv-source-main">
        <div class="iptv-source-head">
          <span class="iptv-dot ${dotCls}" aria-hidden="true"></span>
          <span class="iptv-source-name" translate="no">${esc(p.label)}</span>
          <span class="iptv-kind-badge">${esc(kind)}</span>
        </div>
        <div class="iptv-source-meta">${esc(homeTvMeta(p))}</div>
        ${err ? `<div class="iptv-source-note row-err">${esc(err)}</div>` : ''}
        ${p.headers || p.drm ? `<div class="iptv-source-note">${esc(t('home.tv.unplayableNote', '{n} channels need a player that sends its own headers, or are protected (DRM), and can’t be added.', { n: (p.headers + p.drm).toLocaleString() }))}</div>` : ''}
      </div>
      <div class="iptv-source-acts">
        <button type="button" class="pill idle" ${usable && !p.refreshing ? '' : 'disabled'} onclick="homeTvAction('refresh', '${jsq(p.id)}')">${esc(p.refreshing ? t('home.tv.refreshing', 'Reading…') : t('home.tv.refresh', 'Refresh'))}</button>
        <button type="button" class="pill idle" ${usable ? '' : 'disabled'} onclick="homeTvOpenForm('${p.kind}', '${jsq(p.id)}')">${esc(t('home.tv.edit', 'Edit'))}</button>
        <button type="button" class="pill ${armed ? 'warn' : 'idle'}" ${usable ? '' : 'disabled'} onclick="homeTvRemove('${jsq(p.id)}')">${esc(armed ? t('home.tv.removeSure', 'Remove it and its channels') : t('home.tv.remove', 'Remove'))}</button>
      </div>
    </div>`;
  }).join('');

  const waiting = homeTv.waiting === 'disk' ? t('home.tv.waitDisk', 'Waiting for space on the TV: refreshes need {mb} MB free.', { mb: homeTv.disk ? Math.round(homeTv.disk.need / 1048576) : 100 })
    : homeTv.waiting === 'playing' ? t('home.tv.waitPlaying', 'Refreshes wait while IPTV plays.')
    : homeTv.waiting === 'memory' ? homeTvWaitMemory() : '';

  const tunerRow = homeTvTunerHtml();
  const sourcesSec = (hasSource || homeTvForm || tunerRow) ? `<div class="tab-grp iptv-sec">
    <div class="iptv-sec-head">
      <div class="pv-sec">${esc(t('home.tv.secSources', 'Sources'))}</div>
      ${homeTvForm || !hasSource ? '' : `<div class="iptv-sec-acts">
        <button type="button" class="pill idle" ${usable ? '' : 'disabled'} onclick="homeTvOpenForm('m3u')">${esc(t('home.tv.addM3u', 'Add an M3U link'))}</button>
        <button type="button" class="pill idle" ${usable ? '' : 'disabled'} onclick="homeTvOpenForm('xtream')">${esc(t('home.tv.addXtream', 'Add an Xtream login'))}</button>
        <button type="button" class="pill idle" ${usable ? '' : 'disabled'} onclick="homeTvOpenForm('tuner')">${esc(t('home.tv.addTuner', 'Add a tuner'))}</button>
        <button type="button" class="pill idle" ${usable ? '' : 'disabled'} onclick="homeTvOpenForm('radiobrowser')">${esc(t('home.tv.addRadio', 'Add internet radio'))}</button>
      </div>`}
    </div>
    ${sourceCards || tunerRow ? `<div class="iptv-sources">${tunerRow}${sourceCards}</div>` : ''}
    ${waiting ? `<div class="pv-note">${esc(waiting)}</div>` : ''}
    ${homeTvForm ? homeTvFormHtml() : ''}
  </div>` : '';

  // Until a channel is in the lineup, Settings is the sources alone: the rest has nothing to act on yet.
  const guideRow = lineupCount ? homeGuideKeyHtml() : '';
  const appRow = lineupCount ? iptvAppRowHtml() : '';
  const homeOffNote = hasReady && homeTv.canOpen === false
    ? `<div class="pv-note">${esc(t('home.tv.openNeedsHome', 'Glasshouse Home is switched off on this TV. Switch it on in the Home tab to open the IPTV guide from here or with the Guide button.'))} <a href="?tab=home" onclick="event.preventDefault(); showTab('home');">${esc(t('ha.bar.homeLink', 'Home tab'))}</a></div>`
    : '';
  const openingRows = guideRow + appRow + iptvAppSettingRowsHtml();
  const openingSec = (openingRows || homeOffNote) ? `<div class="tab-grp iptv-sec">
    <div class="pv-sec">${esc(t('home.tv.secGuideOpen', 'Opening the guide'))}</div>
    ${openingRows ? `<div class="prot-table">${openingRows}</div>` : ''}
    ${homeOffNote}
  </div>` : '';

  const playbackRows = hasReady && lineupCount ? (iptvPlaybackChoices() + iptvOverlaysHtml() + homeGuideTabsHtml() + homeTvTsFirstHtml() + homeTvPauseHtml() + homeTvZoneHtml()) : '';
  const section = (id, title, rows, note = '') => ({
    id, title, html: rows ? `<div class="tab-grp iptv-sec">
      <div class="pv-sec">${esc(title)}</div>
      <div class="prot-table">${rows}</div>${note}
    </div>` : ''
  });
  const settingsHtml = iptvSettingsHtml([
    { id: 'sources', title: t('home.tv.secSources', 'Sources'), html: sourcesSec },
    { id: 'opening', title: t('home.tv.secGuideOpen', 'Opening the guide'), html: openingSec },
    section('playback', t('home.tv.secPlayback', 'Guide and playback'), playbackRows),
    section('channels', t('home.row.channels', 'Channels'), hasReady && lineupCount ? homeTvLogosHtml() + homeTvHealthRowHtml() + homeTvPinHtml() : '', homeTvPinNoteHtml()),
    section('radio', t('home.tvm.bandRadio', 'Radio'), hasReady && lineupCount ? homeTvRadioScreenHtml() : ''),
    section('own', t('home.tv.secOnTv', 'On the TV'), hasReady ? homeTvOwnHtml() : '')
  ]);

  const hasLineup = !!(homeTvLineup && homeTvLineup.channels && homeTvLineup.channels.length);
  const hasTv = hasLineup && iptvHasTv();
  const hasRadio = hasLineup && iptvHasRadio();
  const subnavHtml = hasLineup ? `<div class="subtabs iptv-subnav" id="iptv-subnav" role="tablist" aria-label="${esc(t('tab.iptv', 'TV & Radio'))}">
    ${hasTv ? `<button type="button" class="subtab" role="tab" aria-selected="false" data-iptv-view="watch" onclick="setIptvSubView('watch')">${esc(t('home.tv.subWatch', 'Watch'))}</button>` : ''}
    ${hasRadio ? `<button type="button" class="subtab" role="tab" aria-selected="false" data-iptv-view="radio" onclick="setIptvSubView('radio')">${esc(t('home.tvm.bandRadio', 'Radio'))}</button>` : ''}
    <button type="button" class="subtab" role="tab" aria-selected="false" data-iptv-view="settings" onclick="setIptvSubView('settings')">${esc(t('home.tv.subSettings', 'Settings'))}</button>
  </div>` : '';
  const watchHtml = iptvWatchSectionHtml();

  box.innerHTML = heroHtml + subnavHtml + watchHtml + settingsHtml;
  syncIptvSubView();
  if (hasLineup) {
    renderIptvWatchChips();
    renderIptvWatchGrid();
    scheduleIptvGuideRefresh();
    scheduleIptvHealthPoll();
  }
}

// Xtream channels start as MPEG-TS rather than HLS (lib/iptv setTsFirst); only with an Xtream account.
function homeTvTsFirstHtml() {
  if (!homeTv || !(homeTv.playlists || []).some(p => p.kind === 'xtream')) return '';
  const on = !!homeTv.tsFirst;
  return `<div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(t('home.tv.tsFirstTitle', 'Start Xtream channels as MPEG-TS'))}</div>
      <div class="prot-desc">${esc(t('home.tv.tsFirstDesc', 'Where the provider offers both, every channel starts as MPEG-TS rather than HLS. Yellow still switches a channel, and the TV remembers it.'))}</div></div>
    <div class="prot-status"><button type="button" class="pill pill-toggle ${on ? 'good' : 'idle'}" ${iptvWritable() ? '' : 'disabled'} onclick="homeTvSetTsFirst(${on ? 'false' : 'true'})">${esc(on ? t('common.on', 'On') : t('common.off', 'Off'))}</button></div>
  </div>`;
}

function homeTvPauseHtml() {
  const p = homeTvPause;
  if (!p) return '';
  const stick = p.stick
    ? t('home.tv.pauseStick', 'USB stick found, {gb} GB free.', { gb: (p.stick.free / 1073741824).toFixed(1) })
    : t('home.tv.pauseNoStick', 'No USB stick with room found: plug one in, formatted FAT32 or exFAT, with at least 512 MB free.');
  const mode = p.mode || (p.on ? 'always' : 'off');
  const choices = [
    ['off', t('common.off', 'Off')],
    ['demand', t('home.tv.pauseOnDemand', 'On demand')],
    ['always', t('home.tv.pauseAlways', 'Always')]
  ];
  return `<div class="prot-row">
    <div class="prot-main"><label for="iptv-pause-mode" class="prot-title">${esc(t('home.tv.pauseTitle', 'Timeshift'))}</label>
      <div class="prot-desc">${esc(t('home.tv.pauseModeDesc', 'Only for pausing from a USB stick: channels whose M3U declares catch-up, or whose stream keeps its own past, pause without this setting. On demand records to USB when you press Pause. Always records from the start of playback. MPEG-TS channels only.'))}</div>
      <div class="prot-desc iptv-stick ${p.stick ? 'ok' : mode !== 'off' ? 'warn' : ''}">${esc(stick)}</div></div>
    <div class="prot-status"><select id="iptv-pause-mode" class="pill-sel" ${iptvWritable() ? '' : 'disabled'} onchange="homeTvSetPause(this.value)">
      ${choices.map(([value, label]) => `<option value="${value}" ${mode === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}
    </select></div>
  </div>`;
}

/*
 * The PIN for locked channels (lib/iptv pinAction) is chosen and used on the
 * TV; a forgotten one is cleared here, which unlocks every channel.
 */
/*
 * The zone of the times in event channels' names (lib/iptv setEvents), for
 * the Sport row: a provider writes them in its own country's time, which a
 * name seldom says. The TV's own until set.
 */
const SPORT_ZONES = [-720, -660, -600, -570, -540, -480, -420, -360, -300, -240, -210, -180, -120, -60, 0, 60, 120, 180, 210, 240, 270, 300, 330, 345, 360, 390,
  420, 480, 525, 540, 570, 600, 630, 660, 720, 765, 780, 840];
function sportZoneName(min) {
  const a = Math.abs(min), m = a % 60;
  return 'UTC' + (min < 0 ? '\u2212' : '+') + Math.floor(a / 60) + (m ? ':' + (m < 10 ? '0' : '') + m : '');
}
function homeTvZoneHtml() {
  const now = homeTv.eventZone;
  const opt = (v, label, on) => `<option value="${v}"${on ? ' selected' : ''}>${esc(label)}</option>`;
  return `<div class="prot-row">
    <div class="prot-main"><div class="prot-title"><label for="home-tv-zone">${esc(t('home.tv.zoneTitle', 'Time zone for sport start times'))}</label></div>
      <div class="prot-desc">${esc(t('home.tv.zoneDesc2', 'Sport channels often have the start time in their name. This is the time zone those times are in, for Glasshouse Home’s Sport now row. A zone written in the name, such as CET or ET, is always used.'))}</div></div>
    <div class="prot-status"><select id="home-tv-zone" class="pill-sel" ${iptvWritable() ? '' : 'disabled'} onchange="homeTvSetZone(this.value)">
      ${opt('tv', t('home.tv.zoneTv', 'The TV’s own time'), typeof now !== 'number')}${SPORT_ZONES.map(z => opt(z, sportZoneName(z), now === z)).join('')}
    </select></div></div>`;
}
async function homeTvSetZone(value) {
  try { await homePost('/api/iptv/events', { zone: value === 'tv' ? 'tv' : Number(value) }); } catch (e) { showErr(e.message); }
  await homeTvLoad();
  renderHomeTv();
}

function homeTvPinHtml() {
  const p = homeTvPin;
  // With no PIN set there is nothing to do here: the hint goes under the table (homeTvPinNoteHtml).
  if (!p || !p.ok || !p.set) return '';
  const desc = p.locked === 1
    ? t('home.tv.pinSetDescOne', 'Glasshouse Home asks for the PIN before playing a locked channel, and before a lock changes. One channel is locked.')
    : t('home.tv.pinSetDesc', 'Glasshouse Home asks for the PIN before playing a locked channel, and before a lock changes. {n} channels are locked.', { n: p.locked });
  return `<div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(t('home.tv.pinTitle', 'PIN lock'))}</div>
      <div class="prot-desc">${esc(desc)}</div></div>
    <div class="prot-status"><button type="button" class="pill idle" ${iptvWritable() ? '' : 'disabled'} onclick="homeTvClearPin()">${esc(t('home.tv.pinClear', 'Clear the PIN'))}</button></div>
  </div>`;
}

function homeTvPinNoteHtml() {
  const p = homeTvPin;
  if (!p || !p.ok || p.set) return '';
  return `<div class="pv-sub iptv-pin-note">${esc(t('home.tv.pinNoneNote', 'To lock a channel behind a PIN, open its menu in Glasshouse Home’s guide (hold OK, or press Yellow). The PIN is chosen there.'))}</div>`;
}

/*
 * What the owner made on Glasshouse Home with the guide's Yellow menu and OK:
 * their own lists, reminders and recordings (lib/iptv-lineup lists,
 * lib/iptv-reminders, lib/iptv-recordings). Shown here, and removed or, for a
 * list, renamed; they are made on the TV.
 */
function homeTvOwnHtml() {
  const o = homeTvOwn;
  if (!o || (!o.lists.length && !o.reminders.length && !o.recordings.length && !o.series.length)) return '';
  const usable = iptvWritable() ? '' : 'disabled';
  const when = ms => new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  // The programme's start and the end the guide gives it.
  const span = (start, end) => when(start) + (end > start ? '\u2013' + new Date(end).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '');
  const line = (text, buttons) => `<div class="prot-desc" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span style="flex:1 1 240px" translate="no">${esc(text)}</span>${buttons}</div>`;
  const btn = (label, call) => `<button type="button" class="pill idle" ${usable} onclick="${call}">${esc(label)}</button>`;
  const section = (title, desc, lines) => lines.length ? `<div class="prot-row"><div class="prot-main"><div class="prot-title">${esc(title)}</div>
    <div class="prot-desc">${esc(desc)}</div>${lines.join('')}</div></div>` : '';
  const state = r => ({ recording: t('home.tv.recStateOn', 'Recording now'), scheduled: t('home.tv.recStateSet', 'To be recorded'), done: t('home.tv.recStateDone', 'Recorded'),
    cut: t('home.tv.recStateCut', 'Recorded in part') }[r.state] || (r.error === 'missed' ? t('home.tv.recStateMissed', 'Missed: the TV was off') : t('home.tv.recStateFailed', 'Not recorded')));
  const size = b => b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.round(b / 1048576) + ' MB';
  return section(t('home.tv.own.lists', 'Lists'), t('home.tv.own.listsDesc2', 'Your own lists of channels, made from the menu in Glasshouse Home’s guide (OK held, or Yellow). They are tabs in the guide and pages of the channel list.'),
      o.lists.map((l, i) => line(t('home.tv.own.list', '{name} ({n})', { name: l.name, n: l.ids.length }),
        (o.lists.length > 1 ? `<button type="button" class="pill idle" ${usable || (i ? '' : 'disabled')} onclick="homeTvOwnAct('list-up', '${jsq(l.id)}')">${esc(t('home.tv.own.up', 'Up'))}</button><button type="button" class="pill idle" ${usable || (i < o.lists.length - 1 ? '' : 'disabled')} onclick="homeTvOwnAct('list-down', '${jsq(l.id)}')">${esc(t('home.tv.own.down', 'Down'))}</button>` : '') +
        btn(t('home.tv.own.rename', 'Rename'), `homeTvOwnAct('list-name', '${jsq(l.id)}')`) + btn(t('home.tv.remove', 'Remove'), `homeTvOwnAct('list-remove', '${jsq(l.id)}')`)))) +
    section(t('home.tv.own.reminders', 'Reminders'), t('home.tv.own.remindersDesc', 'The TV asks a minute before each starts, with Watch.'),
      o.reminders.map((r, i) => line(`${span(r.start, r.end)}  ${r.title}${o.names[r.id] ? ', ' + o.names[r.id] : ''}`, btn(t('home.tv.remove', 'Remove'), `homeTvOwnAct('reminder', ${i})`)))) +
    section(t('home.tv.recordings', 'Recordings'), t('home.tv.own.recordingsDesc', 'On the USB stick in the TV, in the folder Glasshouse recordings. Removing one deletes its file.'),
      o.recordings.map(r => line(`${span(r.start, r.end)}  ${r.title}, ${r.channel}: ${state(r)}${r.bytes ? ', ' + size(r.bytes) : ''}`, btn(t('home.tv.remove', 'Remove'), `homeTvOwnAct('recording', '${jsq(r.rid)}')`)))) +
    section(t('home.tv.own.series', 'Series to record'), t('home.tv.own.seriesDesc', 'Every episode of each is recorded as the guide lists it, set from the guide’s menu on Glasshouse Home. Removing one takes off its recordings still to come; those made stay.'),
      o.series.map(x => line(`${x.title}, ${x.channel}`, btn(t('home.tv.remove', 'Remove'), `homeTvOwnAct('series', '${jsq(x.sid)}')`)))) +
    (o.margins ? homeTvMarginsHtml(o.margins, usable) : '');
}

// How long before a programme's start a recording begins, and how long past its end it runs (lib/iptv setRecordMargins).
function homeTvMarginsHtml(m, usable) {
  const mins = n => t('home.tv.minutes', '{n} min', { n });
  const options = (now, values, zero) => values.sort((a, b) => a - b).map(v => `<option value="${v}"${v === now ? ' selected' : ''}>${esc(v ? mins(v) : zero)}</option>`).join('');
  const leads = [0, 1, 2, 3, 5, 10, 15], tails = [0, 2, 5, 10, 15, 30, 60];
  if (leads.indexOf(m.lead) === -1) leads.push(m.lead);
  if (tails.indexOf(m.tail) === -1) tails.push(m.tail);
  return `<div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(t('home.tv.marginsTitle', 'Recording margins'))}</div>
      <div class="prot-desc">${esc(t('home.tv.marginsDesc', 'A recording starts this long before its programme and runs on this long past the end the guide gives, as programmes start early and run late.'))}</div></div>
    <div class="prot-status" style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">
      <label>${esc(t('home.tv.marginBefore', 'Before'))} <select id="home-tv-lead" class="pill-sel" ${usable} onchange="homeTvSetMargins()">${options(m.lead, leads, t('home.tv.marginHalf', 'Half a minute'))}</select></label>
      <label>${esc(t('home.tv.marginAfter', 'After'))} <select id="home-tv-tail" class="pill-sel" ${usable} onchange="homeTvSetMargins()">${options(m.tail, tails, t('home.tv.marginNone', 'None'))}</select></label>
    </div></div>`;
}
async function homeTvSetMargins() {
  const lead = Number(q('home-tv-lead').value), tail = Number(q('home-tv-tail').value);
  try { await homePost('/api/iptv/record', { action: 'margins', lead, tail }); } catch (e) { showErr(e.message); }
  await homeTvLoad();
  renderHomeTv();
}

async function homeTvOwnAct(what, ref) {
  const o = homeTvOwn;
  try {
    if (what === 'list-name') {
      const l = o.lists.find(x => x.id === ref);
      const name = prompt(t('home.tv.own.renameAsk', 'The list’s name'), l ? l.name : '');
      if (!name || !name.trim()) return;
      await homePost('/api/iptv/lineup', { action: 'list-name', list: ref, name: name.trim() });
    } else if (what === 'list-up' || what === 'list-down') await homePost('/api/iptv/lineup', { action: 'list-move', list: ref, dir: what === 'list-up' ? -1 : 1 });
    else if (what === 'list-remove') await homePost('/api/iptv/lineup', { action: 'list-remove', list: ref });
    else if (what === 'reminder') {
      const r = o.reminders[ref];
      if (r) await homePost('/api/iptv/reminder', { id: r.id, start: r.start, end: r.end, title: r.title, on: false });
    } else if (what === 'recording') {
      if (!confirm(t('home.tv.own.recordingSure', 'Remove the recording and delete its file from the USB stick?'))) return;
      await homePost('/api/iptv/record', { action: 'remove', rid: ref });
    } else if (what === 'series') await homePost('/api/iptv/record', { action: 'series', sid: ref, on: false });
  } catch (e) { showErr(e.message); }
  await homeTvLoad();
  renderHomeTv();
}

async function homeTvClearPin() {
  if (!confirm(t('home.tv.pinClearSure', 'Clear the PIN and unlock every channel?'))) return;
  try {
    await homePost('/api/iptv/pin', { action: 'clear' });
  } catch (e) {
    /*
     * Refused to anything reaching the server as the TV itself: the TV's own
     * dashboard, or one opened through an SSH tunnel to the TV, which comes
     * from 127.0.0.1 as well.
     */
    if (e.message === 'forbidden') showErr(t('home.tv.pinClearHere', 'The PIN can only be cleared from a phone or computer on the same network as the TV, not on the TV or through an SSH tunnel to it.'));
    else showErr(t('home.tv.pinClearFailed', 'The PIN wasn’t cleared.') + ' ' + e.message);
  }
  await homeTvLoad();
  renderHomeTv();
}

async function homeTvSetTsFirst(on) {
  try { await homePost('/api/iptv/tsfirst', { on }); } catch (e) { showErr(e.message); }
  await homeTvLoad();
  renderHomeTv();
}

// Where one of the TV's own channels comes from (lib/iptv-tuner), as the guide on the TV names it.
function iptvTunerName(src) {
  return src === 'satellite' ? t('home.tv.fromSatellite', 'Satellite') : src === 'aerial' ? t('home.tv.fromAerial', 'Aerial')
    : src === 'cable' ? t('home.tv.fromCable', 'Cable') : t('home.tv.fromTv', 'Live TV');
}
// The lineup's tuner channels and their section with that name, in place of the server's words.
function iptvNameTuner(lu) {
  (lu.channels || []).forEach(c => { if (c.tuner) c.group = iptvTunerName(c.tuner); });
  (lu.sections || []).forEach(s => { if (s.tuner) s.group = iptvTunerName(s.tuner); });
  return lu;
}

// The TV's own channels in the guide, on or off. Left out on a TV with none, unless it is off here.
let iptvTunerBusy = false;
function homeTvTunerHtml() {
  const u = homeTv && homeTv.tuner;
  if (!u || !u.supported || (u.on && !u.channels)) return '';
  return `<div class="iptv-source-card" id="iptv-tuner-row">
    <div class="iptv-source-main">
      <div class="iptv-source-head">
        <span class="iptv-dot ${u.on ? 'ok' : ''}" aria-hidden="true"></span>
        <span class="iptv-source-name">${esc(t('home.tv.tunerTitle', 'This TV’s own channels'))}</span>
        ${u.on ? `<span class="iptv-kind-badge">${esc((u.sources || []).map(iptvTunerName).join(' \u00b7 '))}</span>` : ''}
      </div>
      <div class="iptv-source-meta">${esc(u.on ? t('home.tv.channels', '{n} channels', { n: u.channels.toLocaleString() }) + ' · ' : '')}${esc(t('home.tv.tunerDesc', 'Puts the satellite, aerial or cable channels tuned on this TV in the guide with your other channels.'))}</div>
    </div>
    <div class="iptv-source-acts"><button type="button" class="pill pill-toggle ${u.on ? 'good' : 'idle'}" id="iptv-tuner" aria-label="${esc(t('home.tv.tunerTitle', 'This TV’s own channels'))}" aria-pressed="${u.on}" ${iptvWritable() && !iptvTunerBusy ? '' : 'disabled'} onclick="homeTvSetTuner(${u.on ? 'false' : 'true'})">${esc(u.on ? t('common.on', 'On') : t('common.off', 'Off'))}</button></div>
    ${homeTvTunerWhereHtml(u)}
    ${homeTvTunerLogosHtml(u)}
  </div>`;
}
// Logos the TV has none for, looked up on GitHub (lib/iptv-logos). Left out where the TV has them all.
function homeTvTunerLogosHtml(u) {
  const l = u.logos;
  if (!u.on || !l || !(l.wanted || l.on)) return '';
  const state = !l.on ? '' : l.busy ? t('home.tv.tunerLogosBusy', 'Looking for logos…')
    : l.error && !l.found ? l.error : t('home.tv.tunerLogosFound', 'Found {n} of {total}', { n: l.found.toLocaleString(), total: l.wanted.toLocaleString() });
  return `<div class="iptv-source-opt" id="iptv-tuner-logos-row">
    <div class="iptv-source-main"><span class="iptv-source-name">${esc(t('home.tv.tunerLogos', 'Find missing logos'))}</span>
      <div class="iptv-source-meta">${esc(t('home.tv.tunerLogosDesc', 'Gets logos the TV doesn’t have from tv-logos, a public collection on GitHub, by channel name.'))}${state ? ' ' + esc(state) : ''}</div></div>
    <button type="button" class="pill pill-toggle ${l.on ? 'good' : 'idle'}" id="iptv-tuner-logos" aria-label="${esc(t('home.tv.tunerLogos', 'Find missing logos'))}" aria-pressed="${l.on}" ${iptvWritable() && !iptvTunerBusy ? '' : 'disabled'} onclick="homeTvPostTuner({ logos: ${l.on ? 'false' : 'true'} })">${esc(l.on ? t('common.on', 'On') : t('common.off', 'Off'))}</button>
  </div>`;
}
// Where OK opens them. Left out on a TV whose channels only LG's Live TV can show (lib/iptv-tuner, lg).
function homeTvTunerWhereHtml(u) {
  if (!u.on || !u.here) return '';
  return `<div class="iptv-source-opt" id="iptv-tuner-where-row">
    <div class="iptv-source-main"><label class="iptv-source-name" for="iptv-tuner-where">${esc(t('home.tv.tunerWhere', 'Open TV channels in'))}</label>
      <div class="iptv-source-meta">${esc(t('home.tv.tunerWhereDesc', 'Glasshouse plays them in the same player as your other channels, with a preview in the guide. LG’s Live TV has subtitles, the red button and your picture settings for TV channels.'))}</div></div>
    <select id="iptv-tuner-where" class="pill-sel" ${iptvWritable() && !iptvTunerBusy ? '' : 'disabled'} onchange="homeTvSetTunerWhere(this.value === 'here')">
      <option value="lg"${u.playsHere ? '' : ' selected'}>${esc(t('home.tv.tunerWhereLg', 'LG’s Live TV'))}</option><option value="here"${u.playsHere ? ' selected' : ''}>Glasshouse</option>
    </select>
  </div>`;
}
function homeTvSetTuner(on) { return homeTvPostTuner({ on }); }
function homeTvSetTunerWhere(playsHere) { return homeTvPostTuner({ playsHere }); }
async function homeTvPostTuner(body) {
  if (iptvTunerBusy) return;
  iptvTunerBusy = true;
  renderHomeTv();
  try { await homePost('/api/iptv/tuner', body); } catch (e) { showErr(e.message); }
  iptvTunerBusy = false;
  await homeTvLoad();
  renderHomeTv();
}

async function homeTvSetPause(mode) {
  const select = document.getElementById('iptv-pause-mode');
  if (select) select.disabled = true;
  try { await homePost('/api/iptv/timeshift', { mode }); } catch (e) { showErr(e.message); }
  await homeTvLoad();
  renderHomeTv();
}

function homeTvWaitMemory() {
  const m = homeTv.memory;
  if (!m || !m.available || !m.needed) return t('home.tv.waitMemory', 'Waiting for the TV to have memory to spare.');
  return t('home.tv.waitMemoryOf', 'Waiting for memory on the TV: {available} MB available of the {needed} MB this needs.', {
    available: Math.round(m.available / HOME_TV_BYTES_PER_MB), needed: Math.round(m.needed / HOME_TV_BYTES_PER_MB) });
}

function homeTvFormHtml() {
  const f = homeTvForm, editing = !!f.id;
  const p = editing ? homeTv.playlists.find(x => x.id === f.id) : null;
  if (f.takeOver === undefined) f.takeOver = !!(p && p.takeOver);
  if (f.login === undefined) f.login = !!(p && p.login);
  const keep = editing ? t('home.tv.keepBlank', 'Leave blank to keep the one saved') : '';
  const field = (id, label, type, ph, value) => `<label class="home-tv-field"><span>${esc(label)}</span>
    <input id="${id}" type="${type}" autocomplete="off" spellcheck="false" placeholder="${esc(ph || '')}"${value ? ` value="${esc(value)}"` : ''}></label>`;
  // The common sources first; the two tuner boxes share one choice, then say which.
  const isTuner = f.kind === 'tuner' || f.kind === 'enigma2' || f.kind === 'hdhomerun';
  const kinds = [['m3u', t('home.tv.m3u', 'M3U link'), f.kind === 'm3u'], ['xtream', t('home.tv.xtream', 'Xtream login'), f.kind === 'xtream'],
    ['tuner', t('home.tv.tuner', 'Tuner on your network'), isTuner],
    ['radiobrowser', t('home.tv.radioSource', 'Internet radio'), f.kind === 'radiobrowser']];
  const tuners = [['enigma2', t('home.tv.enigma2', 'Satellite tuner')], ['hdhomerun', 'HDHomeRun']];
  const kindsHtml = editing ? '' : `<div class="btns home-tv-kinds" role="group">${kinds.map(([k, label, on]) =>
      `<button type="button" class="${on ? 'on' : ''}" aria-pressed="${on}" onclick="homeTvOpenForm('${k}')">${esc(label)}</button>`).join('')}</div>
    ${isTuner ? `<div class="home-tv-tuners"><span class="home-tv-tuners-q" id="home-tv-tuners-q">${esc(t('home.tv.tunerWhich', 'Which tuner?'))}</span>
      <div class="chips" role="group" aria-labelledby="home-tv-tuners-q">${tuners.map(([k, label]) =>
        `<button type="button" class="chip${f.kind === k ? ' on' : ''}"${k === 'hdhomerun' ? ' translate="no"' : ''} aria-pressed="${f.kind === k}" onclick="homeTvOpenForm('${k}')">${esc(label)}</button>`).join('')}</div></div>` : ''}`;
  if (f.kind === 'tuner') return `<div class="home-tv-form">${kindsHtml}
    <div class="wall-foot-btns" style="margin-top:12px">
      <button type="button" class="pill idle" onclick="homeTvForm = null; renderHomeTv()">${esc(t('common.cancel', 'Cancel'))}</button></div>
  </div>`;
  return `<div class="home-tv-form">
    ${kindsHtml}
    ${editing ? `<div class="prot-title">${esc(t('home.tv.editTitle', 'Edit {name}', { name: p ? p.label : '' }))}</div>` : ''}
    ${field('home-tv-label', t('home.tv.label', 'Name on the row'), 'text', p ? p.label : t('home.tv.labelPhAuto', 'Optional: the server’s name if left blank'))}
    ${f.kind === 'enigma2'
      ? field('home-tv-server', t('home.tv.tunerAddress', 'Tuner address'), 'text', keep || '192.168.1.10') +
        `<div class="prot-table">${homeTvSwitchHtml('login', t('home.tv.loginTitle', 'The tuner requires authorization'),
          t('home.tv.loginDesc', 'The web interface (channels, guide, picons) asks for a login. The same login is used for the stream when the tuner asks for it.'))}</div>` +
        `<div id="home-tv-login"${f.login ? '' : ' hidden'}>` +
        field('home-tv-user', t('home.tv.user', 'User name'), 'text', keep) +
        field('home-tv-pass', t('home.tv.pass', 'Password'), 'password', keep) + '</div>' +
        // Shown as saved (a port is no secret), so emptying the field clears it.
        field('home-tv-streamport', t('home.tv.streamPort', 'Stream port (optional)'), 'number',
          t('home.tv.streamPortPh', 'Default 8001'), p && p.streamPort ? String(p.streamPort) : '') +
        `<div class="sub">${esc(t('home.tv.streamPortNote', 'Only needed when another port is set on the tuner.'))}</div>` +
        field('home-tv-transcodeport', t('home.tv.transcodePort', 'Transcoded stream port (optional)'), 'number',
          t('home.tv.transcodePortPh', 'Default 8002'), p && p.transcodePort ? String(p.transcodePort) : '') +
        `<div class="sub">${esc(t('home.tv.transcodePortNote', 'Only needed when another port is set on the tuner for the transcoded stream.'))}</div>` +
        `<div class="prot-table">${homeTvSwitchHtml('takeOver', t('home.tv.takeOverTitle', 'Switch a tuner to the requested channel'),
          t('home.tv.takeOverDesc', 'When every tuner is busy, a tuner is switched to the requested channel to start the stream.'))}` +
        '</div>'
      : f.kind === 'hdhomerun'
      ? field('home-tv-server', t('home.tv.tunerAddress', 'Tuner address'), 'text', keep || '192.168.1.10')
      : f.kind === 'xtream'
      ? field('home-tv-server', t('home.tv.server', 'Server'), 'url', keep || 'http://example.host:8080') +
        field('home-tv-user', t('home.tv.user', 'User name'), 'text', keep) +
        field('home-tv-pass', t('home.tv.pass', 'Password'), 'password', keep)
      : f.kind === 'radiobrowser'
      ? (editing ? '' : `<div class="home-tv-tuners home-tv-radio-which"><span class="home-tv-tuners-q" id="home-tv-radio-q">${esc(t('home.tv.radioWhich', 'Which stations?'))}</span>
          <div class="chips" role="group" aria-labelledby="home-tv-radio-q">${[[false, t('home.tv.radioTop', 'Most popular')], [true, t('home.tv.radioOwn', 'Choose your own')]].map(([own, label]) =>
            `<button type="button" class="chip${!!f.stations === own ? ' on' : ''}" aria-pressed="${!!f.stations === own}" onclick="homeTvRadioOwn(${own})">${esc(label)}</button>`).join('')}</div></div>`) +
        (f.stations ? homeTvStationsHtml() : `<label class="home-tv-field"><span>${esc(t('home.tv.radioCountry', 'Country'))}</span>
          <select id="home-tv-radio-country" class="pill-sel" onchange="radioBrowserCountry=this.value;radioBrowserCountryPicked=true">
            ${RADIO_BROWSER_COUNTRIES.map(([cc, name]) => `<option value="${cc}"${radioBrowserCountry === cc ? ' selected' : ''}>${esc(cc ? name : t('home.tv.radioWorldwide', 'Worldwide'))}</option>`).join('')}
          </select></label>
        <div class="sub">${esc(t('home.tv.radioBrowserNote', 'Free community directory from Radio Browser. Loads the most played working stations, grouped by genre.'))}</div>`)
      : field('home-tv-url', t('home.tv.url', 'Playlist link'), 'url', keep || 'http://example.host/get.php?…') +
        `<div class="sub">${esc(t('home.tv.urlNote', 'A link to a single stream (.m3u8) works too. It becomes one channel, with the name above.'))}</div>` +
        `<label class="home-tv-field"><span>${esc(t('home.tv.readEvery', 'Read the playlist again'))}</span>
          <select id="home-tv-readhours" class="pill-sel">${[0, 12, 6, 3, 1].map(n =>
            `<option value="${n}"${(p && p.readHours || 0) === n ? ' selected' : ''}>${esc(!n ? t('home.tv.everyNight', 'Every night')
              : n === 1 ? t('home.tv.everyHour', 'Every hour') : t('home.tv.everyHours', 'Every {n} hours', { n }))}</option>`).join('')}</select></label>
        <div class="sub">${esc(t('home.tv.readEveryNote', 'More often helps where the channels’ links stop working after a few hours. It waits while a channel is playing.'))}</div>`}
    ${f.kind === 'enigma2' || f.kind === 'radiobrowser' ? '' : field('home-tv-guide', t('home.tv.guideLink', 'Guide link (optional)'), 'url', p && p.hasGuideLink ? keep : f.kind === 'xtream' ? t('home.tv.guidePhX', 'Not needed: the guide comes from the login') : t('home.tv.guidePh', 'XMLTV link, if the playlist has none'))}
    ${HOME_TV_GUIDE_KINDS.includes(f.kind) ? `<details class="home-tv-field"${p && p.extraGuides && p.extraGuides.some(Boolean) ? ' open' : ''}>
      <summary>${esc(t('home.tv.fallbackGuides', 'More guides for missing channels'))}</summary>
      ${[0, 1, 2].map(i => {
        const saved = p && p.extraGuides && p.extraGuides[i], name = t('home.tv.extraGuide', 'Extra guide {n}', { n: i + 1 }), remove = t('home.tv.remove', 'Remove');
        return field('home-tv-extra-' + i, name, 'url', saved ? keep : 'XMLTV') +
          (saved ? `<label class="tvm-check"><input type="checkbox" id="home-tv-remove-${i}" aria-label="${esc(remove + ': ' + name)}"> ${esc(remove)}</label>` : '');
      }).join('')}
    </details>` : ''}
    <div class="wall-foot-btns" style="margin-top:12px">
      <button type="button" class="pill idle" onclick="homeTvSave()">${esc(editing ? t('home.tv.saveEdit', 'Save and read it again') : t('home.tv.saveAdd', 'Add and read it'))}</button>
      <button type="button" class="pill idle" onclick="homeTvForm = null; renderHomeTv()">${esc(t('common.cancel', 'Cancel'))}</button></div>
  </div>`;
}

// An On/Off switch in the form, like the ones elsewhere on the dashboard. It keeps its state in the form and
// changes in place, so what has been typed in the fields stays.
function homeTvSwitchHtml(name, title, desc) {
  const on = !!homeTvForm[name];
  return `<div class="prot-row">
    <div class="prot-main"><div class="prot-title">${esc(title)}</div><div class="prot-desc">${esc(desc)}</div></div>
    <div class="prot-status"><button type="button" class="pill pill-toggle ${on ? 'good' : 'idle'}" onclick="homeTvSwitch('${name}', this)">${esc(on ? t('common.on', 'On') : t('common.off', 'Off'))}</button></div>
  </div>`;
}

function homeTvSwitch(name, btn) {
  homeTvForm[name] = !homeTvForm[name];
  btn.className = 'pill pill-toggle ' + (homeTvForm[name] ? 'good' : 'idle');
  btn.textContent = homeTvForm[name] ? t('common.on', 'On') : t('common.off', 'Off');
  if (name === 'login' && q('home-tv-login')) q('home-tv-login').hidden = !homeTvForm.login;
}

/*
 * Internet radio stations picked one by one: found by name, added to the form's own list and
 * saved with it. The form keeps what has been typed, so only the two lists are drawn again.
 */
const HOME_TV_STATIONS_MAX = 200;

function homeTvRadioOwn(own) {
  const f = homeTvForm, label = (q('home-tv-label') && q('home-tv-label').value) || '';
  if (own) f.stations = f.kept || [];
  else { f.kept = f.stations; f.stations = null; }
  renderHomeTv();
  if (q('home-tv-label')) q('home-tv-label').value = label;
  const first = q(own ? 'home-tv-station-q' : 'home-tv-radio-country');
  if (first) first.focus();
}

function homeTvStationsHtml() {
  const cc = homeTvForm.cc === undefined ? radioBrowserCountry : homeTvForm.cc;
  return `<label class="home-tv-field"><span>${esc(t('home.tv.radioCountry', 'Country'))}</span>
      <select id="home-tv-station-cc" class="pill-sel" onchange="homeTvForm.cc=this.value;homeTvStationSearch()">
        ${RADIO_BROWSER_COUNTRIES.map(([code, name]) => `<option value="${code}"${cc === code ? ' selected' : ''}>${esc(code ? name : t('home.tv.radioAnywhere', 'Any country'))}</option>`).join('')}
      </select></label>
    <label class="home-tv-field" for="home-tv-station-q"><span>${esc(t('home.tv.radioFind', 'Find a station by name'))}</span></label>
    <div class="home-tv-field home-tv-station-find">
      <input id="home-tv-station-q" type="text" autocomplete="off" spellcheck="false" maxlength="80" value="${esc(homeTvForm.query || '')}"
        oninput="homeTvForm.query=this.value" onkeydown="if(event.key==='Enter'){event.preventDefault();homeTvStationSearch()}">
      <button type="button" class="pill idle" onclick="homeTvStationSearch()">${esc(t('home.weather.search', 'Search'))}</button></div>
    <div id="home-tv-stations-found">${homeTvStationsFoundHtml()}</div>
    <div id="home-tv-stations">${homeTvStationsChosenHtml()}</div>
    <div class="sub">${esc(t('home.tv.radioOwnNote', 'They go straight into your lineup. Stations come from Radio Browser, a free community directory.'))}</div>`;
}

// A station's country, place and sound, which tell apart those of one name.
function homeTvStationMeta(s) {
  const country = (RADIO_BROWSER_COUNTRIES.find(([cc]) => cc && cc === s.country) || [])[1];
  return [s.place, country || s.country, ...tvmSoundTags(s)].filter(Boolean).join(' \u00b7 ');
}

function homeTvStationsFoundHtml() {
  const f = homeTvForm;
  if (!f.found) return '';
  if (!f.found.length) return `<div class="sub" role="status">${esc(t('home.tv.radioNone', 'No stations found by that name.'))}</div>`;
  const full = f.stations.length >= HOME_TV_STATIONS_MAX;
  return `<div class="prot-table home-tv-station-list">${f.found.map((s, i) => {
    const has = f.stations.some(x => x.id === s.id);
    return `<div class="prot-row"><div class="prot-main"><div class="prot-title" translate="no">${esc(s.name)}</div><div class="prot-desc">${esc(homeTvStationMeta(s))}</div></div>
      <div class="prot-status"><button type="button" class="pill idle" ${has || full ? 'disabled' : ''} aria-label="${esc((has ? t('ha.picker.added', 'Added') : t('tv.iptv.add', 'Add')) + ': ' + s.name)}"
        onclick="homeTvStationAdd(${i})">${esc(has ? t('ha.picker.added', 'Added') : t('tv.iptv.add', 'Add'))}</button></div></div>`;
  }).join('')}</div>${f.more ? `<div class="sub">${esc(t('home.tv.radioMore', 'There are more. Type more of the name to find the rest.'))}</div>` : ''}`;
}

function homeTvStationsChosenHtml() {
  const f = homeTvForm;
  if (f.reading) return `<div class="sub">${esc(t('home.tv.refreshing', 'Reading…'))}</div>`;
  return `<div class="prot-title home-tv-stations-n" role="status">${esc(t('home.tv.radioYours', 'Your stations: {n} of {max}', { n: f.stations.length, max: HOME_TV_STATIONS_MAX }))}</div>` +
    (f.stations.length ? `<div class="prot-table home-tv-station-list">${f.stations.map((s, i) =>
      `<div class="prot-row"><div class="prot-main"><div class="prot-title" translate="no">${esc(s.name)}</div></div>
        <div class="prot-status"><button type="button" class="pill idle" aria-label="${esc(t('home.tv.remove', 'Remove') + ': ' + s.name)}" onclick="homeTvStationRemove(${i})">${esc(t('home.tv.remove', 'Remove'))}</button></div></div>`).join('')}</div>`
      : `<div class="sub">${esc(t('home.tv.radioEmpty', 'None yet. Search for one, then press Add.'))}</div>`);
}

function homeTvStationsDraw() {
  // A list keeps its place as a station is added or taken out.
  [['home-tv-stations-found', homeTvStationsFoundHtml], ['home-tv-stations', homeTvStationsChosenHtml]].forEach(([id, html]) => {
    const box = q(id), list = box && box.querySelector('.home-tv-station-list'), at = list ? list.scrollTop : 0;
    if (!box) return;
    box.innerHTML = html();
    const now = box.querySelector('.home-tv-station-list');
    if (now) now.scrollTop = at;
  });
}

async function homeTvStationSearch() {
  const f = homeTvForm, box = q('home-tv-stations-found'), name = (f.query || '').trim(), ask = f.ask = (f.ask || 0) + 1;
  f.found = null;
  if (name.length < 2) { box.textContent = ''; return; }
  box.innerHTML = `<div class="sub" role="status">${esc(t('home.weather.searching', 'Searching…'))}</div>`;
  const now = () => homeTvForm === f && f.ask === ask && q('home-tv-stations-found');
  try {
    const r = await homeGet('/api/iptv/radio?q=' + encodeURIComponent(name) + '&cc=' + encodeURIComponent(q('home-tv-station-cc').value));
    if (!now()) return;
    f.found = r.stations;
    f.more = r.more;
    homeTvStationsDraw();
  } catch (e) {
    if (now()) noteError(now(), t('home.weather.searchFailed', 'Could not search: {error}', { error: e.message }));
  }
}

function homeTvStationAdd(i) {
  const f = homeTvForm, s = f.found[i];
  if (!s || f.stations.length >= HOME_TV_STATIONS_MAX || f.stations.some(x => x.id === s.id)) return;
  f.stations.push({ id: s.id, name: s.name });
  homeTvStationsDraw();
  q('home-tv-station-q').focus({ preventScroll: true });
}

function homeTvStationRemove(i) {
  homeTvForm.stations.splice(i, 1);
  homeTvStationsDraw();
  const next = document.querySelectorAll('#home-tv-stations button');
  (next[Math.min(i, next.length - 1)] || q('home-tv-station-q')).focus({ preventScroll: true });
}

// The stations of a source being edited, from the TV.
async function homeTvStationsRead(f) {
  try {
    const r = await homeGet('/api/iptv/radio?pl=' + encodeURIComponent(f.id));
    if (homeTvForm !== f) return;
    f.stations = r.stations;
    f.reading = false;
    homeTvStationsDraw();
  } catch (e) { if (homeTvForm === f) noteError(q('home-tv-stations'), e.message); }
}

function homeTvOpenForm(kind, id) {
  homeTvForm = { kind, id: id || null };
  // Editing starts from the saved source's country, so saving keeps its stations.
  const saved = id && kind === 'radiobrowser' ? homeTv.playlists.find(x => x.id === id) : null;
  if (saved && saved.stations) {
    Object.assign(homeTvForm, { stations: [], reading: true });
    homeTvStationsRead(homeTvForm);
  }
  if (saved && typeof saved.country === 'string') radioBrowserCountry = saved.country;
  else if (!id && kind === 'radiobrowser' && !radioBrowserCountryPicked) radioBrowserCountry = defaultRadioBrowserCountry(homeTv && homeTv.country);
  iptvSubView = 'settings';
  renderHomeTv();
  const first = kind === 'tuner' ? document.querySelector('.home-tv-tuners .chip')
    : q(id ? 'home-tv-label' : kind === 'radiobrowser' ? 'home-tv-radio-country' : kind === 'xtream' || kind === 'enigma2' || kind === 'hdhomerun' ? 'home-tv-server' : 'home-tv-url');
  if (first) first.focus();
}

// The sources that take links to more guides.
const HOME_TV_GUIDE_KINDS = ['hdhomerun', 'm3u', 'xtream'];

// A source's form at its first free guide link: an extra one where it has a guide already, the first of them where all are taken.
function homeTvAddGuide(id) {
  const p = homeTv && homeTv.playlists.find(x => x.id === id);
  if (!p) return;
  homeTvOpenForm(p.kind, id);
  const extra = Math.max(0, [0, 1, 2].findIndex(i => !(p.extraGuides || [])[i]));
  const field = q(p.hasGuideLink || p.guideInPlaylist || p.kind === 'xtream' ? 'home-tv-extra-' + extra : 'home-tv-guide');
  const more = field.closest('details');
  if (more) more.open = true;
  field.focus();
}

async function iptvAddFree() {
  if (iptvFreeBusy) return;
  iptvFreeBusy = true;
  renderHomeTv();
  try { await homePost('/api/iptv/playlists', { action: 'add', kind: 'm3u', label: 'Free-TV', url: IPTV_FREE_URL }); } catch (e) { showErr(e.message); }
  iptvFreeBusy = false;
  await homeTvLoad();
  renderHomeTv();
}

async function iptvAddIptvOrg() {
  if (iptvFreeBusy) return;
  const sel = q('iptv-org-country');
  const cc = (sel ? sel.value : iptvOrgCountry) || 'uk';
  iptvOrgCountry = cc;
  iptvFreeBusy = true;
  renderHomeTv();
  const url = 'https://iptv-org.github.io/iptv/countries/' + cc + '.m3u';
  const label = 'iptv-org (' + cc.toUpperCase() + ')';
  try { await homePost('/api/iptv/playlists', { action: 'add', kind: 'm3u', label, url }); } catch (e) { showErr(e.message); }
  iptvFreeBusy = false;
  await homeTvLoad();
  renderHomeTv();
}

async function homeTvSave() {
  const f = homeTvForm;
  const val = id => (q(id) ? q(id).value.trim() : '');
  const body = { action: f.id ? 'edit' : 'add', id: f.id || undefined, kind: f.kind, label: val('home-tv-label') };
  if (f.kind === 'xtream' || (f.kind === 'enigma2' && f.login)) { body.server = val('home-tv-server'); body.user = val('home-tv-user'); body.pass = val('home-tv-pass'); }
  else if (f.kind === 'enigma2' || f.kind === 'hdhomerun') body.server = val('home-tv-server');
  else if (f.kind === 'radiobrowser' && f.stations) {
    if (f.reading) return;
    body.stations = f.stations;
    if (!f.id && !body.label) body.label = t('home.tv.radioMine', 'My stations');
  }
  else if (f.kind === 'radiobrowser') {
    const cc = q('home-tv-radio-country') ? q('home-tv-radio-country').value : radioBrowserCountry;
    radioBrowserCountry = cc;
    const saved = f.id ? homeTv.playlists.find(x => x.id === f.id) : null;
    // With its country unchanged a source keeps its link: an older one reads 200, and more would fill a lineup that has whole genres.
    if (!saved || saved.country !== cc) {
      body.url = 'https://de1.api.radio-browser.info/json/stations/' + (cc
        ? 'bycountrycodeexact/' + encodeURIComponent(cc) + '?limit=' + RADIO_BROWSER_MAX + '&order=clickcount&reverse=true&hidebroken=true'
        : 'topclick/' + RADIO_BROWSER_MAX + '?hidebroken=true');
    }
    // Left blank, a name of the owner's own is kept, and one made here follows the country.
    if (!body.label && (!saved || /^Radio \(([A-Z]{2}|Worldwide)\)$/.test(saved.label))) body.label = cc ? 'Radio (' + cc + ')' : 'Radio (Worldwide)';
  } else {
    body.url = val('home-tv-url');
    body.readHours = +val('home-tv-readhours') || 0;
  }
  if (f.kind === 'enigma2') {
    body.takeOver = !!f.takeOver;
    // On, a login must be there; off, a saved one goes.
    if (f.login) body.login = true;
    else if (f.id) body.noLogin = true;
    const streamPort = val('home-tv-streamport');
    if (streamPort || f.id) body.streamPort = streamPort;
    const transcodePort = val('home-tv-transcodeport');
    if (transcodePort || f.id) body.transcodePort = transcodePort;
  }
  else if (f.kind !== 'radiobrowser') {
    const guide = val('home-tv-guide');
    if (guide || !f.id) body.guide = guide;
    body.extraGuides = [0, 1, 2].map(i => {
      const remove = q('home-tv-remove-' + i);
      return remove && remove.checked ? '' : val('home-tv-extra-' + i) || null;
    });
  }
  try {
    const saved = await homePost('/api/iptv/playlists', body);
    homeTvForm = null;
    if (saved && saved.lineupFull) showErr(t('home.tv.radioNoRoom', 'The stations are saved, but your lineup is full.'));
  } catch (e) {
    const why = { url: t('home.tv.bad.url', 'The playlist link must start with http:// or https://.'),
      server: (f.kind === 'enigma2' || f.kind === 'hdhomerun') ? t('home.tv.bad.tuner', 'Enter the tuner’s address, like 192.168.1.10.') : t('home.tv.bad.server', 'The server must start with http:// or https://.'),
      login: t('home.tv.bad.login', 'A user name and password are both needed.'),
      guide: t('home.tv.bad.guide', 'The guide link must start with http:// or https://.'),
      streamPort: t('home.tv.bad.streamPort', 'The stream port must be a number from 1 to 65535.'),
      transcodePort: t('home.tv.bad.transcodePort', 'The transcoded stream port must be a number from 1 to 65535.'),
      stations: t('home.tv.bad.stations', 'Add at least one station first.'),
      'too-many': t('home.tv.bad.many', 'Eight playlists is the most the TV keeps.') }[e.message];
    return showErr(why || e.message);
  }
  await homeTvLoad();
  renderHomeTv();
}

async function homeTvAction(action, id) {
  try { await homePost('/api/iptv/playlists', { action, id }); } catch (e) { showErr(e.message); }
  await homeTvLoad();
  renderHomeTv();
}

function homeTvRemove(id) {
  if (homeTvArmed !== id) {
    homeTvArmed = id;
    renderHomeTv();
    setTimeout(() => { if (homeTvArmed === id) { homeTvArmed = null; renderHomeTv(); } }, 4000);
    return;
  }
  homeTvArmed = null;
  homeTvAction('remove', id).then(() => { if (activeTab === 'home') loadHome(); });
}

// The row as it stands, less one channel (lib/iptv setOrder removes it).
function homeTvRemoveFromRow(id) {
  const row = (homeCat.order.radio || []).includes(id) ? 'radio' : 'iptv';
  homeSaveLayout({ order: { [row]: (homeCat.order[row] || []).filter(x => x !== id) } });
}

/*
 * What the remote's Guide button opens. webOS gives it to LG's own guide of
 * the aerial and satellite channels before any page sees it, so the
 * Glasshouse IPTV guide is a choice made in the remote's key filter (lib/remotekeys),
 * the same one the Remote tab sets for every key.
 */
function homeGuideKeyHtml() {
  const g = homeGuideKey;
  if (!g || (!g.offered && g.key.id !== 'action:homeGuide')) return '';
  const now = g.key.action === 'lg' ? 'lg' : g.key.id === 'action:homeGuide' ? 'home' : 'other';
  const opt = (v, label) => `<option value="${v}"${now === v ? ' selected' : ''}>${esc(label)}</option>`;
  return `<div class="prot-row">
    <div class="prot-main"><div class="prot-title"><label for="home-guide-key">${esc(t('home.tv.guideKey', 'The remote’s Guide button'))}</label></div>
      <div class="prot-desc">${esc(now === 'other'
        ? t('home.tv.guideKeyOther', 'Set on the Remote tab to open {name}.', { name: g.key.opens || t('apps.remoteKeys.doesNothing', 'Does nothing') })
        : t('home.tv.guideKeyDesc', 'LG’s guide lists the TV’s own channels. Glasshouse’s lists those and the channels you add here. Info on Home’s IPTV row opens it either way.'))}</div></div>
    <div class="prot-status"><select id="home-guide-key" class="pill-sel" ${iptvWritable() ? '' : 'disabled'} onchange="homeSetGuideKey(this.value)">
      ${opt('lg', t('home.tv.guideKeyLg', 'LG’s TV guide'))}${opt('home', t('home.tv.guideKeyHome', 'Glasshouse IPTV guide'))}${now === 'other' ? opt('other', g.key.opens || t('home.tv.guideKeyOtherShort', 'Something else')) : ''}
    </select></div></div>`;
}

async function homeSetGuideKey(value) {
  if (value === 'other') return;
  try {
    await homePost('/api/remotekeys', value === 'home' ? { key: 'guide', action: 'open', id: 'action:homeGuide' } : { key: 'guide', action: 'lg' });
  } catch (e) { showErr(e.message); }
  await homeTvLoad();
  renderHomeTv();
}
