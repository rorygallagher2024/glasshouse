// Which network soundbar is the TV's: one or none, with only its own section below.
let soundSystemData = null;
let soundSystemBusy = false;
let soundSystemError = '';
let soundSystemPreview = null;
const soundSystemReads = new Map();

function soundSystemShows(make) {
  return !soundSystemBusy && !soundSystemPreview?.loading && activeTab === 'audio' && !document.hidden && q('audio-system').open && soundSystemData?.make === make;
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

function soundbarLabel({ name, pname, host }) {
  const label = [name, pname].filter(Boolean).join(' — ');
  return label ? label + ' (' + host + ')' : host;
}

// The speakers a search found. Kept across status polls: only an explicit Connect starts pairing.
function soundbarChoices(make, speakers) {
  const picker = q('audio-' + make + '-picker');
  picker.options.length = 1;
  for (const speaker of speakers) picker.add(new Option(soundbarLabel(speaker), speaker.host));
  q('audio-' + make + '-choices').hidden = !speakers.length;
}

function soundbarChoose(make, host) {
  q('audio-' + make + '-host').value = host;
  soundbarFieldError('audio-' + make + '-host', '');
}

function soundSystemRender() {
  const make = soundSystemData?.make || 'none';
  const select = q('audio-system-make');
  select.value = make;
  select.disabled = !soundSystemData?.writable || soundSystemBusy;
  q('audio-system-current').textContent = soundSystemData && make !== 'none' ? select.selectedOptions[0].textContent : '';
  const loading = soundSystemPreview?.loading || (soundSystemBusy && !soundSystemData);
  const placeholder = q('audio-system-loading');
  placeholder.hidden = !loading;
  placeholder.classList.toggle('sonos', make === 'sonos');
  for (const [name, id] of [['bose', 'audio-bose'], ['lg', 'audio-bar'], ['sonos', 'audio-sonos']]) q(id).hidden = loading || make !== name;
  q('audio-system-error').textContent = soundSystemError;
  q('audio-system-error').hidden = !soundSystemError;
}

// Keep the first read separate from live updates. Opening the section during
// that read, or returning to Audio before it finishes, shares the request.
async function soundSystemPreload(make) {
  const preview = { make, loading: true };
  soundSystemPreview = preview;
  soundSystemRender();
  let read = soundSystemReads.get(make);
  if (!read) {
    read = make === 'bose' ? boseRequest() : make === 'sonos' ? sonosRequest() : soundbarRequest();
    soundSystemReads.set(make, read);
  }
  try {
    await read;
  } finally {
    soundSystemReads.delete(make);
    if (soundSystemPreview === preview) {
      preview.loading = false;
      preview.updated = Date.now();
      soundSystemRender();
      soundSystemViewChanged();
    } else if (soundSystemPreview?.make !== make) soundSystemRelease(make);
  }
}

function soundSystemRelease(make) {
  if (make === 'bose') boseData = null;
  if (make === 'sonos') sonosData = null;
  if (make === 'lg') {
    soundbarDevice = null;
    soundbarTVVolume = null;
    soundbarHalted = false;
    soundbarRetryDelay = 0;
  }
}

function soundSystemViewChanged() {
  const make = activeTab === 'audio' ? soundSystemData?.make : null;
  if (soundSystemPreview && soundSystemPreview.make !== make) {
    soundSystemRelease(soundSystemPreview.make);
    soundSystemPreview = null;
  }
  if (activeTab !== 'audio') soundSystemData = null;
  if (!soundSystemBusy && !document.hidden && q('audio-system').open && make && make !== 'none' && !soundSystemPreview) {
    soundSystemPreload(make);
  }
  soundbarViewChanged();
  sonosViewChanged();
  boseViewChanged();
}

document.addEventListener('visibilitychange', soundSystemViewChanged);

async function soundSystemRequest(make) {
  if (soundSystemBusy) return;
  soundSystemBusy = true;
  if (make) {
    q('audio-system-make').disabled = true;
    soundSystemViewChanged();
  } else soundSystemRender();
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
