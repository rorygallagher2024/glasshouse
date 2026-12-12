// The tabs: a sidebar on a wide screen, a drawer on a narrow one.

/*
 * Tabs. The privacy and MQTT panels load on demand - privacy costs several Luna
 * calls, and two of those start the service they ask - so neither is fetched
 * until its tab is actually shown.
 */
const TABS = {
  control:     'tab-control',
  metrics:     'tab-metrics',
  apps:        'appspane',
  home:        'homepane',
  iptv:        'iptvpane',
  inputs:      'inputspane',
  remote:      'remotepane',
  ambient:     'ambientpane',
  oledcare:    'oledpane',
  game:        'gamepane',
  picture:     'picpane',
  audio:       'audiopane',
  screensaver: 'sspane',
  privacy:     'privpane',
  advanced:    'advpane',
  mqtt:        'mqttpane',
  server:      'serverpane',
  tools:       'toolspane'
};
// Each tab's page on the docs site, for Help.
const DOCS = 'https://rorygallagher2024.github.io/glasshouse/';
const TAB_DOCS = {
  control: 'dashboard/control/', metrics: 'dashboard/metrics/', apps: 'dashboard/apps/', home: 'dashboard/home/',
  iptv: 'dashboard/iptv/', inputs: 'dashboard/inputs/', remote: 'dashboard/remote/',
  ambient: 'dashboard/ambient-light/',
  oledcare: 'dashboard/oled-care/', game: 'dashboard/game/', picture: 'dashboard/picture/', audio: 'dashboard/audio/',
  screensaver: 'dashboard/screen-savers/', privacy: 'dashboard/privacy/', advanced: 'dashboard/advanced/',
  mqtt: 'HOME-ASSISTANT/', server: 'dashboard/server/', tools: 'dashboard/tools/'
};
let activeTab = null;

const TAB_SCRIPTS = {
  metrics: 'system history perf storage hdmi sysinfo',
  apps: 'apps install',
  home: 'apps install ha-picker home community screensavers',
  iptv: 'apps install ha-picker home community screensavers iptv tvchannels',
  inputs: 'apps install ha-picker home community screensavers inputs',
  remote: 'apps install havoice',
  oledcare: 'oled',
  game: 'game',
  picture: 'picture',
  audio: 'audio',
  screensaver: 'ha-picker home community screensavers',
  privacy: 'privacy',
  advanced: 'history screentime servicemenu',
  mqtt: 'ha-picker mqtt habar havoice',
  server: 'ssh',
  tools: 'tools',
};
const tabScripts = new Map();

function loadTabScript(name) {
  if (tabScripts.has(name)) return tabScripts.get(name);
  const loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    // Keep each tab's dependencies in order, with their downloads in parallel.
    script.async = false;
    script.src = dashboardScripts[name];
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error(name));
    };
    document.head.appendChild(script);
  }).catch(err => {
    tabScripts.delete(name);
    throw err;
  });
  tabScripts.set(name, loading);
  return loading;
}

let tabRequest = 0;


/*
 * The Android app puts the menu button in its own top bar, beside its back
 * button, and the page's menu bar hides. The app names itself in the user
 * agent and passes a bridge with navState; an older app has the bridge without
 * navState, and keeps the page's own bar.
 */
const appBridge = /Glasshouse-Android\//.test(navigator.userAgent) && window.GlasshouseApp &&
  typeof window.GlasshouseApp.navState === 'function' ? window.GlasshouseApp : null;
if (appBridge) document.documentElement.classList.add('in-app');

/*
 * Tells the app whether the tabs are a drawer here, the tab's name, and
 * whether the drawer is open; and, where its bridge has tabState, which tab
 * is on screen, by its key rather than its translated name: on Control the
 * phone's volume keys step the TV's volume.
 */
function reportNav() {
  if (!appBridge) return;
  const cur = q('nav-current');
  const nav = q('sidenav');
  appBridge.navState(navIsDrawer(), cur ? cur.textContent : '', !!nav && nav.classList.contains('open'));
  if (typeof appBridge.tabState === 'function') appBridge.tabState(activeTab || '');
}
// null until the first telemetry says either way.
let isOledSet = null;
let ambientAvailable = null;

