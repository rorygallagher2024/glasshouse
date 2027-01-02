// The MQTT and Home Assistant settings.

// ---- MQTT & Home Assistant settings ----
let cfgPasswordSet = false;
let cfgTls = false;
let cfgVerify = false;
let cfgHaEnabled = false;
let cfgHaUrl = '';
let cfgHaTokenSet = false;
let cfgHaWritable = true;
let cfgHaVerify = true;
let cfgHaSavedVerify = true;

function toggleMqtt() { showTab(activeTab === 'mqtt' ? 'control' : 'mqtt'); }

function cfgToggle(id) {
  if (id === 'cfg-tls') {
    cfgTls = !cfgTls;
    cfgSyncTls();
    renderCfgStatus(cfgLastStatus);
    return;
  }
  if (id === 'cfg-verify') {
    if (!cfgTls) return;
    cfgVerify = !cfgVerify;
    cfgSyncTls();
    renderCfgStatus(cfgLastStatus);
    return;
  }
  q(id).classList.toggle('on');
  if (id === 'cfg-enabled') {
    cfgSyncEnabled();
    renderCfgStatus(cfgLastStatus);
  }
}

// The switch is part of the form, so it means nothing until the save restarts
// the server. Saying so beats a switch that looks like it has already acted.
function cfgSyncEnabled() {
  const btn = q('cfg-enabled');
  const on = btn.classList.contains('on');
  // The 'on' class is the switch's state, kept through the pill's restyling.
  btn.className = 'pill pill-toggle ' + (on ? 'good on' : 'idle');
  btn.textContent = on ? t('common.on', 'On') : t('common.off', 'Off');
  renderMqttUseNote();
}

// What the TV is doing now, and that a switch moved since is not saved.
function renderMqttUseNote() {
  const on = q('cfg-enabled').classList.contains('on');
  let text;
  if (on !== cfgMqttSaved.enabled && !mqttConnecting) {
    text = on ? t('mqtt.use.onUnsaved', 'Not saved yet. To switch it on, save at the bottom of this tab.')
      : t('mqtt.use.offUnsaved', 'Not saved yet. To switch it off, save at the bottom of this tab.');
  } else if (!on) text = t('mqtt.use.off', 'Home Assistant does not see the TV. Nothing else is affected.');
  else if (cfgLastStatus && cfgLastStatus.state === 'connected') text = t('mqtt.use.on', 'The TV is connected to the MQTT broker.');
  else text = t('mqtt.use.waiting', 'Waiting for the MQTT broker.');
  q('cfg-enabled-note').textContent = text;
}

// Certificate verification is meaningless without TLS, so it follows it.
function cfgSyncTls() {
  const tlsOn = !!cfgTls;
  const verOn = !!cfgVerify;
  updateToggle('cfg-tls', {
    cls: tlsOn ? 'good' : 'idle',
    label: tlsOn ? t('common.on', 'On') : t('common.off', 'Off'),
    on: tlsOn
  });
  updateToggle('cfg-verify', {
    cls: tlsOn && verOn ? 'good' : 'idle',
    label: verOn ? t('common.on', 'On') : t('common.off', 'Off'),
    on: verOn,
    disabled: !tlsOn
  });
}

const CFG_STATE = {
  connected:  { pill: 'good', label: t('mqtt.state.connected', 'Connected') },
  connecting: { pill: 'warn', label: t('mqtt.state.connecting', 'Connecting') },
  error:      { pill: 'bad',  label: t('mqtt.state.error', 'Error') },
  disabled:   { pill: 'idle', label: t('common.off', 'Off') }
};

function cfgAge(ms) {
  if (ms == null) return t('mqtt.age.never', 'not yet');
  const s = Math.round(ms / 1000);
  if (s < 5) return t('mqtt.age.now', 'just now');
  if (s < 60) return t('mqtt.age.seconds', '{n}s ago', { n: s });
  if (s < 3600) return t('mqtt.age.minutes', '{n}m ago', { n: Math.round(s / 60) });
  return t('mqtt.age.hours', '{n}h ago', { n: Math.round(s / 3600) });
}

let cfgLastStatus = null;
let cfgLastPublishMs = null;
let cfgDevice = null;

function triggerMqttPacket(id) {
  const el = q(id);
  if (!el) return;
  el.classList.remove('pulse');
  void el.offsetWidth;
  el.classList.add('pulse');
  el.addEventListener('animationend', () => { el.classList.remove('pulse'); }, { once: true });
}

function connectionProblem(detail, mqtt) {
  if (mqtt && /bad user|password|not authori[sz]ed/i.test(detail)) return t('diag.login', 'Check the username and password');
  if (!mqtt && /refused the token|\b401\b/i.test(detail)) return t('diag.token', 'Token rejected');
  if (/certificat|CERT_|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(detail)) return t('diag.cert', 'Check the certificate');
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|could not (find|reach)|refused the connection|did not answer in time/i.test(detail)) {
    return t('diag.address', 'Check the address and port');
  }
  return t('ha.testFailed', 'Connection failed');
}

function connectionDetail(id, text) {
  const el = q(id);
  if (el.textContent !== text) el.textContent = text;
  el.hidden = !text;
}

// The broker accepting a connection does not establish that Home Assistant
// has registered this TV. Check the registry only when asked.
let deviceCheck = 0;
function updateDeviceCheck() {
  const available = cfgHaWritable && cfgHaEnabled && haLastStatus && haLastStatus.state === 'connected' && haLastStatus.wsConnected &&
    cfgMqttSaved.enabled && cfgLastStatus && cfgLastStatus.state === 'connected';
  q('mqtt-check-tv').hidden = !available;
  if (!available) {
    deviceCheck++;
    q('mqtt-check-tv').disabled = false;
    connectionDetail('mqtt-check-result', '');
  }
}

async function checkMqttDevice() {
  const id = ++deviceCheck;
  const button = q('mqtt-check-tv');
  button.disabled = true;
  connectionDetail('mqtt-check-result', t('ha.status.checking', 'Checking...'));
  let result;
  try {
    const response = await fetch(api('/api/ha/check-tv'), { method: 'POST' });
    if (response.ok) result = await response.json();
  } catch (e) { /* a failed request cannot rule out a match */ }
  if (id !== deviceCheck) return;
  button.disabled = false;
  connectionDetail('mqtt-check-result', !result || !result.ok ? t('diag.unknown', 'Could not check the device list.')
    : result.found ? t('diag.found', 'Home Assistant lists this TV under MQTT.')
    : t('diag.missing', 'TV not found. Check MQTT discovery in Home Assistant.'));
}

function formatMqttLinkMetric(st, isEnabled) {
  if (!isEnabled) return { text: t('common.off', 'Off'), title: '' };
  if (st.state === 'connected') {
    let metric = t('mqtt.net.reachable', 'Reachable');
    if (st.latencyMs != null) metric += ' · ' + t('mqtt.net.latency', '{ms} ms', { ms: st.latencyMs });
    return { text: metric, title: '' };
  }
  if (st.state === 'connecting') {
    return { text: t('mqtt.state.connecting', 'Connecting'), title: '' };
  }
  if (st.state === 'error') {
    const detail = st.detail || t('mqtt.state.error', 'Error');
    return { text: connectionProblem(detail, true), title: detail };
  }
  return { text: t('common.off', 'Off'), title: '' };
}

