// The Inputs tab's Connections view. HDMI: the four ports, then each input with a device
// on it in detail: the mode it sends, how much of the link that takes, what
// the two ends agreed on, and how clean the link has been, from /api/hdmi's
// link (lib/hdmilink.js) and the picture's format from the stats. USB: each
// socket and what is in it, from /api/usb (lib/usbpower.js).

let hdmiTimer = null;
let hdmiFormat = null;

function hdmiViewOpen() {
  return !document.hidden && typeof activeTab !== 'undefined' && activeTab === 'inputs' &&
    typeof inputsTopView !== 'undefined' && inputsTopView === 'connections';
}

function hdmiViewChanged() {
  if (hdmiViewOpen()) {
    if (!hdmiTimer) {
      const load = () => { loadHdmi(); loadUsb(); };
      load();
      // The link's counters and times move; the ports otherwise load on change.
      hdmiTimer = setInterval(load, 5000);
    }
  } else if (hdmiTimer) {
    clearInterval(hdmiTimer);
    hdmiTimer = null;
  }
}

document.addEventListener('visibilitychange', hdmiViewChanged);

// The stats' view of the picture on screen: its dynamic range and colour.
let hdmiLast = null;
function hdmiStats(d) {
  const had = hdmiFormat;
  hdmiFormat = {
    range: d.signal_format && d.signal_format.type_display || null,
    colorimetry: d.colorimetry || (d.picture_engine && d.picture_engine.colorimetry) || null,
    vrrType: d.source_frame_rate && d.source_frame_rate.vrr_type || null
  };
  // The view drew before the picture's format was known.
  if (!had && hdmiLast && hdmiViewOpen()) renderHdmiLinks(hdmiLast);
}

function hdmiAgo(at, now) {
  if (!at) return '—';
  const min = Math.max(0, Math.round((now - at) / 60000));
  if (min < 1) return t('metrics.hdmiv.lessMin', 'under a minute');
  if (min < 60) return t('metrics.perf.minutes', '{n} min', { n: min });
  const h = Math.floor(min / 60), m = min % 60;
  if (h >= 48) return t('metrics.hdmiv.days', '{n} days', { n: Math.round(h / 24) });
  return m ? t('metrics.perf.hoursMinutes', '{h} h {m} min', { h, m }) : t('metrics.perf.hours', '{h} h', { h });
}

function hdmiGbps(g) {
  return t('metrics.hdmiv.gbps', '{n} Gbps', { n: g >= 10 ? g.toFixed(1) : g.toFixed(2) });
}

function hdmiChip(label, on, title) {
  return '<span class="hdmi-chip' + (on ? ' on' : '') + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' +
    '<i aria-hidden="true"></i>' + esc(label) + '<span class="sr-only">' + esc(on ? t('metrics.hdmiv.on', 'on') : t('metrics.hdmiv.off', 'off')) + '</span></span>';
}