async function showTab(name) {
  const request = ++tabRequest;
  clearErr();
  // The tab was System for a while, and links and remembered tabs still say so.
  if (name === 'system') name = 'metrics';
  // Service menu moved under System; deep links and remembered tabs follow.
  if (name === 'servicemenu') name = 'advanced';
  if (!Object.prototype.hasOwnProperty.call(TABS, name) || remoteView) name = 'control';
  /*
   * The panel is about the OLED panel, so an LCD set has no tab for it - but a
   * deep link or a remembered choice can still ask for it.
   *
   * Only turned away once the set has actually said it has no panel. The tab
   * button starts hidden and is revealed by the first telemetry, which lands
   * after a deep link is handled, so reading the button here would bounce
   * /?tab=oledcare off an OLED set every time.
   */
  if (name === 'oledcare' && isOledSet === false) name = 'control';
  if (name === 'home' && homeAvailable === false) name = 'control';
  if (name === 'iptv' && iptvAvailable === false) name = 'control';
  if (name === 'ambient' && ambientAvailable === false) name = 'control';
  if (TAB_SCRIPTS[name]) {
    try {
      const scripts = TAB_SCRIPTS[name].split(' ');
      // These panels register with the picker as their scripts run.
      if (scripts.includes('ha-picker')) await loadTabScript('ha-picker');
      if (request !== tabRequest) return false;
      await Promise.all(scripts.map(loadTabScript));
    } catch (e) {
      if (request === tabRequest) showErr(t('common.unreachable', 'Can’t reach the TV'));
      return false;
    }
    // A later selection wins, even if this tab's scripts finished last.
    if (request !== tabRequest) return false;
    if ((name === 'home' && homeAvailable === false) ||
        (name === 'iptv' && iptvAvailable === false) ||
        (name === 'oledcare' && isOledSet === false)) return showTab('control');
  }
  activeTab = name;
  for (const [key, id] of Object.entries(TABS)) {
    const el = q(id);
    if (el) el.hidden = key !== name;
  }
  document.querySelectorAll('#tabs button').forEach(b => {
    const isSel = b.dataset.tab === name;
    b.setAttribute('aria-selected', String(isSel));
    b.tabIndex = isSel ? 0 : -1;
  });
  showNavCurrent();
  const help = q('nav-help');
  if (help) help.href = DOCS + (TAB_DOCS[name] || 'dashboard/');
  closeNav();
  // The remote view leaves the full dashboard's remembered tab as it was.
  if (!remoteView) { try { localStorage.setItem('tab', name); } catch (e) { /* private window */ } }
  relayout(false);   // the panel just became measurable
  if (typeof cfgPollStatus === 'function') cfgPollStatus(name === 'mqtt');
  if (name === 'metrics') loadHdmiOnce();
  if (typeof watchPolling === 'function') watchPolling(name === 'metrics');
  if (typeof cpuPanelOpen === 'function') {
    if (cpuPanelOpen()) { loadProcesses(); startCpuPolling(); }
    else stopCpuPolling();
    if (typeof perfViewChanged === 'function') perfViewChanged();
    if (typeof storageViewChanged === 'function') storageViewChanged();
    if (typeof hdmiViewChanged === 'function') hdmiViewChanged();
  }
  if (name === 'apps') { loadApps(); loadCatalog(false); pollInstall(); loadRestoredApps(); }
  if (name === 'remote') { loadApps(); loadRemotePointer(); }
  if (name === 'inputs') loadInputs();
  if (name === 'server') checkOnOpen();
  if (name === 'server') loadTvApp();
  if (name === 'server') loadSsh();
  if (name === 'oledcare') loadOledCare();
  if (name === 'home') loadHome();
  if (name === 'iptv') loadIptvTab();
  if (name === 'control') loadControlBluetooth();
  if (name === 'audio') loadAudio();
  else if (typeof audioPolling === 'function') audioPolling(false);
  soundbarViewChanged();
  if (name === 'picture') loadPicture();
  if (typeof picturePolling === 'function') picturePolling(name === 'picture');
  if (typeof gamePolling === 'function') gamePolling(name === 'game');
  if (name === 'advanced') { loadAdvSettings(); loadUpdate(); loadScreenTime(); loadServiceMenu(); }
  if (name === 'screensaver') loadScreensavers();
  if (name === 'privacy') loadPrivacy();
  if (name === 'mqtt') loadSettings();
  // Opened at the newest line, wherever it was left scrolled.
  if (name === 'tools') { toolsAutoScroll = true; loadLogs(); scheduleToolsPoll(); loadLogForwarding(); }
  else if (typeof scheduleToolsPoll === 'function') { scheduleToolsPoll(); }
  return true;
}

document.querySelectorAll('#tabs button').forEach(b =>
  b.addEventListener('click', () => showTab(b.dataset.tab)));
const tabsNav = q('tabs');
if (tabsNav) {
  tabsNav.addEventListener('keydown', e => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) === -1) return;
    const tabs = Array.from(tabsNav.querySelectorAll('button:not([hidden])'));
    const idx = tabs.indexOf(document.activeElement);
    if (idx === -1) return;
    let nextIdx = idx;
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    e.preventDefault();
    tabs[nextIdx].focus();
    // Only moves focus while the drawer is open: choosing closes it.
    if (!navIsDrawer()) showTab(tabs[nextIdx].dataset.tab);
  });
}
// Reveals the Game tab on TVs with LG's Game Optimizer, and Home where Glasshouse Home is offered.
function loadTabAvailability() {
  fetch(api('/api/game'), { cache: 'no-store' })
    .then(r => r.json()).then(d => {
      if (q('tab-btn-game')) q('tab-btn-game').hidden = !d.available;
    }).catch(() => {});
  checkPictureTab();
  loadHomeAvailable();
  loadRemoteAvailable();
}

