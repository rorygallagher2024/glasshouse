// The dashboard's password, on the Server tab: set, change, switch off and sign out (lib/signin).

let signIn = null;     // what the server last said, or null
let pwMode = '';       // what the form is open for: 'set', 'change', 'off' or ''

async function loadSignIn() {
  let d = null;
  try {
    const r = await fetch(api('/api/signin'), { cache: 'no-store' });
    d = await r.json();
  } catch (e) { return; }
  signIn = d && d.ok ? d : null;
  renderSignIn();
}

function renderSignIn() {
  const row = q('pw-row');
  row.hidden = !signIn;
  if (!signIn) return;
  const on = signIn.on, open = !!pwMode;
  updateToggle('pw-toggle', {
    cls: on ? 'good' : 'idle',
    label: on ? t('common.on', 'On') : t('common.off', 'Off'),
    on,
    disabled: !on && !signIn.writable
  });
  q('pw-browsers').hidden = !on;
  q('pw-browsers').textContent = t('server.pw.browsers', 'Browsers signed in: {n}', { n: signIn.browsers });
  q('pw-telnet').hidden = !signIn.telnet || !(on || open);
  q('pw-links').hidden = !on || open;
  q('pw-change').hidden = !signIn.writable;
  q('pw-out').hidden = !signIn.here;
  q('pw-form').hidden = !open;
  q('pw-cur-row').hidden = pwMode === 'set';
  q('pw-cur').required = pwMode !== 'set';
  q('pw-new-row').hidden = pwMode === 'off';
  q('pw-new').required = pwMode !== 'off';
  q('pw-go').textContent = pwMode === 'set' ? t('server.pw.set', 'Set password')
    : pwMode === 'off' ? t('server.pw.off', 'Turn password off') : t('server.pw.change', 'Change password');
}

function openPassword(mode) {
  pwMode = mode;
  q('pw-cur').value = q('pw-new').value = '';
  showPassword(false);
  renderSignIn();
  if (mode) q(mode === 'set' ? 'pw-new' : 'pw-cur').focus();
}

function togglePassword() {
  openPassword(pwMode ? '' : signIn && signIn.on ? 'off' : 'set');
}

function showPassword(show) {
  q('pw-show').checked = show;
  q('pw-cur').type = q('pw-new').type = show ? 'text' : 'password';
}

async function postSignIn(body) {
  try {
    const r = await fetch(api('/api/signin'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const d = await r.json();
    if (d.ok) return true;
    showErr(d.error === 'wrong' ? t('signin.wrong', 'That password is not right.')
      : d.error === 'wait' ? t('signin.wait', 'Too many wrong tries. Wait a minute, then try again.')
      : d.error === 'length' ? t('server.pw.short', 'Use at least 8 characters.')
      : t('phone.failed', 'That did not work. Try again.'));
  } catch (e) { showErr(e.message); }
  return false;
}

async function submitPassword() {
  const btn = q('pw-go');
  const typed = id => q(id).value.normalize('NFC');
  btn.disabled = true;
  const ok = await postSignIn(pwMode === 'off' ? { action: 'off', current: typed('pw-cur') }
    : { action: 'set', password: typed('pw-new'), current: typed('pw-cur') });
  btn.disabled = false;
  if (!ok) return;
  openPassword('');
  loadSignIn();
}

// Loaded again, this browser is given the sign-in page.
async function signOutBrowser(everywhere) {
  if (everywhere && !confirm(t('server.pw.outAllConfirm', 'Sign out every browser, this one included?'))) return;
  if (await postSignIn({ action: everywhere ? 'outAll' : 'out' })) location.reload();
}
