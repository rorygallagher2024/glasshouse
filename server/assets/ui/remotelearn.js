// The Remote tab waits for one press at a time. Aborting closes that request.
let rkListen = null, rkDeadline = null;

function rkSetAdjust(on) {
  rkCancelLearning();
  closeRemoteKeyPicker(false, false);
  rkAdjust = on;
  rkPlace = '';
  q('disc-remotekeys').open = true;
  renderRemoteKeys(appsData);
  q(on ? 'rk-layout-tab' : 'rk-buttons-tab').focus();
}

function fitRemoteLabels(handset) {
  for (const label of handset.querySelectorAll('.rk-custom')) {
    // Measured with words kept whole, so that a short name shrinks instead of breaking in the middle.
    label.style.overflowWrap = 'normal';
    for (let size = 16; size > 6 && (label.offsetHeight > label.parentNode.clientHeight - 2 ||
      label.scrollWidth > label.parentNode.clientWidth - 6); size--) {
      label.style.fontSize = (size - 1) + 'px';
    }
    label.style.overflowWrap = '';
  }
}

function renderRemotePlace(panel, cap) {
  const extra = cap.hasAttribute('data-extra');
  const action = (id, click, icon, title, hint) => `<button type="button" class="rk-edit-action" onclick="${click}"
    aria-labelledby="rk-action-${id}" aria-describedby="rk-hint-${id}" aria-haspopup="dialog">
    <svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>
    <span><strong id="rk-action-${id}">${esc(title)}</strong><span class="sub" id="rk-hint-${id}">${esc(hint)}</span></span>
    <svg class="rk-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg></button>`;
  if (cap.dataset.moved) panel.insertAdjacentHTML('beforeend', `<p class="sub">${esc(t('remote.adjust.moved',
    'On your remote, {key} sits where the drawing shows {place}.', { key: rkKeyName(cap.dataset.press), place: cap.dataset.moved }))}</p>`);
  panel.insertAdjacentHTML('beforeend', `<p class="sub">${esc(t('remote.adjust.question', 'What is wrong here?'))}</p><div class="rk-edit-actions">
    ${extra ? '' : action('learn', 'rkLearnPlace()', '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
      t('remote.profile.bind', 'Change button position'), t('remote.profile.bindDesc', 'Press it on your remote.'))}
    ${action('rename', 'rkRenamePlace()', '<path d="m4 20 4.5-1 11-11-3.5-3.5-11 11L4 20ZM14 6.5 17.5 10M12 20h8"/>',
      t('remote.profile.relabel', 'Edit button label'), t('remote.profile.renameDesc', 'Type the name printed on your remote.'))}
    ${action('reset', "rkResetButton()", '<path d="M3 5v6h6M3.5 11a8.5 8.5 0 1 1 2.2 7"/>',
      extra ? t('common.remove', 'Remove') : t('remote.profile.recognised', 'Restore original button'),
      extra ? t('remote.profile.resetExtraDesc', 'Remove this extra button and its assignments.') :
        t('remote.profile.resetPlaceDesc', 'The assignments stay.'))}
    </div>`);
}

function rkRemoteError(code) {
  if (code === 'unavailable') return t('remote.unavailable', 'This remote cannot learn extra buttons right now.');
  if (code === 'place') return t('remote.learn.place', 'This place has no Glasshouse key.');
  if (code === 'busy') return t('remote.learn.busy', 'A button test is already running.');
  if (code === 'remote') return t('remote.learn.wrongRemote', 'Press a button on the remote shown here.');
  if (code === 'firmware') return t('remote.learn.firmware', 'The TV firmware version is unavailable.');
  if (code === 'full') return t('remote.learn.extraFull', 'All four extra buttons are in use.');
  return t('apps.pages.saveFailed', 'Could not save it');
}

