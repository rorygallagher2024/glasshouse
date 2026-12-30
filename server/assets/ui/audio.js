// The Audio tab: LG's sound settings, what the TV and its receiver report, and
// the separately installed, version-locked DTS helper.
let audioState = null;
let audioTimer = null;
let audioRevision = 0;
let audioChanging = false;
let audioArmed = false;
let audioArmTimer = null;
let audioPointerHeld = false;

/*
 * A poll redraws a block only when what it would draw has changed, so a read
 * with nothing new leaves the page alone and a click lands where it was aimed.
 * Where a block does change, the page keeps its scroll position. force redraws
 * it anyway, as after a change, whose clicked control was disabled until the
 * TV answered. Returns whether the block was redrawn.
 */
function audioSetHtml(el, html, force) {
  if (!el || (el.audioHtml === html && !force)) return false;
  const x = window.scrollX, y = window.scrollY;
  el.innerHTML = html;
  el.audioHtml = html;
  if (window.scrollY !== y || window.scrollX !== x) window.scrollTo(x, y);
  return true;
}

// A setting held under the pointer (a slider mid-drag) or a list or slider
// with focus is being changed: a poll leaves the settings as they are, and the
// next one draws them.
function audioSettingsBusy() {
  const box = q('audio-settings');
  if (!box) return false;
  if (audioPointerHeld) return true;
  const el = document.activeElement;
  return !!(el && box.contains(el) && /^(SELECT|INPUT)$/.test(el.tagName));
}
document.addEventListener('pointerdown', e => {
  audioPointerHeld = !!(e.target.closest && e.target.closest('#audio-settings'));
}, true);
['pointerup', 'pointercancel'].forEach(type => document.addEventListener(type, () => { audioPointerHeld = false; }, true));

function audioPolling(on) {
  clearTimeout(audioTimer);
  audioTimer = null;
  if (!on) {
    audioArmed = false;
    clearTimeout(audioArmTimer);
    return;
  }
  audioTimer = setTimeout(() => loadAudio(true), 8000);
}

function showAudioError(id, title, message) {
  const el = q(id);
  el.innerHTML = message ? `<b>${esc(title)}</b>${esc(sentence(message))}` : '';
  el.hidden = !message;
}

function audioError(message) {
  showAudioError('audio-error', t('tv.audio.readFailed', 'Audio readings unavailable'), message);
}

async function audioRequest(body, settingsOnly) {
  const url = settingsOnly ? '/api/audio?with=settings-only' : '/api/audio';
  const res = await fetch(api(url), body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  } : { cache: 'no-store' });
  const r = await res.json();
  if (!res.ok || !r || r.ok === false) throw new Error((r && r.error) || t('common.unknownError', 'unknown error'));
  return r;
}

async function loadAudioSettings(revision, fromPoll) {
  const box = q('audio-settings');
  const title = t('audio.settingsReadFailed', 'The TV’s sound settings could not be read.');
  try {
    const settings = await audioRequest(null, true);
    if (revision !== audioRevision) return;
    renderAudioSettings(settings, fromPoll);
    renderAudioOutputPreference(settings);
    showAudioError('audio-settings-error', title, '');
    return (settings.lgSettings || []).find(row => row.id === 'soundOutput');
  } catch (e) {
    if (revision !== audioRevision) return;
    q('audio-output-preference').hidden = true;
    q('audio-sound-head').hidden = true;
    audioSetHtml(box, '');
    showAudioError('audio-settings-error', title, e.message);
  } finally {
    if (revision === audioRevision) box.setAttribute('aria-busy', 'false');
  }
}

function renderAudioOutputPreference(st) {
  const box = q('audio-output-preference');
  if (!box || !Array.isArray(st.outputPreferenceChoices)) return;
  const title = t('audio.outputPreference.title', 'Preferred sound output');
  const options = [{id:'', title:t('common.off', 'Off')}].concat(st.outputPreferenceChoices);
  const current = st.outputPreference || '';
  const pause = st.pauseHeadphones === true;
  const label = t('audio.outputPreference.pause', 'Pause while using headphones');
  if (current && !options.some(o => o.id === current)) options.push({id:current, title:current});
  box.hidden = false;
  audioSetHtml(box, `<div class="prot-row"><div class="prot-main">
      <div class="prot-title">${esc(title)}</div>
      <div class="prot-desc">${esc(t('audio.outputPreference.desc', 'Restore this output if the TV switches to another one for more than two seconds.'))}</div></div>
      <div class="prot-status"><select class="pill-sel" aria-label="${esc(title)}"
        ${st.writable ? '' : 'disabled'} onchange="saveAudioOutputPreference(this)">
        ${options.map(o => `<option value="${esc(o.id)}"${o.id === current ? ' selected' : ''}${o.active === false ? ' disabled' : ''}
          ${o.reason ? ' title="' + esc(o.reason) + '"' : ''}>${esc(o.title)}</option>`).join('')}
      </select></div></div>
    <div class="prot-row">
      <div class="prot-main"><div class="prot-title">${esc(label)}</div>
        <div class="prot-desc">${esc(t('audio.outputPreference.pauseDesc', 'Wait while sound goes to wired headphones or Bluetooth audio, including speakers.'))}</div>
      </div>
      <div class="prot-status"><button type="button" class="pill pill-toggle ${pause ? 'good' : 'idle'}"
        role="switch" aria-label="${esc(label)}" aria-checked="${pause}" ${st.writable && current ? '' : 'disabled'}
        onclick="saveAudioOutputPreference(this)">${esc(pause ? t('common.on', 'On') : t('common.off', 'Off'))}</button></div>
    </div>`);
}

