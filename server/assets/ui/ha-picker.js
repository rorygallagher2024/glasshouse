// Reusable Home Assistant entity picker across Screensavers and Glasshouse Home.

let haPickerEntities = null;
let haPickerById = new Map();
let haPickerConfigured = false;
let haPickerError = '';
let haPickerLoading = false;
// Whether this TV plays a camera's video (the server's word), for the camera tags.
let haPickerTvVideo = false;
let haPickerTvVideoNativeOnly = false;
let haPickerWaiters = [];
const haPickerResetListeners = [];
const haPickerConfigs = Object.create(null);

const HA_DOMAIN_ORDER = [
  'sensor', 'weather', 'climate', 'binary_sensor', 'calendar',
  'light', 'switch', 'media_player', 'person', 'device_tracker',
  'number', 'input_number', 'input_text', 'input_select', 'input_boolean',
  'counter', 'timer', 'cover', 'lock', 'fan', 'vacuum', 'sun'
];
const HA_PICKER_PAGE = 160;

let haPickerState = {
  key: '',
  query: '',
  domain: 'all',
  withUnit: false,
  // Only cameras with video on this TV.
  videoOnly: false,
  // The types the place it is used for takes (its config's domains), or all.
  allTypes: false,
  // An area's name, '' for entities with none, or 'all'.
  area: 'all',
  limit: HA_PICKER_PAGE,
  kbIndex: -1,
  matches: [],
  domainCounts: Object.create(null),
  areaCounts: Object.create(null),
  otherTypes: 0,
  anyVideo: false,
  anyUnit: false
};

function onHaEntitiesReset(fn) {
  if (typeof fn === 'function') haPickerResetListeners.push(fn);
}

function haEntityLookup(entityId) {
  return (entityId && haPickerById.get(entityId)) || null;
}

function haEntitiesState() {
  return {
    loaded: haPickerEntities !== null,
    configured: haPickerConfigured,
    entities: haPickerEntities || [],
    error: haPickerError
  };
}

function resetHaEntitiesCache() {
  haPickerEntities = null;
  haPickerById = new Map();
  haPickerConfigured = false;
  haPickerError = '';
  haPickerCloseAll();
  haPickerResetListeners.forEach(fn => { try { fn(); } catch (e) {} });
}

function enrichHaEntity(raw) {
  const id = String(raw && raw.id || '');
  const dot = id.indexOf('.');
  const domain = dot > 0 ? id.slice(0, dot) : 'other';
  const objectId = dot > 0 ? id.slice(dot + 1) : id;
  const name = typeof raw.name === 'string' ? raw.name : '';
  const unit = typeof raw.unit === 'string' ? raw.unit : '';
  const area = typeof raw.area === 'string' ? raw.area : '';
  return {
    id,
    name,
    unit,
    area,
    unavailable: raw.unavailable === true,
    video: raw.video === true,
    domain,
    objectId,
    nameLower: name.toLowerCase(),
    objLower: objectId.toLowerCase(),
    areaLower: area.toLowerCase(),
    hay: (id + ' ' + name + ' ' + unit + ' ' + area).toLowerCase()
  };
}

async function ensureHaEntities(onLoaded) {
  if (haPickerEntities !== null || haPickerError) {
    if (typeof onLoaded === 'function') onLoaded(haEntitiesState());
    return;
  }
  if (typeof onLoaded === 'function') haPickerWaiters.push(onLoaded);
  if (haPickerLoading) return;
  haPickerLoading = true;
  try {
    const r = await fetch(api('/api/ha/entities'));
    const d = await r.json();
    haPickerConfigured = !!(d && d.configured);
    haPickerTvVideo = !!(d && d.tvVideo);
    haPickerTvVideoNativeOnly = !!(d && d.tvVideoNativeOnly);
    if (d && d.ok && d.configured && Array.isArray(d.entities)) {
      haPickerEntities = d.entities.map(enrichHaEntity);
      haPickerById = new Map(haPickerEntities.map(ent => [ent.id, ent]));
    } else if (d && d.error) {
      haPickerError = d.error;
    } else if (d && !d.configured) {
      haPickerEntities = [];
      haPickerById = new Map();
    }
  } catch (e) {
    haPickerError = e.message || t('common.unknownError', 'unknown error');
  } finally {
    haPickerLoading = false;
  }
  const cbs = haPickerWaiters.splice(0, haPickerWaiters.length);
  const st = haEntitiesState();
  cbs.forEach(fn => { try { fn(st); } catch (e) {} });
}