function resolveBrokerAddress(st) {
  if (st.broker) return st.broker;
  const hostInput = q('cfg-host');
  if (!hostInput || !hostInput.value) return '';
  const port = q('cfg-port') && q('cfg-port').value;
  return hostPort(hostInput.value, port || (cfgTls ? '8883' : '1883'));
}

function updateMqttPublishPulse(st, isEnabled) {
  if (!isEnabled || st.state !== 'connected' || st.lastPublishMs == null) return;
  const isNewPub = cfgLastPublishMs === null || st.lastPublishMs < cfgLastPublishMs;
  const isRecurrent = cfgLastPublishMs > 5000 && st.lastPublishMs <= 5000;
  if (isNewPub || isRecurrent) triggerMqttPacket('mqtt-packet-pub');
  cfgLastPublishMs = st.lastPublishMs;
}

function renderMqttTvNode(isEnabled) {
  const nameEl = q('mqtt-node-tv-name');
  if (nameEl) {
    nameEl.textContent = (cfgDevice && cfgDevice.name) || 'LG webOS TV';
  }
  const dotEl = q('mqtt-dot-tv');
  if (dotEl) {
    dotEl.className = 'mqtt-dot ' + (isEnabled ? 'good' : 'idle');
  }
}

function renderMqttBrokerNode(st, isEnabled) {
  const brokerText = resolveBrokerAddress(st);
  const nameEl = q('mqtt-node-broker-name');
  if (nameEl) nameEl.textContent = t('mqtt.net.broker', 'MQTT broker');
  const subEl = q('mqtt-node-broker-sub');
  if (subEl) {
    subEl.textContent = brokerText || t('mqtt.net.noBroker', 'No broker configured');
    subEl.title = brokerText;
  }
  const nodeEl = q('mqtt-node-broker');
  if (nodeEl) {
    nodeEl.title = (isEnabled && st.state === 'error' && st.detail) ? st.detail : '';
  }
  const tlsTag = q('mqtt-node-broker-tls');
  if (tlsTag) {
    const isTls = !!(st.broker ? st.tls : cfgTls);
    tlsTag.hidden = !isTls;
  }
  const dotEl = q('mqtt-dot-broker');
  if (dotEl) {
    const pill = CFG_STATE[st.state] ? CFG_STATE[st.state].pill : 'idle';
    dotEl.className = 'mqtt-dot ' + (isEnabled ? pill : 'idle');
  }
}

function renderMqttTopology(st) {
  if (!st && !cfgLastStatus) return;
  if (st) cfgLastStatus = st;
  st = cfgLastStatus || { state: 'disabled' };

  // What is saved, not the switch: moving that changes nothing until the save.
  const isEnabled = cfgMqttSaved.enabled && !!cfgMqttSaved.host;
  const isErr = isEnabled && st.state === 'error';
  const netEl = q('mqtt-net');
  if (netEl) {
    netEl.classList.toggle('off', !isEnabled);
    netEl.classList.toggle('error', isErr);
    netEl.classList.toggle('on', isEnabled && st.state === 'connected');
  }

  renderMqttTvNode(isEnabled);

  const metric = formatMqttLinkMetric(st, isEnabled);
  const linkEl = q('mqtt-net-last-pub');
  if (linkEl) {
    linkEl.textContent = metric.text;
    linkEl.title = metric.title;
  }
  connectionDetail('mqtt-detail', isErr ? st.detail || '' : '');
  q('mqtt-facts').hidden = !isEnabled || st.state !== 'connected';
  q('mqtt-discovery-count').textContent = st.discoveryCount != null ? st.discoveryCount : t('mqtt.age.never', 'not yet');
  q('mqtt-last-publish').textContent = cfgAge(st.lastPublishMs);
  updateDeviceCheck();
  updateMqttPublishPulse(st, isEnabled);

  renderMqttBrokerNode(st, isEnabled);
  renderMqttGoal(st, isEnabled);
  renderMqttUseNote();
}

/*
 * The two cards at the top of the tab, each saying how its half stands, and
 * the line that takes the place of a half's connection fields once it works.
 * The fields come back with Change connection, or by themselves on an error.
 */
const haEditing = { ha: false, mqtt: false };

// A connection's form waits for Set up on its card, a search or a link, unless there is something saved.
const haAsked = {};
function haReveal(id) {
  haAsked[id] = true;
  q(id).hidden = false;
}

function haShowSections() {
  const mqtt = cfgMqttSaved.enabled || !!cfgMqttSaved.host;
  q('ha-api-section').hidden = !(cfgHaUrl || cfgHaTokenSet || haAsked['ha-api-section']);
  q('mqtt-section').hidden = !(mqtt || haAsked['mqtt-section']);
  // Nothing to choose until Home Assistant gets anything.
  q('mqtt-gets').hidden = !(mqtt || haAsked['mqtt-gets']);
}

function haGoTo(id) {
  haReveal(id);
  const el = q(id);
  if (el && el.scrollIntoView) el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
}

function haShowForm(which) {
  haEditing[which] = true;
  if (which === 'ha') renderHaStatus(null);
  else renderMqttTopology(cfgLastStatus);
  const first = q(which === 'ha' ? 'cfg-ha-url' : 'cfg-host');
  if (first && first.focus) first.focus();
}

function haActionSetup(need) {
  const api = need !== 'mqtt' && !(cfgHaEnabled && cfgHaUrl && cfgHaTokenSet && haLastStatus && haLastStatus.state === 'connected');
  const mqtt = need !== 'api' && !(cfgMqttSaved.enabled && cfgMqttSaved.host && cfgLastStatus && cfgLastStatus.state === 'connected');
  if (api && mqtt && !cfgHaUrl && !cfgMqttSaved.host) {
    return { id: 'ha-api-section', label: t('ha.actions.both', 'Needs API + MQTT') };
  }
  if (api) return { id: 'ha-api-section', label: cfgHaUrl ? t('ha.actions.apiCheck', 'Check API') : t('ha.actions.api', 'Set up API') };
  if (mqtt) return { id: 'mqtt-section', label: cfgMqttSaved.host ? t('ha.actions.mqttCheck', 'Check MQTT') : t('ha.actions.mqtt', 'Set up MQTT') };
  return null;
}

function haUpdateActions() {
  const list = q('ha-actions');
  if (!list || !list.querySelectorAll) return;
  list.querySelectorAll('button[data-needs]').forEach(button => {
    const setup = haActionSetup(button.dataset.needs);
    const label = button.querySelector('.ha-action-next');
    const text = setup ? setup.label : '';
    if (label.textContent !== text) label.textContent = text;
  });
}

function haOpenAction(button) {
  const setup = haActionSetup(button.dataset.needs);
  if (setup) return haGoTo(setup.id);
  const dest = button.dataset.dest;
  if (dest === 'home' || dest === 'screensaver') return showTab(dest);
  if (dest === 'remoteGuide') return window.open('https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT-REMOTE-BUTTONS/', '_blank', 'noopener');
  const target = q(dest);
  if (!target || target.closest('[hidden]')) return haGoTo(button.dataset.needs === 'api' ? 'ha-api-section' : 'mqtt-section');
  target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
}

function setGoal(prefix, dot, text, configured) {
  const path = q(prefix + '-path');
  if (path && path.className !== dot) path.className = dot;
  const needs = q(prefix + '-goal-needs');
  if (needs) needs.hidden = configured;
  haUpdateActions();
  const d = q(prefix + '-goal-dot');
  if (d) d.className = 'mqtt-dot ' + dot;
  const tx = q(prefix + '-goal-txt');
  if (tx) tx.textContent = text;
  const b = q(prefix + '-goal-btn');
  if (b) b.textContent = configured ? t('ha.goal.settings', 'Settings') : t('ha.goal.setUp', 'Set up');
}