async function saveAudioOutputPreference(control) {
  if (audioChanging) return;
  const toggle = control.getAttribute('role') === 'switch';
  const body = toggle ? { pauseHeadphones: control.getAttribute('aria-checked') !== 'true' } : { outputPreference: control.value };
  audioChanging = true;
  ++audioRevision;
  clearTimeout(audioTimer);
  const box = q('audio-output-preference');
  box.querySelectorAll('select,button').forEach(el => { el.disabled = true; });
  try {
    await audioRequest(body);
  } catch (e) {
    showAudioError('audio-settings-error', t('mqtt.saveFailed', 'Save failed'), e.message);
    box.innerHTML = box.audioHtml;
    return;
  } finally {
    audioChanging = false;
    audioPolling(activeTab === 'audio');
  }
  box.audioHtml = '';
  await loadAudio(true);
}

// How the volume shows on the TV, and the picture while muted (lib/remotekeys.js, lib/mutedim).
async function loadAudioVolume() {
  let d = null;
  try {
    const r = await fetch(api('/api/remotekeys/volume'), { cache: 'no-store' });
    if (r.ok) d = await r.json();
  } catch (e) { console.error('loadAudioVolume failed:', e); }
  if (d && d.ok) renderAudioVolume(d);
}

function renderAudioVolume(d) {
  const box = q('audio-volume');
  if (!box) return;
  const row = (title, desc, control, id) => `<div class="prot-row">
      <div class="prot-main"><div class="prot-title">${id ? `<label for="${id}">${esc(title)}</label>` : esc(title)}</div>
        <div class="prot-desc">${esc(desc)}</div></div>
      <div class="prot-status">${control}</div></div>`;
  const toggle = (title, on, body) => renderToggle({ cls: on ? 'good' : 'idle', label: on ? t('common.on', 'On') : t('common.off', 'Off'),
    on, disabled: !d.writable, onclick: body, attrs: `aria-label="${esc(title)}"` });
  let rows = '';
  // The TV's own volume in a look of Glasshouse's, where LG's volume view can be stood in for (not webOS 4 or 11).
  if (d.volumeStyleOffered) {
    const style = d.volumeStyle || 'lg';
    rows += row(t('apps.remoteKeys.volumeStyle', 'Look'),
      t('apps.remoteKeys.volumeStyleDesc', 'How the volume shows when you turn it up or down: LG\'s own bar, a dial at the right edge, a slim bar low on the screen, or a glass pill at the top. LG\'s mute icon stays as it is.'),
      `<select id="audio-volume-style" class="pill-sel" ${d.writable ? '' : 'disabled'} onchange="saveAudioVolume({ volumeStyle: this.value }, this)">
        ${[['lg', t('apps.remoteKeys.volumeStyleLg', 'LG\'s own')], ['dial', t('apps.remoteKeys.volumeStyleDial', 'Dial')], ['slim', t('apps.remoteKeys.volumeStyleSlim', 'Slim bar')],
          ['glass', t('apps.remoteKeys.volumeStyleGlass', 'Glass pill')]]
          .map(o => `<option value="${o[0]}"${o[0] === style ? ' selected' : ''}>${esc(o[1])}</option>`).join('')}
      </select>`, 'audio-volume-style');
    if (style !== 'lg') {
      const title = t('apps.remoteKeys.volumeHdrDim', 'Dimmer in HDR');
      rows += row(title, t('apps.remoteKeys.volumeHdrDimDesc', 'Draws it darker while HDR video plays, when white is much brighter.'),
        toggle(title, d.volumeHdrDim !== false, 'saveAudioVolume({ volumeHdrDim: this.dataset.on !== \'1\' }, this)'));
    }
  }
  if (d.denonVolumeOffered) {
    const title = t('apps.remoteKeys.denonVolume', 'Denon receiver volume');
    const connected = !!d.denonVolumeHost;
    rows += row(title,
        t('apps.remoteKeys.denonVolumeDesc', 'This TV does not expose the HDMI ARC volume level. Connect a Denon receiver on the local network to read its main-zone volume instead.'),
        `<span class="audio-denon-volume"><input id="audio-denon-volume-host" type="text" maxlength="253"
          autocomplete="off" value="${esc(d.denonVolumeHost || '')}" placeholder="Denon-AVR-S750H.local" ${d.writable ? '' : 'disabled'}
          aria-label="${esc(t('apps.remoteKeys.denonVolumeAddress', 'Receiver IP address or hostname'))}">
          <button type="button" class="pill good" ${d.writable ? '' : 'disabled'}
            onclick="saveDenonVolume(q('audio-denon-volume-host').value.trim(), false)">${esc(t('audio.bt.connect', 'Connect'))}</button>
          ${connected ? `<button type="button" class="pill bad" ${d.writable ? '' : 'disabled'}
            onclick="saveDenonVolume('', true)">${esc(t('audio.bt.remove', 'Remove'))}</button>` : ''}</span>`,
        'audio-denon-volume-host');
  }
  // A receiver's or soundbar's volume over HDMI ARC as the TV's volume bar, where the filter's bar can draw it.
  if (d.speakerBarOffered) {
    const title = t('apps.remoteKeys.speakerBar', 'Show the sound system\'s volume');
    rows += row(title, d.speakerBarOverlay
      ? t('apps.remoteKeys.speakerBarOverlayDesc', 'With a receiver or soundbar on HDMI ARC, shows its volume as it changes, in a bar of Glasshouse\'s own at the right edge. The TV\'s own volume bar is hidden for as long as the sound goes out over ARC.')
      : t('apps.remoteKeys.speakerBarDesc', 'With a receiver or soundbar on HDMI ARC, shows its volume in the TV\'s volume bar as it changes. The TV\'s own bar may keep showing an old level.'),
    toggle(title, !!d.speakerVolumeBar, 'saveAudioVolume({ speakerVolumeBar: this.dataset.on !== \'1\' }, this)'));
    if (d.overlayStyleOffered && d.speakerVolumeBar) {
      const style = d.overlayStyle || 'vertical';
      rows += row(t('apps.remoteKeys.volumeStyle', 'Look'),
        t('apps.remoteKeys.overlayStyleDesc', 'How the sound system\'s volume shows on screen: an upright pill or a dial at the right edge, or a dial at the bottom right.'),
        `<select id="audio-overlay-style" class="pill-sel" ${d.writable ? '' : 'disabled'} onchange="saveAudioVolume({ overlayStyle: this.value }, this)">
          ${[['vertical', t('apps.remoteKeys.overlayStylePill', 'Pill')], ['dial', t('apps.remoteKeys.volumeStyleDial', 'Dial')],
            ['dial-corner', t('apps.remoteKeys.overlayStyleDialCorner', 'Dial, bottom right')]]
            .map(o => `<option value="${o[0]}"${o[0] === style ? ' selected' : ''}>${esc(o[1])}</option>`).join('')}
        </select>`, 'audio-overlay-style');
    }
  }
  const display = !!rows;
  // On every webOS version, also where Volume display is not.
  if (typeof d.muteDim === 'boolean') {
    const title = t('pic.muteDim', 'Dim the picture while muted');
    rows += row(title, t('pic.muteDimDesc', 'Darkens the screen when the sound is muted, for commercials, and brings the brightness back with the sound. A brightness set meanwhile is kept.'),
      toggle(title, d.muteDim, 'saveAudioMuteDim(this)'));
  }
  q('audio-volume-head').textContent = display ? t('apps.remoteKeys.volumeSection', 'Volume display') : t('pic.group.muted', 'While muted');
  q('audio-volume-rows').innerHTML = rows;
  box.hidden = !rows;
}

