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
        ${options.map(o => `<option value="${esc(o.id)}"${o.id === current ? ' selected' : ''}>${esc(o.title)}</option>`).join('')}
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
    await Promise.all([
      loadAudioSettings(revision, fromPoll === true),
      fromPoll === true ? null : loadAudioBluetooth(),
      loadAudioDlna()
    ]);
    if (revision !== audioRevision || activeTab !== 'audio') return;
    const st = await audioRequest();
    if (revision !== audioRevision) return;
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

function renderAudio() {
  const st = audioState;
  if (!st) return;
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
  const sourceText = source ? [
    source.codec,
    sourceChannels ? t('audio.channels', '{count} channels', { count: sourceChannels }) : null,
    sourceRate ? (sourceRate / 1000) + ' kHz' : null,
    sourceBitrate ? formatAudioBitrate(sourceBitrate) : null
  ].filter(Boolean).join(' · ') : noInput;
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
  const item = (label, value, detail, extra) => '<li><div class="audio-label">' + esc(label) + '</div><div class="audio-value">' + esc(value) + '</div>' +
    (detail ? '<div class="prot-desc">' + esc(detail) + '</div>' : '') + (extra || '') + '</li>';
  const metadata = st.live.hdmi;
  const metadataText = metadata ? [t('audio.channels', '{count} channels', { count: metadata.channels }),
    metadata.sampleRate ? (metadata.sampleRate / 1000) + ' kHz' : null].filter(Boolean).join(' · ') : '';
  const outDetailText = [st.live.output,
    st.live.tvDelayMs ? t('audio.tvDelay', 'TV audio delay: {ms} ms', { ms: st.live.tvDelayMs }) : null].filter(Boolean).join(' · ');
  audioSetHtml(q('audio-path'),
    item(t('audio.inputNow', 'Incoming audio'), sourceText, source && source.immersive || '', mapHtml) +
    (metadata ? item(t('audio.hdmiChannels', 'HDMI channel information'), metadataText,
      t('audio.hdmiMetadataHint', 'Channel metadata reported by the HDMI source. It can remain during a pause and does not confirm playback at the receiver.')) : '') +
    item(t('audio.outputNow', 'Sound output'), st.outputName || t('audio.unknown', 'Unknown'), outDetailText) +
    item(t('audio.receiverNow', 'Return channel'), linkText, [linkDetail, receiver.name, receiver.port
      ? t('audio.receiverPort', 'HDMI {port}', { port: receiver.port }) : null].filter(Boolean).join(' · ')));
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
  return lgsRow(r).replace(/<(select|button|input)\b/, '<$1 aria-label="' + esc(r.title) + '"');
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
    audioState = result.status;
    audioState.writable = writable;
    renderAudio();
  } catch (e) { audioError(e.message); }
  finally { audioChanging = false; renderAudioOverride(); loadAudio(true); }
}

let audioDlnaState = null;
let audioDlnaWritable = true;
let audioDlnaBusy = false;

function renderAudioDlna() {
  const st = audioDlnaState;
  const btn = q('audio-dlna-toggle');
  const statusEl = q('audio-dlna-status');
  const nameRow = q('audio-dlna-name-row');
  const nameInput = q('audio-dlna-name');
  const saveBtn = q('audio-dlna-save');
  if (!st || !btn) return;
  const on = !!st.enabled;
  btn.disabled = audioDlnaBusy || !audioDlnaWritable;
  btn.setAttribute('aria-pressed', String(on));
  btn.className = 'pill pill-toggle ' + (on ? 'good' : 'idle');
  btn.textContent = audioDlnaBusy ? t('audio.changing', 'Changing…') : (on ? t('common.on', 'On') : t('common.off', 'Off'));
  nameRow.hidden = !on;
  if (nameInput && document.activeElement !== nameInput) {
    nameInput.value = st.customName || '';
    nameInput.placeholder = st.defaultName || 'Glasshouse TV';
  }
  if (saveBtn) saveBtn.disabled = audioDlnaBusy || !audioDlnaWritable;
  if (!on) {
    statusEl.textContent = t('audio.dlna.off', 'Off. Turn on to make the TV discoverable on your network.');
  } else if (st.state === 'PLAYING' && (st.title || st.artist)) {
    const label = [st.artist, st.title].filter(Boolean).join(' - ');
    statusEl.textContent = t('audio.dlna.playing', 'Playing: {track}', { track: label });
  } else if (st.state === 'PAUSED_PLAYBACK' && (st.title || st.artist)) {
    const label = [st.artist, st.title].filter(Boolean).join(' - ');
    statusEl.textContent = t('audio.dlna.paused', 'Paused: {track}', { track: label });
  } else {
    statusEl.textContent = t('audio.dlna.ready', 'Ready as {name} on {ip}. Discoverable in Music Assistant and DLNA apps.', {
      name: st.name || 'Glasshouse TV', ip: st.ip || ''
    });
  }
}

async function loadAudioDlna() {
  try {
    const res = await fetch(api('/api/dlna/status'), { cache: 'no-store' });
    const r = await res.json();
    if (!res.ok || !r || !r.ok) return;
    audioDlnaState = r.status;
    audioDlnaWritable = r.writable !== false;
    renderAudioDlna();
    showAudioError('audio-dlna-error', t('audio.dlna.title', 'Music receiver (DLNA)'), '');
  } catch (e) {}
}

async function audioDlnaUpdate(body) {
  audioDlnaBusy = true;
  renderAudioDlna();
  showAudioError('audio-dlna-error', t('audio.dlna.title', 'Music receiver (DLNA)'), '');
  try {
    const res = await fetch(api('/api/dlna/config'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const r = await res.json();
    if (!res.ok || !r || !r.ok) throw new Error((r && r.error) || t('common.unknownError', 'unknown error'));
    audioDlnaState = r.status;
  } catch (e) {
    showAudioError('audio-dlna-error', t('audio.dlna.title', 'Music receiver (DLNA)'), e.message);
  } finally {
    audioDlnaBusy = false;
    renderAudioDlna();
  }
}

function audioDlnaToggle() {
  if (!audioDlnaState || audioDlnaBusy) return;
  audioDlnaUpdate({ enabled: !audioDlnaState.enabled });
}

function audioDlnaSaveName() {
  if (!audioDlnaState || audioDlnaBusy) return;
  const input = q('audio-dlna-name');
  audioDlnaUpdate({ name: input ? input.value.trim() : '' });
}
