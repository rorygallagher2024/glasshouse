let boseData = null;
let boseBusy = false;
let boseError = '';
let bosePoll = null;
const BOSE_POLL_MS = 5000;
// Full reads again after one the soundbar answered in part. One that never answers is not asked for ever.
const BOSE_SETTING_RETRIES = 3;
let boseSettingRetries = 0;
let boseControlsStale = false;

function boseRender(statusOnly = false) {
  const ready = !!boseData?.writable && !boseBusy;
  const signingIn = !!boseData?.login;
  q('audio-bose-about').hidden = !!boseData?.paired && !signingIn && !boseData.signedOut;
  q('audio-bose-name').textContent = boseData?.name || 'Bose';
  q('audio-bose-status').textContent = boseError;
  boseStatusRender();
  boseSettingsRender(statusOnly);
  q('audio-bose-connect').disabled = !ready;
  q('audio-bose-picker').disabled = !ready;
  soundbarConnectLabel('audio-bose-connect', boseData?.paired);
  q('audio-bose-forget').hidden = !boseData?.paired;
  q('audio-bose-forget').disabled = !ready;
  q('audio-bose-login').hidden = !signingIn;
  q('audio-bose-finish').disabled = !ready;
  if (signingIn) q('audio-bose-link').href = boseData.login;
  else q('audio-bose-link').removeAttribute('href');
}

// How things are, and the one thing to do about it.
function boseStatusRender() {
  const now = boseData?.current || {};
  const paired = !!boseData?.paired;
  const answers = now.state === 'connected';
  q('audio-bose-readings').hidden = !paired;
  const hint = paired ? boseHint(now) : '';
  q('audio-bose-hint').textContent = hint;
  q('audio-bose-hint').hidden = !hint;
  if (!paired) return;
  q('audio-bose-answer').textContent = answers ? t('audio.bt.connected', 'Connected')
    : now.state === 'noAnswer' ? t('audio.bose.noAnswer', 'Not answering') : '—';
  q('audio-bose-model').textContent = boseData.model || '—';
  q('audio-bose-control').textContent = now.control === 'network' ? t('metrics.network', 'Network')
    : now.control === 'cec' ? 'HDMI-CEC' : '—';
  q('audio-bose-signin').textContent = boseData.signedOut ? t('audio.bose.ended', 'Ended')
    : now.state === 'denied' ? t('audio.bose.denied', 'Refused')
    : boseData.renewing ? t('audio.bose.renewing', 'Waiting for Bose') : t('audio.bose.valid', 'Valid');
}

function boseHint(now) {
  if (boseData.signedOut) return t('audio.bose.signedOut', 'Bose has ended the sign-in. Connect again to sign in.');
  if (now.state === 'denied') return t('audio.bose.deniedHint', 'The soundbar does not take this sign-in. Connect again with the Bose account it is set up with.');
  if (now.state === 'noAnswer') return t('audio.bose.noAnswerHint', 'Check that the soundbar is on and on the same network as the TV. Glasshouse tries again by itself, also at a new address.');
  if (boseData.renewing) return t('audio.bose.renewingHint', 'The TV has not reached Bose to renew the sign-in, and tries again by itself. Check its Internet connection.');
  if (now.control === 'off') return t('audio.bose.off', 'Switch on “{setting}” to set the soundbar’s volume over the network.', { setting: t('apps.remoteKeys.speakerBar', 'Show the sound system\'s volume') });
  if (now.control === 'other') return t('audio.bose.other', 'The TV’s sound is not going out over HDMI ARC, so the volume buttons are not the soundbar’s.');
  return '';
}

// Keep choices across status polls. Only an explicit Connect starts pairing.
function boseChoices(speakers) {
  const picker = q('audio-bose-picker');
  picker.options.length = 1;
  for (const { name, pname, host } of speakers) {
    const label = [name, pname].filter(Boolean).join(' — ');
    picker.add(new Option(label ? label + ' (' + host + ')' : host, host));
  }
  q('audio-bose-choices').hidden = !speakers.length;
}

function boseChoose(host) {
  q('audio-bose-host').value = host;
  soundbarFieldError('audio-bose-host', '');
}

