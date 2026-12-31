let sonosData = null;
let sonosBusy = false;
let sonosTimer = null;
let sonosError = '';
let sonosSearched = false;
let sonosFinding = null;

function sonosRender() {
  const device = sonosData && sonosData.device;
  const ready = sonosData && sonosData.writable && !sonosBusy;
  q('audio-sonos-model').textContent = device ? [device.room, device.model].filter(Boolean).join(' · ') : 'Sonos';
  q('audio-sonos-status').textContent = sonosFinding ? t('audio.bt.finding', 'Searching…') : sonosError;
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
  if (action) sonosFinding = null;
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
    if (result.ok && action?.action === 'forget') sonosSearched = false;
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
    sonosSearch();
  }
}

// With none connected, looks once each time the section is opened, and after Remove.
function sonosSearch() {
  if (sonosSearched || sonosBusy || !soundSystemShows('sonos') || !sonosData?.writable || sonosData.id) return;
  sonosSearched = true;
  sonosFind();
}

// Connect works meanwhile, for an address already known, and what this finds is then left out.
async function sonosFind() {
  const finding = sonosFinding = {};
  sonosError = '';
  sonosRender();
  let result = {};
  let failed = '';
  try {
    const response = await fetch(api('/api/audio/sonos'), {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'find', id: '' })
    });
    result = await response.json();
  } catch (error) {
    failed = error.message;
  }
  if (sonosFinding !== finding) return;
  sonosFinding = null;
  sonosError = failed;
  if (!failed && !result.ok && !q('audio-sonos-host').value.trim()) soundbarFieldError('audio-sonos-host', sonosErrorText(result.reason));
  sonosFound(result.list || []);
  sonosRender();
}

// The only one found is named and filled in, so Connect is all that is left. An address typed stays.
function sonosFound(list) {
  soundbarChoices('sonos', list.length > 1 ? list : []);
  if (list.length !== 1) return;
  sonosError = soundbarLabel(list[0]);
  if (!q('audio-sonos-host').value.trim()) soundbarChoose('sonos', list[0].host);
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
  if (!soundSystemShows('sonos')) {
    sonosFinding = null;
    if (q('audio-sonos-choices').hidden) sonosSearched = false;
    return;
  }
  if (Date.now() - (soundSystemPreview?.updated || 0) >= 10000) sonosRequest();
  sonosSearch();
  sonosTimer = setInterval(() => { if (sonosData?.id) sonosRequest(); }, 10000);
}