// Saved settings, as loadSettings last read them: the switch on the page means nothing until saved.
let cfgMqttSaved = { enabled: false, host: '' };

// The doorbell camera's picture comes through the other connection, so that has to be on too.
function renderMqttCameraNote() {
  const note = q('mqtt-try-cam-note');
  if (!note) return;
  const ready = cfgHaEnabled && !!cfgHaUrl && cfgHaTokenSet;
  note.hidden = ready;
  note.textContent = ready ? '' : t('mqtt.try.camera.needsHa', 'Needs Connect to Home Assistant above, which the picture comes through.');
}

function renderMqttGoal(st, saved) {
  const state = st && st.state;
  if (!saved) setGoal('mqtt', 'idle', cfgMqttSaved.host ? t('ha.goal.off', 'Turned off') : t('ha.goal.notSet', 'Not set up'), !!cfgMqttSaved.host);
  else if (state === 'connected') setGoal('mqtt', 'good', t('mqtt.state.connected', 'Connected'), true);
  else if (state === 'error') setGoal('mqtt', 'bad', connectionProblem(st.detail, true), true);
  else setGoal('mqtt', 'warn', t('mqtt.state.connecting', 'Connecting'), true);

  const works = saved && state === 'connected' && !haEditing.mqtt;
  const done = q('mqtt-done'), form = q('mqtt-form');
  if (done) done.hidden = !works;
  if (form) form.hidden = works;
  const tryEl = q('mqtt-try');
  if (tryEl) tryEl.hidden = !works;
  renderMqttCameraNote();
  const msgEl = q('mqtt-done-msg');
  if (msgEl && works) {
    msgEl.textContent = t('mqtt.done.connected', 'In Home Assistant, look for {name} under MQTT.', {
      name: (cfgDevice && cfgDevice.name) || 'LG webOS TV'
    });
  }
}

function renderCfgStatus(st) {
  if (!st && !cfgLastStatus) return;
  if (st) cfgLastStatus = st;
  renderMqttTopology(cfgLastStatus);
}

/*
 * Only while the pane is open. Saved settings do not take effect until the
 * restart, so this is also what shows whether the new broker took.
 */
let cfgStatusTimer = null;
function cfgPollStatus(on) {
  clearInterval(cfgStatusTimer);
  cfgStatusTimer = on ? setInterval(refreshCfgStatus, 5000) : null;
}

async function refreshCfgStatus() {
  try {
    const r = await fetch(api('/api/settings'), { cache: 'no-store' });
    const j = await r.json();
    if (j.ok && j.status) renderCfgStatus(j.status);
    if (j.ok && j.homeAssistant && j.homeAssistant.status) renderHaStatus(j.homeAssistant.status);
  } catch (e) { /* a restart drops this; the next poll picks it up */ }
}

// Step 3's Connect saves the same form, so while it does, its own line says how it goes.
let mqttConnecting = false;

function cfgMsg(text, kind) {
  const el = q(mqttConnecting ? 'mqtt-connect-msg' : 'cfg-msg');
  el.textContent = sentence(text);
  el.className = 'cfg-msg' + (kind ? ' ' + kind : '');
}

// Step 3 of the broker's steps: switch the bridge on and save, as the switch and Save & restart would.
function mqttConnect() {
  const host = q('cfg-host');
  if (!host.value.trim()) {
    mqttConnecting = true;
    cfgMsg(t('mqtt.step.needHost', 'Type the broker address in step 2 first.'), 'bad');
    mqttConnecting = false;
    if (host.focus) host.focus();
    return;
  }
  q('cfg-enabled').classList.add('on');
  mqttConnecting = true;
  cfgSyncEnabled();
  saveSettings().finally(function () { mqttConnecting = false; });
}

/*
 * The Home Assistant steps: each number turns green once its step is done, and
 * step 2's link opens the token page of the address typed in step 1.
 */