function boseErrorText(reason) {
  if (reason === 'setting') return t('audio.bar.check', 'The soundbar could not confirm this setting.');
  if (reason === 'several') return '';
  if (reason === 'address') return t('audio.bar.badAddress', 'Enter the local IPv4 address of the soundbar.');
  if (reason === 'save') return t('audio.bar.saveError', 'Could not save the soundbar connection.');
  if (reason === 'paste') return t('audio.bose.badPaste', 'This is not the address the sign-in ended on. It starts with {start}', { start: 'https://app.bose.com/auth/callback?' });
  if (reason === 'expired') return t('audio.bose.expired', 'This sign-in can no longer be used. Connect again.');
  if (reason === 'cloud') return t('audio.bose.cloud', 'The TV could not reach Bose. Check its Internet connection and try again.');
  if (reason === 'speaker') return t('audio.bose.speaker', 'The soundbar did not answer. Connect again with the Bose account it is set up with.');
  if (reason === 'noAnswer') return t('audio.bose.noAnswer', 'Not answering');
  if (reason === 'notFound') return t('audio.bose.notFound', 'No Bose soundbar was found. Check that it is on and on the same network, or enter its address.');
  return t('audio.bar.wrong', 'Check the address and reconnect the soundbar.');
}

async function boseRequest(action) {
  if (boseBusy) return;
  const setting = action?.action === 'setting';
  const focusId = setting ? 'audio-bose-' + action.key : '';
  const restoreFocus = focusId && document.activeElement?.id === focusId;
  boseBusy = true;
  if (!setting) boseSettingRetries = 0;
  const before = boseData?.host;
  boseRender();
  try {
    const options = { cache: 'no-store' };
    if (action) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(action);
    }
    const response = await fetch(api(setting ? '/api/audio/bose' : '/api/audio/bose?settings=1'), options);
    const result = await response.json();
    if (setting && boseData?.current?.rows && result.current?.state === 'connected' && result.host === before && !result.login) {
      // The server confirms a change by reading the setting back.
      result.current.rows = boseData.current.rows.map(row =>
        result.ok && row.key === action.key ? { ...row, value: action.value } : row);
      result.current.partial = boseData.current.partial;
    }
    if (typeof result.writable === 'boolean') {
      boseData = result;
      if (soundSystemPreview?.make === 'bose') soundSystemPreview.updated = Date.now();
    }
    if (result.reason === 'several') boseChoices(result.list);
    else if (result.ok && ['connect', 'forget'].includes(action?.action)) boseChoices([]);
    const error = result.ok ? '' : boseErrorText(result.reason);
    const host = q('audio-bose-host');
    // A later poll can reach the saved address while the one just tried is still wrong.
    const otherHost = result.reason === 'noAnswer' && action?.host && action.host !== result.host && action.host === host.value.trim();
    const atHost = ['address', 'notFound'].includes(result.reason) || otherHost;
    const atAddress = result.reason === 'paste';
    boseError = atHost || atAddress || result.reason === 'noAnswer' ? '' : error;
    if (action && !['retry', 'setting'].includes(action.action)) {
      soundbarFieldError('audio-bose-host', atHost ? error : '');
      soundbarFieldError('audio-bose-address', atAddress ? error : '');
    }
    if (result.ok && ((action && !['retry', 'setting'].includes(action.action)) || host.value.trim() === before || (!host.value && document.activeElement !== host))) host.value = result.host || '';
    // The address holds a sign-in code: it does not stay on the page once used.
    if (!result.login && action?.action !== 'setting') q('audio-bose-address').value = '';
    // Pairing or removing one decides whether the sound system's volume is offered.
    if (result.ok && action && ['finish', 'forget'].includes(action.action)) loadAudioVolume();
  } catch (error) {
    boseError = error.message;
  } finally {
    boseBusy = false;
    boseRender();
    if (restoreFocus && document.activeElement === document.body) {
      document.getElementById(focusId)?.focus({ preventScroll: true });
    }
  }
}

function boseConnect() {
  boseRequest({ action: 'connect', host: q('audio-bose-host').value.trim() });
}

// Tries a soundbar that does not answer again at once. A read-only dashboard can only read.
function boseRefresh() {
  boseRequest(boseData?.writable && boseData.paired && !boseData.login ? { action: 'retry' } : undefined);
}

function boseFinish() {
  boseRequest({ action: 'finish', address: q('audio-bose-address').value.trim() });
}

// How it is now, read again while it shows: a soundbar unplugged or back says so by itself.
async function boseReadAgain() {
  if (!soundSystemShows('bose')) return;
  const before = boseData;
  const preview = soundSystemPreview;
  if (preview?.reading) return;
  if (!boseBusy) {
    if (preview) preview.reading = true;
    try {
      const previous = before?.current?.rows;
      if (!previous) boseSettingRetries = 0;
      const again = !!previous && !!before.current.partial && boseSettingRetries < BOSE_SETTING_RETRIES;
      if (again) boseSettingRetries++;
      const view = previous && !again ? 'live' : '1';
      const result = await (await fetch(api('/api/audio/bose?settings=' + view), { cache: 'no-store' })).json();
      // Not over what a button did meanwhile.
      if (preview === soundSystemPreview && !boseBusy && boseData === before && typeof result.writable === 'boolean') {
        const host = q('audio-bose-host');
        // Its address can be a new one. One being typed stays.
        if (host.value.trim() === before?.host && document.activeElement !== host) host.value = result.host || '';
        const same = previous && result.current?.rows && result.host === before.host && result.name === before.name;
        const live = same && !again;
        if (live) {
          result.current.rows.push(...previous.filter(row => row.key !== 'input' && row.key !== 'format'));
          result.current.partial = before.current.partial;
        } else if (same && result.current.partial) {
          // Another setting can go unanswered this time: what was read before stays.
          const read = result.current.rows.map(row => row.key);
          result.current.rows.push(...previous.filter(row => !read.includes(row.key)));
        } else if (previous && !same && result.current) delete result.current.rows;
        boseData = result;
        if (preview) preview.updated = Date.now();
        boseRender(live && result.writable === before.writable);
      }
    } catch (error) { /* asked again below */ }
    finally { if (preview) preview.reading = false; }
  }
  if (preview === soundSystemPreview) bosePollLater();
}