function haDomainLabel(domain) {
  switch (domain) {
    case 'all': return t('ha.domain.all', 'All');
    case 'sensor': return t('ha.domain.sensor', 'Sensors');
    case 'weather': return t('ha.domain.weather', 'Weather');
    case 'climate': return t('ha.domain.climate', 'Climate');
    case 'binary_sensor': return t('ha.domain.binarySensor', 'Binary sensors');
    case 'calendar': return t('ha.domain.calendar', 'Calendars');
    case 'light': return t('ha.domain.light', 'Lights');
    case 'switch': return t('ha.domain.switch', 'Switches');
    case 'media_player': return t('ha.domain.mediaPlayer', 'Media');
    case 'person': return t('ha.domain.person', 'People');
    case 'device_tracker': return t('ha.domain.deviceTracker', 'Trackers');
    case 'number': return t('ha.domain.number', 'Numbers');
    case 'input_number': return t('ha.domain.inputNumber', 'Input numbers');
    case 'input_text': return t('ha.domain.inputText', 'Input text');
    case 'input_select': return t('ha.domain.inputSelect', 'Input select');
    case 'input_boolean': return t('ha.domain.inputBoolean', 'Input booleans');
    case 'counter': return t('ha.domain.counter', 'Counters');
    case 'timer': return t('ha.domain.timer', 'Timers');
    case 'cover': return t('ha.domain.cover', 'Covers');
    case 'lock': return t('ha.domain.lock', 'Locks');
    case 'fan': return t('ha.domain.fan', 'Fans');
    case 'vacuum': return t('ha.domain.vacuum', 'Vacuums');
    case 'sun': return t('ha.domain.sun', 'Sun');
    default: {
      const words = domain.replace(/_/g, ' ');
      return words.charAt(0).toUpperCase() + words.slice(1);
    }
  }
}

function haDomainTone(domain) {
  if (domain === 'sensor' || domain === 'number' || domain === 'input_number' || domain === 'counter') return 'measure';
  if (domain === 'weather' || domain === 'climate' || domain === 'sun') return 'climate';
  if (domain === 'binary_sensor' || domain === 'switch' || domain === 'light' || domain === 'input_boolean' || domain === 'lock' || domain === 'cover' || domain === 'fan') return 'state';
  return 'info';
}

function haPickerRegister(key, cfg) {
  haPickerConfigs[key] = cfg;
}

function haMatchScore(item, qLower, firstTok) {
  if (item.id === qLower || item.nameLower === qLower) return 0;
  if (item.nameLower.indexOf(qLower) === 0 || item.objLower.indexOf(qLower) === 0) return 1;
  if (firstTok && (
    item.nameLower.indexOf(' ' + firstTok) !== -1 ||
    item.nameLower.indexOf(firstTok) === 0 ||
    item.objLower.indexOf('_' + firstTok) !== -1 ||
    item.objLower.indexOf(firstTok) === 0
  )) return 2;
  if (item.id.indexOf(qLower) === 0) return 3;
  return 4;
}

function haHighlightText(text, tokens) {
  const s = String(text || '');
  if (!tokens.length || !s) return esc(s);
  const lower = s.toLowerCase();
  const ranges = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    let pos = 0;
    while ((pos = lower.indexOf(tok, pos)) !== -1) {
      ranges.push([pos, pos + tok.length]);
      pos += tok.length;
    }
  }
  if (!ranges.length) return esc(s);
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [];
  for (let i = 0; i < ranges.length; i++) {
    const cur = ranges[i];
    if (!merged.length || cur[0] > merged[merged.length - 1][1]) {
      merged.push([cur[0], cur[1]]);
    } else if (cur[1] > merged[merged.length - 1][1]) {
      merged[merged.length - 1][1] = cur[1];
    }
  }
  let out = '';
  let last = 0;
  for (let i = 0; i < merged.length; i++) {
    const r = merged[i];
    if (r[0] > last) out += esc(s.slice(last, r[0]));
    out += '<mark class="ha-pk-hl">' + esc(s.slice(r[0], r[1])) + '</mark>';
    last = r[1];
  }
  if (last < s.length) out += esc(s.slice(last));
  return out;
}

