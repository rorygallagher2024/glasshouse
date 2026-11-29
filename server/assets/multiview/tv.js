/// <reference path="../../multiview-runtime.d.ts" />
(() => {
  'use strict';

  const endpoint = '/api/iptv/multiview';
  const q = id => document.getElementById(id);
  const controls = q('controls');
  const actions = q('actions');
  const picker = q('picker');
  const options = q('options');
  const pickerBack = q('picker-back');
  const watch = /** @type {HTMLButtonElement} */ (q('watch'));
  const nativePicker = q('native-picker');
  const message = q('message');
  const slots = /** @type {HTMLButtonElement[]} */ (Array.from(document.querySelectorAll('.slot')));
  const publicChannels = window.multiviewLiveSources;
  let channels = new Map(publicChannels.map(channel => [channel.id, channel]));
  let playlists = new Map();
  let layout;
  let drawer = null;
  let loadingLineup;
  let pendingPlayback;
  let savingLayout = false;
  let activeChannels = [];
  let received = null;
  let timer;

  async function request(path, body, signal) {
    const response = await fetch(path, {
      method: body ? 'POST' : 'GET', cache: 'no-store', signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await response.json();
    if (!data.ok || !response.ok) {
      throw Object.assign(new Error(data.error || 'Request failed'), { code: data.error });
    }
    return data;
  }

  const corners = [
    t('home.tv.multiview.topLeft', 'Top left'), t('home.tv.multiview.topRight', 'Top right'),
    t('home.tv.multiview.bottomLeft', 'Bottom left'), t('home.tv.multiview.bottomRight', 'Bottom right')
  ];
  const slotName = i => corners[i];
  const ownChannel = id => !!channels.get(id)?.pl;
  function nativeIndex(preset) {
    const pinned = preset.channels.indexOf(preset.native);
    return pinned >= 0 && ownChannel(preset.channels[pinned]) ? pinned : preset.channels.findIndex(ownChannel);
  }

  function connectionNotice() {
    const used = new Map();
    for (const id of layout.channels) {
      const playlist = channels.get(id)?.pl;
      if (playlist) used.set(playlist, (used.get(playlist) || 0) + 1);
    }
    for (const [id, count] of used) {
      const playlist = playlists.get(id);
      const limit = playlist?.account?.maxConnections;
      if (limit === 1 && count > limit) return t('home.tv.multiview.oneStream',
        '{provider} allows one stream at a time and this layout uses {count}. Some corners may not open.', { provider: playlist.label, count });
      if (limit > 1 && count > limit) return t('home.tv.multiview.streams',
        '{provider} allows {limit} streams at a time and this layout uses {count}. Some corners may not open.', { provider: playlist.label, limit, count });
    }
    return '';
  }

  // The channel's logo, as Home's guide shows it; a channel without one has its name alone.
  function glyph(holder, channel) {
    const source = channel?.logo || '';
    const current = holder.firstElementChild;
    if (current && current.getAttribute('src') === source) return;
    holder.replaceChildren();
    if (!source) return;
    const image = document.createElement('img');
    image.alt = '';
    image.addEventListener('error', () => image.remove());
    image.src = source;
    holder.append(image);
  }

  function renderLayout() {
    const native = nativeIndex(layout);
    slots.forEach((slot, index) => {
      const channel = channels.get(layout.channels[index]);
      slot.querySelector('.channel').textContent = channel?.name || t('multiview.notInLineup', 'No longer in the lineup');
      slot.classList.toggle('missing', !channel);
      glyph(slot.querySelector('.glyph'), channel);
      slot.dataset.editing = String(drawer?.type === 'channel' && drawer.position === index);
      slot.querySelector('.engine').toggleAttribute('hidden', native !== index);
    });
    q('limit').textContent = connectionNotice();
    nativePicker.hidden = layout.channels.filter(ownChannel).length < 2;
    q('native-value').textContent = layout.native && layout.channels.includes(layout.native) ?
      slotName(layout.channels.indexOf(layout.native)) : t('home.tv.multiview.automatic', 'Automatic');
  }

  function refreshLineup() {
    if (loadingLineup) return loadingLineup;
    loadingLineup = Promise.all([request('/api/iptv/lineup'), request('/api/iptv/playlists')])
      .then(([lineup, providers]) => {
        channels = new Map(publicChannels.concat(lineup.channels.filter(c => !c.missing && !c.drm && !c.headers && !c.unsupported))
          .map(c => [c.id, c]));
        playlists = new Map(providers.playlists.map(p => [p.id, p]));
        if (layout) renderLayout();
        return true;
      }).catch(() => false).finally(() => { loadingLineup = null; });
    return loadingLineup;
  }

  function adopt(next) {
    if (savingLayout || (layout && layout.revision >= next.revision)) return;
    layout = next;
    renderLayout();
    if (drawer) renderOptions(document.activeElement?.getAttribute('data-choice'));
  }

  function closePicker() {
    if (!drawer) return;
    const prior = drawer.trigger;
    drawer = null;
    picker.hidden = true;
    actions.hidden = false;
    renderLayout();
    (prior.hidden ? watch : prior).focus();
  }

  async function save(chosen) {
    if (!drawer || savingLayout || pendingPlayback) return;
    const proposal = { channels: layout.channels.slice(), native: layout.native };
    if (drawer.type === 'native') proposal.native = chosen === 'automatic' ? null : chosen;
    else {
      const old = layout.channels.indexOf(chosen);
      const position = drawer.position;
      if (old !== -1 && old !== position) proposal.channels[old] = layout.channels[position];
      proposal.channels[position] = chosen;
      if (!proposal.channels.includes(proposal.native)) proposal.native = null;
    }
    savingLayout = true;
    message.textContent = '';
    try {
      const reply = await request(endpoint, { action: 'save', revision: layout.revision, ...proposal });
      layout = reply.layout;
      closePicker();
    } catch (error) {
      message.textContent = error.code === 'layout-changed' ?
        t('multiview.layoutChanged', 'Another screen changed the layout. Review the new layout and choose again.') :
        t('multiview.saveFailed', 'The layout could not be saved. Try again.');
    } finally { savingLayout = false; }
  }

  function renderOptions(focused) {
    const kind = drawer.type;
    const selected = kind === 'native' ? layout.native || 'automatic' : layout.channels[drawer.position];
    /** @type {MultiviewSource[]} */
    const choices = kind === 'native' ?
      [{ id: 'automatic', name: t('home.tv.multiview.automatic', 'Automatic'), detail: t('multiview.firstCorner', 'The first Internet TV corner') }].concat(layout.channels.filter(ownChannel)
        .map(id => ({ ...channels.get(id), detail: slotName(layout.channels.indexOf(id)) }))) :
      Array.from(channels.values());
    const fragment = document.createDocumentFragment();
    let first;
    let current;
    for (const channel of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'row channel-option';
      button.dataset.choice = channel.id;
      const chosen = selected === channel.id;
      button.setAttribute('aria-pressed', String(chosen));
      const logo = document.createElement('span');
      logo.className = 'glyph';
      glyph(logo, channel);
      const text = document.createElement('span');
      text.className = 'text';
      const name = document.createElement('span');
      name.className = 'name';
      if (channel.number) {
        const number = document.createElement('em');
        number.textContent = channel.number;
        name.append(number);
      }
      name.append(channel.name);
      text.append(name);
      const index = layout.channels.indexOf(channel.id);
      const note = channel.detail || (chosen ? t('multiview.inThisCorner', 'In this corner') :
        index !== -1 ? t('multiview.onScreen', 'On screen: {position}', { position: slotName(index) }) : '');
      if (note) {
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.textContent = note;
        text.append(detail);
      }
      button.append(logo, text);
      button.addEventListener('click', () => save(channel.id));
      if (!first) first = button;
      if (channel.id === (focused || selected)) current = button;
      fragment.append(button);
    }
    options.replaceChildren(fragment);
    (current || first || pickerBack).focus();
    edges();
  }

  function edges() {
    options.classList.toggle('more-up', options.scrollTop > 1);
    options.classList.toggle('more-down', options.scrollTop + options.clientHeight < options.scrollHeight - 1);
  }

  async function openPicker(type, position) {
    if (savingLayout || pendingPlayback || !layout) return;
    const opened = { type, position, trigger: type === 'native' ? nativePicker : slots[position] };
    drawer = opened;
    actions.hidden = true;
    picker.hidden = false;
    q('picker-title').textContent = type === 'native' ? t('home.tv.multiview.player', 'TV player') : slotName(position);
    q('picker-note').textContent = type === 'native' ?
      t('multiview.playerNote', 'The other corners play in the TV’s browser, which suits H.264 feeds up to HD.') :
      t('multiview.swapNote', 'A channel already on screen swaps corners with this one.');
    message.textContent = '';
    renderLayout();
    renderOptions();
    if (type === 'native') return;
    const available = await refreshLineup();
    if (drawer !== opened || document.activeElement === pickerBack) return;
    if (!available) q('picker-note').textContent = t('multiview.lineupFailed', 'The Internet TV lineup could not be read. Public test feeds are listed.');
    renderOptions(document.activeElement?.getAttribute('data-choice'));
  }

  async function play() {
    if (pendingPlayback || savingLayout || !layout) return;
    closePicker();
    const opening = new AbortController();
    pendingPlayback = opening;
    watch.disabled = true;
    message.textContent = t('multiview.openingChannels', 'Opening channels…');
    const preset = layout;
    const ids = preset.channels.slice();
    try {
      if (ids.some(id => !channels.has(id))) await refreshLineup();
      const native = nativeIndex(preset);
      const feeds = await Promise.all(ids.map(async (id, index) => {
        const channel = channels.get(id);
        if (!channel) return { name: slotName(index), error: t('multiview.leftLineup', 'This channel is no longer in the lineup.') };
        if (!channel.pl) return channel;
        try {
          const stream = await request('/api/iptv/stream?pl=' + encodeURIComponent(channel.pl) +
            '&key=' + encodeURIComponent(channel.key) + '&as=hls', null, opening.signal);
          if (!stream.url || (index !== native && stream.format !== 'hls')) {
            return { name: channel.name, error: t('multiview.needsPlayer', 'This feed needs the TV player.') };
          }
          return { name: channel.name, url: new URL(stream.url, location.origin).href, native: index === native };
        } catch (_) {
          return { name: channel.name, error: t('multiview.openFailed', 'This feed could not be opened.') };
        }
      }));
      if (opening.signal.aborted) return;
      message.textContent = '';
      window.multiviewProbe.start('live', 'prefer-software', 4, feeds);
      activeChannels = ids;
    } catch (_) {
      if (!opening.signal.aborted) message.textContent = t('multiview.startFailed', 'The TV could not start Multiview.');
    } finally {
      pendingPlayback = null;
      watch.disabled = false;
      if (!controls.hidden) watch.focus();
    }
  }

  function stopPlayback() {
    if (pendingPlayback) pendingPlayback.abort();
    window.multiviewProbe.stop();
    message.textContent = '';
  }

  function playback() {
    const current = window.multiviewProbe.status();
    return {
      playing: current.running, starting: !!pendingPlayback,
      channels: activeChannels, audible: current.audible,
      panes: current.panes?.map(pane => {
        if (pane.unavailable) return 'format';
        if (pane.error) return pane.attempts || pane.native?.retries ? 'retrying' : 'unavailable';
        if (pane.presented || (pane.native && !pane.native.paused && pane.native.time > 0)) return 'playing';
        return 'opening';
      })
    };
  }

  async function poll() {
    if (!document.hidden) {
      try {
        const result = await request(endpoint, { action: 'poll', ack: received, playback: playback() });
        adopt(result.layout);
        const command = result.command;
        if (command && command.id !== received &&
            (command.action !== 'watch' || (!pendingPlayback && !savingLayout))) {
          received = command.id;
          if (command.action === 'watch') play();
          if (command.action === 'stop') stopPlayback();
          if (command.action === 'audio') window.multiviewProbe.select(command.pane);
        }
      } catch (_) {}
    }
    timer = setTimeout(poll, 850);
  }

  function show() {
    if (!layout) return;
    closePicker();
    watch.focus();
  }

  // The arrows move as the screen is laid out: the four corners on the left,
  // Watch and the TV player beside the right-hand corners.
  function moveInLayout(key) {
    const current = document.activeElement;
    const index = slots.indexOf(/** @type {HTMLButtonElement} */ (current));
    const side = nativePicker.hidden ? [watch] : [watch, nativePicker];
    const at = side.indexOf(/** @type {HTMLButtonElement} */ (current));
    if (index < 0) {
      if (key === 37) slots[at === 1 ? 3 : 1].focus();
      if (key === 38 && at > 0) side[at - 1].focus();
      if (key === 40 && at >= 0 && at < side.length - 1) side[at + 1].focus();
      if (at < 0) slots[0].focus();
      return;
    }
    if (key === 37 && index % 2) slots[index - 1].focus();
    if (key === 39) (index % 2 === 0 ? slots[index + 1] : side[index === 3 ? side.length - 1 : 0]).focus();
    if (key === 38 && index >= 2) slots[index - 2].focus();
    if (key === 40 && index < 2) slots[index + 2].focus();
  }

  // Up and Down step through the list and Up from the first row reaches Back.
  // Page Up and Down jump six rows from a keyboard: on a G3 (webOS 9.2.2) the
  // remote's Channel Up and Down never reached the app as key events.
  function moveInPicker(key) {
    if (key === 37) { closePicker(); return; }
    const choices = /** @type {HTMLElement[]} */ (Array.from(options.children));
    const current = choices.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    if (document.activeElement === pickerBack) {
      if ((key === 40 || key === 34) && choices.length) choices[0].focus();
      return;
    }
    const step = { 38: -1, 40: 1, 33: -6, 34: 6 }[key];
    if (!step) return;
    if (current <= 0 && step < 0) { pickerBack.focus(); return; }
    choices[Math.max(0, Math.min(current + step, choices.length - 1))].focus();
  }

  document.addEventListener('keydown', event => {
    if (controls.hidden || event.defaultPrevented) return;
    const key = event.keyCode;
    if (key === 461 || key === 27) {
      if (pendingPlayback) stopPlayback();
      else if (drawer) closePicker();
      else if (typeof window.PalmSystem?.platformBack === 'function') window.PalmSystem.platformBack();
    } else if (key >= 37 && key <= 40) {
      if (drawer) moveInPicker(key);
      else moveInLayout(key);
    } else if ((key === 33 || key === 34) && drawer) {
      moveInPicker(key);
    } else return;
    event.preventDefault();
  });

  options.addEventListener('scroll', edges);
  // The Magic Remote's pointer moves focus to what it is over, as on Home, so
  // OK and the arrows carry on from there.
  document.addEventListener('mouseover', event => {
    const target = /** @type {HTMLElement} */ (event.target).closest?.('.slot, .row, .quiet');
    if (controls.hidden || !(target instanceof HTMLButtonElement) || target.disabled || target === document.activeElement) return;
    target.focus({ preventScroll: true });
  });
  slots.forEach((slot, index) => slot.addEventListener('click', () => openPicker('channel', index)));
  nativePicker.addEventListener('click', () => openPicker('native'));
  pickerBack.addEventListener('click', closePicker);
  watch.addEventListener('click', play);
  window.multiviewMenu = { show };
  window.addEventListener('pagehide', () => {
    clearTimeout(timer);
    if (pendingPlayback) pendingPlayback.abort();
  });
  async function init() {
    try {
      const [state] = await Promise.all([request(endpoint, { action: 'poll' }), refreshLineup()]);
      adopt(state.layout);
      slots[0].focus();
      poll();
    } catch (_) {
      watch.disabled = true;
      message.textContent = t('multiview.unreachable', 'Multiview could not reach Glasshouse on this TV. Check that its server is running, then open Multiview again.');
    }
  }
  init();
})();