function bosePollLater() {
  clearTimeout(bosePoll);
  bosePoll = soundSystemShows('bose') ? setTimeout(boseReadAgain, BOSE_POLL_MS) : null;
}

function boseViewChanged() {
  if (soundSystemShows('bose') && !bosePoll && Date.now() - (soundSystemPreview?.updated || 0) >= BOSE_POLL_MS) {
    boseReadAgain();
  } else bosePollLater();
}

function boseInputLabel(value) {
  switch (String(value).toUpperCase()) {
    case 'ARC': case 'HDMI_ARC': return 'HDMI ARC';
    case 'EARC': case 'HDMI_EARC': return 'HDMI eARC';
    case 'BT': case 'BLUETOOTH': return 'Bluetooth';
    case 'LINE_IN': return t('audio.bose.lineIn', 'Line in');
    case 'OPTICAL': return t('audio.bose.optical', 'Optical');
    default: return String(value);
  }
}

function boseSettingsRender(statusOnly = false) {
  if (boseControlsStale) statusOnly = false;
  const panel = q('audio-bose-settings');
  const details = q('audio-bose-details');
  const rows = boseData?.current?.rows || [];
  const labels = {
    input: t('game.input', 'Input'), format: t('audio.format', 'Format'),
    rears: t('audio.bose.rears', 'Rear speakers'), subs: t('audio.bar.woofer', 'Subwoofer'),
    mode: t('audio.bose.dialog', 'Dialogue mode'), eqSelect: 'ADAPTiQ',
    bass: t('audio.bar.bass', 'Bass'), treble: t('audio.bar.treble', 'Treble'),
    center: t('audio.bar.center', 'Center level'), surround: t('audio.bar.rear', 'Rear level'),
    subwooferGain: t('audio.bar.woofer', 'Subwoofer'), avSync: t('audio.bar.delay', 'Audio delay (ms)')
  };
  const byKey = new Map(rows.map(row => [row.key, row]));
  const host = boseData?.host;
  const readings = [], controls = [];
  for (const [key, caption] of Object.entries(labels)) {
    const row = byKey.get(key);
    if (!row || (statusOnly && row.writable && boseData.writable)) continue;
    const id = 'audio-bose-' + key;
    const writable = row.writable && boseData.writable;
    const item = document.createElement('div');
    item.className = 'soundbar-row';
    const label = document.createElement(writable ? 'label' : 'span');
    label.textContent = caption;
    item.append(label);
    const change = value => boseRequest({ action: 'setting', host, key, value });
    const display = value => row.min < 0 && value > 0 ? '+' + value : String(value);
    const enabled = row.value === 'DIALOG' || row.value === 'EQ_AIQ_A';
    const text = row.options ? soundbarChoice(key, enabled) : display(row.value);
    if (!writable) {
      const reading = document.createElement('b');
      reading.textContent = key === 'input' ? boseInputLabel(row.value) : text;
      item.append(reading);
      readings.push(item);
      continue;
    }
    label.htmlFor = id;
    if (row.options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = id;
      button.className = 'pill pill-toggle ' + (enabled ? 'good' : 'idle');
      button.setAttribute('aria-pressed', String(enabled));
      button.setAttribute('aria-label', caption);
      button.textContent = text;
      button.onclick = () => change(row.options[enabled ? 0 : 1]);
      item.append(button);
    } else item.append(soundbarRange(row, id, change, display));
    item.querySelector('input,button').disabled = boseBusy;
    controls.push(item);
  }
  details.replaceChildren(...readings);
  if (statusOnly) return;
  panel.hidden = !controls.length;
  // Not under a control in use. Disabled ones are not, and would stay disabled.
  boseControlsStale = !boseBusy && panel.matches(':focus-within, :active') && !panel.querySelector(':disabled');
  if (!boseControlsStale) q('audio-bose-rows').replaceChildren(...controls);
}
