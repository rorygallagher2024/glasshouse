// The Privacy tab.

/* ---- privacy panel ----------------------------------------------------
   Loaded on demand: it costs several Luna calls, so there is no reason to
   poll it alongside the 2s telemetry tick. */


function pvPill(on, goodWhenOff) {
  // For privacy, "off" is the desirable state, so the colouring is inverted
  // relative to the metrics above.
  const cls = goodWhenOff ? (on ? 'warn' : 'good') : (on ? 'bad' : 'idle');
  return `<span class="pill ${cls}">${esc(on ? t('common.on', 'On') : t('common.off', 'Off'))}</span>`;
}

function pvConsentPill(f, writable) {
  if (!writable) return pvPill(f.enabled, true);
  if (!f.settable) return pvPill(f.enabled, true).replace('class="pill ', 'class="pill fixed ');
  return renderToggle({
    cls: f.enabled ? 'warn' : 'good',
    label: f.enabled ? t('common.on', 'On') : t('common.off', 'Off'),
    next: f.enabled ? '0' : '1',
    attrs: 'data-key="' + esc(f.key) + '"'
  });
}

function pvRow(name, detail, pillHtml) {
  return `<div class="pv-row"><div><div class="n">${name}</div>` +
         `<div class="d">${detail}</div></div><div>${pillHtml}</div></div>`;
}