function haComputeMatches() {
  const list = haPickerEntities || [];
  const cfg = haPickerConfigs[haPickerState.key] || {};
  const raw = String(haPickerState.query || '').trim().toLowerCase();
  const tokens = raw ? raw.split(/\s+/).filter(Boolean) : [];
  const firstTok = tokens[0] || '';
  const needUnit = haPickerState.withUnit;
  // The types this place takes, unless the user asked to see the others.
  const fits = Array.isArray(cfg.domains) && cfg.domains.length ? new Set(cfg.domains) : null;
  const counts = Object.create(null);
  const areaCounts = Object.create(null);
  const filtered = [];
  let anyUnit = false, otherTypes = 0, anyVideo = false;
  const videoOnly = haPickerState.videoOnly;

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (needUnit && !item.unit) continue;
    if (videoOnly && !(item.video && haPickerTvVideo)) continue;
    if (tokens.length) {
      let ok = true;
      for (let j = 0; j < tokens.length; j++) {
        if (item.hay.indexOf(tokens[j]) === -1) { ok = false; break; }
      }
      if (!ok) continue;
    }
    if (fits && !fits.has(item.domain)) {
      otherTypes++;
      if (!haPickerState.allTypes) continue;
    }
    areaCounts[item.area] = (areaCounts[item.area] || 0) + 1;
    if (haPickerState.area !== 'all' && item.area !== haPickerState.area) continue;
    if (item.unit) anyUnit = true;
    if (item.video && haPickerTvVideo) anyVideo = true;
    counts[item.domain] = (counts[item.domain] || 0) + 1;
    if (haPickerState.domain !== 'all' && item.domain !== haPickerState.domain) continue;
    filtered.push({
      item,
      score: raw ? haMatchScore(item, raw, firstTok) : (item.name ? 0 : 1)
    });
  }

  // Without a search, by area (as Home Assistant groups them), those with
  // none last; a search keeps its best matches first. Unavailable ones last.
  const byArea = !raw && haPickerState.area === 'all';
  filtered.sort((a, b) => {
    if (a.item.unavailable !== b.item.unavailable) return a.item.unavailable ? 1 : -1;
    if (byArea && a.item.areaLower !== b.item.areaLower) {
      if (!a.item.areaLower) return 1;
      if (!b.item.areaLower) return -1;
      return a.item.areaLower < b.item.areaLower ? -1 : 1;
    }
    if (a.score !== b.score) return a.score - b.score;
    const na = a.item.nameLower || a.item.objLower;
    const nb = b.item.nameLower || b.item.objLower;
    if (na < nb) return -1;
    if (na > nb) return 1;
    return a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0;
  });

  haPickerState.matches = filtered.map(x => x.item);
  haPickerState.grouped = byArea && Object.keys(areaCounts).some(k => k);
  haPickerState.domainCounts = counts;
  haPickerState.areaCounts = areaCounts;
  haPickerState.otherTypes = fits ? otherTypes : 0;
  haPickerState.anyUnit = anyUnit;
  haPickerState.anyVideo = anyVideo;
  return tokens;
}

function haOrderedDomains(counts) {
  const present = Object.keys(counts);
  if (haPickerState.domain !== 'all' && !counts[haPickerState.domain]) {
    present.push(haPickerState.domain);
  }
  const set = new Set(present);
  const out = [];
  HA_DOMAIN_ORDER.forEach(d => {
    if (set.has(d)) { out.push(d); set.delete(d); }
  });
  Array.from(set).sort().forEach(d => out.push(d));
  return out;
}

// The picker is one dialog for the whole page, whichever place opened it:
// where to look on the left (search, types, areas), the entities on the right.
let haPickerModal = null;
// While a pick is being added to a list, the place's own close calls are held
// so the dialog stays open for the next one.
let haPickerHold = false;
// Picked while open, until the place's own list says so.
const haPickerPicked = new Set();

// A list (the bar, Home's lines, a screen saver's list) takes several, so the
// dialog stays open; a single slot takes one and closes.
function haPickerIsList(cfg) {
  return !!(cfg && typeof cfg.getUsedIds === 'function' && typeof cfg.getCurrentId !== 'function');
}

function haPickerMax(cfg) {
  const m = cfg ? (typeof cfg.max === 'function' ? cfg.max() : cfg.max) : 0;
  return m > 0 ? m : 0;
}

function haPickerUsed(cfg) {
  const raw = cfg && cfg.getUsedIds ? cfg.getUsedIds() : null;
  const used = new Set(raw instanceof Set ? raw : Array.isArray(raw) ? raw : []);
  haPickerPicked.forEach(id => used.add(id));
  return used;
}

