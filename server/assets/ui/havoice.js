'use strict';
// The Home Assistant tab's Voice section: the switch that puts Home Assistant
// voice on the remote's microphone button, and the Assist pipeline it uses.
// Shown only where the TV has LG's voice input and Home Assistant is set up.

let haVoiceState = null;
let haVoiceBusy = false;
let haVoiceMsgTimer = null;

function setHaVoiceMsg(text, kind) {
  const el = q('ha-voice-msg');
  if (!el) return;
  el.textContent = text || '';
  el.className = kind ? 'cfg-msg ' + kind : 'cfg-msg';
  clearTimeout(haVoiceMsgTimer);
  if (text && kind !== 'bad') {
    haVoiceMsgTimer = setTimeout(() => { el.textContent = ''; el.className = 'cfg-msg'; }, 4000);
  }
}

function renderHaVoice() {
  const st = haVoiceState;
  const sec = q('ha-voice-section');
  const goal = q('ha-goal-voice');
  const shown = !!(st && st.supported && st.configured);
  if (goal) goal.hidden = !(st && st.supported);
  if (!sec) return;
  sec.hidden = !shown;
  if (!shown) return;
  const writable = !!st.writable && !haVoiceBusy;
  const btn = q('ha-voice-btn');
  if (btn) {
    updateToggle(btn, { cls: st.on ? 'good' : 'idle', label: st.on ? t('common.on', 'On') : t('common.off', 'Off'), on: st.on });
    btn.disabled = !writable;
  }
  const note = q('ha-voice-note');
  if (note) {
    let text;
    // webOS 11: the microphone (AI) button only, read from the remote itself.
    if (st.micOnly) text = st.on
      ? t('ha.voice.onMicOnly', 'Hold the microphone or AI button, speak, and let go.')
      : t('ha.voice.offMicOnly', 'Turning it on has the microphone or AI button listen for Home Assistant. LG\'s voice input stays running for it.');
    else if (st.on && !st.micKey) text = t('ha.voice.onOtherKey', 'On another button, set on the Remote tab.');
    else if (st.on) text = t('ha.voice.onDesc', 'Hold the button, speak, and let go. Turning it off puts back what the button did before.');
    else text = t('ha.voice.offDesc', 'Turning it on sets the microphone button to Home Assistant voice. LG\'s voice input stays running for it.');
    note.textContent = text;
  }
  const sel = q('ha-voice-pipeline');
  const pipeNote = q('ha-voice-pipeline-note');
  if (sel) {
    const list = Array.isArray(st.pipelines) ? st.pipelines : [];
    const preferred = list.find(p => p.id === st.preferred);
    const def = preferred
      ? t('ha.voice.preferredNamed', 'Preferred ({name})', { name: preferred.name })
      : t('ha.voice.preferred', 'Preferred');
    const opts = ['<option value="">' + esc(def) + '</option>'];
    list.forEach(p => {
      opts.push('<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>');
    });
    // A pipeline chosen before but gone from Home Assistant still shows, so the choice is not lost silently.
    if (st.pipeline && !list.some(p => p.id === st.pipeline)) {
      opts.push('<option value="' + esc(st.pipeline) + '">' + esc(t('ha.voice.missing', 'Not in Home Assistant now')) + '</option>');
    }
    sel.innerHTML = opts.join('');
    sel.value = st.pipeline || '';
    sel.disabled = !writable || (!list.length && !st.pipeline);
  }
  if (pipeNote) {
    pipeNote.textContent = st.pipelinesError
      ? t('ha.voice.noPipelines', 'Home Assistant did not list its pipelines. Its preferred one is used.')
      : t('ha.voice.pipelineDesc', 'Which of Home Assistant\'s voice assistants hears it: its speech-to-text, language and conversation agent.');
  }
}

async function loadHaVoice() {
  try {
    const r = await fetch(api('/api/havoice/settings'));
    const j = await r.json();
    if (!j || !j.ok) return;
    haVoiceState = j;
    renderHaVoice();
  } catch (e) {}
}

async function haVoiceSave(body) {
  if (!haVoiceState || !haVoiceState.writable || haVoiceBusy) return;
  haVoiceBusy = true;
  renderHaVoice();
  try {
    const r = await fetch(api('/api/havoice/settings'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const j = await r.json();
    if (!j || !j.ok) setHaVoiceMsg((j && j.error) || t('mqtt.saveFailed', 'Save failed'), 'bad');
    else setHaVoiceMsg(t('ha.bar.saved', 'Saved.'), 'good');
  } catch (e) {
    setHaVoiceMsg(e.message, 'bad');
  } finally {
    haVoiceBusy = false;
    await loadHaVoice();
    // The Remote tab shows the microphone button's new setting.
    if (typeof refreshRemoteKeys === 'function' && typeof appsData !== 'undefined' && appsData) refreshRemoteKeys();
  }
}

function haVoiceToggle() {
  if (!haVoiceState) return;
  haVoiceSave({ on: !haVoiceState.on });
}

function haVoicePipeline(id) {
  haVoiceSave({ pipeline: id || '' });
}