function hdmiBandwidth(l) {
  const cap = l.link;
  if (!cap || l.payloadGbps == null) return '';
  const pct = g => Math.min(100, g / cap.rawGbps * 100).toFixed(2);
  const marks = [];
  if (l.at10Gbps != null && l.bpc < 10) marks.push([l.at10Gbps, t('metrics.hdmiv.bit10', '10-bit')]);
  if (l.at12Gbps != null && l.bpc < 12) marks.push([l.at12Gbps, t('metrics.hdmiv.bit12', '12-bit')]);
  const how = cap.kind === 'frl'
    ? t('metrics.hdmiv.frl', 'FRL, {lanes} lanes at {rate} Gbps', { lanes: cap.lanes, rate: cap.laneGbps })
    : t('metrics.hdmiv.tmds', 'TMDS, 3 channels, up to {rate} Gbps', { rate: cap.rawGbps });
  let room = '';
  if (l.fits12 && l.bpc < 12) room = t('metrics.hdmiv.room12', 'At this resolution and refresh rate, the link has room for 12-bit colour.');
  else if (l.fits10 && l.bpc < 10) room = t('metrics.hdmiv.room10', 'At this resolution and refresh rate, the link has room for 10-bit colour, not 12-bit.');
  else if (l.fits10 === false && l.bpc < 10) room = t('metrics.hdmiv.noRoom', 'At this resolution and refresh rate, the link has no room for more colour depth.');
  return '<div class="hdmi-bw">' +
    '<div class="hdmi-row"><span class="hdmi-lbl">' + esc(t('metrics.hdmiv.bandwidth', 'Bandwidth')) + '</span>' +
    '<span class="hdmi-val"><b>' + esc(hdmiGbps(l.payloadGbps)) + '</b> ' + esc(t('metrics.hdmiv.ofLink', 'of {n}', { n: hdmiGbps(cap.rawGbps) })) + '</span></div>' +
    '<div class="hdmi-bar" role="img" aria-label="' + esc(t('metrics.hdmiv.barLabel', 'The picture uses {used} of the link’s {total}', { used: hdmiGbps(l.payloadGbps), total: hdmiGbps(cap.rawGbps) })) + '">' +
      '<b style="width:' + pct(l.payloadGbps) + '%"></b>' +
      marks.map(m => '<i class="hdmi-mark' + (m[0] > cap.rawGbps * 1.005 ? ' over' : '') + (m[0] / cap.rawGbps > 0.9 ? ' end' : '') + '" style="left:' + pct(m[0]) + '%"><span>' + esc(m[1]) + '</span></i>').join('') +
    '</div>' +
    '<div class="hdmi-sub">' + esc(how) + (room ? '. ' + esc(room) : '.') + '</div>' +
    '</div>';
}

