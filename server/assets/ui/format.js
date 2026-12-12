// Formatting and escaping helpers, and the toggle pill.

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

// Error text starts lower-case; a host name at the start keeps its case.
function sentence(text) {
  text = String(text || '');
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(?![\w-])/i.test(text)) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function cfgAge(ms) {
  if (ms == null) return t('mqtt.age.never', 'not yet');
  const s = Math.round(ms / 1000);
  if (s < 5) return t('mqtt.age.now', 'just now');
  if (s < 60) return t('mqtt.age.seconds', '{n}s ago', { n: s });
  if (s < 3600) return t('mqtt.age.minutes', '{n}m ago', { n: Math.round(s / 60) });
  return t('mqtt.age.hours', '{n}h ago', { n: Math.round(s / 3600) });
}

/*
 * A launcher not yet reported working on this TV's webOS (lib/compat): offered,
 * with a note saying so and links to report how it went, pre-filled with the
 * TV's model and versions. Nothing is sent unless the issue is submitted.
 */
// A warning with links to report how it went: `report` is one feature's
// { problem, works }, or a list of { name, report } where the note covers several.
function homeCompatNote(text, report) {
  // Copy details: the same lines the issue opens with, for someone without a
  // GitHub account to post elsewhere.
  const links = (r) => `<a href="${esc(r.problem)}" target="_blank" rel="noopener">${esc(t('compat.reportProblem', 'Report a problem'))}</a>
    &middot; <a href="${esc(r.works)}" target="_blank" rel="noopener">${esc(t('compat.reportWorks', 'Tell us it works'))}</a>${r.details
    ? ` &middot; <button type="button" class="link-btn" data-details="${esc(r.details)}" onclick="copyCompatDetails(this)">${esc(t('compat.copyDetails', 'Copy details'))}</button>` : ''}`;
  const rows = Array.isArray(report)
    ? report.map((x) => `<span class="home-compat-links">${esc(x.name)}: ${links(x.report)}</span>`).join('')
    : `<span class="home-compat-links">${links(report)}</span>`;
  return `<div class="pv-note warn home-compat-note">${esc(text)}${rows}</div>`;
}

async function copyCompatDetails(btn) {
  const label = t('compat.copyDetails', 'Copy details');
  try {
    await copyToClipboard(btn.dataset.details);
    btn.textContent = t('compat.copied', 'Copied');
  } catch (e) {
    btn.textContent = t('compat.copyFailed', 'Could not copy');
  }
  setTimeout(() => { btn.textContent = label; }, 2000);
}

const INSTALL_BUSY = { downloading: 1, verifying: 1, installing: 1, elevating: 1 };
