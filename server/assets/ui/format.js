// Formatting and escaping helpers, and the toggle pill.

// Keep webOS output IDs and the names of combined outputs intact.
function soundOutputLabel(id, name) {
  return /^(internal|tv[ _]speaker)$/i.test(id || name) ? t('sound.tvSpeaker', 'TV speakers') : name;
}

const api = p => p + (token ? (p.includes('?') ? '&' : '?') + 'k=' + encodeURIComponent(token) : '');
const mb = k => (k / 1024).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const esc = s => String(s).replace(/[&<>"]/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m]));
/*
 * For a value landing in a single-quoted JS string inside an attribute -
 * onclick="sendCommand('launchApp','<id>')". Both escapes are needed, in this order: the
 * browser HTML-decodes the attribute before the JS in it is parsed, so &#39;
 * would arrive back as a quote that ends the string early. A backslash escape
 * survives that decode; esc() then keeps the value inside the attribute.
 */
const jsq = s => esc(String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
// host:port as a URL writes it, with an IPv6 address in brackets, as the
// server's hostPort() does.
const hostPort = (host, port) => (String(host).includes(':') ? `[${host}]` : host) + ':' + port;
const hrs = h => h == null ? '—' : (h >= 100 ? Math.round(h).toLocaleString() : h.toFixed(1));
/* Binary steps labelled kB/MB/GB, matching mb() above and the rest of the
   dashboard. Three significant figures at most: a lifetime byte counter is
   read for its order of magnitude, not its last digit. */
const bytes = n => {
  if (n == null || isNaN(n)) return '—';
  const u = ['B', 'kB', 'MB', 'GB', 'TB'];
  let v = n, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (i === 0 || v >= 100 ? Math.round(v) : v.toFixed(1)) + ' ' + u[i];
};

// Error text starts lower-case; a host name at the start keeps its case.
function sentence(text) {
  text = String(text || '');
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(?![\w-])/i.test(text)) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/*
 * A failure, as every tab shows one (docs/development/dashboard-design.md):
 * the reason, after what did not happen when the reason leaves that out.
 */
function errorBox(reason, title) {
  return `<div class="err-note" role="alert">${title ? `<b>${esc(title)}</b>` : ''}${esc(sentence(reason))}</div>`;
}

// The same in a line that also shows progress: its next text takes the box's place.
function noteError(el, reason, title) {
  if (!el) return;
  if (el.matches && el.matches('.err-note, .page-add-msg')) { el.textContent = sentence(reason); return; }
  // Left alone when it says the same, so a poll does not read it out again.
  const old = el.querySelector && el.querySelector('.err-note');
  if (!old || old.textContent !== (title || '') + sentence(reason)) el.innerHTML = errorBox(reason, title);
}

function fmtSize(n) {
  if (typeof n !== 'number' || n <= 0) return '';
  if (n < 1048576) return t('apps.install.kb', '{n} KB', { n: Math.round(n / 1024) });
  const mb = n / 1048576;
  return t('apps.install.mb', '{n} MB', { n: mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10 });
}

/* Standardized interactive toggle pill component helpers */
function renderToggle(opts) {
  const cls = 'pill pill-toggle ' + (opts.cls || 'idle');
  const id = opts.id ? ' id="' + esc(opts.id) + '"' : '';
  const on = opts.on !== undefined ? ' data-on="' + (opts.on ? '1' : '') + '"' : '';
  const next = opts.next !== undefined ? ' data-next="' + esc(opts.next) + '"' : '';
  const dis = opts.disabled ? ' disabled' : '';
  const onclick = opts.onclick ? ' onclick="' + opts.onclick + '"' : '';
  const extra = opts.attrs ? ' ' + opts.attrs : '';
  return '<button type="button" class="' + cls + '"' + id + on + next + dis + onclick + extra + '>' +
         esc(opts.label) + '</button>';
}

function updateToggle(btnOrId, opts) {
  const b = typeof btnOrId === 'string' ? q(btnOrId) : btnOrId;
  if (!b) return;
  if (opts.cls !== undefined) b.className = 'pill pill-toggle ' + opts.cls;
  if (opts.label !== undefined) b.textContent = opts.label;
  if (opts.on !== undefined) b.dataset.on = opts.on ? '1' : '';
  if (opts.disabled !== undefined) b.disabled = !!opts.disabled;
}
