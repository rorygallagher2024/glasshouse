// The token, q(), the activity pips, write leases and the fetch wrapper.

/* The token arrives once in the link (a bookmark, or the TV's QR codes) and
   is kept in the browser, so it can come out of the address bar and stay out
   of history and copied URLs. Where storage is blocked it stays in the URL,
   or a reload would lose it. */
const token = (() => {
  const s = new URLSearchParams(location.search);
  const k = s.get('k');
  if (k === null) {
    try { return localStorage.getItem('tvweb_k') || ''; } catch (e) { return ''; }
  }
  try { localStorage.setItem('tvweb_k', k); } catch (e) { return k; }
  s.delete('k');
  history.replaceState(history.state, '', location.pathname + (s.toString() ? '?' + s : '') + location.hash);
  return k;
})();
const q = id => document.getElementById(id);

/*
 * The remote on its own (?view=remote, #1586): playback, volume, the D-pad,
 * the pointer and the keyboard of the Control tab, for an icon on a phone's
 * Home Screen or a shortcut in the Dock. The same controls, and the same token.
 */
const remoteView = new URLSearchParams(location.search).get('view') === 'remote';
if (remoteView) document.documentElement.classList.add('remote-view');
// Inside the header's modal (embed=1): no masthead and no way back, as the modal has its own.
if (remoteView && new URLSearchParams(location.search).get('embed') === '1') document.documentElement.classList.add('remote-embed');

let inFlight = 0;
let rxTimer = null;
function setBusy(on, stage) {
  const tx = q('act-tx');
  const rx = q('act-rx');
  if (on) {
    inFlight++;
    if (stage === 'rx') {
      if (tx) tx.classList.remove('lit');
      if (rx) rx.classList.add('lit');
      if (rxTimer) clearTimeout(rxTimer);
      rxTimer = setTimeout(() => {
        if (rx) rx.classList.remove('lit');
      }, 200);
    } else {
      if (tx) tx.classList.add('lit');
    }
  } else {
    inFlight = Math.max(0, inFlight - 1);
    if (inFlight === 0 && tx) {
      tx.classList.remove('lit');
    }
  }
}

const leases = {};
function setLease(key, val, ttl = 3000) {
  leases[key] = { val: val, exp: Date.now() + ttl };
}
function getLease(key, currentVal) {
  const l = leases[key];
  if (!l) return undefined;
  if (Date.now() > l.exp) {
    delete leases[key];
    return undefined;
  }
  if (currentVal !== undefined && currentVal !== null && currentVal === l.val) {
    delete leases[key];
    return undefined;
  }
  return l.val;
}
function clearLease(key) {
  delete leases[key];
}
let lastArOff = null;

// A request that never reaches the TV rejects with the browser's own wording
// ("Failed to fetch" in Chrome, "Load failed" in Safari), which reads as a
// fault in the page rather than a TV that is off.
const netFetch = window.fetch.bind(window);
let signingIn = false;
window.fetch = (...a) => netFetch(...a).then(r => {
  // A password set since, or this browser signed out elsewhere: the page loaded again is the sign-in page.
  if (r.status === 401 && r.headers.get('X-Glasshouse-Sign-In') && !signingIn) { signingIn = true; location.reload(); }
  return r;
}, e => {
  if (e && e.name === 'AbortError') throw e;
  const x = new Error(t('common.unreachable', 'Can’t reach the TV'));
  x.offline = true;
  throw x;
});

/*
 * What is in use, marked the same way everywhere: a label with a green outline
 * and a dot, and on a card the outline round it too. o: { label, over (it sits
 * on a picture), hidden }
 */
function inUseBadge(o) {
  o = o || {};
  return `<span class="in-use${o.over ? ' over' : ''}"${o.hidden ? ' hidden' : ''}>${esc(o.label || t('ss.inUse', 'In use'))}</span>`;
}

function galleryFallbackSvg() {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4M8 9l2 2-2 2M13 13h3"/></svg>';
}

/*
 * The inside of a card to choose something by: a picture of it, its name and
 * what it does. Every such choice uses it: launchers, screen savers, No Signal
 * screens, radio screens, the Input and Settings keys, layouts and the Privacy
 * tab's.
 * o: { picture (HTML, else preview, an image's address), on, badge (in place of
 * In use), name, desc, meta (HTML), updateVersion }
 */