async function saveAudioVolume(body, control) {
  control.disabled = true;
  control.classList.add('busy');
  let error = null;
  try {
    const res = await fetch(api('/api/remotekeys'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const r = await res.json();
    if (!r || !r.ok) error = (r && r.error) || t('common.unknownError', 'unknown error');
  } catch (e) {
    error = e.message;
  }
  if (error) alert(t('apps.remoteKeys.failed', 'Could not change it: {error}', { error }));
  await loadAudioVolume();
}

async function saveDenonVolume(host, forget) {
  try {
    const res = await fetch(api('/api/audio/denon'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: forget ? 'forget' : 'connect', host })
    });
    const result = await res.json();
    if (!res.ok || !result.ok) {
      const reason = result && result.reason === 'address'
        ? t('apps.remoteKeys.denonVolumeBadAddress', 'Enter a local IP address or hostname without a port.')
        : result && result.reason === 'host'
          ? t('apps.remoteKeys.denonVolumeHost', 'Open Glasshouse by its IP address or a trusted local hostname.')
        : result && result.reason === 'invalid'
          ? t('apps.remoteKeys.denonVolumeInvalid', 'The receiver answered, but its status did not contain a valid main-zone volume.')
          : result && result.reason === 'disabled'
            ? t('apps.remoteKeys.denonVolumeDisabled', 'TV controls are disabled in the Server settings.')
            : t('apps.remoteKeys.denonVolumeFailed', 'The TV could not connect to the receiver on local port 8080. Try its IP address.');
      throw new Error(reason);
    }
    await loadAudioVolume();
  } catch (e) {
    alert(t('apps.remoteKeys.failed', 'Could not change it: {error}', { error: e.message }));
  }
}

async function saveAudioMuteDim(btn) {
  btn.disabled = true;
  await sendCommand('muteDim', btn.dataset.on === '1' ? 'off' : 'on');
  await loadAudioVolume();
}

// The audio path leads the tab but comes from the slower receiver read. Until
// the first reading its steps show with their labels and room for a detail
// line, so the settings below do not move when it arrives. Later reads keep
// the last one shown.
function renderAudioPathPending() {
  const path = q('audio-path');
  if (path.firstElementChild) return;
  audioSetHtml(path, [t('audio.inputNow', 'Incoming audio'), t('audio.outputNow', 'Sound output'),
    t('audio.receiverNow', 'Return channel')].map(label => '<li class="pending"><div class="audio-label">' + esc(label) +
    '</div><div class="audio-value" aria-hidden="true">\u2026</div><div class="prot-desc">\u00a0</div></li>').join(''));
  q('audio-now').hidden = false;
}