// The menu bar names the tab on show, in the page's language: the strings are
// put in at DOMContentLoaded, after the first showTab.
function showNavCurrent() {
  const sel = document.querySelector('#tabs button[aria-selected="true"] span');
  const cur = q('nav-current');
  if (sel && cur) cur.textContent = sel.textContent;
  reportNav();
}
document.addEventListener('DOMContentLoaded', showNavCurrent);

function navIsDrawer() {
  // In the app the bar is always hidden, so the bar's own rules are asked directly.
  if (appBridge) {
    return matchMedia('(max-width:1023px)').matches || document.documentElement.classList.contains('nav-hidden');
  }
  const bar = document.querySelector('.nav-bar');
  return !!bar && getComputedStyle(bar).display !== 'none';
}

function openNav() {
  const nav = q('sidenav');
  if (!nav || !navIsDrawer()) return;
  // The remote's modal sits above the menu, and the Android app's menu button
  // stays in reach while it shows: it is closed rather than left covering it.
  if (document.documentElement.classList.contains('remote-open')) closeRemote();
  nav.classList.add('open');
  q('nav-backdrop').hidden = false;
  q('nav-toggle').setAttribute('aria-expanded', 'true');
  document.body.classList.add('nav-open');
  const sel = nav.querySelector('button[aria-selected="true"]') || nav.querySelector('.tabs button:not([hidden])');
  if (sel) sel.focus();
  reportNav();
}

function closeNav() {
  const nav = q('sidenav');
  if (!nav || !nav.classList.contains('open')) return;
  nav.classList.remove('open');
  q('nav-backdrop').hidden = true;
  q('nav-toggle').setAttribute('aria-expanded', 'false');
  document.body.classList.remove('nav-open');
  q('nav-toggle').focus();
  reportNav();
}

// Whether a wide screen lists the tabs down the left, kept per browser.
function setSidebar(mode) {
  const hide = mode === 'hide';
  closeNav();
  document.documentElement.classList.toggle('nav-hidden', hide);
  try { localStorage.setItem('sidebar', hide ? 'hide' : 'show'); } catch (e) { /* private window */ }
  document.querySelectorAll('[data-sidebar-set]').forEach(b => {
    const on = b.dataset.sidebarSet === (hide ? 'hide' : 'show');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  reportNav();
}
document.querySelectorAll('[data-sidebar-set]').forEach(b =>
  b.addEventListener('click', () => setSidebar(b.dataset.sidebarSet)));
(function initSidebar() {
  let stored = null;
  try { stored = localStorage.getItem('sidebar'); } catch (e) { /* private window */ }
  setSidebar(stored === 'hide' ? 'hide' : 'show');
})();

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeNav(); });
// Widened past the drawer while it was open: the sidebar is simply there.
window.addEventListener('resize', () => { if (!navIsDrawer()) closeNav(); reportNav(); });

// null until the server says; false on a TV Glasshouse Home is not offered on.
let homeAvailable = null;
let iptvAvailable = null;

async function homeGet(path) {
  const r = await (await fetch(api(path))).json();
  if (!r || r.ok === false) throw new Error((r && r.error) || t('common.unknownError', 'unknown error'));
  return r;
}

// The tab, as Game's, only where the server offers Glasshouse Home.
function setHomeAvailable(st) {
  homeAvailable = st.available !== false;
  iptvAvailable = st.available !== false && (!st.supported || !!st.supported.ok || !!st.enabled);
  homeLauncherActive = !!(st.enabled || (st.bar && st.bar.enabled));
  if (q('tab-btn-home')) q('tab-btn-home').hidden = !homeAvailable;
  if (q('tab-btn-iptv')) q('tab-btn-iptv').hidden = !iptvAvailable;
  if (typeof renderInputs === 'function') renderInputs();
  if (!homeAvailable && activeTab === 'home') showTab('control');
  if (!iptvAvailable && activeTab === 'iptv') showTab('control');
}

async function loadHomeAvailable() {
  try { setHomeAvailable(await homeGet('/api/home')); } catch (e) {}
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

let remoteAvailable = null;
async function loadRemoteAvailable() {
  try {
    const r = await fetch(api('/api/remote/available'), { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    if (!d.ok || typeof d.available !== 'boolean') return;
    remoteAvailable = d.available;
    showRemoteTab();
  } catch (e) { console.error('loadRemoteAvailable failed:', e); }
}

function showRemoteTab() {
  const has = typeof appsData !== 'undefined' && appsData ? !!(appsData.quickAccess || appsData.remoteKeys) : remoteAvailable;
  const btn = q('tab-btn-remote');
  if (btn) btn.hidden = !has;
  if (has === false && activeTab === 'remote') showTab('control');
}

let homeLauncherActive = false;