function haPickerEl() {
  if (haPickerModal) return haPickerModal;
  const el = document.createElement('div');
  el.className = 'ha-pk-modal';
  el.hidden = true;
  el.innerHTML = `<div class="ha-pk-dialog ha-picker" role="dialog" aria-modal="true" aria-labelledby="ha-pk-title">
      <div class="ha-pk-top">
        <div class="ha-pk-heading">
          <h2 class="ha-pk-title" id="ha-pk-title"></h2>
          <div class="ha-pk-meta" aria-live="polite"></div>
        </div>
        <button type="button" class="ha-pk-reset" hidden></button>
        <button type="button" class="ha-pk-done"></button>
      </div>
      <div class="ha-pk-rail">
        <input type="search" class="ha-pk-search" autocomplete="off" spellcheck="false">
        <div class="ha-pk-sec">
          <div class="ha-pk-sec-h ha-pk-types-h"></div>
          <div class="ha-pk-chips" role="group"></div>
        </div>
        <div class="ha-pk-sec ha-pk-sec-areas" hidden>
          <div class="ha-pk-sec-h ha-pk-areas-h"></div>
          <div class="ha-pk-areas" role="group"></div>
        </div>
      </div>
      <div class="ha-pk-body" role="listbox" aria-labelledby="ha-pk-title"></div>
    </div>`;
  document.body.appendChild(el);

  el.addEventListener('mousedown', ev => {
    if (ev.target === el) { ev.preventDefault(); haPickerCloseAll(true); }
  });
  el.addEventListener('keydown', ev => {
    if (!haPickerState.key) return;
    if (ev.key === 'Escape' && !ev.defaultPrevented) {
      ev.preventDefault();
      haPickerCloseAll(true);
    } else if (ev.key === 'Tab') {
      // Keep Tab inside the dialog.
      const f = Array.from(el.querySelectorAll('input, button:not([hidden])')).filter(b => b.offsetParent);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (ev.shiftKey && i <= 0) { ev.preventDefault(); f[f.length - 1].focus(); }
      else if (!ev.shiftKey && i === f.length - 1) { ev.preventDefault(); f[0].focus(); }
    }
  });

  const searchInp = el.querySelector('.ha-pk-search');
  searchInp.addEventListener('input', () => {
    if (!haPickerState.key) return;
    haPickerState.query = searchInp.value;
    haPickerState.limit = HA_PICKER_PAGE;
    haPickerState.kbIndex = -1;
    haRenderPickerContents(haPickerState.key);
  });
  searchInp.addEventListener('keydown', ev => {
    if (haPickerState.key) haPickerKeydown(ev, haPickerState.key);
  });

  el.querySelector('.ha-pk-areas').addEventListener('click', ev => {
    const b = ev.target.closest && ev.target.closest('[data-area]');
    if (!b || !haPickerState.key) return;
    const v = b.getAttribute('data-area');
    haPickerState.area = v === 'all' ? 'all' : v === 'none' ? '' : v.slice(2);
    haPickerState.limit = HA_PICKER_PAGE;
    haPickerState.kbIndex = -1;
    haRenderPickerContents(haPickerState.key);
    el.querySelector('.ha-pk-body').scrollTop = 0;
  });

  el.querySelector('.ha-pk-reset').addEventListener('click', () => {
    if (haPickerState.key) haPickerResetFilters(haPickerState.key);
  });
  el.querySelector('.ha-pk-done').addEventListener('click', () => haPickerCloseAll(true));

  const body = el.querySelector('.ha-pk-body');
  body.addEventListener('scroll', () => {
    if (!haPickerState.key || haPickerState.limit >= haPickerState.matches.length) return;
    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 160) {
      haPickerState.limit += HA_PICKER_PAGE;
      haRenderPickerBody(haPickerState.key);
    }
  });

  haPickerModal = el;
  return el;
}

function haPickerCloseAll(focusBack) {
  if (haPickerHold) return;
  const key = haPickerState.key;
  const cfg = key && haPickerConfigs[key];
  const inp = cfg && cfg.inputId ? document.getElementById(cfg.inputId) : null;
  if (inp) inp.setAttribute('aria-expanded', 'false');
  if (haPickerModal) {
    haPickerModal.hidden = true;
    // Scrolling can leave thousands of rows in the shared dialog. Reopening rebuilds them.
    haPickerModal.querySelector('.ha-pk-body').textContent = '';
    haPickerModal.querySelector('.ha-pk-areas').textContent = '';
    haPickerModal.querySelector('.ha-pk-chips').textContent = '';
  }
  haPickerState.matches = [];
  haPickerState.domainCounts = Object.create(null);
  haPickerState.areaCounts = Object.create(null);
  document.documentElement.classList.remove('ha-pk-lock');
  haPickerState.key = '';
  haPickerState.kbIndex = -1;
  haPickerPicked.clear();
  if (focusBack && inp && !inp.disabled) inp.focus({ preventScroll: true });
}

function haPickerResetFilters(key) {
  haPickerState.query = '';
  haPickerState.domain = 'all';
  haPickerState.withUnit = false;
  haPickerState.videoOnly = false;
  haPickerState.allTypes = false;
  haPickerState.area = 'all';
  haPickerState.limit = HA_PICKER_PAGE;
  haPickerState.kbIndex = -1;
  const searchInp = haPickerModal && haPickerModal.querySelector('.ha-pk-search');
  if (searchInp) { searchInp.value = ''; searchInp.focus({ preventScroll: true }); }
  haRenderPickerContents(key);
}

