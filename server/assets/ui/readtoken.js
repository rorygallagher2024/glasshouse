// The read-only token for monitoring, in the Server tab's Advanced section: generate and remove.

let readTokenState = null;   // what the server last said, or null
let newReadToken = '';       // one just generated, shown until the tab is opened again

function renderReadToken() {
  const d = readTokenState;
  q('rt-row').hidden = !d;
  if (!d) return;
  q('rt-needs').hidden = !d.needsToken;
  q('rt-value').hidden = !d.exists;
  q('rt-code').textContent = newReadToken || '********';
  q('rt-copy').hidden = q('rt-once').hidden = !newReadToken;
  q('rt-generate').hidden = d.exists;
  q('rt-remove').hidden = !d.exists;
  q('rt-generate').disabled = q('rt-remove').disabled = !d.writable;
}

async function loadReadToken() {
  newReadToken = '';
  try {
    const r = await fetch(api('/api/token/read'), { cache: 'no-store' });
    const d = await r.json();
    readTokenState = d.ok ? d : null;
  } catch (e) { return; }
  renderReadToken();
}

async function changeReadToken(action) {
  const btn = q('rt-' + action);
  btn.disabled = true;
  try {
    const r = await fetch(api('/api/token/read/' + action), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || r.status);
    newReadToken = d.readToken || '';
    readTokenState.exists = !!newReadToken;
  } catch (e) { showErr(e.message); }
  renderReadToken();
}

function removeReadToken() {
  if (confirm(t('server.readToken.removeConfirm', 'Remove the read-only token? Whatever uses it can no longer read from the TV.'))) changeReadToken('remove');
}

async function copyReadToken() {
  const btn = q('rt-copy');
  try { await copyToClipboard(newReadToken); } catch (e) { return showErr(t('phone.failed', 'That did not work. Try again.')); }
  btn.textContent = t('tools.copied', 'Copied!');
  setTimeout(() => { btn.textContent = t('tools.copy', 'Copy'); }, 2000);
}