async function rkEditLayout(body, preview = false) {
  rkCancelLearning();
  const status = q('rk-learn-status');
  status.textContent = '';
  try {
    const res = await fetch(api('/api/remotekeys/layout'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!data.ok) return showErr(rkRemoteError(data.error));
    if (data.copy) {
      const details = JSON.stringify(data.copy, null, 2);
      if (preview) {
        const fields = new URLSearchParams({title: 'Remote layout: ' + data.copy.remote.title,
          body: '    ' + details.replace(/\n/g, '\n    ')});
        rkDialog(t('remote.share', 'Share remote layout'), t('compat.open', 'Open GitHub form'),
          () => window.open(REPO + '/issues/new?' + fields, '_blank', 'noopener,noreferrer'), null, details);
        return;
      }
      await copyToClipboard(details);
      status.textContent = t('compat.copied', 'Copied');
    } else {
      await refreshRemoteKeys();
      status.textContent = t('ha.bar.saved', 'Saved.');
      return true;
    }
  } catch (e) {
    showErr(body.op === 'copy' ? t('compat.copyFailed', 'Could not copy') : rkRemoteError());
  }
}

function rkDialog(title, action, save, current = null, report = '') {
  const box = q('rk-edit'), field = q('rk-label');
  q('rk-edit-title').textContent = title;
  q('rk-accept').textContent = action;
  q('rk-copy').hidden = q('rk-report').hidden = !report;
  q('rk-copy').dataset.details = q('rk-preview').textContent = report;
  field.hidden = current === null;
  field.value = current || '';
  field.oninput = () => { q('rk-accept').disabled = !field.hidden && !field.value.trim(); };
  field.oninput();
  q('rk-form').onsubmit = event => {
    event.preventDefault();
    setModalClose(box);
    save(field.value.trim());
  };
  setModalOpen(box, field.hidden ? q('rk-dismiss') : field);
  if (!field.hidden) field.select();
}

function rkResetLayout() {
  rkDialog(t('remote.profile.confirmReset', 'Restore the original layout and remove extra buttons and their assignments? Other assignments are kept.'),
    t('home.arrange.reset', 'Reset'), () => rkEditLayout({ op: 'reset' }));
}

function rkResetButton() {
  const cap = rkSelectedPlace(), place = cap.dataset.remotePlace;
  const extra = cap.hasAttribute('data-extra');
  rkDialog(extra ? t('remote.profile.resetExtraDesc', 'Remove this extra button and its assignments.') :
    t('remote.forgetConfirm', 'Forget what was recognised for this button and its name? What it is set to do stays. A button that had to be recognised does nothing until you recognise it again.'),
    extra ? t('common.remove', 'Remove') : t('home.arrange.reset', 'Reset'), () => rkEditLayout({op:'reset', place}));
}

function rkRenamePlace(current = rkSelectedPlace().title, place = rkSelectedPlace().dataset.remotePlace) {
  rkDialog(t('remote.adjust.name', 'What is this button called on your remote?'), t('ha.save', 'Save'), label => {
    if (label && label !== current) rkEditLayout({ op: 'rename', place, label });
  }, current);
}

function rkStopListening() {
  clearTimeout(rkDeadline);
  rkDeadline = null;
  const request = rkListen;
  rkListen = null;
  if (request) request.abort();
  const test = q('rk-test');
  if (test.open) {
    test.close();
    q('rk-test-remote').replaceChildren();
  }
}

function rkWaitForPress(body, onReply) {
  const request = rkListen = new XMLHttpRequest();
  request.open('POST', api('/api/remotekeys/observe'));
  request.setRequestHeader('Content-Type', 'application/json');
  request.timeout = 22000;
  request.onload = request.onerror = request.ontimeout = () => {
    if (rkListen !== request) return;
    rkListen = null;
    let data;
    try { data = JSON.parse(request.responseText); } catch (e) {}
    if (!data || !data.ok) {
      rkCancelLearning();
      return showErr(data && data.error ? rkRemoteError(data.error) :
        t('remote.learn.failed', 'The button test could not connect.'));
    }
    onReply(data);
  };
  request.send(JSON.stringify(body));
}

function rkPressMessage(data) {
  if (data.number) return t('remote.learn.number', 'a number');
  if (data.unsupported) return t('remote.learn.unsupported', 'The TV received this button, but Glasshouse cannot assign it yet.');
  if (data.unknown) return t('remote.learn.unknown', 'Button not identified.');
  return '';
}

function rkSelectedPlace() {
  return document.querySelector('#rk-handset .rk-cap[aria-pressed=true], #rk-extra-list [aria-pressed=true]');
}

function rkLearnPlace(extra = false) {
  const cap = extra ? null : rkSelectedPlace();
  const prompt = extra ? t('remote.learn.extraPress', 'Press and hold the extra button.') :
    t('remote.profile.press', 'Press the button on your remote that should trigger “{key}”.', { key: cap.title });
  rkShowObserver(prompt, false);
  const status = q('rk-learn-status');
  rkWaitForPress(extra ? { extra: true } : { place: cap.dataset.remotePlace }, async data => {
    rkStopListening();
    if (data.confirm) {
      const place = cap.dataset.remotePlace;
      rkDialog(t('remote.adjust.confirm', 'You pressed {key}. Draw {key} at the place of {place}? The two swap places in the drawing.',
        { key: rkKeyName(data.confirm), place: rkKeyName(place) }), t('ha.save', 'Save'), async () => {
          if (await rkEditLayout({ op: 'place', place, key: data.confirm })) rkRenamePlace(rkKeyName(data.confirm), place);
        });
      return;
    }
    if (!('layout' in data)) {
      if (extra && data.key && rkMapBox(data.key)) {
        const name = (rkDrawnKey(data.key) || {}).title || data.title || rkKeyName(data.key);
        rkDialog(t('remote.learn.recognised', 'Recognised: {key}', { key: name }),
          t('remote.learn.configure', 'Configure this button'), () => rkConfigure(data.key));
        return;
      }
      status.textContent = rkPressMessage(data) || (data.key ? t('remote.learn.extraKnown', 'This button is already known.') :
        t('remote.timeout', 'No button press received.'));
      status.scrollIntoView({block:'nearest'});
      return;
    }
    if (extra) rkPlace = data.key;
    await refreshRemoteKeys();
    status.textContent = t('ha.bar.saved', 'Saved.');
    const learned = extra && rkData && rkData.keys.find(k => k.key === data.key);
    if (learned) rkRenamePlace(learned.title, data.key);
    // A radio code alone says nothing about what is printed on the button, so the field starts empty.
    if (!extra) rkRenamePlace(data.key ? rkKeyName(data.key) : '', cap.dataset.remotePlace);
  });
}

function rkCancelLearning() {
  rkStopListening();
  const status = q('rk-learn-status');
  if (status) status.textContent = '';
}

function rkFitTest() {
  const stage = q('rk-test-remote');
  const handset = stage.firstElementChild;
  if (!handset) return;
  handset.style.transform = `scale(${Math.max(0, Math.min(1, (stage.clientHeight - 12) / handset.offsetHeight, (stage.clientWidth - 12) / handset.offsetWidth))})`;
}

function rkShowObserver(title, testing) {
  rkCancelLearning();
  closeRemoteKeyPicker();
  const test = q('rk-test');
  test.classList.toggle('rk-testing', testing);
  q('rk-test-title').textContent = title;
  q('rk-test-pause').hidden = false;
  q('rk-test-status').hidden = !testing;
  q('rk-test-remote').hidden = !testing;
  q('rk-test-configure').hidden = true;
  q('rk-test-end').textContent = testing ? t('home.arrange.done', 'Done') : t('common.cancel', 'Cancel');
  test.showModal();
}

// From a recognised press straight to what that button does.
// The button for a key on the drawing or among the extra buttons, where it has one.
function rkDrawnKey(key) {
  return document.querySelector(`#rk-handset button[data-press="${CSS.escape(key)}"], #rk-extra-list button[data-press="${CSS.escape(key)}"]`);
}

function rkConfigure(key) {
  rkStopListening();
  if (rkAdjusting()) rkSetAdjust(false);
  const cap = rkDrawnKey(key);
  if (!cap) {
    const box = rkMapBox(key);
    if (!box) return;
    const group = box.closest('details');
    if (group) group.open = true;
    const button = box.querySelector('.rk-row');
    if (button) { button.focus(); toggleRemoteKey(button); }
    return;
  }
  rkMapClick(cap);
  q('rk-inspector').scrollIntoView({block:'nearest'});
}

function rkTestButtons() {
  rkShowObserver(t('remote.learn.on', 'Press a button on your remote'), true);
  const stage = q('rk-test-remote');
  const face = document.createElement('div');
  for (const id of ['rk-handset', 'rk-extra-list']) {
    const copy = q(id).cloneNode(true);
    if (id === 'rk-extra-list' && !copy.children.length) {
      for (const key of rkData.keys.filter(k => k.extra)) {
        const item = document.createElement('span');
        item.dataset.press = key.key;
        item.className = 'pill';
        item.title = item.textContent = rkTitle(key);
        copy.append(item);
      }
    }
    copy.removeAttribute('id');
    face.append(copy);
  }
  const caps = [...face.querySelectorAll('[data-press]')];
  for (const cap of caps) cap.removeAttribute('aria-pressed');
  stage.replaceChildren(face);
  const status = q('rk-test-status');
  status.textContent = t('remote.learn.waiting', 'Waiting for a button press…');
  rkFitTest();
  rkDeadline = setTimeout(rkStopListening, 60000);

  function next(data) {
    // A minute without a press ends the test, not a minute after opening it.
    if (data.key || data.number || data.unknown || data.unsupported) {
      clearTimeout(rkDeadline);
      rkDeadline = setTimeout(rkStopListening, 60000);
    }
    const key = data.key === 'voice' && !caps.some(cap => cap.dataset.press === 'voice') ? 'ai' : data.key;
    const matches = caps.filter(cap => data.number ? /^num[0-9]$/.test(cap.dataset.press) : cap.dataset.press === key);
    const name = key && ((matches[0] || {}).title || (rkData.keys.find(k => k.key === key) || {}).title || data.title || key);
    const at = matches[0] && matches[0].dataset.moved;
    status.textContent = rkPressMessage(data) || (at ?
      t('remote.learn.moved', 'Recognised: {key}. It sits where the drawing shows {place}.', { key: rkKeyName(key), place: at }) :
      t('remote.learn.recognised', 'Recognised: {key}', { key: name }));
    if (key || data.number || data.unknown || data.unsupported) {
      const configure = q('rk-test-configure');
      configure.hidden = !key || !!data.number || !rkMapBox(key);
      configure.onclick = () => rkConfigure(key);
    }
    rkFitTest();
    for (const cap of matches) {
      cap.classList.remove('rk-flash');
      void cap.offsetWidth;
      cap.classList.add('rk-flash');
    }
    rkWaitForPress({}, next);
  }
  rkWaitForPress({}, next);
}

window.addEventListener('resize', rkFitTest);