function haPickerSetDomain(key, domain) {
  if (haPickerState.key !== key) return;
  haPickerState.domain = domain;
  haPickerState.limit = HA_PICKER_PAGE;
  haPickerState.kbIndex = -1;
  haRenderPickerContents(key);
}

function haPickerToggleUnit(key) {
  if (haPickerState.key !== key) return;
  haPickerState.withUnit = !haPickerState.withUnit;
  haPickerState.limit = HA_PICKER_PAGE;
  haPickerState.kbIndex = -1;
  haRenderPickerContents(key);
}

function haPickerToggleVideo(key) {
  if (haPickerState.key !== key) return;
  haPickerState.videoOnly = !haPickerState.videoOnly;
  haPickerState.limit = HA_PICKER_PAGE;
  haPickerState.kbIndex = -1;
  haRenderPickerContents(key);
}

function haPickerToggleAllTypes(key) {
  if (haPickerState.key !== key) return;
  haPickerState.allTypes = !haPickerState.allTypes;
  haPickerState.domain = 'all';
  haPickerState.limit = HA_PICKER_PAGE;
  haPickerState.kbIndex = -1;
  haRenderPickerContents(key);
}

function haPickerMore(key) {
  if (haPickerState.key !== key) return;
  haPickerState.limit += HA_PICKER_PAGE;
  haRenderPickerBody(key);
}

function haPickerSelect(key, entityId) {
  const cfg = haPickerConfigs[key];
  if (!cfg) return;
  if (!haPickerIsList(cfg)) {
    haPickerCloseAll();
    if (typeof cfg.onPick === 'function') cfg.onPick(entityId);
    return;
  }
  // A list: add it and stay open for the next, until the list is full.
  if (haPickerUsed(cfg).has(entityId)) return;
  haPickerPicked.add(entityId);
  let done;
  haPickerHold = true;
  try { done = typeof cfg.onPick === 'function' ? cfg.onPick(entityId) : null; } finally { haPickerHold = false; }
  const settle = () => {
    haPickerPicked.delete(entityId);
    if (haPickerState.key !== key) return;
    const max = haPickerMax(haPickerConfigs[key]);
    if (max && haPickerUsed(haPickerConfigs[key]).size >= max) haPickerCloseAll(true);
    else haRenderPickerContents(key);
  };
  if (haPickerState.key === key) haRenderPickerContents(key);
  Promise.resolve(done).then(settle, settle);
}