// A poll (fromPoll true) leaves the Refresh button and any shown error alone.
async function loadAudio(fromPoll) {
  if (audioChanging) return;
  clearTimeout(audioTimer);
  audioTimer = null;
  const revision = ++audioRevision;
  const refresh = q('audio-refresh');
  const readings = q('audio-readings');
  if (fromPoll !== true) refresh.disabled = true;
  renderAudioPathPending();
  try {
    // Show the settings and paired devices before asking the receiver for
    // diagnostics. Some TVs let the ARC read reach its timeout in standby.
    const [output] = await Promise.all([
      loadAudioSettings(revision, fromPoll === true),
      fromPoll === true ? null : loadAudioBluetooth()
    ]);
    if (revision !== audioRevision || activeTab !== 'audio') return;
    const st = await audioRequest();
    if (revision !== audioRevision) return;
    if (output && st.settings && output.value === st.settings.soundOutput) st.outputMode = output.badge;
    audioState = st;
    q('audio-now').hidden = false;
    readings.hidden = false;
    renderAudio();
    audioError('');
  } catch (e) {
    if (revision === audioRevision) {
      audioState = null;
      audioArmed = false;
      clearTimeout(audioArmTimer);
      q('audio-override').disabled = true;
      q('audio-now').hidden = true;
      audioSetHtml(q('audio-path'), '');
      readings.hidden = true;
      audioError(e.message);
    }
  } finally {
    if (revision === audioRevision) {
      refresh.disabled = false;
      readings.setAttribute('aria-busy', 'false');
      if (activeTab === 'audio') audioPolling(true);
    }
  }
}

function audioDeclaration(value) {
  return value === true ? t('audio.advertised', 'Advertised') :
    value === false ? t('audio.notAdvertised', 'Not advertised') : t('audio.unknown', 'Unknown');
}

// A layout's name from the speakers the source names: fronts and surrounds,
// then the LFE, as 5.1.
function audioLayoutName(speakers) {
  const has = id => speakers.indexOf(id) !== -1;
  const layout = speakers.filter(id => id !== 'LFE').length + '.' + (has('LFE') ? 1 : 0);
  if (layout === '2.0') return t('audio.layout.stereo', '2.0 Stereo');
  if (layout === '5.1') return t('audio.layout.51', '5.1 Surround');
  if (layout === '7.1') return t('audio.layout.71', '7.1 Surround');
  return layout;
}

function renderAudioChannelMap(speakers) {
  if (!speakers || !speakers.length) return '';
  const pos = [
    ['FL', 16, 10, 12, 7], ['FC', 50, 10, 12, 7], ['LFE', 68, 10, 9, 7], ['FR', 84, 10, 12, 7],
    ['SL', 8, 26, 10, 7], ['SR', 94, 26, 10, 7],
    ['RL', 24, 42, 12, 7], ['RR', 76, 42, 12, 7]
  ];
  const spks = pos.map(([id, x, y, w, h]) =>
    '<rect data-spk="' + id + '" class="audio-spk' + (speakers.indexOf(id) !== -1 ? ' on' : '') + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="2"/>'
  ).join('');
  return '<div class="audio-chmap">' +
    '<svg class="audio-room" viewBox="0 0 112 52" aria-hidden="true">' +
      '<rect x="28" y="2" width="56" height="3" rx="1.5" class="audio-room-tv"/>' +
      '<circle cx="56" cy="30" r="2.2" class="audio-room-ear"/>' +
      spks +
    '</svg>' +
    '<div class="audio-chmap-meta"><div class="audio-chmap-label">' + esc(audioLayoutName(speakers)) + '</div></div>' +
  '</div>';
}

function formatAudioBitrate(kbps) {
  if (!kbps || kbps <= 0) return '';
  return kbps >= 1000 ? '~' + (kbps / 1000).toFixed(1) + ' Mbps' : '~' + kbps + ' kbps';
}

// Whether the TV reports nothing of what comes in, its formats or a receiver, as on webOS 2 (a 55EG910V, 2.2.3).
function audioPathUnknown(st) {
  const none = v => v === null || v === undefined;
  const r = st.receiver, o = st.override || {};
  return st.live.inputReadable === false && !st.live.input && !st.live.hdmi && none(st.tv.dtsDecoder) &&
    none(st.tv.playbackDeclarations) && st.tv.formats.every(f => none(f.advertised) && none(f.receiver)) &&
    r.link === 'unknown' && !r.detected && !r.connected && !r.name && !r.formatsKnown &&
    !o.offered && !o.available && !o.installed;
}