function hdmiLinkCard(i, now) {
  const l = i.link;
  const name = esc(t('metrics.hdmiv.port', 'HDMI {n}', { n: i.port })) + (i.label && !/^HDMI\s*\d$/i.test(i.label) ? ' <span class="hdmi-name">' + esc(i.label) + '</span>' : '');
  const state = i.active ? ['live', t('metrics.hdmiv.onScreen', 'On screen')]
    : l.locked ? ['idle', t('metrics.hdmiv.linked', 'Linked, not on screen')]
      // Only power on the cable, which a device in standby gives too: the port's own words.
      : ['idle', t('metrics.hdmi.noSignal', 'Device seen, no signal')];
  const head = '<div class="perf-top"><div><div class="grp">' + name + '</div>' +
    (l.locked && l.width ? '<div class="perf-big num">' + l.width + ' × ' + l.height + (l.refreshHz ? ' <small>' + l.refreshHz + ' Hz</small>' : '') + '</div>' : '') +
    '</div><span class="pill ' + state[0] + '">' + esc(state[1]) + '</span></div>';
  if (!l.locked) {
    return '<div class="perf-card perf-wide hdmi-card asleep">' + head +
      '<div class="hdmi-sub">' + esc(t('metrics.hdmiv.asleepNote', 'A device is connected to this cable but is not sending a picture: it may be switched off, asleep, or showing nothing until it is chosen.')) + '</div></div>';
  }
  const fmt = i.active && hdmiFormat ? hdmiFormat : null;
  const desc = [l.chroma, l.bpc ? t('metrics.hdmiv.bits', '{n}-bit', { n: l.bpc }) : null,
    fmt && fmt.range, fmt && fmt.colorimetry && fmt.colorimetry !== 'NODATA' ? fmt.colorimetry : null].filter(Boolean).join(' · ');
  const vrrTitle = l.vrr && l.vrrMinHz && l.vrrMaxHz ? t('metrics.hdmiv.vrrRange', '{min} to {max} Hz', { min: l.vrrMinHz, max: l.vrrMaxHz }) : '';
  const chips = [
    l.hdcp && l.hdcp !== 'None' ? hdmiChip(l.hdcp, true) : hdmiChip('HDCP', false),
    hdmiChip(l.vrr && vrrTitle ? 'VRR ' + vrrTitle : 'VRR', l.vrr),
    hdmiChip('ALLM', l.allm, t('metrics.hdmiv.allmTitle', 'The source asks for the TV’s low-latency game picture')),
    hdmiChip('QMS', l.qms, t('metrics.hdmiv.qmsTitle', 'The source changes refresh rate without the screen going blank')),
    hdmiChip('DSC', l.dsc, t('metrics.hdmiv.dscTitle', 'The picture is compressed to fit the link')),
    l.dolby ? hdmiChip('Dolby Vision', true) : ''
  ].join('');
  // Zero is good news; any other count means little without the rate, as a
  // fast link carries hundreds of billions of bits a second.
  const errTone = l.errors === 0 ? ' good' : '';
  const errText = l.errors == null ? '\u2014' : l.errors === 0 ? t('metrics.hdmiv.noErrors', 'None')
    : l.errorsAtLeast ? t('metrics.hdmiv.atLeast', '{n} or more', { n: l.errors }) : String(l.errors);
  let errNote = l.errorsSince ? t('metrics.hdmiv.inLast', 'in {time}', { time: hdmiAgo(l.errorsSince, now) }) : '';
  // No rate from a full counter: when it filled up is not known.
  if (l.errors > 0 && !l.errorsAtLeast && l.errorsSince && l.link) {
    const bits = l.link.rawGbps * 1e9 * Math.max(1, (now - l.errorsSince) / 1000);
    const per = bits / l.errors;
    const rate = per >= 1e12 ? t('metrics.hdmiv.perTrillion', '1 bit in {n} trillion', { n: Math.round(per / 1e12) })
      : per >= 1e9 ? t('metrics.hdmiv.perBillion', '1 bit in {n} billion', { n: Math.round(per / 1e9) })
        : t('metrics.hdmiv.perMillion', '1 bit in {n} million', { n: Math.max(1, Math.round(per / 1e6)) });
    errNote = errNote + ', ' + t('metrics.hdmiv.about', 'about {rate}', { rate });
  }
  const health = [
    [t('metrics.hdmiv.errors', 'Link errors'), '<span class="num' + errTone + '">' + esc(errText) + '</span>' +
      (errNote ? '<small class="hdmi-err-note">' + esc(errNote) + '</small>' : '')],
    [t('metrics.hdmiv.connected', 'Connected for'), esc(hdmiAgo(l.connectedAt, now))],
    [t('metrics.hdmiv.steady', 'Picture steady for'), esc(hdmiAgo(l.steadyAt, now))],
    [t('metrics.hdmiv.changes', 'Mode changes'), l.modeChanges == null ? '—' : '<span class="num">' + l.modeChanges + '</span>']
  ].map(x => '<div class="hdmi-stat"><div class="hdmi-lbl">' + esc(x[0]) + '</div><div class="hdmi-stat-v">' + x[1] + '</div></div>').join('');
  const tech = [
    [t('metrics.hdmiv.vic', 'Video code (VIC)'), l.vic || '—'],
    [t('metrics.hdmiv.total', 'Total timing'), l.totalWidth && l.totalHeight ? l.totalWidth + ' × ' + l.totalHeight : '—'],
    [t('metrics.hdmiv.clock', 'Pixel clock'), l.pixelClockMhz ? l.pixelClockMhz + ' MHz' : '—'],
    [t('metrics.hdmiv.linkMode', 'Link'), l.phyMode || '—']
  ].map(x => '<div><dt>' + esc(x[0]) + '</dt><dd class="num">' + esc(String(x[1])) + '</dd></div>').join('');
  return '<div class="perf-card perf-wide hdmi-card">' + head +
    (desc ? '<div class="perf-sub hdmi-desc">' + esc(desc) + '</div>' : '') +
    hdmiBandwidth(l) +
    '<div class="hdmi-chips">' + chips + '</div>' +
    '<div class="hdmi-health">' + health + '</div>' +
    '<details class="hdmi-tech"><summary>' + esc(t('metrics.hdmiv.tech', 'Technical details')) + '</summary><dl>' + tech + '</dl></details>' +
    '</div>';
}

