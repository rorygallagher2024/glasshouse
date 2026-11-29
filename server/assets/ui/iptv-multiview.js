// The Multiview disclosure shares its saved layout and playback state with the TV app.
(() => {
  const endpoint = '/api/iptv/multiview';
  const field = name => q('home-mv-' + name);
  const section = q('home-mv');
  const slots = Array.from(section.querySelectorAll('[data-mv-slot]'));
  const audioButtons = Array.from(section.querySelectorAll('[data-mv-audio]'));
  const search = field('filter');
  const picker = field('picker');
  const native = field('native');
  const watch = field('watch');
  const save = field('save');
  const stop = field('stop');
  let state;
  let draft;
  let channels = new Map();
  let playlists = new Map();
  let pending = false;
  let initialising = false;
  let editing = null;
  let startingUntil = 0;
  let timer;
  const slotName = i => slots[i].querySelector('.position').textContent;
  const canEdit = () => state && state.available && state.writable && !pending;

  function paneStatus(code) {
    switch (code) {
      case 'opening': return t('home.tv.multiview.opening', 'Opening…');
      case 'playing': return t('home.tv.multiview.playing', 'Playing');
      case 'retrying': return t('home.tv.multiview.retrying', 'Reconnecting…');
      case 'format': return t('home.tv.multiview.needsPlayer', 'Needs the TV player');
      case 'unavailable': return t('home.tv.multiview.unavailable', 'Unavailable');
      default: return '';
    }
  }

  function errorText(code) {
    switch (code) {
      case 'layout-changed': return t('home.tv.multiview.editConflict', 'The layout changed on another screen. Review your choices and save again.');
      case 'unknown-channel': return t('home.tv.multiview.unknownChannel', 'A selected channel has left the lineup. Choose another channel.');
      case 'launch-failed': return t('home.tv.multiview.launchFailed', 'Open IPTV Multiview from the TV’s Apps row and try again.');
      case 'not-watching': return t('home.tv.multiview.notWatching', 'Multiview has stopped on the TV.');
      case 'companion-unavailable': return t('home.tv.multiview.noApp', 'Multiview is unavailable on this TV.');
      case 'storage': return t('home.tv.multiview.storageFailed', 'The TV could not save the layout.');
      default: return t('home.tv.multiview.actionFailed', 'The TV could not complete the action. Try again.');
    }
  }

  function message(text, warning) {
    const note = field('message');
    note.textContent = text;
    note.classList.toggle('warn', !!warning);
    note.hidden = !text;
  }

  function isDirty() {
    return draft.native !== state.layout.native ||
      draft.channels.some((channel, i) => channel !== state.layout.channels[i]);
  }

  function selectLayout(layout) {
    draft = { channels: layout.channels.slice(), native: layout.native };
  }

  function connectionNotice() {
    const counts = new Map();
    for (const id of draft.channels) {
      const playlist = channels.get(id)?.pl;
      if (playlist) counts.set(playlist, (counts.get(playlist) || 0) + 1);
    }
    for (const [id, count] of counts) {
      const playlist = playlists.get(id);
      const limit = playlist?.account?.maxConnections;
      if (limit === 1 && count > limit) return t('home.tv.multiview.oneStream',
        '{provider} allows one stream at a time and this layout uses {count}. Some corners may not open.', { provider: playlist.label, count });
      if (limit > 1 && count > limit) return t('home.tv.multiview.streams',
        '{provider} allows {limit} streams at a time and this layout uses {count}. Some corners may not open.', { provider: playlist.label, limit, count });
    }
    return '';
  }

  function renderLayout() {
    const choices = draft.channels.filter(id => channels.get(id)?.pl);
    const nativeId = choices.includes(draft.native) ? draft.native : choices[0];
    slots.forEach((slot, index) => {
      const id = draft.channels[index];
      slot.querySelector('.channel').textContent = channels.get(id)?.name ||
        t('home.tv.multiview.noChannel', 'Channel unavailable');
      slot.querySelector('.engine').hidden = id !== nativeId;
      slot.disabled = !canEdit();
    });
    const notice = field('limit');
    notice.textContent = connectionNotice();
    notice.hidden = !notice.textContent;
    field('engine-control').hidden = choices.length < 2;
    native.replaceChildren(new Option(t('home.tv.multiview.automatic', 'Automatic'), ''));
    choices.forEach(id => {
      const position = slotName(draft.channels.indexOf(id));
      native.add(new Option(t('home.tv.multiview.playerOption', '{position} ({channel})', { position, channel: channels.get(id).name }), id));
    });
    native.value = choices.includes(draft.native) ? draft.native : '';
    native.disabled = !canEdit();
    save.hidden = !isDirty();
    save.disabled = !canEdit();
    renderPlayback();
  }

  function renderPlayback() {
    const playback = state.playback;
    const active = playback?.playing === true;
    const starting = state.available && (state.starting || playback?.starting || Date.now() < startingUntil);
    if (active || !state.available) startingUntil = 0;
    field('tv-status').textContent = !state.available ? errorText('companion-unavailable') :
      !state.writable ? t('home.tv.multiview.readOnly', 'Browser control is off') :
      active ? t('home.tv.multiview.onTV', 'Playing on TV') :
      starting ? t('home.tv.multiview.openingOnTV', 'Opening on TV…') : '';
    watch.textContent = isDirty() ? t('home.tv.multiview.saveAndWatch', 'Save and watch') :
      active ? t('home.tv.multiview.restart', 'Restart playback') : t('home.tv.multiview.watch', 'Watch on TV');
    watch.disabled = !canEdit() || (starting && !active);
    stop.hidden = !active && !starting;
    stop.disabled = !canEdit();
    field('audio').hidden = !active;
    slots.forEach((slot, i) => {
      const matching = active && playback.channels[i] === draft.channels[i];
      slot.querySelector('.channel-state').textContent = matching ? paneStatus(playback.panes[i]) : '';
    });
    audioButtons.forEach((button, i) => {
      button.disabled = !canEdit();
      const name = active && channels.get(playback.channels[i])?.name;
      const selected = active && playback.audible === i;
      button.setAttribute('aria-label', name ? t('home.tv.multiview.hear', 'Hear {channel} ({position})', {
        channel: name, position: slotName(i)
      }) : slotName(i));
      button.setAttribute('aria-pressed', String(selected));
      button.classList.toggle('idle', !selected);
      button.classList.toggle('good', selected);
    });
  }

  function choose(id) {
    const position = editing;
    const old = draft.channels.indexOf(id);
    if (old !== -1 && old !== position) draft.channels[old] = draft.channels[position];
    draft.channels[position] = id;
    if (!draft.channels.includes(draft.native)) draft.native = null;
    picker.close();
    renderLayout();
    slots[position].focus();
  }

  function filterOptions() {
    const query = search.value.trim().toLocaleLowerCase();
    const fragment = document.createDocumentFragment();
    for (const channel of channels.values()) {
      if (query && !(channel.name + ' ' + (channel.number || '')).toLocaleLowerCase().includes(query)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = channel.name;
      button.setAttribute('aria-pressed', String(draft.channels[editing] === channel.id));
      const position = draft.channels.indexOf(channel.id);
      if (position >= 0 && position !== editing) {
        const detail = document.createElement('div');
        detail.className = 'prot-desc';
        detail.textContent = t('home.tv.multiview.swap', 'Swap with {position}', { position: slotName(position) });
        button.append(detail);
      }
      button.addEventListener('click', () => choose(channel.id));
      fragment.append(button);
    }
    field('picker-empty').hidden = fragment.childNodes.length > 0;
    field('options').replaceChildren(fragment);
  }

  function openPicker(position) {
    if (!canEdit()) return;
    editing = position;
    field('picker-title').textContent = t('home.tv.multiview.choose', 'Choose a channel for {position}', { position: slotName(position) });
    search.value = '';
    filterOptions();
    picker.showModal();
    search.focus();
  }

  async function apply(action, args = {}) {
    if (!canEdit()) return;
    pending = true;
    message('');
    renderLayout();
    try {
      if ((action === 'save' || action === 'watch') && isDirty()) {
        const reply = await homePost(endpoint, { ...draft, action: 'save', revision: state.layout.revision });
        state.layout = reply.layout;
      }
      if (action !== 'save') await homePost(endpoint, { ...args, action, revision: state.layout.revision });
      if (action === 'watch') startingUntil = Date.now() + 7000;
      if (action === 'stop') startingUntil = 0;
      if (action === 'save') message(t('home.tv.multiview.saved', 'Layout saved.'));
    } catch (error) {
      message(error.offline ? error.message : errorText(error.message), true);
      if (error.message === 'layout-changed') state = await homeGet(endpoint).catch(() => state);
    } finally {
      pending = false;
      renderLayout();
    }
  }

  async function refresh() {
    if (!section.open) return;
    if (!pending && !document.hidden && section.getClientRects().length) {
      try {
        const next = await homeGet(endpoint);
        if (!pending && next.layout.revision >= state.layout.revision) {
          const changed = state.layout.revision !== next.layout.revision;
          const controlsChanged = state.available !== next.available || state.writable !== next.writable;
          const dirty = isDirty();
          state = next;
          if (changed && !dirty) {
            selectLayout(state.layout);
            if (editing !== null) filterOptions();
          }
          if (changed && dirty) message(errorText('layout-changed'), true);
          if (changed || controlsChanged) renderLayout();
          else renderPlayback();
        }
      } catch (_) {
        field('tv-status').textContent = t('home.tv.multiview.disconnected', 'TV connection interrupted');
      }
    }
    clearTimeout(timer);
    if (section.open) timer = setTimeout(refresh, 1400);
  }

  async function init() {
    if (initialising) return;
    initialising = true;
    try {
      const [status, lineup, providers] = await Promise.all([
        homeGet(endpoint), homeGet('/api/iptv/lineup'), homeGet('/api/iptv/playlists')
      ]);
      if (!status.available) throw new Error('companion-unavailable');
      state = status;
      channels = new Map(status.publicChannels.concat(lineup.channels.filter(c => !c.missing && !c.drm && !c.headers && !c.unsupported))
        .map(c => [c.id, c]));
      playlists = new Map(providers.playlists.map(p => [p.id, p]));
      selectLayout(state.layout);
      field('loading').hidden = true;
      field('work').hidden = false;
      renderLayout();
      refresh();
    } catch (error) {
      field('loading').textContent = error.offline ? error.message : errorText(error.message);
    } finally {
      initialising = false;
    }
  }

  slots.forEach((slot, i) => slot.addEventListener('click', () => openPicker(i)));
  native.addEventListener('change', () => { draft.native = native.value || null; renderLayout(); });
  watch.addEventListener('click', () => apply('watch'));
  stop.addEventListener('click', () => apply('stop'));
  save.addEventListener('click', () => apply('save'));
  audioButtons.forEach((button, pane) => button.addEventListener('click', () => apply('audio', { pane })));
  search.addEventListener('input', filterOptions);
  field('picker-close').addEventListener('click', () => picker.close());
  picker.addEventListener('close', () => { const prior = editing; editing = null; if (prior !== null) slots[prior].focus(); });
  section.addEventListener('toggle', () => {
    clearTimeout(timer);
    if (section.open) {
      if (state) refresh();
      else init();
    }
  });
  if (new URLSearchParams(location.search).get('open') === 'multiview') {
    document.addEventListener('DOMContentLoaded', () => {
      setHomeSubView('iptv');
      section.open = true;
    });
  }
})();
