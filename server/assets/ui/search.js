// Search across the dashboard's existing sections, controls, settings and tabs.
// Pinned destinations stay in this browser; no TV config is written.
(() => {
  const input = q('global-search-input');
  const results = q('global-search-results');
  const clear = q('global-search-clear');
  const backdrop = q('global-search-backdrop');
  const opener = q('global-search-open');
  if (!input || !results) return;

  const FAVORITES_KEY = 'glasshouse_search_favorites';
  let favorites = readList(FAVORITES_KEY);
  let index = [];
  let lastFocus = null;

  // Curated tab aliases are kept in search-aliases.js so the vocabulary can be
  // reviewed independently from indexing and rendering behavior.
  const TAB_ALIASES = window.GLASSHOUSE_SEARCH_ALIASES || {};

  // Read when indexing, once the page's language has loaded.
  function tabName(tab) {
    switch (tab) {
      case 'control': return t('tab.control', 'Control');
      case 'metrics': return t('tab.metrics', 'Metrics');
      case 'apps': return t('tab.apps', 'Apps');
      case 'appearance': return t('tab.appearance', 'Appearance');
      case 'home': return t('tab.home', 'Home');
      case 'iptv': return t('tab.iptv', 'TV & Radio');
      case 'inputs': return t('tab.inputs', 'Inputs');
      case 'settingspanel': return t('tab.settingsPanel', 'Settings panel');
      case 'remote': return t('tab.remote', 'Remote');
      case 'ambient': return t('adv.ambient', 'Ambient Light');
      case 'oledcare': return t('tab.oledCare', 'OLED Care');
      case 'game': return t('tab.game', 'Game');
      case 'screensaver': return t('tab.screensaver', 'Screensaver');
      case 'privacy': return t('tab.privacy', 'Privacy');
      case 'advanced': return t('tab.system', 'System');
      case 'server': return t('tab.server', 'Server');
      case 'tools': return t('tab.tools', 'Tools');
      default: return tab === 'mqtt' ? 'MQTT' : '';
    }
  }

  // Curated OLED protection entries ensure instant discovery regardless of fetch state.
  const CURATED_ITEMS = [
    {
      // A dialog, opened from the Screensaver and Inputs tabs: opened from here too.
      key: 'frame:settings',
      title: () => t('ss.art.settings', 'Picture frame settings'),
      tab: 'screensaver',
      kind: 'setting',
      aliases: ['picture frame', 'photo frame', 'digital frame', 'photos', 'pictures', 'slideshow', 'art', 'art mode', 'gallery', 'paintings', 'museum', 'space', 'hubble', 'webb', 'nasa', 'wikimedia', 'nas', 'dlna', 'network folder', 'upload pictures'],
      searchText: 'Picture frame settings Your pictures, photographs, space and paintings, network folders, how often a new picture comes',
      selector: '#ss-frame-open',
      fallbackId: 'ss-list',
      run: function () { if (typeof openFrameSettings === 'function') openFrameSettings(); }
    },
    {
      key: 'oled:gsr',
      title: () => t('search.oled.gsr', 'Global Stress Reduction (GSR)'),
      tab: 'oledcare',
      kind: 'setting',
      aliases: ['gsr', 'burn-in', 'burn in', 'image retention', 'dimming', 'static image', 'stationary', 'hud', 'heads up display', 'global stress reduction', 'panel protection'],
      searchText: 'Global Stress Reduction GSR Dims the whole screen when it detects a stationary element',
      selector: '[data-oled="gsr"]',
      fallbackId: 'oled-rows',
      when: () => !(typeof oledSettable === 'object' && oledSettable && !oledSettable.includes('gsr'))
    },
    {
      key: 'oled:tpc',
      title: () => t('search.oled.tpc', 'Temporal Peak Control (TPC / ASBL)'),
      tab: 'oledcare',
      kind: 'setting',
      aliases: ['tpc', 'asbl', 'abl', 'burn-in', 'burn in', 'dimming', 'brightness', 'peak brightness', 'automatic brightness', 'temporal peak control', 'auto static brightness limiter'],
      searchText: 'Temporal Peak Control TPC ASBL Lowers overall brightness when a bright image is held',
      selector: '[data-oled="tpc"]',
      fallbackId: 'oled-rows',
      when: () => !(typeof oledSettable === 'object' && oledSettable && !oledSettable.includes('tpc'))
    },
    {
      key: 'oled:screenShift',
      title: () => t('oled.shift', 'Screen Shift'),
      tab: 'oledcare',
      kind: 'setting',
      aliases: ['pixel orbiting', 'orbiting', 'pixel shift', 'burn-in', 'burn in', 'shift', 'screen shift', 'screen movement'],
      searchText: 'Screen Shift Pixel orbiting Nudges the whole picture by a pixel at a time',
      selector: '[data-oled="screenShift"]',
      fallbackId: 'oled-rows'
    },
    {
      key: 'oled:logoDimming',
      title: () => t('oled.logo', 'Logo Dimming'),
      tab: 'oledcare',
      kind: 'setting',
      aliases: ['logo dimming', 'local dimming', 'static logo', 'logo', 'banner', 'burn-in', 'burn in', 'logo protection'],
      searchText: 'Logo Dimming Local dimming Dims only the static logos and banners',
      selector: '[data-oled="logoDimming"]',
      fallbackId: 'oled-rows'
    },
    {
      key: 'picture:profiles',
      title: () => t('pic.prof', 'Picture profiles'),
      tab: 'picture',
      kind: 'section',
      aliases: ['picture profile', 'picture preset', 'day and night', 'sunrise', 'sunset', 'schedule'],
      searchText: 'Picture profiles Save your picture settings as a profile, switch between them, or give each a time of day',
      selector: '#pic-saved .pic-profile,#pic-saved .pic-intro',
      fallbackId: 'pic-saved',
      when: () => !document.querySelector('#pic-subnav [data-pic-view="profiles"]').hidden
    },
    {
      key: 'picture:cards',
      title: () => t('pic.sub.cards', 'Test cards'),
      tab: 'picture',
      kind: 'section',
      aliases: ['test card', 'test pattern', 'calibration', 'calibrate', 'black level', 'white level', 'colour bars', 'color bars', 'greyscale', 'peak brightness', 'nits', 'HDR window'],
      searchText: 'Test cards Full-screen cards at exact video levels: black level, white level, colour bars, greyscale, sharpness and HDR peak brightness windows',
      selector: '#pic-cards .pic-sec',
      fallbackId: 'pic-cards',
      when: () => !!document.querySelector('#pic-cards .tc-card')
    },
    // Its rows are drawn only once the Apps tab has loaded, so the section is
    // found from anywhere by what it holds. Its heading's own entry shares the key.
    {
      key: 'sec:apps-services-title',
      title: () => t('apps.services', 'Turn off background services'),
      tab: 'apps',
      kind: 'section',
      aliases: ['background services', 'services', 'daemons', 'voice', 'voice control', 'microphone', 'mic', 'voice assistant', 'telemetry', 'diagnostics', 'acr', 'content recognition', 'promotions', 'tips', 'usage logger', 'camera'],
      searchText: 'Turn off background services voice control microphone telemetry diagnostics ACR promotions memory boot',
      selector: '#apps-services-title',
      fallbackId: 'disc-system-services',
      // Not where the TV turned out to have none.
      when: () => !(typeof appsData === 'object' && appsData && !(appsData.services || []).length)
    },
    {
      key: 'svc:inStart',
      title: () => 'In Start',
      tab: 'advanced',
      kind: 'action',
      aliases: ['instart', 'in start', 'service menu', 'utt', 'power-on hours', 'tpc', 'gsr'],
      searchText: 'In Start Service menu Diagnostics panel system status total power-on hours UTT error logs OLED panel protections TPC GSR',
      selector: '[data-svc="open"][data-menu="inStart"]',
      fallbackId: 'adv-servicemenu'
    },
    {
      key: 'svc:ezAdjust',
      title: () => 'EZ Adjust',
      tab: 'advanced',
      kind: 'action',
      aliases: ['ezadjust', 'ez adjust', 'service menu', 'tool options', 'area option', 'white balance'],
      searchText: 'EZ Adjust Service menu Hardware configuration Tool Options model regional options white balance calibration',
      selector: '[data-svc="open"][data-menu="ezAdjust"]',
      fallbackId: 'adv-servicemenu'
    }
  ];

  function readList(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(value) ? value.filter(x => typeof x === 'string').slice(0, 20) : [];
    } catch (e) { return []; }
  }

  function saveList(key, values) {
    try { localStorage.setItem(key, JSON.stringify(values.slice(0, 20))); } catch (e) { /* storage may be disabled */ }
  }

  function tabFor(el) {
    const panel = el.closest('.panel');
    if (!panel) return null;
    const tabMap = {
      'tab-control': 'control', 'tab-metrics': 'metrics', 'appspane': 'apps',
      'appearancepane': 'appearance', 'homepane': 'home', 'iptvpane': 'iptv', 'inputspane': 'inputs', 'settingspane': 'settingspanel', 'remotepane': 'remote', 'ambientpane': 'ambient', 'oledpane': 'oledcare', 'gamepane': 'game', 'audiopane': 'audio', 'picpane': 'picture',
      'sspane': 'screensaver', 'privpane': 'privacy',
      'advpane': 'advanced', 'mqttpane': 'mqtt', 'serverpane': 'server', 'toolspane': 'tools'
    };
    return tabMap[panel.id] || null;
  }

  function textFor(el) {
    if (!el) return '';
    if (el.matches && el.matches('input[placeholder]')) return el.getAttribute('aria-label') || el.placeholder || '';
    const labelled = el.getAttribute('aria-label') || el.getAttribute('title');
    if (labelled) return labelled.replace(/\s+/g, ' ').trim();
    const tSpan = el.querySelector ? el.querySelector('[data-t]') : null;
    if (tSpan && tSpan.textContent.trim()) return tSpan.textContent.replace(/\s+/g, ' ').trim();
    return (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function tabLabel(tab) {
    const btn = document.querySelector(`#tabs [data-tab="${tab}"]`);
    return (btn ? textFor(btn) : '') || tabName(tab) || tab;
  }

  function kindLabel(kind) {
    const labels = {
      tab: t('search.kind.tab', 'Tab'),
      setting: t('search.kind.setting', 'Setting'),
      action: t('search.kind.action', 'Action'),
      section: t('search.kind.section', 'Section'),
      log: t('search.kind.log', 'Log')
    };
    return labels[kind] || 'Result';
  }

  function searchableText(el) {
    return (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Normalizes query term to handle English plurals and common suffixes (stemming).
  function normalizeQuery(raw) {
    const term = (raw || '').trim().toLowerCase();
    if (!term) return [];
    const forms = [term];
    if (term.length > 3 && term.endsWith('ies')) {
      forms.push(term.slice(0, -3) + 'y');
    } else if (term.length > 3 && term.endsWith('es') && !term.endsWith('sses')) {
      forms.push(term.slice(0, -2));
      forms.push(term.slice(0, -1));
    } else if (term.length > 2 && term.endsWith('s') && !term.endsWith('ss')) {
      forms.push(term.slice(0, -1));
    }
    return forms;
  }

  function oneEditAway(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  }

  function fuzzyMatch(query, text) {
    return query.split(/\s+/).every(term => {
      if (term.length < 5) return false;
      return text.split(/[^a-z0-9]+/).some(word => word && oneEditAway(term, word));
    });
  }

  function isExcluded(el) {
    return !el || el.hidden || el.closest('#global-search') || el.closest('#catalog-box') || el.closest('#apps-installed-list') ||
      // The makes of network soundbar that are not chosen.
      el.closest('#audio-system > [hidden]');
  }

  function tabAvailable(tab) {
    const button = document.querySelector(`#tabs [data-tab="${tab}"]`);
    return !!button && !button.hidden && !button.disabled && button.getAttribute('aria-disabled') !== 'true';
  }

  function isControlDisabled(el) {
    if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') return true;
    const controls = el.matches('button, input, select, textarea, a') ? [el] :
      Array.from(el.querySelectorAll('button, input, select, textarea, a'));
    return controls.length > 0 && controls.every(c => c.matches(':disabled') || c.getAttribute('aria-disabled') === 'true');
  }

  // 1. Index dashboard tabs as first-class searchable items.
  function indexTabs(seen) {
    document.querySelectorAll('#tabs [data-tab]').forEach(btn => {
      if (btn.hidden || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
      const tab = btn.dataset.tab;
      if (!tabAvailable(tab)) return;
      const title = textFor(btn) || tabName(tab) || tab;
      const key = 'tab:' + tab;
      seen[key] = true;
      index.push({
        key,
        title,
        kind: 'tab',
        tab,
        tabTitle: tabLabel(tab),
        searchText: title + ' ' + (TAB_ALIASES[tab] || []).join(' '),
        aliases: TAB_ALIASES[tab] || [],
        target: btn
      });
    });
  }

  // 2. Index curated entries (OLED protections) for immediate discovery.
  function indexCurated(seen) {
    CURATED_ITEMS.forEach(c => {
      if (!tabAvailable(c.tab) || (c.when && !c.when())) return;
      const liveTarget = c.selector ? document.querySelector(c.selector) : null;
      const fallbackTarget = c.fallbackId ? q(c.fallbackId) : null;
      const target = liveTarget || fallbackTarget || document.querySelector(`#tabs [data-tab="${c.tab}"]`);
      const title = c.title();
      seen[c.key] = true;
      index.push({
        key: c.key,
        title,
        kind: c.kind,
        tab: c.tab,
        tabTitle: tabLabel(c.tab),
        searchText: title + ' ' + c.searchText,
        aliases: c.aliases,
        target,
        detail: target ? target.closest('details') : null,
        run: c.run
      });
    });
  }

  // 3. Index discrete section headings and detail summaries.
  function indexSections(seen) {
    const sectionSelectors = ['.pv-sec', '.col-sec', 'summary', '.apps-grp-h', '.apps-sec-title', '.grp'];
    document.querySelectorAll(sectionSelectors.join(',')).forEach(el => {
      if (isExcluded(el) || el.closest('#sidenav')) return;
      const tab = tabFor(el);
      if (!tab || !tabAvailable(tab)) return;
      const title = textFor(el);
      if (!title || title.length > 70) return;
      const key = 'sec:' + (el.id || (tab + ':' + title.toLowerCase()));
      if (seen[key]) return;
      seen[key] = true;

      const aliases = [];
      const lower = title.toLowerCase();
      if (lower.includes('log')) aliases.push('logs', 'syslog', 'dmesg', 'kernel');
      if (lower.includes('power')) aliases.push('reboot', 'restart', 'standby');

      index.push({
        key,
        title,
        kind: 'section',
        tab,
        tabTitle: tabLabel(tab),
        searchText: searchableText(el),
        aliases,
        target: el,
        detail: el.closest('details')
      });
    });
  }

  // 4. Index the currently loaded log rows so global search can find an
  // actual message, not only the Tools destination. Logs are loaded lazily,
  // so this naturally stays limited to data already visible in the dashboard.
  function indexLogLines(seen) {
    if (!tabAvailable('tools')) return;
    document.querySelectorAll('#tools-log-entries .log-row').forEach((row, i) => {
      if (isExcluded(row)) return;
      const source = row.querySelector('.term-col-src');
      const process = row.querySelector('.term-col-proc');
      const message = row.querySelector('.term-col-msg');
      const title = [source, process, message].map(textFor).filter(Boolean).join(' · ');
      if (!title) return;
      const key = 'log:' + (row.dataset.idx || i);
      if (seen[key]) return;
      seen[key] = true;
      index.push({
        key,
        title: title.length > 140 ? title.slice(0, 137) + '…' : title,
        kind: 'log',
        tab: 'tools',
        tabTitle: tabLabel('tools'),
        searchText: searchableText(row),
        aliases: [],
        target: row
      });
    });
  }

  // 5. Index setting rows (.prot-row, .oled-row, .cfg-f, .pv-row).
  function indexSettings(seen) {
    const settingSelectors = ['.prot-row', '.oled-row', '.cfg-f', '.pv-row', '.ss-level-row'];
    document.querySelectorAll(settingSelectors.join(',')).forEach(row => {
      if (isExcluded(row) || isControlDisabled(row)) return;
      const tab = tabFor(row);
      if (!tab || !tabAvailable(tab)) return;

      let title = '';
      const aliases = [];
      const oledAttr = row.querySelector('[data-oled]');
      const oledKey = oledAttr ? 'oled:' + oledAttr.getAttribute('data-oled') : null;

      // Handle rendered OLED Care protection row
      const oledName = row.querySelector('.oled-name');
      if (oledName) {
        const sub = row.querySelector('.oled-sub');
        const subText = sub ? sub.textContent.trim() : '';
        const base = oledName.firstChild ? oledName.firstChild.textContent.trim() : oledName.textContent.trim();
        title = subText ? `${base} (${subText})` : base;
        if (subText) aliases.push(subText.toLowerCase());
      } else {
        const titleEl = row.querySelector('.prot-title, .lbl, .n, label');
        if (titleEl) {
          const trans = titleEl.querySelector('[data-t]');
          // Without the grey detail beside it, such as a service's units, which
          // can run past the length a title may have.
          const named = (trans || titleEl).cloneNode(true);
          named.querySelectorAll('.prot-sub').forEach(sub => sub.remove());
          title = named.textContent.replace(/\s+/g, ' ').replace(/[\s\u00b7]+$/, '').trim();
        }
      }

      if (!title || title.length > 80) return;
      const key = oledKey || ('set:' + (row.id || (tab + ':' + title.toLowerCase())));
      const existing = index.find(item => item.key === key);
      const target = row.querySelector('button, input, select') || row;

      if (existing) {
        existing.target = target;
        existing.detail = row.closest('details');
        existing.searchText = searchableText(row);
        return;
      }
      if (seen[key]) return;
      seen[key] = true;

      index.push({
        key,
        title,
        kind: 'setting',
        tab,
        tabTitle: tabLabel(tab),
        searchText: searchableText(row),
        aliases,
        target,
        detail: row.closest('details')
      });
    });
  }

  // 6. Index discrete interactive controls (buttons, inputs, selects).
  function indexControls(seen) {
    const controlSelectors = [
      '.set button[id]', '.set select[id]', '.set input[id]',
      '#ss-toggle', '#serverpane button[id]', '#toolspane .tools-toolbar button[id]'
    ];
    document.querySelectorAll(controlSelectors.join(',')).forEach(el => {
      if (isExcluded(el) || isControlDisabled(el)) return;
      const tab = tabFor(el);
      if (!tab || !tabAvailable(tab)) return;

      const title = textFor(el);
      if (!title || title.length > 60 || title.length < 2) return;

      const parentSet = el.closest('.set');
      const groupLbl = parentSet ? parentSet.querySelector('.lbl') : null;
      const groupText = groupLbl ? textFor(groupLbl) : '';

      const key = 'act:' + (el.id || (tab + ':' + title.toLowerCase()));
      if (seen[key]) return;
      seen[key] = true;

      const aliases = [];
      const lower = title.toLowerCase();
      if (el.id === 'btn_ss' || lower.includes('screensaver')) aliases.push('screensaver', 'screensavers', 'screen saver');
      if (el.id === 'btn-reboot' || lower.includes('reboot')) aliases.push('reboot', 'restart', 'reset');
      if (el.id === 'btn-off' || lower.includes('turn off')) aliases.push('power off', 'standby', 'off');
      if (lower.includes('volume') || lower.includes('sound') || lower.includes('mute')) aliases.push('audio', 'speaker', 'loudness', 'quiet');
      if (lower.includes('screen') || lower.includes('display')) aliases.push('tv', 'monitor', 'panel');
      if (lower.includes('picture') || lower.includes('image')) aliases.push('video', 'visual', 'calibration');
      if (lower.includes('input') || lower.includes('source') || lower.includes('hdmi')) aliases.push('connection', 'device', 'console');
      if (lower.includes('play') || lower.includes('pause') || lower.includes('rewind') || lower.includes('forward')) aliases.push('media', 'player', 'transport');
      if (lower.includes('sleep') || lower.includes('timer')) aliases.push('idle', 'standby', 'schedule');
      if (lower.includes('brightness') || lower.includes('energy')) aliases.push('power saving', 'eco', 'dim');

      index.push({
        key,
        title,
        kind: 'action',
        tab,
        tabTitle: tabLabel(tab),
        searchText: title + ' ' + groupText,
        aliases,
        target: el,
        detail: el.closest('details')
      });
    });
  }

  function buildIndex() {
    index = [];
    const seen = {};
    indexTabs(seen);
    indexCurated(seen);
    indexSections(seen);
    indexLogLines(seen);
    indexSettings(seen);
    indexControls(seen);
    indexPreferences(seen);
  }

  // 7. The sidebar's Preferences: this browser's own choices, on no tab.
  const PREF_ALIASES = {
    'server.theme.title': ['dark mode', 'light mode', 'appearance', 'colours', 'colors'],
    'server.sidebar.title': ['menu', 'navigation', 'hide sidebar'],
    'server.language.title': ['translation', 'locale'],
    'server.glow.title': ['glow', 'ambient', 'ambilight', 'background light', 'colour from the tv', 'color from the tv']
  };
  function indexPreferences(seen) {
    document.querySelectorAll('#nav-pref .nav-pref-grp').forEach(grp => {
      if (grp.hidden || getComputedStyle(grp).display === 'none') return;
      const lbl = grp.querySelector('.nav-pref-lbl');
      const target = grp.querySelector('button, select');
      if (!lbl || !target) return;
      const id = lbl.getAttribute('data-t') || lbl.textContent;
      const key = 'pref:' + id;
      if (seen[key]) return;
      seen[key] = true;
      index.push({
        key,
        title: lbl.textContent.replace(/\s+/g, ' ').trim(),
        kind: 'setting',
        tab: null,
        tabTitle: t('nav.pref', 'Preferences'),
        searchText: grp.textContent.replace(/\s+/g, ' ').trim(),
        aliases: PREF_ALIASES[id] || [],
        target,
        detail: q('nav-pref')
      });
    });
  }

  // Scoring function with low cyclomatic complexity: flat score levels per match tier.
  function scoreItem(item, queryForms) {
    const title = (item.title || '').toLowerCase();
    const corpus = (item.searchText || '').toLowerCase();
    const aliases = item.aliases || [];
    let best = 0;

    function scoreTerm(q) {
      if (title === q) return 500;
      if (aliases.includes(q)) return 450;
      if (title.startsWith(q)) return 350;
      if (new RegExp('\\b' + escapeRegExp(q)).test(title)) return 300;
      if (title.includes(q)) return 200;
      if (aliases.some(a => a.includes(q) || q.includes(a))) return 150;
      if (corpus.includes(q)) return 100;
      if (q.length >= 5 && fuzzyMatch(q, corpus)) return 50;
      return 0;
    }

    for (let i = 0; i < queryForms.length; i++) {
      const q = queryForms[i];
      const penalty = i * 15;
      let score = scoreTerm(q);

      if (score > 0) {
        if (item.kind === 'tab' && score >= 300) score += 20;
        score -= penalty;
        if (score > best) best = score;
      }
    }

    // A phrase match wins above, but also allow natural searches such as
    // "oled panel" or "system log settings" to match each meaningful word.
    const tokens = queryForms.tokens || [];
    if (tokens.length > 1) {
      const tokenScores = tokens.map(scoreTerm);
      if (tokenScores.every(score => score > 0)) {
        const combined = tokenScores.reduce((sum, score) => sum + Math.min(score, 200), 0);
        best = Math.max(best, Math.min(430, combined + 40));
      }
    }
    return best;
  }

  function openItem(item) {
    if (!item) return;
    if (item.tab && typeof showTab === 'function') showTab(item.tab);
    // One that opens a dialog rather than pointing at a row.
    if (item.run) { closeSearch(false); item.run(); return; }
    if (item.detail) item.detail.open = true;
    // A preference is in the sidebar, which on a phone slides in.
    if (item.target && item.target.closest && item.target.closest('.sidenav') && typeof openNav === 'function') openNav();
    const homeSub = item.target && item.target.closest ? item.target.closest('[data-home-sub]') : null;
    if (homeSub && typeof setHomeSubView === 'function') setHomeSubView(homeSub.getAttribute('data-home-sub'));
    const iptvSub = item.target && item.target.closest ? item.target.closest('[data-iptv-sub]') : null;
    if (iptvSub && typeof setIptvSubView === 'function') setIptvSubView(iptvSub.getAttribute('data-iptv-sub'));
    const appsSub = item.target && item.target.closest ? item.target.closest('[data-apps-sub]') : null;
    if (appsSub && typeof setAppsSubView === 'function') setAppsSubView(appsSub.getAttribute('data-apps-sub'));
    const inputsSub = item.target && item.target.closest ? item.target.closest('[data-inputs-top-panel]') : null;
    if (inputsSub) setInputsTopView(inputsSub.getAttribute('data-inputs-top-panel'));
    const metricsSub = item.target && item.target.closest ? item.target.closest('[data-metrics-sub]') : null;
    if (metricsSub && typeof setMetricsSubView === 'function') setMetricsSubView(metricsSub.getAttribute('data-metrics-sub'));
    const serverSub = item.target && item.target.closest ? item.target.closest('[data-server-sub]') : null;
    if (serverSub && typeof setServerSubView === 'function') setServerSubView(serverSub.getAttribute('data-server-sub'));
    const advSub = item.target && item.target.closest ? item.target.closest('[data-adv-sub]') : null;
    if (advSub && typeof setAdvSubView === 'function') setAdvSubView(advSub.getAttribute('data-adv-sub'));
    const picSub = item.target && item.target.closest ? item.target.closest('[data-pic-sub]') : null;
    if (picSub && typeof setPicSubView === 'function') setPicSubView(picSub.getAttribute('data-pic-sub'));
    const toolsSub = item.target && item.target.closest ? item.target.closest('[data-tools-sub]') : null;
    if (toolsSub && typeof setToolsSubView === 'function') setToolsSubView(toolsSub.getAttribute('data-tools-sub'));
    // The Home Assistant tab's forms, folded until they are asked for.
    ['ha-api-section', 'mqtt-section', 'mqtt-gets'].forEach(id => {
      if (item.target && item.target.closest && item.target.closest('#' + id)) haReveal(id);
    });
    if (item.target && item.target !== document.body) {
      if (!item.target.hasAttribute('tabindex') && !/^(BUTTON|INPUT|SELECT|SUMMARY|A)$/.test(item.target.tagName)) {
        item.target.setAttribute('tabindex', '-1');
      }
      // A section a tab draws once its data has loaded is waited for, up to 6 s.
      const shownBy = Date.now() + 6000;
      setTimeout(function reveal() {
        if (item.target.closest('[hidden]') && Date.now() < shownBy) return setTimeout(reveal, 150);
        item.target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        if (typeof item.target.focus === 'function') item.target.focus();
        item.target.classList.remove('search-highlight');
        void item.target.offsetWidth;
        item.target.classList.add('search-highlight');
        setTimeout(() => item.target.classList.remove('search-highlight'), 2400);
      }, 50);
    }
    closeSearch(false);
  }

  function toggleFavorite(item) {
    favorites = favorites.includes(item.key) ? favorites.filter(key => key !== item.key) : [item.key].concat(favorites).slice(0, 12);
    saveList(FAVORITES_KEY, favorites);
    renderResults(input.value);
    renderShortcuts();
  }

  function resultRow(item) {
    const row = document.createElement('div');
    row.className = 'search-result-row';
    row.dataset.kind = item.kind || 'result';
    row.setAttribute('role', 'group');

    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'search-result';

    const title = document.createElement('span');
    title.className = 'search-result-title';
    title.textContent = item.title;

    const kind = document.createElement('small');
    kind.className = 'search-result-kind';
    kind.textContent = kindLabel(item.kind);

    const section = document.createElement('small');
    section.className = 'search-result-section';
    section.textContent = item.tabTitle;
    section.setAttribute('aria-label', t('search.category', 'Category: {category}', { category: item.tabTitle }));

    go.appendChild(title);
    go.appendChild(kind);
    go.appendChild(section);
    go.addEventListener('click', () => openItem(item));

    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'search-pin' + (favorites.includes(item.key) ? ' on' : '');
    pin.textContent = favorites.includes(item.key) ? '★' : '☆';
    pin.setAttribute('aria-label', favorites.includes(item.key) ? t('search.unpin', 'Remove shortcut') : t('search.pin', 'Pin shortcut'));
    pin.setAttribute('aria-pressed', String(favorites.includes(item.key)));
    pin.addEventListener('click', () => toggleFavorite(item));

    row.appendChild(go);
    row.appendChild(pin);
    return row;
  }

  function renderResults(query) {
    buildIndex();
    const raw = (query || '').trim();
    results.textContent = '';
    if (!raw) {
      results.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      if (clear) clear.hidden = true;
      return;
    }

    const queryForms = normalizeQuery(raw);
    queryForms.tokens = raw.split(/\s+/).filter(Boolean).flatMap(normalizeQuery);
    const matches = index.map((item, order) => {
      const score = scoreItem(item, queryForms);
      return { item, score, order };
    }).filter(match => match.score > 0)
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .slice(0, 15)
      .map(match => match.item);

    const count = document.createElement('div');
    count.className = 'search-result-count';
    count.setAttribute('role', 'status');
    count.textContent = matches.length ? t('search.count', '{n} results', { n: matches.length }) : '';
    results.appendChild(count);

    if (!matches.length) {
      const empty = document.createElement('div');
      empty.className = 'tools-term-empty';
      empty.textContent = t('search.empty', 'No matches. Try port, brightness, MQTT, or network.');
      results.appendChild(empty);
    } else {
      matches.forEach(item => results.appendChild(resultRow(item)));
    }

    results.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (clear) clear.hidden = false;
  }

  function renderShortcuts() {
    const host = q('nav-shortcuts');
    if (!host) return;
    buildIndex();
    host.textContent = '';
    const rows = favorites.map(key => index.find(item => item.key === key)).filter(Boolean);
    if (!rows.length) return;

    const title = document.createElement('div');
    title.className = 'nav-shortcuts-title';
    title.textContent = t('search.pinned', 'Pinned');
    host.appendChild(title);

    rows.forEach(item => {
      const row = document.createElement('div');
      row.className = 'nav-shortcut-row';

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'nav-shortcut';
      button.textContent = item.title;
      button.title = item.title;
      button.addEventListener('click', () => openItem(item));

      const unpin = document.createElement('button');
      unpin.type = 'button';
      unpin.className = 'nav-shortcut-pin on';
      unpin.textContent = '★';
      unpin.title = t('search.unpin', 'Remove shortcut');
      unpin.setAttribute('aria-label', t('search.unpin', 'Remove shortcut'));
      unpin.addEventListener('click', event => {
        event.stopPropagation();
        toggleFavorite(item);
      });

      row.appendChild(button);
      row.appendChild(unpin);
      host.appendChild(row);
    });
  }

  function openSearch() {
    lastFocus = document.activeElement;
    if (backdrop) backdrop.hidden = false;
    if (typeof closeNav === 'function') closeNav();
    input.focus();
    input.select();
    if (input.value.trim()) renderResults(input.value);
  }

  function closeSearch(restoreFocus) {
    results.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    if (backdrop) backdrop.hidden = true;
    if (restoreFocus !== false && lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    lastFocus = null;
  }

  function dialogFocusables() {
    return Array.from(document.querySelectorAll('#global-search input, #global-search button, #global-search [tabindex]:not([tabindex="-1"])'))
      .filter(el => !el.hidden && !el.disabled && el.offsetParent !== null);
  }

  function openFirstResult() {
    const first = results.querySelector('.search-result');
    if (first) first.click();
  }

  function clearSearch() {
    input.value = '';
    renderResults('');
    input.focus();
  }

  input.addEventListener('input', () => renderResults(input.value));
  input.addEventListener('focus', () => { if (input.value.trim()) renderResults(input.value); });
  input.addEventListener('keydown', event => {
    const rows = Array.from(results.querySelectorAll('.search-result'));
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') && rows.length) {
      event.preventDefault();
      rows[event.key === 'ArrowDown' || event.key === 'Home' ? 0 : rows.length - 1].focus();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      openFirstResult();
    } else if (event.key === 'Escape') closeSearch();
  });

  results.addEventListener('keydown', event => {
    const rows = Array.from(results.querySelectorAll('.search-result'));
    const i = rows.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : i + (event.key === 'ArrowDown' ? 1 : -1);
      rows[Math.max(0, Math.min(rows.length - 1, next))].focus();
    } else if (event.key === 'Escape') {
      closeSearch();
    }
  });

  if (backdrop) backdrop.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const focusables = dialogFocusables();
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  if (clear) clear.addEventListener('click', clearSearch);
  if (opener) opener.addEventListener('click', openSearch);
  if (backdrop) backdrop.addEventListener('click', event => { if (event.target === backdrop) closeSearch(); });
  document.addEventListener('keydown', event => {
    if ((event.key === '/' || (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey))) &&
        !/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) && !event.target.isContentEditable) {
      event.preventDefault();
      openSearch();
    }
  });

  renderShortcuts();
})();