// Illustrations describe the route, not measured sound levels. A pulse
// requires live input, and reaching the receiver also requires a reported output.
function audioWireframe(kind) {
  let drawing;
  if (kind === 'signal') {
    drawing = '<path opacity=".3" d="M6 50H174"/>';
    const bands = ['', '', ''];
    for (let i = -20; i <= 20; i++) {
      const h = 2 + Math.round(36 * Math.exp(-i * i / 140) * Math.abs(Math.cos(i * .47)));
      bands[Math.abs(i) % 3] += `<path opacity="${Math.abs(i) > 13 ? '.5' : '1'}" d="M${90 + i * 4} ${50 - h}v${2 * h}"/>`;
    }
    drawing += bands.map(paths => `<g class="audio-band">${paths}</g>`).join('');
  } else if (kind === 'plug') {
    drawing = '<path d="M48 27h84v25l-12 14H60L48 52zM54 33h72v17l-9 10H63l-9-10zM63 44h54v5H63z"/>';
  } else if (kind === 'receiver') {
    drawing = `<path d="M10 42l12-9h146l6 9v22l-7 4H14l-4-4zM10 42h164M14 68V46h156v21"/>
      <path opacity=".4" d="M17 50h150M17 54h150M17 58h150M17 62h150M21 38h145"/>
      <g fill="var(--bg)">
        <circle cx="29" cy="57" r="9"/><circle cx="29" cy="57" r="5"/>
        <circle cx="52" cy="57" r="6"/><circle cx="132" cy="57" r="6"/>
        <circle cx="155" cy="57" r="9"/><circle cx="155" cy="57" r="5"/>
      </g><path class="audio-accent" d="M86 56h12"/>`;
  } else if (kind === 'headphones') {
    drawing = `<path d="M52 60a38 38 0 0 1 76 0M47 67v-9a43 43 0 0 1 86 0v9M53 55h-5q-11 14 2 25h7m70-25h5q11 14-2 25h-7"/>
      <rect x="51" y="47" width="16" height="40" rx="7" transform="rotate(-10 59 67)"/>
      <rect x="113" y="47" width="16" height="40" rx="7" transform="rotate(10 121 67)"/>`;
  } else {
    drawing = `<path d="M71 76v9l-21 5v3h80v-3l-21-5v-9M50 90h80M71 85h38"/>
      <rect x="26" y="6" width="128" height="71" rx="3"/>
      <rect x="29" y="9" width="122" height="65" rx="1" opacity=".48"/>`;
    drawing += '<g class="audio-ribbon">';
    for (let i = 0; i < 9; i++) {
      drawing += `<path opacity="${1 - i * .09}" d="M34 42C53 ${-16 + 8*i} 76 ${98 - 9*i} 94 42S132 ${74 - 6*i} 146 42"/>`;
    }
    drawing += '</g>';
    if (kind === 'bluetooth') drawing += '<path d="M161 31l15 14-9 8V22l9 8-15 14"/>';
    if (kind === 'speaker') drawing += '<path d="M16 35q-6 7 0 14M10 30q-11 12 0 24m154-19q6 7 0 14m6-19q11 12 0 24"/>';
  }
  return `<svg class="audio-wire" viewBox="0 0 180 100" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawing}</svg>`;
}

