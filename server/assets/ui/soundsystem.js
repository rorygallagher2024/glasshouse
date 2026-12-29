// Which network soundbar is the TV's: one or none, with only its own section below.
let soundSystemData = null;
let soundSystemBusy = false;
let soundSystemError = '';

function soundSystemShows(make) {
  return activeTab === 'audio' && !document.hidden && q('audio-system').open && soundSystemData?.make === make;
}

// What is wrong with an address typed, shown under it until it is changed. '' for nothing.
function soundbarFieldError(id, error) {
  q(id).setAttribute('aria-invalid', String(!!error));
  q(id + '-error').textContent = error;
  q(id + '-error').hidden = !error;
}

function soundbarConnectLabel(id, paired) {
  q(id).setAttribute('data-t', paired ? 'audio.bar.reconnect' : 'audio.bt.connect');
  q(id).textContent = paired ? t('audio.bar.reconnect', 'Reconnect') : t('audio.bt.connect', 'Connect');
}

function soundSystemRender() {
  const make = soundSystemData?.make || 'none';
  const select = q('audio-system-make');
  select.value = make;
  select.disabled = !soundSystemData?.writable || soundSystemBusy;
  q('audio-system-current').textContent = soundSystemData && make !== 'none' ? select.selectedOptions[0].textContent : '';
  for (const [name, id] of [['bose', 'audio-bose'], ['lg', 'audio-bar'], ['sonos', 'audio-sonos']]) q(id).hidden = make !== name;
  q('audio-system-error').textContent = soundSystemError;
  q('audio-system-error').hidden = !soundSystemError;
}

function soundSystemViewChanged() {
  soundbarViewChanged();
  sonosViewChanged();
  boseViewChanged();
}

async function soundSystemRequest(make) {
  if (soundSystemBusy) return;
  soundSystemBusy = true;
  q('audio-system-make').disabled = true;
  try {
    const response = await fetch(api('/api/audio/system'), make ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ make })
    } : { cache: 'no-store' });
    const result = await response.json();
    if (typeof result.writable === 'boolean') soundSystemData = result;
    soundSystemError = result.ok ? '' : t('audio.bar.saveError', 'Could not save the soundbar connection.');
    // It decides whether the sound system's volume is offered.
    if (make && result.ok) loadAudioVolume();
  } catch (error) {
    soundSystemError = error.message;
  } finally {
    soundSystemBusy = false;
    soundSystemRender();
    soundSystemViewChanged();
  }
}