function haRenderPickerBody(key, tokens) {
  const cfg = haPickerConfigs[key];
  const body = cfg && haPickerModal && haPickerModal.querySelector('.ha-pk-body');
  if (!body) return;

  if (!tokens) {
    const raw = String(haPickerState.query || '').trim().toLowerCase();
    tokens = raw ? raw.split(/\s+/).filter(Boolean) : [];
  }

  const matches = haPickerState.matches;
  const shown = matches.slice(0, haPickerState.limit);
  if (!shown.length) {
    body.innerHTML = `<div class="ss-ha-empty">${esc(t('ss.noEntitiesMatch', 'No matching entities'))}</div>`;
    return;
  }

  const curId = cfg.getCurrentId ? cfg.getCurrentId() : '';
  const usedSet = haPickerUsed(cfg);
  const selLabel = t('ha.picker.selected', 'Selected');
  const addedLabel = t('ha.picker.added', 'Added');
  const unavailLabel = t('ha.picker.unavailable', 'Unavailable');
  const videoLabel = t('ha.picker.video', 'Video');
  const stillsLabel = t('ha.picker.stills', 'Stills only');
  const videoTitle = haPickerTvVideoNativeOnly
    ? t('ha.picker.videoNativeTitle', 'Plays as video on this TV over WebRTC, or HLS in full screen')
    : t('ha.picker.videoTitle', 'Plays as video on this TV');
  const stillsTitle = haPickerTvVideo
    ? t('ha.picker.stillsTitle', 'Home Assistant has no video stream for this camera, so the TV shows its pictures')
    : t('ha.picker.stillsTvTitle', 'This TV cannot play camera video, so it shows the camera\'s pictures');
  const noAreaLabel = t('ha.picker.noArea', 'No area');
  const kj = jsq(key);
  let lastGroup = null;

  let html = shown.map((item, idx) => {
    // A heading for each area while the list is grouped by area.
    let head = '';
    const group = item.unavailable ? '\u0000unavailable' : item.area;
    if (haPickerState.grouped && group !== lastGroup) {
      lastGroup = group;
      const label = item.unavailable ? unavailLabel : (item.area || noAreaLabel);
      head = `<div class="ha-pk-group" role="presentation">${esc(label)}</div>`;
    }
    const isCur = !!(curId && curId === item.id);
    const isUsed = !isCur && usedSet.has(item.id);
    const isAct = idx === haPickerState.kbIndex;
    const titleHtml = haHighlightText(item.name || item.objectId, tokens);
    const idHtml = haHighlightText(item.id, tokens);
    return head + `<div class="ha-pk-opt${isCur ? ' is-current' : ''}${isUsed ? ' is-used' : ''}${item.unavailable ? ' is-unavail' : ''}${isAct ? ' act' : ''}"
        role="option" aria-selected="${isCur || isAct ? 'true' : 'false'}"${isUsed ? ' aria-disabled="true"' : ''} data-idx="${idx}" data-entity="${esc(item.id)}"
        onmousedown="event.preventDefault(); haPickerSelect('${kj}', '${jsq(item.id)}')">
      <div class="ha-pk-row1">
        <span class="ha-pk-name" translate="no">${titleHtml}</span>
        <span class="ha-pk-badges">
          ${item.unit ? `<span class="ha-pk-unit" translate="no">${esc(item.unit)}</span>` : ''}
          ${item.unavailable ? `<span class="ha-pk-tag off">${esc(unavailLabel)}</span>` : ''}
          ${item.domain === 'camera' && !item.unavailable ? (item.video && haPickerTvVideo
            ? `<span class="ha-pk-tag video" title="${esc(videoTitle)}">${esc(videoLabel)}</span>`
            : `<span class="ha-pk-tag off" title="${esc(stillsTitle)}">${esc(stillsLabel)}</span>`) : ''}
          ${isCur ? `<span class="ha-pk-tag cur">${esc(selLabel)}</span>` : isUsed ? `<span class="ha-pk-tag used">${esc(addedLabel)}</span>` : ''}
        </span>
      </div>
      <div class="ha-pk-row2">
        <span class="ha-pk-dom" data-tone="${esc(haDomainTone(item.domain))}" translate="no">${esc(item.domain)}</span>
        <span class="ha-pk-id" translate="no">${idHtml}</span>
        ${item.area && !haPickerState.grouped && haPickerState.area === 'all' ? `<span class="ha-pk-where" translate="no">${haHighlightText(item.area, tokens)}</span>` : ''}
      </div>
    </div>`;
  }).join('');

  if (matches.length > shown.length) {
    const rem = matches.length - shown.length;
    html += `<button type="button" class="ha-pk-more" onmousedown="event.preventDefault(); haPickerMore('${kj}')">${esc(t('ha.picker.showMore', 'Show more ({n} remaining)', { n: rem }))}</button>`;
  }
  body.innerHTML = html;
}