function renderAudio() {
  const st = audioState;
  if (!st) return;
  const pathUnknown = audioPathUnknown(st);
  q('audio-more').hidden = pathUnknown;
  const tv = st.tv;
  const receiver = st.receiver;
  const dts = tv.formats.find(f => f.id === 'dts');
  const summary = dts.advertised === true
    ? t('audio.dtsAdvertised', 'This TV advertises DTS')
    : dts.advertised === false ? t('audio.dtsNotAdvertised', 'This TV does not advertise DTS')
    : t('audio.dtsUnknown', 'DTS advertisement is unknown');
  if (q('audio-summary').textContent !== summary) q('audio-summary').textContent = summary;
  q('audio-identity').textContent = [st.identity.model, st.identity.firmware,
    tv.dtsDecoder === true ? t('audio.decoderPresent', 'LG DTS decoder present') :
      tv.dtsDecoder === false ? t('audio.decoderAbsent', 'LG DTS-core decoder not registered') : null].filter(Boolean).join(' · ');
  const noInput = st.live.inputReadable === false ? t('audio.inputUnavailable', 'Live audio status unavailable')
    : st.live.inputActive ? t('audio.formatNotReported', 'Playing (format not reported)')
    : t('audio.noInput', 'No audio');
  const source = st.live.input;
  const signal = st.live.signal || null;
  const sourceRate = (source && source.sampleRate) || (signal && signal.sampleRate) || 0;
  const sourceChannels = (signal && signal.channels) || 0;
  const sourceBitrate = (signal && signal.bitrateKbps) || 0;
  const sourceDetail = source ? [
    source.immersive,
    sourceChannels ? t('audio.channels', '{count} channels', { count: sourceChannels }) : null,
    sourceRate ? (sourceRate / 1000) + ' kHz' : null,
    sourceBitrate ? formatAudioBitrate(sourceBitrate) : null
  ].filter(Boolean).join(' · ') : '';
  const mapHtml = source && signal ? renderAudioChannelMap(signal.speakers) : '';
  /*
   * Where the sound goes somewhere other than HDMI ARC, the return channel is
   * not in use, whatever the TV says of the link. Where it goes to ARC and the
   * TV does not report the link, as webOS 4 does not, that is the TV's limit,
   * not a fault, and is said so.
   */
  const soundKey = st.settings && st.settings.soundOutput;
  const notArc = !!soundKey && !/arc/.test(soundKey);
  const linkText = notArc && receiver.link !== 'eARC' && receiver.link !== 'ARC' ? t('audio.linkNotInUse', 'Not in use') :
    receiver.link === 'inactive' ? t('audio.linkInactive', 'No active ARC link') :
    receiver.link === 'unknown' ? receiver.detected ? t('audio.deviceDetected', 'HDMI audio device detected')
      : t('audio.linkNotReported', 'Not reported by this TV') : receiver.link;
  const linkDetail = notArc && receiver.link !== 'eARC' && receiver.link !== 'ARC'
    ? t('audio.soundGoesTo', 'Sound goes to {output}', { output: st.outputName || soundKey }) : '';
  const item = (kind, label, value, detail, extra, connector) =>
    `<li class="audio-step ${connector || ''}">${audioWireframe(kind)}
      <div class="audio-copy"><div class="audio-label">${esc(label)}</div>
        <div class="audio-value">${esc(value)}</div>
        ${detail ? '<div class="prot-desc">' + esc(detail) + '</div>' : ''}${extra || ''}
      </div></li>`;
  const metadata = st.live.hdmi;
  const metadataText = metadata ? [t('audio.channels', '{count} channels', { count: metadata.channels }),
    metadata.sampleRate ? (metadata.sampleRate / 1000) + ' kHz' : null].filter(Boolean).join(' · ') : '';
  const outDetailText = [st.outputMode, st.live.output,
    st.live.tvDelayMs ? t('audio.tvDelay', 'TV audio delay: {ms} ms', { ms: st.live.tvDelayMs }) : null].filter(Boolean).join(' · ');
  const receiverLabel = t('audio.receiverNow', 'Return channel');
  const receiverDetail = [linkDetail, receiver.name, receiver.port
    ? t('audio.receiverPort', 'HDMI {port}', { port: receiver.port }) : null].filter(Boolean).join(' · ');
  const playing = !!(source || st.live.inputActive);
  const linked = receiver.link === 'ARC' || receiver.link === 'eARC';
  const outputIcon = soundKey === 'headphone' ? 'headphones' : soundKey === 'tv_speaker' ? 'speaker'
    : /bluetooth|(^|_)bt(_|$)/.test(soundKey || '') ? 'bluetooth' : 'tv';
  const output = item(outputIcon, t('audio.outputNow', 'Sound output'), st.outputName || t('audio.unknown', 'Unknown'),
    outDetailText, '', pathUnknown ? 'audio-compact' : playing ? 'audio-flow' : 'audio-idle');
  // HDMI metadata can survive a pause. Keep it outside the live route, as
  // well as any receiver that is not the selected sound output.
  let route = output;
  if (!pathUnknown) {
    route = item('signal', t('audio.inputNow', 'Incoming audio'), source ? source.codec : noInput, sourceDetail, mapHtml, playing ? 'audio-playing' : '') + output;
    if (!notArc) {
      route += item(linked || receiver.detected ? 'receiver' : 'plug', receiverLabel, linkText, receiverDetail, '',
        soundKey && linked && playing && st.live.output ? 'audio-flow' : 'audio-idle');
    }
    if (metadata) route += `<li class="audio-fact"><b>${esc(t('audio.hdmiChannels', 'HDMI channel information'))}</b> · ${esc(metadataText)}
      <div>${esc(t('audio.hdmiMetadataHint', 'Channel metadata reported by the HDMI source. It can remain during a pause and does not confirm playback at the receiver.'))}</div></li>`;
    if (notArc) route += `<li class="audio-fact"><b>${esc(receiverLabel)}</b> · ${esc(linkText)}${receiverDetail ? ' · ' + esc(receiverDetail) : ''}</li>`;
  }
  audioSetHtml(q('audio-path'), route);
  audioSetHtml(q('audio-formats'), tv.formats.map(f => '<tr><th scope="row">' + esc(f.name) + '</th>' +
    '<td class="' + (f.advertised === true ? 'audio-yes' : '') + '">' + esc(audioDeclaration(f.advertised)) + '</td>' +
    '<td class="' + (f.receiver === true ? 'audio-yes' : '') + '">' + esc(audioDeclaration(f.receiver)) + '</td></tr>').join(''));
  q('audio-link-note').textContent = !receiver.formatsKnown
    ? linkDetail ? t('audio.receiverNotInUse', 'A receiver\u2019s formats show here when the sound goes to one over HDMI ARC or eARC.')
    : receiver.detected && receiver.link === 'unknown'
      ? t('audio.receiverDetectedUnknown', 'The TV identifies this HDMI audio device, but does not report its ARC/eARC link type or receiver formats. Check the receiver’s Audio In display to confirm reception.')
      : t('audio.receiverUnknown', 'Receiver formats are unknown until an ARC/eARC receiver reports them. A connected HDMI device alone does not establish a working audio link.')
    : t('audio.receiverKnown', 'These are the receiver’s declarations. DTS-HD needs eARC; DTS:X is not established by a DTS-HD entry. Receiver lock still needs a playback check.');
  if (tv.input) q('audio-link-note').textContent += ' ' + t('audio.inputDeclaration', 'The TV column describes HDMI {port}.', { port: tv.input });
  const declarations = tv.playbackDeclarations;
  const playbackNames = { AC3: 'Dolby Digital', EAC3: 'Dolby Digital Plus', DTSH: 'DTS-HD', DTSE: 'DTS Express', WMAP: 'WMA Pro', WMAL: 'WMA Lossless', OPUS: 'Opus' };
  audioSetHtml(q('audio-playback'), declarations === null
    ? '<p class="sub">' + esc(t('audio.playbackUnknown', 'The TV did not expose a playback declaration list.')) + '</p>'
    : declarations.map(f => '<div><span>' + esc(playbackNames[f.name] || f.name) + '</span><span>' + esc(f.channels
      ? t('audio.channels', '{count} channels', { count: f.channels }) : t('audio.unknown', 'Unknown')) + '</span></div>').join(''));
  renderAudioOverride();
}