// A break in the ring repeats the warning without relying on colour.
// The About drawing supplies the clock, including its reduced-motion frame.
let lastAmberFrame = null;
function privacyRing(ctx, x, y, size, elapsed, built, ink, still) {
  const open = ctx.canvas.dataset.state === 'warn';
  const radius = size * 0.34, height = radius * 0.30;
  // Once the TV confirms the change, trace the ring without rebuilding the house.
  if (still) lastAmberFrame = null;
  else if (open) lastAmberFrame = elapsed;
  const closing = !open && lastAmberFrame !== null;
  const since = closing ? elapsed - lastAmberFrame - 0.9 : elapsed;
  const progress = closing ? Math.min(1, 1 + since / 0.9) : built;
  const start = -Math.PI / 2, sweep = Math.PI * 2 * progress;
  ctx.save();
  ctx.translate(x, y + size * 0.118);
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 1.4;
  ctx.globalAlpha = 0.64;
  if (open) ctx.setLineDash([6, 7]);
  ctx.beginPath();
  ctx.ellipse(0, 0, radius, height, 0, start, start + sweep);
  ctx.stroke();
  if (!open) {
    const angle = start + sweep + Math.max(0, since) * 0.65;
    ctx.translate(radius * Math.cos(angle), height * Math.sin(angle));
    for (const r of [10, 6, 2.5]) {
      ctx.globalAlpha = r === 2.5 ? 1 : 0.12;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

aboutHouse(q('ps-house'), privacyRing);

const privacySymbols = {
  watching: '<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M6 9V8h2m8 0h2v1M6 13v1h2m8 0h2v-1M5 11h14"/>',
  ads: '<path d="M4 7a9 9 0 0 1 17 5M3 15l.3-4M6 18c1.5-3 .1-6.5 2-9a5.5 5.5 0 0 1 9.7 3c0 3 .2 5 1.3 6M9 20c1.4-3.3.6-6 1-8a2.2 2.2 0 0 1 4.4 0c0 3 .1 6 1.6 8M12 17l-.5 4"/>',
  reports: '<path d="M3 3v17a1 1 0 0 0 1 1h17M6 13h3l3-7 3.5 10 2.5-6h4"/>',
  onScreen: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 9h20M6 6.5h.1M9 6.5h.1M6 13h6M6 16h4M16 12l3 2.5-3 2.5z"/>'
};

function privacyHeadline(areas) {
  const active = areas.filter(a => a.items.length);
  if (!active.length) return t('pv.allOff', 'Tracking and ads are off');
  if (active.length === 1) {
    const area = active[0];
    if (area.id === 'onScreen') return t('pv.promotionsOn', 'LG promotions are on');
    if (area.id === 'reports') return t('pv.reportsOn', 'Usage reporting is on');
    if (area.items.every(item => item.action === 'setAdBlock')) return t('pv.blockerOff', 'The ad blocker is off');
  }
  if (active.every(a => a.id === 'watching' || a.id === 'ads')) return t('pv.trackingOn', 'Some tracking is still enabled');
  return t('pv.review', 'Check these privacy settings');
}

// Jump to the first outstanding control, or the corresponding section for review.
function privacyDestination(area) {
  const item = area.items[0];
  if (item && item.action === 'consent') {
    const toggle = Array.from(q('pv-consent').querySelectorAll('[data-key]')).find(b => b.dataset.key === item.value.key);
    if (toggle) return toggle.closest('.pv-row');
  }
  switch (area.id) {
    case 'watching': return q('pv-live').closest('.pv-grp');
    case 'ads': return item && item.action === 'limitAdTracking'
      ? q('pv-adid').closest('.pv-adid-sec').querySelector('.pv-h') : q('ab-cards').closest('.pv-ab').querySelector('.pv-h');
    case 'reports': return !q('pv-uploads-d').hidden && !(item && item.service)
      ? q('pv-uploads-d').querySelector('summary') : q('pv-daemons').closest('.pv-grp');
    case 'onScreen': return q('pv-promo-d').hidden ? null : q('pv-promo-d').querySelector('summary');
  }
}

function openPrivacyArea(target) {
  for (let el = target; el; el = el.parentElement) {
    if (el.tagName === 'DETAILS') el.open = true;
  }
  if (target.tagName !== 'SUMMARY') target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
}

function privacyArea(area) {
  const target = privacyDestination(area);
  const row = document.createElement(target ? 'button' : 'div');
  row.className = 'ps-area';
  if (target) {
    row.type = 'button';
    row.onclick = () => openPrivacyArea(target);
  }
  const n = area.items.length;
  row.innerHTML = `<span class="ps-st${n ? ' warn' : ''}"><svg viewBox="0 0 24 24" aria-hidden="true">${privacySymbols[area.id] || ''}</svg>` +
    esc(n ? t('pv.areaOn', '{n} on', { n }) : t('common.off', 'Off')) + '</span>' +
    `<span class="n">${esc(area.name)}</span><span class="d">${esc(area.detail)}</span>` +
    (n ? `<span class="on"><b>${esc(t('pv.stillOnLabel', 'Still on'))}</b> · ${area.items.map(i => esc(i.label)).join(', ')}</span>` : '');
  return row;
}

/*
 * The short view the tab leads with. The server works out what is still on,
 * so this and the TV dashboard count the same things; the rest of the tab
 * sits under Advanced, unchanged.
 */
function renderSimple(d) {
  const sm = d.simple;
  q('ps-error').hidden = true;
  q('ps').hidden = !sm;
  if (!sm) return;
  // The server counts tracking and ads separately from features kept on, such as voice.
  const state = sm.total ? 'warn' : 'good';
  q('ps-house').dataset.state = state;
  q('ps-dot').className = 'ps-dot ' + state;
  q('ps-actions').hidden = !sm.total;
  if (sm.total) q('ps-msg').textContent = '';
  q('ps-head').textContent = privacyHeadline(sm.areas);
  const items = sm.areas.flatMap(a => a.items);
  const blocker = items.some(i => i.action === 'setAdBlock');
  const onlyBlocker = blocker && items.length === 1;
  const detail = items.length > 2 ? sm.areas.filter(a => a.items.length).map(a => a.name) : items.map(i => i.label);
  q('ps-sub').textContent = !sm.total
    ? t('pv.allOff.watch', 'If an LG update switches anything back on, it shows here.')
    : detail.join(' · ') + (blocker ? '. ' + t('pv.blockHint', 'If an app stops working, turn the blocker off under Advanced.') : '');
  q('ps-areas').replaceChildren(...sm.areas.map(privacyArea));
  const go = q('ps-go');
  if (!go.dataset.busy) {
    go.disabled = !sm.total || d.consentWritable === false;
    go.textContent = onlyBlocker ? t('pv.blockAds', 'Block ads and tracking')
      : sm.total ? t('pv.switchAllOff', 'Switch it all off') : t('pv.allSwitchedOff', 'All switched off');
  }
  q('ps-keep').hidden = !sm.kept.length;
  q('ps-keep').textContent = sm.kept.length
    ? t('pv.kept', 'Left on because they run features: {names}. They can be switched off under Advanced.', { names: sm.kept.join(', ') })
    : '';
}

async function switchAllOff() {
  const go = q('ps-go'), msg = q('ps-msg');
  go.disabled = true;
  go.dataset.busy = '1';
  go.classList.add('busy');
  go.textContent = t('pv.switchingOff', 'Switching off\u2026');
  msg.textContent = '';
  try {
    const r = await sendCommand('privacyAllOff');
    msg.textContent = r && r.ok ? t('pv.done', 'Done.') : '';
  } finally {
    delete go.dataset.busy;
    go.classList.remove('busy');
  }
  loadPrivacy();
}

function privacyPreviewTV() {
  return '<rect x="14" y="25" width="36" height="24" rx="2.5" fill="none" stroke="rgba(255,255,255,.82)" stroke-width="1.6"/>' +
    '<path d="M26 49v5M38 49v5M21 54h22" stroke="rgba(255,255,255,.52)" stroke-width="1.6" stroke-linecap="round"/>';
}

function connectionPreview(sim,custom) {
  const paths=sim
    ? `<g fill="none">
        <path d="M50 32H76a5.5 5.5 0 0 1 0 11H52m4-4-4 4 4 4" stroke="#ffb04f" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="M88 23v29" stroke="#ffb04f" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M94 32h30M94 43h30" stroke="rgba(255,255,255,.22)" stroke-width="1.4" stroke-dasharray="2 3"/>
        <g stroke="rgba(255,255,255,.3)" stroke-width="1.4"><circle cx="131" cy="32" r="4"/><circle cx="131" cy="43" r="4"/></g>
      </g>`
     : custom ? `<g stroke="#30de61" fill="none" stroke-width="1.8"><path d="M50 37h29m20 0h25"/><rect x="83" y="34" width="12" height="10" rx="2"/><path d="M85 34v-3a4 4 0 0 1 8 0v3"/></g><circle cx="131" cy="37" r="4" fill="#30de61"/>`
    : `<path d="M50 37h74" stroke="#30de61" stroke-width="1.8"/>
       <circle cx="131" cy="37" r="4" fill="#30de61"/>`;
  return `<svg class="hm-ab-svg" viewBox="0 0 156 80" aria-hidden="true">${privacyPreviewTV()}${paths}</svg>`;
}

function urlMessage(result) {
  if(!result) return '';
  if(result.code>=300 && result.code<400) return 'HTTP '+result.code+' · '+t('pv.customCheck.redirect', 'Enter the final URL directly.');
  if(result.code) return 'HTTP '+result.code+' · '+(result.ok?t('pv.customCheck.passed', 'URL reachable'):t('pv.customCheck.rejected', 'Expected an HTTP 2xx response.'));
  return ({url:t('pv.customCheck.invalid', 'Enter a public HTTPS URL on port 443 without credentials, parameters or a fragment.'),private:t('pv.customCheck.private', 'The address must resolve to a public IPv4 address.'),dns:t('pv.customCheck.lookup', 'Could not resolve the custom domain.'),tls:t('pv.customCheck.cert', 'Could not verify the TLS connection.'),timeout:t('pv.customCheck.timeout', 'No response within 5 seconds.'),busy:t('pv.customCheck.running', 'Check in progress')})[result.reason] || t('pv.customCheck.connect', 'Could not connect to the server.');
}
function editCustom() {
  const panel=q('custom-box');
  if(panel.dataset.testing) return;
  panel.hidden=false;
  if(!panel.dataset.edit && panel.dataset.savedUrl) {
    if(q('local-check-custom').getAttribute('aria-pressed')==='true') return loadLocalCheck('check');
    q('custom-url').value=panel.dataset.savedUrl;
    return submitCustom(true);
  }
  panel.dataset.edit='yes';
  q('custom-cancel').hidden=false;
  q('custom-url').focus();
}
function customResult(result) {
  const label=q('custom-result');
  label.textContent=urlMessage(result);
  label.style.color=result?.ok?'#30de61':'var(--cand)';
}
function renderCustomCheck(st) {
  const panel=q('custom-box');
  if(!panel) return;
  const input=q('custom-url');
  panel.dataset.savedUrl=st.url || 'https://rorygallagher2024.github.io/glasshouse/';
  if(!panel.dataset.edit && document.activeElement!==input) input.value=panel.dataset.savedUrl;
  panel.hidden=!st.custom && !panel.dataset.edit;
  input.disabled=!st.writable;
  q('custom-apply').disabled=!st.writable || !!panel.dataset.testing;
  q('custom-test').disabled=!st.writable || !!panel.dataset.testing;
  q('custom-cancel').hidden=!panel.dataset.edit;
  const current=q('custom-current');
  current.textContent=st.custom?t('pv.customCheck.current', 'Active URL')+' '+st.url:'';
  current.hidden=!st.custom;
}
function cancelCustom() {
  const panel=q('custom-box');
  delete panel.dataset.edit;
  customResult(null);
  q('local-check-custom').focus();
  loadLocalCheck();
}
async function submitCustom(apply) {
  const panel=q('custom-box'), input=q('custom-url');
  if(panel.dataset.testing || !input.reportValidity()) return;
  const url=input.value.trim();
  if(!url) return customResult({reason:'url'});
  panel.dataset.testing='yes';
  q('custom-test').disabled=q('custom-apply').disabled=true;
  const label=q('custom-result');
  label.textContent=t('pv.customCheck.checking', 'Checking URL…');
  label.style.color='';
  try {
    if(apply) {
      await loadLocalCheck({customUrl:url});
    } else {
      const resp=await fetch(api('/api/local-connectivity'),{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({testUrl:url}),
        signal:AbortSignal.timeout(10000)});
      const result=await resp.json();
      if(input.value.trim()===url) customResult(result);
    }
  } catch (_) {customResult({reason:'connect'});}
  finally {
    delete panel.dataset.testing;
    q('custom-test').disabled=q('custom-apply').disabled=input.disabled;
  }
}

function localCheckCard(sim, active, writable, custom=false) {
  const b=q(custom?'local-check-custom':sim?'local-check-sim':'local-check-lg');
  if(!b) return;
  setPickCard(b, {
    picture: `<span class="hm-s hm-s-ab ${sim?'ab-full':'ab-ads'}">${connectionPreview(sim,custom)}</span>`,
    on: active, warn: sim, disabled: !writable,
    name: custom?t('pv.customCheck.custom', 'Custom check'):sim?t('pv.connectivity.sim', 'Simulate internet access'):t('pv.connectivity.lg', 'LG check'),
    desc: custom?t('pv.customCheck.desc', 'Glasshouse checks a public HTTPS address from the TV and reports the result to webOS. The server sees your public IP address.'):sim?t('pv.connectivity.simDesc', 'The TV looks up the LG server address using DNS. Glasshouse answers the check on the TV itself. Apps see the TV as online even when it has no internet access.'):t('pv.connectivity.lgDesc', 'The TV checks its internet connection with an LG server. If the server does not respond, webOS may report that the TV is offline.')
  });
}

function connectionDiagram(mode, simulated) {
  const wait=mode==='busy' || mode==='retry', ok=mode==='online' || mode==='local' || mode==='active';
  const loop=mode==='local' || (simulated && mode!=='online');
  const route=loop?'M50 31H72a6 6 0 0 1 0 12H52':'M50 37H98';
  const ink=ok || wait?(loop?'#ffb04f':'#30de61'):'#888';
  const motion=wait && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return `<svg width="142" height="48" viewBox="7 18 122 42" aria-hidden="true" fill="none" stroke-width="1.8" stroke-linejoin="round">
    ${privacyPreviewTV()}
    <g stroke="${ink}">
      <path d="${route}" ${ok?'':'stroke-dasharray="3 3"'}/>
      ${loop?'<path d="m57 38-5 5 5 5"/><path d="M84 37h14" stroke="#555" stroke-dasharray="2 3"/>':''}
    </g>
    <g transform="translate(111 37)" stroke="${loop?'#505050':ink}">
      <circle r="10"/><ellipse rx="4.5" ry="10"/><path d="M-10 0h20"/>
    </g>
    ${motion?'<circle r="3.3" fill="'+ink+'" stroke="#090909" stroke-width="1"><animateMotion dur="0.9s" repeatCount="'+(mode==='retry'?'indefinite':'1')+'" path="'+route+'"/></circle>':''}
    ${ok?'<path d="m24 37 5 5 10-11" stroke="#30de61" stroke-width="2.6" stroke-linecap="round"/>':mode==='failed'?'<path d="m27 32 10 10m0-10-10 10" stroke="#ffb04f"/>':''}
  </svg>`;
}

async function refreshConnectionDetails() {
  const panel=q('local-check-details'), target=q('local-check-service');
  if(!panel?.open || !target || target.loading) return;
  target.loading=true;
  try {
    const response=await fetch(api('/api/local-connectivity?details=1'),{cache:'no-store'});
    const s=response.ok && (await response.json()).service;
    if(!s) throw Error();
    const pair=(label,value)=>pvRow(esc(label),'','<span style="overflow-wrap:anywhere">'+esc(value)+'</span>');
    const html=pair(t('pv.connectivity.dns', 'DNS servers'),s.dns.join(' · ') || t('pv.connectivity.unknown', 'No data'))+
      pair(s.host+' (IPv4)',s.ipv4.join(' · ') || t('pv.connectivity.noIp', 'No IPv4 address'));
    if(target._html!==html) target.innerHTML=target._html=html;
  } catch (_) {
    target.textContent=t('pv.connectivity.noConnection', 'No active connection details available.');
    target._html=null;
  } finally {target.loading=false;}
}

let localCheckTimer, localCheckRequest = 0;
async function loadLocalCheck(change) {
  const box=q('local-check-box'), row=q('local-check-row');
  if (!box || !row || (change===undefined && !q('pv-adv').open)) return;
  const id=++localCheckRequest;
  clearTimeout(localCheckTimer);
  const cards=[q('local-check-lg'),q('local-check-sim')];
  const customWrite=!!change?.customUrl;
  const force=change==='check', write=customWrite || force || typeof change==='boolean';
  const animation=write && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? new Promise(done=>window.setTimeout(done,920)) : null;
  const btn=q('local-check-now');
  const allCards=cards.concat(q('local-check-custom')).filter(Boolean);
  const previous=allCards.find(b=>b.getAttribute('aria-pressed')==='true');
  function selectPending(selected) {
    localCheckCard(false,selected===cards[0],false);
    localCheckCard(true,selected===cards[1],false);
    localCheckCard(false,selected===allCards[2],false,true);
  }
  if(write && !force) selectPending(customWrite?allCards[2]:cards[change?1:0]);
  else if(force) allCards.forEach(b=>b.disabled=true);
  if (btn && write) {
    btn.disabled=true;
    const diagram=q('local-check-diagram');
    const simulated=force ? cards[1].getAttribute('aria-pressed')==='true' : change===true;
    if(diagram) diagram.innerHTML=connectionDiagram('busy',simulated);
    const status=q('local-check-result');
    if(status) status.textContent=change===true?t('pv.connectivity.starting', 'Preparing simulation…'):t('pv.connectivity.checking', 'Checking…');
    btn.textContent=t('pv.connectivity.checking', 'Checking…');
  }
  try {
    const opts=write ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(customWrite?change:force?{check:true}:{enabled:change})} : {cache:'no-store'};
    const controller=new AbortController();
    opts.signal=controller.signal;
    const timeout=setTimeout(()=>controller.abort(),12000);
    let st;
    try {
      const resp=await fetch(api('/api/local-connectivity'),opts);
      if(customWrite && resp.status===400) {
        selectPending(previous);
        customResult({reason:'url'});
        return loadLocalCheck();
      }
      if (!resp.ok) throw Error('HTTP '+resp.status);
      st=await resp.json();
      if(id!==localCheckRequest) return;
      box.hidden=st.supported===false;
      q('local-check-dns-only').hidden=st.dnsOnly!==true;
      ['local-check-modes','local-check-row','local-check-details'].forEach(id=>{ const el=q(id); if(el) el.hidden=st.supported===false; });
      if(st.supported===false) return;
      q('local-check-custom').hidden=st.customSupported===false;
    } finally {clearTimeout(timeout);}
    if(animation) await animation;
    if (id!==localCheckRequest) return;
    localCheckCard(false,!st.enabled,st.writable);
    const custom=!!st.custom;
    localCheckCard(true,st.enabled && !custom,st.writable);
    localCheckCard(false,custom,st.writable,true);
    const panel=q('custom-box');
    if(panel && (customWrite || typeof change==='boolean')) {
      delete panel.dataset.edit;
      customResult(null);
    }
    renderCustomCheck(st);
    const customWarning=q('custom-dns-warning');
    if(customWarning) customWarning.hidden=!(custom && st.dnsIssue);
    const warning=q('local-check-dns-warning');
    if(warning) warning.hidden=!(st.enabled && !custom && st.dnsIssue);
    const n=st.network || {};
    const reachable=n.http==null?n.internet:n.http;
    const busy=!!st.pending;
    const background=!busy && !!n.checking;
    const retrying=background && reachable===false;
    const time=ts=>ts ? new Date(ts).toLocaleTimeString(I18N.lang()) : '—';
    const badge=(text,cls)=>'<span class="pill '+cls+'">'+esc(text)+'</span>';
    const online=n.state==='online' && reachable===true;
    const local=st.enabled && st.ready && st.last && st.recent!==false && online;
    const active=st.enabled && st.ready && online && st.last && !local;
    const checkFailed=custom && st.result && !st.result.ok;
    const waiting=st.enabled && !st.error && !checkFailed && !local && !active && (st.starting || retrying || st.probing);
    const unverified=st.enabled && !local && !active && !waiting && !busy;
    const status=custom && checkFailed?t('pv.customCheck.failed', 'Custom check failed'):
      custom && waiting?t('pv.customCheck.checking', 'Checking URL…'):custom && unverified?t('pv.customCheck.unverified', 'Custom check not confirmed'):
      custom && local?t('pv.customCheck.success', 'Online · custom check'):custom && active?t('pv.customCheck.active', 'Online · custom check enabled'):waiting?t('pv.connectivity.starting', 'Preparing simulation…'):unverified?t('pv.connectivity.unverified', 'Simulation not confirmed'):busy?t('pv.connectivity.checking', 'Checking…'):retrying?t('pv.connectivity.unconfirmed', 'Connection not confirmed'):active?t('pv.connectivity.active', 'Online · simulation enabled'):local?t('pv.connectivity.simulated', 'Online · simulated'):({
      online:t('pv.connectivity.online', 'Online'), ready:t('pv.connectivity.ready', 'Local network only'), offline:t('pv.connectivity.offline', 'Offline'), idle:t('pv.connectivity.idle', 'Disconnected'),
      association:t('pv.connectivity.association', 'Connecting…'), configuration:t('pv.connectivity.configuration', 'Configuring…'), disconnect:t('pv.connectivity.disconnect', 'Disconnecting…'), failure:t('pv.connectivity.failure', 'Connection error')
    }[n.state] || t('pv.connectivity.unknown', 'No data'));
    const when=st.requestedAt?t('pv.connectivity.last', 'Last manual check at {time}', {time:time(st.requestedAt)}):t('pv.connectivity.hint', 'Check the connection status reported to apps.');
    const detail=checkFailed?urlMessage(st.result):custom && st.error && !st.dnsIssue?t('pv.customCheck.unavailable', 'Check unavailable. Check your network settings.'):st.enabled && st.dnsIssue?t('pv.connectivity.dnsError', 'Unable to resolve the LG test address.'):
      st.enabled && st.error?t('pv.connectivity.error', 'Simulation unavailable. Check your network connection.'):
      waiting?t('pv.connectivity.waiting', 'Waiting for webOS to confirm the connection…'):unverified?t('pv.connectivity.tryAgain', 'webOS has not confirmed the connection. Select “Check now” to try again.'):background?t('pv.connectivity.background', 'webOS is checking the connection in the background.'):when;
    const mode=custom && (local || active)?'online':waiting || retrying?'retry':unverified?'failed':busy?'unknown':local?'local':active?'active':online?'online':reachable===false?'failed':'unknown';
    const success=mode==='local' || mode==='online' || mode==='active';
    const result=success?'<span style="color:#30de61">OK · '+esc(status)+'</span>':
      waiting || unverified || n.state==='ready'?'<span style="color:var(--cand)">'+esc(status)+'</span>':esc(status);
    const html='<div style="display:flex;align-items:center;gap:12px 18px;flex-wrap:wrap">'+
      '<span id="local-check-diagram" style="display:flex;align-items:center;padding:4px 8px;background:#090909;border-radius:var(--r-md)">'+connectionDiagram(mode,st.enabled && !custom)+'</span>'+
      '<div style="flex:1 1 300px;min-width:0">'+pvRow(esc(t('pv.connectivity.status', 'webOS status'))+' · <span id="local-check-result">'+result+'</span>',esc(detail),
        '<button type="button" class="pill pill-toggle" id="local-check-now" onclick="loadLocalCheck(\'check\')"'+
        (busy || !st.writable?' disabled':'')+'>'+(busy?esc(t('pv.connectivity.running', 'Check in progress')):esc(t('pv.connectivity.check', 'Check now')))+'</button>')+'</div></div>';
    const info=q('local-check-info');
    const pair=(title,value)=>pvRow(esc(title),'','<span style="font-variant-numeric:tabular-nums">'+esc(value)+'</span>');
    const diagnostics=pvRow(esc(t('pv.connectivity.manager', 'ConnMan state')),local && !custom?esc(t('pv.connectivity.local', 'Glasshouse answered locally. This result does not confirm internet access.')):'',badge(n.state?n.state.toUpperCase():t('pv.connectivity.unknown', 'No data'),n.state==='ready'?'warn':n.state==='online'?'good':'idle'))
      +pair(t('pv.connectivity.http', 'webOS HTTP check'),busy?t('pv.connectivity.pending', 'In progress…'):retrying?t('pv.connectivity.retry', 'Retrying'):waiting?t('pv.connectivity.pending', 'In progress…'):n.http===true?t('pv.connectivity.passed', 'Passed'):n.http===false?t('pv.connectivity.failed', 'Failed'):t('pv.connectivity.unknown', 'No data'));
    const responseLabel=custom?t('pv.customCheck.https', 'HTTPS response'):
      st.enabled?t('pv.customCheck.localHttp', 'HTTP response · Glasshouse'):t('pv.customCheck.lgHttp', 'HTTP response · LG');
    const responseValue=busy || st.probing?t('pv.connectivity.pending', 'In progress…'):
      custom?urlMessage(st.result) || (waiting?t('pv.customCheck.checking', 'Checking URL…'):'—'):
      st.enabled && st.last?t('pv.customCheck.localOk', 'HTTP 200 · Local response'):
      retrying?t('pv.connectivity.retry', 'Retrying'):
      waiting?t('pv.connectivity.pending', 'In progress…'):
      st.enabled?t('pv.customCheck.noLocal', 'No local response'):
      n.http===true?t('pv.customCheck.accepted', 'Accepted by webOS'):
      n.http===false?t('pv.customCheck.noAck', 'Not confirmed'):t('pv.connectivity.unknown', 'No data');
    const extra=pair(responseLabel,responseValue);
    refreshConnectionDetails();
    if(info._lastHtml!==diagnostics+extra) {info.innerHTML=diagnostics+extra;info._lastHtml=diagnostics+extra;}
    if(row._lastLocalHtml!==html || write) {
      const focused=[btn].find(b=>b && document.activeElement===b);
      row.innerHTML=html;
      row._lastLocalHtml=html;
      if(focused) q(focused.id).focus({preventScroll:true});
    }
    schedule(waiting ? 1000 : busy || background || write || (st.enabled && !st.last) ? 3000 : 10000);
  } catch(e) {
    if(id===localCheckRequest) {
      if(customWrite) customResult({reason:'connect'});
      if(write && !force) selectPending(previous);
      allCards.forEach(b=>b.disabled=true);
      row._lastLocalHtml=null;
      const info=q('local-check-info');
      const warning=q('local-check-dns-warning');
      if(warning) warning.hidden=true;
      info.textContent=t('pv.connectivity.stale', 'No current data.');info._lastHtml=null;
      row.textContent=force?t('pv.connectivity.checkError', 'Could not start the check.'):write?t('pv.connectivity.modeError', 'Could not change the mode.'):t('pv.connectivity.readError', 'Could not read the connection status.');
      schedule(10000);
    }
  }
  function schedule(ms) {
    localCheckTimer=setTimeout(()=>{
      if (!box.getClientRects().length) return;
      if (document.hidden) schedule(10000);
      else loadLocalCheck();
    },ms);
  }
}

async function loadPrivacy() {
  loadLocalCheck();
  try {
    const r = await fetch(api('/api/privacy'), { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    renderLgSettings(d.lgSettings || []);

    /* The heading is what this section is about; the description explains it
       and the rows report it. Previously the heading was generic and the ACR
       description sat under it as if it explained the whole panel. */
    const a = d.acr || {};
    /*
     * One vocabulary across the panel: amber is the TV collecting something,
     * green is it not. The description says what the row is, never what the
     * pill beside it already says.
     */
    // Allowed and running are separate checks: on a CX with Live Plus off acr2
    // was not running after boot, yet one question started it, and it then ran
    // idle until stopped.
    const allowedBy = [].concat(a.livePlus === null || a.livePlus === undefined ? [] : [t('pv.acr.livePlus', 'Live Plus')],
      (a.consents || []).map(c => c.label));
    const svc = a.active ? ['warn', t('pv.acr.recognizing', 'Recognizing')]
      : a.running ? ['idle', t('pv.acr.idle', 'Running, idle')]
      : ['good', t('pv.notRunning', 'Not running')];
    q('pv-live').innerHTML =
      pvRow(esc(t('pv.acr.consents', 'Recognition consents')),
          esc(allowedBy.length ? t('pv.acr.consents.desc', 'Whether LG\u2019s ACR is allowed: {names}.', { names: allowedBy.join(', ') })
                               : t('pv.acr.consents.none', 'This TV has none of the switches LG\u2019s ACR reads.')),
          `<span class="pill ${a.consentOn ? 'warn' : 'good'}">${esc(a.consentOn ? t('common.on', 'On') : t('common.off', 'Off'))}</span>`) +
      pvRow(esc(t('pv.acr.service', 'Recognition service')),
          esc(t('pv.acr.service.desc', 'LG\u2019s ACR program, acr2, which captures what\u2019s on your screen to target ads at you. Anything that asks it a question starts it.')),
          `<span class="pill ${svc[0]}">${esc(svc[1])}</span>`) +
      pvRow(esc(t('pv.capture', 'Screen capturing')), esc(t('pv.capture.desc', 'Sampling frames from the screen for recognition.')),
          `<span class="pill ${a.capturing ? 'warn' : 'good'}">${esc(a.capturing ? t('pv.capturing', 'Capturing') : t('pv.stopped', 'Stopped'))}</span>`);

    // The switch on the TV itself, on the models that have one. Off is the
    // private setting, as everywhere in this panel.
    const mic = d.microphone;
    q('pv-mic-grp').hidden = !mic;
    q('pv-mic').innerHTML = mic ? pvRow(esc(mic.label), esc(mic.detail),
      `<span class="pill ${mic.on ? 'warn' : 'good'}">${esc(mic.on ? t('common.on', 'On') : t('common.off', 'Off'))}</span>`) : '';

    // advertising id
    const ad = d.advertisingId || {};
    // The identifier itself is never sent to the browser, so it cannot end up
    // in a screenshot. Presence is all that is useful here.
    /* "Assigned" set in the heading face read as a section title rather than
       the state of the ID. It is a reading like any other in this panel, so it
       gets a row and a pill. */
    // available === false means the call does not exist on this firmware, which
    // is not the same answer as "no identifier assigned".
    // stopped: LG's ad service is not running, and asking would start it.
    const adOk = ad.available !== false;
    const lmtOk = adOk || !!ad.lmtKnown;
    q('pv-adid').innerHTML = pvRow(esc(t('pv.adid.row', 'Advertising ID')),
      esc(ad.stopped ? t('pv.adid.stopped', 'LG\u2019s advertising service is not running, so it is not handing out an ID.')
            : !adOk ? t('pv.adid.unreadable', 'This firmware does not answer the call that reads it.')
            : ad.present ? t('pv.adid.hidden', 'The value is deliberately not displayed here.')
                         : t('pv.adid.none', 'No identifier is currently assigned.')),
      ad.stopped ? `<span class="pill good">${esc(t('pv.notRunning', 'Not running'))}</span>`
            : !adOk ? `<span class="pill idle">${esc(t('pv.notReadable', 'Not readable'))}</span>`
            : `<span class="pill ${ad.present ? 'warn' : 'good'}">${esc(ad.present ? t('pv.adid.assigned', 'Assigned') : t('pv.adid.noneShort', 'None'))}</span>`);
    q('pv-lmt').innerHTML = pvRow(
      esc(ad.limitTrackingLabel || t('pv.lmt', 'Limit ad tracking')),
      esc(lmtOk ? (ad.limitTrackingDetail || '') : t('pv.lmt.unknown', 'Read from the same call, so it is unknown here.')),
      !lmtOk ? `<span class="pill idle">${esc(t('pv.unknown', 'Unknown'))}</span>`
            : d.consentWritable
            ? renderToggle({
                id: 'lmt-toggle',
                cls: ad.limitTracking ? 'good' : 'warn',
                label: ad.limitTracking ? t('common.on', 'On') : t('common.off', 'Off'),
                next: ad.limitTracking ? '0' : '1'
              })
            : `<span class="pill ${ad.limitTracking ? 'good' : 'warn'}">${esc(ad.limitTracking ? t('common.on', 'On') : t('common.off', 'Off'))}</span>`);
    // The two ad actions go through the same service, so they cannot work
    // either, and with it stopped they would start it.
    for (const id of ['adid-reset', 'adcookies-clear']) {
      const btn = q(id);
      if (btn) btn.disabled = !adOk;
    }

    // consent flags
    const c = d.consent || { known: [], other: [] };
    const cw = !!d.consentWritable;
    // A flag with no label falls back to its raw key, the only name it has.
    // A flag cannot be off while an agreement it shares stays accepted, so the
    // rows it takes with it are named before the click, not after.
    const shared = f => f.sharesWith && f.sharesWith.length
      ? ` <span class="k">&middot; ${esc(t('pv.sharesWith', 'switching this off also switches off {names}', { names: f.sharesWith.join(', ') }))}</span>`
      : '';
    const rows = c.known.map(f => ({ ...f, name: f.label, detail: esc(f.detail || '') + shared(f) }))
      .concat((c.other || []).map(f => ({
        ...f,
        name: f.label || f.key,
        detail: esc(f.detail || '') + shared(f)
      })));
    let html = '';
    for (const [id, title, note] of (d.consentGroups || [['unknown', '']])) {
      let inGroup = rows.filter(f => (f.group || 'unknown') === id);
      if (!inGroup.length) continue;
      const on = inGroup.filter(f => f.enabled).length;
      // Counted before the collapse below, or the heading would report on the
      // rows that survived rather than on the flags.
      const groupTotal = inGroup.length;
      /*
       * Flags with no name, no description and no agreement behind them are
       * one line rather than one row each: five rows reading "tied to no
       * agreement on this firmware" tell a reader nothing they cannot learn
       * from one, and the count still says if any of them is on.
       */
      let anon = [];
      if (id === 'unknown') {
        anon = inGroup.filter(f => !f.settable && !f.documents);
        inGroup = inGroup.filter(f => !anon.includes(f));
      }
      // A server that predates the grouping sends no titles; one unlabelled
      // heading above every row is worse than none.
      html += '<div class="pv-grp">' +
              (title ? `<div class="pv-g"><span>${esc(title)}</span>` +
                       `<span class="c">${esc(t('pv.groupOn', '{on} of {total} on', { on, total: groupTotal }))}</span></div>` : '') +
              (note ? `<div class="pv-gn">${esc(note)}</div>` : '') +
              inGroup.map(f => pvRow(esc(f.name), f.detail, pvConsentPill(f, cw))).join('') +
              (anon.length ? pvRow(
                esc(anon.length === 1 ? t('pv.anon.one', '1 unidentified flag') : t('pv.anon', '{n} unidentified flags', { n: anon.length })),
                esc(t('pv.anon.desc', 'Recorded by the TV, tied to no agreement on this firmware and not writable.')),
                `<span class="pill fixed ${anon.some(f => f.enabled) ? 'warn' : 'good'}">` +
                  esc(anon.some(f => f.enabled)
                    ? t('pv.areaOn', '{n} on', { n: anon.filter(f => f.enabled).length })
                    : t('pv.allOffShort', 'All off')) + '</span>') : '') +
              '</div>';
    }
    q('pv-consent').innerHTML = html || `<div class="d">${esc(t('pv.consent.failed', 'Could not read the agreements file.'))}</div>`;
    // The menu path is set in bold inside the sentence, so it goes in after escaping.
    q('pv-consent-note').innerHTML = cw
      ? esc(t('pv.consent.note', 'These write to the TV and survive a reboot. A flag records what the TV stored \u2014 it is not proof LG honours it.'))
      : esc(t('pv.consent.readOnly', 'Controls are disabled in config.json, so these can only be read. Change them on the TV under {path}.'))
          .replace('{path}', '<b>' + esc(t('pv.consent.path', 'Settings \u2192 General \u2192 About This TV \u2192 User Agreements')) + '</b>');
    /* A folded section still has to say where it stands, or folding it just
       hides the answer. Off is the private setting, so the count is of the
       agreements that are on. */
    const allConsent = (c.known || []).concat(c.other || []);
    const onCount = allConsent.filter(f => f.enabled).length;
    q('pv-consent-cur').textContent = allConsent.length
      ? t('pv.groupOn', '{on} of {total} on', { on: onCount, total: allConsent.length }) : '';

    // services
    /*
     * Only the supervised ones. A bus-activated service starts when anything
     * asks it a question, and this panel asks, so its row could report
     * "stopped" on the first load after a boot and "running" ever after -
     * a value caused by looking at it. The server still reports them.
     */
    const dae = (d.daemons || []).filter(x => !x.onDemand);
    q('pv-daemons').innerHTML = dae.map(x => {
      const state = x.running ? t('pv.running', 'Running') : t('pv.stopped', 'Stopped');
      const cls = x.running ? 'idle' : 'good';
      const note = x.heldDown ? ` <span class="k">&middot; ${esc(t('pv.heldDown', 'kept stopped at boot'))}</span>` : '';
      const pill = `<span class="pill ${cls}">${esc(state)}</span>`;
      return pvRow(esc(x.label), esc(x.detail) + note, pill);
    }).join('');
    const liveOn = (d.acr && d.acr.active ? 1 : 0) + (d.acr && d.acr.capturing ? 1 : 0);
    const total = dae.length + 2;
    // The rows only report; switching off is the Apps tab's background
    // services switch, which the note points to.
    q('pv-running-note').textContent = t('pv.runningNow.note',
      'A service can be running with its permission switched off \u2014 it simply has nothing it is allowed to send. They are switched off in the Apps tab, under Turn off background services, which keeps them off across reboots. LG\'s recognition and advertising services are not listed: anything that asks them a question starts them, so this panel asks them only while they are running.');

    q('pv-running-cur').textContent = dae.length
      ? t('pv.runningOf', '{n} of {total} running', { n: dae.filter(x => x.running).length + liveOn, total }) : '';

    // ad blocker
    const ab = d.adblock || {};
    const mode = ab.mode || (ab.enabled ? 'full' : 'off');
    renderAdBlockCards(mode);
    const abDetail = q('adblock-detail');
    if (abDetail) {
      abDetail.hidden = true;
      abDetail.textContent = '';
    }
    q('adblock-help').hidden = mode === 'off';
    renderCustomHosts(ab.custom, mode);
    renderSimple(d);
  } catch (e) {
    q('ps').hidden = true;
    q('ps-error').textContent = t('pv.failed', 'Could not load privacy information \u2014 {error}', { error: e.message });
    q('ps-error').hidden = false;
    q('pv-live').textContent = '';
  }
}

function renderAdBlockPreview(mode) {
  const tv = privacyPreviewTV();
  let paths;
  if (mode === 'off') {
    paths = '<path d="M50 32h74" stroke="rgba(255,176,79,.8)" stroke-width="1.6" stroke-dasharray="3 2.5"/>' +
      '<circle cx="131" cy="32" r="4" fill="none" stroke="rgba(255,176,79,.9)" stroke-width="1.6"/>' +
      '<path d="M50 43h74" stroke="rgba(255,255,255,.75)" stroke-width="1.6"/>' +
      '<circle cx="131" cy="43" r="4" fill="rgba(255,255,255,.88)"/>';
  } else if (mode === 'ads') {
    paths = '<path d="M50 32h34" stroke="rgba(255,255,255,.5)" stroke-width="1.6"/>' +
      '<path d="M88 24v16" stroke="#30de61" stroke-width="2.2" stroke-linecap="round"/>' +
      '<path d="M94 32h30" stroke="rgba(255,255,255,.22)" stroke-width="1.4" stroke-dasharray="2 3"/>' +
      '<circle cx="131" cy="32" r="4" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="1.4"/>' +
      '<path d="M50 43h74" stroke="#30de61" stroke-width="1.8"/>' +
      '<circle cx="131" cy="43" r="4" fill="#30de61"/>';
  } else {
    paths = '<path d="M50 32h34M50 43h34" stroke="rgba(255,255,255,.5)" stroke-width="1.6"/>' +
      '<path d="M88 23v29" stroke="#ffb04f" stroke-width="2.2" stroke-linecap="round"/>' +
      '<path d="M94 32h30M94 43h30" stroke="rgba(255,255,255,.22)" stroke-width="1.4" stroke-dasharray="2 3"/>' +
      '<circle cx="131" cy="32" r="4" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="1.4"/>' +
      '<circle cx="131" cy="43" r="4" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="1.4"/>';
  }
  return `<span class="hm-s hm-s-ab ab-${mode}">
    <svg class="hm-ab-svg" viewBox="0 0 156 80" aria-hidden="true">${tv}${paths}</svg>
  </span>`;
}

function renderAdBlockCards(mode) {
  const tiers = [
    {
      id: 'off',
      title: t('common.off', 'Off'),
      sub: t('pv.adblock.off.detail', 'Nothing is blocked. LG\u2019s advertising and telemetry addresses work as normal.'),
      rows: [
        [t('pv.adblock.row.ads', 'Home ads & ACR'), t('pv.adblock.state.allowed', 'Allowed'), 'muted'],
        [t('pv.adblock.row.diag', 'Diagnostics & logs'), t('pv.adblock.state.allowed', 'Allowed'), 'muted'],
        [t('pv.adblock.row.lg', 'Store, ThinQ & Channels'), t('pv.adblock.state.works', 'Works'), 'good']
      ]
    },
    {
      id: 'ads',
      title: t('pv.adblock.ads', 'Ads & telemetry'),
      sub: t('pv.adblock.ads.detail', 'Blocks advertising, tracking and diagnostics addresses. LG\'s app store and software updates still work.'),
      rows: [
        [t('pv.adblock.row.ads', 'Home ads & ACR'), t('pv.adblock.state.blocked', 'Blocked'), 'good'],
        [t('pv.adblock.row.diag', 'Diagnostics & logs'), t('pv.adblock.state.blocked', 'Blocked'), 'good'],
        [t('pv.adblock.row.lg', 'Store, ThinQ & Channels'), t('pv.adblock.state.works', 'Works'), 'good']
      ]
    },
    {
      id: 'full',
      title: t('pv.adblock.full', 'Everything'),
      sub: t('pv.adblock.full.detail', 'Also blocks LG\'s platform services and LG force-pushing promoted apps, so the LG ThinQ app can no longer control the TV, and the app store, software updates and LG Channels may stop working.'),
      rows: [
        [t('pv.adblock.row.ads', 'Home ads & ACR'), t('pv.adblock.state.blocked', 'Blocked'), 'good'],
        [t('pv.adblock.row.diag', 'Diagnostics & logs'), t('pv.adblock.state.blocked', 'Blocked'), 'good'],
        [t('pv.adblock.row.lg', 'Store, ThinQ & Channels'), t('pv.adblock.state.blocked', 'Blocked'), 'warn']
      ]
    }
  ];
  tiers.forEach(tier => {
    const ledger = tier.rows.map(r => `<span class="ab-lrow"><span>${esc(r[0])}</span><span class="ab-lval ${r[2]}">${esc(r[1])}</span></span>`).join('');
    const btn = q('ab-' + tier.id);
    if (!btn) return;
    const was = btn.disabled;
    setPickCard(btn, { picture: renderAdBlockPreview(tier.id), on: mode === tier.id, warn: tier.id === 'full', disabled: was,
      name: tier.title, desc: tier.sub, meta: `<span class="ab-ledger">${ledger}</span>` });
  });
}

/*
 * Delegated: the rows are re-rendered on every load, so per-button listeners
 * would have to be reattached each time.
 */
q('pv-lmt').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('#lmt-toggle');
  if (!btn) return;
  btn.disabled = true;
  btn.textContent = '...';
  await sendCommand('limitAdTracking', btn.dataset.next === '1');
  loadPrivacy();
});
q('pv-consent').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button.pill[data-key]');
  if (!btn) return;
  btn.disabled = true;
  btn.textContent = '...';
  const r = await sendCommand('consent', { key: btn.dataset.key, enabled: btn.dataset.next === '1' });
  if (!r || !r.ok) { btn.disabled = false; loadPrivacy(); return; }
  loadPrivacy();
});