function haRenderPickerContents(key) {
  const cfg = haPickerConfigs[key];
  const el = haPickerModal;
  if (!cfg || !el) return;
  const isList = haPickerIsList(cfg);

  // The words, each time, so a change of language shows.
  el.querySelector('.ha-pk-title').textContent = isList
    ? t('ha.picker.titleAdd', 'Add entities')
    : t('ha.picker.titleOne', 'Choose an entity');
  el.querySelector('.ha-pk-done').textContent = t('ha.picker.done', 'Done');
  el.querySelector('.ha-pk-reset').textContent = t('ha.picker.reset', 'Reset');
  el.querySelector('.ha-pk-types-h').textContent = t('ha.picker.types', 'Types');
  el.querySelector('.ha-pk-areas-h').textContent = t('ha.picker.areas', 'Areas');
  const searchInp = el.querySelector('.ha-pk-search');
  searchInp.placeholder = t('ha.picker.searchPlaceholder', 'Search by name, entity ID, or unit…');
  searchInp.setAttribute('aria-label', t('ha.picker.searchLabel', 'Filter entities'));
  el.querySelector('.ha-pk-chips').setAttribute('aria-label', t('ha.picker.filterType', 'Filter by type'));
  el.querySelector('.ha-pk-areas').setAttribute('aria-label', t('ha.picker.areaLabel', 'Filter by area'));
  if (document.activeElement !== searchInp && searchInp.value !== haPickerState.query) searchInp.value = haPickerState.query;

  const body = el.querySelector('.ha-pk-body');
  const metaEl = el.querySelector('.ha-pk-meta');
  if (haPickerEntities === null) {
    el.querySelector('.ha-pk-chips').innerHTML = '';
    el.querySelector('.ha-pk-sec-areas').hidden = true;
    metaEl.textContent = '';
    body.innerHTML = `<div class="ss-ha-empty">${esc(haPickerError || t('ss.loadingEntities', 'Loading entities...'))}</div>`;
    if (!haPickerError) {
      ensureHaEntities(() => {
        if (haPickerState.key === key) haRenderPickerContents(key);
      });
    }
    return;
  }

  const tokens = haComputeMatches();
  const counts = haPickerState.domainCounts;
  const totalMatching = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const domains = haOrderedDomains(counts);
  const kj = jsq(key);

  el.querySelector('.ha-pk-reset').hidden = !(haPickerState.query || haPickerState.domain !== 'all' || haPickerState.withUnit ||
    haPickerState.videoOnly || haPickerState.allTypes || haPickerState.area !== 'all');

  // Areas, as a list: each with how many it has of what the other filters leave.
  const areaCounts = haPickerState.areaCounts;
  const names = Object.keys(areaCounts).filter(a => a).sort((a, b) => a.localeCompare(b));
  if (haPickerState.area !== 'all' && haPickerState.area && names.indexOf(haPickerState.area) === -1) names.push(haPickerState.area);
  const areaSec = el.querySelector('.ha-pk-sec-areas');
  areaSec.hidden = !names.length;
  if (names.length) {
    const allN = Object.keys(areaCounts).reduce((sum, a) => sum + areaCounts[a], 0);
    const opt = (val, label, n, on) => `<button type="button" class="ha-pk-area-opt${on ? ' on' : ''}" aria-pressed="${on}" data-area="${esc(val)}">
        <span class="ha-pk-area-name">${esc(label)}</span><span class="ha-pk-chip-n">${n}</span></button>`;
    let areasHtml = opt('all', t('ha.picker.allAreas', 'All areas'), allN, haPickerState.area === 'all');
    names.forEach(a => { areasHtml += opt('a:' + a, a, areaCounts[a] || 0, haPickerState.area === a); });
    if (areaCounts[''] || haPickerState.area === '') {
      areasHtml += opt('none', t('ha.picker.noArea', 'No area'), areaCounts[''] || 0, haPickerState.area === '');
    }
    el.querySelector('.ha-pk-areas').innerHTML = areasHtml;
  }

  let chipsHtml = `<button type="button" class="ha-pk-chip${haPickerState.domain === 'all' ? ' on' : ''}"
      aria-pressed="${haPickerState.domain === 'all'}"
      onmousedown="event.preventDefault(); haPickerSetDomain('${kj}', 'all')">
    <span>${esc(haDomainLabel('all'))}</span><span class="ha-pk-chip-n">${totalMatching}</span>
  </button>`;
  domains.forEach(dom => {
    const cnt = counts[dom] || 0;
    const active = haPickerState.domain === dom;
    chipsHtml += `<button type="button" class="ha-pk-chip${active ? ' on' : ''}"
        aria-pressed="${active}"
        onmousedown="event.preventDefault(); haPickerSetDomain('${kj}', '${jsq(dom)}')">
      <span>${esc(haDomainLabel(dom))}</span><span class="ha-pk-chip-n">${cnt}</span>
    </button>`;
  });
  if (haPickerState.anyUnit || haPickerState.withUnit) {
    chipsHtml += `<button type="button" class="ha-pk-chip ha-pk-chip-unit${haPickerState.withUnit ? ' on' : ''}"
        aria-pressed="${haPickerState.withUnit}"
        onmousedown="event.preventDefault(); haPickerToggleUnit('${kj}')">
      <span>${esc(t('ha.picker.withUnit', 'With unit'))}</span>
    </button>`;
  }
  // Cameras this TV plays as video.
  if (haPickerState.anyVideo || haPickerState.videoOnly) {
    chipsHtml += `<button type="button" class="ha-pk-chip ha-pk-chip-unit${haPickerState.videoOnly ? ' on' : ''}"
        aria-pressed="${haPickerState.videoOnly}"
        onmousedown="event.preventDefault(); haPickerToggleVideo('${kj}')">
      <span>${esc(t('ha.picker.videoChip', 'Video cameras'))}</span>
    </button>`;
  }
  // The types this place does not take, behind a chip of their own.
  if (haPickerState.otherTypes || haPickerState.allTypes) {
    chipsHtml += `<button type="button" class="ha-pk-chip ha-pk-chip-unit${haPickerState.allTypes ? ' on' : ''}"
        aria-pressed="${haPickerState.allTypes}"
        onmousedown="event.preventDefault(); haPickerToggleAllTypes('${kj}')">
      <span>${esc(t('ha.picker.otherTypes', 'Other types'))}</span><span class="ha-pk-chip-n">${haPickerState.otherTypes}</span>
    </button>`;
  }
  el.querySelector('.ha-pk-chips').innerHTML = chipsHtml;

  const n = haPickerState.matches.length;
  const shown = Math.min(n, haPickerState.limit);
  const total = haPickerEntities.length;
  let meta = (n === total && shown === total)
    ? (n === 1 ? t('ha.picker.countOne', '1 entity') : t('ha.picker.countAll', '{n} entities', { n }))
    : t('ha.picker.showingOf', 'Showing {shown} of {n} matching ({total} total)', { shown, n, total });
  const max = isList ? haPickerMax(cfg) : 0;
  if (max) meta += ' · ' + t('ha.picker.addedOf', '{n} of {max} added', { n: haPickerUsed(cfg).size, max });
  metaEl.textContent = meta;

  haRenderPickerBody(key, tokens);
}