function renderAudioSettingRow(r) {
  const unavailable = r.id === 'soundOutput' && r.choices.find(c => c.value === 'wow_cast' && c.active === false);
  const note = r.wowcastConnection ? { label: r.wowcastConnection.detail } :
    unavailable && { label: t('audio.wowCastUnavailable', 'LG WOWCAST unavailable:'), detail: unavailable.reason };
  const description = note ? ' aria-describedby="lgs-soundOutput-note"' : '';
  return lgsRow(r, note).replace(/<(select|button|input)\b/, '<$1 aria-label="' + esc(r.title) + '"' + description);
}

function renderAudioSoundTestRow(available) {
  if (!available) return '';
  return '<div class="prot-row">' +
    '<div class="prot-main"><div class="prot-title">' + esc(t('audio.soundTest', 'Sound test')) + '</div>' +
    '<div class="prot-desc">' + esc(t('audio.soundTest.desc', 'Opens LG’s speaker test on the TV to play a test melody and confirm sound output.')) + '</div></div>' +
    '<div class="prot-status"><button type="button" class="pill idle" id="audio-sound-test" onclick="audioSoundTest(this)">' +
    esc(t('audio.soundTestRun', 'Run on TV')) + '</button></div></div>';
}

async function audioSoundTest(btn) {
  if (!btn || btn.disabled) return;
  const orig = t('audio.soundTestRun', 'Run on TV');
  btn.disabled = true;
  btn.textContent = t('audio.soundTestRunning', 'Opening…');
  try {
    const ok = await sendCommand('soundTest');
    if (ok !== false) btn.textContent = t('audio.soundTestOpened', 'Opened on TV');
  } catch (e) {
    btn.textContent = orig;
  }
  setTimeout(() => {
    btn.textContent = orig;
    if (btn.isConnected) btn.disabled = false;
  }, 2500);
}

// The sound rows, grouped into core Sound, Tuning & volume, AV sync and each
// input's audio format. A poll leaves a setting being changed alone.
function renderAudioSettings(settings, fromPoll) {
  const rows = settings.lgSettings || [];
  const focused = document.activeElement && document.activeElement.closest('#audio-settings [data-lgs]');
  const focusedId = focused && focused.dataset.lgs;
  const soundRows = rows.filter(r => r.section === 'sound');
  const formatRows = rows.filter(r => r.column === 'audioFormat');
  const core = soundRows.filter(r => !r.group);
  const tuning = soundRows.filter(r => r.group === 'tuning');
  const bands = rows.filter(r => r.section === 'equaliser');
  const avsync = soundRows.filter(r => r.group === 'avsync');
  const soundTestHtml = renderAudioSoundTestRow(settings.soundTestAvailable);
  const hasAny = soundRows.length || formatRows.length || !!soundTestHtml;
  q('audio-sound-head').hidden = !hasAny;

  const sections = [];
  if (core.length) sections.push('<div class="prot-table">' + core.map(renderAudioSettingRow).join('') + '</div>');
  if (tuning.length || soundTestHtml) {
    sections.push('<div class="pv-g">' + esc(t('audio.group.tuning', 'Tuning & volume')) + '</div>' +
      '<div class="prot-table">' + tuning.map(renderAudioSettingRow).join('') + soundTestHtml + '</div>');
  }
  if (bands.length) {
    // When it is greyed out, the reason is said once rather than on each band.
    const off = bands.find(r => r.active === false);
    sections.push('<div class="pv-g">' + esc(t('audio.group.equaliser', 'Equaliser')) + '</div>' +
      (off ? '<div class="pv-sub">' + esc(lgsInactive(off)) + '</div>' : '') +
      '<div class="prot-table">' + bands.map(r => renderAudioSettingRow(r).replace(' ' + esc(lgsInactive(r)), '')).join('') + '</div>');
  }
  if (avsync.length) {
    sections.push('<div class="pv-g">' + esc(t('audio.group.avsync', 'AV sync')) + '</div>' +
      '<div class="prot-table">' + avsync.map(renderAudioSettingRow).join('') + '</div>');
  }
  if (formatRows.length) {
    sections.push('<div class="pv-g">' + esc(t('audio.group.hdmiFormat', 'HDMI audio formats')) + '</div>' +
      '<div class="prot-table">' + formatRows.map(renderAudioSettingRow).join('') + '</div>');
  }

  // A read-only TV's controls are drawn disabled, so that is part of what is compared.
  const html = sections.join('') + (settings.writable ? '' : '<!-- read-only -->');
  if (fromPoll && q('audio-settings').audioHtml !== html && audioSettingsBusy()) return;
  if (!audioSetHtml(q('audio-settings'), html, !fromPoll)) return;
  if (!settings.writable) q('audio-settings').querySelectorAll('button,select,input').forEach(el => { el.disabled = true; });
  if (focusedId) {
    const next = q('audio-settings').querySelector('[data-lgs="' + focusedId + '"]');
    if (next && !next.disabled) next.focus({ preventScroll: true });
  }
}

