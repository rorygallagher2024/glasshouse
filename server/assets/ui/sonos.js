let sonosData = null;
let sonosBusy = false;
let sonosTimer = null;
let sonosError = '';

function sonosRender() {
  const device = sonosData && sonosData.device;
  const ready = sonosData && sonosData.writable && !sonosBusy;
  q('audio-sonos-model').textContent = device?.model || 'Sonos';
  q('audio-sonos-status').textContent = sonosError;
  q('audio-sonos-connect').disabled = !ready;
  q('audio-sonos-picker').disabled = !ready;
  soundbarConnectLabel('audio-sonos-connect', sonosData?.id);
  q('audio-sonos-forget').hidden = !(sonosData && sonosData.id);
  q('audio-sonos-forget').disabled = !ready;
  q('audio-sonos-readings').hidden = !device;
  if (!device) return;
  const format = device.source === 'tv' ? device.format : null;
  q('audio-sonos-format').textContent = format || (device.source === 'other' ? t('audio.sonos.other', 'Another source') :
    device.source === 'idle' ? t('audio.noInput', 'No audio') : t('audio.unavailable', 'Unavailable'));
  for (const mode of ['night', 'speech', 'loudness']) {
    const button = q('audio-sonos-' + mode);
    const value = device.modes[mode];
    button.parentElement.hidden = typeof value !== 'boolean';
    button.disabled = !ready || typeof value !== 'boolean';
    button.textContent = value ? t('common.on', 'On') : t('common.off', 'Off');
    button.setAttribute('aria-label', button.previousElementSibling.textContent);
    button.setAttribute('aria-pressed', String(value === true));
    button.classList.toggle('good', value === true);
    button.classList.toggle('idle', value !== true);
  }
}

function sonosErrorText(reason) {
  if (reason === 'several') return '';
  if (reason === 'notFound') return t('audio.sonos.notFound', 'No Sonos soundbar was found. Check that it is on and on the same network, or enter its address.');
  if (reason === 'address') return t('audio.bar.badAddress', 'Enter the local IPv4 address of the soundbar.');
  if (reason === 'save') return t('audio.bar.saveError', 'Could not save the soundbar connection.');
  if (reason === 'readback') return t('audio.bar.check', 'The soundbar could not confirm this setting.');
  if (reason === 'unsupported') return t('audio.sonos.unsupported', 'This address did not identify a supported Sonos soundbar.');
  return t('audio.bar.wrong', 'Check the address and reconnect the soundbar.');
}

async function sonosRequest(action) {
  if (sonosBusy) return;
  sonosBusy = true;
  const before = sonosData?.host;
  if (action?.action === 'connect' && !action.host) sonosError = t('audio.bt.finding', 'Searching…');
  sonosRender();
  try {
    const options = { cache: 'no-store' };
    if (action) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify({ ...action, id: sonosData?.id || '' });
    }
    const response = await fetch(api('/api/audio/sonos'), options);
    const result = await response.json();
    if (soundSystemPreview?.make === 'sonos') soundSystemPreview.updated = Date.now();
    if (typeof result.writable === 'boolean') sonosData = result;
    if (result.reason === 'several') soundbarChoices('sonos', result.list);
    else if (result.ok && ['connect', 'forget'].includes(action?.action)) soundbarChoices('sonos', []);
    const error = result.ok ? '' : sonosErrorText(result.reason);
    const atHost = action?.action === 'connect' && !['save', 'busy', 'disabled'].includes(result.reason);
    sonosError = atHost ? '' : error;
    if (action) soundbarFieldError('audio-sonos-host', atHost ? error : '');
    const input = q('audio-sonos-host');
    // Its address can be a new one. One being typed stays.
    const untouched = document.activeElement !== input && (!input.value || input.value.trim() === before);
    if (result.ok && (action?.action === 'forget' || action?.action === 'connect' || untouched)) {
      input.value = result.host || '';
    }
  } catch (error) {
    sonosError = error.message;
    if (sonosData) sonosData.device = null;
  } finally {
    sonosBusy = false;
    sonosRender();
  }
}

function sonosConnect() {
  sonosRequest({ action: 'connect', host: q('audio-sonos-host').value.trim() });
}

function sonosToggle(mode) {
  const value = sonosData?.device?.modes[mode];
  if (typeof value === 'boolean') sonosRequest({ action: 'set', mode, enabled: !value });
}

function sonosViewChanged() {
  clearInterval(sonosTimer);
  if (!soundSystemShows('sonos')) return;
  if (Date.now() - (soundSystemPreview?.updated || 0) >= 10000) sonosRequest();
  sonosTimer = setInterval(() => { if (sonosData?.id) sonosRequest(); }, 10000);
}