function haTypedUrl() {
  const el = q('cfg-ha-url');
  const v = (el && el.value ? el.value : '').trim();
  if (!/^https?:\/\//i.test(v)) return '';
  try {
    const u = new URL(v);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return (u.origin + u.pathname).replace(/\/+$/, '');
  } catch (e) {
    return '';
  }
}

function renderHaSteps() {
  const base = haTypedUrl();
  const tok = q('cfg-ha-token');
  const s1 = q('ha-step-url');
  if (s1) s1.classList.toggle('done', !!base);
  const s2 = q('ha-step-token');
  if (s2) s2.classList.toggle('done', !!((tok && tok.value.trim()) || cfgHaTokenSet));
  const a = q('ha-token-link');
  if (a) {
    a.href = base ? new URL('profile/security', base + '/').href : '#';
    if (a.setAttribute) a.setAttribute('aria-disabled', base ? 'false' : 'true');
    a.classList.toggle('disabled', !base);
  }
  const note = q('ha-token-link-note');
  if (note) note.textContent = base ? '' : t('ha.tokenLink.needsUrl', 'Type the address in step 1 first.');
}

function haTokenLinkClick(e) {
  if (haTypedUrl()) return true;
  if (e && e.preventDefault) e.preventDefault();
  return false;
}

// With Mosquitto the broker runs on Home Assistant's own machine, so an empty
// broker address takes Home Assistant's host until one is typed.
function haHostOf(url) {
  const m = /^https?:\/\/(?:[^@\/\s]*@)?(\[[^\]]+\]|[^\/:?#\s]+)/i.exec((url || '').trim());
  return m ? m[1] : '';
}

function showBrokerHostFrom(on) {
  const how = q('cfg-host-hint'), from = q('cfg-host-from');
  if (how) how.hidden = on;
  if (from) {
    from.hidden = !on;
    from.textContent = on
      ? t('mqtt.host.fromHa', "Filled in from your Home Assistant's address. Change it if your broker is somewhere else.")
      : '';
  }
}

function prefillBrokerHost() {
  const el = q('cfg-host');
  if (!el || (el.value && !el._auto)) return;
  const urlEl = q('cfg-ha-url');
  const host = haHostOf(urlEl && urlEl.value ? urlEl.value : cfgHaUrl);
  if (el.value === host && !!el._auto === !!host) return;
  el.value = host;
  el._auto = !!host;
  showBrokerHostFrom(!!host);
  renderMqttTopology(cfgLastStatus);
}

let cfgEntities = { controls: true, oled: true, video: true, system: true, diagnostics: true,
  picture_settings: false, sound_settings: false, input_settings: false, other_settings: false, disabled: [] };
let cfgCatalogue = [];
let cfgCategories = [];

// Whether a category's toggle is on: the new settings categories start off.
function cfgCatOn(cat) {
  return cat.offByDefault ? cfgEntities[cat.id] === true : cfgEntities[cat.id] !== false;
}

function renderEntitiesUI() {
  const container = q('cfg-ents');
  if (!container || !cfgCategories.length) return;

  const disabledSet = new Set(cfgEntities.disabled || []);
  let totalActive = 0;
  const totalEntities = cfgCatalogue.length;

  let entsHtml = '';
  for (const cat of cfgCategories) {
    const catEnts = cfgCatalogue.filter(e => e.cat === cat.id);
    const count = catEnts.length;
    const catOn = cfgCatOn(cat);
    let activeInCat = 0;
    if (catOn) {
      for (const e of catEnts) {
        if (!disabledSet.has(e.id) && !disabledSet.has(e.type + '.' + e.id)) activeInCat++;
      }
    }
    totalActive += activeInCat;

    entsHtml += `
      <div class="pv-row">
        <div>
          <div class="n">${esc(cat.name)} <span class="cnt">${esc(count === 1 ? t('mqtt.entities.one', '(1 entity)') : t('mqtt.entities.count', '({n} entities)', { n: count }))}</span></div>
          <div class="d">${esc(cat.desc)}</div>
        </div>
        ${renderToggle({
          id: 'cfg-cat-' + cat.id,
          cls: catOn ? 'good' : 'idle',
          label: catOn ? t('common.on', 'On') : t('common.off', 'Off'),
          onclick: "cfgToggleCat('" + cat.id + "')"
        })}
      </div>`;
  }
  container.innerHTML = entsHtml;

  const subContainer = q('cfg-subents');
  if (subContainer) {
    let subHtml = '';
    for (const cat of cfgCategories) {
      const catEnts = cfgCatalogue.filter(e => e.cat === cat.id);
      if (!catEnts.length) continue;
      const catOn = cfgCatOn(cat);
      subHtml += `<div class="pv-g" style="margin-top:16px"><span>${esc(cat.name)}</span></div>`;
      subHtml += `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr));gap:4px 12px;margin-top:8px">`;
      for (const e of catEnts) {
        const isDis = disabledSet.has(e.id) || disabledSet.has(e.type + '.' + e.id);
        const checked = catOn && !isDis;
        subHtml += `
          <label class="cfg-ent-chk${catOn ? '' : ' dis'}">
            <input type="checkbox" id="cfg-ent-${e.id}" data-id="${esc(e.id)}" data-type="${esc(e.type)}" data-cat="${esc(cat.id)}" ${checked ? 'checked' : ''} ${catOn ? '' : 'disabled'} onchange="cfgToggleEnt(this)">
            <span class="ent-name">${esc(e.name)} <span class="ent-type">${esc(e.type)}</span></span>
          </label>`;
      }
      subHtml += `</div>`;
    }
    subContainer.innerHTML = subHtml;
  }

  const countEl = q('cfg-fine-count');
  if (countEl) countEl.textContent = t('mqtt.entities.active', '{n} of {total} active', { n: totalActive, total: totalEntities });
  renderMqttTopology(cfgLastStatus);
}

// Part of the form, like the entity categories: it applies on Save & restart.
let cfgIcons = false;

function renderCfgIcons() {
  updateToggle('cfg-icons', {
    cls: cfgIcons ? 'good' : 'idle',
    label: cfgIcons ? t('common.on', 'On') : t('common.off', 'Off')
  });
}

function cfgToggleIcons() {
  cfgIcons = !cfgIcons;
  renderCfgIcons();
}

// The media_player entity (lib/ha.js mediaPlayerConfig): part of the form too.
let cfgMediaPlayer = false;

function renderCfgMediaPlayer() {
  updateToggle('cfg-mediaplayer', {
    cls: cfgMediaPlayer ? 'good' : 'idle',
    label: cfgMediaPlayer ? t('common.on', 'On') : t('common.off', 'Off')
  });
}

function cfgToggleMediaPlayer() {
  cfgMediaPlayer = !cfgMediaPlayer;
  renderCfgMediaPlayer();
}

function cfgToggleCat(catId) {
  const cat = cfgCategories.filter(c => c.id === catId)[0] || {};
  cfgEntities[catId] = !(cat.offByDefault ? cfgEntities[catId] === true : cfgEntities[catId] !== false);
  renderEntitiesUI();
}

function cfgToggleEnt(cb) {
  const id = cb.getAttribute('data-id');
  const type = cb.getAttribute('data-type');
  const dis = new Set(cfgEntities.disabled || []);
  if (cb.checked) {
    dis.delete(id);
    dis.delete(type + '.' + id);
  } else {
    dis.add(id);
  }
  cfgEntities.disabled = Array.from(dis);
  renderEntitiesUI();
}

/*
 * Try it: Send a test publishes to the TV's own command topic through the
 * broker (/api/mqtt/try), so it arrives as one from Home Assistant would.
 * Copy automation copies one for Home Assistant, with this TV's topic prefix
 * and entity IDs in it, and shows it under the cards to copy by hand.
 */
async function mqttTry(kind) {
  const m = q('mqtt-try-msg');
  const btn = q('mqtt-try-' + kind);
  m.className = 'cfg-msg ha-try-msg';
  m.textContent = t('mqtt.try.sending', 'Sending...');
  if (btn) btn.disabled = true;
  try {
    const r = await fetch(api('/api/mqtt/try'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: kind })
    });
    const j = await r.json();
    if (!j.ok) {
      noteError(m, j.error || t('mqtt.try.failed', 'Could not send it.'));
      return;
    }
    m.className = 'cfg-msg ha-try-msg good';
    m.textContent = kind === 'ask'
      ? t('mqtt.try.sentAsk', 'Sent. Look at the TV and answer it with the remote; Home Assistant gets the answer.')
      : t('mqtt.try.sentNotify', 'Sent. Look at the TV.');
  } catch (e) {
    noteError(m, e.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// Home Assistant suggests entity IDs from the device ID, as lib/ha.js's defaultEntityId.
function mqttEntityPrefix() {
  const id = (q('cfg-devid').value || 'lg_tv').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return id ? id + '_' : '';
}

function mqttAutomationYaml(kind) {
  const pfx = (q('cfg-prefix').value || 'lgtv').trim();
  const dev = mqttEntityPrefix();
  if (kind === 'notify') {
    return [
      'alias: "Washing machine done, on the TV"',
      'triggers:',
      '  - trigger: state',
      '    entity_id: binary_sensor.washing_machine_running  # yours',
      '    to: "off"',
      'actions:',
      '  - action: mqtt.publish',
      '    data:',
      '      topic: ' + pfx + '/command/notify',
      '      payload: "The washing machine is done"'
    ].join('\n');
  }
  if (kind === 'ask') {
    return [
      'alias: "Dim the lights for the film?"',
      'triggers:',
      '  - trigger: state',
      '    entity_id: media_player.apple_tv  # yours',
      '    to: playing',
      'actions:',
      '  - action: mqtt.publish',
      '    data:',
      '      topic: ' + pfx + '/command/ask',
      '      payload: >-',
      "        {{ {'id': 'film', 'title': 'Dim the lights for the film?', 'timeout': 30} | to_json }}",
      '  - wait_for_trigger:',
      '      - trigger: state',
      '        entity_id: event.' + dev + 'question_answer',
      '    timeout: "00:00:40"',
      '  - condition: template',
      '    value_template: >-',
      "      {{ wait.trigger is not none and wait.trigger.to_state.attributes.id == 'film'",
      "         and wait.trigger.to_state.attributes.choice == 'yes' }}",
      '  - action: light.turn_on',
      '    target:',
      '      entity_id: light.living_room  # yours',
      '    data:',
      '      brightness_pct: 20'
    ].join('\n');
  }
  return [
    'alias: "Doorbell on the TV"',
    'triggers:',
    '  - trigger: state',
    '    entity_id: event.front_doorbell  # yours',
    'actions:',
    '  # yours: camera.front_doorbell in the payload',
    '  - action: mqtt.publish',
    '    data:',
    '      topic: ' + pfx + '/command/haCamera',
    '      payload: >-',
    "        {{ {'id': 'doorbell', 'title': 'Someone is at the door',",
    "            'camera': 'camera.front_doorbell',",
    "            'options': [{'id': 'unlock', 'label': 'Unlock'}, {'id': 'dismiss', 'label': 'Dismiss'}],",
    "            'focus': 1, 'timeout': 30} | to_json }}",
    '  - wait_for_trigger:',
    '      - trigger: state',
    '        entity_id: event.' + dev + 'camera_answer',
    '    timeout: "00:00:35"',
    '  - condition: template',
    '    value_template: >-',
    "      {{ wait.trigger is not none and wait.trigger.to_state.attributes.id == 'doorbell'",
    "         and wait.trigger.to_state.attributes.choice == 'unlock' }}",
    '  - action: lock.unlock',
    '    target:',
    '      entity_id: lock.front_door  # yours'
  ].join('\n');
}

function mqttCopyAutomation(kind) {
  const yaml = mqttAutomationYaml(kind);
  const pre = q('mqtt-try-yaml');
  pre.textContent = yaml;
  pre.hidden = false;
  const m = q('mqtt-try-msg');
  const said = function (ok) {
    m.className = 'cfg-msg ha-try-msg' + (ok ? ' good' : '');
    m.textContent = ok
      ? t('mqtt.try.copied', 'Copied. In Home Assistant, add an automation, choose Edit in YAML, paste it, and change the entities marked # yours to your own.')
      : t('mqtt.try.copyHand', 'Select the automation below and copy it.');
  };
  if (typeof copyToClipboard === 'function') copyToClipboard(yaml).then(function () { said(true); }, function () { said(false); });
  else said(false);
}

async function loadSettings(keepMsg) {
  // After a restart, messages go back under Save & restart.
  if (mqttConnecting) {
    mqttConnecting = false;
    const cm = q('mqtt-connect-msg');
    if (cm) cm.textContent = '';
  }
  try {
    const r = await fetch(api('/api/settings'));
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || t('mqtt.readFailed', 'Could not read settings'));
    if (j.status) renderCfgStatus(j.status);
    const m = j.mqtt, d = j.device;
    cfgDevice = d;
    haEditing.mqtt = false;
    q('cfg-host').value = m.host;
    q('cfg-host')._auto = false;
    showBrokerHostFrom(false);
    q('cfg-port').value = m.port == null ? '' : m.port;
    q('cfg-user').value = m.username;
    q('cfg-pass').value = '';
    cfgPasswordSet = m.passwordSet;
    q('cfg-pass-hint').textContent = cfgPasswordSet
      ? t('mqtt.password.set', 'A password is set. Leave blank to keep it.')
      : t('mqtt.password.plain', 'Stored on the TV in plain text.');
    q('cfg-prefix').value = m.topicPrefix;
    q('cfg-disc').value = m.discoveryPrefix;
    q('cfg-devid').value = d.id;
    // Shown in seconds; config.json keeps milliseconds.
    q('cfg-interval').value = m.telemetryIntervalMs ? Math.round(m.telemetryIntervalMs / 1000) : '';
    q('cfg-enabled').classList.toggle('on', m.enabled);
    cfgMqttSaved = { enabled: !!m.enabled, host: m.host || '' };
    cfgSyncEnabled();
    cfgIcons = !!j.iconServer;
    renderCfgIcons();
    cfgMediaPlayer = !!m.universalMediaPlayer;
    renderCfgMediaPlayer();
    cfgTls = !!m.tls;
    cfgVerify = !!m.tlsRejectUnauthorized;
    cfgSyncTls();

    const ha = j.homeAssistant || {};
    cfgHaEnabled = ha.enabled === true;
    cfgHaUrl = ha.url || '';
    cfgHaTokenSet = !!ha.tokenSet;
    cfgHaWritable = !!j.writable;
    cfgHaVerify = ha.tlsRejectUnauthorized !== false;
    cfgHaSavedVerify = cfgHaVerify;
    const haUrlInput = q('cfg-ha-url');
    if (haUrlInput) {
      haUrlInput.value = cfgHaUrl;
      if (!cfgHaUrl && m.host) {
        haUrlInput.placeholder = 'http://' + m.host + ':8123';
      }
      if (!haUrlInput._haBound) {
        haUrlInput._haBound = true;
        haUrlInput.addEventListener('input', renderHaVerifyToggle);
        haUrlInput.addEventListener('input', renderHaSteps);
        haUrlInput.addEventListener('input', prefillBrokerHost);
      }
    }
    const haTokenInput = q('cfg-ha-token');
    if (haTokenInput) {
      haTokenInput.value = '';
      if (!haTokenInput._haBound) {
        haTokenInput._haBound = true;
        haTokenInput.addEventListener('input', renderHaSteps);
      }
    }
    const haTokenHint = q('cfg-ha-token-hint');
    if (haTokenHint) {
      haTokenHint.textContent = cfgHaTokenSet ? t('ha.token.set', 'A token is set. Leave blank to keep it.') : '';
    }
    haShowSections();
    renderHaSteps();
    if (!m.host) prefillBrokerHost();
    const haSaveBtn = q('cfg-ha-save-btn');
    if (haSaveBtn) haSaveBtn.disabled = !j.writable;
    const haToggleBtn = q('cfg-ha-enabled');
    if (haToggleBtn) haToggleBtn.disabled = !j.writable;
    renderHaEnabledToggle();
    renderHaVerifyToggle();
    if (!keepMsg) setHaFeedback('');
    renderHaStatus(ha.status || null);
    if (cfgHaEnabled && cfgHaUrl && cfgHaTokenSet && cfgHaWritable) {
      checkHaStatus(false);
    }
    if (typeof loadHaBar === 'function') loadHaBar();
    if (typeof loadHaVoice === 'function') loadHaVoice();

    if (m.entities) cfgEntities = m.entities;
    if (m.categories) cfgCategories = m.categories;
    if (m.entityCatalogue) cfgCatalogue = m.entityCatalogue;
    renderEntitiesUI();
    renderMqttTopology(j.status);
    mqttFormSaved = JSON.stringify(mqttFormBody());
    renderUnsaved();

    ['cfg-host', 'cfg-port', 'cfg-user', 'cfg-pass'].forEach(id => {
      const input = q(id);
      if (input && !input._mqttBound) {
        input._mqttBound = true;
        input.addEventListener('input', () => {
          if (id === 'cfg-host' && input._auto) { input._auto = false; showBrokerHostFrom(false); }
          renderMqttTopology(cfgLastStatus);
        });
      }
    });

    const connectBtn = q('mqtt-connect-btn');
    if (connectBtn) {
      connectBtn.disabled = !j.writable;
      connectBtn.classList.remove('busy');
    }
    const saveBtn = q('cfg-save-btn');
    if (saveBtn) {
      saveBtn.disabled = !j.writable;
      saveBtn.classList.remove('busy');
    }
    if (!keepMsg) {
      cfgMsg(j.writable
        ? t('mqtt.save.note', 'Saving restarts the server. The dashboard reconnects on its own.')
        : t('mqtt.controlsOff', 'Controls are disabled in config.json, so settings cannot be changed from here.'));
    }
  } catch (e) {
    haReveal('mqtt-section');
    cfgMsg(e.message, 'bad');
  }
}

// The interval field is in seconds; a blank one keeps the default.
function cfgIntervalMs(v) {
  const sec = parseFloat(v);
  return sec > 0 ? Math.round(sec * 1000) : 10000;
}

// What Save & restart sends for the broker and what Home Assistant gets.
function mqttFormBody() {
  const enabled = q('cfg-enabled').classList.contains('on');
  const hostEl = q('cfg-host');
  const body = {
    mqtt: {
      enabled: enabled,
      // A broker address only filled in from Home Assistant's is not saved while the bridge stays off.
      host: hostEl._auto && !enabled ? cfgMqttSaved.host : hostEl.value,
      port: q('cfg-port').value === '' ? null : q('cfg-port').value,
      tls: cfgTls,
      tlsRejectUnauthorized: cfgVerify,
      username: q('cfg-user').value,
      topicPrefix: q('cfg-prefix').value,
      discoveryPrefix: q('cfg-disc').value,
      telemetryIntervalMs: cfgIntervalMs(q('cfg-interval').value),
      universalMediaPlayer: cfgMediaPlayer,
      entities: (function () {
        // Every category the server knows: the new settings ones start off, the rest on.
        const ents = {};
        for (const c of cfgCategories) ents[c.id] = cfgCatOn(c);
        ents.disabled = (cfgEntities.disabled || []).slice().sort();
        return ents;
      })()
    },
    device: { id: q('cfg-devid').value },
    iconServer: cfgIcons
  };
  // An untouched password field means "keep the stored one", not "clear it".
  const pass = q('cfg-pass').value;
  if (pass !== '' || !cfgPasswordSet) body.mqtt.password = pass;
  return body;
}

/*
 * Changes not saved yet. The broker's half is compared with the form as it was
 * read, so a change put back is no longer one. They are kept while another tab
 * is open, and only closing or reloading the page loses them, which asks first.
 */
let mqttFormSaved = null;   // null until the settings are read

function mqttUnsaved() {
  return mqttFormSaved !== null && JSON.stringify(mqttFormBody()) !== mqttFormSaved;
}

function haUnsaved() {
  const url = q('cfg-ha-url'), token = q('cfg-ha-token');
  return mqttFormSaved !== null && ((!!url && url.value.trim() !== cfgHaUrl) || (!!token && token.value.trim() !== '') || cfgHaVerify !== cfgHaSavedVerify);
}

function renderUnsaved() {
  const mqtt = mqttUnsaved(), ha = haUnsaved();
  q('cfg-unsaved').hidden = !mqtt;
  q('cfg-ha-unsaved').hidden = !ha;
  // In view from anywhere in the section, except while the steps' own Connect is the way to save.
  q('cfg-save').classList.toggle('stick', mqtt && (cfgMqttSaved.enabled || q('cfg-enabled').classList.contains('on')));
  q('mqtt-tab-unsaved').hidden = !(mqtt || ha);
}

// Puts the broker's half back as saved, and leaves what is typed for the other connection.
async function discardMqttChanges() {
  const typed = { url: q('cfg-ha-url').value, token: q('cfg-ha-token').value, verify: cfgHaVerify, unsaved: haUnsaved() };
  await loadSettings();
  if (!typed.unsaved) return;
  q('cfg-ha-url').value = typed.url;
  q('cfg-ha-token').value = typed.token;
  cfgHaVerify = typed.verify;
  renderHaVerifyToggle();
  renderHaSteps();
  renderUnsaved();
}

function discardHaChanges() {
  q('cfg-ha-url').value = cfgHaUrl;
  q('cfg-ha-token').value = '';
  cfgHaVerify = cfgHaSavedVerify;
  setHaFeedback('');
  renderHaVerifyToggle();
  renderHaSteps();
  prefillBrokerHost();
  renderUnsaved();
}

// Every control in the tab, after its own handler has run.
['input', 'change', 'click'].forEach(type => {
  q('mqttpane').addEventListener(type, () => setTimeout(renderUnsaved, 0));
});

window.addEventListener('beforeunload', e => {
  if (!mqttUnsaved() && !haUnsaved()) return;
  e.preventDefault();
  e.returnValue = '';
});

async function saveSettings() {
  const body = mqttFormBody();
  const sent = JSON.stringify(body);

  const haUrlEl = q('cfg-ha-url');
  const haTokenEl = q('cfg-ha-token');
  const haUrl = haUrlEl ? haUrlEl.value.trim() : '';
  const haToken = haTokenEl ? haTokenEl.value.trim() : '';
  if (haUrl !== '' || haToken !== '' || cfgHaUrl !== '' || cfgHaTokenSet || cfgHaVerify !== cfgHaSavedVerify) {
    body.homeAssistant = { enabled: cfgHaEnabled, url: haUrl, tlsRejectUnauthorized: cfgHaVerify };
    if (haToken !== '') body.homeAssistant.token = haToken;
  }

  const saveBtn = q(mqttConnecting ? 'mqtt-connect-btn' : 'cfg-save-btn');
  if (saveBtn) { saveBtn.disabled = true; saveBtn.classList.add('busy'); }
  cfgMsg(t('mqtt.saving', 'Saving...'));
  try {
    const r = await fetch(api('/api/settings'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const j = await r.json();
    if (!j.ok) {
      cfgMsg(j.error || t('mqtt.saveFailed', 'Save failed'), 'bad');
      if (saveBtn) saveBtn.disabled = false;
      return;
    }
    mqttFormSaved = sent;
    if (body.homeAssistant) {
      // Saved with it, and read back once the server is up.
      cfgHaUrl = haUrl;
      cfgHaSavedVerify = cfgHaVerify;
      if (haToken !== '') { cfgHaTokenSet = true; haTokenEl.value = ''; }
    }
    renderUnsaved();
    cfgMsg(t('mqtt.restarting', 'Saved. Restarting...'));
    await waitForServer();
  } catch (e) {
    cfgMsg(e.message, 'bad');
    if (saveBtn) saveBtn.disabled = false;
  } finally {
    if (saveBtn) saveBtn.classList.remove('busy');
  }
}

function openHaSettings() {
  showTab('mqtt');
  haGoTo('ha-api-section');
}

function renderHaEnabledToggle() {
  const btn = q('cfg-ha-enabled');
  const note = q('cfg-ha-enabled-note');
  if (btn) {
    updateToggle(btn, {
      cls: cfgHaEnabled ? 'good' : 'idle',
      label: cfgHaEnabled ? t('common.on', 'On') : t('common.off', 'Off'),
      on: cfgHaEnabled
    });
  }
  if (note) {
    note.textContent = cfgHaEnabled
      ? t('ha.enabled.on', 'Glasshouse can read the Home Assistant entities chosen for its screen savers, control bar and values at a glance on Glasshouse Home.')
      : t('ha.enabled.off', 'Turned off. The Home Assistant screen savers, control bar and entity values at a glance are unavailable. The saved address and token are kept.');
  }
}

function renderHaVerifyToggle() {
  const row = q('cfg-ha-verify-row');
  const urlVal = q('cfg-ha-url') ? q('cfg-ha-url').value.trim() : cfgHaUrl;
  if (row) row.hidden = !/^https:/i.test(urlVal);
  updateToggle('cfg-ha-verify', {
    cls: cfgHaVerify ? 'good' : 'idle',
    label: cfgHaVerify ? t('common.on', 'On') : t('common.off', 'Off'),
    on: cfgHaVerify,
    disabled: !cfgHaWritable
  });
}

function toggleHaVerify() {
  if (!cfgHaWritable) return;
  cfgHaVerify = !cfgHaVerify;
  renderHaVerifyToggle();
}

function setHaFeedback(text, kind, title) {
  const msgEl = q('cfg-ha-msg');
  const errEl = q('cfg-ha-error');
  if (kind === 'bad') {
    if (msgEl) { msgEl.textContent = ''; msgEl.className = 'cfg-msg'; }
    if (errEl) {
      errEl.hidden = false;
      if (title && title !== text && typeof esc === 'function') {
        errEl.innerHTML = '<b>' + esc(title) + '</b>' + esc(sentence(text));
      } else {
        errEl.textContent = sentence(text);
      }
    }
    return;
  }
  if (errEl) { errEl.textContent = ''; errEl.hidden = true; }
  if (msgEl) {
    msgEl.textContent = sentence(text);
    msgEl.className = kind ? 'cfg-msg ' + kind : 'cfg-msg';
  }
}

async function toggleHaEnabled() {
  if (!cfgHaWritable) return;
  const next = !cfgHaEnabled;
  cfgHaEnabled = next;
  renderHaEnabledToggle();

  // Saved at once, set up or not: Save & restart sends Home Assistant's
  // settings only once an address or token is there, so a switch left for it
  // to save was lost with nothing set up, and came back On.
  const btn = q('cfg-ha-enabled');
  if (btn) btn.disabled = true;
  setHaFeedback(t('mqtt.saving', 'Saving...'));
  try {
    const r = await fetch(api('/api/ha/save'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: next })
    });
    const j = await r.json();
    if (!j.ok) {
      cfgHaEnabled = !next;
      renderHaEnabledToggle();
      const saveErrTitle = t('mqtt.saveFailed', 'Save failed');
      setHaFeedback(j.error || saveErrTitle, 'bad', j.error ? saveErrTitle : '');
      return;
    }
    cfgHaEnabled = j.enabled === true;
    renderHaEnabledToggle();
    if (typeof resetHaEntitiesCache === 'function') resetHaEntitiesCache();
    if (typeof loadScreensavers === 'function') loadScreensavers();
    if (typeof loadHaBar === 'function') loadHaBar();
    if (typeof loadHaVoice === 'function') loadHaVoice();
    if (!cfgHaEnabled) {
      renderHaStatus(j.status || { state: 'disabled' });
      setHaFeedback('');
      return;
    }
    if (!(cfgHaUrl && cfgHaTokenSet)) {
      renderHaStatus(null);
      setHaFeedback('');
      return;
    }
    await checkHaStatus(true);
  } catch (e) {
    cfgHaEnabled = !next;
    renderHaEnabledToggle();
    setHaFeedback(e.message, 'bad', t('mqtt.saveFailed', 'Save failed'));
  } finally {
    if (btn) btn.disabled = !cfgHaWritable;
  }
}

// The Home Assistant API's Connection box, drawn as the MQTT bridge's is: the
// TV, the link with how it last went, and Home Assistant at its address.
let haLastStatus = null;
let haLastReadMs = null;

function formatHaLinkMetric(st, statusObj) {
  if (st === 'disabled') return { text: t('common.off', 'Off'), title: '' };
  if (st === 'unconfigured') return { text: t('ha.notSet', 'Not set'), title: '' };
  if (st === 'checking') return { text: t('ha.status.checking', 'Checking...'), title: '' };
  if (st === 'connected') {
    let metric = t('mqtt.net.reachable', 'Reachable');
    if (statusObj && statusObj.latencyMs != null) metric += ' · ' + t('mqtt.net.latency', '{ms} ms', { ms: statusObj.latencyMs });
    if (statusObj && statusObj.lastReadMs != null) metric += ' · ' + t('ha.net.readAge', 'read {age}', { age: cfgAge(statusObj.lastReadMs) });
    return { text: metric, title: '' };
  }
  if (st === 'error') {
    const detail = (statusObj && statusObj.error) || t('mqtt.state.error', 'Error');
    return { text: connectionProblem(detail, false), title: detail };
  }
  return { text: t('ha.savedStatus', 'Configured'), title: '' };
}

// A packet crosses the link each time a screen saver has read since the last poll.
function updateHaReadPulse(st, statusObj) {
  const readMs = statusObj && statusObj.lastReadMs;
  if (st !== 'connected' || readMs == null) { haLastReadMs = readMs == null ? null : readMs; return; }
  if (haLastReadMs === null || readMs < haLastReadMs) triggerMqttPacket('ha-packet-read');
  haLastReadMs = readMs;
}

function renderHaStatus(statusObj) {
  renderMqttCameraNote();
  if (statusObj) haLastStatus = statusObj;
  else statusObj = haLastStatus;
  const st = !cfgHaEnabled ? 'disabled'
    : !(cfgHaUrl && cfgHaTokenSet) ? 'unconfigured'
    : (statusObj && statusObj.state) || 'unknown';
  const isOn = st !== 'disabled' && st !== 'unconfigured';

  const netEl = q('ha-net');
  if (netEl) {
    netEl.classList.toggle('off', !isOn);
    netEl.classList.toggle('error', st === 'error');
    netEl.classList.toggle('on', st === 'connected');
  }
  const tvName = q('ha-node-tv-name');
  if (tvName) tvName.textContent = (cfgDevice && cfgDevice.name) || 'LG webOS TV';
  const tvDot = q('ha-dot-tv');
  if (tvDot) tvDot.className = 'mqtt-dot ' + (isOn ? 'good' : 'idle');

  const metric = formatHaLinkMetric(st, statusObj);
  const metricEl = q('ha-net-metric');
  if (metricEl) {
    metricEl.textContent = metric.text;
    metricEl.title = metric.title;
  }
  connectionDetail('ha-detail', st === 'error' ? statusObj.error || '' : '');
  q('ha-facts').hidden = st !== 'connected';
  q('ha-last-check').textContent = cfgAge(statusObj && statusObj.checkedMs);
  const reconnecting = statusObj && statusObj.updateMode === 'websocket' && !statusObj.wsConnected;
  q('ha-live-updates').textContent = statusObj && statusObj.updateMode === 'polling' ? t('diag.poll', 'Polling')
    : reconnecting ? t('ha.updateMode.wsReconnecting', 'reconnecting…')
    : statusObj && statusObj.wsConnected ? t('ha.updateMode.wsPushing', 'pushing changes') : '—';
  q('ha-live-updates').classList.toggle('retrying', reconnecting);
  q('ha-recheck').hidden = !cfgHaWritable || haEditing.ha;
  updateDeviceCheck();
  updateHaReadPulse(st, statusObj);

  let address = cfgHaUrl;
  try { if (cfgHaUrl) address = new URL(cfgHaUrl).host; } catch (e) { /* shown as typed */ }
  const sub = q('ha-node-server-sub');
  if (sub) {
    sub.textContent = address || t('ha.net.noAddress', 'No address set');
    sub.title = cfgHaUrl;
  }
  const tls = q('ha-node-server-tls');
  if (tls) tls.hidden = !/^https:/i.test(cfgHaUrl);
  const serverNode = q('ha-node-server');
  if (serverNode) serverNode.title = st === 'error' ? metric.title : '';
  const serverDot = q('ha-dot-server');
  if (serverDot) {
    const dot = st === 'connected' ? 'good' : st === 'error' ? 'bad' : st === 'checking' ? 'warn' : 'idle';
    serverDot.className = 'mqtt-dot ' + dot;
  }
  renderHaGoal(st, address);
}

function renderHaGoal(st, address) {
  const configured = !!(cfgHaUrl && cfgHaTokenSet);
  if (!configured) setGoal('ha', 'idle', t('ha.goal.notSet', 'Not set up'), false);
  else if (st === 'disabled') setGoal('ha', 'idle', t('ha.goal.off', 'Turned off'), true);
  else if (st === 'connected' && haLastStatus && haLastStatus.updateMode === 'websocket' && !haLastStatus.wsConnected) {
    setGoal('ha', 'warn', t('ha.updateMode.wsReconnecting', 'reconnecting…'), true);
  } else if (st === 'connected') setGoal('ha', 'good', t('mqtt.state.connected', 'Connected'), true);
  else if (st === 'error') setGoal('ha', 'bad', connectionProblem(haLastStatus && haLastStatus.error, false), true);
  else setGoal('ha', 'warn', t('ha.goal.checking', 'Checking'), true);

  // Once it is set up and not failing, a line stands for the address and token.
  const works = configured && st !== 'error' && !haEditing.ha;
  const done = q('ha-done'), form = q('ha-form');
  if (done) done.hidden = !works;
  if (form) form.hidden = works;
  const msgEl = q('ha-done-msg');
  if (msgEl && works) {
    msgEl.textContent = st === 'disabled'
      ? t('ha.done.off', 'Turned off. The address and token for {address} are kept.', { address: address })
      : st === 'connected'
        ? t('ha.done.connected', 'Connected to Home Assistant at {address}.', { address: address })
        : t('ha.done.saved', 'Set up for Home Assistant at {address}.', { address: address });
  }
}

async function checkHaStatus(showFeedback) {
  if (!(cfgHaEnabled && cfgHaUrl && cfgHaTokenSet)) {
    renderHaStatus(null);
    return;
  }
  renderHaStatus({ state: 'checking' });
  const errTitle = t('ha.testFailed', 'Connection failed');
  try {
    const r = await fetch(api('/api/ha/test'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const j = await r.json();
    if (j.ok) {
      renderHaStatus(j.status || { state: 'connected', message: j.message, checkedMs: 0 });
      if (showFeedback) setHaFeedback(t('ha.connected', 'Connected: {msg}', { msg: j.message || 'OK' }), 'good');
    } else {
      renderHaStatus({ state: 'error', error: j.error || errTitle });
      if (showFeedback) setHaFeedback(j.error || errTitle, 'bad', j.error ? errTitle : '');
    }
  } catch (e) {
    renderHaStatus({ state: 'error', error: e.message });
    if (showFeedback) setHaFeedback(e.message, 'bad', errTitle);
  }
}

async function saveHaSettings() {
  const btn = q('cfg-ha-save-btn');
  if (!btn) return;
  const url = q('cfg-ha-url') ? q('cfg-ha-url').value.trim() : '';
  const token = q('cfg-ha-token') ? q('cfg-ha-token').value.trim() : '';
  const enabling = cfgHaEnabled || (!cfgHaUrl && !cfgHaTokenSet && url !== '');
  const payload = { enabled: enabling, url: url, tlsRejectUnauthorized: cfgHaVerify };
  if (token !== '') payload.token = token;
  else if (url === '') payload.clearToken = true;

  const saveErrTitle = t('mqtt.saveFailed', 'Save failed');
  btn.disabled = true;
  setHaFeedback(t('mqtt.saving', 'Saving...'));

  try {
    const r = await fetch(api('/api/ha/save'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const j = await r.json();
    if (!j.ok) {
      setHaFeedback(j.error || saveErrTitle, 'bad', j.error ? saveErrTitle : '');
      return;
    }
    cfgHaEnabled = j.enabled === true;
    cfgHaUrl = j.url || '';
    cfgHaTokenSet = !!j.tokenSet;
    haEditing.ha = false;
    cfgHaVerify = j.tlsRejectUnauthorized !== false;
    cfgHaSavedVerify = cfgHaVerify;
    renderHaEnabledToggle();
    renderHaVerifyToggle();
    const urlInput = q('cfg-ha-url');
    if (urlInput) urlInput.value = cfgHaUrl;
    const tokenInput = q('cfg-ha-token');
    if (tokenInput) tokenInput.value = '';
    renderUnsaved();
    const tokenHint = q('cfg-ha-token-hint');
    if (tokenHint) {
      tokenHint.textContent = cfgHaTokenSet ? t('ha.token.set', 'A token is set. Leave blank to keep it.') : '';
    }
    renderHaSteps();
    if (typeof resetHaEntitiesCache === 'function') resetHaEntitiesCache();
    if (typeof loadScreensavers === 'function') loadScreensavers();
    if (typeof loadHaBar === 'function') loadHaBar();
    if (typeof loadHaVoice === 'function') loadHaVoice();

    if (!j.url && !j.tokenSet) {
      renderHaStatus(null);
      setHaFeedback(t('ha.cleared', 'Cleared.'));
      return;
    }
    if (!cfgHaEnabled) {
      renderHaStatus(j.status || { state: 'disabled' });
      setHaFeedback(t('ha.savedOff', 'Saved (Home Assistant API is turned off).'));
      return;
    }
    renderHaStatus({ state: 'checking' });
    const tr = await fetch(api('/api/ha/test'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const tj = await tr.json();
    if (tj.ok) {
      renderHaStatus({ state: 'connected', message: tj.message });
      setHaFeedback(t('ha.savedConnected', 'Saved — Connected: {msg}', { msg: tj.message || 'OK' }), 'good');
    } else {
      renderHaStatus({ state: 'error', error: tj.error || '' });
      setHaFeedback(t('ha.savedWarn', 'Saved (test failed: {err})', { err: tj.error || '' }), 'bad');
    }
  } catch (e) {
    setHaFeedback(e.message, 'bad', saveErrTitle);
  } finally {
    btn.disabled = false;
  }
}

async function testHaConnection() {
  const btn = q('cfg-ha-test-btn');
  if (!btn) return;
  const url = q('cfg-ha-url') ? q('cfg-ha-url').value.trim() : '';
  const token = q('cfg-ha-token') ? q('cfg-ha-token').value.trim() : '';

  const errTitle = t('ha.testFailed', 'Connection failed');
  btn.disabled = true;
  setHaFeedback(t('ha.testing', 'Testing connection...'));

  try {
    const r = await fetch(api('/api/ha/test'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: url, token: token || undefined, tlsRejectUnauthorized: cfgHaVerify })
    });
    const j = await r.json();
    const unsaved = haUnsaved();
    if (j.ok) {
      if (!unsaved && cfgHaEnabled) renderHaStatus(j.status || { state: 'connected', message: j.message, checkedMs: 0 });
      setHaFeedback(unsaved
        ? t('ha.connectedUnsaved', 'Connected: {msg} (click Save to apply)', { msg: j.message || 'OK' })
        : t('ha.connected', 'Connected: {msg}', { msg: j.message || 'OK' }), 'good');
    } else {
      if (!unsaved && cfgHaEnabled) renderHaStatus({ state: 'error', error: j.error || '' });
      setHaFeedback(j.error || errTitle, 'bad', j.error ? errTitle : '');
    }
  } catch (e) {
    setHaFeedback(e.message, 'bad', errTitle);
  } finally {
    btn.disabled = false;
  }
}