function galleryThumbnail(o) {
  const prev = o.preview || '';
  return `<span class="ss-thumb">
      ${o.picture || `${prev ? `<img class="ss-preview" src="${esc(prev)}" alt="" loading="lazy" decoding="async" onerror="this.hidden=true;this.nextElementSibling.hidden=false;">` : ''}
      <span class="ss-thumb-empty"${prev ? ' hidden' : ''}>${galleryFallbackSvg()}</span>`}
      ${inUseBadge({ over: true, hidden: !o.on, label: o.badge })}
      ${o.updateVersion ? `<span class="ss-card-upd">${esc(t('community.updateBadge', 'Update v{version}', { version: o.updateVersion }))}</span>` : ''}
    </span>`;
}

function pickCardInner(o) {
  return `${galleryThumbnail(o)}
    <span class="ss-card-body">
      <span class="ss-name">${esc(o.name)}</span>
      <span class="ss-desc">${esc(o.desc || '')}</span>
      ${o.meta || ''}
    </span>`;
}

function pickCardClass(o) { return 'ss-card' + (o.on ? ' on' : '') + (o.on && o.warn ? ' warn' : ''); }

// Fills a card that is already in the page. o: pickCardInner's, with warn and disabled.
function setPickCard(btn, o) {
  if (!btn) return;
  btn.className = pickCardClass(o);
  btn.disabled = !!o.disabled;
  btn.setAttribute('aria-pressed', String(!!o.on));
  // Left alone when nothing in it changed, so a picture is not loaded again.
  const html = pickCardInner(o);
  if (btn.pickHtml !== html) btn.innerHTML = btn.pickHtml = html;
}

/*
 * The gallery shared by the Screensaver tab and the Inputs tab's No Signal
 * screens: the cards, and a stage above showing the one in use.
 * o: pickCardInner's, with attr (the data- attribute naming it), id, disabled
 */
function galleryCardHtml(o) {
  return `
    <button type="button" class="${pickCardClass(o)}" aria-pressed="${!!o.on}" data-${o.attr}="${esc(o.id)}"
            ${o.disabled ? 'disabled' : ''}>${pickCardInner(o)}</button>`;
}

// The stage's picture, name, description and lines under it, by the ids
// {pfx}-hero-title, -desc, -meta, -img and -empty. o: { title, desc, meta (HTML), preview }
function fillGalleryHero(pfx, o) {
  const title = q(pfx + '-hero-title');
  const desc = q(pfx + '-hero-desc');
  const meta = q(pfx + '-hero-meta');
  const img = q(pfx + '-hero-img');
  const empty = q(pfx + '-hero-empty');
  if (!title) return;
  if (title.textContent !== o.title) title.textContent = o.title;
  if (desc && desc.textContent !== (o.desc || '')) desc.textContent = o.desc || '';
  if (meta) {
    const extra = o.meta || '';
    if (meta.innerHTML !== extra) meta.innerHTML = extra;
    meta.hidden = !extra;
  }
  if (!img || !empty) return;
  if (o.preview) {
    if (img.getAttribute('src') !== o.preview) img.setAttribute('src', o.preview);
    img.hidden = false;
    empty.hidden = true;
  } else {
    img.hidden = true;
    if (img.hasAttribute('src')) img.removeAttribute('src');
    empty.innerHTML = galleryFallbackSvg();
    empty.hidden = false;
  }
}

/*
 * A page's sub-tabs (.subtabs, role tablist): the one marked .on is selected
 * and the only one Tab reaches; the arrow keys, Home and End move between
 * the rest and open the one they land on.
 */
function syncSubtabs(nav) {
  if (!nav || typeof nav.querySelectorAll !== 'function') return;
  nav.querySelectorAll('[role="tab"]').forEach(tab => {
    const on = tab.classList.contains('on');
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
    tab.tabIndex = on ? 0 : -1;
    // On a phone the row scrolls: the selected tab is kept in sight.
    if (on && nav.scrollWidth > nav.clientWidth) {
      if (tab.offsetLeft < nav.scrollLeft) nav.scrollLeft = tab.offsetLeft;
      else if (tab.offsetLeft + tab.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = tab.offsetLeft + tab.offsetWidth - nav.clientWidth;
    }
  });
}

document.addEventListener('keydown', e => {
  const tab = e.target && e.target.closest && e.target.closest('.subtabs [role="tab"]');
  if (!tab || e.altKey || e.ctrlKey || e.metaKey) return;
  const tabs = Array.from(tab.parentNode.querySelectorAll('[role="tab"]')).filter(b => !b.hidden);
  const at = tabs.indexOf(tab);
  const rtl = getComputedStyle(tab).direction === 'rtl';
  const next = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[e.key];
  let to = null;
  if (next) to = tabs[(at + next + tabs.length) % tabs.length];
  else if (e.key === 'Home') to = tabs[0];
  else if (e.key === 'End') to = tabs[tabs.length - 1];
  if (!to) return;
  e.preventDefault();
  to.focus();
  to.click();
});