function nativeDtsDescription(helper) {
  if (helper.active) {
    if (helper.hdCarrierActive) {
      if (helper.hdPayloadActive) return t('audio.nativeHdActive', 'DTS-HD forwarding is active. Complete DTS-HD MA or DTS:X frames are being sent over eARC. Check the receiver’s incoming format to confirm reception.');
      if (helper.hdReady && helper.stream && helper.stream.coreOnlyFrames > 0)
        return t('audio.nativeHdCore', 'The current stream is forwarding DTS core only.');
      return t('audio.nativeHdPreparing', 'Preparing DTS-HD output. Playback is muted while the output settles.');
    }
    return t('audio.overrideActive', 'The helper reports an active compressed forwarding route. Check the receiver’s incoming format to confirm DTS reception.');
  }
  if (helper.running) return (helper.mode === 'hd'
    ? t('audio.nativeHdWaiting', 'Enabled for TV apps with DTS-HD MA and DTS:X forwarding over eARC.')
    : t('audio.nativeWaiting', 'Enabled for TV apps using the shared audio pipeline. Forwards 48 kHz DTS core over eARC; DTS-HD extensions are not forwarded.')) +
    (helper.lastError ? ' ' + t('audio.nativeRefused', 'The last DTS stream was refused, so it did not play: {reason}', { reason: helper.lastError }) : '');
  return t('audio.overrideStopped', 'Enabled, but its service is not running. Disable the override before retrying.');
}

function renderAudioOverride() {
  const st = audioState;
  const helper = st.override;
  const on = helper.enabled || helper.running === true || helper.needsRestore === true;
  const btn = q('audio-override');
  q('audio-forwarding').hidden = !helper.offered;
  const dts = st.tv.formats.find(f => f.id === 'dts');
  btn.disabled = audioChanging || helper.busy || !st.writable || !(helper.available || helper.canDisable);
  btn.setAttribute('aria-pressed', String(on));
  btn.className = 'pill pill-toggle ' + (audioArmed ? 'warn' : on ? 'good' : 'idle');
  btn.textContent = audioChanging || helper.busy ? t('audio.changing', 'Changing…') : audioArmed ? t('audio.confirm', 'Press again to enable') :
    on ? t('audio.disable', 'Disable override') : helper.available ? t('audio.enable', 'Enable override') : t('audio.unavailable', 'Unavailable');
  q('audio-override-desc').textContent = on && !helper.verified ? helper.reason : helper.needsRestore
    ? t('audio.nativeRestore', 'A previous change needs restoration. Disable forwarding before enabling it again.') : on
    ? helper.backend === 'native-apps' ? nativeDtsDescription(helper)
      : helper.active ? t('audio.overrideActive', 'The helper reports an active compressed forwarding route. Check the receiver’s incoming format to confirm DTS reception.')
        : helper.running ? t('audio.overrideWaiting', 'Running and waiting for a matching DTS input on HDMI 3 over eARC.')
          : t('audio.overrideStopped', 'Enabled, but its service is not running. Disable the override before retrying.')
    : helper.available ? helper.backend === 'native-apps'
      ? helper.mode === 'hd'
        ? t('audio.nativeHdReady', 'Enable experimental DTS-HD MA and DTS:X forwarding for TV apps. Requires eARC, Pass Through and a DTS-HD receiver. Enabling restarts TV playback.')
        : t('audio.nativeReady', 'Enable DTS core forwarding for TV apps through the shared audio pipeline. Enabling restarts TV media playback. Requires eARC and Pass Through.')
      : t('audio.overrideReady', 'Experimental HDMI 3 to eARC forwarding is available with the checked helper. Changing it can briefly interrupt HDMI audio.')
      : dts && dts.advertised === true && st.tv.dtsDecoder === true
        ? t('audio.overrideNative', 'The TV already advertises DTS and has LG’s DTS decoder. Use its native audio settings first. No experimental forwarding profile is offered for this TV.')
        : helper.reason || t('audio.overrideUnknown', 'No validated DTS forwarding helper is available for this TV.');
}

async function audioOverride() {
  if (!audioState || audioChanging) return;
  const on = !(audioState.override.enabled || audioState.override.running === true || audioState.override.needsRestore === true);
  if (on && !audioArmed) {
    audioArmed = true;
    renderAudioOverride();
    clearTimeout(audioArmTimer);
    audioArmTimer = setTimeout(() => { audioArmed = false; if (audioState) renderAudioOverride(); }, 5000);
    return;
  }
  clearTimeout(audioArmTimer);
  audioArmed = false;
  audioChanging = true;
  // A read started before this write must not replace its confirmed result.
  ++audioRevision;
  clearTimeout(audioTimer);
  q('audio-refresh').disabled = true;
  renderAudioOverride();
  audioError('');
  try {
    const result = await audioRequest({ enabled: on });
    const writable = audioState.writable;
    const settings = result.status.settings;
    if (settings && audioState.settings && settings.soundOutput === audioState.settings.soundOutput) {
      result.status.outputMode = audioState.outputMode;
    }
    audioState = result.status;
    audioState.writable = writable;
    renderAudio();
  } catch (e) { audioError(e.message); }
  finally { audioChanging = false; renderAudioOverride(); loadAudio(true); }
}
