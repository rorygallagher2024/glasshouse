// The Audio tab: LG's sound settings, what the TV and its receiver report, and
// the separately installed, version-locked DTS helper.
let audioState = null;
let audioTimer = null;
let audioRevision = 0;
let audioChanging = false;
let audioArmed = false;
let audioArmTimer = null;
let audioCapture = null;
let audioCaptureSamples = [];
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
    if (audioCapture) audioCapture.abort();
    return;
  }
  if (!audioCapture) audioTimer = setTimeout(() => loadAudio(true), 8000);
}

// As the page's other error banners (.err-note): what failed in bold, then why.
function audioError(message) {
  const el = q('audio-error');
  el.innerHTML = message ? `<b>${esc(t('audio.readFailed', 'The TV’s sound settings and audio readings could not be read.'))}</b>${esc(sentence(message))}` : '';
  el.hidden = !message;
}

async function audioRequest(body) {
  const res = await fetch(api(body ? '/api/audio' : '/api/audio?with=settings&sonos=c9'), body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  } : { cache: 'no-store' });
  const r = await res.json();
  if (!res.ok || !r || r.ok === false) throw new Error((r && r.error) || t('common.unknownError', 'unknown error'));
  return r;
}

// A poll (fromPoll true) leaves the Refresh button and any shown error alone.
async function loadAudio(fromPoll) {
  if (audioChanging || audioCapture) return;
  clearTimeout(audioTimer);
  audioTimer = null;
  const revision = ++audioRevision;
  const refresh = q('audio-refresh');
  if (fromPoll !== true) refresh.disabled = true;
  try {
    const st = await audioRequest();
    if (revision !== audioRevision) return;
    audioState = st;
    if (q('audio-now')) q('audio-now').hidden = false;
    q('audio-readings').hidden = false;
    renderAudio();
    renderAudioSettings(st.lgSettings || [], fromPoll === true);
    if (fromPoll !== true) {
      if (!audioChanging) audioError('');
      loadAudioBluetooth();
    }
  } catch (e) {
    if (revision === audioRevision) {
      audioState = null;
      audioArmed = false;
      clearTimeout(audioArmTimer);
      q('audio-override').disabled = true;
      if (q('audio-now')) q('audio-now').hidden = true;
      q('audio-readings').hidden = true;
      q('audio-sound-head').hidden = true;
      audioSetHtml(q('audio-settings'), '');
      audioError(e.message);
    }
  } finally {
    if (revision === audioRevision) {
      refresh.disabled = false;
      q('audio-readings').setAttribute('aria-busy', 'false');
      if (activeTab === 'audio') audioPolling(true);
    }
  }
}

function audioDeclaration(value) {
  return value === true ? t('audio.advertised', 'Advertised') :
    value === false ? t('audio.notAdvertised', 'Not advertised') : t('audio.unknown', 'Unknown');
}

function c9PcmLabel(info) {
  if (info.state === 'recovery') return t('audio.c9.recovery', 'Recovery needed');
  if (info.state === 'pending') return t('audio.c9.pending', 'Checking or restoring the profile');
  if (info.state === 'off') return t('common.off', 'Off');
  if (!info.port || info.selected.indexOf(info.port) === -1) return t('audio.c9.none', 'No profile for this input');
  return info.verified.indexOf(info.port) !== -1 ? 'PCM 5.1 · 48 kHz' : t('audio.c9.waiting', 'Waiting for verification');
}

function c9HdmiReading(hdmi) {
  if (!hdmi) return t('audio.unknown', 'Unknown');
  return [
    t('audio.channels', '{count} channels', { count: hdmi.channels }),
    hdmi.sampleRate ? hdmi.sampleRate / 1000 + ' kHz' : '',
    Number.isInteger(hdmi.channelAllocation) ? t('audio.c9.allocation', 'Allocation {code}',
      { code: '0x' + hdmi.channelAllocation.toString(16).padStart(2, '0') }) : ''
  ].filter(Boolean).join(' · ');
}

function c9SonosReading(st) {
  const bar = st.sonos && st.sonos.device;
  return bar && bar.source === 'tv' && bar.format ? bar.format : t('audio.unknown', 'Unknown');
}

function c9CaptureReading(st, timestamp) {
  if (!st) return timestamp + ' · ' + t('audio.c9.captureUnavailable', 'Sample unavailable');
  const port = st.tv && st.tv.input;
  return [
    timestamp,
    port ? t('audio.receiverPort', 'HDMI {port}', { port }) : t('audio.unknown', 'Unknown'),
    t('audio.c9.captureHdmi', 'HDMI: {reading}', { reading: c9HdmiReading(st.live && st.live.hdmi) }),
    t('audio.c9.captureSonos', 'Sonos: {reading}', { reading: c9SonosReading(st) })
  ].join(' · ');
}

function renderC9Capture() {
  q('audio-c9-capture').textContent = audioCapture
    ? t('audio.c9.captureStop', 'Stop capture') : t('audio.c9.captureStart', 'Capture audio readings');
  const results = q('audio-c9-capture-results');
  results.hidden = audioCaptureSamples.length === 0;
  results.textContent = audioCaptureSamples.join('\n');
}

async function requestC9Reading(signal) {
  const response = await fetch(api('/api/audio?with=reading'), { cache: 'no-store', signal });
  return response.ok ? response.json() : null;
}