function haPickerOpen(key, query) {
  const cfg = haPickerConfigs[key];
  if (!cfg) return;
  const el = haPickerEl();
  const switching = haPickerState.key !== key;
  if (switching && haPickerState.key) haPickerCloseAll();

  const inp = cfg.inputId ? document.getElementById(cfg.inputId) : null;
  if (inp) {
    inp.setAttribute('aria-expanded', 'true');
    // What was typed carries on in the dialog's search. The field goes back
    // to what it held, so leaving it saves nothing (a slot saves on change).
    if (inp.value !== inp.defaultValue) inp.value = inp.defaultValue;
  }

  haPickerState.key = key;
  haPickerState.query = query !== undefined ? String(query) : '';
  if (switching) {
    haPickerState.domain = 'all';
    haPickerState.withUnit = false;
    haPickerState.videoOnly = false;
    haPickerState.allTypes = false;
    haPickerState.area = 'all';
  }
  haPickerState.limit = HA_PICKER_PAGE;
  haPickerState.kbIndex = -1;
  el.hidden = false;
  document.documentElement.classList.add('ha-pk-lock');
  const searchInp = el.querySelector('.ha-pk-search');
  searchInp.value = haPickerState.query;
  haRenderPickerContents(key);
  el.querySelector('.ha-pk-body').scrollTop = 0;
  // Typing carries on in the dialog's own search.
  searchInp.focus({ preventScroll: true });
  const end = searchInp.value.length;
  try { searchInp.setSelectionRange(end, end); } catch (e) { /* not a text field */ }
}

function haPickerToggle(key) {
  if (!haPickerConfigs[key]) return;
  if (haPickerState.key === key) {
    haPickerCloseAll(true);
    return;
  }
  haPickerOpen(key, '');
}

// Typing in a place's own field opens the dialog with what was typed.
function haPickerFilter(key, text) {
  if (!haPickerConfigs[key]) return;
  const trimmed = String(text || '').trim();
  if (!trimmed.length) return;
  haPickerOpen(key, text);
}

function haPickerMoveHighlight(nextIdx) {
  const body = haPickerModal && haPickerModal.querySelector('.ha-pk-body');
  if (!body) return;
  const opts = body.querySelectorAll('.ha-pk-opt');
  if (!opts.length) return;
  const clamped = Math.max(0, Math.min(opts.length - 1, nextIdx));
  haPickerState.kbIndex = clamped;
  opts.forEach((el, idx) => {
    const act = idx === clamped;
    el.classList.toggle('act', act);
    if (act) el.scrollIntoView({ block: 'nearest' });
  });
}

function haPickerKeydown(ev, key) {
  if (!haPickerConfigs[key]) return false;
  if (haPickerState.key !== key) {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      haPickerOpen(key, ev.target && typeof ev.target.value === 'string' ? ev.target.value : '');
      return true;
    }
    return false;
  }

  if (ev.key === 'Escape') {
    ev.preventDefault();
    ev.stopPropagation();
    haPickerCloseAll(true);
    return true;
  }
  if (ev.key === 'ArrowDown') {
    ev.preventDefault();
    haPickerMoveHighlight(haPickerState.kbIndex < 0 ? 0 : haPickerState.kbIndex + 1);
    return true;
  }
  if (ev.key === 'ArrowUp') {
    ev.preventDefault();
    haPickerMoveHighlight(haPickerState.kbIndex <= 0 ? 0 : haPickerState.kbIndex - 1);
    return true;
  }
  if (ev.key === 'Enter') {
    const chosen = haPickerState.matches[haPickerState.kbIndex >= 0 ? haPickerState.kbIndex : (haPickerState.matches.length === 1 ? 0 : -1)];
    ev.preventDefault();
    if (chosen) haPickerSelect(key, chosen.id);
    return true;
  }
  return false;
}