/*
 * LG's web apps run in one browser engine that stays up from boot, and it keeps
 * a looked-up address for about a minute: on a C2 (webOS 9.2) the Content
 * Store still failed 15 s after Everything was switched off and opened after a
 * minute, with LG's device sign-in fine throughout. So the note shows on
 * leaving Everything, for two minutes.
 */
let adblockReconnectTimer = null;

/*
 * Custom ad blocking: the owner's hosts list, kept on the TV. It can be
 * switched off without deleting it, and is used added to Glasshouse's list or
 * in place of it. Each action says how it went in the row itself, as the
 * page's error bar is out of sight this far down.
 */
let customHosts = null;
// How a list not yet uploaded will be used.
let customHostsMode = 'add';
// The last action's outcome, shown until the next: { text, bad }.
let customHostsNote = null;

function customHostsListText(cu) {
  if (!cu) return t('pv.adblock.custom.noList', 'None uploaded yet.');
  const when = cu.updated ? new Date(cu.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const names = t('pv.adblock.custom.summary', '{n} names', { n: cu.count });
  return [cu.file, names, when && t('pv.adblock.custom.uploaded', 'uploaded {date}', { date: when })].filter(Boolean).join(' · ');
}

function customHostsStatus(cu, mode) {
  if (!cu) return '';
  if (!cu.enabled) return t('pv.adblock.custom.isOff', 'Off: nothing in the file is blocked.');
  if (mode === 'off') return t('pv.adblock.custom.offNote', 'Nothing is blocked while the blocker is off.');
  const vars = { n: cu.count, own: cu.ownCount, shared: cu.shared };
  let text = cu.mode === 'add'
    ? t('pv.adblock.custom.addDetail', 'The file’s {n} names are blocked as well as Glasshouse’s {own} for this tier. In both: {shared}.', vars)
    : t('pv.adblock.custom.replaceDetail', 'Only the file’s {n} names are blocked, not Glasshouse’s {own} for this tier. In both: {shared}.', vars);
  // The ad blocker's own count: blocked software updates are a separate setting.
  return text + ' ' + t('pv.adblock.custom.total', 'The ad blocker blocks {n} names.', { n: cu.blocked });
}

function renderCustomHosts(cu, mode) {
  customHosts = cu || null;
  updateToggle('abc-enabled', {
    cls: cu && cu.enabled ? 'good' : 'idle',
    label: cu && cu.enabled ? t('common.on', 'On') : t('common.off', 'Off'),
    on: !!(cu && cu.enabled),
    disabled: !cu
  });
  q('abc-list').textContent = customHostsListText(cu);
  q('abc-upload').textContent = cu ? t('pv.adblock.custom.uploadNew', 'Upload a new file') : t('pv.adblock.custom.upload', 'Upload a file');
  q('abc-clear').hidden = !cu;
  q('abc-mode').value = cu ? cu.mode : customHostsMode;
  if (cu && cu.enabled && cu.mode === 'replace' && mode !== 'off') {
    q('adblock-detail').hidden = false;
    q('adblock-detail').textContent = t('pv.adblock.custom.replacing',
      'Blocks the names in your hosts file and none of Glasshouse’s, on either tier.');
  } else if (q('adblock-detail')) {
    q('adblock-detail').hidden = true;
  }
  const el = q('abc-detail');
  el.textContent = customHostsNote ? customHostsNote.text : customHostsStatus(cu, mode);
  el.classList.toggle('bad', !!(customHostsNote && customHostsNote.bad));
  q('abc-summary').textContent = !cu ? t('pv.adblock.custom.notUsed', 'None')
    : cu.enabled ? t('pv.adblock.custom.onCount', 'On · {n} names', { n: cu.count })
    : t('common.off', 'Off');
}

function noteCustomHosts(text, bad) {
  // The server words some refusals for its log, starting in lower case.
  if (text) text = text.charAt(0).toUpperCase() + text.slice(1);
  customHostsNote = text ? { text, bad: !!bad } : null;
  const el = q('abc-detail');
  if (!text) return;
  el.textContent = text;
  el.classList.toggle('bad', !!bad);
}

async function postCustomHosts(body) {
  for (const id of ['abc-enabled', 'abc-upload', 'abc-clear', 'abc-mode']) q(id).disabled = true;
  try {
    const r = await fetch(api('/api/adblock/custom'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const j = await r.json();
    if (j.ok) noteCustomHosts(null);
    else noteCustomHosts(j.error || t('common.actionFailed', 'Action failed'), true);
    return j;
  } catch (e) {
    noteCustomHosts(e.message, true);
    return null;
  } finally {
    for (const id of ['abc-upload', 'abc-clear', 'abc-mode']) q(id).disabled = false;
    await loadPrivacy();
  }
}

function toggleCustomHosts() {
  if (customHosts) postCustomHosts({ enabled: !customHosts.enabled });
}

function setCustomHostsMode(mode) {
  if (!customHosts) {
    customHostsMode = mode;
    return;
  }
  if (mode !== customHosts.mode) postCustomHosts({ mode });
}

async function uploadCustomHosts(input) {
  const f = input.files && input.files[0];
  input.value = '';
  if (!f) return;
  if (f.size > 1000000) return noteCustomHosts(t('pv.adblock.custom.big', 'That file is over 1 MB.'), true);
  noteCustomHosts(t('pv.adblock.custom.uploading', 'Uploading {file}…', { file: f.name }));
  const mode = customHosts ? customHosts.mode : customHostsMode;
  const r = await postCustomHosts({ mode, text: await f.text(), file: f.name });
  // What the upload took and left out is said once, until the next action.
  if (r && r.ok && r.custom) {
    let text = t('pv.adblock.custom.saved', 'Saved {file}: {n} names.', { file: f.name, n: r.custom.count });
    if (r.skipped) text += ' ' + t('pv.adblock.custom.leftOut', 'Left out: {n}, as redirects or not host names.', { n: r.skipped });
    noteCustomHosts(text);
  }
}

async function clearCustomHosts() {
  if (!confirm(t('pv.adblock.custom.removeConfirm', 'Delete the hosts file from the TV?'))) return;
  customHostsMode = 'add';
  await postCustomHosts({ clear: true });
}

async function setAdBlockMode(mode) {
  const full = q('ab-full');
  const leavingFull = mode !== 'full' && !!(full && full.classList.contains('on'));
  if (mode === 'full' && !(full && full.classList.contains('on')) &&
      !confirm(t('pv.adblock.full.confirm', 'Everything also blocks LG\u2019s platform services, so the LG ThinQ app can no longer control the TV, and the app store, software updates and LG Channels may stop working. Switch to Everything?'))) return;
  for (const m of ['off', 'ads', 'full']) { const b = q('ab-' + m); if (b) b.disabled = true; }
  const r = await sendCommand('setAdBlock', mode);
  if (r && r.ok && leavingFull && q('adblock-reconnect')) {
    q('adblock-reconnect').hidden = false;
    clearTimeout(adblockReconnectTimer);
    adblockReconnectTimer = setTimeout(() => { q('adblock-reconnect').hidden = true; }, 120000);
  }
  await loadPrivacy();
  for (const m of ['off', 'ads', 'full']) { const b = q('ab-' + m); if (b) b.disabled = false; }
}

// Kept so the old control still works from anywhere that calls it.
function togglePrivacy() { showTab(activeTab === 'privacy' ? 'control' : 'privacy'); }

async function privAction(action) {
  const question = action === 'resetAdId' ? t('pv.adid.reset.confirm', 'Really reset the advertising ID?')
    : t('pv.cookies.clear.confirm', 'Really clear ad cookies?');
  if (!confirm(question)) return;
  const btn = q(action === 'resetAdId' ? 'adid-reset' : 'adcookies-clear');
  if (btn) btn.classList.add('busy');
  setBusy(true, 'tx');
  try {
    const r = await fetch(api('/api/control'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    setBusy(true, 'rx');
    const j = await r.json();
    if (!j.ok) { showErr(j.error || t('common.actionFailed', 'Action failed')); return; }
    if (action === 'resetAdId') {
      // The TV compared old and new for us; neither value came back.
      q('pv-adnote').textContent = j.changed
        ? t('pv.adid.reset.done', 'Reset \u2014 the TV issued a new identifier.')
        : t('pv.adid.reset.same', 'Reset was accepted, but the identifier did not change.');
    }
  } catch (e) { showErr(e.message); return; }
  finally {
    if (btn) btn.classList.remove('busy');
    setBusy(false);
  }
  setTimeout(loadPrivacy, 800);
}