async function captureC9Audio() {
  if (audioCapture) {
    audioCapture.abort();
    return;
  }
  if (!audioState || !audioState.c9Pcm || audioChanging) return;
  const controller = new AbortController();
  audioCapture = controller;
  audioCaptureSamples = [];
  clearTimeout(audioTimer);
  ++audioRevision;
  q('audio-refresh').disabled = true;
  q('audio-c9-capture-status').textContent = t('audio.c9.captureRunning', 'Capturing audio readings…');
  renderC9Capture();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    while (!controller.signal.aborted && !document.hidden && audioCaptureSamples.length < 8) {
      let st = null;
      try { st = await requestC9Reading(controller.signal); }
      catch (e) { /* Record a gap when a read fails. */ }
      if (controller.signal.aborted) break;
      audioCaptureSamples.push(c9CaptureReading(st, new Date().toISOString()));
      renderC9Capture();
      if (audioCaptureSamples.length < 8) await new Promise(resolve => setTimeout(resolve, 1500));
    }
  } finally {
    clearTimeout(timeout);
    audioCapture = null;
    q('audio-refresh').disabled = false;
    q('audio-c9-capture-status').textContent = audioCaptureSamples.length
      ? t('audio.c9.captureFinished', 'Audio capture finished.')
      : t('audio.c9.captureEmpty', 'No readings captured.');
    renderC9Capture();
    if (activeTab === 'audio') audioPolling(true);
  }
}

async function copyC9Audio() {
  const st = audioState;
  if (!st || !st.c9Pcm) return;
  const port = st.c9Pcm.port;
  const label = t('audio.unknown', 'Unknown');
  const lines = [
    [t('tv.system.model', 'Model'), [st.identity.model, st.identity.firmware].filter(Boolean).join(' · ')],
    [t('audio.c9.input', 'Selected input'), port ? 'HDMI ' + port : label],
    [t('audio.c9.profile', 'C9 PCM profile'), c9PcmLabel(st.c9Pcm)],
    [t('audio.hdmiChannels', 'HDMI channel information'), c9HdmiReading(st.live.hdmi)],
    [t('audio.sonos.signal', 'Audio format reported by Sonos'), c9SonosReading(st)],
    [t('audio.receiverNow', 'Return channel'), st.receiver.link === 'ARC' || st.receiver.link === 'eARC' ? st.receiver.link : label]
  ];
  try {
    const snapshot = lines.map(line => line.join(': '));
    const capture = audioCaptureSamples.length
      ? ['', t('audio.c9.captureLog', 'Audio capture (UTC)'), ...audioCaptureSamples] : [];
    await copyToClipboard(snapshot.concat(capture).join('\n'));
    q('audio-c9-copy-status').textContent = t('audio.c9.copied', 'Audio diagnostics copied');
  } catch (error) {
    q('audio-c9-copy-status').textContent = t('compat.copyFailed', 'Could not copy');
  }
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
  const profile = st.c9Pcm;
  const active = profile && profile.port ? 'HDMI ' + profile.port : '';
  const profiles = profile ? profile.verified.map(port => 'HDMI ' + port).join(', ') : '';
  const bar = st.sonos && st.sonos.device;
  q('audio-c9-copy').hidden = !profile;
  if (profile) renderC9Capture();
  audioSetHtml(q('audio-path'),
    item(t('audio.inputNow', 'Incoming audio'), sourceText, source && source.immersive || '', mapHtml) +
    (metadata ? item(t('audio.hdmiChannels', 'HDMI channel information'), metadataText,
      t('audio.hdmiMetadataHint', 'Channel metadata reported by the HDMI source. It can remain during a pause and does not confirm playback at the receiver.')) : '') +
    item(t('audio.outputNow', 'Sound output'), st.outputName || t('audio.unknown', 'Unknown'), outDetailText) +
    item(t('audio.receiverNow', 'Return channel'), linkText, [linkDetail, receiver.name, receiver.port
      ? t('audio.receiverPort', 'HDMI {port}', { port: receiver.port }) : null].filter(Boolean).join(' · ')) +
    (profile ? item(t('audio.c9.profile', 'C9 PCM profile'), c9PcmLabel(profile), active) : '') +
    (profiles ? item(t('audio.c9.verified', 'Verified inputs'), profiles, '') : '') +
    (st.sonos ? item(t('audio.sonos.signal', 'Audio format reported by Sonos'),
      (bar && bar.source === 'tv' && bar.format) || t('audio.unavailable', 'Unavailable'), '') : ''));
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

function renderAudioSoundTestRow() {
  if (!(audioState && audioState.soundTestAvailable)) return '';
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
    if (audioState && audioState.writable) btn.disabled = false;
  }, 2500);
}

// The sound rows, grouped into core Sound, Tuning & volume, AV sync and each
// input's audio format, live from the same read. A poll (fromPoll true) leaves
// a setting being changed alone.
function renderAudioSettings(rows, fromPoll) {
  const focused = document.activeElement && document.activeElement.closest('#audio-settings [data-lgs]');
  const focusedId = focused && focused.dataset.lgs;
  const soundRows = rows.filter(r => r.section === 'sound');
  const formatRows = rows.filter(r => r.column === 'audioFormat');
  const core = soundRows.filter(r => !r.group);
  const tuning = soundRows.filter(r => r.group === 'tuning');
  const avsync = soundRows.filter(r => r.group === 'avsync');
  const soundTestHtml = renderAudioSoundTestRow();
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
  const html = sections.join('') + (audioState.writable ? '' : '<!-- read-only -->');
  if (fromPoll && q('audio-settings').audioHtml !== html && audioSettingsBusy()) return;
  if (!audioSetHtml(q('audio-settings'), html, !fromPoll)) return;
  if (!audioState.writable) q('audio-settings').querySelectorAll('button,select,input').forEach(el => { el.disabled = true; });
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