function renderHdmiLinks(d) {
  hdmiLast = d;
  const box = q('hdmi-links');
  if (!box) return;
  const now = Date.now();
  const selected = d.inputs.find(i => i.link && i.port === selectedHdmiPort);
  const previous = box.querySelector('details');
  const same = previous && box.dataset.port === String(selectedHdmiPort);
  const focused = same && previous.contains(document.activeElement);
  const open = same && previous.open;
  box.dataset.port = String(selectedHdmiPort);
  box.innerHTML = selected ? hdmiLinkCard(selected, now)
    : '<div class="perf-card perf-wide hdmi-card"><div class="hdmi-sub">' + esc(d.inputs.some(i => i.signal)
      ? t('metrics.hdmiv.modeOnly', 'This TV reports only the mode each input sends, shown on its port above.')
      : t('metrics.hdmiv.none', 'No device on any HDMI input is switched on.')) + '</div></div>';
  const details = box.querySelector('details');
  if (details && open) details.open = true;
  if (details && focused) details.querySelector('summary').focus({preventScroll:true});
}

function usbKind(kind) {
  return {
    drive: t('metrics.usb.drive', 'Drive'),
    input: t('metrics.usb.input', 'Keyboard, mouse or controller'),
    audio: t('metrics.usb.audio', 'Sound device'),
    camera: t('metrics.usb.camera', 'Camera'),
    phone: t('metrics.usb.phone', 'Phone or camera'),
    network: t('metrics.usb.network', 'Network adapter'),
    hub: t('metrics.usb.hub', 'USB hub')
  }[kind] || t('metrics.usb.device', 'USB device');
}

function usbDevice(d) {
  const speed = !d.mbps ? null : d.mbps >= 1000 ? d.mbps / 1000 + ' Gbps' : d.mbps + ' Mbps';
  const kind = usbKind(d.kind);
  const badges = [d.name ? kind : null, speed, d.milliamps ? t('metrics.usb.draw', 'Up to {n} mA', { n: d.milliamps }) : null].filter(Boolean);
  return '<div class="pl" title="' + esc(d.maker || '') + '">' + esc(d.name || kind) + '</div>' +
    '<div class="pbadges">' + badges.map(b => esc(b)).join(' · ') + '</div>';
}

const USB_JACK = `<svg class="socket-art port-jack" viewBox="0 0 80 38" aria-hidden="true" fill="none" stroke="currentColor">
    <rect x="2" y="3" width="76" height="32" rx="3" stroke-width="1.8"/>
    <rect x="6" y="7" width="68" height="24" rx="1" opacity=".5"/>
    <path d="M11 10H69V20H11Z"/><path d="M17 18H64" stroke-width="4" stroke-dasharray="7 6"/>
  </svg>`;

function usbCard(n, on, devices) {
  const state = on === null ? '' : on ? t('metrics.usb.powerOn', 'Power on') : t('metrics.usb.powerOff', 'Power off');
  return '<div class="port ' + (devices.length ? 'seen' : 'empty') + '">' + USB_JACK +
    '<span class="socket-label" translate="no">USB' + (n ? ' ' + esc(String(n)) : '') + '</span>' +
    (devices.length ? devices.map(usbDevice).join('') : '<span>' + esc(t('metrics.usb.none', 'No device seen')) + '</span>') +
    (state ? '<span class="usb-power">' + esc(state) + '</span>' : '') + '</div>';
}

// Where the sockets can't be told apart only the devices are listed, and nothing at all without one.
let usbGridHtml = '';
function renderUsb(d) {
  const cards = d.sockets.map(s => usbCard(s.n, s.on, s.devices)).concat(d.devices.map(x => usbCard(null, null, [x])));
  q('usbblock').hidden = !cards.length;
  const grid = q('usb-grid');
  const html = cards.join('');
  if (html === usbGridHtml) return;
  const previous = Array.from(grid.children, el => el.classList.contains('empty'));
  usbGridHtml = html;
  grid.innerHTML = html;
  Array.from(grid.children).forEach((el, index) => {
    if (previous[index] && el.classList.contains('seen')) el.classList.add('attached');
  });
}

/*
 * The drives the TV can eject, under the names it has for them, which are not
 * always the ones their cards show. Once ejected a drive is off the TV's list
 * but still in its socket, so it stays here as safe to remove until unplugged.
 */
let usbDrives = [], usbDrivesHtml = '', usbEjects = {}, usbDrivesIn = 0, usbEjected = 0;
function readDrives(d) {
  const drivesIn = d.sockets.reduce((all, s) => all.concat(s.devices), d.devices).filter(x => x.kind === 'drive').length;
  const listed = d.drives || [];
  const gone = usbDrives.filter(x => (usbEjects[x.id] === 'done' ? drivesIn >= usbDrivesIn : usbEjects[x.id] === 'busy') && !listed.some(l => l.id === x.id));
  // One the TV lists again was plugged back in.
  for (const x of listed) if (usbEjects[x.id] === 'done') delete usbEjects[x.id];
  usbDrivesIn = drivesIn;
  usbDrives = listed.concat(gone);
  renderDrives();
}

function renderDrives() {
  const box = q('usb-drives');
  const focused = document.activeElement && document.activeElement.dataset.drive;
  const html = usbDrives.map(d => {
    const state = usbEjects[d.id];
    const said = state === 'done' ? t('inputs.bar.ejected', 'Safe to remove') : state === 'failed' ? t('inputs.bar.ejectFailed', 'Could not eject') : '';
    return '<div class="prot-row"><div class="prot-main"><div class="prot-title" id="usb-drive-' + esc(d.id) + '">' + esc(d.name) + '</div>' +
      (said ? '<div class="prot-desc' + (state === 'failed' ? ' row-err' : '') + '" role="status">' + esc(said) + '</div>' : '') + '</div>' +
      (state === 'done' ? '' : '<div class="prot-status"><button type="button" class="pill" data-drive="' + esc(d.id) + '" aria-describedby="usb-drive-' + esc(d.id) + '" onclick="ejectUsb(this.dataset.drive)">' +
        esc(state === 'busy' ? t('inputs.bar.ejecting', 'Ejecting\u2026') : t('inputs.bar.eject', 'Eject')) + '</button></div>') + '</div>';
  }).join('');
  if (html === usbDrivesHtml) return;
  usbDrivesHtml = html;
  box.innerHTML = html;
  const again = focused && box.querySelector('[data-drive="' + focused + '"]');
  if (again) again.focus({ preventScroll: true });
}

async function ejectUsb(id) {
  if (usbEjects[id] === 'busy') return;
  usbEjects[id] = 'busy';
  renderDrives();
  let ok = false;
  try {
    const r = await fetch(api('/api/usb/eject'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    ok = (await r.json()).ok === true;
  } catch (e) { /* said below */ }
  // A list asked for before this answer still has the drive.
  usbEjected++;
  usbEjects[id] = ok ? 'done' : 'failed';
  renderDrives();
}

async function loadUsb() {
  const ejected = usbEjected;
  try {
    const r = await fetch(api('/api/usb'), { cache: 'no-store' });
    const d = await r.json();
    if (d.ok) renderUsb(d);
    if (d.ok && ejected === usbEjected) readDrives(d);
  } catch (e) { /* the HDMI ports above say when the TV can't be reached */ }
}
